// The note the open Dashboard keeps for the Browser's new tab page: what it drew, the first few app, custom and Recent activity widgets.
import { signal, type Signal } from "@preact/signals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { START_KEY } from "../src/core/startWidgets";
import { watchStart, type StartSource } from "../src/startPublisher";
import type { Doc, Instance, WidgetData, WidgetDecl } from "../src/core/types";
import type { WState } from "../src/store";

const app = (id: string, over: Partial<Instance> = {}): Instance => ({ id, ref: { t: "app", app: "dev.mini.x", widget: id }, size: "s", ...over });
const metric = (value: number): WidgetData => ({ kind: "metric", value });
const doc = (...items: Instance[]): Doc => ({ v: 1, items, customs: {}, edited: false, seeded: [] });

function fake(items: Instance[], states: Record<string, WState>, decls: Record<string, Partial<WidgetDecl>> = {}) {
  const d = signal<Doc | null>(doc(...items));
  const sigs = new Map<string, Signal<WState>>(Object.entries(states).map(([k, v]) => [k, signal(v)]));
  const source = {
    doc: d,
    docWorkspace: "w1",
    state: (id: string) => {
      let s = sigs.get(id);
      if (!s) { s = signal<WState>({ status: "loading" }); sigs.set(id, s); }
      return s;
    },
    decl: (inst: Instance) => decls[inst.id] as WidgetDecl | undefined,
    titleOf: (inst: Instance) => `Title ${inst.id}`,
    takenText: () => undefined as string | undefined,
  } as unknown as StartSource;
  return { source, d, sigs };
}
const ok = (data: WidgetData, at = Date.now()): WState => ({ status: "ok", data, at });
/** Put a new state on one widget's signal. */
const put = (f: ReturnType<typeof fake>, id: string, v: WState): void => {
  const sig = f.sigs.get(id);
  expect(sig).toBeDefined();
  if (sig) sig.value = v;
};

