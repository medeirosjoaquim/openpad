// Language definitions: how source + tests are laid out and run inside the sandbox.
// Everything here is trusted (authored by us); only `code` and `tests` come from users.
//
// Test mode and hidden tests
// --------------------------
// The candidate's code and the tests share one process (the tests call the candidate's functions),
// and the candidate's code runs as the same uid as the harness. So that a candidate can't simply read
// hidden tests or print fake results, every language follows the same scheme:
//
//   - the tests travel in .op/tests (or are compiled into a separate directory), and a trusted bootstrap
//     reads them and deletes them from disk BEFORE any candidate code runs. They are never part of a
//     source file or module the candidate's code can read back (fs, __file__, arguments.callee...).
//   - every result line is signed: "<hex HMAC-SHA256(key, json)> <json>". The per-run key is in
//     .op/key, which the bootstrap also reads and deletes before candidate code runs. The executor
//     drops unsigned lines (writing to fd 3 directly does nothing) and marks tests that never reported
//     a result as failed (exiting early can't hide failures).
//
// This stops the casual and the scripted attacks. It is not a proof against a determined candidate:
// code inside the same process can still inspect its own memory (/proc/self/mem, Python's gc and
// frames, Java reflection) or redefine equality (__eq__, Object.is) to fool assertions. Such code is
// visible in the shared editor and stored with every run.

export type Language = 'javascript' | 'typescript' | 'python' | 'java';
export type Mode = 'run' | 'test';

export const LANGUAGES: Language[] = ['javascript', 'typescript', 'python', 'java'];

export interface LanguageLimits {
  image: 'node' | 'python' | 'java';
  timeoutSec: number;
  memoryMb: number;
  pids: number;
}

export const LIMITS: Record<Language, LanguageLimits> = {
  javascript: { image: 'node', timeoutSec: 10, memoryMb: 256, pids: 64 },
  typescript: { image: 'node', timeoutSec: 10, memoryMb: 256, pids: 64 },
  python: { image: 'python', timeoutSec: 10, memoryMb: 256, pids: 64 },
  java: { image: 'java', timeoutSec: 20, memoryMb: 768, pids: 256 },
};

export interface Plan {
  files: Record<string, string>;
  run: string;
}

// ---------------------------------------------------------------- JavaScript / TypeScript
// Body of a strict function compiled by the bootstrap AFTER the candidate's code has run as a classic
// script, so the tests see the candidate's top-level declarations but the candidate can't see the tests.
// Parameters: __op_report, __op_Promise, __op_setTimeout, __op_now (captured before candidate code ran).
const JS_HARNESS = String.raw`"use strict";
var __op_tests = [];
function test(name, fn) { __op_tests.push({ name: String(name), fn: fn }); }
var it = test;
function __op_fmt(v) { try { return typeof v === 'string' ? JSON.stringify(v) : (v === undefined ? 'undefined' : JSON.stringify(v, (k, x) => typeof x === 'bigint' ? x.toString() + 'n' : x)); } catch (e) { return String(v); } }
function __op_eq(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (a instanceof Map && b instanceof Map) { if (a.size !== b.size) return false; for (const [k, v] of a) if (!b.has(k) || !__op_eq(v, b.get(k))) return false; return true; }
  if (a instanceof Set && b instanceof Set) { if (a.size !== b.size) return false; for (const v of a) if (!b.has(v)) return false; return true; }
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!Object.prototype.hasOwnProperty.call(b, k) || !__op_eq(a[k], b[k])) return false;
  return true;
}
function __op_fail(msg) { const e = new Error(msg); e.name = 'AssertionError'; throw e; }
var assert = {
  equal(actual, expected, msg) { if (!__op_eq(actual, expected)) __op_fail(msg || ('expected ' + __op_fmt(expected) + ', got ' + __op_fmt(actual))); },
  notEqual(actual, expected, msg) { if (__op_eq(actual, expected)) __op_fail(msg || ('expected value to differ from ' + __op_fmt(expected))); },
  ok(value, msg) { if (!value) __op_fail(msg || ('expected truthy value, got ' + __op_fmt(value))); },
  throws(fn, msg) { let threw = false; try { fn(); } catch (e) { threw = true; } if (!threw) __op_fail(msg || 'expected function to throw'); },
};
assert.deepEqual = assert.equal; assert.strictEqual = assert.equal;
function expect(actual) {
  return {
    toBe(e) { if (!Object.is(actual, e)) __op_fail('expected ' + __op_fmt(e) + ', got ' + __op_fmt(actual)); },
    toEqual(e) { assert.equal(actual, e); },
    toBeTruthy() { assert.ok(actual); },
    toBeFalsy() { if (actual) __op_fail('expected falsy value, got ' + __op_fmt(actual)); },
    toThrow() { assert.throws(actual); },
    toBeCloseTo(e, digits) { const d = digits === undefined ? 2 : digits; if (!(Math.abs(e - actual) < Math.pow(10, -d) / 2)) __op_fail('expected ' + actual + ' to be close to ' + e); },
  };
}
`;

