// What the apps are asked for a phrase about when, and what of their answers is kept, on a fixed clock in two time zones.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ActionInfo, InvokeRequest, InvokeResponse } from "@mini/types";
import { readByTime, type ByTimeReading } from "./byTime";
import { askByTime, byTimeRows, byTimeSources } from "./byTimeAsk";
import type { SbEntry } from "./sidebarModel";

const act = (id: string, appName: string, props: object = {}, sideEffect = "none"): ActionInfo => ({ id, appId: `dev.mini.${appName.toLowerCase()}`, appName, title: id, sideEffect, input: { type: "object", properties: props } }) as unknown as ActionInfo;
const ACTIONS = [
  act("notes.list.v1", "Notes"), act("notes.search.v1", "Notes"), act("files.search.v1", "Files", { query: {}, since: {}, until: {} }), act("reader.library.list.v1", "Reader"), act("teamboard.tasks.list.v1", "Teamboard"),
  act("browser.history.search.v1", "Browser"), act("browser.bookmarks.list.v1", "Browser"), act("agent.conversations.search.v1", "Agent"), act("moldable.pages.list.v1", "Moldable"), act("schedule.events.list.v1", "Schedule"),
];

describe.each(["America/Los_Angeles", "Asia/Kolkata"])("in %s", (tz) => {
  const zone = process.env.TZ;
  beforeAll(() => { process.env.TZ = tz; });
  afterAll(() => { process.env.TZ = zone; });

  const at = (d: number, h: number, min = 0) => new Date(2026, 11, d, h, min).getTime();
  const answers = (): Record<string, unknown> => ({
    "notes.list.v1": { notes: [
      { id: "n1", title: "Written and kept", text: "a", createdAt: at(23, 9), updatedAt: at(23, 9) },
      { id: "n2", title: "Changed late", text: "b", createdAt: at(1, 9), updatedAt: at(23, 23, 59) },
      { id: "n3", title: "Just after midnight", text: "c", createdAt: at(24, 0), updatedAt: at(24, 0) },
      { id: "n4", title: "Written then, changed since", text: "d", createdAt: at(23, 0), updatedAt: at(24, 9) },
    ] },
    "notes.search.v1": { notes: [{ id: "n9", title: "Budget", text: "numbers", createdAt: at(1, 9), updatedAt: at(23, 12) }, { id: "n8", title: "Budget old", text: "", createdAt: at(1, 9), updatedAt: at(2, 12) }] },
    "files.search.v1": { results: [{ path: "docs/plan.md", kind: "file", size: 1, match: "name", mtime: at(23, 16, 20) }, { path: "deck.pdf", kind: "file", size: 1, match: "name", mtime: at(23, 8) }, { path: "old.md", kind: "file", size: 1, match: "name", mtime: at(2, 8) }] },
    "reader.library.list.v1": { documents: [{ path: "deck.pdf", title: "Deck", page: 2, pages: 9, updatedAt: at(23, 10) }] },
    "teamboard.tasks.list.v1": { board: { workspace: null, columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [
      { id: "t1", title: "Send invoice", due: "2026-12-25", column: "To do", columnId: "todo", updatedAt: at(3, 9) },
      { id: "t2", title: "Book venue", due: "2026-12-21", column: "To do", columnId: "todo", updatedAt: at(23, 9) },
      { id: "t3", title: "Ship it", due: "2026-12-22", column: "Done", columnId: "done", updatedAt: at(23, 17) },
      { id: "t4", title: "No day", due: null, column: "To do", columnId: "todo", updatedAt: at(3, 9) },
    ] },
    "browser.history.search.v1": { entries: [{ url: "https://a.test/", title: "A", visitedAt: at(23, 15), by: "you" }, { url: "https://a.test/", title: "A", visitedAt: at(23, 14), by: "you" }, { url: "https://robot.test/", title: "Robot", visitedAt: at(23, 13), by: "agent" }, { url: "https://p.test/", title: "P", visitedAt: at(23, 12), by: "you", private: true }] },
    "browser.bookmarks.list.v1": { bookmarks: [{ id: "b1", url: "https://b.test/", title: "B", folder: null, addedAt: at(23, 11) }, { id: "b2", url: "https://c.test/", title: "Secret", folder: null, addedAt: at(23, 11), private: true }] },
    "agent.conversations.search.v1": { conversations: [{ id: "c1", title: "Trip", preview: "", summary: "", updatedAt: at(23, 18) }] },
    "moldable.pages.list.v1": { pages: [{ id: "p1", title: "Journal", updated: at(23, 7) }] },
    "schedule.events.list.v1": { events: [{ id: "e1", title: "Review", start: `2026-12-23T10:30`, end: `2026-12-23T11:00`, day: "2026-12-23" }, { id: "e2", title: "Theirs", start: `2026-12-23T12:00`, end: `2026-12-23T13:00`, day: "2026-12-23", yours: false }, { id: "e3", title: "Busy", start: `2026-12-23T12:00`, end: `2026-12-23T13:00`, day: "2026-12-23", busy: true }] },
  });
  const reading = (): ByTimeReading => ({ now: at(24, 11, 20), order: "dmy", weekStart: 1, sessions: true });
  const ask = async (typed: string, over: Record<string, unknown> = {}, actions = ACTIONS, rows: SbEntry[] = []) => {
    const calls: InvokeRequest[] = [], all: Record<string, unknown> = { ...answers(), ...over }, b = readByTime(typed, reading());
    if (!b) throw new Error(`not read: ${typed}`);
    const got = await askByTime(b, actions, async (r) => { calls.push(r); const out = all[r.action]; if (out instanceof Error) throw out; return { status: "ok", output: out } as InvokeResponse; }, { workspace: "w1" } as never, reading().now, rows);
    return { ...got, calls, titles: got.found.map((f) => f.hit.title) };
  };

  it("keeps the notes of that day by the clock on the wall, by when each was written or changed", async () => {
    const { found, calls } = await ask("notes from yesterday");
    expect(found.map((f) => [f.hit.title, f.what, f.at])).toEqual([["Changed late", "changed", at(23, 23, 59)], ["Written and kept", "made", at(23, 9)], ["Written then, changed since", "made", at(23, 0)]]);
    expect(calls.map((c) => c.action)).toEqual(["notes.list.v1"]);
    expect(found[0]?.hit).toMatchObject({ kind: "note", ref: "n2", workspace: "w1" });
  });
  it("looks inside notes for words, and then goes by the time", async () => {
    const { titles, calls } = await ask("budget notes from yesterday");
    expect(titles).toEqual(["Budget"]);
    expect(calls[0]).toMatchObject({ action: "notes.search.v1", input: { query: "budget" } });
  });
  it("asks Files for that time only, and leaves out a Files that cannot look by time", async () => {
    const { titles, calls } = await ask("files edited yesterday");
    expect(titles).toEqual(["plan.md", "deck.pdf"]);
    expect(calls[0]?.input).toEqual({ query: "", since: at(23, 0), until: at(24, 0) - 1 });
    const b = readByTime("files edited yesterday", reading());
    expect(b && byTimeSources(b, [act("files.search.v1", "Files", { query: {} })]).size).toBe(0);
    expect(b && byTimeSources(b, [act("files.search.v1", "Files", { since: {} }, "local")]).size).toBe(0);
  });
  it("lists a PDF once when it was read and changed", async () => {
    expect((await ask("pdfs from december")).found.map((f) => [f.hit.kind, f.hit.ref])).toEqual([["document", "deck.pdf"]]);
  });
  it("tells tasks that are due, late, open and finished apart", async () => {
    expect((await ask("tasks due this week")).titles).toEqual(["Book venue", "Send invoice"]);
    expect((await ask("my tasks")).titles).toEqual(["Book venue", "Send invoice", "No day"]);
    expect((await ask("my overdue tasks")).titles).toEqual(["Book venue"]);
    expect((await ask("done yesterday")).titles).toEqual(["Ship it"]);
    expect((await ask("tasks from yesterday")).titles).toEqual(["Ship it", "Book venue"]);
  });
  it("asks a shared board whose tasks they are, and lists nobody else's as mine", async () => {
    const shared = { ...(answers()["teamboard.tasks.list.v1"] as object), board: { workspace: "org", columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] } };
    const { calls } = await ask("my tasks", { "teamboard.tasks.list.v1": shared });
    expect(calls.map((c) => c.input)).toEqual([{ limit: 500 }, { assignee: "me", limit: 500 }]);
    expect((await ask("tasks due this week", { "teamboard.tasks.list.v1": shared })).calls).toHaveLength(1);
  });
  it("lists a visited page once, and neither a private one nor what the agent opened", async () => {
    const { found, calls } = await ask("pages I visited yesterday");
    expect(found.map((f) => [f.hit.url, f.at])).toEqual([["https://a.test/", at(23, 15)]]);
    expect(calls[0]?.input).toMatchObject({ since: at(23, 0), until: at(24, 0) - 1 });
  });
  it("answers what I did across kinds, newest first, without other people's events or what is private", async () => {
    const { found } = await ask("what did I do yesterday");
    expect(found.map((f) => f.hit.title)).toEqual(["Changed late", "Trip", "Ship it", "plan.md", "A", "B", "Review", "Deck", "Written and kept", "Book venue", "Journal", "Written then, changed since"]);
  });
  describe("live sessions, among the sidebar's rows", () => {
    const row = (id: string, subtitle: string, lastActiveAt: number, start?: number, more: Partial<SbEntry> = {}): SbEntry => ({ appId: "dev.mini.creative", id, kind: "item", title: `Retro ${id}`, subtitle, lastActiveAt, ...(start ? { time: { start, end: start + 60 * 60_000 } } : {}), ...more });
    const rows = (): SbEntry[] => [
      row("made", "Brainstorm", at(23, 9)), row("planned", "Review", at(1, 9), at(23, 15)), row("later", "Meeting", at(23, 10), at(25, 9)), row("tonight", "Build session", at(23, 10), at(24, 20)), row("on", "Meeting", at(2, 9), at(24, 11)),
      row("monday", "Review", at(21, 0)), row("private", "Review", at(23, 9), undefined, { private: true }), row("hidden", "Review", at(23, 9), undefined, { redacted: true }), row("undated", "Review", Number.NaN),
      { ...row("other", "Review", at(23, 9)), appId: "dev.mini.notes" },
    ];
    const of = (typed: string, list = rows()) => ask(typed, {}, ACTIONS, list);
    it("go by their start, else by when they were made, and no app is asked", async () => {
      const { found, calls } = await of("sessions from yesterday");
      expect(found.map((f) => [f.hit.ref, f.at])).toEqual([["planned", at(23, 15)], ["made", at(23, 9)]]);
      expect(calls).toEqual([]);
      expect(found[0]?.hit).toMatchObject({ id: "live:dev.mini.creative:planned", kind: "live", appId: "dev.mini.creative", workspace: "w1" });
    });
    it("are found by title and kind, the ones on and to come first, the soonest leading", async () => {
      const refs = async (typed: string) => (await of(typed)).found.map((f) => f.hit.ref);
      expect(await refs("sessions this week")).toEqual(["on", "tonight", "later", "planned", "made", "monday"]);
      expect(await refs("sessions tomorrow")).toEqual(["later"]);
      expect(await refs("brainstorms this week")).toEqual(["made"]);
      expect(await refs("build sessions this week")).toEqual(["tonight"]);
      expect(await refs("retro review sessions from this week")).toEqual(["planned", "monday"]);
      expect(await refs("reviews from monday")).toEqual(["monday"]);
      expect(await refs("offsite sessions this week")).toEqual([]);
    });
    it("are part of what I did, once they have begun", async () => {
      expect((await of("what did I do yesterday")).found.filter((f) => f.hit.kind === "live").map((f) => f.hit.ref)).toEqual(["planned", "made"]);
      expect((await of("everything from today")).found.filter((f) => f.hit.kind === "live").map((f) => f.hit.ref)).toEqual(["on"]);
      expect((await of("things I changed yesterday")).found.some((f) => f.hit.kind === "live")).toBe(false);
    });
    it("are none without rows, and no other kind looks at them", async () => {
      expect((await of("sessions from yesterday", [])).found).toEqual([]);
      expect(["sessions yesterday", "yesterday", "notes yesterday", "things I changed yesterday"].map((t) => { const b = readByTime(t, reading()); return b && byTimeRows(b); })).toEqual([true, true, false, false]);
    });
  });
  it("names an app that fails and keeps what the others said", async () => {
    const got = await ask("what did I do yesterday", { "notes.list.v1": new Error("down") });
    expect(got.failed).toEqual(["Notes"]);
    expect(got.titles).toContain("Trip");
  });
});
