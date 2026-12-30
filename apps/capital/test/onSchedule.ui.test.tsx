// @vitest-environment happy-dom
// Today over the real worker and a small Schedule: its events in the timeline and the week, and an hour put on it, brought up
// to date, taken back, moved there and deleted there. Without Schedule nothing of it shows.
import type { WorkerCtx } from "@mini/sdk/worker";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Event = { id: string; title: string; start: string; end: string; version: number; task?: string; busy?: boolean };
const host = vi.hoisted(() => ({
  store: new Map<string, unknown>(), context: { workspace: "local:one" } as Record<string, unknown>, settings: {} as Record<string, unknown>,
  here: true, events: [] as { id: string; title: string; start: string; end: string; version: number; task?: string; busy?: boolean }[], asked: [] as { name: string; input: Record<string, unknown> }[], opened: [] as unknown[],
  fail: "", asks: "", board: null as unknown,
}));
vi.mock("@mini/sdk", async (orig) => {
  const { default: worker } = await import("../src/worker");
  const kv = {
    get: async (key: string) => structuredClone(host.store.get(key)),
    set: async (key: string, value: unknown) => { host.store.set(key, structuredClone(value)); },
  };
  const ctx = {
    actor: { kind: "user" }, get context() { return host.context; }, settings: {}, log() {}, invoke: async () => { throw new Error("no"); },
    async cap(_c: string, op: string, a: { key: string; value: unknown; prefix: string }) {
      const what = op.replace(/Guarded$/, "");
      if (what === "get") return { value: structuredClone(host.store.get(a.key) ?? null) };
      if (what === "set") host.store.set(a.key, structuredClone(a.value));
      else if (what === "delete") host.store.delete(a.key);
      else if (what === "list") return { keys: [...host.store.keys()].filter((k) => k.startsWith(a.prefix)) };
      else throw new Error("Unknown op");
      return {};
    },
  } as unknown as WorkerCtx;
  const schedule: Record<string, (i: Record<string, unknown>) => unknown> = {
    "schedule.day.v1": (i) => ({ events: host.events.filter((e) => e.start.slice(0, 10) <= String(i.to) && e.end.slice(0, 10) >= String(i.from)).map(({ title, start, end, busy }) => ({ title, start, end, ...(busy ? { busy } : { kind: "meeting" }) })) }),
    "schedule.about.list.v1": (i) => ({ events: host.events.filter((e) => e.task && (i.tasks as string[]).includes(e.task)).map((e) => ({ task: e.task, eventId: e.id, start: e.start, end: e.end })) }),
    "schedule.event.create.v1": (i) => {
      const start = `${String(i.date)}T${String(i.time)}`, about = i.about as { task: string }, same = host.events.find((e) => e.start === start && e.title === i.title && e.task === about.task);
      if (same) return { created: false, id: same.id, message: "That is already on your schedule." };
      const made = { id: `e${host.asked.length}`, title: String(i.title), start, end: `${String(i.date)}T${String(Number(String(i.time).slice(0, 2)) + 1).padStart(2, "0")}${String(i.time).slice(2)}`, version: 7, task: about.task };
      host.events.push(made);
      return { created: true, id: made.id, version: 7 };
    },
    "schedule.event.undo.v1": (i) => {
      const at = host.events.findIndex((e) => e.id === i.id);
      if (at < 0) return { removed: false, message: "That event is no longer on your schedule." };
      if (host.events[at]?.version !== i.version) return { removed: false, message: "That event changed after it was added, so it was left on your schedule." };
      host.events.splice(at, 1);
      return { removed: true };
    },
  };
  const run = async (name: string, input: Record<string, unknown> = {}) => {
    host.asked.push({ name, input });
    if (name === host.fail) throw new Error("no answer");
    if (name.startsWith("teamboard.")) return host.board;
    return schedule[name]?.(input) ?? (worker as unknown as Record<string, (i: unknown, c: WorkerCtx) => Promise<unknown>>)[name]?.(input, ctx);
  };
  const { overInvoke } = await import("./waits");
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: {
    invokeOrWait: overInvoke(async (name, input) => (name === host.asks ? { status: "pending", request: "r" } : { status: "ok", output: await run(name, input as Record<string, unknown>) })),
    get context() { return host.context; }, get settings() { return host.settings; }, kv, on: () => () => {}, activeInterval: () => () => {},
    ui: { setTitle() {}, openView: (v: unknown) => { host.opened.push(v); } }, intents: { send: async () => ({ ok: true }) },
    cap: async () => ({ actions: [...(host.here ? Object.keys(schedule) : []), ...(host.board ? ["teamboard.today.list.v1"] : [])].map((id) => ({ id })) }),
    call: run, invoke: async (name: string, input: Record<string, unknown>) => ({ status: "ok", output: await run(name, input) }),
  } };
});
import { App } from "../src/App";
import { answer, waiting } from "./waits";

