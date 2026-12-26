// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({ setTitle: vi.fn(), openView: vi.fn(), status: { status: "idle", remainingSeconds: 0, progress: 0, todayCount: 2 } as Record<string, unknown>, context: { workspace: "local:one" }, listeners: new Map<string, (event: any) => void>(), drive: (_visible: boolean): void => {}, did: [] as { action: string; input: unknown }[], calls: [] as string[], inputs: [] as {name:string; input:unknown}[], digests: [] as object[], days: [] as object[], streak: 0, presets: [{ title:"Deep work", minutes:50 }], delayed: undefined as Promise<Record<string, unknown>> | undefined, refusals: new Map<string, Error>(), starting: undefined as Promise<unknown> | undefined, controlling: new Map<string, Promise<unknown>>(), savingPreset: undefined as Promise<unknown> | undefined }));
vi.mock("@mini/sdk", async (orig) => {
  // The real `activeInterval` on a mini whose shell is this test: `emit("visibility", v)` reaches it as a shell message.
  const { createMini } = await orig<typeof import("@mini/sdk")>();
  const bridgeListeners = new Set<(d: unknown, fromParent: boolean) => void>();
  const deliver = (m: Record<string, unknown>) => { for (const cb of [...bridgeListeners]) cb({ mini: 1, ...m }, true); };
  const init = { hostUrl: "http://127.0.0.1:7410", token: "tok_0123456789abcdef", app: { id: "dev.mini.focus", version: "0.0.0" },
    view: { id: "main", instance: "i1", slot: "pane", params: {} }, context: { workspace: "local:one" }, theme: "dark", settings: {} };
  const shell = createMini({
    bridge: {
      parent: { postMessage: (m) => { if ((m as { type?: string })?.type === "hello") queueMicrotask(() => deliver({ type: "init", ...init })); } },
      isTop: false,
      listen: (cb) => { bridgeListeners.add(cb); return () => { bridgeListeners.delete(cb); }; },
    },
    fetch: async () => new Response("{}"),
    root: null,
    document,
  });
  await shell.ready();
  const heard = new Map<string, Set<NonNullable<ReturnType<typeof mocks.listeners.get>>>>();
  mocks.drive = (visible) => deliver({ type: "visibility", visible });
  return { mini: {
    activeInterval: shell.activeInterval,
    get visible() { return shell.visible; },
    context: mocks.context,
    on: (name: string, fn: (event: any) => void) => {
      const set = heard.get(name) ?? new Set();
      heard.set(name, set.add(fn));
      mocks.listeners.set(name, (event) => { for (const f of [...set]) f(event); });
      return () => { set.delete(fn); if (!set.size) mocks.listeners.delete(name); };
    },
    ui: { setTitle: mocks.setTitle, openView: mocks.openView },
    actions: { did: (action: string, input: unknown) => { mocks.did.push({ action, input }); return true; } },
    call: async (name: string, input: unknown) => { mocks.calls.push(name); mocks.inputs.push({name, input}); const refusal = mocks.refusals.get(name); if (refusal) throw refusal; const controlling = mocks.controlling.get(name); if (controlling) return controlling; if (name === "focus.presets.save.v1" && mocks.savingPreset) return mocks.savingPreset; if (name === "focus.session.start.v1" && mocks.starting) return mocks.starting; if (name === "focus.session.status.v1" && mocks.delayed) { const result = mocks.delayed; mocks.delayed = undefined; return result; } return name === "focus.presets.list.v1" ? { presets: mocks.presets } : name === "focus.session.digest.v1" ? { recent: mocks.digests, days: mocks.days, streakDays: mocks.streak } : mocks.status; },
  } };
});
import { App, focusTitle, whenShort } from "../src/App";
import { timeOfDay } from "../src/BarDryRun";

const need = <T,>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`Missing ${what}`);
  return v;
};

const host = document.createElement("div"); document.body.append(host);
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
const hostInShell = (on: boolean) => Object.defineProperty(window, "parent", { configurable: true, get: () => (on ? ({} as Window) : window) });
async function mount() { await act(async () => { render(<App />, host); }); for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); }); }

afterEach(() => { render(null, host); mocks.drive(true); vi.useRealTimers(); mocks.did = []; mocks.calls = []; mocks.inputs = []; mocks.digests = []; mocks.days = []; mocks.streak = 0; mocks.presets = [{ title:"Deep work", minutes:50 }]; mocks.delayed = undefined; mocks.starting = undefined; mocks.savingPreset = undefined; mocks.refusals.clear(); mocks.controlling.clear(); mocks.context.workspace = "local:one"; mocks.status = { status: "idle", remainingSeconds: 0, progress: 0, todayCount: 2 }; vi.clearAllMocks(); if (realParent) Object.defineProperty(window, "parent", realParent); else hostInShell(false); });

