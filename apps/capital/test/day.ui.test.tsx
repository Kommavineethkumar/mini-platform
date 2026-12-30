// @vitest-environment happy-dom
// The plan and close-out forms with Schedule, Focus and Board beside them: what is offered, what a press does, and that
// typing, planning, moving and closing work as before without them.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const DAY = "2026-03-10", tomorrow = "2026-03-11", later = "2026-03-16";
const m = vi.hoisted(() => ({
  ctx: { workspace: "local:one" } as Record<string, unknown>, params: {} as Record<string, unknown>, handlers: {} as Record<string, ((arg?: unknown) => void)[]>,
  here: [] as string[], hours: [] as Record<string, unknown>[], answers: {} as Record<string, unknown>, calls: [] as [string, Record<string, unknown>][],
}));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<typeof import("@mini/sdk")>()), mini: {
  context: m.ctx, settings: {}, view: { params: m.params }, ui: { setTitle() {}, openView() {} }, activeInterval: () => () => {},
  on: (name: string, fn: (arg?: unknown) => void) => { m.handlers[name] = [...(m.handlers[name] ?? []), fn]; return () => { m.handlers[name] = (m.handlers[name] ?? []).filter((f) => f !== fn); }; },
  cap: async () => ({ actions: m.here.map((id) => ({ id })) }),
  call: async (name: string, input: Record<string, unknown>) => {
    m.calls.push([name, input]);
    if (name === "capital.hour.list.v1") return { hours: m.hours };
    if (name === "capital.backlog.list.v1") return { backlog: [] };
    if (name === "capital.task.list.v1") return { tasks: [] };
    if (name === "capital.hour.plan.v1") m.hours = [...m.hours, { ...input, id: `h${m.hours.length}`, status: "planned" }];
    if (name === "capital.hour.close.v1") m.hours = m.hours.map((h) => (h.id === input.id ? { ...h, status: "completed" } : h));
    const answer = m.answers[name];
    if (answer instanceof Error) throw answer;
    return answer ?? {};
  },
} }));
import { App } from "../src/App";

const SCHEDULE = "schedule.events.list.v1", BOARD = "teamboard.tasks.list.v1", FOCUS = "focus.digest.list.v1";
const at = (time: string) => new Date(`${DAY}T${time}:00`).getTime();
const task = (title: string, due: string | null = null, columnId = "todo", updatedAt = 0) => ({ id: title, title, due, columnId, updatedAt, assignee: null });
const host = document.body.appendChild(document.createElement("div"));
const field = <T extends HTMLElement = HTMLInputElement>(sel: string) => { const el = host.querySelector<T>(sel); if (!el) throw new Error(`Missing ${sel}`); return el; };
const intention = () => field("#intention"), time = () => field(".plan-form input[type=time]").value;
const options = () => [...host.querySelectorAll("[role=option]")].map((o) => o.firstChild?.textContent);
const button = (text: string) => { const b = [...host.querySelectorAll<HTMLElement>("button")].find((x) => plain(x.getAttribute("aria-label") ?? x.textContent) === text); if (!b) throw new Error(`Missing ${text}`); return b; };
const plain = (s: string | null) => (s ?? "").replace(/\u00a0/g, " ");
const settle = () => act(async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); });
const type = (el: HTMLInputElement, value: string) => act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
const key = async (k: string) => { const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); await act(() => { intention().dispatchEvent(e); }); return e.defaultPrevented; };
const submit = async (el: HTMLElement) => { await act(async () => { el.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle(); };
const open = async () => { await act(async () => render(<App />, host)); await settle(); };
const sent = (name: string) => m.calls.filter(([n]) => n === name).map(([, input]) => input);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(at("09:05"));
  m.ctx.workspace = `local:${Math.random()}`; delete m.params.closeHourId;
  m.here = [SCHEDULE, BOARD, FOCUS]; m.hours = []; m.calls = [];
  m.answers = {
    [SCHEDULE]: { events: [{ title: "Design review", start: `${DAY}T10:00`, end: `${DAY}T10:45` }] },
    [BOARD]: { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [task("Send the invoice", "2026-03-12"), task("Write the launch post", DAY), task("Tidy the folder", null, "done", at("10:20"))] },
    [FOCUS]: { digests: [] },
  };
});
afterEach(() => { act(() => render(null, host)); vi.useRealTimers(); });

it("starts at the next open hour, says what is in the way of a taken one, and plans it anyway", async () => {
  await open();
  expect(time()).toBe("11:00");
  expect(host.querySelector(".in-the-way")).toBeNull();
  await type(field(".plan-form input[type=time]"), "10:00");
  expect(plain(field(".in-the-way p").textContent)).toBe("Design review is 10:00 AM to 10:45 AM.");
  await type(intention(), "Launch plan");
  await submit(intention());
  expect(sent("capital.hour.plan.v1")).toMatchObject([{ intention: "Launch plan", startTime: "10:00", date: DAY }]);
  // Ready for the next one: the words go, the offered tasks stay shut, and the time goes on past the event.
  expect(intention().value).toBe("");
  expect(document.activeElement).toBe(intention());
  expect(options()).toEqual([]);
  expect(time()).toBe("11:00");
});