const TODAY = "2026-12-24";
const root = document.body.appendChild(document.createElement("div"));
const settle = () => new Promise((r) => setTimeout(r, 60));
const plain = (text: string | null | undefined) => (text ?? "").replace(/\u00a0/g, " ");
const seed = (id: string, startTime: string, intention: string, extra: Record<string, unknown> = {}) =>
  host.store.set(`capital.hours.${id}`, { id, date: TODAY, startTime, intention, category: "Learning", workMode: "human", expectedOutput: "", status: "planned", createdAt: `${TODAY}T00:00:00Z`, updatedAt: `${TODAY}T00:00:00Z`, ...extra });
const event = (title: string, start: string, end: string, extra: Partial<Event> = {}) => host.events.push({ id: `own-${start}`, title, start: `${TODAY}T${start}`, end: `${TODAY}T${end}`, version: 1, ...extra });
const find = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem], [role=radio]")].find((b) => plain(b.getAttribute("aria-label") ?? b.textContent).startsWith(name));
const press = async (name: string) => { const b = find(name); if (!b) throw new Error(`Missing ${name}`); await act(async () => { b.focus(); b.click(); }); await settle(); };
const open = async () => { await act(async () => render(<App />, root)); await settle(); await settle(); };
const closeApp = () => act(() => render(null, root));
const lines = () => [...root.querySelectorAll("article, .free-gap, .now-line, .day-event")].map((e) => plain(e.matches("article") ? `${e.querySelector("strong")?.textContent} | ${e.querySelector("p")?.textContent}` : (e.querySelector(".day-event-t") ?? e.firstElementChild)?.textContent));
const toast = () => plain(root.querySelector(".mini-toasts")?.textContent);
const onIt = () => host.events.filter((e) => e.task).map((e) => `${e.start.slice(11)} ${e.title}`);
const startTime = () => root.querySelector<HTMLInputElement>(".plan-form input[type=time]")?.value;
const moveTo = async (time: string) => {
  await press("More for Launch post"); await press("Edit");
  const input = root.querySelector<HTMLInputElement>("article form input[type=time]");
  if (!input) throw new Error("no form");
  await act(async () => { input.value = time; input.dispatchEvent(new Event2("input", { bubbles: true })); });
  await act(async () => { input.closest("form")?.dispatchEvent(new Event2("submit", { bubbles: true, cancelable: true })); });
  await settle();
};
const Event2 = globalThis.Event;

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 24, 10, 13)); host.context = { workspace: `local:${Math.random()}` }; });
afterEach(() => { closeApp(); vi.useRealTimers(); host.store.clear(); host.events = []; host.asked = []; host.opened = []; host.here = true; host.fail = ""; host.asks = ""; host.board = null; host.settings = {}; });

it("shows the day's events between the hours, plans around them, and opens them in Schedule", async () => {
  seed("a", "13:00", "Launch post"); event("Design review", "15:00", "15:45"); event("A private event", "11:00", "11:30", { busy: true });
  await open();
  expect(lines()).toEqual(["11:00 – 11:30 AM · Something on your schedule", "11:30 AM – 1:00 PM · 1½ free hours", "1:00 PM · Launch post | Planned · Learning", "2:00 PM – 3:00 PM · 1 free hour", "3:00 – 3:45 PM · Design review", "3:45 PM – 6:00 PM · 2 free hours"]);
  await press("3:45 PM – 6:00 PM");
  expect(startTime()).toBe("16:00");
  await act(async () => root.querySelectorAll<HTMLElement>(".day-event")[1]?.click());
  expect(host.opened).toEqual([{ app: "dev.mini.schedule", view: "main", params: { day: TODAY, at: Date.now() } }]);
});

it("folds a full day's events, and opens the rest in place", async () => {
  for (const h of [10, 11, 12, 13, 14, 15, 16, 17]) event(`Event ${h}`, `${h}:30`, `${h}:45`);
  await open();
  expect(lines()).toHaveLength(6);
  expect(lines().at(-1)).toBe("and 3 more on your schedule");
  await press("and 3 more");
  expect(lines()).toHaveLength(9);
  expect(find("Show fewer from your schedule")?.getAttribute("aria-expanded")).toBe("true");
});

