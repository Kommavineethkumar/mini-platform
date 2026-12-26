// @vitest-environment happy-dom
import { parseFirstDone } from "@mini/types/firstDone";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { crossing, FRESH_MS, PAUSE_MS, WRITING_PAUSE_MS, watchFirstDone, type FirstDoneWatch } from "./firstDone";

const post = vi.fn();
let w: FirstDoneWatch;
const TRIP = { what: "trip.dates", id: "t1", day: "2027-05-03" } as const;
const key = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
beforeEach(() => { vi.useFakeTimers(); post.mockClear(); w = watchFirstDone(post); });
afterEach(() => { w.stop(); vi.useRealTimers(); document.body.replaceChildren(); });

it("says it once the person has paused, and again a little later", () => {
  w.set(TRIP);
  vi.advanceTimersByTime(PAUSE_MS - 1);
  expect(post).not.toHaveBeenCalled();
  key();
  vi.advanceTimersByTime(PAUSE_MS - 1);
  expect(post).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(post.mock.calls).toEqual([[{ type: "first.done", ...TRIP }]]);
  vi.advanceTimersByTime(WRITING_PAUSE_MS - PAUSE_MS);
  expect(post).toHaveBeenCalledTimes(2);
});
it("waits longer with the keyboard in something written, and for a dialog or a message to go", () => {
  const t = document.createElement("textarea");
  t.value = "- [ ] Call Ana"; document.body.append(t); t.focus();
  key();
  w.set({ what: "todos.typed", id: "n1" });
  vi.advanceTimersByTime(WRITING_PAUSE_MS - 1);
  expect(post).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(post).toHaveBeenCalledTimes(1);
  const d = document.createElement("div"); d.setAttribute("aria-modal", "true"); document.body.append(d);
  key();
  vi.advanceTimersByTime(60_000);
  expect(post).toHaveBeenCalledTimes(1);
  d.remove();
  vi.advanceTimersByTime(2_000);
  expect(post).toHaveBeenCalledTimes(2);
});
it("takes back what it said when that is undone, and says nothing of what it never said", () => {
  w.set(TRIP); w.set(null);
  vi.advanceTimersByTime(60_000);
  expect(post).not.toHaveBeenCalled();
  w.set(TRIP);
  vi.advanceTimersByTime(PAUSE_MS);
  w.set(null);
  expect(post).toHaveBeenLastCalledWith({ type: "first.done", what: "trip.dates", gone: true });
});
it("is old news after a while", () => {
  w.set(TRIP);
  vi.advanceTimersByTime(FRESH_MS);
  post.mockClear();
  key();
  vi.advanceTimersByTime(60_000);
  expect(post).not.toHaveBeenCalled();
});
it("reads only what it knows", () => {
  expect(parseFirstDone({ what: "trip.dates", id: "a b", day: "soon", name: "  Kyoto\n ", more: 1 })).toEqual({ what: "trip.dates", name: "Kyoto" });
  for (const bad of [null, "x", {}, { what: "toString" }, { what: "other" }]) expect(parseFirstDone(bad)).toBeNull();
});
it("knows what the person did since the app was opened from what was there before", () => {
  const c = crossing();
  expect([c("w", false, true), c("w", true, false), c("w", true, true), c("w", false, false), c("w", true, false), c("w", true, true)]).toEqual([false, false, true, true, false, true]);
  expect([c("x", true, true), c("x", true, false), c("x", true, true)]).toEqual([false, false, false]);
});
