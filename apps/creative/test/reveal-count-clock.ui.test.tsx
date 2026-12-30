// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RevealCount } from "../src/RevealTogether";
import type { Round } from "../src/round";

const round = (ends: number, starts = 1000): Round => ({
  t: "round", starts, ends, by: { id: "fixture", name: "Fixture" }, at: starts,
});

let root: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  vi.useRealTimers();
});

const show = (r: Round) => act(() => render(<RevealCount round={r} />, root));
const number = () => root.querySelector(".reveal-num")?.textContent ?? null;
const advance = (ms: number) => {
  for (let left = ms; left > 0; left -= 100) act(() => { vi.advanceTimersByTime(Math.min(100, left)); });
};

describe("the shared count's local clock", () => {
  it("shows the current count on an earlier end receipt without waiting for the old timer", () => {
    vi.setSystemTime(10_000);
    show(round(61_000));
    expect(number()).toBeNull();

    // The view receives the stored end before any overdue callback is allowed to run.
    vi.setSystemTime(50_000);
    show(round(52_500));
    expect(number()).toBe("3");
  });

  it("uses the current second when the same round is redrawn before its held callback", () => {
    vi.setSystemTime(58_000);
    show(round(61_000));
    expect(number()).toBe("3");

    vi.setSystemTime(59_500);
    show(round(61_000));
    expect(number()).toBe("2");
  });

  it("counts from the shared end and disappears after it normally", () => {
    vi.setSystemTime(57_900);
    show(round(61_000));
    expect(number()).toBeNull();
    advance(100);
    expect(number()).toBe("3");
    advance(1000);
    expect(number()).toBe("2");
    advance(1000);
    expect(number()).toBe("1");
    advance(1000);
    expect(number()).toBeNull();
  });

  it("starts afresh when the count is hidden and brought back", () => {
    vi.setSystemTime(58_000);
    show(round(61_000));
    expect(number()).toBe("3");
    act(() => render(null, root));
    expect(number()).toBeNull();

    vi.setSystemTime(59_500);
    show(round(61_000));
    expect(number()).toBe("2");
  });
});
