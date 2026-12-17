// @vitest-environment happy-dom
// A scheduled session's time left under the live bar: "12 min left" with a slim line, "Almost out of time" near the end,
// and one calm "Time is up" line at it. A session with no end time shows none of it.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endsView, nextEndsTick, type Opening } from "../src/model";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({
  room: undefined as unknown,
  snap: undefined as unknown as Record<string, unknown>,
  listeners: new Set<() => void>(),
}));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: {
        scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }),
        onScope: () => () => {},
        room: async () => fx.room,
      },
      settings: {},
      on: () => () => {},
      ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => fx.snap,
      subscribe: (f: () => void) => { fx.listeners.add(f); return () => { fx.listeners.delete(f); }; },
      close() {},
      start: vi.fn(async () => ({ ok: true })),
      spotlight: vi.fn(async () => ({ ok: true })),
      lookAt: vi.fn(),
      end: vi.fn(async () => ({ ok: true })),
      takeOver: vi.fn(async () => ({ ok: true })),
      passHost: vi.fn(async () => ({ ok: true })),
      setTimer: vi.fn(async () => ({ ok: true })),
      clearTimer: vi.fn(async () => ({ ok: true })),
      raiseHand: vi.fn(() => true),
      react: vi.fn(() => true),
    }),
  };
});

const by = { id: "me", name: "Rico" };
const me = { id: "me", name: "Rico", hue: null, me: true, host: false, hand: null, reaction: null, focus: null };
const idle = (): Record<string, unknown> => ({
  state: null, phase: "idle", people: [me], hands: [], bursts: [],
  me: { id: "me", name: "Rico", hand: false, host: false },
  hostHere: false, canStart: true, canControl: false, canTakeOver: false,
});
const hosting = (spotlight: string | null = null): Record<string, unknown> => ({
  ...idle(), phase: "live", canStart: false, canControl: true,
  state: { title: "Offsite ideas", kind: "brainstorm", host: { id: "me", name: "Rico" }, startedAt: 1, endedAt: null, timer: null, spotlight },
  me: { id: "me", name: "Rico", hand: false, host: true },
});

type Row = { id: string; value: unknown; pending?: boolean };

function fakeRoom(entries: Row[]) {
  type Listener = (e: { status: CollabStatus }) => void;
  const watch = new Set<Listener>();
  const status: CollabStatus = "live";
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by },
    status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [],
    setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: Listener) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb({ status }); },
    get: (id: string) => entries.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 16, 15, 0);
const scheduled: Opening = { session: "x1", title: "Offsite ideas", kind: "brainstorm", starts: T0, ends: T0 + 30 * MIN };

let root: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers({ now: T0 + 18 * MIN, toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  root = document.body.appendChild(document.createElement("div"));
  fx.snap = idle();
  fx.listeners.clear();
});
afterEach(async () => {
  vi.useRealTimers();
  await act(() => render(null, root));
  root.remove();
});

async function open(opening: Opening) {
  fx.room = fakeRoom([]);
  await act(async () => { render(<Session opening={opening} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}
const live = (snap: Record<string, unknown>) => act(() => { fx.snap = snap; for (const f of fx.listeners) f(); });
const line = () => root.querySelector<HTMLElement>(".session-time");
const fill = () => root.querySelector<HTMLElement>(".session-time-line > span");
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe("endsView", () => {
  it("says the time left in words, with the share of the planned time that is left", () => {
    expect(endsView(0, 30 * MIN, 18 * MIN)).toEqual({ text: "12 min left", share: 0.4, tone: "ok" });
    expect(endsView(0, 30 * MIN, 0).share).toBe(1);
    // Started early: the line is full, not over-full.
    expect(endsView(10 * MIN, 30 * MIN, 0).share).toBe(1);
  });

  it("says Almost out of time under two minutes, and Time is up at the end", () => {
    expect(endsView(0, 30 * MIN, 28 * MIN)).toMatchObject({ text: "2 min left", tone: "ok" });
    expect(endsView(0, 30 * MIN, 28 * MIN + 1)).toMatchObject({ text: "Almost out of time · 2 min left", tone: "low" });
    expect(endsView(0, 30 * MIN, 29.5 * MIN)).toMatchObject({ text: "Almost out of time · 1 min left", tone: "low" });
    expect(endsView(0, 30 * MIN, 30 * MIN)).toEqual({ text: "Time is up", share: 0, tone: "up" });
    expect(endsView(0, 30 * MIN, 40 * MIN).tone).toBe("up");
    for (const n of [0, 18, 28.5, 30, 40]) expect(endsView(0, 30 * MIN, n * MIN).text).not.toContain("!");
  });

  it("ticks when the words change: on each whole minute before the end, then not at all", () => {
    expect(nextEndsTick(30 * MIN, 18 * MIN)).toBe(MIN);
    expect(nextEndsTick(30 * MIN, 18 * MIN + 15_000)).toBe(45_000);
    expect(nextEndsTick(30 * MIN, 29.5 * MIN)).toBe(30_000);
    expect(nextEndsTick(30 * MIN, 30 * MIN)).toBeNull();
  });
});

it("shows the time left under the bar only while a scheduled session runs", async () => {
  await open(scheduled);
  expect(line()).toBeNull();
  await live(hosting());
  expect(line()?.textContent).toContain("12 min left");
  expect(line()?.dataset.tone).toBe("ok");
  expect(fill()?.style.transform).toBe("scaleX(0.4)");
  expect(fill()?.parentElement?.getAttribute("aria-hidden")).toBe("true");
  expect(line()?.title).toMatch(/^Planned to end at /);
  await live({ ...idle(), phase: "ended", state: { ...(hosting().state as object), endedAt: T0 + 20 * MIN } });
  expect(line()).toBeNull();
});

it("has no time line for a session with no end time", async () => {
  await open({ session: "x1", title: "Offsite ideas", kind: "brainstorm" });
  await live(hosting());
  expect(root.querySelector(".live-bar")).not.toBeNull();
  expect(line()).toBeNull();
});

it("moves on each minute, says Almost out of time near the end, then one calm Time is up line", async () => {
  await open(scheduled);
  await live(hosting());
  await wait(MIN);
  expect(line()?.textContent).toContain("11 min left");
  expect(fill()?.style.transform).toBe(`scaleX(${11 / 30})`);
  await wait(9 * MIN);
  expect(line()?.textContent).toContain("2 min left");
  expect(line()?.dataset.tone).toBe("ok");
  await wait(MIN);
  expect(line()?.dataset.tone).toBe("low");
  expect(line()?.textContent).toContain("Almost out of time · 1 min left");
  expect(line()?.querySelector("[role=status]")?.textContent).toBe("Almost out of time");
  await wait(MIN);
  expect(line()?.dataset.tone).toBe("up");
  expect(line()?.querySelector(".session-time-text")?.textContent).toBe("Time is up");
  expect(fill()).toBeNull();
  expect(line()?.querySelector("[role=status]")?.textContent).toBe("Time is up");
  // Nothing else appears: no banner, and the line stays as it is.
  expect(root.querySelector(".creative-notice")).toBeNull();
  await wait(5 * MIN);
  expect(line()?.querySelector(".session-time-text")?.textContent).toBe("Time is up");
});
