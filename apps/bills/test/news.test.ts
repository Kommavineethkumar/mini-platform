import { expect, it } from "vitest";
import { newsOf, newsText } from "../src/news";
import type { Entry, Me, Sub, Value, Wish } from "../src/teamSubs";

const asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" }, me: Me = { id: "me", name: "Me", manages: false }, boss: Me = { ...me, manages: true };
const TODAY = "2026-12-24";
let seq = 0;
const entry = (id: string, value: Value, by: string): Entry => ({ id, value, by, seq: ++seq, at: seq });
const wish = (o: Partial<Wish> = {}): Wish => ({ kind: "wish", name: "Figma", amount: 120000, currency: "INR", every: 1, unit: "month", by: asha, on: "2026-12-20", ...o });
const sub = (o: Partial<Sub> = {}): Sub => ({ kind: "sub", name: "Hosting", amount: 240000, currency: "INR", every: 1, unit: "year", start: "2027-01-10", owner: me, ...o });
const use = (who: { id: string; name: string }, uses = true): Entry => entry(`u:1~${who.id}`, { kind: "use", name: who.name, uses }, who.id);
const told = (was: Entry[], now: Entry[], who = me) => newsOf(was, now, who, TODAY).map((n) => n.text);
const cancel = { say: "cancel", for: "2027-01-10", name: "Asha" } as const;

it("tells whoever looks after the workspace what somebody asks for, once", () => {
  const ask = entry("s:1", wish(), "u1"), no = { ...me, on: "2026-12-22" };
  expect(told([], [ask], boss)).toEqual(["Asha asks the team to pay for Figma"]);
  expect(told([], [ask])).toEqual([]);
  expect(told([ask], [entry("s:1", wish({ about: "For the site" }), "u1")], boss)).toEqual([]);
  expect(told([entry("s:1", wish({ no }), "me")], [ask], boss)).toEqual(["Asha asks the team to pay for Figma"]);
  expect(told([], [entry("s:1", wish({ by: me }), "me")], boss)).toEqual([]);
});
it("tells whoever asked what came of it", () => {
  const was = [entry("s:1", wish({ by: me }), "me")];
  expect(told(was, [entry("s:1", wish({ by: me, no: { ...ben, on: TODAY } }), "u2")])).toEqual(["Ben said not now to Figma, which you asked for"]);
  const paid = sub({ name: "Figma", owner: ben });
  expect(told(was, [entry("s:1", paid, "u2")])).toEqual(["The team pays for Figma now, which you asked for"]);
  expect(told(was, [entry("s:1", { ...paid, owner: me }, "me")])).toEqual([]);
  expect(told([entry("s:1", wish(), "u1")], [entry("s:1", paid, "u2")])).toEqual([]);
});
it("tells whoever looks after one what another decided about it", () => {
  const was = [entry("s:1", sub(), "me")], after = (o: Partial<Sub>, by = "u1") => told(was, [entry("s:1", sub(o), by), use(asha)]);
  expect(after({ plan: cancel })).toEqual(["Asha plans to cancel Hosting"]);
  expect(after({ plan: { ...cancel, say: "keep" } })).toEqual(["Asha decided to keep Hosting"]);
  expect(after({ over: TODAY })).toEqual(["Asha says Hosting is cancelled"]);
  expect(after({ owner: ben }, "u2")).toEqual(["Ben looks after Hosting now"]);
  expect(after({ over: TODAY }, "u9")).toEqual(["A teammate says Hosting is cancelled"]);
  // What it says or costs is on its page, and what I did myself is no news.
  expect([after({ amount: 5 }), after({ plan: cancel }, "me")]).toEqual([[], []]);
});
it("tells whoever uses it that it goes, and whoever cancels it that somebody uses it", () => {
  const hers = entry("s:1", sub({ owner: asha }), "u1"), going = entry("s:1", sub({ owner: asha, plan: cancel }), "u1");
  expect(told([hers, use(me)], [going, use(me)])).toEqual(["Asha plans to cancel Hosting"]);
  expect([told([hers], [going]), told([hers, use(me, false)], [going, use(me, false)])]).toEqual([[], []]);
  const mine = entry("s:1", sub({ plan: cancel }), "me");
  expect(told([mine], [mine, use(ben)])).toEqual(["Ben uses Hosting, which is to be cancelled"]);
  expect([told([mine], [mine, use(ben, false)]), told([mine, use(ben)], [mine, use(ben)]), told([entry("s:1", sub(), "me")], [entry("s:1", sub(), "me"), use(ben)])]).toEqual([[], [], []]);
});
it("says what came at once in one notice", () => {
  const news = newsOf([], [entry("s:1", wish(), "u1"), entry("s:2", wish({ name: "Miro", by: ben, on: "2026-12-19" }), "u2")], boss, TODAY);
  expect([newsText(news.slice(0, 1), "Studio"), newsText(news, "Studio"), newsText([], "Studio")]).toEqual(["Asha asks the team to pay for Figma", "Asha asks the team to pay for Figma, and 1 more in Studio", ""]);
});
