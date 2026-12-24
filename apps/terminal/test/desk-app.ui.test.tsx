// @vitest-environment happy-dom
// A project keeps its terminals (Labs), through the whole app over a fake host: going in and out, what a new tab gets, that nothing hidden
// is reached or closed, the list of those elsewhere, and that with the switch off nothing is there.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { Tab } from "../src/layout";
import type { Shortcut } from "../src/keys";
import type { LiveHooks } from "../src/live";

interface Listed { id: string; status: string; cwd?: string; customName?: string; commandRunning?: boolean; lastExitCode?: number }
interface Stored { tabs: Tab[]; active: string | null; fronts?: Record<string, string> }
const fx = vi.hoisted(() => ({
  sessions: [] as Listed[], stored: {} as Record<string, unknown>, spawned: [] as { cwd?: string }[], killed: [] as string[], refused: new Set<string>(), held: null as null | Promise<unknown>,
  toast: vi.fn<(m: string) => void>(), said: [] as unknown[], told: [] as Record<string, string>[], asked: [] as unknown[], prompt: true, put: [] as string[], on: new Map<string, (p?: unknown) => void>(), handle: new Map<string, (input: unknown, ctx?: unknown) => Promise<unknown>>(), sidebar: new Map<string, (p: { id: string }) => unknown>(), focused: [] as string[], panes: new Set<{ id: string; shown: boolean }>(), fitted: [] as string[],
  hooks: undefined as unknown as LiveHooks, entries: [] as { id: string; title: string }[], context: undefined as undefined | { workspace: string },
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", settings: {}, view: { slot: "pane" }, visible: true, wsUrl: () => "ws://127.0.0.1:1", get context() { return fx.context; },
    on: (name: string, cb: (p?: unknown) => void) => { fx.on.set(name, cb); return () => {}; }, handle: (name: string, fn: (input: unknown, ctx?: unknown) => Promise<unknown>) => { fx.handle.set(name, fn); return () => {}; },
    onActive: (notify: (v: boolean) => void) => { notify(true); return () => {}; },
    pty: {
      snapshot: vi.fn(), rename: vi.fn(), keep: async () => ({ mode: "off", available: true, forcedByEnvironment: false }), setKeep: async (mode: string) => ({ mode }),
      list: async () => { await fx.held; return fx.sessions.map((s) => ({ ...s })); },
      kill: async (id: string) => { fx.killed.push(id); fx.sessions = fx.sessions.filter((s) => s.id !== id); },
      spawn: async (o: { cwd?: string }) => {
        if (o.cwd && fx.refused.has(o.cwd)) throw Object.assign(new Error("that folder does not exist"), { code: "not_found" });
        fx.spawned.push(o.cwd ? { cwd: o.cwd } : {});
        const s = { id: `new${fx.spawned.length}`, status: "running", cwd: o.cwd ?? "/default" };
        fx.sessions = [...fx.sessions, s];
        return s;
      },
    },
    kv: { get: async (k: string) => (fx.stored[k] === undefined ? undefined : JSON.parse(JSON.stringify(fx.stored[k]))), set: async (k: string, v: unknown) => { fx.stored[k] = JSON.parse(JSON.stringify(v)); }, delete: async () => {} },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: fx.toast, toastError: fx.toast, openView: () => {} },
    sidebar: { set: async (e: typeof fx.entries) => { fx.entries = e; }, on: (name: string, fn: (p: { id: string }) => unknown) => { fx.sidebar.set(name, fn); return () => {}; } },
    updateSettings: vi.fn(async () => {}), activities: { trigger: async () => {} },
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = ""; accepting = true; ended = false; shown = false; resumeAt: number | null = null;
    term = { getSelection: () => "", cols: 80, rows: 24 };
    constructor(_: HTMLElement, o: { hooks: LiveHooks }) { fx.hooks = o.hooks; fx.panes.add(this); }
    bind(id: string) { this.id = id; }
    focus() { fx.focused.push(this.id); }
    first: { since: null; stop: boolean } | null = null; get atFirstPrompt() { return fx.prompt; } get typedNow() { return ""; } marks = { promptLine: 0 };
    letGo() { this.first = null; }
    callTypeNow() { return { accepting: true, fullscreen: false, running: !!this.first, secret: false }; } seamPaste(t: string) { fx.put.push(t); return true; }
    fullText() { return ""; } insert() {} type() {} preloadFind() {} find() { return Promise.resolve(false); } clearFind() {}
    place() {} show() { this.shown = true; } hide() { this.shown = false; } safeFit() {} scheduleFit() { fx.fitted.push(this.id); } apply() {} dispose() { fx.panes.delete(this); } refreshAskPill() {}
  }
  return { ...m, LiveSession: Pane };
});
vi.mock("../src/ptylink", () => ({ PtyLink: class {} }));

