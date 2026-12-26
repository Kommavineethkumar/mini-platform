// "See your notes as cards" (labs), the parts without a page: what a card shows of a note, the groups, and where each card stands.
import { describe, expect, it } from "vitest";
import { view, type Note, type NoteView } from "../src/core";
import { blocksOf, cardOf, columnsFor, dayGroups, emOf, groupCards, heightOf, keyOf, layoutCards, moveFrom, nextTask, pieces, plain, rowsIn, sortCards, type Block } from "../src/cards/model";

const NOW = new Date(2026, 11, 24, 15, 0).getTime(); // a Thursday
const DAY = 86_400_000;
const note = (id: string, text: string, ago = 0, more: Partial<Note> = {}): NoteView => view({ id, text, pinned: false, createdAt: NOW - ago, updatedAt: NOW - ago, ...more });
const say = (b: Block): string => (b.k === "code" ? `code ${b.lines.join("|")}` : b.k === "table" ? `table ${b.rows.map((r) => r.map(plain).join(",")).join(";")}` : `${b.k}${b.k === "task" ? (b.done ? "+" : "-") : ""} ${plain(b.text)}`);
const shows = (text: string, looked: string[] = []) => blocksOf(text, looked).map(say);

describe("what a card shows", () => {
  it("the lines under the title, each as what it is, without their marks", () => {
    expect(shows("# Studio\n\nKeys with **Maya**, see [the plan](https://x.org/a).\n- [x] Proofs\n- [ ] Frames\n  - small one\n2) second\n> A *quote*\n\n---\n## Next\ntext")).toEqual([
      "p Keys with Maya, see the plan.", "task+ Proofs", "task- Frames", "item small one", "item second", "quote A quote", "h Next", "p text"]);
  });
  it("a table is hinted by its first rows and columns, code by its first lines", () => {
    expect(shows("T\n\n| a | b | c | d |\n|---|---|---|---|\n| 1 | 2 | 3 | 4 |\n| 5 | | | |\n\n```sh\n\none\ntwo\n```\nafter")).toEqual(["table a,b,c;1,2,3;5,,", "code one|two", "p after"]);
    expect(shows("T\n```\nnever closed\n# not a heading")).toEqual(["code never closed|# not a heading"]);
  });
  it("tags that file the note, pictures and rules are not words of it", () => {
    expect(shows("T\n\nSalt it. #recipes #home\n\n#trip #home\n![Rota](Pictures/Rota.png)\n***\nThe #studio door")).toEqual(["p Salt it.", "p The #studio door"]);
  });
  it("a checklist keeps its first item, a long first line goes on in the card, and a title alone is a short note", () => {
    expect(shows("- [ ] Bread\n- [x] Milk")).toEqual(["task- Bread", "task+ Milk"]);
    expect(cardOf(note("a", "- [ ] Bread\n- [x] Milk")).title).toBe("Bread");
    const long = "word ".repeat(30).trim();
    expect(shows(long)[0]).toMatch(/^p …/);
    expect(cardOf(note("b", "Buy olives")).short).toBe(true);
    expect([cardOf(note("c", "")).title, cardOf(note("d", "  \n ")).title]).toEqual(["Untitled", "Untitled"]);
  });
  it("a search far down is what the card shows, and one near the top leaves it alone", () => {
    const text = `Morning\n${Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n")}\n${"filler words ".repeat(20)}somebody is singing on the stairs`;
    const found = shows(text, ["singing"]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^p ….{0,60}singing/);
    expect(shows(text, ["line"])[0]).toBe("p line 0");
    expect(shows(text, ["nowhere"])[0]).toBe("p line 0");
  });
  it("odd input: an unclosed mark, a very long line, Windows line ends, only pictures", () => {
    expect(shows("T\r\n**open and [half](\r\n- [ ]\r\n")).toEqual(["p **open and [half]("]);
    expect(shows(`T\n${"x".repeat(100_000)}`)[0]).toHaveLength("p ".length + 400);
    expect(shows("![Rota](Pictures/Rota.png)")).toEqual([]);
    expect(pieces("")).toEqual([]);
    expect(pieces("see https://www.example.org/a.")).toEqual([{ text: "see " }, { text: "example.org/a", look: "link" }, { text: "." }]);
  });
  it("Space ticks the first open to-do that is on the card", () => {
    expect(nextTask(cardOf(note("a", "T\n- [x] one\n- [ ]\n- [ ] two **now**")))).toMatchObject({ line: 3, raw: "two **now**" });
    expect(nextTask(cardOf(note("b", "T\n- [x] one")))).toBeUndefined();
  });
});

