// Minimal ustar writer: enough to ship a handful of small text files into the sandbox via stdin.

function header(name: string, size: number, type: '0' | '5', mode: number): Buffer {
  const h = Buffer.alloc(512, 0);
  const nameBuf = Buffer.from(name, 'utf8');
  if (nameBuf.length > 99) throw new Error(`tar: path too long: ${name}`);
  nameBuf.copy(h, 0);
  const oct = (n: number, len: number) => n.toString(8).padStart(len - 1, '0') + '\0';
  h.write(oct(mode, 8), 100, 'ascii');
  h.write(oct(0, 8), 108, 'ascii'); // uid
  h.write(oct(0, 8), 116, 'ascii'); // gid
  h.write(oct(size, 12), 124, 'ascii');
  h.write(oct(Math.floor(Date.now() / 1000), 12), 136, 'ascii');
  h.write('        ', 148, 'ascii'); // checksum placeholder
  h.write(type, 156, 'ascii');
  h.write('ustar\0', 257, 'ascii');
  h.write('00', 263, 'ascii');
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += h[i]!;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii');
  return h;
}

export function createTar(files: Record<string, string>): Buffer {
  const parts: Buffer[] = [];
  const dirs = new Set<string>();
  for (const path of Object.keys(files)) {
    if (path.startsWith('/') || path.split('/').includes('..')) throw new Error(`tar: unsafe path ${path}`);
    const segs = path.split('/');
    for (let i = 1; i < segs.length; i++) dirs.add(segs.slice(0, i).join('/') + '/');
  }
  for (const d of [...dirs].sort()) parts.push(header(d, 0, '5', 0o700));
  for (const [path, content] of Object.entries(files)) {
    const body = Buffer.from(content, 'utf8');
    parts.push(header(path, body.length, '0', 0o600));
    parts.push(body);
    const pad = (512 - (body.length % 512)) % 512;
    if (pad) parts.push(Buffer.alloc(pad, 0));
  }
  parts.push(Buffer.alloc(1024, 0));
  return Buffer.concat(parts);
}
