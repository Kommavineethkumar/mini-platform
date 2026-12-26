// @vitest-environment happy-dom
// Past commands across projects and the folder a terminal is in (Labs), through the whole app: the real App, `LiveSession`, xterm and
// `PtyLink`, with a fake WebSocket, a fake Mini and a shell that answers a pick. Without the shell's word, nothing of it is there or stored.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { WORKSPACE } from "@mini/kit/src/workspacePath";

const f = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, on: new Map<string, (payload?: unknown) => void>(), toast: vi.fn<(m: string) => void>(),
  stored: {} as Record<string, unknown>, sessions: [] as Record<string, unknown>[], gone: new Set<string>(), spawned: [] as { cwd?: string }[], stat: vi.fn(),
  said: [] as unknown[],
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", get settings() { return f.settings; }, view: { slot: "pane" }, visible: true, wsUrl: (p: string) => `ws://127.0.0.1:1${p}`,
    on: (event: string, cb: (payload?: unknown) => void) => { f.on.set(event, cb); return () => { f.on.delete(event); }; }, handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    fs: { stat: f.stat },
    pty: {
      snapshot: vi.fn(), rename: vi.fn(), kill: async () => {}, list: async () => f.sessions.map((s) => ({ ...s })),
      spawn: async (o: { cwd?: string }) => {
        if (o.cwd && f.gone.has(o.cwd)) throw Object.assign(new Error("not a folder"), { code: "invalid_input" });
        f.spawned.push(o.cwd ? { cwd: o.cwd } : {});
        const s = { id: `new${f.spawned.length}`, status: "running", cwd: o.cwd ?? "/default" };
        f.sessions.push(s);
        return s;
      },
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }),
    },
    kv: {
      get: async (k: string) => (f.stored[k] === undefined ? undefined : JSON.parse(JSON.stringify(f.stored[k]))),
      set: async (k: string, v: unknown) => { f.stored[k] = JSON.parse(JSON.stringify(v)); }, delete: async (k: string) => { delete f.stored[k]; },
    },
    intents: { send: async () => ({ ok: true }) }, actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: f.toast, toastError: f.toast },
    updateSettings: vi.fn(async () => {}), activities: { trigger: async () => {} },
  },
}));
class FakeWs {
  static all: FakeWs[] = [];
  binaryType = ""; readyState = 0;
  onopen: (() => void) | null = null; onclose: (() => void) | null = null; onerror: (() => void) | null = null; onmessage: ((e: { data: unknown }) => void) | null = null;
  sent: unknown[] = [];
  constructor(readonly url: string) { FakeWs.all.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.(); this.onmessage?.({ data: '{"type":"hello","resume":{"start":0,"delta":false}}' }); }); }
  send(d: unknown) { this.sent.push(d); }
  close() { this.readyState = 3; }
  typed() { return this.sent.filter((x): x is Uint8Array => x instanceof Uint8Array).map((x) => new TextDecoder().decode(x)).join(""); }
}
vi.stubGlobal("WebSocket", FakeWs);
const { App } = await import("../src/App");
const { formatShortcut, parseProjectDesk, setProjectDesk } = await import("@mini/kit");

const root = document.createElement("div");
const SHOP = { id: "shop", name: "Shop", color: "#0a84ff", folder: "shop", ids: [] }, TRIP = { id: "trip", name: "Trip", color: "#ff9f0a", folder: "trip", ids: [] };
const word = (here: string | null, names = true) => parseProjectDesk({ workspace: "w", here, projects: [SHOP, TRIP].map((p) => (names ? p : { ...p, name: "" })) });
const go = (here: string | null, names?: boolean) => act(async () => { setProjectDesk(word(here, names)); });
const shell = { postMessage: (m: { type?: string; project?: string | null }) => { if (m.type !== "project.sessions") f.said.push(m); if (m.type === "project.go") queueMicrotask(() => setProjectDesk(word(m.project ?? null))); } };
const osc = (s: string) => `\u001b]${s}\u0007`;
const prompt = (cwd: string) => `${osc(`7;file://h${cwd}`)}${osc("133;A")}$ `;
const pause = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const socket = (id: string) => { const s = FakeWs.all.filter((w) => w.url.endsWith(`/${id}`)).at(-1); if (!s) throw new Error(`no socket for ${id}`); return s; };
const feed = async (s: string, id: string) => { const ws = socket(id); act(() => ws.onmessage?.({ data: new TextEncoder().encode(s).buffer })); await pause(60); };
/** The host says a command ended in this session. */
const ended = (id: string, command: string | null, cwd: string, exitCode: number | null = 0) => act(async () => { f.on.get("pty.command")?.({ id, command, exitCode, cwd }); });
/** The shell of this session went to another folder: its own word, and the host's. */
const cd = async (id: string, cwd: string) => { f.sessions = f.sessions.map((s) => (s.id === id ? { ...s, cwd } : s)); await feed(prompt(cwd), id); await pause(700); };

