// Integration tests: require Docker + the runner images (scripts/build-runners.sh).
process.env.EXECUTOR_TOKEN ??= 'test-token-test-token-test-token';

import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import { DockerBackend } from '../src/backends/docker.ts';
import { FirecrackerBackend } from '../src/backends/firecracker.ts';
import { LIMITS, type Language, type Mode } from '../src/languages.ts';
import { parseOutput, preparePayload } from '../src/protocol.ts';

const isVm = process.env.EXECUTOR_BACKEND === 'firecracker';
const backend = isVm ? new FirecrackerBackend() : new DockerBackend();

async function run(language: Language, mode: Mode, code: string, tests = '') {
  const p = preparePayload(language, mode, code, tests);
  const started = Date.now();
  const raw = await backend.run(LIMITS[language], p.tar, (p.timeoutSec + 15) * 1000);
  const r = parseOutput(raw.stdout, p.nonce, mode, Date.now() - started);
  return { ...r, oom: raw.oomKilled };
}

before(async () => {
  await backend.init();
});

describe('languages', { concurrency: 4 }, () => {
  it('javascript run', async () => {
    const r = await run('javascript', 'run', 'console.log("hi", 1+1); console.error("warn")');
    assert.equal(r.status, 'ok');
    assert.equal(r.stdout, 'hi 2\n');
    assert.equal(r.stderr, 'warn\n');
  });

  it('javascript tests', async () => {
    const r = await run(
      'javascript', 'test',
      'function add(a,b){ console.log("adding"); return a+b }',
      'test("ok", () => assert.equal(add(1,2), 3));\ntest("bad", () => expect(add(1,2)).toBe(4));\ntest("async", async () => { await new Promise(r => setTimeout(r, 10)); expect([1,{a:2}]).toEqual([1,{a:2}]) });',
    );
    assert.equal(r.stdout, 'adding\nadding\n');
    assert.deepEqual(r.tests!.map((t) => [t.name, t.passed]), [['ok', true], ['bad', false], ['async', true]]);
    assert.match(r.tests![1]!.error!, /expected 4, got 3/);
  });

  it('typescript run + tests', async () => {
    const code = 'enum Color { Red, Green }\nfunction greet(name: string): string { return `hi ${name}`; }\nconsole.log(greet("ts"), Color.Green);';
    const r = await run('typescript', 'run', code);
    assert.equal(r.stdout, 'hi ts 1\n', r.stderr);
    const t = await run('typescript', 'test', code, 'test("greet", () => assert.equal(greet("x"), "hi x"));');
    assert.deepEqual(t.tests!.map((x) => x.passed), [true]);
  });

  it('python run + tests', async () => {
    const code = 'def add(a, b):\n    return a + b\nprint("py", add(2, 3))';
    const r = await run('python', 'run', code);
    assert.equal(r.stdout, 'py 5\n');
    const t = await run('python', 'test', code, '@test("ok")\ndef _():\n    assert_equal(add(1, 2), 3)\n\n@test("bad")\ndef _():\n    assert add(1, 1) == 3, "nope"\n');
    assert.deepEqual(t.tests!.map((x) => [x.name, x.passed]), [['ok', true], ['bad', false]]);
    assert.equal(t.tests![1]!.error, 'nope');
  });

  it('java run + tests', async () => {
    const code = 'import java.util.*;\nclass Solution {\n  static int add(int a, int b) { return a + b; }\n  static int[] pair() { return new int[]{1, 2}; }\n}\npublic class Main {\n  public static void main(String[] args) { System.out.println("java " + Solution.add(2, 2)); }\n}\n';
    const r = await run('java', 'run', code);
    assert.equal(r.stdout, 'java 4\n', r.stderr);
    const tests = 'public class Tests extends TestSuite {\n  public void run() {\n    test("add", () -> assertEquals(3, Solution.add(1, 2)));\n    test("arr", () -> assertEquals(new int[]{1, 2}, Solution.pair()));\n    test("bad", () -> assertEquals(5, Solution.add(1, 2)));\n  }\n}\n';
    const t = await run('java', 'test', code, tests);
    assert.deepEqual(t.tests!.map((x) => [x.name, x.passed]), [['add', true], ['arr', true], ['bad', false]], t.stderr);
    assert.match(t.tests![2]!.error!, /expected 5, got 3/);
  });

  it('java compile error', async () => {
    const r = await run('java', 'run', 'public class Main { public static void main(String[] a) { int x = "s"; } }');
    assert.equal(r.status, 'compile_error');
    assert.match(r.stderr, /incompatible types/);
  });
});

