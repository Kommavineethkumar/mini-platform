// @vitest-environment happy-dom
// Several picked things from the launcher to another app ("Send to…", palette/groupSend.ts) or into a question, and the text selected
// in an app into a note or task that is there already (palette/addTo.ts), as a person does it, by the keyboard alone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, contexts, layout, paletteOpen, toasts, winW } from "../state/store";
import { labBar } from "../state/labSignals";
import { must } from "../testSupport";

const NOTES = "dev.mini.notes", BOARD = "dev.mini.teamboard", WEB = "dev.mini.browser", AGENT = "dev.mini.agent", LISTS = "dev.lists";
const A = (id: string, appId: string, title: string, sideEffect = "none") => ({ id, appId, appName: appId, title, sideEffect, input: { type: "object", properties: {} } });
const ACTIONS = [
  A("notes.search.v1", NOTES, "Search notes"), A("notes.get.v1", NOTES, "Read a note"), A("notes.list.v1", NOTES, "List notes"), { ...A("notes.append.v1", NOTES, "Add to a note", "local"), input: { type: "object", required: ["text"], properties: { text: { type: "string" }, id: { type: "string" } } } }, A("notes.append.undo.v1", NOTES, "Take back", "local"),
  A("teamboard.tasks.list.v1", BOARD, "List tasks"), A("teamboard.task.get.v1", BOARD, "Read one task"), A("teamboard.task.update.v1", BOARD, "Update a task", "external"),
  A("browser.history.search.v1", WEB, "Search history"), A("agent.conversations.search.v1", AGENT, "Search chats"), A("agent.conversations.read.v1", AGENT, "Read a chat"),
  A("lists.remove.v1", LISTS, "Remove", "local"),
];
const NOTE_LIST = [{ id: "n1", title: "Venue ideas", text: "Venue ideas\na terrace" }, { id: "n2", title: "Venue budget", text: "Venue budget\nunder 4,000" }, { id: "n3", title: "Groceries", text: "Groceries" }];
const has = (q: unknown, t: string) => t.toLowerCase().includes(String(q ?? "").toLowerCase());
let taskNotes: string;
const answers = (r: { action: string; input?: Record<string, unknown> }): unknown => {
  const q = r.input?.query ?? r.input?.q ?? "";
  switch (r.action) {
    case "notes.search.v1": return { notes: NOTE_LIST.filter((n) => has(q, n.title)) };
    case "notes.list.v1": return { notes: NOTE_LIST };
    case "notes.get.v1": return { note: NOTE_LIST.find((n) => n.id === r.input?.id) };
    case "notes.append.v1": return { id: r.input?.id, created: false, undo: { action: "notes.append.undo.v1", input: { id: r.input?.id, lines: 1 } } };
    case "teamboard.tasks.list.v1": return { board: { columns: [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }] }, tasks: [{ id: "T-1", title: "Book the venue", columnId: "todo", column: "To do", due: null, notes: taskNotes }, { id: "T-2", title: "Old thing", columnId: "done", column: "Done", due: null }].filter((t) => has(q, t.title)) };
    case "teamboard.task.get.v1": return { id: "T-1", title: "Book the venue", notes: taskNotes, text: "", count: 1 };
    case "teamboard.task.update.v1": taskNotes = String(r.input?.notes); return { task: {} };
    case "browser.history.search.v1": return { entries: [{ title: "Venue prices", url: "https://hall.dev/a" }].filter((n) => has(q, n.title)) };
    case "agent.conversations.search.v1": return { conversations: [{ id: "c1", title: "Venue secrets" }].filter((n) => has(q, n.title)) };
    case "agent.conversations.read.v1": throw new Error("That chat was private");
    default: return {};
  }
};
const calls: { action: string; input?: Record<string, unknown> }[] = [];
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({ recorded: true }), iconUrl: () => "",
    invoke: async (r: { action: string; input?: Record<string, unknown> }) => { calls.push({ action: r.action, input: r.input }); return { status: "ok", invocation: "i", output: answers(r) }; } } };
});
vi.mock("./sidebar/commands", async (orig) => ({ ...(await orig<object>()), sidebarCommand: vi.fn(async () => null) }));
const picked = vi.hoisted(() => ({ now: null as null | { kind: "text"; text: string; app: string; appName: string } }));
vi.mock("./palette/early", async (orig) => ({ ...(await orig<object>()), barPicked: () => picked.now }));
const { Palette } = await import("./Palette");
const { IntentChooser, intentAsk } = await import("./IntentChooser");

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const EDITOR = { id: "dev.mini.editor/view:main", appId: "dev.mini.editor", appName: "Editor", title: "Edit as a draft", intent: "share.text", kind: "view", view: "main", icon: "/e.svg" };
const LIST = { id: "dev.lists/lists.add.v1", appId: LISTS, appName: "Lists", title: "Add to a list", intent: "share.text", kind: "action", icon: "/l.svg" };
const delivered: { from: string; intent: string; data: Record<string, unknown>; handler: string }[] = [];
let refuse: string | null, root: HTMLElement, chooser: HTMLElement;
const Shell = () => (paletteOpen.value ? h(Palette, {}) : null);
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const active = () => document.activeElement as HTMLInputElement;
const field = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Search, open or ask"]'), "the search field");
const rows = () => [...root.querySelectorAll<HTMLElement>('#pal-list [role="option"]')];
const menu = () => [...root.querySelectorAll<HTMLElement>('.lp-actions [role="option"] .t')].map((o) => o.textContent ?? "");
const toastNow = () => must(toasts.value.at(-1), "a notice");
async function type(text: string, el = active()) { el.value = text; el.setSelectionRange(text.length, text.length); await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function key(k: string, o: KeyboardEventInit = {}) { await act(async () => { active().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); }
const chord = (k: string) => key(k, { ctrlKey: true, shiftKey: true, code: `Key${k}` });
const search = async (q: string) => { await type(q, field()); await flush(240); };
const at = async (title: string) => { const r = must(rows().find((x) => x.querySelector(".a")?.textContent === title), title); await act(async () => { r.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); };
const pick = async (...titles: string[]) => { for (const t of titles) { await at(t); await chord("X"); } };
async function start(q = "") { act(() => render(h(Shell, {}), root)); await flush(); field().focus(); if (q) await search(q); }
const chooserUp = async () => { await vi.waitFor(() => { expect(intentAsk.value).not.toBeNull(); expect(active().getAttribute("aria-label")).toBe("Find an app"); }); await flush(); };

beforeEach(() => {
  calls.length = 0; delivered.length = 0; toasts.value = []; localStorage.clear(); refuse = null; picked.now = null; taskNotes = "Ask about Friday"; labBar.value = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes("/api/v1/intents?")) return { ok: true, json: async () => ({ handlers: url.includes("share.text") ? [EDITOR, LIST] : [] }) };
    if (!url.endsWith("/api/v1/intents/deliver")) return new Promise(() => {});
    const d = JSON.parse(String(init?.body)); delivered.push(d);
    return { ok: true, json: async () => (d.data.title === refuse ? { ok: false, status: "error", error: { code: "x", message: "The list is full" } } : { ok: true, status: "ok", output: { undo: { action: "lists.remove.v1", input: { title: d.data.title } } } }) };
  }));
  apps.value = [app(NOTES, "Notes"), app(BOARD, "Board"), app(WEB, "Browser"), app(AGENT, "Agent"), app("dev.mini.editor", "Editor"), app(LISTS, "Lists")];
  layout.value = { mode: 1, items: [] }; winW.value = 1600;
  contexts.value = { active: { workspace: "w1" }, local: [], accounts: [], orgs: [] } as never;
  root = document.createElement("div"); chooser = document.createElement("div"); document.body.append(root, chooser); paletteOpen.value = true;
  act(() => render(h(IntentChooser, {}), chooser));
});
afterEach(() => { act(() => { render(null, root); render(null, chooser); }); root.remove(); chooser.remove(); paletteOpen.value = false; intentAsk.value = null; apps.value = []; contexts.value = null; labBar.value = false; vi.unstubAllGlobals(); });

