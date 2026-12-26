// @vitest-environment happy-dom
// Asking the launcher about the day, as a person does: the whole query is the question, the answer leads the list, Return on its
// line opens Schedule on that day, Return on a thing opens the thing, and an ordinary search asks nothing of the calendar.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen, toasts } from "../state/store";
import { presenting } from "../state/audience";
import { usageInfo } from "../state/usage";
import { dispatchPalettePayload, paletteSession } from "../state/desktopBridge";
import { readingAt } from "../state/byTime";
import { Palette } from "./Palette";
import { must } from "../testSupport";

const A = (id: string, appId: string, appName: string, title: string, sideEffect = "none") => ({ id, appId, appName, title, sideEffect, input: { type: "object", properties: {} } });
const ACTIONS = [
  A("schedule.events.list.v1", "dev.mini.schedule", "Schedule", "Read my schedule"),
  A("schedule.event.join.v1", "dev.mini.schedule", "Schedule", "Join a meeting", "local"),
  A("schedule.event.create.v1", "dev.mini.schedule", "Schedule", "Add an event", "local"),
  A("teamboard.tasks.list.v1", "dev.mini.teamboard", "Board", "List tasks"),
  A("teamboard.task.update.v1", "dev.mini.teamboard", "Board", "Update a task", "local"),
  A("platform.reminder.list.v1", "dev.mini.platform", "Platform tools", "List reminders"),
  A("platform.reminder.remove.v1", "dev.mini.platform", "Platform tools", "Remove a reminder", "local"),
  A("notes.search.v1", "dev.mini.notes", "Notes", "Search notes"),
];
let listed = ACTIONS;
let settings: Record<string, unknown> = {};
let answers: Record<string, unknown> = {};
const calls: { action: string; input: Record<string, unknown> }[] = [];
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => listed, coreSettings: async () => settings, saveCoreSettings: async () => ({}), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
    invoke: async (r: { action: string; input: Record<string, unknown> }) => {
      calls.push(r);
      const out = answers[r.action];
      if (out instanceof Error) throw out;
      return { status: "ok", invocation: "i", output: out ?? {} };
    } } };
});
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } });

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
const groupRows = () => [...root.querySelectorAll<HTMLElement>('[data-group="launcher:glance"] [role="option"]')];
const title = (el: Element | null | undefined) => el?.querySelector(".a")?.textContent ?? "";
const selected = () => title(root.querySelector('[role="option"][aria-selected="true"]'));
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); };
const type = async (v: string) => { const el = field(); el.value = v; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const open = async (typed: string, props: { standalone?: boolean } = {}) => { act(() => render(h(Palette, props), root)); await flush(); await type(typed); await flush(260); };
const did = (id: string) => calls.filter((c) => c.action === id);

beforeEach(() => {
  // Thursday 24 December 2026, 11:20 where the tests run. Only the clock is held: the palette's own waits go on.
  vi.useFakeTimers({ now: new Date(2026, 11, 24, 11, 20), toFake: ["Date"] });
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  answers = {
    "schedule.events.list.v1": { events: [
      { id: "e1", title: "Design review", start: "2026-12-24T11:25", end: "2026-12-24T12:00", day: "2026-12-24", link: "https://meet.test/x" },
      { id: "e2", title: "Demo", start: "2026-12-25T10:00", end: "2026-12-25T10:30", day: "2026-12-25", notes: "Bring the slides" },
    ], now: "2026-12-24T11:20", truncated: false },
    "teamboard.tasks.list.v1": { board: { workspace: null, columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [{ id: "T1", title: "Send invoice", due: "2026-12-25", column: "To do", columnId: "todo", assignee: null }] },
    "platform.reminder.list.v1": { reminders: [{ id: "r1", text: "Call mum", when: "Once", nextAt: new Date(2026, 11, 25, 17).getTime() }] },
    "notes.search.v1": { notes: [{ id: "n1", title: "Tomorrow", text: "Tomorrow\nplans" }] },
  };
  listed = ACTIONS; calls.length = 0; toasts.value = []; usageInfo.value = null; layout.value = { mode: 1, items: [] };
  apps.value = [app("dev.mini.schedule", "Schedule"), app("dev.mini.teamboard", "Board"), app("dev.mini.notes", "Notes")] as never;
  paletteSession.value = { shown: true, locked: false, seq: 1 }; paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; apps.value = []; layout.value = { mode: 1, items: [] }; toasts.value = []; vi.useRealTimers(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe("a day", () => {
  it("leads the list with a line and its things, and a note of that name is still found", async () => {
    await open("tomorrow");
    expect(groupRows().map(title)).toEqual(["Tomorrow: 1 event, 1 task due, 1 reminder", "Send invoice", "Demo", "Call mum"]);
    expect(selected()).toBe("Tomorrow: 1 event, 1 task due, 1 reminder");
    expect([...root.querySelectorAll('[role="option"]')].filter((o) => !groupRows().includes(o as HTMLElement)).map(title)).toContain("Tomorrow");
    // Each is in the list once, though the search finds tomorrow's events too.
    expect([...root.querySelectorAll('[role="option"]')].filter((o) => title(o) === "Demo")).toHaveLength(1);
    expect([...root.querySelectorAll(".pal-glance li")].map((l) => l.querySelector(".pal-glance-when")?.textContent)).toEqual(["Due", "10:00 AM", "5:00 PM"]);
  });
  it("next week starts on the day this person's week starts, as when finding by time", async () => {
    const start = readingAt(Date.now()).weekStart;
    // The tests' own device starts it on a Sunday, which is what tells this from always Monday.
    expect(start).toBe(0);
    await open("next week");
    expect(did("schedule.events.list.v1").map((c) => c.input.from)).toContain("2026-12-27");
  });
  it("Return on the line opens Schedule on that day, and on a thing the thing", async () => {
    await open("tomorrow"); await key("Enter");
    expect(paletteOpen.value).toBe(false);
    expect(layout.value.items[0]).toMatchObject({ appId: "dev.mini.schedule", params: { day: "2026-12-25", at: new Date(2026, 11, 24, 11, 20).getTime() } });
    paletteOpen.value = true; layout.value = { mode: 1, items: [] };
    await type("tomorrow"); await flush(260); await key("ArrowDown"); await key("Enter");
    expect(layout.value.items[0]).toMatchObject({ appId: "dev.mini.teamboard", params: { task: "T1" } });
  });
  it("a task's Actions menu can mark it done from here", async () => {
    await open("tomorrow"); await key("ArrowDown"); await key("k", { ctrlKey: true });
    const names = [...root.querySelectorAll(".lp-act .t")].map((x) => x.textContent);
    expect(names).toContain("Mark as done");
    expect(names).toContain("Due today");
  });
  it("a reminder opens in Reminders by Return, and is taken off from its Actions menu", async () => {
    await open("tomorrow");
    for (let i = 0; i < 3; i++) await key("ArrowDown");
    expect(selected()).toBe("Call mum");
    await key("k", { ctrlKey: true });
    await act(async () => { must([...root.querySelectorAll<HTMLElement>(".lp-act")].find((x) => x.textContent?.startsWith("Done, take it off"))).click(); }); await flush(60);
    expect(did("platform.reminder.remove.v1").map((c) => c.input)).toEqual([{ id: "r1" }]);
    expect(toasts.value.at(-1)).toMatchObject({ text: "Reminder taken off", action: "Undo" });
    paletteOpen.value = true;
    while (selected() !== "Call mum") await key("ArrowDown");
    await key("Enter");
    expect(layout.value.items[0]).toMatchObject({ appId: "core", viewId: "reminders" });
    expect(did("platform.reminder.remove.v1")).toHaveLength(1);
  });
  it("names an app that did not answer once, in the search's own notice", async () => {
    answers["schedule.events.list.v1"] = new Error("down");
    await open("tomorrow");
    expect(title(groupRows()[0])).toBe("Tomorrow: 1 task due, 1 reminder");
    expect(root.querySelector(".pal-notice")?.textContent).toBe("Couldn't search Schedule just now, so its results are missing.");
  });
});

describe("what's next", () => {
  it("joins the call only on the person's press", async () => {
    answers["schedule.event.join.v1"] = { joined: true };
    await open("what's next");
    expect(groupRows().map(title)).toEqual(["Next: Design review in 5 minutes", "Join Design review", "Design review", "Send invoice", "Call mum"]);
    expect(did("schedule.event.join.v1")).toEqual([]);
    await key("ArrowDown"); await key("Enter");
    expect(did("schedule.event.join.v1").map((c) => c.input)).toEqual([{ id: "e1" }]);
    expect(toasts.value.at(-1)?.text).toBe("Joining “Design review”.");
  });
});

describe("staying out of the way", () => {
  it("asks for nothing with nothing typed, for a search, or while Mini is locked", async () => {
    const asked = () => did("platform.reminder.list.v1").length;
    await open(""); expect([asked(), groupRows().length]).toEqual([0, 0]);
    await type("tomorrow plan"); await flush(260); expect(groupRows()).toHaveLength(0); calls.length = 0;
    act(() => render(null, root));
    paletteSession.value = { shown: true, locked: true, seq: 2 };
    await open("tomorrow", { standalone: true });
    expect([asked(), groupRows().length]).toEqual([0, 0]);
  });
  it("a sentence that makes something is still that", async () => {
    await open("lunch tomorrow 1pm");
    expect(groupRows()).toEqual([]);
    expect(selected()).toContain("Add to your calendar: Lunch");
  });
  it("is an ordinary search where no app has a day to tell", async () => {
    listed = ACTIONS.filter((a) => a.appId === "dev.mini.notes");
    await open("tomorrow");
    expect(groupRows()).toEqual([]);
    expect(selected()).toBe("Tomorrow");
  });
  it("the floating launcher hands the opening to the main window", async () => {
    await open("tomorrow", { standalone: true }); await key("Enter");
    expect(vi.mocked(dispatchPalettePayload).mock.calls.at(-1)?.[0]).toMatchObject({ kind: "view", appId: "dev.mini.schedule", params: { day: "2026-12-25" } });
  });
});

describe("while others may see the screen", () => {
  beforeEach(() => { answers["schedule.events.list.v1"] = { events: [{ id: "d", title: "Doctor", start: "2026-12-25T10:00", end: "2026-12-25T10:30", day: "2026-12-25", private: true }] }; answers["teamboard.tasks.list.v1"] = {}; answers["platform.reminder.list.v1"] = {}; });
  afterEach(() => { presenting.value = false; });
  it("what only the person can see is in no list, by its words, by its day or by when", async () => {
    presenting.value = true;
    await open("doctor"); await flush(100);
    expect(root.textContent).not.toContain("Doctor");
    for (const typed of ["tomorrow", "meetings tomorrow", "open doctor"]) { await type(typed); await flush(300); expect(root.textContent).not.toContain("Doctor"); }
    await type("doctor"); await flush(300);
    act(() => { presenting.value = false; }); await flush(20);
    expect([...root.querySelectorAll('[role="option"]')].map(title)).toContain("Doctor");
  });
  it("the floating launcher, which hears no change of the switch, reads it as it is shown", async () => {
    settings = { "privacy.presenting": true };
    await open("doctor", { standalone: true }); await flush(100);
    expect(root.textContent).not.toContain("Doctor");
    act(() => render(null, root)); settings = {};
    await open("doctor", { standalone: true }); await flush(100);
    expect(root.textContent).toContain("Doctor");
  });
});
