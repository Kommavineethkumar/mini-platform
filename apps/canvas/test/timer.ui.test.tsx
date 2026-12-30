// @vitest-environment happy-dom
// Board timer (Labs, timer.ts and TimerPill.tsx): the switch, what travels in presence, which clock shows, and what
// the clock says and offers.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabPeer } from "@mini/types";
import { liveOf } from "../src/collab";
import { addMinute, clock, liveTimer, MINUTE, newTimer, shownTimer, spoken, TIMER_MAX_MS, TIMER_UP_MS, timerLab } from "../src/timer";
import { TimerPill } from "../src/TimerPill";

const peer = (o: Partial<CollabPeer> & { live?: unknown }): CollabPeer => ({ id: "u1", name: "Ana", hue: 10, ...o }) as unknown as CollabPeer;
const T0 = 1_000_000;

describe("Board timer: rules", () => {
  it("is off unless the setting is exactly true", () => {
    expect(timerLab(undefined)).toBe(false);
    expect(timerLab({ labsTimer: "on" })).toBe(false);
    expect(timerLab({ labsTimer: true })).toBe(true);
  });

  it("travels in presence with the other live parts, and reads back only when well formed", () => {
    expect(liveOf({ timer: { end: 5, len: 3 } })).toEqual({ timer: { end: 5, len: 3 } });
    expect(liveOf({ timer: null })).toBeNull();
    expect(liveTimer(peer({ live: { timer: { end: T0, len: MINUTE } } }))).toEqual({ end: T0, len: MINUTE });
    expect(liveTimer(peer({ live: { timer: { end: T0, len: TIMER_MAX_MS + 1 } } }))).toBeNull();
    expect(liveTimer(peer({ live: { timer: { end: Number.NaN, len: MINUTE } } }))).toBeNull();
    expect(liveTimer(peer({}))).toBeNull();
  });

  it("starts whole minutes, adds a minute, and never runs past an hour", () => {
    expect(newTimer(5, T0)).toEqual({ end: T0 + 5 * MINUTE, len: 5 * MINUTE });
    expect(newTimer(90, T0).len).toBe(TIMER_MAX_MS);
    expect(addMinute({ end: T0 + 30_000, len: 3 * MINUTE }, T0)).toEqual({ end: T0 + 90_000, len: 3 * MINUTE });
    expect(addMinute({ end: T0 - 5000, len: 3 * MINUTE }, T0)).toEqual({ end: T0 + MINUTE, len: 3 * MINUTE });
    expect(addMinute({ end: T0 + TIMER_MAX_MS, len: TIMER_MAX_MS }, T0).end).toBe(T0 + TIMER_MAX_MS);
  });

  it("shows the timer that ends first, keeps it a moment after it runs out, then lets it go", () => {
    const mine = { end: T0 + 5 * MINUTE, len: 5 * MINUTE };
    const ana = peer({ live: { timer: { end: T0 + MINUTE, len: 3 * MINUTE } } });
    expect(shownTimer(mine, [ana], T0)).toMatchObject({ who: "Ana", mine: false, hue: 10, end: T0 + MINUTE });
    expect(shownTimer(mine, [ana], T0 + MINUTE + TIMER_UP_MS - 1)?.who).toBe("Ana");
    expect(shownTimer(mine, [ana], T0 + MINUTE + TIMER_UP_MS)).toMatchObject({ who: "You", mine: true });
    expect(shownTimer(null, [], T0)).toBeNull();
  });

  it("reads the time as a clock, and says it in words", () => {
    expect(clock(272_000)).toBe("4:32");
    expect(clock(1)).toBe("0:01");
    expect(clock(-5)).toBe("0:00");
    expect(spoken(5 * MINUTE)).toBe("5 minutes");
    expect(spoken(MINUTE)).toBe("1 minute");
    expect(spoken(30_000)).toBe("30 seconds");
  });
});

