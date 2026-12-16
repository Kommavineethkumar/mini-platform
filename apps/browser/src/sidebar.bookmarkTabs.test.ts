// Bookmark this group / Bookmark all tabs, the tab-menu rows: what one press saves (the live tabs, in one write, into one new folder),
// the one toast and the "Remove folder" that takes it back. Against a fake host, as sidebar.closeGroup.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TabAction } from "./core/tabs";

const store = new Map<string, unknown>();
const handlers = new Map<string, (i: unknown) => Promise<unknown>>();
const commandListeners = new Set<(c: { name: string; args?: unknown }) => void>();
const toast = vi.fn();
const toastError = vi.fn();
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
    ui: { toast, toastError, openView: vi.fn(), focus: vi.fn() },
    cap: vi.fn(async () => ({})),
  },
}));

const S = await import("./state");
const P = await import("./pages");
const B = await import("./sidebar");
const { KV } = await import("./core/types");

const open = (id: string, extra: Record<string, unknown> = {}) => S.dispatch({ type: "open", id, url: `https://${id}.example/`, title: `Title ${id}`, now: Date.now(), ...extra } as TabAction);
const group = async (gid: string, name: string, ids: string[]) => {
  await S.dispatch({ type: "createGroup", id: gid, name, tabId: ids[0] ?? "", color: "#123456" });
  for (const id of ids.slice(1)) await S.dispatch({ type: "setGroup", id, group: gid });
};
const cmd = (name: string, args: unknown) => {
  const handler = handlers.get(name);
  if (!handler) throw new Error(`No handler for ${name}`);
  return handler(args);
};
const press = (action: string) => { for (const fn of [...commandListeners]) fn({ name: "toast.action", args: { action } }); };
const settle = () => new Promise((r) => setTimeout(r, 20));
type Saved = { folders: Array<{ id: string; name: string }>; items: Array<{ id: string; url: string; title: string; folder: string | null }> };
const saved = () => store.get(KV.bookmarks) as Saved | undefined;
const bookmarkWrites = () => kvSet.mock.calls.filter((c) => c[0] === KV.bookmarks).length;
const said = () => toast.mock.calls.map((c) => String(c[0]));

beforeEach(async () => {
  press("Remove folder"); await settle();
  store.clear(); handlers.clear(); commandListeners.clear(); toast.mockClear(); toastError.mockClear(); kvSet.mockClear();
  for (const id of Object.keys(P.pages.value)) await P.closePage(id);
  S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  B.resetPublished();
  B.registerSidebarCommands();
  await open("front");
});

describe("Bookmark all tabs", () => {
  it("saves every shareable tab into one new folder with one write, and says so once", async () => {
    await open("a"); await open("b", { private: true });
    await cmd("sidebar.action", { id: "a", action: "bookmarkTabs:window" });
    const s = saved();
    expect(s?.items.map((b) => b.url)).toEqual(["https://front.example/", "https://a.example/"]);
    expect(s?.folders).toHaveLength(1);
    expect(s?.folders[0]?.name).toMatch(/^Open tabs, \d{1,2} [A-Z][a-z]{2} \d{4}$/);
    expect(s?.items.every((b) => b.folder === s.folders[0]?.id)).toBe(true);
    expect(bookmarkWrites()).toBe(1);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0]?.[1]).toBe("Remove folder");
    expect(said()[0]).toMatch(/^Saved 2 pages to “Open tabs, /);
  });

  it("leaves a page that is already bookmarked where it is and says how many", async () => {
    store.set(KV.bookmarks, { folders: [], items: [{ id: "old", url: "https://a.example/", title: "A", folder: null, addedAt: 1 }] });
    await open("a");
    await cmd("sidebar.action", { id: "a", action: "bookmarkTabs:window" });
    expect(saved()?.items.find((b) => b.id === "old")?.folder).toBeNull();
    expect(saved()?.items).toHaveLength(2);
    expect(said()[0]).toContain("1 was already bookmarked");
  });

  it("makes no folder and no write when every page is already saved", async () => {
    store.set(KV.bookmarks, { folders: [], items: ["front", "a"].map((id) => ({ id, url: `https://${id}.example/`, title: id, folder: null, addedAt: 1 })) });
    await open("a");
    await cmd("sidebar.action", { id: "a", action: "bookmarkTabs:window" });
    expect(saved()?.folders).toEqual([]);
    expect(bookmarkWrites()).toBe(0);
    expect(said()).toEqual(["Those pages are already bookmarked."]);
    expect(toast.mock.calls[0]?.[1]).toBeUndefined();
  });

  it("tells the person when the save fails, and saves nothing", async () => {
    await open("a");
    kvSet.mockRejectedValueOnce(new Error("disk"));
    await cmd("sidebar.action", { id: "a", action: "bookmarkTabs:window" });
    expect(toastError).toHaveBeenCalledWith("Couldn't save the bookmarks. Nothing was saved.");
    expect(toast).not.toHaveBeenCalled();
  });

  it("ignores a second press while the first is still saving", async () => {
    await open("a");
    await Promise.all([cmd("sidebar.action", { id: "a", action: "bookmarkTabs:window" }), cmd("sidebar.action", { id: "a", action: "bookmarkTabs:window" })]);
    expect(saved()?.folders).toHaveLength(1);
    expect(toast).toHaveBeenCalledTimes(1);
  });
});

