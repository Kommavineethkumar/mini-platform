// Pins as places in the Reader: the pure rules (src/place.ts). A pinned PDF keeps the page, the point on it and the zoom,
// comes back there while the document is the one it was kept in, and says plainly when the document changed, falling back
// to the page that still holds the kept page's words, else the same page number.
import { describe, expect, it } from "vitest";
import {
  docChanged, foldWords, isSpot, loadPlaces, MAX_PINS, pinnable, placeActions, placesKey, placeStateOf, readPlaces, resolveSpot,
  savePlaces, sidebarEntries, spotAt, spotNote, SPOT_WORDS, withoutPin, withoutSpot, withPin, type PdfSpot, type Places,
} from "../src/place";
import { jumpOffsets, layoutPages, viewPointAt, type LayoutInput } from "../src/view/layout";

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("expected a value"); return x; };

const DOC = { size: 4096, mtime: 1_700_000_000_000, pages: 10 };
const PAGE_TEXT = "Durable queues keep every audit write until the batch is flushed to the store, even across a restart.";
const spot = (over: Partial<PdfSpot> = {}): PdfSpot => ({ ...spotAt({ page: 4, y: 0.4, x: 0.25, view: "page" }, { fit: "actual", zoom: 1.5 }, DOC, PAGE_TEXT, 5), ...over });
const empty: Places = { v: 1, pins: [] };

describe("keeping a spot", () => {
  it("keeps the page, the point on it, the zoom, the document's mark and the page's first words", () => {
    const s = spot();
    expect(s).toMatchObject({ v: 1, page: 4, y: 0.4, x: 0.25, view: "page", fit: "actual", zoom: 1.5, doc: DOC, at: 5 });
    expect(s.words).toBe(foldWords(PAGE_TEXT).slice(0, SPOT_WORDS));
    expect(isSpot(s)).toBe(true);
  });
  it("keeps only the page in the reading view, and clamps what it is given", () => {
    const r = spotAt({ page: 99, y: 0.7, x: 0.3, view: "reflow" }, { fit: "width", zoom: 9 }, DOC, null);
    expect(r).toMatchObject({ page: 10, y: 0, view: "reflow", zoom: 4, words: "" });
    expect(r.x).toBeUndefined();
    expect(spotAt({ page: 2, y: -3, x: Number.NaN, view: "page" }, { fit: "page", zoom: 1 }, DOC, "").y).toBe(0);
  });
  it("reads back only what this version wrote", () => {
    expect(isSpot({ ...spot(), page: 11 })).toBe(false); // past the document's pages then
    expect(isSpot({ ...spot(), y: 1.2 })).toBe(false);
    expect(isSpot({ ...spot(), fit: "cover" })).toBe(false);
    expect(isSpot({ ...spot(), words: "x".repeat(SPOT_WORDS + 1) })).toBe(false);
    expect(isSpot({ ...spot(), doc: { size: -1, mtime: 0, pages: 3 } })).toBe(false);
    const read = readPlaces({ v: 1, pins: [
      { path: "papers/a.pdf", title: "A", at: 1, spot: spot() },
      { path: "papers/a.pdf", title: "dup", at: 2 },
      { path: "b.pdf", title: "B", at: 3, spot: { v: 1, page: "x" } },
      { path: " c.pdf", title: "C", at: 4 },
      null,
    ] });
    expect(read.pins.map((p) => [p.path, !!p.spot])).toEqual([["papers/a.pdf", true], ["b.pdf", false]]);
    expect(readPlaces("junk")).toEqual(empty);
  });
});

