import type { ApprovalRequest } from "@mini/types";
import { describe, expect, it } from "vitest";
import { entryDoing, entryTitle, greeting, greetingLine, NAME_MAX, nextStop, nowRows, RECENT_MAX, recentRows } from "./home";
import type { EmptyRecent } from "./resumeModel";
import { keyOf, type SbEntry } from "./sidebarModel";

const at = (h: number, m = 0) => new Date(2026, 11, 9, h, m).getTime();
const NOW = at(10);
const MIN = 60_000;
const AGENT = "dev.mini.agent", BROWSER = "dev.mini.browser", NOTES = "dev.mini.notes", TERM = "dev.mini.terminal";
const row = (over: Partial<SbEntry> & Pick<SbEntry, "id">): SbEntry => ({ appId: BROWSER, kind: "tab", title: over.id, lastActiveAt: NOW - MIN, ...over });
const run = (id: string, loading: boolean, over: Partial<SbEntry> = {}): SbEntry => row({ appId: AGENT, id: `run:${id}`, kind: "run", title: "Working…", subtitle: `Task ${id}`, state: { agent: true, loading }, ...over });
const ask = (id: string, over: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id, kind: "action", actor: { kind: "agent", runId: "r1", appId: AGENT }, summary: `Ask ${id}`, detail: {}, risk: "low", status: "pending", limits: {}, createdAt: NOW - 5 * MIN, expiresAt: NOW + 60 * MIN, routedTo: "user", ...over,
} as ApprovalRequest);
const name = (id: string) => ({ [AGENT]: "Agent", [BROWSER]: "Browser", [NOTES]: "Notes", [TERM]: "Terminal" })[id] ?? id;
const recent = (entries: SbEntry[], closed: EmptyRecent[] = [], skip: ReadonlySet<string> = new Set()) => recentRows(entries, closed, skip, NOW, name);

describe("the greeting", () => {
  it("follows the clock, and never says good night on the way in", () => {
    expect([at(5), at(11, 59), at(12), at(16, 59), at(17), at(23), at(2)].map(greeting)).toEqual(["Good morning", "Good morning", "Good afternoon", "Good afternoon", "Good evening", "Good evening", "Good evening"]);
  });
  it("uses the name as it is written, and leaves out what is not one", () => {
    expect(greetingLine(NOW, "Mei Lin")).toBe("Good morning, Mei Lin");
    for (const n of [null, undefined, "", "  ", "ana@fieldwork.test", "x".repeat(NAME_MAX + 1)]) expect(greetingLine(NOW, n)).toBe("Good morning");
  });
});

it("does not send anyone back to an empty new tab", () => {
  expect(recent([row({ id: "blank", title: "New tab", url: "mini://newtab" }), row({ id: "page", url: "https://a.example/" })]).map((r) => r.title)).toEqual(["page"]);
});

