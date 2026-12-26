// @vitest-environment happy-dom
// Session plan (Labs) on the screen: whoever runs a live session lays it out in steps, everyone sees them as a path under
// the live bar, the lane a step calls is lit, and one button names and moves to the next step, setting the live bar's
// countdown to it. Off by default, and nothing shows when the session is not running.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { goTo, newPlan, PLAN_ID, usualSteps, type Plan } from "../src/hostPlan";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({
  room: undefined as unknown,
  snap: undefined as unknown as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  listeners: new Set<() => void>(),
  live: undefined as unknown as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; },
      on: () => () => {},
      ui: { setTitle: () => {} },
    },
    liveSession: () => {
      fx.live = {
        start: vi.fn(async () => ({ ok: true })), spotlight: vi.fn(async () => ({ ok: true })), end: vi.fn(async () => ({ ok: true })),
        takeOver: vi.fn(async () => ({ ok: true })), passHost: vi.fn(async () => ({ ok: true })),
        setTimer: vi.fn(async () => ({ ok: true })), clearTimer: vi.fn(async () => ({ ok: true })),
        raiseHand: vi.fn(() => true), react: vi.fn(() => true), lookAt: vi.fn(),
      };
      return {
        ...fx.live,
        snapshot: () => fx.snap,
        subscribe: (f: () => void) => { fx.listeners.add(f); return () => { fx.listeners.delete(f); }; },
        close() {},
      };
    },
  };
});

const by = { id: "me", name: "Rico" };
const person = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
const idle = (): Record<string, unknown> => ({
  state: null, phase: "idle", people: [person], hands: [], bursts: [],
  me: { id: "me", name: "Rico", hand: false, host: false },
  hostHere: false, canStart: true, canControl: false, canTakeOver: false,
});
const running = (host: boolean): Record<string, unknown> => ({
  ...idle(), phase: "live", canStart: false, canControl: host,
  state: { title: "Offsite ideas", kind: "brainstorm", host: host ? by : { id: "ben", name: "Ben" }, startedAt: 1, endedAt: null, timer: null, spotlight: null },
  me: { id: "me", name: "Rico", hand: false, host },
});

type Row = { id: string; value: unknown };
function fakeRoom(list: Row[]) {
  const status: CollabStatus = "live";
  const watch = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb(); },
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 18, 10, 0);
let root: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers({ now: T0, toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  root = document.body.appendChild(document.createElement("div"));
  fx.snap = idle();
  fx.settings = {};
  fx.listeners.clear();
});
afterEach(async () => {
  vi.useRealTimers();
  await act(() => render(null, root));
  root.remove();
});

async function open(settings: Record<string, unknown>, list: Row[], snap: Record<string, unknown>) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  fx.snap = snap;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as ReturnType<typeof fakeRoom>;
}
const path = () => root.querySelector<HTMLElement>(".plan-path");
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const stones = () => [...root.querySelectorAll<HTMLElement>(".plan-stone")].map((s) => s.dataset.state);
const called = () => [...root.querySelectorAll<HTMLElement>(".lane.called")].map((l) => l.getAttribute("aria-label"));
const planRow = (p: Plan): Row => ({ id: PLAN_ID, value: p });

