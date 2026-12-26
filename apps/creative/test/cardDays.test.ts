// A session's timeline (cardDays.ts): which cards are on it, where each date is kept, moving and stretching, and what is said of it elsewhere.
import { describe, expect, it } from "vitest";
import { actionId } from "../src/actionItems";
import type { CardTaskHere } from "../src/cardTaskItems";
import type { Standing } from "../src/cardTasks";
import { FIRST_CHOICES, partsIn, reportOf } from "../src/report";
import { reportHtml } from "../src/reportPaper";
import { reportCsv } from "../src/reportTable";
import { boardOf, validEntry, type Card, type Entry, type Item } from "../src/model";
import { addDays, coloursOf, dayNo, daysFor, groupsOf, inOrder, isLate, monthsIn, newWhen, NO_TASKS, reach, rowsOf, saidBy, shifted, spanWords, timelineTally, timelineText, weekdayNo, worthTelling, type TasksHere } from "../src/cardDays";
import { whenId, type When } from "../src/timelineItems";

const ME = { id: "me", name: "Mia" }, BEN = { id: "ben", name: "Ben" }, TODAY = "2026-12-26", AT = new Date(2026, 11, 26, 10).getTime();
const card = (id: string, lane = "actions", o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: id, lane, by: BEN, at: AT, ...o } });
const when = (id: string, start: string | null, end: string | null, o: Partial<When> = {}): Entry<Item> => ({ id: whenId(id), value: { t: "when", card: id, start, end, who: null, by: BEN, at: 5, ...o } });
const todo = (id: string, due: string | null, owner: typeof BEN | null = BEN): Entry<Item> => ({ id: actionId(id), value: { t: "todo", card: id, owner, due, by: BEN, at: 1 } });
const onBoard = (id: string, state: Partial<Extract<Standing, { is: "known" }>["state"]> | null): TasksHere => ({
  task: (c) => (c === id ? ({ t: "task", card: id, title: id, by: BEN, at: 1, state: "made", task: "tsk_1" } as CardTaskHere) : undefined),
  stands: (c) => (c === id && state ? { is: "known", state: { id: "tsk_1", title: id, column: "Doing", done: false, ...state } } : undefined),
});
const rows = (entries: Entry<Item>[], tasks: TasksHere = NO_TASKS) => rowsOf(entries, boardOf(entries, "meeting", "me").lanes, tasks, [ME, BEN], TODAY);

describe("where a card's days are kept", () => {
  it("shows only cards people put there, or that have a task or an action item", () => {
    const e = [card("Talk", "agenda"), card("Book"), when("Book", "2026-12-28", "2026-12-30", { who: ME }), card("Call"), todo("Call", "2026-12-27"), card("Pay")];
    expect(rows(e).map((r) => [r.card, r.start, r.end, r.who?.name, r.keeper])).toEqual([["Call", null, "2026-12-27", "Ben", "action"], ["Book", "2026-12-28", "2026-12-30", "Mia", "here"]]);
    expect(rows(e, onBoard("Pay", { due: "2027-01-02", holder: "Ben" })).at(-1)).toMatchObject({ card: "Pay", end: "2027-01-02", who: BEN, keeper: "task", column: "Doing" });
  });
  it("takes the last day from the Board task, then the action item, and only then its own", () => {
    const e = [card("Pay"), when("Pay", "2026-12-20", "2026-12-21", { who: ME }), todo("Pay", "2026-12-24")];
    expect(rows(e)[0]).toMatchObject({ start: "2026-12-20", end: "2026-12-24", who: BEN });
    expect(rows(e, onBoard("Pay", { due: "2027-01-02" }))[0]).toMatchObject({ start: "2026-12-20", end: "2027-01-02", who: null });
    // The Board has not answered: the action item says what it knows, and a card with nothing but its task waits.
    expect(rows(e, onBoard("Pay", null))[0]).toMatchObject({ known: false, keeper: "task", end: "2026-12-24" });
    expect(rows([card("Pay")], onBoard("Pay", null))).toEqual([]);
  });
  it("keeps off what people took off, and what is not on this person's board", () => {
    expect(rows([card("Call"), todo("Call", "2026-12-27"), when("Call", null, null, { off: true })])).toEqual([]);
    expect(rows([when("Secret", "2026-12-28", null), todo("Secret", "2026-12-28")])).toEqual([]);
  });
  it("never says who changed a card without a name", () => {
    expect(rows([card("A", "actions", { by: undefined, anon: true }), when("A", TODAY, null)])[0]).not.toHaveProperty("by");
  });
  it("starts a card with the day and the person its words name, and hands both on to a task", () => {
    const w = newWhen("x", { text: "Ben to print it by Tuesday", by: ME, at: AT }, [ME, BEN], ME, AT);
    expect(w).toMatchObject({ start: null, end: "2026-12-29", who: BEN });
    expect(saidBy(w)).toEqual({ owner: BEN, due: "2026-12-29" });
    expect(saidBy({ ...w, off: true })).toBeUndefined();
    expect(newWhen("x", { text: "I'll do it", at: AT }, [ME, BEN], ME, AT).who).toBeNull();
  });
});

describe("what the room takes", () => {
  it("takes a card's days at their own place, and refuses anything else there", () => {
    const ok = when("c1", "2026-12-28", "2026-12-28").value as When, id = whenId("c1");
    expect(validEntry(id, ok)).toBeNull();
    for (const bad of [{ ...ok, start: "2026-12-29" }, { ...ok, end: "2026-13-01" }, { ...ok, extra: 1 }, { ...ok, off: false }, { ...ok, who: { id: "x" } }]) expect(validEntry(id, bad)).not.toBeNull();
    expect(validEntry("c1", ok)).not.toBeNull();
    expect(validEntry(whenId("c2"), ok)).not.toBeNull();
    expect(validEntry(id, card("c1").value)).not.toBeNull();
  });
});