describe("watchStart", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const setup = (f: ReturnType<typeof fake>, over: { workspace?: () => string; renewMs?: number } = {}) => {
    const set = vi.fn(async () => {});
    const stop = watchStart(f.source, { set }, { workspace: over.workspace ?? (() => "w1"), delayMs: 100, renewMs: over.renewMs ?? 60_000 });
    return { set, stop };
  };

  it("writes the drawn app widgets, in order, once things settle", async () => {
    const f = fake([app("a"), app("b")], { a: ok(metric(1)), b: ok(metric(2)) });
    const { set, stop } = setup(f);
    expect(set).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(150);
    expect(set).toHaveBeenCalledTimes(1);
    const [key, note, ws] = set.mock.calls[0] as unknown as [string, { v: number; widgets: { id: string; title: string }[] }, string];
    expect(key).toBe(START_KEY);
    expect(ws).toBe("w1");
    expect(note.v).toBe(1);
    expect(note.widgets.map((w) => [w.id, w.title])).toEqual([["a", "Title a"], ["b", "Title b"]]);
    stop();
  });

  it("leaves out the Dashboard's own views, pinned actions, loading, failed, paused and secret widgets", async () => {
    const builtin: Instance = { id: "g", ref: { t: "builtin", id: "greeting" }, size: "m" };
    const tile: Instance = { id: "t", ref: { t: "action", action: "x.y.v1", label: "Do it" } as never, size: "s" };
    const f = fake(
      [builtin, tile, app("load"), app("fail"), app("pause"), app("secret"), app("fine")],
      {
        load: { status: "loading" },
        fail: { status: "error", error: "no", data: metric(9) },
        pause: { ...ok(metric(3)), host: { status: "paused" } },
        secret: ok(metric(4)),
        fine: ok(metric(5)),
      },
      { secret: { privacy: "secret" } },
    );
    const { set } = setup(f);
    await vi.advanceTimersByTimeAsync(150);
    const note = (set.mock.calls[0] as unknown as [string, { widgets: { id: string }[] }])[1];
    expect(note.widgets.map((w) => w.id)).toEqual(["fine"]);
  });

  const activity = (over: Partial<Instance> = {}): Instance => ({ id: "act", ref: { t: "builtin", id: "activity" }, size: "m", ...over });
  const log = [
    { id: "r1", at: Date.now() - 60_000, appId: "dev.mini.notes", kind: "action", summary: "dev.mini.notes: Made a note", result: "ok", actorKind: "user" },
    { id: "r2", at: Date.now() - 120_000, kind: "action", summary: "Ran a task", result: "ok", actorKind: "agent" },
  ];
  const rows = { log, rows: [{ id: "n1", at: Date.now(), title: "A note only the Dashboard names", what: "Written in Notes", open: { app: "dev.mini.notes" } }] };

  it("gives a row for a default Dashboard: its Recent activity, in its own place among the built-ins", async () => {
    const builtin = (id: string, size: Instance["size"] = "m"): Instance => ({ id, ref: { t: "builtin", id }, size });
    const f = fake(
      [builtin("greeting"), builtin("needs-you", "l"), activity(), builtin("links", "s")],
      { greeting: ok(metric(0)), "needs-you": ok(metric(0)), act: { status: "ok", data: rows, at: Date.now() } as unknown as WState, links: ok(metric(0)) },
    );
    const { set } = setup(f);
    await vi.advanceTimersByTimeAsync(150);
    expect(set).toHaveBeenCalledTimes(1);
    const note = (set.mock.calls[0] as unknown as [string, { widgets: { id: string; title: string; privacy?: string; data: { kind: string; items: { title: string }[] } }[] }])[1];
    expect(note.widgets.map((w) => w.id)).toEqual(["act"]);
    expect(note.widgets[0]).toMatchObject({ title: "Recent activity", privacy: "private" });
    expect(note.widgets[0]?.data.kind).toBe("list");
    expect(note.widgets[0]?.data.items.map((i) => i.title)).toEqual(["Made a note", "Ran a task"]);
    expect(JSON.stringify(note)).not.toContain("only the Dashboard names");
  });

  it("keeps the Dashboard's order: Recent activity first when it is first, app widgets after it", async () => {
    const f = fake([activity(), app("a"), app("b")], { act: { status: "ok", data: rows, at: Date.now() } as unknown as WState, a: ok(metric(1)), b: ok(metric(2)) });
    const { set } = setup(f);
    await vi.advanceTimersByTimeAsync(150);
    const note = (set.mock.calls[0] as unknown as [string, { widgets: { id: string }[] }])[1];
    expect(note.widgets.map((w) => w.id)).toEqual(["act", "a", "b"]);
  });

  it("leaves out Recent activity when it has nothing to say, and when it is still loading it does not blank the note", async () => {
    const f = fake([activity(), app("a")], { act: { status: "ok", data: { log: [], rows: [] }, at: Date.now() } as unknown as WState, a: ok(metric(1)) });
    const { set } = setup(f);
    await vi.advanceTimersByTimeAsync(150);
    const note = (set.mock.calls[0] as unknown as [string, { widgets: { id: string }[] }])[1];
    expect(note.widgets.map((w) => w.id)).toEqual(["a"]);

    const g = fake([activity()], { act: { status: "loading" } });
    const second = setup(g);
    await vi.advanceTimersByTimeAsync(150);
    expect(second.set).not.toHaveBeenCalled();
  });

  it("does not write again when only the activity's own fetch time moves", async () => {
    const f = fake([activity()], { act: { status: "ok", data: rows, at: 1_000 } as unknown as WState });
    const { set } = setup(f);
    await vi.advanceTimersByTimeAsync(150);
    expect(set).toHaveBeenCalledTimes(1);
    put(f, "act", { status: "ok", data: rows, at: 2_000 } as unknown as WState);
    await vi.advanceTimersByTimeAsync(150);
    expect(set).toHaveBeenCalledTimes(1);
  });

  it("carries a widget's own look so the start page draws it the same way", async () => {
    const style = { preset: "glass", mode: "dark" as const, split: true };
    const f = fake([app("a", { style }), app("b")], { a: ok(metric(1)), b: ok(metric(2)) });
    const { set } = setup(f);
    await vi.advanceTimersByTimeAsync(150);
    const note = (set.mock.calls[0] as unknown as [string, { widgets: { id: string; style?: unknown }[] }])[1];
    expect(note.widgets[0]?.style).toEqual(style);
    expect(note.widgets[1]?.style).toBeUndefined();
  });

  it("keeps at most four", async () => {
    const ids = ["a", "b", "c", "d", "e", "f"];
    const f = fake(ids.map((id) => app(id)), Object.fromEntries(ids.map((id) => [id, ok(metric(1))])));
    const { set } = setup(f);
    await vi.advanceTimersByTimeAsync(150);
    expect((set.mock.calls[0] as unknown as [string, { widgets: unknown[] }])[1].widgets).toHaveLength(4);
  });

  it("does not blank the last note while widgets are still arriving", async () => {
    const f = fake([app("a")], { a: { status: "loading" } });
    const { set } = setup(f);
    await vi.advanceTimersByTimeAsync(500);
    expect(set).not.toHaveBeenCalled();
  });

  it("writes an empty note once everything has settled with nothing to show", async () => {
    const f = fake([app("a")], { a: { status: "error", error: "no" } });
    const { set } = setup(f);
    await vi.advanceTimersByTimeAsync(150);
    expect((set.mock.calls[0] as unknown as [string, { widgets: unknown[] }])[1].widgets).toEqual([]);
  });

  it("writes once for a burst of redraws, and not again for the same words", async () => {
    const f = fake([app("a")], { a: ok(metric(1)) });
    const { set } = setup(f);
    put(f, "a", ok(metric(2)));
    put(f, "a", ok(metric(3)));
    await vi.advanceTimersByTimeAsync(150);
    expect(set).toHaveBeenCalledTimes(1);
    put(f, "a", ok(metric(3), Date.now() + 5000)); // fetched again, same numbers
    await vi.advanceTimersByTimeAsync(150);
    expect(set).toHaveBeenCalledTimes(1);
    put(f, "a", ok(metric(4)));
    await vi.advanceTimersByTimeAsync(150);
    expect(set).toHaveBeenCalledTimes(2);
  });

  it("writes the same words again once the note is getting old", async () => {
    const f = fake([app("a")], { a: ok(metric(1)) });
    const { set } = setup(f, { renewMs: 1000 });
    await vi.advanceTimersByTimeAsync(150);
    await vi.advanceTimersByTimeAsync(2000);
    put(f, "a", ok(metric(1), Date.now()));
    await vi.advanceTimersByTimeAsync(150);
    expect(set).toHaveBeenCalledTimes(2);
  });

  it("does not write for a workspace the person has left", async () => {
    let ws = "w1";
    const f = fake([app("a")], { a: ok(metric(1)) });
    const { set } = setup(f, { workspace: () => ws });
    ws = "w2";
    await vi.advanceTimersByTimeAsync(150);
    expect(set).not.toHaveBeenCalled();
  });

  it("never files a doc under a workspace it was not read for (a switch while the Dashboard is hidden)", async () => {
    let ws = "w1";
    const f = fake([app("a")], { a: ok(metric(1)) });
    const { set } = setup(f, { workspace: () => ws });
    await vi.advanceTimersByTimeAsync(150);
    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenLastCalledWith(START_KEY, expect.anything(), "w1");
    ws = "w2"; // the doc on hand is still w1's
    put(f, "a", ok(metric(2)));
    await vi.advanceTimersByTimeAsync(500);
    expect(set).toHaveBeenCalledTimes(1);
  });

  it("stops writing when disposed, and a failed write is not an error", async () => {
    const f = fake([app("a")], { a: ok(metric(1)) });
    const set = vi.fn(async () => { throw new Error("full"); });
    const stop = watchStart(f.source, { set }, { workspace: () => "w1", delayMs: 100 });
    await vi.advanceTimersByTimeAsync(150);
    expect(set).toHaveBeenCalledTimes(1);
    stop();
    put(f, "a", ok(metric(7)));
    await vi.advanceTimersByTimeAsync(500);
    expect(set).toHaveBeenCalledTimes(1);
  });
});