const JS_RUNNER = String.raw`
;(async () => {
  __op_report({ plan: __op_tests.map((t) => t.name) });
  for (let i = 0; i < __op_tests.length; i++) {
    const t = __op_tests[i];
    const start = __op_now();
    let r;
    try {
      await __op_Promise.race([
        __op_Promise.resolve().then(() => t.fn()),
        new __op_Promise((_, rej) => __op_setTimeout(() => rej(new Error('test timed out after 5000ms')), 5000).unref()),
      ]);
      r = { i, name: t.name, passed: true };
    } catch (e) {
      r = { i, name: t.name, passed: false, error: e && e.message !== undefined ? (e.name && e.name !== 'Error' && e.name !== 'AssertionError' ? e.name + ': ' : '') + e.message : String(e) };
    }
    r.durationMs = Math.round((__op_now() - start) * 100) / 100;
    __op_report(r);
  }
  __op_report({ done: __op_tests.length });
})();
`;

/** Test-mode entry point (CommonJS, strict). Run as: node .op/boot.cjs main.js */
const JS_BOOT = String.raw`'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Mod = require('node:module');
const { createHmac } = require('node:crypto');

const take = (p) => { const s = fs.readFileSync(p, 'utf8'); fs.rmSync(p); return s; };
const key = take('.op/key');
let tests = take('.op/tests');

const main = path.resolve(process.argv[2]);
const strip = main.endsWith('.ts') ? (src) => Mod.stripTypeScriptTypes(src, { mode: 'transform' }) : (src) => src;
const fail = (what, e) => {
  process.stderr.write('openpad: ' + what + ': ' + (e && e.name ? e.name + ': ' : '') + (e && e.message !== undefined ? e.message : String(e)) + '\n');
  process.exit(1);
};

// Captured before any candidate code runs.
const writeSync = fs.writeSync;
const stringify = JSON.stringify;
const report = (obj) => {
  const line = stringify(obj);
  try { writeSync(3, createHmac('sha256', key).update(line).digest('hex') + ' ' + line + '\n'); } catch {}
};
const P = Promise;
const later = setTimeout;
const now = performance.now.bind(performance);

// Compile the tests now (errors are reported without echoing hidden test source), then drop the text.
let suite;
try {
  suite = vm.compileFunction(strip(__HARNESS__ + '\n' + tests + '\n' + __RUNNER__), ['__op_report', '__op_Promise', '__op_setTimeout', '__op_now'], { filename: 'tests' });
} catch (e) {
  fail('the tests do not compile', e);
}
tests = null;

// The candidate's code runs as a classic script, not inside a module wrapper, so there is no
// arguments.callee whose source could be printed. CommonJS-style globals keep require() working.
const req = Mod.createRequire(main);
const mod = { exports: {}, filename: main, id: '.', path: path.dirname(main), require: req };
Object.assign(globalThis, { require: req, module: mod, exports: mod.exports, __filename: main, __dirname: path.dirname(main) });
const source = strip(fs.readFileSync(main, 'utf8'));
new vm.Script(source, { filename: main, importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER }).runInThisContext();

try {
  suite(report, P, later, now);
} catch (e) {
  fail('the tests failed to start', e);
}
`.replace('__HARNESS__', () => JSON.stringify(JS_HARNESS)).replace('__RUNNER__', () => JSON.stringify(JS_RUNNER));

const NODE_FLAGS = '--max-old-space-size=160 --disable-warning=ExperimentalWarning';