describe("pins", () => {
  it("pins once, keeps its first pin time and old spot unless given a new one, and unpins with the spot", () => {
    let p = withPin(empty, { path: "a.pdf", title: "A paper" }, spot(), 10);
    p = withPin(p, { path: "a.pdf", title: "" }, null, 20);
    expect(p.pins).toHaveLength(1);
    expect(p.pins[0]).toMatchObject({ path: "a.pdf", title: "A paper", at: 10 });
    expect(must(p.pins[0]).spot?.page).toBe(4);
    expect(must(withoutSpot(p, "a.pdf").pins[0]).spot).toBeUndefined();
    expect(withoutPin(p, "a.pdf").pins).toEqual([]);
  });
  it("keeps at most MAX_PINS, the oldest going first, and refuses a path that can't be a sidebar row", () => {
    let p = empty;
    for (let i = 0; i <= MAX_PINS; i++) p = withPin(p, { path: `d/${i}.pdf`, title: "" }, null, i);
    expect(p.pins).toHaveLength(MAX_PINS);
    expect(must(p.pins[0]).path).toBe("d/1.pdf");
    expect(pinnable("x".repeat(201))).toBe(false);
    expect(pinnable("a\nb.pdf")).toBe(false);
    expect(withPin(empty, { path: "", title: "" }, null)).toBe(empty);
  });
});

describe("going back", () => {
  it("comes back to the page, the point and the zoom in the document it was kept in", () => {
    const r = resolveSpot(spot(), DOC);
    expect(r).toEqual({ page: 4, pos: { y: 0.4, x: 0.25 }, found: "exact" });
    expect(spotNote(r, spot())).toBe("");
  });
  it("a changed document goes to the page that holds the kept words, nearest the kept page, at its top", () => {
    const changed = { size: 5000, mtime: DOC.mtime + 1, pages: 12 };
    const texts: Record<number, string> = { 1: PAGE_TEXT, 6: `Intro.\n${PAGE_TEXT}`, 9: PAGE_TEXT };
    const r = resolveSpot(spot(), changed, (n) => texts[n] ?? "Other words on this page.");
    expect(r).toEqual({ page: 6, found: "page" });
    expect(spotNote(r, spot())).toBe("This PDF changed since you kept your spot. Your page is now page 6, so it opens at its top.");
    const same = resolveSpot(spot(), changed, (n) => (n === 4 ? PAGE_TEXT : ""));
    expect(spotNote(same, spot())).toBe("This PDF changed since you kept your spot, so it opens at the top of page 4.");
  });
  it("falls back to the same page number when the words are gone, the text is not read, or there were none", () => {
    const changed = { size: DOC.size, mtime: DOC.mtime + 60_000, pages: 10 };
    for (const r of [resolveSpot(spot(), changed, () => "nothing like it"), resolveSpot(spot(), changed, null), resolveSpot(spot({ words: "short" }), changed, () => "short")]) {
      expect(r).toEqual({ page: 4, found: "moved" });
    }
    expect(spotNote(resolveSpot(spot(), changed), spot())).toBe("This PDF changed since you kept your spot, so your spot may have moved. It opens at the top of page 4.");
    const shorter = resolveSpot(spot(), { ...changed, pages: 2 });
    expect(shorter).toEqual({ page: 2, found: "moved" });
    expect(spotNote(shorter, spot())).toBe("This PDF changed since you kept your spot and is shorter now, so it opens at its last page, page 2.");
  });
  it("tells a changed document by its size, its modified time (when both are known) or its page count", () => {
    expect(docChanged(DOC, { size: DOC.size, mtime: DOC.mtime })).toBe(false);
    expect(docChanged(DOC, { size: DOC.size + 1, mtime: DOC.mtime })).toBe(true);
    expect(docChanged(DOC, { size: DOC.size, mtime: DOC.mtime + 1 })).toBe(true);
    expect(docChanged(DOC, { size: DOC.size, mtime: 0 })).toBe(false); // a host that gives no time says nothing
    expect(docChanged(DOC, { size: DOC.size, mtime: DOC.mtime, pages: 11 })).toBe(true);
  });
});

