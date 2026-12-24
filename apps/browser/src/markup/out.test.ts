import { describe, expect, it } from "vitest";
import { fitted } from "./draw";
import { EMPTY_DOC, type Doc, type Rect } from "./model";
import { agentAsk, agentScale, AGENT_SIDE, MAX_PIECES, noteCapture, outgoing, pictureName, pieces, pointsAt, readKept, taskData } from "./out";
import type { Word } from "./words";

const lines = (n: number, step = 20): Word[] => Array.from({ length: n }, (_, i) => ({ t: `line${i}`, r: { x: 10, y: i * step, w: 60, h: 16 }, block: i, gap: true }));
const area = (h: number, w = 1100): Rect => ({ x: 0, y: 0, w, h });
const source = { url: "https://a.example/p", title: "A page", picture: area(700), words: lines(3), fields: [] };
const pic = { mediaType: "image/png" as const, data: "QUJD" };

describe("a long page for the Agent", () => {
  it("is one picture until it is long, then at most four pieces that cover all of it", () => {
    expect(pieces(area(1700), [], EMPTY_DOC)).toHaveLength(1);
    for (const h of [2400, 5000, 12_000, 16_000]) {
      const p = pieces(area(h), lines(h / 20), EMPTY_DOC);
      expect(p.length).toBeGreaterThan(1); expect(p.length).toBeLessThanOrEqual(MAX_PIECES);
      expect(p[0]?.y).toBe(0);
      for (const [i, x] of p.entries()) expect(x.y + x.h).toBeCloseTo(p[i + 1]?.y ?? h);
    }
  });
  it("cuts between lines and never through a mark when there is room beside it", () => {
    const words = lines(250), doc: Doc = { ...EMPTY_DOC, marks: [{ id: "a", kind: "box", rect: { x: 0, y: 1600, w: 500, h: 120 }, note: "" }] };
    const [first] = pieces(area(5000), words, doc);
    const cut = first?.h;
    expect(cut < 1584 || cut > 1724).toBe(true);
    expect(words.every((w) => cut <= w.r.y || cut >= w.r.y + w.r.h)).toBe(true);
  });
  it("stays readable: a 12,000 pixel page is not squeezed into one small picture", () => {
    const p = pieces(area(12_000), [], EMPTY_DOC);
    for (const x of p) expect(agentScale(x, p.length, 1)).toBe(1);
    expect(agentScale(area(700), 1, 1)).toBe(1); // never blown up
    expect(700 * agentScale(area(700, 1400), 1, 2)).toBeLessThanOrEqual(AGENT_SIDE);
    expect(1400 * agentScale(area(700, 1400), 1, 2)).toBeCloseTo(AGENT_SIDE);
  });
  it("says which marks are on which piece", () => {
    const doc: Doc = { ...EMPTY_DOC, marks: [{ id: "a", kind: "box", rect: { x: 0, y: 4000, w: 500, h: 120 }, note: "Here" }] };
    const s = { ...source, picture: area(5000) }, parts = pieces(s.picture, [], doc);
    const ask = agentAsk(outgoing(doc, s), parts.map(() => pic), parts, doc);
    expect(ask.attachments.map((a) => a.title)).toEqual(["Picture 1 of 3 · a.example", "Picture 2 of 3 · a.example", "Picture 3 of 3 · a.example · mark 1", "Remarks · a.example", "Words in the picture · a.example"]);
    expect(ask.attachments.length).toBeLessThanOrEqual(6);
  });
});

describe("what a mark is about", () => {
  const words: Word[] = [
    { t: "Night", r: { x: 0, y: 0, w: 40, h: 16 }, block: 1, gap: true }, { t: "boat", r: { x: 44, y: 0, w: 40, h: 16 }, block: 1, gap: true },
    { t: "€24.90", r: { x: 300, y: 0, w: 50, h: 16 }, block: 2, gap: true },
  ];
  it("is the words in a box, the line an arrow points at, and nothing when nothing is near", () => {
    expect(pointsAt({ id: "a", kind: "box", rect: { x: -5, y: -5, w: 400, h: 30 }, note: "" }, words)).toBe("Night boat €24.90");
    expect(pointsAt({ id: "a", kind: "arrow", from: { x: 200, y: 200 }, to: { x: 60, y: 24 }, note: "" }, words)).toBe("Night boat");
    expect(pointsAt({ id: "a", kind: "arrow", from: { x: 0, y: 0 }, to: { x: 60, y: 200 }, note: "" }, words)).toBe("");
  });
});

