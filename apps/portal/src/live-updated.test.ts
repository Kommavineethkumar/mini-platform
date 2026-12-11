// @vitest-environment happy-dom
// PTL-48: "Updated just now" beside Live, fed by the coalescer's last flush and redrawn only while the Portal is shown.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { updatedWords } from "./live";

const { ticks } = vi.hoisted(() => ({ ticks: { fn: null as null | (() => void), stops: 0, starts: 0 } }));
vi.mock("./host", async (original) => ({
  ...await original<typeof import("./host")>(),
  mini: { activeInterval: (fn: () => void) => { ticks.fn = fn; ticks.starts++; return () => { ticks.stops++; ticks.fn = null; }; } },
}));

describe("updatedWords", () => {
  const at = 1_000_000;
  it("says nothing before any change arrived", () => {
    expect(updatedWords(0, at)).toBeNull();
  });
  it("counts up from just now through seconds, minutes and hours", () => {
    expect(updatedWords(at, at)).toBe("Updated just now");
    expect(updatedWords(at, at + 9_999)).toBe("Updated just now");
    expect(updatedWords(at, at + 12_000)).toBe("Updated 12 s ago");
    expect(updatedWords(at, at + 125_000)).toBe("Updated 2 min ago");
    expect(updatedWords(at, at + 2 * 3_600_000 + 5)).toBe("Updated 2 h ago");
  });
  it("reads a clock that runs backwards as just now", () => {
    expect(updatedWords(at, at - 5_000)).toBe("Updated just now");
  });
});

describe("LiveUpdated", () => {
  const root = document.createElement("div");
  beforeEach(() => { vi.useFakeTimers(); ticks.fn = null; ticks.stops = 0; ticks.starts = 0; });
  afterEach(() => { render(null, root); vi.useRealTimers(); });

  it("shows nothing and runs no timer until a change arrives", async () => {
    const { LiveUpdated } = await import("./LiveUpdated");
    await act(async () => { render(h(LiveUpdated, { at: 0 }), root); });
    expect(root.textContent).toBe("");
    expect(ticks.starts).toBe(0);
  });

  it("ages on the visible-only tick and resets when the coalescer flushes again", async () => {
    const { LiveUpdated } = await import("./LiveUpdated");
    vi.setSystemTime(1_000_000);
    await act(async () => { render(h(LiveUpdated, { at: 1_000_000 }), root); });
    expect(root.textContent).toBe("Updated just now");
    vi.setSystemTime(1_000_000 + 30_000);
    await act(async () => { ticks.fn?.(); });
    expect(root.textContent).toBe("Updated 30 s ago");
    await act(async () => { render(h(LiveUpdated, { at: 1_000_000 + 30_000 }), root); });
    expect(root.textContent).toBe("Updated just now");
    expect(ticks.stops).toBe(1); // the old timer stopped when the flush time changed
    await act(async () => { render(null, root); });
    expect(ticks.stops).toBe(2);
  });
});