describe("Board timer: on screen", () => {
  let root: HTMLDivElement;
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0); root = document.createElement("div"); document.body.append(root); });
  afterEach(() => { render(null, root); root.remove(); vi.useRealTimers(); });

  it("counts down your own timer, with a minute more and a stop beside it", () => {
    const onAdd = vi.fn(), onStop = vi.fn();
    act(() => { render(h(TimerPill, { mine: newTimer(3, T0), peers: [], onAdd, onStop }), root); });
    const pill = root.querySelector<HTMLElement>(".timer-pill");
    expect(pill?.getAttribute("aria-label")).toBe("Your timer");
    expect(root.querySelector(".timer-time")?.textContent).toBe("3:00");
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Your timer: 3 minutes.");
    act(() => { vi.advanceTimersByTime(28_000); });
    expect(root.querySelector(".timer-time")?.textContent).toBe("2:32");
    const [add, stop] = [...root.querySelectorAll<HTMLButtonElement>(".timer-btn")];
    expect([add?.getAttribute("aria-label"), stop?.getAttribute("aria-label")]).toEqual(["Add a minute", "Stop the timer"]);
    act(() => { add?.click(); stop?.click(); });
    expect(onAdd).toHaveBeenCalledOnce();
    expect(onStop).toHaveBeenCalledOnce();
  });

  it("shows a teammate's timer as they see it when the two computers' clocks are minutes apart", () => {
    const pill = (at: number, off: number) => act(() => { render(h(TimerPill, { mine: null, peers: [peer({ session: "s1", at: at + off, live: { timer: { end: T0 + off + 3 * MINUTE, len: 3 * MINUTE } } })], onAdd: vi.fn(), onStop: vi.fn() }), root); });
    for (const off of [-4 * MINUTE, 0, 4 * MINUTE]) {
      render(null, root); vi.setSystemTime(T0 + 300);
      pill(T0, off);
      expect(root.querySelector(".timer-time")?.textContent).toBe("3:00");
      act(() => { vi.advanceTimersByTime(20_000); });
      // The next heartbeat was a second on its way: that is no change of the clock.
      pill(T0 + 19_300, off);
      expect(root.querySelector(".timer-time")?.textContent).toBe("2:40");
    }
  });

  it("lets a teammate read the exact remaining time without turning ticks into live updates", () => {
    const ana = peer({ live: { timer: { end: T0 + 154_000, len: 5 * MINUTE } } });
    act(() => { render(h(TimerPill, { mine: null, peers: [ana], onAdd: vi.fn(), onStop: vi.fn() }), root); });
    const remaining = () => root.querySelector(".timer-pill > span.sr-only");
    const status = () => root.querySelector('[role="status"]')?.textContent;
    expect(root.querySelector(".timer-time")?.textContent).toBe("2:34");
    expect(remaining()?.textContent).toBe("2 minutes, 34 seconds remaining");
    expect(remaining()?.closest('[role="status"], [aria-live="polite"], [aria-live="assertive"]')).toBeNull();
    expect(status()).toBe("Ana's timer: 5 minutes.");
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(root.querySelector(".timer-time")?.textContent).toBe("2:32");
    expect(remaining()?.textContent).toBe("2 minutes, 32 seconds remaining");
    expect(status()).toBe("Ana's timer: 5 minutes.");
    act(() => { vi.advanceTimersByTime(151_000); });
    expect(remaining()?.textContent).toBe("1 second remaining");
    expect(status()).toBe("Ana's timer: under a minute left.");
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(remaining()).toBeNull();
    expect(status()).toBe("Ana's timer: time's up.");
  });

  it("shows a teammate's timer by name in their colour, without buttons, and says when time is up", () => {
    const ana = peer({ live: { timer: { end: T0 + 61_000, len: 3 * MINUTE } } });
    act(() => { render(h(TimerPill, { mine: null, peers: [ana], onAdd: vi.fn(), onStop: vi.fn() }), root); });
    expect(root.querySelector(".timer-pill")?.getAttribute("data-peer-hue")).toBe("2");
    expect(root.querySelector(".timer-who")?.textContent).toBe("Ana");
    expect(root.querySelectorAll(".timer-btn")).toHaveLength(0);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Ana's timer: under a minute left.");
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(root.querySelector(".timer-pill")?.hasAttribute("data-up")).toBe(true);
    expect(root.querySelector(".timer-time")?.textContent).toBe("Time's up");
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Ana's timer: time's up.");
    act(() => { vi.advanceTimersByTime(TIMER_UP_MS); });
    expect(root.querySelector(".timer-pill")).toBeNull();
  });
});
