// @vitest-environment happy-dom
// "Plan time" on a shape (PlanTime.tsx): the whole Canvas over one team room, with Schedule played by a few lines that answer like the
// real one. What Schedule itself does with these asks is in apps/schedule/test/about*.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { CollabRole } from "@mini/types";

type Ev = { task: string; eventId: string; start: string; end: string };
type TeamEv = { back: { view: string; params: Record<string, string> }; eventId: string; day: string; start: string; end: string; past?: true };
type Asked = { app: string; tasks: string[]; id: string; version: number; minutes: number; date: string; time: string; about: { app: string; task: string; title: string }; title: string };
const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, settings: {} as Record<string, unknown>, params: {} as unknown, on: {} as Record<string, ((v: unknown) => void)[]>, active: new Set<(on: boolean) => void>(),
  openView: vi.fn(), toast: vi.fn(), cap: vi.fn(), invoke: vi.fn(), kv: new Map<string, unknown>(), context: { workspace: "ws_1", account: "acc_1", org: "org_1" } as Record<string, string>,
}));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return mocks.context; }, get settings() { return mocks.settings; },
      view: { get params() { return mocks.params; } }, handle, duplicate: real.makeDuplicate(handle),
      on: (name: string, fn: (v: unknown) => void) => { mocks.on[name] = [...(mocks.on[name] ?? []), fn]; return () => { mocks.on[name] = (mocks.on[name] ?? []).filter((f) => f !== fn); }; },
      kv: { get: async (k: string) => structuredClone(mocks.kv.get(k)), set: async (k: string, v: unknown) => { mocks.kv.set(k, structuredClone(v)); }, compareExchange: async () => true },
      ui: { setTitle: () => {}, toast: mocks.toast, openView: mocks.openView }, activeInterval: () => () => {}, visible: true,
      onActive: (cb: (on: boolean) => void) => { mocks.active.add(cb); cb(true); return () => { mocks.active.delete(cb); }; },
      cap: mocks.cap, invoke: mocks.invoke, invokeOrWait: (await import("./waits")).overInvoke(mocks.invoke), call: async () => { throw new Error("no Board here"); },
    },
  };
});
import { App } from "../src/App";
import { answer as answer0, waiting } from "./waits";
import { PLANS_KEY, PLAN_LENGTH_KEY } from "../src/plannedTimes";
import { LINK_ELSEWHERE, LINK_GONE } from "../src/links";
import { menuRows, rowLabel } from "./fixtures/boardMenus";
import { fakeCollab, relay, teamScope } from "./teamNet";

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
globalThis.ResizeObserver = class { constructor(private cb: () => void) {} observe() { this.cb(); } disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const OPEN = "schedule.time.open.v1", ADD = "schedule.event.create.v1", UNDO = "schedule.event.undo.v1", LIST = "schedule.about.list.v1", FROM = "schedule.from.list.v1";
const TASK = "go=s:1&ws=ws_1";
let events: Ev[], team: TeamEv[], installed: string[], answer: Record<string, unknown>, hold: Promise<void> | undefined, net: ReturnType<typeof relay>;
const pad = (n: number) => String(n).padStart(2, "0");
/** A time `days` from now, as Schedule writes it. */
const stamp = (days: number, hour: number) => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(hour)}:00`; };
const asked = (action: string) => mocks.invoke.mock.calls.filter(([a]) => a === action).map(([, input]) => input as Asked);

const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const eventually = async (check: () => void) => { for (let i = 0; ; i++) { try { check(); return; } catch (e) { if (i > 60) throw e; } await tick(25); } };
const sticky = (x: number, text: string) => ({ kind: "sticky", parent: { id: "root", pos: "V" }, x, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", text });
const el = document.createElement("div");
document.body.append(el);
async function open(role: CollabRole = "member") {
  mocks.collab = fakeCollab(teamScope(role, { id: "usr_asha", name: "Asha" }), net).collab;
  await act(async () => { render(<App />, el); });
  await tick(120);
}
const marks = () => [...el.querySelectorAll<HTMLButtonElement>(".plan-mark")];
const words = () => marks().map((m) => m.textContent);
/** The shape menu's rows; the ones behind "More…" too when asked. The view starts at world (-40, -40). */
async function menu(x: number, all = true) {
  await act(async () => { (el.querySelector("canvas") as HTMLCanvasElement).dispatchEvent(new MouseEvent("contextmenu", { clientX: x + 40, clientY: 90, bubbles: true, cancelable: true })); });
  await tick();
  if (all) { await act(async () => { menuRows("Selected shapes").find((b) => rowLabel(b) === "More…")?.click(); }); await tick(); }
  return menuRows("Selected shapes").map(rowLabel);
}
const click = async (b: HTMLElement | undefined, what: string) => { if (!b) throw new Error(`no ${what}`); await act(async () => { b.click(); }); await tick(); };
const pick = (label: string) => click(menuRows("Selected shapes").find((b) => rowLabel(b) === label), label);
const panel = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Plan time for this sticky note"]');
const inPanel = (name: string) => click([...(panel()?.querySelectorAll<HTMLElement>("button, [role=radio]") ?? [])].find((b) => b.textContent?.trim().startsWith(name)), name);
const notice = () => el.querySelector<HTMLElement>(".toast-wrap:not([inert])");
const back = async () => { await tick(1010); await act(async () => { window.dispatchEvent(new Event("focus")); }); await tick(60); };
const plan = async () => { await menu(50); await pick("Plan time…"); await eventually(() => expect(panel()?.textContent).toContain("Tomorrow 9:00 – 10:00 AM")); await inPanel("Tomorrow 9:00"); await eventually(() => expect(notice()?.textContent).toContain("Set aside tomorrow")); };

beforeEach(() => {
  net = relay(); events = []; team = []; installed = [OPEN, ADD, UNDO, LIST]; answer = {}; hold = undefined;
  net.entries.set("s:1", { value: sticky(0, "Launch ideas\nAsk Ben about the venue"), seq: 1, by: "usr_ben" });
  net.entries.set("s:2", { value: sticky(200, ""), seq: 2, by: "usr_ben" });
  mocks.kv.clear(); mocks.on = {}; mocks.active.clear(); mocks.params = {}; mocks.settings = { labsBoardTime: true };
  mocks.openView.mockReset(); mocks.toast.mockReset();
  mocks.cap.mockReset().mockImplementation(async (_c: string, op: string) => (op === "list" ? { actions: installed.map((id) => ({ id })) } : {}));
  mocks.invoke.mockReset().mockImplementation(async (action: string, input: Asked) => {
    if (action === ADD) await hold;
    if (action in answer) return answer[action];
    if (action === OPEN) return { status: "ok", output: { times: [{ start: stamp(1, 9), end: stamp(1, 9 + input.minutes / 60) }, { start: stamp(2, 13), end: stamp(2, 13 + input.minutes / 60) }] } };
    if (action === LIST) return { status: "ok", output: { events: events.filter((e) => input.tasks.includes(e.task)) } };
    if (action === FROM) return { status: "ok", output: { events: team } };
    if (action === ADD) { events.push({ task: input.about.task, eventId: "e1", start: `${input.date}T${input.time}`, end: `${input.date}T${pad(Number(input.time.slice(0, 2)) + input.minutes / 60)}:00` }); return { status: "ok", output: { created: true, id: "e1", version: 7 } }; }
    if (action === UNDO) { events = events.filter((e) => e.eventId !== input.id); return { status: "ok", output: { removed: true } }; }
    throw new Error(`unexpected ${action}`);
  });
});
afterEach(async () => { await act(async () => { render(null, el); }); });

it("sets a time aside with one press, shows it under the shape, and writes nothing on the board", async () => {
  const before = structuredClone(net.entries.get("s:1")?.value);
  await open();
  expect(asked(LIST)).toEqual([]); // nothing was planned here, so nothing is asked
  const first = await menu(50, false);
  expect(first.length).toBeLessThanOrEqual(10);
  expect(first).not.toContain("Plan time…");
  await menu(50);
  await pick("Plan time…");
  await eventually(() => expect(panel()?.textContent).toContain("Tomorrow 9:00 – 10:00 AM"));
  expect(panel()?.textContent).toContain("It goes on your Schedule. Only you see it.");
  await inPanel("2 hours");
  await eventually(() => expect(panel()?.textContent).toContain("Tomorrow 9:00 – 11:00 AM"));
  expect(mocks.kv.get(PLAN_LENGTH_KEY)).toBe("120");
  await inPanel("Tomorrow 9:00");
  await eventually(() => expect(words()).toEqual(["Tomorrow 9:00 AM"]));
  expect(panel()).toBeNull();
  // The first line, the time and which shape: nothing else of the note, the board or its people.
  expect(asked(ADD)).toEqual([{ title: "Launch ideas", date: stamp(1, 9).slice(0, 10), time: "09:00", minutes: 120, about: { app: "dev.mini.canvas", task: TASK, title: "Launch ideas" } }]);
  expect(marks()[0]?.getAttribute("aria-label")).toBe("Time for “Launch ideas”: Tomorrow 9:00 – 11:00 AM. Only you see this. Open it in Schedule");
  expect(net.entries.get("s:1")?.value).toEqual(before);
  expect(net.log.filter((op) => op.op !== "arr")).toEqual([]);
  expect(JSON.stringify([...net.log, ...net.room("canvas-tasks").log])).not.toMatch(/09:00|e1/);
  // What is kept is which shape, and never when.
  expect(mocks.kv.get(PLANS_KEY)).toEqual({ v: 1, rows: [{ task: TASK, at: expect.any(Number) }] });
  await click(marks()[0], "the mark");
  expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.schedule", view: "main", params: { day: stamp(1, 9).slice(0, 10), at: expect.any(Number) } });
  expect(await menu(50)).toContain("Plan more time…");
}, 20_000);

it("takes it back with Undo, and says what happened", async () => {
  await open();
  await plan();
  expect(notice()?.textContent).toContain("Only you see it.");
  await click([...(notice()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Undo"), "Undo");
  await eventually(() => expect(marks()).toEqual([]));
  expect(asked(UNDO)).toEqual([{ id: "e1", version: 7 }]);
  expect(mocks.toast).toHaveBeenCalledWith("Taken off your Schedule.");
  // One that was changed in Schedule since stays, in Schedule's own words.
  await plan();
  answer[UNDO] = { status: "ok", output: { removed: false, message: "That event changed after it was added, so it was left on your schedule." } };
  await click([...(notice()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Undo"), "Undo");
  await eventually(() => expect(notice()?.textContent).toContain("it was left on your schedule"));
  expect(words()).toEqual(["Tomorrow 9:00 AM"]);
}, 20_000);

it("follows the event: moved, deleted, back again, always as Schedule last said", async () => {
  mocks.kv.set(PLANS_KEY, { v: 1, rows: [{ task: "go=s:9&ws=ws_2", at: 5 }, { task: TASK, at: Date.now() }] });
  events = [{ task: TASK, eventId: "e1", start: stamp(1, 9), end: stamp(1, 10) }, { task: TASK, eventId: "e2", start: stamp(3, 9), end: stamp(3, 10) }];
  await open();
  await eventually(() => expect(words()).toEqual(["Tomorrow 9:00 AM and 1 more"]));
  expect(asked(LIST)).toEqual([{ app: "dev.mini.canvas", tasks: [TASK] }]); // not the shape of another workspace
  events = [{ task: TASK, eventId: "e1", start: stamp(1, 15), end: stamp(1, 16) }];
  await back();
  expect(words()).toEqual(["Tomorrow 3:00 PM"]);
  const [gone] = events.splice(0);
  await back();
  expect(words()).toEqual([]);
  events = [gone as Ev];
  await back();
  expect(words()).toEqual(["Tomorrow 3:00 PM"]);
  // A Schedule that stops answering leaves no time on show that may be wrong.
  answer[LIST] = { status: "error" };
  await back();
  expect(words()).toEqual([]);
  expect((mocks.kv.get(PLANS_KEY) as { rows: unknown[] }).rows).toHaveLength(2);
}, 20_000);

it("opens Schedule's own form, and shows the time once it was saved there", async () => {
  await open();
  await menu(50);
  await pick("Plan time…");
  await eventually(() => expect(panel()?.textContent).toContain("Tomorrow"));
  await inPanel("Pick a time in Schedule");
  expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.schedule", view: "main", params: { planFor: { app: "dev.mini.canvas", task: TASK, title: "Launch ideas", minutes: 60, start: stamp(1, 9) }, at: expect.any(Number) } });
  expect(asked(ADD)).toEqual([]);
  events = [{ task: TASK, eventId: "e5", start: stamp(1, 11), end: stamp(1, 12) }];
  await back();
  expect(words()).toEqual(["Tomorrow 11:00 AM"]);
}, 20_000);

it("works for someone who may only view the board, and not for an empty shape", async () => {
  await open("viewer");
  expect(await menu(50, false)).toContain("Plan time…");
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await tick();
  expect(await menu(250)).not.toContain("Plan time…");
}, 20_000);

it("shows and asks nothing with the switch off, and offers nothing without a Schedule that can do all of it", async () => {
  mocks.kv.set(PLANS_KEY, { v: 1, rows: [{ task: TASK, at: Date.now() }] });
  events = [{ task: TASK, eventId: "e1", start: stamp(1, 9), end: stamp(1, 10) }];
  mocks.settings = {};
  await open();
  expect(await menu(50)).not.toContain("Plan time…");
  await back();
  expect(mocks.invoke).not.toHaveBeenCalled();
  expect(marks()).toEqual([]);
  // Turned on while the board is open, and off again.
  await act(async () => { for (const f of mocks.on.settings ?? []) f({ labsBoardTime: true }); });
  await eventually(() => expect(words()).toEqual(["Tomorrow 9:00 AM"]));
  await act(async () => { for (const f of mocks.on.settings ?? []) f({}); });
  expect(marks()).toEqual([]);
  await act(async () => { render(null, el); });
  mocks.settings = { labsBoardTime: true }; installed = [ADD]; mocks.invoke.mockClear();
  await open();
  expect(await menu(50)).not.toContain("Plan time…");
  expect(mocks.invoke).not.toHaveBeenCalled();
}, 20_000);

it("says plainly when nothing was added, and when it waits for an approval", async () => {
  await open();
  const press = async () => { await menu(50); await pick("Plan time…"); await eventually(() => expect(panel()?.textContent).toContain("Tomorrow 9:00")); await inPanel("Tomorrow 9:00"); };
  answer[ADD] = { status: "error", error: { code: "timeout", message: "ECONN 500" } };
  await press();
  await eventually(() => expect(notice()?.textContent).toContain("That time was not added. Try again."));
  expect(el.textContent).not.toContain("ECONN");
  answer[ADD] = { status: "pending" };
  await press();
  await eventually(() => expect(notice()?.textContent).toContain("It waits for your approval in Mini."));
  answer0("denied");
  await eventually(() => expect(el.textContent).toContain("That time was not added. You did not allow it."));
  await press();
  await eventually(() => expect(waiting()).toBe(1));
  delete answer[ADD];
  const before = asked(ADD).length;
  answer0("allowed");
  await eventually(() => expect(notice()?.textContent).toContain("Set aside tomorrow"));
  expect(asked(ADD)).toHaveLength(before + 1);
  answer[OPEN] = { status: "error" };
  await menu(50); await pick("Plan more time…");
  await eventually(() => expect(panel()?.textContent).toContain("Schedule did not answer."));
}, 20_000);

it("drops an answer that comes after the workspace was left", async () => {
  await open();
  let go = () => {};
  hold = new Promise((r) => { go = r; });
  await menu(50); await pick("Plan time…");
  await eventually(() => expect(panel()?.textContent).toContain("Tomorrow 9:00"));
  await inPanel("Tomorrow 9:00");
  const was = mocks.context;
  mocks.context = { ...was, workspace: "ws_2" };
  await act(async () => { go(); });
  await tick(80);
  expect(marks()).toEqual([]);
  expect(notice()?.textContent ?? "").not.toContain("Set aside");
  mocks.context = was;
}, 20_000);

it("follows the way back from Schedule as it follows any link", async () => {
  mocks.params = { task: TASK };
  await open();
  await eventually(() => expect(el.querySelector(".source-way, .sel-float, .colour-bar, .canvas-droplet")).not.toBeNull());
  const send = (task: string) => act(async () => { for (const f of mocks.on.command ?? []) f({ name: "view.params", args: { task } }); });
  await send("go=s:77&ws=ws_1");
  await eventually(() => expect(notice()?.textContent).toContain(LINK_GONE));
  await send("go=s:1&ws=ws_2");
  await eventually(() => expect(notice()?.textContent).toContain(LINK_ELSEWHERE));
}, 20_000);

// ---- an event for everyone
const teamEv = (days: number, hour: number, o: Partial<TeamEv> = {}): TeamEv => ({ back: { view: "main", params: { go: "s:1", ws: "ws_1" } }, eventId: "t1", day: stamp(days, hour).slice(0, 10), start: stamp(days, hour), end: stamp(days, hour + 1), ...o });
const openPlan = async (x = 50, row = "Plan time…") => { await menu(x); await pick(row); await eventually(() => expect(panel()?.textContent).toContain("Tomorrow 9:00")); };
const MAKE = "Make an event for everyone…", OPEN_IT = "Open its event in Schedule";

it("opens Schedule's form for an event for everyone, filled in from the note, and saves nothing", async () => {
  installed.push(FROM);
  const before = structuredClone(net.entries.get("s:1")?.value);
  await open();
  await openPlan();
  const rows = [...(panel()?.querySelectorAll("button.mi") ?? [])].map((b) => b.textContent);
  expect(rows.slice(-2)).toEqual(["Pick a time in Schedule", MAKE]);
  await inPanel("2 hours");
  await eventually(() => expect(panel()?.textContent).toContain("Tomorrow 9:00 – 11:00 AM"));
  await inPanel(MAKE);
  const at = (hour: number) => { const d = new Date(); d.setDate(d.getDate() + 1); return d.setHours(hour, 0, 0, 0); };
  expect(mocks.openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.schedule", view: "main", params: {
    intent: "create.event", from: "dev.mini.canvas", at: expect.any(Number),
    data: { title: "Launch ideas", notes: "Ask Ben about the venue", start: at(9), end: at(11), everyone: true, back: { view: "main", params: { go: "s:1", ws: "ws_1" } } },
  } });
  expect(asked(ADD)).toEqual([]);
  expect(net.entries.get("s:1")?.value).toEqual(before);
  expect(panel()).toBeNull();
}, 20_000);

it("shows everyone when the event is, a viewer too, follows it, and opens it", async () => {
  installed.push(FROM);
  team = [teamEv(1, 15), teamEv(2, 9, { eventId: "other", back: { view: "main", params: { go: "s:1", ws: "ws_2" } } }), teamEv(2, 9, { eventId: "gone", back: { view: "main", params: { go: "s:77", ws: "ws_1" } } })];
  await open("viewer");
  await eventually(() => expect(words()).toEqual(["Tomorrow 3:00 PM"]));
  expect(asked(FROM)).toEqual([{}]);
  expect(marks()[0]?.classList.contains("team-mark")).toBe(true);
  expect(marks()[0]?.getAttribute("aria-label")).toBe("Event for everyone from “Launch ideas”: Tomorrow 3:00 – 4:00 PM. Open it in Schedule");
  await click(marks()[0], "the mark");
  expect(mocks.openView).toHaveBeenLastCalledWith({ app: "dev.mini.schedule", view: "main", params: { eventId: "t1", day: stamp(1, 15).slice(0, 10) } });
  await openPlan();
  expect(panel()?.textContent).toContain(OPEN_IT);
  expect(panel()?.textContent).not.toContain(MAKE);
  await inPanel(OPEN_IT);
  expect(mocks.openView).toHaveBeenLastCalledWith({ app: "dev.mini.schedule", view: "main", params: { eventId: "t1", day: stamp(1, 15).slice(0, 10) } });
  team = [teamEv(1, 17)];
  await back();
  expect(words()).toEqual(["Tomorrow 5:00 PM"]);
  // Over: it says that it was, and someone who only looks is not offered another.
  team = [teamEv(-1, 10, { past: true })];
  await back();
  expect(words()[0]).toMatch(/^Was \w{3}, \w{3} \d+$/);
  await openPlan();
  expect(panel()?.textContent).not.toMatch(/everyone|its event/);
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  answer[FROM] = { status: "error" };
  await back();
  expect(words()).toEqual([]);
}, 20_000);

it("keeps the team's event and the person's own time apart, by icon and by name", async () => {
  installed.push(FROM);
  mocks.kv.set(PLANS_KEY, { v: 1, rows: [{ task: TASK, at: Date.now() }] });
  events = [{ task: TASK, eventId: "e1", start: stamp(1, 9), end: stamp(1, 10) }];
  team = [teamEv(1, 15)];
  await open();
  await eventually(() => expect(words()).toEqual(["Tomorrow 3:00 PM", "Tomorrow 9:00 AM"]));
  const [all, own] = marks();
  expect(all?.getAttribute("aria-label")).toMatch(/^Event for everyone/);
  expect(own?.getAttribute("aria-label")).toContain("Only you see this");
  expect(all?.querySelector("svg")?.innerHTML).not.toBe(own?.querySelector("svg")?.innerHTML);
  expect(all?.parentElement?.className).toBe("pin-at");
}, 20_000);

it("asks for no team event with the switch off, or of a Schedule that cannot say", async () => {
  team = [teamEv(1, 15)];
  await open();
  await openPlan();
  expect(panel()?.textContent).not.toContain("everyone");
  expect(asked(FROM)).toEqual([]);
  await act(async () => { render(null, el); });
  mocks.settings = {}; installed.push(FROM); mocks.invoke.mockClear();
  await open();
  await back();
  expect(mocks.invoke).not.toHaveBeenCalled();
  expect(marks()).toEqual([]);
}, 20_000);

it("a frame made for a meeting has its event: no second one is offered, and no second mark", async () => {
  installed.push(FROM);
  net.entries.set("s:3", { value: { ...sticky(0, "Weekly planning"), kind: "frame", y: 200, w: 300, h: 200, fill: "none" }, seq: 3, by: "usr_ben" });
  team = [teamEv(1, 15, { back: { view: "main", params: { go: "s:3", ws: "ws_1" } } })];
  const start = Date.now() + 86_400_000;
  net.room("canvas-meetings").entries.set("canvas:e9", { value: { kind: "meeting", key: "e9", title: "Weekly planning", start, end: start + 3_600_000, name: "Ben", state: "made", frame: "s:3" }, seq: 1, by: "usr_ben" });
  await open();
  await eventually(() => expect(asked(FROM)).toHaveLength(1));
  await tick(100);
  expect(marks()).toEqual([]);
  net.room("canvas-meetings").entries.clear();
  await act(async () => { render(null, el); });
  await open();
  await eventually(() => expect(words()).toEqual(["Tomorrow 3:00 PM"]));
}, 20_000);
