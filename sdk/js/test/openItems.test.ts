// Open items (src/openItems.ts): one sidebar row per thing open in an app, each in a view of its own.
import { describe, expect, it, vi } from "vitest";
import type { SidebarEntry } from "@mini/types";
import { openItemId, openItems, setRest, surplus, type OpenItemsOptions } from "../src/openItems";

type Asked = { id: string; action?: string };
/** The host's rows, shared by the views of one app, and each view's way to be asked. */
function bar(rows: SidebarEntry[] = []) {
  const store = new Map(rows.map((r) => [r.id, r]));
  const view = () => {
    const on = new Map<string, (a: Asked) => unknown>();
    return {
      ask: (c: string, id = "", action?: string) => on.get(c)?.({ id, action }),
      sidebar: {
        async upsert(list: SidebarEntry[]) {
          for (const e of list) { const { ownerInstance, ...rest } = e; store.set(e.id, ownerInstance ? e : rest as SidebarEntry); }
          return store.size;
        },
        async remove(ids: string[]) { for (const id of ids) store.delete(id); return store.size; },
        async list() { return [...store.values()]; },
        on(c: string, fn: (a: Asked) => unknown) { on.set(c, fn); return () => { on.delete(c); }; },
      },
    };
  };
  return { store, view, ids: () => [...store.keys()] };
}

let clock = 0;
const opts = (over: Partial<OpenItemsOptions> = {}): OpenItemsOptions => ({ prefix: "pdf:", open: () => true, params: (path) => ({ path }), close: () => true, ...over });
const make = (b: ReturnType<typeof bar>, instance: string, over: Partial<OpenItemsOptions> = {}) => {
  const v = b.view();
  return { ...v, items: openItems({ sidebar: v.sidebar as never, instance, now: () => ++clock, settleMs: 0 }, opts(over)) };
};

