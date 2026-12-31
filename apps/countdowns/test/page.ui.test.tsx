// @vitest-environment happy-dom
// The page of one countdown: the time, how far along it is, its steps and its cover.
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import type { Row } from "../src/core";
import worker from "../src/worker";

type Listener = (v: unknown) => void;
const shell = vi.hoisted(() => ({
  call: (_action: string, _input: unknown): Promise<unknown> => Promise.resolve(),
  cap: (_c: string, _op: string, _args: unknown): Promise<unknown> => Promise.resolve({}), listeners: new Map<string, Set<Listener>>(), ticks: [] as (() => void)[], setTitle: vi.fn(), view: { params: {} as Record<string, unknown> },
  asked: [] as Record<string, unknown>[], invoke: async (_a: string, _i: unknown): Promise<unknown> => ({}),
  linkable: [] as unknown[], sent: [] as unknown[], reply: { ok: true, status: "opened" } as unknown, open: undefined as ((key: string) => void) | undefined,
}));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input);
  return { mini: {
    app: { id: "dev.mini.countdowns" }, invoke: (a: string, i: unknown) => shell.invoke(a, i), cap: (c: string, op: string, args: unknown) => shell.cap(c, op, args), context: { workspace: "local:ws_1" }, view: shell.view, ui: { setTitle: shell.setTitle }, typed: () => ({ call }), call,
    shared: { linkable: (i: unknown) => { shell.linkable.push(i); }, onOpen: (f: (key: string) => void) => { shell.open = f; return () => {}; } },
    intents: { send: async (o: unknown) => { shell.sent.push(o); return shell.reply; } },
    onViewParams: (fn: Listener) => { fn(shell.view.params); const set = shell.listeners.get("params") ?? new Set(); shell.listeners.set("params", set.add(fn)); return () => set.delete(fn); },
    on: (name: string, fn: Listener) => { const set = shell.listeners.get(name) ?? new Set(); shell.listeners.set(name, set.add(fn)); return () => set.delete(fn); },
    activeInterval: (fn: () => void) => { shell.ticks.push(fn); return () => {}; },
  } };
});
import { App } from "../src/App";

let host: ReturnType<typeof createTestHost>, restore: () => void, root: HTMLElement;
const settle = async (ms = 0) => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, i ? 0 : ms)); }); };
const nameOf = (e: Element) => e.getAttribute("aria-label") ?? e.textContent?.trim() ?? "";
const buttons = () => [...document.querySelectorAll<HTMLElement>("button")];
function button(name: string): HTMLElement {
  const hit = buttons().find((b) => nameOf(b) === name) ?? buttons().find((b) => nameOf(b).includes(name));
  if (!hit) throw new Error(`No “${name}” among ${buttons().map(nameOf).join(" | ")}`);
  return hit;
}
const press = async (name: string) => { const b = button(name); await act(async () => { b.focus(); b.click(); }); await settle(); };
async function type(label: string, value: string) {
  const el = [...document.querySelectorAll<HTMLInputElement>("input,textarea")].find((i) => [...(i.labels ?? [])].some((l) => l.textContent === label));
  if (!el) throw new Error(`No field “${label}”`);
  await act(async () => { el.focus(); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
  return el;
}
const focused = () => nameOf(document.activeElement ?? root), text = () => root.textContent ?? "", dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const primary = async () => { await act(async () => { dialog()?.querySelector<HTMLElement>(".btn.primary")?.click(); }); await settle(); };
async function mount() { await act(async () => { render(<App />, root); }); await settle(); }
const add = (line: string, x: object = {}) => host.run<{ countdown: { id: string } }>(worker, "countdowns.add.v1", { text: line, ...x });
const LINE = "What, and which day";

beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) });
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input); shell.cap = (c, op, args) => host.ctx.cap(c, op, args);
  shell.listeners.clear(); shell.ticks.length = 0; shell.setTitle.mockClear(); shell.view.params = {}; shell.linkable.length = 0; shell.sent.length = 0; shell.asked.length = 0; shell.invoke = async (_a, i) => { shell.asked.push(i as Record<string, unknown>); return { status: "ok", output: { id: "x" } }; }; shell.reply = { ok: true, status: "opened" };
  root = document.createElement("div"); document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); restore(); });