const { App } = await import("../src/App");
const { hearDesk, parseProjectDesk, setProjectDesk } = await import("@mini/kit");
const { WORKSPACE } = await import("@mini/kit/src/workspacePath");
const root = document.createElement("div");

const one = (key: string, project?: string, beside?: string): Tab => ({
  key, name: "", focus: `${key}1`, ...(project ? { project } : {}),
  layout: beside ? { kind: "split", dir: "row", ratio: 0.5, a: { kind: "pane", id: `${key}1` }, b: { kind: "pane", id: beside } } : { kind: "pane", id: `${key}1` },
});
const SHOP = { id: "shop", name: "Shop", color: "#0a84ff", folder: "shop" }, TRIP = { id: "trip", name: "Trip", color: "#ff9f0a" };
interface Said { ids?: Record<string, string[]>; projects?: { id: string; name: string; color: string; folder?: string; vars?: boolean }[]; workspace?: string }
const desk = (here: string | null, o: Said = {}) => parseProjectDesk({ workspace: o.workspace ?? "w", here, projects: (o.projects ?? [SHOP, TRIP]).map((p) => ({ ...p, ids: o.ids?.[p.id] ?? [] })) });
const go = (here: string | null, o?: Said) => act(async () => { setProjectDesk(desk(here, o)); });
/** The shell, answering a pick as it does: with the next word. */
const shell = { postMessage: (m: { type?: string; project?: string | null; sessions?: Record<string, string> }) => {
  if (m.type === "project.sessions") { fx.told.push(m.sessions ?? {}); return; }
  if (m.type === "project.vars") { fx.asked.push(m); return; }
  fx.said.push(m); if (m.type === "project.go") queueMicrotask(() => setProjectDesk(desk(m.project ?? null))); } };

const row = () => [...root.querySelectorAll<HTMLElement>('[role="tablist"] [role="tab"]')];
const names = () => row().map((t) => t.querySelector(".tlabel")?.textContent);
const front = () => root.querySelector('[role="tab"][aria-selected="true"] .tlabel')?.textContent;
const side = () => [...root.querySelectorAll(".srow .sname")].map((s) => s.textContent);
const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const byName = (label: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((x) => x.getAttribute("aria-label")?.startsWith(label) || x.textContent?.startsWith(label));
/** A row or a button, once it can be pressed: the plus waits while a shell starts. */
const press = async (label: string) => { await vi.waitFor(() => expect((byName(label) as HTMLButtonElement | undefined)?.disabled).toBeFalsy()); const b = byName(label); if (!b) throw new Error(`no "${label}"`); await act(async () => { b.click(); }); };
const menuOf = async (name: string) => { const t = row().find((x) => x.querySelector(".tlabel")?.textContent === name); await act(async () => { t?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })); }); };
const shut = () => act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
const elsewhere = () => root.querySelector<HTMLElement>(".desk-else");
const stored = async (ok: (s: Stored) => void) => vi.waitFor(() => ok(fx.stored["layout/v1"] as Stored), { timeout: 3000 });
const boot = async (n?: number) => {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  if (n !== undefined) await vi.waitFor(() => expect(row()).toHaveLength(n));
};

