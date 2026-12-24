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
});
