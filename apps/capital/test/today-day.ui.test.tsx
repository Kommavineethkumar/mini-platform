// @vitest-environment happy-dom
// Today over the real worker and a fake store: the timeline's free time plans, an hour is edited in its place, hours left open
// are answered in one press, and (Labs) the day is planned in one go. Moving, removing and Undo: ui.change-and-undo.test.tsx.
import type { WorkerCtx } from "@mini/sdk/worker";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({
  store: new Map<string, unknown>(), settings: {} as Record<string, unknown>, context: { workspace: "local:one" } as Record<string, unknown>,
  actions: [] as string[], board: {} as Record<string, unknown>, asked: [] as { name: string; input: unknown }[], failAt: "", hours: null as unknown,
  on: {} as Record<string, (arg?: unknown) => void>,
}));
vi.mock("@mini/sdk", async (orig) => {
  const { default: worker } = await import("../src/worker");
  type Kv = { key: string; value: unknown; prefix: string };
  const ctx = {
    actor: { kind: "user" }, get context() { return host.context; }, settings: {}, log() {}, invoke: async () => { throw new Error("no"); },
    async cap(_c: string, op: string, a: Kv) {
      const what = op.replace(/Guarded$/, "");
      if (what === "get") return { value: structuredClone(host.store.get(a.key) ?? null) };
      if (what === "set") host.store.set(a.key, structuredClone(a.value));
      else if (what === "delete") host.store.delete(a.key);
      else if (what === "list") return { keys: [...host.store.keys()].filter(k => k.startsWith(a.prefix)) };
      else throw new Error("Unknown op");
      return {};
    },
  } as unknown as WorkerCtx;
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: {
    get context() { return host.context; }, get settings() { return host.settings; },
    on: (name: string, fn: (arg?: unknown) => void) => { host.on[name] = fn; return () => {}; }, ui: { setTitle() {} }, intents: { send: async () => ({ ok: true }) }, activeInterval: () => () => {},
    cap: async () => ({ actions: host.actions.map(id => ({ id })) }),
    call: async (name: string, input: Record<string, unknown> = {}) => {
      host.asked.push({ name, input });
      if (name === "schedule.hours.read.v1") { if (host.hours instanceof Error) throw host.hours; return host.hours; }
      if (name.startsWith("teamboard.")) { const a = host.board[name]; if (a instanceof Error) throw a; return a; }
      if (host.failAt && JSON.stringify(input).includes(host.failAt)) throw new Error("This device is full.");
      return (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<unknown>>)[name]?.(input, ctx);
    },
  } };
});
import { App } from "../src/App";
import { clockAt } from "../src/dayTime";

const TODAY = "2026-12-24", at = (h: number, m: number) => new Date(2026, 11, 24, h, m);
const root = document.body.appendChild(document.createElement("div"));
// Outside `act`, which holds back drawing: here a draw comes before the next frame, as it does in the app.
const settle = () => new Promise(r => setTimeout(r, 60));
const seed = (id: string, date: string, startTime: string, intention: string, extra: Record<string, unknown> = {}) =>
  host.store.set(`capital.hours.${id}`, { id, date, startTime, intention, category: "Learning", workMode: "human", expectedOutput: "", status: "planned", createdAt: `${date}T00:00:00Z`, updatedAt: `${date}T00:00:00Z`, ...extra });
const hours = () => [...host.store.entries()].filter(([k]) => k.startsWith("capital.hours.")).map(([, v]) => v as Record<string, unknown>)
  .sort((a, b) => `${String(a.date)}${String(a.startTime)}`.localeCompare(`${String(b.date)}${String(b.startTime)}`)).map(h => `${h.date === TODAY ? "" : `${String(h.date)} `}${String(h.startTime)} ${String(h.intention)}${h.status === "completed" ? " done" : ""}`);
