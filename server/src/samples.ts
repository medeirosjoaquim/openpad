// Sample exercises seeded on first start. Pure data: also imported by the executor's test-suite.
import type { Language } from './executor.ts';
import type { ProblemInput } from './model.ts';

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

export const SAMPLE_PROBLEMS: ProblemInput[] = [twoSum, parens];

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
};