beforeEach(() => {
  fx.sessions = [
    { id: "a1", status: "running", cwd: "/w", customName: "Notes" }, { id: "b1", status: "running", cwd: "/w/shop", customName: "Server" }, { id: "b2", status: "running", cwd: "/w/shop", customName: "Web" },
    { id: "c1", status: "running", cwd: "/w/trip", customName: "Maps", commandRunning: true }, { id: "d1", status: "running", cwd: "/w/shop", customName: "Tests" },
  ];
  fx.stored["layout/v1"] = { tabs: [one("a"), one("b", "shop", "b2"), one("c", "trip"), one("d", "shop")], active: "a", fronts: { shop: "d" }, schemes: {} };
  vi.stubGlobal("parent", shell);
});
afterEach(async () => {
  await act(async () => { render(null, root); setProjectDesk(null); });
  root.remove(); document.body.replaceChildren(); vi.unstubAllGlobals();
  Object.assign(fx, { sessions: [], stored: {}, spawned: [], killed: [], held: null, said: [], told: [], asked: [], put: [], prompt: true, focused: [], fitted: [], entries: [], context: undefined });
  fx.refused.clear(); fx.toast.mockClear();
});

it("shows a project's own tabs, with their splits and the one that was in front there, and every tab again outside", async () => {
  await boot(4);
  await go(null);
  expect(names()).toEqual(["Notes", "Server", "Maps", "Tests"]);
  expect(row().map((t) => t.getAttribute("aria-label"))).toEqual(["Notes", "Server, 2 sessions, In Shop", "Maps, running a command, In Trip", "Tests, In Shop"]);
  expect(row().map((t) => !!t.querySelector(".mini-project-tile"))).toEqual([false, true, true, true]);
  expect(row()[1]?.title).toContain("· In Shop");
  await go("shop");
  expect(names()).toEqual(["Server", "Tests"]);
  expect(front()).toBe("Tests");
  expect(side()).toEqual(["Server", "Web", "Tests"]);
  expect(root.querySelector('[role="tab"] .mini-project-tile')).toBeNull();
  expect(root.querySelector(".mini-project-chip")?.getAttribute("aria-label")).toBe("Project: Shop");
  await act(async () => { row()[0]?.click(); });
  expect(root.querySelectorAll(".divider")).toHaveLength(1);
  // The ones that were in front before wait as any tab behind does: connected, not drawn, and not given another size.
  expect([...fx.panes].map((p) => [p.id, p.shown])).toEqual([["a1", false], ["d1", false], ["b1", true], ["b2", true]]);
  expect(fx.fitted).not.toContain("d1");
  await go("trip");
  expect(names()).toEqual(["Maps"]);
  await go(null);
  expect(names()).toEqual(["Notes", "Server", "Maps", "Tests"]);
  expect(front()).toBe("Notes");
  await go("shop");
  expect(front()).toBe("Server");
  expect([fx.killed, fx.spawned]).toEqual([[], []]);
  // Everything is stored, whatever shows, and an older version opens where the person was outside projects.
  await stored((s) => { expect(s.tabs.map((t) => t.key)).toEqual(["a", "b", "c", "d"]); expect(s).toMatchObject({ active: "a", fronts: { shop: "b", trip: "c" } }); });
  // Mini's own sidebar still hears of every session, under the same names.
  expect(fx.entries.map((e) => e.title)).toEqual(["Notes", "Server · Pane 1", "Web · Pane 2", "Maps", "Tests"]);
});

