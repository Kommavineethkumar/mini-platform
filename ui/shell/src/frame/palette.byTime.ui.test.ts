// @vitest-environment happy-dom
// Finding by when in the launcher, as a person does: the phrase is understood, its things lead the list and act as any found
// thing does, nothing found offers a longer time, and every other text is a search as before.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen, toasts } from "../state/store";
import { usageInfo } from "../state/usage";
import { dispatchPalettePayload, paletteSession } from "../state/desktopBridge";
import { Palette } from "./Palette";
import { must } from "../testSupport";

const A = (id: string, appId: string, appName: string, title: string, sideEffect = "none") => ({ id, appId, appName, title, sideEffect, input: { type: "object", properties: {} } });
const ACTIONS = [
  A("notes.list.v1", "dev.mini.notes", "Notes", "List notes"),
  A("notes.search.v1", "dev.mini.notes", "Notes", "Search notes"),
  A("teamboard.tasks.list.v1", "dev.mini.teamboard", "Board", "List tasks"),
  A("teamboard.task.create.v1", "dev.mini.teamboard", "Board", "Add a task", "local"),
  A("teamboard.task.update.v1", "dev.mini.teamboard", "Board", "Update a task", "local"),
  A("schedule.events.list.v1", "dev.mini.schedule", "Schedule", "Read my schedule"),
  A("browser.history.search.v1", "dev.mini.browser", "Browser", "Search history"),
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
const groupRows = () => [...root.querySelectorAll<HTMLElement>('[data-group="launcher:bytime"] [role="option"]')];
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
  const day = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
  answers = {
    "notes.list.v1": { notes: [
      { id: "n1", title: "Kitchen plan", text: "Kitchen plan\ntiles", createdAt: day(20, 9), updatedAt: day(23, 16, 20) },
      { id: "n2", title: "Call with Ana", text: "Call with Ana", createdAt: day(23, 9), updatedAt: day(23, 9) },
      { id: "n3", title: "Older", text: "Older", createdAt: day(18, 9), updatedAt: day(18, 9) },
    ] },
    "notes.search.v1": { notes: [] },
    "teamboard.tasks.list.v1": { board: { workspace: null, columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [{ id: "T1", title: "Send invoice", due: "2026-12-25", column: "To do", columnId: "todo", assignee: null, updatedAt: day(20, 9) }] },
    "schedule.events.list.v1": { events: [], now: "2026-12-24T11:20", truncated: false },
    "browser.history.search.v1": { entries: [] },
  };
  listed = ACTIONS; calls.length = 0; toasts.value = []; usageInfo.value = null; layout.value = { mode: 1, items: [] };
  apps.value = [app("dev.mini.schedule", "Schedule"), app("dev.mini.browser", "Browser"), app("dev.mini.teamboard", "Board"), app("dev.mini.notes", "Notes")] as never;
  paletteSession.value = { shown: true, locked: false, seq: 1 }; paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; apps.value = []; layout.value = { mode: 1, items: [] }; toasts.value = []; vi.useRealTimers(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

const heading = () => root.querySelector('[data-group="launcher:bytime"]')?.getAttribute("aria-label") ?? root.querySelector('[data-group="launcher:bytime"]')?.textContent ?? "";
const subs = () => groupRows().map((x) => x.querySelector(".b")?.textContent ?? x.textContent);

it("lists what is of that time first, says what was understood and when each was, and opens it", async () => {
  await open("notes from yesterday");
  expect(heading()).toContain("Notes from yesterday");
  expect(groupRows().map(title)).toEqual(["Kitchen plan", "Call with Ana"]);
  expect(subs()[0]).toMatch(/Yesterday at 4:20.PM/);
  expect(selected()).toBe("Kitchen plan");
  await key("ArrowDown"); await key("Enter");
  expect(layout.value.items[0]).toMatchObject({ appId: "dev.mini.notes", params: { noteId: "n2" } });
});
it("has the same actions as anything else that is found", async () => {
  await open("tasks due this week");
  expect(groupRows().map(title)).toEqual(["Send invoice"]);
  await key("k", { ctrlKey: true });
  expect([...root.querySelectorAll(".lp-act .t")].map((x) => x.textContent)).toContain("Mark as done");
});
it("picks several of them", async () => {
  await open("notes from yesterday");
  await key("ArrowDown", { shiftKey: true });
  expect(groupRows().filter((x) => x.getAttribute("aria-selected") === "true").map(title)).toEqual(["Kitchen plan", "Call with Ana"]);
});
it("says that there is nothing and looks over a longer time on Return, without leaving the launcher", async () => {
  answers["notes.list.v1"] = { notes: [{ id: "n3", title: "Older", text: "Older", createdAt: new Date(2026, 11, 19, 9).getTime(), updatedAt: new Date(2026, 11, 19, 9).getTime() }] };
  await open("notes from yesterday");
  expect(groupRows().map(title)).toEqual(["Nothing from yesterday. Show the last 7 days"]);
  await key("Enter"); await flush(260);
  expect(paletteOpen.value).toBe(true);
  expect(field().value).toBe("notes last 7 days");
  expect(groupRows().map(title)).toEqual(["Older"]);
});
it("asks nothing more for a text that is no such phrase, or while Mini is locked", async () => {
  await open("kitchen notes");
  expect(groupRows()).toEqual([]);
  expect(did("notes.list.v1")).toEqual([]);
  act(() => render(null, root));
  paletteSession.value = { shown: true, locked: true, seq: 2 };
  await open("notes from yesterday", { standalone: true });
  expect(did("notes.list.v1")).toEqual([]);
});
it("leaves today to the answer about the day", async () => {
  await open("today");
  expect(groupRows()).toEqual([]);
  expect(root.querySelector('[data-group="launcher:glance"]')).not.toBeNull();
});
it("names an app that did not answer, and does not say that there is nothing", async () => {
  answers["notes.list.v1"] = new Error("down");
  await open("notes from yesterday");
  expect(groupRows()).toEqual([]);
  expect(root.querySelector(".pal-notice")?.textContent).toBe("Couldn't search Notes just now, so its results are missing.");
});
it("works in the floating launcher, which hands the thing over", async () => {
  await open("notes from yesterday", { standalone: true });
  await key("Enter"); await flush(20);
  expect(vi.mocked(dispatchPalettePayload)).toHaveBeenCalledWith(expect.objectContaining({ kind: "view", appId: "dev.mini.notes", params: expect.objectContaining({ noteId: "n1" }) }));
});
