// @vitest-environment happy-dom
// Today keeps one short form and one action per row at rest; every moved field and action stays one press away.
import { formatShortcut } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", () => ({
  mini: { context: { workspace: "local:one" }, intents: { send }, activeInterval: () => () => {} },
}));
import { type Row, USUAL_CATEGORY } from "../src/core";
import { TodayView, type TodayWork } from "../src/TodayView";

const host = document.body.appendChild(document.createElement("div"));
const noop = () => {};
const pad = (n: number) => String(n).padStart(2, "0");
const day = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const view = (props: { hours?: Row[]; expectedOutput?: string; energy?: string; work?: TodayWork } = {}) =>
  <TodayView {...(props.work ? { work: props.work } : {})} closeHourId={null} hours={props.hours ?? []} act={async () => true} actAll={async () => 1} intention="" setIntention={noop}
    expectedOutput={props.expectedOutput ?? ""} setExpected={noop} category={USUAL_CATEGORY} setCategory={noop}
    energy={props.energy ?? "Medium"} setEnergy={noop} />;
const button = (text: string) => [...host.querySelectorAll("button")].find(b => b.textContent === text);
const labelled = (scope: ParentNode, text: string) => [...scope.querySelectorAll("label")].find(l => l.textContent?.startsWith(text));
const sections = () => [...host.querySelectorAll("section")];
/** One row of the menu of the day. */
const fromMenu = async (label: string) => {
  await act(async () => { host.querySelector<HTMLElement>('[aria-label="More for today"]')?.click(); });
  const row = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(b => b.textContent?.startsWith(label));
  if (!row) throw new Error(`No ${label}`);
  await act(async () => { row.click(); await Promise.resolve(); });
};
// By its heading, not its place: between 9 and 10 the planned hour also has a card of its own above the others.
const closeOut = () => sections().find(s => s.querySelector("h2")?.textContent === "Close out");

// Late in the day the form is for tomorrow, and opens More options to say so.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 24, 9, 30)); });
afterEach(() => { render(null, host); vi.useRealTimers(); vi.clearAllMocks(); localStorage.clear(); });

