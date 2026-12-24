import { expect, it } from "vitest";
import { neighbours } from "../src/Through";

const file = (path: string, more = {}) => ({ path, kind: "file", ...more });
it("counts and steps over files only, in the order of the list", () => {
  const rows = [{ path: "docs", kind: "dir" }, file("b.txt"), file("key.pem", { blocked: true }), file("a.txt"), file("c.txt")];
  expect(neighbours(rows, "a.txt")).toMatchObject({ at: 2, of: 3, before: { path: "b.txt" }, after: { path: "c.txt" } });
  expect(neighbours(rows, "b.txt")).toMatchObject({ at: 1, before: undefined });
  expect(neighbours(rows, "gone.txt")).toBeNull();
  expect(neighbours([file("only.txt")], "only.txt")).toBeNull();
});
