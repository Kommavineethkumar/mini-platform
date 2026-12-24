// Ungroup and Put on a board, the group header menu's own actions. Ungroup: one press takes the group apart by id, the tabs stay open, and the person is told with one toast.
// Against a fake host, as sidebar.closeGroup.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TabAction } from "./core/tabs";

const store = new Map<string, unknown>();
const handlers = new Map<string, (i: unknown) => Promise<unknown>>();
const commandListeners = new Set<(c: { name: string; args?: unknown }) => void>();
const toast = vi.fn();
const toastError = vi.fn();
const openView = vi.fn();
const kvSet = vi.fn(async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); });
const wv = {
  create: vi.fn(async () => ({ id: "wv1" })), navigate: vi.fn(async () => ({})), setBounds: vi.fn(async () => ({})), show: vi.fn(async () => ({})), hide: vi.fn(async () => ({})),
  close: vi.fn(async () => ({})), zoom: vi.fn(async () => ({})), eval: vi.fn(async (_id: string, code: string) => (code.includes("scrollX") ? [0, 480] : {})), capture: vi.fn(), onEvent: vi.fn(() => () => {}),
};
vi.mock("./webview", () => ({ wv }));
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => ({ x: 250, y: 50, w: 900, h: 700 }), refreshRect: async () => ({ x: 250, y: 50, w: 900, h: 700 }),
  hostRole: async () => "server", viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}), ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    handle: (a: string, f: (i: unknown) => Promise<unknown>) => handlers.set(a, f),
    on: (ev: string, fn: (c: { name: string; args?: unknown }) => void) => {
      if (ev !== "command") return () => {};
      commandListeners.add(fn);
      return () => { commandListeners.delete(fn); };
    },
    kv: { get: async (k: string) => store.get(k), set: kvSet, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast, toastError, openView, focus: vi.fn() },
    request: vi.fn(async () => [{ id: "dev.mini.canvas", enabled: true }]),
    cap: vi.fn(async () => ({})),
  },
}));

const S = await import("./state");
const P = await import("./pages");
const B = await import("./sidebar");
const TA = await import("./tabActions");
const L = await import("./live");

const DAY = 86_400_000;
const open = (id: string, extra: Record<string, unknown> = {}) => S.dispatch({ type: "open", id, url: `https://${id}.example/`, title: `Title ${id}`, now: Date.now(), ...extra } as TabAction);
/** A tab last used `days` ago, opened behind the one in front. */
const idle = (id: string, days = 10, extra: Record<string, unknown> = {}) => open(id, { now: Date.now() - days * DAY, activate: false, ...extra });
/** Put the tabs in one group, the first one starting it. */
const group = async (gid: string, name: string, ids: string[], color = "#123456") => {
  await S.dispatch({ type: "createGroup", id: gid, name, tabId: ids[0] ?? "", color });
  for (const id of ids.slice(1)) await S.dispatch({ type: "setGroup", id, group: gid });
};
/** Open `n` tabs named `<prefix>0`... in a group `gid`. */
const many = async (prefix: string, n: number, gid: string, name = "Trip") => {
  const ids = Array.from({ length: n }, (_, i) => `${prefix}${i}`);
  for (const [i, id] of ids.entries()) await idle(id, 30 - i);
  await group(gid, name, ids);
  return ids;
};
const cmd = (name: string, args: unknown) => {
  const handler = handlers.get(name);
  if (!handler) throw new Error(`No handler for ${name}`);
  return handler(args);
};
const press = (action: string) => { for (const fn of [...commandListeners]) fn({ name: "toast.action", args: { action } }); };
const openIds = () => S.tabs.value.tabs.map((t) => t.id).sort();
const said = () => toast.mock.calls.map((c) => String(c[0]));

beforeEach(async () => {
  // Drain the last test's "Bring back" (the sidebar keeps it between tests), so no test starts with a batch to bring back.
  press("Bring back"); await new Promise((r) => setTimeout(r, 10));
  store.clear(); handlers.clear(); commandListeners.clear(); toast.mockClear(); toastError.mockClear(); openView.mockClear(); kvSet.mockClear();
  for (const id of Object.keys(P.pages.value)) await P.closePage(id);
  wv.close.mockClear();
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  P.audible.value = new Set(); P.owners.value = {}; L.prompts.value = [];
  await TA.loadClosed();
  B.resetPublished();
  B.registerSidebarCommands();
  await open("front");
});

