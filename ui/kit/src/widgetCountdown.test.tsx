// @vitest-environment happy-dom
// A widget that counts down by itself: what the clock changes in its words, figure and ring, and how rarely a timer runs for it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { applyFrameHidden, countedDown, countedText, countsDownTo, leftText, sampleNow, WidgetBody, WidgetCard, type WgData } from "./index";
import { passedText, untilText } from "./widgetCountdown";

const NOW = 1_800_000_000_000, MIN = 60_000;
const focus = (min = 12, over: Partial<WgData> = {}): WgData => ({ kind: "progress", subtitle: `${min} min left`, progress: { value: 25 - min, max: 25, label: `${min} min left` }, endsAt: NOW + min * MIN, ...over });

describe("the time left, from the clock", () => {
  it("is said in minutes, rounded up, and in seconds only in the last one", () => {
    expect([65 * MIN, 60 * MIN, 11.2 * MIN, MIN, MIN - 1, 4_200, 0].map(leftText)).toEqual(["1 h 5 min", "1 h", "12 min", "1 min", "60 sec", "5 sec", "0 sec"]);
  });
  it("changes only words that say a time left, and says when it is over", () => {
    const at = (t: string, min: number) => countedText(t, NOW + min * MIN, NOW);
    expect(at("12 min left", 7)).toBe("7 min left");
    expect(at("1 h 5 min left", 59)).toBe("59 min left");
    expect(at("Next in 8 min", 0.5)).toBe("Next in 30 sec");
    expect(at("Next in 2 h", 90)).toBe("Next in 1 h 30 min");
    expect(at("8 min to go", 3)).toBe("3 min to go");
    expect(at("Now · 5 min left", 4)).toBe("Now · 4 min left");
    expect(["12 min left", "Next in 8 min", "8 min to go", "Now · 5 min left"].map((t) => at(t, -1))).toEqual(["Time is up", "Next now", "Now", "Now · time is up"]);
    for (const t of ["45 min gap", "12 of 25", "5 min left to read", "Live now", "3 days to go", "2 open"]) expect(at(t, 3)).toBe(t);
  });
  it("moves the figure, the ring and the glance with it, and passes no end on", () => {
    const later = countedDown({ ...focus(), glance: { text: "12 min left", icon: "clock" } }, NOW + 5 * MIN);
    expect(later).toEqual({ kind: "progress", subtitle: "7 min left", progress: { value: 18, max: 25, label: "7 min left" }, glance: { text: "7 min left", icon: "clock" } });
    const next: WgData = { kind: "timeline", value: 8, subtitle: "min to go", items: [], endsAt: NOW + 8 * MIN };
    expect(countedDown(next, NOW + 3 * MIN)).toMatchObject({ value: 5, subtitle: "min to go" });
    expect(countedDown(next, NOW + 7.5 * MIN)).toMatchObject({ value: 30, subtitle: "sec to go" });
    expect(countedDown(next, NOW + 9 * MIN)).toMatchObject({ value: 0, subtitle: "min to go" });
    expect(countedDown({ ...focus(), progress: { value: 13, max: 25, label: "12 min left" } }, NOW + 60 * MIN)).toMatchObject({ progress: { value: 25, max: 25, label: "Time is up" } });
  });
  it("leaves a widget alone that has no end, or shows no time left", () => {
    const steps: WgData = { kind: "progress", progress: { value: 3, max: 8, label: "3 of 8 steps" }, endsAt: NOW };
    const paused: WgData = { kind: "progress", subtitle: "Paused, 12 min left", progress: { value: 13, max: 25 } };
    for (const d of [steps, paused, { kind: "metric", value: 20, unit: "tabs", endsAt: NOW } as WgData]) expect(countedDown(d, NOW)).toBe(d);
    expect([null, undefined, "x", { endsAt: "soon", subtitle: "12 min left" }].map(countsDownTo)).toEqual([null, null, null, null]);
    expect(sampleNow(focus(), NOW)).not.toHaveProperty("endsAt");
  });
});

