// Pins as places from the page's menu, the press and its Undo (pagePlaceRun.ts): a press runs the tab menu's own step, the
// toast says what it did with Undo, and Undo puts it back only while Gravity is on and the tab is as the press left it.
// The real tab list rules and the real planner; the page read and the shell are stand-ins.
import { describe, expect, it, vi } from "vitest";
import type { Spot } from "./core/place";
import { planAction } from "./core/sidebar";
import { emptyTabs, tabsReducer, type TabAction } from "./core/tabs";
import type { TabsState } from "./core/types";
import { createPagePlace, PAGE_PLACE_UNDO, watchPagePlaceUndo } from "./pagePlaceRun";

const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

const SPOT: Spot = { x: 0, y: 900, sel: "Every line must end with a newline", at: 0 };

function setup(opts: { on?: boolean; read?: boolean; refresh?: () => Promise<unknown> } = {}) {
  let s: TabsState = [
    { type: "open", id: "x", url: "https://news.example/", title: "News", now: 1 },
    { type: "open", id: "a", url: "https://docs.example/bulk", title: "Bulk API", now: 1 },
    { type: "open", id: "y", url: "https://mail.example/", title: "Mail", now: 1 },
  ].reduce((st, a) => tabsReducer(st, a as TabAction), emptyTabs());
  let now = 10_000;
  let on = opts.on ?? true;
  const toasts: [string, string | undefined][] = [];
  const errors: string[] = [];
  const dispatch = async (...a: TabAction[]) => { s = a.reduce(tabsReducer, s); };
  const keepSpot = vi.fn(async (id: string) => {
    if (opts.read === false) return false;
    await dispatch({ type: "placeSpot", id, spot: { ...SPOT, at: now } });
    return true;
  });
  const act = vi.fn(async (id: string, action: string) => {
    const t = must(s.tabs.find((x) => x.id === id), `tab ${id}`);
    const plan = planAction(s, t, action, { now, uid: (p) => `${p}_1` });
    await dispatch(...plan.actions);
    for (const e of plan.effects) if (e.kind === "spot") await keepSpot(id);
  });
  const publish = vi.fn();
  const pp = createPagePlace({
    tabs: () => s, refresh: opts.refresh ?? (async () => {}), act, keepSpot, dispatch, publish,
    toast: (text, action) => { toasts.push([text, action]); }, toastError: (t) => { errors.push(t); },
    now: () => now, on: () => on,
  });
  return { pp, toasts, errors, act, keepSpot, publish, state: () => s, tab: (id = "a") => must(s.tabs.find((t) => t.id === id), `tab ${id}`), tick: (ms: number) => { now += ms; }, off: () => { on = false; }, set: (n: TabsState) => { s = n; } };
}