describe("Bookmark this group", () => {
  it("saves only the group's pages, into a folder with the group's name", async () => {
    await open("a"); await open("b"); await open("c");
    await group("g1", "Trip", ["a", "b"]);
    await cmd("sidebar.action", { id: "a", action: "bookmarkTabs:group" });
    expect(saved()?.items.map((b) => b.url)).toEqual(["https://a.example/", "https://b.example/"]);
    expect(saved()?.folders.map((f) => f.name)).toEqual(["Trip"]);
    expect(said()[0]).toBe("Saved 2 pages to “Trip”.");
  });

  it("numbers the folder when its name is taken", async () => {
    store.set(KV.bookmarks, { folders: [{ id: "f0", name: "trip" }], items: [] });
    await open("a"); await open("b");
    await group("g1", "Trip", ["a", "b"]);
    await cmd("sidebar.action", { id: "a", action: "bookmarkTabs:group" });
    expect(saved()?.folders.map((f) => f.name)).toEqual(["trip", "Trip (2)"]);
  });

  it("uses the tabs as they are now, not as the menu was drawn", async () => {
    await open("a"); await open("b"); await open("c");
    await group("g1", "Trip", ["a", "b"]);
    await S.dispatch({ type: "setGroup", id: "c", group: "g1" });
    await S.dispatch({ type: "close", id: "b" });
    await cmd("sidebar.action", { id: "a", action: "bookmarkTabs:group" });
    expect(saved()?.items.map((b) => b.url)).toEqual(["https://a.example/", "https://c.example/"]);
  });
});

describe("Remove folder", () => {
  it("takes back the pages and the folder, once", async () => {
    await open("a");
    await cmd("sidebar.action", { id: "a", action: "bookmarkTabs:window" });
    press("Remove folder"); await settle();
    expect(saved()).toEqual({ folders: [], items: [] });
    expect(said().at(-1)).toBe("Removed the folder.");
    toast.mockClear();
    press("Remove folder"); await settle();
    expect(toast).not.toHaveBeenCalled();
  });

  it("keeps the folder when a page was put in it afterwards", async () => {
    await open("a");
    await cmd("sidebar.action", { id: "a", action: "bookmarkTabs:window" });
    const s = saved() as Saved;
    store.set(KV.bookmarks, { ...s, items: [...s.items, { id: "late", url: "https://late.example/", title: "Late", folder: s.folders[0]?.id ?? null, addedAt: 9 }] });
    press("Remove folder"); await settle();
    expect(saved()?.folders).toHaveLength(1);
    expect(saved()?.items.map((b) => b.id)).toEqual(["late"]);
  });

  it("does not answer Bring back or Undo", async () => {
    await open("a");
    await cmd("sidebar.action", { id: "a", action: "bookmarkTabs:window" });
    press("Bring back"); press("Undo"); await settle();
    expect(saved()?.items).toHaveLength(2);
  });
});
