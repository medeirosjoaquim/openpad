#!/usr/bin/env python3
# Usage: python3 scripts/generate-sample-tests.py server/src/sample-tests.generated.ts
"""Generates three sample problems (20 tests each, 4 languages) as TypeScript source for server/src/samples.ts.
Expected values are computed by Python reference implementations, so every language shares the same truth."""
import json
import sys

# ------------------------------------------------------------------ references
def max_profit(p):
    best, lo = 0, float('inf')
    for x in p:
        lo = min(lo, x)
        best = max(best, x - lo)
    return best

def count_islands(grid):
    if not grid:
        return 0
    g = [list(r) for r in grid]
    R, C = len(g), len(g[0])
    n = 0
    for r in range(R):
        for c in range(C):
            if g[r][c] == '1':
                n += 1
                stack = [(r, c)]
                g[r][c] = '0'
                while stack:
                    y, x = stack.pop()
                    for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        ny, nx = y + dy, x + dx
                        if 0 <= ny < R and 0 <= nx < C and g[ny][nx] == '1':
                            g[ny][nx] = '0'
                            stack.append((ny, nx))
    return n

def trap(h):
    l, r, lm, rm, w = 0, len(h) - 1, 0, 0, 0
    while l < r:
        if h[l] < h[r]:
            lm = max(lm, h[l]); w += lm - h[l]; l += 1
        else:
            rm = max(rm, h[r]); w += rm - h[r]; r -= 1
    return w

# ------------------------------------------------------------------ cases
# A case is (name, value) for literal inputs or (name, Gen) for inputs built in each language.
class Gen:
    def __init__(self, value, js, py, java):
        self.value, self.js, self.py, self.java = value, js, py, java

N = 2000
stock_cases = [
    ("classic example", [7, 1, 5, 3, 6, 4]),
    ("prices only fall", [7, 6, 4, 3, 1]),
    ("single day", [5]),
    ("empty list", []),
    ("two days, profit", [1, 2]),
    ("two days, loss", [2, 1]),
    ("flat prices", [3, 3, 3, 3]),
    ("best buy is not the global minimum's neighbour", [2, 4, 1]),
    ("minimum after maximum", [3, 2, 6, 5, 0, 3]),
    ("peak at the end", [1, 2, 3, 4, 5]),
    ("dip then spike", [2, 1, 2, 1, 0, 1, 2]),
    ("several local peaks", [3, 3, 5, 0, 0, 3, 1, 4]),
    ("large values", [100000, 1, 100000]),
    ("buy on first day", [1, 9, 8, 7, 2]),
    ("sell on last day", [9, 8, 1, 2, 10]),
    ("zeros", [0, 0, 0]),
    ("zero then rise", [0, 5]),
    ("long rise (2000 days)", Gen(list(range(1, N + 1)),
        f"Array.from({{ length: {N} }}, (_, i) => i + 1)", f"list(range(1, {N + 1}))",
        f"java.util.stream.IntStream.rangeClosed(1, {N}).toArray()")),
    ("long fall (2000 days)", Gen(list(range(N, 0, -1)),
        f"Array.from({{ length: {N} }}, (_, i) => {N} - i)", f"list(range({N}, 0, -1))",
        f"java.util.stream.IntStream.range(0, {N}).map(i -> {N} - i).toArray()")),
    ("sawtooth (2000 days)", Gen([i % 10 for i in range(N)],
        f"Array.from({{ length: {N} }}, (_, i) => i % 10)", f"[i % 10 for i in range({N})]",
        f"java.util.stream.IntStream.range(0, {N}).map(i -> i % 10).toArray()")),
]

def checker(n):
    return ["".join("1" if (r + c) % 2 == 0 else "0" for c in range(n)) for r in range(n)]

island_cases = [
    ("single island", ["11110", "11010", "11000", "00000"]),
    ("three islands", ["11000", "11000", "00100", "00011"]),
    ("no land", ["000", "000"]),
    ("all land", ["111", "111", "111"]),
    ("single cell land", ["1"]),
    ("single cell water", ["0"]),
    ("empty grid", []),
    ("diagonals do not connect", ["101", "010", "101"]),
    ("one row", ["1011101"]),
    ("one column", ["1", "0", "1", "1", "0", "1"]),
    ("ring with lake", ["11111", "10001", "10101", "10001", "11111"]),
    ("snake", ["11111", "00001", "11111", "10000", "11111"]),
    ("comb", ["10101", "10101", "11111"]),
    ("separate corners", ["1001", "0000", "0000", "1001"]),
    ("u shape", ["101", "101", "111"]),
    ("many small islands", ["1010", "0101", "1010", "0101"]),
    ("wide grid", ["1100110011", "0000000000", "0110011001"]),
    ("checkerboard 40x40", Gen(checker(40),
        "Array.from({ length: 40 }, (_, r) => Array.from({ length: 40 }, (_, c) => ((r + c) % 2 === 0 ? '1' : '0')).join(''))",
        "[\"\".join(\"1\" if (r + c) % 2 == 0 else \"0\" for c in range(40)) for r in range(40)]",
        "checker(40)")),
    ("one big island 25x25", Gen(["1" * 25] * 25,
        "Array.from({ length: 25 }, () => '1'.repeat(25))", "[\"1\" * 25 for _ in range(25)]", "filled(25)")),
    ("stripes 30x30", Gen(["1" * 30 if r % 2 == 0 else "0" * 30 for r in range(30)],
        "Array.from({ length: 30 }, (_, r) => (r % 2 === 0 ? '1' : '0').repeat(30))",
        "[(\"1\" if r % 2 == 0 else \"0\") * 30 for r in range(30)]", "stripes(30)")),
]

