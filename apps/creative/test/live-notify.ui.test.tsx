// @vitest-environment happy-dom
// Tell me when it's live (Labs, LiveNotify.tsx): the bell keeps a session on this device, and when someone starts a followed
// session the person hears once: a toast (with Hop in) when Creative is not in front, a note in Creative when it is, and
// nothing while Do Not Disturb is on until it ends.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => {
  const kv = new Map<string, unknown>();
  const rooms = new Map<string, { arr: Record<string, unknown>; subs: Set<() => void> }>();
  const toasts: unknown[] = [];
  const state = { dnd: false, settings: { labsLiveNotify: true } as Record<string, unknown> };
  const roomFor = (name: string) => { let r = rooms.get(name); if (!r) { r = { arr: {}, subs: new Set() }; rooms.set(name, r); } return r; };
  const collab = {
    scope: () => ({ key: "ws1", self: { id: "me", name: "Me" } }),
    onScope: () => () => {},
    room: async (name: string) => {
      const r = roomFor(name);
      return { arrangement: () => r.arr, subscribe: (_t: string, cb: () => void) => { r.subs.add(cb); return () => r.subs.delete(cb); }, close: () => { r.subs.clear(); } };
    },
  };
  const mini = {
    get settings() { return state.settings; },
    on: () => () => {},
    kv: { get: async (k: string) => kv.get(k), set: async (k: string, v: unknown) => { kv.set(k, v); } },
    notify: { toast: async (t: unknown) => { toasts.push(t); }, dnd: async () => ({ on: state.dnd, until: null }) },
    collab,
  };
  return { kv, rooms, roomFor, toasts, state, mini };
});
vi.mock("@mini/sdk", async (original) => ({ ...(await original<typeof import("@mini/sdk")>()), mini: fx.mini }));
vi.mock("@mini/kit", async (original) => ({ ...(await original<typeof import("@mini/kit")>()), motionLevel: () => "full" }));

import { FOLLOWS_KEY } from "../src/liveNotifyRules";
import { FollowBell, LiveNotify, resetLiveNotify } from "../src/LiveNotify";

let root: HTMLElement;
let focused = false;
const flush = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const start = (session: string, startedAt: number, host = { id: "priya", name: "Priya" }) => {
  const r = fx.roomFor(`s.${session}`);
  r.arr["mini.live"] = { v: 1, title: "Design crit", kind: "review", host, startedAt, endedAt: null, timer: null, spotlight: null };
  for (const cb of r.subs) cb();
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(1_800_000_000_000);
  fx.kv.clear(); fx.rooms.clear(); fx.toasts.length = 0; fx.state.dnd = false;
  resetLiveNotify();
  focused = false;
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  root = document.createElement("div");
  root.className = "creative-app";
  document.body.append(root);
});
afterEach(() => { render(null, root); root.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });

const hop = vi.fn();
const listed = () => ({ title: "Design crit", kind: "review" as const });

describe("Tell me when it's live", () => {
  it("rings a bell on a session and keeps it on this device", async () => {
    render(<FollowBell session="crit" title="Design crit" kind="review" />, root);
    await flush();
    const btn = root.querySelector<HTMLButtonElement>(".follow-bell-btn");
    expect(btn?.getAttribute("aria-label")).toBe("Tell me when Design crit goes live");
    await act(async () => { btn?.click(); });
    await flush();
    expect(btn?.getAttribute("aria-pressed")).toBe("true");
    expect(fx.kv.get(FOLLOWS_KEY)).toEqual({ ws1: [{ session: "crit", title: "Design crit", kind: "review", at: Date.now() }] });
    expect(root.querySelector("[role=status]")?.textContent).toBe("I'll tell you when Design crit goes live");
  });

  it("toasts once, with Hop in, when Creative is not in front", async () => {
    fx.kv.set(FOLLOWS_KEY, { ws1: [{ session: "crit", title: "Design crit", kind: "review", at: 1 }] });
    render(<LiveNotify here={null} listed={listed} onHop={hop} />, root);
    await flush();
    start("crit", Date.now());
    await flush(3_000);
    expect(fx.toasts).toEqual([{ text: "Design crit just went live · Priya is hosting", action: "Hop in", view: { viewId: "main", params: { session: "crit", title: "Design crit", kind: "review" } }, deliver: true }]);
    start("crit", Date.now() - 1); // the same start heard again (an echo) is not news
    await flush(3_000);
    expect(fx.toasts).toHaveLength(1);
  });

  it("leaves a note with Hop in when the person is looking at Creative", async () => {
    focused = true;
    fx.kv.set(FOLLOWS_KEY, { ws1: [{ session: "crit", title: "Design crit", kind: "review", at: 1 }] });
    render(<LiveNotify here={null} listed={listed} onHop={hop} />, root);
    await flush();
    start("crit", Date.now());
    await flush(3_000);
    expect(fx.toasts).toHaveLength(0);
    expect(root.querySelector(".live-note-text")?.textContent).toBe("Design crit is live · Priya is hosting");
    await act(async () => { root.querySelector<HTMLButtonElement>(".live-note-hop")?.click(); });
    expect(hop).toHaveBeenCalledWith({ session: "crit", title: "Design crit", kind: "review" });
    expect(root.querySelector(".live-note")).toBeNull();
  });

  it("says nothing about the host's own start or the session on screen", async () => {
    fx.kv.set(FOLLOWS_KEY, { ws1: [{ session: "crit", title: "Design crit", kind: "review", at: 1 }, { session: "jam", title: "Jam", kind: "brainstorm", at: 1 }] });
    render(<LiveNotify here="jam" listed={listed} onHop={hop} />, root);
    await flush();
    start("crit", Date.now(), { id: "me", name: "Me" });
    start("jam", Date.now());
    await flush(3_000);
    expect(fx.toasts).toHaveLength(0);
  });

  it("holds it through Do Not Disturb and tells it after, only if still going", async () => {
    fx.state.dnd = true;
    fx.kv.set(FOLLOWS_KEY, { ws1: [{ session: "crit", title: "Design crit", kind: "review", at: 1 }] });
    render(<LiveNotify here={null} listed={listed} onHop={hop} />, root);
    await flush();
    start("crit", Date.now());
    await flush(3_000);
    expect(fx.toasts).toHaveLength(0);
    await flush(30_000);
    expect(fx.toasts).toHaveLength(0);
    fx.state.dnd = false;
    await flush(30_000);
    expect(fx.toasts).toEqual([expect.objectContaining({ text: "While Do Not Disturb was on, Design crit went live, and it's still going", action: "Hop in" })]);
  });

  it("does nothing while the lab is off", async () => {
    fx.state.settings = {};
    fx.kv.set(FOLLOWS_KEY, { ws1: [{ session: "crit", title: "Design crit", kind: "review", at: 1 }] });
    render(<><FollowBell session="crit" title="Design crit" kind="review" /><LiveNotify here={null} listed={listed} onHop={hop} /></>, root);
    await flush();
    start("crit", Date.now());
    await flush(3_000);
    expect(fx.toasts).toHaveLength(0);
    expect(root.querySelector(".follow-bell")).toBeNull();
    fx.state.settings = { labsLiveNotify: true };
  });
});
