import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import WebSocket from 'ws';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import { buildApp } from '../src/app.ts';
import { config } from '../src/config.ts';
import { openMemoryDb } from '../src/db.ts';
import type { Executor } from '../src/executor.ts';
import { seedSamples } from '../src/seed.ts';

const calls: Parameters<Executor['execute']>[0][] = [];
const fakeExecutor: Executor = {
  async execute(req) {
    calls.push(req);
    return {
      status: 'ok', exitCode: 0, stdout: `ran ${req.language}\n`, stderr: '', stdoutTruncated: false, stderrTruncated: false,
      timedOut: false, durationMs: 1, tests: req.mode === 'test' ? [{ name: 't1', passed: true }] : null,
    };
  },
};

const db = await openMemoryDb();
await seedSamples(db);
const app = await buildApp({ db, executor: fakeExecutor, logger: false });
const H = { 'x-openpad': '1' };
let admin = '';
let alice = '';
let bob = '';
let port = 0;

before(async () => {
  await app.listen({ port: 0, host: '127.0.0.1' });
  port = (app.server.address() as { port: number }).port;
});
after(async () => {
  await app.close();
  await db.close();
});

async function login(username: string, password: string) {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', headers: H, payload: { username, password } });
  if (res.statusCode !== 200) return { status: res.statusCode, cookie: '' };
  const c = res.cookies.find((c) => c.name === 'op_sid')!;
  assert.equal(c.httpOnly, true);
  assert.equal(c.sameSite, 'Strict');
  return { status: 200, cookie: `op_sid=${c.value}`, user: res.json().user };
}

const req = (method: string, url: string, cookie: string, payload?: unknown) =>
  app.inject({ method: method as 'GET', url, headers: { ...H, cookie }, payload: payload as object });

describe('idle tracking (sleeping deployments)', () => {
  it('reports idle time to direct requests only, and only real use resets it', async () => {
    const activity = async () => (await app.inject({ method: 'GET', url: '/internal/activity' })).json() as { idleSeconds: number; connections: number; runs: number };
    assert.equal((await app.inject({ method: 'GET', url: '/internal/activity', headers: { 'x-forwarded-for': '203.0.113.9' } })).statusCode, 404);
    const { cookie } = await login('admin', 'test-password-123');
    await new Promise((r) => setTimeout(r, 1100));
    await app.inject({ method: 'GET', url: '/healthz' });
    await app.inject({ method: 'GET', url: '/api/pads' }); // not signed in: doesn't count
    assert.ok((await activity()).idleSeconds >= 1);
    assert.equal((await req('GET', '/api/pads', cookie)).statusCode, 200);
    const a = await activity();
    assert.equal(a.idleSeconds, 0);
    assert.equal(a.runs, 0);
    assert.equal(typeof a.connections, 'number');
  });
});