it("the plus in a project starts in its folder and is of the project; a session put there by hand shows there too", async () => {
  await boot(4);
  await go("shop", { ids: { shop: ["a1"] } });
  expect(names()).toEqual(["Notes", "Server", "Tests"]);
  await press("New tab");
  expect(fx.spawned).toEqual([{ cwd: `${WORKSPACE}/shop` }]);
  await stored((s) => expect(s.tabs.find((t) => t.focus === "new1")?.project).toBe("shop"));
  expect(row()).toHaveLength(4);
  // Beside a pane, a split starts where that pane is, as always.
  await act(async () => { row()[0]?.click(); });
  await press("More");
  await press("Split right");
  expect(fx.spawned[1]).toEqual({ cwd: "/w" });
  await go("trip");
  await press("New tab"); // no folder of its own
  expect(fx.spawned[2]).toEqual({});
  await go(null);
  await press("New tab");
  await stored((s) => expect(s.tabs.map((t) => [t.focus, t.project]).filter(([id]) => id?.startsWith("new"))).toEqual(expect.arrayContaining([["new3", "trip"], ["new4", undefined]])));
});

it("says once that the project's folder can't be opened, and starts where a terminal starts without it", async () => {
  fx.refused.add(`${WORKSPACE}/shop`);
  await boot(4);
  await go("shop");
  await press("New tab");
  await press("New tab");
  await vi.waitFor(() => expect(row()).toHaveLength(4));
  expect(fx.spawned).toEqual([{}, {}]);
  expect(fx.toast.mock.calls).toEqual([["The project's folder, shop, is gone or can't be opened. The terminal started in the usual folder."]]);
  expect(row()).toHaveLength(4);
});

it("next tab, tab by number, the arrows and closing stay in the project, and a tab moved there leaves the others in place", async () => {
  await boot(4);
  await go("shop");
  const key = (sc: Shortcut) => act(async () => { fx.hooks.onShortcut?.(sc); });
  const seen: (string | null | undefined)[] = [];
  for (const sc of ["nextTab", "nextTab", "prevTab", "tab1", "tab2", "tab3"] as const) { await key(sc); seen.push(front()); }
  expect(seen).toEqual(["Server", "Tests", "Server", "Server", "Tests", "Tests"]);
  await act(async () => { row()[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, shiftKey: true, bubbles: true })); });
  expect(names()).toEqual(["Tests", "Server"]);
  await stored((s) => expect(s.tabs.map((t) => t.key)).toEqual(["a", "d", "c", "b"]));
  await press("Close Tests");
  await vi.waitFor(() => expect(names()).toEqual(["Server"]));
  expect(fx.killed).toEqual(["d1"]);
  await press("Close Server");
  await vi.waitFor(() => expect(row()).toHaveLength(0));
  expect(fx.killed).toEqual(["d1", "b1", "b2"]);
  expect(front()).toBeUndefined();
  // Nothing starts by itself in a project with none, and what was closed there comes back there.
  expect(root.textContent).toContain("No terminal in Shop yet.");
  expect(root.querySelector(".desk-in")?.textContent).toBe("shop");
  expect(fx.spawned).toEqual([]);
  await press("Reopen closed tab");
  await vi.waitFor(() => expect(names()).toHaveLength(1));
  await go("trip");
  expect(names()).toEqual(["Maps"]);
  await press("More");
  expect(byName("Reopen closed tab")).toBeUndefined(); // the one closed is Shop's
});

it("starts or closes only the project's stopped shells", async () => {
  fx.sessions = fx.sessions.filter((s) => s.id === "a1");
  await boot(4);
  await go("shop");
  await press("More");
  await press("Close all 3 stopped shells");
  await vi.waitFor(() => expect(row()).toHaveLength(0));
  await go(null);
  expect(names()).toHaveLength(2);
});

it("the word in the middle of the restore starts no second shell and stores no shorter list", async () => {
  let open = () => {};
  fx.held = new Promise<void>((r) => { open = r; });
  await boot();
  await go("trip");
  await go("shop");
  await act(async () => { open(); });
  await vi.waitFor(() => expect(names()).toEqual(["Server", "Tests"]));
  expect(front()).toBe("Tests");
  expect(fx.spawned).toEqual([]);
  await press("Close Tests");
  await stored((s) => expect(s.tabs.map((t) => t.key)).toEqual(["a", "b", "c"]));
});

