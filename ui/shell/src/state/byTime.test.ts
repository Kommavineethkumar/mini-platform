// What a phrase about when is read as, on fixed clocks in two places a day apart: Thursday 24 December 2026, 11:20 on the wall.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readByTime, spanOf, widerPhrase, type ByTime, type ByTimeReading } from "./byTime";

const zone = process.env.TZ;
afterEach(() => { process.env.TZ = zone; });
const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const reading = (o: Partial<ByTimeReading> = {}): ByTimeReading => ({ now: at(2026, 12, 24, 11, 20), order: "dmy", weekStart: 1, ...o });
const wall = (t: number) => { const d = new Date(t), p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}${d.getHours() || d.getMinutes() ? ` ${p(d.getHours())}:${p(d.getMinutes())}` : ""}`; };
/** "note changed [budget] 2026-12-14 > 2026-12-21 +open" */
const said = (b: ByTime | null) => b && [b.kind, b.what, b.words && `[${b.words}]`, b.span && `${wall(b.span.from)} > ${wall(b.span.to)}`, b.open && "+open", b.late && "+late", b.mine && "+mine", b.quiet && "+quiet"].filter(Boolean).join(" ");
const read = (typed: string, o?: Partial<ByTimeReading>) => said(readByTime(typed, reading(o)));

describe.each(["America/Los_Angeles", "Asia/Kolkata", "Pacific/Auckland"])("in %s", (tz) => {
  beforeEach(() => { process.env.TZ = tz; });

  it.each([
    ["notes from yesterday", "note 2026-12-23 > 2026-12-24"],
    ["Notes from yesterday?", "note 2026-12-23 > 2026-12-24"],
    ["yesterday's notes", "note 2026-12-23 > 2026-12-24"],
    ["notes last week", "note 2026-12-14 > 2026-12-21"],
    ["show me my notes from last week", "note 2026-12-14 > 2026-12-21"],
    ["last week’s notes", "note 2026-12-14 > 2026-12-21"],
    ["files edited today", "file changed 2026-12-24 > 2026-12-25"],
    ["files changed this morning", "file changed 2026-12-24 > 2026-12-24 12:00"],
    ["files I worked on yesterday afternoon", "file changed 2026-12-23 12:00 > 2026-12-23 18:00"],
    ["which files did I edit yesterday", "file changed 2026-12-23 > 2026-12-24"],
    ["pdfs from december", "pdf 2026-12-01 > 2027-01-01"],
    ["pdfs from december 2025", "pdf 2025-12-01 > 2026-01-01"],
    ["pdfs from last december", "pdf 2025-12-01 > 2026-01-01"],
    ["pictures from november", "picture 2026-11-01 > 2026-12-01"],
    ["notes from 2025", "note 2025-01-01 > 2026-01-01"],
    ["notes from the last 7 days", "note 2026-12-18 > 2026-12-25"],
    ["notes from the past week", "note 2026-12-18 > 2026-12-25"],
    ["notes from 3 days ago", "note 2026-12-21 > 2026-12-22"],
    ["notes since monday", "note 2026-12-21 > 2026-12-25"],
    ["notes from last night", "note 2026-12-23 18:00 > 2026-12-24 05:00"],
    ["files changed in the last hour", "file changed 2026-12-24 10:20 > 2026-12-24 11:20"],
    ["bookmarks from last month", "bookmark 2026-11-01 > 2026-12-01"],
    ["pages I visited today", "page opened 2026-12-24 > 2026-12-25"],
    ["browser history from yesterday", "page 2026-12-23 > 2026-12-24"],
    ["agent chats from monday", "chat 2026-12-21 > 2026-12-22"],
    ["chats from thursday", "chat 2026-12-17 > 2026-12-18"],
    ["notes from 14 nov", "note 2026-11-14 > 2026-11-15"],
    ["notes from 3/12", "note 2026-12-03 > 2026-12-04"],
    ["budget notes from last week", "note [budget] 2026-12-14 > 2026-12-21"],
    ["notes about the budget from last week", "note [budget] 2026-12-14 > 2026-12-21"],
    ["notes from last week about budget cuts", "note [budget cuts] 2026-12-14 > 2026-12-21"],
    ["meetings last week", "event 2026-12-14 > 2026-12-21"],
    ["meetings on friday", "event 2026-12-25 > 2026-12-26"],
    ["meetings last friday", "event 2026-12-18 > 2026-12-19"],
  ])("%s", (typed, want) => expect(read(typed)?.replace(/11:20$/, "11:20")).toBe(want));

  it.each([
    ["tasks due this week", "task due 2026-12-21 > 2026-12-28 +open"],
    ["tasks due today", "task due 2026-12-24 > 2026-12-25 +open"],
    ["tasks due friday", "task due 2026-12-25 > 2026-12-26 +open"],
    ["tasks due by friday", "task due 2026-12-24 > 2026-12-26 +open"],
    ["tasks for tomorrow", "task due 2026-12-25 > 2026-12-26 +open"],
    ["my tasks due next week", "task due 2026-12-28 > 2027-01-04 +open +mine"],
    ["my tasks", "task +open +mine"],
    ["tasks assigned to me", "task +open +mine"],
    ["open tasks", "task +open"],
    ["my overdue tasks", "task +open +late +mine"],
    ["tasks from last week", "task changed 2026-12-14 > 2026-12-21"],
    ["done yesterday", "task done 2026-12-23 > 2026-12-24 +mine"],
    ["tasks done this week", "task done 2026-12-21 > 2026-12-28"],
    ["what did I finish last week", "task done 2026-12-14 > 2026-12-21 +mine"],
  ])("%s", (typed, want) => expect(read(typed)).toBe(want));

  it.each([
    ["what did I do yesterday", "any 2026-12-23 > 2026-12-24"],
    ["what did i work on last week?", "any 2026-12-14 > 2026-12-21"],
    ["everything from monday", "any 2026-12-21 > 2026-12-22"],
    ["yesterday", "any 2026-12-23 > 2026-12-24"],
    ["last friday", "any 2026-12-18 > 2026-12-19"],
    ["budget last week", "any [budget] 2026-12-14 > 2026-12-21 +quiet"],
  ])("%s", (typed, want) => expect(read(typed)).toBe(want));

  it.each([
    ["sessions from yesterday", "session 2026-12-23 > 2026-12-24"],
    ["yesterday's sessions", "session 2026-12-23 > 2026-12-24"],
    ["show me my live sessions from last week", "session 2026-12-14 > 2026-12-21"],
    ["creative sessions last month", "session 2026-11-01 > 2026-12-01"],
    ["brainstorms last week", "session [brainstorm] 2026-12-14 > 2026-12-21"],
    ["budget brainstorms last week", "session [budget brainstorm] 2026-12-14 > 2026-12-21"],
    ["brainstorms about pricing from november", "session [pricing brainstorm] 2026-11-01 > 2026-12-01"],
    ["build sessions from monday", "session [build] 2026-12-21 > 2026-12-22"],
    ["retro sessions from last month", "session [retro] 2026-11-01 > 2026-12-01"],
    ["sessions from last week about pricing", "session [pricing] 2026-12-14 > 2026-12-21"],
    ["the retro session from yesterday", "session [retro] 2026-12-23 > 2026-12-24"],
    ["retro session last week", "session [retro] 2026-12-14 > 2026-12-21"],
    ["sessions tomorrow", "session 2026-12-25 > 2026-12-26"],
    ["sessions this week", "session 2026-12-21 > 2026-12-28"],
    ["sessions friday", "session 2026-12-25 > 2026-12-26"],
    ["sessions from friday", "session 2026-12-18 > 2026-12-19"],
    ["sessions since monday", "session 2026-12-21 > 2026-12-25"],
  ])("%s, while an app has live sessions", (typed, want) => expect(read(typed, { sessions: true })).toBe(want));

  it("starts the week on the person's own first day", () => {
    expect(read("notes last week", { weekStart: 0 })).toBe("note 2026-12-13 > 2026-12-20");
    expect(read("notes this week", { weekStart: 6 })).toBe("note 2026-12-19 > 2026-12-26");
  });
});

it("keeps whole days over a clock change", () => {
  process.env.TZ = "America/New_York";
  // Clocks went back on 1 November 2026: that day has 25 hours.
  const b = readByTime("notes from yesterday", reading({ now: at(2026, 11, 2, 9) }));
  expect(b?.span && (b.span.to - b.span.from) / 3_600_000).toBe(25);
});

it("leaves every other text alone", () => {
  for (const typed of [
    "", "notes", "my notes", "tasks", "budget", "budget notes", "new note", "yesterday once more song", "note", "today's plan", "march report", "files march", "recent files", "friday notes",
    "task call mum friday", "event lunch friday", "lunch with sam tomorrow 1pm", "remind me to send notes tomorrow", "send the notes from yesterday", "summarize my notes from last week",
    "finish tasks tomorrow", "how many tasks are due this week", "what is due today", "standup today", "plan this week", "party on friday", "open notes", "notes for the week", "notes from sam", "notes tomorrow",
    "files due friday", "pages from yesterday", "in notes yesterday", "last", "week", "history", "december",
  ]) expect([typed, read(typed)]).toEqual([typed, null]);
});

it("reads everything else the same with live sessions as without", () => {
  for (const typed of [
    // Another kind is named, or none that is a live session.
    "notes from the design session last week", "notes brainstorm last week", "session notes from yesterday", "files for the launch session from yesterday", "tasks from the review session last week", "meetings last week", "meetings on friday",
    "terminal sessions from yesterday", "agent sessions last week", "claude sessions from monday", "reviews from monday", "reviews last week", "what did I do yesterday", "budget last week",
    // One to make, or a name.
    "yoga session tomorrow", "session with sam tomorrow", "brainstorm on friday", "session today", "book a session tomorrow", "sessions", "brainstorm", "retro session", "review sessions", "sessions by friday",
  ]) expect([typed, read(typed, { sessions: true })]).toEqual([typed, read(typed)]);
  expect(read("reviews from monday")).toBe("any [reviews] 2026-12-21 > 2026-12-22 +quiet");
  // Without an app that has them, "sessions" is a word like any other.
  expect(read("yoga sessions last week")).toBe("any [yoga sessions] 2026-12-14 > 2026-12-21 +quiet");
  expect(read("sessions tomorrow")).toBeNull();
});

it("leaves the questions about the days ahead to the answer that has them", () => {
  for (const typed of ["today", "tomorrow", "this week", "next week", "friday", "due", "tasks due", "overdue", "overdue tasks", "what's due", "due this week", "free friday"]) expect([typed, read(typed)]).toEqual([typed, null]);
});

it("offers a wider time that reads as the same thing over more days, until there is none", () => {
  const withSessions = reading({ sessions: true });
  const chain = (typed: string) => { const out: string[] = []; for (let b = readByTime(typed, withSessions); b && out.length < 6;) { const w = widerPhrase(b, withSessions); if (!w) break; out.push(w.typed); const next = readByTime(w.typed, withSessions); expect(next, w.typed).toMatchObject({ kind: b.kind, words: b.words, what: b.what === "due" ? "" : b.what }); b = next; } return out; };
  expect(chain("budget notes from yesterday")).toEqual(["budget notes last 7 days", "budget notes last 30 days", "budget notes last 12 months"]);
  expect(chain("files changed this morning")[0]).toBe("files changed last 7 days");
  expect(chain("bookmarks from last month")).toEqual(["bookmarks last 12 months"]);
  expect(chain("pages i visited today")[0]).toBe("pages opened last 7 days");
  expect(chain("what did i do yesterday")[0]).toBe("what did I do in the last 7 days");
  expect(chain("things i changed yesterday")[0]).toBe("things I changed last 7 days");
  expect(chain("meetings tomorrow")[0]).toBe("events next 7 days");
  expect(chain("sessions tomorrow")[0]).toBe("sessions next 7 days");
  expect(chain("budget brainstorms from yesterday")[0]).toBe("budget brainstorm sessions last 7 days");
  expect(chain("tasks due this week")).toEqual(["open tasks"]);
  expect(chain("notes from 2019")).toEqual([]);
});

it("counts whole months back at the end of a longer one", () => {
  const on = (y: number, m: number, d: number) => reading({ now: new Date(y, m - 1, d, 14).getTime() });
  const from = (words: string, r: ByTimeReading) => { const d = new Date(spanOf(words, r)?.from ?? Number.NaN); return [d.getFullYear(), d.getMonth() + 1, d.getDate()]; };
  // 31 March: February has no 31st, and its last day is what is a month back, not 3 March.
  expect(from("the past month", on(2026, 3, 31))).toEqual([2026, 3, 1]);
  expect(from("last 3 months", on(2026, 5, 31))).toEqual([2026, 3, 1]);
  expect(from("past year", on(2024, 2, 29))).toEqual([2023, 3, 1]);
  expect(from("last 3 months", on(2026, 5, 20))).toEqual([2026, 2, 21]);
});
it("reads a bare year after a kind as what may be a name, and stands under what has it", () => {
  expect(read("meeting notes 2025")).toBe("note [meeting] 2025-01-01 > 2026-01-01 +quiet");
  expect(read("meeting notes from 2025")).toBe("note [meeting] 2025-01-01 > 2026-01-01");
  expect(read("photos in 2025")).toBe("picture 2025-01-01 > 2026-01-01");
});
