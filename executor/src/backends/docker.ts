import Docker from 'dockerode';
import { Writable } from 'node:stream';
import { config } from '../config.ts';
import type { LanguageLimits } from '../languages.ts';
import type { Backend, RawRun } from './types.ts';

const LABEL = 'dev.openpad.sandbox';
const MAX_CAPTURE = 2 * 1024 * 1024;

class Capture extends Writable {
  chunks: Buffer[] = [];
  size = 0;
  override _write(chunk: Buffer, _enc: BufferEncoding, cb: () => void) {
    if (this.size < MAX_CAPTURE) {
      const room = MAX_CAPTURE - this.size;
      const part = chunk.length > room ? chunk.subarray(0, room) : chunk;
      this.chunks.push(part);
      this.size += part.length;
    }
    cb();
  }
  text() {
    return Buffer.concat(this.chunks).toString('utf8');
  }
}

/**
 * Runs each execution in a fresh, throw-away container with every privilege removed:
 * no network, read-only rootfs, non-root uid, all capabilities dropped, no-new-privileges,
 * default seccomp + AppArmor, tight memory/pid/cpu/file limits, and a noexec tmpfs as the only
 * writable location. Set SANDBOX_RUNTIME=runsc (gVisor) or kata-fc (Firecracker microVM) to add
 * a kernel boundary on top.
 */
export class DockerBackend implements Backend {
  name = 'docker';
  private docker = new Docker({ socketPath: process.env.DOCKER_SOCKET ?? '/var/run/docker.sock' });

  async init() {
    await this.docker.ping();
    const missing: string[] = [];
    for (const img of ['node', 'python', 'java']) {
      const ref = `${config.imagePrefix}-${img}:latest`;
      try {
        await this.docker.getImage(ref).inspect();
      } catch {
        missing.push(ref);
      }
    }
    if (missing.length) {
      throw new Error(`Missing runner images: ${missing.join(', ')}. Run scripts/build-runners.sh first.`);
    }
    if (config.runtime) {
      const info = await this.docker.info();
      if (!info.Runtimes || !(config.runtime in info.Runtimes)) {
        throw new Error(`SANDBOX_RUNTIME=${config.runtime} is not registered with the Docker daemon`);
      }
    }
    // Clean up anything left behind by a previous crash.
    const stale = await this.docker.listContainers({ all: true, filters: { label: [LABEL] } });
    await Promise.all(stale.map((c) => this.docker.getContainer(c.Id).remove({ force: true }).catch(() => {})));
  }

  async run(limits: LanguageLimits, payload: Buffer, hardTimeoutMs: number): Promise<RawRun> {
    const memory = limits.memoryMb * 1024 * 1024;
    const container = await this.docker.createContainer({
      Image: `${config.imagePrefix}-${limits.image}:latest`,
      User: '65534:65534',
      WorkingDir: '/tmp',
      Env: ['HOME=/tmp', 'LANG=C.UTF-8'],
      Labels: { [LABEL]: '1' },
      NetworkDisabled: true,
      AttachStdin: true,
      AttachStdout: true,
      AttachStderr: true,
      OpenStdin: true,
      StdinOnce: true,
      Tty: false,
      StopTimeout: 1,
      HostConfig: {
        Runtime: config.runtime,
        NetworkMode: 'none',
        ReadonlyRootfs: true,
        Tmpfs: { '/tmp': 'rw,nosuid,nodev,noexec,size=64m,mode=1777' },
        CapDrop: ['ALL'],
        CapAdd: [],
        SecurityOpt: ['no-new-privileges:true'],
        Privileged: false,
        IpcMode: 'private',
        PidMode: '',
        UsernsMode: '',
        Memory: memory,
        MemorySwap: memory,
        MemorySwappiness: 0,
        NanoCpus: Math.round(config.cpus * 1e9),
        PidsLimit: limits.pids,
        Ulimits: [
          { Name: 'nofile', Soft: 256, Hard: 256 },
          { Name: 'fsize', Soft: 32 * 1024 * 1024, Hard: 32 * 1024 * 1024 },
          { Name: 'core', Soft: 0, Hard: 0 },
        ],
        LogConfig: { Type: 'none', Config: {} },
        AutoRemove: false,
        Init: false,
      },
    });

    const out = new Capture();
    const err = new Capture();
    let killedByWatchdog = false;
    let timer: NodeJS.Timeout | undefined;
    try {
      const stream = await container.attach({ stream: true, stdin: true, stdout: true, stderr: true, hijack: true });
      const ended = new Promise<void>((resolve) => {
        stream.on('end', resolve);
        stream.on('close', resolve);
        stream.on('error', () => resolve());
      });
      container.modem.demuxStream(stream, out, err);
      await container.start();
      stream.end(payload);

      timer = setTimeout(() => {
        killedByWatchdog = true;
        container.kill({ signal: 'SIGKILL' }).catch(() => {});
      }, hardTimeoutMs);

      await container.wait();
      await Promise.race([ended, new Promise((r) => setTimeout(r, 2000))]);
      const info = await container.inspect().catch(() => null);
      return {
        stdout: out.text(),
        stderr: err.text(),
        oomKilled: Boolean(info?.State?.OOMKilled),
        killedByWatchdog,
      };
    } finally {
      if (timer) clearTimeout(timer);
      await container.remove({ force: true, v: true }).catch(() => {});
    }
  }
}