describe("Focus chrome", () => {
  it("standalone keeps the Focus masthead", async () => {
    hostInShell(false);
    await mount();
    expect(host.querySelector("h1")?.textContent).toBe("Focus");
    expect(mocks.setTitle).toHaveBeenLastCalledWith("Start a block", "Focus");
  });

  it("in the shell omits the duplicate masthead and titles the timer session", async () => {
    hostInShell(true);
    mocks.status = { status: "active", remainingSeconds: 600, progress: .2, todayCount: 1, session: { title: "Write spec", status: "active" } };
    await mount();
    expect(host.querySelector(".masthead")).toBeNull();
    expect(host.querySelector("h1.sr-only")?.textContent).toBe("Write spec");
    expect(mocks.setTitle).toHaveBeenLastCalledWith("10:00 · Write spec", "Focus");
    expect(host.querySelector(".time")?.textContent).toBe("10:00");
  });

  it("idle setup previews the chosen preset on the dial and in the start CTA", async () => {
    hostInShell(false);
    mocks.status = { status: "idle", remainingSeconds: 0, progress: 0, todayCount: 2 };
    await mount();
    expect(host.querySelector(".dial .time")?.textContent).toBe("50:00");
    const pill = host.querySelector<HTMLButtonElement>(".durations button");
    expect(pill?.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelector(".cta")?.textContent).toContain("Start 50m focus");
    expect(host.querySelector(".stats")?.textContent).toContain("2 blocks completed today");
  });

  it("shows today's focused time and the days-in-a-row run beside the block count", async () => {
    hostInShell(false);
    mocks.days = [{ date: "a", completed: 1, focusedMinutes: 25 }, { date: "b", completed: 2, focusedMinutes: 95 }];
    mocks.streak = 3;
    await mount();
    const stats = host.querySelector(".stats")?.textContent ?? "";
    expect(stats).toContain("2 blocks completed today");
    expect(stats).toContain("1 h 35 min focused");
    expect(stats).toContain("3 days in a row");
    expect(stats).toContain("2 h in the last 7 days");
  });

  it("offers a short break after a block, counted down on the dial and in the title", async () => {
    hostInShell(false);
    mocks.status = { status: "idle", remainingSeconds: 0, progress: 1, todayCount: 1, session: { title: "Test", status: "completed" } };
    await mount();
    expect(host.querySelector(".cta")?.textContent).toContain("Start another 50m");
    const take = need([...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Take a 5 min break"), "break button");
    await act(async () => { take.click(); });
    expect(host.querySelector(".dial .time")?.textContent).toBe("5:00");
    expect(host.querySelector(".dial-caption")?.textContent).toBe("Break");
    expect(mocks.setTitle).toHaveBeenLastCalledWith("5:00 · Break", "Focus");
    const end = need([...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "End break"), "end break");
    await act(async () => { end.click(); });
    expect(host.querySelector(".dial-caption")?.textContent).toBe("Deep work");
    expect(mocks.setTitle).toHaveBeenLastCalledWith("Block complete", "Focus");
  });

  it("says what just ended above the dial, and the dial is about the next block", async () => {
    hostInShell(false);
    mocks.status = { status: "idle", remainingSeconds: 0, progress: 1, todayCount: 1, session: { title: "Test", status: "completed" }, lastDigest: { summary: 'Focused 0 min on "Test"' } };
    await mount();
    const done = need(host.querySelector(".done"), "the line about the block");
    expect(done.textContent).toBe('Focused under a minute on "Test". Take a breath.');
    expect(done.compareDocumentPosition(need(host.querySelector(".dial"), "dial")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(host.querySelector(".dial-caption")?.textContent).toBe("Deep work");
  });

  it("lists a recent block as its name, then how long and when, with no count of a list that is always cut at 5", async () => {
    hostInShell(false);
    const at = new Date().toISOString();
    mocks.digests = [{ id: "a", title: "Write spec", completedAt: at, focusedMin: 90 }, { id: "b", title: "", completedAt: at, focusedMin: 0 }];
    await mount();
    expect(host.querySelector("#recent-h")?.textContent).toBe("Recent focus");
    const rows = [...host.querySelectorAll(".recent li")];
    expect(rows.map((r) => r.querySelector("strong")?.textContent)).toEqual(["Write spec", "Focus block"]);
    expect(rows.map((r) => r.querySelector(".recent-m")?.textContent?.split(" · ")[0])).toEqual(["1 h 30 min", "Under a minute"]);
  });

  it("offers a longer break too, drawn over its own length", async () => {
    hostInShell(false);
    mocks.status = { status: "idle", remainingSeconds: 0, progress: 1, todayCount: 4, session: { title: "Test", status: "completed" } };
    await mount();
    await act(async () => { need(host.querySelector<HTMLButtonElement>("button[aria-label='Take a 15 min break']"), "long break").click(); });
    expect(host.querySelector(".dial .time")?.textContent).toBe("15:00");
    expect(Number(host.querySelector(".arc")?.getAttribute("stroke-dashoffset"))).toBeCloseTo(0, 3);
  });

  it("adds 5 minutes to the block that is on, while it may still grow", async () => {
    hostInShell(false);
    const session = { title: "Write spec", status: "active", durationMin: 25, startedAt: "2026-12-11T10:00:00.000Z", endsAt: "2026-12-11T10:25:00.000Z" };
    mocks.status = { status: "active", remainingSeconds: 600, progress: .6, todayCount: 0, session };
    await mount();
    const add = () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Add 5 min");
    await act(async () => { need(add(), "add button").click(); await Promise.resolve(); });
    expect(mocks.inputs.find(c => c.name === "focus.session.extend.v1")?.input).toMatchObject({ minutes: 5, expectedWorkspace: "local:one", expectedTimer: { startedAt: session.startedAt, endsAt: session.endsAt, status: "active" } });
    mocks.status = { ...mocks.status, session: { ...session, durationMin: 180 } };
    render(null, host);
    await mount();
    expect(add()).toBeUndefined();
  });

  it("draws the last 7 days once two of them hold focus, each day said in words", async () => {
    hostInShell(false);
    mocks.days = [{ date: "2026-12-21", completed: 0, focusedMinutes: 0 }, { date: "2026-12-22", completed: 1, focusedMinutes: 30 }, { date: "2026-12-23", completed: 0, focusedMinutes: 0 }];
    await mount();
    expect(host.querySelector(".week")).toBeNull();
    mocks.days = [...mocks.days, { date: "2026-12-24", completed: 2, focusedMinutes: 60 }];
    render(null, host);
    await mount();
    expect(host.querySelector(".week h2")?.textContent).toBe("Last 7 days 1 h 30 min");
    const days = [...host.querySelectorAll(".week li")];
    expect(days.map(d => d.querySelector(".sr-only")?.textContent)).toEqual(["Monday: no focus", "Tuesday: 30 min", "Wednesday: no focus", "Today: 1 h"]);
    expect(days.map(d => d.querySelector("i")?.style.height)).toEqual(["0%", "50%", "0%", "100%"]);
  });

  it("sets a recent block up again: its title as the intention, the length it was set to, and Start next to press", async () => {
    hostInShell(false);
    mocks.presets = [{ title: "Short", minutes: 25 }, { title: "Deep work", minutes: 50 }];
    mocks.digests = [{ id: "d1", title: "Write spec", completedAt: new Date().toISOString(), focusedMin: 47, plannedMin: 50, summary: "" }];
    await mount();
    expect(host.querySelector(".cta")?.textContent).toContain("Start 25m focus");
    const again = need(host.querySelector<HTMLButtonElement>("button[aria-label='Set up Write spec again']"), "again chip");
    await act(async () => { again.click(); });
    expect(host.querySelector<HTMLInputElement>(".intention input")?.value).toBe("Write spec");
    expect(host.querySelector(".cta")?.textContent).toContain("Start 50m focus");
    expect(document.activeElement).toBe(host.querySelector(".cta"));
  });

  it("names paused and completed sessions", () => {
    expect(focusTitle({ status: "paused", remainingSeconds: 1, progress: 0, todayCount: 0, session: { title: "", status: "paused" } })).toBe("Focus block · Paused");
    expect(focusTitle({ status: "idle", remainingSeconds: 0, progress: 1, todayCount: 1, session: { title: "x", status: "completed" } })).toBe("Block complete");
  });

  it("leads the window title with the time left while a block runs", () => {
    const running = { status: "active", remainingSeconds: 754, progress: .5, todayCount: 0, session: { title: "Write spec", status: "active" } };
    expect(focusTitle(running, 754)).toBe("12:34 · Write spec");
    expect(focusTitle({ ...running, status: "paused" }, 61)).toBe("1:01 · Write spec · Paused");
    expect(focusTitle({ status: "idle", remainingSeconds: 0, progress: 0, todayCount: 0 }, 30)).toBe("Start a block");
  });

  it("shows a designed refusal as its plain message", async () => {
    hostInShell(false);
    // The SDK's MiniApiError shape for the host's 409: String(e) would read "MiniApiError: ...".
    mocks.refusals.set("focus.session.start.v1", Object.assign(new Error("A focus block is already active"), { name: "MiniApiError", code: "conflict", status: 409 }));
    await mount();
    await act(async () => { host.querySelector<HTMLButtonElement>(".cta")?.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("A focus block is already active");
    expect(mocks.did).toEqual([]); // refused: nothing ran, so nothing is described
  });

  it("tells a recipe being recorded that the person started a block here, with the action's own input", async () => {
    hostInShell(false);
    await mount();
    await act(async () => { host.querySelector<HTMLButtonElement>(".cta")?.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(mocks.did).toEqual([{ action: "focus.session.start.v1", input: { title: "Deep work", minutes: 50 } }]);
    expect(mocks.inputs.filter((c) => c.name === "focus.session.start.v1")).toEqual([{ name: "focus.session.start.v1", input: { title: "Deep work", minutes: 50, expectedWorkspace: "local:one" } }]);
  });
});

async function emit(name: string, event: unknown = {}) { await act(async () => { if (name === "visibility") mocks.drive(event === true); mocks.listeners.get(name)?.(event); await Promise.resolve(); await Promise.resolve(); }); }
const changed = (key: string, workspace = "local:one", appId = "dev.mini.focus") => ({ key, workspace, appId });
const statusCalls = () => mocks.calls.filter(c => c === "focus.session.status.v1").length;

it("starts only after the Focus intention is composed, with the final words", async () => {
  await mount();
  const input = need(host.querySelector<HTMLInputElement>(".intention input"), "Focus intention");
  const start = need(host.querySelector<HTMLButtonElement>(".setup .cta"), "Focus start");
  const starts = () => mocks.inputs.filter(x => x.name === "focus.session.start.v1");
  await act(() => {
    input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    input.value = "設";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    start.click();
  });
  expect(starts()).toEqual([]);
  expect(mocks.did).toEqual([]);
  await act(() => {
    input.value = "設計を確認する";
    input.dispatchEvent(new Event("compositionend", { bubbles: true }));
    start.click();
  });
  expect(starts()).toEqual([{ name: "focus.session.start.v1", input: { title: "設計を確認する", minutes: 50, expectedWorkspace: "local:one" } }]);
  expect(mocks.did).toEqual([{ action: "focus.session.start.v1", input: { title: "設計を確認する", minutes: 50 } }]);
});

it("keeps a delayed Focus start from becoming a recipe step in the next workspace", async () => {
  let finish!: () => void;
  mocks.starting = new Promise<void>(resolve => { finish = resolve; });
  await mount();
  const start = () => need(host.querySelector<HTMLButtonElement>(".setup .cta"), "Focus start");
  const title = () => need(host.querySelector<HTMLInputElement>(".intention input"), "Focus intention");
  const clickStart = async (value: string) => {
    await act(() => {
      title().value = value;
      title().dispatchEvent(new Event("input", { bubbles: true }));
      start().click();
    });
  };
  await clickStart("Old project task");
  expect(mocks.inputs.filter(x => x.name === "focus.session.start.v1")).toEqual([
    { name: "focus.session.start.v1", input: { title: "Old project task", minutes: 50, expectedWorkspace: "local:one" } },
  ]);
  mocks.context.workspace = "local:two";
  // The SDK context can move before Focus processes its context event.
  await act(async () => { finish(); });
  expect(mocks.did).toEqual([]);
  expect(host.querySelector('[aria-live="polite"]')?.textContent).not.toContain("Focus block started.");
  await emit("context");
  mocks.starting = undefined;
  await clickStart("Current project task");
  expect(mocks.did).toEqual([{ action: "focus.session.start.v1", input: { title: "Current project task", minutes: 50 } }]);
});

it("counts down locally and settles at the deadline without per-second host calls", async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
  mocks.status = { status: "active", remainingSeconds: 10, progress: 0, todayCount: 0, session: { title: "Test", status: "active", durationMin: 1, endsAt: new Date(Date.now() + 10000).toISOString() } };
  await mount();
  const initial = statusCalls();
  await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
  expect(host.querySelector(".time")?.textContent).toBe("0:06");
  expect(host.querySelector(".ends")?.textContent).toBe(`Ends at ${timeOfDay(Date.parse("2026-01-01T12:00:10Z"))}`);
  expect(statusCalls()).toBe(initial);
  mocks.status = { status: "idle", remainingSeconds: 0, progress: 1, todayCount: 1, session: { title: "Test", status: "completed" } };
  await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
  expect(statusCalls()).toBe(initial + 1);
  expect(host.querySelector(".done")?.textContent).toContain("block is complete");
});

it("ends a block whose end passed while the computer slept as soon as the clock is looked at", async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
  mocks.status = { status: "active", remainingSeconds: 600, progress: 0, todayCount: 0, session: { title: "Test", status: "active", durationMin: 10, endsAt: new Date(Date.now() + 600_000).toISOString() } };
  await mount();
  const initial = statusCalls();
  mocks.status = { status: "idle", remainingSeconds: 0, progress: 1, todayCount: 1, session: { title: "Test", status: "completed" } };
  vi.setSystemTime(new Date("2026-01-01T12:20:00Z"));
  await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
  expect(statusCalls()).toBe(initial + 1);
  expect(host.querySelector(".done")?.textContent).toContain("block is complete");
});

it("never says the block before was the one that ended, while the record of this one is still being written", async () => {
  const before = { id: "2026-01-01T09:00:00Z", summary: 'Focused 57 min on "Stall list"' }, startedAt = "2026-01-01T11:00:00Z";
  mocks.status = { status: "active", remainingSeconds: 60, progress: 0, todayCount: 1, lastDigest: before, session: { title: "Quick things", status: "active", startedAt } };
  await mount();
  mocks.status = { status: "idle", remainingSeconds: 0, progress: 1, todayCount: 1, lastDigest: before, session: { title: "Quick things", status: "completed", startedAt } };
  await emit("storage.changed", changed("focus.session"));
  expect(host.querySelector(".done")?.textContent).toBe("Your focus block is complete. Take a breath.");
  mocks.status = { ...mocks.status, todayCount: 2, lastDigest: { id: startedAt, summary: 'Focused 58 min on "Quick things"' } };
  await emit("storage.changed", changed("focus.digests"));
  expect(host.querySelector(".done")?.textContent).toBe('Focused 58 min on "Quick things". Take a breath.');
});

it("skips hidden countdown redraws while still settling the deadline", async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
  mocks.status = { status: "active", remainingSeconds: 10, progress: 0, todayCount: 0, session: { title: "Test", status: "active", durationMin: 1 } };
  await mount();
  const initial = statusCalls();
  await emit("visibility", false);
  await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
  expect(host.querySelector(".time")?.textContent).toBe("0:10");
  expect(statusCalls()).toBe(initial);
  mocks.status = { status: "idle", remainingSeconds: 0, progress: 1, todayCount: 1, session: { title: "Test", status: "completed" } };
  await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
  expect(statusCalls()).toBe(initial + 1);
  expect(host.querySelector(".done")?.textContent).toContain("block is complete");
});

it("reconciles remote session changes, later digests and reconnect gaps", async () => {
  await mount();
  const initial = statusCalls();
  await emit("storage.changed", changed("focus.session", "other"));
  expect(statusCalls()).toBe(initial);
  mocks.status = { status: "active", remainingSeconds: 100, progress: 0, todayCount: 0, session: { title: "Remote", status: "active" } };
  await emit("storage.changed", changed("focus.session"));
  expect(host.textContent).toContain("Remote");
  mocks.status = { status: "paused", remainingSeconds: 90, progress: 0, todayCount: 0, session: { title: "Remote", status: "paused" } };
  await emit("storage.changed", changed("focus.session"));
  expect(host.textContent).toContain("Resume");
  mocks.status = { status: "idle", remainingSeconds: 0, progress: 0, todayCount: 0 };
  await emit("events.lagged");
  expect(host.textContent).toContain("Start 50m focus");
  mocks.digests = [{ id: "one", title: "Later digest", focusedMin: 5, completedAt: new Date().toISOString() }];
  await emit("storage.changed", changed("focus.digests"));
  expect(host.textContent).toContain("Later digest");
  const before = statusCalls(); await emit("hello"); expect(statusCalls()).toBe(before + 1);
});

it("reads nothing for a storage change while parked, and catches up when shown again", async () => {
  await mount();
  const initial = statusCalls();
  await emit("visibility", false);
  mocks.status = { status: "active", remainingSeconds: 100, progress: 0, todayCount: 0, session: { title: "While parked", status: "active" } };
  await emit("storage.changed", changed("focus.session"));
  await emit("storage.changed", changed("focus.session"));
  expect(statusCalls()).toBe(initial);
  expect(host.textContent).not.toContain("While parked");
  await emit("visibility", true);
  expect(statusCalls()).toBe(initial + 1);
  expect(host.textContent).toContain("While parked");
});

it("reloads on workspace switch and filters old workspace events", async () => {
  await mount();
  mocks.context.workspace = "local:two";
  mocks.status = { status: "active", remainingSeconds: 60, progress: 0, todayCount: 0, session: { title: "Second workspace", status: "active" } };
  await emit("context");
  expect(host.textContent).toContain("Second workspace");
  const before = statusCalls(); await emit("storage.changed", changed("focus.session")); expect(statusCalls()).toBe(before);
});

it("discards an old workspace response and serializes the replacement read", async () => {
  await mount();
  let resolve!: (value: Record<string, unknown>) => void;
  mocks.delayed = new Promise(r => { resolve = r; });
  await emit("storage.changed", changed("focus.session"));
  mocks.context.workspace = "local:two";
  mocks.status = { status: "active", remainingSeconds: 60, progress: 0, todayCount: 0, session: { title: "New workspace", status: "active" } };
  const before = statusCalls();
  await emit("context");
  expect(statusCalls()).toBe(before);
  await act(async () => { resolve({ status: "active", remainingSeconds: 60, progress: 0, todayCount: 0, session: { title: "Stale workspace", status: "active" } }); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
  await vi.waitFor(() => expect(host.textContent).toContain("New workspace"));
  expect(host.textContent).not.toContain("Stale workspace");
  expect(statusCalls()).toBe(before + 1);
});

it("uses a slow idle fallback and counts down an old status without endsAt", async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
  await mount();
  const initial = statusCalls();
  await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
  expect(statusCalls()).toBe(initial);
  mocks.status = { status: "active", remainingSeconds: 100, progress: 0, todayCount: 0, session: { title: "Old host", status: "active" } };
  await emit("hello");
  const activeCalls = statusCalls();
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(host.querySelector(".time")?.textContent).toBe("1:35");
  expect(statusCalls()).toBe(activeCalls);
});

it.each([-3_600_000, 3_600_000])("counts down correctly when the host clock differs by %i milliseconds", async (skew) => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
  mocks.status = { status: "active", remainingSeconds: 60, progress: 0, todayCount: 0,
    session: { title: "Remote clock", status: "active", durationMin: 1, endsAt: new Date(Date.now() + 60_000 + skew).toISOString() } };
  await mount();
  const initial = statusCalls();
  expect(host.querySelector(".time")?.textContent).toBe("1:00");
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(host.querySelector(".time")?.textContent).toBe("0:59");
  expect(statusCalls()).toBe(initial);
});


it("keeps unsent setup and preset drafts with their original workspace", async () => {
  await mount();
  const title = () => host.querySelector<HTMLInputElement>(".intention input")!;
  const preset = () => host.querySelector<HTMLInputElement>('.custom input[type="text"], .custom input[placeholder]')!;
  const minutes = () => host.querySelector<HTMLInputElement>('.custom input[type="number"]')!;
  const fill = async (input: HTMLInputElement, value: string) => {
    await act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles:true })); });
  };
  await fill(title(), "Draft only for first workspace");
  await fill(preset(), "Original preset draft");
  await fill(minutes(), "65");
  mocks.context.workspace = "local:two";
  await emit("context");
  expect([title().value, preset().value, minutes().value]).toEqual(["", "", "25"]);
  await fill(title(), "Second workspace task");
  await act(async () => host.querySelector<HTMLButtonElement>(".cta")!.click());
  expect(mocks.inputs.filter(call => call.name === "focus.session.start.v1")).toEqual([
    { name:"focus.session.start.v1", input:{ title:"Second workspace task", minutes:50, expectedWorkspace:"local:two" } },
  ]);
  mocks.context.workspace = "local:one";
  await emit("context");
  expect([title().value, preset().value, minutes().value]).toEqual(["Draft only for first workspace", "Original preset draft", "65"]);
});


