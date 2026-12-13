import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createWaker } from './waker.mjs';

const KEY = 'test-wake-key-0123456789';

/** A stand-in for the OpenPad app: echoes requests, and echoes bytes on WebSocket upgrades. */
function fakeApp() {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, headers: req.headers });
    res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'a=1' });
    res.end(JSON.stringify({ url: req.url, xff: req.headers['x-forwarded-for'], proto: req.headers['x-forwarded-proto'], host: req.headers.host }));
  });
  server.on('upgrade', (req, socket) => {
    seen.push({ url: req.url, headers: req.headers });
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    socket.on('data', (d) => socket.write(d));
    socket.on('end', () => socket.end());
  });
  return { server, seen };
}

function fakeCompute(initial) {
  const c = { status: initial, starts: [], async status_() {} };
  return {
    c,
    compute: {
      async status() { return c.status; },
      async start(s) { c.starts.push(s); c.status = 'STAGING'; },
    },
  };
}

const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
async function freePort() {
  const s = net.createServer();
  const p = await listen(s);
  await new Promise((r) => s.close(r));
  return p;
}

function post(port, path, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method: 'POST', agent: false, headers: { 'content-type': 'application/x-www-form-urlencoded' } }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode, headers: { get: (k) => res.headers[k] ?? null } }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

/** Plain http.get (fetch can't set Host) without keep-alive. */
function get(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path, headers, agent: false }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode, headers: { get: (k) => res.headers[k] ?? null }, text }));
    }).on('error', reject);
  });
}

describe('waker: VM awake', () => {
  let app, waker, port;
  before(async () => {
    app = fakeApp();
    const upPort = await listen(app.server);
    waker = createWaker({ upstream: { host: '127.0.0.1', port: upPort }, compute: fakeCompute('RUNNING').compute, wakeKey: KEY });
    port = await listen(waker);
  });
  after(() => { waker.closeAllConnections(); waker.close(); app.server.closeAllConnections(); app.server.close(); });

  it('proxies requests with our forwarding headers, replacing the client\'s', async () => {
    const r = await get(port, '/api/pads?x=1', { 'x-forwarded-for': '6.6.6.6, 203.0.113.7', 'x-forwarded-proto': 'http', host: 'pad.example.com' });
    assert.equal(r.status, 200);
    assert.deepEqual(JSON.parse(r.text), { url: '/api/pads?x=1', xff: '203.0.113.7', proto: 'https', host: 'pad.example.com' });
    assert.deepEqual(r.headers.get('set-cookie'), ['a=1']);
  });

  it('never forwards the internal idle check', async () => {
    app.seen.length = 0;
    assert.equal((await get(port, '/internal/activity')).status, 404);
    assert.equal(app.seen.length, 0);
  });

  it('passes WebSocket upgrades through', async () => {
    const s = net.connect(port, '127.0.0.1');
    await new Promise((r) => s.once('connect', r));
    s.write('GET /api/ws?padId=1 HTTP/1.1\r\nHost: pad.example.com\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nX-Forwarded-For: 198.51.100.4\r\n\r\n');
    let buf = '';
    s.on('data', (d) => { buf += d; });
    await waitFor(() => buf.includes('101 Switching'));
    s.write('ping-bytes');
    await waitFor(() => buf.includes('ping-bytes'));
    s.destroy();
    assert.equal(app.seen.at(-1).headers['x-forwarded-for'], '198.51.100.4');
    assert.equal(app.seen.at(-1).headers['x-forwarded-proto'], 'https');
  });
});

describe('waker: VM asleep', () => {
  let waker, port, c;
  before(async () => {
    const f = fakeCompute('TERMINATED');
    c = f.c;
    waker = createWaker({ upstream: { host: '127.0.0.1', port: await freePort() }, compute: f.compute, wakeKey: KEY });
    port = await listen(waker);
  });
  after(() => { waker.closeAllConnections(); waker.close(); });

  it('shows candidates a waiting page and does not start the VM', async () => {
    const r = await get(port, '/pad/abc', { accept: 'text/html' });
    assert.equal(r.status, 503);
    assert.match(r.text, /isn't open yet/);
    const api = await get(port, '/api/c/abc');
    assert.equal(api.status, 503);
    assert.match(api.text, /not running/);
    const st = JSON.parse((await get(port, '/_openpad/status')).text);
    assert.equal(st.state, 'asleep');
    assert.deepEqual(c.starts, []);
  });

  it('refuses a wrong wake key', async () => {
    const r = await post(port, '/_openpad/wake', new URLSearchParams({ key: 'nope' }).toString());
    assert.equal(r.status, 403);
    assert.equal(r.headers.get('set-cookie'), null);
    assert.deepEqual(c.starts, []);
  });

  it('starts the VM for staff with the wake key, and remembers the browser', async () => {
    const r = await post(port, '/_openpad/wake', new URLSearchParams({ key: KEY }).toString());
    assert.equal(r.status, 303);
    const cookie = r.headers.get('set-cookie')[0];
    assert.match(cookie, /^op_wake=[\w-]+; Path=\/; Max-Age=\d+; HttpOnly; Secure; SameSite=Lax$/);
    assert.ok(!cookie.includes(KEY));
    await waitFor(() => c.starts.length === 1);
    assert.deepEqual(c.starts, ['TERMINATED']);

    // Later visits with the cookie wake it by themselves.
    c.status = 'TERMINATED';
    const jar = cookie.split(';')[0];
    const page = await get(port, '/', { accept: 'text/html', cookie: jar });
    assert.equal(page.status, 503);
    assert.match(page.text, /Starting OpenPad/);
    const st = JSON.parse((await get(port, '/_openpad/status', { cookie: jar })).text);
    assert.equal(st.state, 'starting');
    // Retried starts are rate limited.
    assert.equal(c.starts.length, 1);
  });

  it('refuses WebSocket upgrades while asleep', async () => {
    const s = net.connect(port, '127.0.0.1');
    await new Promise((r) => s.once('connect', r));
    s.write('GET /api/ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    let buf = '';
    s.on('data', (d) => { buf += d; });
    await waitFor(() => buf.includes('503'));
    s.destroy();
  });
});

async function waitFor(cond, ms = 3000) {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}
