// @vitest-environment happy-dom
// Auto rules, the runtime (state/autoLookRuntime.ts): applies only when the winning rule changes, on a timer at the next
// schedule boundary (none while Auto is off), on a debounced resize; a manual change pauses until the winner changes or
// Resume; what was on screen comes back when no rule applies; a reload keeps the paused state instead of re-applying.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { BUILTIN_LOOKS, setAppearanceDepsForTests, type Look } from "./appearance";
import { AUTO_LS, OFF, autoPref, type AutoRule, type Displays } from "./autoLook";
import { BACKSTOP_MS, RESIZE_DEBOUNCE_MS, autoStatus, reevaluate, resetAutoLookForTests, resumeAuto, startAutoLook, webDisplays } from "./autoLookRuntime";

type Fields = Omit<Look, "id" | "name">;
const light: Fields = { theme: "light", accent: "blue", density: "comfortable", textSize: "default", motion: "system", tint: "clear" };
const night: AutoRule = { id: "night", name: "Evening", when: { kind: "schedule", from: "19:00", to: "07:00" }, look: { theme: "dark" } };
const wide: AutoRule = { id: "wide", when: { kind: "width", min: 1800 }, look: "builtin:presentation" };

let current = signal<Fields>(light);
let width = 1200;
let displays: Displays | undefined;
const apply = vi.fn((f: Fields) => { current.value = f; });
const looks = signal<readonly Look[]>(BUILTIN_LOOKS);
const start = () => startAutoLook({ now: () => new Date(), width: () => width, displays: () => displays, current, looks, apply, win: window });
const rules = (r: AutoRule[], enabled = true) => { autoPref.value = { enabled, rules: r }; };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 10, 16, 18, 0)); // Monday 18:00, local
  setAppearanceDepsForTests({ save: async () => ({}) });
  resetAutoLookForTests();
  localStorage.removeItem(AUTO_LS);
  autoPref.value = OFF;
  current = signal<Fields>(light); width = 1200; displays = undefined; looks.value = BUILTIN_LOOKS;
  apply.mockClear();
});
afterEach(() => { resetAutoLookForTests(); autoPref.value = OFF; vi.useRealTimers(); });

describe("applying", () => {
  it("applies at the next boundary, through apply, once", () => {
    rules([night]); start();
    expect(apply).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(2); // the boundary timer and the backstop
    vi.advanceTimersByTime(60 * 60_000 - 1000);
    expect(apply).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2000);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(current.value).toEqual({ ...light, theme: "dark" });
    expect(autoStatus.value).toMatchObject({ enabled: true, paused: false, rule: { id: "night" } });
    // The backstop looks again every minute; the same winner applies nothing.
    vi.advanceTimersByTime(10 * BACKSTOP_MS);
    expect(apply).toHaveBeenCalledTimes(1);
  });
  it("puts back what was on screen when no rule applies any more", () => {
    vi.setSystemTime(new Date(2026, 10, 16, 20, 0));
    rules([night]); start();
    expect(current.value.theme).toBe("dark");
    vi.advanceTimersByTime(11 * 3600_000 + 60_000); // past 07:00
    expect(current.value).toEqual(light);
    expect(autoStatus.value.rule).toBeNull();
  });
  it("a full Look applies every field; a rule pointing at a deleted Look is skipped", () => {
    width = 2000; rules([{ ...wide, look: "look-gone" }, wide]); start();
    const { id: _i, name: _n, ...pres } = BUILTIN_LOOKS.find((l) => l.id === "builtin:presentation")!;
    expect(current.value).toEqual(pres);
    expect(autoStatus.value.rule?.id).toBe("wide");
  });
  it("display rules follow what the window can see", () => {
    displays = { builtin: true, external: 1 };
    rules([{ id: "ext", when: { kind: "display", match: "external" }, look: { theme: "dark" } }]); start();
    expect(current.value.theme).toBe("dark");
    expect(autoStatus.value.displaysKnown).toBe(true);
    displays = { builtin: true, external: 0 };
    window.dispatchEvent(new Event("resize"));
    vi.advanceTimersByTime(RESIZE_DEBOUNCE_MS);
    expect(current.value.theme).toBe("light");
  });
});

