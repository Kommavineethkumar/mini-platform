// A free trial of the team: it asks for a decision before its first payment, however often it is paid after that.
import { expect, it } from "vitest";
import { teamList, teamWaiting } from "../src/teamGlance";
import { ended, type Entry, entryProblem, leftOver, planned, rowsOf, runsOn, search, stateText, type Sub, waiting } from "../src/teamSubs";

const TODAY = "2026-12-24", asha = { id: "u1", name: "Asha" };
const sub = (x: Partial<Sub> = {}): Sub => ({ kind: "sub", name: "Design tool", amount: 99900, currency: "INR", every: 1, unit: "month", start: "2026-12-30", owner: asha, ...x });
let seq = 0;
const entry = (id: string, value: Entry["value"], by = "u1"): Entry => ({ id, value, seq: ++seq, by, at: seq });
const all = (x: Partial<Sub> = {}, until = x.start ?? "2026-12-30") => [entry("s:1", sub(x)), entry("t:1", { kind: "trial", until })];
const row = (x: Partial<Sub> = {}, today = TODAY, until?: string) => { const [r] = rowsOf(all(x, until), today); if (!r) throw new Error("no row"); return r; };

it("takes only a day", () => {
  expect(entryProblem("t:1", { kind: "trial", until: "2027-01-07" })).toBeNull();
  for (const [id, v] of [["t:", { kind: "trial", until: TODAY }], ["t:1~2", { kind: "trial", until: TODAY }], ["t:1", { kind: "trial", until: "soon" }], ["t:1", { kind: "trial" }], ["t:1", { kind: "trial", until: TODAY, name: "x" }], ["t:1", sub()]] as const) expect(entryProblem(id, v)).not.toBeNull();
});
it("asks for a decision a week before the last day to cancel, though it is paid each month", () => {
  const at = (today: string, x: Partial<Sub> = {}) => { const r = row(x, today); return [r.where, r.by, stateText(r, today)]; };
  expect(at("2026-12-10")).toEqual(["running", "2026-12-29", "Free until 30 Dec"]);
  expect(at("2026-12-22")).toEqual(["decide", "2026-12-29", "Free until 30 Dec. Keep or cancel it by 29 Dec"]);
  expect(at("2026-12-29")).toEqual(["decide", "2026-12-29", "Free until 30 Dec. Keep or cancel it today"]);
  // Paid from today on: from here it is one like any other.
  expect(at("2026-12-30")).toEqual(["running", "2027-01-29", "Renews today"]);
  expect([row({}, "2026-12-30").trial, row({}, "2026-12-29").trial]).toEqual([undefined, "2026-12-30"]);
  // A long one asks as late as a short one, and has its own days to cancel.
  expect(at("2026-12-10", { unit: "year" })[0]).toBe("running");
  expect(at("2026-12-20", { cancelDays: 5 })).toEqual(["decide", "2026-12-25", "Free until 30 Dec. Keep or cancel it by 25 Dec"]);
  // Too late to cancel: still free, and nothing is left to decide for this payment.
  expect(at("2026-12-27", { cancelDays: 5 })).toEqual(["running", "2027-01-25", "Free until 30 Dec"]);
});
it("is settled by a decision, and tells of the first payment while it is to be cancelled", () => {
  const free = row(), kept = row({ ...planned(free, "keep", asha) }), going = row({ ...planned(free, "cancel", asha) });
  expect([kept.where, kept.trial, stateText(kept, TODAY)]).toEqual(["running", "2026-12-30", "Free until 30 Dec"]);
  expect([going.where, stateText(going, TODAY)]).toEqual(["cancel", "To be cancelled by 29 Dec, before the first payment 30 Dec"]);
  const over = row(ended(free.sub, TODAY));
  expect([over.where, over.trial, row(runsOn(over.sub)).trial]).toEqual(["over", undefined, "2026-12-30"]);
});
it("counts only while the first payment is the next one, and is cleared away with the subscription", () => {
  expect(row({ start: "2027-01-05" }, TODAY, "2026-12-30").trial).toBeUndefined();
  const [s, t] = all();
  expect([leftOver([t as Entry], "u1"), leftOver([t as Entry], "u2"), leftOver([s as Entry, t as Entry], "u1")]).toEqual([["t:1"], [], []]);
  expect([search([row()], "free trial").length, search([row({ start: "2027-01-05" }, TODAY, "2026-12-30")], "free trial").length]).toEqual([1, 0]);
});
it("is told where Bills is not open", () => {
  const copy = { me: "u1", looks: false, name: "Studio", day: TODAY, entries: all() };
  expect(waiting(copy.entries, "u1", TODAY)).toEqual([{ id: "1", by: "2026-12-29" }]);
  expect(teamWaiting(copy, new Set(), TODAY).map((w) => [w.title, w.subtitle])).toEqual([["Design tool", "Keep or cancel it by 29 Dec"]]);
  expect(teamList(copy, TODAY).subscriptions[0]).toMatchObject({ freeUntil: "2026-12-30", renewsOn: "2026-12-30", cancelBy: "2026-12-29", state: "to decide", now: "Free until 30 Dec. Keep or cancel it by 29 Dec" });
});