it("a first open in a project starts nothing, and a first open outside starts one shell, once", async () => {
  fx.sessions = []; fx.stored = {};
  setProjectDesk(desk("shop"));
  await boot();
  await vi.waitFor(() => expect(root.textContent).toContain("No terminal in Shop yet."));
  expect(fx.spawned).toEqual([]);
  await act(async () => { render(null, root); });
  setProjectDesk(desk(null));
  await boot(1);
  await go("shop");
  await go(null);
  expect(fx.spawned).toEqual([{}]);
  expect(row()).toHaveLength(1);
});

it("lists the terminals elsewhere with what they do, and a pick goes to where that one is", async () => {
  await boot(4);
  await go(null);
  expect(elsewhere()).toBeNull();
  await go("shop");
  expect(elsewhere()?.textContent).toBe("2 elsewhere, 1 running");
  await press("2 elsewhere");
  expect([...document.querySelectorAll('[role="group"][aria-label]')].map((g) => g.getAttribute("aria-label"))).toEqual(expect.arrayContaining(["Trip", "Not in a project"]));
  expect(items().map((i) => i.textContent)).toEqual(["Maps, Running a command", expect.stringMatching(/^Notes, /)]);
  await press("Maps");
  await act(async () => {});
  expect(fx.said).toEqual([{ mini: 1, type: "project.go", project: "trip" }]);
  expect([names(), front()]).toEqual([["Maps"], "Maps"]);
  await vi.waitFor(() => expect(fx.focused.at(-1)).toBe("c1"));
  // One in no project is outside, in front there though another was.
  await go(null);
  await act(async () => { row()[3]?.click(); });
  await go("trip");
  await press("3 elsewhere");
  await press("Notes");
  await act(async () => {});
  expect(names()).toHaveLength(4);
  expect(front()).toBe("Notes");
  // The same for a session Mini's sidebar asks for, and none of it for an agent's call: that one waits in front where it is.
  await go("shop");
  await act(async () => { fx.sidebar.get("activate")?.({ id: "c1" }); });
  expect(front()).toBe("Maps");
  await go("shop");
  const said = fx.said.length;
  await act(async () => { await fx.handle.get("terminal.show.v1")?.({ sessionId: "a1" }, { actor: { kind: "agent" } }); });
  expect(fx.said).toHaveLength(said);
  expect(names()).toEqual(["Server", "Tests"]);
});

it("says what waits for the person before what failed or runs", async () => {
  Object.assign(fx.sessions[0] ?? {}, { lastExitCode: 1 });
  Object.assign(fx.sessions[1] ?? {}, { agent: { id: "claude", label: "Claude Code", status: "waiting", since: 1 } });
  await boot(4);
  await go("trip");
  expect(elsewhere()?.textContent).toBe("3 elsewhere, 1 needs you");
  expect(elsewhere()?.getAttribute("aria-label")).toBe("3 elsewhere, 1 needs you, 1 failed");
  await press("Project: Trip");
  expect(items().map((i) => i.textContent)).toEqual(["Shop, 2 terminals, 1 needs you", "Trip, 1 terminal, 1 running", "Everything, 4 terminals, 1 needs you"]);
});

it("keeps a tab in the only project, and takes it out again", async () => {
  const only = { projects: [SHOP] };
  await boot(4);
  await go(null, only);
  await menuOf("Notes");
  expect(byName("Take out of Shop")).toBeUndefined();
  await press("Keep in Shop");
  expect(row()[0]?.getAttribute("aria-label")).toBe("Notes, In Shop");
  await go("shop", only);
  expect(names()).toEqual(["Notes", "Server", "Tests"]);
  await menuOf("Notes");
  await press("Take out of Shop");
  expect(names()).toEqual(["Server", "Tests"]);
  expect(fx.killed).toEqual([]);
  // One that is there by hand is taken out by hand.
  await go("shop", { ...only, ids: { shop: ["a1"] } });
  await menuOf("Notes");
  expect(byName("Rename")).toBeTruthy();
  expect([byName("Take out of Shop"), byName("Keep in Shop"), byName("Move to")]).toEqual([undefined, undefined, undefined]);
  await shut();
});