const plain = (text: string | null | undefined) => (text ?? "").replace(/\u00a0/g, " ");
const find = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem], [role=radio]")].find(b => plain(b.getAttribute("aria-label") ?? b.textContent).startsWith(name));
const press = async (name: string) => { const b = find(name); if (!b) throw new Error(`Missing ${name}`); await act(async () => { b.focus(); b.click(); }); await settle(); };
const field = (label: string) => { const l = [...root.querySelectorAll("label")].find(x => x.textContent?.startsWith(label)); const f = l?.querySelector("input, select") ?? document.getElementById(l?.htmlFor ?? ""); if (!f) throw new Error(`Missing ${label}`); return f as HTMLInputElement; };
const type = (el: HTMLInputElement | HTMLSelectElement, value: string, event = "input") => act(async () => { el.value = value; el.dispatchEvent(new Event(event, { bubbles: true })); });
const submit = async (el: HTMLElement) => { await act(async () => { el.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle(); };
const open = async (settings: Record<string, unknown> = {}) => { host.settings = settings; await act(async () => render(<App />, root)); await settle(); };
const said = () => root.querySelector('main > .sr-only[role="status"]')?.textContent;
const day = () => [...root.querySelectorAll("article, .free-gap, .now-line")].map(e => (e.matches("article") ? plain(e.querySelector("strong")?.textContent) : plain(e.firstElementChild?.textContent)));
const toast = () => plain(root.querySelector(".mini-toasts")?.textContent);

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(at(10, 13)); });
afterEach(() => {
  act(() => render(null, root)); vi.useRealTimers();
  host.store.clear(); host.actions = []; host.board = {}; host.asked = []; host.failAt = ""; host.hours = null; host.context = { workspace: "local:one" };
});

it("warns by name about a start time that is taken, and still keeps both", async () => {
  seed("a", TODAY, "11:00", "Call the bank");
  await open();
  expect(field("Start time").value).toBe("12:00");
  expect(root.querySelector(".in-the-way")).toBeNull();
  await type(field("Start time"), "11:30");
  expect(plain(root.querySelector(".in-the-way p")?.textContent)).toBe("“Call the bank” is already at 11:00 AM. You can still save this one, and both are kept.");
  await type(field("What will you do?"), "Beside it");
  await submit(field("What will you do?"));
  expect(hours()).toEqual(["11:00 Call the bank", "11:30 Beside it"]);
});

it("offers tomorrow when today has no hour left, and says so", async () => {
  vi.setSystemTime(at(23, 10));
  await open();
  expect([field("Date").value, field("Start time").value]).toEqual(["2026-12-25", "09:00"]);
  expect(root.textContent).toContain("No free hour is left today, so this one is for tomorrow.");
});

it("draws the day in clock order with its free time, and a press on that plans there", async () => {
  seed("b", TODAY, "14:00", "Review"); seed("a", TODAY, "09:00", "Mail", { status: "completed" });
  await open();
  expect(day()).toEqual(["9:00 AM · Mail", "Now, 10:13 AM", "11:00 AM – 2:00 PM · 3 free hours", "2:00 PM · Review", "3:00 PM – 6:00 PM · 3 free hours"]);
  await press("3:00 PM – 6:00 PM");
  expect(field("Start time").value).toBe("15:00");
  expect(document.activeElement?.id).toBe("intention");
});

it("edits an hour in its place, with Undo by button or keyboard, and focus stays with the row", async () => {
  seed("a", TODAY, "11:00", "Draft"); seed("b", TODAY, "14:00", "Review");
  await open();
  await press("More for Draft"); await press("Edit");
  const form = () => root.querySelector("article form") as HTMLFormElement;
  const input = (kind: string) => form().querySelector(kind) as HTMLInputElement;
  expect(document.activeElement).toBe(input("input"));
  expect(root.querySelectorAll("button.primary")).toHaveLength(1);
  await type(input("input[type=time]"), "14:30");
  expect(plain(form().querySelector("output")?.textContent)).toContain("“Review” is already at 2:00 PM.");
  await type(input("input[type=time]"), "16:00"); await submit(input("input"));
  expect(hours()).toEqual(["14:00 Review", "16:00 Draft"]);
  expect(toast()).toContain("Moved “Draft” to 4:00 PM");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("More for Draft");
  await press("Undo");
  expect(hours()).toEqual(["11:00 Draft", "14:00 Review"]);

  await press("More for Draft"); await press("Edit");
  await type(input("input"), "Draft the letter"); await submit(input("input"));
  expect(hours()[0]).toBe("11:00 Draft the letter");
  // With the keyboard, from anywhere that is not a field.
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true })); });
  await settle();
  expect(hours()[0]).toBe("11:00 Draft");
  expect(said()).toBe("Put back as it was.");
  await press("More for Draft"); await press("Edit");
  await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await settle();
  expect(root.querySelector("article form")).toBeNull();
});