it("moves to the open hour with one press, and reads another day when the date changes", async () => {
  await open();
  await type(field(".plan-form input[type=time]"), "10:00");
  await act(() => { button("Use 11:00 AM").focus(); button("Use 11:00 AM").click(); });
  expect(time()).toBe("11:00");
  // The button went with its press: the keyboard is on the time it set.
  expect(document.activeElement).toBe(field(".plan-form input[type=time]"));
  m.answers[SCHEDULE] = { events: [{ title: "A private event", busy: true, start: `${later}T09:00`, end: `${later}T10:00` }] };
  await type(field("input[type=date]"), later);
  await settle();
  // Today and tomorrow are read together when the pane opens, another day when it is chosen.
  expect(sent(SCHEDULE)).toEqual([{ from: DAY, to: tomorrow, limit: 100 }, { from: later, to: later, limit: 100 }]);
  await type(field(".plan-form input[type=time]"), "09:30");
  expect(plain(field(".in-the-way p").textContent)).toBe("Something on your schedule is 9:00 AM to 10:00 AM.");
  await act(() => button("Use 10:00 AM").click());
  expect(time()).toBe("10:00");
});

it("offers the tasks due soonest in the empty field, then the ones that match, and picks with the keyboard", async () => {
  await open();
  const el = intention();
  await act(() => el.focus());
  expect(options()).toEqual(["Write the launch post", "Send the invoice"]);
  expect(el.getAttribute("aria-expanded")).toBe("true");
  expect(el.hasAttribute("aria-activedescendant")).toBe(false);
  await type(el, "inv");
  expect(options()).toEqual(["Send the invoice"]);
  await key("ArrowDown");
  expect(document.getElementById(el.getAttribute("aria-activedescendant") ?? "")?.getAttribute("aria-selected")).toBe("true");
  expect(await key("Enter")).toBe(true);
  expect(intention().value).toBe("Send the invoice");
  expect(options()).toEqual([]);
  expect(m.calls.map(([n]) => n).filter((n) => /^teamboard/.test(n) && n !== BOARD)).toEqual([]);
  expect(sent("capital.hour.plan.v1")).toEqual([]);
});

it("leaves Return to the form until a task is chosen, and Escape and a chip close the list", async () => {
  m.hours = [{ id: "h", date: DAY, startTime: "08:00", intention: "Launch", status: "completed", category: "Learning" }];
  await open();
  await act(() => intention().focus());
  await type(intention(), "launch");
  expect(options()).toHaveLength(1);
  expect(await key("Enter")).toBe(false);
  expect(intention().value).toBe("launch");
  expect(await key("Escape")).toBe(true);
  expect(options()).toEqual([]);
  expect(await key("Escape")).toBe(false);
  await key("ArrowDown");
  expect(options()).toHaveLength(1);
  await key("ArrowUp");
  expect(intention().hasAttribute("aria-activedescendant")).toBe(false);
  await act(() => button("Launch").click());
  expect(options()).toEqual([]);
});

it("picks with the mouse and keeps the focus in the field", async () => {
  await open();
  await act(() => intention().focus());
  const row = field<HTMLElement>("[role=option]"), down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  await act(() => { row.dispatchEvent(down); });
  expect(down.defaultPrevented).toBe(true);
  expect(intention().value).toBe("Write the launch post");
  expect(document.activeElement).toBe(intention());
});

it("is the same plain form with none of the apps here, and asks none of them", async () => {
  m.here = [];
  await open();
  expect(time()).toBe("10:00");
  await act(() => intention().focus());
  await type(intention(), "a");
  expect(intention().hasAttribute("role")).toBe(false);
  expect(options()).toEqual([]);
  expect(m.calls.filter(([n]) => !n.startsWith("capital."))).toEqual([]);
});

it("lands from Focus on the close-out with its suggestion, puts it in only when pressed, and does not open it again", async () => {
  vi.setSystemTime(at("11:05"));
  m.hours = [{ id: "h1", date: DAY, startTime: "10:00", intention: "Launch plan", status: "planned", category: "Learning" }];
  m.answers[FOCUS] = { digests: [{ title: "Launch plan", completedAt: new Date(at("11:02")).toISOString(), focusedMin: 45, linkedHourId: "h1" }] };
  await open();
  await act(async () => { for (const fn of m.handlers.command ?? []) fn({ name: "view.params", args: { closeHourId: "h1" } }); });
  await settle();
  expect(field(".close-form input[max='1440']").value).toBe("45");
  const words = "Meeting: Design review. In Done, changed in this hour: Tidy the folder.";
  const box = () => field("#close-activity");
  expect(document.activeElement).toBe(box());
  expect(field(".hour-known p").textContent).toBe(words);
  expect(box().value).toBe("Launch plan");
  await type(box(), "Went well");
  expect(box().value).toBe("Went well");
  await act(() => button("Use this").click());
  expect(box().value).toBe(`Went well. ${words}`);
  expect(host.querySelector(".hour-known")).toBeNull();
  await submit(box());
  expect(sent("capital.hour.close.v1")).toMatchObject([{ id: "h1", actualActivity: `Went well. ${words}`, spentMinutes: 45 }]);
  expect(host.querySelector("#close-activity")).toBeNull();
  await act(async () => button("Backlog").click());
  await act(async () => button("Today").click());
  expect(host.querySelector("#close-activity")).toBeNull();
});

