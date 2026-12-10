// Kin, "the Agent run that found it": a tab the Agent opened names the chat whose run opened it (core/kinFound.ts).
import { describe, expect, it } from "vitest";
import { checkEntryKin } from "@mini/types";
import { FOUND_BY, foundByOf, foundByOn, foundLinkOf, runWithChat, sameRun, withFoundBy } from "./kinFound";
import { buildEntries } from "./sidebar";
import { emptyTabs, restoreTabs, tabsReducer as r, type TabAction } from "./tabs";
import type { TabsState } from "./types";

const AGENT = { kind: "agent", runId: "run1", appId: "dev.mini.agent" };
const chat = { appId: "dev.mini.agent", id: "c1" };
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };
const open = (s: TabsState, id: string, extra: Record<string, unknown> = {}) =>
  r(s, { type: "open", id, url: `https://${id}.example/`, title: `Title ${id}`, now: 1000, ...extra } as TabAction);

describe("who may name a chat", () => {
  it("takes the chat only from an Agent run's call, with the app the host stamped", () => {
    expect(foundByOf("c1", AGENT)).toEqual(chat);
    expect(foundByOf("c1", { kind: "app", appId: "dev.mini.notes" })).toBeUndefined();
    expect(foundByOf("c1", { kind: "user" })).toBeUndefined();
    expect(foundByOf("c1", undefined)).toBeUndefined();
    expect(foundByOf("c1", { kind: "agent", runId: "r" })).toBeUndefined();
  });

  it("drops an id the sidebar contract refuses", () => {
    expect(foundByOf("", AGENT)).toBeUndefined();
    expect(foundByOf("x".repeat(201), AGENT)).toBeUndefined();
    expect(foundByOf(42, AGENT)).toBeUndefined();
  });

  it("takes kinFrom out of the input and keeps the checked chat where no caller can write", () => {
    const fromAgent = withFoundBy({ url: "https://a.example/", kinFrom: "c1" }, AGENT) as Record<string | symbol, unknown>;
    expect(fromAgent).not.toHaveProperty("kinFrom");
    expect(fromAgent[FOUND_BY]).toEqual(chat);
    expect(foundByOn(fromAgent)).toEqual(chat);
    expect(foundByOn({ ...fromAgent })).toEqual(chat); // survives the spread withPrompts makes
    const fromApp = withFoundBy({ url: "https://a.example/", kinFrom: "c1" }, { kind: "app", appId: "x" });
    expect(fromApp).toEqual({ url: "https://a.example/" });
    expect(foundByOn(fromApp)).toBeUndefined();
    expect(foundByOn({ url: "x", foundBy: chat })).toBeUndefined();
    expect(withFoundBy(undefined, AGENT)).toBeUndefined();
  });

  it("keeps the chat with the run, never on a private tab", () => {
    expect(runWithChat({ id: "run1", name: "Task" }, chat, false)).toEqual({ id: "run1", name: "Task", foundBy: chat });
    expect(runWithChat({ id: "run1" }, chat, true)).toEqual({ id: "run1" });
    expect(runWithChat({ id: "run1" }, undefined, false)).toEqual({ id: "run1" });
    expect(runWithChat(undefined, chat, false)).toBeUndefined();
    expect(sameRun({ id: "run1", foundBy: chat }, { id: "run1", foundBy: chat })).toBe(true);
    expect(sameRun({ id: "run1" }, { id: "run1", foundBy: chat })).toBe(false);
    expect(sameRun({ id: "run1", foundBy: chat }, { id: "run1", foundBy: { ...chat, id: "c2" } })).toBe(false);
    expect(sameRun(undefined, { id: "run1" })).toBe(false);
  });
});

describe("the tab publishes it", () => {
  it("as found after its opener, which the contract takes unchanged", () => {
    let s = open(emptyTabs(), "a");
    s = open(s, "b", { agent: true, parentId: "a", run: { id: "run1", foundBy: chat } });
    const b = must(buildEntries(s, { now: 2000 }).find((e) => e.id === "b"), "entry b");
    expect(b.from).toEqual([{ rel: "opened", id: "a" }, { rel: "found", id: "c1", appId: "dev.mini.agent" }]);
    expect(checkEntryKin(b)).toEqual({ ok: true, from: b.from });
  });

  it("alone when the agent tab has no opener", () => {
    const s = open(emptyTabs(), "b", { agent: true, run: { id: "run1", foundBy: chat } });
    expect(must(buildEntries(s, { now: 2000 })[0], "entry").from).toEqual([{ rel: "found", id: "c1", appId: "dev.mini.agent" }]);
  });

  it("never for a private tab, a person's tab, or a run with no chat", () => {
    expect(foundLinkOf({ agent: true, private: true, run: { id: "r", foundBy: chat } })).toBeUndefined();
    expect(foundLinkOf({ agent: false, private: false, run: { id: "r", foundBy: chat } })).toBeUndefined();
    expect(foundLinkOf({ agent: true, private: false, run: { id: "r" } })).toBeUndefined();
    const s = open(emptyTabs(), "p", { agent: true, private: true, run: { id: "run1", foundBy: chat } });
    expect(must(buildEntries(s, { now: 2000 })[0], "entry").from).toBeUndefined();
  });

  it("follows a later run of another chat on the same tab", () => {
    let s = open(emptyTabs(), "b", { agent: true, run: { id: "run1", foundBy: chat } });
    s = r(s, { type: "update", id: "b", patch: { run: { id: "run2", foundBy: { ...chat, id: "c2" } } } });
    expect(must(buildEntries(s, { now: 2000 })[0], "entry").from).toEqual([{ rel: "found", id: "c2", appId: "dev.mini.agent" }]);
  });
});

describe("kept across a reload", () => {
  it("reads the chat back, and drops a run whose chat is not ids", () => {
    const saved = (run: unknown) => ({ tabs: [{ id: "b", url: "https://b.example/", title: "B", agent: true, run }], groups: [], activeId: null, rev: 1 });
    expect(must(restoreTabs(saved({ id: "run1", foundBy: chat }), "shared").tabs[0], "tab").run).toEqual({ id: "run1", foundBy: chat });
    expect(must(restoreTabs(saved({ id: "run1", foundBy: { appId: "dev.mini.agent" } }), "shared").tabs[0], "tab").run).toBeUndefined();
    expect(must(restoreTabs(saved({ id: "run1", foundBy: "c1" }), "shared").tabs[0], "tab").run).toBeUndefined();
    expect(must(restoreTabs(saved({ id: "run1" }), "shared").tabs[0], "tab").run).toEqual({ id: "run1" });
  });
});