describe("a row that counts", () => {
  const rows = (items: WgData["items"]): WgData => ({ kind: "list", items });
  it("says how long until it comes, and from a day on the days on the calendar", () => {
    const at = (d: number, h: number, m = 0) => new Date(2026, 9, d, h, m).getTime(), now = at(24, 10);
    expect([at(24, 10, 12), at(24, 12, 5), at(24, 10) + 30_000, at(24, 10), at(25, 9), at(26, 9), at(26, 1), at(31, 10)].map((t) => untilText(t, now))).toEqual(["12 min", "2 h 5 min", "30 sec", "Now", expect.stringMatching(/^2[34] h$/), "2 days", "2 days", "7 days"]);
    expect([0, 65_000, 3_725_000].map(passedText)).toEqual(["0:00", "1:05", "1:02:05"]);
  });
  it("is kept from the clock, down or up, and leaves the others alone", () => {
    const d = rows([{ title: "Tea", badge: "5 min", endsAt: NOW + 5 * MIN }, { title: "Stopwatch", badge: "0:00", since: NOW }, { title: "Eggs", badge: "Paused" }]);
    expect(countedDown(d, NOW + 2 * MIN).items?.map((r) => r.badge)).toEqual(["3 min", "2:00", "Paused"]);
    expect(countedDown(d, NOW + 6 * MIN).items?.[0]?.badge).toBe("Now");
    const still = rows([{ title: "Eggs", badge: "Paused" }]);
    expect(countedDown(still, NOW)).toBe(still);
  });
  it("in a gallery stands still, with its time moved to today", () => {
    const d = sampleNow({ ...rows([{ title: "Tea", badge: "5 min", subtitle: "Every day", endsAt: 5 * MIN }]), updatedAt: MIN }, NOW);
    expect(d.items?.[0]).toMatchObject({ badge: "5 min", subtitle: expect.stringMatching(/ · Every day$/) });
    expect(d.items?.[0]).not.toHaveProperty("endsAt");
  });
});

describe("a widget on the page", () => {
  let root: HTMLElement;
  const show = (d: WgData) => act(() => { render(<WidgetBody data={d} />, root); });
  const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  beforeEach(() => { vi.useFakeTimers({ now: NOW }); root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => { render(null, root); applyFrameHidden(false); }); root.remove(); vi.useRealTimers(); });
  const said = () => root.querySelector(".wv-cap")?.textContent;

  it("a stopwatch in a row moves each second, a reminder's row says its time and moves each minute", () => {
    show({ kind: "list", items: [{ title: "Stopwatch", since: NOW - 300 }, { title: "Tea", subtitle: "Every day", endsAt: NOW + 5 * MIN }] });
    const badges = () => [...root.querySelectorAll(".wv-badge")].map((b) => b.textContent);
    expect(badges()).toEqual(["0:00", "5 min"]);
    pass(700); expect(badges()).toEqual(["0:01", "5 min"]);
    pass(MIN); expect(badges()).toEqual(["1:01", "4 min"]);
    expect(root.querySelectorAll(".wv-sub")[0]?.textContent).toMatch(/\d:\d\d.* · Every day$/);
  });
  it("counts by the minute, by the second in the last one, and stops", () => {
    show(focus(3));
    expect(said()).toBe("3 min left");
    const timers = vi.spyOn(globalThis, "setTimeout");
    pass(MIN); expect(said()).toBe("2 min left");
    pass(MIN); expect(said()).toBe("1 min left");
    expect(timers.mock.calls.length).toBeLessThanOrEqual(3);
    pass(15_000); expect(said()).toBe("45 sec left");
    pass(45_000); expect(said()).toBe("Time is up");
    expect(root.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("25");
    expect(vi.getTimerCount()).toBe(0);
    timers.mockRestore();
  });
  it("runs nothing on a hidden page and is right again when it is shown", () => {
    show(focus(12));
    act(() => applyFrameHidden(true));
    expect(vi.getTimerCount()).toBe(0);
    pass(4 * MIN); expect(said()).toBe("12 min left");
    act(() => applyFrameHidden(false));
    expect(said()).toBe("8 min left");
  });
  it("runs nothing for a widget that does not count, and one timer for a whole card", () => {
    show({ kind: "metric", value: 3, unit: "notes" });
    expect(vi.getTimerCount()).toBe(0);
    act(() => { render(<WidgetCard size="m" title="Focus" data={focus(12)} />, root); });
    expect(vi.getTimerCount()).toBe(1);
    pass(2 * MIN);
    expect(root.textContent).toContain("10 min left");
    expect(root.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("15");
  });
});