it("keeps a chosen preset when the list order changes", async () => {
  const selected = { title:"Long review", minutes:70 };
  const defaultPreset = { title:"Quick review", minutes:25 };
  mocks.presets = [defaultPreset, selected];
  await mount();
  const chosen = () => host.querySelector<HTMLButtonElement>(".duration[aria-pressed=true]")?.title;
  await act(() => host.querySelector<HTMLButtonElement>('.duration[title="Long review"]')!.click());
  expect(chosen()).toBe(selected.title);
  mocks.presets = [selected, defaultPreset];
  await emit("storage.changed", changed("focus.presets"));
  expect(chosen()).toBe(selected.title);
  expect(host.querySelector(".cta")?.textContent).toContain("Start 70m focus");
});

it("does not display a superseded completion while the current Focus timer is rechecked", async () => {
  mocks.status = { status: "active", remainingSeconds: 60, progress: 0, todayCount: 0,
    session: { title: "Current block", status: "active" } };
  await mount();
  const before = statusCalls();
  let finishOld = (_s: Record<string, unknown>) => {};
  let finishCurrent = (_s: Record<string, unknown>) => {};
  mocks.delayed = new Promise(resolve => { finishOld = resolve; });
  await emit("storage.changed", changed("focus.session"));
  expect(statusCalls()).toBe(before + 1);
  mocks.delayed = new Promise(resolve => { finishCurrent = resolve; });
  await emit("storage.changed", changed("focus.session"));
  const completed = (summary: string) => ({
    status: "idle", remainingSeconds: 0, progress: 1, todayCount: 1,
    session: { status: "completed" }, lastDigest: { summary },
  });
  await act(async () => { finishOld(completed("Superseded completion")); });
  await vi.waitFor(() => expect(statusCalls()).toBe(before + 2));
  expect(host.textContent).not.toContain("Superseded completion");
  expect(host.querySelector(".setup")).toBeNull();
  await act(async () => { finishCurrent(completed("Confirmed completion")); });
  await vi.waitFor(() => expect(host.querySelector(".done")?.textContent).toContain("Confirmed completion"));
});

