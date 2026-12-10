// @vitest-environment happy-dom
// The Browser answers Passing paper's Copy through the SDK's guard (`mini.duplicate`): `view.duplicate` opens the page in front in a
// new tab beside it (not brought to the front, no history), and `view.duplicate.discard` closes that tab while it is on its page.
import { beforeEach, describe, expect, it, vi } from "vitest";

const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
const kv = vi.hoisted(() => new Map<string, unknown>());
const s = vi.hoisted(() => ({
  tabs: [] as Array<Record<string, unknown>>, activeId: "t_1" as string | null, ready: true, n: 0,
  dispatch: [] as unknown[], closed: [] as string[], toasts: [] as string[],
}));
vi.mock("./mini", async () => {
  const { makeDuplicate } = await import("../../../sdk/js/src/viewDuplicate");
  const handle = (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; };
  return { mini: { kv: { get: async (k: string) => kv.get(k) ?? null }, handle, duplicate: makeDuplicate(handle) } };
});
vi.mock("./state", () => ({
  activeTab: { peek: () => s.tabs.find((t) => t.id === s.activeId) ?? null },
  ready: { peek: () => s.ready },
  tabs: { peek: () => ({ tabs: s.tabs, groups: [], activeId: s.activeId, rev: 0 }) },
  uid: (p: string) => `${p}_copy${++s.n}`,
  refreshTabs: async () => {},
  dispatch: async (...actions: Array<Record<string, unknown>>) => {
    s.dispatch.push(...actions);
    for (const a of actions) if (a.type === "open") s.tabs.push({ id: a.id, url: a.url, title: a.title, pinned: false, private: false, agent: false });
  },
}));
vi.mock("./tabActions", () => ({ closeTab: async (id: string) => { s.closed.push(id); s.tabs = s.tabs.filter((t) => t.id !== id); } }));
vi.mock("./live", () => ({ quietToast: (text: string) => { s.toasts.push(text); return 1; } }));

import { startDuplicate } from "./duplicate";
import { NOT_COPIED } from "./core/duplicate";

const call = (name: string, input: unknown) => (handlers.get(name) as (i: unknown) => Promise<unknown>)(input);
const page = (over: Record<string, unknown> = {}) => ({ id: "t_1", url: "https://example.com/guide", title: "Queue guide", pinned: false, private: false, agent: false, group: "g_1", profile: "project-birch", ...over });

describe("the Browser makes a real Copy for Passing paper", () => {
  let stop: () => void = () => {};
  beforeEach(() => {
    stop();
    handlers.clear(); kv.clear();
    Object.assign(s, { tabs: [page()], activeId: "t_1", ready: true, n: 0, dispatch: [], closed: [], toasts: [] });
    stop = startDuplicate();
  });

  it("answers view.duplicate with a new tab on the same page, beside it and not in front", async () => {
    expect(handlers.has("view.duplicate")).toBe(true);
    expect(handlers.has("view.duplicate.discard")).toBe(true);
    const out = await call("view.duplicate", { params: { tabId: "t_1" } });
    expect(out).toEqual({ params: { tabId: "t_copy1" }, title: "Copy of Queue guide" });
    expect(s.dispatch).toEqual([expect.objectContaining({
      type: "open", id: "t_copy1", url: "https://example.com/guide", title: "Queue guide", after: "t_1", group: "g_1", activate: false, profile: "project-birch",
      // Kin: the copy is forked from the tab in front, by the Browser's own id, published as `forked` (core/sidebar.ts).
      forkedFrom: "t_1",
    })]);
    expect(s.activeId).toBe("t_1");
    expect(s.closed).toEqual([]);
  });

  it("forks from the tab in front, never from a tab the request names", async () => {
    s.tabs = [page(), page({ id: "t_2", title: "Other" })];
    await call("view.duplicate", { params: { tabId: "t_2" } });
    expect(s.dispatch).toEqual([expect.objectContaining({ type: "open", forkedFrom: "t_1" })]);
  });

  it("answers null for a page a copy would open signed in, and says why in a plain note", async () => {
    s.tabs = [page({ url: "https://mail.google.com/mail/u/0/" })];
    expect(await call("view.duplicate", { params: null })).toBeNull();
    expect(s.dispatch).toEqual([]);
    expect(s.toasts).toEqual([NOT_COPIED.signedIn]);
    kv.set("browser.lookAgainNever", { v: 1, hosts: ["intranet.example"] });
    s.tabs = [page({ url: "https://wiki.intranet.example/" })];
    expect(await call("view.duplicate", { params: null })).toBeNull();
    // A Copy refused opens no tab, so nothing is forked from anything.
    expect(s.dispatch).toEqual([]);
  });

  it("closes the copy on discard while it is on its page, and never the original", async () => {
    await call("view.duplicate", { params: null });
    expect(await call("view.duplicate.discard", { params: { tabId: "t_1" } })).toMatchObject({ deleted: false });
    const copy = s.tabs.find((t) => t.id === "t_copy1") as Record<string, unknown>;
    copy.url = "https://example.com/somewhere-else";
    expect(await call("view.duplicate.discard", { params: { tabId: "t_copy1" } })).toEqual({ deleted: false, reason: "It went to another page after it was opened, so it stays." });
    copy.url = "https://example.com/guide#intro";
    expect(await call("view.duplicate.discard", { params: { tabId: "t_copy1" } })).toEqual({ deleted: true });
    expect(s.closed).toEqual(["t_copy1"]);
    expect(s.tabs.map((t) => t.id)).toEqual(["t_1"]);
  });

  it("stops answering when stopped", () => {
    stop();
    expect(handlers.has("view.duplicate")).toBe(false);
    expect(handlers.has("view.duplicate.discard")).toBe(false);
  });
});