describe("session plan", () => {
  it("shows nothing while the switch is off, even with a plan in the room", async () => {
    await open({}, [planRow(goTo(newPlan(usualSteps("brainstorm"), by, T0), 0, by, T0))], running(true));
    expect(path()).toBeNull();
    expect(called()).toEqual([]);
  });

  it("shows nothing before the session is live", async () => {
    await open({ labsHostPlan: true }, [planRow(newPlan(usualSteps("brainstorm"), by, T0))], idle());
    expect(path()).toBeNull();
  });

  it("offers whoever runs the session the usual steps to start from, and saves them as the plan", async () => {
    const room = await open({ labsHostPlan: true }, [], running(true));
    expect(path()?.classList.contains("plan-none")).toBe(true);
    await act(() => { button("Plan the steps")?.click(); });
    const names = [...document.body.querySelectorAll<HTMLInputElement>(".plan-editor input")].map((i) => i.value);
    expect(names).toEqual(["Write ideas", "Pick a shortlist", "Decide"]);
    await act(() => { [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Save the plan")?.click(); });
    expect(room.update).toHaveBeenCalledWith(PLAN_ID, expect.objectContaining({ t: "plan", now: -1, steps: usualSteps("brainstorm") }));
  });

  it("the keyboard goes with a step that is moved, so a second press moves the same one", async () => {
    await open({ labsHostPlan: true }, [], running(true));
    await act(() => { button("Plan the steps")?.click(); });
    const names = () => [...document.body.querySelectorAll<HTMLInputElement>(".plan-editor input")].map((i) => i.value);
    const move = (label: string) => act(() => { const b = document.body.querySelector<HTMLButtonElement>(`.plan-editor [aria-label="${label}"]`); b?.focus(); b?.click(); });
    const at = () => document.activeElement?.getAttribute("aria-label");
    await move("Move step 3 up");
    expect(at()).toBe("Move step 2 up");
    await act(() => { (document.activeElement as HTMLElement).click(); });
    expect(names()).toEqual(["Decide", "Write ideas", "Pick a shortlist"]);
    expect(at()).toBe("Move step 1 down"); // it cannot go further up
  });

  it("moves the row itself when a step is moved, and keeps the others when one is removed or added", async () => {
    const room = await open({ labsHostPlan: true }, [], running(true));
    await act(() => { button("Plan the steps")?.click(); });
    const rows = () => [...document.body.querySelectorAll<HTMLElement>(".plan-editor .plan-row")];
    const press = (label: string) => act(() => { [...document.body.querySelectorAll<HTMLButtonElement>(".plan-editor button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label)?.click(); });
    const [write, pick, decide] = rows();
    await press("Move step 3 up");
    expect(rows()).toEqual([write, decide, pick]);
    await press("Remove step 1");
    expect(rows()).toEqual([decide, pick]);
    await press("Add a step");
    expect(rows().slice(0, 2)).toEqual([decide, pick]);
    expect(new Set(rows().map((r) => r.dataset.flipKey)).size).toBe(3);
    await press("Remove step 3");
    await press("Save the plan");
    const usual = usualSteps("brainstorm");
    expect(room.update).toHaveBeenCalledWith(PLAN_ID, expect.objectContaining({ steps: [usual[2], usual[1]] })); // nothing of the editor's own is saved
  });

  it("offers nothing to plan to someone who is not running the session", async () => {
    await open({ labsHostPlan: true }, [], running(false));
    expect(path()).toBeNull();
  });

  it("starts the plan with one press, setting the live bar's countdown to the first step", async () => {
    const room = await open({ labsHostPlan: true }, [planRow(newPlan(usualSteps("brainstorm"), by, T0))], running(true));
    expect(path()?.textContent).toContain("3 steps · 15 min");
    await act(() => { button("Start: Write ideas")?.click(); });
    expect(room.update).toHaveBeenCalledWith(PLAN_ID, expect.objectContaining({ now: 0, since: T0 }));
    expect(fx.live.setTimer).toHaveBeenCalledWith(5, "Write ideas");
  });

  it("shows everyone the step on, its time left and its lane lit; the next button names the next step", async () => {
    const p = goTo(newPlan(usualSteps("brainstorm"), by, T0), 0, by, T0 - 2 * MIN);
    const room = await open({ labsHostPlan: true }, [planRow(p)], running(true));
    expect(stones()).toEqual(["now", "next", "next"]);
    expect(path()?.textContent).toContain("Write ideas");
    expect(path()?.textContent).toContain("3 min left");
    expect(path()?.textContent).toContain("Ideas: Any idea, big or small.");
    expect(called()).toEqual(["Ideas"]);
    await act(() => { button("Next: Pick a shortlist")?.click(); });
    expect(room.update).toHaveBeenLastCalledWith(PLAN_ID, expect.objectContaining({ now: 1 }));
    expect(fx.live.setTimer).toHaveBeenLastCalledWith(5, "Pick a shortlist");
  });

  it("turns warm past the step's time and lets the host move on, without any red or alarm", async () => {
    const p = goTo(newPlan(usualSteps("brainstorm"), by, T0), 2, by, T0 - 7 * MIN);
    const room = await open({ labsHostPlan: true }, [planRow(p)], running(true));
    expect(path()?.classList.contains("over")).toBe(true);
    expect(root.querySelector(".plan-time.warm")?.textContent).toBe("2 min over");
    const finish = button("Finish the plan");
    expect(finish?.classList.contains("plan-due")).toBe(true);
    await act(() => { finish?.click(); });
    expect(room.update).toHaveBeenLastCalledWith(PLAN_ID, expect.objectContaining({ now: 3 }));
    expect(fx.live.clearTimer).toHaveBeenCalled();
  });

  it("lets people who are not running it follow along, with no buttons to move it", async () => {
    const p = goTo(newPlan(usualSteps("brainstorm"), by, T0), 1, by, T0);
    await open({ labsHostPlan: true }, [planRow(p)], running(false));
    expect(stones()).toEqual(["done", "now", "next"]);
    expect(path()?.querySelector(".plan-acts")).toBeNull();
    expect(called()).toEqual(["Shortlist"]);
  });

  it("tells the room once when the plan moves, never for the step the page opened on", async () => {
    const first = goTo(newPlan(usualSteps("brainstorm"), by, T0), 0, by, T0);
    const list = [planRow(first)];
    const room = await open({ labsHostPlan: true }, list, running(false));
    const heard = () => path()?.querySelector('[role="status"]')?.textContent;
    expect(heard()).toBe("");
    list[0] = planRow(goTo(first, 1, by, T0 + MIN));
    await act(() => { room.change(); });
    await act(async () => { await Promise.resolve(); });
    expect(heard()).toBe("Now step 2 of 3: Pick a shortlist, 5 minutes.");
  });
});
