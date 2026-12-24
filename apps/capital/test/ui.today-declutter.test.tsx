// @vitest-environment happy-dom
// Today keeps one short form and one action per row at rest; every moved field and action stays one press away.
import { formatShortcut } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn());
vi.mock("@mini/sdk", () => ({
  mini: { context: { workspace: "local:one" }, intents: { send }, activeInterval: () => () => {} },
}));
import { categories, type Row } from "../src/core";
import { TodayView } from "../src/TodayView";

const host = document.body.appendChild(document.createElement("div"));
const noop = () => {};
const pad = (n: number) => String(n).padStart(2, "0");
const day = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const view = (props: { hours?: Row[]; expectedOutput?: string; energy?: string } = {}) =>
  <TodayView closeHourId={null} hours={props.hours ?? []} act={async () => true} actAll={async () => 1} intention="" setIntention={noop}
    expectedOutput={props.expectedOutput ?? ""} setExpected={noop} category={categories[0]} setCategory={noop}
    energy={props.energy ?? "Medium"} setEnergy={noop} />;
const button = (text: string) => [...host.querySelectorAll("button")].find(b => b.textContent === text);
const labelled = (scope: ParentNode, text: string) => [...scope.querySelectorAll("label")].find(l => l.textContent?.startsWith(text));
const sections = () => [...host.querySelectorAll("section")];
// By its heading, not its place: between 9 and 10 the planned hour also has a card of its own above the others.
const closeOut = () => sections().find(s => s.querySelector("h2")?.textContent === "How did it go?");

afterEach(() => { render(null, host); vi.useRealTimers(); vi.clearAllMocks(); });

describe("Capital Today, decluttered", () => {
  it("folds Expected result, Category, Work mode and Date under More options, and opens it with one press", async () => {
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

  it("keeps Start Focus timer in the row, reachable by keyboard, and shows it on hover or focus", async () => {
    await act(() => render(view({ hours: [{ id: "h1", date: day(), startTime: "09:00", intention: "Draft", category: "Learning", status: "planned" }] }), host));
    const start = button("Start Focus timer");
    if (!start) throw new Error("Expected the Focus start control");
    expect(start.classList.contains("row-extra")).toBe(true);
    expect(start.hidden).toBe(false);
    expect(start.tabIndex).toBeGreaterThanOrEqual(0);
    expect(button("Finish")).toBeDefined();
  });

  it("shows one notice at a time: the Focus result wins over the close-out reminder", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date(); now.setHours(15, 0, 0, 0); vi.setSystemTime(now);
    send.mockResolvedValue({ ok: false, status: "cancelled" });
    await act(() => render(view({ hours: [{ id: "h1", date: day(now), startTime: "09:00", intention: "Draft", category: "Learning", status: "planned" }] }), host));
    const reminders = labelled(host, "Tell me when an hour has ended")?.querySelector("input");
    if (!reminders) throw new Error("Expected the reminders checkbox");
    await act(() => { reminders.click(); });
    expect(host.querySelectorAll('p[role="status"]')).toHaveLength(1);
    expect(host.querySelector('p[role="status"]')?.textContent).toContain("An hour has ended");
    await act(async () => { button("Start Focus timer")?.click(); });
    const notes = host.querySelectorAll('p[role="status"]');
    expect(notes).toHaveLength(1);
    expect(notes[0].textContent).toBe("Focus start cancelled.");
  });

  it("offers close-out reminders only while today has a planned hour", async () => {
    await act(() => render(view(), host));
    expect(labelled(host, "Tell me when an hour has ended")).toBeUndefined();
    await act(() => render(view({ hours: [{ id: "h1", date: day(), startTime: "09:00", intention: "Draft", category: "Learning", status: "planned" }] }), host));
    expect(labelled(host, "Tell me when an hour has ended")).toBeDefined();
  });

  it("keeps one primary while a close-out is open, and folds its rarer fields", async () => {
    await act(() => render(view({ hours: [{ id: "h1", date: day(), startTime: "09:00", intention: "Draft", category: "Learning", status: "planned" }] }), host));
    expect(button("Plan hour")?.classList.contains("primary")).toBe(true);
    await act(() => { button("Finish")?.click(); });
    expect(button("Plan hour")?.classList.contains("primary")).toBe(false);
    expect(button("Save")?.classList.contains("primary")).toBe(true);
    expect(host.querySelectorAll("button.primary")).toHaveLength(1);
    const close = closeOut();
    if (!close) throw new Error("Expected the close-out section");
    const disc = close.querySelector<HTMLDetailsElement>("details.set-disc");
    if (!disc) throw new Error("Expected the close-out More options fold");
    expect(disc.open).toBe(false);
    for (const name of ["Energy", "Interruptions", "Notes", "Follow-up"]) expect(disc.contains(labelled(close, name) ?? null)).toBe(true);
    for (const name of ["Actual activity", "Output", "Value, 1 low to 5 high", "Focus, 1 low to 5 high"]) expect(disc.contains(labelled(close, name) ?? null)).toBe(false);
  });

  it("opens the close-out fold by itself when Energy is not Medium", async () => {
    await act(() => render(view({ energy: "High", hours: [{ id: "h1", date: day(), startTime: "09:00", intention: "Draft", category: "Learning", status: "planned" }] }), host));
    await act(() => { button("Finish")?.click(); });
    expect(closeOut()?.querySelector<HTMLDetailsElement>("details.set-disc")?.open).toBe(true);
  });

  it("shows the categories in everyday words and still saves the names it always had", async () => {
    await act(() => render(view(), host));
    const options = [...host.querySelectorAll<HTMLOptionElement>("option")].filter(o => (categories as readonly string[]).includes(o.value));
    expect(options.map(o => o.value)).toEqual([...categories]);
    expect(options.map(o => o.textContent)).toEqual(["Learning", "Making something", "New opportunities", "Saving time later", "Main work", "Looking back and improving"]);
  });

  it("names an hour's status in plain words", async () => {
    await act(() => render(view({ hours: [
      { id: "h1", date: day(), startTime: "08:00", intention: "Done", category: "Learning", status: "completed" },
      { id: "h2", date: day(), startTime: "09:00", intention: "Next", category: "Work & Domain Depth", status: "planned" },
    ] }), host));
    const rows = [...host.querySelectorAll("article p")].map(p => p.textContent);
    expect(rows).toEqual(["Finished", "Planned · Main work"]);
  });
});