describe("Send to… for several picked things", () => {
  it("reads them on the press only, names them and the private one that stays, and opens one text in an app that takes one", async () => {
    await start("venue"); await pick("Venue ideas", "Venue budget", "Venue prices", "Venue secrets");
    expect(calls.filter((c) => /\.(get|read)\./.test(c.action))).toEqual([]);
    await chord("S"); await chooserUp();
    expect(chooser.textContent).toContain("2 notes and 1 page");
    expect(chooser.textContent).toContain("Venue ideas");
    expect(chooser.textContent).toContain("“Venue secrets” is left out. That chat was private.");
    expect(chooser.querySelector(".ic-how")?.textContent).toBe("Editor gets one text, with a heading for each of the 3.");
    expect(chooser.textContent).not.toContain("Pick several");
    expect(delivered).toEqual([]);
    await key("Enter");
    await vi.waitFor(() => expect(layout.value.items.find((i) => i.appId === "dev.mini.editor")?.params).toEqual({ intent: "share.text", data: { title: "2 notes and 1 page",
      text: "## Venue ideas\n\na terrace\n\nFrom Notes\n\n## Venue budget\n\nunder 4,000\n\nFrom Notes\n\n## Venue prices\n\nhttps://hall.dev/a" } }));
  });
  it("things of one app go as that app", async () => {
    await start("venue"); await pick("Venue ideas", "Venue budget"); await chord("S"); await chooserUp(); await key("Enter");
    await vi.waitFor(() => expect(delivered).toHaveLength(1));
    expect(delivered[0]).toMatchObject({ from: NOTES, handler: EDITOR.id, data: { title: "2 notes" } });
  });
  it("an app that does something at once gets each by itself; what failed is named, and one Undo takes back the rest", async () => {
    refuse = "Venue budget";
    await start("venue"); await pick("Venue ideas", "Venue budget", "Venue prices"); await chord("S"); await chooserUp();
    await key("ArrowDown");
    expect(chooser.querySelector(".ic-how")?.textContent).toBe("Lists gets the 3 one by one.");
    await key("Enter");
    await vi.waitFor(() => expect(toasts.value).toHaveLength(1));
    expect(delivered.map((d) => [d.from, d.data.title])).toEqual([[NOTES, "Venue ideas"], [NOTES, "Venue budget"], [WEB, "Venue prices"]]);
    expect(toastNow()).toMatchObject({ text: "Sent 1 note and 1 page to Lists. “Venue budget” was left out: The list is full.", action: "Undo" });
    await act(async () => { toastNow().onAction?.(); });
    await vi.waitFor(() => expect(calls.filter((c) => c.action === "lists.remove.v1").map((c) => c.input?.title)).toEqual(["Venue prices", "Venue ideas"]));
  });
  it("says so when none of them can go, and shows no chooser", async () => {
    await start("venue"); await pick("Venue secrets"); await chord("S");
    await vi.waitFor(() => expect(toastNow().text).toBe("Nothing was done. “Venue secrets” was left out: That chat was private."));
    expect(intentAsk.value).toBeNull();
  });
  it("Escape in the chooser sends nothing", async () => {
    await start("venue"); await pick("Venue ideas", "Venue budget"); await chord("S"); await chooserUp(); await key("Escape");
    await vi.waitFor(() => expect(intentAsk.value).toBeNull());
    expect(delivered).toEqual([]);
  });
});

