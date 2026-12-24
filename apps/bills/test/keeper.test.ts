import { expect, it } from "vitest";
import { keeperText, mayEndOffer, mayOffer, offerText, sameKeeper, wantsKeeper } from "../src/keeper";
import { newsOf } from "../src/news";
import { type Entry, entryProblem, leftOver, type Me, type Row, rowsOf, search, type Sub, type Value } from "../src/teamSubs";

const TODAY = "2026-12-24";
const asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" }, me: Me = { id: "me", name: "Me", manages: false }, boss: Me = { ...me, manages: true }, owner: Me = { ...asha, manages: false };
let seq = 0;
const entry = (id: string, value: Value, by: string): Entry => ({ id, value, by, seq: ++seq, at: Date.parse(`${TODAY}T09:00:00`) });
const sub = (o: Partial<Sub> = {}, id = "1") => entry(`s:${id}`, { kind: "sub", name: "Figma", amount: 240000, currency: "INR", every: 1, unit: "year", start: "2027-01-10", owner: asha, ...o }, "u1");
const offer = (by = asha, of = "u1", id = "1") => entry(`o:${id}`, { kind: "offer", ...by, on: TODAY, of }, by.id);
const row = (...all: Entry[]) => rowsOf(all, TODAY)[0] as Row;

it("takes who asked, when and for whom, and nothing else", () => {
  const ok = { kind: "offer", ...asha, on: TODAY, of: "u1" };
  expect(entryProblem("o:1", ok)).toBeNull();
  for (const [id, bad] of [["o:", ok], ["o:1~2", ok], ["s:1", ok], ["o:1", { ...ok, why: "x" }], ["o:1", { ...ok, on: "soon" }], ["o:1", { ...ok, of: "" }], ["o:1", { ...ok, name: "" }]] as const) expect(entryProblem(id, bad)).not.toBeNull();
});
it("is asked for by who looks after it or who manages the team, once, and never for one that is over", () => {
  expect([mayOffer(row(sub()), owner), mayOffer(row(sub()), boss), mayOffer(row(sub()), me)]).toEqual([true, true, false]);
  expect(mayOffer(row(sub(), offer()), owner)).toBe(false);
  expect(mayOffer(row(sub({ over: "2026-12-01" })), owner)).toBe(false);
  expect([mayEndOffer(row(sub(), offer()), owner), mayEndOffer(row(sub(), offer()), boss), mayEndOffer(row(sub(), offer()), me)]).toEqual([true, true, false]);
});
it("is put to everyone else who may change things", () => {
  const r = row(sub(), offer());
  expect([wantsKeeper(r, me), wantsKeeper(r, owner), wantsKeeper(r, { ...me, looks: true }), wantsKeeper(row(sub()), me)]).toEqual([true, false, false, false]);
});
it("is over once somebody else looks after it, and then its writer clears it away", () => {
  const all = [sub({ owner: ben }), offer()];
  expect(row(...all).offer).toBeUndefined();
  expect(leftOver(all, "u1")).toEqual(["o:1"]);
  expect(leftOver(all, "me")).toEqual([]);
  expect(leftOver([sub(), offer()], "u1")).toEqual([]);
  expect(leftOver([offer()], "u1")).toEqual(["o:1"]);
});
it("lists what else the same person looks after, this one first", () => {
  const rows = rowsOf([sub({ name: "Zeplin" }), sub({ name: "Figma" }, "2"), sub({ name: "Mail", owner: ben }, "3"), sub({ name: "Old", over: "2026-12-01" }, "4"), sub({ name: "Asked" }, "5"), offer(asha, "u1", "5")], TODAY);
  expect(sameKeeper(rows, rows.find((r) => r.sub.name === "Zeplin") as Row, owner).map((r) => r.sub.name)).toEqual(["Zeplin", "Figma"]);
});
it("says who asks and is found by it", () => {
  const mine = row(sub(), offer()), theirs = row(sub(), offer(ben));
  for (const text of [offerText(mine, owner), offerText(mine, me), offerText(theirs, me), offerText(theirs, owner), keeperText(mine, me)]) expect(text).not.toBe("");
  expect(offerText(mine, me)).toContain("Asha");
  expect(offerText(mine, owner)).toMatch(/^You/);
  expect(keeperText(row(sub()), owner)).toBe("you look after it");
  expect(keeperText(row(sub()), me)).toBe("Asha looks after it");
  expect(search([mine, row(sub({ name: "Mail" }, "2"))], "needs someone").map((r) => r.sub.name)).toEqual(["Figma"]);
});
it("tells whoever looked after it who took it over, and nothing about the ask having gone", () => {
  const news = newsOf([sub(), offer()], [entry("s:1", { ...row(sub()).sub, owner: ben }, "u2")], owner, TODAY).map((n) => n.text);
  expect(news).toEqual(["Ben looks after Figma now"]);
});