it("with several projects, one row opens the list of them", async () => {
  await boot(4);
  await go("shop");
  await menuOf("Tests");
  const rows = items().length;
  expect(rows).toBeLessThanOrEqual(10);
  await press("Move to a project");
  expect(items().map((i) => i.textContent)).toEqual(["Trip", "Take out of Shop"]);
  await press("Trip");
  expect(names()).toEqual(["Server"]);
  await go("trip");
  expect(names()).toEqual(["Maps", "Tests"]);
});

it("a project that was deleted leaves its tabs with the others, and has them again after Undo", async () => {
  await boot(4);
  await go("shop");
  await go(null, { projects: [TRIP] });
  expect(names()).toHaveLength(4);
  expect(row()[1]?.getAttribute("aria-label")).toBe("Server, 2 sessions");
  await go("shop");
  expect(names()).toEqual(["Server", "Tests"]);
});

it("keeps to its own workspace's word", async () => {
  fx.context = { workspace: "w" };
  await boot(4);
  await go("shop");
  await go(null, { workspace: "other", projects: [] });
  expect(names()).toEqual(["Server", "Tests"]);
});

it("a stopped shell put there by hand is still of the project once a new one stands in its place", async () => {
  fx.sessions = fx.sessions.filter((s) => s.id !== "a1");
  await boot(4);
  await go("shop", { ids: { shop: ["a1"] } });
  expect(row()).toHaveLength(3);
  await act(async () => { row()[0]?.click(); });
  await press("New session");
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Session ended"]')).toBeNull());
  expect(row()).toHaveLength(3);
});

it("tells the sidebar which project each running session is of, once for each change, and never without the shell's word", async () => {
  await boot(4);
  expect(fx.told).toEqual([]);
  await go(null);
  expect(fx.told).toEqual([{ b1: "shop", b2: "shop", c1: "trip", d1: "shop" }]);
  // Where the person goes, and what they put somewhere by hand, is the sidebar's own to know.
  await go("shop", { ids: { shop: ["a1"] } });
  expect(fx.told).toHaveLength(1);
  await press("New tab");
  await vi.waitFor(() => expect(fx.told.at(-1)).toEqual({ b1: "shop", b2: "shop", c1: "trip", d1: "shop", new1: "shop" }));
  await menuOf("Tests");
  await press("Move to a project");
  await press("Trip");
  expect(fx.told.at(-1)).toMatchObject({ d1: "trip" });
  await go("trip");
  await press("Close Maps");
  await press("Stop and close"); // a command still runs in it
  await vi.waitFor(() => expect(fx.told.at(-1)).not.toHaveProperty("c1"));
  // A project that is gone is not said, and one word after the switch was off, or Mini in another workspace, says all of it again.
  await go(null, { projects: [TRIP] });
  expect(fx.told.at(-1)).toEqual({ d1: "trip" });
  const n = fx.told.length;
  await act(async () => { setProjectDesk(null); });
  expect(fx.told).toHaveLength(n);
  await go(null, { projects: [TRIP] });
  expect(fx.told.slice(n)).toEqual([{ d1: "trip" }]);
});