it("does not announce an old workspace's delayed completion", async () => {
  mocks.status = { status:"active", remainingSeconds:60, progress:0, todayCount:0,
    session:{ title:"Original block", status:"active" } };
  await mount();
  let finish!: (status:Record<string, unknown>) => void;
  mocks.delayed = new Promise(resolve => { finish = resolve; });
  await emit("storage.changed", changed("focus.session"));
  mocks.context.workspace = "local:two";
  mocks.status = { status:"idle", remainingSeconds:0, progress:0, todayCount:0 };
  await emit("context");
  await act(async () => {
    finish({ status:"idle", remainingSeconds:0, progress:1, todayCount:1,
      session:{ title:"Original block", status:"completed" }, lastDigest:{ summary:"Old block finished" } });
  });
  await vi.waitFor(() => expect(host.querySelector(".cta")?.textContent).toContain("Start 50m focus"));
  expect(host.textContent).not.toContain("Old block finished");
  expect(host.querySelector(".done")).toBeNull();
});

it("does not start a Focus block on IME confirmation or a repeated Enter", async () => {
  await mount();
  const input = host.querySelector<HTMLInputElement>("input[placeholder^='What will you work on']")!;
  const count = () => mocks.inputs.filter(x => x.name === "focus.session.start.v1");
  await act(() => {
    input.value = "日本語で作業";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }));
    const confirming = new KeyboardEvent("keydown", { key: "Enter", isComposing: false, bubbles: true });
    Object.defineProperty(confirming, "keyCode", { value: 229 });
    input.dispatchEvent(confirming);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true }));
  });
  expect(count()).toHaveLength(0);
  await act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(count()).toEqual([{ name: "focus.session.start.v1", input: { title: "日本語で作業", minutes: 50, expectedWorkspace: "local:one" } }]);
});

