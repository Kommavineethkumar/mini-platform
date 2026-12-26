// How a timeline looks (timelineDraw.ts): its dates never run into each other at any zoom, and a picture and a slide show the same marks.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { slideDeck } from "../src/exportSlides";
import { exportSvg } from "../src/exportSvg";
import { FILLS, type BoxShape, type Doc, type ShapeId } from "../src/model";
import type { Palette } from "../src/render";
import type { TextMeasure } from "../src/textLayout";
import { plusDays, RULER, type Timeline } from "../src/timeline";
import { timelineMarks } from "../src/timelineDraw";

const width = (t: string, size: number) => t.length * size * 0.56;
const days: Timeline = { v: 1, from: "2027-01-04", by: "day", count: 14 };
const weeks: Timeline = { v: 1, from: "2027-01-04", by: "week", count: 13 };
const year: Timeline = { v: 1, from: "2027-01-01", by: "month", count: 12 };
const marks = (t: Timeline, zoom = 1, today = "2027-01-14", w = t.count * 176) => timelineMarks({ w, h: 640 }, t, zoom, today, width);
const texts = (t: Timeline, zoom?: number, today?: string, w?: number) => marks(t, zoom, today, w).words.map((x) => x.text);

describe("the ruler", () => {
  const here = globalThis as { miniHome?: { country: string } };
  beforeEach(() => { here.miniHome = { country: "US" }; });
  afterEach(() => { delete here.miniHome; });
  it("puts the day first where the person writes it so", () => {
    here.miniHome = { country: "IN" };
    expect(texts(days, 0.2, "2030-01-01")).toEqual(["4 Jan", "11 Jan"]);
  });
  it("names the months above, and each day, week or month under it", () => {
    expect(texts(days)).toEqual(["Mon 4", "Tue 5", "Wed 6", "Thu 7", "Fri 8", "Sat 9", "Sun 10", "Mon 11", "Tue 12", "Wed 13", "Thu 14", "Fri 15", "Sat 16", "Sun 17", "January 2027", "Today"]);
    expect(texts(weeks, 1, "2028-01-01")).toEqual(["Jan 4", "Jan 11", "Jan 18", "Jan 25", "Feb 1", "Feb 8", "Feb 15", "Feb 22", "Mar 1", "Mar 8", "Mar 15", "Mar 22", "Mar 29", "January 2027", "February 2027", "March 2027"]);
    expect(texts({ ...year, from: "2027-07-01" }, 1, "2020-01-01")).toEqual(["Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "2027", "2028"]);
  });
  it("washes the weekends of days, two together as one, and marks today once", () => {
    const m = marks(days);
    expect(m.washes).toEqual([{ x: 5 * 176, y: RULER, w: 352, h: 640 - RULER }, { x: 12 * 176, y: RULER, w: 352, h: 640 - RULER }]);
    expect(m.today).toBe(10 * 176);
    expect(m.words.filter((w) => w.tone === "accent").map((w) => w.text)).toEqual(["Today"]);
    expect(marks(weeks).washes).toEqual([]);
    expect(marks(days, 1, "2027-02-01").today).toBeNull();
  });
  it("thins out further away, down to a week at a time, and then says nothing", () => {
    expect(texts(days, 0.2, "2030-01-01")).toEqual(["Jan 4", "Jan 11"]);
    expect(texts(days, 0.1, "2027-01-14")).toEqual([]);
    expect(marks({ ...days, count: 60 }, 0.03).lines.length).toBeLessThan(10);
  });
  it("never writes one date over another, nor out of the frame, at any zoom and on any day", () => {
    let seen = 0;
    const wrong: string[] = [];
    for (const base of [days, { ...days, from: "2027-01-06" }, { ...days, from: "2027-01-03", count: 60 }, { ...days, count: 1 }, weeks, { ...weeks, count: 60 }, year, { ...year, from: "2027-10-01", count: 60 }]) {
      for (const zoom of [0.15, 0.2, 0.3, 0.41, 0.5, 0.7, 1, 2]) for (const per of [48, 90, 176, 300]) for (let d = -1; d < 60; d += 3) {
        const w = base.count * per, m = marks(base, zoom, plusDays(base.from, d), w), rows = new Map<number, { x: number; to: number; text: string }[]>();
        for (const x of m.words) {
          if (x.size * zoom < 9.99 || x.y - x.size * 0.6 < 0 || x.y + x.size * 0.6 > m.rule) wrong.push(`${x.text} at ${zoom}`);
          rows.set(x.y, [...(rows.get(x.y) ?? []), { x: x.x, to: x.x + width(x.text, x.size), text: x.text }]);
        }
        for (const row of rows.values()) {
          row.sort((a, b) => a.x - b.x);
          row.forEach((a, i) => { const b = row[i + 1]; seen++; if (a.x < 0 || a.to > (b?.x ?? w) + 0.01) wrong.push(`${a.text} in ${w} at ${zoom}: ${JSON.stringify(row)}`); });
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(seen).toBeGreaterThan(5000);
  });
});

describe("in a picture and on a slide", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2027, 0, 14, 12)); });
  afterEach(() => { vi.useRealTimers(); });
  const F = "f:1" as ShapeId, N = "n:1" as ShapeId;
  const frame = { kind: "frame", parent: { id: "root", pos: "V" }, x: 100, y: 50, w: 14 * 176, h: 640, rot: 0, fill: "neutral", stroke: "neutral", text: "Launch", timeline: days } as BoxShape;
  const doc: Doc = new Map([[F, frame], [N, { ...frame, kind: "sticky", parent: { id: F, pos: "V" }, x: 8, y: 100, w: 160, h: 160, text: "Brief", timeline: undefined } as BoxShape]]);
  const pal = { ground: "#ffffff", ink: "#111111", muted: "#666666", accent: "#0066ff", sel: "#eeeeff", hair: "#00000033", font: "Inter", peers: [], fills: Object.fromEntries(FILLS.map((f) => [f, { fill: "#fafafa", stroke: "#999999" }])) } as unknown as Palette;
  const text: TextMeasure = { width, ascent: 0.8, descent: 0.2 };

  it("is written under what stands on it, as an SVG", () => {
    const svg = exportSvg(doc, { kind: "board" }, { palette: pal, text, background: true }) ?? "";
    for (const w of ["January 2027", "Mon 4", "Sun 17", ">Today<"]) expect(svg).toContain(w);
    expect(svg.indexOf(">Today<")).toBeLessThan(svg.indexOf(">Brief<"));
    expect(svg).toContain(`M ${100 + 1760} ${50 + 9.6} V 690`);
    const plain = new Map(doc).set(F, { ...frame, timeline: { v: 2, from: "2027-01-04" } });
    expect(exportSvg(plain, { kind: "board" }, { palette: pal, text })).not.toMatch(/Today|Mon 4/);
  });
  it("is on the slide of its frame, and on one of a frame around it", () => {
    const words = (d: Doc, id: ShapeId) => slideDeck(d, [id], "Deck", { palette: pal, text })?.slides[0]?.items.map((i) => (i.kind === "box" ? i.text?.paragraphs : i.kind)) ?? [];
    const own = words(doc, F);
    expect(own).toEqual(expect.arrayContaining(["Mon 4", "January 2027", "Today", "line", "Brief"]));
    expect(own.indexOf("Today")).toBeLessThan(own.indexOf("Brief"));
    const O = "o:1" as ShapeId, around = new Map<ShapeId, BoxShape>([[O, { ...frame, timeline: undefined, w: 3000, h: 900, x: 0, y: 0 }], [F, { ...frame, parent: { id: O, pos: "V" } }]]);
    expect(words(around, O)).toEqual(expect.arrayContaining(["Mon 4", "Today"]));
  });
});
