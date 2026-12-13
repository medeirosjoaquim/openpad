// Sample exercises seeded on first start. Pure data: also imported by the executor's test-suite.
import type { Language } from './executor.ts';
import type { ProblemInput } from './model.ts';
import { GENERATED_TESTS } from './sample-tests.generated.ts';

const twoSum: ProblemInput = {
  title: 'Two Sum',
  difficulty: 'easy',
  testsVisible: true,
  description: `Given an array of integers \`nums\` and an integer \`target\`, return the **indices** of the two numbers that add up to \`target\`.

You may assume each input has exactly one solution and you may not use the same element twice. Return the indices in increasing order.

### Example
\`\`\`
nums = [2, 7, 11, 15], target = 9  ->  [0, 1]
\`\`\`

Aim for better than O(n²).`,
  languages: {
    javascript: {
      starter: `/**
 * @param {number[]} nums
 * @param {number} target
 * @return {number[]}
 */
function twoSum(nums, target) {
  // your code here
}

console.log(twoSum([2, 7, 11, 15], 9));
`,
      tests: `test("basic example", () => {
  assert.equal(twoSum([2, 7, 11, 15], 9), [0, 1]);
});
test("answer at the end", () => {
  assert.equal(twoSum([3, 2, 4], 6), [1, 2]);
});
test("duplicates", () => {
  assert.equal(twoSum([3, 3], 6), [0, 1]);
});
test("negative numbers", () => {
  assert.equal(twoSum([-1, -2, -3, -4, -5], -8), [2, 4]);
});
`,
    },
    typescript: {
      starter: `function twoSum(nums: number[], target: number): number[] {
  // your code here
  return [];
}

console.log(twoSum([2, 7, 11, 15], 9));
`,
      tests: `test("basic example", () => {
  expect(twoSum([2, 7, 11, 15], 9)).toEqual([0, 1]);
});
test("answer at the end", () => {
  expect(twoSum([3, 2, 4], 6)).toEqual([1, 2]);
});
test("duplicates", () => {
  expect(twoSum([3, 3], 6)).toEqual([0, 1]);
});
test("negative numbers", () => {
  expect(twoSum([-1, -2, -3, -4, -5], -8)).toEqual([2, 4]);
});
`,
    },
    python: {
      starter: `def two_sum(nums: list[int], target: int) -> list[int]:
    # your code here
    pass


print(two_sum([2, 7, 11, 15], 9))
`,
      tests: `@test("basic example")
def _():
    assert_equal(two_sum([2, 7, 11, 15], 9), [0, 1])

@test("answer at the end")
def _():
    assert_equal(two_sum([3, 2, 4], 6), [1, 2])

@test("duplicates")
def _():
    assert_equal(two_sum([3, 3], 6), [0, 1])

@test("negative numbers")
def _():
    assert_equal(two_sum([-1, -2, -3, -4, -5], -8), [2, 4])
`,
    },
    java: {
      starter: `import java.util.*;

class Solution {
    public static int[] twoSum(int[] nums, int target) {
        // your code here
        return new int[0];
    }
}

public class Main {
    public static void main(String[] args) {
        System.out.println(Arrays.toString(Solution.twoSum(new int[]{2, 7, 11, 15}, 9)));
    }
}
`,
      tests: `public class Tests extends TestSuite {
    public void run() {
        test("basic example", () -> assertEquals(new int[]{0, 1}, Solution.twoSum(new int[]{2, 7, 11, 15}, 9)));
        test("answer at the end", () -> assertEquals(new int[]{1, 2}, Solution.twoSum(new int[]{3, 2, 4}, 6)));
        test("duplicates", () -> assertEquals(new int[]{0, 1}, Solution.twoSum(new int[]{3, 3}, 6)));
        test("negative numbers", () -> assertEquals(new int[]{2, 4}, Solution.twoSum(new int[]{-1, -2, -3, -4, -5}, -8)));
    }
}
`,
    },
  },
};