it("Mod+Enter puts what is picked into the question, and the keyboard after it", async () => {
  await start("venue"); await pick("Venue ideas", "Venue prices"); await key("Enter", { ctrlKey: true });
  expect(field().value).toBe("@Venue ideas @Venue prices ");
  expect(active()).toBe(field());
  expect(field().selectionStart).toBe(field().value.length);
  expect([...root.querySelectorAll(".pal-picks")]).toEqual([]);
  await type("@Venue ideas @Venue prices which is cheaper?"); await key("Enter");
  await vi.waitFor(() => expect(layout.value.items[0]).toMatchObject({ appId: AGENT, params: { prompt: "@Venue ideas @Venue prices which is cheaper?", attachments: [{ kind: "text", label: "Venue ideas" }, { kind: "page", url: "https://hall.dev/a" }] } }));
});

describe("the text selected in an app", () => {
  beforeEach(() => { labBar.value = true; picked.now = { kind: "text", text: "Hall is free on Friday", app: WEB, appName: "Browser" }; });
  const add = "Add the selected text to a note or task…";
  it("goes into a note chosen by typing, from one row, and Undo takes it out", async () => {
    picked.now = { kind: "text", text: "Hall is free on Friday", app: NOTES, appName: "Notes" };
    layout.value = { mode: 1, items: [{ id: "p1", appId: NOTES, viewId: "main", params: {}, colSpan: 1, minimized: false }], focusedId: "p1" } as never;
    await start(); await at(add);
    expect(rows().map((r) => r.querySelector(".a")?.textContent).filter((t) => t?.includes("to a note"))).toEqual([add]); await key("Enter");
    await vi.waitFor(() => expect(menu()).toEqual(["Venue ideas", "Venue budget", "Groceries", "Task: Book the venue"]));
    await type("groc"); await key("Enter");
    await vi.waitFor(() => expect(toastNow()).toMatchObject({ text: "Added the selected text to “Groceries”.", action: "Undo" }));
    await act(async () => { toastNow().onAction?.(); });
    await vi.waitFor(() => expect(calls.find((c) => c.action === "notes.append.undo.v1")?.input).toEqual({ id: "n3", lines: 1 }));
    expect(calls.find((c) => c.action === "notes.append.v1")?.input).toEqual({ id: "n3", text: "Hall is free on Friday", expectedWorkspace: "w1" });
  });
  it("goes under a task's own notes, after a question, and is not taken back over what somebody wrote since", async () => {
    await start("book the venue"); await at("Book the venue"); await key("k", { ctrlKey: true });
    expect(menu()).toContain("Add the selected text to this task");
    await type("selected text to this"); await key("Enter");
    expect(root.querySelector('[data-place="ask"]')?.textContent).toContain("Add the selected text to the notes of “Book the venue”?");
    expect(taskNotes).toBe("Ask about Friday");
    await act(async () => { must(root.querySelector<HTMLButtonElement>(".lp-yes"), "yes").click(); });
    await vi.waitFor(() => expect(toastNow()).toMatchObject({ action: "Undo" }));
    expect(taskNotes).toBe("Ask about Friday\n\nHall is free on Friday");
    taskNotes += "\nSam: ok";
    await act(async () => { toastNow().onAction?.(); });
    await vi.waitFor(() => expect(toastNow().text).toContain("were changed since"));
    expect(taskNotes).toContain("Sam: ok");
  });
  it("is not offered on a found thing without a selection, nor on one it cannot be added to", async () => {
    await start("venue"); await at("Venue prices"); await key("k", { ctrlKey: true });
    expect(menu().filter((t) => t.startsWith("Add the selected"))).toEqual([]);
    act(() => render(null, root)); picked.now = null; await start("venue");
    expect(rows().map((r) => r.textContent).join()).not.toContain("Add the selected text");
    await at("Venue ideas"); await key("k", { ctrlKey: true });
    expect(menu().filter((t) => t.startsWith("Add the selected"))).toEqual([]);
  });
});
