#!/usr/bin/env node
// Usage: npm run totp-secret                     new secret for ADMIN_TOTP_SECRET + setup link (QR if `qrencode` is installed)
//        npm run totp-secret -- --code SECRET   print the current code for a secret (to check your authenticator app)
// The secret is a credential: store it like ADMIN_PASSWORD_HASH (env / Secret Manager), never in git.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { base32Decode, base32Encode, currentStep, totpAt, TOTP_PERIOD } from '../server/src/auth/totp.ts';

const args = process.argv.slice(2);
if (args[0] === '--code') {
  const secret = (args[1] ?? process.env.ADMIN_TOTP_SECRET ?? '').replace(/\s/g, '').toUpperCase();
  if (!secret) {
    console.error('usage: npm run totp-secret -- --code SECRET   (or set ADMIN_TOTP_SECRET)');
    process.exit(1);
  }
  const left = TOTP_PERIOD - (Math.floor(Date.now() / 1000) % TOTP_PERIOD);
  console.log(`${totpAt(base32Decode(secret), currentStep())}   (valid for ${left}s more)`);
  process.exit(0);
}

const user = process.env.ADMIN_USERNAME || 'admin';
const issuer = 'OpenPad';
const secret = base32Encode(randomBytes(20)); // 160 bits, as RFC 4226 recommends
const uri = `otpauth://totp/${encodeURIComponent(`${issuer}:${user}`)}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=${TOTP_PERIOD}`;

console.log(`ADMIN_TOTP_SECRET=${secret}\n`);
console.log('Add it to your authenticator app (Google Authenticator, 1Password, Bitwarden, Authy...):');
console.log(`  - "Enter a setup key": account "${issuer} (${user})", key ${secret.match(/.{1,4}/g).join(' ')}, time-based`);
console.log(`  - or open/scan this link: ${uri}`);
try {
  const qr = execFileSync('qrencode', ['-t', 'ansiutf8', '-m', '2', uri], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  console.log(`\n${qr}`);
} catch {
  console.log('  (install `qrencode` to get a scannable QR code here)');
}
console.log('\nCheck the app shows the same code as:  npm run totp-secret -- --code <secret>');
