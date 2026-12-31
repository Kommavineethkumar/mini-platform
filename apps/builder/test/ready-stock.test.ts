// @vitest-environment happy-dom
// Shop stock, by what is sold by weight.
import { expect, it } from "vitest";
import { desk } from "./readyDesk";

// 2.3 less 1 was kept, and stood in the list, as 1.2999999999999998.
it("one less of what is weighed is an amount somebody can read", () => desk("stock", async (by) => {
  const id = by.kept.items?.add({ item: "Hard cheese", inStock: 2.3, lowAt: 0.3 })?.id ?? "";
  await by.press("Running low");
  await by.press("Stock");
  await by.press("One less: Hard cheese");
  expect(by.kept.items?.get(id)?.inStock).toBe(1.3);
  expect(by.rows().find((x) => x.includes("Hard cheese"))).toContain("−1.3+");
  // 1.3 less 1 came to 0.30000000000000004: more than the 0.3 it is low at.
  await by.press("One less: Hard cheese");
  expect(by.text("#headline")).toContain("1 running low");
  await by.press("One less: Hard cheese");
  expect(by.kept.items?.get(id)?.inStock).toBe(0);
}), 60_000);
