// @vitest-environment happy-dom
// Half-remembered, round six (state/recallMatch.ts): reading half-remembered clues (typos, kinds of thing, file and site
// names, loose time words), the plain reason each result gives, and the partial restore's subset of a layout.
import { describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { captureRecall, emptyRecall, markNotIt, noteRecall, type RecallEntry, type RecallRecord } from "./layoutRecall";
import { assignSureness, clueWords, describeWhen, editDistance, fuzzyCluesFromQuery, fuzzyRecall, fuzzyWeekday, paneLabel, readSureness, readTime, recallSubset, timeFit, viewsOf, wordFit } from "./recallMatch";
import { clueLine } from "./layoutRecall";

const NAMES: Record<string, string> = { "dev.mini.notes": "Notes", "dev.mini.reader": "Reader", "dev.mini.browser": "Browser", "dev.mini.terminal": "Terminal", "dev.mini.agent": "Agent" };
// Wednesday 9 December 2026, 15:00 local time.
const NOW = new Date(2026, 11, 9, 15, 0).getTime();
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
const v = (id: string, app: string, slot: ViewItem["slot"] = "pane", extra: Partial<ViewItem> = {}): ViewItem => ({ id, appId: `dev.mini.${app}`, viewId: "main", slot, ...extra });
let n = 0;
const cap = (l: ShellLayout, t: number, room?: string): RecallEntry =>
  captureRecall(l, { maxCols: 3, now: t, where: { workspace: "ws", ...(room ? { room } : {}) }, name: (i) => NAMES[i.appId] ?? i.appId, id: `e${++n}` })!;
const add = (r: RecallRecord, e: RecallEntry, until = e.at + 40 * 60_000) => noteRecall(r, e, until);

// Tuesday afternoon: Notes beside a PDF in the Reader.
const e1 = cap({ mode: 2, items: [v("a", "notes"), v("b", "reader", "pane", { params: { path: "/Users/v/Atlas report.pdf" } })] }, at(8, 15));
// Tuesday morning: a page on atlas.example beside Notes.
const e2 = cap({ mode: 2, items: [v("a", "browser", "pane", { params: { url: "https://www.atlas.example/plan" } }), v("b", "notes")] }, at(8, 9));
// Monday, room Write: Terminal and Notes with the Agent docked.
const e3 = cap({ mode: 2, items: [v("a", "terminal", "pane", { size: 2 }), v("b", "notes", "pane", { size: 1 }), v("d", "agent", "dock", { size: 240 })] }, at(7, 10), "Write");
// Last week (Wednesday 2 December): Browser and Terminal.
const e4 = cap({ mode: 2, items: [v("a", "browser"), v("b", "terminal")] }, at(2, 14));
// This morning, room Read: Notes beside the Reader again.
const e5 = cap({ mode: 2, items: [v("a", "notes"), v("b", "reader")] }, at(9, 10), "Read");
let R: RecallRecord = emptyRecall;
for (const e of [e4, e3, e2, e1, e5]) R = add(R, e);
const appName = (id: string, recorded: string) => NAMES[id] ?? recorded;
const find = (q: string, o: Parameters<typeof fuzzyRecall>[3] = {}) => fuzzyRecall(R, q, NOW, { appName, ...o });
const ids = (q: string, o: Parameters<typeof fuzzyRecall>[3] = {}) => find(q, o).map((h) => h.entry.id);

describe("reading misspelled words", () => {
  it("counts a swapped pair as one edit and gives up past the limit", () => {
    expect(editDistance("wendesday", "wednesday")).toBe(1);
    expect(editDistance("tusday", "tuesday")).toBe(1);
    expect(editDistance("notes", "browser", 2)).toBe(3);
  });

  it("scores the same word, a beginning and a typo, never a short guess", () => {
    expect(wordFit("notes", "notes")).toBe(1);
    expect(wordFit("brow", "browser")).toBe(0.95);
    expect(wordFit("nots", "notes")).toBe(0.8);
    expect(wordFit("termnal", "terminal")).toBe(0.8);
    expect(wordFit("cat", "car")).toBe(0); // three letters: no typos
    expect(wordFit("stuff", "stats")).toBe(0);
  });

  it("reads weekdays with abbreviations, plurals and typos", () => {
    expect(fuzzyWeekday("tusday")).toBe(2);
    expect(fuzzyWeekday("wendesday")).toBe(3);
    expect(fuzzyWeekday("thurs")).toBe(4);
    expect(fuzzyWeekday("mondays")).toBe(1);
    expect(fuzzyWeekday("money")).toBe(-1);
    expect(fuzzyWeekday("notes")).toBe(-1);
  });
});

describe("reading loose time words", () => {
  it("reads a weekday and a part of the day together", () => {
    const { time, rest } = readTime(["notes", "tuesday", "afternoon"], NOW);
    expect(rest).toEqual(["notes"]);
    expect(time).toEqual({ label: "Tuesday afternoon", from: at(8, 0), to: at(9, 0), hours: [12, 17] });
  });

  it("reads last week, a weekday inside it, and days ago", () => {
    expect(readTime(["last", "week"], NOW).time).toMatchObject({ from: new Date(2026, 10, 30).getTime(), to: at(7, 0), label: "last week" });
    expect(readTime(["tuesday", "last", "week"], NOW).time).toMatchObject({ from: at(1, 0), to: at(2, 0), label: "Tuesday" });
    expect(readTime(["3", "days", "ago"], NOW).time).toMatchObject({ from: at(6, 0), to: at(7, 0), label: "3 days ago" });
    expect(readTime(["a", "few", "days", "ago"], NOW).time).toMatchObject({ from: at(5, 0), to: at(8, 0) });
    expect(readTime(["the", "other", "day"], NOW).time).toMatchObject({ from: at(4, 0), to: at(9, 0) });
  });

  it("reads misspelled day words, this morning, last night and a clock time", () => {
    expect(readTime(["yesterdy"], NOW).time).toMatchObject({ from: at(8, 0), to: at(9, 0), label: "yesterday" });
    expect(readTime(["this", "morning"], NOW).time).toMatchObject({ from: at(9, 0), to: at(10, 0), hours: [5, 12] });
    expect(readTime(["last", "night"], NOW).time).toMatchObject({ from: at(8, 17), to: at(9, 5) });
    expect(readTime(["around", "3"], NOW).time).toMatchObject({ hours: [14, 17] });
    expect(readTime(["9:30am"], NOW).time).toMatchObject({ hours: [8, 11] });
    // A bare number is not a time unless it is said like one.
    expect(readTime(["3"], NOW)).toEqual({ rest: ["3"], restAt: [0] });
  });

  it("fits a layout fully inside the time, half a day or an hour outside, else not", () => {
    const tue = readTime(["tuesday", "afternoon"], NOW).time!;
    expect(timeFit(e1, tue)).toEqual({ fit: 1, at: at(8, 15) });
    expect(timeFit(e2, tue).fit).toBe(0); // the morning, more than an hour off
    expect(timeFit({ at: at(8, 11, 10), until: at(8, 11, 40) }, tue).fit).toBe(0.5); // an hour before the afternoon
    expect(timeFit(e3, readTime(["tuesday"], NOW).time!).fit).toBe(0.5); // Monday: a day off
    // A layout that stood across days fits at the moment inside the window.
    expect(timeFit({ at: at(7, 20), until: at(8, 16) }, tue).at).toBe(at(8, 12));
  });
});

describe("finding what is half remembered", () => {
  it("finds the one with the PDF and notes, and says why in plain words", () => {
    const hits = find("tuesday afternoon, the one with the PDF and notes");
    expect(hits[0]!.entry.id).toBe(e1.id);
    expect(hits[0]!.reason).toBe(`Notes and a PDF, ${describeWhen(at(8, 15), NOW)}`);
    expect(hits[0]!.reason).toMatch(/^Notes and a PDF, Yesterday /); // Tuesday was yesterday
    expect(hits[0]!.misses).toEqual([]);
    expect(hits[0]!.panes).toEqual([0, 1]);
    // This morning's Notes and Reader fits the apps but not the time: still listed, lower, saying what missed.
    const later = hits.find((h) => h.entry.id === e5.id)!;
    expect(later.misses).toEqual(["not Tuesday afternoon"]);
    expect(later.score).toBeLessThan(hits[0]!.score);
  });

  it("reads misspelled app names and time words", () => {
    expect(ids("termnal mondy")[0]).toBe(e3.id);
    expect(ids("termnal monday")[0]).toBe(e3.id);
    expect(find("termnal monday")[0]!.reason).toMatch(/^Terminal, Monday /);
    expect(ids("nots tusday")).toEqual([e1.id, e2.id, e5.id, e3.id]);
    expect(find("broswer")[0]!.reason).toMatch(/^Browser, /);
  });

  it("finds a page by its site or a file by its name, from the kept params", () => {
    expect(ids("atlas")).toEqual([e1.id, e2.id]);
    expect(find("atlas plan")[0]).toMatchObject({ entry: { id: e2.id }, panes: [0] });
    expect(find("atlas plan")[0]!.reason).toMatch(/^atlas\.example, /i);
    expect(find("atlas report")[0]!.reason).toMatch(/^Atlas report\.pdf, /);
  });

  it("finds by room and lists last week's layouts for last week", () => {
    expect(find("write")[0]!.reason).toMatch(/^Room Write, /);
    expect(ids("browser last week")[0]).toBe(e4.id);
    expect(ids("last week")).toEqual([e4.id]);
  });

  it("leaves out words that fit nothing, and finds nothing without a clue", () => {
    expect(ids("that stuff with notes")).toEqual(ids("notes"));
    expect(ids("settings")).toEqual([]);
    expect(ids("layouts")).toEqual([]);
    expect(ids("")).toEqual([]);
  });

  it("ranks a layout marked Not it lower", () => {
    expect(ids("pdf notes")[0]).toBe(e5.id); // the newest first on a tie
    const marks = markNotIt({}, e5.sig, NOW);
    expect(ids("pdf notes", { notIt: marks })).toEqual([e1.id, e5.id]);
    expect(find("pdf notes", { notIt: marks })[1]!.notIt).toBe(1);
  });

  it("seeds the clue form's apps from misspellings and kinds of thing", () => {
    expect([...fuzzyCluesFromQuery("nots and the pdf", R, NOW, appName).apps].sort()).toEqual(["dev.mini.notes", "dev.mini.reader"]);
    expect(fuzzyCluesFromQuery("a web page", R, NOW, appName).apps).toEqual(["dev.mini.browser"]); // "a" picks no Agent
    expect(fuzzyCluesFromQuery("wrte yesterday", R, NOW, appName)).toEqual({ apps: [], when: "yesterday", room: "Write" });
  });
});

describe("a partial restore", () => {
  it("keeps only the picked panes, closed up left to right at their widths, and the dock when picked", () => {
    expect(viewsOf(e3).map((x) => x.appId)).toEqual(["dev.mini.terminal", "dev.mini.notes", "dev.mini.agent"]);
    expect([0, 1, 2].map((i) => paneLabel(e3, i, appName))).toEqual(["Left: Terminal", "Right: Notes", "Dock: Agent"]);
    const notesAndAgent = recallSubset(e3, [1, 2])!;
    expect(notesAndAgent).toMatchObject({ mode: 1, weights: [1], panes: [{ col: 0, appId: "dev.mini.notes" }], dock: { appId: "dev.mini.agent" } });
    expect(notesAndAgent.sig).not.toBe(e3.sig);
    const both = recallSubset(e3, [0, 1])!;
    expect(both.dock).toBeUndefined();
    expect(both.weights[0]).toBeGreaterThan(both.weights[1]!); // Terminal kept the wider column
    expect(recallSubset(e3, [0, 1, 2])).toBe(e3);
    expect(recallSubset(e3, [])).toBeNull();
    expect(recallSubset(e3, [7])).toBeNull();
  });
});

describe("round thirteen: how sure, in typed words", () => {
  const read = (q: string) => readSureness(clueWords(q));

  it("takes how-sure phrases out of the words, so they are never clues", () => {
    expect(read("definitely notes I think yesterday")).toEqual({ words: ["notes", "yesterday"], marks: [{ level: "sure", at: 0, back: false }, { level: "maybe", at: 1, back: false }] });
    expect(read("notes for sure")).toEqual({ words: ["notes"], marks: [{ level: "sure", at: 1, back: true }] });
    expect(read("I'm sure it was notes").marks).toEqual([{ level: "sure", at: 0, back: false }]);
    expect(read("I'm not sure notes").marks).toEqual([{ level: "maybe", at: 0, back: false }]);
    expect(read("probably the pdf, sort of tuesday")).toEqual({ words: ["the", "pdf", "tuesday"], marks: [{ level: "maybe", at: 0, back: false }, { level: "maybe", at: 2, back: false }] });
  });

  it("gives each mark the clue that follows it, or the nearest one", () => {
    const spots = [{ at: 0, key: "a" }, { at: 2, key: "b" }];
    expect([...assignSureness([{ level: "sure", at: 1, back: false }], spots)]).toEqual([["b", "sure"]]);
    expect([...assignSureness([{ level: "sure", at: 1, back: true }], spots)]).toEqual([["a", "sure"]]);
    expect([...assignSureness([{ level: "sure", at: 3, back: false }], spots)]).toEqual([["b", "sure"]]); // nothing follows
    expect([...assignSureness([{ level: "sure", at: 0, back: false }, { level: "maybe", at: 0, back: false }], spots)]).toEqual([["a", "maybe"]]); // a later word wins
    expect(assignSureness([{ level: "sure", at: 0, back: false }], []).size).toBe(0);
  });

  it("seeds the clue form's How sure row as if the clue had been marked", () => {
    expect(fuzzyCluesFromQuery("definitely notes yesterday", R, NOW, appName)).toEqual({ apps: ["dev.mini.notes"], when: "yesterday", sure: ["app:dev.mini.notes"] });
    expect(fuzzyCluesFromQuery("notes for sure, maybe yesterday", R, NOW, appName)).toEqual({ apps: ["dev.mini.notes"], when: "yesterday", sure: ["app:dev.mini.notes"] });
    expect(fuzzyCluesFromQuery("notes, I'm sure it was yesterday", R, NOW, appName)).toEqual({ apps: ["dev.mini.notes"], when: "yesterday", sure: ["when"] });
    expect(fuzzyCluesFromQuery("I think notes yesterday", R, NOW, appName)).toEqual({ apps: ["dev.mini.notes"], when: "yesterday" });
    expect(fuzzyCluesFromQuery("definitely", R, NOW, appName)).toEqual({ apps: [] });
    expect(fuzzyCluesFromQuery("sort of the pdf", R, NOW, appName).apps).toEqual(["dev.mini.reader"]);
  });

  it("filters the palette's rows by what is typed as sure and says it the way a chip does", () => {
    // Maybe: the Monday and the today layouts with Notes still show, a day off Tuesday.
    expect(ids("notes tuesday").sort()).toEqual(["e1", "e2", "e3", "e5"]);
    expect(find("notes tuesday")[0]!.howSure).toBe(false);
    // Sure of Tuesday: only Tuesday's layouts are left, and each says which clue was sure.
    const sure = find("notes definitely tuesday");
    expect(sure.map((h) => h.entry.id).sort()).toEqual(["e1", "e2"]);
    expect(sure.every((h) => h.howSure)).toBe(true);
    expect(clueLine(sure[0]!)).toBe("Sure: Tuesday. Maybe, fits: Notes.");
    // A sure name has to be there: Tuesday morning's page has no Reader.
    expect(ids("notes reader tuesday")).toContain("e2");
    expect(ids("notes definitely reader tuesday")).not.toContain("e2");
    expect(ids("notes definitely reader tuesday")).toContain("e1");
    // The words alone find nothing.
    expect(find("definitely for sure")).toEqual([]);
  });
});
