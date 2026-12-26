// What somebody asks the team to pay for: what may be in the room, who may say no, and what is left of it later.
import { describe, expect, it } from "vitest";
import { type Entry, entryProblem, leftOver, type Me, rowsOf, type Wish } from "../src/teamSubs";
import { ask, askedAgain, mayRefuse, mayWithdraw, oldNos, refused, wishesOf, wishText, wouldText } from "../src/wishes";

const TODAY = "2026-12-24", asha = { id: "u1", name: "Asha" }, ben: Me = { id: "u2", name: "Ben", manages: false }, boss: Me = { id: "u3", name: "Cara", manages: true };
const wish = (x: Partial<Wish> = {}): Wish => ({ kind: "wish", name: "Figma", amount: 120000, currency: "INR", every: 1, unit: "month", by: asha, on: "2026-12-20", ...x });
let seq = 0;
const entry = (id: string, value: Entry["value"], by = "u1"): Entry => ({ id, value, seq: ++seq, by, at: seq });
const uses = (id: string, who: string, name: string, yes: boolean) => entry(`u:${id}~${who}`, { kind: "use", name, uses: yes }, who);
const only = (w: Partial<Wish> = {}) => { const [r] = wishesOf([entry("s:1", wish(w)), uses("1", "u1", "Asha", true), uses("1", "u2", "Ben", false)]); if (!r) throw new Error("no wish"); return r; };

describe("in the room", () => {
  it("is one entry under the key of the subscription it may become", () => {
    expect(entryProblem("s:1", wish())).toBeNull();
    expect(entryProblem("s:1", wish({ about: "For the new site", no: { id: "u3", name: "Cara", on: TODAY } }))).toBeNull();
  });
  it.each([
    ["elsewhere", "w:1", wish()], ["no price", "s:1", wish({ amount: 0 })], ["never", "s:1", wish({ every: 0 })], ["nobody", "s:1", wish({ by: { id: "", name: "x" } })], ["no day", "s:1", wish({ on: "soon" })],
    ["an owner", "s:1", { ...wish(), owner: asha }], ["a no of its own", "s:1", wish({ no: { id: "u3", name: "", on: TODAY } })],
  ])("is refused with %s", (_, id, value) => { expect(entryProblem(id, value)).not.toBeNull(); });
  it("is no subscription, and what people said of it is not cleared away", () => {
    const all = [entry("s:1", wish()), uses("1", "u2", "Ben", true)];
    expect(rowsOf(all, TODAY)).toEqual([]);
    expect(leftOver(all, "u2")).toEqual([]);
  });
});

it("puts the open ones first, the newest on top", () => {
  expect(wishesOf([entry("s:1", wish({ name: "Old" })), entry("s:2", wish({ name: "Refused", on: TODAY, no: { id: "u3", name: "Cara", on: TODAY } })), entry("s:3", wish({ name: "New", on: TODAY }))]).map((r) => r.wish.name)).toEqual(["New", "Old", "Refused"]);
});
it("says who asked, who would use it and who said no", () => {
  expect([wishText(only(), ben, TODAY), wouldText(only().users)]).toEqual(["Asha asked for it 20 Dec", "1 would use it"]);
  expect(wishText(only({ on: TODAY }), asha, TODAY)).toBe("You asked for it today");
  expect(wishText(only({ no: { id: "u3", name: "Cara", on: "2026-12-22" } }), ben, TODAY)).toBe("Cara said not now 22 Dec");
  expect([wouldText([]), wouldText([{ ...ben, uses: false, seq: 1, at: 1 }])]).toEqual(["", "1 does not need it"]);
});
it("is turned down by who looks after the workspace, and taken back by who asked", () => {
  expect([asha, ben, boss].map((p) => mayRefuse(only(), { manages: false, ...p }))).toEqual([false, false, true]);
  expect(mayRefuse(only({ no: { id: "u3", name: "Cara", on: TODAY } }), boss)).toBe(false);
  expect(mayRefuse(only({ by: boss }), boss)).toBe(false);
  expect([asha, ben, boss].map((p) => mayWithdraw(only(), { manages: false, ...p }))).toEqual([true, false, true]);
});
it("keeps who asked and when through a change, and forgets a no that is a month old", () => {
  const told = { name: " Figma  Pro ", amount: 5, currency: "EUR", varies: false, every: 1, unit: "year" as const, next: "", last: false, cancelDays: null, about: "" };
  expect(ask(wish(), told)).toEqual({ kind: "wish", name: "Figma Pro", amount: 5, currency: "EUR", every: 1, unit: "year", by: asha, on: "2026-12-20" });
  const no = refused(wish(), boss, "2026-11-20");
  expect(askedAgain(no, TODAY)).toEqual(wish({ on: TODAY }));
  expect(oldNos([entry("s:1", no), entry("s:2", refused(wish(), boss, "2026-12-01"))], "u1", TODAY)).toEqual(["s:1"]);
  expect(oldNos([entry("s:1", no)], "u2", TODAY)).toEqual([]);
});