it("keeps what was changed elsewhere while an hour was being edited", async () => {
  seed("a", TODAY, "11:00", "Draft");
  await open();
  await press("More for Draft"); await press("Edit");
  const input = () => root.querySelector("article form input") as HTMLInputElement;
  await type(input(), "Draft the letter");
  seed("a", TODAY, "17:00", "Draft", { updatedAt: "2026-12-24T12:00:00Z" });
  await act(async () => { host.on["storage.changed"]?.({ key: "capital.hours.a", workspace: "local:one" }); await new Promise(r => setTimeout(r, 250)); });
  await submit(input());
  expect(hours()).toEqual(["17:00 Draft the letter"]);
  expect(toast()).toContain("Saved “Draft the letter”");
});

it("leaves a change alone that was changed again before Undo, and says so", async () => {
  seed("a", TODAY, "11:00", "Draft");
  await open();
  await press("More for Draft"); await press("Move to tomorrow");
  seed("a", TODAY, "17:00", "Draft", { updatedAt: "2026-12-24T12:00:00Z" });
  await press("Undo");
  expect(hours()).toEqual(["17:00 Draft"]);
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("That changed since, so it was left as it is.");
});

it("answers hours left open in one press each, all of them with one Undo", async () => {
  seed("t", TODAY, "11:00", "Today's");
  seed("y", "2026-12-23", "09:00", "Mail"); seed("w", "2026-12-20", "15:00", "Read"); seed("v", "2026-12-19", "15:00", "Call"); seed("u", "2026-12-18", "15:00", "Sort");
  await open();
  await press("4");
  await press("Happened: Mail");
  expect(host.store.get("capital.hours.y")).toMatchObject({ status: "completed", actualActivity: "Mail", score: 4, output: "" });
  expect(toast()).toContain("Closed “Mail” with value 4");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Happened: Read");
  await press("Did not happen: Read");
  expect(host.store.has("capital.hours.w")).toBe(false);
  await press("Undo");
  expect(host.store.get("capital.hours.w")).toMatchObject({ status: "planned" });
  await press("Move to today: Read");
  expect(hours()).toContain("12:00 Read");
  await press("Happened, all 2 of them");
  expect(toast()).toContain("Closed 2 hours with value 4");
  expect(root.textContent).not.toContain("Still open from earlier days");
  await press("Undo");
  expect(["u", "v"].map(id => (host.store.get(`capital.hours.${id}`) as { status: string }).status)).toEqual(["planned", "planned"]);
});

it("plans the day in one go behind its switch: ticks, shifts, plans it all, and one Undo takes it back", async () => {
  seed("y1", "2026-12-23", "09:00", "Mail", { status: "completed", category: "Work & Domain Depth" }); seed("y2", "2026-12-23", "14:00", "Review", { status: "completed" });
  seed("now", TODAY, "12:00", "Lunch");
  host.store.set("capital.backlog.b", { id: "b", title: "Read the notes", category: "Learning", energy: "Low", minutes: 45, status: "open", createdAt: "2026-12-20" });
  host.actions = ["teamboard.today.list.v1", "teamboard.tasks.list.v1"];
  host.board = { "teamboard.today.list.v1": { day: TODAY, tasks: [{ id: "t1", title: "Slides", minutes: 60, due: TODAY, done: false }] } };
  await open();
  expect(find("Plan the day")).toBeUndefined();
  await act(async () => host.on.settings({ labsPlanDayHours: true }));
  expect(host.asked.some(a => a.name.startsWith("teamboard."))).toBe(false);
  await press("Plan the day");
  expect(document.activeElement?.textContent).toBe("Plan the day");
  expect(root.querySelector(".pd-from")?.textContent).toContain("On the Board for todaySlides60 minutes · Due today");
  await press("Same as yesterday, 2 hours");
  for (const box of [...root.querySelectorAll<HTMLInputElement>(".pd-source input")]) await act(async () => box.click());
  const laid = () => [...root.querySelectorAll(".pd-day li")].map(l => `${plain(clockAt(Number(l.querySelector<HTMLSelectElement>("select")?.value)))} ${l.querySelector("strong")?.textContent}`);
  expect(laid()).toEqual(["11:00 AM Mail", "1:00 PM Slides", "2:00 PM Review", "3:00 PM Read the notes"]);
  await type(root.querySelector('select[aria-label="Start time of Slides"]') as HTMLSelectElement, "660", "change");
  await type(root.querySelector('select[aria-label="Category of Slides"]') as HTMLSelectElement, "Artifact Creation", "change");
  expect(laid()).toEqual(["11:00 AM Slides", "1:00 PM Mail", "2:00 PM Review", "3:00 PM Read the notes"]);
  await press("Take out Review");
  expect(root.querySelectorAll("button.primary")).toHaveLength(1);
  await press("Plan 3 hours");
  expect(hours().slice(2)).toEqual(["11:00 Slides", "12:00 Lunch", "13:00 Mail", "15:00 Read the notes"]);
  expect([...host.store.values()].find(h => (h as { intention?: string }).intention === "Slides")).toMatchObject({ category: "Artifact Creation", status: "planned" });
  expect(document.activeElement?.textContent).toBe("Plan the day");
  await press("Undo");
  expect(hours().slice(2)).toEqual(["12:00 Lunch"]);
});

