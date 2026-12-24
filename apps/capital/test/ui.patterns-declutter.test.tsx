// @vitest-environment happy-dom
// 7-day patterns shows only what holds a number: no pills that repeat a tile, no zero chips, no empty groups. The masthead
// drops its decorative eyebrow.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@mini/sdk", () => ({
  mini: {
    context: { workspace: "local:one" },
    view: { params: {} },
    on: () => () => {},
    ui: { setTitle: vi.fn() },
    call: async () => ({ hours: [], backlog: [], tasks: [] }),
  },
}));
import { App } from "../src/App";
import type { Weekly } from "../src/core";
import { PatternsView } from "../src/PatternsView";

const host = document.body.appendChild(document.createElement("div"));
const days = (hours: number) => Array.from({ length: 7 }, (_, i) => ({ date: `2026-12-${String(9 + i).padStart(2, "0")}`, hours: i === 6 ? hours : 0, leverage: 0 }));
const week = (over: Partial<Weekly> = {}): Weekly => ({
  count: 2, categoryCounts: { Learning: 2 }, averageValue: 4, outputCount: 1, interruptions: 1,
  modes: { human: 2, agent: 0, oversight: 0 }, timeBands: { morning: 2, afternoon: 0, evening: 0 }, days: days(2), recommendation: "", ...over,
});
const headings = () => [...host.querySelectorAll("h3")].map(h => h.textContent);
const realParent = Object.getOwnPropertyDescriptor(window, "parent");

afterEach(() => { render(null, host); if (realParent) Object.defineProperty(window, "parent", realParent); });

describe("Capital 7-day patterns, decluttered", () => {
  it("shows only the chips above zero", async () => {
    await act(() => render(<PatternsView weekly={week()} />, host));
    const chips = [...host.querySelectorAll(".splits li")].map(li => li.textContent);
    expect(chips).toEqual(["Me 2", "Morning 2"]);
    expect(host.textContent).not.toContain("Agent");
    expect(host.textContent).not.toContain("I checked it");
  });

  it("says how the page fills on an empty week, with the way to Today, and shows no zeros", async () => {
    const onToday = vi.fn();
    await act(() => render(<PatternsView onToday={onToday} hours={[{ id: "a", date: "2026-12-05", status: "completed" }]} weekly={week({ count: 0, categoryCounts: {}, averageValue: null, outputCount: 0, interruptions: 0,
      modes: { human: 0, agent: 0, oversight: 0 }, timeBands: { morning: 0, afternoon: 0, evening: 0 }, days: days(0) })} />, host));
    expect(host.querySelector("dl.kpis")).toBeNull();
    expect(host.textContent).toContain("No hours closed in the last 7 days. In the 7 days before, 1 was.");
    expect(host.textContent).not.toContain("Copy week summary");
    const go = [...host.querySelectorAll("button")].find(b => b.textContent === "Go to Today");
    await act(() => { go?.click(); });
    expect(onToday).toHaveBeenCalledOnce();
    expect(headings()).toEqual([]);
  });

  it("draws every group that has something in it", async () => {
    await act(() => render(<PatternsView weekly={week()} />, host));
    expect(headings()).toEqual(["Hours you gave a value of 4 or 5", "Categories", "Who did it", "Time of day"]);
  });

  it("says what each number is out of", async () => {
    await act(() => render(<PatternsView weekly={week({ days: days(2).map((d, i) => (i === 6 ? { ...d, leverage: 1 } : d)) })} />, host));
    const tiles = [...host.querySelectorAll("dl.kpis .kpi")].map(k => k.textContent);
    expect(tiles).toEqual(["Closed hours2", "Average value4.0 of 5", "Ended with an output1 of 2", "Interruptions1", "Busiest timeMorning", "Days in a row1 day"]);
    // Only the days that had an hour, each with how many were worth 4 or 5.
    expect([...host.querySelectorAll(".leverage li")].map(li => li.textContent)).toEqual(["Tue1 of 2"]);
  });

  it("draws no pill beside a tile", async () => {
    await act(() => render(<PatternsView weekly={week()} />, host));
    expect(host.querySelector(".delta")).toBeNull();
    expect(host.textContent).not.toContain("Shipped");
    expect(host.textContent).not.toContain("Focus lost");
  });

  it("drops the masthead eyebrow when standalone and keeps the name and tagline", async () => {
    Object.defineProperty(window, "parent", { configurable: true, get: () => window });
    await act(async () => { render(<App />, host); });
    await act(async () => { await Promise.resolve(); });
    expect(host.textContent).not.toContain("Your time, intentionally");
    expect(host.querySelector(".masthead h1")?.textContent).toBe("Capital");
    expect(host.querySelector(".masthead")?.textContent).toContain("Make the next hour count.");
  });
});
