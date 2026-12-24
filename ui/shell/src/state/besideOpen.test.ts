import { afterEach, expect, it } from "vitest";
import { BESIDE_ASK_MS, expectBesideOpen, resetBesideOpen, takeBesideAsk } from "./besideOpen";

const same = (a: { workspace: string }, b: { workspace: string }) => a.workspace === b.workspace;
const A = { workspace: "a" }, B = { workspace: "b" };
afterEach(resetBesideOpen);

it("is used once, by the same view in the same place", () => {
  expectBesideOpen("board", "main", A, 0);
  expect(takeBesideAsk("board", "main", B, same, 1)).toBe(false);
  expect(takeBesideAsk("board", "inbox", A, same, 1)).toBe(false);
  expect(takeBesideAsk("notes", "main", A, same, 1)).toBe(false);
  expect(takeBesideAsk("board", "main", A, same, 1)).toBe(true);
  expect(takeBesideAsk("board", "main", A, same, 1)).toBe(false);
});

it("is gone when the host refuses, and after a while", () => {
  expectBesideOpen("board", "main", A, 0)();
  expect(takeBesideAsk("board", "main", A, same, 1)).toBe(false);
  expectBesideOpen("board", "main", A, 0);
  expect(takeBesideAsk("board", "main", A, same, BESIDE_ASK_MS)).toBe(false);
});
