// @vitest-environment happy-dom
// The Tide lab's attention clock (is the window visible and focused?) listens to focus, blur and visibilitychange only
// while the lab is on. With it off, plain toasts have nothing listening; turning it off removes the listeners.
import { afterEach, describe, expect, it, vi } from "vitest";
import { labTide, labTideLine } from "./labSignals";
import { toast, toasts, tide, toastTimedOut } from "./store";

const EVENTS = ["focus", "blur", "visibilitychange"];
const added = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map((c) => c[0]).filter((n) => EVENTS.includes(n as string));

afterEach(() => {
  labTide.value = false;
  labTideLine.value = false;
  toasts.value = [];
  tide.value = [];
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("Tide attention listeners", () => {
  it("are absent with the lab off, appear when it goes on and are removed when it goes off", () => {
    labTide.value = false;
    const addWin = vi.spyOn(window, "addEventListener");
    const addDoc = vi.spyOn(document, "addEventListener");
    const rmWin = vi.spyOn(window, "removeEventListener");
    const rmDoc = vi.spyOn(document, "removeEventListener");
    toast("Copied");
    expect(added(addWin)).toEqual([]);
    expect(added(addDoc)).toEqual([]);
    labTide.value = true;
    expect(added(addWin).sort()).toEqual(["blur", "focus"]);
    expect(added(addDoc)).toEqual(["visibilitychange"]);
    labTide.value = false;
    expect(added(rmWin).sort()).toEqual(["blur", "focus"]);
    expect(added(rmDoc)).toEqual(["visibilitychange"]);
  });

  it("switching the lab off and on again does not count the time it was off as attention", () => {
    vi.useFakeTimers();
    labTide.value = true;
    labTideLine.value = true;
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    window.dispatchEvent(new Event("blur"));
    const id = toast("Missed me", { ttl: 600_000 });
    labTide.value = false;
    vi.advanceTimersByTime(60_000);
    labTide.value = true;
    // The window is still not focused when the notice times out: it was missed and collects in the line.
    toastTimedOut(id);
    expect(tide.value.map((t) => t.text)).toEqual(["Missed me"]);
  });
});