describe("right now", () => {
  it("is empty on a quiet day", () => {
    expect(nowRows([row({ id: "t1" }), row({ id: "n1", appId: NOTES, kind: "item" })], [], NOW).rows).toEqual([]);
  });

  it("puts requests first, longest waiting on top, then what waits on you, then what is at work", () => {
    const { rows } = nowRows(
      [run("r2", true), run("r3", false), row({ id: "s1", appId: TERM, kind: "session", state: { agent: true, asks: true } })],
      [ask("new", { createdAt: NOW - MIN }), ask("old", { createdAt: NOW - 30 * MIN })], NOW);
    expect(rows.map((r) => [r.kind, r.kind === "request" ? r.request.id : r.entry.id])).toEqual([["request", "old"], ["request", "new"], ["needs", "run:r3"], ["needs", "s1"], ["working", "run:r2"]]);
  });

  it("leaves out requests that are answered or past their time", () => {
    expect(nowRows([], [ask("a", { status: "allowed" }), ask("b", { expiresAt: NOW - 1 })] as ApprovalRequest[], NOW).rows).toEqual([]);
  });

  it("shows one piece of work once: a request stands for its run, a run for its chat", () => {
    const chat = row({ id: "c1", appId: AGENT, kind: "chat", state: { loading: true } });
    const asked = nowRows([run("r1", false, { parentId: "c1" }), chat], [ask("q")], NOW);
    expect(asked.rows.map((r) => r.kind)).toEqual(["request"]);
    expect([...asked.covers].sort()).toEqual([keyOf(chat), keyOf({ appId: AGENT, id: "run:r1" })].sort());
    const working = nowRows([run("r2", true, { parentId: "c1" }), chat], [], NOW);
    expect(working.rows.map((r) => r.key)).toEqual([keyOf({ appId: AGENT, id: "run:r2" })]);
    expect(working.covers.has(keyOf(chat))).toBe(true);
  });

  it("never shows a private or hidden row", () => {
    expect(nowRows([run("r1", true, { private: true }), run("r2", false, { redacted: true })], [], NOW).rows).toEqual([]);
  });

  it("names a run by what it was asked", () => {
    expect(entryTitle(run("r1", true))).toBe("Task r1");
    expect(entryTitle(run("r1", true, { subtitle: " " }))).toBe("Working…");
    expect(entryTitle(row({ id: "x", subtitle: "a detail" }))).toBe("x");
  });
});

describe("what has a time", () => {
  const LIVE = "dev.mini.creative";
  const live = (id: string, start: number, end: number, over: Partial<SbEntry> = {}): SbEntry => row({ id, appId: LIVE, kind: "item", subtitle: "Brainstorm", time: { start: NOW + start * MIN, end: NOW + end * MIN }, ...over });
  const shown = (entries: SbEntry[], t = NOW, onScreen?: ReadonlySet<string>) => nowRows(entries, [], t, onScreen).rows.map((r) => [r.kind, r.kind === "request" ? "" : r.entry.id, "words" in r ? r.words : ""]);

  it("is there while it is on or about to start: on now first, then the one that ends or starts first", () => {
    expect(shown([live("soon2", 15, 60), live("later", 16, 60), live("long", -5, 90), live("soon1", 5, 60), live("over", -60, 0), live("short", -30, 12)])).toEqual([
      ["live", "short", "12 min left"], ["live", "long", "1 hr 30 min left"], ["soon", "soon1", "In 5 min"], ["soon", "soon2", "In 15 min"]]);
  });
  it("comes after what waits on the person and before the rest, in any app", () => {
    const cut = run("cut", false, { state: { unread: true } });
    const rows = nowRows([run("w", true), cut, live("tab", -1, 5, { appId: BROWSER, kind: "tab" }), run("n", false)], [ask("q")], NOW).rows;
    expect(rows.map((r) => r.kind)).toEqual(["request", "needs", "live", "stopped", "working"]);
  });
  it("one that waits on the person says so, and one at work is still one row", () => {
    expect(shown([live("a", -1, 5, { kind: "session", state: { agent: true, asks: true } }), live("b", -1, 5, { state: { loading: true } })]).map((r) => r[0])).toEqual(["needs", "live"]);
  });
  it("comes, changes its words and goes with the clock, and is in one list at a time", () => {
    const e = live("a", 20, 50);
    const at = (m: number) => { const t = NOW + m * MIN, list = nowRows([e], [], t); return [list.rows.map((r) => ("words" in r ? r.words : "")), recentRows([e], [], list.covers, t, name).length]; };
    expect([0, 5, 19.5, 20, 49.5, 50].map(at)).toEqual([[[], 0], [["In 15 min"], 0], [["In 1 min"], 0], [["30 min left"], 0], [["1 min left"], 0], [[], 1]]);
  });
  it("is never a private, hidden or snoozed one, or one whose times make no sense", () => {
    expect(shown([live("p", -1, 5, { private: true }), live("h", -1, 5, { redacted: true }), live("z", -1, 5, { snoozedUntil: NOW + MIN }), live("x", 5, 5), live("y", -1, Number.NaN)])).toEqual([]);
  });
  it("open beside the page it is no news, and is not lower on the page instead; a mark a closed app left says nothing", () => {
    const e = live("a", -1, 5, { state: { active: true } });
    const list = nowRows([e], [], NOW, new Set([LIVE]));
    expect([list.rows, list.covers.has(keyOf(e))]).toEqual([[], true]);
    expect(shown([e])).toHaveLength(1);
    expect(shown([live("b", -1, 5)], NOW, new Set([LIVE]))).toHaveLength(1);
  });
});

