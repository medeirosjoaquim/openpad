import type { DB } from './db.ts';
import type { ProblemInput } from './model.ts';
import { insertProblem } from './routes/problems.ts';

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

export async function seedSamples(db: DB) {
  const row = await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM problems');
  if (Number(row?.n ?? 0) > 0) return;
  await insertProblem(db, twoSum);
  await insertProblem(db, parens);
}
