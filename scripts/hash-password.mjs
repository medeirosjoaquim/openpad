#!/usr/bin/env node
// Usage: npm run hash-password            (prompts, input hidden)
//        echo -n 'secret' | npm run hash-password --silent
// Prints a value for ADMIN_PASSWORD_HASH.
import { randomBytes, scryptSync } from 'node:crypto';
import { createInterface } from 'node:readline';

async function readPassword() {
  if (!process.stdin.isTTY) {
    let data = '';
    for await (const chunk of process.stdin) data += chunk;
    return data.replace(/\r?\n$/, '');
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (s) => {
    if (s.includes('Password')) rl.output.write(s);
  };
  const pw = await new Promise((resolve) => rl.question('Password: ', resolve));
  rl.close();
  process.stdout.write('\n');
  return pw;
}

const password = await readPassword();
if (password.length < 12) {
  console.error('Password must be at least 12 characters.');
  process.exit(1);
}
const N = 1 << 15, r = 8, p = 1;
const salt = randomBytes(16);
const key = scryptSync(password, salt, 64, { N, r, p, maxmem: 256 * N * r + 1024 * 1024 });
console.log(`scrypt:${N}:${r}:${p}:${salt.toString('base64')}:${key.toString('base64')}`);
