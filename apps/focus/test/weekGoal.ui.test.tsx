// @vitest-environment happy-dom
// A goal for the week: setting it, the line, the opened week, the way back, and its place beside what else stands under the timer.
import { homeOf } from "@mini/types/region";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";

// Weeks begin on Monday where these are read, whatever this computer says.
Object.assign(globalThis, { miniHome: homeOf({ country: "GB" }) });

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const at = (d: number, h = 9, month = 5) => new Date(2026, month, d, h).getTime();
const block = (title: string, focusedMin: number, when: number, more: object = {}) => { const iso = new Date(when).toISOString(); return { id: iso, title, startedAt: iso, completedAt: iso, plannedMin: 50, focusedMin, summary: "", ...more }; };
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 6; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent)?.trim().startsWith(text) && !b.closest("[hidden]"));
const press = async (text: string) => { const b = button(text); if (!b) throw new Error(`No button ${text}`); await act(async () => { b.click(); }); await flush(); };
const write = async (sel: string, text: string) => { await act(async () => { const i = root.querySelector<HTMLInputElement>(sel); if (!i) throw new Error(sel); i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const line = () => (root.querySelector(".week-goal") ? [...root.querySelectorAll(".week-goal :is(.mini-disc-title, .mini-disc-sub)")].map((e) => e.textContent).join(". ") : undefined);
const HOURS = ".goal-form .mini-num input";
const stored = () => host.store().get("focus.weekGoal");

beforeEach(() => {
  host.reset();
  vi.useFakeTimers({ toFake: ["Date"], now: at(3, 12) });
  root = document.createElement("div"); document.body.append(root);
  host.state.settings = { labsFocusGoal: true };
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

describe("a goal for the week", () => {
  it("off, reads and shows nothing", async () => {
    host.state.settings = {};
    host.store().set("focus.weekGoal", { minutes: 480, things: [] });
    await mount();
    expect(root.querySelector(".week-goal")).toBeNull();
    expect(host.callsTo("focus.digest.list.v1")).toEqual([]);
  });

  it("is set from the person's own average, with a thing, and says how the week goes", async () => {
    host.store().set("focus.digests", [block("Spec", 340, at(27, 9, 4)), block("Email", 50, at(2)), block("Spec", 100, at(3))]);
    await mount();
    expect(line()).toBe("Set a goal for the week");
    await press("Set a goal for the week");
    // Nothing takes the place of the last 7 days before there is a goal.
    expect(root.querySelector(".week")).not.toBeNull();
    expect(root.querySelector(".goal-form")?.textContent).toContain("Last week it was 5 h 40 min.");
    expect(root.querySelector<HTMLInputElement>(HOURS)?.value).toBe("5.5");
    await write(HOURS, "8");
    await press("Add Spec");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Hours for Spec");
    await write(".goal-thing input", "3");
    await press("Save goal");
    expect(stored()).toEqual({ minutes: 480, things: [{ key: "title:spec", title: "Spec", minutes: 180 }] });
    expect(line()).toBe("2 h 30 min of 8 h this week. Three 50 minute blocks a day gets there");
    expect(document.activeElement?.classList.contains("mini-disc-head")).toBe(true);
    expect(root.querySelector(".goal-things")?.textContent).toContain("1 h 40 min of 3 h");
    expect([...root.querySelectorAll(".goal-chart li")].map((l) => l.textContent)).toEqual(["Monday: no focus", "Tuesday: 50 min", "Today: 1 h 40 min", "Thursday: still to come", "Friday: still to come", "Saturday: still to come", "Sunday: still to come"]);
    // The opened goal draws the week, so the bars of the last 7 days step back.
    expect(root.querySelector(".week")).toBeNull();
    await press("2 h 30 min of 8 h");
    expect(root.querySelector(".week")).not.toBeNull();
  });

  it("refuses hours that make no goal, in words, and keeps what was typed", async () => {
    await mount();
    await press("Set a goal"); await write(HOURS, "0"); await press("Save goal");
    expect(root.querySelector(".goal-form [role=alert]")?.textContent).toBe("Enter 1 to 60 hours.");
    expect(root.querySelector<HTMLInputElement>(HOURS)?.value).toBe("0");
    expect(stored()).toBeUndefined();
  });

  it("ties what is wrong with the hours of one thing to its box", async () => {
    host.store().set("focus.digests", [block("Spec", 100, at(3))]);
    await mount();
    await press("Set a goal for the week"); await press("Add Spec"); await write(".goal-thing input", "0"); await press("Save goal");
    const box = root.querySelector<HTMLInputElement>(".goal-thing input");
    expect(box?.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(box?.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Enter half an hour to 60 hours for Spec, or take it off.");
  });

  it("is changed in the middle of the week, and removed, each with a way back", async () => {
    host.store().set("focus.weekGoal", { minutes: 480, things: [] });
    host.store().set("focus.digests", [block("Spec", 100, at(2))]);
    await mount();
    await press("1 h 40 min of 8 h"); await press("Edit goal");
    expect(document.activeElement).toBe(root.querySelector(HOURS));
    await write(HOURS, "4"); await press("Save goal");
    expect(line()).toMatch(/^1 h 40 min of 4 h/);
    await press("Undo");
    expect(line()).toMatch(/^1 h 40 min of 8 h/);
    await press("Edit goal"); await press("Remove goal");
    expect(stored()).toBeUndefined();
    expect(root.querySelector(".goal-said")?.textContent).toContain("Goal removed.");
    await press("Undo");
    expect(stored()).toEqual({ minutes: 480, things: [] });
  });

  it("counts a block as it finishes, says a reached goal quietly, and steps aside while one runs", async () => {
    host.store().set("focus.weekGoal", { minutes: 60, things: [] });
    host.store().set("focus.digests", [block("Spec", 50, at(2))]);
    await mount();
    expect(line()).toBe("50 min of 1 h this week. One more 50 minute block gets there");
    await press("Start 25m");
    expect(root.querySelector(".week-goal")).toBeNull();
    vi.setSystemTime(at(3, 12) + 20 * 60_000);
    await press("Finish early");
    expect(line()).toBe("Goal reached: 1 h 10 min this week, 10 min over");
    expect(root.querySelectorAll(".cta")).toHaveLength(1);
  });

  it("goes by the working days Schedule gives", async () => {
    host.store().set("focus.weekGoal", { minutes: 300, things: [] });
    const day = (n: number, off: boolean) => ({ day: `2026-06-0${n}`, off, hours: off ? [] : [{ start: `2026-06-0${n}T09:00`, end: `2026-06-0${n}T17:00` }] });
    host.state.actions.set("schedule.hours.read.v1", () => ({ own: true, words: "", days: [1, 2, 3, 4, 5, 6, 7].map((n) => day(n, n > 3)) }));
    await mount();
    expect(host.callsTo("schedule.hours.read.v1")[0]?.input).toEqual({ from: "2026-06-01", to: "2026-06-07" });
    // Only today is left of the working week.
    expect(line()).toBe("Your goal is 5 h this week");
    await press("Your goal is 5 h");
    expect(root.querySelector(".goal-days figcaption")?.textContent).toBe("1 h 40 min a working day makes 5 h");
  });

  it("says when the goal could not be saved, and keeps the form", async () => {
    await mount();
    await press("Set a goal");
    host.state.failKeys = /weekGoal/;
    await press("Save goal");
    expect(root.querySelector(".goal-problem")?.textContent).toBe("Your goal could not be saved on this device. Try again.");
    expect(root.querySelector(HOURS)).not.toBeNull();
  });

  it("follows the workspace in front", async () => {
    host.store().set("focus.weekGoal", { minutes: 480, things: [] });
    await mount();
    await act(async () => host.setContext({ workspace: "local:two" })); await flush();
    expect(line()).toBe("Set a goal for the week");
  });
});

describe("its place", () => {
  it("is under Start when nothing else speaks there, and with the week further down when something does", async () => {
    host.store().set("focus.weekGoal", { minutes: 480, things: [] });
    await mount();
    expect(root.querySelector(".stage-card .week-goal")).not.toBeNull();
    act(() => render(null, root));
    host.state.settings = { labsFocusGoal: true, labsNextStep: true };
    host.store().set("focus.nextSteps", [{ id: "s", title: "Spec", step: "draft the risks", at: Date.now() - 1000 }]);
    await mount();
    expect(root.querySelector(".stage-card .week-goal")).toBeNull();
    expect(root.querySelectorAll(".week-goal")).toHaveLength(1);
    await press("Done with it");
    expect(root.querySelector(".stage-card .week-goal")).not.toBeNull();
  });

  it("the open tasks fold into one row while a planned card speaks, and open from there", async () => {
    host.state.settings = { labsFocusTasks: true, labsPlannedNext: true };
    const task = (id: string, title: string) => ({ id, title, columnId: "todo", updatedAt: 1 });
    host.state.actions.set("teamboard.today.list.v1", () => ({ day: "2026-06-03", tasks: [{ id: "a", title: "Review the budget", minutes: 30, done: false }] }));
    host.state.actions.set("teamboard.tasks.list.v1", () => ({ board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [task("a", "Review the budget"), task("b", "Book the venue")] }));
    await mount();
    expect(button("Book the venue")).toBeUndefined();
    await press("Your open tasks");
    await press("Book the venue");
    expect(root.querySelector<HTMLInputElement>("label.intention input")?.value).toBe("Book the venue");
    await press("Not now");
    expect(root.querySelector("#focus-tasks-h")).not.toBeNull();
  });
});
