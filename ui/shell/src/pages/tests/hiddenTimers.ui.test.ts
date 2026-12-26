// @vitest-environment happy-dom
// Shell timers that only matter on screen (W7 item 3): the widget clock, the suggestions clock and refresh, and the polls on
// Settings > Widgets, Settings > Running and Requests. While the window is visible they keep their period; while it is
// hidden there is no timer at all; on show each runs at once if a period went by. Ten hidden minutes on fake timers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const calls = vi.hoisted(() => new Map<PropertyKey, number>());
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  const never = () => new Promise<never>(() => {});
  return { ...m, api: new Proxy({}, { get: (_, k) => () => { calls.set(k, (calls.get(k) ?? 0) + 1); return never(); } }) };
});

import { WidgetCosts } from "../settings/WidgetCosts";
import { Running } from "../settings/Running";
import { RequestsPage } from "../requests";
import { wireWidgets, widgetNow } from "../../state/widgets";
import { wireSuggestions } from "../../state/suggestions";
import { usageInfo } from "../../state/usage";
import { connection } from "../../state/store";

const TEN_MIN = 10 * 60_000;
let visibility: DocumentVisibilityState = "visible";
const setVisibility = (v: DocumentVisibilityState) => { visibility = v; document.dispatchEvent(new Event("visibilitychange")); };
const count = (k: string) => calls.get(k) ?? 0;
let root: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers();
  calls.clear();
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  root = document.createElement("div");
  document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Calls to `api[k]` over `ms` (fake time). */
function over(k: string, ms: number): number {
  const before = count(k);
  act(() => { vi.advanceTimersByTime(ms); });
  return count(k) - before;
}

describe.each([
  { name: "Settings > Widgets", api: "widgetUsage", period: 5000, mount: () => h(WidgetCosts, {}) },
  { name: "Settings › Advanced › Background tasks", api: "running", period: 5000, mount: () => h(Running, { toast: () => {} }) },
  { name: "Requests (online)", api: "requests", period: 20_000, mount: () => h(RequestsPage, { navigate() {}, openApp() {}, toast() {} }) },
])("$name", ({ api, period, mount }) => {
  it("polls as before while visible, not at all for 10 hidden minutes, and at once on show", () => {
    act(() => { render(mount(), root); });
    const loaded = count(api);
    expect(over(api, period * 3)).toBe(3); // visible: one per period, as setInterval did
    setVisibility("hidden");
    expect(vi.getTimerCount()).toBe(0); // no timer left to wake the process
    expect(over(api, TEN_MIN)).toBe(0); // was TEN_MIN / period with setInterval
    act(() => { setVisibility("visible"); });
    expect(count(api)).toBe(loaded + 3 + 1); // a period went by: it asks at once on show
    expect(over(api, period)).toBe(1); // and keeps its period from there
  });
});

describe("Requests", () => {
  it("offline: polls every 3 s while visible, stops while hidden, and asks at once on show", () => {
    connection.value = "reconnecting";
    try {
      act(() => { render(h(RequestsPage, { navigate() {}, openApp() {}, toast() {} }), root); });
      const loaded = count("requests");
      expect(over("requests", 9000)).toBe(3);
      setVisibility("hidden");
      expect(over("requests", TEN_MIN)).toBe(0); // was 200 with setInterval
      act(() => { setVisibility("visible"); });
      expect(count("requests")).toBe(loaded + 3 + 1); // the poll resumes at once on show
      expect(over("requests", 3000)).toBe(1);
    } finally { connection.value = "online"; }
  });
});

describe("Widget and suggestion clocks", () => {
  it("the widget clock ticks every 30 s while visible, never while hidden, and catches up on show", () => {
    wireWidgets();
    const t0 = widgetNow.peek();
    act(() => { vi.advanceTimersByTime(30_000); });
    expect(widgetNow.peek()).toBeGreaterThan(t0);
    setVisibility("hidden");
    const hiddenAt = widgetNow.peek();
    let ticks = 0;
    const stop = widgetNow.subscribe(() => { ticks++; });
    ticks = 0; // subscribe calls once at once
    act(() => { vi.advanceTimersByTime(TEN_MIN); });
    expect(ticks).toBe(0); // was 20 with setInterval
    expect(widgetNow.peek()).toBe(hiddenAt);
    act(() => { setVisibility("visible"); });
    expect(ticks).toBe(1);
    expect(widgetNow.peek()).toBe(Date.now());
    stop();
  });

  it("the suggestions clock asks about a timed Do Not Disturb only while visible, and again at once on show", () => {
    usageInfo.value = { focus: true } as never;
    wireSuggestions();
    const usage = () => count("usage");
    const u0 = usage();
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(usage() - u0).toBe(1); // visible: once a minute, as before
    setVisibility("hidden");
    expect(over("usage", TEN_MIN)).toBe(0); // was 10 with setInterval
    act(() => { setVisibility("visible"); });
    expect(usage() - u0).toBe(2); // the Do Not Disturb check reruns on show
    usageInfo.value = null;
  });
});
