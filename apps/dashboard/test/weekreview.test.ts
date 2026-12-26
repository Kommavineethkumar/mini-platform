// Your week in review (Labs), the rules: from when to when it shows, whose work counts, what is a decision, the sentence and the note's text.
import { describe, expect, it } from "vitest";
import { buildReview, decisionsIn, inSight, keptFor, reviewText, reviewWeek, weekInHand, weekWords, type Review, type ReviewInput, type ReviewWeek } from "../src/core/weekreview";
import type { WrapSource } from "../src/core/wrapup";

// Monday, January 12 2026; the week ends on Sunday the 18th.
const at = (day: number, h = 8, m = 0) => new Date(2026, 0, day, h, m).getTime();
const OFF = [6, 7], NONE = new Map();
const day = (n: number) => `2026-01-${String(n).padStart(2, "0")}`;
const WEEK: ReviewWeek = { first: day(12), last: day(18), until: day(16) };
const src = (out: unknown, o: Partial<WrapSource> = {}): WrapSource => ({ installed: true, out, ...o });
const NO: WrapSource = { installed: false };
const input = (o: Partial<ReviewInput> = {}): ReviewInput => ({ board: NO, notes: NO, focus: NO, capital: NO, meetings: NO, ...o });
const task = (id: string, title: string, o: object = {}) => ({ id, title, columnId: "z", due: null, updatedAt: at(14), ...o });
const board = (...tasks: object[]) => src({ board: { columns: [{ id: "a", name: "To do" }, { id: "z", name: "Done" }] }, tasks });
const texts = (r: Review, id: string) => r.groups.find((g) => g.id === id)?.lines.map((l) => (l.note ? `${l.text} | ${l.note}` : l.text)) ?? [];
const NOTHING_OFF = new Set<string>();

describe("when it shows", () => {
  it("from noon of the last working day until noon of the next Monday", () => {
    expect(reviewWeek(at(15, 18), NONE, OFF)).toBeNull();
    expect(reviewWeek(at(16, 11, 59), NONE, OFF)).toBeNull();
    for (const t of [at(16, 12), at(17, 9), at(18, 23), at(19, 11, 59)]) expect(reviewWeek(t, NONE, OFF)).toEqual(WEEK);
    expect(reviewWeek(at(19, 12), NONE, OFF)).toBeNull();
  });
  it("goes by the person's own hours: a free Friday ends the week on Thursday, a worked Saturday on Saturday", () => {
    const hours = (worked: number[]) => new Map([12, 13, 14, 15, 16, 17, 18].map((n) => [day(n), worked.includes(n) ? { off: false, parts: [{ from: 540, to: 1020 }] } : { off: true, parts: [] }]));
    expect(reviewWeek(at(15, 12), hours([12, 13, 14, 15]), OFF)?.until).toBe(day(15));
    expect(reviewWeek(at(16, 13), hours([12, 13, 14, 15, 16, 17]), OFF)).toBeNull();
    expect(reviewWeek(at(17, 12), hours([12, 13, 14, 15, 16, 17]), OFF)?.until).toBe(day(17));
    // A week off ends like any other.
    expect(reviewWeek(at(16, 12), hours([]), OFF)?.until).toBe(day(16));
  });
  it("begins the week after the weekend where the person is", () => {
    expect(weekInHand(at(14), [5, 6])).toEqual({ first: day(11), last: day(17) });
    expect(reviewWeek(at(15, 12), NONE, [5, 6])).toEqual({ first: day(11), last: day(17), until: day(15) });
    expect(reviewWeek(at(18, 13), NONE, [5, 6])).toBeNull();
  });
});

describe("what was done", () => {
  it("counts the tasks in the last column that changed in the week, the latest first, and never a bot's", () => {
    const r = buildReview(input({ board: board(task("a", "Send the invoice"), task("b", "Book the van", { updatedAt: at(16, 9) }), task("c", "Last week's", { updatedAt: at(11, 23) }), task("d", "Next week's", { updatedAt: at(19, 0) }), task("e", "Still going", { columnId: "a" }), task("f", "The bot's", { assignee: "bot:u1/x" })) }), WEEK);
    expect(texts(r, "done")).toEqual(["Book the van", "Send the invoice"]);
    expect(r.basis).toBe("A task counts when it is in Done and was last changed this week.");
    expect(weekWords(r, NOTHING_OFF)).toBe("finished 2 tasks");
  });
  it("adds the to-dos ticked in Notes, once when a task says the same", () => {
    const r = buildReview(input({ board: board(task("a", "Send the invoice")), notes: src({ notes: [] }), ticked: { todos: [{ noteId: "n1", note: "Errands", text: "send the invoice" }, { noteId: "n1", note: "Errands", text: "**Call** the printer" }] } }), WEEK);
    expect(texts(r, "done")).toEqual(["Send the invoice", "Call the printer | to-do in Errands"]);
    expect(weekWords(r, NOTHING_OFF)).toBe("finished 1 task and 1 to-do");
  });
});

