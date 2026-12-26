// @vitest-environment happy-dom
// "Remind me to check in" in a workspace of one's own: set, changed, stopped and taken back, and what the worker's run is told.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { button, cap, click, fake, LOCAL, mount, must, reset, root, settle, SHARED, state } from "./labsHarness";
vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { REMIND, reminderId, SHOW } from "../src/dayReminder";
import { dueNow, ME, ownEntry, readOwn } from "../src/remindMe";

const mini = fake as unknown as { cap: unknown };
let timers: Record<string, unknown>[], refuse: boolean, shows: boolean;
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
beforeEach(() => {
  timers = []; refuse = false; shows = true;
  mini.cap = async (name: string, op: string, a: Record<string, unknown>) => {
    if (name === "actions.invoke") return { actions: shows ? [{ id: SHOW }] : [] };
    if (name !== "schedule") return cap(name, op, a as never);
    if (op === "list") return { schedules: structuredClone(timers) };
    if (refuse) throw new Error("Mini is busy.");
    timers = timers.filter(t => t.id !== a.id);
    if (op === "set") timers.push({ ...a, spec: { at: a.daily, days: a.days } });
    return {};
  };
});
afterEach(async () => { await reset(); mini.cap = cap; });
const line = () => root.querySelector(".own-remind")?.textContent ?? "";

describe("Remind me to check in", () => {
  it("sets a timer for the days and the time chosen, and says when it comes", async () => {
    await mount(App);
    await click("Remind me to check in");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Monday");
    await click("Friday");
    const time = must(root.querySelector<HTMLInputElement>('.own-remind input[type="time"]'), "time");
    await act(async () => { time.value = "16:30"; time.dispatchEvent(new Event("input", { bubbles: true })); });
    await click("Remind me");
    expect(timers).toMatchObject([{ id: reminderId(LOCAL, ME), action: REMIND, daily: "16:30", days: [1, 2, 3, 4], enabled: true, input: { who: ME, zone } }]);
    expect(line()).toContain("Reminder Monday, Tuesday, Wednesday and Thursday at ");
    expect(document.activeElement).toBe(button("Change"));
  });

  it("stops it, and Undo sets it as it was", async () => {
    timers = [{ id: reminderId(LOCAL, ME), enabled: true, input: { who: ME, zone }, spec: { at: "17:00", days: [1, 3] }, ...ownEntry({ days: [1, 3], time: "17:00", zone }, Date.now()) }];
    await mount(App);
    expect(line()).toContain("Reminder Monday and Wednesday");
    await click("Change"); await click("Stop reminding me");
    expect(timers).toEqual([]);
    expect(document.activeElement).toBe(button("Undo"));
    await click("Undo");
    expect(timers).toMatchObject([{ daily: "17:00", days: [1, 3] }]);
    expect(line()).toContain("Reminder Monday and Wednesday");
  });

  it("asks for a day, and says so when it could not be set", async () => {
    await mount(App);
    await click("Remind me to check in");
    for (const d of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]) await click(d);
    await click("Remind me");
    expect(line()).toContain("Choose at least one day.");
    await click("Sunday"); refuse = true; await click("Remind me"); await settle();
    expect(line()).toContain("Your reminder was not set. Mini is busy.");
    expect(button("Remind me")).toBeTruthy();
    expect(timers).toEqual([]);
  });

  it("is not offered where nothing can show it, nor in a shared project", async () => {
    shows = false;
    await mount(App);
    expect(root.querySelector(".own-remind")).toBeNull();
    await reset();
    shows = true; state.context = SHARED;
    await mount(App);
    expect(root.querySelector(".own-remind")).toBeNull();
  });
});

describe("whether a run has something to say", () => {
  const plan = { days: [1, 2, 3, 4, 5], time: "17:00", zone: "Europe/Berlin" };
  const at = (s: string) => Date.parse(s);
  it("does from the time on, on a chosen day, until that day's check-in is there", () => {
    const thu = at("2026-12-24T16:00:10Z"); // 17:00 in Berlin
    expect(dueNow(plan, [], thu)).toBe(true);
    expect(dueNow(plan, [{ createdAt: at("2026-12-23T16:00:00Z") }], thu)).toBe(true);
    expect(dueNow(plan, [{ createdAt: at("2026-12-24T07:00:00Z") }], thu)).toBe(false);
    expect(dueNow(plan, [], at("2026-12-24T12:00:00Z"))).toBe(false);
    expect(dueNow(plan, [], at("2026-12-26T16:00:10Z"))).toBe(false); // a Saturday
    expect(dueNow(plan, [], at("2026-12-24T23:30:00Z"))).toBe(false); // missed, and run after midnight
  });
  it("knows when the clocks have changed since it was set", async () => {
    const july = at("2026-07-01T10:00:00Z"), december = at("2026-12-01T10:00:00Z");
    const timer = { id: reminderId(LOCAL, ME), input: { who: ME, zone: plan.zone }, spec: { at: plan.time, days: plan.days }, ...ownEntry(plan, july) };
    const own = must(await readOwn(async () => ({ schedules: [timer] }), LOCAL), "reminder");
    expect(own.plan).toEqual(plan);
    expect([own.stale(plan.zone, july), own.stale(plan.zone, december), own.stale("America/New_York", july)]).toEqual([false, true, true]);
  });
});
