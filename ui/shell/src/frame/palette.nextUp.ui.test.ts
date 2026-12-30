// @vitest-environment happy-dom
// Reminders in the launcher, found by their words or by name and dealt with from there, and the one row before anything is typed:
// an event about to start or on now with a call, or a reminder nobody answered.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, contexts, layout, paletteOpen, toasts } from "../state/store";
import { presenting } from "../state/audience";
import { screenShared } from "../state/glanceSafeStore";
import { showNextUp } from "../state/nextUp";
import { waitsAgain, wentOff } from "../state/reminderWent";
import { forgetNextUp } from "./palette/useNextUp";
import { usageInfo } from "../state/usage";
import { dispatchPalettePayload, paletteSession } from "../state/desktopBridge";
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
  A("platform.reminder.set.v1", "dev.mini.platform", "Platform tools", "Set a reminder", "local"),
  A("platform.reminder.remove.v1", "dev.mini.platform", "Platform tools", "Remove a reminder", "local"),
  A("notes.search.v1", "dev.mini.notes", "Notes", "Search notes"),
];
let listed = ACTIONS;
let answers: Record<string, unknown> = {};
const calls: { action: string; input: Record<string, unknown> }[] = [];
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => listed, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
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
const rowsIn = (group: string) => [...root.querySelectorAll<HTMLElement>(`[data-group="${group}"] [role="option"]`)];
const groups = () => [...root.querySelectorAll<HTMLElement>(".palette [data-group]")].map((g) => g.dataset.group);
const next = () => rowsIn("launcher:next");
const menu = async (name: string) => { await key("k", { ctrlKey: true }); await act(async () => { must([...root.querySelectorAll<HTMLElement>(".lp-act")].find((x) => x.querySelector(".t")?.textContent === name)).click(); }); await flush(60); };
const undo = async () => { await act(async () => { must(toasts.value.at(-1)).onAction?.(); }); await flush(20); };
const title = (el: Element | null | undefined) => el?.querySelector(".a")?.textContent ?? "";
const selected = () => title(root.querySelector('[role="option"][aria-selected="true"]'));
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); };
const type = async (v: string) => { const el = field(); el.value = v; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const open = async (typed = "", props: { standalone?: boolean } = {}) => { act(() => render(h(Palette, props), root)); await flush(); if (typed) await type(typed); await flush(260); };
const shut = () => act(() => render(null, root));
const did = (id: string) => calls.filter((c) => c.action === id);

beforeEach(() => {
  // Thursday 24 December 2026, 11:20 where the tests run. Only the clock is held: the palette's own waits go on.
  vi.useFakeTimers({ now: new Date(2026, 11, 24, 11, 20), toFake: ["Date"] });
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  answers = {
    "schedule.events.list.v1": { events: [
      { id: "e1", title: "Design review", start: "2026-12-24T11:28", end: "2026-12-24T12:00", day: "2026-12-24", link: "https://meet.test/x" },
      { id: "e2", title: "Demo", start: "2026-12-25T10:00", end: "2026-12-25T10:30", day: "2026-12-25", notes: "Bring the slides" },
    ], now: "2026-12-24T11:20", truncated: false },
    "teamboard.tasks.list.v1": { board: { workspace: null, columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [{ id: "T1", title: "Send invoice", due: "2026-12-25", column: "To do", columnId: "todo", assignee: null }] },
    "platform.reminder.list.v1": { reminders: [{ id: "r1", text: "Call mum", when: "Once", nextAt: new Date(2026, 11, 25, 9).getTime() }, { id: "r2", text: "5-minute timer is up", when: "Once", nextAt: new Date(2026, 11, 24, 11, 24).getTime() }] },
    "notes.search.v1": { notes: [{ id: "n1", title: "Tomorrow", text: "Tomorrow\nplans" }] },
  };
  forgetNextUp(); showNextUp(true); wentOff.value = []; presenting.value = false; screenShared.value = false;
  listed = ACTIONS; calls.length = 0; toasts.value = []; usageInfo.value = null; layout.value = { mode: 1, items: [] };
  apps.value = [app("dev.mini.schedule", "Schedule"), app("dev.mini.teamboard", "Board"), app("dev.mini.notes", "Notes")] as never;
  paletteSession.value = { shown: true, locked: false, seq: 1 }; paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; apps.value = []; layout.value = { mode: 1, items: [] }; toasts.value = []; vi.useRealTimers(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

const MIN = 60_000, T0 = new Date(2026, 11, 24, 11, 20).getTime();
const events = (...list: object[]) => { answers["schedule.events.list.v1"] = { events: list }; };
const review = { id: "e1", title: "Design review", start: "2026-12-24T11:28", end: "2026-12-24T12:00", day: "2026-12-24", link: "https://meet.test/x" };

describe("reminders by what is typed", () => {
  it("are listed by name with when they come, and Return opens the page at that one", async () => {
    await open("my reminders");
    const rows = rowsIn("launcher:reminders");
    expect(rows.map(title).filter((x) => x !== "Reminders")).toEqual(["5-minute timer", "Call mum"]);
    expect(rows.map((r) => r.textContent).join()).toContain("4 min left");
    expect(rows.map((r) => r.textContent).join()).toContain("Tomorrow at 9:00 AM");
    while (selected() !== "Call mum") await key("ArrowDown");
    await key("Enter");
    expect(paletteOpen.value).toBe(false);
    expect(layout.value.items[0]).toMatchObject({ appId: "core", viewId: "reminders" });
    expect(JSON.stringify(layout.value.items[0])).toContain("r1");
  });
  it("are found by their words, and nothing is asked before something is typed", async () => {
    await open();
    expect(did("platform.reminder.list.v1")).toEqual([]);
    await type("mum"); await flush(260);
    expect(rowsIn("launcher:reminders").map(title)).toEqual(["Call mum"]);
    await type("budget"); await flush(260);
    expect(rowsIn("launcher:reminders")).toEqual([]);
    expect(did("platform.reminder.list.v1")).toHaveLength(1);
  });
  it("are put off, taken off and brought back only by the person's press", async () => {
    await open("mum"); while (selected() !== "Call mum") await key("ArrowDown");
    expect(did("platform.reminder.set.v1")).toEqual([]);
    await menu("Remind me in an hour");
    expect(did("platform.reminder.set.v1").map((c) => c.input)).toEqual([{ id: "r1", text: "Call mum", at: expect.stringMatching(/^2026-12-/) }]);
    expect(Date.parse(must(did("platform.reminder.set.v1")[0]).input.at as string) - T0).toBe(60 * MIN);
    await undo();
    expect(did("platform.reminder.set.v1").at(-1)?.input).toEqual({ id: "r1", text: "Call mum", at: new Date(2026, 11, 25, 9).toISOString() });
    paletteOpen.value = true; shut(); await open("mum"); while (selected() !== "Call mum") await key("ArrowDown");
    await menu("Done, take it off");
    expect(did("platform.reminder.remove.v1").map((c) => c.input)).toEqual([{ id: "r1" }]);
  });
  it("are changed in a form that starts from what they are", async () => {
    await open("mum"); while (selected() !== "Call mum") await key("ArrowDown");
    await menu("Change it…");
    const form = must(root.querySelector<HTMLFormElement>('[data-place="form"] form'));
    expect(must(form.querySelector<HTMLInputElement>("input")).value).toBe("Call mum");
    const what = must(form.querySelector<HTMLInputElement>("input")); what.value = "Call dad";
    await act(async () => { what.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await flush(60);
    expect(did("platform.reminder.set.v1").map((c) => c.input)).toEqual([{ id: "r1", text: "Call dad", at: new Date(2026, 11, 25, 9).toISOString() }]);
  });
  it("go through the main window from the floating launcher, which changes nothing by itself", async () => {
    await open("mum", { standalone: true }); while (selected() !== "Call mum") await key("ArrowDown");
    await menu("Remind me in 10 minutes");
    expect(did("platform.reminder.set.v1")).toEqual([]);
    expect(vi.mocked(dispatchPalettePayload).mock.calls[0]?.[0]).toMatchObject({ kind: "reminder", job: { do: "set", reminder: { id: "r1" }, input: { id: "r1", at: new Date(T0 + 10 * MIN).toISOString() } } });
  });
});

describe("before anything is typed", () => {
  it("says what starts soon; it leads from the first paint once known, and Return joins it", async () => {
    await open(); shut(); await open();
    expect(next().map(title)).toEqual(["Design review starts in 8 min"]);
    expect(groups()[0]).toBe("launcher:next");
    expect(selected()).toBe("Design review starts in 8 min");
    await key("Enter"); await flush(60);
    expect(did("schedule.event.join.v1").map((c) => c.input)).toEqual([{ id: "e1" }]);
  });
  it("opens the event when there is no link, or it is too early to join", async () => {
    events({ ...review, link: undefined }); await open(); shut(); await open(); await key("Enter"); await flush(60);
    expect(did("schedule.event.join.v1")).toEqual([]);
    expect(layout.value.items[0]).toMatchObject({ appId: "dev.mini.schedule", params: { eventId: "e1" } });
  });
  it("comes late without moving the selected row", async () => {
    act(() => render(h(Palette, {}), root)); await flush();
    const was = selected(), at = [...root.querySelectorAll('[role="option"]')].findIndex((o) => o.getAttribute("aria-selected") === "true");
    expect(next()).toEqual([]);
    await flush(260);
    expect(next()).toHaveLength(1);
    expect(selected()).toBe(was);
    expect([...root.querySelectorAll('[role="option"]')].findIndex((o) => o.getAttribute("aria-selected") === "true")).toBe(at);
  });
  it("is not there when nothing matters, and the empty launcher is as it was", async () => {
    showNextUp(false); await open(); const as = root.querySelector('[role="listbox"]')?.textContent; shut();
    expect(did("schedule.events.list.v1")).toEqual([]);
    showNextUp(true); events({ ...review, start: "2026-12-24T14:00", end: "2026-12-24T15:00" });
    await open(); shut(); await open();
    expect(next()).toEqual([]);
    expect(root.querySelector('[role="listbox"]')?.textContent).toBe(as);
  });
  it("is hidden while presenting, sharing the screen, with the switch off, and once something is typed", async () => {
    await open(); shut(); await open(); expect(next()).toHaveLength(1);
    act(() => { presenting.value = true; }); await flush(); expect(next()).toEqual([]);
    act(() => { presenting.value = false; screenShared.value = true; }); await flush(); expect(next()).toEqual([]);
    act(() => { screenShared.value = false; }); await flush(); expect(next()).toHaveLength(1);
    act(() => showNextUp(false)); await flush(); expect(next()).toEqual([]);
    act(() => showNextUp(true)); await type("budget"); await flush(); expect(next()).toEqual([]);
  });
  it("is of the project in front, and not of the one the launcher was opened in before", async () => {
    const at = (project?: string) => { contexts.value = { active: { account: "a", org: "o", workspace: "w", ...(project ? { project } : {}) }, local: [], accounts: [] } as never; };
    at("p1"); await open(); shut(); await open(); expect(next()).toHaveLength(1); shut();
    events(); at("p2"); act(() => render(h(Palette, {}), root)); await flush();
    expect(next()).toEqual([]);
    await flush(260);
    expect(did("schedule.events.list.v1").at(-1)).toMatchObject({ context: { project: "p2" }, input: { to: "2026-12-25" } });
    contexts.value = null;
  });
  it.each(["account", "org"] as const)("does not reuse a known event when only the current %s changes", async (changed) => {
    const at = (account: string, org: string) => {
      contexts.value = { active: { account, org, workspace: "same-space", project: "same-project" }, local: [], accounts: [] } as never;
    };
    try {
      at("person-a", "org-a");
      events({ ...review, title: "Fictional earlier visit", link: undefined });
      await open();
      expect(next().map(title)).toEqual(["Fictional earlier visit starts in 8 min"]);
      shut();
      events({ ...review, title: "Fictional current visit", link: undefined });
      at(changed === "account" ? "person-b" : "person-a", changed === "org" ? "org-b" : "org-a");
      act(() => render(h(Palette, {}), root));
      expect(next()).toEqual([]);
      await flush(); // Let the action catalogue render before the delayed Schedule read, as in open().
      await flush(260);
      expect(next().map(title)).toEqual(["Fictional current visit starts in 8 min"]);
      expect(did("schedule.events.list.v1")).toHaveLength(2);
      expect(did("schedule.event.join.v1")).toEqual([]);
    } finally { contexts.value = null; }
  });
  it("shows nothing and asks nothing in the floating launcher while Mini is locked", async () => {
    paletteSession.value = { shown: true, locked: true, seq: 1 };
    await open("", { standalone: true });
    expect(next()).toEqual([]);
    expect(did("schedule.events.list.v1")).toEqual([]);
  });
  it("shows a reminder nobody answered; Return marks it done, and Undo brings it back", async () => {
    events(); waitsAgain({ text: "Call mum", at: T0 - 5 * MIN });
    await open();
    expect(next().map((r) => r.textContent).join()).toContain("5 min ago");
    await key("Enter"); await flush(60);
    expect(wentOff.value).toEqual([]);
    expect(did("platform.reminder.set.v1")).toEqual([]);
    await undo();
    expect(wentOff.value).toHaveLength(1);
  });
});
