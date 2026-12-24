// "Put a PDF where it belongs" (Labs): where the tag hangs and its back stands, and what is remembered of each PDF.
import { describe, expect, it } from "vitest";
import type { PlaceKv } from "../src/filePlace";
import { dockFor, hang, hasInk, LINE, LINE_UP, meets, type Rect, type Room, TAG } from "../src/paper/hang";
import { docOf, keepMark, type Mark, markOf, MAX_PAPERS, paperKey, readKept, type Stamp } from "../src/paper/store";

const room = (over: Partial<Room> = {}): Room => ({ w: 800, gutter: 0, words: [], inked: () => false, scale: 1, narrow: false, ...over });
describe("where the tag hangs", () => {
  it("beside the page, else in its empty corner, else as a line, else nowhere", () => {
    expect(hang(room({ gutter: 200 }))).toEqual({ as: "beside", side: "right" });
    expect(hang(room({ gutter: 150 }))).toEqual({ as: "corner", side: "right" });
    expect(hang(room({ words: [{ x: 700, y: 60, w: 60, h: 12 }] }))).toEqual({ as: "line", side: "right" });
    expect(hang(room({ words: [{ x: 700, y: 6, w: 60, h: 12 }] }))).toEqual({ as: "line", side: "left" });
    expect(hang(room({ words: [{ x: 20, y: 6, w: 760, h: 12 }] }))).toBeNull();
  });
  it("a picture in the corner, or one that cannot be looked at, keeps it out; in the way of the line it is only drawn elsewhere", () => {
    expect(hang(room({ inked: (r) => r.h > 50 }))?.as).toBe("line");
    expect(hang(room({ inked: () => null }))?.as).toBe("line");
    expect(hang(room({ inked: (r) => r.x > 100 }))).toEqual({ as: "line", side: "left" });
    expect(hang(room({ inked: () => true }))).toBeNull();
  });
  it("leaves the strip at the pane's edge to the ribbon of Read to here", () => {
    const least = TAG.w + 24;
    expect([hang(room({ gutter: least }))?.as, hang(room({ gutter: least - 1 }))?.as]).toEqual(["beside", "corner"]);
  });
  it("a narrow pane has the line, and large text needs more room", () => {
    expect(hang(room({ w: 360, gutter: 200, narrow: true }))?.as).toBe("line");
    expect(hang(room({ gutter: 180, scale: 1.3 }))?.as).toBe("corner");
  });
  it("never lies on a word, wherever the words are", () => {
    let n = 7;
    const random = () => { n = (n * 16807) % 2147483647; return n / 2147483647; };
    for (let i = 0; i < 400; i++) {
      const w = 300 + random() * 800, words = Array.from({ length: 1 + Math.floor(random() * 6) }, () => ({ x: random() * w * 0.9, y: random() * 160, w: 20 + random() * 200, h: 8 + random() * 14 }));
      const at = hang(room({ w, words, narrow: random() < 0.3 }));
      if (!at || at.as === "beside") continue;
      const long = Math.min(w - 16, LINE.w), mine: Rect = at.as === "corner" ? { x: w - 8 - TAG.w, y: 0, w: TAG.w, h: TAG.h } : { x: at.side === "right" ? w - 8 - long : 8, y: 0, w: long, h: 24 - LINE_UP };
      expect(words.some((r) => meets(r, mine))).toBe(false);
    }
  });
  it("tells a drawn corner from an empty one, whatever the paper's colour", () => {
    const paper = (r: number, g: number, b: number) => Array.from({ length: 400 }, () => [r, g, b, 255]).flat();
    expect([paper(255, 255, 255), paper(244, 236, 216)].map(hasInk)).toEqual([false, false]);
    const logo = paper(255, 255, 255); for (let i = 200; i < 240; i++) logo[i * 4] = 30;
    expect(hasInk(logo)).toBe(true);
  });
});