describe("pick up where you left off", () => {
  it("lists the most recent places first, with the site for a tab and the app for the rest", () => {
    const rows = recent([row({ id: "old", lastActiveAt: NOW - 90 * MIN, url: "https://www.example.com/a" }), row({ id: "note", appId: NOTES, kind: "item", lastActiveAt: NOW - 2 * MIN })]);
    expect(rows.map((r) => [r.title, r.kind === "entry" && r.where])).toEqual([["note", "Notes"], ["old", "example.com"]]);
  });

  it("says what a row came to, when its app does", () => {
    const rows = recent([row({ id: "a", kind: "item", lastActiveAt: NOW - MIN, about: { line: "3 decided, 5 actions", points: ["Blue"] } }), row({ id: "b", kind: "item", lastActiveAt: NOW - 2 * MIN, about: { points: ["Blue"] } })]);
    expect(rows.map((r) => r.kind === "entry" && r.came)).toEqual(["3 decided, 5 actions", undefined]);
  });

  it("counts what had a set time from its end, and leaves it out until it starts", () => {
    const WEEK = 7 * 24 * 60 * MIN;
    const session = (id: string, start: number, end: number, over: Partial<SbEntry> = {}) => row({ id, appId: "dev.mini.creative", kind: "item", lastActiveAt: NOW - WEEK, time: { start: NOW + start * MIN, end: NOW + end * MIN }, ...over });
    const rows = recent([
      row({ id: "two hours", lastActiveAt: NOW - 120 * MIN }), session("an hour", -90, -60), session("just over", -30, 0), row({ id: "a minute" }),
      session("to come", 60, 90, { lastActiveAt: NOW }), session("hidden", -30, -1, { redacted: true }), session("private", -30, -1, { private: true }), session("no time", 5, 5),
    ]);
    expect(rows.map((r) => [r.title, r.kind === "entry" && r.at])).toEqual([["just over", NOW], ["a minute", NOW - MIN], ["an hour", NOW - 60 * MIN], ["two hours", NOW - 120 * MIN], ["no time", NOW - WEEK]]);
  });

  it("leaves out runs, private, hidden, snoozed, untitled and undated rows, and what Right now stands for", () => {
    const skip = row({ id: "skip" });
    expect(recent([
      run("r1", false), row({ id: "p", private: true }), row({ id: "h", redacted: true }), row({ id: "z", snoozedUntil: NOW + MIN }), row({ id: "u", title: " " }),
      row({ id: "d", lastActiveAt: undefined }), skip, row({ id: "ok" }),
    ], [], new Set([keyOf(skip)])).map((r) => r.title)).toEqual(["ok"]);
  });

  it("does not let one busy app fill the list while others have something, and does when they do not", () => {
    const tabs = Array.from({ length: 8 }, (_, i) => row({ id: `t${i}`, lastActiveAt: NOW - i * MIN }));
    expect(recent(tabs)).toHaveLength(RECENT_MAX);
    const mixed = recent([...tabs, row({ id: "note", appId: NOTES, kind: "item", lastActiveAt: NOW - 500 * MIN })]);
    expect(mixed.map((r) => r.title)).toEqual(["t0", "t1", "t2", "t3", "t4", "note"]);
  });

  it("fills up with views closed lately, but not of an app that is already there", () => {
    const closed: EmptyRecent[] = [{ appId: "core", viewId: "settings", name: "Settings" }, { appId: BROWSER, viewId: "main", name: "Browser" }];
    expect(recent([row({ id: "t1" })], closed).map((r) => [r.kind, r.title])).toEqual([["entry", "t1"], ["view", "Settings"]]);
    expect(recent([], closed).map((r) => r.title)).toEqual(["Settings", "Browser"]);
  });
});

