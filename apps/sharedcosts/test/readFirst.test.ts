import { describe, expect, it } from "vitest";
import { plainMoney } from "../src/money";
import { readFirst } from "../src/readFirst";

const read = (x: Partial<Parameters<typeof readFirst>[0]>) => readFirst({ names: "Ana, Ben", what: "Dinner", amount: "84", payer: "Me", currency: "EUR", ...x }, "2026-12-20", plainMoney);

describe("the first cost, before there is a group", () => {
  it("says who pays whom, and hands on what the actions take", () => {
    expect(read({})).toEqual({
      ok: true, pays: ["Ana pays you €28", "Ben pays you €28"],
      values: { group: { name: "Ana and Ben", people: ["Ana", "Ben"], currency: "EUR" }, cost: { what: "Dinner", amount: "84", paidBy: "me" } },
    });
    expect(read({ payer: "Ben" })).toMatchObject({ pays: ["You pay Ben €28", "Ana pays Ben €28"], values: { cost: { paidBy: "Ben" } } });
  });
  it("shares an amount that does not divide to the last cent", () => {
    const r = read({ amount: "10" });
    expect(r.ok && r.pays.map((p) => p.replace(/.*€/, "")).sort()).toEqual(["3.33", "3.34"].slice(0, 2).sort());
  });
  it("points at what is missing", () => {
    expect(read({ names: " " })).toMatchObject({ ok: false, at: "names" });
    expect(read({ names: "Ana, you" })).toMatchObject({ ok: false, at: "names" });
    expect(read({ names: "Ana and I" })).toMatchObject({ ok: false, at: "names", help: "You are in the group already. Give the others by their names." });
    expect(read({ names: "Myself, Ana" })).toMatchObject({ ok: false, at: "names" });
    expect(read({ amount: "" })).toMatchObject({ ok: false, at: "amount" });
    expect(read({ amount: "12.345.6" })).toMatchObject({ ok: false, at: "amount" });
  });
});
