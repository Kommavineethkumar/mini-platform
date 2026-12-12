import { describe, expect, it, vi } from "vitest";
import type { ActionInfo, InvokeRequest, InvokeResponse } from "@mini/types";
import { SEARCH_SOURCE_TIMEOUT_MS, searchWorkspace, crossSearch, dedupe, hitsFromConversations, hitsFromHistory, hitsFromTabs, matches } from "./crossSearch";

const act = (id: string, appId: string, sideEffect = "none"): ActionInfo => ({ id, appId, appName: appId, title: id, sideEffect, input: {} } as unknown as ActionInfo);
const ok = (output: unknown): InvokeResponse => ({ status: "ok", output, invocation: "i" });

const OUT: Record<string, unknown> = {
  "browser.tabs.list.v1": { tabs: [{ id: "t1", title: "Mini docs", url: "https://docs.mini.dev/sdk", group: "Work" }, { id: "t2", title: "News", url: "https://news.test" }] },
  "browser.bookmarks.list.v1": { bookmarks: [{ id: "b1", title: "Mini docs", url: "https://docs.mini.dev/sdk" }, { id: "b2", title: "Mini blog", url: "https://blog.mini.dev", folder: "Reading" }] },
  "browser.history.search.v1": { entries: [{ url: "https://mini.dev/pricing", title: "Mini pricing" }] },
  "agent.conversations.list.v1": { conversations: [{ id: "c1", title: "Plan the Mini launch" }, { id: "c2", title: "Groceries" }] },
};

describe("normalisers", () => {
  it("match every word against the title or URL", () => {
    expect(matches("mini sdk", "Mini docs", "https://docs.mini.dev/sdk")).toBe(true);
    expect(matches("mini cats", "Mini docs", "https://docs.mini.dev")).toBe(false);
  });
  it("shape tabs, history and chats", () => {
    expect(hitsFromTabs(OUT["browser.tabs.list.v1"], "mini", "dev.mini.browser")).toEqual([
      { id: "tab:dev.mini.browser:t1", kind: "tab", title: "Mini docs", sub: "docs.mini.dev · Work", url: "https://docs.mini.dev/sdk", appId: "dev.mini.browser", ref: "t1" },
    ]);
    expect(hitsFromHistory({ entries: [{ url: "https://x.test" }] }, "x", "b")[0]).toMatchObject({ title: "https://x.test", sub: "x.test" });
    expect(hitsFromConversations(OUT["agent.conversations.list.v1"], "launch", "a")[0]).toMatchObject({ kind: "chat", title: "Plan the Mini launch", ref: "c1" });
    expect(hitsFromTabs({ tabs: "nope" }, "x", "b")).toEqual([]);
    expect(hitsFromTabs(null, "x", "b")).toEqual([]);
  });
  it("drops bookmarks and history already open as tabs", () => {
    const hits = dedupe([
      ...hitsFromTabs(OUT["browser.tabs.list.v1"], "mini", "b"),
      ...hitsFromHistory({ entries: [{ url: "https://docs.mini.dev/sdk", title: "Mini docs" }] }, "mini", "b"),
    ]);
    expect(hits.map((h) => h.kind)).toEqual(["tab"]);
  });
});

describe("crossSearch", () => {
  it("asks only the installed read actions and merges what answers", async () => {
    const invoke = vi.fn(async (r: InvokeRequest) => ok(OUT[r.action]));
    const actions = [act("browser.tabs.list.v1", "dev.mini.browser"), act("browser.bookmarks.list.v1", "dev.mini.browser"), act("browser.history.search.v1", "dev.mini.browser"), act("agent.conversations.list.v1", "dev.mini.agent")];
    const hits = await crossSearch("mini", actions, invoke);
    expect(invoke).toHaveBeenCalledTimes(4);
    expect(invoke).toHaveBeenCalledWith({ action: "browser.history.search.v1", input: { q: "mini", limit: 10 } });
    expect(hits.map((h) => `${h.kind}:${h.title}`)).toEqual(["tab:Mini docs", "bookmark:Mini blog", "history:Mini pricing", "chat:Plan the Mini launch"]);
  });
  it("ignores missing apps, failures and denials", async () => {
    const invoke = vi.fn(async (r: InvokeRequest): Promise<InvokeResponse> => {
      if (r.action === "browser.tabs.list.v1") throw new Error("offline");
      return { status: "denied", error: { code: "denied", message: "no" }, invocation: "i" } as unknown as InvokeResponse;
    });
    await expect(crossSearch("mini", [act("browser.tabs.list.v1", "b"), act("agent.conversations.list.v1", "a")], invoke)).resolves.toEqual([]);
    await expect(crossSearch("mini", [], invoke)).resolves.toEqual([]);
  });
  it("waits for two characters", async () => {
    const invoke = vi.fn();
    await expect(crossSearch(" m ", [act("browser.tabs.list.v1", "b")], invoke)).resolves.toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
  });
  it("prefers an agent search action when the agent has one", async () => {
    const invoke = vi.fn(async (r: InvokeRequest) => ok({ results: [{ id: "c9", title: "Mini roadmap" }] }));
    const hits = await crossSearch("roadmap", [act("agent.conversations.list.v1", "a"), act("agent.conversations.search.v1", "a")], invoke);
    expect(invoke).toHaveBeenCalledWith({ action: "agent.conversations.search.v1", input: { q: "roadmap", limit: 10 } });
    expect(hits[0]).toMatchObject({ ref: "c9" });
  });
});

it("shows a fast chat before a slow browser and keeps the final priority order", async () => {
  let resolveSlow!: (value: InvokeResponse) => void;
  const slow = new Promise<InvokeResponse>((resolve) => { resolveSlow = resolve; });
  let first!: (kinds: string[]) => void;
  const early = new Promise<string[]>((resolve) => { first = resolve; });
  const tabs = "browser.tabs.list.v1", chats = "agent.conversations.list.v1";
  const result = searchWorkspace("mini", [act(tabs, "browser"), act(chats, "agent")],
    async ({ action }) => action === tabs ? slow : ok(OUT[chats]), undefined, undefined,
    (snapshot) => first(snapshot.hits.map(h => h.kind)));
  expect(await early).toEqual(["chat"]);
  resolveSlow(ok(OUT[tabs]));
  expect((await result).hits.map(h => h.kind)).toEqual(["tab", "chat"]);
});

it("names an unresponsive source, ignores its late response and skips non-read actions", async () => {
  vi.useFakeTimers();
  try {
    let resolveSlow!: (value: InvokeResponse) => void;
    const slow = new Promise<InvokeResponse>((resolve) => { resolveSlow = resolve; });
    const invoke = vi.fn(() => slow);
    const result = searchWorkspace("mini", [act("browser.tabs.list.v1", "browser"), act("agent.conversations.list.v1", "agent", "write")], invoke);
    await vi.advanceTimersByTimeAsync(SEARCH_SOURCE_TIMEOUT_MS);
    const answer = await result;
    expect(answer.failed).toEqual(["browser"]);
    expect(invoke).toHaveBeenCalledTimes(1);
    resolveSlow(ok(OUT["browser.tabs.list.v1"]));
    await slow;
    expect(answer.hits).toEqual([]);
  } finally { vi.useRealTimers(); }
});