it("opens a hand-off that arrives before the hours are read, and not one already closed out", async () => {
  vi.setSystemTime(at("11:05"));
  m.hours = [{ id: "h1", date: DAY, startTime: "10:00", intention: "Launch plan", status: "planned", category: "Learning" }];
  m.params.closeHourId = "h1";
  await open();
  await settle();
  expect(field("#close-activity").value).toBe("Launch plan");
  expect(field(".hour-known p").textContent).toContain("Meeting: Design review.");
  await submit(field("#close-activity"));
  act(() => render(null, host));
  await open();
  expect(host.querySelector("#close-activity")).toBeNull();
});

it("does not open a cancelled hand-off again on the way back to Today", async () => {
  m.hours = [{ id: "h1", date: DAY, startTime: "08:00", intention: "Launch plan", status: "planned" }];
  m.params.closeHourId = "h1";
  await open();
  await act(async () => button("Cancel").click());
  await act(async () => button("Backlog").click());
  await act(async () => button("Today").click());
  expect(host.querySelector("#close-activity")).toBeNull();
});

it("opens a hand-off that comes the moment another section was opened", async () => {
  m.hours = [{ id: "h1", date: DAY, startTime: "08:00", intention: "Launch plan", status: "planned" }];
  await open();
  // Outside `act`, as in a browser: Backlog is drawn, and what follows from that is still to come when Focus hands the hour over.
  button("Backlog").click();
  for (let i = 0; i < 10; i++) await Promise.resolve();
  expect(host.querySelector(".plan-form #intention")).toBeNull();
  for (const fn of m.handlers.command ?? []) fn({ name: "view.params", args: { closeHourId: "h1" } });
  await settle();
  expect(field("#close-activity").value).toBe("Launch plan");
});

it("moves an hour past what Schedule holds, today and tomorrow", async () => {
  m.hours = [{ id: "h1", date: DAY, startTime: "09:00", intention: "Launch plan", status: "planned", updatedAt: "x" }];
  m.answers[SCHEDULE] = { events: [{ title: "Design review", start: `${DAY}T10:00`, end: `${DAY}T10:45` }, { title: "Stand-up", start: `${tomorrow}T09:15`, end: `${tomorrow}T09:30` }] };
  await open();
  const items = async () => { await act(async () => button("More for Launch plan").click()); return [...document.querySelectorAll<HTMLElement>("[role=menuitem]")]; };
  const [, today, next] = await items();
  expect([plain(today.textContent), next.textContent]).toEqual(["Move to 11:00 AM", "Move to tomorrow"]);
  await act(async () => next.click());
  expect(sent("capital.hour.restore.v1")).toMatchObject([{ hour: { id: "h1", date: tomorrow, startTime: "10:00" }, expectedUpdatedAt: "x" }]);
});

it("offers what the others know when one app fails, and a suggestion does not follow to another hour", async () => {
  vi.setSystemTime(at("12:05"));
  m.hours = [{ id: "h1", date: DAY, startTime: "10:00", intention: "Early", status: "planned" }, { id: "h2", date: DAY, startTime: "08:00", intention: "Quiet", status: "planned" }];
  m.answers[FOCUS] = new Error("Focus is busy");
  await open();
  await act(async () => button("Close out Early").click());
  await settle();
  await act(() => button("Use this").click());
  expect(field("#close-activity").value).toBe("Early. Meeting: Design review. In Done, changed in this hour: Tidy the folder.");
  await act(async () => button("Close out Quiet").click());
  await settle();
  expect(field("#close-activity").value).toBe("Quiet");
  expect(host.querySelector(".hour-known")).toBeNull();
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it("shows nothing of the last workspace after a switch", async () => {
  await open();
  await type(field(".plan-form input[type=time]"), "10:00");
  expect(host.querySelector(".in-the-way")).not.toBeNull();
  m.answers = {}; m.ctx.workspace = "local:two";
  await act(async () => { for (const fn of m.handlers.context ?? []) fn(); });
  expect(host.querySelector(".in-the-way")).toBeNull();
  await act(() => intention().focus());
  expect(options()).toEqual([]);
});
