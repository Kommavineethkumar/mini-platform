// @vitest-environment happy-dom
// To-dos from notes in Plan today, on the real board: offered under the tasks, picked and counted like one, ticked in the note
// itself with a way back, and never on a team's board, in the other apps' list, or asked for when Notes is not here.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./freshAsks";
import type { Ctx, Task } from "../src/core";
import { personalKey, type PersonalState } from "../src/personal";
import type { Kept } from "../src/todayPicks";
import worker from "../src/worker";
import type { WorkerCtx } from "@mini/sdk/worker";

const WS = "local:ws_p";
const h = vi.hoisted(() => ({
  kv: new Map<string, unknown>(), get: vi.fn(), set: vi.fn(), settings: {} as Record<string, unknown>, on: new Map<string, Set<(v: unknown) => void>>(),
  actions: [] as string[], cap: vi.fn(), call: vi.fn(), openView: vi.fn(), toast: vi.fn(), toastError: vi.fn(), intent: vi.fn(), request: vi.fn(), params: undefined as unknown, invoke: vi.fn(),
}));
vi.mock("@mini/sdk", async (original) => ({ ...(await original<object>()), mini: {
  invokeOrWait: (await import("./waits")).overInvoke(h.invoke),
  view: { id: "main", get params() { return h.params; } }, context: { workspace: "local:ws_p" }, get settings() { return h.settings; },
  kv: { get: h.get, set: h.set, delete: async (k: string) => { h.kv.delete(k); } }, ui: { toast: h.toast, toastError: h.toastError, openView: h.openView },
  cap: h.cap, call: h.call, invoke: h.invoke, intents: { send: h.intent }, portal: { request: h.request }, request: async () => ({ comments: [] }),
  on: (type: string, fn: (v: unknown) => void) => { const s = h.on.get(type) ?? new Set(); s.add(fn); h.on.set(type, s); return () => { s.delete(fn); }; },
  onActive: (fn: (v: boolean) => void) => { fn(true); return () => {}; }, activeInterval: () => () => {},
} }));
vi.mock("../src/live", async (original) => ({ ...(await original<object>()), useLiveSync: () => false }));
vi.mock("../src/sidebar", () => ({ syncSidebar: async () => {}, onSidebarActivate: () => () => {} }));

import { Board } from "../src/Board";
import { answer } from "./waits";

const NOW = new Date(2026, 11, 24, 14, 30).getTime(), DAY = "2026-12-24"; // a Thursday, half past two
const KEY = "teamboard.today.workspace";
const task = (id: string, o: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, order: 0, boardId: personalKey(WS), workspaceId: WS, projectId: null, column: "todo", notes: "", assignee: null, assigneeLabel: null,
  due: null, labels: [], fields: {}, createdBy: { id: "me", name: "You" }, via: null, createdAt: 1, updatedAt: 1, commentCount: 0, ...o,
});
const root = document.createElement("div");
document.body.append(root);
const save = (tasks: Task[]) => h.kv.set(personalKey(WS), { v: 1, seq: 50, createdAt: 1, tasks, comments: [] } satisfies PersonalState);
const kept = (key = KEY) => (h.kv.get(key) as Kept | undefined)?.days;
const picked = (day = DAY) => kept()?.[day]?.picks.map((p) => p.id);

