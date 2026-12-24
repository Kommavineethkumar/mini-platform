// @vitest-environment happy-dom
// Check-in days as one person sees them. With real people: two-people.integration.test.tsx.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { awayId, KEY, postedId, type DaysValue } from "../src/checkinDays";
import { body, button, cap, click, fake, LOCAL, mount, must, post, request, reset, root, saveLocal, settle, SHARED, state } from "./labsHarness";
vi.mock("@mini/sdk", async () => ({ mini: (await import("./labsHarness")).fake }));
import { App } from "../src/App";
import { joinRooms, makeRoom } from "./roomHarness";

// The tests hold in any time zone: the days are set on this computer's own clock. 14 December 2026 is a Monday.
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
const NOW = at(14, 9), DAY = "2026-12-14", ELEVEN = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(at(14, 11));
const words = body("- Demo", "", ""), asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" };
const feed = [post("a1", at(14, 8), words, asha), post("b0", at(9, 8), words, ben)];
const mini = fake as unknown as Record<string, unknown>;
let room: ReturnType<typeof makeRoom<DaysValue>>, opened: string[], timers: Record<string, unknown>[], tools: boolean;
const join = (o: { viewer?: boolean; label?: string } = {}) => { room = makeRoom<DaysValue>("days", o); opened = []; joinRooms([room], n => opened.push(n)); };
const agree = (days = [1], time = "11:00", by = "u1", name = "Asha") => room.put(KEY, { kind: "days", days, time, zone, name }, by, at(7, 9));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  Object.assign(state, { context: SHARED, updates: feed, people: [{ ...asha, role: "member" }, { ...ben, role: "member" }, { id: "me1", name: "Me", role: "member" }, { id: "o1", name: "Operator", role: "owner" }] });
  timers = []; tools = true;
  mini.cap = async (name: string, op: string, a: Record<string, unknown>) => {
    if (name === "schedule") {
      if (op === "list") return { schedules: structuredClone(timers) };
      timers = timers.filter(t => t.id !== a.id);
      if (op === "set") timers.push({ id: a.id, action: a.action, input: a.input, enabled: a.enabled, tzOffsetMinutes: a.tzOffsetMinutes, spec: { kind: "daily", at: a.daily, days: a.days } });
      return {};
    }
    if (name === "actions.invoke" && op === "list") return { actions: tools ? [{ id: "platform.notify.v1" }] : [] };
    return cap(name, op, a as never);
  };
  join();
});
afterEach(async () => { await reset(); mini.cap = cap; delete mini.collab; vi.useRealTimers(); vi.restoreAllMocks(); });

const box = () => root.querySelector<HTMLElement>(".days");
const line = () => box()?.querySelector(".who-line")?.textContent;
const alert = () => box()?.querySelector('[role="alert"]')?.textContent ?? "";
const chip = (name: string) => must([...root.querySelectorAll<HTMLButtonElement>(".days-edit button[aria-pressed]")].find(b => b.getAttribute("aria-label") === name), name);
const time = () => must(root.querySelector<HTMLInputElement>('.days-edit input[type="time"]'), "the time");
const setTime = async (v: string) => { await act(async () => { time().value = v; time().dispatchEvent(new Event("input", { bubbles: true })); }); };
const inRoom = async (go: () => void) => { await act(async () => { go(); }); await settle(); };
const lists = () => Object.fromEntries([...must(box(), "days").querySelectorAll(".who-lists > div")].map(d => [d.querySelector("dt")?.textContent, d.querySelector("dd")?.textContent]));
const saved = () => room.get(KEY)?.value;

