// @vitest-environment happy-dom
// Consolidated Palette UI suite (hit actions, picks) using paletteRecallHarness.
import { labBar } from "../state/labSignals";
import { shortcutOs } from "../state/shortcuts";
import { formatChord } from "../state/shortcutsModel";
import { apps, contexts, layout, paletteOpen, toasts, winW } from "../state/store";
import { Palette } from "./Palette";
import { handlePaletteDispatch } from "./commands";
import { sidebarCommand } from "./sidebar/commands";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePaletteRecallEnv, mockApp as app, must, flush } from "./paletteRecall.fixture";

const mockApi = vi.hoisted(() => ({
  actions: async () => [] as unknown[],
  coreSettings: async () => ({}) as Record<string, unknown>,
  saveCoreSettings: async () => ({}) as unknown,
  iconUrl: () => "",
  invoke: async (..._args: unknown[]): Promise<unknown> => ({ status: "ok", invocation: "i", output: {} }),
  usage: async (): Promise<unknown> => ({ enabled: false, proactive: false, apps: [], recent: [] }),
  usageRecord: async (): Promise<unknown> => ({ recorded: true }),
}));

function resetMockApi() {
  mockApi.actions = async () => [];
  mockApi.coreSettings = async () => ({});
  mockApi.saveCoreSettings = async () => ({});
  mockApi.iconUrl = () => "";
  mockApi.invoke = async () => ({ status: "ok", invocation: "i", output: {} });
  mockApi.usage = async () => ({ enabled: false, proactive: false, apps: [], recent: [] });
  mockApi.usageRecord = async () => ({ recorded: true });
}

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      actions: (...a: unknown[]) => (mockApi.actions as (...x: unknown[]) => unknown)(...a),
      coreSettings: (...a: unknown[]) => (mockApi.coreSettings as (...x: unknown[]) => unknown)(...a),
      saveCoreSettings: (...a: unknown[]) => (mockApi.saveCoreSettings as (...x: unknown[]) => unknown)(...a),
      iconUrl: (...a: unknown[]) => (mockApi.iconUrl as (...x: unknown[]) => unknown)(...a),
      invoke: (...a: unknown[]) => (mockApi.invoke as (...x: unknown[]) => unknown)(...a),
      usage: (...a: unknown[]) => (mockApi.usage as (...x: unknown[]) => unknown)(...a),
      usageRecord: (...a: unknown[]) => (mockApi.usageRecord as (...x: unknown[]) => unknown)(...a),
    },
  };
});
vi.mock("./sidebar/commands", async (orig) => ({ ...(await orig<typeof import("./sidebar/commands")>()), sidebarCommand: vi.fn(async (_e: unknown, cmd: string) => (cmd === "close" ? { ok: true, undo: "undoClose" } : { ok: true })) }));

