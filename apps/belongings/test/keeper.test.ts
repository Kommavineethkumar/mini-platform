// Somebody else to look after a thing: who may ask for that, who may take it over, and when the ask is over.
import { expect, it } from "vitest";
import { entryProblem, type Entry, type Item, leftOver, lookedAfterBy, type Me, type Row, rowsOf, rowText, search } from "../src/equipment";
import { keepers, mayEndOffer, mayLookAfter, mayOffer, type Offer, offerKey, offerText } from "../src/keeper";
import { newsOf } from "../src/news";
import { sharedList } from "../src/teamGlance";

const DAY = "2026-12-24";
const asha: Me = { id: "u1", name: "Asha", manages: false }, ben: Me = { id: "u2", name: "Ben", manages: false }, boss: Me = { id: "u9", name: "Mira", manages: true };
const by = ({ id, name }: Me) => ({ id, name });
const drill: Item = { kind: "item", name: "Drill", owner: by(asha) }, tent: Item = { kind: "item", name: "Tent", owner: by(ben) };
let seq = 0;
const at = (id: string, value: Entry["value"], who = "u1"): Entry => ({ id, value, seq: ++seq, by: who, at: seq });
const offer = (who: Me = asha, of = "u1"): Offer => ({ kind: "offer", ...by(who), on: DAY, of });
const rows = (entries: Entry[], me = asha) => rowsOf(entries, me.id, DAY), first = (entries: Entry[], me = asha) => rows(entries, me)[0] as Row;

it("takes only what the app writes", () => {
  expect([offerKey("i:1"), entryProblem("o:1", offer())]).toEqual(["o:1", null]);
  const bad: [string, unknown][] = [["o:", offer()], ["o:1~2", offer()], ["o:1", { ...offer(), of: "" }], ["o:1", { ...offer(), on: "soon" }], ["o:1", { ...offer(), more: 1 }], ["o:1", { ...offer(), name: "" }], ["o:1", drill], ["i:1", offer()]];
  for (const [id, v] of bad) expect(entryProblem(id, v), JSON.stringify([id, v])).not.toBeNull();
});
it("lets whoever looks after it ask, and any teammate take it over", () => {
  const plain = first([at("i:1", drill)]), asked = first([at("i:1", drill), at("o:1", offer())]);
  const may = (what: (r: Row, me: Me) => boolean, r: Row) => [asha, ben, boss].map((m) => what(r, m));
  expect([may(mayOffer, plain), may(mayLookAfter, plain), may(mayEndOffer, plain)]).toEqual([[true, false, true], [false, false, true], [false, false, false]]);
  expect([may(mayOffer, asked), may(mayLookAfter, asked), may(mayEndOffer, asked)]).toEqual([[false, false, false], [false, true, true], [true, false, true]]);
});
it("is over once somebody else looks after it, also when the ask is still there", () => {
  const mine = at("o:1", offer()), taken = at("i:1", lookedAfterBy(drill, ben), "u2");
  expect(first([taken, mine]).offer).toBeUndefined();
  expect([leftOver([at("i:1", drill), mine], "u1", DAY), leftOver([taken, mine], "u1", DAY), leftOver([mine], "u1", DAY), leftOver([taken, mine], "u2", DAY)]).toEqual([[], [mine], [mine], []]);
});
it("says who can not any more, and to whom", () => {
  const own = first([at("i:1", drill), at("o:1", offer())]), left = first([at("i:1", drill), at("o:1", offer(boss))]);
  expect([offerText(own, ben), offerText(left, ben)]).toEqual(["Asha can't look after it any more.", "Asha no longer looks after it."]);
  expect([offerText(own, asha), offerText(left, asha)]).toEqual([expect.stringContaining("You asked"), expect.stringContaining("Mira asks")]);
  expect(rowText(own, ben, DAY)).toBe("Free · needs someone to look after it");
  expect(search([own], "needs someone")).toEqual([own]);
});
it("sorts by whose things they are, the person's own first, without those asked about already", () => {
  const all = [at("i:1", drill), at("i:2", tent, "u2"), at("i:3", { ...drill, name: "Lamp" }), at("i:4", { ...tent, owner: by(boss) }, "u9"), at("o:3", offer())];
  const names = (me: Me) => keepers(rows(all, me), me).map((k) => [k.name, k.rows.map((r) => r.item.name)]);
  expect([names(asha), names({ ...asha, id: "u5" }), names(boss)]).toEqual([[["Asha", ["Drill"]]], [], [["Mira", ["Tent"]], ["Asha", ["Drill"]], ["Ben", ["Tent"]]]]);
});
it("tells whoever looked after it who does now, and an agent that it needs someone", () => {
  const was = [at("i:1", drill), at("o:1", offer())];
  expect(newsOf(was, [at("i:1", lookedAfterBy(drill, ben), "u2")], asha, DAY).map((n) => n.text)).toEqual(["Ben looks after Drill now"]);
  expect(newsOf(was, [at("i:1", lookedAfterBy(drill, ben), "u2")], ben, DAY)).toEqual([]);
  expect(sharedList({ me: "u2", name: "Studio", day: DAY, entries: was }, "drill", DAY).things).toMatchObject([{ lookedAfterBy: "Asha", needsSomeoneToLookAfterIt: true }]);
});