const WORK = { timer: null, hour: null, start() {}, open() {}, startNow: async () => true };
describe("Capital Today, decluttered", () => {
  it("folds Expected output, Category, Work mode and Date under More options, and opens it with one press", async () => {
    // In the day's last hour the next free hour is tomorrow's, and the fold opens by itself to show that date.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10, 30) });
    await act(() => render(view(), host));
    const plan = sections()[0];
    const disc = plan.querySelector<HTMLDetailsElement>("details.set-disc");
    if (!disc) throw new Error("Expected the More options fold");
    expect(disc.open).toBe(false);
    for (const name of ["What will be done by the end?", "Category", "Who does it?"]) expect(disc.contains(labelled(plan, name) ?? null)).toBe(true);
    expect(disc.textContent).toContain("Date");
    // The visible form is What will you do?, Start time, More options, Plan hour.
    expect(disc.contains(plan.querySelector("#intention"))).toBe(false);
    expect(labelled(plan, "What will you do?")?.textContent).toBe("What will you do?");
    expect(plan.querySelector("#intention")?.getAttribute("title")).toBe(`Shortcut: ${formatShortcut("Mod+Shift+K")}`);
    expect(plan.querySelector("#intention")?.getAttribute("aria-keyshortcuts")).toBe("Control+Shift+K Meta+Shift+K");
    const summary = disc.querySelector("summary");
    expect(summary?.textContent).toBe("More options");
    await act(() => { disc.open = true; disc.dispatchEvent(new Event("toggle")); });
    expect(disc.open).toBe(true);
  });

  it("opens More options by itself when a folded field already holds a value", async () => {
    await act(() => render(view({ expectedOutput: "Draft" }), host));
    expect(sections()[0].querySelector<HTMLDetailsElement>("details.set-disc")?.open).toBe(true);
  });

  it("keeps Start in the row, reachable by keyboard, and shows it on hover or focus", async () => {
    await act(() => render(view({ work: WORK, hours: [{ id: "h1", date: day(), startTime: "09:00", intention: "Draft", category: "Learning", status: "planned" }] }), host));
    const start = [...host.querySelectorAll<HTMLButtonElement>("article button")].find(b => b.textContent === "Start");
    if (!start) throw new Error("Expected the Focus start control");
    expect(start.classList.contains("row-extra")).toBe(true);
    expect(start.hidden).toBe(false);
    expect(start.tabIndex).toBeGreaterThanOrEqual(0);
    expect(button("Close out")).toBeDefined();
  });

  it("reminds of an hour that has ended, and not of the one that Focus has the time for", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date(); now.setHours(15, 0, 0, 0); vi.setSystemTime(now);
    const hour = { id: "h1", date: day(now), startTime: "09:00", intention: "Draft", category: "Learning", status: "planned" }, note = () => host.querySelector('p[role="status"]')?.textContent;
    await act(() => render(view({ work: WORK, hours: [hour] }), host));
    await fromMenu("Turn on close-out reminders");
    expect(host.querySelectorAll('p[role="status"]')).toHaveLength(1);
    expect(note()).toContain("An hour has ended");
    const timer = { hourId: "h1", title: "Draft", state: "running" as const, endsAt: now.getTime() + 600_000, leftMs: 0, minutes: 60, as: { startedAt: "", endsAt: "", status: "active" } };
    await act(() => render(view({ work: { ...WORK, hour, timer }, hours: [hour] }), host));
    expect(note()).toBe("");
    expect(host.querySelector(".wk-card")?.textContent).toContain("10 minutes left");
    expect([...host.querySelectorAll("button.primary")].map(b => b.textContent)).toEqual(["Open"]);
  });

  it("keeps the reminders and the summary in the menu of the day, and remembers the reminders", async () => {
    const hours = [{ id: "h1", date: day(), startTime: "09:00", intention: "Draft", category: "Learning", status: "planned" }], writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await act(() => render(view(), host));
    expect(host.querySelector('[aria-label="More for today"]')).toBeNull();
    await act(() => render(view({ hours }), host));
    await fromMenu("Copy today’s summary");
    expect(writeText).toHaveBeenCalledWith(`Today, ${day()}\n09:00 Draft (Learning) - planned`);
    expect(host.textContent).toContain("Copied today’s summary.");
    await fromMenu("Turn on close-out reminders");
    // Still on the next time Today opens.
    render(null, host);
    await act(() => render(view({ hours }), host));
    await fromMenu("Stop close-out reminders");
    expect(localStorage.getItem("capital.reminders")).toBeNull();
  });

  it("keeps one primary while a close-out is open, and folds its rarer fields", async () => {
    await act(() => render(view({ hours: [{ id: "h1", date: day(), startTime: "09:00", intention: "Draft", category: "Learning", status: "planned" }] }), host));
    expect(button("Plan hour")?.classList.contains("primary")).toBe(true);
    await act(() => { button("Close out")?.click(); });
    expect(button("Plan hour")?.classList.contains("primary")).toBe(false);
    expect(button("Save close-out")?.classList.contains("primary")).toBe(true);
    expect(host.querySelectorAll("button.primary")).toHaveLength(1);
    const close = closeOut();
    if (!close) throw new Error("Expected the close-out section");
    const disc = close.querySelector<HTMLDetailsElement>("details.set-disc");
    if (!disc) throw new Error("Expected the close-out More options fold");
    expect(disc.open).toBe(false);
    for (const name of ["Energy", "Interruptions", "Notes", "Follow-up"]) expect(disc.contains(labelled(close, name) ?? null)).toBe(true);
    for (const name of ["What happened", "Output"]) expect(disc.contains(labelled(close, name) ?? null)).toBe(false);
    // Value and Focus are picked the way the value of an earlier day is, or typed.
    const marks = [...close.querySelectorAll<HTMLElement>(".close-rate [role=radiogroup]")];
    expect(marks.map(m => m.getAttribute("aria-label"))).toEqual(["Value, 1 low to 5 high", "Focus, 1 low to 5 high"]);
    const picked = () => marks.map(m => m.querySelector("[aria-checked=true]")?.textContent);
    expect(picked()).toEqual(["3", "3"]);
    await act(async () => { marks[0]?.querySelectorAll("button")[4]?.click(); });
    await act(async () => { marks[1]?.querySelector("button")?.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true })); });
    expect(picked()).toEqual(["5", "2"]);
  });

  it("opens the close-out fold by itself when Energy is not Medium", async () => {
    await act(() => render(view({ energy: "High", hours: [{ id: "h1", date: day(), startTime: "09:00", intention: "Draft", category: "Learning", status: "planned" }] }), host));
    await act(() => { button("Close out")?.click(); });
    expect(closeOut()?.querySelector<HTMLDetailsElement>("details.set-disc")?.open).toBe(true);
  });

  it("names an hour's status in plain words", async () => {
    await act(() => render(view({ hours: [
      { id: "h1", date: day(), startTime: "08:00", intention: "Done", category: "Learning", status: "completed" },
      { id: "h2", date: day(), startTime: "09:00", intention: "Next", category: "Learning", status: "planned" },
    ] }), host));
    const rows = [...host.querySelectorAll("article p")].map(p => p.textContent);
    expect(rows).toEqual(["Closed · Learning", "Planned · Learning"]);
  });
});
