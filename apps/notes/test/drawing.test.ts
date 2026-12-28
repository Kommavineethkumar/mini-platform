// Drawings: what the tools do to a page, how it is kept inside its picture, and its line in the note.
import { describe, expect, it, vi } from "vitest";
import { COLOURS, Hand, begun, boundsOf, frameOf, itemAt, itemsIn, moved, packed, redone, rubbed, sayAll, scaled, shapeFrom, stepped, undone, unpacked, withLook, type Drawing, type Item, type Stroke } from "../src/pictures/draw/model";
import { DARK, LIGHT, shadeOf } from "../src/pictures/draw/paint";
import { drawingIn, drawnWidth, withDrawing } from "../src/pictures/draw/png";
import { markdownHtml } from "../src/portable";
import { clipboardHtml } from "../src/ui/copyFormatted";
import { drawingFileName, isDrawing, pictureLink, shownRow, swapPicture } from "../src/pictures/model";

const line = (k: "pen" | "mark" = "pen"): Stroke => ({ id: "s", k, c: "ink", w: 4, p: [0, 0, 0.5, 50, 0, 0.6, 100, 0, 0.4] });
const box: Item = { id: "b", k: "rect", c: "blue", w: 2, x: 0, y: 50, wd: 100, ht: 60 };
const words: Item = { id: "t", k: "text", c: "red", w: 20, x: 200, y: 0, wd: 80, ht: 26, t: "Sink “hier” 流し" };
const arrow: Item = { id: "a", k: "arrow", c: "green", w: 3, x1: 100, y1: 80, x2: 200, y2: 80 };
const page = (...items: Item[]): Drawing => ({ items, page: "dots" });
const bare = (d: Drawing | null) => d && { page: d.page, items: d.items.map(({ id: _, ...it }) => it) };

describe("the tools", () => {
  it("rubs out only what is touched of a line, and all of a shape", () => {
    const left = rubbed([line(), box], { x: 50, y: -20 }, { x: 50, y: 20 }, 5) as Stroke[];
    expect(left).toHaveLength(3);
    expect(Math.max(...(left[0]?.p ?? []).filter((_, i) => i % 3 === 0))).toBeLessThan(45.1);
    expect(left[1]?.p[0]).toBeGreaterThan(54.9);
    expect(rubbed([line(), box], { x: 50, y: 0 }, { x: 50, y: 0 }, 5, true)).toEqual([box]);
    expect(rubbed([line(), box], { x: 50, y: 50 }, { x: 50, y: 50 }, 5)).toHaveLength(1);
    const same = [line(), box];
    expect(rubbed(same, { x: 400, y: 400 }, { x: 420, y: 400 }, 5)).toBe(same);
  });
  it("a quick rub between two far points still cuts the line it crosses", () => {
    expect(rubbed([line()], { x: 25, y: -300 }, { x: 25, y: 300 }, 3)).toHaveLength(2);
  });
  it("chooses what is pressed: a line first, then the shape around the place", () => {
    const items = [box, line(), words];
    expect(itemAt(items, { x: 50, y: 1 }, 4)?.id).toBe("s");
    expect(itemAt(items, { x: 50, y: 80 }, 4)?.id).toBe("b");
    expect(itemAt(items, { x: 240, y: 13 }, 4)?.id).toBe("t");
    expect(itemAt(items, { x: 400, y: 300 }, 4)).toBeNull();
    expect(itemsIn(items, { x: -10, y: 40, w: 130, h: 90 }).map((i) => i.id)).toEqual(["b"]);
  });
  it("moves and resizes every kind of thing", () => {
    for (const it of [line(), box, words, arrow]) {
      const was = boundsOf(it), now = boundsOf(moved(it, 10, -5));
      expect([now.x - was.x, now.y - was.y, now.w, now.h].map((v) => Math.round(v * 100) / 100)).toEqual([10, -5, was.w, was.h].map((v) => Math.round(v * 100) / 100));
    }
    expect(scaled(words, { x: 200, y: 0 }, 2, 2)).toMatchObject({ w: 40, wd: 160, ht: 52 });
    expect(withLook([box, line()], new Set(["b"]), { c: "red", fill: true })[0]).toMatchObject({ c: "red", fill: true });
    expect(shapeFrom("rect", "x", "red", 2, { x: 50, y: 60 }, { x: 10, y: 20 })).toMatchObject({ x: 10, y: 20, wd: 40, ht: 40 });
  });
  it("follows the pressure of a pen, and ends where it was lifted", () => {
    const hand = new Hand(true, 1);
    for (let i = 0; i <= 20; i++) hand.add(i * 5, 0, i / 20, i * 8);
    hand.end(101, 0);
    const p = hand.p;
    expect(p[p.length - 1]).toBeGreaterThan((p[2] ?? 0) + 0.5);
    expect(p[p.length - 3]).toBe(101);
  });
  it("steps back and forth, and a new step ends the way forward", () => {
    let s = begun(page());
    s = stepped(s, page(box)); s = stepped(s, page(box, words));
    expect(undone(s).now.items).toHaveLength(1);
    expect(redone(undone(s)).now).toBe(s.now);
    expect(redone(stepped(undone(s), page())).now.items).toHaveLength(0);
    expect(stepped(s, s.now)).toBe(s);
  });
  it("says what is on the page", () => { expect(sayAll([line(), box, words, words])).toBe("1 pen line, 1 rectangle and 2 texts"); expect(sayAll([])).toBe("Nothing drawn yet"); });
});

