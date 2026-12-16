// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHoverIntent, HOVER_CLOSE_MS, HOVER_FOCUS_MS, HOVER_OPEN_MS, HOVER_RECENT_MS, HOVER_SWITCH_MS } from "./hoverIntent";

const make = () => {
  const seen: (string | null)[] = [];
  const intent = createHoverIntent(
    { setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>), now: () => Date.now() },
    (k) => seen.push(k),
  );
  return { intent, seen };
};

describe("hover intent", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("opens a row's card after the pointer rests, not before", () => {
    const { intent, seen } = make();
    intent.enter("a");
    vi.advanceTimersByTime(HOVER_OPEN_MS - 1);
    expect(seen).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual(["a"]);
    expect(intent.current()).toBe("a");
  });

  it("opens for the keyboard after its own, shorter wait", () => {
    const { intent, seen } = make();
    intent.enter("a", "focus");
    vi.advanceTimersByTime(HOVER_FOCUS_MS);
    expect(seen).toEqual(["a"]);
    expect(HOVER_FOCUS_MS).toBeLessThan(HOVER_OPEN_MS);
  });

  it("opens nothing when the pointer leaves before the wait ends", () => {
    const { intent, seen } = make();
    intent.enter("a");
    vi.advanceTimersByTime(HOVER_OPEN_MS - 100);
    intent.leave("a");
    vi.advanceTimersByTime(2000);
    expect(seen).toEqual([]);
  });

  it("closes after the grace when the pointer leaves the row", () => {
    const { intent, seen } = make();
    intent.enter("a");
    vi.advanceTimersByTime(HOVER_OPEN_MS);
    intent.leave("a");
    vi.advanceTimersByTime(HOVER_CLOSE_MS - 1);
    expect(intent.current()).toBe("a");
    vi.advanceTimersByTime(1);
    expect(seen).toEqual(["a", null]);
  });

  it("keeps the card while the pointer is on it, and closes after it leaves", () => {
    const { intent, seen } = make();
    intent.enter("a");
    vi.advanceTimersByTime(HOVER_OPEN_MS);
    intent.leave("a");
    vi.advanceTimersByTime(HOVER_CLOSE_MS - 50);
    intent.enterCard();
    vi.advanceTimersByTime(5000);
    expect(intent.current()).toBe("a");
    intent.leaveCard();
    vi.advanceTimersByTime(HOVER_CLOSE_MS);
    expect(seen).toEqual(["a", null]);
  });

  it("switches to the next row after the shorter wait", () => {
    const { intent, seen } = make();
    intent.enter("a");
    vi.advanceTimersByTime(HOVER_OPEN_MS);
    intent.leave("a");
    intent.enter("b");
    vi.advanceTimersByTime(HOVER_SWITCH_MS);
    expect(seen).toEqual(["a", null, "b"]);
  });

  it("does not replace the open card for a row the pointer only passes over", () => {
    const { intent, seen } = make();
    intent.enter("a");
    vi.advanceTimersByTime(HOVER_OPEN_MS);
    intent.enter("b");
    vi.advanceTimersByTime(HOVER_SWITCH_MS - 50);
    intent.leave("b");
    vi.advanceTimersByTime(2000);
    expect(seen).toEqual(["a"]);
    expect(intent.current()).toBe("a");
  });

  it("uses the shorter wait for a short time after a card closed", () => {
    const { intent, seen } = make();
    intent.enter("a");
    vi.advanceTimersByTime(HOVER_OPEN_MS);
    intent.dismiss();
    vi.advanceTimersByTime(HOVER_RECENT_MS - 100);
    intent.enter("b");
    vi.advanceTimersByTime(HOVER_SWITCH_MS);
    expect(seen).toEqual(["a", null, "b"]);
  });

  it("goes back to the full wait once it has been quiet", () => {
    const { intent, seen } = make();
    intent.enter("a");
    vi.advanceTimersByTime(HOVER_OPEN_MS);
    intent.dismiss();
    vi.advanceTimersByTime(HOVER_RECENT_MS + 10);
    intent.enter("b");
    vi.advanceTimersByTime(HOVER_SWITCH_MS);
    expect(seen).toEqual(["a", null]);
    vi.advanceTimersByTime(HOVER_OPEN_MS);
    expect(seen).toEqual(["a", null, "b"]);
  });

  it("dismiss closes now and cancels a pending open", () => {
    const { intent, seen } = make();
    intent.enter("a");
    vi.advanceTimersByTime(HOVER_OPEN_MS);
    intent.enter("b");
    intent.dismiss();
    vi.advanceTimersByTime(5000);
    expect(seen).toEqual(["a", null]);
  });

  it("returning to the open row cancels its close", () => {
    const { intent, seen } = make();
    intent.enter("a");
    vi.advanceTimersByTime(HOVER_OPEN_MS);
    intent.leave("a");
    vi.advanceTimersByTime(HOVER_CLOSE_MS - 20);
    intent.enter("a");
    vi.advanceTimersByTime(5000);
    expect(seen).toEqual(["a"]);
  });
});
