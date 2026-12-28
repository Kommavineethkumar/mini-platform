// @vitest-environment happy-dom
// Cards of other apps' things on a real board (useThings.tsx, ThingPicker.tsx, App.tsx), with the apps played by a few lines: off,
// nothing is asked and cards still open; on, they say how they are now; the picker adds several from the keyboard; and a shared
// board keeps nothing but tasks of its own Board.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { personalCollabScope, type CollabRole, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({
  collab: undefined as unknown, settings: {} as Record<string, unknown>, openView: vi.fn(), toast: vi.fn(), call: vi.fn(), actions: [] as string[], visible: true, active: new Set<(on: boolean) => void>(),
  into: [] as unknown[], take: null as null | ((t: unknown) => unknown), openItem: vi.fn(), send: vi.fn(async () => ({ ok: true })), params: {} as unknown,
  records: {} as Record<string, unknown>,
  minute: new Set<() => void>(), on: new Map<string, Set<(d: unknown) => void>>(),
}));
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>(), handle = () => () => {};
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "ws_1", account: "acc_1", org: "org_1" }; }, get settings() { return mocks.settings; }, get view() { return { params: mocks.params }; },
      pages: { into: (what: unknown, more: { rows?: unknown }) => { mocks.into.push([what, more?.rows ?? null]); }, onTake: (fn: (t: unknown) => unknown) => { mocks.take = fn; return () => { mocks.take = null; }; } },
      get shared() { return { show: () => {}, onOpen: () => () => {}, did: () => {}, openItem: mocks.openItem, ...mocks.records }; },
      on: (e: string, cb: (d: unknown) => void) => { const set = mocks.on.get(e) ?? new Set(); set.add(cb); mocks.on.set(e, set); return () => { set.delete(cb); }; },
      handle, duplicate: real.makeDuplicate(handle), ui: { setTitle: () => {}, toast: mocks.toast, openView: mocks.openView },
      activeInterval: (fn: () => void) => { mocks.minute.add(fn); return () => { mocks.minute.delete(fn); }; },
      get visible() { return mocks.visible; }, onActive: (cb: (on: boolean) => void) => { mocks.active.add(cb); cb(mocks.visible); return () => { mocks.active.delete(cb); }; },
      cap: async () => ({ actions: mocks.actions.map((id) => ({ id })) }), call: mocks.call, intents: { send: mocks.send },
    },
  };
});
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { validShape, type BoxShape } from "../src/model";
import { READS } from "../src/thingReads";
import { thingsLab } from "../src/useThings";
import { readThing } from "../src/things";
import { closeMenus, menuRows, rowLabel } from "./fixtures/boardMenus";
import { fakeCollab, relay, teamScope } from "./teamNet";

const painted: string[] = [];
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? (s: string) => ({ width: s.length * 6 }) : k === "fillText" ? (s: string) => { painted.push(s); } : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
vi.stubGlobal("Path2D", class { roundRect() {} arc() {} ellipse() {} });
for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
globalThis.ResizeObserver = class { constructor(private cb: () => void) {} observe() { this.cb(); } disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const MINE = personalCollabScope("ws_1", { workspace: "My space" });
const EVERY = [...Object.values(READS), "notes.list.v1", "notes.search.v1", "files.search.v1", "files.widget.recent.v1"];
const card = (thing: object & { title: string }, o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 240, h: 112, rot: 0, fill: "neutral", stroke: "neutral", text: thing.title, ...o, thing });
const TASK = { kind: "task", id: "t1", title: "Fix login" }, NOTE = { kind: "note", id: "n1", title: "Plan" }, SHEET = { kind: "file", path: "Launch/budget.csv", title: "budget.csv" };
const from = (thing: object & { title: string }, place: { workspace: string; project?: string }) => ({ ...thing, place });
const BOARD = { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] };
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