it("puts an hour on the schedule once, says where it is, does not count it as in the way, and takes it back", async () => {
  seed("a", "14:00", "Launch post", { notes: "for me only" });
  await open();
  await press("More for Launch post");
  const row = find("Put on my schedule"); if (!row) throw new Error("not offered");
  expect(row.textContent).toContain("Only you see it");
  await act(async () => { row.click(); row.click(); }); await settle();
  expect(onIt()).toEqual(["14:00 Launch post"]);
  expect(host.asked.filter((a) => a.name === "schedule.event.create.v1").map((a) => a.input)).toEqual([{ title: "Launch post", date: TODAY, time: "14:00", minutes: 60, about: { app: "dev.mini.capital", task: "a", title: "Launch post" } }]);
  expect(toast()).toContain("On your schedule today at 2:00 PM");
  expect(host.store.get("capital.hours.a")).not.toHaveProperty("eventId");
  // Opened again: the event is read from Schedule, and is the hour, not something beside it.
  closeApp(); await open();
  expect(lines()).toEqual(["11:00 AM – 2:00 PM · 3 free hours", "2:00 PM · Launch post | Planned · Learning · On your schedule", "3:00 PM – 6:00 PM · 3 free hours"]);
  await press("More for Launch post");
  expect(find("Put on my schedule")).toBeUndefined();
  await press("Open in Schedule");
  expect(host.opened).toHaveLength(1);
});

it("says that it waits when Mini asks first, puts the hour there once after Allow, and says so after a no", async () => {
  seed("a", "14:00", "Launch post");
  host.asks = "schedule.event.create.v1";
  await open();
  await press("More for Launch post"); await press("Put on my schedule");
  expect(plain(root.textContent)).toContain("It waits for your approval in Mini.");
  await act(async () => { answer("denied"); }); await settle();
  expect(plain(root.textContent)).toContain("That hour was not put on your schedule. You did not allow it.");
  await press("More for Launch post"); await press("Put on my schedule");
  host.asks = "";
  await act(async () => { answer("allowed"); }); await settle();
  expect(onIt()).toEqual(["14:00 Launch post"]);
  expect(toast()).toContain("On your schedule today at 2:00 PM");
});

it("shares to Board only once it is allowed, and says what happened", async () => {
  const BOARD = "teamboard.task.create.v1", shared = () => host.asked.filter((a) => a.name === BOARD).map((a) => a.input), dialog = () => root.querySelector("dialog");
  host.store.set("capital.backlog.b", { id: "b", title: "Ship it", minutes: 30, energy: "Low", category: "Learning", status: "open", createdAt: `${TODAY}T00:00:00Z`, updatedAt: `${TODAY}T00:00:00Z` });
  const share = async () => { await press("More for Ship it"); await press("Share to Board"); await press("Share"); };
  host.asks = BOARD;
  await open(); await press("Backlog");
  await share();
  expect([dialog()?.textContent?.includes("It waits for your approval in Mini."), root.textContent?.includes("Shared to Board.")]).toEqual([true, false]);
  await act(async () => { answer("denied"); }); await settle();
  expect(dialog()?.querySelector("[role=alert]")?.textContent).toBe("It was not shared. You did not allow it.");
  // Closed while it waits: an Allow after that shares nothing.
  await press("Share"); await press("Cancel");
  expect([dialog(), waiting(), shared()]).toEqual([null, 0, []]);
  await share();
  host.asks = "";
  await act(async () => { answer("allowed"); }); await settle();
  expect(shared()).toEqual([{ title: "Ship it" }]);
  expect([dialog(), root.querySelector(".sr-only[role=status]")?.textContent]).toEqual([null, "Shared to Board."]);
});

it("takes it off again with Undo, and leaves it alone once it was changed there", async () => {
  seed("a", "14:00", "Launch post");
  await open();
  await press("More for Launch post"); await press("Put on my schedule"); await press("Undo");
  expect(onIt()).toEqual([]);
  expect(lines()[1]).toBe("2:00 PM · Launch post | Planned · Learning");
  await press("More for Launch post"); await press("Put on my schedule");
  host.events = host.events.map((e) => ({ ...e, version: 8 }));
  await press("Undo");
  expect(onIt()).toEqual(["14:00 Launch post"]);
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("That event changed after it was added, so it was left on your schedule.");
});