describe("pressing Pin this place on the page", () => {
  it("pins the tab with where the person is, says so with Undo, and Undo puts it back where it was", async () => {
    const t = setup();
    await t.pp.press("a", "pin");
    expect(t.tab()).toMatchObject({ pinned: true, home: { url: "https://docs.example/bulk", spot: { sel: SPOT.sel } } });
    expect(t.toasts).toEqual([["Pinned this place on Bulk API. Mini will bring you back to this passage.", PAGE_PLACE_UNDO]]);
    t.tick(3000);
    expect(await t.pp.undo()).toBe(true);
    expect(t.state().tabs.map((x) => x.id)).toEqual(["x", "a", "y"]);
    expect(t.tab()).toMatchObject({ pinned: false });
    expect(t.tab().home).toBeUndefined();
    expect(t.toasts.at(-1)).toEqual(["Unpinned it, back where it was.", undefined]);
    expect(t.publish).toHaveBeenCalled();
  });

  it("Undo sends nothing once Gravity is off, after the time, or a second time", async () => {
    const t = setup();
    await t.pp.press("a", "pin");
    t.off();
    expect(await t.pp.undo()).toBe(false);
    expect(t.tab().pinned).toBe(true);
    const late = setup();
    await late.pp.press("a", "pin");
    late.tick(10_001);
    expect(await late.pp.undo()).toBe(false);
    expect(late.tab().pinned).toBe(true);
    expect(late.toasts.at(-1)).toEqual(["That changed since, so it stays as it is.", undefined]);
    expect(await late.pp.undo()).toBe(false);
  });

  it("does not pin after Gravity is turned off while refreshing tabs", async () => {
    let finish!: () => void;
    const read = new Promise<void>((resolve) => { finish = resolve; });
    const t = setup({ refresh: () => read });
    const press = t.pp.press("a", "pin");
    t.off();
    finish();
    await press;
    expect(t.act).not.toHaveBeenCalled();
    expect(t.tab().pinned).toBe(false);
    expect(t.toasts).toEqual([]);
  });

  it("does not pin a new page after the original menu action waits for refreshed tabs", async () => {
    let finish: () => void = () => {};
    const read = new Promise<void>(resolve => { finish = resolve; });
    const t = setup({ refresh: () => read });
    const press = t.pp.press("a", "pin", { x: 120, y: 240 });
    t.set(tabsReducer(t.state(), { type: "update", id: "a", patch: { url: "https://docs.example/new-page" } }));
    finish();
    await press;
    expect(t.act).not.toHaveBeenCalled();
    expect(t.keepSpot).not.toHaveBeenCalled();
    expect(t.tab().pinned).toBe(false);
    expect(t.errors).toEqual(["This tab changed since, so nothing was done."]);
  });

  it("does not undo after Gravity is turned off while refreshing tabs", async () => {
    let finish!: () => void;
    const read = new Promise<void>((resolve) => { finish = resolve; });
    const refresh = vi.fn<() => Promise<void>>().mockResolvedValueOnce(undefined).mockReturnValue(read);
    const t = setup({ refresh });
    await t.pp.press("a", "pin");
    const undo = t.pp.undo();
    expect(refresh).toHaveBeenCalledTimes(2);
    t.off();
    finish();
    expect(await undo).toBe(false);
    expect(t.tab().pinned).toBe(true);
    expect(t.toasts).toHaveLength(1);
  });

  it("does nothing with the lab off, or for a step the tab no longer offers", async () => {
    const off = setup({ on: false });
    await off.pp.press("a", "pin");
    expect(off.act).not.toHaveBeenCalled();
    const t = setup();
    await t.pp.press("a", "spot"); // not pinned: there is no spot to move
    expect(t.act).not.toHaveBeenCalled();
    expect(t.keepSpot).not.toHaveBeenCalled();
    expect(t.errors).toEqual(["This tab changed since, so nothing was done."]);
  });
});

describe("moving the spot from the page", () => {
  it("keeps the new spot quietly, says so with Undo, and Undo puts the old one back", async () => {
    const t = setup();
    await t.pp.press("a", "pin");
    const first = must(t.tab().home?.spot, "spot");
    t.tick(5000);
    await t.pp.press("a", "spot");
    expect(must(t.tab().home?.spot, "spot").at).toBe(15_000);
    expect(t.toasts.at(-1)).toEqual(["Moved your spot on Bulk API. Mini will bring you back to this passage.", PAGE_PLACE_UNDO]);
    expect(await t.pp.undo()).toBe(true);
    expect(must(t.tab().home, "home").spot).toEqual(first);
    expect(t.toasts.at(-1)).toEqual(["Put your earlier spot back.", undefined]);
  });

  it("a page that can't be read says so and changes nothing", async () => {
    const t = setup({ read: false });
    await t.pp.press("a", "pin");
    t.set(t.state()); // pinned, with no spot
    await t.pp.press("a", "spot");
    expect(t.errors).toEqual(["Couldn't read this page's spot. Try again once it has loaded."]);
    expect(must(t.tab().home, "home").spot).toBeUndefined();
  });
});

describe("the toast's Undo comes back as the shell's toast.action", () => {
  it("listens only for its own label", () => {
    const fns: ((c: { name: string; args?: unknown }) => void)[] = [];
    const off = watchPagePlaceUndo({ on: (_ev, fn) => { fns.push(fn); return () => {}; } });
    expect(typeof off).toBe("function");
    expect(() => must(fns[0], "listener")({ name: "toast.action", args: { action: "Open" } })).not.toThrow();
    expect(() => must(fns[0], "listener")({ name: "labs.gravity", args: { on: true } })).not.toThrow();
  });
});

describe("the shell's word on Gravity", () => {
  it("turns the page's place steps on and off", async () => {
    const { gravityOn, watchGravity, GRAVITY_COMMAND } = await import("./gravity");
    let fn: ((c: { name: string; args?: unknown }) => void) | undefined;
    watchGravity({ on: (_ev, f) => { fn = f; return () => {}; } });
    must(fn, "gravity listener")({ name: GRAVITY_COMMAND, args: { on: true } });
    expect(gravityOn.value).toBe(true);
    must(fn, "gravity listener")({ name: "labs.premended", args: { on: false } });
    expect(gravityOn.value).toBe(true);
    must(fn, "gravity listener")({ name: GRAVITY_COMMAND, args: { on: "yes" } });
    expect(gravityOn.value).toBe(false);
  });
});