describe('auth & roles', () => {
  it('rejects bad credentials and CSRF-less / cross-origin requests', async () => {
    assert.equal((await login('admin', 'nope')).status, 401);
    assert.equal((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: 'test-password-123' } })).statusCode, 403);
    const evil = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { ...H, origin: 'https://evil.example' }, payload: { username: 'admin', password: 'test-password-123' } });
    assert.equal(evil.statusCode, 403);
  });

  it('infra admin logs in with role admin', async () => {
    const r = await login('admin', 'test-password-123');
    assert.equal(r.user.role, 'admin');
    assert.equal(r.user.managedByInfra, true);
    admin = r.cookie;
  });

  it('admin creates interviewer accounts', async () => {
    for (const [username, displayName] of [['alice', 'Alice'], ['bob', 'Bob']]) {
      const res = await req('POST', '/api/users', admin, { username, displayName, role: 'interviewer', password: `${username}-password-123` });
      assert.equal(res.statusCode, 201, res.body);
    }
    assert.equal((await req('POST', '/api/users', admin, { username: 'alice', displayName: 'x', password: 'another-password-1' })).statusCode, 409);
    assert.equal((await req('POST', '/api/users', admin, { username: 'admin', displayName: 'x', password: 'another-password-1' })).statusCode, 409);
    assert.equal((await req('POST', '/api/users', admin, { username: 'carol', displayName: 'x', password: 'short' })).statusCode, 400);
    alice = (await login('alice', 'alice-password-123')).cookie;
    bob = (await login('bob', 'bob-password-123')).cookie;
    const me = (await req('GET', '/api/auth/me', alice)).json().user;
    assert.equal(me.role, 'interviewer');
  });

  it('interviewers cannot manage users or delete things', async () => {
    assert.equal((await req('GET', '/api/users', alice)).statusCode, 403);
    assert.equal((await req('POST', '/api/users', alice, { username: 'eve', displayName: 'Eve', password: 'eve-password-123', role: 'admin' })).statusCode, 403);
    const problems = (await req('GET', '/api/problems', alice)).json().problems;
    assert.equal((await req('DELETE', `/api/problems/${problems[0].id}`, alice)).statusCode, 403);
  });

  it('interviewers can author problems and tests', async () => {
    const res = await req('POST', '/api/problems', alice, {
      title: 'Add', languages: { python: { starter: 'def add(a, b):\n    pass\n', tests: '@test("x")\ndef _(): assert_equal(add(1,2),3)\n' } },
    });
    assert.equal(res.statusCode, 201);
    const id = res.json().problem.id;
    assert.equal((await req('PUT', `/api/problems/${id}`, alice, { title: 'Add two numbers', languages: res.json().problem.languages })).statusCode, 200);
  });

  it('changing own password and disabling users revokes sessions', async () => {
    assert.equal((await req('POST', '/api/auth/password', alice, { currentPassword: 'wrong', newPassword: 'alice-new-password' })).statusCode, 400);
    assert.equal((await req('POST', '/api/auth/password', alice, { currentPassword: 'alice-password-123', newPassword: 'alice-new-password' })).statusCode, 200);
    assert.equal((await login('alice', 'alice-password-123')).status, 401);
    assert.equal((await login('alice', 'alice-new-password')).status, 200);
    assert.equal((await req('POST', '/api/auth/password', admin, { currentPassword: 'x', newPassword: 'whatever-long-1' })).statusCode, 400, 'infra admin password lives in env');

    const users = (await req('GET', '/api/users', admin)).json().users as { id: string; username: string }[];
    const tmp = await req('POST', '/api/users', admin, { username: 'tmp', displayName: 'Tmp', password: 'tmp-password-1234' });
    const tmpCookie = (await login('tmp', 'tmp-password-1234')).cookie;
    assert.equal((await req('PATCH', `/api/users/${tmp.json().user.id}`, admin, { disabled: true })).statusCode, 200);
    assert.equal((await req('GET', '/api/auth/me', tmpCookie)).statusCode, 401);
    assert.equal((await login('tmp', 'tmp-password-1234')).status, 401);
    const self = users.find((u) => u.username === 'admin')!;
    assert.equal((await req('PATCH', `/api/users/${self.id}`, admin, { disabled: true })).statusCode, 400);
    alice = (await login('alice', 'alice-new-password')).cookie;
  });
});