it("does not keep toggling a Focus timer when Space is held", async () => {
  mocks.status = { status: "active", remainingSeconds: 600, progress: 0.2, todayCount: 1, session: { title: "Test block", status: "active", startedAt: new Date().toISOString(), endsAt: new Date(Date.now() + 600000).toISOString() } };
  await mount();
  const timer = host.querySelector<HTMLElement>("[aria-label='Focus timer']")!;
  await act(() => {
    timer.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", key: " ", bubbles: true, cancelable: true }));
    timer.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", key: " ", repeat: true, bubbles: true, cancelable: true }));
  });
  expect(mocks.calls.filter(name => name === "focus.session.pause.v1")).toHaveLength(1);
});

it("submits one Focus start for rapid Enter and click, keeping the intention if refused", async () => {
  let refuse!: (error: Error) => void;
  const held = new Promise((_resolve, reject) => { refuse = reject; });
  mocks.starting = held;
  await mount();
  const title = host.querySelector<HTMLInputElement>("input[placeholder^='What will you work on']")!;
  const start = host.querySelector<HTMLButtonElement>(".setup .cta")!;
  await act(() => {
    title.value = "Review deployment notes";
    title.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const count = () => mocks.inputs.filter(x => x.name === "focus.session.start.v1");
  try {
    await act(() => {
      title.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      start.click();
    });
    expect(count()).toHaveLength(1);
    expect(start.disabled).toBe(true);
    expect(title.readOnly).toBe(true);
  } finally {
    await act(async () => { refuse(new Error("Start was refused.")); await held.catch(() => {}); });
  }
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Start was refused.");
  const currentStart = () => host.querySelector<HTMLButtonElement>(".setup .cta")!;
  const currentTitle = host.querySelector<HTMLInputElement>(".intention input")!;
  expect(currentTitle.value).toBe("Review deployment notes");
  await vi.waitFor(() => expect(currentStart().disabled).toBe(false));
  expect(currentTitle.readOnly).toBe(false);
  mocks.starting = undefined;
  await act(() => { currentStart().click(); });
  expect(count().map(x => x.input)).toEqual(Array(2).fill({ title: "Review deployment notes", minutes: 50, expectedWorkspace: "local:one" }));
});

it("sends the displayed Focus block with Cancel and refreshes if it changed", async () => {
  const startedAt = "2026-12-08T14:00:00.000Z", endsAt = "2026-12-08T14:25:00.000Z";
  mocks.status = { status: "active", remainingSeconds: 600, progress: 0.2, todayCount: 0,
    session: { title: "Old block", status: "active", startedAt, endsAt } };
  await mount();
  mocks.status = { ...mocks.status, session: { title: "New block", status: "active", startedAt: "2026-12-08T14:00:01.000Z", endsAt } };
  mocks.refusals.set("focus.session.cancel.v1", new Error("The focus block changed. Check the timer and try again."));
  const cancel = [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Cancel")!;
  await act(() => { cancel.click(); });
  expect(mocks.inputs.filter(x => x.name === "focus.session.cancel.v1")).toEqual([
    { name: "focus.session.cancel.v1", input: { expectedWorkspace: "local:one", expectedTimer: { startedAt, endsAt, status: "active" } } },
  ]);
  await vi.waitFor(() => expect(host.querySelector(".intent")?.textContent).toBe("New block"));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("The focus block changed.");
});

it("keeps a typed preset private until saving can build on a verified list", async () => {
  mocks.refusals.set("focus.presets.list.v1", new Error("Fixture read refused"));
  await mount();
  const presetName = host.querySelector<HTMLInputElement>('.custom input[placeholder]')!;
  const save = host.querySelector<HTMLButtonElement>(".custom .sec-btn")!;
  await act(() => {
    presetName.value = "My new preset";
    presetName.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(save.disabled).toBe(true);
  expect(host.textContent).toContain("Could not load presets");
  await act(() => { save.click(); });
  const writes = () => mocks.inputs.filter(call => call.name === "focus.presets.save.v1");
  expect(writes()).toEqual([]);

  mocks.refusals.delete("focus.presets.list.v1");
  const initialCalls = mocks.calls.length;
  const retry = [...need(host.querySelector(".custom"), "preset form").querySelectorAll("button")].find(button => button.textContent === "Try again")!;
  await act(() => { retry.click(); });
  await vi.waitFor(() => expect(save.disabled).toBe(false));
  expect(mocks.calls.slice(initialCalls)).toEqual(["focus.presets.list.v1"]);
  expect(presetName.value).toBe("My new preset");
  await act(() => { save.click(); save.click(); });
  expect(writes()).toEqual([{ name: "focus.presets.save.v1", input: {
    expectedWorkspace: "local:one", expectedPresets: [{ title: "Deep work", minutes: 50 }],
    presets: [{ title: "My new preset", minutes: 25 }, { title: "Deep work", minutes: 50 }],
  } }]);
});

it("preserves the custom preset if another view changed the saved list", async () => {
  await mount();
  const title = host.querySelector<HTMLInputElement>('.custom input[placeholder]')!;
  const save = () => host.querySelector<HTMLButtonElement>(".custom-row button")!;
  await act(() => { title.value = "Keep my draft"; title.dispatchEvent(new Event("input", { bubbles: true })); });
  mocks.refusals.set("focus.presets.save.v1", new Error("Saved presets changed. Check them before trying again."));
  await act(() => { save().click(); });
  await vi.waitFor(() => expect(host.textContent).toContain("Saved presets changed"));
  expect(title.value).toBe("Keep my draft");
  expect(save().disabled).toBe(true);
  const requests = () => mocks.inputs.filter(call => call.name === "focus.presets.save.v1");
  expect(requests()).toHaveLength(1);
  mocks.refusals.delete("focus.presets.save.v1");
  mocks.presets = [{ title: "Other view", minutes: 30 }];
  const retry = [...need(host.querySelector(".custom"), "preset form").querySelectorAll("button")].find(button => button.textContent === "Try again")!;
  await act(() => { retry.click(); });
  await vi.waitFor(() => expect(save().disabled).toBe(false));
  expect(requests()).toHaveLength(1);
  await act(() => { save().click(); });
  expect(requests()[1]?.input).toEqual({
    presets: [{ title: "Keep my draft", minutes: 25 }, { title: "Other view", minutes: 30 }],
    expectedPresets: [{ title: "Other view", minutes: 30 }], expectedWorkspace: "local:one",
  });
});

it("saves the current Focus preset fields before the controls repaint", async () => {
  await mount();
  const name = need(host.querySelector<HTMLInputElement>('.custom input[placeholder]'), "name");
  const minutes = need(host.querySelector<HTMLInputElement>('.custom input[type="number"]'), "minutes");
  const save = need([...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Save"), "save");
  const fill = (el: HTMLInputElement, value: string) => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); };
  await act(() => { fill(name, "Old draft"); fill(minutes, "25"); });
  await act(() => { fill(name, "Design review"); fill(minutes, "55"); save.click(); save.click(); });
  expect(mocks.inputs.filter(call => call.name === "focus.presets.save.v1")).toEqual([{
    name: "focus.presets.save.v1", input: {
      expectedWorkspace: "local:one", expectedPresets: [{ title: "Deep work", minutes: 50 }],
      presets: [{ title: "Deep work", minutes: 50 }, { title: "Design review", minutes: 55 }],
    },
  }]);
  await vi.waitFor(() => expect(host.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.title).toBe("Design review"));
});

it("saves only a finished custom preset name", async () => {
  await mount();
  const input = need(host.querySelector<HTMLInputElement>(".custom-row input[placeholder]"), "preset name");
  const minutes = need(host.querySelector<HTMLInputElement>(".custom-row input[type=number]"), "preset minutes");
  const save = need(host.querySelector<HTMLButtonElement>(".custom-row button"), "save preset");
  const saves = () => mocks.inputs.filter(x => x.name === "focus.presets.save.v1");
  await act(() => {
    input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    input.value = "執";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    minutes.value = "45";
    minutes.dispatchEvent(new Event("input", { bubbles: true }));
    save.click();
  });
  expect(saves()).toEqual([]);
  await act(() => {
    input.value = "執筆時間";
    input.dispatchEvent(new Event("compositionend", { bubbles: true }));
    save.click();
    save.click();
  });
  expect(saves()).toEqual([{ name: "focus.presets.save.v1", input: {
    presets: [{ title: "執筆時間", minutes: 45 }, { title: "Deep work", minutes: 50 }],
    expectedPresets: [{ title: "Deep work", minutes: 50 }], expectedWorkspace: "local:one",
  } }]);
  await vi.waitFor(() => expect(host.querySelector(".setup .cta")?.textContent).toContain("Start 45m focus"));
});

it("keeps the next custom preset draft after an earlier save finishes", async () => {
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  mocks.savingPreset = held;
  await mount();
  const name = host.querySelector<HTMLInputElement>('.custom input[placeholder]');
  const minutes = host.querySelector<HTMLInputElement>('.custom input[type="number"]');
  const save = host.querySelector<HTMLButtonElement>(".custom-row button");
  if (!name || !minutes || !save) throw new Error("Missing preset controls");
  const fill = (field: HTMLInputElement, value: string) => {
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const writes = () => mocks.inputs.filter(call => call.name === "focus.presets.save.v1");
  await act(() => { fill(name, "First preset"); fill(minutes, "40"); });
  await act(() => {
    save.click();
    fill(name, "Next preset");
    fill(minutes, "65");
  });
  await act(async () => { finish(); await held; });
  expect(name.value).toBe("Next preset");
  expect(minutes.value).toBe("65");
  expect(writes()).toHaveLength(1);
  expect(writes()[0]?.input).toMatchObject({ presets: expect.arrayContaining([{ title: "First preset", minutes: 40 }]) });
  await act(async () => { save.click(); });
  expect(writes()[1]?.input).toMatchObject({ presets: expect.arrayContaining([
    { title: "First preset", minutes: 40 }, { title: "Next preset", minutes: 65 },
  ]) });
});

it.each([false, true])("uses the deliberate preset choice after a held save (new choice: %s)", async (changed) => {
  let finish!: () => void;
  const held = new Promise<void>(resolve => { finish = resolve; });
  mocks.savingPreset = held;
  mocks.presets = [{ title: "Short", minutes: 25 }, { title: "Long", minutes: 50 }];
  await mount();
  const name = host.querySelector<HTMLInputElement>('.custom input[placeholder]')!;
  const minutes = host.querySelector<HTMLInputElement>('.custom input[type="number"]')!;
  const click = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label)!;
  const fill = (el: HTMLInputElement, value: string) => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); };
  await act(() => { fill(name, "Saved custom"); fill(minutes, "35"); });
  await act(() => click("Save").click());
  expect(mocks.calls.filter(name => name === "focus.presets.save.v1")).toHaveLength(1);
  if (changed) await act(() => host.querySelector<HTMLButtonElement>('button[title="Long"]')!.click());
  await act(async () => { finish(); await held; });
  await vi.waitFor(() => expect(host.textContent).toContain("35m"));
  const chosen = changed ? 50 : 35;
  expect(host.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.title).toBe(changed ? "Long" : "Saved custom");
  expect(name.value).toBe("");
  await act(() => click(`Start ${chosen}m focus`).click());
  expect(mocks.inputs.filter(call => call.name === "focus.session.start.v1")).toEqual([
    expect.objectContaining({ input: expect.objectContaining({ minutes: chosen }) }),
  ]);
});
it.each(["Pause", "Finish early"] as const)("sends only the first Focus timer action: %s", async first => {
  const startedAt = new Date().toISOString(), endsAt = new Date(Date.now() + 600000).toISOString();
  mocks.status = { status: "active", remainingSeconds: 600, progress: 0.2, todayCount: 0,
    session: { title: "Test block", status: "active", startedAt, endsAt } };
  const method = first === "Pause" ? "focus.session.pause.v1" : "focus.session.complete.v1";
  let refuse!: (error: Error) => void;
  const held = new Promise((_resolve, reject) => { refuse = reject; });
  mocks.controlling.set(method, held);
  await mount();
  const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === label) as HTMLButtonElement;
  const actions = () => mocks.inputs.filter(x => /^focus\.session\.(pause|complete|cancel)\.v1$/.test(x.name));
  try {
    await act(() => { button(first).click(); button(first).click(); button("Cancel").click(); });
    expect(actions().map(x => x.name)).toEqual([method]);
    expect(button("Cancel").disabled).toBe(true);
  } finally {
    await act(async () => { refuse(new Error("Fixture refused the action.")); await held.catch(() => {}); });
  }
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Fixture refused the action.");
  expect(button("Cancel").disabled).toBe(false);
  await act(() => { button("Cancel").click(); });
  expect(actions().map(x => x.name)).toEqual([method, "focus.session.cancel.v1"]);
});

it("starts once with the current intention and chosen duration before repaint", async () => {
  mocks.presets = [{ title: "Short", minutes: 25 }, { title: "Deep work", minutes: 50 }];
  await mount();
  const title = host.querySelector<HTMLInputElement>('input[placeholder="What will you work on? (optional)"]');
  const long = host.querySelector<HTMLButtonElement>('button.duration[title="Deep work"]');
  const start = host.querySelector<HTMLButtonElement>(".cta");
  if (!title || !long || !start) throw new Error("Focus start controls missing");
  await act(() => {
    title.value = "Read the release notes";
    title.dispatchEvent(new Event("input", { bubbles: true }));
    long.click();
    start.click(); start.click();
  });
  expect(mocks.inputs.filter(call => call.name === "focus.session.start.v1")).toEqual([
    { name: "focus.session.start.v1", input: { title: "Read the release notes", minutes: 50, expectedWorkspace: "local:one" } },
  ]);
});

it("checks a changed Focus session before opening its Capital hour", async () => {
  const completed = (linkedHourId: string) => ({
    status: "idle", remainingSeconds: 0, progress: 1, todayCount: 1,
    session: { status: "completed", linkedHourId },
  });
  mocks.status = completed("old-hour");
  await mount();
  const closeOut = () => need([...host.querySelectorAll("button")].find(
    button => button.textContent?.includes("Close out hour in Capital")), "Capital close-out");
  const old = closeOut();
  let finish = (_status: Record<string, unknown>) => {};
  mocks.delayed = new Promise(resolve => { finish = resolve; });
  await act(async () => { mocks.listeners.get("storage.changed")?.(changed("focus.session")); old.click(); });
  expect(mocks.openView).not.toHaveBeenCalled();
  expect(closeOut().disabled).toBe(true);
  await act(async () => { finish(completed("current-hour")); });
  await vi.waitFor(() => expect(closeOut().disabled).toBe(false));
  closeOut().click();
  expect(mocks.openView).toHaveBeenCalledExactlyOnceWith({
    app: "dev.mini.capital", view: "main", params: { closeHourId: "current-hour" },
  });
});

it("opens the completed hour in Capital only from its original Focus workspace", async () => {
  const completed = (linkedHourId: string) => ({
    status: "idle", remainingSeconds: 0, progress: 1, todayCount: 1,
    session: { status: "completed", linkedHourId },
  });
  const closeOut = () => need([...host.querySelectorAll("button")].find(
    button => button.textContent?.includes("Close out hour in Capital")), "Capital close-out");
  mocks.status = completed("first-hour");
  await mount();
  const old = closeOut();
  old.click();
  expect(mocks.openView).toHaveBeenCalledExactlyOnceWith({
    app: "dev.mini.capital", view: "main", params: { closeHourId: "first-hour" },
  });
  mocks.openView.mockClear();
  await act(async () => {
    mocks.context.workspace = "local:two";
    old.click();
    mocks.status = completed("second-hour");
    mocks.listeners.get("context")?.({});
    old.click();
  });
  expect(mocks.openView).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(closeOut()).toBeTruthy());
  closeOut().click();
  expect(mocks.openView).toHaveBeenCalledExactlyOnceWith({
    app: "dev.mini.capital", view: "main", params: { closeHourId: "second-hour" },
  });
});

it.each(["start", "pause"] as const)("requires a confirmed Focus timer status before %s", async action => {
  if (action === "pause") {
    mocks.status = { status: "active", remainingSeconds: 60, progress: .5, todayCount: 2,
      session: { title: "Existing timer", status: "active", startedAt: "start", endsAt: "end" } };
    await mount();
  }
  mocks.refusals.set("focus.session.status.v1", new Error("Synthetic timer status failure"));
  if (action === "start") await mount(); else await emit("storage.changed", changed("focus.session"));
  const cta = need(host.querySelector<HTMLButtonElement>(".cta"), "Focus action");
  const writes = () => mocks.calls.filter(name => name === `focus.session.${action}.v1`);
  await act(() => {
    cta.click();
    const keyboard = action === "pause" ? host.querySelector('section[aria-label="Focus timer"]') : host.querySelector(".intention input");
    keyboard?.dispatchEvent(new KeyboardEvent("keydown", { key: action === "pause" ? " " : "Enter", code: action === "pause" ? "Space" : "Enter", bubbles: true }));
  });
  expect(writes()).toEqual([]);
  expect(cta.disabled).toBe(true);
  expect(host.textContent).toContain(action === "pause" ? "Last confirmed" : "Could not check Focus timer");
  const retry = need([...host.querySelectorAll("button")].find(b => b.textContent === "Try again"), "Focus status retry");
  mocks.refusals.delete("focus.session.status.v1");
  mocks.calls = [];
  await act(async () => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(cta.disabled).toBe(false));
  expect(mocks.calls).toEqual(["focus.session.status.v1"]);
  await act(() => cta.click());
  expect(writes()).toHaveLength(1);
});

it("keeps the last Focus history visible and retries a failed history read without touching the timer", async () => {
  const action = "focus.session.digest.v1";
  const stored = (id: string, title: string) => ({ id, title, focusedMin: 25, completedAt: "2026-12-12T10:30:00Z" });
  mocks.digests = [stored("old", "Last confirmed block")];
  await mount();
  expect(host.textContent).toContain("Last confirmed block");
  mocks.refusals.set(action, new Error("History unavailable"));
  await act(async () => {
    mocks.listeners.get("storage.changed")?.({ appId:"dev.mini.focus", workspace:"local:one", key:"focus.digests" });
    await Promise.resolve();
  });
  await vi.waitFor(() => expect(host.querySelector(".recent [role=alert]")?.textContent).toContain("History unavailable"));
  expect(host.textContent).toContain("Last confirmed block");
  const retry = need([...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Try again"), "history retry");
  mocks.refusals.delete(action);
  mocks.digests = [stored("new", "Recovered latest block")];
  mocks.calls = [];
  await act(async () => { retry.click(); retry.click(); await Promise.resolve(); });
  await vi.waitFor(() => expect(host.textContent).toContain("Recovered latest block"));
  expect(host.textContent).not.toContain("History unavailable");
  expect(mocks.calls).toEqual([action]);
});

describe("Focus calm setup", () => {
  it("hides the stats line until a block is done today and drops the duplicate target", async () => {
    mocks.status = { status: "idle", remainingSeconds: 0, progress: 0, todayCount: 0 };
    await mount();
    expect(host.querySelector(".stats")).toBeNull();
    render(null, host);
    mocks.status = { status: "idle", remainingSeconds: 0, progress: 0, todayCount: 1 };
    await mount();
    expect(host.querySelector(".stats")?.textContent).toBe("1 block completed today");
    expect(host.querySelector(".sep")).toBeNull();
  });

  it("shows one alert when status, presets and history all fail, and one Try again re-reads each once", async () => {
    mocks.digests = [{ id: "a", title: "Old", focusedMin: 25, completedAt: "2026-12-12T10:30:00Z" }];
    for (const name of ["focus.session.status.v1", "focus.presets.list.v1", "focus.session.digest.v1"]) mocks.refusals.set(name, new Error(`${name} failed`));
    await mount();
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Could not check Focus timer");
    const retry = need([...host.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Try again"), "Try again");
    mocks.refusals.clear();
    mocks.calls = [];
    await act(async () => { retry.click(); await Promise.resolve(); });
    await vi.waitFor(() => expect(host.querySelectorAll('[role="alert"]')).toHaveLength(0));
    expect([...mocks.calls].sort()).toEqual(["focus.presets.list.v1", "focus.session.digest.v1", "focus.session.status.v1"]);
  });

  it("answers a bad custom preset under its own fields and opens them, with no alert at the top", async () => {
    await mount();
    const custom = need(host.querySelector<HTMLDetailsElement>(".custom"), "preset form");
    expect(custom.open).toBe(false);
    const mins = need(custom.querySelector<HTMLInputElement>(".mins input"), "minutes");
    await act(() => { mins.value = "5"; mins.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { need(custom.querySelector<HTMLButtonElement>(".custom-row button"), "save").click(); });
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(custom.querySelector('.custom-error[role="alert"]')?.textContent).toBe("Choose 10 to 180 minutes.");
    expect(custom.open).toBe(true);
    expect(mocks.calls).not.toContain("focus.presets.save.v1");
  });

  it("names the Space shortcut on the timer and keeps the hint in place for focus", async () => {
    mocks.status = { status: "active", remainingSeconds: 600, progress: .2, todayCount: 1, session: { title: "Write spec", status: "active", durationMin: 50 } };
    await mount();
    const timer = need(host.querySelector('section[aria-label="Focus timer"]'), "timer");
    expect(timer.getAttribute("aria-keyshortcuts")).toBe("Space");
    expect(timer.querySelector(".hint")).not.toBeNull();
    expect(timer.querySelector(".dial")?.getAttribute("title")).toBe("50 min block");
  });
});

describe("whenShort", () => {
  const now = new Date(2026, 11, 12, 18, 0).getTime();
  const at = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).toISOString();
  it("reads today, yesterday, a weekday in the last week, then a short date", () => {
    expect(whenShort(at(12, 10, 30), now)).toBe(`Today ${timeOfDay(new Date(2026, 11, 12, 10, 30).getTime())}`);
    expect(whenShort(at(11, 9, 10), now)).toBe(`Yesterday ${timeOfDay(new Date(2026, 11, 11, 9, 10).getTime())}`);
    expect(whenShort(at(7, 16, 20), now)).toMatch(new RegExp(`^\\S+ ${timeOfDay(new Date(2026, 11, 7, 16, 20).getTime())}$`));
    expect(whenShort(at(1, 8, 0), now)).toBe(new Date(2026, 11, 1).toLocaleDateString([], { month: "short", day: "numeric" }));
  });

  it("shows the short time on a recent row and keeps the full stamp in its title", async () => {
    mocks.digests = [{ id: "a", title: "Old", focusedMin: 25, completedAt: "2026-12-12T10:30:00Z" }];
    await mount();
    const time = need(host.querySelector<HTMLTimeElement>(".recent time"), "recent time");
    expect(time.title).toBe(new Date("2026-12-12T10:30:00Z").toLocaleString());
    expect(time.textContent).toBe(whenShort("2026-12-12T10:30:00Z"));
  });
});

it("identifies two same-duration presets by name without starting a Focus timer", async () => {
  hostInShell(false);
  mocks.presets = [
    { title: "Deep work", minutes: 25 },
    { title: "Code review", minutes: 25 },
    { title: "Quiet reading", minutes: 50 },
  ];
  await mount();
  const chips = [...host.querySelectorAll<HTMLButtonElement>("button.duration")];
  expect(chips.pop()?.textContent).toBe("Other"); // a length for one block (onceLength.ui.test.tsx)
  expect(chips.map(chip => chip.textContent?.trim())).toEqual(["25m", "25m", "50m"]);
  expect(chips.map(chip => chip.getAttribute("aria-label"))).toEqual(["25m, Deep work", "25m, Code review", "50m, Quiet reading"]);
  expect(chips.map(chip => chip.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
  const before = [...mocks.inputs];
  const next = need(chips[1], "Code review preset");
  next.focus();
  await act(() => next.click());
  expect(document.activeElement).toBe(next);
  expect(chips.map(chip => chip.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"]);
  expect(host.querySelector(".dial-caption")?.textContent).toBe("Code review");
  expect(host.querySelector(".cta")?.textContent).toContain("Start 25m focus");
  expect(mocks.inputs).toEqual(before);
  expect(mocks.did).toEqual([]);
  expect(mocks.openView).not.toHaveBeenCalled();
});