function jsPlan(lang: 'javascript' | 'typescript', mode: Mode, code: string, tests: string, key: string): Plan {
  const file = lang === 'typescript' ? 'main.ts' : 'main.js';
  if (mode === 'run') {
    const flags = lang === 'typescript' ? `${NODE_FLAGS} --experimental-transform-types` : NODE_FLAGS;
    return { files: { [file]: code }, run: `exec node ${flags} ${file}\n` };
  }
  return {
    files: { [file]: code, '.op/tests': tests, '.op/key': key, '.op/boot.cjs': JS_BOOT },
    run: `exec node ${NODE_FLAGS} .op/boot.cjs ${file}\n`,
  };
}

// ---------------------------------------------------------------- Python
// Executed in the candidate's module namespace after the candidate's code has run.
const PY_HARNESS = String.raw`
__op_tests = []
def test(name):
    def __op_deco(fn):
        __op_tests.append((str(name), fn))
        return fn
    return __op_deco
def assert_equal(actual, expected, msg=None):
    if actual != expected:
        raise AssertionError(msg or "expected %r, got %r" % (expected, actual))
def assert_true(value, msg=None):
    if not value:
        raise AssertionError(msg or "expected truthy value, got %r" % (value,))
def assert_raises(exc_type, fn, *args, **kwargs):
    try:
        fn(*args, **kwargs)
    except exc_type:
        return
    raise AssertionError("expected %s to be raised" % exc_type.__name__)
`;

const PY_RUNNER = String.raw`
def __op_run(report, perf):
    report({"plan": [n for n, _ in __op_tests]})
    for i, (name, fn) in enumerate(__op_tests):
        start = perf()
        try:
            fn()
            r = {"i": i, "name": name, "passed": True}
        except AssertionError as e:
            r = {"i": i, "name": name, "passed": False, "error": str(e) or "assertion failed"}
        except BaseException as e:
            r = {"i": i, "name": name, "passed": False, "error": "%s: %s" % (type(e).__name__, e)}
        r["durationMs"] = round((perf() - start) * 1000, 2)
        report(r)
    report({"done": len(__op_tests)})
__op_run(__op_report, __op_perf)
`;

/** Test-mode entry point. Run as: python3 -I -B .op/boot.py */
const PY_BOOT = String.raw`
def _openpad_boot():
    import builtins, hmac, json, os, sys, time, traceback, types

    def take(p):
        with open(p, encoding="utf-8") as f:
            s = f.read()
        os.remove(p)
        return s

    key = take(".op/key").encode()
    tests = take(".op/tests")

    # Captured before any candidate code runs.
    hmac_new, dumps, write, perf = hmac.new, json.dumps, os.write, time.perf_counter

    def report(obj):
        line = dumps(obj)
        try:
            write(3, (hmac_new(key, line.encode(), "sha256").hexdigest() + " " + line + "\n").encode())
        except OSError:
            pass

    # Compile the tests now (errors are reported without echoing hidden test source), then drop the text.
    try:
        suite = compile(__HARNESS__ + tests + __RUNNER__, "<tests>", "exec")
    except SyntaxError as e:
        print("openpad: the tests do not compile: %s" % e.msg, file=sys.stderr)
        sys.exit(1)
    del tests

    path = os.path.abspath("main.py")
    module = types.ModuleType("__main__")
    module.__file__ = path
    module.__builtins__ = builtins
    sys.modules["__main__"] = module
    ns = module.__dict__
    with open(path, encoding="utf-8") as f:
        source = f.read()
    try:
        code = compile(source, path, "exec")
    except SyntaxError as e:
        traceback.print_exception(type(e), e, None)
        sys.exit(1)
    try:
        exec(code, ns)
    except SystemExit:
        raise
    except BaseException as e:
        traceback.print_exception(type(e), e, e.__traceback__.tb_next)
        sys.exit(1)

    ns["__op_report"], ns["__op_perf"] = report, perf
    try:
        exec(suite, ns)
    except SystemExit:
        raise
    except BaseException as e:
        print("openpad: the tests failed to start: %s: %s" % (type(e).__name__, e), file=sys.stderr)
        sys.exit(1)

_openpad_boot()
`.replace('__HARNESS__', () => JSON.stringify(PY_HARNESS)).replace('__RUNNER__', () => JSON.stringify(PY_RUNNER));