const parens: ProblemInput = {
  title: 'Balanced Brackets',
  difficulty: 'medium',
  testsVisible: false,
  description: `Write a function that returns \`true\` if a string's brackets \`()[]{}\` are balanced and correctly nested, and \`false\` otherwise. Other characters should be ignored.

### Examples
| input | output |
|---|---|
| \`"([]{})"\` | \`true\` |
| \`"(]"\` | \`false\` |
| \`"a(b)c"\` | \`true\` |

Some tests are hidden — think about edge cases.`,
  languages: {
    javascript: {
      starter: `function isBalanced(s) {
  // your code here
}

console.log(isBalanced("([]{})"));
`,
      tests: `test("simple", () => expect(isBalanced("()")).toBe(true));
test("nested", () => expect(isBalanced("([]{})")).toBe(true));
test("wrong order", () => expect(isBalanced("(]")).toBe(false));
test("unclosed", () => expect(isBalanced("((")).toBe(false));
test("extra closing", () => expect(isBalanced("())")).toBe(false));
test("ignores other chars", () => expect(isBalanced("a(b)c[d]")).toBe(true));
test("empty string", () => expect(isBalanced("")).toBe(true));
`,
    },
    typescript: {
      starter: `function isBalanced(s: string): boolean {
  // your code here
  return false;
}

console.log(isBalanced("([]{})"));
`,
      tests: `test("simple", () => expect(isBalanced("()")).toBe(true));
test("nested", () => expect(isBalanced("([]{})")).toBe(true));
test("wrong order", () => expect(isBalanced("(]")).toBe(false));
test("unclosed", () => expect(isBalanced("((")).toBe(false));
test("extra closing", () => expect(isBalanced("())")).toBe(false));
test("ignores other chars", () => expect(isBalanced("a(b)c[d]")).toBe(true));
test("empty string", () => expect(isBalanced("")).toBe(true));
`,
    },
    python: {
      starter: `def is_balanced(s: str) -> bool:
    # your code here
    pass


print(is_balanced("([]{})"))
`,
      tests: `@test("simple")
def _(): assert_equal(is_balanced("()"), True)

@test("nested")
def _(): assert_equal(is_balanced("([]{})"), True)

@test("wrong order")
def _(): assert_equal(is_balanced("(]"), False)

@test("unclosed")
def _(): assert_equal(is_balanced("(("), False)

@test("extra closing")
def _(): assert_equal(is_balanced("())"), False)

@test("ignores other chars")
def _(): assert_equal(is_balanced("a(b)c[d]"), True)

@test("empty string")
def _(): assert_equal(is_balanced(""), True)
`,
    },
    java: {
      starter: `import java.util.*;

class Solution {
    public static boolean isBalanced(String s) {
        // your code here
        return false;
    }
}

public class Main {
    public static void main(String[] args) {
        System.out.println(Solution.isBalanced("([]{})"));
    }
}
`,
      tests: `public class Tests extends TestSuite {
    public void run() {
        test("simple", () -> assertTrue(Solution.isBalanced("()")));
        test("nested", () -> assertTrue(Solution.isBalanced("([]{})")));
        test("wrong order", () -> assertFalse(Solution.isBalanced("(]")));
        test("unclosed", () -> assertFalse(Solution.isBalanced("((")));
        test("extra closing", () -> assertFalse(Solution.isBalanced("())")));
        test("ignores other chars", () -> assertTrue(Solution.isBalanced("a(b)c[d]")));
        test("empty string", () -> assertTrue(Solution.isBalanced("")));
    }
}
`,
    },
  },
};