const DATED = "notes.todos.dated.v1", TICKED = "notes.todos.ticked.v1", TICK = "notes.todo.set.v1";
interface Line { noteId: string; line: number; words: string; text: string; due: string; ticked: boolean; locked?: true }
/** Notes as Board sees it: its lines, asked and ticked by its own actions. */
let lines: Line[] = [];
const CHANGED = "That to-do changed in its note since, so the note was left as it is. Open the note to tick it there.";
function notes(): void {
  lines = [{ noteId: "n1", line: 2, words: "Call the bank by Dec 24", text: "Call the bank", due: DAY, ticked: false }, { noteId: "n2", line: 4, words: "Pay the deposit 2026-12-22", text: "Pay the deposit", due: "2026-12-22", ticked: false }];
  h.actions = [DATED, TICKED, TICK];
  h.call.mockImplementation(async (id: string) => {
    if (id === DATED) return { todos: lines.filter((l) => !l.ticked).sort((a, b) => a.due.localeCompare(b.due)).map((l) => ({ id: `${l.noteId}:${l.line}`, noteId: l.noteId, note: l.noteId === "n1" ? "Home" : "Trip to the coast", text: l.text, due: l.due, open: `${l.line}:${l.words}`, ...(l.locked ? { locked: true } : {}) })), more: false };
    if (id === TICKED) return { todos: lines.filter((l) => l.ticked).map((l) => ({ noteId: l.noteId, text: l.text })), more: false };
    return { events: [], now: "", truncated: false };
  });
  h.invoke.mockImplementation(async (id: string, input: { id: string; text: string; done: boolean }) => {
    if (id === "schedule.about.list.v1") return { status: "ok", output: { events: [] } };
    const l = id === TICK ? lines.find((x) => x.noteId === input.id && x.words === input.text && x.ticked !== input.done) : undefined;
    if (!l) throw new Error(CHANGED);
    l.ticked = input.done;
    return { status: "ok", output: { note: {} } };
  });
}
const back = async () => { await act(async () => { for (const fn of h.on.get("visibility") ?? []) fn(true); }); await settle(); };
const line = () => root.querySelector<HTMLElement>(".pt-line")?.textContent;
const box = (title: string) => named(`${title}, done`);
const saidLines = () => [...(plan()?.querySelectorAll(".pt-said") ?? [])].map((x) => x.textContent);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  h.settings = { labsPlanToday: true }; h.kv.clear(); h.actions = []; h.params = undefined;
  h.get.mockImplementation(async (k: string) => (h.kv.has(k) ? structuredClone(h.kv.get(k)) : undefined));
  h.set.mockImplementation(async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); });
  h.cap.mockImplementation(async (cap: string, op: string) => { if (cap === "actions.invoke" && op === "list") return { actions: h.actions.map((id) => ({ id })) }; throw new Error("compareExchange is not supported"); });
  h.call.mockImplementation(async () => ({ events: [], now: "", truncated: false }));
  h.intent.mockImplementation(async () => ({ ok: true, handler: "dev.mini.focus", output: { session: { status: "active" } } }));
  save([task("now", { due: DAY })]);
  notes();
});
afterEach(async () => { await act(() => render(null, root)); for (const m of [h.get, h.set, h.cap, h.call, h.openView, h.toast, h.toastError, h.intent, h.request, h.invoke]) m.mockReset(); h.on.clear(); vi.useRealTimers(); });

const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (ctx: Ctx = { workspace: WS }) => { await act(async () => render(<Board ctx={ctx} />, root)); await vi.waitFor(() => expect(root.querySelector("[data-task], .tb-empty")).toBeTruthy()); await settle(); };
const press = async (el: Element | null | undefined) => { if (!(el instanceof HTMLElement)) throw new Error("nothing to press"); await act(async () => { el.focus(); el.click(); }); await settle(); };
const key = async (k: string, target: EventTarget = document.activeElement ?? document.body, init: KeyboardEventInit = {}) => { await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); }); await settle(); };
const plan = () => root.querySelector<HTMLElement>('[role="dialog"][aria-label="Plan today"]');
const open = async () => { await key("t", document.body); await vi.waitFor(() => expect(plan()).toBeTruthy(), { timeout: 4000 }); await settle(); };
const named = (name: string | RegExp) => [...document.querySelectorAll<HTMLElement>("button, select")].find((b) => { const n = b.getAttribute("aria-label") ?? b.textContent?.trim() ?? ""; return typeof name === "string" ? n === name : name.test(n); });
const group = (title: string) => [...(plan()?.querySelectorAll<HTMLElement>(".pt-group") ?? [])].find((g) => g.getAttribute("aria-label") === title);
const titles = (el: Element | null | undefined) => [...(el?.querySelectorAll(".pt-t") ?? [])].map((x) => x.textContent);
const sentence = () => plan()?.querySelector(".pt-fit")?.textContent;

