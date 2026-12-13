// OpenPad wake-up proxy (Cloud Run, scales to zero). It owns the public domain and forwards every
// request, WebSockets included, to the OpenPad VM, which is stopped between interviews.
//
//   - VM up:       transparent reverse proxy (sets X-Forwarded-For / -Proto for the app).
//   - VM asleep:   staff with the wake cookie get a "Starting OpenPad…" page and the VM is started;
//                  everyone else (candidates, bots) gets an "isn't open yet" page that refreshes by
//                  itself once staff have woken it. Nobody without the wake key can start the VM.
//   - Wake key:    entered once per browser at /_openpad/wake; the browser then keeps a cookie
//                  (an HMAC of the key, so rotating the key logs every browser out).
//
// No dependencies: Node's http/net plus the Compute Engine REST API with the service's own identity.

import { createHmac, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import { pathToFileURL } from 'node:url';

const COOKIE = 'op_wake';
const CONNECT_TIMEOUT_MS = 2000;
/** After a failed connection, skip straight to the sleep pages for this long (no 2 s wait per request). */
const DOWN_CACHE_MS = 4000;
const START_RETRY_MS = 20_000;
const MAX_WAKE_BODY = 4096;

const wakeToken = (key) => createHmac('sha256', key).update('openpad-wake-v1').digest('base64url');

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

function cookieValue(header, name) {
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

/** The client's address: the last X-Forwarded-For entry is the one Google's front end added. */
function clientIp(req) {
  const xff = (req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return xff.at(-1) ?? req.socket.remoteAddress ?? '';
}

/** Request headers for the app: ours replace any client-supplied forwarding headers. */
function forwardHeaders(req) {
  const out = [];
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    const k = req.rawHeaders[i].toLowerCase();
    if (k === 'x-forwarded-for' || k === 'x-forwarded-proto' || k === 'forwarded' || k === 'x-forwarded-host') continue;
    out.push(req.rawHeaders[i], req.rawHeaders[i + 1]);
  }
  out.push('X-Forwarded-For', clientIp(req), 'X-Forwarded-Proto', 'https');
  return out;
}

const page = (title, body, script = '') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${title}</title>
<style>
  :root{color-scheme:light dark;font-family:system-ui,sans-serif}
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:Canvas;color:CanvasText}
  main{max-width:28rem;padding:2rem;text-align:center;line-height:1.5}
  h1{font-size:1.4rem;margin:0 0 .5rem} p{opacity:.8;margin:.5rem 0}
  .spin{width:2rem;height:2rem;margin:0 auto 1rem;border:3px solid color-mix(in srgb,CanvasText 20%,transparent);border-top-color:CanvasText;border-radius:50%;animation:s 1s linear infinite}
  @keyframes s{to{transform:rotate(1turn)}}
  input,button{font:inherit;padding:.5rem .75rem;border-radius:.4rem;border:1px solid color-mix(in srgb,CanvasText 30%,transparent)}
  button{cursor:pointer} form{display:flex;gap:.5rem;justify-content:center;margin-top:1rem} small{opacity:.6}
</style></head><body><main>${body}</main>${script}</body></html>`;

// Polls the status endpoint and reloads once the app answers. The page only runs our own script.
const pollScript = `<script>
(function poll(){fetch('/_openpad/status',{cache:'no-store'}).then(function(r){return r.json()}).then(function(s){
  if(s.state==='ready'){location.reload();return}
  var el=document.getElementById('state'); if(el&&s.message) el.textContent=s.message;
  setTimeout(poll,4000)}).catch(function(){setTimeout(poll,4000)})})();
</script>`;

const STATE_MESSAGE = {
  starting: 'Starting the interview environment. This takes about a minute.',
  stopping: 'It was just going to sleep; it will start again in a moment.',
  asleep: 'Waiting for the interview environment to start.',
};

/**
 * @param {object} o
 * @param {{ host: string, port: number }} o.upstream  the VM's app (internal IP, port 8080)
 * @param {{ status(): Promise<string>, start(status: string): Promise<void> }} o.compute
 * @param {string} o.wakeKey
 * @param {(msg: string, extra?: object) => void} [o.log]
 */
export function createWaker({ upstream, compute, wakeKey, log = () => {} }) {
  if (!wakeKey || wakeKey.length < 16) throw new Error('WAKE_KEY must be at least 16 characters');
  const token = wakeToken(wakeKey);
  let downUntil = 0;
  let lastStart = 0;

  const hasWakeCookie = (req) => safeEqual(cookieValue(req.headers.cookie, COOKIE) ?? '', token);

  /** Is the app answering? (A cheap TCP connect: the VM's address doesn't exist while it's stopped.) */
  function appReachable() {
    return new Promise((resolve) => {
      const s = net.connect({ host: upstream.host, port: upstream.port });
      const done = (ok) => {
        s.destroy();
        resolve(ok);
      };
      s.setTimeout(CONNECT_TIMEOUT_MS, () => done(false));
      s.once('connect', () => done(true));
      s.once('error', () => done(false));
    });
  }

  /** Current state; with `wake`, also starts a stopped VM (at most once per START_RETRY_MS). */
  async function state(wake) {
    if (await appReachable()) {
      downUntil = 0;
      return 'ready';
    }
    downUntil = Date.now() + DOWN_CACHE_MS;
    const status = await compute.status();
    if (status === 'STOPPING' || status === 'SUSPENDING') return wake ? 'stopping' : 'asleep';
    if (status === 'TERMINATED' || status === 'STOPPED' || status === 'SUSPENDED') {
      if (!wake) return 'asleep';
      if (Date.now() - lastStart > START_RETRY_MS) {
        lastStart = Date.now();
        log('starting the VM', { status });
        await compute.start(status);
      }
      return 'starting';
    }
    // PROVISIONING / STAGING / RUNNING (booting, or the app is still coming up).
    return wake ? 'starting' : 'asleep';
  }

  function sleepPage(req, res, st) {
    const wantsHtml = req.method === 'GET' && (req.headers.accept ?? '').includes('text/html');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('retry-after', '10');
    if (!wantsHtml) {
      res.writeHead(503, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: st === 'asleep' ? 'OpenPad is not running right now.' : 'OpenPad is starting, please retry in a moment.' }));
    }
    res.writeHead(503, { 'content-type': 'text/html; charset=utf-8' });
    if (st === 'asleep') {
      return res.end(page('OpenPad isn\'t open yet', `<h1>This interview room isn't open yet</h1>
<p id="state">${STATE_MESSAGE.asleep}</p><p>This page continues by itself once your interviewer opens it.</p>
<p><small><a href="/_openpad/wake">Staff: start OpenPad</a></small></p>`, pollScript));
    }
    return res.end(page('Starting OpenPad…', `<div class="spin"></div><h1>Starting OpenPad…</h1><p id="state">${STATE_MESSAGE[st]}</p>`, pollScript));
  }

  async function wakeForm(req, res) {
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(page('Start OpenPad', `<h1>Start OpenPad</h1><p>Enter the wake key once on this browser. It is remembered, so afterwards opening OpenPad starts it by itself.</p>
<form method="post" action="/_openpad/wake"><input type="password" name="key" autocomplete="current-password" placeholder="Wake key" required autofocus><button>Start</button></form>`));
    }
    if (req.method !== 'POST') {
      res.writeHead(405).end();
      return;
    }
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > MAX_WAKE_BODY) return res.writeHead(413).end();
    }
    const key = new URLSearchParams(body).get('key') ?? '';
    if (!safeEqual(key, wakeKey)) {
      log('wrong wake key', { ip: clientIp(req) });
      res.writeHead(403, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(page('Start OpenPad', '<h1>Wrong wake key</h1><p><a href="/_openpad/wake">Try again</a></p>'));
    }
    log('wake key accepted', { ip: clientIp(req) });
    res.writeHead(303, {
      location: '/',
      'set-cookie': `${COOKIE}=${token}; Path=/; Max-Age=${180 * 86400}; HttpOnly; Secure; SameSite=Lax`,
      'cache-control': 'no-store',
    });
    res.end();
    await state(true).catch((e) => log('wake failed', { error: String(e) }));
  }

  function proxy(req, res) {
    const up = http.request({ host: upstream.host, port: upstream.port, method: req.method, path: req.url, headers: forwardHeaders(req), setHost: false });
    let connected = false;
    const timer = setTimeout(() => !connected && up.destroy(new Error('connect timeout')), CONNECT_TIMEOUT_MS);
    up.once('socket', (s) => s.once('connect', () => { connected = true; clearTimeout(timer); }));
    up.on('response', (r) => {
      res.writeHead(r.statusCode ?? 502, r.rawHeaders);
      r.pipe(res);
    });
    up.on('error', async () => {
      clearTimeout(timer);
      if (res.headersSent) return res.destroy();
      if (!connected) {
        downUntil = Date.now() + DOWN_CACHE_MS;
        try {
          return sleepPage(req, res, await state(hasWakeCookie(req)));
        } catch (e) {
          log('status check failed', { error: String(e) });
        }
      }
      res.writeHead(502, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'OpenPad is unavailable.' }));
    });
    req.pipe(up);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const path = (req.url ?? '/').split('?')[0];
      if (path === '/_openpad/wake') return await wakeForm(req, res);
      if (path === '/_openpad/status') {
        const st = await state(hasWakeCookie(req));
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        return res.end(JSON.stringify({ state: st, message: STATE_MESSAGE[st] }));
      }
      // The app's idle check is for the VM itself, never through the public URL.
      if (path.startsWith('/internal/')) return res.writeHead(404).end();
      if (Date.now() < downUntil) return sleepPage(req, res, await state(hasWakeCookie(req)));
      return proxy(req, res);
    } catch (e) {
      log('request failed', { error: String(e) });
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'OpenPad is unavailable.' }));
    }
  });

  // WebSockets: pass the upgrade through as raw bytes once the app accepts the connection.
  server.on('upgrade', (req, socket, head) => {
    const path = (req.url ?? '/').split('?')[0];
    const refuse = () => socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    if (path.startsWith('/internal/') || Date.now() < downUntil) return refuse();
    const up = net.connect({ host: upstream.host, port: upstream.port });
    up.setTimeout(CONNECT_TIMEOUT_MS, () => up.destroy(new Error('connect timeout')));
    up.once('connect', () => {
      up.setTimeout(0);
      const h = forwardHeaders(req);
      let headText = `${req.method} ${req.url} HTTP/1.1\r\n`;
      for (let i = 0; i < h.length; i += 2) headText += `${h[i]}: ${h[i + 1]}\r\n`;
      up.write(headText + '\r\n');
      if (head?.length) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    up.on('error', () => {
      if (!socket.destroyed) refuse();
    });
    socket.on('error', () => up.destroy());
    socket.on('close', () => up.destroy());
    up.on('close', () => socket.destroy());
  });

  return server;
}

/** Compute Engine client using the Cloud Run service's identity (metadata server). */
export function gceCompute({ project, zone, instance }) {
  const base = `https://compute.googleapis.com/compute/v1/projects/${project}/zones/${zone}/instances/${instance}`;
  async function accessToken() {
    const r = await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', { headers: { 'Metadata-Flavor': 'Google' } });
    if (!r.ok) throw new Error(`metadata token: ${r.status}`);
    return (await r.json()).access_token;
  }
  async function call(method, suffix = '') {
    const r = await fetch(base + suffix, { method, headers: { authorization: `Bearer ${await accessToken()}` } });
    if (!r.ok) throw new Error(`compute ${method} ${suffix || 'get'}: ${r.status} ${(await r.text()).slice(0, 300)}`);
    return r.json();
  }
  return {
    async status() {
      return (await call('GET')).status;
    },
    async start(status) {
      await call('POST', status === 'SUSPENDED' ? '/resume' : '/start');
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const log = (message, extra = {}) => console.log(JSON.stringify({ severity: 'INFO', message, ...extra }));
  const server = createWaker({
    upstream: { host: env.UPSTREAM_HOST, port: Number(env.UPSTREAM_PORT ?? 8080) },
    compute: gceCompute({ project: env.PROJECT_ID, zone: env.ZONE, instance: env.INSTANCE }),
    wakeKey: env.WAKE_KEY,
    log,
  });
  // Cloud Run's maximum request timeout is an hour; WebSocket clients reconnect after that.
  server.requestTimeout = 0;
  server.listen(Number(env.PORT ?? 8080), () => log('waker listening'));
}
