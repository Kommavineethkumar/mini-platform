// Asking for a thing back: who may, who is asked, and when the ask is over.
import { expect, it } from "vitest";
import { backBy, entryProblem, type Entry, handTo, type Item, leftOver, type Me, morningOf, needsMe, type Row, rowsOf, rowText, search, setDown } from "../src/equipment";
import { newsOf } from "../src/news";
import { mayEndRecall, mayRecall, type Recall, recallKey, recallText, sameHolder } from "../src/recall";
import { sharedList, teamComing } from "../src/teamGlance";

const DAY = "2026-12-24", BY = "2026-12-28";
const asha: Me = { id: "u1", name: "Asha", manages: false }, ben: Me = { id: "u2", name: "Ben", manages: false }, boss: Me = { id: "u9", name: "Mira", manages: true };
const by = ({ id, name }: Me) => ({ id, name });
const drill: Item = { kind: "item", name: "Drill", owner: by(asha), holder: { ...by(ben), since: "2026-12-01" } };
let seq = 0;
const at = (id: string, value: Entry["value"], who = "u1"): Entry => ({ id, value, seq: ++seq, by: who, at: seq });
const recall = (day = BY, of = "u2", who: Me = asha): Recall => ({ kind: "recall", ...by(who), on: DAY, by: day, of });
const first = (entries: Entry[], me = ben) => rowsOf(entries, me.id, DAY)[0] as Row;

