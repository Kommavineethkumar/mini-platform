// @vitest-environment happy-dom
// A press on an app's row (ui/useSideRows.ts): shown here, or in another view while a build runs here.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SidebarEntry } from "@mini/sdk";
import { Store } from "../src/core/persist";
import { useSideRows, type SideHost, type SideRows } from "../src/ui/useSideRows";

let root: HTMLElement;
let rows: Map<string, SidebarEntry>;
let on: Record<string, (a: never) => unknown>;
let shown = true;
let side: SideHost;
beforeEach(() => {
  vi.useFakeTimers();
  root = document.createElement("div"); document.body.appendChild(root);
  rows = new Map(); on = {}; shown = true;
  side = {
    me: "v1", shown: () => shown,
    api: {
      list: async () => [...rows.values()],
      upsert: async (e) => { for (const r of e) rows.set(r.id, r); return rows.size; },
      remove: async (ids) => { for (const id of ids) rows.delete(id); return rows.size; },
      on: ((name: string, fn: (a: never) => unknown) => { on[name] = fn; return () => { delete on[name]; }; }) as never,
    },
  };
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

function Rows({ store, s }: { store: Store; s: SideRows }) { useSideRows(side, store, s); return null; }
const draw = async (store: Store, s: Partial<SideRows>) => {
  const full: SideRows = { name: "", building: false, asks: false, apps: null, open: vi.fn(), start: vi.fn(), ...s };
  await act(async () => { render(h(Rows, { store, s: full }), root); });
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  return full;
};
async function twoApps() {
  const mem = new Map<string, unknown>();
  const store = new Store({ get: async (k) => mem.get(k), set: async (k, v) => { mem.set(k, v); } });
  const a = (await store.create("Tally")).projectId!, b = (await store.create("Recipes")).projectId!;
  return { store, a, b };
}

describe("an app's row in the sidebar", () => {
  it("opens here when nothing is being built", async () => {
    const { store, a, b } = await twoApps();
    const s = await draw(store, { project: a, name: "Tally" });
    expect([...rows.values()].map((r) => r.title).sort()).toEqual(["Recipes", "Tally"]);
    expect(on.activate?.({ id: `app:${b}` } as never)).toEqual({ ok: true });
    expect(s.open).toHaveBeenCalledWith(b);
    on.create?.({} as never);
    expect(s.start).toHaveBeenCalled();
  });

  it("opens in another view while a build runs here, so the build goes on", async () => {
    const { store, a, b } = await twoApps();
    const s = await draw(store, { project: a, name: "Tally", building: true });
    expect(rows.get(`app:${a}`)).toMatchObject({ state: { loading: true }, subtitle: "Building" });
    expect(on.activate?.({ id: `app:${b}` } as never)).toEqual({ another: { project: b } });
    expect(on.create?.({} as never)).toEqual({ another: { start: true } });
    // Its own row stays here.
    expect(on.activate?.({ id: `app:${a}` } as never)).toEqual({ ok: true });
    expect(s.open).not.toHaveBeenCalled();
    expect(s.start).not.toHaveBeenCalled();
  });

  it("marks a build that ended while nobody looked", async () => {
    const { store, a } = await twoApps();
    await draw(store, { project: a, name: "Tally", building: true });
    shown = false;
    await draw(store, { project: a, name: "Tally", building: false });
    expect(rows.get(`app:${a}`)?.state).toMatchObject({ unread: true });
  });

  it("answers nothing for a row that is not an app", async () => {
    const { store, a } = await twoApps();
    await draw(store, { project: a, name: "Tally" });
    expect(on.activate?.({ id: "note:1" } as never)).toBeUndefined();
  });

  it("pins, unpins and names an app from its row's menu, in the view that is asked", async () => {
    const { store, a, b } = await twoApps();
    let pins: string[] = [];
    const onName = vi.fn();
    const onPin = vi.fn((id: string, on: boolean) => { pins = on ? [...pins, id] : pins.filter((x) => x !== id); });
    const more = () => ({ pins: [...pins], readPins: async () => pins, onPin, onName });
    await draw(store, { project: a, name: "Tally", ...more() });
    const act2 = (id: string, action: string) => on.action?.({ id: `app:${id}`, action } as never);
    expect(act2(b, "pin")).toEqual({ done: true });
    expect(onPin).toHaveBeenCalledWith(b, true);
    await draw(store, { project: a, name: "Tally", ...more() });
    expect(rows.get(`app:${b}`)?.actions?.[0]?.id).toBe("unpin");
    expect(act2(b, "unpin")).toEqual({ done: true });
    expect(pins).toEqual([]);
    expect(act2(b, "name")).toEqual({ done: true });
    expect(onName).toHaveBeenCalledWith(b);
    expect(act2(b, "else")).toBeUndefined();
    expect(on.action?.({ id: "other", action: "pin" } as never)).toBeUndefined();
  });
});