it("a session taken out of the project in the sidebar leaves it here with its whole tab, and comes back on Undo", async () => {
  await boot(4);
  await go("shop");
  const put = (sessions: string[], into: boolean, project = "shop", workspace = "w") => act(async () => { hearDesk({ name: "labs.projectDesk.put", args: { workspace, project, sessions, in: into } }); });
  await put(["d1"], false, "shop", "other");
  await put(["d1"], false, "trip");
  expect(names()).toEqual(["Server", "Tests"]);
  await put(["b2"], false);
  expect(names()).toEqual(["Tests"]);
  expect(fx.told.at(-1)).toEqual({ c1: "trip", d1: "shop" });
  await put(["b2"], true);
  expect(names()).toEqual(["Server", "Tests"]);
  expect(fx.told.at(-1)).toMatchObject({ b1: "shop", b2: "shop" });
  await put(["c1"], true); // it is Trip's by now: that stays
  expect(names()).toEqual(["Server", "Tests"]);
  expect(fx.killed).toEqual([]);
  await stored((s) => expect(s.tabs.map((t) => t.project)).toEqual([undefined, "shop", "trip", "shop"]));
});

it("asks for a project's variables in a new tab, a split and a session in place of a stopped one, and in nothing else", async () => {
  const VARS = { projects: [{ ...SHOP, vars: true }, TRIP] };
  fx.sessions = fx.sessions.filter((s) => s.id !== "d1");
  await boot(4);
  await go("shop", VARS);
  const asked = (id: string) => ({ mini: 1, type: "project.vars", session: id, project: "shop" });
  const answered = (id: string) => act(async () => { hearDesk({ name: "labs.projectDesk.vars", args: { session: id, set: true } }); });
  await press("New tab");
  await vi.waitFor(() => expect(fx.asked).toEqual([asked("new1")]));
  expect(fx.told.at(-1)).toMatchObject({ new1: "shop" }); // said before it asks: the shell goes by that
  await answered("new1");
  await press("More");
  await press("Split right");
  await vi.waitFor(() => expect(fx.asked).toHaveLength(2));
  await answered("new2");
  await act(async () => { row().find((t) => t.getAttribute("aria-label")?.includes("ended") || t.querySelector(".tlabel")?.textContent === "Tests")?.click(); });
  await press("New session");
  await vi.waitFor(() => expect(fx.asked).toHaveLength(3));
  await answered("new3");
  // An agent, another app, a folder that was picked, the tab beside another one, and a project that has none.
  await act(async () => { await fx.handle.get("terminal.start.v1")?.({}, { actor: { kind: "agent" } }); });
  await act(async () => { await fx.handle.get("terminal.start.v1")?.({ name: "Shop" }, { actor: { kind: "user" } }); });
  await act(async () => { fx.on.get("intent")?.({ intent: "open.terminal", data: {}, from: "dev.mini.files" }); });
  await vi.waitFor(() => expect(fx.spawned).toHaveLength(6));
  await menuOf("Server");
  await press("New tab in this folder");
  await go("trip", VARS);
  await press("New tab");
  await go(null, VARS);
  await press("New tab");
  await vi.waitFor(() => expect(fx.spawned).toHaveLength(9));
  await new Promise((r) => { setTimeout(r, 300); });
  expect(fx.asked).toHaveLength(3);
  expect(fx.toast).not.toHaveBeenCalled();
});

it("with the switch off, draws and stores what it always did, and keeps what tabs carry", async () => {
  delete (fx.stored["layout/v1"] as Stored).fronts;
  await boot(4);
  expect([root.querySelector(".mini-project-chip"), root.querySelector(".mini-project-tile"), elsewhere()]).toEqual([null, null, null]);
  expect(row()[1]?.getAttribute("aria-label")).toBe("Server, 2 sessions");
  await menuOf("Notes");
  expect([byName("Keep in"), byName("Move to")]).toEqual([undefined, undefined]);
  await shut();
  await press("New tab");
  expect(fx.spawned).toEqual([{}]);
  await stored((s) => {
    expect(s.tabs.map((t) => t.project)).toEqual([undefined, undefined, "shop", "trip", "shop"]);
    expect(s).not.toHaveProperty("fronts");
  });
  expect([fx.told, fx.asked]).toEqual([[], []]);
});