describe("cards from your other apps", () => {
  const host = document.createElement("div");
  document.body.append(host);
  let room: CanvasRoom | undefined, net: ReturnType<typeof relay>, answers: Record<string, unknown>;
  const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
  const shapes = () => must(room, "room").entries().map((e) => e.value as BoxShape);
  const canvas = () => must(host.querySelector("canvas"), "canvas");
  const asked = (action?: string) => mocks.call.mock.calls.filter(([a]) => (action ? a === action : EVERY.includes(a as string)));
  const way = () => host.querySelector<HTMLButtonElement>(".source-way button");
  const hint = () => document.getElementById("canvas-board-hint")?.textContent ?? "";
  const mouse = async (type: string, x: number, y: number) => { await act(async () => { canvas().dispatchEvent(new MouseEvent(type, { clientX: x + 40, clientY: y + 40, bubbles: true, cancelable: true })); }); await tick(); };
  const clickAt = async (x: number, y: number) => {
    for (const type of ["pointerdown", "pointerup"]) await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: x + 40, clientY: y + 40, bubbles: true, button: 0, pointerId: 1 })); });
    await tick();
  };
  const key = async (el: Element, k: string, o: KeyboardEventInit = {}) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await tick(); };
  const press = async (b: HTMLElement) => { await act(async () => { b.click(); }); await tick(); };
  const button = (name: string) => must([...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === name || b.textContent?.trim() === name), name);
  const picker = () => document.querySelector<HTMLElement>(".thing-picker");
  const search = () => must(document.querySelector<HTMLInputElement>(".thing-search"), "the search field");
  const rows = () => [...document.querySelectorAll<HTMLElement>(".thing-row")].map((r) => r.querySelector(".thing-title")?.textContent);
  /** Waits until this holds: the apps answer, and the board paints, in their own time. */
  const eventually = async (check: () => void) => { for (let i = 0; ; i++) { try { check(); return; } catch (e) { if (i > 60) throw e; } await tick(25); } };
  /** Runs this, and waits until the board has painted exactly these words again. */
  const paints = async (words: string[], after: () => void = () => {}) => { painted.length = 0; await act(async () => { after(); }); await eventually(() => expect(painted.slice(-words.length)).toEqual(words)); };
  const minute = () => { for (const f of mocks.minute) f(); };
  const open = async (scope: CollabScope, start: Record<string, BoxShape> = {}, role: CollabRole = "member") => {
    const f = fakeCollab(scope.kind === "personal" ? scope : teamScope(role), net), real = f.collab.room;
    const seed = scope.kind === "personal" ? f.collab : fakeCollab(teamScope("member", { id: "usr_asha", name: "Asha" }), net).collab;
    const r = await seed.room<BoxShape, never>("canvas", { validate: validShape });
    await r.batch(Object.entries(start).map(([id, value]) => ({ op: "set" as const, id, value, ifSeq: 0 })));
    r.close();
    mocks.collab = { ...f.collab, room: async (name: string, opts: never) => { const got = await real(name, opts); if (name === "canvas") room = got as unknown as CanvasRoom; return got; } };
    await act(async () => { render(<App />, host); });
    await tick(80);
  };

  beforeEach(() => {
    net = relay(); room = undefined; mocks.settings = { labsThings: true }; mocks.actions = EVERY; mocks.visible = true; mocks.active.clear(); mocks.minute.clear(); mocks.on.clear();
    mocks.openView.mockReset(); mocks.toast.mockReset(); mocks.openItem.mockReset(); mocks.records = {}; mocks.into = []; mocks.params = {}; painted.length = 0;
    answers = {
      [READS.task]: { board: BOARD, tasks: [{ id: "t1", title: "Fix login", columnId: "doing", assignee: "Ben" }, { id: "t2", title: "Ship it", columnId: "todo", assignee: null }] },
      [READS.note]: { note: { id: "n1", title: "Plan", text: "Plan\nFirst words", updatedAt: Date.now() - 7_200_000 } }, "notes.list.v1": { notes: [{ id: "n1", title: "Plan", updatedAt: Date.now() }] }, "notes.search.v1": { notes: [] },
      [READS.event]: { events: [{ title: "A private event", day: "2099-01-01", start: "2099-01-01T09:00", end: "2099-01-01T10:00", busy: true }] }, "files.widget.recent.v1": { items: [{ open: { params: { path: "papers/a.pdf" } }, subtitle: "papers" }] }, "files.search.v1": { results: [] },
    };
    answers[READS.work] = { setups: [], gone: [], work: [{ chat: "c_1", title: "Launch chat", stands: "working", run: "r_1", at: 1, line: "Two targets closer" }] };
    answers[READS.app] = { apps: [], more: 0 };
    answers[READS.session] = { sessions: [], private: true };
    mocks.call.mockReset().mockImplementation(async (action: string) => { const a = answers[action]; if (a instanceof Error) throw a; return a; });
  });
  afterEach(async () => { await closeMenus(); await act(async () => { render(null, host); }); });

  it("is off unless it was turned on", () => {
    expect([{ labsThings: true }, { labsThings: "yes" }, {}, null].map(thingsLab)).toEqual([true, false, false, false]);
  });

  it("off, asks no other app and offers nothing to add; a card still says what it is and opens", async () => {
    mocks.settings = {};
    await open(MINE, { "a:1": card(TASK) });
    expect(asked()).toEqual([]);
    await mouse("contextmenu", 700, 500);
    expect(menuRows("Board").map(rowLabel)).not.toContain("Add from your apps…");
    await closeMenus();
    await clickAt(100, 50);
    expect(hint()).toContain("Task: Fix login, in Board");
    await press(must(way(), "the button"));
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } });
    expect(asked()).toEqual([]);
  });

  it("reads each app once, says how a card is now, and writes none of it to the board", async () => {
    await open(MINE, { "a:1": card(TASK), "a:2": card(TASK, { x: 300 }), "a:3": card(NOTE, { y: 200 }) });
    await eventually(() => expect(asked()).toHaveLength(2));
    expect(asked().map(([a]) => a).sort()).toEqual([READS.note, READS.task]);
    await eventually(() => { for (const w of ["Doing", "Ben", "Edited 2 h ago", "First words"]) expect(painted).toContain(w); });
    await clickAt(100, 50);
    expect(hint()).toContain("Task: Fix login, Doing, in Board");
    expect(host.querySelectorAll(".source-way button")).toHaveLength(1);
    expect(way()?.textContent).toBe("Open in Board");
    expect(JSON.stringify(shapes())).not.toMatch(/Doing|Ben|First words|Edited/);
  });

  it("has no colour bar over its button, unless something else is selected with it", async () => {
    await open(MINE, { "a:1": card(TASK), "a:2": { ...card(TASK, { x: 300 }), thing: undefined } as unknown as BoxShape });
    await clickAt(100, 50);
    expect(way()).not.toBeNull();
    expect(host.querySelector(".colour-bar")).toBeNull();
    await clickAt(400, 50);
    await eventually(() => expect(host.querySelector(".colour-bar")).not.toBeNull());
  });

  it("with the switch off, does not name the app a table opens in, as it does not know", async () => {
    mocks.settings = {};
    await open(MINE, { "a:1": card(SHEET) });
    await clickAt(100, 50);
    expect(way()?.textContent).toBe("Open");
    mocks.actions = [...EVERY, "tables.open.v1"];
    await press(must(way(), "the button"));
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.tables", view: "main", params: { path: "Launch/budget.csv" } });
  });

  it("goes round what is on the board, and brings a card that lands out of sight into view", async () => {
    // The view is 800 by 600 from (-40, -40), and one box takes all of it and more.
    await open(MINE, { "a:1": { ...card(TASK, { x: -40, y: -40, w: 800, h: 700 }), thing: undefined } as unknown as BoxShape });
    await press(button("Pick a shape"));
    await press(must(menuRows("Shapes").find((r) => rowLabel(r) === "Add from your apps…"), "the row"));
    await tick(80);
    await key(search(), "Enter");
    const added = must(shapes().find((s) => s.thing), "the card");
    expect(added.y).toBeGreaterThanOrEqual(660 + 16);
    await key(search(), "Escape");
    await eventually(() => expect(way()).not.toBeNull());
    // In sight: a press on where it is now finds it, in a view that moved down by at least what was missing.
    const missing = added.y + added.h + 32 - 560;
    await clickAt(added.x + 20, added.y + 20 - missing - 8);
    expect(hint()).toContain("Task: Fix login");
  });

  it("opens on a double-click and on Enter, and never starts typing", async () => {
    await open(MINE, { "a:1": card(NOTE) });
    await mouse("dblclick", 100, 50);
    expect(mocks.openView).toHaveBeenLastCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n1" } });
    await clickAt(100, 50);
    await key(canvas(), "Enter");
    expect(mocks.openView).toHaveBeenCalledTimes(2);
    expect(host.querySelector("textarea")).toBeNull();
    await mouse("contextmenu", 100, 50);
    const labels = menuRows("Selected shapes").map(rowLabel);
    expect(labels[0]).toBe("Open in Notes");
    expect(labels).not.toContain("Edit text");
    expect(labels).not.toContain("Make a task");
  });

  it("opens on a board that can only be read, where nothing can be added", async () => {
    await open(teamScope("viewer"), { "a:1": card(TASK) }, "viewer");
    await mouse("dblclick", 100, 50);
    expect(mocks.openView).toHaveBeenCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } });
    await mouse("contextmenu", 100, 50);
    expect(menuRows("Selected shapes").map(rowLabel)[0]).toBe("Open in Board");
    await closeMenus();
    await mouse("contextmenu", 700, 500);
    expect(menuRows("Board").map(rowLabel)).not.toContain("Add from your apps…");
  });

  it("says that a thing is gone, or that its app cannot be read, and keeps what it knew", async () => {
    await open(MINE, { "a:1": card(TASK) });
    await eventually(() => expect(painted).toContain("Doing"));
    answers[READS.task] = new Error("The host is away.");
    await paints(["Fix login", "Board can't be read now", "Board"], minute);
    answers[READS.task] = { board: BOARD, tasks: [] };
    await paints(["Fix login", "No longer in Board", "Board"], minute);
    await clickAt(100, 50);
    await press(button("Open Board: Fix login"));
    expect(mocks.openView).toHaveBeenLastCalledWith({ app: "dev.mini.teamboard", view: "main", params: {} });
  });

  it("asks nothing while it is hidden, and drops what it read when it is switched off", async () => {
    await open(MINE, { "a:1": card(TASK) });
    await eventually(() => expect(painted).toContain("Doing"));
    const n = asked().length;
    mocks.visible = false;
    await act(async () => { minute(); window.dispatchEvent(new Event("focus")); });
    await tick();
    expect(asked()).toHaveLength(n);
    mocks.visible = true;
    await paints(["Fix login", "Board"], () => { for (const cb of mocks.on.get("settings") ?? []) cb({}); });
    expect(painted).not.toContain("Doing");
  });

  it("adds several one after another from the keyboard, each its own step of Undo and none on another", async () => {
    await open(MINE);
    await mouse("contextmenu", 700, 500);
    await press(must(menuRows("Board").find((r) => rowLabel(r) === "Add from your apps…"), "the row"));
    await tick(80);
    expect([...document.querySelectorAll(".thing-app")].map((h) => h.textContent)).toEqual(["Board", "Notes", "Schedule", "Files", "Agent: chats"]);
    expect(picker()?.textContent).toContain("Your own events are private to Schedule, so they are not listed here.");
    expect(rows()).toEqual(["Fix login", "Ship it", "Plan", "a.pdf", "Launch chat"]);
    expect(document.activeElement).toBe(search());
    await key(search(), "Enter");
    await key(search(), "Enter");
    await key(search(), "ArrowDown"); await key(search(), "ArrowDown");
    await key(search(), "Enter");
    expect(document.querySelector(".thing-count")?.textContent).toBe("2 added");
    expect(document.querySelectorAll(".thing-added")).toHaveLength(2);
    const [a, b, more] = shapes();
    expect(more).toBeUndefined();
    expect([a, b].map((s) => readThing(must(s).thing))).toEqual([{ ...TASK, place: { workspace: "ws_1" } }, { ...NOTE, place: { workspace: "ws_1" } }]);
    // Left to right, with the space for the button between them, and both in the view (800 wide).
    expect([must(b).x - must(a).x, must(b).y - must(a).y]).toEqual([272, 0]);
    expect(must(a).x).toBeGreaterThanOrEqual(-40);
    await key(search(), "Escape");
    expect(picker()).toBeNull();
    await press(button("Undo"));
    expect(shapes()).toHaveLength(1);
  });

  it("searches once typing rests, and says so in words when nothing matches or an app cannot be read", async () => {
    await open(MINE);
    await press(button("Pick a shape"));
    await press(must(menuRows("Shapes").find((r) => rowLabel(r) === "Add from your apps…"), "the row"));
    await tick(60);
    answers[READS.task] = { board: BOARD, tasks: [] };
    const type = async (v: string) => { await act(async () => { search().value = v; search().dispatchEvent(new Event("input", { bubbles: true })); }); };
    await type("zz"); await type("zzz");
    await tick(300);
    expect(asked("notes.search.v1").map(([, i]) => i)).toEqual([{ query: "zzz", limit: 8 }]);
    expect(picker()?.textContent).toContain("Nothing matches “zzz”. Try another word.");
    answers["notes.search.v1"] = new Error("away");
    await type("plan");
    await tick(300);
    expect(picker()?.textContent).toContain("Notes can't be read now. Try again in a moment.");
  });

  it("offers a shared board tasks alone and says why, asked of that board's own Board", async () => {
    await open(teamScope("member"));
    await mouse("contextmenu", 700, 500);
    await press(must(menuRows("Board").find((r) => rowLabel(r) === "Add from your apps…"), "the row"));
    await tick(80);
    expect(rows()).toEqual(["Fix login", "Ship it"]);
    expect(picker()?.textContent).toContain("only tasks from its own Board and records from your team's apps can go on it");
    expect(asked("notes.list.v1")).toEqual([]);
    expect(asked(READS.task).at(-1)?.[2]).toMatchObject({ context: { account: "acc_1", org: "org_1", workspace: "ws_1" } });
  });

  it("leaves a note pasted onto a shared board as a plain box with its words", async () => {
    await open(teamScope("member"));
    const text = JSON.stringify({ v: 1, top: ["c:1", "c:2"], shapes: [["c:1", card(NOTE)], ["c:2", card(TASK, { x: 300 })]] });
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: { types: ["application/x-mini-canvas+json", "text/plain"], getData: (t: string) => (t.includes("canvas") ? text : "Plan") } });
    await act(async () => { document.body.dispatchEvent(e); });
    await tick(60);
    expect(shapes().map((s) => [s.text, "thing" in s])).toEqual([["Plan", false], ["Fix login", true]]);
    expect(JSON.stringify([...net.entries.values()])).not.toContain("n1");
    expect(mocks.toast.mock.calls.filter(([t]) => /plain box/.test(String(t)))).toEqual([["Only tasks and records from your team's apps can stay live on a shared board, so this was added as a plain box."]]);
  });

  it("offers nothing of an app that is not installed", async () => {
    mocks.actions = [];
    await open(MINE, { "a:1": card(NOTE) });
    await eventually(() => expect(painted).toContain("Notes is off or not installed"));
    await clickAt(100, 50);
    expect(way()).toBeNull();
    await mouse("dblclick", 100, 50);
    expect(mocks.openView).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Notes is off or not installed, so this note can't be opened.");
    await press(button("Pick a shape"));
    await press(must(menuRows("Shapes").find((r) => rowLabel(r) === "Add from your apps…"), "the row"));
    await tick(60);
    expect(picker()?.textContent).toContain("so there is nothing to add");
    await press(button("Done"));
    expect(picker()).toBeNull();
  });

  // ---- the other ways in (thingsIn.ts): Mini's sidebar, a copied link, an app's own hand-off

  const drop = async (rows: unknown[], at?: { x: number; y: number }) => { let out: unknown; await act(async () => { out = await must(mocks.take, "onTake")({ pages: [], rows, ...(at ? { at } : {}) }); }); await tick(); return out; };
  const pasteText = async (text: string) => {
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: { types: ["text/plain"], getData: (t: string) => (t === "text/plain" ? text : "") } });
    await act(async () => { document.body.dispatchEvent(e); });
    await tick(60);
  };
  const ROW = { note: { app: "dev.mini.notes", id: "n1", kind: "item", title: "Plan" }, task: { app: "dev.mini.teamboard", id: "t2", kind: "task", title: "Old name" }, chat: { app: "dev.mini.agent", id: "c_1", kind: "chat", title: "Launch chat" } };

  it("says which rows it takes only while the switch is on, and on a shared board only the Board's", async () => {
    await open(MINE);
    expect(mocks.into.at(-1)).toEqual(["board", "any"]);
    await act(async () => { for (const cb of mocks.on.get("settings") ?? []) cb({}); });
    expect(mocks.into.at(-1)).toEqual(["board", null]);
    expect(await drop([ROW.note])).toMatchObject({ ok: false });
    await act(async () => { render(null, host); });
    await open(teamScope("member"));
    expect(mocks.into.at(-1)).toEqual(["board", ["dev.mini.teamboard"]]);
  });

  it("puts a dropped row down where it was let go, live, one step of Undo; a chat says how its work stands", async () => {
    await open(MINE);
    // The stage has its corner at 0,0 here, and the view starts at -40,-40.
    expect(await drop([ROW.note], { x: 400, y: 300 })).toEqual({ ok: true });
    const [one] = shapes();
    expect(readThing(must(one).thing)).toEqual({ ...NOTE, place: { workspace: "ws_1" } });
    expect([must(one).x + 120, must(one).y + 56]).toEqual([360, 260]);
    await eventually(() => expect(painted).toContain("First words"));
    expect(await drop([ROW.chat], { x: 400, y: 500 })).toEqual({ ok: true });
    await eventually(() => expect(hint()).toContain("Chat: Launch chat, Working, in Agent"));
    await press(button("Open in Agent: Launch chat"));
    expect(mocks.openView).toHaveBeenLastCalledWith({ app: "dev.mini.agent", view: "main", params: { conversationId: "c_1" } });
    await press(button("Undo"));
    expect(shapes()).toHaveLength(1);
  });

  describe("the Agent's work", () => {
    const WORK = { kind: "work", id: "c_1", title: "Launch chat" }, asks = { chat: "c_1", title: "Launch chat", stands: "asks", run: "r_1", at: 1, setup: { id: "s1", name: "Performance" }, ask: { request: "q1", prompt: "Which page?", choices: [{ id: "a", label: "Home" }], words: true }, targets: [{ text: "Under 200 ms", word: "Closer", tone: "ok" }], ways: [{ id: "n1", text: "Keep them", others: ["Load late"] }] };
    const PART = { ...WORK, part: "choices" }, SETUP = { kind: "setup", id: "s1", title: "Performance" };
    const now = (o: object) => { answers[READS.work] = { setups: [{ id: "s1", name: "Performance", about: "Faster.", used: 1, learned: ["Run it twice"] }], gone: [], work: [{ ...asks, ...o }] }; };
    const big = (o: Partial<BoxShape> = {}) => card(WORK, { h: 256, ...o });
    const calls = (action: string) => mocks.call.mock.calls.filter(([a]) => a === action).map(([, i]) => i);
    const menu = async (name: string, item: string) => { await press(button(name)); await press(must([...document.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((b) => b.textContent?.includes(item)), item)); };

    it("shows its question and targets, and nothing of them goes on the board", async () => {
      now({});
      await open(MINE, { "a:1": big() });
      await eventually(() => { for (const w of ["Which page?", "Needs you", "Closer"]) expect(painted).toContain(w); });
      expect(JSON.stringify(shapes())).not.toMatch(/Which page|Closer|Needs you/);
    });
    it("answers through Mini, which checks it, and says why when it was not taken", async () => {
      now({});
      const posted: Record<string, unknown>[] = [], shell = { postMessage: (m: Record<string, unknown>) => { posted.push(m); if (m.type === "question.answer") setTimeout(() => window.dispatchEvent(new MessageEvent("message", { source: shell as never, data: { mini: 1, type: "question.answer.result", re: m.id, ok: posted.length > 1, error: "Already answered." } })), 0); } };
      const parent = vi.spyOn(window, "parent", "get").mockReturnValue(shell as never);
      try {
        await open(MINE, { "a:1": big() });
        await clickAt(100, 50);
        await eventually(() => button("Answer: Launch chat"));
        await press(button("Answer: Launch chat"));
        posted.length = 0;
        await press(button("Home"));
        await eventually(() => expect(document.querySelector(".work-no")?.textContent).toBe("Already answered."));
        await press(button("Home"));
        await eventually(() => expect(document.querySelector(".work-say")).toBeNull());
        expect(posted[0]).toMatchObject({ type: "question.answer", requestId: "q1", decision: "answer", choiceId: "a" });
      } finally { parent.mockRestore(); }
    });
    it("sends a connected note once, on a press, and pauses, stops and turns a choice round", async () => {
      now({ stands: "working", ask: undefined });
      for (const a of ["agent.run.steer.v1"]) answers[a] = { steered: true };
      answers["agent.run.pause.v1"] = { requested: true }; answers["agent.run.cancel.v1"] = { cancelled: true }; answers["agent.work.set.v1"] = { ok: true };
      const arrow = { kind: "connector", parent: { id: "root", pos: "X" }, from: { shape: "a:2", side: "auto" }, to: { shape: "a:1", side: "auto" }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral" } as unknown as BoxShape;
      await open(MINE, { "a:1": big({ w: 700 }), "a:2": { ...card(TASK, { x: 0, y: 400 }), kind: "sticky", text: "Leave the icons", thing: undefined } as unknown as BoxShape, "a:3": arrow });
      await clickAt(100, 50);
      await eventually(() => button("Send 1 note: Launch chat"));
      await press(button("Send 1 note: Launch chat"));
      expect(calls("agent.run.steer.v1")).toMatchObject([{ task: "r_1", text: "Leave the icons" }]);
      await eventually(() => button("Tell it something: Launch chat"));
      await menu("Pause, stop and more for Launch chat", "Pause");
      expect(calls("agent.run.pause.v1")).toEqual([{ task: "r_1" }]);
      await menu("Pause, stop and more for Launch chat", "Go on");
      expect(calls("agent.run.pause.v1")).toEqual([{ task: "r_1" }, { task: "r_1", resume: true }]);
      await menu("Pause, stop and more for Launch chat", "Stop");
      expect(calls("agent.run.cancel.v1")).toEqual([{ task: "r_1" }]);
    });
    it("takes out a part as a card of its own, beside it, and one step of Undo", async () => {
      now({});
      await open(MINE, { "a:1": big({ w: 700 }) });
      await clickAt(100, 50);
      await eventually(() => button("Take out a part of Launch chat as a card of its own"));
      await menu("Take out a part of Launch chat as a card of its own", "Targets");
      await eventually(() => expect(shapes()).toHaveLength(2));
      const part = must(shapes().find((s) => (s.thing as { part?: string }).part), "the part");
      expect(readThing(part.thing)).toMatchObject({ kind: "work", id: "c_1", part: "targets" });
      expect(part.x).toBeGreaterThanOrEqual(700);
      await eventually(() => expect(painted).toContain("Targets"));
      await press(button("Undo"));
      expect(shapes()).toHaveLength(1);
    });
    it("changes a choice from the card of its choices", async () => {
      now({}); answers["agent.work.set.v1"] = { ok: true };
      await open(MINE, { "a:1": card(PART, { h: 256, w: 500 }) });
      await clickAt(100, 50);
      await eventually(() => button("Choose another way for Launch chat"));
      await menu("Choose another way for Launch chat", "Use Load late");
      expect(calls("agent.work.set.v1")).toEqual([{ chat: "c_1", choose: { id: "n1", to: "Load late" } }]);
    });
    it("starts a draft by a setup, and sends nothing", async () => {
      now({});
      await open(MINE, { "a:1": card(SETUP, { h: 256 }) });
      await clickAt(100, 50);
      await eventually(() => button("New task with Performance"));
      await press(button("New task with Performance"));
      expect(mocks.send).toHaveBeenCalledWith({ intent: "ask.agent", data: { chat: "new", bySetup: "s1", prompt: "New task: Performance", blank: true } });
    });
  });

  it("puts several down side by side as one step, and one from the menu in a free place", async () => {
    await open(MINE);
    expect(await drop([ROW.note, ROW.task, ROW.chat], { x: 400, y: 300 })).toEqual({ ok: true });
    // The task by the name the Board has now.
    expect(shapes().map((s) => s.text)).toEqual(["Plan", "Ship it", "Launch chat"]);
    await press(button("Undo"));
    expect(shapes()).toHaveLength(0);
    await drop([ROW.note]); await drop([ROW.chat]);
    const [a, b] = shapes().sort((x, y) => x.x - y.x);
    expect(Math.abs(must(a).x - must(b).x) >= 272 || Math.abs(must(a).y - must(b).y) >= 144).toBe(true);
  });

  it("takes only tasks of its own Board on a shared board, and says why it does not take another", async () => {
    await open(teamScope("member"));
    expect(await drop([ROW.task])).toEqual({ ok: true });
    expect(shapes().map((s) => (s.thing as { id: string }).id)).toEqual(["t2"]);
    expect(await drop([{ ...ROW.task, id: "t9" }])).toEqual({ ok: false, reason: "Only tasks from this board's own Board can go on a board other people can open." });
    answers[READS.task] = new Error("away");
    expect(await drop([{ ...ROW.task, id: "t1" }])).toMatchObject({ ok: false, reason: expect.stringContaining("Board can't be read now") });
    expect(shapes()).toHaveLength(1);
  });

  it("refuses in words on a board that can only be looked at", async () => {
    await open(teamScope("viewer"), {}, "viewer");
    expect(await drop([ROW.task])).toEqual({ ok: false, reason: "This board is view only, so it was not added." });
  });

  it("makes a card of a pasted link to a task or a note, and leaves any other link as it was", async () => {
    const link = (app: string, key: string, ws = "ws_1") => `mini://open?app=${app}&item=${encodeURIComponent(key)}&ws=${ws}`;
    await open(MINE);
    await pasteText(link("dev.mini.teamboard", "task:t2"));
    expect(shapes().map((s) => readThing(s.thing))).toEqual([{ kind: "task", id: "t2", title: "Ship it", place: { workspace: "ws_1" } }]);
    await pasteText(link("dev.mini.notes", "n_7"));
    await eventually(() => expect(way()?.textContent).toBe("Open in Notes"));
    await press(must(way(), "the button"));
    expect(mocks.openItem).toHaveBeenCalledWith({ app: "dev.mini.notes", key: "n_7" });
    await pasteText(link("dev.mini.notes", "n_7", "ws_other"));
    expect(shapes().map((s) => [s.kind, !!s.thing])).toEqual([["rect", true], ["rect", true], ["text", false]]);
  });

  it("opens a pasted item of another project in that project", async () => {
    await open(MINE);
    await pasteText("mini://open?app=dev.mini.teamboard&item=task%3At9&ws=ws_1&prj=prj_2");
    await eventually(() => expect(way()?.textContent).toBe("Open in Board"));
    await press(must(way(), "the button"));
    expect(mocks.openItem).toHaveBeenCalledWith({ app: "dev.mini.teamboard", key: "task:t9", context: { account: "acc_1", org: "org_1", workspace: "ws_1", project: "prj_2" } });
    expect(mocks.openView).not.toHaveBeenCalled();
  });

  it("opens a card that came with a board from another workspace there", async () => {
    await open(MINE, { "a:1": card(from(TASK, { workspace: "ws_9" })), "a:2": card(from(NOTE, { workspace: "ws_9", project: "prj_9" }), { y: 200 }) });
    expect(asked()).toEqual([]);
    await clickAt(100, 50);
    await press(must(way(), "the button"));
    expect(mocks.openView.mock.calls.at(-1)?.[0]).toEqual({ app: "dev.mini.teamboard", view: "main", params: { task: "t1" }, context: { workspace: "ws_9" } });
    await clickAt(100, 250);
    await press(must(way(), "the button"));
    expect(mocks.openView.mock.calls.at(-1)?.[0]).toMatchObject({ app: "dev.mini.notes", context: { workspace: "ws_9", project: "prj_9" } });
  });

  const sent = (o: object = {}) => ({ handoff: { v: 1, id: `abcdefgh${Math.random().toString(36).slice(2, 8)}`, at: Date.now(), from: "notes", title: "Plan", groups: [{ title: "Plan", items: [{ text: "First point" }, { text: "Second point" }] }], thing: NOTE, ...o } });
  const arrive = async (params: object) => { await act(async () => { for (const cb of mocks.on.get("command") ?? []) cb({ name: "view.params", args: { ...params, params } }); }); await tick(120); };

  it("lands a whole note another app sent as one live card, with its words one press away", async () => {
    await open(MINE);
    await arrive(sent());
    expect(shapes().map((s) => readThing(s.thing))).toEqual([{ ...NOTE, place: { workspace: "ws_1" } }]);
    expect(host.querySelector(".handoff-notice")?.textContent).toContain("From Notes: Plan");
    expect(way()?.textContent).toBe("Open in Notes");
    await press(button("Use sticky notes"));
    expect(shapes().filter((s) => s.kind === "sticky").map((s) => s.text)).toEqual(["First point", "Second point"]);
    expect(shapes().some((s) => s.thing)).toBe(false);
    await press(button("Undo"));
    expect(shapes().map((s) => !!s.thing)).toEqual([true]);
  });

  it("lands as sticky notes, as it always did, with the switch off, on a shared board, and for a thing that does not read", async () => {
    const stickies = () => [shapes().filter((s) => s.kind === "sticky").length, shapes().some((s) => s.thing)];
    mocks.settings = {};
    await open(MINE);
    await arrive(sent());
    expect(stickies()).toEqual([2, false]);
    await act(async () => { render(null, host); });
    mocks.settings = { labsThings: true };
    await open(teamScope("member"));
    await arrive(sent());
    expect(stickies()).toEqual([2, false]);
    await act(async () => { render(null, host); });
    net = relay();
    await open(MINE);
    await arrive(sent({ thing: { kind: "poster", id: "x", title: "Plan" } }));
    expect(stickies()).toEqual([2, false]);
  });

  describe("a large card", () => {
    const BIG = { w: 320, h: 300 }, inside = () => asked("notes.get.v1").length;
    const LONG = "Plan\nFirst words\n- [ ] Second thing\n- [x] Third thing\nand a line more";
    beforeEach(() => { answers["notes.get.v1"] = { note: { id: "n1", title: "Plan", text: LONG, updatedAt: 1000 } }; });

    it("shows what is inside once it is in sight and large, and reads it again only when it changed", async () => {
      await open(MINE, { "a:1": card(NOTE) });
      await eventually(() => expect(inside()).toBe(1));
      await tick(320);
      expect(inside()).toBe(1);
      await act(async () => { render(null, host); });
      net = relay(); mocks.call.mockClear();
      await open(MINE, { "a:1": card(NOTE, BIG) });
      await eventually(() => { expect(painted).toContain("Third thing"); expect(inside()).toBe(2); });
      await act(async () => { minute(); });
      await tick(320);
      expect(inside()).toBe(3);
      answers["notes.get.v1"] = { note: { id: "n1", title: "Plan", text: `${LONG}\nNew line`, updatedAt: 2000 } };
      await act(async () => { minute(); });
      await eventually(() => { expect(painted).toContain("New line"); expect(inside()).toBe(5); });
      expect(JSON.stringify(shapes())).not.toMatch(/thing"?[^:"]*words|Third|New line/);
    });

    it("out of sight, or with the switch off, is not asked for", async () => {
      await open(MINE, { "a:1": card(NOTE, { ...BIG, x: 5000 }) });
      await tick(400);
      expect(inside()).toBe(1);
      await act(async () => { render(null, host); });
      net = relay(); mocks.call.mockClear(); mocks.settings = {};
      await open(MINE, { "a:1": card(NOTE, BIG) });
      await tick(400);
      expect(asked()).toEqual([]);
      await clickAt(100, 50);
      expect([...host.querySelectorAll(".source-way button")].map((b) => b.textContent)).toEqual(["Open in Notes"]);
    });

    it("is one press from a small one and back, each one step of Undo, and there on no board that is only read", async () => {
      await open(MINE, { "a:1": card(NOTE) });
      await eventually(() => expect(inside()).toBe(1));
      await clickAt(100, 50);
      await press(button("Show more of Plan"));
      await eventually(() => expect(must(shapes()[0]).h).toBeGreaterThan(112));
      expect(must(shapes()[0]).w).toBe(320);
      await eventually(() => expect(painted).toContain("Third thing"));
      await press(button("Undo"));
      expect(shapes()[0]).toMatchObject({ w: 240, h: 112 });
      await press(button("Redo"));
      await press(button("Show less of Plan"));
      expect(shapes()[0]).toMatchObject({ w: 240, h: 112 });
      await mouse("contextmenu", 100, 50);
      expect(menuRows("Selected shapes").map(rowLabel).slice(0, 2)).toEqual(["Open in Notes", "Show more"]);
    });

    it("grows where nothing is in the way and goes back there, or in front when something is on every side", async () => {
      const plain = (o: Partial<BoxShape>) => ({ ...card(NOTE, o), thing: undefined }) as unknown as BoxShape, at = () => must(shapes().find((s) => s.thing));
      await open(MINE, { "a:1": card(NOTE, { x: 300, y: 300 }), "a:2": plain({ x: 572, y: 300 }) });
      await eventually(() => expect(inside()).toBe(1));
      await clickAt(400, 350);
      await press(button("Show more of Plan"));
      await eventually(() => expect(at()).toMatchObject({ x: 220, y: 300, w: 320 }));
      await press(button("Show less of Plan"));
      expect(at()).toMatchObject({ x: 300, y: 300, w: 240, h: 112 });
      await act(async () => { render(null, host); });
      net = relay();
      await open(MINE, { "a:1": card(NOTE, { x: 300, y: 300 }), "a:2": plain({ x: 572, y: 300 }), "a:3": plain({ x: 28, y: 300 }) });
      await eventually(() => expect(inside()).toBeGreaterThan(2));
      await clickAt(400, 350);
      await press(button("Show more of Plan"));
      await eventually(() => expect(at()).toMatchObject({ x: 300, y: 300, w: 320 }));
      for (const s of shapes()) if (!s.thing) expect(at().parent.pos > s.parent.pos).toBe(true);
    });

    it("says so, and stays as it is, when its app cannot be read", async () => {
      await open(MINE, { "a:1": card(NOTE) });
      await eventually(() => expect(inside()).toBe(1));
      await clickAt(100, 50);
      answers["notes.get.v1"] = new Error("away");
      await press(button("Show more of Plan"));
      await tick();
      expect(shapes()[0]).toMatchObject({ w: 240, h: 112 });
      expect(document.body.textContent).toContain("Notes can't be read now. Try again in a moment.");
    });

    it("never gives what is inside to the Agent's picture or words", async () => {
      await open(MINE, { "a:1": card(NOTE, BIG) });
      await eventually(() => expect(painted).toContain("Third thing"));
      await clickAt(100, 50);
      expect(hint()).toContain("Note: Plan");
      expect(hint()).not.toContain("Third thing");
    });
  });

  describe("moving a task from its card", () => {
    const MOVE = "teamboard.task.update.v1", moved = () => mocks.call.mock.calls.filter(([a]) => a === MOVE);
    let finish: (v?: unknown) => void, refuse: (e: unknown) => void;
    beforeEach(() => {
      mocks.actions = [...EVERY, MOVE];
      const plain = mocks.call.getMockImplementation() as (a: string) => Promise<unknown>;
      mocks.call.mockImplementation((action: string, input: { column?: string }) => (action !== MOVE ? plain(action) : new Promise((ok, no) => {
        finish = (v = {}) => { answers[READS.task] = { board: BOARD, tasks: [{ id: "t1", title: "Fix login", columnId: input.column, assignee: "Ben" }] }; ok(v); };
        refuse = no;
      })));
    });
    const pick = async (name: string) => { await press(button("Doing: move Fix login to another column")); await press(must(menuRows("Move to another column").find((r) => r.textContent === name), name)); };

    it("shows it at once, tells the Board, and Undo takes it back", async () => {
      await open(MINE, { "a:1": card(TASK) });
      await eventually(() => expect(painted).toContain("Doing"));
      await clickAt(100, 50);
      await press(button("Doing: move Fix login to another column"));
      expect(menuRows("Move to another column").map((r) => [r.textContent, r.getAttribute("aria-current")])).toEqual([["Move to To do", null], ["Move to Doing", "true"], ["Move to Done", null]]);
      await press(must(menuRows("Move to another column")[2], "Done"));
      expect(moved().map(([, i]) => i)).toEqual([{ id: "t1", column: "done", base: { column: "doing" } }]);
      expect(hint()).toContain("Task: Fix login, Done, in Board");
      expect(document.body.textContent).not.toContain("Moved to Done");
      await act(async () => { finish(); });
      await eventually(() => expect(document.body.textContent).toContain("Moved to Done"));
      const undo = must(must(document.querySelector(".mini-toast"), "the notice").querySelector<HTMLButtonElement>(".ta button"), "Undo");
      await press(undo);
      expect(moved().at(-1)?.[1]).toEqual({ id: "t1", column: "doing", base: { column: "done" } });
      await act(async () => { finish(); });
      await eventually(() => expect(hint()).toContain("Task: Fix login, Doing"));
      expect(shapes()).toHaveLength(1);
      expect(JSON.stringify(shapes())).not.toContain("done");
    });

    it("leaves it where a teammate put it since, says so, and shows that", async () => {
      await open(MINE, { "a:1": card(TASK) });
      await eventually(() => expect(painted).toContain("Doing"));
      await clickAt(100, 50);
      await pick("Move to Done");
      answers[READS.task] = { board: BOARD, tasks: [{ id: "t1", title: "Fix login", columnId: "todo", assignee: "Ben" }] };
      await act(async () => { refuse(Object.assign(new Error("This task changed."), { code: "conflict" })); });
      await eventually(() => expect(hint()).toContain("Task: Fix login, To do"));
      expect(document.body.textContent).toContain("The task was not moved. Someone changed it a moment ago.");
    });

    it("puts it back with plain words when it is refused", async () => {
      await open(MINE, { "a:1": card(TASK) });
      await eventually(() => expect(painted).toContain("Doing"));
      await clickAt(100, 50);
      await pick("Move to Done");
      await act(async () => { refuse(Object.assign(new Error("teamboard.task.update.v1 denied"), { code: "request_denied" })); });
      await tick();
      expect(hint()).toContain("Task: Fix login, Doing");
      expect(document.body.textContent).toContain("The task was not moved. You did not allow it.");
    });

    it("is there on a board that can only be read, asked of that board's own Board, and not where the Board is only read", async () => {
      await open(teamScope("viewer"), { "a:1": card(TASK) }, "viewer");
      await eventually(() => expect(painted).toContain("Doing"));
      await clickAt(100, 50);
      await pick("Move to To do");
      expect(moved()[0]?.[2]).toMatchObject({ context: { account: "acc_1", org: "org_1", workspace: "ws_1" } });
      await act(async () => { finish(); });
      await tick();
      answers[READS.task] = { board: { ...BOARD, readOnly: true }, tasks: [{ id: "t1", title: "Fix login", columnId: "doing" }] };
      await act(async () => { minute(); });
      await eventually(() => expect([...host.querySelectorAll(".source-way button")].map((b) => b.textContent)).toEqual(["Open in Board"]));
    });

    it("opens the Board for a column only the person can move it to there", async () => {
      answers[READS.task] = { board: { ...BOARD, finishOnBoard: true }, tasks: [{ id: "t1", title: "Fix login", columnId: "doing" }] };
      await open(MINE, { "a:1": card(TASK) });
      await eventually(() => expect(painted).toContain("Doing"));
      await mouse("contextmenu", 100, 50);
      await press(must(menuRows("Selected shapes").find((r) => rowLabel(r) === "Move to…"), "the row"));
      await press(must(menuRows("Selected shapes").find((r) => rowLabel(r) === "Move to Done"), "Done"));
      expect(moved()).toEqual([]);
      expect(mocks.openView).toHaveBeenLastCalledWith({ app: "dev.mini.teamboard", view: "main", params: { task: "t1" } });
    });
  });

  describe("a record of an app the team made", () => {
    const APP = "dev.mini.sales", KEY = "record:leads:r1", LINK = `mini://open?app=${APP}&item=${encodeURIComponent(KEY)}&ws=ws_1`, RECORD = { kind: "record", app: APP, key: KEY, from: "Sales", title: "Acme" };
    const CHOICES = ["New", "Talking", "Won"].map((v) => ({ label: v, value: v, done: v === "Won" }));
    let is: string, value: string, may: boolean, tell: (c: object) => void, set: ReturnType<typeof vi.fn>, look: ReturnType<typeof vi.fn>;
    const lead = () => ({ app: APP, key: KEY, appName: "Sales", title: "Acme", kind: "Lead", dates: [], status: { field: "stage", value, label: value, done: value === "Won", choices: may ? CHOICES : [] } });
    beforeEach(() => {
      is = "here"; value = "New"; may = true; tell = () => {};
      set = vi.fn(async (o: { fields: { stage: string }; expect: { stage: string } }) => { if (o.expect.stage !== value) return { ok: false, why: "Somebody has changed this lead since.", moved: true }; const was = { stage: value }; value = o.fields.stage; return { ok: true, was }; });
      look = vi.fn(async (items: object[]) => items.map((i) => ({ ...i, is, ...(is === "here" ? { record: lead() } : {}) })));
      mocks.records = { look, set, find: async ({ query }: { query: string }) => ({ records: "acme".includes(query) ? [lead()] : [], missed: false }), onRecords: (cb: typeof tell) => { tell = cb; return () => {}; } };
    });

    it("is pasted onto a shared board, changed there in one press, and taken back", async () => {
      await open(teamScope("member"));
      await pasteText(LINK);
      expect(shapes().map((s) => readThing(s.thing))).toEqual([{ ...RECORD, place: { workspace: "ws_1" } }]);
      await eventually(() => expect(hint()).toContain("Lead: Acme, New, in Sales"));
      await press(button("New: change the status of Acme"));
      expect(menuRows("Change its status").map((r) => [r.textContent, r.getAttribute("aria-current")])).toEqual([["Change to New", "true"], ["Change to Talking", null], ["Change to Won", null]]);
      await press(must(menuRows("Change its status")[2], "Won"));
      expect(set.mock.calls).toEqual([[{ app: APP, key: KEY, fields: { stage: "Won" }, expect: { stage: "New" } }]]);
      await eventually(() => expect(hint()).toContain("Lead: Acme, Won"));
      expect(must(document.querySelector(".mini-toast"), "the notice").textContent).toMatch(/Now Won.*In Sales/);
      await press(must(document.querySelector<HTMLButtonElement>(".mini-toast .ta button"), "Undo"));
      await eventually(() => expect(hint()).toContain("Lead: Acme, New"));
      expect(value).toBe("New");
      expect(JSON.stringify(shapes())).not.toMatch(/Won|Lead/);
      await press(button("Open in Sales: Acme"));
      expect(mocks.openItem).toHaveBeenCalledWith({ app: APP, key: KEY });
    });

    it("shows a teammate's change soon after, asks for nothing else, and leaves what they set in between", async () => {
      await open(teamScope("member"), { "a:1": card(RECORD), "a:2": card(TASK, { x: 300 }) });
      await eventually(() => expect(painted).toContain("New"));
      const before = asked().length, looks = look.mock.calls.length;
      value = "Talking";
      await clickAt(100, 50);
      await press(button("New: change the status of Acme"));
      await press(must(menuRows("Change its status")[2], "Won"));
      await eventually(() => expect(document.body.textContent).toContain("It was not changed. Somebody has changed this lead since."));
      await eventually(() => expect(hint()).toContain("Lead: Acme, Talking"));
      value = "Won";
      tell({ app: APP, keys: ["record:leads:other"] });
      await tick(400);
      expect(look.mock.calls.length).toBe(looks + 1);
      tell({ app: APP, keys: [KEY] });
      tell({ app: APP, keys: [KEY] });
      await eventually(() => expect(hint()).toContain("Lead: Acme, Won"));
      expect([look.mock.calls.length, asked().length]).toEqual([looks + 2, before]);
    });

    it("can be looked at and not changed by someone who may only look, and says when it is gone or no longer theirs", async () => {
      may = false;
      await open(teamScope("viewer"), { "a:1": card(RECORD) }, "viewer");
      await eventually(() => expect(painted).toContain("New"));
      await clickAt(100, 50);
      expect([...host.querySelectorAll(".source-way button")].map((b) => b.textContent)).toEqual(["Open in Sales"]);
      is = "gone";
      tell({ app: APP });
      await eventually(() => expect(hint()).toContain("no longer in Sales"));
      is = "closed";
      tell({});
      await eventually(() => expect(hint()).toContain("not shared with you now"));
    });

    it("is found by its name for a shared board, beside the tasks", async () => {
      await open(teamScope("member"));
      await mouse("contextmenu", 700, 500);
      await press(must(menuRows("Board").find((r) => rowLabel(r) === "Add from your apps…"), "the row"));
      await tick(80);
      expect(rows()).toEqual(["Fix login", "Ship it", "Acme"]);
      expect(search().placeholder).toBe("Search tasks and records");
      expect(picker()?.textContent).toContain("From apps your team made");
      await act(async () => { search().value = "acme"; search().dispatchEvent(new Event("input", { bubbles: true })); });
      // Until what was typed is what is listed.
      await tick(300);
      await eventually(() => expect([...document.querySelectorAll(".thing-row")].at(-1)?.textContent).toContain("Lead in Sales · New"));
      await press(must([...document.querySelectorAll<HTMLElement>(".thing-row")].at(-1), "Acme"));
      await eventually(() => expect(shapes().map((s) => readThing(s.thing)?.kind)).toEqual(["record"]));
    });

    it("off, is asked nothing about, and a pasted link stays words", async () => {
      mocks.settings = {};
      await open(teamScope("member"), { "a:1": card(RECORD) });
      await pasteText(LINK);
      expect(look).not.toHaveBeenCalled();
      expect(shapes().map((s) => !!s.thing)).toEqual([true, false]);
    });
  });
});
