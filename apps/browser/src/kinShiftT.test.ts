// Kin (labs.kin): Shift+Cmd+T brings the last closed tab back. With Kin on (the shell's word, kinWord.ts) it comes back with its
// own id and where it was opened from, so it is on its thread again; off, with a new id and no opener, exactly as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const kv = vi.hoisted(() => new Map<string, unknown>());
const s = vi.hoisted(() => ({ tabs: [] as Array<Record<string, unknown>>, groups: [] as Array<Record<string, unknown>>, dispatch: [] as unknown[], scroll: [] as unknown[] }));
vi.mock("./mini", () => ({ mini: { kv: { get: async (k: string) => kv.get(k) ?? null, set: async (k: string, v: unknown) => { kv.set(k, v); } }, ui: { toast: () => {}, toastError: () => {} } }, openBrowserView: () => {}, viewInstance: () => "b" }));
vi.mock("./pages", () => ({ closePage: async () => {}, hidePageNow: () => {}, navigate: async () => {}, restoreScrollOnLoad: (id: string, at: unknown) => { s.scroll.push([id, at]); }, scrollOf: async () => undefined, sleepTab: async () => {} }));
vi.mock("./shell", () => ({ occlude: () => () => {} }));
vi.mock("./profileState", () => ({ newTabIdentity: { value: null } }));
vi.mock("./clipboard", () => ({ copyText: async () => true }));
vi.mock("./state", () => ({
  tabs: { get value() { return { tabs: s.tabs, groups: s.groups, activeId: "t_front", rev: 0 }; } },
  uid: (p: string) => `${p}_new`,
  homeUrl: () => "mini://newtab",
  dispatch: async (...actions: Array<Record<string, unknown>>) => {
    s.dispatch.push(...actions);
    for (const a of actions) if (a.type === "open" && !s.tabs.some((t) => t.id === a.id)) s.tabs.push({ id: a.id, url: a.url, openedAt: a.now });
  },
}));

import { reopenClosedTab } from "./tabActions";
import { KIN_COMMAND, kinOn, watchKin } from "./kinWord";
import { KV } from "./core/types";

const rec = (over: Record<string, unknown> = {}) => ({ url: "https://ring.example/", title: "Ring buffers", closedAt: 1, tabId: "t_ring", parentId: "t_p", openedBy: { appId: "dev.mini.terminal", id: "s_1" }, scroll: { x: 0, y: 300 }, ...over });

beforeEach(() => {
  kv.clear();
  Object.assign(s, { tabs: [{ id: "t_front", url: "https://x/" }], groups: [], dispatch: [], scroll: [] });
});
afterEach(() => { kinOn.value = false; });

describe("Shift+Cmd+T with Kin", () => {
  it("off: a new id and no opener, as before", async () => {
    kv.set(KV.closed, [rec()]);
    const e = await reopenClosedTab();
    expect(e?.url).toBe("https://ring.example/");
    expect(s.dispatch).toEqual([expect.objectContaining({ type: "open", id: "t_new", activate: true })]);
    expect(s.dispatch[0]).not.toHaveProperty("parentId");
    expect(s.dispatch[0]).not.toHaveProperty("openedBy");
    expect(s.scroll).toEqual([["t_new", { x: 0, y: 300 }]]);
  });

  it("on: the same id, its opener and the row it was opened from, in front, and off recently closed", async () => {
    kinOn.value = true;
    kv.set(KV.closed, [rec(), { url: "https://other.example/", title: "Other", closedAt: 0 }]);
    await reopenClosedTab();
    expect(s.dispatch).toEqual([expect.objectContaining({ type: "open", id: "t_ring", activate: true, parentId: "t_p", openedBy: { appId: "dev.mini.terminal", id: "s_1" } })]);
    expect((kv.get(KV.closed) as unknown[]).length).toBe(1);
    expect(s.scroll).toEqual([["t_ring", { x: 0, y: 300 }]]);
  });

  it("on, but a tab with that id is open: a new id, so two tabs never share one", async () => {
    kinOn.value = true;
    s.tabs.push({ id: "t_ring", url: "https://ring.example/" });
    kv.set(KV.closed, [rec()]);
    await reopenClosedTab();
    expect(s.dispatch[0]).toMatchObject({ id: "t_new" });
    expect(s.dispatch[0]).not.toHaveProperty("parentId");
  });

  it("hears the shell's word, and only its own command", () => {
    let fn: ((cmd: { name: string; args?: unknown }) => void) | undefined;
    const off = watchKin({ on: (_ev, f) => { fn = f; return () => {}; } });
    const send = (cmd: { name: string; args?: unknown }) => { if (!fn) throw new Error("watchKin did not listen"); fn(cmd); };
    send({ name: "labs.premended", args: { on: true } });
    expect(kinOn.value).toBe(false);
    send({ name: KIN_COMMAND, args: { on: true } });
    expect(kinOn.value).toBe(true);
    send({ name: KIN_COMMAND, args: { on: "yes" } });
    expect(kinOn.value).toBe(false);
    off();
  });
});