describe("where its back stands", () => {
  const pane = { x: 0, y: 54, w: 1000, h: 600 }, card = { w: 312, h: 300 };
  it("at the top right, and moves only when the lit words are under it", () => {
    expect(dockFor(pane, card, null, "top")).toEqual({ dock: "top", at: { x: 680, y: 62, w: 312, h: 300 } });
    expect(dockFor(pane, card, { x: 100, y: 200, w: 80, h: 14 }, "top").dock).toBe("top");
    expect(dockFor(pane, card, { x: 720, y: 200, w: 80, h: 14 }, "top").dock).toBe("bottom");
    expect(dockFor(pane, card, { x: 720, y: 500, w: 80, h: 14 }, "bottom").dock).toBe("top");
    expect(dockFor(pane, card, { x: 720, y: 340, w: 80, h: 30 }, "top").dock).toBe("start");
    expect(dockFor(pane, card, { x: 100, y: 200, w: 80, h: 14 }, "bottom").dock).toBe("bottom");
  });
  it("in a narrow pane, above or below the words", () => {
    const phone = { x: 0, y: 54, w: 375, h: 600 }, wide = { w: 312, h: 260 };
    expect(dockFor(phone, wide, { x: 200, y: 120, w: 80, h: 14 }, "top").dock).toBe("bottom");
    expect(dockFor(phone, wide, { x: 200, y: 560, w: 80, h: 14 }, "bottom").dock).toBe("top");
  });
});

describe("what is remembered", () => {
  const stamp = (over: Partial<Stamp> = {}): Stamp => ({ place: "bills", thing: "b1", within: "", title: "City Power", at: 5, ...over });
  const store = () => {
    const m = new Map<string, unknown>();
    const kv: PlaceKv = { get: async (k) => m.get(k), set: async (k, v) => { m.set(k, v); }, compareExchange: async (k, was, v) => { if (JSON.stringify(m.get(k)) !== JSON.stringify(was)) return false; m.set(k, structuredClone(v)); return true; } };
    return { m, kv };
  };
  it("is kept for each workspace and PDF, changed and forgotten", async () => {
    const { m, kv } = store();
    await keepMark(kv, "w1", "p:a.pdf", stamp(), 1);
    await keepMark(kv, "w1", "p:b.pdf", "no", 2);
    expect([await markOf(kv, "w1", "p:a.pdf"), await markOf(kv, "w1", "p:b.pdf"), await markOf(kv, "w2", "p:a.pdf")]).toEqual([stamp(), "no", null]);
    await keepMark(kv, "w1", "p:a.pdf", null, 3);
    expect(m.get(paperKey("w1"))).toEqual([{ doc: "p:b.pdf", at: 2, mark: "no" }]);
  });
  it("is bounded, the oldest going first", async () => {
    const { m, kv } = store();
    for (let i = 1; i <= MAX_PAPERS + 5; i++) await keepMark(kv, "w1", `p:${i}.pdf`, "no", i);
    const all = m.get(paperKey("w1")) as { doc: string }[];
    expect([all.length, all[0]?.doc, all.at(-1)?.doc]).toEqual([MAX_PAPERS, `p:${MAX_PAPERS + 5}.pdf`, "p:6.pdf"]);
  });
  it("two panes that write at once keep both", async () => {
    const { kv } = store();
    await Promise.all([keepMark(kv, "w1", "p:a.pdf", "no", 1), keepMark(kv, "w1", "p:b.pdf", "no", 2)]);
    expect([await markOf(kv, "w1", "p:a.pdf"), await markOf(kv, "w1", "p:b.pdf")]).toEqual(["no", "no"]);
  });
  it("reads back only what it could have written", () => {
    const good = { doc: "p:a.pdf", at: 1, mark: "no" };
    const odd = [null, 4, "x", {}, { ...good, doc: 4 }, { ...good, doc: "a.pdf" }, { ...good, doc: "p:" }, { ...good, at: "1" }, { ...good, mark: "yes" }, ...[{ place: "files" }, { place: "toString" }, { thing: "../x" }, { thing: 4 }, { at: Number.NaN }].map((o) => ({ ...good, doc: "p:b.pdf", mark: { ...stamp(), ...o } as unknown as Mark }))];
    expect(readKept([...odd, good, good])).toEqual([good]);
    expect([undefined, null, {}, "x"].map(readKept)).toEqual([[], [], [], []]);
    expect(readKept([{ ...good, mark: { ...stamp(), within: "../..", title: "a\\nb".repeat(60) } }])[0]?.mark).toMatchObject({ within: "" });
  });
  it("names a PDF by its path, or its fingerprint", () => {
    expect([docOf("a/b.pdf", "ff"), docOf("", "ff"), docOf("", "")]).toEqual(["p:a/b.pdf", "f:ff", ""]);
  });
});
