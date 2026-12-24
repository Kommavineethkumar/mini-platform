// @vitest-environment happy-dom
// Coming back is heard as the view being shown and as the window having the keyboard: what is on screen asks once for both.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const shown = vi.hoisted(() => new Set<(v: boolean) => void>());
vi.mock("@mini/sdk", () => ({ mini: { on: (_: string, fn: (v: boolean) => void) => { shown.add(fn); return () => { shown.delete(fn); }; } } }));
import { onBack } from "../src/onBack";

const show = (v: boolean) => { for (const fn of shown) fn(v); };
const focus = () => window.dispatchEvent(new Event("focus"));
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it("asks once for one return, and each time there is another", () => {
  const ask = vi.fn(), stop = onBack(ask);
  // The first look was a moment ago, and opening gives the keyboard too.
  focus();
  expect(ask).not.toHaveBeenCalled();
  vi.advanceTimersByTime(60_000);
  show(false); expect(ask).not.toHaveBeenCalled();
  show(true); focus();
  expect(ask).toHaveBeenCalledTimes(1);
  // Back from the pane beside it, where nothing was hidden.
  vi.advanceTimersByTime(5000); focus();
  expect(ask).toHaveBeenCalledTimes(2);
  // Away and back at once is another return all the same.
  show(false); show(true);
  expect(ask).toHaveBeenCalledTimes(3);
  stop(); vi.advanceTimersByTime(5000); show(true); focus();
  expect(ask).toHaveBeenCalledTimes(3);
});
