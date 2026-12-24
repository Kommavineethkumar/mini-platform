// @vitest-environment happy-dom
// Wrap up the day (Labs, `labsWrapup`) on the real App: off it leaves no trace, on it shows from its hour, folds, keeps a line.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { SuggestionCard } from "@mini/types";
import manifest from "../manifest.json";
import { DashError } from "../src/client";
import { CARRY_KEY } from "../src/core/settle";
import { SETUP_DISMISSED_KEY } from "../src/core/setup";
import { WRAP_KEY } from "../src/core/wrapup";
import type { Store } from "../src/store";
import { audience } from "../src/ui/Redacted";
import { cards } from "../src/ui/Suggested";
import { modal } from "../src/ui/ctx";
import { button, decl, key, labHost, mountLab, press, settle } from "./labKit";

let aud: Record<string, unknown> = {};
let project: string | undefined;
const heard = new Set<(e: unknown) => void>();
vi.mock("@mini/sdk", async () => {
  const { redactWidgetOutput } = await import("@mini/types/redaction");
  return { mini: { get audience() { return aud; }, get context() { return { workspace: "acct/ws_1", project }; }, on: (event: string, fn: (e: unknown) => void) => { if (event !== "storage.changed") return () => {}; heard.add(fn); return () => heard.delete(fn); }, activeInterval: () => () => {}, redactWidget: (d: unknown, p: string | undefined) => redactWidgetOutput(d, p, { ...aud, surface: "dashboard" }) } };
});

const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;
const at = (h: number, m = 0, day = 14) => new Date(2026, 0, day, h, m);
beforeAll(async () => { await import("../src/ui/WrapUpCard"); });
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: at(17) }); });
afterEach(() => { render(null, root); store?.dispose(); store = undefined; project = undefined; aud = {}; audience.value = {}; cards.value = []; modal.value = null; vi.useRealTimers(); });

