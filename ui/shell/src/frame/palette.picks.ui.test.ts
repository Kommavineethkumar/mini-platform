// @vitest-environment happy-dom
// Several found things picked at once in the launcher (palette/Picks.tsx), as a person uses it: the keys and presses that pick, what
// stays picked over a new search, what Return, the Actions menu and Escape then do, and one question, one notice and one Undo for
// the whole group (palette/groupMenu.ts, groupRun.ts), in the window and from the floating palette.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, contexts, layout, paletteOpen, toasts, winW } from "../state/store";
import { labBar } from "../state/labSignals";
import { must } from "../testSupport";
import { handlePaletteDispatch } from "./commands";
import { Palette } from "./Palette";
import { sidebarCommand } from "./sidebar/commands";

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
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: true, apps: [] }), usageRecord: async () => ({ recorded: true }), iconUrl: () => "",
    invoke: async (r: { action: string; input?: Record<string, unknown> }) => { calls.push({ action: r.action, input: r.input }); return { status: "ok", invocation: "i", output: answers(r) }; } } };
});
vi.mock("./sidebar/commands", async (orig) => ({ ...(await orig<object>()), sidebarCommand: vi.fn(async (_e: unknown, cmd: string) => (cmd === "close" ? { ok: true, undo: "undoClose" } : { ok: true })) }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const inWorkspace = (workspace: string) => { contexts.value = { active: { workspace }, local: [], accounts: [], orgs: [] } as never; };
const sent: Record<string, unknown>[] = [];
let root: HTMLElement;
let copied: string[];
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const field = () => must(root.querySelector<HTMLInputElement>('input[aria-label="Search, open or ask"]'), "the search field");
const active = () => document.activeElement as HTMLInputElement;
const place = () => [...root.querySelectorAll<HTMLElement>("[data-place]")].find((e) => !e.hidden) ?? null;
const menu = () => [...root.querySelectorAll<HTMLElement>('.lp-actions [role="option"] .t')].map((o) => o.textContent ?? "");
const list = () => must(root.querySelector<HTMLElement>("#pal-list"), "the list");
const rows = () => [...list().querySelectorAll<HTMLElement>('[role="option"]')];
const named = (r: Element) => r.querySelector(".a")?.textContent ?? "";
const row = (title: string) => must(rows().find((r) => named(r) === title), title);
/** What a screen reader hears as selected. */
const picked = () => rows().filter((r) => r.getAttribute("aria-selected") === "true").map(named);
const strip = () => root.querySelector<HTMLElement>(".pal-picks");
const foot = () => root.querySelector(".pal-foot-main .pal-foot-word")?.textContent;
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
  act(() => render(h(Palette, { standalone }), root)); await flush();
  field().focus();
  await search(q);
}
const actions = () => key("k", { ctrlKey: true });
const choose = async (words: string) => { await type(words, active()); await key("Enter"); };
const yes = () => act(async () => { must(place()?.querySelector<HTMLButtonElement>(".lp-yes"), "the yes button").click(); });
const toastNow = () => must(toasts.value[toasts.value.length - 1], "a notice");
const tasksPicked = async (standalone = false) => { await start("roadmap", standalone); for (const t of TASKS) await pick(t); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  copied = []; calls.length = 0; sent.length = 0; toasts.value = []; labBar.value = false; refuse = null;
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
  (window as unknown as { ipc?: unknown }).ipc = { postMessage: (m: string) => { sent.push(JSON.parse(m)); } };
  apps.value = [app(NOTES, "Notes"), app(BOARD, "Board"), app(WEB, "Browser"), app(AGENT, "Agent")]; layout.value = { mode: 1, items: [] };
  inWorkspace("w1"); winW.value = 1600;
  root = document.createElement("div"); document.body.appendChild(root); paletteOpen.value = true;
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; apps.value = []; contexts.value = null; (window as unknown as { ipc?: unknown }).ipc = undefined; vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("picking", () => {
  it("with Shift and the arrows takes the rows in and lets them go again, in a list that says so", async () => {
    await start("roadmap"); const found = rows().map(named).filter((t) => has("roadmap", t) && !t.includes('"')), first = must(found[0], "a found row"); await at(first);
    expect(list().getAttribute("aria-multiselectable")).toBeNull();
    await key("ArrowDown", { shiftKey: true }); await key("ArrowDown", { shiftKey: true });
    expect(picked()).toEqual(found.slice(0, 3));
    expect(list().getAttribute("aria-multiselectable")).toBe("true");
    expect(field().getAttribute("aria-activedescendant")).toBe(row(must(found[2], "a third")).id);
    expect(root.querySelectorAll(".pal-pick")).toHaveLength(3);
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
    await start("roadmap"); await at('Ask the agent: "roadmap"'); await chord("X"); await key("ArrowUp", { shiftKey: true });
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
  it("keeps the row the keyboard is on when the list moves under a pointer at rest", async () => {
    await start("roadmap");
    const over = async (title: string, screenY: number) => { const r = row(title); await act(async () => { r.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, screenX: 5, screenY })); }); };
    await over(TASKS[0], 100); await chord("X");
    // The strip came in and another row is under the pointer now, which has not moved.
    await over(TASKS[2], 100);
    expect(field().getAttribute("aria-activedescendant")).toBe(row(TASKS[0]).id);
    await over(TASKS[2], 101);
    expect(field().getAttribute("aria-activedescendant")).toBe(row(TASKS[2]).id);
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
    expect(place()?.dataset.place).toBe("form");
    await type("Is it far?", active()); await key("Enter");
    await vi.waitFor(() => expect(layout.value.items[0]).toMatchObject({ appId: AGENT, params: { prompt: "Is it far?\n\nAbout this:\n- [Hall map](https://hall.dev/b)" } }));
    expect(toastNow().text).toContain("“Secret plan” was left out: That chat was private.");
  });
  it("Return opens them side by side, and says nothing more when all are on screen", async () => {
    await start("roadmap"); await pick("Roadmap thoughts"); await pick(TASKS[0]); await key("Enter");
    await vi.waitFor(() => expect(layout.value.items.map((i) => i.appId)).toEqual([NOTES, BOARD]));
    expect(paletteOpen.value).toBe(false);
    expect(toasts.value).toEqual([]);
  });
  it("a key of one row does nothing to it when it does not fit all of them", async () => {
    await start("roadmap"); await pick("Roadmap thoughts"); await pick(TASKS[0]); await chord("D"); await chord("S");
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
    handlePaletteDispatch(p);
    await vi.waitFor(() => expect(toastNow()).toMatchObject({ text: "Marked 3 tasks as done.", action: "Undo" }));
    expect(wrote()).toHaveLength(3);
  });
});