it("is one quiet offer until there are days, and setting them is one thing for everyone", async () => {
  await mount(App);
  expect(box()?.textContent).toBe("Set check-in days");
  const offer = must(button("Set check-in days"), "offer");
  offer.focus();
  await click("Set check-in days");
  expect(document.activeElement).toBe(chip("Monday"));
  expect(box()?.textContent).toContain("Everyone in Launch sees the days in their own time, and that you chose them.");
  await act(async () => { chip("Thursday").click(); });
  await setTime("10:30");
  await click("Set for everyone");
  expect(saved()).toEqual({ kind: "days", days: [1, 4], time: "10:30", zone, name: "Me" });
  expect(box()?.querySelector(".days-edit")).toBeNull();
  expect(document.activeElement).toBe(button("Change days"));
  expect(box()?.textContent).toMatch(/Monday and Thursday by .*You set this today/i);
});

it("says what is mine first, who has checked in and how many are left, and names nobody as missing on the line", async () => {
  agree();
  await mount(App);
  expect(line()).toBe(`Check in by ${ELEVEN}. Asha has checked in, 2 to go.`);
  expect(line()).not.toContain("Ben");
  await act(async () => { must(box()?.querySelector<HTMLElement>(".who-line"), "line").click(); });
  expect(lists()).toEqual({ "Checked in": "Asha", "Not yet": "Ben, You" });
  expect(box()?.textContent).toContain("Asha set this");
  await click("Write it");
  expect(document.activeElement?.tagName).toBe("TEXTAREA");
});

it("after the time it is as calm as before, and on another day it says when the next one is", async () => {
  agree();
  vi.setSystemTime(at(14, 15));
  await mount(App);
  expect(line()).toBe("You can still check in. Asha has checked in, 2 to go.");
  await reset();
  Object.assign(state, { context: SHARED, updates: feed }); vi.setSystemTime(at(15, 9)); join(); agree();
  await mount(App);
  expect(line()).toBe(`Next check-in day: Monday by ${ELEVEN}`);
  expect(button("Write it")).toBeUndefined();
  expect(button("Not today")).toBeUndefined();
});

it("Not today is mine to say and to take back, and focus stays on it", async () => {
  agree();
  await mount(App);
  must(button("Not today"), "Not today").focus();
  await click("Not today");
  expect(room.get(awayId(DAY, "me1"))?.value).toEqual({ kind: "away", day: DAY, name: "Me" });
  expect(line()).toBe("Not today for you. Asha has checked in, 1 to go.");
  expect(button("Write it")).toBeUndefined();
  expect(document.activeElement).toBe(button("Count me in"));
  await click("Count me in");
  expect(room.get(awayId(DAY, "me1"))).toBeUndefined();
  expect(document.activeElement).toBe(button("Not today"));
  // The second half of a double click takes nothing back.
  for (const detail of [1, 2]) await act(async () => { must(button("Not today") ?? button("Count me in"), "the button").dispatchEvent(new MouseEvent("click", { bubbles: true, detail })); });
  await settle();
  expect(room.get(awayId(DAY, "me1"))).toBeTruthy();
});

it("a refusal says why, and what was typed stays", async () => {
  agree();
  await mount(App);
  room.fail = Object.assign(new Error("No"), { collabCode: "collab_forbidden" });
  await click("Not today");
  expect(alert()).toContain("Your “Not today” was not saved. Your access to this project is view only.");
  room.fail = null;
  await act(async () => { must(box()?.querySelector<HTMLElement>(".who-line"), "line").click(); });
  await click("Change days");
  await act(async () => { chip("Friday").click(); });
  room.fail = Object.assign(new Error("No"), { collabCode: "collab_forbidden" });
  await click("Save for everyone");
  expect(alert()).toContain("The check-in days were not saved.");
  expect(chip("Friday").getAttribute("aria-pressed")).toBe("true");
  room.fail = null; room.status = "offline";
  await click("Save for everyone");
  expect(alert()).toContain("You are offline");
  room.status = "live";
  await act(async () => { chip("Friday").click(); chip("Monday").click(); });
  await settle();
  for (const d of ["Monday", "Friday"]) if (chip(d).getAttribute("aria-pressed") === "true") await act(async () => { chip(d).click(); });
  await click("Save for everyone");
  expect(alert()).toContain("Choose at least one day.");
});