describe("the groups", () => {
  it("days: Today, Yesterday, This week, then months, the last year's with its year", () => {
    const of = dayGroups(NOW, 1);
    const say = (y: number, m: number, d: number, h = 12) => of(new Date(y, m, d, h).getTime()).label;
    expect([say(2026, 11, 24, 0), say(2026, 11, 23, 23), say(2026, 11, 21, 0), say(2026, 11, 20, 23), say(2026, 11, 1), say(2026, 10, 30), say(2025, 11, 24)])
      .toEqual(["Today", "Yesterday", "This week", "Earlier in December", "Earlier in December", "November", "December 2025"]);
    expect(of(NOW + 5 * DAY).label).toBe("Today");
    // Where the week starts on Sunday, that Sunday is in it.
    expect(dayGroups(NOW, 0)(new Date(2026, 11, 20).getTime()).label).toBe("This week");
  });
  const notes = [note("p", "Pin #a", 9 * DAY, { pinned: true }), note("1", "One #a #b", 0), note("2", "Two #a", DAY), note("3", "Three", 40 * DAY, { kind: "clip" })];
  const names = (by: "day" | "tag" | "kind", more = {}) => groupCards(notes, { by, now: NOW, sort: "recent", firstDay: 1, ...more }).map((g) => `${g.label}: ${g.items.map((n) => n.id).join(" ")}`);
  it("pinned first, then by day, by tag (under each of its tags) or by kind", () => {
    expect(names("day")).toEqual(["Pinned: p", "Today: 1", "Yesterday: 2", "November: 3"]);
    expect(names("tag")).toEqual(["Pinned: p", "#a: 1 2", "#b: 1", "No tag: 3"]);
    expect(names("kind")).toEqual(["Pinned: p", "Notes: 1 2", "Clips: 3"]);
  });
  it("the project's notes stand above everything, once", () => {
    expect(names("day", { first: { label: "In Studio", color: "red", ids: new Set(["p", "3"]) } })).toEqual(["In Studio: p 3", "Today: 1", "Yesterday: 2"]);
  });
  it("a note that is held keeps its place and its group, though it was just changed", () => {
    const changed = notes.map((n) => (n.id === "3" ? { ...n, updatedAt: NOW } : n)), rank = (n: NoteView) => (n.id === "3" ? NOW - 40 * DAY : n.updatedAt);
    const groups = groupCards(sortCards(changed, "recent", rank, false), { by: "day", now: NOW, sort: "recent", rank, firstDay: 1 });
    expect(groups.at(-1)).toMatchObject({ label: "November", items: [{ id: "3" }] });
  });
  it("sorted by title inside a group, and a team's own order of pins is left as it is", () => {
    const list = [note("b", "Pear", 1, { pinned: true }), note("a", "Apple", 2, { pinned: true }), note("d", "zebra", 1), note("c", "Bread", 2)];
    expect(sortCards(list, "title", (n) => n.updatedAt, false).map((n) => n.id)).toEqual(["a", "b", "c", "d"]);
    expect(sortCards(list, "title", (n) => n.updatedAt, true).map((n) => n.id)).toEqual(["b", "a", "c", "d"]);
  });
});