describe("what was decided", () => {
  const MEETING = "Design review, 14 January 2026\n\n10:00 – 11:00 with Ben\n\n## Notes\n\nWe decided nothing about the logo here\n\n## Decisions\n\n- Keep the **blue** header\n  - it tested better\n- [x] Drop the old menu\n- [ ] Ask Lena\n- Who tells the client?\n\n## To-dos\n\n- [ ] Send slides";
  it("reads the lines under Decisions and those that say so, and nothing else", () => {
    expect(decisionsIn(MEETING)).toEqual(["Keep the blue header", "Drop the old menu"]);
    expect(decisionsIn("Call\n\nDecided: we ship on Friday\n**Agreed:** no discount\nBudget was fine")).toEqual(["we ship on Friday", "no discount"]);
    expect(decisionsIn("Decisions\n\n- not under a heading")).toEqual([]);
    expect(decisionsIn("Notes\n\n```\n## Decisions\n- code\n```")).toEqual([]);
    expect(decisionsIn("Notes\n\nDecisions:\n- One\n\nBudget:\n- Two")).toEqual(["One"]);
  });
  it("takes them from the team's meetings and the week's own notes, once each, never from a review", () => {
    const notes = [
      { id: "n1", title: "Design review, 14 January 2026", text: MEETING, createdAt: at(5), updatedAt: at(14) },
      { id: "n2", title: "Planning, 7 January 2026", text: "Planning, 7 January 2026\n\n## Decisions\n- Old", createdAt: at(7), updatedAt: at(15) },
      { id: "n3", title: "Week of Jan 12", text: "Week of Jan 12\n\n## Decided\n- Looped", createdAt: at(16), updatedAt: at(16) },
    ];
    const meetings = { meetings: [{ event: "e1", day: day(13), title: "Launch", decided: [{ id: "o1", text: "14 March", about: "Date for the launch" }, { id: "o2", text: "Keep the blue header" }], steps: [] }] };
    const r = buildReview(input({ notes: src({ notes }), meetings: src(meetings) }), WEEK);
    expect(texts(r, "decided")).toEqual(["Date for the launch: 14 March | Launch", "Keep the blue header | Launch", "Drop the old menu | Design review"]);
    expect(weekWords(r, NOTHING_OFF)).toBe("decided 3 things in meetings");
    expect(r.groups[0]?.lines.map((l) => l.open)).toEqual([{ app: "dev.mini.schedule", view: "main", params: { eventId: "e1", day: day(13) } }, { app: "dev.mini.schedule", view: "main", params: { eventId: "e1", day: day(13) } }, { app: "dev.mini.notes", view: "main", params: { noteId: "n1" } }]);
  });
  it("does not call a note a meeting", () => {
    const r = buildReview(input({ notes: src({ notes: [{ id: "n", title: "Kitchen", text: "Kitchen\n\nDecided: oak", createdAt: at(13), updatedAt: at(13) }] }) }), WEEK);
    expect(weekWords(r, NOTHING_OFF)).toBe("decided 1 thing");
  });
});

