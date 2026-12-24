import type { ApprovalRequest } from "@mini/types";
import { describe, expect, it } from "vitest";
import { entryTitle, greeting, greetingLine, NAME_MAX, nowRows, RECENT_MAX, recentRows } from "./home";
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

describe("pick up where you left off", () => {
  it("lists the most recent places first, with the site for a tab and the app for the rest", () => {
    const rows = recent([row({ id: "old", lastActiveAt: NOW - 90 * MIN, url: "https://www.example.com/a" }), row({ id: "note", appId: NOTES, kind: "item", lastActiveAt: NOW - 2 * MIN })]);
    expect(rows.map((r) => [r.title, r.kind === "entry" && r.where])).toEqual([["note", "Notes"], ["old", "example.com"]]);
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
    expect(mixed.map((r) => r.title)).toEqual(["t0", "t1", "t2", "note", "t3", "t4"]);
  });

  it("fills up with views closed lately, but not of an app that is already there", () => {
    const closed: EmptyRecent[] = [{ appId: "core", viewId: "settings", name: "Settings" }, { appId: BROWSER, viewId: "main", name: "Browser" }];
    expect(recent([row({ id: "t1" })], closed).map((r) => [r.kind, r.title])).toEqual([["entry", "t1"], ["view", "Settings"]]);
    expect(recent([], closed).map((r) => r.title)).toEqual(["Settings", "Browser"]);
  });
});
