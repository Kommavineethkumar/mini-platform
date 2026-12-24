// @vitest-environment happy-dom
// 7-day patterns: categories as bars with hours and share, and a week strip read out day by day.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@mini/sdk", () => ({ mini: { context: { workspace: "local:one" }, view: { params: {} }, on: () => () => {} } }));
import type { Weekly } from "../src/core";
import { PatternsView } from "../src/PatternsView";

const host = document.body.appendChild(document.createElement("div"));
const days = (hours: number[]) => hours.map((h, i) => ({ date: `2026-12-${String(11 + i).padStart(2, "0")}`, hours: h, leverage: 0 }));
const week = (over: Partial<Weekly> = {}): Weekly => ({
  count: 4, categoryCounts: { Admin: 1, Learning: 3 }, averageValue: 4, outputCount: 1, interruptions: 0,
  modes: { human: 0, agent: 0, oversight: 0 }, timeBands: { morning: 0, afternoon: 0, evening: 0 }, days: days([0, 0, 0, 0, 1, 1, 2]), recommendation: "", ...over,
});

afterEach(() => { render(null, host); });

describe("Capital 7-day patterns, breakdown", () => {
  it("lists categories most first with hours and share", async () => {
    await act(() => render(<PatternsView weekly={week()} />, host));
    const rows = [...host.querySelectorAll(".pt-cats li")];
    expect(rows.map(r => r.getAttribute("data-ref"))).toEqual(["cat:Learning", "cat:Admin"]);
    expect(rows[0].querySelector(".cat-n")?.textContent).toBe("3");
    expect(rows[0].querySelector(".pt-share")?.textContent).toBe("75%");
  });

  it("reads each day of the strip in words", async () => {
    await act(() => render(<PatternsView weekly={week()} />, host));
    const strip = host.querySelector(".pt-strip");
    expect(strip?.getAttribute("aria-label")).toBe("Finished hours, last 7 days");
    const said = [...(strip?.querySelectorAll(".sr-only") ?? [])].map(s => s.textContent);
    expect(said).toHaveLength(7);
    expect(said[6]).toBe("Today: 2 finished hours");
    expect(said[5]).toMatch(/: 1 finished hour$/);
  });

  it("draws no strip on an empty week", async () => {
    await act(() => render(<PatternsView weekly={week({ count: 0, categoryCounts: {}, days: days([0, 0, 0, 0, 0, 0, 0]) })} />, host));
    expect(host.querySelector(".pt-strip")).toBeNull();
    expect(host.querySelector(".pt-cats")).toBeNull();
  });
});

describe("Capital 7-day patterns, streak", () => {
  it("shows a streak tile for days in a row ending today", async () => {
    await act(() => render(<PatternsView weekly={week()} />, host));
    expect(host.querySelector(".pt-streak .kpi-v")?.textContent).toBe("3 days");
  });

  it("hides the streak when nothing was closed yesterday or today", async () => {
    await act(() => render(<PatternsView weekly={week({ days: days([1, 1, 0, 0, 0, 0, 0]) })} />, host));
    expect(host.querySelector(".pt-streak")).toBeNull();
  });
});