const ON = { labsWrapup: true };
const DECLS = [decl("dev.mini.focus", "active"), decl("dev.mini.teamboard", "due-soon"), decl("dev.mini.schedule", "next"), decl("dev.mini.agent", "runs"), decl("dev.mini.notes", "todos")];
const host = () => {
  const h = labHost(DECLS);
  h.answers = {
    "focus.digest.list.v1": { digests: [{ id: "f", title: "Launch plan", focusedMin: 50, completedAt: at(10).toISOString() }] },
    "notes.todos.ticked.v1": { todos: [{ noteId: "n", note: "Home", text: "Buy stamps" }], more: false },
    "agent.runs.list.v1": { runs: [{ id: "r", status: "waiting", startedAt: at(9).getTime() }] },
    "teamboard.tasks.list.v1": { board: { columns: [{ id: "a", name: "To do" }, { id: "z", name: "Done" }] }, tasks: [{ id: "t1", title: "Send the invoice", columnId: "a", due: "2026-01-14", updatedAt: 1 }] },
    "schedule.events.list.v1": { events: [{ title: "Standup", start: "2026-01-15T09:30" }], now: "", truncated: false },
  };
  return h;
};
/** What is kept after `ids` went to the 14th on the evening of `day`. */
const carriedOn = (day: string, ...ids: string[]) => ({ days: [{ day, moved: ids.map((id) => ({ id, title: id, kind: "due", was: day, to: "2026-01-14", stamp: 5 })), left: [] }] });
const card = () => root.querySelector('[data-testid="wrapup"]');
const tick = async (d: Date) => { vi.setSystemTime(d); await act(async () => { if (store) store.minute.value = d.getTime(); }); await settle(); };
const type = async (v: string) => { const i = card()?.querySelector<HTMLInputElement>(".wu-line-for input"); if (!i) throw new Error("no field"); await act(async () => { i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const saved = async (mem: Map<string, unknown>, f: (v: unknown) => void) => vi.waitFor(() => f(mem.get(WRAP_KEY)), { timeout: 2000 });

it("is declared as a switch that starts off", () => {
  const s = manifest.settings.find((x) => x.key === "labsWrapup");
  expect(s).toMatchObject({ type: "boolean", default: false, title: "Labs: Wrap up the day" });
  expect(s?.description).toContain("Off by default; also in Settings › Advanced › Labs.");
});

it("off: nothing shows, nothing is read or asked for", async () => {
  const h = host();
  const m = await mountLab(root, { host: h, mem: new Map<string, unknown>([[WRAP_KEY, { from: 16, doneOn: "", notes: [{ day: "2026-01-13", text: "Call Dana" }] }], [CARRY_KEY, carriedOn("2026-01-13", "t1")]]) });
  store = m.store;
  expect(root.querySelector(".wu")).toBeNull();
  expect(m.touched).not.toContain(WRAP_KEY);
  expect(m.touched).not.toContain(CARRY_KEY);
  expect(heard.size).toBe(0);
  expect(h.reads.map((r) => r.action).filter((a) => a !== "agent.runs.list.v1")).toEqual([]);
});

it("on: says what is finished, open and first tomorrow, and every line opens its app", async () => {
  const h = host();
  store = (await mountLab(root, { host: h, settings: ON })).store;
  // Time on a task that is still open is time, and no more: it has no tick and does not stand under what is finished.
  const part = (h: string) => [...root.querySelectorAll(`[aria-labelledby="${h}"] li`)].map((l) => [l.textContent, !!l.querySelector(".wu-check")]);
  expect(part("wu-h-focus")).toEqual([["Launch plan50 min", false]]);
  expect(part("wu-h-done").every(([t, tick]) => tick && !String(t).includes("Launch plan"))).toBe(true);
  expect(card()?.textContent).toContain("Buy stampsto-do in Home");
  expect(card()?.textContent).toContain("Send the invoice");
  expect(card()?.textContent).toContain("1 agent run waiting for you");
  expect(card()?.textContent).toContain("Standup");
  expect(h.reads.find((r) => r.action === "schedule.events.list.v1")?.input).toEqual({ from: "2026-01-15", to: "2026-01-15" });
  expect(h.reads.find((r) => r.action === "teamboard.tasks.list.v1")?.input).toEqual({ limit: 500 });
  expect(h.reads.find((r) => r.action === "notes.todos.ticked.v1")?.input).toEqual({ since: at(0).getTime() });
  await press(/Send the invoice/);
  expect(h.opened.at(-1)).toEqual({ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } });
  await press(/Standup/);
  expect(h.opened.at(-1)).toMatchObject({ app: "dev.mini.schedule" });
});

it("names tomorrow's first event from the day Schedule gives the Dashboard, without reading its widget", async () => {
  const h = host();
  const asked: unknown[] = [];
  h.readDay = async (input) => { asked.push(input); return { events: [{ title: "Dentist", start: "2026-01-15T08:15", mine: true, private: true }] }; };
  let widget = 0;
  h.widgetRead = async () => { widget++; return { status: "ok", data: null }; };
  const m = await mountLab(root, { host: h, settings: ON });
  store = m.store;
  expect(card()?.textContent).toContain("Dentist");
  expect(asked).toEqual([{ from: "2026-01-15", to: "2026-01-15" }, { from: "2026-01-14", to: "2026-01-14", limit: 100 }]);
  expect(h.reads.some((r) => r.action.startsWith("schedule."))).toBe(false);
  expect(widget).toBe(0);
  // What is on the card is kept nowhere.
  expect(JSON.stringify([...m.mem])).not.toContain("Dentist");
});

it("says only that something is there when the person turned the titles off, and does not ask the widget instead", async () => {
  const h = host();
  h.readDay = async () => ({ events: [{ title: "A private event", start: "2026-01-15T09:30", busy: true }] });
  h.data["dev.mini.schedule/next"] = { kind: "timeline", items: [{ id: "x", title: "Dentist", time: at(9, 30, 15).getTime() }] } as never;
  store = (await mountLab(root, { host: h, settings: ON })).store;
  expect(card()?.textContent).toContain("A private event");
  expect(card()?.textContent).not.toContain("Dentist");
});

it("a Schedule that refuses the day, or has none, is asked for the list and named by its widget", async () => {
  for (const readDay of [async () => null, async () => { throw new Error("Refused"); }]) {
    const h = host();
    h.readDay = readDay;
    h.answers["schedule.events.list.v1"] = { events: [{ title: "A private event", start: "2026-01-15T09:30", busy: true }] };
    h.data["dev.mini.schedule/next"] = { kind: "timeline", items: [{ id: "x", title: "Dentist", time: at(9, 30, 15).getTime() }] } as never;
    store = (await mountLab(root, { host: h, settings: ON })).store;
    expect(card()?.textContent).toContain("Dentist");
    render(null, root); store.dispose(); store = undefined;
  }
});

it("waits for its hour, asks for nothing before it, and goes at midnight", async () => {
  vi.setSystemTime(at(15, 50));
  const h = host();
  store = (await mountLab(root, { host: h, settings: ON })).store;
  expect(card()).toBeNull();
  expect(h.reads.some((r) => r.action.startsWith("focus"))).toBe(false);
  await tick(at(16));
  expect(card()).not.toBeNull();
  const n = h.reads.length;
  await tick(at(16, 1));
  expect(h.reads.length).toBe(n);
  await tick(at(16, 6));
  expect(h.reads.length).toBeGreaterThan(n);
  await tick(at(0, 1, 15));
  expect(card()).toBeNull();
});

it("Done for today folds it until tomorrow, keeps the focus, and can be opened again", async () => {
  const m = await mountLab(root, { host: host(), settings: ON });
  store = m.store;
  await press("Done for today");
  expect(card()).toBeNull();
  expect(document.activeElement?.textContent).toBe("Open again");
  await saved(m.mem, (v) => expect(v).toMatchObject({ doneOn: "2026-01-14" }));
  await press("Open again");
  expect(card()).not.toBeNull();
  expect(document.activeElement?.textContent).toBe("Done for today");
  await press("Done for today");
  await tick(at(17, 0, 15));
  expect(card()).not.toBeNull();
});

it("does not call the day clear while a to-do in Notes was for today, and asks only a Notes that can say", async () => {
  const h = host(); h.answers["teamboard.tasks.list.v1"] = { board: { columns: [{ id: "z", name: "Done" }] }, tasks: [] }; h.answers["agent.runs.list.v1"] = { runs: [] };
  store = (await mountLab(root, { host: h, settings: ON })).store;
  expect(card()?.textContent).toContain("Nothing was left open for today.");
  expect(h.reads.map((r) => r.action)).not.toContain("notes.todos.dated.v1");
  render(null, root); store.dispose();
  h.answers["notes.todos.dated.v1"] = { todos: [{ noteId: "n", note: "Home", text: "Call the baker", due: "2026-01-14", open: "3:Call the baker 14 Jan" }], more: false };
  h.actions = async () => [{ id: "notes.todos.dated.v1", appId: "dev.mini.notes", title: "", sideEffect: "none" }];
  store = (await mountLab(root, { host: h, settings: ON })).store;
  expect(card()?.textContent).toContain("1 to-do due in NotesCall the baker");
  expect(card()?.textContent).not.toContain("Nothing was left open");
  expect(h.reads.find((r) => r.action === "notes.todos.dated.v1")?.input).toEqual({ today: "2026-01-14", from: "2025-12-31", to: "2026-01-14" });
});

it("one thing for tomorrow: kept, shown the next morning, ticked off and unticked", async () => {
  const m = await mountLab(root, { host: host(), settings: ON });
  store = m.store;
  await type("Call Dana");
  expect(root.querySelector(".wu-notes")).toBeNull();
  await saved(m.mem, (v) => expect(v).toMatchObject({ notes: [{ day: "2026-01-14", text: "Call Dana" }] }));
  await tick(at(8, 0, 15));
  const box = () => root.querySelector<HTMLInputElement>(".wu-notes input");
  expect(root.querySelector(".wu-notes")?.textContent).toContain("Call Dana");
  expect(root.querySelector(".wu-notes")?.textContent).toContain("For today");
  await act(async () => { box()?.click(); });
  await saved(m.mem, (v) => expect(v).toMatchObject({ notes: [] }));
  expect(root.querySelector(".wu-notes")?.textContent).toContain("Ticked off");
  await act(async () => { box()?.click(); });
  await saved(m.mem, (v) => expect(v).toMatchObject({ notes: [{ text: "Call Dana" }] }));
  await act(async () => { box()?.click(); });
  await tick(at(8, 1, 15));
  expect(root.querySelector(".wu-notes")).toBeNull();
});

it("before days off, the line is for the day the tasks go to, and shows on that day", async () => {
  await tick(at(18, 0, 16)); // a Friday
  const h = host();
  let own: (v: unknown) => void = () => {};
  h.readHours = () => new Promise((ok) => { own = ok; });
  const m = await mountLab(root, { host: h, settings: ON });
  store = m.store;
  const label = () => [...root.querySelectorAll("label")].map((l) => l.textContent).find((t) => t?.startsWith("One thing for"));
  await type("Call Dana");
  expect(label()).toContain("One thing for Monday");
  // Their own hours arrive after the line was written: they work on Sundays. The line goes where the tasks go.
  await act(async () => own({ own: true, days: Array.from({ length: 16 }, (_, i) => { const d = new Date(2026, 0, 16 + i, 12); return { day: `2026-01-${String(d.getDate()).padStart(2, "0")}`, off: [5, 6].includes(d.getDay()), hours: [] }; }) }));
  await settle();
  expect(label()).toContain("One thing for Sunday");
  expect(root.textContent).toContain("It shows here from Sunday until you tick it off.");
  expect(root.textContent).not.toContain("Monday");
  await saved(m.mem, (v) => expect(v).toMatchObject({ notes: [{ day: "2026-01-16", text: "Call Dana", from: "2026-01-18" }] }));
  await tick(at(8, 0, 17));
  expect(root.querySelector(".wu-notes")).toBeNull();
  await tick(at(8, 0, 18));
  expect(root.querySelector(".wu-notes")?.textContent).toContain("For todayCall Dana");
  await tick(at(8, 0, 19));
  expect(root.querySelector(".wu-notes")?.textContent).toMatch(/Written .*Call Dana/);
});

it("the hour is chosen in More, by keyboard too", async () => {
  const m = await mountLab(root, { host: host(), settings: ON });
  store = m.store;
  await press("More for Wrap up the day");
  const later = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter((x) => x.textContent?.startsWith("Show from"));
  expect(later.length).toBe(7);
  await key(document.activeElement ?? window, "Escape");
  expect(document.querySelector('[role="menuitem"]')).toBeNull();
  await press("More for Wrap up the day");
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.startsWith("Show from") && /(^|\D)(6|18):00/.test(x.textContent))?.click(); });
  await settle();
  expect(card()).toBeNull();
  await saved(m.mem, (v) => expect(v).toMatchObject({ from: 18 }));
});