describe("timers", () => {
  it("off, or no rules: no timers, and turning it off clears them", () => {
    rules([night], false); start();
    expect(vi.getTimerCount()).toBe(0);
    rules([], true);
    expect(vi.getTimerCount()).toBe(0);
    rules([night], true);
    expect(vi.getTimerCount()).toBe(2);
    rules([night], false);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(24 * 3600_000);
    expect(apply).not.toHaveBeenCalled();
  });
  it("width rules only: the backstop, no boundary timer", () => {
    rules([wide]); start();
    expect(vi.getTimerCount()).toBe(1);
  });
  it("resize is debounced", () => {
    rules([wide]); start();
    width = 2000;
    for (let i = 0; i < 5; i++) { window.dispatchEvent(new Event("resize")); vi.advanceTimersByTime(RESIZE_DEBOUNCE_MS - 50); }
    expect(apply).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60);
    expect(apply).toHaveBeenCalledTimes(1);
    // Wobbling inside the range never re-applies.
    width = 2100; window.dispatchEvent(new Event("resize")); vi.advanceTimersByTime(RESIZE_DEBOUNCE_MS);
    expect(apply).toHaveBeenCalledTimes(1);
  });
  it("stopping removes the listeners", () => {
    rules([wide]); const stop = start(); stop();
    width = 2000; window.dispatchEvent(new Event("resize")); vi.advanceTimersByTime(RESIZE_DEBOUNCE_MS * 2);
    expect(apply).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("a clock jump is caught when the page becomes visible again", () => {
    rules([night]); start();
    vi.setSystemTime(new Date(2026, 10, 16, 22, 0)); // slept through 19:00 without the timer firing
    document.dispatchEvent(new Event("visibilitychange"));
    expect(current.value.theme).toBe("dark");
  });
});

describe("the person wins", () => {
  it("a manual change pauses Auto until the winner changes", () => {
    vi.setSystemTime(new Date(2026, 10, 16, 20, 0));
    width = 2000;
    rules([night, wide]); start();
    expect(current.value.theme).toBe("dark");
    vi.advanceTimersByTime(5000);
    current.value = { ...current.value, theme: "light" }; // the person picks Light
    expect(autoStatus.value).toMatchObject({ paused: true, rule: { id: "night" } });
    vi.advanceTimersByTime(30 * 60_000);
    expect(current.value.theme).toBe("light"); // not fought
    expect(apply).toHaveBeenCalledTimes(1);
    // 07:00: "wide" wins now, a new winner: it applies and the pause is over.
    vi.advanceTimersByTime(11 * 3600_000);
    expect(autoStatus.value).toMatchObject({ paused: false, rule: { id: "wide" } });
    expect(current.value.textSize).toBe("larger");
  });
  it("Resume applies the rule again", () => {
    vi.setSystemTime(new Date(2026, 10, 16, 20, 0));
    rules([night]); start();
    vi.advanceTimersByTime(5000);
    current.value = { ...current.value, theme: "light" };
    expect(autoStatus.value.paused).toBe(true);
    expect(resumeAuto()).toBe(true);
    expect(current.value.theme).toBe("dark");
    expect(autoStatus.value.paused).toBe(false);
    expect(resumeAuto()).toBe(false);
  });
  it("a change to a field the rule does not set does not pause it", () => {
    vi.setSystemTime(new Date(2026, 10, 16, 20, 0));
    rules([night]); start();
    vi.advanceTimersByTime(5000);
    current.value = { ...current.value, accent: "pink" };
    expect(autoStatus.value.paused).toBe(false);
  });
  it("after a paused rule ends, the person's choice stays", () => {
    vi.setSystemTime(new Date(2026, 10, 16, 20, 0));
    rules([night]); start();
    vi.advanceTimersByTime(5000);
    current.value = { ...current.value, theme: "light", accent: "green" };
    vi.advanceTimersByTime(12 * 3600_000);
    expect(current.value).toMatchObject({ theme: "light", accent: "green" });
    expect(autoStatus.value).toMatchObject({ paused: false, rule: null });
  });
  it("a reload keeps the paused state instead of applying again", () => {
    vi.setSystemTime(new Date(2026, 10, 16, 20, 0));
    rules([night]); const stop = start();
    vi.advanceTimersByTime(5000);
    current.value = { ...current.value, theme: "light" };
    stop();
    apply.mockClear();
    start();
    expect(apply).not.toHaveBeenCalled();
    expect(autoStatus.value).toMatchObject({ paused: true, rule: { id: "night" } });
  });
  it("editing the applied rule's Look applies the new Look", () => {
    vi.setSystemTime(new Date(2026, 10, 16, 20, 0));
    rules([night]); start();
    rules([{ ...night, look: "builtin:night" }]);
    expect(current.value).toMatchObject({ theme: "dark", accent: "orange", tint: "orange" });
    // Editing only its times (still the winner) applies nothing.
    apply.mockClear();
    rules([{ ...night, look: "builtin:night", when: { kind: "schedule", from: "18:30", to: "07:00" } }]);
    expect(apply).not.toHaveBeenCalled();
    reevaluate();
    expect(apply).not.toHaveBeenCalled();
  });
});

describe("webDisplays", () => {
  it("reads screen.isExtended when the engine has it, and nothing otherwise", () => {
    const s = window.screen as Screen & { isExtended?: boolean };
    const had = Object.getOwnPropertyDescriptor(s, "isExtended");
    expect(webDisplays()).toBeUndefined();
    Object.defineProperty(s, "isExtended", { configurable: true, value: true });
    expect(webDisplays()).toEqual({ builtin: true, external: 1 });
    Object.defineProperty(s, "isExtended", { configurable: true, value: false });
    expect(webDisplays()).toEqual({ builtin: true, external: 0 });
    if (had) Object.defineProperty(s, "isExtended", had); else delete (s as { isExtended?: boolean }).isExtended;
  });
});