// ------------------------------------------------------------------ Easy: Stock Profit
const stockProfit: ProblemInput = {
  title: 'Stock Profit',
  difficulty: 'easy',
  testsVisible: true,
  description: `You are given the closing price of a stock for a number of consecutive days, in order.

You may make **at most one trade**: buy one share on some day and sell it on a **later** day. Return the largest profit you can make. If no trade makes money (or there are fewer than two days), return \`0\`.

### Examples
| prices | result | why |
|---|---|---|
| \`[7, 1, 5, 3, 6, 4]\` | \`5\` | buy at 1, sell at 6 |
| \`[7, 6, 4, 3, 1]\` | \`0\` | the price only falls |
| \`[2, 4, 1]\` | \`2\` | buy at 2, sell at 4 (you can't sell before you buy) |

### Constraints
- \`0 <= prices.length <= 100 000\`
- \`0 <= prices[i] <= 100 000\`

### Things to discuss
- A brute-force solution checks every pair of days. Can you do it in a **single pass** with \`O(1)\` extra memory?
- What would change if you could make unlimited trades?`,
  languages: {
    javascript: {
      starter: `/**
 * @param {number[]} prices
 * @return {number}
 */
function maxProfit(prices) {
  // your code here
  return 0;
}

console.log(maxProfit([7, 1, 5, 3, 6, 4])); // expected 5
`,
      tests: GENERATED_TESTS.stock.javascript,
    },
    typescript: {
      starter: `function maxProfit(prices: number[]): number {
  // your code here
  return 0;
}

console.log(maxProfit([7, 1, 5, 3, 6, 4])); // expected 5
`,
      tests: GENERATED_TESTS.stock.typescript,
    },
    python: {
      starter: `def max_profit(prices: list[int]) -> int:
    # your code here
    return 0


print(max_profit([7, 1, 5, 3, 6, 4]))  # expected 5
`,
      tests: GENERATED_TESTS.stock.python,
    },
    java: {
      starter: `import java.util.*;

class Solution {
    public static int maxProfit(int[] prices) {
        // your code here
        return 0;
    }
}

public class Main {
    public static void main(String[] args) {
        System.out.println(Solution.maxProfit(new int[]{7, 1, 5, 3, 6, 4})); // expected 5
    }
}
`,
      tests: GENERATED_TESTS.stock.java,
    },
  },
};

// ------------------------------------------------------------------ Medium: Count Islands
const countIslands: ProblemInput = {
  title: 'Count Islands',
  difficulty: 'medium',
  testsVisible: false,
  description: `A map is given as a list of equally long strings. Each character is either \`'1'\` (land) or \`'0'\` (water).

Land cells that touch **horizontally or vertically** belong to the same island (diagonal neighbours do **not** connect). Everything outside the map is water.

Return the number of islands.

### Example
\`\`\`
11000
11000      -> 3 islands
00100
00011
\`\`\`

\`\`\`
101
010        -> 5 islands (diagonals don't connect)
101
\`\`\`

### Constraints
- \`0 <= rows, columns <= 300\`
- The grid may be empty (no rows).

### Things to discuss
- BFS vs. DFS. Some tests use large connected areas: is your approach safe from stack overflows?
- Can you solve it without modifying the input?
- What is the time and space complexity?`,
  languages: {
    javascript: {
      starter: `/**
 * @param {string[]} grid rows of '0' (water) and '1' (land)
 * @return {number}
 */
function countIslands(grid) {
  // your code here
  return 0;
}

console.log(countIslands(["11000", "11000", "00100", "00011"])); // expected 3
`,
      tests: GENERATED_TESTS.islands.javascript,
    },
    typescript: {
      starter: `function countIslands(grid: string[]): number {
  // your code here
  return 0;
}

console.log(countIslands(["11000", "11000", "00100", "00011"])); // expected 3
`,
      tests: GENERATED_TESTS.islands.typescript,
    },
    python: {
      starter: `def count_islands(grid: list[str]) -> int:
    # grid rows contain '0' (water) and '1' (land)
    # your code here
    return 0


print(count_islands(["11000", "11000", "00100", "00011"]))  # expected 3
`,
      tests: GENERATED_TESTS.islands.python,
    },
    java: {
      starter: `import java.util.*;

class Solution {
    /** grid rows contain '0' (water) and '1' (land) */
    public static int countIslands(String[] grid) {
        // your code here
        return 0;
    }
}

public class Main {
    public static void main(String[] args) {
        System.out.println(Solution.countIslands(new String[]{"11000", "11000", "00100", "00011"})); // expected 3
    }
}
`,
      tests: GENERATED_TESTS.islands.java,
    },
  },
};

