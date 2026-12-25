// "Put on a board" from research apps: what the shared builder makes is inside Canvas's limits, whole where it can be, and says
// what did not fit. Canvas's own reader is run on it in apps/canvas/test/researchArrival.test.ts.
import { describe, expect, it, vi } from "vitest";
import { BOARD_PUT_LIMITS as L, CANVAS_OFF, NO_CANVAS, boardHandoff, boardThing, boardPutId, boardQuote, cutWords, putOnBoard, type BoardGroup } from "../src/boardHandoff";
import { boardSections, plainWords } from "../src/boardMarkdown";

const many = (n: number, title = "Group"): BoardGroup => ({ title, items: Array.from({ length: n }, (_, i) => ({ text: `${title} ${i + 1}` })) });
const at = { id: "abcdefgh12345678", at: 1000 };

describe("boardHandoff", () => {
  it("makes the exact keys Canvas reads, with only the fields of a source", () => {
    const put = boardHandoff({ from: "browser", title: "Quay  walls\n", groups: [{ title: "Walls", items: [{ text: "Holds back ground", from: { kind: "page", url: "https://a.example/x?token=s3cret#top", quote: "Holds back ground", tab: 4 } as never }, { text: "No place", from: null }] }] }, at);
    expect(put).toEqual({ count: 2, left: 0, params: { handoff: { v: 1, ...at, from: "browser", title: "Quay walls", groups: [{ title: "Walls", items: [
      { text: "Holds back ground", from: { kind: "page", url: "https://a.example/x", quote: "Holds back ground" } }, { text: "No place" }] }] } } });
  });
  it("is null with no words at all, and drops empty notes and groups", () => {
    expect(boardHandoff({ from: "notes", title: "Empty", groups: [{ title: "A", items: [{ text: "  \n " }] }, { title: "B", items: [] }] })).toBeNull();
    const put = boardHandoff({ from: "notes", title: "", groups: [{ title: "", items: [{ text: "x" }, { text: " " }] }, { title: "B", items: [] }] }, at);
    expect(put?.params.handoff.title).toBe("Notes");
    expect(put?.params.handoff.groups).toEqual([{ title: "Notes", items: [{ text: "x" }] }]);
  });
  it("names the one whole thing it is, beside the words an older Canvas puts down", () => {
    const thing = { kind: "note", id: "n_1", title: "Quay walls" } as const;
    const put = boardHandoff({ from: "notes", title: "Quay walls", groups: [{ title: "Walls", items: [{ text: "One" }] }], thing: { ...thing, extra: 1 } as never }, at);
    expect(put?.params.handoff).toMatchObject({ groups: [{ title: "Walls", items: [{ text: "One" }] }], thing });
    expect(put?.params.handoff.thing).toEqual(thing);
    // Without words of its own its title is the one note.
    expect(boardHandoff({ from: "reader", title: "a.pdf", groups: [], thing: { kind: "file", path: "papers/a.pdf", title: "a.pdf" } }, at)?.params.handoff.groups).toEqual([{ title: "a.pdf", items: [{ text: "a.pdf" }] }]);
    expect(boardHandoff({ from: "notes", title: "x", groups: [{ title: "", items: [{ text: "x" }] }], thing: { kind: "poster" } as never }, at)?.params.handoff).not.toHaveProperty("thing");
  });
  it("reads a thing strictly, whoever sent it", () => {
    for (const t of [{ kind: "task", id: "t1", title: "A" }, { kind: "event", id: "e1", day: "2026-12-28", title: "A" }, { kind: "file", path: "a/b.md", title: "A" }]) expect(boardThing({ ...t, place: { workspace: "w" } })).toEqual(t);
    for (const bad of [null, "x", {}, { kind: "item", app: "a.b", id: "x", title: "A" }, { kind: "note", id: "n" }, { kind: "note", id: " ", title: "A" }, { kind: "note", id: "a\nb", title: "A" }, { kind: "event", id: "e", title: "A" }, { kind: "event", id: "e", day: "2026-13-40", title: "A" }, { kind: "file", path: "../a", title: "A" }]) expect(boardThing(bad), JSON.stringify(bad)).toBeNull();
  });
  it("makes a new id for every press", () => {
    expect(boardPutId()).toMatch(/^[a-z0-9]{16}$/);
    expect(boardPutId()).not.toBe(boardPutId());
  });
  it("cuts words to Canvas's lengths, never through an emoji", () => {
    const put = boardHandoff({ from: "agent", title: "t".repeat(300), about: "a".repeat(900), groups: [{ title: "g".repeat(200), items: [{ text: "w".repeat(900) }] }] }, at);
    const h = put?.params.handoff;
    expect([h?.title.length, h?.about?.length, h?.groups[0]?.title.length, h?.groups[0]?.items[0]?.text.length]).toEqual([L.title, L.about - 1, L.groupTitle, L.item]);
    expect(cutWords(`${"a".repeat(8)}😀bcd`, 10)).toBe(`${"a".repeat(8)}…`);
  });
  it("lets a long group go on in the next, up to eight", () => {
    const put = boardHandoff({ from: "reader", title: "T", groups: [many(100, "Tides")] }, at);
    expect(put?.params.handoff.groups.map((g) => [g.title, g.items.length])).toEqual([["Tides", 40], ["Tides (2)", 40], ["Tides (3)", 20]]);
    expect([put?.count, put?.left, put?.params.handoff.about]).toEqual([100, 0, undefined]);
  });
  it("shares the room between groups and says how many did not fit", () => {
    const put = boardHandoff({ from: "reader", title: "T", about: "Two PDFs", groups: [many(200, "Long"), many(3, "Short")] }, at);
    const groups = put?.params.handoff.groups ?? [];
    expect(groups.at(-1)).toMatchObject({ title: "Short" });
    expect(groups.at(-1)?.items).toHaveLength(3);
    expect(groups.reduce((n, g) => n + g.items.length, 0)).toBe(L.total);
    expect(groups.every((g) => g.items.length <= L.items)).toBe(true);
    expect([put?.count, put?.left]).toEqual([150, 53]);
    expect(put?.params.handoff.about).toBe("Two PDFs\n53 more did not fit on the board.");
  });
  it("puts what is past eight groups into the last", () => {
    const put = boardHandoff({ from: "browser", title: "T", groups: Array.from({ length: 11 }, (_, i) => many(1, `P${i}`)) }, at);
    const groups = put?.params.handoff.groups ?? [];
    expect(groups.map((g) => g.title)).toEqual(["P0", "P1", "P2", "P3", "P4", "P5", "P6", "Everything else"]);
    expect(groups[7]?.items.map((i) => i.text)).toEqual(["P7 1", "P8 1", "P9 1", "P10 1"]);
  });
});