const marks = () => [...root.querySelectorAll(".cd-mark")].map((m) => m.textContent);
const all = async () => (await host.run<{ countdowns: Row[] }>(worker, "countdowns.list.v1", {})).countdowns;

it("opens a page with the time left, how far along it is and what is on the way, and goes back to its row", async () => {
  await add("Exam 14 March", { start: "2026-10-05", note: "Room 4" }); await add("Trip 3 May"); await mount(); await press("Exam");
  expect(focused()).toBe("Exam"); expect(root.querySelector(".cd-figure")?.textContent).toBe("80days to go");
  expect(text()).toContain("50% of the way"); expect(text()).toContain("Since Monday 5 October"); expect(text()).toContain("11 weeks, 3 days"); expect(text()).toContain("Room 4");
  expect(marks()).toContain("1 week to goSunday 7 March 2027");
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle();
  expect(root.querySelector(".cd-page")).toBeNull(); expect(focused()).toContain("Exam");
});
it("counts by the second when it has a time", async () => {
  await add("Flight 26 December 1:30 pm"); await mount(); await press("Flight");
  const clock = () => root.querySelector(".cd-clock")?.textContent;
  expect(clock()).toBe("2days03hours30minutes00seconds");
  host.clock.advance(61_000); await act(async () => { for (const t of shell.ticks) t(); });
  expect(clock()).toBe("2days03hours28minutes59seconds");
});
it("stops at its moment, and does not count up as if there were time left", async () => {
  await add("Party 24 December 10:01 am", { up: false }); await add("Stand-up 24 December 9 am", { every: "week" }); await mount(); await press("Party");
  const tick = async (ms: number) => { host.clock.advance(ms); await act(async () => { for (const t of shell.ticks) t(); }); };
  await tick(59_000); expect(root.querySelector(".cd-clock")?.textContent).toBe("00hours00minutes01seconds");
  await tick(1000); expect(root.querySelector(".cd-clock")).toBeNull(); expect(root.querySelector(".cd-figure")?.textContent).toBe("Today");
  await tick(3_600_000); expect(root.querySelector(".cd-clock")).toBeNull();
  await press("All countdowns"); await press("Stand-up"); expect(root.querySelector(".cd-clock")).toBeNull(); expect(root.querySelector(".cd-figure")?.textContent).toBe("Today");
});
it("adds a step, ticks it, changes it and deletes it, each with a way back", async () => {
  await add("Wedding 6 June 2027"); await mount(); await press("Wedding");
  await press("Add step"); await primary(); expect(dialog()?.textContent).toContain("Say what the step is");
  await type("What", "Send the invitations"); await type("By which day (optional)", "2027-04-01"); await primary();
  expect(dialog()).toBeNull(); expect(text()).toContain("0 of 1 done"); expect(text()).toContain("Added: Send the invitations");
  await act(async () => { root.querySelector<HTMLInputElement>('.cd-mark input[type="checkbox"]')?.click(); }); await settle();
  expect(text()).toContain("1 of 1 done"); expect((await all())[0]?.steps).toMatchObject([{ text: "Send the invitations", date: "2027-04-01", done: true }]);
  await press("Change step: Send the invitations"); await type("What", "Post the invitations"); await primary();
  expect((await all())[0]?.steps).toMatchObject([{ text: "Post the invitations", done: true }]);
  await press("Change step: Post the invitations"); await press("Delete"); expect((await all())[0]?.steps).toBeUndefined();
  await press("Undo"); expect((await all())[0]?.steps).toHaveLength(1);
});
it("keeps every step that is ticked quickly, one after another", async () => {
  await add("Wedding 6 June 2027", { steps: [{ text: "Hall" }, { text: "Food" }, { text: "Music" }] }); await mount(); await press("Wedding");
  const boxes = () => [...root.querySelectorAll<HTMLInputElement>('.cd-mark input[type="checkbox"]')];
  // Nothing is kept yet while the next one is pressed, and the last one is pressed twice.
  await act(async () => { boxes()[0]?.click(); }); await act(async () => { boxes()[1]?.click(); }); await act(async () => { boxes()[2]?.click(); }); await act(async () => { boxes()[2]?.click(); }); await settle(5); await settle();
  expect((await all())[0]?.steps?.map((s) => [s.text, !!s.done])).toEqual([["Hall", true], ["Food", true], ["Music", false]]); expect(text()).toContain("2 of 3 done"); expect(boxes().map((b) => b.checked)).toEqual([true, true, false]);
});
it("keeps what was changed elsewhere while its form was open", async () => {
  const { countdown: { id } } = await add("Exam 14 March"); await mount(); await press("Exam"); await press("Edit"); await type("Name", "Maths exam");
  await host.run(worker, "countdowns.update.v1", { id, note: "Room 4", date: "2027-03-15" }); await primary();
  expect((await all())[0]).toMatchObject({ name: "Maths exam", note: "Room 4", date: "2027-03-15" });
});
it("shows in the list how far along one is and its next step", async () => {
  await add("Wedding 6 June 2027", { start: "2026-12-01", steps: [{ text: "Send the invitations", date: "2027-04-01" }] }); await mount();
  expect(nameOf(button("Wedding"))).toContain("Next: Send the invitations, Thursday 1 April 2027"); expect(root.querySelector(".cd-thin")).not.toBeNull();
});
it("has a cover by what it is, takes another one, and takes that back", async () => {
  await add("Mum's birthday 3 Feb"); await mount(); await press("Mum's birthday"); await press("Change cover");
  const on = () => [...document.querySelectorAll('.cd-pick[aria-pressed="true"]')].map((b) => b.textContent);
  expect(on()).toEqual(["Party"]);
  await press("Sea"); expect(dialog()).toBeNull(); expect((await all())[0]?.cover).toBe("sea");
  await press("Undo"); expect((await all())[0]?.cover).toBeUndefined();
});
it("shows the person's own photo, and lets go of pictures that nothing has any more", async () => {
  const key = (daysAgo: number) => `${(Date.now() - daysAgo * 86_400_000).toString(36)}aaaaaa`, now = key(0), old = key(20), url = "data:image/jpeg;base64,/9j/4AAQ";
  for (const k of [now, old]) await host.ctx.cap("storage.kv", "set", { key: `photo:${k}`, value: url });
  const { countdown } = await add("Trip 3 May"); await host.run(worker, "countdowns.update.v1", { id: countdown.id, photo: now });
  await mount(); await press("Trip"); await settle();
  expect(root.querySelector(".cd-cover img")?.getAttribute("src")).toBe(url);
  expect((await host.ctx.cap<{ keys: string[] }>("storage.kv", "list", { prefix: "photo:" })).keys).toEqual([`photo:${now}`]);
});
it("makes one that comes every month from the line or the form", async () => {
  await mount(); await press("Add countdown"); await type(LINE, "Rent on the 1st every month");
  expect(dialog()?.textContent).toContain("8 days · Friday 1 January 2027 · every month");
  await press("Every week"); expect(dialog()?.textContent).toContain("every week"); await primary();
  expect((await all())[0]).toMatchObject({ every: "week", date: "2027-01-01" });
});
it("deletes from its page, back in the list", async () => {
  await add("Exam 14 March"); await add("Trip 3 May"); await mount(); await press("Exam"); await press("More");
  await act(async () => { [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((m) => m.textContent === "Delete")?.click(); }); await settle();
  expect(root.querySelector(".cd-page")).toBeNull(); expect(text()).toContain("1 coming up"); await press("Undo"); expect(text()).toContain("2 coming up");
});

it("starts a count again, shows each time beside the longest, and one can be taken away", async () => {
  await add("Haircut 1 October 2026"); await mount(); await press("Haircut"); expect(root.querySelector(".cd-runs")).toBeNull();
  await press("Start again"); expect(dialog()?.textContent).toContain("The 84 days until then stay here"); await type("Count from", "2026-12-01"); await type("A word about this time (optional)", "Too long"); await primary();
  expect(dialog()).toBeNull(); expect(root.querySelector(".cd-figure")?.textContent).toBe("23days"); expect(text()).toContain("38 days until your longest, 61 days");
  const runs = () => [...root.querySelectorAll(".cd-run")].map((r) => r.textContent); expect(runs()).toEqual(["23 daysNow, since 1 Dec", "61 days1 Oct to 1 Dec · Too longLongest"]);
  expect(text()).toContain("2 times, 61 days on average before this"); expect(marks()).toContain("Your longest, 61 daysSunday 31 January 2027");
  await press("All countdowns"); expect(root.querySelector(".cd-next")?.textContent).toBe("38 days until your longest, 61 days"); await press("Haircut");
  await press("Take away 1 Oct to 1 Dec"); expect(runs()).toEqual([]); await press("Undo"); expect(runs()).toHaveLength(2); expect((await all())[0]?.runs).toHaveLength(1);
});
it("does not offer to start again what is still to come, or began today", async () => {
  await add("Exam 14 March"); await add("Quit 24 December 2026", { up: true }); await mount(); await press("Exam"); expect(buttons().map(nameOf)).not.toContain("Start again");
  await press("All countdowns"); await press("Quit"); expect(buttons().map(nameOf)).not.toContain("Start again");
});

const day = (d: string) => root.querySelector<HTMLElement>(`[data-day="${d}"]`);
it("shows the year ahead, opens what is on a day, and starts one on an empty day", async () => {
  await add("Exam 14 March"); await mount(); expect(buttons().map(nameOf)).not.toContain("Year ahead"); await act(async () => { render(null, root); }); await add("Trip 3 May", { steps: [{ text: "Book the hotel", date: "2027-03-14" }] }); await mount();
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="tab"],[role="radio"],button')].find((b) => b.textContent === "Year ahead")?.click(); }); await settle();
  expect(root.querySelectorAll(".cd-month")).toHaveLength(12); expect(nameOf(day("2027-05-03") as Element)).toBe("Monday 3 May 2027: Trip"); expect(day("2026-12-24")?.getAttribute("aria-current")).toBe("date");
  await act(async () => { day("2027-05-03")?.click(); }); await settle(); expect(root.querySelector(".cd-title")?.textContent).toBe("Trip"); await press("All countdowns"); await settle(); expect(root.querySelectorAll(".cd-month")).toHaveLength(12); expect((document.activeElement as HTMLElement).className).toContain("cd-day");
  await act(async () => { day("2027-03-14")?.click(); }); await settle(); expect([...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent)).toEqual(["Exam", "Book the hotel (Trip)"]); await act(async () => { document.querySelector<HTMLElement>('[role="menuitem"]')?.click(); }); await settle(); expect(root.querySelector(".cd-title")?.textContent).toBe("Exam"); await press("All countdowns");
  await act(async () => { day("2026-12-02")?.click(); }); await settle(); expect(dialog()).toBeNull();
  await act(async () => { day("2027-06-06")?.click(); }); await settle(); expect(dialog()?.textContent).toContain("Add countdown"); await type(LINE, "Wedding"); await primary(); expect((await all()).find((r) => r.name === "Wedding")?.date).toBe("2027-06-06"); expect(day("2027-06-06")?.hasAttribute("data-on")).toBe(true);
});
it("goes through the year with the arrow keys, one stop for Tab", async () => {
  await add("Exam 14 March"); await add("Trip 3 May"); await mount(); await act(async () => { [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === "Year ahead")?.click(); }); await settle();
  const go = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); return (document.activeElement as HTMLElement).dataset.day; };
  expect(root.querySelectorAll(".cd-day[tabindex='0']")).toHaveLength(1); await act(async () => { day("2026-12-24")?.focus(); });
  expect([await go("ArrowRight"), await go("ArrowDown"), await go("PageDown"), await go("ArrowUp"), await go("End"), await go("ArrowRight"), await go("Home"), await go("ArrowLeft")]).toEqual(["2026-12-25", "2027-01-01", "2027-02-01", "2027-01-25", "2027-11-30", "2027-11-30", "2026-12-01", "2026-12-01"]);
  expect(root.querySelectorAll(".cd-day[tabindex='0']")).toHaveLength(1);
});