describe("to-dos from notes in Plan today", () => {
  it("stand under the tasks, and one that is picked counts like a task and says where it is from", async () => {
    await mount();
    expect(h.call).not.toHaveBeenCalled(); // nothing is asked while Plan today is closed and holds none
    await open();
    expect(h.call).toHaveBeenCalledWith(DATED, { today: DAY, from: "2025-12-23", to: DAY });
    expect([...(plan()?.querySelectorAll(".pt-choose h3") ?? [])].map((x) => x.textContent)).toEqual(["Due today 1", "From your notes 2"]);
    expect([...(group("From your notes")?.querySelectorAll(".pt-m") ?? [])].map((x) => x.textContent)).toEqual(["Was due Tuesday · Trip to the coast", "Due today · Home"]);
    expect(named("Move the date of Pay the deposit")).toBeUndefined();
    await press(named("Add Task now to Today")); await press(named("Add Call the bank to Today"));
    expect(sentence()).toBe("2 tasks, 1 hr.");
    expect(titles(plan()?.querySelector(".pt-picks"))).toEqual(["Task now", "Call the bank"]);
    expect(plan()?.querySelectorAll(".pt-pick .pt-m")[1]?.textContent).toBe("Due today · Notes");
    expect(titles(group("From your notes"))).toEqual(["Pay the deposit"]);
    expect(kept()?.[DAY]?.picks[1]).toMatchObject({ minutes: 30, todo: { noteId: "n1", at: "2:Call the bank by Dec 24", title: "Call the bank", due: DAY } });
    expect((h.kv.get(personalKey(WS)) as PersonalState).tasks).toHaveLength(1); // it is no task of the board
    await press([...(plan()?.querySelectorAll(".pt-pick .pt-title") ?? [])][1]);
    expect(h.openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n1", todo: "2:Call the bank by Dec 24" } });
    await press(named("More for Call the bank"));
    expect([...document.querySelectorAll('[role="menuitem"]')].map((x) => x.textContent)).toEqual(["Open note", "Move upAlt+↑", "Remove from Today"]);
    await key("Escape"); await key("Escape");
    expect(line()).toBe("Today: 0 of 2 done·Next: Task now");
  });

  it("ticks the line in the note, and Undo opens it again", async () => {
    await mount(); await open(); await press(named("Add Call the bank to Today"));
    await press(box("Call the bank"));
    expect(h.invoke).toHaveBeenCalledWith(TICK, { id: "n1", line: 2, text: "Call the bank by Dec 24", done: true, expectedWorkspace: WS });
    expect([lines[0]?.ticked, box("Call the bank")?.getAttribute("aria-checked"), saidLines()]).toEqual([true, "true", ["Ticked “Call the bank” in its note.Undo"]]);
    expect(sentence()).toBe("The task you picked is done.");
    await back();
    expect(box("Call the bank")?.getAttribute("aria-checked")).toBe("true");
    await press(named("Undo"));
    expect([lines[0]?.ticked, box("Call the bank")?.getAttribute("aria-checked"), saidLines()]).toEqual([false, "false", []]);
    expect(sentence()).toBe("1 task, 30 min.");
  });

  it("says when the line has changed since, ticks nothing, and lets the person open the note or take it off", async () => {
    await mount(); await open(); await press(named("Add Call the bank to Today"));
    if (lines[0]) lines[0].words = "Call the bank by Dec 24, ask for Asha";
    await press(box("Call the bank"));
    expect(lines[0]?.ticked).toBe(false);
    expect(saidLines()).toEqual(["“Call the bank” is not open in its note any more. The line was changed, moved or ticked there.RemoveOpen note"]);
    expect([titles(plan()?.querySelector(".pt-picks")), sentence()]).toEqual([[], ""]);
    expect(titles(group("From your notes"))).toEqual(["Pay the deposit", "Call the bank"]); // the line as it reads now can be picked
    await press(named("Remove Call the bank from Today"));
    expect([saidLines(), picked()]).toEqual([[], []]);
  });

  it("says why under the row when Notes refuses, and leaves it open", async () => {
    await mount(); await open(); await press(named("Add Call the bank to Today"));
    h.invoke.mockResolvedValueOnce({ status: "pending", request: "r" });
    await press(box("Call the bank"));
    const why = () => [plan()?.querySelector(".pt-why")?.textContent, box("Call the bank")?.getAttribute("aria-checked")];
    expect(why()).toEqual(["Waiting for your answer in Requests. The note has not changed yet.", "false"]);
    await act(async () => { answer("denied"); }); await settle();
    expect([why(), lines[0]?.ticked]).toEqual([["It was not ticked. You did not allow it.", "false"], false]);
    h.invoke.mockResolvedValueOnce({ status: "pending", request: "r" });
    await press(box("Call the bank"));
    await act(async () => { answer("allowed"); }); await settle();
    expect([why(), lines[0]?.ticked]).toEqual([[undefined, "true"], true]);
  });

  it("has no tick box for one in a locked note, and its press says where to tick it and opens it there", async () => {
    if (lines[0]) lines[0].locked = true;
    await mount(); await open(); await press(named("Add Call the bank to Today"));
    expect(box("Call the bank")).toBeUndefined();
    const row = plan()?.querySelector<HTMLElement>(".pt-pick .pt-title");
    expect(row?.title).toBe("This note is locked for other apps. Tick it in Notes.");
    await press(row);
    expect(h.openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n1", todo: "2:Call the bank by Dec 24" } });
  });

  it("does not pass on what Notes says to agents about a locked note", async () => {
    await mount(); await open(); await press(named("Add Call the bank to Today"));
    h.invoke.mockResolvedValueOnce({ status: "denied", error: { code: "forbidden", message: "The person marked this note so that agents can only read it. Leave it as it is; to write something down, make a new note." } });
    await press(box("Call the bank"));
    expect(plan()?.querySelector(".pt-why")?.textContent).toBe("This note is locked for other apps. Tick it in Notes.");
  });

  it("shows one that was ticked in Notes as done, on the board's line too", async () => {
    await mount(); await open(); await press(named("Add Call the bank to Today")); await key("Escape");
    if (lines[0]) lines[0].ticked = true;
    await back();
    expect(line()).toBe("Today: 1 of 1 done");
  });

  it("offers one that was left yesterday with the tasks", async () => {
    await mount(); await open(); await press(named("Add Call the bank to Today")); await press(named("Add Task now to Today"));
    const k = h.kv.get(KEY) as Kept;
    await key("Escape"); await act(() => render(null, root));
    h.kv.set(KEY, { v: 1, days: { "2026-12-23": k.days[DAY] } });
    await mount(); await open();
    expect(titles(group("Not finished yesterday"))).toEqual(["Call the bank", "Task now"]);
    expect(titles(group("From your notes"))).toEqual(["Pay the deposit"]);
    await press(named("Bring all 2 along"));
    expect(titles(plan()?.querySelector(".pt-picks"))).toEqual(["Call the bank", "Task now"]);
  });

  it("puts only the board's tasks in the schedule, and says so first", async () => {
    await mount();
    h.actions = [...h.actions, "schedule.events.list.v1", "schedule.time.open.v1", "schedule.event.create.v1", "schedule.event.undo.v1", "schedule.about.list.v1"];
    await open(); await press(named("Add Call the bank to Today")); await press(named("Add Task now to Today"));
    expect(plan()?.querySelector(".pt-foot")?.textContent).toBe("Put it in my scheduleTo-dos from your notes are not put in the schedule from here.");
    const asked = h.invoke.mock.calls.filter(([id]) => id === "schedule.about.list.v1");
    expect(asked.at(-1)?.[1]).toEqual({ app: "dev.mini.teamboard", tasks: ["now"], todos: [{ id: picked()?.[0], noteId: "n1", text: "Call the bank" }] });
  });

  it("counts one that has a time in the schedule once", async () => {
    await mount();
    h.actions = [...h.actions, "schedule.events.list.v1", "schedule.time.open.v1", "schedule.event.create.v1", "schedule.event.undo.v1", "schedule.about.list.v1"];
    const call = h.call.getMockImplementation(), at = { start: `${DAY}T15:00`, end: `${DAY}T18:00` };
    h.call.mockImplementation(async (id: string, input: unknown) => (id === "schedule.events.list.v1" ? { events: [{ title: "A private event", ...at }], now: "", truncated: false } : call?.(id, input)));
    h.invoke.mockImplementation(async (_id: string, input: { todos?: { id: string; text: string }[] }) => ({ status: "ok", output: { events: (input.todos ?? []).map((t) => ({ task: t.id, eventId: "e1", ...at })) } }));
    await open(); await press(named("Add Call the bank to Today"));
    expect(sentence()).toBe("1 task, 30 min. You have 3 hr 30 min free before 6 PM.");
    expect(plan()?.querySelector(".pt-pick .pt-m")?.textContent).toBe("Next · Planned 3:00 PM · Due today · Notes");
  });

  it("starts Focus for one without a link to a task that is not there", async () => {
    h.actions = [...h.actions, "focus.session.start.v1"];
    await mount(); await open(); await press(named("Add Call the bank to Today")); await press(named("Start focus"));
    expect(h.intent).toHaveBeenCalledWith({ intent: "focus.start", data: { title: "Call the bank", minutes: 30 } });
  });

  it("is kept out of the list other apps read", async () => {
    await mount(); await open(); await press(named("Add Call the bank to Today")); await press(named("Add Task now to Today"));
    const ctx = { actor: { kind: "user" }, context: { workspace: WS }, settings: h.settings, log: () => {}, cap: async (_c: string, op: string, a: { key: string }) => (op === "get" ? { value: structuredClone(h.kv.get(a.key)) } : {}) } as unknown as WorkerCtx;
    expect((await worker["teamboard.today.list.v1"]({}, ctx)).tasks.map((t) => t.id)).toEqual(["now"]);
  });

  it("says nothing without Notes, or when Notes gives no answer", async () => {
    h.actions = [];
    await mount(); await open();
    expect([group("From your notes"), h.call.mock.calls.length]).toEqual([undefined, 0]);
    await key("Escape"); await act(() => render(null, root));
    h.actions = [DATED]; h.call.mockImplementation(async () => { throw new Error("no"); });
    await mount(); await open();
    expect([group("From your notes"), plan()?.textContent?.includes("Notes")]).toEqual([undefined, false]);
  });

  it("is not on a team's board, and Notes is not asked there", async () => {
    const mine = task("t1", { boardId: "b1", workspaceId: "ws_1", projectId: "prj_1", assignee: "user:ana" as Task["assignee"], assigneeLabel: "Ana", due: DAY });
    h.request.mockImplementation(async (_a: string, _m: string, path: string) => path.endsWith("/board") ? {
      board: { id: "b1", orgId: "org_1", workspaceId: "ws_1", projectId: "prj_1", workspace: { id: "ws_1", name: "Team" }, project: { id: "prj_1", name: "Launch" }, onboarded: true, columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }], fields: [] },
      tasks: [mine], people: [{ id: "ana", name: "Ana", email: "", role: "member" }], can: { write: true, columns: false },
    } : path.includes("/milestones") ? { milestones: [] } : { user: { id: "ana", name: "Ana" } });
    await mount({ account: "acct", org: "acct/org_1", workspace: "acct/ws_1", project: "acct/prj_1" }); await open();
    expect([titles(group("Due today")), group("From your notes")]).toEqual([["Task t1"], undefined]);
    expect(h.call.mock.calls.some(([id]) => id === DATED)).toBe(false);
  });
});
