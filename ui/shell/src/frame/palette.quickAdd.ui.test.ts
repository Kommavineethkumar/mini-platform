// @vitest-environment happy-dom
// "Quick add" through the palette as a person uses it: a typed sentence becomes a row that says what Mini understood, Return
// makes it, an action that shares asks first, and Tab or the Actions menu opens the parts in a form before anything is made.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, contexts, layout, paletteOpen, toasts } from "../state/store";
import { usageInfo } from "../state/usage";
import { dispatchPalettePayload, paletteSession } from "../state/desktopBridge";
import { handlePaletteDispatch } from "./commands";
import { launcherChanges } from "../state/launcherUndo";
import { Palette } from "./Palette";
import { must } from "../testSupport";

const A = (id: string, appId: string, appName: string, title: string, sideEffect = "local", properties: Record<string, unknown> = {}) => ({ id, appId, appName, title, sideEffect, input: { type: "object", properties } });
const ACTIONS = [
  A("schedule.event.create.v1", "dev.mini.schedule", "Schedule", "Add an event to my schedule"),
  A("platform.reminder.set.v1", "dev.mini.platform", "Platform tools", "Set a reminder", "local", { text: { type: "string" }, at: { type: "string" } }),
  A("teamboard.task.create.v1", "dev.mini.teamboard", "Board", "Create a team board task", "external", { title: { type: "string" } }),
  A("focus.session.start.v1", "dev.mini.focus", "Focus", "Session Start"),
  A("notes.create.v1", "dev.mini.notes", "Notes", "Create a note", "local", { text: { type: "string" } }),
  A("notes.search.v1", "dev.mini.notes", "Notes", "Search notes", "none"),
];
let listed = ACTIONS, notes: unknown[] = [];
let answer: (action: string) => unknown = () => ({});
const calls: { action: string; input: Record<string, unknown> }[] = [];
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => listed, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
    invoke: async (r: { action: string; input: Record<string, unknown> }) => {
      if (r.action === "notes.search.v1") return { status: "ok", invocation: "i", output: { notes } };
      calls.push(r);
      return { status: "ok", invocation: "i", output: answer(r.action) };
    } } };
});
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } });

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
const rows = () => [...root.querySelectorAll<HTMLElement>('[data-group="quick:add"] [role="option"]')];
const title = (el: Element | undefined) => el?.querySelector(".a")?.textContent ?? "";
const selected = () => title(must(root.querySelector('[role="option"][aria-selected="true"]')));
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); };
const set = async (el: HTMLInputElement, v: string) => { el.value = v; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const button = (text: string) => must([...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.startsWith(text) && !b.closest("[hidden]")));
const open = async (typed: string, props: { standalone?: boolean } = {}) => { act(() => render(h(Palette, props), root)); await flush(); await set(field(), typed); await flush(); };

beforeEach(() => {
  // Thursday 24 December 2026, 11:20 where the tests run. Only the clock is held: the palette's own waits go on.
  vi.useFakeTimers({ now: new Date(2026, 11, 24, 11, 20), toFake: ["Date"] });
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  listed = ACTIONS; notes = []; answer = () => ({}); calls.length = 0; toasts.value = []; usageInfo.value = null; layout.value = { mode: 1, items: [] };
  apps.value = [app("dev.mini.schedule", "Schedule"), app("dev.mini.teamboard", "Board"), app("dev.mini.focus", "Focus"), app("dev.mini.notes", "Notes")] as never;
  paletteSession.value = { shown: true, locked: false, seq: 1 }; paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; apps.value = []; layout.value = { mode: 1, items: [] }; toasts.value = []; vi.useRealTimers(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe("a sentence with a time", () => {
  it("is the row Return makes, says what was understood, and opens from the toast", async () => {
    answer = () => ({ created: true, id: "e1", message: "Added. Turn on Remind me before my events in Schedule's settings to get a card." });
    await open("lunch with Sam tomorrow 1pm");
    expect(rows().map(title)).toEqual(["Add to your calendar: Lunch with Sam · Tomorrow, Fri Dec 25, 1:00 to 2:00 PM", "Remind me: Lunch with Sam · Tomorrow, Fri Dec 25, 1:00 PM"]);
    expect(selected()).toBe(title(rows()[0]));
    expect([...root.querySelectorAll(".pal-quick dl > div")].map((d) => [...d.children].map((c) => c.textContent))).toEqual([["What", "Lunch with Sam"], ["When", "Tomorrow, Fri Dec 25, 1:00 to 2:00 PM"], ["How long", "1 hour"]]);
    expect(calls).toEqual([]);
    await key("Enter");
    expect(calls).toEqual([{ action: "schedule.event.create.v1", input: { title: "Lunch with Sam", date: "2026-12-25", time: "13:00", minutes: 60 } }]);
    expect(paletteOpen.value).toBe(false);
    const t = must(toasts.value.at(-1));
    expect([t.text, t.action, t.private]).toEqual(["Added “Lunch with Sam” to your calendar for tomorrow, Fri Dec 25, at 1:00 PM.", "Open", true]);
    act(() => t.onAction?.());
    expect(layout.value.items.map((i) => i.appId)).toEqual(["dev.mini.schedule"]);
  });
  it("says so when the app added nothing", async () => {
    answer = () => ({ created: false, message: "That is already on your schedule." });
    await open("lunch with Sam tomorrow 1pm"); await key("Enter");
    expect(toasts.value.at(-1)).toMatchObject({ text: "That is already on your schedule.", icon: "info" });
  });
  it("lets a reminder be taken back from its toast", async () => {
    answer = (a) => (a.endsWith("set.v1") ? { id: "r1", text: "Call mum", nextAt: 1 } : { removed: true });
    await open("remind me to call mum at 5pm"); await key("Enter");
    expect(calls[0]).toEqual({ action: "platform.reminder.set.v1", input: { text: "Call mum", at: new Date(2026, 11, 24, 17).toISOString() } });
    const t = must(toasts.value.at(-1));
    expect([t.text, t.action]).toEqual(["Mini will remind you today at 5:00 PM: “Call mum”.", "Undo"]);
    // The launcher keeps it too, its name first, until it is taken back.
    expect(launcherChanges.value[0]?.line).toBe("Set the reminder “Call mum”");
    await act(async () => { t.onAction?.(); });
    expect(calls[1]).toEqual({ action: "platform.reminder.remove.v1", input: { id: "r1" } });
    await vi.waitFor(() => expect(launcherChanges.value).toEqual([]));
  });
  it("a task, which others can see, asks first; Escape goes back to the row", async () => {
    answer = () => ({ task: { id: "T-9" } });
    await open("send invoice by friday");
    expect(selected()).toBe("Add to the board: Send invoice · Due tomorrow, Fri Dec 25");
    // The plain row would lose the day.
    expect(root.textContent).not.toContain('Add a board task: "send invoice');
    await key("Enter");
    expect(calls).toEqual([]);
    expect(button("Add the task")).toBeDefined();
    await key("Escape");
    expect(paletteOpen.value).toBe(true);
    await key("Enter");
    await act(async () => { button("Add the task").click(); });
    expect(calls).toEqual([{ action: "teamboard.task.create.v1", input: { title: "Send invoice", due: "2026-12-25" } }]);
    act(() => toasts.value.at(-1)?.onAction?.());
    expect(layout.value.items[0]?.params).toEqual({ task: "T-9", taskId: "T-9" });
  });
});

describe("changing the parts first", () => {
  it("Tab opens them filled in, and what is changed is what is made", async () => {
    await open("standup fri 10:00-10:15 in room 4"); await key("Tab");
    const form = must(root.querySelector<HTMLElement>('[data-place="form"]'));
    const value = (k: string) => must(form.querySelector<HTMLInputElement>(`[data-field="${k}"] input`));
    expect(["what", "day", "time", "minutes", "place"].map((k) => value(k).value)).toEqual(["Standup", "2026-12-25", "10:00", "15", "room 4"]);
    expect([value("day").type, value("time").type]).toEqual(["date", "time"]);
    expect(calls).toEqual([]);
    await set(value("time"), "11:30"); await set(value("minutes"), "20");
    await act(async () => { button("Add it").click(); }); await flush();
    expect(calls).toEqual([{ action: "schedule.event.create.v1", input: { title: "Standup", date: "2026-12-25", time: "11:30", minutes: 20, notes: "Where: room 4" } }]);
  });
  it("is in the row's Actions menu too, and Escape goes back with the words still there", async () => {
    await open("focus 25 min on the report"); await key("k", { ctrlKey: true });
    const item = must([...root.querySelectorAll<HTMLElement>('.lp-actions [role^="menuitem"], .lp-actions [role="option"]')].find((e) => e.textContent?.includes("Change it first")));
    await act(async () => { item.click(); }); await flush();
    expect(root.querySelector('[data-place="form"]')).not.toBeNull();
    await key("Escape");
    expect([root.querySelector('[data-place="form"]'), field().value, document.activeElement]).toEqual([null, "focus 25 min on the report", field()]);
  });
  it("a task changed there still asks before it is shared", async () => {
    await open("send invoice by friday"); await key("Tab");
    await act(async () => { button("Add the task").click(); }); await flush();
    expect(calls).toEqual([]);
    expect(root.querySelector('[data-place="ask"]')?.textContent).toContain("sends data out of Mini");
    await act(async () => { button("Add the task").click(); }); await flush();
    expect(calls).toHaveLength(1);
  });
  it("the form, or its question, goes when another workspace comes to the front", async () => {
    const inWs = (id: string) => ({ active: { workspace: id }, local: [{ id: "one", name: "One" }, { id: "two", name: "Two" }], accounts: [] }) as never, was = contexts.value;
    contexts.value = inWs("one");
    await open("send invoice by friday"); await key("Tab");
    expect(root.querySelector('[data-place="form"]')).not.toBeNull();
    await act(async () => { contexts.value = inWs("two"); });
    await vi.waitFor(async () => { await flush(); expect([root.querySelector("[data-place]") === null, field().value, document.activeElement === field()]).toEqual([true, "send invoice by friday", true]); });
    await key("Tab"); await act(async () => { button("Add the task").click(); }); await flush();
    expect(root.querySelector('[data-place="ask"]')).not.toBeNull();
    await act(async () => { contexts.value = inWs("one"); });
    await vi.waitFor(async () => { await flush(); expect(root.querySelector("[data-place]") === null).toBe(true); });
    expect(calls).toEqual([]);
    contexts.value = was;
  });
  it("a reminder with no time asks for it instead of guessing", async () => {
    await open("remind me to call mum"); await key("Enter");
    expect(calls).toEqual([]);
    const time = must(root.querySelector<HTMLInputElement>('[data-place="form"] [data-field="time"] input'));
    expect([time.value, document.activeElement]).toEqual(["", time]);
    await set(time, "09:00");
    await act(async () => { button("Set it").click(); }); await flush();
    expect(root.querySelector('[data-place="form"] [role="alert"]')?.textContent).toContain("already passed");
    await set(time, "17:00");
    await act(async () => { button("Set it").click(); }); await flush();
    expect(calls).toEqual([{ action: "platform.reminder.set.v1", input: { text: "Call mum", at: new Date(2026, 11, 24, 17).toISOString() } }]);
  });
});

describe("where it does not belong", () => {
  it("a search gets no such row, and neither does an app that is not there", async () => {
    await open("friday notes");
    for (const s of ["may report", "march budget", "sat nav", "3 + 4"]) { await set(field(), s); expect(rows(), s).toEqual([]); }
    act(() => render(null, root));
    listed = ACTIONS.filter((a) => a.appId === "dev.mini.notes");
    await open("lunch with Sam tomorrow 1pm");
    expect(rows()).toEqual([]);
  });
  it("a note called what was typed stays first", async () => {
    notes = [{ id: "n1", title: "Lunch with Sam tomorrow 1pm", text: "x" }];
    await open("lunch with Sam tomorrow 1pm"); await flush(260);
    const all = [...root.querySelectorAll('[role="option"]')].map(title);
    expect(all.indexOf("Lunch with Sam tomorrow 1pm")).toBeLessThan(all.indexOf(title(rows()[0])));
  });
});

describe("in the floating palette", () => {
  it("hands the main window the action and the words to say afterwards", async () => {
    await open("lunch with Sam tomorrow 1pm", { standalone: true }); await key("Enter");
    expect(calls).toEqual([]);
    const sent = must(vi.mocked(dispatchPalettePayload).mock.calls[0]?.[0]);
    expect(sent).toMatchObject({ kind: "action", actionId: "schedule.event.create.v1", quick: { kind: "event", appId: "dev.mini.schedule" } });
    answer = () => ({ created: true, id: "e1" });
    act(() => render(null, root)); // the main window has no floating launcher in it
    await act(async () => { handlePaletteDispatch(sent); }); await flush();
    expect(calls).toHaveLength(1);
    expect(toasts.value.at(-1)).toMatchObject({ text: "Added “Lunch with Sam” to your calendar for tomorrow, Fri Dec 25, at 1:00 PM.", action: "Open" });
  });
  it("changes the parts there too", async () => {
    await open("focus 25 min on the report", { standalone: true }); await key("Tab");
    await set(must(root.querySelector<HTMLInputElement>('[data-place="form"] input[aria-label="Minutes"]')), "50"); await key("Enter");
    expect(vi.mocked(dispatchPalettePayload).mock.calls[0]?.[0]).toMatchObject({ actionId: "focus.session.start.v1", input: { title: "The report", minutes: 50 } });
  });
  it("offers nothing while Mini is locked", async () => {
    paletteSession.value = { shown: true, locked: true, seq: 1 };
    await open("lunch with Sam tomorrow 1pm", { standalone: true });
    expect(rows()).toEqual([]);
  });
});
