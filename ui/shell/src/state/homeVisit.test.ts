import { expect, it } from "vitest";
import { projectCards } from "./homeProject";
import { changesIn, newsCount, newsOf, NO_VISIT, seeIn, visitOf } from "./homeVisit";
import { heldBy, itemOf, thingKey, type ProjectItem } from "./projects";
import { keyOf, type SbEntry } from "./sidebarModel";

const N = "dev.mini.notes", B = "dev.mini.browser";
const MIN = 60_000, NOW = 100 * MIN, MARK = 50 * MIN;
const note = (id: string, min: number, x: Partial<SbEntry> = {}): SbEntry => ({ appId: N, id, kind: "item", title: `Note ${id}`, lastActiveAt: min * MIN, ...x });
const items = (rows: SbEntry[], added = 1) => rows.map((r) => itemOf({ ...r, private: false, redacted: false }, added * MIN)).filter((i): i is ProjectItem => i !== null);
const at = (rows: SbEntry[], p: { items: ProjectItem[] }, covers: string[] = []) => visitOf(changesIn(p, MARK, { entries: rows, covers: new Set(covers), front: null, time: NOW }));

it("keeps what changed since the mark and what is new, and not what Right now says, a page, or a hidden thing", () => {
  const rows = [note("old", 40), note("a", 60), note("run", 70), note("p", 80, { private: true }), note("r", 80, { redacted: true }), { appId: B, id: "t", kind: "tab" as const, title: "Page", url: "https://t.test/", lastActiveAt: 90 * MIN }, note("n", 90)];
  const p = { items: [...items(rows.slice(0, -1)), ...items(rows.slice(-1), 60)] };
  const v = at(rows, p, [keyOf(note("run", 70))]);
  expect([...v]).toEqual([[thingKey(note("a", 0)), { at: 60 * MIN, fresh: false }], [thingKey(note("n", 0)), { at: 90 * MIN, fresh: true }]]);
  expect(newsCount(v, heldBy(p, rows))).toBe("1 changed, 1 new");
  expect(heldBy(p, rows).map((h) => newsOf(v, h))).toEqual([null, 60 * MIN, null, null, null, null, "new"]);
});

it("says nothing more of a thing once it was in front, and keeps its place", () => {
  const rows = [note("a", 1), note("b", 60), note("c", 70)], p = { items: items(rows) }, v = at(rows, p);
  const after = seeIn(v, [thingKey(note("b", 0))]);
  expect(newsCount(after, heldBy(p, rows))).toBe("1 changed");
  expect(projectCards(p, rows, String, after)[0]?.held.map((h) => h.item.id)).toEqual(["b", "c", "a"]);
  expect(seeIn(after, [thingKey(note("b", 0)), thingKey(note("a", 0))])).toBe(after);
});

it("a card has what was news first, all of it in sight, and is as it was without any", () => {
  const rows = ["a", "b", "c", "d", "e", "f", "g"].map((id, i) => note(id, i ? 60 : 1)), p = { items: items(rows) };
  const [card] = projectCards(p, rows, String, at(rows, p));
  expect(card?.held.map((h) => h.item.id)).toEqual(["b", "c", "d", "e", "f", "g", "a"]);
  expect(card?.shown).toBe(6);
  expect(projectCards(p, rows, String, NO_VISIT)[0]).toMatchObject({ shown: 5, held: rows.map((r) => ({ item: { id: r.id } })) });
});

it("a row says when it changed last, also after another change", () => {
  const rows = [note("a", 60)], p = { items: items(rows) }, v = at(rows, p);
  expect(heldBy(p, [note("a", 95)]).map((h) => newsOf(v, h))).toEqual([95 * MIN]);
  expect(heldBy(p, []).map((h) => newsOf(v, h))).toEqual([null]);
});
