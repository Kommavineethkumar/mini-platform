// @vitest-environment happy-dom
// Today at a glance: the live hour card and the helpers behind it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@mini/sdk", () => ({
  mini: { context: { workspace: "local:one" }, intents: { send: vi.fn() }, activeInterval: (fn: () => void) => { fn(); return () => {}; } },
}));
import type { Row } from "../src/core";
import { currentHour, dayOf, daySummary } from "../src/todayGlanceModel";
import { NowCard } from "../src/TodayGlance";

const host = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, host); vi.useRealTimers(); });
const at = (time: string) => new Date(`2026-12-17T${time}:00`).getTime();
const hour = (id: string, startTime: string, extra: Partial<Row> = {}): Row =>
  ({ id, date: "2026-12-17", startTime, intention: `Hour ${id}`, status: "planned", category: "Deep work", ...extra });

describe("currentHour", () => {
  it("finds the planned hour in progress with minutes gone and left", () => {
    expect(currentHour([hour("a", "09:00")], at("09:20"))).toMatchObject({ hour: { id: "a" }, elapsed: 20, remaining: 40 });
  });
  it("ignores hours not started, already over, or finished", () => {
    expect(currentHour([hour("a", "10:00")], at("09:59"))).toBeNull();
    expect(currentHour([hour("a", "09:00")], at("10:00"))).toBeNull();
    expect(currentHour([hour("a", "09:00", { status: "completed" })], at("09:30"))).toBeNull();
    expect(currentHour([{ id: "x", status: "planned" }], at("09:30"))).toBeNull();
  });
  it("prefers the latest start when two overlap", () => {
    expect(currentHour([hour("a", "09:00"), hour("b", "09:30")], at("09:45"))?.hour.id).toBe("b");
  });
  it("formats a local day", () => { expect(dayOf(new Date(2026, 0, 5))).toBe("2026-01-05"); });
});

describe("NowCard", () => {
  it("shows a progress bar for the hour in progress", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(at("14:15")));
    await act(() => render(<NowCard hours={[hour("a", "14:00", { intention: "Write the draft" })]} />, host));
    const bar = host.querySelector("progress");
    expect(host.textContent).toContain("Write the draft");
    expect(bar?.getAttribute("value")).toBe("15");
    expect(bar?.getAttribute("aria-label")).toBe("Time used this hour");
    expect(bar?.getAttribute("aria-valuetext")).toBe("15 minutes in, 45 minutes left");
  });
  it("shows nothing when no hour is running", async () => {
    await act(() => render(<NowCard hours={[]} />, host));
    expect(host.innerHTML).toBe("");
  });
});

describe("topIntentions", () => {
  it("ranks by use, then by most recent, and keeps the latest category", async () => {
    const { topIntentions } = await import("../src/todayGlanceModel");
    const rows: Row[] = [
      hour("1", "09:00", { intention: "Email", category: "Admin" }),
      hour("2", "10:00", { intention: "email ", category: "Deep work" }),
      hour("3", "11:00", { intention: "Draft" }),
      hour("4", "12:00", { intention: "Review" }),
      hour("5", "13:00", { intention: "Plan" }),
      hour("6", "14:00", { intention: "Read" }),
      hour("7", "15:00", { intention: "  " }),
    ];
    expect(topIntentions(rows)).toEqual([
      { intention: "email", category: "Deep work" },
      { intention: "Read", category: "Deep work" },
      { intention: "Plan", category: "Deep work" },
      { intention: "Review", category: "Deep work" },
    ]);
    expect(topIntentions([])).toEqual([]);
  });
});

describe("IntentionChips", () => {
  it("fills the intention and its category on a tap, and marks the chip in use", async () => {
    const { IntentionChips } = await import("../src/TodayGlance");
    const onPick = vi.fn();
    await act(() => render(<IntentionChips hours={[hour("a", "09:00", { intention: "Write", category: "Admin" })]} intention="Write" onPick={onPick} />, host));
    const chip = host.querySelector<HTMLButtonElement>("button.intent-chip");
    expect(host.querySelector("fieldset")?.getAttribute("aria-label")).toBe("Used before");
    expect(chip?.getAttribute("type")).toBe("button");
    expect(chip?.getAttribute("aria-pressed")).toBe("true");
    await act(() => chip?.click());
    expect(onPick).toHaveBeenCalledWith({ intention: "Write", category: "Admin" });
  });
});

describe("TodaySoFar", () => {
  it("counts today's hours planned and closed, and badges the first hour", async () => {
    const { TodaySoFar } = await import("../src/TodayGlance");
    const today = dayOf(new Date());
    await act(() => render(<TodaySoFar hours={[hour("a", "09:00", { date: today })]} />, host));
    expect(host.textContent).toBe("Today so far: 1 hour planned · 0 finishedFirst hourCopy today's summary");
    await act(() => render(<TodaySoFar hours={[hour("a", "09:00", { date: today }), hour("b", "10:00", { date: today, status: "completed" }), hour("c", "10:00", { date: "2020-01-01" })]} />, host));
    expect(host.textContent).toBe("Today so far: 2 hours planned · 1 finishedCopy today's summary");
    await act(() => render(<TodaySoFar hours={[]} />, host));
    expect(host.innerHTML).toBe("");
  });
});

describe("daySummary", () => {
  it("lists the day's hours in start order with category and state, and is empty with none", () => {
    const rows = [hour("b", "10:00", { status: "completed", intention: "  Write   notes " }), hour("a", "09:00"), hour("c", "08:00", { date: "2020-01-01" })];
    expect(daySummary(rows, "2026-12-17")).toBe("Today, 2026-12-17\n09:00 Hour a (Deep work) - planned\n10:00 Write notes (Deep work) - finished");
    expect(daySummary(rows, "2026-12-18")).toBe("");
  });

  it("copies the summary and shows Copied", async () => {
    const { TodaySoFar } = await import("../src/TodayGlance");
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const today = dayOf(new Date());
    await act(() => render(<TodaySoFar hours={[hour("a", "09:00", { date: today })]} />, host));
    const button = host.querySelector("button.so-far-copy") as HTMLButtonElement;
    expect(button.type).toBe("button");
    await act(async () => { button.click(); await Promise.resolve(); });
    expect(writeText).toHaveBeenCalledWith(`Today, ${today}\n09:00 Hour a (Deep work) - planned`);
    expect(button.textContent).toBe("Copied");
  });
});