it("one block at a time: waits behind the checklist, and holds the suggestions while open and once the day is done", async () => {
  const c: SuggestionCard = { id: "a", source: "app", kind: "add", app: "dev.mini.weather", appName: "Weather", widget: "now", widgetTitle: "Now", reason: "Handy", createdAt: 1 };
  cards.value = [c];
  store = (await mountLab(root, { host: host(), settings: ON })).store;
  expect(root.querySelector('[data-testid="suggested-shelf"]')).toBeNull();
  // Nor does one jump in at the moment the day is called done: it stays one press away.
  await press("Done for today");
  expect(root.querySelector('[data-testid="suggested-shelf"]')).toBeNull();
  await press("Show 1 suggestion");
  expect(root.querySelector('[data-testid="suggested-shelf"]')).not.toBeNull();
  render(null, root); store.dispose();
  store = (await mountLab(root, { host: host(), settings: ON, setup: true })).store;
  expect(card()).toBeNull();
  await press("Wrap up the day");
  expect(card()).not.toBeNull();
});

it("not while presenting, not while editing, not on a dashboard the organisation fixed", async () => {
  store = (await mountLab(root, { host: host(), settings: ON })).store;
  const s = store;
  await act(async () => { s.editing.value = true; });
  expect(card()).toBeNull();
  await act(async () => { s.editing.value = false; });
  await settle();
  expect(card()).not.toBeNull();
  await act(async () => { aud = { presenting: true }; audience.value = { presenting: true }; });
  expect(root.querySelector(".wu")).toBeNull();
  await act(async () => { aud = {}; audience.value = {}; s.fixed.value = true; });
  expect(root.querySelector(".wu")).toBeNull();
});