function pyPlan(mode: Mode, code: string, tests: string, key: string): Plan {
  if (mode === 'run') return { files: { 'main.py': code }, run: 'exec python3 -I -B main.py\n' };
  return {
    files: { 'main.py': code, '.op/tests': tests, '.op/key': key, '.op/boot.py': PY_BOOT },
    run: 'exec python3 -I -B .op/boot.py\n',
  };
}

// ---------------------------------------------------------------- Java
// Only test() calls made by the Tests class itself, on the main thread, outside another test, are
// accepted, so the candidate's code can't register and "pass" tests of its own.
const JAVA_SUITE = String.raw`
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

public abstract class TestSuite {
    public interface Body { void run() throws Throwable; }
    private static final StackWalker WALKER = StackWalker.getInstance(StackWalker.Option.RETAIN_CLASS_REFERENCE);
    private static Mac mac;
    private static PrintStream results;
    private static Class<?> official;
    private static Thread mainThread;
    private static boolean started, inTest;
    private static int next;

    public abstract void run() throws Throwable;

    /** Called once by OpenPadMain before any candidate code is loaded. */
    static synchronized void begin(byte[] key, Class<?> tests) throws Exception {
        if (mac != null) throw new IllegalStateException("already started");
        Mac m = Mac.getInstance("HmacSHA256");
        m.init(new SecretKeySpec(key, "HmacSHA256"));
        mac = m;
        official = tests;
        mainThread = Thread.currentThread();
        results = new PrintStream(new FileOutputStream("/proc/self/fd/3"), true, "UTF-8");
    }

    static void runSuite(TestSuite suite) throws Throwable {
        synchronized (TestSuite.class) {
            if (started || suite.getClass() != official || Thread.currentThread() != mainThread) throw new IllegalStateException("not allowed");
            started = true;
        }
        emit("{\"start\":true}");
        suite.run();
        emit("{\"done\":" + next + "}");
    }

    private static synchronized void emit(String json) {
        byte[] sig = mac.doFinal(json.getBytes(StandardCharsets.UTF_8));
        StringBuilder hex = new StringBuilder();
        for (byte b : sig) hex.append(String.format("%02x", b));
        results.println(hex + " " + json);
    }

    private static String esc(String s) {
        StringBuilder b = new StringBuilder();
        for (char c : s.toCharArray()) {
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '\t': b.append("\\t"); break;
                default: if (c < 0x20) b.append(String.format("\\u%04x", (int) c)); else b.append(c);
            }
        }
        return b.toString();
    }

    protected void test(String name, Body body) {
        Class<?> caller = WALKER.getCallerClass();
        if (!started || inTest || Thread.currentThread() != mainThread || caller.getNestHost() != official) {
            throw new IllegalStateException("test() can only be called by the test suite");
        }
        long start = System.nanoTime();
        String error = null;
        inTest = true;
        try { body.run(); }
        catch (AssertionError e) { error = e.getMessage() == null ? "assertion failed" : e.getMessage(); }
        catch (Throwable e) { error = e.toString(); }
        finally { inTest = false; }
        double ms = Math.round((System.nanoTime() - start) / 10000.0) / 100.0;
        emit("{\"i\":" + (next++) + ",\"name\":\"" + esc(String.valueOf(name)) + "\",\"passed\":" + (error == null)
            + (error == null ? "" : ",\"error\":\"" + esc(error) + "\"") + ",\"durationMs\":" + ms + "}");
    }

    private static String fmt(Object o) {
        if (o == null) return "null";
        if (o instanceof Object[]) return Arrays.deepToString((Object[]) o);
        if (o instanceof int[]) return Arrays.toString((int[]) o);
        if (o instanceof long[]) return Arrays.toString((long[]) o);
        if (o instanceof double[]) return Arrays.toString((double[]) o);
        if (o instanceof char[]) return Arrays.toString((char[]) o);
        if (o instanceof boolean[]) return Arrays.toString((boolean[]) o);
        if (o instanceof String) return "\"" + o + "\"";
        return String.valueOf(o);
    }

    protected static void assertEquals(Object expected, Object actual) {
        if (!Objects.deepEquals(expected, actual))
            throw new AssertionError("expected " + fmt(expected) + ", got " + fmt(actual));
    }
    protected static void assertEquals(long expected, long actual) {
        if (expected != actual) throw new AssertionError("expected " + expected + ", got " + actual);
    }
    protected static void assertEquals(double expected, double actual, double delta) {
        if (Math.abs(expected - actual) > delta) throw new AssertionError("expected " + expected + ", got " + actual);
    }
    protected static void assertTrue(boolean c) { if (!c) throw new AssertionError("expected true"); }
    protected static void assertFalse(boolean c) { if (c) throw new AssertionError("expected false"); }
    protected static void fail(String msg) { throw new AssertionError(msg); }
}
`;

