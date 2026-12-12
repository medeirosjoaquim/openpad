import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { access, constants, mkdir, open, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { config } from '../config.ts';
import type { LanguageLimits } from '../languages.ts';
import type { Backend, RawRun } from './types.ts';

const OUTPUT_DEVICE_BYTES = 2 * 1024 * 1024;
/** Guest kernel + init overhead on top of the per-language memory budget. */
const GUEST_OVERHEAD_MB = 96;

/**
 * Firecracker backend: every execution boots a fresh microVM with its own guest kernel.
 *
 *   - no network device is attached at all (not even a tap), so there is nothing to route
 *   - root filesystem = the runner image as ext4, attached read-only and shared by all VMs
 *   - the payload tar is a read-only virtio-blk device only root inside the guest can read
 *   - results come back through a third (output) block device
 *   - inside the guest, runners/init.sh drops to uid 65534 with no_new_privs before user code runs
 *   - the Firecracker process itself runs unprivileged (only /dev/kvm access) with its built-in
 *     seccomp filters; in Docker Compose it lives in a non-root, read-only, capability-less
 *     container that has no Docker socket
 *
 * Assets come from scripts/build-microvm-assets.sh (or the executor image build).
 */
export class FirecrackerBackend implements Backend {
  name = 'firecracker';
  private assets = resolve(config.microvmDir);
  private workRoot = join(process.env.EXECUTOR_WORKDIR ?? tmpdir(), 'openpad-fc');

  async init() {
    await access('/dev/kvm', constants.R_OK | constants.W_OK).catch(() => {
      throw new Error('/dev/kvm is not accessible: Firecracker needs KVM (add the user to the kvm group or pass --device /dev/kvm)');
    });
    for (const f of ['firecracker', 'vmlinux', 'rootfs-node.ext4', 'rootfs-python.ext4', 'rootfs-java.ext4']) {
      await access(join(this.assets, f), constants.R_OK).catch(() => {
        throw new Error(`Missing microVM asset ${join(this.assets, f)}. Run scripts/build-microvm-assets.sh.`);
      });
    }
    await rm(this.workRoot, { recursive: true, force: true });
    await mkdir(this.workRoot, { recursive: true, mode: 0o700 });
  }

  async run(limits: LanguageLimits, payload: Buffer, hardTimeoutMs: number): Promise<RawRun> {
    const dir = join(this.workRoot, randomBytes(8).toString('hex'));
    await mkdir(dir, { mode: 0o700 });
    try {
      const payloadPath = join(dir, 'payload.tar');
      const outPath = join(dir, 'out.img');
      await writeFile(payloadPath, payload, { mode: 0o600 });
      const out = await open(outPath, 'w', 0o600);
      await out.truncate(OUTPUT_DEVICE_BYTES);
      await out.close();

      const vm = {
        'boot-source': {
          kernel_image_path: join(this.assets, 'vmlinux'),
          boot_args: [
            'console=ttyS0', 'reboot=k', 'panic=1', 'pci=off', 'quiet', 'loglevel=1', 'i8042.noaux', 'i8042.nomux',
            'random.trust_cpu=on', 'ro', 'root=/dev/vda', 'rootfstype=ext4', 'init=/opt/openpad/init.sh',
            `openpad.pids=${limits.pids}`,
          ].join(' '),
        },
        drives: [
          { drive_id: 'rootfs', path_on_host: join(this.assets, `rootfs-${limits.image}.ext4`), is_root_device: true, is_read_only: true },
          { drive_id: 'payload', path_on_host: payloadPath, is_root_device: false, is_read_only: true },
          { drive_id: 'output', path_on_host: outPath, is_root_device: false, is_read_only: false },
        ],
        'machine-config': {
          vcpu_count: Math.max(1, Math.round(config.cpus)),
          mem_size_mib: limits.memoryMb + GUEST_OVERHEAD_MB,
          smt: false,
        },
        'network-interfaces': [],
      };
      const cfgPath = join(dir, 'vm.json');
      await writeFile(cfgPath, JSON.stringify(vm), { mode: 0o600 });

      const { console, killed } = await this.boot(cfgPath, hardTimeoutMs);
      const raw = await readFile(outPath);
      const end = raw.indexOf(0);
      const stdout = raw.subarray(0, end === -1 ? raw.length : end).toString('utf8');
      // The guest kernel prints this when its OOM killer fires.
      const oomKilled = /Out of memory: Killed process|oom-kill/i.test(console);
      return { stdout, stderr: console.slice(-4000), oomKilled, killedByWatchdog: killed };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private boot(cfgPath: string, timeoutMs: number): Promise<{ console: string; killed: boolean }> {
    return new Promise((resolvePromise, reject) => {
      const child = spawn(join(this.assets, 'firecracker'), ['--no-api', '--config-file', cfgPath, '--level', 'Error'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {},
      });
      const chunks: Buffer[] = [];
      let size = 0;
      const collect = (d: Buffer) => {
        if (size < 256 * 1024) {
          chunks.push(d);
          size += d.length;
        }
      };
      child.stdout.on('data', collect);
      child.stderr.on('data', collect);
      let killed = false;
      const t = setTimeout(() => {
        killed = true;
        child.kill('SIGKILL');
      }, timeoutMs);
      child.on('error', (e) => {
        clearTimeout(t);
        reject(e);
      });
      child.on('close', () => {
        clearTimeout(t);
        resolvePromise({ console: Buffer.concat(chunks).toString('utf8'), killed });
      });
    });
  }
}