describe("open items", () => {
  it("has a row for what a view shows, owned by that view", async () => {
    const b = bar(), a = make(b, "v1");
    a.items.show({ key: "a.pdf", title: "A", subtitle: "docs", busy: true });
    await a.items.settled();
    expect(b.store.get("pdf:a.pdf")).toMatchObject({ kind: "item", title: "A", subtitle: "docs", ownerInstance: "v1", actions: [{ id: "close", label: "Close" }], state: { active: true, loading: true } });
  });

  it("keeps the item shown before, with no view of its own", async () => {
    const b = bar(), a = make(b, "v1");
    a.items.show({ key: "a.pdf", title: "A" });
    a.items.show({ key: "b.pdf", title: "B" });
    await a.items.settled();
    expect(b.ids()).toEqual(["pdf:a.pdf", "pdf:b.pdf"]);
    expect(b.store.get("pdf:a.pdf")?.ownerInstance).toBeUndefined();
    expect(b.store.get("pdf:a.pdf")?.state?.active).toBeUndefined();
  });

  it("renames its row when the place goes on under another name, and keeps when it was opened", async () => {
    const b = bar(), a = make(b, "v1");
    a.items.show({ key: "docs", title: "docs" });
    await a.items.settled();
    const at = b.store.get("pdf:docs")?.openedAt;
    a.items.show({ key: "docs/old", title: "old" }, { instead: true });
    await a.items.settled();
    expect(b.ids()).toEqual(["pdf:docs/old"]);
    expect(b.store.get("pdf:docs/old")?.openedAt).toBe(at);
  });

  it("answers a press on another item with a view of its own, and leaves this one as it is", async () => {
    const b = bar(), open = vi.fn(), a = make(b, "v1", { open });
    a.items.show({ key: "a.pdf", title: "A" });
    expect(await a.ask("activate", "pdf:b.pdf")).toEqual({ another: { path: "b.pdf" } });
    expect(await a.ask("activate", "pdf:a.pdf")).toEqual({ opened: true });
    expect(open).not.toHaveBeenCalled();
    expect(await a.ask("activate", "task:1")).toBeUndefined();
  });

  it("shows it here when nothing is open here, and drops a row whose item is gone", async () => {
    const b = bar([{ id: "pdf:a.pdf", kind: "item", title: "A" }, { id: "pdf:gone.pdf", kind: "item", title: "Gone" }]);
    const open = vi.fn((key: string) => key !== "gone.pdf"), a = make(b, "v1", { open });
    expect(await a.ask("activate", "pdf:a.pdf")).toEqual({ opened: true });
    expect(await a.ask("activate", "pdf:gone.pdf")).toEqual({ opened: false });
    await a.items.settled();
    expect(b.ids()).toEqual(["pdf:a.pdf"]);
  });

  it("closes the item it shows, unless the app says no", async () => {
    let may = false;
    const b = bar(), a = make(b, "v1", { close: () => may });
    a.items.show({ key: "a.pdf", title: "A" });
    await a.items.settled();
    expect(await a.ask("close", "pdf:a.pdf")).toEqual({ closed: false });
    await a.items.settled();
    expect(b.ids()).toEqual(["pdf:a.pdf"]);
    may = true;
    expect(await a.ask("close", "pdf:a.pdf")).toEqual({ closed: true });
    await a.items.settled();
    expect(b.ids()).toEqual([]);
    expect(a.items.shown()).toBeNull();
  });

  it("closes from an older shell's menu too, and leaves other rows' actions to the app", async () => {
    const b = bar(), a = make(b, "v1");
    a.items.show({ key: "a.pdf", title: "A" });
    await a.items.settled();
    expect(await a.ask("action", "pin:1", "close")).toBeUndefined();
    expect(await a.ask("action", "pdf:a.pdf", "other")).toBeUndefined();
    expect(await a.ask("action", "pdf:a.pdf", "close")).toEqual({ closed: true });
    await a.items.settled();
    expect(b.ids()).toEqual([]);
  });

  it("does not take the row from another view that shows the same item", async () => {
    const b = bar(), one = make(b, "v1"), two = make(b, "v2");
    one.items.show({ key: "a.pdf", title: "A" });
    await one.items.settled();
    two.items.show({ key: "a.pdf", title: "A" });
    await two.items.settled();
    one.items.show({ key: "b.pdf", title: "B" });
    await one.items.settled();
    expect(b.store.get("pdf:a.pdf")?.ownerInstance).toBe("v2");
  });

  it("does not take that row away either when its own place goes on under another name", async () => {
    const b = bar(), one = make(b, "v1"), two = make(b, "v2");
    one.items.show({ key: "docs", title: "docs" });
    await one.items.settled();
    two.items.show({ key: "docs", title: "docs" });
    await two.items.settled();
    one.items.show({ key: "src", title: "src" }, { instead: true });
    await one.items.settled();
    expect(b.ids()).toEqual(["pdf:docs", "pdf:src"]);
  });

  it("is taken while something with no row holds the view", async () => {
    const b = bar(), create = vi.fn(), a = make(b, "v1", { held: () => true, create });
    expect(await a.ask("activate", "pdf:b.pdf")).toEqual({ another: { path: "b.pdf" } });
    expect(await a.ask("create")).toEqual({ another: {} });
  });

  it("says nothing when it leaves", async () => {
    const b = bar(), a = make(b, "v1");
    a.items.show({ key: "a.pdf", title: "A" });
    a.items.leave();
    await a.items.settled();
    expect(b.ids()).toEqual([]);
    expect(a.items.shown()).toBeNull();
  });

  it("opens a new one here when nothing is open, else in a view of its own", async () => {
    const create = vi.fn(), b = bar(), a = make(b, "v1", { create, createParams: { fresh: true } });
    expect(await a.ask("create")).toEqual({ ok: true });
    expect(create).toHaveBeenCalledTimes(1);
    a.items.show({ key: "a.pdf", title: "A" });
    expect(await a.ask("create")).toEqual({ another: { fresh: true } });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("keeps at most `max` rows, never letting go of this one or one at work", async () => {
    const row = (id: string, lastActiveAt: number, loading = false): SidebarEntry => ({ id, kind: "item", title: id, lastActiveAt, state: { loading } });
    expect(surplus([row("pdf:1", 1, true), row("pdf:2", 2), row("pdf:3", 3), row("x", 0)], "pdf:", "pdf:2", 2)).toEqual(["pdf:3"]);
    const b = bar(), a = make(b, "v1", { max: 2 });
    for (const k of ["a", "b", "c"]) { a.items.show({ key: k, title: k }); await a.items.settled(); }
    expect(b.ids()).toEqual(["pdf:b", "pdf:c"]);
  });

  it("has no row for a key the host would refuse", () => {
    expect(openItemId("pdf:", "a.pdf")).toBe("pdf:a.pdf");
    expect(openItemId("pdf:", "x".repeat(300))).toBeNull();
    expect(openItemId("pdf:", "")).toBeNull();
    expect(openItemId("pdf:", "a\nb")).toBeNull();
  });

  it("lets the app publish its other rows without touching these", async () => {
    const b = bar([{ id: "pdf:a", kind: "item", title: "A" }, { id: "pin1", kind: "item", title: "One" }, { id: "pin2", kind: "item", title: "Two" }]);
    await setRest(b.view().sidebar, "pdf:", [{ id: "pin2", kind: "item", title: "Two again" }]);
    expect(b.ids()).toEqual(["pdf:a", "pin2"]);
    expect(b.store.get("pin2")?.title).toBe("Two again");
  });
});
