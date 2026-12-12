// Language definitions: how source + tests are laid out and run inside the sandbox.
// Everything here is trusted (authored by us); only `code` and `tests` come from users.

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
// Harness is appended *after* the candidate code so line numbers in candidate stack traces stay correct.
const JS_HARNESS = String.raw`
;var __op_tests = [];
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
  const __fs = process.getBuiltinModule('node:fs');
  for (const t of __op_tests) {
    const start = performance.now();
    let r;
    try {
      await Promise.race([
        Promise.resolve().then(() => t.fn()),
        new Promise((_, rej) => setTimeout(() => rej(new Error('test timed out after 5000ms')), 5000).unref()),
      ]);
      r = { name: t.name, passed: true };
    } catch (e) {
      r = { name: t.name, passed: false, error: e && e.message !== undefined ? (e.name && e.name !== 'Error' && e.name !== 'AssertionError' ? e.name + ': ' : '') + e.message : String(e) };
    }
    r.durationMs = Math.round((performance.now() - start) * 100) / 100;
    try { __fs.writeSync(3, JSON.stringify(r) + '\n'); } catch {}
  }
})();
`;

function jsPlan(lang: 'javascript' | 'typescript', mode: Mode, code: string, tests: string): Plan {
  const file = lang === 'typescript' ? 'main.ts' : 'main.js';
  const source = mode === 'run' ? code : `${code}\n${JS_HARNESS}\n${tests}\n${JS_RUNNER}`;
  const flags = [
    '--max-old-space-size=160',
    '--disable-warning=ExperimentalWarning',
    lang === 'typescript' ? '--experimental-transform-types' : '',
  ].filter(Boolean).join(' ');
  return { files: { [file]: source }, run: `exec node ${flags} ${file}\n` };
}

// ---------------------------------------------------------------- Python
const PY_HARNESS = String.raw`
import json as __op_json, time as __op_time, os as __op_os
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
def __op_run():
    try:
        out = __op_os.fdopen(3, "w", buffering=1)
    except OSError:
        return
    for name, fn in __op_tests:
        start = __op_time.perf_counter()
        try:
            fn()
            r = {"name": name, "passed": True}
        except AssertionError as e:
            r = {"name": name, "passed": False, "error": str(e) or "assertion failed"}
        except BaseException as e:
            r = {"name": name, "passed": False, "error": "%s: %s" % (type(e).__name__, e)}
        r["durationMs"] = round((__op_time.perf_counter() - start) * 1000, 2)
        out.write(__op_json.dumps(r) + "\n")
__op_run()
`;

function pyPlan(mode: Mode, code: string, tests: string): Plan {
  const source = mode === 'run' ? code : `${code}\n${PY_HARNESS}\n${tests}\n${PY_RUNNER}`;
  return { files: { 'main.py': source }, run: 'exec python3 -I -B main.py\n' };
}

// ---------------------------------------------------------------- Java
const JAVA_SUITE = String.raw`
import java.io.*;
import java.util.*;

public abstract class TestSuite {
    public interface Body { void run() throws Throwable; }
    private static PrintStream results;
    static {
        try { results = new PrintStream(new FileOutputStream("/proc/self/fd/3"), true, "UTF-8"); }
        catch (Exception e) { results = null; }
    }
    public abstract void run() throws Throwable;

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
        long start = System.nanoTime();
        String error = null;
        try { body.run(); }
        catch (AssertionError e) { error = e.getMessage() == null ? "assertion failed" : e.getMessage(); }
        catch (Throwable e) { error = e.toString(); }
        double ms = Math.round((System.nanoTime() - start) / 10000.0) / 100.0;
        if (results != null) {
            results.println("{\"name\":\"" + esc(name) + "\",\"passed\":" + (error == null)
                + (error == null ? "" : ",\"error\":\"" + esc(error) + "\"") + ",\"durationMs\":" + ms + "}");
        }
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

const JAVA_MAIN = String.raw`
public class OpenPadMain {
    public static void main(String[] args) throws Throwable {
        new Tests().run();
        System.out.flush();
    }
}
`;

const JVM_FLAGS = '-XX:+UseSerialGC -XX:TieredStopAtLevel=1 -XX:-UsePerfData -Xss1m -XX:MaxRAMPercentage=60';
const JAVAC_FLAGS = '-J-XX:+UseSerialGC -J-XX:TieredStopAtLevel=1 -J-XX:-UsePerfData -encoding UTF-8 -nowarn -d out';

function javaPlan(mode: Mode, code: string, tests: string): Plan {
  if (mode === 'run') {
    return {
      files: { 'Main.java': code },
      run: `javac ${JAVAC_FLAGS} Main.java 1>&2 || exit 100\nexec java ${JVM_FLAGS} -cp out Main\n`,
    };
  }
  return {
    files: {
      'Main.java': code,
      'Tests.java': tests,
      'TestSuite.java': JAVA_SUITE,
      'OpenPadMain.java': JAVA_MAIN,
    },
    run: `javac ${JAVAC_FLAGS} Main.java Tests.java TestSuite.java OpenPadMain.java 1>&2 || exit 100\nexec java ${JVM_FLAGS} -cp out OpenPadMain\n`,
  };
}

export function buildPlan(language: Language, mode: Mode, code: string, tests: string): Plan {
  switch (language) {
    case 'javascript':
    case 'typescript':
      return jsPlan(language, mode, code, tests);
    case 'python':
      return pyPlan(mode, code, tests);
    case 'java':
      return javaPlan(mode, code, tests);
  }
}