describe("moving", () => {
  const s = { start: "2026-12-30", end: "2027-01-02" };
  it("moves both ends across the year, and stops an end at the other", () => {
    expect(shifted(s, "move", 3)).toEqual({ start: "2027-01-02", end: "2027-01-05" });
    expect(shifted(s, "start", 9)).toEqual({ start: "2027-01-02", end: "2027-01-02" });
    expect(shifted(s, "end", -9)).toEqual({ start: "2026-12-30", end: "2026-12-30" });
  });
  it("makes a single day longer from either end, and moves one without giving it a start", () => {
    const one = { start: null, end: "2026-12-30" };
    expect(shifted(one, "move", 1)).toEqual({ start: null, end: "2026-12-31" });
    expect(shifted(one, "start", -2)).toEqual({ start: "2026-12-28", end: "2026-12-30" });
    expect(shifted(one, "end", 2)).toEqual({ start: "2026-12-30", end: "2027-01-01" });
    expect(shifted({ start: "2026-12-30", end: null }, "end", 2)).toEqual({ start: "2026-12-30", end: "2027-01-01" });
  });
  it("counts days over a change of the clocks, and shows a task due before its start on the day it is due", () => {
    expect(dayNo("2026-03-30") - dayNo("2026-03-28")).toBe(2);
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(weekdayNo(dayNo("2026-12-28"))).toBe(0);
    expect(reach({ start: "2026-12-30", end: "2026-12-28" })).toEqual({ from: dayNo("2026-12-28"), to: dayNo("2026-12-28") });
    expect(inOrder({ start: "2026-12-30", end: "2026-12-28" }, "end")).toEqual({ start: "2026-12-28", end: "2026-12-28" });
  });
});

describe("the days drawn", () => {
  it("are whole weeks around every card and today, and stay few when one is far away", () => {
    const d = daysFor(rows([card("A"), when("A", null, "2027-02-10"), card("B"), when("B", null, "2099-01-01")]), TODAY);
    expect(weekdayNo(d.first)).toBe(0);
    expect(d.count % 7).toBe(0);
    expect(d.first + d.count).toBeGreaterThan(dayNo("2027-02-10") + 20);
    expect(d.count).toBeLessThan(120);
    expect(monthsIn(d).reduce((n, m) => n + m.days, 0)).toBe(d.count);
  });
});

describe("what it says", () => {
  const e = [card("Paint"), when("Paint", "2026-12-20", "2026-12-24", { who: BEN }), card("Plan"), when("Plan", null, null), card("Open"), when("Open", "2027-01-02", null, { who: ME })];
  it("groups by person with me first and nobody last, and counts what is late and undated", () => {
    const more = rows([...e, card("Lamp"), when("Lamp", null, "2026-12-30")]);
    expect(groupsOf(more, "who", "me").map((g) => [g.title, g.rows.map((r) => r.card)])).toEqual([["You", ["Open"]], ["Ben", ["Paint"]], ["No one yet", ["Lamp"]]]);
    expect(timelineTally(more, TODAY)).toBe("4 cards, 1 without a date, 1 late");
    expect(isLate(more.find((r) => r.card === "Open")!, "2027-05-01")).toBe(false);
  });
  it("copies names and days, never You", () => {
    expect(timelineText(rows(e), "en-US")).toBe("\n## Timeline\n\n- Dec 20 to Dec 24: Paint (Ben)\n- From Jan 2: Open (Mia)\n\nNo date yet:\n\n- Plan (No one yet)\n");
    expect(timelineText([])).toBe("");
    expect(spanWords({ start: null, end: null })).toBe("No date yet");
  });
  it("tells a recap nothing new while there are only action items, which say it themselves", () => {
    expect(worthTelling(rows([card("Call"), todo("Call", "2026-12-27")]))).toEqual([]);
    expect(worthTelling(rows(e))).toHaveLength(3);
  });
  it("gives two people different colours", () => {
    const all = ["Asha", "Ben", "Priya", "Tom", "Lee", "Ana"].flatMap((n, i) => [card(`c${i}`), when(`c${i}`, null, TODAY, { who: { id: n, name: n } })]);
    const hues = coloursOf(rows(all), new Map([["Ben", 3]]));
    expect(hues.get("Ben")).toBe(3);
    expect(new Set(hues.values()).size).toBe(6);
  });
  it("goes into the report and its table, and not when there is none", () => {
    const board = boardOf(e, "meeting", "me");
    const source = { title: "Move", kind: "meeting" as const, board, veiled: false, entries: e, day: "", namesOff: false, faceDown: 0, open: () => false, answers: () => [], tasks: new Map(), actions: [], sealed: new Map(), weighed: false, themes: [], parked: [], looking: null, next: "" };
    const r = reportOf({ ...source, timeline: worthTelling(rows(e)) });
    expect(partsIn(r).map((p) => p.part)).toContain("timeline");
    const html = reportHtml(r, "", FIRST_CHOICES);
    expect(html).toContain('<section class="sec timeline">');
    expect(html).toMatch(/margin-left:0\.00%;width:\d/);
    expect(reportHtml(r, "", { ...FIRST_CHOICES, off: ["timeline"] })).not.toContain("sec timeline");
    const csv = reportCsv(r, { writers: false });
    expect(csv).toContain('"Starts","Ends"');
    expect(csv).toContain('"2026-12-20","2026-12-24"');
    expect(partsIn(reportOf(source)).map((p) => p.part)).not.toContain("timeline");
    expect(reportCsv(reportOf(source), { writers: false })).not.toContain("Starts");
  });
});