describe("Notes, a task and Files", () => {
  const doc: Doc = { ...EMPTY_DOC, marks: [{ id: "a", kind: "box", rect: { x: 0, y: 0, w: 5, h: 5 }, note: "" }, { id: "b", kind: "box", rect: { x: 500, y: 400, w: 50, h: 50 }, note: "Ask\nabout this" }] };
  it("takes the first remark that says something as the task", () => {
    expect(taskData(outgoing(doc, source), null)).toEqual({ title: "Ask about this", notes: "2. Ask about this\n\nPage: A page\nhttps://a.example/p" });
    expect(taskData(outgoing(EMPTY_DOC, source), null).title).toBe("Look at A page");
    expect(taskData(outgoing({ ...EMPTY_DOC, marks: [{ id: "b", kind: "box", rect: { x: 0, y: 0, w: 50, h: 50 }, note: "word ".repeat(100) }] }, source), null).title.length).toBeLessThanOrEqual(200);
    // Board refuses longer notes: the remarks are cut, never where the page and the picture are.
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, kind: "box" as const, rect: { x: 0, y: 0, w: 50, h: 50 }, note: "word ".repeat(100) }));
    const { notes } = taskData(outgoing({ ...EMPTY_DOC, marks: many }, source), { path: "Pictures/a.png" } as Parameters<typeof taskData>[1]);
    expect(notes.length).toBeLessThanOrEqual(10_000);
    expect(notes).toMatch(/…\n\nPage: A page\nhttps:\/\/a\.example\/p\n\nPicture: Pictures\/a\.png in Files$/);
  });
  it("saves a picture without remarks as a bookmark with the page's words as the longer choice", () => {
    expect(noteCapture(outgoing(EMPTY_DOC, source), null)).toEqual({ url: "https://a.example/p", title: "A page", app: "Browser", text: "line0\nline1\nline2", prefer: "bookmark" });
  });
  it("names the file so any computer can hold it", () => {
    const at = new Date(2026, 0, 3, 9, 7);
    expect(pictureName({ title: "../Prices: A/B <new>?", remarks: [] }, "image/jpeg", at)).toBe("Prices A B new 2026-01-03 09.07.jpg");
    expect(pictureName({ title: "///", remarks: [] }, "image/png", at)).toBe("Page 2026-01-03 09.07.png");
  });
  it("reads the Files answer as untrusted", () => {
    expect(readKept({ path: "Pictures/a.png" })).toEqual({ path: "Pictures/a.png", name: "a.png", bytes: 0 });
    for (const bad of [null, 1, {}, { path: 4 }, { path: "" }]) expect(readKept(bad)).toBeNull();
  });
});

describe("making a picture fit", () => {
  const cv = (shrink: number, side = 1000) => ({ width: side * shrink, height: side * shrink }) as HTMLCanvasElement;
  it("prefers PNG, then JPEG, then a smaller drawing, and gives up rather than send one too large", async () => {
    const enc = (png: number, jpeg: number) => async (c: HTMLCanvasElement, type: string) => "x".repeat(Math.round((type === "image/png" ? png : jpeg) * (c.width / 1000) ** 2));
    expect(await fitted(cv, 1000, enc(900, 100))).toMatchObject({ picture: { mediaType: "image/png" }, shrunk: false });
    expect(await fitted(cv, 1000, enc(5000, 900))).toMatchObject({ picture: { mediaType: "image/jpeg" }, shrunk: false });
    const small = await fitted(cv, 1000, enc(50_000, 1400));
    expect(small).toMatchObject({ picture: { mediaType: "image/jpeg" }, shrunk: true });
    expect(small?.picture.data.length).toBeLessThanOrEqual(1000);
    expect(await fitted(cv, 1000, enc(1e6, 1e6))).toBeNull();
    expect(await fitted(() => null, 1000, enc(1, 1))).toBeNull();
  });
  it("does not try a PNG of a very large picture", async () => {
    const tried: string[] = [];
    await fitted((s) => cv(s, 4000), 1000, async (_, type) => { tried.push(type); return "x"; });
    expect(tried).toEqual(["image/jpeg"]);
  });
});
