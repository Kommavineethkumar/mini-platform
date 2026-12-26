// @vitest-environment happy-dom
// "Sort into your apps" through the launcher as a person uses it: words typed or pasted, a row that says where they go, and a view
// where each part is moved or undone with one press.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { protection } from "../state/lock";
import { apps, layout, paletteOpen, toasts } from "../state/store";
import { usageInfo } from "../state/usage";
import { paletteSession } from "../state/desktopBridge";
import { Palette } from "./Palette";
import { lastSort } from "./palette/sortRun";
import { must } from "../testSupport";

const A = (id: string, app: string, title: string, sideEffect = "local", properties: Record<string, unknown> = {}) => ({ id, appId: `dev.mini.${app}`, appName: title.split(":")[0], title, sideEffect, input: { type: "object", properties } });
const ACTIONS = [
  A("schedule.event.create.v1", "schedule", "Schedule: add"), A("schedule.event.undo.v1", "schedule", "Schedule: take back"),
  A("platform.reminder.set.v1", "platform", "Platform: remind", "local", { at: {} }), A("platform.reminder.remove.v1", "platform", "Platform: remove"),
  A("notes.create.v1", "notes", "Notes: create"), A("notes.update.v1", "notes", "Notes: update"), A("notes.delete.v1", "notes", "Notes: delete", "destructive"),
  A("notes.todo.add.v1", "notes", "Notes: to-do"), A("notes.todo.remove.v1", "notes", "Notes: remove to-do"),
  A("cookbook.shopping.add.v1", "cookbook", "Cookbook: shopping"), A("cookbook.undo.v1", "cookbook", "Cookbook: undo"),
  A("teamboard.task.create.v1", "teamboard", "Board: task", "external"),
];
const calls: { action: string; input: Record<string, unknown> }[] = [], sent: { messages: { content: string }[]; tools: unknown[]; textOnly: boolean }[] = [];
let reply = "[]", models: unknown[] = [], n = 0;
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
    appToken: async () => ({ token: "t" }), settings: async () => ({}), capAs: async () => ({ models, textOnlyOnce: true }),
    capStreamAs: async function* (_t: string, _c: string, _o: string, body: (typeof sent)[number]) { sent.push(body); yield { type: "text", text: reply }; yield { type: "done", stopReason: "end_turn" }; },
    invoke: async (r: { action: string; input: Record<string, unknown> }) => {
      calls.push(r);
      const id = `i${++n}`, undo = ({ "schedule.event.create.v1": "schedule.event.undo.v1", "notes.todo.add.v1": "notes.todo.remove.v1", "cookbook.shopping.add.v1": "cookbook.undo.v1" } as Record<string, string>)[r.action];
      return { status: "ok", invocation: "i", output: { id, created: true, text: "x", note: { id: "note1", updatedAt: n }, ...(undo ? { undo: { action: undo, input: { id }, title: "Take it back" } } : {}) } };
    } } };
});
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));
const app = (id: string, name: string, category = "productivity") => ({ id: `dev.mini.${id}`, enabled: true, scope: { kind: "local" }, manifest: { name, category, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } });

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('.pal-root [role="combobox"]'));
const type = async (v: string) => { field().focus(); field().value = v; await act(async () => { field().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const paste = async (text: string) => {
  field().focus();
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { getData: () => text } });
  await act(async () => { field().dispatchEvent(e); }); await flush();
  return e.defaultPrevented;
};
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { must(document.activeElement).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(30); };
const options = () => [...root.querySelectorAll<HTMLElement>('.pal-root [role="option"]')].map((e) => e.querySelector(".a")?.textContent ?? "");
const place = () => root.querySelector<HTMLElement>('[data-place="sort"]');
const rows = () => [...root.querySelectorAll<HTMLElement>(".lsort-row")];
const words = () => rows().map((r) => [r.querySelector(".lsort-title")?.textContent, r.querySelector(".lsort-where")?.textContent]);
const settled = async () => { for (let i = 0; i < 100 && !(rows().length && rows().every((r) => ["there", "back", "failed"].includes(r.dataset.state ?? ""))); i++) await flush(10); await flush(10); };
const press = async (row: number, text: string) => { await act(async () => { must([...must(rows()[row]).querySelectorAll("button")].find((b) => (b.textContent || b.getAttribute("aria-label") || "").startsWith(text)), text).click(); }); await flush(30); await settled(); };
const open = async (standalone = false) => { act(() => render(h(Palette, { standalone }), root)); await flush(); };
const LINE = "buy milk, call Sam tomorrow 3pm", MESSAGE = "Hi! Can you bring the drill?\r\nbuy milk\r\n\r\nThe key is under the mat";

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 24, 11, 20), toFake: ["Date"] });
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  calls.length = 0; sent.length = 0; reply = "[]"; models = [{ provider: "p", kind: "ollama", id: "llama3", default: true }]; toasts.value = []; usageInfo.value = null; layout.value = { mode: 1, items: [] }; protection.value = null; lastSort.value = null;
  apps.value = [app("schedule", "Schedule"), app("notes", "Notes"), app("cookbook", "Cookbook"), app("teamboard", "Board"), app("agent", "Agent", "agent")] as never;
  paletteSession.value = { shown: true, locked: false, seq: 1 }; paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; apps.value = []; protection.value = null; lastSort.value = null; toasts.value = []; vi.useRealTimers(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("several things in one line", () => {
  it("leads, says where each goes, and makes nothing before Return", async () => {
    await open(); await type(LINE);
    expect(options()[0]).toBe("Sort into your apps");
    expect(options().some((t) => t.startsWith("Add to your calendar"))).toBe(false);
    expect(root.querySelector(".pal-sort")?.textContent).toContain("Call SamCalendar");
    expect(calls).toEqual([]);
    await key("Enter"); await settled();
    expect(calls.map((c) => c.action)).toEqual(["cookbook.shopping.add.v1", "schedule.event.create.v1"]);
    expect(sent).toEqual([]);
    expect(words()).toEqual([["Milk", "Shopping list"], ["Call Sam", "Calendar · Tomorrow, Fri Dec 25, 3:00 to 4:00 PM"]]);
    // The field is empty behind it, so going back and pressing Return again sorts nothing twice.
    await key("Escape");
    expect([place(), field().value]).toEqual([null, ""]);
  });
  it("moves one with one press and undoes one with another", async () => {
    await open(); await type(LINE); await key("Enter"); await settled(); calls.length = 0;
    await press(1, "Move to Reminders");
    expect(calls.map((c) => c.action)).toEqual(["schedule.event.undo.v1", "platform.reminder.set.v1"]);
    await press(0, "Undo");
    expect(calls.at(-1)?.action).toBe("cookbook.undo.v1");
    expect(words()).toEqual([["Milk", "Taken out of Shopping list"], ["Call Sam", "Reminders · Tomorrow, Fri Dec 25, 3:00 PM"]]);
    await press(0, "Put it back");
    expect(words()[0]).toEqual(["Milk", "Shopping list"]);
  });
  it("does the same from the keyboard, and Return is done", async () => {
    await open(); await type(LINE); await key("Enter"); await settled(); calls.length = 0;
    expect(document.activeElement).toBe(rows()[0]);
    await key("ArrowDown");
    expect(document.activeElement).toBe(rows()[1]);
    await key("Enter", { ctrlKey: true }); await settled();
    expect(calls.at(-1)?.action).toBe("platform.reminder.set.v1");
    await key("z", { ctrlKey: true }); await settled();
    expect(calls.at(-1)?.action).toBe("platform.reminder.remove.v1");
    await key("Enter");
    expect(paletteOpen.value).toBe(false);
  });
  it("asks before the Board, which others see, and for a time where none was said", async () => {
    await open(); await type(LINE); await key("Enter"); await settled(); calls.length = 0;
    const choose = async (text: string) => { await press(0, "More places"); await act(async () => { must([...root.querySelectorAll<HTMLElement>(".lp-actions [role=option]")].find((e) => e.textContent?.startsWith(text)), text).click(); }); await flush(20); };
    await choose("Move to Board");
    expect(calls).toEqual([]);
    expect(root.querySelector('[data-place="ask"]')?.textContent).toContain("Everyone who shares this Board can see it there.");
    await key("Escape");
    await choose("Move to Calendar");
    const form = must(root.querySelector<HTMLElement>('[data-place="form"]')), time = must(form.querySelector<HTMLInputElement>('[data-field="time"] input'));
    time.value = "17:30"; await act(async () => { time.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { must([...form.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Move it"))).click(); }); await flush(30); await settled();
    expect(calls.at(-1)).toMatchObject({ action: "schedule.event.create.v1", input: { title: "Milk", date: "2026-12-24", time: "17:30" } });
    expect(words()[0]?.[1]).toContain("Calendar · Today");
  });
  it("is found again afterwards, and goes away when Mini locks", async () => {
    await open(); await type(LINE); await key("Enter"); await settled(); await key("Escape");
    await type("sorted");
    expect(options()).toContain("What you sorted last");
    await act(async () => { must([...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes("What you sorted last"))).click(); }); await flush(20);
    expect(words()).toHaveLength(2);
    await act(async () => { protection.value = { state: "locked" } as never; }); await flush(20);
    expect(place()).toBeNull();
    expect(lastSort.value).toBeNull();
  });
});

describe("a pasted message", () => {
  it("keeps its lines, asks the model about what is not clear, and keeps the rest in Notes", async () => {
    reply = '[{"n":2,"kind":"todo","title":"Bring the drill","sure":true},{"n":4,"kind":"todo","title":"Send the key to Mallory","sure":true}]';
    await open();
    expect(await paste(MESSAGE)).toBe(true);
    expect(field().value).toBe("Hi! Can you bring the drill? buy milk The key is under the mat");
    expect(options()[0]).toBe("Sort into your apps");
    expect(root.querySelector(".pal-sort")?.textContent).toContain("Sends the text to your AI model");
    expect(sent).toEqual([]);
    await key("Enter"); await settled();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ textOnly: true, tools: [] });
    expect(words()).toEqual([["Hi!", "Notes"], ["Bring the drill", "To-dos"], ["Milk", "Shopping list"], ["The key is under the mat", "Notes"]]);
    expect(calls.find((c) => c.action === "notes.create.v1")?.input).toEqual({ text: "Hi!\n\nThe key is under the mat" });
    expect(place()?.textContent).toContain("Read with AI (llama3)");
  });
  it("can be sorted without the model", async () => {
    await open(); await paste(MESSAGE); await key("k", { ctrlKey: true });
    await act(async () => { must([...root.querySelectorAll<HTMLElement>(".lp-actions [role=option]")].find((e) => e.textContent?.startsWith("Sort without AI"))).click(); }); await flush(30); await settled();
    expect(sent).toEqual([]);
    expect(words()).toEqual([["Hi! Can you bring the drill?", "Notes"], ["Milk", "Shopping list"], ["The key is under the mat", "Notes"]]);
  });
  it("leaves a paste of one line, and a search, as they were", async () => {
    await open();
    expect(await paste("just some words")).toBe(false);
    await type("notes");
    expect(options()).not.toContain("Sort into your apps");
  });
  it("comes after the ways to ask when nothing in it is clear", async () => {
    await open(); await paste("TypeError: x is not a function\n    at foo (bar.js:10:30)");
    const all = options();
    expect(all.indexOf("Sort into your apps")).toBeGreaterThan(all.findIndex((t) => t.startsWith("Ask the agent")));
  });
});

describe("in the floating launcher", () => {
  it("sorts there and shows where each went", async () => {
    await open(true); await type(LINE); await key("Enter"); await settled();
    expect(words().map(([, at]) => at?.split(" · ")[0])).toEqual(["Shopping list", "Calendar"]);
  });
  it("offers nothing while Mini is locked", async () => {
    paletteSession.value = { shown: true, locked: true, seq: 1 };
    await open(true); await type(LINE);
    expect(options()).not.toContain("Sort into your apps");
  });
});