// Loads every compiled test class (without initialising it), deletes the class files and the key,
// and only then lets the tests (and through them the candidate's code) run.
const JAVA_MAIN = String.raw`
import java.nio.file.*;
import java.util.*;

public class OpenPadMain {
    public static void main(String[] args) throws Throwable {
        Path keyFile = Path.of(".op/key");
        byte[] key = Files.readAllBytes(keyFile);
        Files.delete(keyFile);
        Path dir = Path.of("tout");
        List<Path> files;
        try (var s = Files.walk(dir)) { files = s.filter(p -> p.toString().endsWith(".class")).toList(); }
        ClassLoader loader = OpenPadMain.class.getClassLoader();
        Class<?> tests = null;
        for (Path f : files) {
            String rel = dir.relativize(f).toString();
            String name = rel.substring(0, rel.length() - ".class".length()).replace('/', '.');
            Class<?> c = Class.forName(name, false, loader);
            if (name.equals("Tests")) tests = c;
        }
        for (Path f : files) Files.delete(f);
        if (tests == null || !TestSuite.class.isAssignableFrom(tests)) {
            System.err.println("openpad: the tests must declare: public class Tests extends TestSuite");
            System.exit(1);
        }
        TestSuite.begin(key, tests);
        Arrays.fill(key, (byte) 0);
        TestSuite suite = (TestSuite) tests.getDeclaredConstructor().newInstance();
        TestSuite.runSuite(suite);
        System.out.flush();
    }
}
`;

const JVM_FLAGS = '-XX:+UseSerialGC -XX:TieredStopAtLevel=1 -XX:-UsePerfData -Xss1m -XX:MaxRAMPercentage=60';
const JAVAC_FLAGS = '-J-XX:+UseSerialGC -J-XX:TieredStopAtLevel=1 -J-XX:-UsePerfData -encoding UTF-8 -nowarn -proc:none';

function javaPlan(mode: Mode, code: string, tests: string, key: string): Plan {
  if (mode === 'run') {
    return {
      files: { 'Main.java': code },
      run: `javac ${JAVAC_FLAGS} -d out Main.java 1>&2 || exit 100\nexec java ${JVM_FLAGS} -cp out Main\n`,
    };
  }
  return {
    files: {
      'Main.java': code,
      'TestSuite.java': JAVA_SUITE,
      'OpenPadMain.java': JAVA_MAIN,
      '.op/Tests.java': tests,
      '.op/key': key,
    },
    // The tests compile on their own, into their own directory, with compact diagnostics (no echoed
    // source lines), and their source is deleted before the JVM starts.
    run: [
      `javac ${JAVAC_FLAGS} -d out Main.java TestSuite.java OpenPadMain.java 1>&2 || exit 100`,
      `javac ${JAVAC_FLAGS} -XDrawDiagnostics -cp out -d tout .op/Tests.java 1>&2; rc=$?`,
      'rm -f .op/Tests.java',
      '[ "$rc" -eq 0 ] || { echo "openpad: the tests do not compile against this code" >&2; exit 100; }',
      `exec java ${JVM_FLAGS} -cp out:tout OpenPadMain`,
      '',
    ].join('\n'),
  };
}

/** `key` is the per-run secret that signs test results (see the top of this file). */
export function buildPlan(language: Language, mode: Mode, code: string, tests: string, key: string): Plan {
  switch (language) {
    case 'javascript':
    case 'typescript':
      return jsPlan(language, mode, code, tests, key);
    case 'python':
      return pyPlan(mode, code, tests, key);
    case 'java':
      return javaPlan(mode, code, tests, key);
  }
}