describe("what finished while nobody looked", () => {
  it("comes after what waits and before what works, and a page's own unread count is not that", () => {
    const list = nowRows([
      run("a", true), row({ id: "c1", appId: AGENT, kind: "chat", state: { unread: true } }), row({ id: "mail", state: { unread: true } }), run("b", false),
    ], [], NOW);
    expect(list.rows.map((r) => r.kind)).toEqual(["needs", "done", "working"]);
    expect(list.covers.has(keyOf({ appId: AGENT, id: "c1" }))).toBe(true);
    expect(list.covers.has(keyOf({ appId: BROWSER, id: "mail" }))).toBe(false);
  });
  it("a chat with a run still at work is that run's row, not a finished one", () => {
    const list = nowRows([run("a", true, { parentId: "c1" }), row({ id: "c1", appId: AGENT, kind: "chat", state: { unread: true } })], [], NOW);
    expect(list.rows.map((r) => r.kind)).toEqual(["working"]);
  });
});

describe("what a row says it is doing", () => {
  it("a run that was cut short stopped, whatever its unread mark, and stands for its chat", () => {
    const chat = row({ id: "c1", appId: AGENT, kind: "chat", state: { unread: true } });
    const cut = run("a", false, { title: "Interrupted", parentId: "c1", state: { unread: true } });
    const list = nowRows([chat, cut], [], NOW);
    expect(list.rows.map((r) => r.kind)).toEqual(["stopped"]);
    expect(entryDoing(cut)).toBe("Interrupted");
  });
  it("an item its app is at work on is work; one with news of its own is not", () => {
    const list = nowRows([row({ id: "app", appId: NOTES, kind: "item", subtitle: "Building", state: { loading: true } }), row({ id: "b", appId: NOTES, kind: "item", state: { unread: true } })], [], NOW);
    expect(list.rows.map((r) => r.kind)).toEqual(["working"]);
  });
  it("names the step, and does not repeat the state or the title", () => {
    expect(entryDoing(run("a", true, { title: "Reading 3 pages" }))).toBe("Reading 3 pages");
    expect(entryDoing(run("a", true))).toBe("");
    expect(entryDoing(run("a", true, { subtitle: "" }))).toBe("");
    expect(entryDoing(row({ id: "s", kind: "session" }))).toBe("");
  });
});

describe("the arrow keys", () => {
  const spot = (left: number, top: number, w = 100, h = 40) => ({ left, top, right: left + w, bottom: top + h });
  // the question; two rows of pairs; three tiles
  const page = [spot(0, 0, 600), spot(0, 60, 295), spot(305, 60, 295), spot(0, 108, 295), spot(0, 170, 60), spot(70, 170, 60), spot(400, 170, 60)];
  const go = (at: number, key: string) => nextStop(page, at, key);
  it("go to the next line, to what is closest", () => {
    expect(go(1, "ArrowDown")).toBe(3);
    expect(go(2, "ArrowDown")).toBe(3);
    expect(go(3, "ArrowDown")).toBe(5);
    expect(go(3, "ArrowUp")).toBe(1);
    expect(go(6, "ArrowUp")).toBe(3);
    expect(go(1, "ArrowUp")).toBe(0);
  });
  it("stay on the line sideways, and stop at the edges", () => {
    expect(go(1, "ArrowRight")).toBe(2);
    expect(go(2, "ArrowLeft")).toBe(1);
    expect(go(5, "ArrowRight")).toBe(6);
    expect([go(0, "ArrowUp"), go(6, "ArrowDown"), go(6, "ArrowRight"), go(4, "ArrowLeft"), go(1, "Enter"), nextStop(page, 99, "ArrowUp")]).toEqual([null, null, null, null, null, null]);
  });
});
