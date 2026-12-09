// @vitest-environment happy-dom
// "Things I had" (Half-remembered, labs.recall): one thing found by what stood beside it, on which side, and roughly when.
import { describe, expect, it } from "vitest";
import { captureRecall, emptyRecall, noteRecall, type RecallRecord } from "./layoutRecall";
import type { ShellLayout } from "./layout";
import { besideRecall, readBeside, sideOf, thingLabel } from "./recallBeside";
import { clueWords } from "./recallMatch";

const NAMES: Record<string, string> = { "dev.mini.reader": "Reader", "dev.mini.notes": "Notes", "dev.mini.browser": "Browser", "dev.mini.terminal": "Terminal" };
const NOW = new Date(2026, 11, 9, 12, 0).getTime(); // a Wednesday
const day = (back: number, h: number) => { const d = new Date(NOW); d.setDate(d.getDate() - back); d.setHours(h, 0, 0, 0); return d.getTime(); };
const pane = (id: string, appId: string, params?: Record<string, unknown>) => ({ id, appId, viewId: "main", slot: "pane" as const, ...(params ? { params } : {}) });

function record(...ls: { l: ShellLayout; at: number; room?: string }[]): RecallRecord {
  let r = emptyRecall;
  ls.forEach((x, k) => {
    const e = captureRecall(x.l, { maxCols: 3, now: x.at, where: { workspace: "", ...(x.room ? { room: x.room } : {}) }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` });
    if (!e) throw new Error("no recall entry");
    r = noteRecall(r, e, x.at);
  });
  return r;
}

// Tuesday 3 PM: a PDF on the left, Notes on the right. Monday morning: a web page left of the Terminal, Notes on the right.
const R = record(
  { l: { mode: 3, items: [pane("a", "dev.mini.browser", { url: "https://atlas.example.com/plan" }), pane("b", "dev.mini.terminal"), pane("c", "dev.mini.notes")] }, at: day(2, 9) },
  { l: { mode: 2, items: [pane("p", "dev.mini.reader", { path: "/Users/me/Downloads/q3-report.pdf" }), pane("n", "dev.mini.notes", { noteId: "n1" })] }, at: day(1, 15) },
);

describe("readBeside", () => {
  it("reads the thing, the neighbour and the side", () => {
    expect(readBeside(clueWords("the pdf to the left of notes"))).toEqual({ thing: ["pdf"], near: ["notes"], side: "left" });
    expect(readBeside(clueWords("the page I had next to the terminal"))).toEqual({ thing: ["page"], near: ["terminal"], side: "beside" });
    expect(readBeside(clueWords("something under notes"))).toEqual({ thing: ["something"], near: ["notes"], side: "below" });
  });
  it("needs a relation and a neighbour", () => {
    expect(readBeside(clueWords("the pdf yesterday"))).toBeNull();
    expect(readBeside(clueWords("the pdf beside"))).toBeNull();
  });
});

describe("sideOf", () => {
  it("knows left, right, touching and the dock", () => {
    const e = { panes: [{ col: 0 }, { col: 1 }, { col: 2 }], dock: { span: "first" } } as never;
    expect(sideOf(e, 0, 1)).toEqual({ side: "left", touching: true });
    expect(sideOf(e, 2, 0)).toEqual({ side: "right", touching: false });
    expect(sideOf(e, 3, 0)).toEqual({ side: "below", touching: true });
    expect(sideOf(e, 2, 3)).toEqual({ side: "above", touching: false });
    expect(sideOf(e, 1, 1)).toBeNull();
  });
});

describe("besideRecall", () => {
  it("finds the PDF left of Notes on Tuesday and says why", () => {
    const [hit, ...rest] = besideRecall(R, "the pdf left of notes tuesday", NOW);
    expect(hit?.view.appId).toBe("dev.mini.reader");
    expect(hit?.label).toBe("Reader, q3-report.pdf");
    expect(hit?.reason).toMatch(/^Left of Notes, Yesterday 3/) // Tuesday is yesterday here;
    expect(hit?.misses).toEqual([]);
    expect(rest).toEqual([]);
  });

  it("reads misspellings and kinds of thing for both sides", () => {
    const [hit] = besideRecall(R, "the web page beside the termnal", NOW);
    expect(hit?.label).toBe("Browser, atlas.example.com");
    expect(hit?.reason).toMatch(/^Left of Terminal/);
  });

  it("still finds a thing remembered on the wrong side, lower, and says so", () => {
    const [hit] = besideRecall(R, "the pdf right of notes", NOW);
    expect(hit?.view.appId).toBe("dev.mini.reader");
    expect(hit?.misses).toEqual(["left of Notes, not right"]);
  });

  it("with no thing named, lists what stood beside the neighbour, one per thing", () => {
    const hits = besideRecall(R, "beside notes", NOW);
    const labels = hits.map((h) => h.label);
    expect(labels).toContain("Reader, q3-report.pdf");
    expect(labels).toContain("Terminal");
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).not.toContain("Notes");
  });

  it("finds nothing without a neighbour that is in the record", () => {
    expect(besideRecall(R, "the pdf beside the calculator", NOW)).toEqual([]);
    expect(besideRecall(R, "the pdf yesterday", NOW)).toEqual([]);
    expect(besideRecall(emptyRecall, "the pdf beside notes", NOW)).toEqual([]);
  });

  it("weighs the time as a clue", () => {
    const [hit] = besideRecall(R, "beside notes monday morning", NOW);
    expect(hit?.label).toBe("Terminal");
  });
});

describe("thingLabel", () => {
  it("names the site or file a view kept, never anything else", () => {
    expect(thingLabel({ appId: "dev.mini.notes", viewId: "main", app: "Notes", params: { noteId: "n1" } })).toBe("Notes");
    expect(thingLabel({ appId: "dev.mini.browser", viewId: "main", app: "Browser", params: { url: "https://www.example.org/a" } })).toBe("Browser, example.org");
  });
});