describe("the sidebar row", () => {
  it("says when the document changed under the spot, and offers the place ids", () => {
    expect(placeStateOf(spot(), { size: DOC.size, mtime: DOC.mtime })).toBe("kept");
    expect(placeStateOf(spot(), { size: 1, mtime: DOC.mtime })).toBe("moved");
    expect(placeStateOf(spot(), null)).toBe("kept");
    expect(placeStateOf(undefined, { size: 1, mtime: 1 })).toBeNull();
    expect(placeActions("kept").map((a) => a.id)).toEqual(["place", "unpin", "spot"]);
    expect(placeActions("moved").map((a) => a.id)).toEqual(["place", "unpin", "spot", "forgetSpot"]);
    expect(placeActions(null).map((a) => a.id)).toEqual(["unpin", "spot"]);
  });
  it("lists pins newest first by title and folder, and never the spot", () => {
    let p = withPin(empty, { path: "papers/attention.pdf", title: "Attention Is All You Need" }, spot(), 1);
    p = withPin(p, { path: "notes.pdf", title: "" }, null, 2);
    p = withPin(p, { path: "gone/old.pdf", title: "Old" }, spot(), 3);
    const rows = sidebarEntries(p, (x) => (x.path === "gone/old.pdf" ? "missing" : x.path === "papers/attention.pdf" ? "moved" : null));
    expect(rows.map((r) => [r.id, r.title, r.subtitle])).toEqual([
      ["gone/old.pdf", "Old", "Not in the folder now · gone"],
      ["notes.pdf", "notes.pdf", "Workspace folder"],
      ["papers/attention.pdf", "Attention Is All You Need", "Changed since your spot · papers"],
    ]);
    expect(must(rows[0]).actions.map((a) => a.id)).toEqual(["unpin", "spot"]);
    expect(JSON.stringify(rows)).not.toMatch(/Durable|"page"|0\.4/);
  });
});

describe("storage", () => {
  it("keeps one key per workspace, read through the workspace guard", async () => {
    const data = new Map<string, unknown>();
    const kv = { get: async (k: string, ws?: string) => data.get(`${ws}|${k}`), set: async (k: string, v: unknown, ws?: string) => { data.set(`${ws}|${k}`, v); } };
    expect(await loadPlaces(kv, "w/a")).toEqual({ places: empty, stored: false });
    await savePlaces(kv, "w/a", withPin(empty, { path: "a.pdf", title: "A" }, null, 1));
    expect([...data.keys()]).toEqual([`w/a|${placesKey("w/a")}`]);
    expect(placesKey("w/a")).toBe("mini.reader.places.v1:w%2Fa");
    expect((await loadPlaces(kv, "w/a")).stored).toBe(true);
    expect((await loadPlaces(kv, "w/b")).places).toEqual(empty);
  });
});

describe("the page view's point (layout.ts viewPointAt)", () => {
  const input: LayoutInput = { pages: 3, sizes: new Map([[1, { w: 612, h: 792 }], [2, { w: 612, h: 792 }], [3, { w: 612, h: 792 }]]), rotation: 0, fit: "width", zoom: 1,
    scroll: "vertical", spread: "none", pane: { w: 824, h: 600 }, current: 1 };
  it("names the page at the top of the view and how far down it the view is, and the jump back lands on the same edge", () => {
    const l = layoutPages(input), b2 = must(l.boxes[1]);
    const top = b2.y + b2.h * 0.3;
    const at = must(viewPointAt(l, top, 0, input.pane, false));
    expect(at.page).toBe(2);
    expect(at.y).toBeCloseTo(0.3, 5);
    expect(at.x).toBeUndefined(); // the page fits across: nothing to keep
    expect(jumpOffsets(b2, { y: at.y }, "vertical").top).toBeCloseTo(top, 5);
  });
  it("keeps the left edge when zoomed past the pane's width, and along a horizontal scroll", () => {
    const wide = layoutPages({ ...input, zoom: 2 }), b1 = must(wide.boxes[0]);
    const at = must(viewPointAt(wide, b1.y + 10, b1.x + b1.w * 0.5, input.pane, false));
    expect(at).toMatchObject({ page: 1 });
    expect(at.x).toBeCloseTo(0.5, 5);
    const across = layoutPages({ ...input, scroll: "horizontal" }), b3 = must(across.boxes[2]);
    const h = must(viewPointAt(across, 0, b3.x + b3.w * 0.25, input.pane, true));
    expect(h.page).toBe(3);
    expect(h.x).toBeCloseTo(0.25, 5);
    expect(viewPointAt({ boxes: [], width: 0, height: 0 }, 0, 0, input.pane, false)).toBeNull();
  });
});
