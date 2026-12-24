import { expect, it } from "vitest";
import type { Address } from "@mini/types";
import { askedFor, parseFound, piecesOf } from "./foundMessages";

const names = { "user:bea": "Bea Lund" };
const said = (text: string, asked: string, cut: { cutBefore?: boolean; cutAfter?: boolean } = {}) =>
  piecesOf({ text, cutBefore: false, cutAfter: false, ...cut }, asked, names).map((p) => (p.hit ? `[${p.text}]` : p.text)).join("");

it("asks for nothing until there are two letters, and never for more than the portal takes", () => {
  expect([askedFor(" a "), askedFor("  the   hall "), askedFor("x".repeat(201))]).toEqual(["", "the hall", ""]);
});

it("marks each word found, in any case and order, whatever stands in it", () => {
  expect(said("The Hall is free, the hall is ours", "hall the")).toBe("[The] [Hall] is free, [the] [hall] is ours");
  expect(said("Cost (net) is $5.00 a+b", "$5.00 (net) a+b")).toBe("Cost [(net)] is [$5.00] [a+b]");
  // The longer of two words that start alike is the one marked.
  expect(said("Postgres", "post postgres")).toBe("[Postgres]");
});

it("names the people in a message, and says where a long one was cut", () => {
  expect(said("Ask @{user:bea} about the hall", "hall")).toBe("Ask @Bea Lund about the [hall]");
  const long = `${"before ".repeat(30)}we chose Postgres ${"after ".repeat(60)}`;
  const shown = said(long, "postgres");
  expect(shown).toMatch(/^…before before we chose \[Postgres\] after /);
  expect(shown).toMatch(/…$/);
  expect(said("we chose it", "chose", { cutBefore: true, cutAfter: true })).toBe("…we [chose] it…");
  // Found in the subject alone: the message is shown from its start.
  expect(said("Draft attached", "launch")).toBe("Draft attached");
});

it("reads what the portal answered, and leaves out what it cannot read", () => {
  const m = { conversation: "c1", title: "launch", id: "m1", seq: 3, from: "user:bea" as Address, at: 9, text: "Hi" };
  expect(parseFound({ matches: [m, { ...m, id: 4 }, null], names: { "user:bea": "Bea Lund", x: 1 }, more: true })).toEqual({ matches: [{ ...m, cutBefore: false, cutAfter: false }], names, more: true, partial: false });
  expect(parseFound(null)).toEqual({ matches: [], names: {}, more: false, partial: false });
});