const boot = async () => { document.body.append(root); await act(async () => { render(<App />, root); }); await pause(30); };
const picker = () => root.querySelector<HTMLElement>('[aria-label="Command history"]');
const openPicker = async () => {
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", ctrlKey: true, altKey: true, bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(picker()).toBeTruthy());
};
const options = () => [...(picker()?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
const groups = () => [...(picker()?.querySelectorAll<HTMLElement>('[role="group"]') ?? [])].map((g) => [g.getAttribute("aria-label"), ...[...g.querySelectorAll('[role="option"]')].map((o) => o.querySelector(".cmd")?.textContent)]);
const key = (name: string, init: KeyboardEventInit = {}) => act(async () => { picker()?.querySelector("input")?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init })); });
const front = () => root.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
const mark = () => root.querySelector<HTMLElement>(".desk-at");
const tab = (key: string, project?: string) => ({ key, name: "", focus: `${key}1`, layout: { kind: "pane", id: `${key}1` }, ...(project ? { project } : {}) });

beforeEach(() => {
  FakeWs.all = [];
  f.sessions = [{ id: "a1", status: "running", cwd: "/w", customName: "Notes" }, { id: "b1", status: "running", cwd: "/w/shop", customName: "Server" }, { id: "c1", status: "running", cwd: "/w/trip", customName: "Maps" }];
  f.stored = { "layout/v1": { tabs: [tab("a"), tab("b", "shop"), tab("c", "trip")], active: "a", schemes: {} } };
  f.stat.mockImplementation(async (p: string) => (p === WORKSPACE || p === "/w" ? { exists: true, kind: "dir", name: "w" } : null));
  vi.stubGlobal("parent", shell);
});
afterEach(async () => {
  await act(async () => { render(null, root); setProjectDesk(null); });
  root.remove(); document.body.replaceChildren();
  f.on.clear(); f.gone.clear(); f.spawned = []; f.settings = {}; f.said = []; f.toast.mockClear(); f.stat.mockReset();
});

const somePast = async () => {
  await ended("b1", "pnpm test", "/w/shop", 1);
  await ended("c1", "make maps", "/w/trip/tools");
  await ended("a1", "ls -la", "/w");
  await ended("c1", "pnpm test", "/w/trip");
  await ended("c1", "export MAPS_TOKEN=abc", "/w/trip");
};

it("in a project lists its own commands first, and each row says where it ran, when, and whether it failed", async () => {
  await boot();
  await go("shop");
  await somePast();
  await openPicker();
  expect(groups()).toEqual([["In Shop", "pnpm test"], ["Everywhere else", "ls -la", "make maps"]]);
  // The one that failed in Shop passed in Trip since: here it is Shop's.
  expect(options().map((o) => o.querySelector(".ran")?.textContent)).toEqual([", Failed just now", ", Just now", ", in Trip, Just now"]);
  expect(options()[0]?.querySelector(".ran-bad svg")).toBeTruthy();
  expect(options().map((o) => !!o.querySelector(".mini-project-tile"))).toEqual([false, false, true]);
  expect(picker()?.querySelector(".hist-of")?.textContent).toBe("In Shop");
  await key("Escape");
  await go("trip");
  await openPicker();
  expect(groups()).toEqual([["In Trip", "pnpm test", "make maps"], ["Everywhere else", "ls -la"]]);
  await act(async () => { const i = picker()?.querySelector("input"); if (i) { i.value = "ls"; i.dispatchEvent(new Event("input", { bubbles: true })); } });
  expect(groups()).toEqual([["Everywhere else", "ls -la"]]);
  await key("Escape");
  await go(null);
  await openPicker();
  expect(groups()).toEqual([]);
  expect(options().map((o) => [o.querySelector(".cmd")?.textContent, o.querySelector(".ran-name")?.textContent])).toEqual([["pnpm test", "Trip"], ["ls -la", undefined], ["make maps", "Trip"]]);
});

