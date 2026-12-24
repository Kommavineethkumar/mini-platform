// The example in the empty commit message, from the names of the ticked files.
import { expect, it } from "vitest";
import { suggestMessage } from "../src/commit/suggest";

const f = (path: string, kind: "changed" | "new" | "deleted" | "renamed" = "changed", from?: string) => ({ path, kind, ...(from ? { from } : {}) });

it("names the files as a person would, and counts them when they are many", () => {
  expect(suggestMessage([])).toBe("");
  expect(suggestMessage([f("src/cart.ts")])).toBe("Update cart.ts");
  expect(suggestMessage([f("src/cart.ts"), f("src/price.ts")])).toBe("Update cart.ts and price.ts");
  expect(suggestMessage([f("a.ts"), f("b.ts"), f("c.ts")])).toBe("Update a.ts, b.ts and c.ts");
  expect(suggestMessage([f("a.ts"), f("b.ts"), f("c.ts"), f("d.ts")])).toBe("Update 4 files");
  expect(suggestMessage([f("discount.ts", "new")])).toBe("Add discount.ts");
  expect(suggestMessage([f("a.ts", "deleted"), f("b.ts", "deleted")])).toBe("Remove a.ts and b.ts");
  expect(suggestMessage([f("a.ts", "new"), f("b.ts", "deleted")])).toBe("Update a.ts and b.ts");
  expect(suggestMessage([f("new.ts", "renamed", "old.ts")])).toBe("Rename old.ts to new.ts");
});
it("counts files of one name in several folders, and is never longer than a first line", () => {
  expect(suggestMessage([f("a/index.ts"), f("b/index.ts")])).toBe("Update 2 files");
  expect(suggestMessage([f(`${"a".repeat(50)}.ts`), f(`${"b".repeat(50)}.ts`)])).toBe("Update 2 files");
  expect(suggestMessage([f(`${"a".repeat(90)}.ts`)])).toBe("");
});
