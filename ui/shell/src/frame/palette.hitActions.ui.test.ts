// @vitest-environment happy-dom
// What can be done with a found thing from the launcher (palette/hitActions.ts), through the palette as a person uses it: the
// Actions menu, the keys on the row, the questions, the toasts and their Undo, and the floating palette's way of doing it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, contexts, layout, paletteOpen, toasts } from "../state/store";
import { labBar } from "../state/labSignals";
import { shortcutOs } from "../state/shortcuts";
import { formatChord } from "../state/shortcutsModel";
import { must } from "../testSupport";
import { handlePaletteDispatch } from "./commands";
import { Palette } from "./Palette";
import { sidebarCommand } from "./sidebar/commands";

const NOTES = "dev.mini.notes", BOARD = "dev.mini.teamboard", WEB = "dev.mini.browser";
const A = (id: string, appId: string, title: string, sideEffect = "none") => ({ id, appId, appName: title.split(":")[0], title, sideEffect, input: { type: "object", properties: {} } });
const ACTIONS = [
  A("notes.search.v1", NOTES, "Search notes"), A("notes.get.v1", NOTES, "Read a note"), A("notes.update.v1", NOTES, "Update a note", "local"), A("notes.create.v1", NOTES, "Create a note", "local"),
  A("notes.revisions.restore.v1", NOTES, "Restore a version", "local"),
  A("teamboard.tasks.list.v1", BOARD, "List tasks"), A("teamboard.task.update.v1", BOARD, "Update a task", "external"),
  A("browser.tabs.list.v1", WEB, "List tabs"), A("browser.bookmarks.list.v1", WEB, "List bookmarks"), A("browser.bookmark.add.v1", WEB, "Add a bookmark", "local"),
];
const COLUMNS = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
let note: Record<string, unknown> | null;
const answers = (r: { action: string; input?: unknown }): unknown => {
  switch (r.action) {
    case "notes.search.v1": return { notes: [{ id: "n1", title: "Roadmap thoughts", text: "the roadmap", pinned: false }] };
    case "notes.get.v1": if (!note) throw new Error("No note with id n1"); return { note };
    case "notes.update.v1": return { note, undo: { action: "notes.revisions.restore.v1", input: { id: "n1", revisionId: "r1" }, title: "Put the text back" } };
    case "teamboard.tasks.list.v1": return { board: { columns: COLUMNS }, tasks: [{ id: "T-1", title: "Write the roadmap", column: "Doing", columnId: "doing", due: null }] };
    case "browser.tabs.list.v1": return { tabs: [{ id: "t1", title: "Roadmap site", url: "https://roadmap.dev/" }] };
    case "browser.bookmarks.list.v1": return { bookmarks: [{ id: "b1", title: "Roadmap secret", url: "https://hidden.dev/roadmap", private: true }] };
    default: return {};
  }
};
const calls: { action: string; input?: unknown }[] = [];
const wrote = () => calls.filter((c) => !/search|list|get/.test(c.action));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({ recorded: true }), iconUrl: () => "",
    invoke: async (r: { action: string; input?: unknown }) => { calls.push({ action: r.action, input: r.input }); return { status: "ok", invocation: "i", output: answers(r) }; } } };
});
vi.mock("./sidebar/commands", async (orig) => ({ ...(await orig<object>()), sidebarCommand: vi.fn(async (_e: unknown, cmd: string) => (cmd === "close" ? { ok: true, undo: "undoClose" } : { ok: true })) }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const inWorkspace = (workspace: string) => { contexts.value = { active: { workspace }, local: [], accounts: [], orgs: [] } as never; };
const sent: Record<string, unknown>[] = [];
let root: HTMLElement;
let copied: string[];
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Search, open or ask"]'), "the search field");
const active = () => document.activeElement as HTMLInputElement;
const place = () => [...root.querySelectorAll<HTMLElement>("[data-place]")].find((e) => !e.hidden) ?? null;
const menu = () => [...root.querySelectorAll<HTMLElement>('.lp-actions [role="option"]')].map((o) => o.textContent ?? "");
async function type(text: string, el: HTMLInputElement) { el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function key(k: string, o: KeyboardEventInit = {}) { await act(async () => { active().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); }
const chord = (k: string) => key(k, { ctrlKey: true, shiftKey: true, code: `Key${k}` });
/** Search, and put the selection on the row that reads `title`, as the arrow keys would. */
async function on(title: string, query = "roadmap", standalone = false) {
  // The floating palette is a window of the desktop app; what it sends the main window is only watched here.
  if (standalone) vi.stubGlobal("__MINI__", { desktop: true });
  act(() => render(h(Palette, { standalone }), root)); await flush();
  await type(query, field()); await flush(240);
  const row = must([...root.querySelectorAll<HTMLElement>('#pal-list [role="option"]')].find((o) => o.querySelector(".a")?.textContent === title), title);
  act(() => { row.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
  field().focus();
}
const open = async () => { await key("k", { ctrlKey: true }); };
/** Find a row of the Actions menu by typing, and press Return on it. */
const choose = async (words: string) => { await type(words, active()); await key("Enter"); };
const yes = () => act(async () => { must(place()?.querySelector<HTMLButtonElement>(".lp-yes"), "the yes button").click(); });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.stubGlobal("ClipboardItem", undefined);
  copied = []; calls.length = 0; sent.length = 0; toasts.value = []; labBar.value = false;
  note = { id: "n1", text: "# Roadmap\n- one", updatedAt: 7 };
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
  (window as unknown as { ipc?: unknown }).ipc = { postMessage: (m: string) => { sent.push(JSON.parse(m)); } };
  apps.value = [app(NOTES, "Notes"), app(BOARD, "Board"), app(WEB, "Browser")]; layout.value = { mode: 1, items: [] };
  inWorkspace("w1");
  root = document.createElement("div"); document.body.appendChild(root); paletteOpen.value = true;
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; apps.value = []; contexts.value = null; (window as unknown as { ipc?: unknown }).ipc = undefined; vi.unstubAllGlobals(); vi.clearAllMocks(); });
const toastNow = () => must(toasts.value[toasts.value.length - 1], "a toast");

describe("the Actions menu of a found thing", () => {
  it("lists what can be done with it, with its keys, and what takes it away last", async () => {
    await on("Roadmap site"); await open();
    expect(menu()).toEqual(["OpenEnter", `Copy its address${formatChord("Mod+Shift+C", shortcutOs)}`, `Bookmark it${formatChord("Mod+Shift+B", shortcutOs)}`, "Copy as a Markdown link", `Send to…${formatChord("Mod+Shift+S", shortcutOs)}`, "Give it your own word…", "Close it"]);
    expect(root.querySelector(".lp-act.danger")?.textContent).toBe("Close it");
  });
  it("offers nothing that changes anything until it is pressed", async () => {
    await on("Write the roadmap"); await open(); await key("ArrowDown"); await key("Escape");
    expect(wrote()).toEqual([]);
    expect(active()).toBe(field());
  });
});

describe("a board task", () => {
  it("is marked done by its key, after a question, and Undo puts it back where it was", async () => {
    await on("Write the roadmap"); await chord("D");
    expect(place()?.dataset.place).toBe("ask");
    expect(place()?.textContent).toContain("Mark “Write the roadmap” as done?");
    expect(wrote()).toEqual([]);
    await yes(); await flush();
    expect(wrote()).toEqual([{ action: "teamboard.task.update.v1", input: { id: "T-1", column: "done" } }]);
    expect(paletteOpen.value).toBe(false);
    expect(toastNow()).toMatchObject({ text: "Marked “Write the roadmap” as done.", action: "Undo", private: true });
    await act(async () => { toastNow().onAction?.(); }); await flush();
    expect(wrote()[1]).toEqual({ action: "teamboard.task.update.v1", input: { id: "T-1", column: "doing" } });
    expect(toastNow().text).toBe("Put “Write the roadmap” back.");
  });
  it("moves to a column picked from its board's own, by keyboard alone", async () => {
    await on("Write the roadmap"); await open(); await choose("move");
    expect(menu()).toEqual(["To doEnter", "Done"]);
    expect(active().value).toBe("");
    expect(active().getAttribute("aria-label")).toBe("Find a column");
    await choose("to do");
    expect(place()?.textContent).toContain("Move “Write the roadmap” to To do?");
    await yes(); await flush();
    expect(wrote()).toEqual([{ action: "teamboard.task.update.v1", input: { id: "T-1", column: "todo" } }]);
  });
  it("Back from the question changes nothing", async () => {
    await on("Write the roadmap"); await chord("D"); await key("Escape");
    expect(place()).toBeNull();
    expect(field().value).toBe("roadmap");
    expect(wrote()).toEqual([]);
  });
});

describe("a note", () => {
  it("is copied whole by its key, and the launcher closes", async () => {
    await on("Roadmap thoughts"); await chord("C");
    expect(copied).toEqual(["# Roadmap\n- one"]);
    expect(paletteOpen.value).toBe(false);
    expect(toastNow().text).toBe("Copied the note's text.");
  });
  it("that cannot be read copies nothing, says why and leaves the launcher open", async () => {
    note = null;
    await on("Roadmap thoughts"); await chord("C");
    expect(copied).toEqual([]);
    expect(paletteOpen.value).toBe(true);
    expect(toastNow().text).toContain("No note with id n1");
  });
  it("takes a line at its end, with what was there kept and the app's own Undo on the toast", async () => {
    labBar.value = true;
    await on("Roadmap thoughts"); await open(); await choose("add a line");
    expect(place()?.dataset.place).toBe("form");
    await key("Enter");
    expect(place()?.querySelector('[role="alert"]')?.textContent).toContain("Line to add");
    await type("- two", active()); await key("Enter"); await flush();
    expect(wrote()).toEqual([{ action: "notes.update.v1", input: { id: "n1", expectedWorkspace: "w1", text: "# Roadmap\n- one\n- two", expectedUpdatedAt: 7 } }]);
    expect(toastNow()).toMatchObject({ text: "Added a line to “Roadmap thoughts”.", action: "Undo" });
  });
});

describe("a web page", () => {
  it("open in a tab closes as its sidebar row does, with Undo", async () => {
    await on("Roadmap site"); await open(); await choose("close");
    expect(sidebarCommand).toHaveBeenCalledWith(expect.objectContaining({ appId: WEB, id: "t1", kind: "tab" }), "close");
    expect(toastNow()).toMatchObject({ text: "Closed “Roadmap site”.", action: "Undo" });
    expect(wrote()).toEqual([]);
  });
  it("bookmarked in a private tab is never offered to Notes", async () => {
    await on("Roadmap secret"); await open();
    expect(menu().some((t) => t.includes("Save it as a note"))).toBe(false);
  });
});

describe("a workspace left meanwhile", () => {
  it("nothing is done to a thing of the one before, from a menu that is still up", async () => {
    await on("Write the roadmap"); await open();
    act(() => { inWorkspace("w2"); });
    await choose("mark as done");
    expect(place()).toBeNull();
    expect(toastNow().text).toContain("another workspace");
    expect(wrote()).toEqual([]);
  });
});

describe("the floating palette", () => {
  const dispatched = () => sent.filter((m) => m.type === "palette.dispatch").map((m) => m.payload as Record<string, unknown>);
  it("asks by itself and hands the rest over by name; the main window runs it once, with the same words and Undo", async () => {
    await on("Write the roadmap", "roadmap", true); await chord("D"); await yes(); await flush();
    expect(wrote()).toEqual([]);
    const p = must(dispatched()[0], "a hand-over");
    expect(p).toMatchObject({ kind: "hit", verb: "done", asked: true, hit: { ref: "T-1", workspace: "w1" } });
    expect(p.hit).not.toHaveProperty("hay");
    act(() => render(null, root)); // the main window has no floating launcher in it
    handlePaletteDispatch(p);
    await vi.waitFor(() => expect(wrote()).toEqual([{ action: "teamboard.task.update.v1", input: { id: "T-1", column: "done" } }]));
    await vi.waitFor(() => expect(toastNow()).toMatchObject({ text: "Marked “Write the roadmap” as done.", action: "Undo" }));
  });
  it("a hand-over that was not asked, names no verb of the thing or is from another workspace runs nothing", async () => {
    await on("Write the roadmap", "roadmap", true); await chord("D"); await yes();
    const p = must(dispatched()[0], "a hand-over");
    for (const bad of [{ ...p, asked: undefined }, { ...p, verb: "delete" }, { ...p, hit: { ...(p.hit as object), workspace: "w2" } }, { ...p, hit: null }]) { handlePaletteDispatch(bad); await flush(20); }
    expect(wrote()).toEqual([]);
    // The same hand-over as it was sent does run, so each of those was refused.
    handlePaletteDispatch(p);
    await vi.waitFor(() => expect(wrote()).toHaveLength(1));
  });
  it("copies a note by itself", async () => {
    await on("Roadmap thoughts", "roadmap", true); await chord("C");
    expect(copied).toEqual(["# Roadmap\n- one"]);
    expect(dispatched()).toEqual([]);
  });
});