it("a row stays where it is while the list is open, and Enter still only inserts it", async () => {
  await boot();
  await go("shop");
  await somePast();
  await openPicker();
  await ended("b1", "make new", "/w/shop");
  expect(groups()[0]).toEqual(["In Shop", "pnpm test"]);
  await key("ArrowDown"); await key("ArrowDown"); await key("Enter");
  await vi.waitFor(() => expect(socket("b1").typed()).toContain("make maps"));
  expect(socket("b1").typed()).not.toContain("\r");
  expect(f.spawned).toEqual([]);
});

it("Open where it ran opens a tab in its project and folder, goes there, and puts the command at the prompt, not run", async () => {
  await boot();
  await go("shop");
  await somePast();
  await openPicker();
  // It ran in the folder the terminal in front is in: nothing else to offer.
  expect(picker()?.querySelector(".ran-go")).toBeNull();
  await key("Enter", { ctrlKey: true });
  expect([!!picker(), f.spawned]).toEqual([true, []]);
  await key("ArrowDown"); await key("ArrowDown");
  const button = picker()?.querySelector<HTMLButtonElement>(".ran-go");
  expect([button?.getAttribute("aria-label"), picker()?.querySelectorAll(".ran-go").length, options()[2]?.contains(button ?? null)]).toEqual(["Open where it ran", 1, true]);
  expect(picker()?.querySelector(".histfoot")?.textContent).toContain(`${formatShortcut("Mod+Enter")} open where it ran`);
  await key("Enter", { ctrlKey: true });
  await vi.waitFor(() => expect(f.spawned).toEqual([{ cwd: "/w/trip/tools" }]));
  await pause(50);
  expect(picker()).toBeNull();
  expect(f.said).toEqual([{ mini: 1, type: "project.go", project: "trip" }]);
  expect([...root.querySelectorAll('[role="tab"]')]).toHaveLength(2);
  expect(front()?.dataset.tabKey).not.toBe("c");
  await feed(prompt("/w/trip/tools"), "new1");
  await vi.waitFor(() => expect(socket("new1").typed()).toBe("make maps"), { timeout: 3000 });
  await pause(150);
  expect(socket("new1").typed()).toBe("make maps");
  expect(socket("b1").typed()).toBe("");
  // It is Trip's for good, not only while the person is there.
  await go(null);
  expect(front()?.getAttribute("aria-label")).toBe("Notes");
  expect([...root.querySelectorAll('[role="tab"]')].map((t) => t.getAttribute("aria-label")?.split(", ").at(-1))).toEqual(["Notes", "In Shop", "In Trip", "In Trip"]);
});

it("the row's button does the same, and one that ran in no project opens where the person is", async () => {
  await boot();
  await go("shop");
  await somePast();
  await openPicker();
  await key("ArrowDown");
  // The keyboard is on the row's button; when another row is picked the button goes, and the field has the keyboard.
  const onButton = async (name: string) => { const b = picker()?.querySelector<HTMLButtonElement>(".ran-go"); b?.focus(); expect(document.activeElement).toBe(b); await act(async () => { b?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); }); };
  await onButton("Enter"); // left to the button itself: nothing is inserted
  expect(picker()).toBeTruthy();
  await onButton("ArrowDown");
  expect(document.activeElement).toBe(picker()?.querySelector("input"));
  await key("ArrowUp");
  await act(async () => { picker()?.querySelector<HTMLButtonElement>(".ran-go")?.click(); });
  await vi.waitFor(() => expect(f.spawned).toEqual([{ cwd: "/w" }]));
  await pause(50);
  expect(f.said).toEqual([]);
  expect([...root.querySelectorAll('[role="tab"]')]).toHaveLength(2);
  expect(socket("b1").typed()).toBe("");
});

it("offers the other project's place also while the terminal in front is in that same folder", async () => {
  await boot();
  await go("shop");
  await ended("b1", "make cart", "/w/shop");
  await go("trip");
  await cd("c1", "/w/shop");
  await openPicker();
  expect(options()[0]?.textContent).toContain("Open where it ran");
  await key("Enter", { ctrlKey: true });
  await vi.waitFor(() => expect(f.said).toContainEqual(expect.objectContaining({ type: "project.go", project: "shop" })));
});