// ------------------------------------------------------------------ Hard: Trapping Rain Water
const trappingRainWater: ProblemInput = {
  title: 'Trapping Rain Water',
  difficulty: 'hard',
  testsVisible: false,
  description: `You are given a list of non-negative integers describing a 2D terrain: each value is the height of a bar of width \`1\`, and the bars stand next to each other.

After heavy rain, water collects in the dips between taller bars. Water can only be held where there is a taller bar on **both** sides, and anything above the lower of the two surrounding walls spills off.

Return the total number of unit cells of water the terrain holds.

### Example
\`\`\`
heights = [0, 1, 0, 2, 1, 0, 1, 3, 2, 1, 2, 1]

                       #
           #  ~  ~  ~  #  #  ~  #
     #  ~  #  #  ~  #  #  #  #  #  #
  0  1  0  2  1  0  1  3  2  1  2  1

-> 6 units of water (~)
\`\`\`

More examples:
| heights | result |
|---|---|
| \`[4, 2, 0, 3, 2, 5]\` | \`9\` |
| \`[3, 0, 3]\` | \`3\` |
| \`[1, 2, 3, 4, 5]\` | \`0\` |

### Constraints
- \`0 <= heights.length <= 20 000\`
- \`0 <= heights[i] <= 100 000\`
- The answer fits in a 32-bit signed integer for all tests.

### Things to discuss
- The water above bar \`i\` depends on the tallest bar to its left and to its right. What does a straightforward \`O(n²)\` solution look like?
- Can you get to \`O(n)\` time? And to \`O(1)\` extra memory?`,
  languages: {
    javascript: {
      starter: `/**
 * @param {number[]} heights
 * @return {number}
 */
function trapWater(heights) {
  // your code here
  return 0;
}

console.log(trapWater([0, 1, 0, 2, 1, 0, 1, 3, 2, 1, 2, 1])); // expected 6
`,
      tests: GENERATED_TESTS.trap.javascript,
    },
    typescript: {
      starter: `function trapWater(heights: number[]): number {
  // your code here
  return 0;
}

console.log(trapWater([0, 1, 0, 2, 1, 0, 1, 3, 2, 1, 2, 1])); // expected 6
`,
      tests: GENERATED_TESTS.trap.typescript,
    },
    python: {
      starter: `def trap_water(heights: list[int]) -> int:
    # your code here
    return 0


print(trap_water([0, 1, 0, 2, 1, 0, 1, 3, 2, 1, 2, 1]))  # expected 6
`,
      tests: GENERATED_TESTS.trap.python,
    },
    java: {
      starter: `import java.util.*;

class Solution {
    public static int trapWater(int[] heights) {
        // your code here
        return 0;
    }
}

public class Main {
    public static void main(String[] args) {
        System.out.println(Solution.trapWater(new int[]{0, 1, 0, 2, 1, 0, 1, 3, 2, 1, 2, 1})); // expected 6
    }
}
`,
      tests: GENERATED_TESTS.trap.java,
    },
  },
};

export const SAMPLE_PROBLEMS: ProblemInput[] = [twoSum, parens, stockProfit, countIslands, trappingRainWater];

/**
 * Reference solutions, used by the test-suite to prove every sample exercise's tests are correct in
 * every language (they are never sent to candidates).
 */
