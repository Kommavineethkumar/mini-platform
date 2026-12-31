// @vitest-environment happy-dom
// A block that ran out while nobody looked, and one that waits during an interruption.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const MIN = 60_000, START = new Date(2026, 5, 3, 18, 40).getTime();
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const press = async (text: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim().startsWith(text)); if (!b) throw new Error(`No button ${text}`); await act(async () => { b.click(); }); await flush(); };

beforeEach(() => { host.reset(); vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: START }); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("a block that ran out in the evening counts for that evening, also when Focus is opened the next morning", async () => {
  await mount(); await press("Start");
  act(() => render(null, root));
  vi.setSystemTime(new Date(2026, 5, 4, 9, 0));
  await mount();
  expect(root.querySelector(".recent time")?.textContent).toMatch(/^Yesterday 7:05\sPM$/);
  expect(root.querySelector(".stats")?.textContent ?? "").not.toContain("completed today");
});

it("a paused block says when it would end if you went on now, and that is later when you come back later", async () => {
  await mount(); await press("Start");
  await act(async () => { await vi.advanceTimersByTimeAsync(5 * MIN); }); await flush();
  await press("Pause");
  expect(root.querySelector(".ends")?.textContent).toMatch(/^Resume now to end at 7:05\sPM$/);
  // The minutes tick only in a window somebody sees; opened again it reads the clock.
  await act(async () => { await vi.advanceTimersByTimeAsync(10 * MIN); }); await flush(); act(() => render(null, root)); await mount();
  expect(root.querySelector(".ends")?.textContent).toMatch(/^Resume now to end at 7:15\sPM$/);
});

const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent ?? "").trim().startsWith(name));
const go = async (min: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(min * MIN); }); await flush(); };
const log = () => host.store().get("focus.digests") as { focusedMin: number; completedAt: string }[];

it("somebody who kept working after the time was up adds it in one press, and can take it back", async () => {
  await mount(); await press("Start"); await go(26);
  expect(button("Add ")).toBeUndefined();
  await go(22); act(() => render(null, root)); await mount();
  expect(root.querySelector(".went-on p")?.textContent).toMatch(/after 7:05\sPM\?$/);
  await press("Add 23 min");
  expect(log()).toMatchObject([{ focusedMin: 48 }]);
  expect(root.querySelector(".fixed-end")?.textContent).toContain("now counts 48 min.");
  expect(root.querySelector(".recent-m")?.textContent).toMatch(/^48 min · Today 7:28\sPM$/);
  expect(document.activeElement).toBe(root.querySelector(".cta"));
  await press("Undo");
  expect(log()).toMatchObject([{ focusedMin: 25 }]);
  // The next block is asked about like the first.
  await press("Add 23 min"); await press("Start"); await go(32); await act(async () => { host.tick(); }); await flush();
  expect(root.querySelector(".fixed-end")).toBeNull(); expect(root.querySelector(".went-on")).not.toBeNull();
});

it("No is remembered, and a break taken after the block is the same answer", async () => {
  await mount(); await press("Start"); await go(32); act(() => render(null, root)); await mount(); await press("No");
  act(() => render(null, root)); await mount();
  expect(root.querySelector(".went-on")).toBeNull();
  await press("Start"); await go(26); await press("Take a 5 min break"); await go(12); act(() => render(null, root)); await mount();
  expect(root.querySelector(".recent")).not.toBeNull();
  expect(root.querySelector(".went-on")).toBeNull();
});