it("switched off mid-use it goes at once; what was written is kept but not shown", async () => {
  const m = await mountLab(root, { host: host(), settings: ON });
  store = m.store;
  await type("Call Dana");
  await act(async () => { m.store.setMine({}); });
  expect(root.querySelector(".wu")).toBeNull();
  expect(button("Show suggestions")).toBeUndefined();
  await saved(m.mem, (v) => expect(v).toMatchObject({ notes: [{ text: "Call Dana" }] }));
});

it("an app that fails is named, the rest still shows; a damaged record reads as an empty one", async () => {
  const h = host();
  h.answers["focus.digest.list.v1"] = new DashError("internal", "It is taking a break.");
  const m = await mountLab(root, { host: h, settings: ON, mem: new Map<string, unknown>([[WRAP_KEY, { from: "late", notes: 7 }]]) });
  store = m.store;
  expect(card()?.textContent).toContain("Couldn't read Focus: It is taking a break.");
  expect(card()?.textContent).toContain("Send the invoice");
});

// ---------------------------------------------------------------- closing the day

interface T { id: string; title: string; due: string | null; columnId?: string; assignee?: string; updatedAt?: number }
/** A Board that keeps its tasks and today's plan, and answers the card's presses. */
function boardHost(tasks: T[], picks: string[] = [], o: { project?: string } = {}) {
  const h = host();
  let clock = at(17).getTime();
  const rows = tasks.map((t) => ({ columnId: "a", updatedAt: 5, ...t })), plan = new Map<string, string[]>(), presses: { action: string; input: Record<string, unknown> }[] = [];
  const gate: { fail?: (action: string, input: Record<string, unknown>) => unknown; asks?: { yes: () => void; no: () => void } | "next" } = {};
  const read = h.invokeRead.bind(h);
  h.actions = async () => [{ id: "teamboard.today.pick.v1", appId: "dev.mini.teamboard", title: "", sideEffect: "local" }, { id: "teamboard.task.update.v1", appId: "dev.mini.teamboard", title: "", sideEffect: "external" }];
  h.invokeRead = async (action, input) => {
    if (action === "teamboard.today.list.v1") { h.reads.push({ action, input }); return { day: "2026-01-14", tasks: picks.map((id) => ({ id })) }; }
    if (action === "teamboard.tasks.list.v1" && !(h.answers[action] instanceof Error)) { h.reads.push({ action, input }); return structuredClone({ board: { workspace: "Acme", project: o.project ?? null, columns: [{ id: "a", name: "To do" }, { id: "z", name: "Done" }] }, tasks: rows }); }
    return read(action, input);
  };
  h.invokePerson = async (action, raw, opts) => {
    const input = raw as Record<string, unknown>;
    presses.push({ action, input });
    if (gate.asks === "next") {
      opts?.onPending?.();
      await new Promise<void>((yes, no) => {
        gate.asks = { yes: () => { opts?.onAllowed?.(); yes(); }, no: () => no(new DashError("request_denied", "denied")) };
        opts?.signal?.addEventListener("abort", () => no(new DashError("timeout", "Cancelled")));
      });
    }
    const e = gate.fail?.(action, input);
    if (e) throw e;
    if (action === "teamboard.today.pick.v1") {
      const day = String(input.day), had = plan.get(day) ?? [], add = (input.add ?? []) as string[], remove = (input.remove ?? []) as string[];
      plan.set(day, [...had.filter((x) => !remove.includes(x)), ...add.filter((x) => !had.includes(x))]);
      return { day, added: add.filter((x) => !had.includes(x)), removed: remove.filter((x) => had.includes(x)) };
    }
    const t = rows.find((x) => x.id === input.id);
    if (!t) throw new DashError("not_found", "That task is gone.");
    if ("due" in input) t.due = input.due as string | null;
    if (typeof input.column === "string") t.columnId = input.column;
    t.updatedAt = ++clock;
    return { task: { id: t.id, updatedAt: t.updatedAt } };
  };
  return { h, rows, plan, presses, gate, dues: () => rows.map((t) => t.due) };
}
const D = "2026-01-14";
const three = (): T[] => [{ id: "t1", title: "Send the invoice", due: D }, { id: "t2", title: "Call Dana", due: "2026-01-12" }, { id: "t3", title: "Draft the agenda", due: null }];
const rows = () => [...root.querySelectorAll(".wu-row")].map((r) => [r.querySelector(".wu-title-t")?.textContent, r.querySelector(".wu-row-t .wu-when")?.textContent, r.querySelector(".wu-pick")?.textContent]);
const menuRow = async (name: string) => { await act(async () => { [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((x) => x.textContent?.startsWith(name))?.click(); }); await settle(); };
const openOf = () => root.querySelector("#wu-h-open")?.closest(".wu-part")?.textContent ?? "";
const carriedKey = (e = CARRY_KEY) => ({ appId: "dev.mini.dashboard", workspace: "", key: e });

it("settles the day in one press, says what it did, and Undo puts back exactly that", async () => {
  const b = boardHost(three(), ["t3"]);
  const m = await mountLab(root, { host: b.h, settings: ON });
  store = m.store;
  expect(rows()).toEqual([["Draft the agenda", "Picked for today", "Tomorrow"], ["Send the invoice", "Due today", "Tomorrow"], ["Call Dana", "Was due Monday", "Tomorrow"]]);
  expect(openOf()).toContain("1 without a due date goes into your plan for tomorrow, on this device.");
  expect(openOf()).not.toContain("Your team");
  expect(b.presses).toEqual([]);
  // One main button at a time.
  expect(root.querySelectorAll(".wu-card .btn.primary").length).toBe(1);
  const tiles = vi.spyOn(store, "refreshApp");
  await press("Move 3 to tomorrow");
  expect(tiles.mock.calls).toEqual([["dev.mini.teamboard"]]); // the board's tiles under the card say the same
  expect(b.dues()).toEqual(["2026-01-15", "2026-01-15", null]);
  expect(b.plan.get("2026-01-15")).toEqual(["t3"]);
  expect(rows()).toEqual([]);
  expect(openOf()).toContain("3 moved to tomorrow.");
  expect(document.activeElement?.textContent).toBe("Undo");
  expect(card()?.textContent).toContain("2 tasks due tomorrow");
  expect(button("Done for today")?.className).toContain("primary");
  await saved2(m.mem, (v) => expect(v).toMatchObject({ days: [{ day: D, moved: [{ id: "t1" }, { id: "t2" }, { id: "t3", planned: true }] }] }));
  await press("Undo");
  expect(b.dues()).toEqual([D, "2026-01-12", null]);
  expect(b.plan.get("2026-01-15")).toEqual([]);
  expect(rows()).toHaveLength(3);
  expect(openOf()).toContain("3 put back.");
  expect(document.activeElement?.textContent).toBe("Move 3 to tomorrow");
});
const saved2 = async (mem: Map<string, unknown>, f: (v: unknown) => void) => vi.waitFor(() => f(mem.get(CARRY_KEY)), { timeout: 2000 });

it("a task with time set aside later today says so and stays, and is asked about again once that time is over", async () => {
  const b = boardHost(three().slice(0, 2));
  b.h.readDay = async (input) => ({ events: (input as { from: string }).from === D ? [{ title: "Send the invoice", start: `${D}T17:30`, end: `${D}T18:30`, private: true }] : [] });
  const m = await mountLab(root, { host: b.h, settings: ON });
  store = m.store;
  expect(rows()).toEqual([["Send the invoice", expect.stringMatching(/^Planned .*5:30.*6:30.* today$/), "Leave it"], ["Call Dana", "Was due Monday", "Tomorrow"]]);
  // A tick taken back is no choice to move it.
  const box = root.querySelector<HTMLInputElement>(".wu-row input");
  await act(async () => { box?.click(); }); await act(async () => { box?.click(); });
  expect(rows()[0]?.[2]).toBe("Leave it");
  await press("Move 1 to tomorrow");
  expect(b.dues()).toEqual([D, "2026-01-15"]);
  expect(rows().map((r) => r[0])).toEqual(["Send the invoice"]);
  expect(openOf()).toContain("1 moved to tomorrow.");
  expect(button("Done for today")?.className).toContain("primary");
  await tick(at(18, 31));
  expect(rows()).toEqual([["Send the invoice", "Due today", "Tomorrow"]]);
  await press("Move to tomorrow");
  expect(b.dues()).toEqual(["2026-01-15", "2026-01-15"]);
});

it("each task has its own choice, by menu or by ticking what is done, and what stays as it is is not asked again", async () => {
  const b = boardHost(three());
  store = (await mountLab(root, { host: b.h, settings: ON })).store;
  await press("Send the invoice: Tomorrow. Change");
  expect([...document.querySelectorAll('[role^="menuitem"]')].map((x) => x.textContent?.replace(/,?\s*(Mon|Thu), .*/, ""))).toEqual(["Tomorrow", "Next week", "Leave as it is", "It is done"]);
  await menuRow("Leave as it is");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Send the invoice: Leave it. Change");
  await act(async () => { root.querySelectorAll<HTMLInputElement>(".wu-row input")[1]?.click(); });
  expect(button("Mark 1 done")).toBeDefined();
  await press("Mark 1 done");
  expect(b.presses).toEqual([{ action: "teamboard.task.update.v1", input: { id: "t2", column: "z" } }]);
  expect(openOf()).toContain("1 marked done. 1 left as it is.");
  expect(rows()).toEqual([]);
  // Seen open here and done now: finished today, without a doubt.
  expect(root.querySelector("#wu-h-done")?.closest(".wu-part")?.textContent).toMatch(/Call Dana(?!in Done)/);
  await press("Undo");
  expect(b.rows[1]?.columnId).toBe("a");
  expect(rows()).toHaveLength(2);
});

it("on a team's board asks only for the person's own tasks, names the board and says that the team sees it", async () => {
  const b = boardHost(three().slice(0, 2), [], { project: "Launch" });
  project = "prj_1";
  const { Store: S } = await import("../src/store"), { App } = await import("../src/ui/App");
  const mem = new Map<string, unknown>([["dashboard.v1", { v: 1, items: [], customs: {}, edited: true, seeded: [] }], [SETUP_DISMISSED_KEY, true]]);
  const s = new S({ host: b.h, kv: { async get(k) { return structuredClone(mem.get(k) ?? null); }, async set(k, v) { mem.set(k, v); } }, saveDelayMs: 0, settings: ON, workspace: () => "acct/ws_1", contextKey: () => String(project), inOrg: () => true });
  store = s;
  await s.load();
  await act(async () => { render(<App store={s} />, root); });
  await settle();
  expect(b.h.reads.find((r) => r.action === "teamboard.tasks.list.v1")?.input).toEqual({ limit: 500, assignee: "me" });
  expect(openOf()).toContain("on Launch");
  expect(openOf()).toContain("Your team sees new due dates.");
  await press("Move 2 to tomorrow");
  expect(openOf()).toContain("2 moved to tomorrow.");
  // Another project's board: nothing of the first one is said or undone there, and it is all here again on the way back.
  project = "prj_2";
  await act(async () => { s.expireBoardScope(); });
  await settle();
  expect(openOf()).not.toContain("moved to tomorrow");
  expect(button("Undo")).toBeUndefined();
  project = "prj_1";
  await act(async () => { s.expireBoardScope(); });
  await settle();
  await press("Undo");
  expect(b.dues()).toEqual([D, "2026-01-12"]);
});

it("on a Friday the default is Monday, by name", async () => {
  vi.setSystemTime(at(17, 0, 16));
  const b = boardHost([{ id: "t1", title: "Send the invoice", due: "2026-01-16" }]);
  store = (await mountLab(root, { host: b.h, settings: ON })).store;
  await press("Move to Monday");
  expect(b.dues()).toEqual(["2026-01-19"]);
  expect(openOf()).toContain("1 moved to Monday.");
});

it("half of it failing: what was saved is said and can be undone, the rest stays listed with the reason", async () => {
  const b = boardHost(three().slice(0, 2));
  b.gate.fail = (_a, i) => (i.id === "t1" ? new DashError("worker_error", "Priority is required.") : undefined);
  store = (await mountLab(root, { host: b.h, settings: ON })).store;
  await press("Move 2 to tomorrow");
  expect(b.dues()).toEqual([D, "2026-01-15"]);
  expect(rows().map((r) => r[0])).toEqual(["Send the invoice"]);
  expect(openOf()).toContain("1 moved to tomorrow.");
  expect(openOf()).toContain("“Send the invoice”: Priority is required.");
  b.gate.fail = undefined;
  await press("Move to tomorrow");
  expect(openOf()).toContain("2 moved to tomorrow.");
});

it("a teammate's change while the card is open is kept, and Undo leaves alone what changed after the press", async () => {
  const b = boardHost(three().slice(0, 2));
  store = (await mountLab(root, { host: b.h, settings: ON })).store;
  Object.assign(b.rows[0] ?? {}, { due: "2026-02-01", updatedAt: 900 });
  await press("Move 2 to tomorrow");
  expect(b.dues()).toEqual(["2026-02-01", "2026-01-15"]);
  expect(openOf()).toContain("“Send the invoice” has a new due date by now, so it was left as it is.");
  Object.assign(b.rows[1] ?? {}, { updatedAt: 99_999 });
  await press("Undo");
  expect(b.dues()).toEqual(["2026-02-01", "2026-01-15"]);
  expect(openOf()).toContain("Nothing was put back.");
  expect(openOf()).toContain("“Call Dana” has changed since, so it was left as it is.");
  expect(button("Undo")).toBeUndefined();
});

it("when Mini asks first it says where, can be stopped, and a no leaves everything as it was", async () => {
  const b = boardHost(three().slice(0, 2));
  store = (await mountLab(root, { host: b.h, settings: ON })).store;
  b.gate.asks = "next";
  await press("Move 2 to tomorrow");
  expect(openOf()).toContain("Mini asks you first. Your answer goes in Requests.");
  await press("Open Requests");
  expect(b.h.opened.at(-1)).toMatchObject({ app: "core", view: "requests" });
  await act(async () => { (b.gate.asks as { no: () => void }).no(); });
  await settle();
  expect(openOf()).toContain("You did not allow it, so nothing was changed.");
  expect([b.dues(), b.presses.length]).toEqual([[D, "2026-01-12"], 1]);
  b.gate.asks = "next";
  await press("Move 2 to tomorrow");
  await press("Stop");
  expect(openOf()).toContain("Nothing was changed.");
  expect(b.dues()).toEqual([D, "2026-01-12"]);
  b.gate.asks = "next";
  await press("Move 2 to tomorrow");
  await act(async () => { (b.gate.asks as { yes: () => void }).yes(); });
  await settle();
  expect(b.dues()).toEqual(["2026-01-15", "2026-01-15"]);
});

it("a board that fails has nothing to settle and is never called empty; a slow app does not hold up the others", async () => {
  const b = boardHost(three());
  b.h.answers["teamboard.tasks.list.v1"] = new DashError("upstream_error", "The portal is offline.");
  store = (await mountLab(root, { host: b.h, settings: ON })).store;
  expect(rows()).toEqual([]);
  expect(card()?.textContent).toContain("Couldn't read Board: The portal is offline.");
  expect(card()?.textContent).not.toContain("Nothing was left open");
  render(null, root); store.dispose();
  const c = boardHost(three()), read = c.h.invokeRead;
  let late = (_: unknown) => {};
  c.h.invokeRead = (a, i) => (a === "focus.digest.list.v1" ? new Promise((ok) => { late = ok; }) : read(a, i));
  store = (await mountLab(root, { host: c.h, settings: ON })).store;
  expect(card()?.textContent).toContain("Reading your day…");
  await vi.waitFor(() => expect(card()?.textContent).toContain("Still waiting for Focus."), { timeout: 4000 });
  expect(rows()).toHaveLength(2);
  await act(async () => { late({ digests: [{ id: "f", title: "Launch plan", focusedMin: 50, completedAt: at(10).toISOString() }] }); });
  await settle();
  expect(card()?.textContent).toContain("Launch plan50 min");
  expect(card()?.textContent).not.toContain("Still waiting");
});

it("a long day shows eight and the count on the button is all of them", async () => {
  const b = boardHost(Array.from({ length: 24 }, (_, i) => ({ id: `t${i}`, title: `Task ${i}`, due: D })));
  store = (await mountLab(root, { host: b.h, settings: ON })).store;
  expect(rows()).toHaveLength(8);
  expect(button("Move 24 to tomorrow")).toBeDefined();
  await press("Show 16 more");
  expect(rows()).toHaveLength(24);
  await press("Move 24 to tomorrow");
  expect(new Set(b.dues())).toEqual(new Set(["2026-01-15"]));
});

it("Done for today with things unsettled only folds, and midnight takes the card away without a change", async () => {
  const b = boardHost(three());
  store = (await mountLab(root, { host: b.h, settings: ON })).store;
  await press("Done for today");
  expect(card()).toBeNull();
  await press("Open again");
  expect(rows()).toHaveLength(2);
  await tick(at(0, 1, 15));
  expect(card()).toBeNull();
  expect(root.querySelector('[data-testid="wrapup-carried"]')).toBeNull();
  expect(b.presses).toEqual([]);
});

it("the next morning one line says what came along, holds the suggestions, and goes when opened", async () => {
  vi.setSystemTime(at(8));
  cards.value = [{ id: "a", source: "app", kind: "add", app: "dev.mini.weather", appName: "Weather", widget: "now", widgetTitle: "Now", reason: "Handy", createdAt: 1 }];
  const b = boardHost([{ id: "t1", title: "Send the invoice", due: D }, { id: "t2", title: "Call Dana", due: D }, { id: "t3", title: "Done early", due: D, columnId: "z" }]);
  const m = await mountLab(root, { host: b.h, settings: ON, mem: new Map<string, unknown>([[CARRY_KEY, carriedOn("2026-01-13", "t1", "t2", "t3")], [WRAP_KEY, { from: 16, doneOn: "2026-01-13", notes: [{ day: "2026-01-13", text: "Start with the budget" }] }]]) });
  store = m.store;
  const line = () => root.querySelector('[data-testid="wrapup-carried"]');
  expect(root.querySelector(".wu-morning")?.textContent).toContain("For todayStart with the budget");
  expect(line()?.textContent).toBe("2 tasks carried from yesterdayOpen");
  expect(card()).toBeNull();
  expect(root.querySelector('[data-testid="suggested-shelf"]')).toBeNull();
  expect(b.h.reads.map((r) => r.action).filter((a) => a.startsWith("focus") || a.startsWith("notes"))).toEqual([]);
  await press("Open the 2 tasks carried from yesterday on your board");
  expect(b.h.opened.at(-1)).toEqual({ app: "dev.mini.teamboard", view: "main", params: { plan: "today" } });
  expect(line()).toBeNull();
  expect(root.querySelector('[data-testid="suggested-shelf"]')).not.toBeNull();
  await saved2(m.mem, (v) => expect(v).toMatchObject({ days: [{ closed: true }] }));
  expect(root.querySelector(".wu-morning")?.textContent).toContain("Start with the budget");
});

it("the morning line can be dismissed, goes when all is done, and waits behind the setup checklist", async () => {
  vi.setSystemTime(at(8));
  const line = () => root.querySelector('[data-testid="wrapup-carried"]'), mem = () => new Map<string, unknown>([[CARRY_KEY, carriedOn("2026-01-13", "t1")]]);
  const t = (columnId: string) => boardHost([{ id: "t1", title: "Send the invoice", due: D, columnId }]).h;
  store = (await mountLab(root, { host: t("a"), settings: ON, mem: mem() })).store;
  expect(line()?.textContent).toContain("1 task carried from yesterday");
  await press("Dismiss");
  expect(line()).toBeNull();
  render(null, root); store.dispose();
  store = (await mountLab(root, { host: t("z"), settings: ON, mem: mem() })).store;
  expect(line()).toBeNull();
  render(null, root); store.dispose();
  store = (await mountLab(root, { host: t("a"), settings: ON, mem: mem(), setup: true })).store;
  expect(line()).toBeNull();
});

it("two windows: what the other one settled and wrote shows here, and neither takes the other's away", async () => {
  const b = boardHost(three().slice(0, 2));
  const m = await mountLab(root, { host: b.h, settings: ON });
  store = m.store;
  Object.assign(b.rows[0] ?? {}, { due: "2026-01-15", updatedAt: 700 });
  m.mem.set(CARRY_KEY, { days: [{ day: D, moved: [{ id: "t1", title: "Send the invoice", kind: "due", was: D, to: "2026-01-15", stamp: 700 }], left: [] }] });
  m.mem.set(WRAP_KEY, { from: 16, doneOn: "", notes: [{ day: D, text: "Written there" }] });
  await act(async () => { for (const f of heard) { f(carriedKey()); f(carriedKey(WRAP_KEY)); } });
  await settle();
  expect(rows().map((r) => r[0])).toEqual(["Call Dana"]);
  expect(openOf()).toContain("1 moved to tomorrow.");
  expect(card()?.querySelector<HTMLInputElement>(".wu-line-for input")?.value).toBe("Written there");
  await press("Move to tomorrow");
  await saved2(m.mem, (v) => expect(v).toMatchObject({ days: [{ moved: [{ id: "t1" }, { id: "t2" }] }] }));
  await press("Undo");
  expect(b.dues()).toEqual([D, "2026-01-12"]);
});

it("switched off in the middle of it: the change under way is kept, and no other is made", async () => {
  const b = boardHost(three().slice(0, 2));
  const m = await mountLab(root, { host: b.h, settings: ON });
  store = m.store;
  b.gate.asks = "next";
  await press("Move 2 to tomorrow");
  await act(async () => { m.store.setMine({}); });
  expect(root.querySelector(".wu")).toBeNull();
  await act(async () => { (b.gate.asks as { yes: () => void }).yes(); });
  await settle();
  expect([b.dues(), b.presses.length]).toEqual([["2026-01-15", "2026-01-12"], 1]);
  await saved2(m.mem, (v) => expect(v).toMatchObject({ days: [{ moved: [{ id: "t1" }] }] }));
});

it("copies what got done", async () => {
  const write = vi.fn(async (_: string) => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: write } });
  store = (await mountLab(root, { host: host(), settings: ON })).store;
  await press("Copy what you finished today");
  expect(write.mock.calls[0]?.[0]).toBe("Finished today, Wednesday, January 14\n- Buy stamps (to-do in Home)\n\nFocus time\n- Launch plan (50 min)");
});