const box = (label: string) => [...(dialog()?.querySelectorAll<HTMLElement>("label") ?? [])].find((l) => l.textContent?.startsWith(label))?.querySelector<HTMLInputElement>("input");
it("sets several reminders at once, keeps what was set when one fails, and says when the first one comes", async () => {
  const { countdown: { id } } = await add("Mom's birthday 9 March every year"); shell.view.params = { countdown: id }; await mount(); await press("Remind me");
  expect(box("The day before")?.checked).toBe(true); expect(dialog()?.textContent).toContain("8 March"); expect(box("Again every year")?.checked).toBe(true);
  await act(async () => { box("A week before")?.click(); }); await settle(); expect(button("Set 2 reminders")).toBeTruthy();
  let n = 0; const good = shell.invoke; shell.invoke = async (a, i) => (++n === 2 ? { status: "error", error: { message: "Too many reminders." } } : good(a, i));
  await press("Set 2 reminders"); expect(dialog()?.textContent).toContain("Too many reminders."); expect(box("A week before")?.checked).toBe(false); expect(box("The day before")?.checked).toBe(true);
  await press("Set reminder"); expect(dialog()).toBeNull(); expect(text()).toContain("Reminder set for Monday 8 March 2027 at 9 am"); expect(shell.asked.map((a) => [a.text, a.repeats])).toEqual([["Mom's birthday is in a week", "year"], ["Mom's birthday is tomorrow", "year"]]);
});
it("asks for a moment when none is ticked, and offers no reminder for a day that is over", async () => {
  const { countdown: { id } } = await add("Exam 14 March"); shell.view.params = { countdown: id }; await mount(); await press("Remind me"); await act(async () => { box("The day before")?.click(); }); await settle(); await primary();
  expect(dialog()?.textContent).toContain("Choose when to be reminded."); expect(shell.asked).toEqual([]); await act(async () => { render(null, root); });
  const gone = await add("Party", { date: "2026-12-01", up: false }); shell.view.params = { countdown: gone.countdown.id }; await mount(); expect(buttons().map(nameOf)).not.toContain("Remind me");
});