describe("time", () => {
  const block = (title: string, focusedMin: number, o: object = {}) => ({ id: title, title, focusedMin, completedAt: new Date(at(14)).toISOString(), ...o });
  const hour = (id: string, actualActivity: string, o: object = {}) => ({ id, actualActivity, date: day(15), status: "completed", ...o });
  it("adds up by what it was for, and counts an hour that was a focus block once", () => {
    const r = buildReview(input({
      focus: src({ digests: [block("Launch page", 50, { linkedTaskId: "t1" }), block("launch page", 25), block("Reading", 30), block("Old", 60, { completedAt: new Date(at(9)).toISOString() }), block("Proposal", 45, { linkedHourId: "h1" })] }),
      capital: src({ hours: [hour("h1", "Proposal"), hour("h2", "Launch page"), hour("h3", "Planned only", { status: "planned" }), hour("h4", "Earlier", { date: day(9) })] }),
    }), WEEK);
    expect(texts(r, "time")).toEqual(["Launch page | 1 hr 15 min of focus, 1 hr in Capital", "Proposal | 45 min of focus", "Reading | 30 min of focus"]);
    expect(weekWords(r, NOTHING_OFF)).toBe("focused for 2 hr 30 min and logged 1 hr in Capital");
  });
  it("is left out when there is none", () => { expect(buildReview(input({ focus: src({ digests: [] }), capital: src({ hours: [] }) }), WEEK).groups).toEqual([]); });
});

describe("what is still open", () => {
  it("carries what was due by the end of the week, and the person's own next steps as the Board knows them", () => {
    const steps = [{ id: "s1", text: "Tell the printer", due: day(20) }, { id: "s2", text: "Done on Board", task: "z" }, { id: "s3", text: "Order badges", task: "b" }, { id: "s4", text: "Make a plan", task: "c" }];
    const r = buildReview(input({
      board: board(task("a", "Overdue", { columnId: "a", due: day(6) }), task("b", "Order badges", { columnId: "a", due: day(16) }), task("c", "Make a plan", { columnId: "a", due: day(22) }), task("d", "Next week", { columnId: "a", due: day(20) }), task("z", "Done on Board")),
      meetings: src({ meetings: [{ event: "e", day: day(14), title: "Launch", decided: [], steps }] }),
    }), WEEK);
    expect(texts(r, "open")).toEqual(["Order badges | due Jan 16", "Overdue | due Jan 6", "Tell the printer | next step from Launch, due Jan 20", "Make a plan | next step from Launch, due Jan 22"]);
  });
});

it("says calmly which app is missing, and nothing of one that is not installed", () => {
  const r = buildReview(input({ board: src(undefined, { error: "no" }), focus: src(undefined, { hidden: true }), meetings: src({ meetings: [], problem: "Mini is locked. Unlock it, then ask again." }) }), WEEK);
  expect(r.missing).toEqual(["Board could not be read, so its part is missing.", "Schedule could not be read, so its part is missing. Mini is locked. Unlock it, then ask again.", "Focus is not shown while you are presenting."]);
  expect(r.bare).toBe(false);
  expect(buildReview(input(), WEEK)).toMatchObject({ groups: [], missing: [], bare: true });
});

describe("the text", () => {
  const many = buildReview(input({ board: board(...["One", "Two", "Three", "Four", "Five", "Six", "Seven"].map((t, i) => task(`t${i}`, t, { updatedAt: at(16) - i })), task("o", "[x] ![a](https://x.test/p.png) and [[more]]", { columnId: "a", due: day(16) })) }), WEEK);
  it("holds the ticked lines in sight, and says how many are folded", () => {
    expect(many.groups.map((g) => inSight(g, false).more)).toEqual([2, 0]);
    const off = new Set(["task:t1"]), note = reviewText(many, { off, whole: new Set(), markdown: true });
    expect(note).toBe("Week of Jan 12\n\nFinished 6 tasks.\n\n## Done\n\n- One\n- Three\n- Four\n- Five\n- and 2 more\n\n## Still open for next week\n\n- (x) ![a] (https://x.test/p.png) and [[more]] (due Jan 16)\n");
    expect(reviewText(many, { off, whole: new Set(["done"]), markdown: false })).toContain("Done\n- One\n- Three\n- Four\n- Five\n- Six\n- Seven\n\nStill open for next week\n- ");
  });
  it("leaves out a group with nothing ticked", () => { expect(reviewText(many, { off: new Set(["open:o"]), whole: new Set(), markdown: true })).not.toContain("Still open"); });
});

it("keeps things for one week only, and reads nothing odd", () => {
  expect(keptFor({ week: day(12), hidden: true, note: "n_1", off: ["a", 4] }, day(12))).toEqual({ week: day(12), hidden: true, note: "n_1", off: ["a"] });
  for (const v of [null, "x", { week: day(5), hidden: true, note: "n_1" }]) expect(keptFor(v, day(12))).toEqual({ week: day(12), hidden: false, note: "", off: [] });
});