trap_cases = [
    ("classic example", [0, 1, 0, 2, 1, 0, 1, 3, 2, 1, 2, 1]),
    ("deep basin", [4, 2, 0, 3, 2, 5]),
    ("empty", []),
    ("single bar", [5]),
    ("two bars", [2, 3]),
    ("flat", [3, 3, 3]),
    ("strictly increasing", [1, 2, 3, 4, 5]),
    ("strictly decreasing", [5, 4, 3, 2, 1]),
    ("simple valley", [3, 0, 3]),
    ("uneven walls", [5, 0, 2]),
    ("v shape", [5, 4, 3, 2, 1, 2, 3, 4, 5]),
    ("plateau valley", [4, 1, 1, 1, 4]),
    ("two pools", [3, 0, 3, 0, 3]),
    ("tall middle", [1, 0, 5, 0, 1]),
    ("zeros", [0, 0, 0, 0]),
    ("staircase with dip", [0, 2, 0, 4, 0, 6, 0, 4, 0, 2, 0]),
    ("large heights", [100000, 0, 100000]),
    ("wide valley (2000 bars)", Gen([N] + [0] * (N - 2) + [N],
        f"[{N}, ...new Array({N - 2}).fill(0), {N}]", f"[{N}] + [0] * {N - 2} + [{N}]", f"valley({N})")),
    ("pseudo-random terrain (2000 bars)", Gen([(i * 7919) % 100 for i in range(N)],
        f"Array.from({{ length: {N} }}, (_, i) => (i * 7919) % 100)", f"[(i * 7919) % 100 for i in range({N})]",
        f"java.util.stream.IntStream.range(0, {N}).map(i -> (i * 7919) % 100).toArray()")),
    ("mountain (2000 bars)", Gen([min(i, N - 1 - i) for i in range(N)],
        f"Array.from({{ length: {N} }}, (_, i) => Math.min(i, {N - 1} - i))", f"[min(i, {N - 1} - i) for i in range({N})]",
        f"java.util.stream.IntStream.range(0, {N}).map(i -> Math.min(i, {N - 1} - i)).toArray()")),
]
assert len(stock_cases) == 20 and len(island_cases) == 20 and len(trap_cases) == 20

# ------------------------------------------------------------------ literal rendering
def js_lit(v):
    return json.dumps(v)

def py_lit(v):
    return repr(v)

def java_lit(v, kind):
    if kind == "int[]":
        return "new int[]{" + ", ".join(map(str, v)) + "}"
    return "new String[]{" + ", ".join(json.dumps(s) for s in v) + "}"

def render(cases, ref, fn, java_kind, java_helpers=""):
    js, ts, py, java = [], [], [], []
    for name, inp in cases:
        value = inp.value if isinstance(inp, Gen) else inp
        exp = ref(value)
        jsi = inp.js if isinstance(inp, Gen) else js_lit(inp)
        pyi = inp.py if isinstance(inp, Gen) else py_lit(inp)
        jvi = inp.java if isinstance(inp, Gen) else java_lit(inp, java_kind)
        js.append(f'test({json.dumps(name)}, () => assert.equal({fn["js"]}({jsi}), {exp}));')
        ts.append(f'test({json.dumps(name)}, () => expect({fn["js"]}({jsi})).toBe({exp}));')
        py.append(f'@test({json.dumps(name)})\ndef _():\n    assert_equal({fn["py"]}({pyi}), {exp})\n')
        java.append(f'        test({json.dumps(name)}, () -> assertEquals({exp}, Solution.{fn["js"]}({jvi})));')
    java_src = "public class Tests extends TestSuite {\n    public void run() {\n" + "\n".join(java) + "\n    }\n" + java_helpers + "}\n"
    return {
        "javascript": "\n".join(js) + "\n",
        "typescript": "\n".join(ts) + "\n",
        "python": "\n".join(py),
        "java": java_src,
    }

island_helpers = """
    static String[] checker(int n) {
        String[] g = new String[n];
        for (int r = 0; r < n; r++) {
            StringBuilder b = new StringBuilder();
            for (int c = 0; c < n; c++) b.append((r + c) % 2 == 0 ? '1' : '0');
            g[r] = b.toString();
        }
        return g;
    }

    static String[] filled(int n) {
        String[] g = new String[n];
        java.util.Arrays.fill(g, "1".repeat(n));
        return g;
    }

    static String[] stripes(int n) {
        String[] g = new String[n];
        for (int r = 0; r < n; r++) g[r] = (r % 2 == 0 ? "1" : "0").repeat(n);
        return g;
    }
"""
trap_helpers = """
    static int[] valley(int n) {
        int[] h = new int[n];
        h[0] = n;
        h[n - 1] = n;
        return h;
    }
"""

tests = {
    "stock": render(stock_cases, max_profit, {"js": "maxProfit", "py": "max_profit"}, "int[]"),
    "islands": render(island_cases, count_islands, {"js": "countIslands", "py": "count_islands"}, "String[]", island_helpers),
    "trap": render(trap_cases, trap, {"js": "trapWater", "py": "trap_water"}, "int[]", trap_helpers),
}

def tsstr(s):
    # template literal-safe
    return "`" + s.replace("\\", "\\\\").replace("`", "\\`").replace("${", "\\${") + "`"

out = sys.argv[1]
with open(out, "w") as f:
    f.write("// GENERATED by scripts/generate-sample-tests.py. Do not edit by hand.\n\n")
    f.write("export const GENERATED_TESTS = {\n")
    for key, langs in tests.items():
        f.write(f"  {key}: {{\n")
        for lang, src in langs.items():
            f.write(f"    {lang}: {tsstr(src)},\n")
        f.write("  },\n")
    f.write("};\n")
print("ok", {k: {l: s.count('test(') for l, s in v.items()} for k, v in tests.items()})
