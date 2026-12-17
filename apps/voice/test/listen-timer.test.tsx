// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { talkClock } from "../src/core/liveBits";
import { ListenTimer } from "../src/ui/LiveBits";

let root: HTMLDivElement | null = null;
afterEach(async () => { const el = root; if (el) { await act(() => render(null, el)); el.remove(); root = null; } vi.useRealTimers(); });

describe("listening timer", () => {
  it("reads as a clock and never below zero", () => {
    expect(talkClock(0)).toBe("0:00");
    expect(talkClock(7_900)).toBe("0:07");
    expect(talkClock(83_000)).toBe("1:23");
    expect(talkClock(-5)).toBe("0:00");
  });
  it("counts up from when it is shown", async () => {
    vi.useFakeTimers();
    let now = 50_000;
    root = document.createElement("div"); document.body.append(root);
    const el = root;
    await act(() => render(<ListenTimer now={() => now} />, el));
    expect(el.textContent).toBe("0:00");
    now += 12_000;
    await act(() => { vi.advanceTimersByTime(500); });
    expect(el.textContent).toBe("0:12");
  });
});
