function int(name: string, def: number): number {
  const v = process.env[name];
  if (v === undefined || v === '') return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer`);
  return n;
}

const token = process.env.EXECUTOR_TOKEN ?? '';
if (token.length < 24) {
  throw new Error('EXECUTOR_TOKEN must be set to a random string of at least 24 characters');
}

export const config = {
  port: int('EXECUTOR_PORT', 7070),
  host: process.env.EXECUTOR_HOST ?? '0.0.0.0',
  token,
  /** 'firecracker' = one Firecracker microVM per run, 'docker' = hardened container per run. */
  backend: (process.env.EXECUTOR_BACKEND ?? 'docker') as 'docker' | 'firecracker',
  /** Directory with firecracker, vmlinux and rootfs-*.ext4 (scripts/build-microvm-assets.sh). */
  microvmDir: process.env.MICROVM_DIR ?? new URL('../../microvm', import.meta.url).pathname,
  imagePrefix: process.env.SANDBOX_IMAGE_PREFIX ?? 'openpad-runner',
  /** Optional OCI runtime for the docker backend, e.g. "runsc" (gVisor). */
  runtime: process.env.SANDBOX_RUNTIME || undefined,
  cpus: Number(process.env.SANDBOX_CPUS ?? '1'),
  maxConcurrency: int('MAX_CONCURRENCY', 4),
  maxQueue: int('MAX_QUEUE', 32),
  maxCodeBytes: int('MAX_CODE_BYTES', 200_000),
};
