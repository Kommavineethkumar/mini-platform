import { describe, expect, it } from "vitest";
import { leftChatEntry, recentFrom, workFrom } from "./glanceRows";
import { keyOf, type SbEntry } from "./sidebarModel";

const AGENT = "dev.mini.agent";
const run = (id: string, over: Partial<SbEntry> = {}): SbEntry => ({ appId: AGENT, id: `run:${id}`, kind: "run", title: "Reading files", subtitle: "Tidy the handbook", parentId: `c${id}`, state: { agent: true, loading: true }, actions: [{ id: "stop", label: "Stop" }], ...over });
const chat = (id: string, at: number | undefined, over: Partial<SbEntry> = {}): SbEntry => ({ appId: AGENT, id, kind: "chat", title: `Chat ${id}`, ...(at === undefined ? {} : { lastActiveAt: at }), ...over });
const name = () => "Agent";

describe("the menu bar's rows", () => {
  it("lists live runs, the waiting ones first, and names no private one", () => {
    const w = workFrom([run("1"), run("2", { state: { agent: true, loading: false } }), run("3", { private: true }), run("4", { state: {} })], name);
    expect(w.map((x) => [x.key, x.title, x.line, x.waiting])).toEqual([
      [keyOf({ appId: AGENT, id: "run:2" }), "Tidy the handbook", "Waiting for you", true],
      [keyOf({ appId: AGENT, id: "run:1" }), "Tidy the handbook", "Reading files", undefined],
      [keyOf({ appId: AGENT, id: "run:3" }), "Agent", "Working…", undefined],
    ]);
  });
  it("lists chats and sessions newest first, without busy, private, undated or held ones", () => {
    const r = recentFrom([chat("a", 1), chat("b", 3), chat("c1", 9), run("1"), chat("p", 8, { private: true }), chat("r", 8, { redacted: true }), chat("u", undefined), chat("held", 7),
      { appId: "dev.mini.terminal", id: "s", kind: "session", title: "build", openedAt: 2 }], name, "held");
    expect(r.map((x) => [x.title, x.here])).toEqual([["Chat b", true], ["build", undefined], ["Chat a", true]]);
  });
  it("lists a chat put away in the window that has no row of its own yet", () => {
    const r = recentFrom([chat("a", 1), leftChatEntry({ id: "n", title: "Something new", at: 5, workspace: "w" })], name);
    expect(r.map((x) => [x.key, x.title, x.here])).toEqual([[keyOf({ appId: AGENT, id: "n" }), "Something new", true], [keyOf({ appId: AGENT, id: "a" }), "Chat a", true]]);
  });

  const NOW = 1_800_000_000_000, MIN = 60_000, LIVE = "dev.mini.creative";
  const session = (id: string, start: number, end: number, over: Partial<SbEntry> = {}): SbEntry => ({ appId: LIVE, id, kind: "item", title: id, lastActiveAt: NOW - 10_000 * MIN, time: { start: NOW + start * MIN, end: NOW + end * MIN }, ...over });
  const live = (entries: SbEntry[], now = NOW) => recentFrom(entries, name, undefined, now).map((x) => [x.title, x.time ? "on" : x.at]);

  it("puts a live session that is over among the chats by its end, one at most", () => {
    const chats = [chat("a", NOW - 5 * MIN), chat("b", NOW - 90 * MIN)];
    expect(live([...chats, session("old", -200, -100), session("retro", -90, -60)])).toEqual([["Chat a", NOW - 5 * MIN], ["retro", NOW - 60 * MIN], ["Chat b", NOW - 90 * MIN]]);
    expect(live([...chats, session("just over", -30, 0)])[0]).toEqual(["just over", NOW]);
  });
  it("puts one that is on first, the one that ends first, with its times for the words", () => {
    const list = [chat("a", NOW), session("over", -30, -1), session("long", -5, 90), session("short", -5, 12)];
    expect(live(list)).toEqual([["short", "on"], ["Chat a", NOW]]);
    expect(recentFrom(list, name, undefined, NOW)[0]).toEqual({ key: keyOf({ appId: LIVE, id: "short" }), appId: LIVE, appName: "Agent", title: "short", time: { start: NOW - 5 * MIN, end: NOW + 12 * MIN } });
  });
  it("goes by the clock: not there before it starts, first while it is on, then by its end", () => {
    const list = [chat("a", NOW + 25 * MIN), session("s", 10, 20)];
    expect([0, 10, 30].map((m) => live(list, NOW + m * MIN).map((x) => x[0]))).toEqual([["Chat a"], ["s", "Chat a"], ["Chat a", "s"]]);
  });
  it("lists no session that is private, hidden, put off, untitled or without a time, nor another app's item", () => {
    expect(live([session("p", -5, 5, { private: true }), session("h", -5, 5, { redacted: true }), session("z", -5, 5, { snoozedUntil: NOW + MIN }), session("u", -5, 5, { title: " " }),
      session("n", 5, 5), session("x", -5, 5, { appId: "dev.mini.notes" })])).toEqual([]);
  });
});