describe("kept in its picture", () => {
  // The start of a PNG: its head and an empty body.
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89, 0, 0, 0, 0, 73, 69, 78, 68, 0xae, 0x42, 0x60, 0x82]);
  it("comes back as it was drawn, words in any script too", () => {
    const d = page(line(), line("mark"), box, words, arrow), held = drawingIn(withDrawing(png, { drawing: packed(d), w: 300, h: 200 }));
    expect(held).toMatchObject({ w: 300, h: 200 });
    expect(bare(unpacked(held?.drawing ?? ""))).toEqual(bare(d));
  });
  it("stands as large as it was drawn on a page or in a mail, and by its name where it cannot be read", () => {
    const data = `data:image/png;base64,${Buffer.from(withDrawing(png, { drawing: packed(page(box)), w: 300, h: 200 })).toString("base64")}`;
    const made = new Map([["Pictures/Drawing.png", data]]), text = "# A\n\n![Plan](Pictures/Drawing.png)\n\n- in a list ![Plan](Pictures/Drawing.png)";
    expect(drawnWidth(data)).toBe(300);
    // A worker, which makes the file of a note, has no `atob`.
    vi.stubGlobal("atob", undefined);
    try { expect(drawnWidth(data)).toBe(300); } finally { vi.unstubAllGlobals(); }
    expect(drawnWidth(`data:image/png;base64,${Buffer.from(png).toString("base64")}`)).toBeNull();
    expect(clipboardHtml(text, undefined, made).match(/<img src="data:image\/png;base64,[^"]+" alt="Plan" width="300">/g)).toHaveLength(2);
    expect(markdownHtml(text, made)).toContain('alt="Plan" width="300"');
    expect(clipboardHtml(text)).toContain("[Picture: Plan]");
  });
  it("is a picture like any other without it, or when it is damaged", () => {
    expect(drawingIn(png)).toBeNull();
    expect(drawingIn(Uint8Array.of(1, 2, 3))).toBeNull();
    const cut = withDrawing(png, { drawing: "{}", w: 1, h: 1 });
    expect(drawingIn(cut.slice(0, 60))).toBeNull();
  });
  it("opens nothing it cannot read whole, so that no part of it is lost on the way", () => {
    expect(unpacked("no")).toBeNull();
    expect(unpacked(packed(page(box)).replace('"v":1', '"v":2'))).toBeNull();
    expect(unpacked(packed(page(box, words)).replace('"text"', '"cloud"'))).toBeNull();
  });
  it("shows everything with room around it, in whole squares where the page has them", () => {
    const f = frameOf(page(line(), box)), all = [boundsOf(line()), boundsOf(box)];
    if (!f) throw new Error("no frame");
    for (const b of all) { expect(b.x - f.x).toBeGreaterThanOrEqual(20); expect(f.x + f.w - b.x - b.w).toBeGreaterThanOrEqual(20); }
    expect(f.w % 24).toBe(0);
    expect(frameOf(page())).toBeNull();
  });
  it("every colour reads on its paper, and the ink reads through every highlighter", () => {
    const lum = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => { const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number]; return (x + 0.05) / (y + 0.05); };
    for (const [dark, s] of [[false, LIGHT], [true, DARK]] as const) for (const c of COLOURS) {
      expect(ratio(s.of[c], s.paper), `${c} ${dark}`).toBeGreaterThanOrEqual(3);
      expect(ratio(s.of.ink, shadeOf(c, dark, true)), `ink on ${c} ${dark}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("its line in the note", () => {
  it("is told by its file's name", () => {
    for (const name of ["", "Floor plan", "Plan (2) 100%"]) expect(isDrawing(`Pictures/${drawingFileName(name)}.png`)).toBe(true);
    expect(isDrawing("Pictures/Drawing 2.png")).toBe(true);
    expect(isDrawing(`Pictures/${drawingFileName("", "ab12")}.png`)).toBe(true);
    expect(isDrawing("Pictures/Drawings of cats.png")).toBe(false);
    const drawn = pictureLink("Plan", "Pictures/Drawing - Plan.png");
    expect(shownRow(drawn, false)).toHaveLength(1);
    expect(shownRow(`${drawn} ![Cat](Pictures/cat.png)`, false)).toBeNull();
    expect(shownRow("![Cat](Pictures/cat.png)", true)).toHaveLength(1);
  });
  it("names the changed picture wherever it stood, and never in code", () => {
    const link = pictureLink("Plan", "Pictures/Drawing.png"), text = `A\n\n${link}\n\n\`\`\`\n${link}\n\`\`\`\n![x](Pictures/x.png)`;
    const next = swapPicture(text, "Pictures/Drawing.png", "New", "Pictures/Drawing 2.png");
    expect(next).toBe(`A\n\n![New](Pictures/Drawing%202.png)\n\n\`\`\`\n${link}\n\`\`\`\n![x](Pictures/x.png)`);
    expect(swapPicture("Nothing here", "Pictures/Drawing.png", "New", "Pictures/b.png")).toBeNull();
  });
});
