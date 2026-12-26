import { describe, expect, it } from "vitest";
import type { Away } from "../src/away";
import type { ScheduleEvent, Stored } from "../src/model";
import { fitted, pictureScale, roughly, svgOf, wrap, type Op, type Sheet } from "../src/print/ops";
import { fileName, hoursFor, loadOf, printedOf, spanOf, stepOf, type PrintAsk } from "../src/print/sheets";
import { expandEvents } from "../src/model";

const on = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const me = { id: "me", name: "Ravi" };
const ev = (id: string, title: string, start: number, end: number, more: Partial<ScheduleEvent> = {}): Stored => ({ id, private: false, readOnly: false, value: { title, kind: "meeting", start, end, host: me, attendees: [], ...more } });
const ask = (more: Partial<PrintAsk>): PrintAsk => ({ range: "week", at: on(2026, 12, 23), layout: "calendar", size: "a4", grey: false, notes: false, events: [], away: [], now: on(2026, 12, 23, 9), hour12: true, weekStart: 1, place: "Acme", ...more });
const words = (s: Sheet | undefined): string[] => (s?.ops ?? []).filter((o): o is Extract<Op, { k: "text" }> => o.k === "text").map((o) => o.s);
const inside = (s: Sheet): boolean => s.ops.every((o) => o.k === "line" ? Math.max(o.x1, o.x2) <= s.w && Math.max(o.y1, o.y2) <= s.h : o.x >= 0 && o.y >= 0 && o.x <= s.w && o.y <= s.h && (o.k === "text" || (o.x + o.w <= s.w + 0.1 && o.y + o.h <= s.h + 0.1)));

const busy = [
  ev("a", "Stand-up", on(2026, 1, 5, 9, 30), on(2026, 1, 5, 9, 45), { repeat: "weekdays" }),
  ev("b", "Trip", on(2026, 12, 24), on(2026, 12, 29)),
  ev("c", "Early flight", on(2026, 12, 24, 5, 15), on(2026, 12, 24, 7)),
  ...Array.from({ length: 9 }, (_, i) => ev(`w${i}`, `Part ${i + 1}`, on(2026, 12, 22, 8 + i), on(2026, 12, 22, 9 + i))),
];

describe("what is printed", () => {
  it("covers whole weeks, months and years, and steps by them", () => {
    expect(spanOf("week", on(2026, 12, 23, 15), 1)).toEqual({ start: on(2026, 12, 21), end: on(2026, 12, 28) });
    expect(spanOf("year", on(2026, 7, 1), 1)).toEqual({ start: on(2026, 1, 1), end: on(2027, 1, 1) });
    expect(stepOf("month", on(2026, 1, 31), 1)).toBe(on(2026, 2, 1));
    expect(new Date(stepOf("year", on(2026, 5, 5), -1)).getFullYear()).toBe(2025);
    expect(["day", "week", "month", "year"].map((r) => fileName(r as PrintAsk["range"], on(2026, 12, 23), 1))).toEqual(["schedule-2026-12-23", "schedule-2026-12-21-week", "schedule-2026-12", "schedule-2026"]);
  });

  it("keeps everything on the paper, in every range, layout and size", () => {
    for (const range of ["day", "week", "month", "year"] as const) for (const layout of ["calendar", "list"] as const) for (const size of ["a4", "letter"] as const) {
      const { sheets } = printedOf(ask({ range, layout, size, events: busy, notes: true }));
      expect(sheets.length).toBeGreaterThan(0);
      for (const s of sheets) expect(inside(s), `${range} ${layout} ${size}`).toBe(true);
    }
  });

  it("draws the hours that are needed, and the working day at least", () => {
    const days = [on(2026, 12, 24)], span = { start: days[0] ?? 0, end: on(2026, 12, 25) };
    expect(hoursFor([], days)).toEqual({ from: 8, to: 18 });
    expect(hoursFor(expandEvents(busy.filter((s) => s.id === "c"), span), days)).toEqual({ from: 5, to: 18 });
  });

  it("counts what has no room on a day of the month, and says it", () => {
    const said = words(printedOf(ask({ range: "month", events: busy })).sheets[0]);
    expect(said).toContain("Part 1");
    // Ten things on the 22nd: what is drawn and what "more" says are all of them.
    const drawn = said.filter((s) => s.startsWith("Part ")).length, more = Number(said.find((s) => / more$/.test(s))?.split(" ")[0]);
    expect(drawn + more).toBe(9);
  });

  it("lists a month over pages, each with its number, and as one tall page for a picture", () => {
    const o = ask({ range: "month", layout: "list", events: busy });
    const { sheets, count } = printedOf(o), last = sheets.at(-1);
    expect(sheets.length).toBeGreaterThan(1);
    expect(words(last).some((s) => s.includes(`Page ${sheets.length} of ${sheets.length}`))).toBe(true);
    const tall = printedOf({ ...o, endless: true });
    expect(tall.sheets).toHaveLength(1);
    expect(tall.sheets[0]?.h).toBeGreaterThan(sheets[0]?.h ?? 0);
    expect(words(tall.sheets[0]).filter((s) => s === "Stand-up")).toHaveLength(23);
    expect(count).toBe(23 + 11);
  });

  it("shades a year by how much is on a day, and says the shades in words", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 40].map(loadOf)).toEqual([0, 1, 2, 2, 3, 3, 4, 4]);
    const away: Away = { id: "x", seq: 1, pending: false, mine: false, person: { id: "m", name: "Maya" }, from: "2026-07-13", to: "2026-07-24", words: "", cover: null, coverLeft: null, value: { from: "2026-07-13", to: "2026-07-24", name: "Maya" } };
    const said = words(printedOf(ask({ range: "year", events: busy, away: [away] })).sheets[0]);
    for (const s of ["1 event", "2 or 3", "4 or 5", "6 or more", "Today", "Someone is away", "All day"]) expect(said).toContain(s);
  });

  it("leaves out what the search or the project leaves out", () => {
    const { count, sheets } = printedOf(ask({ events: busy, keep: (o) => o.value.title === "Trip", says: "Only events that match “trip”" }));
    expect(count).toBe(1);
    expect(words(sheets[0])).not.toContain("Stand-up");
    expect(words(sheets[0]).join(" ")).toContain("match “trip”");
  });

  it("lays out a year of many repeating events quickly", () => {
    const many = Array.from({ length: 80 }, (_, i) => ev(`r${i}`, `Series ${i}`, on(2026, 1, 1, 7 + (i % 12)), on(2026, 1, 1, 7 + (i % 12), 30), { repeat: "daily" }));
    const from = performance.now(), { count } = printedOf(ask({ range: "year", events: many }));
    expect(count).toBe(80 * 365);
    expect(performance.now() - from).toBeLessThan(4000);
  });
});