const menuItem = async (name: string) => { await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === name)?.click(); }); await settle(); };
it("finds one among many, those that passed too, and adds what is not there", async () => {
  for (const n of ["Exam", "Trip", "Wedding", "Rent", "Holiday", "Concert", "Move"]) await add(`${n} 14 March`); await mount(); expect(document.querySelector('input[type="search"]')).toBeNull();
  await act(async () => { render(null, root); }); await add("Party", { date: "2026-12-01", up: false }); await mount();
  const search = async (v: string) => { const el = document.querySelector<HTMLInputElement>('input[type="search"]') as HTMLInputElement; await act(async () => { el.focus(); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); return el; }, names = () => [...root.querySelectorAll(".cd-name")].map((n) => n.textContent);
  await search("part"); expect(names()).toEqual(["Party"]); const el = await search("wed"); expect(names()).toEqual(["Wedding"]); await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); }); expect((document.activeElement as HTMLElement).className).toContain("cd-row");
  await search("Baby 5 June"); expect(text()).toContain("Nothing here fits"); await press("Add “Baby 5 June”"); await primary(); expect(names()).toContain("Baby"); expect(names()).toContain("Exam");
});
it("brings back what was deleted a while ago, also when nothing is left", async () => {
  const { countdown: { id } } = await add("Exam 14 March"); await host.run(worker, "countdowns.delete.v1", { id }); await mount(); await press("Deleted countdowns"); expect(dialog()?.textContent).toContain("Deleted today");
  await press("Bring back Exam"); expect(dialog()?.textContent).toContain("Nothing left to bring back."); await press("Close"); expect(text()).toContain("Exam"); await press("More"); expect([...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent)).toEqual(["Copy all as text", "Add from a calendar file…", "Save as a calendar file"]);
  const saved: Blob[] = [], was = URL.createObjectURL; URL.createObjectURL = (b) => { saved.push(b as Blob); return "blob:x"; }; await menuItem("Save as a calendar file"); URL.createObjectURL = was; expect(await saved[0]?.text()).toContain("SUMMARY:Exam"); expect(text()).toContain("Saving “Countdowns 2026-12-24.ics”");
  host.clock.advance(1000); await host.run(worker, "countdowns.delete.v1", { id }); host.clock.advance(32 * 86_400_000); expect(await host.run(worker, "countdowns.deleted.v1", {})).toEqual({ deleted: [] });
});
it("goes back with Escape from the box of a step too", async () => {
  await add("Exam 14 March", { steps: [{ text: "Book a room" }] }); await mount(); await press("Exam");
  const box = root.querySelector<HTMLInputElement>('.cd-mark input[type="checkbox"]') as HTMLInputElement;
  await act(async () => { box.focus(); box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle();
  expect(root.querySelector(".cd-page")).toBeNull(); expect(focused()).toContain("Exam");
});
