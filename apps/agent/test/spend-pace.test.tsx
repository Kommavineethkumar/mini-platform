// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { Controller } from "../src/ui/controller";
import { SpendPace, useSpendPace } from "../src/ui/SpendPace";
import { dayShare, PACE_MIN_SHARE, paceBar, paceWords, spendPace, spendPaceOn, type SpendPace as Pace } from "../src/ui/spendPaceModel";

const at = (h: number, m = 0) => new Date(2026, 11, 17, h, m);
function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("expected a value");
  return v;
}

describe("dayShare", () => {
  it("is the share of the local day gone", () => {
    expect(dayShare(at(0))).toBe(0);
    expect(dayShare(at(12))).toBeCloseTo(0.5, 5);
    expect(dayShare(at(18))).toBeCloseTo(0.75, 5);
  });
});

describe("spendPace", () => {
  it("says nothing without a limit, before any spend, once the limit is reached, or under an hour in", () => {
    expect(spendPace(0.1, 0, at(12))).toBeNull();
    expect(spendPace(undefined, 1, at(12))).toBeNull();
    expect(spendPace(0, 1, at(12))).toBeNull();
    expect(spendPace(1, 1, at(12))).toBeNull();
    expect(spendPace(0.01, 1, at(0, 30))).toBeNull();
    expect(dayShare(at(1))).toBeGreaterThanOrEqual(PACE_MIN_SHARE);
  });

  it("ends the day under the limit at about twice the spend at noon", () => {
    const p = must(spendPace(0.2, 1, at(12)));
    expect(p.kind).toBe("under");
    if (p.kind === "under") expect(p.endUsd).toBeCloseTo(0.4, 5);
    expect(paceWords(p)).toBe("At today's pace, about $0.40 by midnight, under the $1.00 limit.");
    const bar = paceBar(p);
    expect(bar.spent).toBeCloseTo(0.2, 5);
    expect(bar.ahead).toBeCloseTo(0.2, 5);
  });

  it("finds when the limit is reached: $0.60 by noon reaches $1.00 at 8 PM", () => {
    const p = must(spendPace(0.6, 1, at(12)));
    expect(p.kind).toBe("cap");
    if (p.kind === "cap") {
      expect(p.at.getHours()).toBe(20);
      expect(p.at.getMinutes()).toBe(0);
    }
    expect(paceWords(p)).toMatch(/^At today's pace, it reaches the \$1\.00 limit around .+, and background AI then waits until tomorrow\.$/);
    const bar = paceBar(p);
    expect(bar.spent + bar.ahead).toBeCloseTo(1, 5);
  });
});

describe("the switch", () => {
  it("is off unless the setting is exactly true", () => {
    expect(spendPaceOn(undefined)).toBe(false);
    expect(spendPaceOn({ labsSpendPace: "true" })).toBe(false);
    expect(spendPaceOn({ labsSpendPace: true })).toBe(true);
  });

  it("follows the setting live", () => {
    const fns: ((v: unknown) => void)[] = [];
    const c = { mini: { settings: {}, on: (_: string, fn: (v: unknown) => void) => { fns.push(fn); return () => {}; } } } as unknown as Controller;
    let seen: boolean | undefined;
    const Probe = () => { seen = useSpendPace(c); return null; };
    const host = document.createElement("div");
    act(() => { render(<Probe />, host); });
    expect(seen).toBe(false);
    act(() => { for (const fn of fns) fn({ labsSpendPace: true }); });
    expect(seen).toBe(true);
    render(null, host);
  });
});

describe("SpendPace", () => {
  const ctl = (on: boolean) => ({ mini: { settings: { labsSpendPace: on } } }) as unknown as Controller;

  it("draws the sentence and the bar with the lab on, and nothing with it off", () => {
    const host = document.createElement("div");
    act(() => { render(<SpendPace c={ctl(false)} usedUsd={0.2} capUsd={1} now={at(12)} />, host); });
    expect(host.innerHTML).toBe("");
    render(null, host);
    act(() => { render(<SpendPace c={ctl(true)} usedUsd={0.2} capUsd={1} now={at(12)} />, host); });
    const el = must(host.querySelector<HTMLElement>(".spend-pace"));
    expect(el.dataset.kind).toBe("under" satisfies Pace["kind"]);
    expect(must(host.querySelector<HTMLElement>(".spend-pace-spent")).style.width).toBe("20.0%");
    expect(must(host.querySelector<HTMLElement>(".spend-pace-ahead")).style.width).toBe("20.0%");
    expect(el.textContent).toContain("about $0.40 by midnight");
    render(null, host);
  });
});
