// Reel (Labs: labs.reel): a search on one stop asks only that place's apps; with no stop every source is asked as before.
import { describe, expect, it, vi } from "vitest";
import type { ActionInfo, InvokeRequest, InvokeResponse } from "@mini/types";
import { searchWorkspace, type CrossKind } from "./crossSearch";

const act = (id: string, appId: string): ActionInfo => ({ id, appId, appName: appId, title: id, sideEffect: "none", input: {} } as unknown as ActionInfo);
const ACTIONS = [
  act("browser.tabs.list.v1", "dev.mini.browser"), act("browser.history.search.v1", "dev.mini.browser"),
  act("notes.search.v1", "dev.mini.notes"), act("files.search.v1", "dev.mini.files"), act("agent.conversations.list.v1", "dev.mini.agent"),
];
const OUT: Record<string, unknown> = {
  "browser.tabs.list.v1": { tabs: [{ id: "t1", title: "Plan board", url: "https://plan.example" }] },
  "browser.history.search.v1": { entries: [{ title: "Plan history", url: "https://old.example/plan" }] },
  "notes.search.v1": { notes: [{ id: "n1", title: "Plan notes" }] },
  "files.search.v1": { results: [{ path: "plan.md", kind: "file" }] },
  "agent.conversations.list.v1": { conversations: [{ id: "c1", title: "Plan chat" }] },
};
const host = () => vi.fn(async (r: InvokeRequest): Promise<InvokeResponse> => ({ status: "ok", output: OUT[r.action], invocation: "i" }));

describe("search on a reel stop", () => {
  it("asks only the sources for the stop's kinds", async () => {
    const invoke = host();
    const r = await searchWorkspace("plan", ACTIONS, invoke, undefined, new Set<CrossKind>(["note"]));
    expect(invoke.mock.calls.map((c) => c[0].action)).toEqual(["notes.search.v1"]);
    expect(r.hits.map((h) => h.kind)).toEqual(["note"]);
  });

  it("keeps every source of a stop with several kinds", async () => {
    const invoke = host();
    const r = await searchWorkspace("plan", ACTIONS, invoke, undefined, new Set<CrossKind>(["tab", "bookmark", "history"]));
    expect(invoke.mock.calls.map((c) => c[0].action).sort()).toEqual(["browser.history.search.v1", "browser.tabs.list.v1"]);
    expect(r.hits.map((h) => h.kind)).toEqual(["tab", "history"]);
  });

  it("asks everything with no stop", async () => {
    const invoke = host();
    const r = await searchWorkspace("plan", ACTIONS, invoke);
    expect(invoke).toHaveBeenCalledTimes(5);
    expect(new Set(r.hits.map((h) => h.kind))).toEqual(new Set(["tab", "history", "note", "file", "chat"]));
  });
});
