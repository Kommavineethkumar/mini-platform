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
  <TodayView closeHourId={null} hours={props.hours ?? []} act={async () => true} intention="" setIntention={noop}
    expectedOutput={props.expectedOutput ?? ""} setExpected={noop} category={categories[0]} setCategory={noop}
    energy={props.energy ?? "Medium"} setEnergy={noop} />;
const button = (text: string) => [...host.querySelectorAll("button")].find(b => b.textContent === text);
/** Opens an hour's menu and gives its rows. */
const menu = async (hour: string) => {
  await act(async () => host.querySelector<HTMLButtonElement>(`button[aria-label="More for ${hour}"]`)?.click());
  return [...document.querySelectorAll('[role="menuitem"]')].map(b => b.textContent);
};
const labelled = (scope: ParentNode, text: string) => [...scope.querySelectorAll("label")].find(l => l.textContent?.startsWith(text));
const sections = () => [...host.querySelectorAll("section")];
// By its heading, not its place: between 9 and 10 the planned hour also has a card of its own above the others.
const closeOut = () => sections().find(s => s.querySelector("h2")?.textContent === "Close out");

afterEach(() => { render(null, host); vi.useRealTimers(); vi.clearAllMocks(); });

describe("Capital Today, decluttered", () => {
  it("folds Expected output, Category, Work mode and Date under More options, and opens it with one press", async () => {
    await act(() => render(view(), host));
    const plan = sections()[0];
    const disc = plan.querySelector<HTMLDetailsElement>("details.set-disc");
    if (!disc) throw new Error("Expected the More options fold");
    expect(disc.open).toBe(false);
    for (const name of ["Expected output", "Category", "Work mode"]) expect(disc.contains(labelled(plan, name) ?? null)).toBe(true);
    expect(disc.textContent).toContain("Date");
    // The visible form is Intention, Start time, More options, Plan hour.
    expect(disc.contains(plan.querySelector("#intention"))).toBe(false);
    expect(labelled(plan, "Intention")?.textContent).toBe("Intention");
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

  it("keeps one button and one menu on a row, with Start Focus timer, moving, editing and deleting in the menu", async () => {
    await act(() => render(view({ hours: [{ id: "h1", date: day(), startTime: "09:00", intention: "Draft", category: "Learning", status: "planned" }] }), host));
    const row = host.querySelector("article");
    expect([...row?.querySelectorAll("button") ?? []].map(b => b.getAttribute("aria-label"))).toEqual(["Close out Draft", "More for Draft"]);
    expect(await menu("Draft")).toEqual(["Start Focus timer", "Move to another time", "Edit intention", "Delete hour"]);
  });

  it("shows one notice at a time: the Focus result wins over the close-out reminder", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = new Date(); now.setHours(15, 0, 0, 0); vi.setSystemTime(now);
    send.mockResolvedValue({ ok: false, status: "cancelled" });
    await act(() => render(view({ hours: [{ id: "h1", date: day(now), startTime: "09:00", intention: "Draft", category: "Learning", status: "planned" }] }), host));
    const reminders = labelled(host, "Gentle close-out reminders")?.querySelector("input");
    if (!reminders) throw new Error("Expected the reminders checkbox");
    await act(() => { reminders.click(); });
    expect(host.querySelectorAll('p[role="status"]')).toHaveLength(1);
    expect(host.querySelector('p[role="status"]')?.textContent).toContain("An hour has ended");
    await menu("Draft");
    await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(b => b.textContent === "Start Focus timer")?.click(); });
    const notes = host.querySelectorAll('p[role="status"]');
    expect(notes).toHaveLength(1);
    expect(notes[0].textContent).toBe("Focus start cancelled.");
  });

  it("offers close-out reminders only while today has a planned hour", async () => {
    await act(() => render(view(), host));
    expect(labelled(host, "Gentle close-out reminders")).toBeUndefined();
    await act(() => render(view({ hours: [{ id: "h1", date: day(), startTime: "09:00", intention: "Draft", category: "Learning", status: "planned" }] }), host));
    expect(labelled(host, "Gentle close-out reminders")).toBeDefined();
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
    for (const name of ["Actual activity", "Output", "Value (1–5)", "Focus (1–5)"]) expect(disc.contains(labelled(close, name) ?? null)).toBe(false);
  });

  it("opens the close-out fold by itself when Energy is not Medium", async () => {
    await act(() => render(view({ energy: "High", hours: [{ id: "h1", date: day(), startTime: "09:00", intention: "Draft", category: "Learning", status: "planned" }] }), host));
    await act(() => { button("Close out")?.click(); });
    expect(closeOut()?.querySelector<HTMLDetailsElement>("details.set-disc")?.open).toBe(true);
  });

  it("names an hour's status in plain words", async () => {
    await act(() => render(view({ hours: [
      { id: "h1", date: day(), startTime: "10:00", intention: "Done", category: "Learning", status: "completed" },
      { id: "h2", date: day(), startTime: "09:00", intention: "Next", category: "Learning", status: "planned" },
    ] }), host));
    const rows = [...host.querySelectorAll("article p")].map(p => p.textContent);
    expect(rows).toEqual(["Planned · Learning", "Completed · Learning"]);
  });
});
