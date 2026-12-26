import { expect, it } from "vitest";
import { SEVERAL_MAX, several } from "../src/runOnSeveral";

const things = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(i) }));

it("hands over what was picked in its order, and says why anything stayed behind", () => {
  expect(several(things(3))).toEqual({ data: { things: things(3) }, label: "Run a recipe on these 3…" });
  expect(several(things(1), { private: 2, shared: 0 })).toEqual({ data: { things: things(1), left: [{ why: "private", n: 2 }] }, label: "Run a recipe on this…" });
  expect(several([], { closed: 4 })).toBeNull();
});
it("takes the first 50 and never cuts without saying so", () => {
  const some = several(things(63), { closed: 1 });
  expect(some?.data.things).toHaveLength(SEVERAL_MAX);
  expect(some?.data.left).toEqual([{ why: "closed", n: 1 }, { why: "over", n: 13 }]);
  expect(some?.label).toBe("Run a recipe on the first 50…");
});