const env = usePaletteRecallEnv();
const { field } = env;
beforeEach(() => { resetMockApi(); });
describe("Palette · hit actions", () => {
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

  const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
  const inWorkspace = (workspace: string) => { contexts.value = { active: { workspace }, local: [], accounts: [], orgs: [] } as never; };
  const sent: Record<string, unknown>[] = [];
  let copied: string[];
  const field = () => must(env.root.querySelector<HTMLInputElement>('input[aria-label="Search, open or ask"]'), "the search field");
  const active = () => document.activeElement as HTMLInputElement;
  const place = () => [...env.root.querySelectorAll<HTMLElement>("[data-place]")].find((e) => !e.hidden) ?? null;
  const menu = () => [...env.root.querySelectorAll<HTMLElement>('.lp-actions [role="option"]')].map((o) => o.textContent ?? "");
  async function type(text: string, el: HTMLInputElement) { el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }
  async function key(k: string, o: KeyboardEventInit = {}) { await act(async () => { active().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); }
  const chord = (k: string) => key(k, { ctrlKey: true, shiftKey: true, code: `Key${k}` });
  /** Search, and put the selection on the row that reads `title`, as the arrow keys would. */
  async function on(title: string, query = "roadmap", standalone = false) {
    // The floating palette is a window of the desktop app; what it sends the main window is only watched here.
    if (standalone) vi.stubGlobal("__MINI__", { desktop: true });
    act(() => render(h(Palette, { standalone }), env.root)); await flush();
    await type(query, field()); await flush(240);
    const row = must([...env.root.querySelectorAll<HTMLElement>('#pal-list [role="option"]')].find((o) => o.querySelector(".a")?.textContent === title), title);
    act(() => { row.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
    field().focus();
  }
  const open = async () => { await key("k", { ctrlKey: true }); };
  /** Find a row of the Actions menu by typing, and press Return on it. */
  const choose = async (words: string) => { await type(words, active()); await key("Enter"); };
  const yes = () => act(async () => { must(place()?.querySelector<HTMLButtonElement>(".lp-yes"), "the yes button").click(); });

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({ recorded: true }), iconUrl: () => "",
      invoke: async (r: { action: string; input?: unknown }) => { calls.push({ action: r.action, input: r.input }); return { status: "ok", invocation: "i", output: answers(r) }; },
    });
  });

  beforeEach(() => {
    vi.stubGlobal("ClipboardItem", undefined);
    copied = []; calls.length = 0; sent.length = 0; toasts.value = []; labBar.value = false;
    note = { id: "n1", text: "# Roadmap\n- one", updatedAt: 7 };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
    (window as unknown as { ipc?: unknown }).ipc = { postMessage: (m: string) => { sent.push(JSON.parse(m)); } };
    apps.value = [app(NOTES, "Notes"), app(BOARD, "Board"), app(WEB, "Browser")]; layout.value = { mode: 1, items: [] };
    inWorkspace("w1");
    paletteOpen.value = true;
  });
  const toastNow = () => must(toasts.value[toasts.value.length - 1], "a toast");

  describe("the Actions menu of a found thing", () => {
    it("lists what can be done with it, with its keys, and what takes it away last", async () => {
      await on("Roadmap site"); await open();
      expect(menu()).toEqual(["OpenEnter", `Copy its address${formatChord("Mod+Shift+C", shortcutOs)}`, `Bookmark it${formatChord("Mod+Shift+B", shortcutOs)}`, "Copy as a Markdown link", `Send to…${formatChord("Mod+Shift+S", shortcutOs)}`, "Give it your own word…", "Close it"]);
      expect(env.root.querySelector(".lp-act.danger")?.textContent).toBe("Close it");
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
      act(() => render(null, env.root)); // the main window has no floating launcher in it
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
});

describe("Palette · picks", () => {
  const NOTES = "dev.mini.notes", BOARD = "dev.mini.teamboard", WEB = "dev.mini.browser", AGENT = "dev.mini.agent";
  const A = (id: string, appId: string, title: string, sideEffect = "none") => ({ id, appId, appName: title.split(":")[0], title, sideEffect, input: { type: "object", properties: {} } });
  const ACTIONS = [
    A("notes.search.v1", NOTES, "Search notes"), A("notes.get.v1", NOTES, "Read a note"), A("notes.update.v1", NOTES, "Update a note", "local"), A("notes.create.v1", NOTES, "Create a note", "local"),
    A("teamboard.tasks.list.v1", BOARD, "List tasks"), A("teamboard.task.update.v1", BOARD, "Update a task", "external"), A("teamboard.task.create.v1", BOARD, "Create a task", "external"),
    A("browser.tabs.list.v1", WEB, "List tabs"), A("browser.history.search.v1", WEB, "Search history"), A("browser.open.v1", WEB, "Open in Browser", "local"),
    A("agent.conversations.search.v1", AGENT, "Search chats"), A("agent.conversations.read.v1", AGENT, "Read a chat"),
  ];
  const COLUMNS = [{ id: "todo", name: "To do" }, { id: "done", name: "Done" }];
  const TASKS = ["Write the roadmap", "Print the roadmap", "Share the roadmap"] as const;
  const has = (q: unknown, title: string) => title.toLowerCase().includes(String(q ?? "").toLowerCase());
  let refuse: string | null;
  const answers = (r: { action: string; input?: Record<string, unknown> }): unknown => {
    const q = r.input?.query ?? r.input?.q ?? "";
    switch (r.action) {
      case "notes.search.v1": return { notes: [{ id: "n1", title: "Roadmap thoughts", pinned: false }, { id: "n2", title: "Venue list", pinned: false }].filter((n) => has(q, n.title)) };
      case "notes.create.v1": return { id: "n9" };
      case "teamboard.tasks.list.v1": return { board: { columns: COLUMNS }, tasks: TASKS.map((title, i) => ({ id: `T-${i + 1}`, title, column: "To do", columnId: "todo", due: null })).filter((t) => has(q, t.title)) };
      case "teamboard.task.update.v1": if (r.input?.id === refuse) throw new Error("Someone else is editing it"); return { task: {} };
      case "browser.tabs.list.v1": return { tabs: [{ id: "t1", title: "Venue one", url: "https://one.dev/" }, { id: "t2", title: "Venue two", url: "https://two.dev/" }] };
      case "browser.history.search.v1": return { entries: [{ title: "Hall prices", url: "https://hall.dev/a" }, { title: "Hall map", url: "https://hall.dev/b" }] };
      case "agent.conversations.search.v1": return { conversations: [{ id: "c1", title: "Secret plan" }] };
      case "agent.conversations.read.v1": throw new Error("That chat was private");
      default: return {};
    }
  };
  const calls: { action: string; input?: unknown }[] = [];
  const wrote = () => calls.filter((c) => /update|create|open/.test(c.action));

  const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
  const inWorkspace = (workspace: string) => { contexts.value = { active: { workspace }, local: [], accounts: [], orgs: [] } as never; };
  const sent: Record<string, unknown>[] = [];
  let copied: string[];
  const field = () => must(env.root.querySelector<HTMLInputElement>('input[aria-label="Search, open or ask"]'), "the search field");
  const active = () => document.activeElement as HTMLInputElement;
  const place = () => [...env.root.querySelectorAll<HTMLElement>("[data-place]")].find((e) => !e.hidden) ?? null;
  const menu = () => [...env.root.querySelectorAll<HTMLElement>('.lp-actions [role="option"] .t')].map((o) => o.textContent ?? "");
  const list = () => must(env.root.querySelector<HTMLElement>("#pal-list"), "the list");
  const rows = () => [...list().querySelectorAll<HTMLElement>('[role="option"]')];
  const named = (r: Element) => r.querySelector(".a")?.textContent ?? "";
  const row = (title: string) => must(rows().find((r) => named(r) === title), title);
  /** What a screen reader hears as selected. */
  const picked = () => rows().filter((r) => r.getAttribute("aria-selected") === "true").map(named);
  const strip = () => env.root.querySelector<HTMLElement>(".pal-picks");
  const foot = () => env.root.querySelector(".pal-foot-main .pal-foot-word")?.textContent;
  async function type(text: string, el: HTMLInputElement) { el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }
  async function key(k: string, o: KeyboardEventInit = {}) {
    const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o });
    await act(async () => { active().dispatchEvent(e); }); await flush();
    return e;
  }
  const chord = (k: string) => key(k, { ctrlKey: true, shiftKey: true, code: `Key${k}` });
  const search = async (q: string) => { await type(q, field()); await flush(240); };
  const at = async (title: string) => { const r = row(title); await act(async () => { r.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); };
  const press = async (title: string, o: MouseEventInit = {}) => { await at(title); const r = row(title); await act(async () => { r.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...o })); }); await flush(); };
  const pick = (title: string) => press(title, { ctrlKey: true });
  async function start(q: string, standalone = false) {
    if (standalone) vi.stubGlobal("__MINI__", { desktop: true });
    act(() => render(h(Palette, { standalone }), env.root)); await flush();
    field().focus();
    await search(q);
  }
  const actions = () => key("k", { ctrlKey: true });
  const choose = async (words: string) => { await type(words, active()); await key("Enter"); };
  const yes = () => act(async () => { must(place()?.querySelector<HTMLButtonElement>(".lp-yes"), "the yes button").click(); });
  const toastNow = () => must(toasts.value[toasts.value.length - 1], "a notice");
  const tasksPicked = async (standalone = false) => { await start("roadmap", standalone); for (const t of TASKS) await pick(t); };

  beforeEach(() => {
    Object.assign(mockApi, {
      actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({ recorded: true }), iconUrl: () => "",
      invoke: async (r: { action: string; input?: Record<string, unknown> }) => { calls.push({ action: r.action, input: r.input }); return { status: "ok", invocation: "i", output: answers(r) }; },
    });
  });

  beforeEach(() => {
    copied = []; calls.length = 0; sent.length = 0; toasts.value = []; labBar.value = false; refuse = null;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
    (window as unknown as { ipc?: unknown }).ipc = { postMessage: (m: string) => { sent.push(JSON.parse(m)); } };
    apps.value = [app(NOTES, "Notes"), app(BOARD, "Board"), app(WEB, "Browser"), app(AGENT, "Agent")]; layout.value = { mode: 1, items: [] };
    inWorkspace("w1"); winW.value = 1600;
    paletteOpen.value = true;
  });

  describe("picking", () => {
    it("with Shift and the arrows takes the rows in and lets them go again, in a list that says so", async () => {
      await start("roadmap"); const found = rows().map(named).filter((t) => has("roadmap", t) && !t.includes('"')), first = must(found[0], "a found row"); await at(first);
      expect(list().getAttribute("aria-multiselectable")).toBeNull();
      await key("ArrowDown", { shiftKey: true }); await key("ArrowDown", { shiftKey: true });
      expect(picked()).toEqual(found.slice(0, 3));
      expect(list().getAttribute("aria-multiselectable")).toBe("true");
      expect(field().getAttribute("aria-activedescendant")).toBe(row(must(found[2], "a third")).id);
      expect(env.root.querySelectorAll(".pal-pick")).toHaveLength(3);
      await key("ArrowUp", { shiftKey: true });
      expect(picked()).toEqual(found.slice(0, 2));
      expect(strip()?.textContent).toContain("2 picked");
    });
    it("by its key and by a press with Ctrl takes one row in or out, and opens nothing", async () => {
      await start("roadmap"); await at("Roadmap thoughts"); await chord("X");
      await press(TASKS[1], { ctrlKey: true });
      expect(picked().sort()).toEqual([TASKS[1], "Roadmap thoughts"].sort());
      expect(active()).toBe(field());
      await at("Roadmap thoughts"); await chord("X");
      expect(picked()).toEqual([TASKS[1]]);
      expect(paletteOpen.value).toBe(true);
      // While something is picked a plain press picks too, so a slip never loses the rest.
      await press("Roadmap thoughts");
      expect(picked()).toHaveLength(2);
    });
    it("never takes a command", async () => {
      await start("roadmap"); await at('Ask the agent: “roadmap”'); await chord("X"); await key("ArrowUp", { shiftKey: true });
      expect(strip()).toBeNull();
      // A press with Shift takes everything found from the last one picked to this one.
      await pick(TASKS[0]); await press(TASKS[2], { shiftKey: true });
      expect(picked().sort()).toEqual([...TASKS, "Roadmap thoughts"].sort());
    });
    it("Mod+A selects the text while there is any left to select, and only then everything found", async () => {
      await start("roadmap"); field().setSelectionRange(7, 7);
      expect((await key("a", { ctrlKey: true })).defaultPrevented).toBe(false);
      expect(strip()).toBeNull();
      field().setSelectionRange(0, 7);
      expect((await key("a", { ctrlKey: true, repeat: true })).defaultPrevented).toBe(false);
      expect((await key("a", { ctrlKey: true })).defaultPrevented).toBe(true);
      expect(picked().sort()).toEqual([...TASKS, "Roadmap thoughts"].sort());
      expect(field().value).toBe("roadmap");
    });
    it("holds over a new search; the strip and its list let one go, and Escape lets all go before it does anything else", async () => {
      await start("roadmap"); await pick(TASKS[0]); await search("venue"); await pick("Venue one"); await pick("Venue list");
      expect(strip()?.textContent).toContain("3 picked");
      act(() => { must(strip()?.querySelector<HTMLButtonElement>(`[aria-label="Let go of ${TASKS[0]}"]`), "the way to let it go").click(); });
      expect(strip()?.textContent).toContain("2 picked");
      act(() => { must(strip()?.querySelector<HTMLButtonElement>(".pal-picks-count"), "the count").click(); }); await flush();
      expect(menu()).toEqual(["Let go of “Venue one”", "Let go of “Venue list”"]);
      await key("Enter"); await key("Enter");
      expect(strip()).toBeNull();
      await pick("Venue one"); await key("Escape");
      expect(strip()).toBeNull();
      expect(field().value).toBe("venue");
      expect(paletteOpen.value).toBe(true);
    });
    it("is let go when another workspace comes to the front", async () => {
      await start("roadmap"); await pick(TASKS[0]);
      act(() => { inWorkspace("w2"); }); await flush();
      expect(strip()).toBeNull();
    });
  });

  describe("done to all of them", () => {
    it("tasks: one question with the number, one notice and one Undo that puts each back", async () => {
      await tasksPicked();
      expect(foot()).toBe("Open all 3");
      await chord("D");
      expect(place()?.textContent).toContain("Mark 3 tasks as done?");
      expect(place()?.textContent).toContain(TASKS[2]);
      expect(wrote()).toEqual([]);
      await yes(); await vi.waitFor(() => expect(toasts.value).toHaveLength(1));
      expect(wrote().map((c) => c.input)).toEqual([1, 2, 3].map((n) => ({ id: `T-${n}`, column: "done" })));
      expect(toastNow()).toMatchObject({ text: "Marked 3 tasks as done.", action: "Undo", private: true });
      await act(async () => { toastNow().onAction?.(); }); await vi.waitFor(() => expect(toastNow().text).toBe("Put 3 tasks back."));
      expect(wrote().slice(3).map((c) => c.input)).toEqual([3, 2, 1].map((n) => ({ id: `T-${n}`, column: "todo" })));
    });
    it("says which one did not work and why, and Undo is for those that did", async () => {
      refuse = "T-2";
      await tasksPicked(); await chord("D"); await yes(); await vi.waitFor(() => expect(toasts.value).toHaveLength(1));
      expect(toastNow()).toMatchObject({ text: `Marked 2 tasks as done. “${TASKS[1]}” was left out: Someone else is editing it.`, action: "Undo" });
      await act(async () => { toastNow().onAction?.(); }); await vi.waitFor(() => expect(toastNow().text).toBe("Put 2 tasks back."));
    });
    it("Back from the question changes nothing and keeps them picked", async () => {
      await tasksPicked(); await chord("D"); await key("Escape");
      expect(place()).toBeNull();
      expect(wrote()).toEqual([]);
      expect(strip()?.textContent).toContain("3 picked");
    });
    it("tabs: closed together, and Undo brings each back", async () => {
      await start("venue"); await pick("Venue one"); await pick("Venue two"); await actions(); await choose("close");
      await vi.waitFor(() => expect(toastNow()).toMatchObject({ text: "Closed 2 tabs.", action: "Undo" }));
      await act(async () => { toastNow().onAction?.(); });
      await vi.waitFor(() => expect(vi.mocked(sidebarCommand).mock.calls.slice(2).map(([e, cmd]) => [e.id, cmd])).toEqual([["t2", "action"], ["t1", "action"]]));
    });
    it("addresses are copied by the same key as one row's", async () => {
      await start("hall"); await pick("Hall prices"); await pick("Hall map"); await chord("C");
      expect(copied).toEqual(["https://hall.dev/a\nhttps://hall.dev/b"]);
      expect(toastNow().text).toBe("Copied 2 addresses.");
    });
    it("things from several searches go into one note, named by the person", async () => {
      await start("venue"); await pick("Venue one"); await pick("Venue list"); await search("hall"); await pick("Hall map"); await actions(); await choose("one note");
      expect(active().value).toMatch(/^Collected /);
      await type("Places to ask", active()); await key("Enter");
      await vi.waitFor(() => expect(toastNow()).toMatchObject({ text: "Put 3 things in “Places to ask”.", action: "Open" }));
      expect(wrote()).toEqual([{ action: "notes.create.v1", input: { text: "Places to ask\n\n- [Venue one](https://one.dev/)\n- [[Venue list]]\n- [Hall map](https://hall.dev/b)", expectedWorkspace: "w1" } }]);
    });
    it("the agent is asked about them with the person's own question, and never about a private chat", async () => {
      await start("secret"); await pick("Secret plan"); await search("hall"); await pick("Hall map"); await key("Enter", { ctrlKey: true });
      expect(field().value).toBe("@Secret plan @Hall map ");
      await type("@Secret plan @Hall map is it far?", field()); await key("Enter");
      await vi.waitFor(() => expect(env.root.textContent).toContain("That chat was private"));
      expect(layout.value.items).toEqual([]);
      await type("@Hall map is it far?", field()); await key("Enter");
      await vi.waitFor(() => expect(layout.value.items[0]).toMatchObject({ appId: AGENT, params: { prompt: "@Hall map is it far?", attachments: [{ kind: "page", label: "Hall map", url: "https://hall.dev/b" }] } }));
    });
    it("Return opens them side by side, and says nothing more when all are on screen", async () => {
      await start("roadmap"); await pick("Roadmap thoughts"); await pick(TASKS[0]); await key("Enter");
      await vi.waitFor(() => expect(layout.value.items.map((i) => i.appId)).toEqual([NOTES, BOARD]));
      expect(paletteOpen.value).toBe(false);
      expect(toasts.value).toEqual([]);
    });
    it("a key of one row does nothing to it when it does not fit all of them", async () => {
      await start("roadmap"); await pick("Roadmap thoughts"); await pick(TASKS[0]); await chord("D"); await chord("R");
      expect(place()).toBeNull();
      expect(toastNow().text).toBe("That does not fit all 2 things picked.");
      expect(wrote()).toEqual([]);
    });
    it("nothing is done to things of a workspace left since, from a menu that is still up", async () => {
      await tasksPicked(); await actions();
      act(() => { inWorkspace("w2"); });
      await choose("mark as done");
      expect(place()).toBeNull();
      expect(wrote()).toEqual([]);
    });
  });

  describe("the floating palette", () => {
    const dispatched = () => sent.filter((m) => m.type === "palette.dispatch").map((m) => m.payload as Record<string, unknown>);
    it("asks by itself and hands them over by name; the main window does it once and says so", async () => {
      await tasksPicked(true); await chord("D"); await yes(); await flush();
      expect(wrote()).toEqual([]);
      const p = must(dispatched()[0], "a hand-over");
      expect(p).toMatchObject({ kind: "hits", verb: "done", asked: true });
      for (const bad of [{ ...p, asked: undefined }, { ...p, verb: "delete" }, { ...p, hits: [] }, { ...p, hits: [null] }]) { handlePaletteDispatch(bad); await flush(20); }
      expect(wrote()).toEqual([]);
      act(() => render(null, env.root)); // the main window has no floating launcher in it
      handlePaletteDispatch(p);
      await vi.waitFor(() => expect(toastNow()).toMatchObject({ text: "Marked 3 tasks as done.", action: "Undo" }));
      expect(wrote()).toHaveLength(3);
    });
  });
});