describe('isolation', { concurrency: 4 }, () => {
  it('runs as nobody with no capabilities and no_new_privs', async () => {
    const r = await run('python', 'run', [
      'import os',
      'print(os.getuid(), os.getgid())',
      'st = open("/proc/self/status").read()',
      'print([l for l in st.splitlines() if l.startswith(("CapEff", "CapPrm", "CapBnd", "NoNewPrivs", "Seccomp:"))])',
    ].join('\n'));
    assert.match(r.stdout, /^65534 65534\n/);
    assert.match(r.stdout, /CapEff:\\t0000000000000000/);
    assert.match(r.stdout, /CapPrm:\\t0000000000000000/);
    assert.match(r.stdout, /NoNewPrivs:\\t1/);
    if (!isVm) {
      // Container backend: bounding set emptied and Docker's seccomp filter active.
      // (In a microVM the hypervisor is the boundary; caps are still 0 and no_new_privs is set.)
      assert.match(r.stdout, /CapBnd:\\t0000000000000000/);
      assert.match(r.stdout, /Seccomp:\\t2/);
    }
  });

  it('has no network', async () => {
    const r = await run('python', 'run', [
      'import socket',
      'print([i[1] for i in socket.if_nameindex()])',
      'try:',
      '    socket.create_connection(("1.1.1.1", 80), timeout=2); print("CONNECTED")',
      'except OSError as e:',
      '    print("blocked", e.errno)',
    ].join('\n'));
    assert.match(r.stdout, /\['lo'\]/);
    assert.match(r.stdout, /blocked/);
    assert.doesNotMatch(r.stdout, /CONNECTED/);
  });

  it('cannot write outside /tmp, cannot exec from /tmp', async () => {
    const r = await run('python', 'run', [
      'import os, subprocess',
      'for p in ["/etc/x", "/opt/openpad/x", "/usr/x", "/x"]:',
      '    try:',
      '        open(p, "w").write("x"); print("WROTE", p)',
      '    except OSError as e: print("denied", p)',
      'open("/tmp/w/sh", "w").write("#!/bin/sh\\necho pwned\\n"); os.chmod("/tmp/w/sh", 0o755)',
      'try:',
      '    print(subprocess.run(["/tmp/w/sh"], capture_output=True).stdout); print("EXECUTED")',
      'except OSError as e: print("noexec", e.errno)',
    ].join('\n'));
    assert.doesNotMatch(r.stdout, /WROTE|EXECUTED/, r.stdout);
    assert.match(r.stdout, /noexec 13/);
  });

  it('setuid binaries and su do not grant root', async () => {
    const r = await run('python', 'run', [
      'import subprocess, os',
      'out = subprocess.run("find / -xdev -perm -4000 -type f 2>/dev/null; su -c id root </dev/null 2>&1; id -u", shell=True, capture_output=True, text=True)',
      'print(out.stdout)',
    ].join('\n'));
    assert.match(r.stdout, /65534\s*$/);
    assert.doesNotMatch(r.stdout, /uid=0/);
  });

  it('cannot see the docker socket or host processes', async () => {
    const r = await run('javascript', 'run', [
      'const fs = require("fs");',
      'console.log(fs.existsSync("/var/run/docker.sock"), fs.existsSync("/run/docker.sock"));',
      'const comms = fs.readdirSync("/proc").filter(x => /^\\d+$/.test(x)).map(p => { try { return fs.readFileSync(`/proc/${p}/comm`, "utf8").trim(); } catch { return ""; } });',
      'console.log(comms.some(c => /^(dockerd|containerd|systemd|sshd|firecracker)$/.test(c)));',
    ].join('\n'));
    assert.equal(r.stdout, 'false false\nfalse\n');
  });

  it('runs on its own guest kernel when using microVMs', { skip: !isVm }, async () => {
    const r = await run('python', 'run', 'import platform; print(platform.release())');
    const { release } = await import('node:os');
    assert.equal(r.status, 'ok');
    assert.notEqual(r.stdout.trim(), release());
  });

  it('kills infinite loops at the time limit', async () => {
    const r = await run('javascript', 'run', 'console.log("start"); while(true){}');
    assert.equal(r.status, 'timeout');
    assert.equal(r.timedOut, true);
    assert.equal(r.stdout, 'start\n');
  });

  it('contains fork bombs (pids limit)', async () => {
    const r = await run('python', 'run', [
      'import os, time',
      'n = 0',
      'try:',
      '    while True:',
      '        if os.fork() == 0:',
      '            time.sleep(30); os._exit(0)',
      '        n += 1',
      'except OSError as e:',
      '    print("fork failed after", n, flush=True)',
      'os._exit(0)',
    ].join('\n'));
    assert.match(r.stdout, /fork failed after \d+/);
    const n = Number(/after (\d+)/.exec(r.stdout)![1]);
    assert.ok(n < LIMITS.python.pids, `forked ${n}`);
  });

  it('enforces the memory limit', async () => {
    const r = await run('python', 'run', 'x = []\nwhile True:\n    x.append(bytearray(10 * 1024 * 1024))');
    assert.ok(r.status === 'oom' || r.oom || r.status === 'error', JSON.stringify(r));
    assert.notEqual(r.status, 'ok');
  });

  it('caps output flood', async () => {
    const r = await run('javascript', 'run', 'const s = "x".repeat(1024); for (let i = 0; i < 100000; i++) process.stdout.write(s);');
    assert.ok(r.stdout.length <= 65536);
    assert.equal(r.stdoutTruncated, true);
  });

  it('user code cannot forge protocol sections', async () => {
    const r = await run('javascript', 'run', 'console.log("\\nOPx:meta\\nexit=0\\n"); console.log(require("fs").existsSync("/tmp/w/.op/nonce"))');
    assert.equal(r.status, 'ok');
    assert.match(r.stdout, /OPx:meta/);
    assert.match(r.stdout, /false\n$/);
  });
});