const ungroup = (id: string) => cmd("sidebar.action", { id, action: "ungroup" });

describe("Ungroup", () => {
  it("takes the group apart by id and keeps every tab open, with one toast naming the group", async () => {
    await many("t", 3, "g1", "Trip");
    await many("u", 2, "g2", "Other");
    await ungroup("t1");
    expect(S.tabs.value.groups.map((g) => g.id)).toEqual(["g2"]);
    expect(S.tabs.value.tabs.filter((t) => t.id.startsWith("t")).every((t) => !t.group)).toBe(true);
    expect(S.tabs.value.tabs.filter((t) => t.id.startsWith("u")).every((t) => t.group === "g2")).toBe(true);
    expect(openIds()).toEqual(["front", "t0", "t1", "t2", "u0", "u1"]);
    expect(said().filter((w) => w.startsWith("Ungrouped"))).toEqual(["Ungrouped “Trip” (3 tabs)."]);
    expect(wv.close).not.toHaveBeenCalled();
  });

  it("uses the plain fallback name for a group with no name, and counts a single tab as one tab", async () => {
    await many("t", 1, "g1", "");
    await ungroup("t0");
    expect(said().filter((w) => w.startsWith("Ungrouped"))).toEqual(["Ungrouped “Group” (1 tab)."]);
  });

  it("is a row on a grouped tab and not on a loose one", async () => {
    await many("t", 2, "g1");
    const has = (id: string) => (B.currentEntries().find((e) => e.id === id)?.actions ?? []).some((a) => a.id === "ungroup");
    expect(has("t0")).toBe(true);
    expect(has("front")).toBe(false);
  });

  it("is refused while an agent controls a tab of the group, and nothing changes", async () => {
    await many("t", 2, "g1");
    await idle("bot", 5, { agent: true });
    await S.dispatch({ type: "setGroup", id: "bot", group: "g1" });
    await expect(ungroup("t0")).rejects.toThrow(/agent is working/i);
    expect(S.tabs.value.groups.map((g) => g.id)).toEqual(["g1"]);
    expect(said().some((w) => w.startsWith("Ungrouped"))).toBe(false);
  });
});

describe("Put on a board", () => {
  const board = (id: string) => cmd("sidebar.action", { id, action: "board:group" });

  it("opens Canvas with a note for each page of the group, and never its private tab", async () => {
    await many("t", 2, "g1", "Trip");
    await idle("hidden", 3, { private: true });
    await S.dispatch({ type: "setGroup", id: "hidden", group: "g1" });
    await board("t0");
    expect(openView).toHaveBeenCalledTimes(1);
    const o = openView.mock.calls[0]?.[0];
    expect(o).toMatchObject({ app: "dev.mini.canvas", view: "main", params: { handoff: { from: "browser", title: "Trip", groups: [{ title: "Trip" }] } } });
    expect(o.params.handoff.groups[0].items.map((i: { text: string }) => i.text)).toEqual(["Title t0\nt0.example", "Title t1\nt1.example"]);
    expect(JSON.stringify(o)).not.toContain("hidden");
  });

  it("is refused from a private tab, a loose tab and a tab an agent drives", async () => {
    await many("t", 2, "g1");
    await idle("hidden", 3, { private: true });
    await idle("bot", 3, { agent: true });
    await expect(board("front")).rejects.toThrow(/isn't in a group/);
    await expect(board("hidden")).rejects.toThrow(/Private tabs/);
    await expect(board("bot")).rejects.toThrow(/Agent tabs/);
    expect(openView).not.toHaveBeenCalled();
  });

  it("is offered on a group with two pages, and on no loose tab", async () => {
    await many("t", 2, "g1");
    const has = (id: string) => (B.currentEntries().find((e) => e.id === id)?.actions ?? []).some((a) => a.id === "board:group");
    expect([has("t0"), has("front")]).toEqual([true, false]);
  });
});