it("keeps what was planned when the device fills up halfway, and leaves the rest in the panel", async () => {
  for (const t of ["One", "Two", "Three"]) host.store.set(`capital.backlog.${t}`, { id: t, title: t, category: "Learning", status: "open", minutes: 30, createdAt: t });
  await open({ labsPlanDayHours: true });
  await press("Plan the day");
  for (const box of [...root.querySelectorAll<HTMLInputElement>(".pd-source input")]) await act(async () => box.click());
  host.failAt = '"intention":"Three"';
  await press("Plan 3 hours");
  expect(hours()).toEqual(["11:00 Two"]);
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("This device is full.");
  expect([...root.querySelectorAll(".pd-day li strong")].map(s => s.textContent)).toEqual(["Three", "One"]);
  host.failAt = "";
  await press("Plan 2 hours");
  expect(hours()).toEqual(["11:00 Two", "12:00 Three", "13:00 One"]);
});

it("asks a team's Board for the person's own tasks, a personal one for all, and offers another try when it cannot be read", async () => {
  host.actions = ["teamboard.tasks.list.v1"];
  const board = { board: { columns: [{ id: "a" }, { id: "z" }] }, tasks: [{ id: "1", title: "Send the numbers", due: "2026-12-26", columnId: "a" }] };
  host.context = { account: "acc", org: "acme", workspace: "team-1" };
  host.board = { "teamboard.tasks.list.v1": new Error("offline") };
  await open({ labsPlanDayHours: true });
  await press("Plan the day");
  expect(root.querySelector(".pd-from")?.textContent).toContain("Your Board tasks could not be read.");
  host.board = { "teamboard.tasks.list.v1": board };
  await press("Try again");
  expect(document.activeElement?.id).toBe("plan-day-h");
  expect(root.querySelector(".pd-source legend")?.textContent).toBe("On the Board, due this week");
  expect(host.asked.filter(a => a.name.startsWith("teamboard.")).at(-1)?.input).toEqual({ assignee: "me", limit: 500 });
  // Another workspace: the panel closes with what was ticked in the first.
  host.context = { workspace: "local:one" };
  await act(async () => host.on.context());
  await settle();
  expect(root.querySelector(".plan-day")).toBeNull();
  await press("Plan the day");
  expect(host.asked.filter(a => a.name.startsWith("teamboard.")).at(-1)?.input).toEqual({ limit: 500 });
});

it("puts the keyboard on the first task that Show more brings", async () => {
  host.actions = ["teamboard.tasks.list.v1"];
  host.board = { "teamboard.tasks.list.v1": { board: { columns: [{ id: "a" }, { id: "z" }] }, tasks: Array.from({ length: 7 }, (_, i) => ({ id: `t${i}`, title: `Task ${i}`, due: "2026-12-26", columnId: "a" })) } };
  await open({ labsPlanDayHours: true });
  await press("Plan the day");
  const boxes = () => [...root.querySelectorAll<HTMLInputElement>(".pd-source input")];
  expect(boxes()).toHaveLength(5);
  await press("Show 2 more");
  expect(boxes()).toHaveLength(7);
  expect(document.activeElement).toBe(boxes()[5]);
});

it("says so when the working day has no hour left, or there is nothing to pick from", async () => {
  await open({ labsPlanDayHours: true });
  await press("Plan the day");
  expect(root.querySelector(".pd-from")?.textContent).toContain("Nothing to pick from yet.");
  act(() => render(null, root));
  vi.setSystemTime(at(17, 40));
  await open({ labsPlanDayHours: true });
  await press("Plan the day");
  expect(plain(root.querySelector(".plan-day")?.textContent)).toContain("No free hour is left today before 6:00 PM.");
});

