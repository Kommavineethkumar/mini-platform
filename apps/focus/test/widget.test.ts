import { describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { redactWidgetOutput } from "@mini/types/redaction";
import manifest from "../manifest.json";
import { focusWidget, minutesText, startLengths, type FocusWidgetInput } from "../src/widget";
import worker from "../src/worker";
import type { WorkerCtx } from "@mini/sdk/worker";

const presets = [15, 25, 50, 60].map((minutes) => ({ minutes }));
const at = (over: Partial<FocusWidgetInput> = {}) => focusWidget({ status: "idle", remainingSeconds: 0, plannedMin: 0, todayMinutes: 0, presets, workspace: "local:one", ...over });
const here = { expectedWorkspace: "local:one" };

function ctx() {
  const store = new Map<string, unknown>();
  const c = { actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {}, invoke: async () => { throw new Error("unused"); },
    async cap(cap: string, op: string, a: { key: string; value?: unknown; expected?: { value?: unknown }; replacement?: { value?: unknown } }) {
      if (cap !== "storage.kv") return {};
      if (op === "get") return { value: store.get(a.key) ?? null };
      if (op === "compareExchange") { const swapped = JSON.stringify(store.get(a.key)) === JSON.stringify(a.expected?.value); if (swapped) store.set(a.key, a.replacement?.value); return { swapped }; }
      store.set(a.key, a.value); return {};
    } } as unknown as WorkerCtx;
  return { c, store };
}
type Drawn = { kind: string; glance: { text: string }; progress: { max: number }; actions: { id: string; label: string; input: unknown; undo: { id: string; input: unknown } }[]; lastDigest?: unknown };
async function call(id: string, input: unknown, c: WorkerCtx): Promise<Drawn> {
  const run = (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<unknown>>)[id];
  if (!run) throw new Error(`no action ${id}`);
  return await run(input, c) as Drawn;
}

describe("the Focus widget", () => {
  it("is a ring with the time left, and pauses, adds five minutes and finishes in place", () => {
    const w = at({ status: "active", remainingSeconds: 12 * 60, plannedMin: 25 });
    expect(checkWidgetData(w)).toBeNull();
    expect(w).toMatchObject({ kind: "progress", subtitle: "12 min left", progress: { value: 13, max: 25, label: "12 min left" }, glance: { text: "12 min left" } });
    expect(w.actions.map((a) => [a.id, a.label])).toEqual([["focus.session.pause.v1", "Pause"], ["focus.session.extend.v1", "Add 5 min"], ["focus.session.complete.v1", "Finish"]]);
    expect(w.actions[1]).toMatchObject({ input: { minutes: 5, ...here }, undo: { id: "focus.session.extend.v1", input: { minutes: -5, ...here } } });
  });
  it("says when the running block ends, so Mini counts it down, and not while it is paused", () => {
    const endsAt = 1_800_000_000_000;
    const on = at({ status: "active", remainingSeconds: 12 * 60, plannedMin: 25, endsAt });
    expect(on).toMatchObject({ endsAt });
    expect(checkWidgetData(on)).toBeNull();
    expect(at({ status: "paused", remainingSeconds: 12 * 60, plannedMin: 25, endsAt })).not.toHaveProperty("endsAt");
    expect(at()).not.toHaveProperty("endsAt");
  });
  it("offers Resume first while paused, and no more time than a block may have", () => {
    const w = at({ status: "paused", remainingSeconds: 179 * 60 + 5, plannedMin: 180 });
    expect(w.actions.map((a) => a.label)).toEqual(["Resume", "Finish"]);
    expect(w.glance.text).toBe("Paused, 180 min left");
    expect(w.glance.text.length).toBeLessThanOrEqual(24);
    expect(checkWidgetData(w)).toBeNull();
  });
  it("starts one of the person's own lengths in one press, with a way back", () => {
    const w = at();
    expect(checkWidgetData(w)).toBeNull();
    expect(w).toMatchObject({ kind: "empty", markdown: "Focus · Idle" });
    expect(w.actions.map((a) => a.label)).toEqual(["Start 25 min", "Start 50 min"]);
    expect(w.actions[0]).toMatchObject({ id: "focus.session.start.v1", input: { minutes: 25, ...here }, undo: { id: "focus.session.cancel.v1", input: here } });
    expect(startLengths([])).toEqual([25]);
    expect(startLengths([{ minutes: 35 }, { minutes: 90 }, { minutes: 35 }])).toEqual([35, 90]);
    expect(startLengths([{ minutes: 15 }, { minutes: 25 }])).toEqual([25, 15]);
  });
  it("says today's focused time when nothing is on", () => {
    const w = at({ todayMinutes: 45 });
    expect(checkWidgetData(w)).toBeNull();
    expect(w).toMatchObject({ kind: "metric", value: 45, unit: "min", caption: "focused today", glance: { text: "45 min today" } });
    const long = at({ todayMinutes: 23 * 60 + 59 });
    expect(long).toMatchObject({ value: "23 h 59 min" });
    expect(long.glance.text.length).toBeLessThanOrEqual(24);
    expect([minutesText(60), minutesText(80)]).toEqual(["1 h", "1 h 20 min"]);
  });
  it("only names actions Focus declares, in the preview too, and shows no button when redacted", () => {
    const ids = new Set(manifest.actions.map((a) => a.id));
    const preview = manifest.widgets[0]?.preview;
    expect(checkWidgetData(preview)).toBeNull();
    expect(JSON.stringify(preview?.actions.map((a) => a.label))).toBe(JSON.stringify(at({ status: "active", remainingSeconds: 720, plannedMin: 25 }).actions.map((a) => a.label)));
    const all = [at(), at({ todayMinutes: 5 }), at({ status: "active", remainingSeconds: 60, plannedMin: 25 }), at({ status: "paused", remainingSeconds: 60, plannedMin: 25 })];
    for (const a of [...all.flatMap((w) => w.actions), ...(preview?.actions ?? [])]) expect(ids).toContain(a.id);
    expect(redactWidgetOutput(all[2], "private", { surface: "sidebar", presenting: true }).data).not.toHaveProperty("actions");
  });
  it("every button does what it says, from start to today's total", async () => {
    const { c } = ctx();
    const press = async (label: string) => {
      const w = await call("focus.widget.active.v1", {}, c);
      const a = w.actions.find((x) => x.label === label);
      if (!a) throw new Error(`no button ${label}`);
      await call(a.id, a.input, c);
      return a;
    };
    const start = await press("Start 50 min");
    await call(start.undo.id, start.undo.input, c);
    expect((await call("focus.widget.active.v1", {}, c)).kind).toBe("empty");
    await press("Start 25 min");
    await press("Pause");
    await press("Resume");
    const more = await press("Add 5 min");
    expect((await call("focus.widget.active.v1", {}, c)).progress.max).toBe(30);
    await call(more.undo.id, more.undo.input, c);
    expect((await call("focus.widget.active.v1", {}, c)).progress.max).toBe(25);
    await press("Finish");
    expect((await call("focus.widget.active.v1", {}, c)).glance.text).toBe("Not started");
  });
  it("counts only the blocks finished today", async () => {
    const { c, store } = ctx();
    const block = (id: string, completedAt: Date, focusedMin: number) => ({ id, title: "Secret", startedAt: id, completedAt: completedAt.toISOString(), plannedMin: 25, focusedMin, summary: "" });
    const now = new Date();
    store.set("focus.digests", [block("a", new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12), 60), block("b", now, 25), block("c", now, 20)]);
    const { lastDigest: _shown, ...w } = await call("focus.widget.active.v1", {}, c);
    expect(w).toMatchObject({ kind: "metric", value: 45 });
    expect(JSON.stringify(w)).not.toContain("Secret");
  });
});