it("says when the folder is gone, and opens and moves nothing", async () => {
  f.gone.add("/w/trip/tools");
  await boot();
  await go("shop");
  await somePast();
  await openPicker();
  await key("ArrowDown"); await key("ArrowDown"); await key("Enter", { ctrlKey: true });
  await vi.waitFor(() => expect(f.toast.mock.calls).toEqual([["tools is gone or can't be opened, so no terminal was opened."]]));
  expect([f.said, f.spawned, root.querySelectorAll('[role="tab"]').length]).toEqual([[], [], 1]);
});

it("says whose folder the terminal in front is in when that is not its tab's project", async () => {
  await boot();
  await go("shop");
  await pause(30);
  expect([mark(), front()?.getAttribute("aria-label")]).toEqual([null, "Server"]);
  await cd("b1", "/w/trip/src");
  await vi.waitFor(() => expect(mark()?.textContent).toBe("In Trip's folder"));
  expect(mark()?.querySelector(".mini-project-tile")).toBeTruthy();
  expect(front()?.getAttribute("aria-label")).toBe("Server, In Trip's folder");
  expect(front()?.title).toContain("· In Trip's folder");
  // Keys and output ask the host nothing more.
  const asked = f.stat.mock.calls.length;
  await feed("building\r\n", "b1");
  await go("trip"); await go("shop");
  expect(f.stat.mock.calls.length).toBe(asked);
  // While someone else may be looking the shell leaves the names out.
  await go("shop", false);
  expect(mark()?.textContent).toBe("In a project's folder");
  await go(null);
  await act(async () => { root.querySelectorAll<HTMLElement>('[role="tab"]')[1]?.click(); });
  expect(front()?.getAttribute("aria-label")).toBe("Server, In Shop, in Trip's folder");
  await cd("b1", "/w/shop/web");
  await vi.waitFor(() => expect(mark()).toBeNull());
  await cd("b1", "/elsewhere/trip");
  expect(mark()).toBeNull();
});

it("keeps the places beside the lines only while commands are kept, and drops both when that is turned off", async () => {
  f.settings = { persistHistory: true };
  f.stored["history/v1"] = ["make maps", "old one"];
  f.stored["history-places/v1"] = [["make maps", [{ project: "trip", folder: "/w/trip", at: 5, exit: 0 }]], ["not in the list", [{ at: 5 }]]];
  await boot();
  await go("shop");
  await ended("b1", "pnpm test", "/w/shop", 1);
  await ended("b1", "export SHOP_TOKEN=abc", "/w/shop");
  await vi.waitFor(() => expect(f.stored["history/v1"]).toEqual(["make maps", "old one", "pnpm test"]), { timeout: 3000 });
  expect(f.stored["history-places/v1"]).toEqual([
    ["make maps", [{ project: "trip", folder: "/w/trip", at: 5, exit: 0 }]], ["pnpm test", [{ project: "shop", folder: "/w/shop", at: expect.any(Number), exit: 1 }]],
  ]);
  f.settings = { persistHistory: false };
  await act(async () => { f.on.get("settings")?.(); });
  expect(Object.keys(f.stored).filter((k) => k.startsWith("history"))).toEqual([]);
  await ended("b1", "pnpm build", "/w/shop");
  await pause(1200);
  expect(Object.keys(f.stored).filter((k) => k.startsWith("history"))).toEqual([]);
});

it("without the shell's word the picker, the tabs and what is stored are as they always were", async () => {
  f.settings = { persistHistory: true };
  const kept = [["ls", [{ folder: "/w", at: 5 }]]];
  f.stored["history-places/v1"] = kept;
  await boot();
  await somePast();
  await cd("a1", "/w/trip");
  expect([mark(), front()?.getAttribute("aria-label")]).toEqual([null, "Notes"]);
  await openPicker();
  expect(groups()).toEqual([]);
  // The × that takes a command out is on the picked row, with the switch or without.
  expect(options().map((o) => [...o.children].filter((x) => !x.matches(".hrow-x")).map((x) => x.outerHTML).join(""))).toEqual(['<code class="cmd">pnpm test</code>', '<code class="cmd">ls -la</code>', '<code class="cmd">make maps</code>']);
  expect(picker()?.querySelector(".histlist")?.hasAttribute("data-past")).toBe(false);
  await key("Enter", { ctrlKey: true });
  expect([f.spawned, !!picker()]).toEqual([[], true]);
  await vi.waitFor(() => expect(f.stored["history/v1"]).toEqual(["make maps", "ls -la", "pnpm test"]), { timeout: 3000 });
  expect(f.stored["history-places/v1"]).toEqual(kept);
  expect(f.stat).not.toHaveBeenCalled();
});