it("goes by the person's own working hours from Schedule, in the free time and in Plan the day, and by the common ones without them", async () => {
  host.actions = ["schedule.hours.read.v1"];
  const own = (hours: [string, string][]) => ({ own: true, days: [{ day: TODAY, off: hours.length === 0, hours: hours.map(([a, b]) => ({ start: `${TODAY}T${a}`, end: `${TODAY}T${b}` })) }] });
  host.hours = own([["10:00", "13:00"], ["14:00", "19:00"]]);
  seed("b", TODAY, "15:00", "Review");
  await open({ labsPlanDayHours: true });
  expect(host.asked.filter(a => a.name === "schedule.hours.read.v1")).toEqual([{ name: "schedule.hours.read.v1", input: { from: TODAY, to: TODAY } }]);
  expect(day()).toEqual(["11:00 AM – 1:00 PM · 2 free hours", "2:00 PM – 3:00 PM · 1 free hour", "3:00 PM · Review", "4:00 PM – 7:00 PM · 3 free hours"]);
  act(() => render(null, root));
  host.hours = own([]);
  await open({ labsPlanDayHours: true });
  await press("Plan the day");
  expect(root.querySelector(".plan-day")?.textContent).toContain("Today is a day off in your working hours.");
  act(() => render(null, root));
  for (const hours of [new Error("no"), { ...own([]), own: false }]) {
    host.hours = hours;
    await open();
    expect(day()).toContain("4:00 PM – 6:00 PM · 2 free hours");
    act(() => render(null, root));
  }
});

it("starts an hour at the time typed with its words, tomorrow once that has passed, and keeps the time out of the name", async () => {
  await open();
  await type(field("What will you do?"), "Write the report 2pm");
  expect(field("Start time").value).toBe("14:00");
  await submit(field("What will you do?"));
  expect(hours()).toEqual(["14:00 Write the report"]);
  expect(field("Start time").value).toBe("11:00");
  await type(field("What will you do?"), "Stretch at 9:00");
  expect([field("Date").value, field("Start time").value]).toEqual(["2026-12-25", "09:00"]);
  expect(plain(root.textContent)).toContain("9:00 AM has passed today, so this one is for tomorrow.");
  await type(field("What will you do?"), "Read 3pm");
  await type(field("Start time"), "16:00"); // a time picked by hand counts over one that was typed
  await submit(field("What will you do?"));
  expect(hours()).toEqual(["14:00 Write the report", "16:00 Read 3pm"]);
});

it("counts an hour as main work until another category is chosen", async () => {
  await open();
  await type(field("What will you do?"), "Send the invoices");
  await submit(field("What will you do?"));
  expect([...host.store.values()]).toMatchObject([{ intention: "Send the invoices", category: "Work & Domain Depth" }]);
});

it("shows what was planned or closed elsewhere while it is open, and only for its own workspace and lists", async () => {
  await open();
  expect(root.textContent).not.toContain("From the Agent");
  seed("z", TODAY, "15:00", "From the Agent");
  const reads = () => host.asked.filter(a => a.name === "capital.hour.list.v1").length, before = reads();
  const changed = (key: string, workspace = "local:one") => act(async () => { host.on["storage.changed"]?.({ appId: "dev.mini.capital", key, workspace }); });
  await changed("capital.hours.z", "local:two"); await changed("capital.targets");
  await new Promise(r => setTimeout(r, 250));
  expect(reads()).toBe(before);
  await changed("capital.hours.z"); await changed("capital.hours.z");
  await new Promise(r => setTimeout(r, 250)); await settle();
  expect(root.textContent).toContain("From the Agent");
  expect(reads()).toBe(before + 1); // several at once are one read
});

it("closes an hour that has begun as planned in one press, with Undo, and not one still to come", async () => {
  seed("a", TODAY, "09:00", "Mail"); seed("b", TODAY, "14:00", "Review");
  await open();
  await press("More for Review");
  expect(find("Happened as planned")).toBeUndefined();
  await press("More for Review"); await press("More for Mail"); await press("Happened as planned");
  expect(host.store.get("capital.hours.a")).toMatchObject({ status: "completed", actualActivity: "Mail", output: "" });
  expect(toast()).toContain("Closed “Mail” as planned");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Change Mail"); // where what it gave can still be written down
  await press("Undo");
  expect(hours()).toEqual(["09:00 Mail", "14:00 Review"]);
});