it("takes only what the app writes", () => {
  expect([recallKey("i:1"), entryProblem("b:1", recall())]).toEqual(["b:1", null]);
  const bad: [string, unknown][] = [["b:", recall()], ["b:1~2", recall()], ["b:1", { ...recall(), of: "" }], ["b:1", { ...recall(), by: "soon" }], ["b:1", { ...recall(), on: undefined }], ["b:1", { ...recall(), more: 1 }], ["b:1", { ...recall(), name: "" }], ["b:1", drill], ["i:1", recall()]];
  for (const [id, v] of bad) expect(entryProblem(id, v), JSON.stringify([id, v])).not.toBeNull();
});
it("is for whoever looks after it, once, while somebody else has it", () => {
  const may = (what: (r: Row, me: Me) => boolean, r: Row) => [asha, ben, boss].map((m) => what(r, m)), out = first([at("i:1", drill)]), asked = first([at("i:1", drill), at("b:1", recall())]);
  expect([may(mayRecall, out), may(mayEndRecall, out)]).toEqual([[true, false, true], [false, false, false]]);
  expect([may(mayRecall, asked), may(mayEndRecall, asked)]).toEqual([[false, false, false], [true, false, true]]);
  expect(may(mayRecall, first([at("i:1", setDown(drill, DAY))]))).toEqual([false, false, false]);
});
it("lists what else the same person has, of what this person looks after", () => {
  const item = (name: string, o: Partial<Item> = {}): Item => ({ ...drill, name, ...o });
  const rows = rowsOf([at("i:1", item("Tent")), at("i:2", item("Lamp")), at("i:3", item("Rope", { owner: by(boss) })), at("i:4", item("Saw", { holder: { ...by(boss), since: DAY } })), at("i:5", item("Asked")), at("b:5", recall())], "u1", DAY);
  const names = (me: Me) => sameHolder(rows, rows.find((r) => r.item.name === "Tent") as Row, me).map((r) => r.item.name);
  expect([names(asha), names(boss)]).toEqual([["Tent", "Lamp"], ["Tent", "Lamp", "Rope"]]);
});
it("waits for whoever has it until it is back or they said when", () => {
  const ask = at("b:1", recall()), need = (item: Item, me = ben, r = ask) => needsMe(first([at("i:1", item), r], me), me, DAY);
  expect([need(drill), need(drill, asha), need(drill, boss)]).toEqual(["recall", null, null]);
  expect([need(backBy(drill, "2026-12-27")), need(backBy(drill, BY)), need(backBy(drill, "2026-12-30")), need(backBy(drill, "2026-12-20"))]).toEqual([null, null, "recall", "due"]);
});
it("is over once it left those hands, also when the ask is still there", () => {
  const ask = at("b:1", recall()), back = at("i:1", setDown(drill, DAY), "u2"), on = at("i:1", handTo(drill, boss, DAY));
  expect([first([back, ask]).recall, first([on, ask]).recall]).toEqual([undefined, undefined]);
  expect([leftOver([back, ask], "u1", DAY), leftOver([on, ask], "u1", DAY), leftOver([ask], "u1", DAY), leftOver([back, ask], "u2", DAY), leftOver([at("i:1", drill), ask], "u1", DAY)]).toEqual([[ask], [ask], [ask], [], []]);
});
it("was about the time before when they have taken it again since", () => {
  const ask = at("b:1", recall()), taken = (since: string) => at("i:1", { ...drill, holder: { ...by(ben), since } });
  expect(["2026-12-24", "2026-12-25", "2026-12-26"].map((d) => !!first([taken(d), ask]).recall)).toEqual([true, true, false]);
  expect([leftOver([taken("2026-12-25"), ask], "u1", DAY), leftOver([taken("2026-12-26"), ask], "u1", DAY)]).toEqual([[], [ask]]);
});
it("says who asks whom, and is found by it", () => {
  const r = first([at("i:1", drill), at("b:1", recall())]);
  expect([ben, asha, boss].map((m) => recallText(r, m, DAY))).toEqual(["Asha asks for it back by 28 Dec", "You asked Ben to bring it back by 28 Dec", "Asha asked Ben to bring it back by 28 Dec"]);
  expect(recallText(first([at("i:1", drill), at("b:1", recall(DAY))]), ben, DAY)).toBe("Asha asks for it back by today");
  expect(rowText(r, asha, DAY)).toBe("Ben has it since 1 Dec · asked back by 28 Dec");
  expect([search([r], "asked back").length, search([first([at("i:1", drill)])], "asked back").length]).toEqual([1, 0]);
});
it("is told at once to whoever has it, and the answer to whoever asked", () => {
  const thing = at("i:1", drill), ask = at("b:1", recall()), told = (was: Entry[], now: Entry[], me: Me) => newsOf(was, now, me, DAY).map((n) => n.text);
  expect([told([thing], [thing, ask], ben), told([thing], [thing, ask], asha), told([thing], [thing, ask], boss), told([thing, ask], [thing, ask], ben)]).toEqual([["Asha asks for Drill back by 28 Dec"], [], [], []]);
  expect(told([thing, ask], [thing, at("b:1", recall("2026-12-26"))], ben)).toEqual(["Asha asks for Drill back by 26 Dec"]);
  expect(told([thing, ask], [at("i:1", backBy(drill, "2026-12-27"), "u2"), ask], asha)).toEqual(["Ben brings Drill back by 27 Dec"]);
  const back = at("i:1", setDown(drill, DAY), "u2");
  expect([told([thing, ask], [back, ask], asha), told([thing, ask], [back, ask], boss)]).toEqual([["Drill is back, as you asked"], []]);
});
it("is counted once in the morning of the last day", () => {
  const back = (item: Item, day: string, me = "u2") => morningOf([at("i:1", item), at("b:1", recall(day))], me, DAY).back;
  expect([back(drill, DAY), back(backBy(drill, DAY), DAY), back(drill, BY), back(drill, DAY, "u1")]).toEqual([1, 1, 0, 0]);
});
it("is told where Belongings is not open", () => {
  const copy = (me: string, item = drill) => ({ me, name: "Studio", day: DAY, entries: [at("i:1", item), at("b:1", recall())] });
  expect([teamComing(copy("u2"), DAY), teamComing(copy("u1"), DAY), teamComing(copy("u2", backBy(drill, "2026-12-26")), DAY)].map((all) => all.map((w) => w.subtitle))).toEqual([["Asha asks for it back by 28 Dec"], [], ["Due back 26 Dec"]]);
  expect(sharedList(copy("u2"), "drill", DAY).things[0]?.askedBack).toEqual({ askedBy: "Asha", by: BY });
});