describe("words on the page", () => {
  it("cuts and wraps to the room there is", () => {
    expect(fitted("Planning", 1000, 10, 400, roughly)).toBe("Planning");
    expect(fitted("Planning the summer", 60, 10, 400, roughly)).toMatch(/^Planning.*…$/);
    expect(fitted("Planning", 2, 10, 400, roughly)).toBe("");
    const lines = wrap("Customer call with the northern distributors", 90, 2, 10, 400, roughly);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/…$/);
    // Without spaces there are no words to keep whole.
    expect(wrap("五月の計画と予算の確認", 40, 3, 10, 400, roughly)).toEqual(["五月の計画と予", "算の確認"]);
  });

  it("writes a title as words, whatever is in it", () => {
    const svg = svgOf(printedOf(ask({ layout: "list", events: [ev("x", "<script>alert(\"1\")</script> & \u0000co\u0007", on(2026, 12, 23, 9), on(2026, 12, 23, 10))] })).sheets[0] as Sheet, "A \"week\"");
    expect(svg).not.toContain("<script");
    expect(svg).toContain("&lt;script&gt;alert(&quot;1&quot;)&lt;/script&gt; &amp; co");
    expect(svg).toContain('aria-label="A &quot;week&quot;"');
    // The characters XML does not allow would spoil the whole picture.
    expect([...svg].some((c) => c < " ")).toBe(false);
  });

  it("keeps a picture within what engines can paint", () => {
    expect(pictureScale({ w: 842, h: 595, ops: [] })).toBe(3);
    expect(pictureScale({ w: 600, h: 24_000, ops: [] }) * 24_000).toBeLessThanOrEqual(12_000);
  });

  it("says where an event is, once, also when an older one has it in its notes", () => {
    const events = [{ ...busy[0]!, value: { ...busy[0]!.value, repeat: undefined, start: on(2026, 12, 23, 10), end: on(2026, 12, 23, 13), notes: "Where: Room 4\nBring the plan" } }] as typeof busy;
    expect(words(printedOf(ask({ events })).sheets[0])).toContain("Room 4");
    const said = words(printedOf(ask({ events, layout: "list", notes: true })).sheets[0]);
    expect(said.filter((s) => s.includes("Room 4"))).toHaveLength(1);
    expect(said).toContain("Bring the plan");
  });

  it("prints the person's line for a day on every page that has the day", () => {
    const lines = new Map([["2026-12-23", "Finish the draft"]]);
    for (const more of [{ range: "day" }, { range: "week" }, { range: "month" }, { layout: "list" }] as const) expect(words(printedOf(ask({ lines, ...more })).sheets[0]).some((s) => s.includes("Finish the"))).toBe(true);
    // A month's list says a day that holds nothing else.
    expect(words(printedOf(ask({ lines, range: "month", layout: "list" })).sheets[0])).toContain("Finish the draft");
    expect(words(printedOf(ask({})).sheets[0]).join(" ")).not.toContain("Finish the draft");
  });
});
