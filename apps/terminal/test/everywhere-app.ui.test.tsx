// @vitest-environment happy-dom
// Run one command in several projects (Labs), through the whole app: the real App, `LiveSession`, xterm and `PtyLink`, with a fake
// WebSocket, a fake Mini and shells that mark their commands. Without the shell's word, nothing of it is there.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { WORKSPACE } from "@mini/kit/src/workspacePath";

const f = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>, on: new Map<string, (payload?: unknown) => void>(), toast: vi.fn<(m: string) => void>(),
  stored: {} as Record<string, unknown>, sessions: [] as Record<string, unknown>[], gone: new Set<string>(), spawned: [] as { cwd?: string }[], stat: vi.fn(),
  said: [] as unknown[], killed: [] as string[], alerts: [] as unknown[],
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", get settings() { return f.settings; }, view: { slot: "pane" }, visible: true, wsUrl: (p: string) => `ws://127.0.0.1:1${p}`,
    on: (event: string, cb: (payload?: unknown) => void) => { f.on.set(event, cb); return () => { f.on.delete(event); }; }, handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    fs: { stat: f.stat },
    pty: {
      snapshot: vi.fn(), rename: vi.fn(), kill: async (id: string) => { f.killed.push(id); f.sessions = f.sessions.filter((s) => s.id !== id); }, list: async () => f.sessions.map((s) => ({ ...s })),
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
    updateSettings: vi.fn(async () => {}), activities: { trigger: async (name: string) => { f.alerts.push(name); } },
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
const { parseProjectDesk, setProjectDesk } = await import("@mini/kit");

const root = document.createElement("div");
const project = (id: string, name: string, folder?: string) => ({ id, name, color: "#0a84ff", ids: [], ...(folder ? { folder } : {}) });
const ALL = [project("shop", "Shop", "shop"), project("trip", "Trip", "trip"), project("blog", "Blog", "~/blog"), project("ideas", "Ideas")];
let projects = ALL;
const word = (here: string | null, names = true, workspace = "w") => parseProjectDesk({ workspace, here, projects: projects.map((p) => (names ? p : { ...p, name: "", folder: undefined })) });
const go = (here: string | null, names?: boolean) => act(async () => { setProjectDesk(word(here, names)); });
const shell = { postMessage: (m: { type?: string; project?: string | null }) => { if (m.type !== "project.sessions") f.said.push(m); if (m.type === "project.go") queueMicrotask(() => setProjectDesk(word(m.project ?? null))); } };
const osc = (s: string) => `\u001b]${s}\u0007`;
const prompt = (cwd: string) => `${osc(`7;file://h${cwd}`)}${osc("133;A")}$ `;
const pause = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const socket = (id: string) => { const s = FakeWs.all.filter((w) => w.url.endsWith(`/${id}`)).at(-1); if (!s) throw new Error(`no socket for ${id}`); return s; };
const feed = async (s: string, id: string) => { const ws = socket(id); act(() => ws.onmessage?.({ data: new TextEncoder().encode(s).buffer })); await pause(60); };
/** The host says a command ended in this session. */
const ended = (id: string, command: string | null, cwd: string, exitCode: number | null = 0) => act(async () => { f.on.get("pty.command")?.({ id, command, exitCode, cwd }); });
const cmd = (line: string) => `${osc(`7771;cmd;${btoa(line)}`)}${osc("133;C")}`;
/** This shell runs what was typed: its marks, what it prints, and its prompt again unless it goes on. */
const runs = async (id: string, line: string, out: string, exit?: number) => {
  await feed(`${line}\r\n${cmd(line)}${out}`, id);
  if (exit !== undefined) await feed(`${osc(`133;D;${exit}`)}${prompt(`/w/${id}`)}`, id);
};

const boot = async () => { document.body.append(root); await act(async () => { render(<App />, root); }); await pause(30); };

const panel = () => root.querySelector<HTMLElement>(".every");
const field = () => panel()?.querySelector<HTMLInputElement>('input[aria-label="Command"]') ?? null;
const button = (text: string, within: ParentNode | null = panel()) => [...(within?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === text || b.getAttribute("aria-label") === text);
const click = (el: HTMLElement | null | undefined) => act(async () => { if (!el) throw new Error("nothing to press"); el.click(); });
const type = (el: HTMLInputElement | null, value: string) => act(async () => { if (!el) throw new Error("no field"); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
const esc = () => act(async () => { panel()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
const title = () => panel()?.querySelector("h2")?.textContent;
/** "Shop, Done in 2 s, Already up to date." */
const rows = () => [...(panel()?.querySelectorAll(".every-row") ?? [])].map((r) => r.textContent);
const boxes = () => [...(panel()?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])];
const back = () => root.querySelector<HTMLButtonElement>(".every-word");
const tabs = () => [...root.querySelectorAll<HTMLElement>('[role="tab"]')].map((t) => t.dataset.tabKey);
const front = () => root.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.dataset.tabKey;
const menuRow = async () => { await click(root.querySelector<HTMLElement>('[aria-label="More"]')); return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent === "Run in several projects…"); };
const openPanel = async () => { await click(await menuRow()); await vi.waitFor(() => expect(panel()).toBeTruthy()); };
const submit = () => act(async () => { panel()?.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
/** The new terminals show their prompts, and get the line with Enter. */
const ready = async (line: string, ...ids: string[]) => {
  for (const id of ids) { await vi.waitFor(() => expect(() => socket(id)).not.toThrow()); await feed(prompt(`/w/${id}`), id); }
  await vi.waitFor(() => { for (const id of ids) expect(socket(id).typed()).toBe(`${line}\r`); }, { timeout: 3000 });
};
const tab = (key: string, project?: string) => ({ key, name: "", focus: `${key}1`, layout: { kind: "pane", id: `${key}1` }, ...(project ? { project } : {}) });
const homes = (key: string) => (f.stored["layout/v1"] as { tabs: { key: string; project?: string; focus: string }[] }).tabs.find((t) => t.focus === key)?.project;

beforeEach(() => {
  FakeWs.all = [];
  projects = ALL;
  f.sessions = [{ id: "a1", status: "running", cwd: "/w", customName: "Notes" }, { id: "b1", status: "running", cwd: "/w/shop", customName: "Server" }];
  f.stored = { "layout/v1": { tabs: [tab("a"), tab("b", "shop")], active: "a", schemes: {} } };
  f.stat.mockImplementation(async (p: string) => (p === `${WORKSPACE}/gone` ? { exists: false, kind: "file" } : { exists: true, kind: "dir", name: "w" }));
  vi.stubGlobal("parent", shell);
});
afterEach(async () => {
  await act(async () => { render(null, root); setProjectDesk(null); });
  root.remove(); document.body.replaceChildren();
  f.on.clear(); f.gone.clear(); f.spawned = []; f.settings = {}; f.said = []; f.killed = []; f.alerts = []; f.toast.mockClear(); f.stat.mockReset();
});

it("opens with the last command and every project that has a folder, and runs nothing yet", async () => {
  await boot();
  await go("shop");
  await feed(prompt("/w/shop"), "b1");
  await runs("b1", "pnpm install", "Done", 0);
  await openPanel();
  expect([field()?.value, document.activeElement === field(), title()]).toEqual(["pnpm install", true, "Run in several projects"]);
  expect(boxes().map((b) => [b.closest("label")?.textContent, b.checked])).toEqual([["Shop", true], ["Trip", true], ["Blog", true]]);
  expect(button("Run in 3 projects")?.disabled).toBe(false);
  await act(async () => { boxes()[1]?.click(); });
  expect(button("Run in 2 projects")).toBeTruthy();
  await type(field(), "  ");
  expect(button("Run in 2 projects")?.disabled).toBe(true);
  await submit();
  await type(field(), "rm -rf build");
  expect(panel()?.querySelector(".every-risk")?.textContent).toMatch(/cannot be undone/);
  await pause(300);
  expect([f.spawned, f.said, socket("b1").typed()]).toEqual([[], [], ""]);
  await esc();
  expect([panel(), back()]).toEqual([null, null]);
});

it("runs in each project's folder and tab without moving the person, and says how it went", async () => {
  await boot();
  await go("shop");
  await openPanel();
  await type(field(), "git pull");
  await submit();
  await vi.waitFor(() => expect(f.spawned).toEqual([{ cwd: `${WORKSPACE}/shop` }, { cwd: `${WORKSPACE}/trip` }, { cwd: "~/blog" }]));
  expect([title(), panel()?.contains(document.activeElement), document.activeElement?.tagName]).toEqual(["Running in 3 projects", true, "H2"]);
  await ready("git pull", "new1", "new2", "new3");
  expect([front(), f.said, panel()?.contains(document.activeElement)]).toEqual(["b", [], true]);
  await vi.waitFor(() => expect([homes("new1"), homes("new2"), homes("new3")]).toEqual(["shop", "trip", "blog"]), { timeout: 3000 });
  expect(rows()).toEqual(["Shop, Running", "Trip, Running", "Blog, Running"]);
  await runs("new1", "git pull", "Updating 1..2\r\nFast-forward\r\n\r\n", 0);
  await runs("new2", "git pull", "fatal: not a git repository\r\n", 128);
  await runs("new3", "git pull", "Receiving objects:  40%");
  await vi.waitFor(() => expect(rows()).toEqual(["Shop, Done in under 1 s, Fast-forward", "Trip, Failed (exit 128), fatal: not a git repository", "Blog, Running, Receiving objects: 40%"]));
  expect([title(), root.querySelector(".tabs [role=status]")?.textContent, back()?.textContent]).toEqual(["1 of 3 done, Trip failed", "1 of 3 done, Trip failed", "Running in 3 projects, 1 failed"]);
  expect(button("Run again where it failed")).toBeUndefined();
  await feed(`\r\nAlready up to date.\r\n${osc("133;D;0")}${prompt("/w/new3")}`, "new3");
  await vi.waitFor(() => expect(title()).toBe("2 of 3 done, Trip failed"));
  expect([socket("a1").typed(), socket("b1").typed()]).toEqual(["", ""]);

  // Again, only where it failed, in the terminal it has there.
  await click(button("Run again where it failed"));
  await vi.waitFor(() => expect(socket("new2").typed()).toBe("git pull\rgit pull\r"), { timeout: 3000 });
  expect(rows()).toEqual(["Shop, Done in under 1 s, Fast-forward", "Trip, Running", "Blog, Done in under 1 s, Already up to date."]);
  expect([f.spawned.length, socket("new1").typed()]).toEqual([3, "git pull\r"]);
  await runs("new2", "git pull", "Already up to date.\r\n", 0);
  await vi.waitFor(() => expect(title()).toBe("Done in all 3 projects"));
  // Closing it is the end of it: what worked and nobody opened goes, and is not what Reopen closed tab brings back.
  await click(button("Close"));
  await vi.waitFor(() => expect(f.killed.sort()).toEqual(["new1", "new2", "new3"]));
  expect([panel(), back(), front(), tabs()]).toEqual([null, null, "b", ["b"]]);
  await click(root.querySelector<HTMLElement>('[aria-label="More"]'));
  expect(document.body.textContent).not.toContain("Reopen closed tab");
});

it("a press on a row goes to that project's terminal; what failed or was opened stays, and the word leads back until it is dismissed", async () => {
  await boot();
  await go("shop");
  await openPanel();
  await type(field(), "npm test");
  await submit();
  await ready("npm test", "new1", "new2", "new3");
  await click(button("Close"));
  expect([panel(), back()?.textContent, f.killed]).toEqual([null, "Running in 3 projects", []]);
  await runs("new1", "npm test", "ok\r\n", 0);
  await runs("new2", "npm test", "1 failed\r\n", 1);
  await vi.waitFor(() => expect(back()?.textContent).toBe("Running in 3 projects, 1 failed"));
  // While it runs the menu shows the one there is.
  await openPanel();
  expect([field(), rows()[1]]).toEqual([null, "Trip, Failed (exit 1), 1 failed"]);
  await click(panel()?.querySelectorAll<HTMLElement>("button.every-row")[1]);
  await vi.waitFor(() => expect(f.said).toEqual([{ mini: 1, type: "project.go", project: "trip" }]));
  await pause(30);
  expect([panel(), tabs().length, f.killed]).toEqual([null, 1, []]);
  await vi.waitFor(() => expect(homes("new2")).toBe("trip"), { timeout: 3000 });
  expect(root.querySelector('[role="tab"][aria-selected="true"]')).toBeTruthy();
  await runs("new3", "npm test", "ok\r\n", 0);
  await vi.waitFor(() => expect(back()?.textContent).toBe("Ran in 3 projects, 1 failed"));
  await click(back());
  await click(panel()?.querySelectorAll<HTMLElement>("button.every-row")[2]);
  await pause(30);
  expect(f.killed).toEqual([]);
  await click(back());
  await click(button("Close"));
  await vi.waitFor(() => expect(f.killed).toEqual(["new1"]));
  expect(back()?.textContent).toBe("Ran in 3 projects, 1 failed");
  await click(back());
  expect([...(panel()?.querySelectorAll(".every-row") ?? [])].map((r) => r.tagName)).toEqual(["DIV", "BUTTON", "BUTTON"]);
  await click(button("Run another command…"));
  expect([field()?.value, back() !== null]).toEqual(["npm test", true]);
  await esc();
  await click(back());
  await click(button("Dismiss"));
  await pause(30);
  expect([panel(), back(), f.killed]).toEqual([null, null, ["new1"]]);
});

it("runs four at a time, and Stop interrupts those and lets the rest not begin", async () => {
  projects = ["a", "b", "c", "d", "e", "f"].map((x) => project(x, x.toUpperCase(), x));
  await boot();
  await go(null);
  await openPanel();
  await type(field(), "npm start");
  await submit();
  await ready("npm start", "new1", "new2", "new3", "new4");
  expect([f.spawned.length, rows().slice(3)]).toEqual([4, ["D, Running", "E, Waiting", "F, Waiting"]]);
  await runs("new1", "npm start", "bye\r\n", 0);
  await ready("npm start", "new5");
  expect([f.spawned.length, rows()[5]]).toEqual([5, "F, Waiting"]);
  await click(button("Stop"));
  expect(rows().slice(1)).toEqual(["B, Stopping", "C, Stopping", "D, Stopping", "E, Stopping", "F, Stopped"]);
  expect(["new1", "new2", "new5"].map((id) => socket(id).typed())).toEqual(["npm start\r", "npm start\r\u0003", "npm start\r\u0003"]);
  for (const id of ["new2", "new3", "new4", "new5"]) await runs(id, "npm start", "^C\r\n", 130);
  await vi.waitFor(() => expect([title(), f.spawned.length]).toEqual(["1 of 6 done, 5 stopped", 5]));
  // "npm start" may have left something running, so its terminal is the person's to close; so are the stopped ones.
  await click(button("Close"));
  await pause(50);
  expect(f.killed).toEqual([]);
});

it("says so for a folder that is gone, and runs in the others only", async () => {
  projects = [project("shop", "Shop", "shop"), project("old", "Old", "gone"), project("blog", "Blog", "~/blog")];
  f.gone.add("~/blog");
  await boot();
  await go("shop");
  await openPanel();
  await vi.waitFor(() => expect(boxes().map((b) => [b.checked, b.disabled])).toEqual([[true, false], [false, true], [true, false]]));
  expect(boxes()[1]?.closest("label")?.textContent).toBe("OldIts folder is gone");
  await type(field(), "ls");
  await submit();
  await vi.waitFor(() => expect(rows()[1]).toBe("Blog, Not run, Its folder is gone or can't be opened"));
  await ready("ls", "new1");
  await runs("new1", "ls", "a b\r\n", 0);
  await vi.waitFor(() => expect(title()).toBe("1 of 2 done, Blog not run"));
  expect([f.spawned, f.toast.mock.calls, root.querySelector(".banner")]).toEqual([[{ cwd: `${WORKSPACE}/shop` }], [], null]);
});

it("a shell that never says how it ended stays at Running, and the host's word of the end counts when the marks do not come", async () => {
  projects = ALL.slice(0, 2);
  await boot();
  await go("shop");
  await openPanel();
  await type(field(), "make all");
  await submit();
  // This one marks no commands: only the paste mode shells have at their prompt.
  await vi.waitFor(() => expect(() => socket("new1")).not.toThrow());
  await feed("\u001b[?2004h$ ", "new1");
  await vi.waitFor(() => expect(socket("new1").typed()).toContain("\r"), { timeout: 3000 });
  await feed("\u001b[?2004lbuilding\r\n", "new1");
  await feed("\u001b[?2004h$ ", "new1");
  await ready("make all", "new2");
  await vi.waitFor(() => expect(rows()[0]).toBe("Shop, Running, This shell does not say when a command ends. Open it to look"), { timeout: 3000 });
  await pause(300);
  await ended("new2", "make all", "/w/trip", 2);
  await vi.waitFor(() => expect(rows()[1]).toBe("Trip, Failed (exit 2)"), { timeout: 3000 });
  // Nothing more will be heard, so there is a way on; it never says that all is done, and nothing is closed.
  expect([title(), !!button("Run another command…"), !!button("Dismiss")]).toEqual(["0 of 2 done, Trip failed", true, true]);
  await click(button("Dismiss"));
  await pause(30);
  expect([back(), f.killed]).toEqual([null, []]);
});

it("the picked line of the history opens it there; each place it ran goes into the history, and a secret never does", async () => {
  await boot();
  await go("shop");
  await ended("b1", "make maps", "/w/shop");
  await ended("b1", "pnpm lint", "/w/shop");
  const history = async () => { await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", ctrlKey: true, altKey: true, bubbles: true, cancelable: true })); }); await vi.waitFor(() => expect(root.querySelector('[aria-label="Command history"]')).toBeTruthy()); return root.querySelector<HTMLElement>('[aria-label="Command history"]'); };
  let picker = await history();
  await act(async () => { picker?.querySelector("input")?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  await click(button("Run in several projects…", picker));
  await vi.waitFor(() => expect(field()?.value).toBe("make maps"));
  expect(root.querySelector('[aria-label="Command history"]')).toBeNull();
  await type(field(), "git status");
  await submit();
  await ready("git status", "new1", "new2", "new3");
  await runs("new2", "git status", "clean\r\n", 0);
  await ended("new2", "git status", "/w/trip");
  await runs("new1", "git status", "clean\r\n", 0); await ended("new1", "git status", "/w/shop");
  await runs("new3", "git status", "clean\r\n", 0); await ended("new3", "git status", "/home/blog", 0);
  await vi.waitFor(() => expect(title()).toBe("Done in all 3 projects"));
  await click(button("Close"));
  await vi.waitFor(() => expect(f.killed).toHaveLength(3));
  picker = await history();
  expect([...(picker?.querySelectorAll('[role="option"] .cmd') ?? [])].map((c) => c.textContent)).toEqual(["git status", "pnpm lint", "make maps"]);
  await go("trip");
  expect(picker?.querySelector('[role="group"]')?.getAttribute("aria-label")).toBe("In Trip");
  expect(picker?.querySelector('[role="group"] .cmd')?.textContent).toBe("git status");
  await click(button("Run in several projects…", picker));
  await vi.waitFor(() => expect(field()).toBeTruthy());
  await type(field(), "deploy --token abc");
  await submit();
  await ready("deploy --token abc", "new4", "new5", "new6");
  await ended("new4", "deploy --token abc", "/w/shop");
  await esc();
  picker = await history();
  expect(picker?.textContent).not.toContain("deploy");
});

it("while names are hidden or Mini is locked nothing new starts or shows, and another workspace drops the list", async () => {
  projects = ["a", "b", "c", "d", "e"].map((x) => project(x, x.toUpperCase(), x));
  await boot();
  await go(null);
  await openPanel();
  await type(field(), "npm test");
  await submit();
  await ready("npm test", "new1", "new2", "new3", "new4");
  await act(async () => { setProjectDesk(null); });
  expect([panel(), back(), root.querySelector(".tabs [role=status]")]).toEqual([null, null, null]);
  await runs("new1", "npm test", "no\r\n", 1);
  await pause(50);
  expect(f.spawned).toHaveLength(4);
  await go(null, false);
  await vi.waitFor(() => expect(f.spawned).toHaveLength(5));
  await click(back());
  expect(title()).toBe("0 of 5 done, 1 failed");
  expect(rows()[0]).toBe("A project, Failed (exit 1), no");
  await act(async () => { setProjectDesk(word(null, true, "other")); });
  await pause(30);
  expect([panel(), back(), f.killed]).toEqual([null, null, []]);
});

it("covers secrets in the last line when the person has them covered on screen", async () => {
  f.settings = { labsCoverSecrets: true };
  projects = ALL.slice(0, 2);
  await boot();
  await go("shop");
  await openPanel();
  await type(field(), "cat .env");
  await submit();
  await ready("cat .env", "new1", "new2");
  await runs("new1", "cat .env", "SHOP_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789\r\n", 0);
  await vi.waitFor(() => expect(rows()[0]).toContain("SHOP_TOKEN=█"));
  expect(panel()?.innerHTML).not.toContain("ghp_abc");
});

it("without the shell's word, or with one project that has a folder, there is nothing of it", async () => {
  await boot();
  await ended("a1", "ls", "/w");
  expect(await menuRow()).toBeUndefined();
  expect([back(), root.querySelector(".tabs [role=status]")]).toEqual([null, null]);
  await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", ctrlKey: true, altKey: true, bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Command history"]')).toBeTruthy());
  expect(root.querySelector('[aria-label="Command history"]')?.innerHTML).not.toMatch(/several projects|hist-top/);
  projects = [project("shop", "Shop", "shop"), project("ideas", "Ideas")];
  await go("shop");
  expect(root.querySelector('[aria-label="Command history"]')?.innerHTML ?? "").not.toContain("several projects");
  expect(f.stat).not.toHaveBeenCalled();
});