it("does not silently write over what somebody else chose meanwhile", async () => {
  agree();
  await mount(App);
  await act(async () => { must(box()?.querySelector<HTMLElement>(".who-line"), "line").click(); });
  await click("Change days");
  await act(async () => { chip("Friday").click(); });
  await inRoom(() => { agree([2], "09:00", "u2", "Ben"); });
  expect(box()?.querySelector('.days-edit [role="status"]')?.textContent).toMatch(/^Ben changed this while you were choosing\. It is Tuesday by /);
  await click("Save for everyone");
  expect(alert()).toContain("Someone changed them first.");
  expect(saved()).toMatchObject({ days: [2] });
  // Having read that, a second press is meant.
  await click("Save for everyone");
  expect(saved()).toMatchObject({ days: [1, 5] });
});

it("the days can be taken away for everyone and put back; Escape leaves the choice", async () => {
  agree([1, 3]);
  await mount(App);
  await act(async () => { must(box()?.querySelector<HTMLElement>(".who-line"), "line").click(); });
  await click("Change days");
  await act(async () => { chip("Monday").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await settle();
  expect(box()?.querySelector(".days-edit")).toBeNull();
  expect(document.activeElement).toBe(button("Change days"));
  await click("Change days");
  await click("Stop having check-in days");
  expect(saved()).toBeUndefined();
  expect(box()?.textContent).toBe("Launch has no check-in days any more. Undo");
  expect(document.activeElement).toBe(button("Undo"));
  await click("Undo");
  expect(saved()).toMatchObject({ days: [1, 3], time: "11:00" });
  expect(document.activeElement).toBe(box()?.querySelector(".who-line"));
});

it("a viewer reads it, is not counted, and has nothing to press; without days there is nothing at all", async () => {
  join({ viewer: true });
  state.people = [{ ...asha, role: "member" }, { ...ben, role: "member" }];
  await mount(App);
  expect(box()).toBeNull();
  await inRoom(() => { agree(); });
  expect(line()).toBe(`Check-in day, by ${ELEVEN}. Asha has checked in, 1 to go.`);
  await act(async () => { must(box()?.querySelector<HTMLElement>(".who-line"), "line").click(); });
  expect([...must(box(), "days").querySelectorAll("button, input")].map(b => b.className)).toEqual(["who-line"]);
});

it("has nothing in a personal workspace, and does not open the room there", async () => {
  state.context = LOCAL; saveLocal(feed); join();
  await mount(App);
  expect(box()).toBeNull();
  expect(opened).toEqual([]);
});

it("counts who checked in lately, in those words, when the people cannot be read", async () => {
  state.people = new Error("No");
  agree();
  await mount(App);
  expect(line()).toBe(`Check in by ${ELEVEN}. Asha has checked in, 2 to go of those who checked in lately.`);
  expect(box()?.textContent).toContain("The people in this project could not be read");
});

it("reads the list again, once, when a teammate says they have checked in", async () => {
  agree();
  await mount(App);
  const reads = () => request.mock.calls.filter(c => c[1] === "GET" && String(c[2]).endsWith("/updates")).length;
  const before = reads();
  state.updates = [post("b1", at(14, 9), words, ben), ...feed];
  await inRoom(() => { room.put(postedId("u2"), { kind: "posted", id: "b1", at: at(14, 9) }, "u2", NOW); });
  expect(line()).toBe(`Check in by ${ELEVEN}. Asha and Ben have checked in.`);
  expect(reads()).toBe(before + 1);
  // One that names somebody else, or one that never shows up, does not keep it reading.
  await inRoom(() => { room.put(postedId("u1"), { kind: "posted", id: "zz", at: at(14, 9) }, "u2", NOW); });
  expect(reads()).toBe(before + 1);
  await inRoom(() => { room.put(postedId("u2"), { kind: "posted", id: "b9", at: at(14, 9) }, "u2", NOW); });
  await inRoom(() => { room.put(postedId("u2"), { kind: "posted", id: "b9", at: at(14, 9) }, "u2", NOW); });
  expect(reads()).toBe(before + 2);
});

it("my own check-in settles my line, and is told to the others once", async () => {
  agree();
  state.updates = [post("m1", at(14, 9), words, { id: "me1", name: "Me" }), ...feed];
  await mount(App);
  expect(line()).toMatch(/^You and Asha have checked in, 1 to go\.$/);
  expect(button("Write it")).toBeUndefined();
  expect(button("Not today")).toBeUndefined();
  expect(room.get(postedId("me1"))?.value).toEqual({ kind: "posted", id: "m1", at: at(14, 9) });
  expect(room.update.mock.calls.filter(c => c[0] === postedId("me1"))).toHaveLength(1);
});

it("the reminder is off until it is turned on, is this person's timer alone, and follows the days", async () => {
  agree();
  await mount(App);
  await act(async () => { must(box()?.querySelector<HTMLElement>(".who-line"), "line").click(); });
  const tick = () => must(box()?.querySelector<HTMLInputElement>('input[type="checkbox"]'), "the reminder");
  expect(tick().checked).toBe(false);
  expect(timers).toEqual([]);
  await act(async () => { tick().click(); });
  await settle();
  expect(timers).toMatchObject([{ action: "checkin.days.remind.v1", input: { who: "me1", zone, place: "Launch" }, spec: { at: "10:30", days: [1] } }]);
  await inRoom(() => { agree([2], "12:00", "u2", "Ben"); });
  expect(timers).toMatchObject([{ spec: { at: "11:30", days: [2] } }]);
  expect(room.entries().every(e => !JSON.stringify(e.value).includes("remind"))).toBe(true);
  await act(async () => { tick().click(); });
  await settle();
  expect(timers).toEqual([]);
  await act(async () => { tick().click(); });
  await inRoom(() => { void room.remove(KEY); });
  expect(timers).toEqual([]);
});

it("offers no reminder where nothing can show one", async () => {
  tools = false; agree();
  await mount(App);
  expect(box()?.querySelector('input[type="checkbox"]')).toBeNull();
});

it("takes long names and a large team", async () => {
  const long = "Wilhelmina-Alexandrine ".repeat(6).trim();
  join({ label: "Q".repeat(120) }); agree([1], "11:00", "u1", "x".repeat(80));
  state.people = [{ id: "me1", name: "Me", role: "member" }, ...Array.from({ length: 80 }, (_, i) => ({ id: `u${i}`, name: `${long} ${i}`, role: "member" }))];
  state.updates = Array.from({ length: 30 }, (_, i) => post(`p${i}`, at(14, 8) - i * 1000, words, { id: `u${i}`, name: `${long} ${i}` }));
  await mount(App);
  expect(line()).toMatch(/ and \d+ (more|others) have checked in, 51 to go\.$/);
});

it("stands who is away by the team's schedule with Not today, in the details, and looks as before without Schedule", async () => {
  const before = mini.cap as (n: string, op: string, a: Record<string, unknown>) => Promise<unknown>, asked: unknown[] = [];
  mini.cap = async (n: string, op: string, a: Record<string, unknown>) => (n === "actions.invoke" && op === "list" ? { actions: [{ id: "schedule.away.list.v1" }] } : before(n, op, a));
  mini.invoke = async (id: string, input: unknown) => { asked.push([id, input]); return { status: "ok", output: { people: [{ id: "u2", name: "Ben", from: "2026-12-11", to: "2026-12-16" }] } }; };
  try {
    agree();
    await mount(App);
    expect(asked).toEqual([["schedule.away.list.v1", { from: DAY, to: DAY }]]);
    expect(line()).toBe(`Check in by ${ELEVEN}. Asha has checked in.`);
    expect(lists()).toEqual({ "Checked in": "Asha", "Not yet": "You", "Not today": "Ben (away)" });
  } finally { delete mini.invoke; }
});