it("a recent block's end is changed under it: a time that cannot be is said, and Cancel changes nothing", async () => {
  await mount(); await press("Start"); await go(60);
  const pencil = button("Change or remove"); if (!pencil) throw new Error("no pencil");
  await act(async () => pencil.click());
  const field = root.querySelector<HTMLInputElement>(".fix-end input"); if (!field) throw new Error("no field");
  expect(field.value).toBe("19:05"); expect(document.activeElement).toBe(field);
  const put = async (v: string) => { await act(async () => { field.value = v; field.dispatchEvent(new Event("input", { bubbles: true })); }); };
  await put("21:00");
  expect(root.querySelector(".fix-end p")?.textContent).toMatch(/^Pick a time from 6:41\sPM to 7:40\sPM\.$/);
  expect(root.querySelector<HTMLButtonElement>(".fix-end [type=submit]")?.disabled).toBe(true);
  await press("Cancel"); expect(log()).toMatchObject([{ focusedMin: 25 }]);
  await act(async () => button("Change or remove")?.click());
  const again = root.querySelector<HTMLInputElement>(".fix-end input"); if (!again) throw new Error("no field");
  await act(async () => { again.value = "18:55"; again.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(root.querySelector(".fix-end p")?.textContent).toBe("It will count 15 min.");
  await act(async () => { root.querySelector<HTMLFormElement>(".fix-end")?.requestSubmit(); }); await flush();
  expect(log()).toMatchObject([{ focusedMin: 15 }]); expect(root.querySelector(".fix-end")).toBeNull();
  expect(root.querySelector(".recent .fixed-end")?.textContent).toContain("now counts 15 min."); expect(root.querySelectorAll(".fixed-end")).toHaveLength(1);
});

it("Undo gives a block with a pause in it the minutes it had, also when the other end left it none", async () => {
  await mount(); await press("Start"); await go(20); await press("Pause"); await go(30); await press("Resume"); await go(6);
  expect(log()).toMatchObject([{ focusedMin: 25 }]);
  const before = log()[0]?.completedAt;
  await act(async () => button("Change or remove")?.click());
  const field = root.querySelector<HTMLInputElement>(".fix-end input"); if (!field) throw new Error("no field");
  await act(async () => { field.value = "18:45"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { root.querySelector<HTMLFormElement>(".fix-end")?.requestSubmit(); }); await flush();
  expect(log()).toMatchObject([{ focusedMin: 0 }]);
  await press("Undo");
  expect(log()).toMatchObject([{ focusedMin: 25, completedAt: before }]);
});

it("a block that should not count is taken out, also right after it began, and Undo brings it back", async () => {
  await mount(); await press("Start"); await act(async () => { await vi.advanceTimersByTimeAsync(5_000); }); await press("Finish early");
  expect(root.querySelector(".stats")?.textContent).toContain("1 block completed today");
  await act(async () => button("Change or remove")?.click());
  // No other end fits in its first minute, but the pencil still opens.
  expect(root.querySelector(".fix-end input[type=time]")).toBeNull();
  expect(root.querySelector(".fix-end p")?.textContent).toBe("Counts under a minute.");
  const before = log();
  await press("Remove"); await act(async () => { await vi.advanceTimersByTimeAsync(50); }); await flush();
  expect(log()).toEqual([]);
  expect(root.querySelector(".recent .fixed-end")?.textContent).toContain("no longer counts.");
  expect(root.querySelector(".stats")?.textContent ?? "").not.toContain("completed today");
  expect(document.activeElement?.textContent).toBe("Undo");
  await press("Undo");
  expect(log()).toEqual(before);
  expect(root.querySelector(".stats")?.textContent).toContain("1 block completed today");
});

it("a block gets another name after it ended, which every list of the week goes by, and Undo gives the old one back", async () => {
  host.setLab("labsFocusGoal", true); host.store().set("focus.weekGoal", { minutes: 600, things: [] });
  await mount(); await press("Start"); await go(26);
  const open = async () => { await act(async () => button("Change or remove")?.click()); };
  const name = () => { const i = root.querySelector<HTMLInputElement>(".fix-name input"); if (!i) throw new Error("no name"); return i; };
  await open();
  await act(async () => { name().value = "  Tax\n return "; name().dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { root.querySelector<HTMLFormElement>(".fix-end")?.requestSubmit(); }); await flush();
  expect(log()).toMatchObject([{ title: "Tax return", focusedMin: 25, summary: 'Focused 25 min on "Tax return"' }]);
  expect(root.querySelector(".recent .fixed-end")?.textContent).toContain("Deep block is now Tax return.");
  expect(root.querySelector(".recent strong")?.textContent).toBe("Tax return");
  await press("Undo");
  expect(log()).toMatchObject([{ title: "Deep block", focusedMin: 25 }]);
  // The goal for the week counts another end at once.
  expect(root.querySelector(".goal-line")?.textContent).toContain("25 min of 10 h");
  await open();
  const field = root.querySelector<HTMLInputElement>(".fix-end input[type=time]"); if (!field) throw new Error("no field");
  await act(async () => { field.value = "18:55"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { root.querySelector<HTMLFormElement>(".fix-end")?.requestSubmit(); }); await flush();
  expect(root.querySelector(".goal-line")?.textContent).toContain("15 min of 10 h");
});

it("the name of a block for a task is the task's, and is not changed here", async () => {
  const at = new Date(START - 60 * MIN).toISOString();
  host.store().set("focus.digests", [{ id: at, startedAt: at, title: "Write spec", linkedTaskId: "t1", completedAt: new Date(START - 30 * MIN).toISOString(), plannedMin: 30, focusedMin: 30, summary: "" }]);
  await mount(); await act(async () => button("Change or remove")?.click());
  expect(root.querySelector(".fix-end input[type=time]")).not.toBeNull();
  expect(root.querySelector(".fix-name")).toBeNull();
});

it("a block left on pause overnight says since when, and finished the next day it counts for the day it was worked on", async () => {
  vi.setSystemTime(new Date(2026, 11, 31, 17, 40));
  await mount(); await press("Start"); await go(12); await press("Pause");
  expect(root.querySelector(".ends-since")).toBeNull();
  act(() => render(null, root));
  vi.setSystemTime(new Date(2027, 0, 1, 9, 0));
  await mount();
  expect(root.querySelector(".ends-since")?.textContent).toMatch(/^On pause since yesterday 5:52\sPM\. Finish early counts it for that day\.$/);
  await press("Finish early");
  expect(log()).toMatchObject([{ focusedMin: 12, completedAt: new Date(2026, 11, 31, 17, 52).toISOString() }]);
  expect(root.querySelector(".recent time")?.textContent).toMatch(/^Yesterday 5:52\sPM$/);
});

it("a block paused, resumed the next day and finished then counts for that day", async () => {
  vi.setSystemTime(new Date(2026, 11, 31, 17, 40));
  await mount(); await press("Start"); await go(12); await press("Pause");
  act(() => render(null, root)); vi.setSystemTime(new Date(2027, 0, 1, 9, 0)); await mount();
  await press("Resume"); await go(5); await press("Finish early");
  expect(log()).toMatchObject([{ focusedMin: 17, completedAt: new Date(2027, 0, 1, 9, 5).toISOString() }]);
});
