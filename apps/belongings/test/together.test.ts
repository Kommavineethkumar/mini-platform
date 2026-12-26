// Things that go together: which group counts, what may be taken and booked at once, and how it is said.
import { expect, it } from "vitest";
import { book, entryProblem, type Entry, handTo, type Item, leftOver, type Me, type Row, rowsOf } from "../src/equipment";
import { sharedList, teamSection } from "../src/teamGlance";
import { backText, bookableOf, bookAllProblem, choices, freeOf, type Group, mineOf, someText, takeText, together } from "../src/together";

const DAY = "2026-12-24";
const asha: Me = { id: "u1", name: "Asha", manages: false }, ben: Me = { id: "u2", name: "Ben", manages: false };
const by = ({ id, name }: Me) => ({ id, name });
const item = (name: string, o: Partial<Item> = {}): Item => ({ kind: "item", name, owner: by(asha), ...o });
let seq = 0;
const at = (id: string, value: Entry["value"], who = "u1"): Entry => ({ id, value, seq: ++seq, by: who, at: seq });
const group = (...of: string[]): Group => ({ kind: "group", ...by(asha), of });
const three = [at("i:1", item("Camera")), at("i:2", item("Tripod")), at("i:3", item("Microphone"))];
const row = (rows: Row[], name: string) => rows.find((r) => r.item.name === name) as Row;
const names = (rows: Row[]) => rows.map((r) => r.item.name);

it("takes only what the app writes", () => {
  expect(entryProblem("g:x", group("1", "2"))).toBeNull();
  const bad: [string, unknown][] = [["g:", group("1", "2")], ["g:a~b", group("1", "2")], ["g:x", group("1")], ["g:x", group("1", "1")], ["g:x", group("1", "")], ["g:x", group("1", "a~b")], ["g:x", { ...group("1", "2"), more: 1 }],
    ["g:x", { ...group("1", "2"), id: "" }], ["g:x", group(...Array.from({ length: 13 }, (_, i) => String(i)))], ["g:x", { ...group("1", "2"), of: "1,2" }], ["i:x", group("1", "2")]];
  for (const [id, v] of bad) expect(entryProblem(id, v), JSON.stringify([id, v])).not.toBeNull();
});
it("lists a thing first and what goes with it by name, from each of them", () => {
  const rows = rowsOf([...three, at("i:4", item("Drill")), at("g:x", group("1", "2", "3"))], "u2", DAY);
  expect(["Camera", "Tripod", "Drill"].map((n) => names(together(row(rows, n), rows)))).toEqual([["Camera", "Microphone", "Tripod"], ["Tripod", "Camera", "Microphone"], ["Drill"]]);
});
it("leaves out what is no longer shared, and is over with one thing left", () => {
  const g = at("g:x", group("1", "2", "9")), rows = rowsOf([...three, g], "u1", DAY);
  expect(names(together(row(rows, "Camera"), rows))).toEqual(["Camera", "Tripod"]);
  const alone = [three[0] as Entry, g];
  expect(rowsOf(alone, "u1", DAY)[0]?.goes).toBeUndefined();
  expect([leftOver([...three, g], "u1", DAY), leftOver(alone, "u1", DAY), leftOver(alone, "u2", DAY)]).toEqual([[], [g], []]);
});
it("counts a thing in one group, the same for everyone", () => {
  const a = at("g:a", group("1", "2")), b = at("g:b", group("2", "3")), goes = (all: Entry[]) => rowsOf(all, "u1", DAY).map((r) => r.goes?.key);
  expect([goes([...three, a, b]), goes([b, a, ...three])]).toEqual([["g:a", undefined, "g:a"], ["g:a", undefined, "g:a"]]);
});
it("offers what does not go with something else already", () => {
  const rows = rowsOf([...three, at("i:4", item("Drill")), at("i:5", item("Bits")), at("i:6", item("Apron")), at("g:x", group("1", "2")), at("g:y", group("4", "5"))], "u1", DAY);
  expect([names(choices(row(rows, "Camera"), rows)), names(choices(row(rows, "Apron"), rows))]).toEqual([["Tripod", "Apron", "Microphone"], ["Microphone"]]);
});
it("takes, books and brings back what each person may", () => {
  const rows = rowsOf([at("i:1", item("Camera")), at("i:2", handTo(item("Tripod"), ben, DAY)), at("i:3", item("Microphone", { ask: true })), at("i:4", item("Light", { fault: { ...by(ben), on: DAY } })), at("g:x", group("1", "2", "3", "4"))], "u2", DAY);
  const all = together(row(rows, "Camera"), rows);
  expect([freeOf(all, ben, DAY), freeOf(all, asha, DAY), mineOf(all, ben), bookableOf(all, ben)].map(names)).toEqual([["Camera"], ["Camera", "Light", "Microphone"], ["Tripod"], ["Camera", "Light", "Tripod"]]);
});
it("names the thing whose days are taken", () => {
  const all = [{ item: item("Camera") }, { item: book(item("Tripod"), ben, "2026-12-28", "2026-12-29", DAY) }];
  expect([bookAllProblem(all, "2026-12-28", "2026-12-28", asha, DAY), bookAllProblem(all, "2026-12-30", "2026-12-30", asha, DAY), bookAllProblem(all, "2026-12-01", "2026-12-01", asha, DAY)])
    .toEqual(["Tripod: Ben has booked 28 to 29 Dec. Pick other days.", "", "Pick today or a later day."]);
});
it("says how many", () => {
  expect([takeText(2, 2), takeText(3, 3), takeText(2, 3), backText(2, 2), backText(3, 3), backText(2, 3)]).toEqual(["Take both", "Take all 3", "Take 2 of 3", "Both are back", "All 3 are back", "The 2 I have are back"]);
  const rows = rowsOf(three, "u1", DAY);
  expect([1, 2, 3].map((n) => someText(rows.slice(0, n)))).toEqual(["Camera", "Camera and Microphone", "Camera and 2 more"]);
});
it("is told where Belongings is not open", () => {
  const copy = { me: "u2", name: "Studio", day: DAY, entries: [...three, at("g:x", group("1", "2"))] };
  expect(sharedList(copy, "", DAY).things.map((t) => t.goesWith)).toEqual([["Tripod"], undefined, ["Camera"]]);
  expect(teamSection(copy, "camera", DAY, 5).items[0]?.detail).toMatchObject({ facts: expect.arrayContaining([{ label: "Goes with", value: "Tripod" }]) });
});
