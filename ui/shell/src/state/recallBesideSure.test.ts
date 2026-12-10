// @vitest-environment happy-dom
// "Things I had" with how sure (Half-remembered, labs.recall): how-sure words typed on a "beside" search mark the thing,
// the neighbour or the time. A sure clue leaves out things that miss it, a maybe only changes the order, and when the sure
// clues leave nothing the clue to loosen is named. The sketch starts with the same levels.
import { describe, expect, it } from "vitest";
import { captureRecall, clueLine, emptyRecall, noteRecall, type RecallRecord } from "./layoutRecall";
import type { ShellLayout } from "./layout";
import { besideLoosening, besideRecall, readBesideQuery } from "./recallBeside";
import { sketchFromQuery, sketchKey } from "./recallSketch";

const NAMES: Record<string, string> = { "dev.mini.reader": "Reader", "dev.mini.notes": "Notes", "dev.mini.browser": "Browser", "dev.mini.terminal": "Terminal" };
const NOW = new Date(2026, 11, 9, 12, 0).getTime(); // a Wednesday
const day = (back: number, h: number) => { const d = new Date(NOW); d.setDate(d.getDate() - back); d.setHours(h, 0, 0, 0); return d.getTime(); };
const pane = (id: string, appId: string, params?: Record<string, unknown>) => ({ id, appId, viewId: "main", slot: "pane" as const, ...(params ? { params } : {}) });