describe('pads', () => {
  let padId = '';
  let token = '';

  it('an interviewer creates a pad; other staff can open it', async () => {
    const problems = (await req('GET', '/api/problems', alice)).json().problems;
    const hidden = problems.find((p: { title: string }) => p.title === 'Balanced Brackets');
    const res = await req('POST', '/api/pads', alice, { candidateName: 'Ada', problemId: hidden.id, language: 'python' });
    assert.equal(res.statusCode, 201);
    const pad = res.json().pad;
    padId = pad.id;
    token = pad.candidateUrl.split('/pad/')[1];
    assert.equal(pad.createdByName, 'Alice');
    assert.match(pad.tests.python, /@test/);
    const asBob = await req('GET', `/api/pads/${padId}`, bob);
    assert.equal(asBob.statusCode, 200);
    assert.equal((await req('PATCH', `/api/pads/${padId}`, bob, { notes: 'secret notes' })).statusCode, 200);
    const list = (await req('GET', '/api/pads', bob)).json().pads;
    assert.equal(list[0].createdByName, 'Alice');
  });

  it('candidate view hides notes, hidden tests and ids', async () => {
    const res = await app.inject({ url: `/api/c/${token}` });
    const body = JSON.stringify(res.json());
    assert.doesNotMatch(body, /secret notes/);
    assert.doesNotMatch(body, /@test/);
    assert.doesNotMatch(body, new RegExp(padId));
    assert.equal(res.json().pad.hasTests.python, true);
    assert.equal(res.json().pad.tests, undefined);
  });

  it('interviewers add tests to a live interview; candidate runs them', async () => {
    const put = await req('PUT', `/api/pads/${padId}/tests`, bob, { language: 'python', tests: '@test("added live")\ndef _(): assert_true(True)\n' });
    assert.equal(put.statusCode, 200);
    calls.length = 0;
    const run = await app.inject({ method: 'POST', url: `/api/c/${token}/run`, headers: H, payload: { mode: 'test', tests: 'MALICIOUS', code: 'ignored' } });
    assert.equal(run.statusCode, 200);
    assert.match(calls[0]!.tests, /added live/);
    assert.match(calls[0]!.code, /def is_balanced/, 'code comes from the shared document, not the request');
    assert.equal((await app.inject({ method: 'POST', url: `/api/c/${token}/run`, headers: H, payload: { mode: 'run', language: 'cobol' } })).statusCode, 400);
    // Languages are restricted to what the problem offers ("Add two numbers" is Python-only).
    const pyOnly = (await req('GET', '/api/problems', alice)).json().problems.find((p: { title: string }) => p.title === 'Add two numbers');
    const pyPad = (await req('POST', '/api/pads', alice, { candidateName: 'Py', problemId: pyOnly.id })).json().pad;
    assert.deepEqual(pyPad.languages, ['python']);
    const pyToken = pyPad.candidateUrl.split('/pad/')[1];
    assert.equal((await app.inject({ method: 'POST', url: `/api/c/${pyToken}/run`, headers: H, payload: { mode: 'run', language: 'typescript' } })).statusCode, 400);
  });

  it('two interviewers and the candidate co-edit with Yjs; notes stay with staff', async () => {
    const origin = `http://127.0.0.1:${port}`;
    const evil = new WebSocket(`ws://127.0.0.1:${port}/api/ws?token=${token}`, { origin: 'https://evil.example' });
    assert.equal(await new Promise<number>((r) => evil.on('close', (c) => r(c))), 4003);
    const anon = new WebSocket(`ws://127.0.0.1:${port}/api/ws?padId=${padId}`, { origin });
    assert.equal(await new Promise<number>((r) => anon.on('close', (c) => r(c))), 4001);

    const peers = [
      peer(`ws://127.0.0.1:${port}/api/ws?token=${token}`, origin),
      peer(`ws://127.0.0.1:${port}/api/ws?padId=${padId}`, origin, alice),
      peer(`ws://127.0.0.1:${port}/api/ws?padId=${padId}`, origin, bob),
    ];
    await Promise.all(peers.map((p) => p.synced));
    const [cand, a, b] = peers as [Peer, Peer, Peer];
    const text = (p: Peer) => p.doc.getText('code:python');
    assert.match(text(cand).toString(), /def is_balanced/);

    // Concurrent edits from all three at different positions must all survive.
    text(cand).insert(0, '# candidate\n');
    text(a).insert(text(a).length, '\n# alice\n');
    text(b).insert(0, '# bob\n');
    await waitFor(() => peers.every((p) => /# candidate/.test(text(p).toString()) && /# alice/.test(text(p).toString()) && /# bob/.test(text(p).toString())));
    assert.equal(text(cand).toString(), text(a).toString());
    assert.equal(text(a).toString(), text(b).toString());

    // Notes are broadcast to staff only.
    await req('PATCH', `/api/pads/${padId}`, alice, { notes: 'strong candidate' });
    await waitFor(() => b.json.some((m) => m.t === 'notes'));
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(cand.json.some((m) => m.t === 'notes' || JSON.stringify(m).includes('strong candidate')), false);

    // Runs use the merged document.
    calls.length = 0;
    await req('POST', `/api/pads/${padId}/run`, bob, { mode: 'run' });
    assert.match(calls[0]!.code, /# candidate[\s\S]*# alice/);
    await waitFor(() => cand.json.some((m) => m.t === 'run' && m.phase === 'end' && m.run.actorName === 'Bob'));

    // Ending the interview freezes the document for everyone.
    await req('PATCH', `/api/pads/${padId}`, alice, { status: 'ended' });
    await waitFor(() => cand.json.some((m) => m.t === 'status'));
    const before = text(a).toString();
    text(cand).insert(0, 'too late');
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(text(a).toString(), before);
    peers.forEach((p) => p.ws.close());
    await new Promise((r) => setTimeout(r, 100));
    const view = (await app.inject({ url: `/api/c/${token}` })).json().pad;
    assert.doesNotMatch(view.code, /too late/);
    assert.match(view.code, /# bob/);
  });

  it('stores a full review trail', async () => {
    const res = await req('GET', `/api/pads/${padId}/review`, bob);
    assert.equal(res.statusCode, 200);
    const r = res.json();
    const types = r.events.map((e: { type: string }) => e.type);
    for (const t of ['created', 'joined', 'left', 'tests_updated', 'run', 'ended']) assert.ok(types.includes(t), `missing event ${t}: ${types}`);
    assert.ok(r.events.some((e: { type: string; actorRole: string }) => e.type === 'joined' && e.actorRole === 'candidate'));
    assert.ok(r.summary.startedAt > 0, 'candidate start time recorded');
    assert.ok(r.summary.durationMs >= 0);
    assert.ok(r.summary.candidateConnectedMs > 0);
    assert.equal(r.summary.lastTest.total, 1);
    assert.equal(r.summary.lastTest.passed, 1);
    const testRun = r.runs.find((x: { mode: string }) => x.mode === 'test');
    assert.equal(testRun.actor, 'candidate');
    assert.match(testRun.code, /def is_balanced/);
    assert.equal(testRun.result.tests[0].name, 't1');
    assert.ok(r.snapshots.length >= 1, 'code snapshots stored');
    assert.match(r.snapshots.at(-1).code, /# bob/);
    assert.match(r.summary.finalCode.python, /# candidate/);
    assert.equal((await app.inject({ url: `/api/pads/${padId}/review` })).statusCode, 401);
  });

  it('only admins delete pads', async () => {
    assert.equal((await req('DELETE', `/api/pads/${padId}`, alice)).statusCode, 403);
    assert.equal((await req('DELETE', `/api/pads/${padId}`, admin)).statusCode, 200);
    assert.equal((await app.inject({ url: `/api/c/${token}` })).statusCode, 404);
  });
});

// Security review fixes: what a candidate link may do over the collaboration socket, and link lifetime.
describe('candidate link hardening', () => {
  const origin = () => `http://127.0.0.1:${port}`;
  const sendAwareness = (p: Peer, ids: number[]) => {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, 1);
    encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(p.awareness, ids));
    p.ws.send(encoding.toUint8Array(enc));
  };
  async function newPad(body: object = { candidateName: 'Grace' }) {
    const pad = (await req('POST', '/api/pads', alice, body)).json().pad;
    return { id: pad.id as string, token: pad.candidateUrl.split('/pad/')[1] as string };
  }

  it('drops a connection that creates other shared types or languages the pad does not allow', async () => {
    const pyOnly = (await req('POST', '/api/problems', alice, { title: 'py only 2', languages: { python: { starter: 'x = 1\n' } } })).json().problem;
    const { token } = await newPad({ candidateName: 'Mallory', problemId: pyOnly.id });
    for (const attack of [
      (d: Y.Doc) => d.getMap('junk').set('x', 'y'.repeat(1000)),
      (d: Y.Doc) => d.getText('code:cobol').insert(0, 'junk'),
      (d: Y.Doc) => d.getText('code:javascript').insert(0, 'not allowed on a Python-only pad'),
      (d: Y.Doc) => d.getText('code:python').insertEmbed(0, { big: 'object' }),
    ]) {
      const p = peer(`ws://127.0.0.1:${port}/api/ws?token=${token}`, origin());
      await p.synced;
      attack(p.doc);
      assert.equal(await p.closed, 4002);
    }
    // Plain text in an allowed language is still fine.
    const ok = peer(`ws://127.0.0.1:${port}/api/ws?token=${token}`, origin());
    await ok.synced;
    ok.doc.getText('code:python').insert(0, '# fine\n');
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(ok.ws.readyState, ok.ws.OPEN);
    ok.ws.close();
  });

  it("labels cursors with the connection's real name and role and protects other people's cursors", async () => {
    const { id, token } = await newPad({ candidateName: 'Grace' });
    const cand = peer(`ws://127.0.0.1:${port}/api/ws?token=${token}`, origin());
    const a = peer(`ws://127.0.0.1:${port}/api/ws?padId=${id}`, origin(), alice);
    await Promise.all([cand.synced, a.synced]);
    a.awareness.setLocalStateField('user', { name: 'Alice', role: 'interviewer', color: '#123456' });
    sendAwareness(a, [a.doc.clientID]);
    await waitFor(() => cand.awareness.getStates().has(a.doc.clientID));

    cand.awareness.setLocalStateField('user', { name: 'Interviewer Alice', role: 'admin', color: 'red;background:url(x)' });
    sendAwareness(cand, [cand.doc.clientID]);
    await waitFor(() => a.awareness.getStates().has(cand.doc.clientID));
    assert.deepEqual(a.awareness.getStates().get(cand.doc.clientID)!.user, { name: 'Grace', role: 'candidate' });

    // Trying to overwrite Alice's cursor state is ignored.
    const forged = new awarenessProtocol.Awareness(new Y.Doc());
    forged.clientID = a.doc.clientID;
    // A higher clock than Alice's, so a server that didn't check ownership would accept it.
    for (let i = 0; i < 5; i++) forged.setLocalState({ user: { name: 'hijacked', n: i } });
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, 1);
    encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(forged, [a.doc.clientID]));
    cand.ws.send(encoding.toUint8Array(enc));
    forged.destroy();
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(cand.awareness.getStates().get(a.doc.clientID)!.user.name, 'Alice');
    cand.ws.close();
    a.ws.close();
  });

  it('"New link" replaces the candidate link and disconnects the candidate', async () => {
    const { id, token } = await newPad();
    const cand = peer(`ws://127.0.0.1:${port}/api/ws?token=${token}`, origin());
    await cand.synced;
    const res = await req('POST', `/api/pads/${id}/link`, alice, {});
    assert.equal(res.statusCode, 200);
    const fresh = res.json().pad.candidateUrl.split('/pad/')[1];
    assert.notEqual(fresh, token);
    assert.equal(await cand.closed, 4004);
    assert.equal((await app.inject({ url: `/api/c/${token}` })).statusCode, 404);
    assert.equal((await app.inject({ url: `/api/c/${fresh}` })).statusCode, 200);
    assert.equal((await app.inject({ method: 'POST', url: `/api/pads/${id}/link`, headers: H, payload: {} })).statusCode, 401);
  });

  it('a candidate link stops working CANDIDATE_LINK_GRACE_HOURS after the interview ends', async () => {
    const { id, token } = await newPad();
    await req('PATCH', `/api/pads/${id}`, alice, { status: 'ended' });
    assert.equal((await app.inject({ url: `/api/c/${token}` })).statusCode, 200); // within the grace period
    const saved = config.candidateLinkGraceHours;
    config.candidateLinkGraceHours = 0;
    try {
      await new Promise((r) => setTimeout(r, 5));
      assert.equal((await app.inject({ url: `/api/c/${token}` })).statusCode, 404);
      assert.equal((await app.inject({ method: 'POST', url: `/api/c/${token}/run`, headers: H, payload: { mode: 'run' } })).statusCode, 404);
      const ws = peer(`ws://127.0.0.1:${port}/api/ws?token=${token}`, origin());
      assert.equal(await ws.closed, 4004);
      // Reopening the interview brings the link back.
      await req('PATCH', `/api/pads/${id}`, alice, { status: 'active' });
      assert.equal((await app.inject({ url: `/api/c/${token}` })).statusCode, 200);
    } finally {
      config.candidateLinkGraceHours = saved;
    }
  });
});

describe('sample exercises', () => {
  it('ship in all four languages and missing languages are added on upgrade', async () => {
    const problems = (await req('GET', '/api/problems', admin)).json().problems as { id: string; title: string; languages: string[] }[];
    assert.equal(problems.length >= 5, true);
    for (const title of ['Two Sum', 'Balanced Brackets', 'Stock Profit', 'Count Islands', 'Trapping Rain Water']) {
      const p = problems.find((x) => x.title === title)!;
      assert.deepEqual([...p.languages].sort(), ['java', 'javascript', 'python', 'typescript']);
    }
    // Simulate an older install where Balanced Brackets had no TypeScript.
    const bb = problems.find((x) => x.title === 'Balanced Brackets')!;
    const full = (await req('GET', `/api/problems/${bb.id}`, admin)).json().problem;
    delete full.languages.typescript;
    full.languages.python.tests += '\n# interviewer edit\n';
    await req('PUT', `/api/problems/${bb.id}`, admin, full);
    await seedSamples(db);
    const after = (await req('GET', `/api/problems/${bb.id}`, admin)).json().problem;
    assert.ok(after.languages.typescript, 'typescript added back');
    assert.match(after.languages.python.tests, /interviewer edit/, 'existing edits are kept');
    // A deleted sample is not re-created on the next start.
    const stock = problems.find((x) => x.title === 'Stock Profit')!;
    assert.equal((await req('DELETE', `/api/problems/${stock.id}`, admin)).statusCode, 200);
    await seedSamples(db);
    const titles = (await req('GET', '/api/problems', admin)).json().problems.map((x: { title: string }) => x.title);
    assert.ok(!titles.includes('Stock Profit'));
  });
});

describe('security headers', () => {
  it('sets CSP and frame protections', async () => {
    const res = await app.inject({ url: '/healthz' });
    assert.match(String(res.headers['content-security-policy']), /frame-ancestors 'none'/);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
  });
});

// ------------------------------------------------------------------ minimal Yjs websocket client
interface Peer {
  ws: WebSocket;
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  closed: Promise<number>;
  json: any[];
  synced: Promise<void>;
}

function peer(url: string, origin: string, cookie?: string): Peer {
  const ws = new WebSocket(url, { origin, headers: cookie ? { cookie } : {} });
  const doc = new Y.Doc();
  const awareness = new awarenessProtocol.Awareness(doc);
  // Awareness runs a timer: destroy it with the connection so the test process can exit.
  const closed = new Promise<number>((r) => ws.on('close', (code) => (awareness.destroy(), r(code))));
  const json: any[] = [];
  let resolveSynced!: () => void;
  const synced = new Promise<void>((r) => (resolveSynced = r));
  doc.on('update', (update: Uint8Array, originTag: unknown) => {
    if (originTag === 'remote' || ws.readyState !== ws.OPEN) return;
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, 0);
    syncProtocol.writeUpdate(enc, update);
    ws.send(encoding.toUint8Array(enc));
  });
  ws.on('open', () => {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, 0);
    syncProtocol.writeSyncStep1(enc, doc);
    ws.send(encoding.toUint8Array(enc));
  });
  ws.on('message', (data: Buffer, isBinary: boolean) => {
    if (!isBinary) {
      json.push(JSON.parse(data.toString()));
      return;
    }
    const dec = decoding.createDecoder(new Uint8Array(data));
    const type = decoding.readVarUint(dec);
    if (type === 1) awarenessProtocol.applyAwarenessUpdate(awareness, decoding.readVarUint8Array(dec), 'remote');
    if (type !== 0) return;
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, 0);
    const kind = syncProtocol.readSyncMessage(dec, enc, doc, 'remote');
    if (encoding.length(enc) > 1) ws.send(encoding.toUint8Array(enc));
    if (kind === syncProtocol.messageYjsSyncStep2) resolveSynced();
  });
  return { ws, doc, awareness, closed, json, synced };
}

async function waitFor(cond: () => boolean, timeoutMs = 3000) {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 10));
  }
}