it("carries a task to the person's own next working day, when they set their hours in Schedule", async () => {
  const h = host();
  const asked: unknown[] = [];
  // Thursdays off, and Friday to Saturday: 2026-01-14 is a Wednesday.
  const list = Array.from({ length: 16 }, (_, i) => { const d = new Date(2026, 0, 14 + i, 12), day = `2026-01-${d.getDate()}`, off = [4, 5, 6].includes(d.getDay()); return { day, off, hours: off ? [] : [{ start: `${day}T09:00`, end: `${day}T17:00` }] }; });
  h.readHours = async (input) => { asked.push(input); return { own: true, days: list }; };
  store = (await mountLab(root, { host: h, settings: ON })).store;
  expect(asked).toEqual([{ from: "2026-01-14", to: "2026-01-29" }]);
  expect(button("Move to Sunday")).toBeTruthy();
  render(null, root); store.dispose();
  // The common hours, or a Schedule that fails: the weekend where the person is.
  for (const readHours of [async () => ({ own: false, days: list }), async () => null, async () => { throw new Error("no"); }]) {
    const next = host(); next.readHours = readHours;
    store = (await mountLab(root, { host: next, settings: ON })).store;
    expect(button("Move to tomorrow")).toBeTruthy();
    render(null, root); store.dispose();
  }
});