describe("boardQuote", () => {
  it("keeps the person's own words whole and cuts the passage", () => {
    expect(boardQuote("The tide rose.", { before: "Why it matters" })).toBe("Why it matters\n\n“The tide rose.”");
    expect(boardQuote("The tide rose.", { after: "Check" })).toBe("“The tide rose.”\n\nCheck");
    const long = boardQuote("word ".repeat(300), { before: "Mine" });
    expect(long.startsWith("Mine\n\n“word")).toBe(true);
    expect(long.endsWith("…”")).toBe(true);
    expect(long.length).toBeLessThanOrEqual(L.item);
    expect(boardQuote("word ".repeat(300), { before: "m".repeat(590) })).toBe("m".repeat(590));
  });
});

describe("boardSections", () => {
  it("makes a section for each heading and a note for each quote, item, row and paragraph", () => {
    const md = "Intro with **bold** and a [link](https://a.example/x).\n\n## Findings\n\n- First\n  - Under it\n  goes on\n- [ ] Second\n\n> A quote\n> over two lines\n\n---\n\n| Port | Tide |\n| --- | --- |\n| Hull | 6.4 m |\n\n```js\nconst a = 1;\n```\n## Empty\n";
    expect(boardSections(md).map((s) => [s.title, s.items.map((i) => `${i.kind}@${i.from}-${i.to}: ${i.text}`)])).toEqual([
      ["", ["text@0-0: Intro with bold and a link."]],
      ["Findings", ["item@4-6: First\n• Under it goes on", "item@7-7: Second", "quote@9-10: A quote\nover two lines", "row@16-16: Hull\nTide: 6.4 m", "code@18-20: const a = 1;"]],
    ]);
    expect(boardSections(md)[0]?.items[0]?.links).toEqual([{ url: "https://a.example/x", words: "link" }]);
  });
  it("splits a long paragraph at a sentence, so no word is lost", () => {
    const text = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} is here.`).join(" ");
    const items = boardSections(text)[0]?.items ?? [];
    expect(items.length).toBeGreaterThan(1);
    expect(items.every((i) => i.text.length <= L.item && i.text.endsWith("."))).toBe(true);
    expect(items.map((i) => i.text).join(" ")).toBe(text);
  });
  it("keeps the headings that matter when there are more than eight", () => {
    const md = ["A", "B", "C"].map((t) => `## ${t}\n\n${[1, 2, 3].map((n) => `### ${t}${n}\n\nWords ${t}${n}`).join("\n\n")}`).join("\n\n");
    const s = boardSections(md);
    expect(s.map((x) => x.title)).toEqual(["A", "B", "C"]);
    expect(s[0]?.items.map((i) => i.text)).toEqual(["A1", "Words A1", "A2", "Words A2", "A3", "Words A3"]);
  });
  it("reads an unclosed fence and an empty text", () => {
    expect(boardSections("")).toEqual([]);
    expect(boardSections("```\nx = 1")[0]?.items[0]?.text).toBe("x = 1");
    expect(plainWords("See [[Tides|the tides]] in snake_case_name and _this_")).toBe("See the tides in snake_case_name and this");
  });
});

describe("putOnBoard", () => {
  const put = boardHandoff({ from: "notes", title: "T", groups: [many(1)] }, at);
  if (!put) throw new Error("no put");
  const host = (apps: unknown) => ({ request: vi.fn(async () => { if (apps instanceof Error) throw apps; return apps; }), ui: { openView: vi.fn() } });
  it("opens Canvas when it is here, and when the list cannot be read", async () => {
    for (const apps of [[{ id: "dev.mini.canvas", enabled: true }], new Error("offline"), { odd: true }]) {
      const h = host(apps);
      expect(await putOnBoard(h, put)).toEqual({ ok: true });
      expect(h.ui.openView).toHaveBeenCalledWith({ app: "dev.mini.canvas", view: "main", slot: "pane", params: put.params });
    }
  });
  it("says so when Canvas is missing, off or does not open", async () => {
    for (const [apps, message] of [[[], NO_CANVAS], [[{ id: "dev.mini.canvas", enabled: false }], CANVAS_OFF]] as const) {
      const h = host(apps);
      expect(await putOnBoard(h, put)).toEqual({ ok: false, message });
      expect(h.ui.openView).not.toHaveBeenCalled();
    }
    const h = host([{ id: "dev.mini.canvas" }]);
    h.ui.openView.mockImplementation(() => { throw new Error("no shell"); });
    expect(await putOnBoard(h, put)).toEqual({ ok: false, message: "Canvas could not be opened. Try again." });
  });
});