export const SAMPLE_SOLUTIONS: Record<string, Partial<Record<Language, string>>> = {
  'Two Sum': {
    javascript: `function twoSum(nums, target) {
  const seen = new Map();
  for (let i = 0; i < nums.length; i++) {
    const j = seen.get(target - nums[i]);
    if (j !== undefined) return [j, i];
    seen.set(nums[i], i);
  }
  return [];
}
`,
    typescript: `function twoSum(nums: number[], target: number): number[] {
  const seen = new Map<number, number>();
  for (let i = 0; i < nums.length; i++) {
    const j = seen.get(target - nums[i]);
    if (j !== undefined) return [j, i];
    seen.set(nums[i], i);
  }
  return [];
}
`,
    python: `def two_sum(nums: list[int], target: int) -> list[int]:
    seen: dict[int, int] = {}
    for i, n in enumerate(nums):
        if target - n in seen:
            return [seen[target - n], i]
        seen[n] = i
    return []
`,
    java: `import java.util.*;

class Solution {
    public static int[] twoSum(int[] nums, int target) {
        Map<Integer, Integer> seen = new HashMap<>();
        for (int i = 0; i < nums.length; i++) {
            Integer j = seen.get(target - nums[i]);
            if (j != null) return new int[]{j, i};
            seen.put(nums[i], i);
        }
        return new int[0];
    }
}

public class Main {
    public static void main(String[] args) {
        System.out.println(Arrays.toString(Solution.twoSum(new int[]{2, 7, 11, 15}, 9)));
    }
}
`,
  },
  'Balanced Brackets': {
    javascript: `function isBalanced(s) {
  const pairs = { ')': '(', ']': '[', '}': '{' };
  const stack = [];
  for (const ch of s) {
    if ('([{'.includes(ch)) stack.push(ch);
    else if (ch in pairs && stack.pop() !== pairs[ch]) return false;
  }
  return stack.length === 0;
}
`,
    typescript: `function isBalanced(s: string): boolean {
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  const stack: string[] = [];
  for (const ch of s) {
    if ('([{'.includes(ch)) stack.push(ch);
    else if (ch in pairs && stack.pop() !== pairs[ch]) return false;
  }
  return stack.length === 0;
}
`,
    python: `def is_balanced(s: str) -> bool:
    pairs = {")": "(", "]": "[", "}": "{"}
    stack = []
    for ch in s:
        if ch in "([{":
            stack.append(ch)
        elif ch in pairs and (not stack or stack.pop() != pairs[ch]):
            return False
    return not stack
`,
    java: `import java.util.*;

class Solution {
    public static boolean isBalanced(String s) {
        Deque<Character> stack = new ArrayDeque<>();
        for (char c : s.toCharArray()) {
            if (c == '(' || c == '[' || c == '{') stack.push(c);
            else if (c == ')' || c == ']' || c == '}') {
                if (stack.isEmpty()) return false;
                char open = stack.pop();
                if ((c == ')' && open != '(') || (c == ']' && open != '[') || (c == '}' && open != '{')) return false;
            }
        }
        return stack.isEmpty();
    }
}

public class Main {
    public static void main(String[] args) {
        System.out.println(Solution.isBalanced("([]{})"));
    }
}
`,
  },
  'Stock Profit': {
    javascript: `function maxProfit(prices) {
  let best = 0;
  let low = Infinity;
  for (const p of prices) {
    low = Math.min(low, p);
    best = Math.max(best, p - low);
  }
  return best;
}
`,
    typescript: `function maxProfit(prices: number[]): number {
  let best = 0;
  let low = Infinity;
  for (const p of prices) {
    low = Math.min(low, p);
    best = Math.max(best, p - low);
  }
  return best;
}
`,
    python: `def max_profit(prices: list[int]) -> int:
    best, low = 0, float("inf")
    for p in prices:
        low = min(low, p)
        best = max(best, p - low)
    return best
`,
    java: `class Solution {
    public static int maxProfit(int[] prices) {
        int best = 0, low = Integer.MAX_VALUE;
        for (int p : prices) {
            low = Math.min(low, p);
            best = Math.max(best, p - low);
        }
        return best;
    }
}

public class Main {
    public static void main(String[] args) {
        System.out.println(Solution.maxProfit(new int[]{7, 1, 5, 3, 6, 4}));
    }
}
`,
  },
  'Count Islands': {
    javascript: `function countIslands(grid) {
  const rows = grid.length;
  if (!rows) return 0;
  const cols = grid[0].length;
  const seen = Array.from({ length: rows }, () => new Uint8Array(cols));
  let islands = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (grid[r][c] !== '1' || seen[r][c]) continue;
      islands++;
      const stack = [[r, c]];
      seen[r][c] = 1;
      while (stack.length) {
        const [y, x] = stack.pop();
        for (const [dy, dx] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ny = y + dy, nx = x + dx;
          if (ny >= 0 && ny < rows && nx >= 0 && nx < cols && grid[ny][nx] === '1' && !seen[ny][nx]) {
            seen[ny][nx] = 1;
            stack.push([ny, nx]);
          }
        }
      }
    }
  }
  return islands;
}
`,
    typescript: `function countIslands(grid: string[]): number {
  const rows = grid.length;
  if (!rows) return 0;
  const cols = grid[0].length;
  const seen = Array.from({ length: rows }, () => new Uint8Array(cols));
  let islands = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (grid[r][c] !== '1' || seen[r][c]) continue;
      islands++;
      const stack: [number, number][] = [[r, c]];
      seen[r][c] = 1;
      while (stack.length) {
        const [y, x] = stack.pop()!;
        for (const [dy, dx] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ny = y + dy, nx = x + dx;
          if (ny >= 0 && ny < rows && nx >= 0 && nx < cols && grid[ny][nx] === '1' && !seen[ny][nx]) {
            seen[ny][nx] = 1;
            stack.push([ny, nx]);
          }
        }
      }
    }
  }
  return islands;
}
`,
    python: `def count_islands(grid: list[str]) -> int:
    if not grid:
        return 0
    rows, cols = len(grid), len(grid[0])
    seen = [[False] * cols for _ in range(rows)]
    islands = 0
    for r in range(rows):
        for c in range(cols):
            if grid[r][c] != "1" or seen[r][c]:
                continue
            islands += 1
            seen[r][c] = True
            stack = [(r, c)]
            while stack:
                y, x = stack.pop()
                for ny, nx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                    if 0 <= ny < rows and 0 <= nx < cols and grid[ny][nx] == "1" and not seen[ny][nx]:
                        seen[ny][nx] = True
                        stack.append((ny, nx))
    return islands
`,
    java: `import java.util.*;

class Solution {
    public static int countIslands(String[] grid) {
        int rows = grid.length;
        if (rows == 0) return 0;
        int cols = grid[0].length();
        boolean[][] seen = new boolean[rows][cols];
        int islands = 0;
        int[][] dirs = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}};
        ArrayDeque<int[]> stack = new ArrayDeque<>();
        for (int r = 0; r < rows; r++) {
            for (int c = 0; c < cols; c++) {
                if (grid[r].charAt(c) != '1' || seen[r][c]) continue;
                islands++;
                seen[r][c] = true;
                stack.push(new int[]{r, c});
                while (!stack.isEmpty()) {
                    int[] cell = stack.pop();
                    for (int[] d : dirs) {
                        int ny = cell[0] + d[0], nx = cell[1] + d[1];
                        if (ny >= 0 && ny < rows && nx >= 0 && nx < cols && grid[ny].charAt(nx) == '1' && !seen[ny][nx]) {
                            seen[ny][nx] = true;
                            stack.push(new int[]{ny, nx});
                        }
                    }
                }
            }
        }
        return islands;
    }
}

public class Main {
    public static void main(String[] args) {
        System.out.println(Solution.countIslands(new String[]{"11000", "11000", "00100", "00011"}));
    }
}
`,
  },
  'Trapping Rain Water': {
    javascript: `function trapWater(heights) {
  let l = 0, r = heights.length - 1, leftMax = 0, rightMax = 0, water = 0;
  while (l < r) {
    if (heights[l] < heights[r]) {
      leftMax = Math.max(leftMax, heights[l]);
      water += leftMax - heights[l++];
    } else {
      rightMax = Math.max(rightMax, heights[r]);
      water += rightMax - heights[r--];
    }
  }
  return water;
}
`,
    typescript: `function trapWater(heights: number[]): number {
  let l = 0, r = heights.length - 1, leftMax = 0, rightMax = 0, water = 0;
  while (l < r) {
    if (heights[l] < heights[r]) {
      leftMax = Math.max(leftMax, heights[l]);
      water += leftMax - heights[l++];
    } else {
      rightMax = Math.max(rightMax, heights[r]);
      water += rightMax - heights[r--];
    }
  }
  return water;
}
`,
    python: `def trap_water(heights: list[int]) -> int:
    l, r = 0, len(heights) - 1
    left_max = right_max = water = 0
    while l < r:
        if heights[l] < heights[r]:
            left_max = max(left_max, heights[l])
            water += left_max - heights[l]
            l += 1
        else:
            right_max = max(right_max, heights[r])
            water += right_max - heights[r]
            r -= 1
    return water
`,
    java: `class Solution {
    public static int trapWater(int[] heights) {
        int l = 0, r = heights.length - 1, leftMax = 0, rightMax = 0, water = 0;
        while (l < r) {
            if (heights[l] < heights[r]) {
                leftMax = Math.max(leftMax, heights[l]);
                water += leftMax - heights[l++];
            } else {
                rightMax = Math.max(rightMax, heights[r]);
                water += rightMax - heights[r--];
            }
        }
        return water;
    }
}

public class Main {
    public static void main(String[] args) {
        System.out.println(Solution.trapWater(new int[]{0, 1, 0, 2, 1, 0, 1, 3, 2, 1, 2, 1}));
    }
}
`,
  },
};