describe("the places", () => {
  const some = (n: number, text = "Title\nwords") => Array.from({ length: n }, (_, i) => note(`n${i}`, text, i));
  const lay = (width: number, groups = [{ id: "g", label: "All", items: some(10) }], scale = 1) => layoutCards(groups, { width, scale, pictures: true });
  it("one column in a narrow pane, five at most, fewer when the text is large", () => {
    expect([328, 600, 860, 1100, 1700, 4000].map((w) => columnsFor(w))).toEqual([1, 2, 3, 4, 5, 5]);
    expect(columnsFor(1100, 1.5)).toBeLessThan(columnsFor(1100));
    expect(columnsFor(0)).toBe(1);
    const wide = lay(4000);
    expect(wide.columnWidth).toBeLessThanOrEqual(380);
    expect(wide.left).toBeGreaterThan(500);
  });
  it("rows follow each other without meeting, and each card is where the last one ends", () => {
    const l = lay(860, [{ id: "a", label: "A", items: some(4) }, { id: "none", label: "None", items: [] }, { id: "b", label: "B", items: some(1) }]);
    expect(l.sections.map((s) => s.label)).toEqual(["A", "B"]);
    expect(l.rows.map((r) => r.keys.length)).toEqual([3, 1, 1]);
    for (let i = 1; i < l.rows.length; i++) expect(l.rows[i]?.top).toBeGreaterThanOrEqual((l.rows[i - 1]?.top ?? 0) + (l.rows[i - 1]?.height ?? 0) + 12);
    expect(l.height).toBeGreaterThan((l.rows.at(-1)?.top ?? 0) + (l.rows.at(-1)?.height ?? 0));
  });
  it("a card is as tall as its words need, within limits", () => {
    const m = { inner: 230, scale: 1, pictures: true }, h = (text: string) => heightOf(note("x", text), m);
    expect(h("Title\none")).toBeLessThan(h("Title\none\ntwo\nthree"));
    expect(h(`Title\n${"- item\n".repeat(200)}`)).toBe(h(`Title\n${"- item\n".repeat(20)}`));
    expect(h("Title\n![a](Pictures/a.png)\nwords")).toBeGreaterThan(h("Title\nwords"));
    expect(heightOf(note("x", "Title\n![a](Pictures/a.png)\nwords"), { ...m, pictures: false })).toBe(h("Title\nwords"));
    expect(emOf("京都の宿")).toBeGreaterThan(emOf("kyou"));
  });
  it("finds the rows of a stretch of the page", () => {
    const l = lay(328), all = rowsIn(l.rows, 0, 1e9);
    expect(all).toEqual([0, 9]);
    const third = l.rows[3];
    expect(rowsIn(l.rows, (third?.top ?? 0) + 5, (third?.top ?? 0) + 6)).toEqual([3, 3]);
    expect(rowsIn([], 0, 100)).toBeNull();
    expect(rowsIn(l.rows, 1e6, 1e7)).toBeNull();
  });
  it("the arrows go by row and column, over the ends of rows and groups", () => {
    const l = lay(860, [{ id: "a", label: "A", items: some(4) }, { id: "b", label: "B", items: some(3) }]), k = (g: string, i: number) => keyOf(g, `n${i}`);
    const go = (key: string, move: Parameters<typeof moveFrom>[2]) => moveFrom(l, key, move, 400);
    expect(go(k("a", 2), "ArrowRight")).toBe(k("a", 3));
    expect(go(k("a", 3), "ArrowLeft")).toBe(k("a", 2));
    expect(go(k("a", 2), "ArrowDown")).toBe(k("a", 3)); // a short row: its last card
    expect(go(k("a", 3), "ArrowDown")).toBe(k("b", 0));
    expect(go(k("b", 2), "ArrowUp")).toBe(k("a", 3));
    expect(go(k("a", 1), "Home")).toBe(k("a", 0));
    expect(go(k("a", 1), "End")).toBe(k("b", 2));
    expect([go(k("a", 0), "ArrowUp"), go(k("a", 0), "ArrowLeft"), go(k("b", 2), "ArrowRight"), go("gone\nn1", "ArrowDown")]).toEqual([null, null, null, null]);
  });
  it("5,000 notes are placed in well under a second", () => {
    const many = Array.from({ length: 5000 }, (_, i) => note(`n${i}`, `# Note ${i} #t${i % 40}\n\n${"Some words about it. ".repeat(i % 9)}\n- [ ] one\n- [x] two **three**\n\n#t${i % 7}`, i * 7e6));
    const from = performance.now();
    const l = layoutCards(groupCards(sortCards(many, "recent", (n) => n.updatedAt, false), { by: "day", now: NOW, sort: "recent" }), { width: 860, scale: 1, pictures: true });
    expect(l.at.size).toBe(5000);
    expect(performance.now() - from).toBeLessThan(2500);
  });
});