it("does not move the event with the hour, offers to, and one Undo brings the old time back", async () => {
  seed("a", "14:00", "Launch post");
  await open();
  await press("More for Launch post"); await press("Put on my schedule");
  await moveTo("16:00");
  expect(onIt()).toEqual(["14:00 Launch post"]);
  expect(lines().find((l) => l.includes("Launch post"))).toBe("4:00 PM · Launch post | Planned · Learning · On your schedule at 2:00 PM");
  await press("More for Launch post"); await press("Update on my schedule");
  expect(onIt()).toEqual(["16:00 Launch post"]);
  expect(lines().find((l) => l.includes("Launch post"))).toBe("4:00 PM · Launch post | Planned · Learning · On your schedule");
  await press("Undo");
  expect(onIt()).toEqual(["14:00 Launch post"]);
});

it("keeps the event where it is when it was changed in Schedule before an update, with nothing left behind", async () => {
  seed("a", "14:00", "Launch post");
  await open();
  await press("More for Launch post"); await press("Put on my schedule");
  host.events = host.events.map((e) => ({ ...e, version: 9 }));
  await moveTo("16:00");
  await press("More for Launch post"); await press("Update on my schedule");
  expect(onIt()).toEqual(["14:00 Launch post"]);
  expect(root.textContent).toContain("That event changed after it was added, so it was left on your schedule.");
});

it("offers it again after it was deleted in Schedule, and says so when Schedule gives no answer", async () => {
  seed("a", "14:00", "Launch post");
  await open();
  await press("More for Launch post"); await press("Put on my schedule");
  closeApp(); host.events = []; host.fail = "schedule.event.create.v1"; await open();
  expect(lines()[1]).toBe("2:00 PM · Launch post | Planned · Learning");
  await press("More for Launch post"); await press("Put on my schedule");
  expect(root.textContent).toContain("That hour was not put on your schedule. Try again.");
});

it("says how much of each day of the week is taken", async () => {
  seed("a", "14:00", "Launch post"); event("Design review", "15:00", "16:30"); event("Standup", "09:00", "09:30");
  await open(); await press("Week");
  const day = (date: string) => plain(root.querySelector(`[data-day="${date}"] .week-busy`)?.textContent);
  expect(day(TODAY)).toBe("2 meetings, 2 h");
  expect(day("2026-12-25")).toBe("");
  expect(host.asked.filter((a) => a.name === "schedule.day.v1").at(-1)?.input).toEqual({ from: "2026-12-20", to: "2026-12-26", limit: 100 });
});

it("plans the day around the schedule, with what was picked on Board first", async () => {
  host.settings = { labsPlanDayHours: true };
  host.board = { day: TODAY, tasks: [{ id: "t1", title: "Send the invoice", minutes: 30, due: null, done: false }, { id: "t2", title: "Slides", minutes: 60, due: null, done: false }] };
  host.store.set("capital.hours.y", { id: "y", date: "2026-12-23", startTime: "11:00", intention: "Mail", category: "Learning", workMode: "human", status: "completed" });
  event("Design review", "11:00", "12:00"); event("Budget", "13:00", "13:45"); event("Dinner", "19:00", "20:00");
  await open(); await press("Plan the day");
  expect(root.querySelector(".pd-from")?.firstElementChild?.textContent).toContain("On the Board for today");
  expect(root.querySelector(".pd-kept")?.textContent).toBe("Keeps 2 meetings clear.");
  for (const box of [...root.querySelectorAll<HTMLInputElement>(".pd-source input")]) await act(async () => box.click());
  await press("Plan 2 hours");
  expect([...host.store.values()].filter((h) => (h as { date?: string }).date === TODAY).map((h) => (h as { startTime: string }).startTime).sort()).toEqual(["12:00", "14:00"]);
});

it("is as it was without Schedule", async () => {
  host.here = false; seed("a", "14:00", "Launch post"); event("Design review", "15:00", "15:45");
  await open();
  expect(lines()).toEqual(["11:00 AM – 2:00 PM · 3 free hours", "2:00 PM · Launch post | Planned · Learning", "3:00 PM – 6:00 PM · 3 free hours"]);
  await press("More for Launch post");
  expect([...document.querySelectorAll("[role=menuitem]")].map((x) => plain(x.textContent)).filter((t) => /schedule/i.test(t))).toEqual([]);
  expect(host.asked.filter((a) => a.name.startsWith("schedule."))).toEqual([]);
});
