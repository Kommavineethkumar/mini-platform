// @vitest-environment happy-dom
// Live sessions at the top of Mini (Labs, LiveDoorBand.tsx): the one entry in Mini's top band, kept in step with the session list.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@mini/sdk", async (original) => ({
  ...(await original<typeof import("@mini/sdk")>()),
  mini: { settings: {}, on: () => () => {}, ui: { openView: () => undefined } },
}));

import { useLiveDoor, type DoorActivities, type DoorHost, type LiveDoorProps } from "../src/LiveDoorBand";
import { DOOR_ID, GHOST_MS, WAVE_MS } from "../src/liveDoor";
import type { SessionInfo } from "../src/model";

const MIN = 60_000;
const T0 = new Date(2026, 11, 18, 14, 0).getTime();
const ana = { id: "u1", name: "Ana" };
type Call = [string, ...unknown[]];

function fakeHost() {
  const calls: Call[] = [];
  let onAction: ((e: { id: string; action: string }) => unknown) | undefined;
  let onDismiss: ((e: { id: string }) => unknown) | undefined;
  const activities: DoorActivities = {
    start: async (spec) => { calls.push(["start", spec]); return { id: spec.id }; },
    update: async (id, patch) => { calls.push(["update", id, patch]); },
    end: async (id, opts) => { calls.push(["end", id, opts]); },
    onAction: (fn) => { onAction = fn; return () => { onAction = undefined; }; },
    onDismiss: (fn) => { onDismiss = fn; return () => { onDismiss = undefined; }; },
  };
  const opened: unknown[] = [];
  const host: DoorHost = { activities, openView: (o) => { opened.push(o); }, now: () => Date.now() };
  return { host, calls, opened, press: (action: string) => onAction?.({ id: DOOR_ID, action }), dismiss: () => onDismiss?.({ id: DOOR_ID }) };
}

const entry = (id: string, title: string, starts: number, ends: number) =>
  ({ id, value: { title, kind: "brainstorm", starts, ends, by: ana, at: T0 - 60 * MIN } as SessionInfo, by: ana.id, at: T0 }) as never;

function Probe(p: LiveDoorProps) { useLiveDoor(p); return null; }

let el: HTMLElement;
let fx: ReturnType<typeof fakeHost>;
const base = (o: Partial<LiveDoorProps> = {}): LiveDoorProps =>
  ({ on: true, entries: [], ready: true, scope: "w1", me: "me", inSession: null, hidden: true, host: fx.host, ...o });
const show = async (p: LiveDoorProps) => { await act(() => { render(<Probe {...p} />, el); }); await act(async () => { await Promise.resolve(); }); };
const kinds = () => fx.calls.map((c) => c[0]);
const call = (i: number): unknown[] => fx.calls[i] ?? [];
const flush = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); await Promise.resolve(); await Promise.resolve(); }); };

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0); el = document.createElement("div"); document.body.append(el); fx = fakeHost(); });
afterEach(() => { render(null, el); el.remove(); vi.useRealTimers(); });

describe("the entry at the top of Mini", () => {
  it("shows the session on now while Creative is out of sight, and Join opens it in Creative", async () => {
    await show(base({ entries: [entry("retro", "Retro", T0 - MIN, T0 + 30 * MIN)] }));
    expect(call(0)[0]).toBe("start");
    expect(call(0)[1]).toMatchObject({ id: DOOR_ID, kind: "call", title: "Retro is live", actions: [{ id: "join", label: "Join" }] });
    // A start never carries a "clear this" null.
    expect(Object.values(call(0)[1] as object)).not.toContain(null);
    expect(fx.press("join")).toEqual({ ok: true });
    expect(fx.opened).toEqual([{ app: "dev.mini.creative", view: "main", params: { session: "retro", title: "Retro", kind: "brainstorm", starts: T0 - MIN, ends: T0 + 30 * MIN } }]);
  });

  it("stays out of the way while Creative is in view, and when the lab is off", async () => {
    await show(base({ hidden: false, entries: [entry("retro", "Retro", T0 - MIN, T0 + 30 * MIN)] }));
    await show(base({ on: false, entries: [entry("retro", "Retro", T0 - MIN, T0 + 30 * MIN)] }));
    expect(kinds()).toEqual([]);
  });

  it("steps aside at once when Creative comes into view", async () => {
    await show(base({ entries: [entry("retro", "Retro", T0 - MIN, T0 + 30 * MIN)] }));
    await show(base({ hidden: false, entries: [entry("retro", "Retro", T0 - MIN, T0 + 30 * MIN)] }));
    expect(fx.calls.at(-1)).toEqual(["end", DOOR_ID, { dismissAfterMs: 0 }]);
  });

  it("gathers sessions that go live close together into one change", async () => {
    const a = entry("a", "Retro", T0 - MIN, T0 + 30 * MIN);
    await show(base({ entries: [a] }));
    await show(base({ entries: [a, entry("b", "Crit", T0 - MIN, T0 + 30 * MIN)] }));
    await flush(WAVE_MS / 2);
    await show(base({ entries: [a, entry("b", "Crit", T0 - MIN, T0 + 30 * MIN), entry("c", "Plan", T0 - MIN, T0 + 30 * MIN)] }));
    expect(kinds()).toEqual(["start"]);
    await flush(WAVE_MS + 10);
    expect(kinds()).toEqual(["start", "update"]);
    expect(call(1)[2]).toMatchObject({ title: "3 sessions are live" });
  });

  it("keeps an ended session for a moment, then lets the entry go", async () => {
    await show(base({ entries: [entry("retro", "Retro", T0 - 30 * MIN, T0 + MIN)] }));
    await flush(MIN + 10);
    expect(fx.calls.at(-1)).toEqual(["end", DOOR_ID, { final: { title: "Retro has ended", compact: { text: "Ended" } }, dismissAfterMs: GHOST_MS }]);
  });

  it("stays closed after the person closes it, until another session goes live", async () => {
    const a = entry("a", "Retro", T0 - MIN, T0 + 30 * MIN);
    await show(base({ entries: [a] }));
    fx.dismiss();
    await show(base({ entries: [a], me: "me2" }));
    expect(kinds()).toEqual(["start"]);
    await show(base({ entries: [a, entry("b", "Crit", T0 - MIN, T0 + 30 * MIN)] }));
    expect(kinds()).toEqual(["start", "start"]);
  });

  it("offers the way back into a session the person stepped out of", async () => {
    await show(base({ inSession: "retro", entries: [entry("retro", "Retro", T0 - MIN, T0 + 30 * MIN)] }));
    expect(call(0)[1]).toMatchObject({ title: "Back to Retro", actions: [{ id: "join", label: "Go back" }] });
  });

  it("starts afresh in another workspace, with nothing said to have ended", async () => {
    await show(base({ entries: [entry("retro", "Retro", T0 - MIN, T0 + 30 * MIN)] }));
    await show(base({ scope: "w2", entries: [] }));
    expect(fx.calls.at(-1)).toEqual(["end", DOOR_ID, { dismissAfterMs: 0 }]);
  });
});