function record(...ls: { l: ShellLayout; at: number }[]): RecallRecord {
  let r = emptyRecall;
  ls.forEach((x, k) => {
    const e = captureRecall(x.l, { maxCols: 3, now: x.at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` });
    if (!e) throw new Error("no recall entry");
    r = noteRecall(r, e, x.at);
  });
  return r;
}

// Monday 9 AM: a web page, the Terminal, Notes. Tuesday 3 PM: a PDF on the left, Notes on the right.
const R = record(
  { l: { mode: 3, items: [pane("a", "dev.mini.browser", { url: "https://atlas.example.com/plan" }), pane("b", "dev.mini.terminal"), pane("c", "dev.mini.notes")] }, at: day(2, 9) },
  { l: { mode: 2, items: [pane("p", "dev.mini.reader", { path: "/Users/me/Downloads/q3-report.pdf" }), pane("n", "dev.mini.notes", { noteId: "n1" })] }, at: day(1, 15) },
);

describe("readBesideQuery", () => {
  it("marks the clue a how-sure word stands beside, the relation and neighbour as one", () => {
    expect([...(readBesideQuery("the pdf definitely left of notes", NOW)?.levels ?? [])]).toEqual([["near", "sure"]]);
    expect([...(readBesideQuery("the pdf left of notes for sure", NOW)?.levels ?? [])]).toEqual([["near", "sure"]]);
    expect([...(readBesideQuery("definitely the pdf left of notes", NOW)?.levels ?? [])]).toEqual([["thing", "sure"]]);
    const q = readBesideQuery("the pdf left of notes, I think tuesday", NOW);
    expect(q?.levels.get("time")).toBe("maybe");
    expect(q?.clue).toEqual({ thing: ["pdf"], near: ["notes"], side: "left" });
    expect(readBesideQuery("the pdf left of notes", NOW)?.levels.size).toBe(0);
    expect(readBesideQuery("definitely notes", NOW)).toBeNull();
  });
});

describe("besideRecall, how sure", () => {
  it("a sure side leaves out a thing that stood on the other side; a maybe only ranks it lower", () => {
    expect(besideRecall(R, "the pdf definitely right of notes", NOW)).toEqual([]);
    expect(besideRecall(R, "the pdf right of notes for sure", NOW)).toEqual([]);
    const [maybe] = besideRecall(R, "the pdf maybe right of notes", NOW);
    expect(maybe?.label).toBe("Reader, q3-report.pdf");
    expect(maybe?.howSure).toBe(true);
    expect(maybe?.maybeMisses).toEqual(["left of Notes, not right"]);
  });

  it("says which clues were sure and which fit as a maybe", () => {
    const [hit] = besideRecall(R, "the pdf definitely left of notes", NOW);
    expect(hit?.label).toBe("Reader, q3-report.pdf");
    expect(hit?.sure).toEqual(["left of Notes"]);
    expect(hit?.maybeFits).toEqual(["a PDF"]);
    expect(hit && clueLine(hit)).toBe("Sure: left of Notes. Maybe, fits: a PDF.");
    const [plain] = besideRecall(R, "the pdf left of notes", NOW);
    expect(plain?.howSure).toBe(false);
  });

  it("a sure time needs the thing inside it, not a day off", () => {
    expect(besideRecall(R, "the pdf left of notes definitely monday", NOW)).toEqual([]);
    const [hit] = besideRecall(R, "the pdf left of notes, I think monday", NOW);
    expect(hit?.label).toBe("Reader, q3-report.pdf");
    expect(hit?.maybeMisses).toEqual(["close to Monday"]);
    const [sure] = besideRecall(R, "the pdf left of notes definitely tuesday", NOW);
    expect(sure?.sure).toEqual(["Tuesday"]);
    expect(sure?.maybeFits).toEqual(["a PDF", "left of Notes"]);
  });

  it("a sure thing needs every word of it to fit", () => {
    expect(besideRecall(R, "the pdf page left of notes", NOW)[0]?.label).toBe("Reader, q3-report.pdf");
    expect(besideRecall(R, "definitely the pdf page left of notes", NOW)).toEqual([]);
  });

  it("a sure beside needs the neighbour right next to the thing, either side", () => {
    const loose = besideRecall(R, "beside notes", NOW).map((h) => h.label);
    expect(loose).toContain("Browser, atlas.example.com");
    const sure = besideRecall(R, "definitely beside notes", NOW).map((h) => h.label);
    expect(sure).toContain("Terminal");
    expect(sure).toContain("Reader, q3-report.pdf");
    expect(sure).not.toContain("Browser, atlas.example.com");
  });
});

describe("besideLoosening", () => {
  it("names the sure clue that, as a maybe, brings things back", () => {
    expect(besideLoosening(R, "the pdf definitely right of notes", NOW)).toEqual({ key: "near", name: "right of Notes", back: 1 });
    expect(besideLoosening(R, "the pdf left of notes definitely monday", NOW)).toEqual({ key: "time", name: "Monday", back: 1 });
    expect(besideLoosening(R, "definitely the pdf page left of notes", NOW)).toMatchObject({ key: "thing", back: 2 });
  });

  it("names nothing when something is found, nothing was typed as sure, or no loosening helps", () => {
    expect(besideLoosening(R, "the pdf definitely left of notes", NOW)).toBeNull();
    expect(besideLoosening(R, "the pdf right of notes", NOW)).toBeNull();
    expect(besideLoosening(R, "the pdf definitely beside the calculator", NOW)).toBeNull();
    expect(besideLoosening(emptyRecall, "the pdf definitely right of notes", NOW)).toBeNull();
  });
});

describe("sketchFromQuery, how sure", () => {
  const apps = [{ id: "dev.mini.notes", name: "Notes" }, { id: "dev.mini.terminal", name: "Terminal" }];
  it("starts each clue typed as sure as sure, the rest as maybes", () => {
    expect(sketchFromQuery("the pdf definitely left of notes", apps, NOW)?.sure).toEqual([sketchKey.near(1)]);
    expect(sketchFromQuery("definitely the pdf right of notes", apps, NOW)?.sure).toEqual([sketchKey.kind]);
    expect(sketchFromQuery("the pdf left of notes definitely yesterday", apps, NOW)?.sure).toEqual([sketchKey.when]);
    expect(sketchFromQuery("the pdf right of notes for sure, I think yesterday", apps, NOW)?.sure).toEqual([sketchKey.near(0)]);
    expect(sketchFromQuery("I think the pdf left of notes", apps, NOW)?.sure).toBeUndefined();
  });

  it("keeps a sure beside a maybe, since the sketch's sides are drawn", () => {
    expect(sketchFromQuery("the pdf definitely beside notes", apps, NOW)?.sure).toBeUndefined();
  });
});
