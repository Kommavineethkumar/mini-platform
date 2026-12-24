// @vitest-environment happy-dom
// "Open in Terminal" from another app (`open.terminal`), through the whole app: the real App, `LiveSession`, xterm and `PtyLink`,
// with a fake WebSocket and a fake Mini. A new tab in the folder, the command at the prompt without Enter, on a view that is
// open and on one this opened, and what is said when the folder is gone.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { WORKSPACE } from "@mini/kit/src/workspacePath";

const f = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  on: new Map<string, (payload?: unknown) => void>(),
  toast: vi.fn<(m: string) => void>(),
  stored: {} as Record<string, unknown>,
  gets: [] as string[],
  fail: null as null | "get" | "set",
  sessions: [] as Record<string, unknown>[],
  /** Folders the host refuses, and how many more terminals it will start. */
  goneFolders: new Set<string>(),
  room: 99,
  spawned: [] as { cwd?: string; name?: string }[],
  kill: vi.fn(async (_: string) => {}),
  /** What the view was opened with. */
  launched: null as null | { intent: string; data: unknown },
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", get settings() { return f.settings; }, view: { slot: "pane" }, visible: true,
    wsUrl: (p: string) => `ws://127.0.0.1:1${p}`,
    on: (event: string, cb: (payload?: unknown) => void) => { f.on.set(event, cb); if (event === "intent" && f.launched) { const i = f.launched; queueMicrotask(() => cb(i)); } return () => { f.on.delete(event); }; },
    handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: {
      snapshot: vi.fn(), rename: vi.fn(), kill: f.kill, list: async () => f.sessions.map((s) => ({ ...s })),
      spawn: async (o: { cwd?: string; name?: string }) => {
        if (f.spawned.length >= f.room) throw Object.assign(new Error("too many open terminals"), { code: "limit" });
        if (o.cwd && f.goneFolders.has(o.cwd)) throw Object.assign(new Error("not a folder"), { code: "invalid_input" });
        f.spawned.push({ ...(o.cwd ? { cwd: o.cwd } : {}), ...(o.name ? { name: o.name } : {}) });
        const s = { id: `new${f.spawned.length}`, status: "running", cwd: o.cwd ?? "/default", ...(o.name ? { customName: o.name } : {}) };
        f.sessions.push(s);
        return s;
      },
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }),
    },
    kv: {
      get: async (k: string) => { f.gets.push(k); if (f.fail === "get" && k === "setups/v1") throw new Error("no"); return f.stored[k] === undefined ? undefined : JSON.parse(JSON.stringify(f.stored[k])); },
      set: async (k: string, v: unknown) => { if (f.fail === "set" && k === "setups/v1") throw new Error("no"); f.stored[k] = JSON.parse(JSON.stringify(v)); },
      delete: async () => {},
    },
    intents: { send: async () => ({ ok: true }) },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: f.toast, toastError: f.toast },
    updateSettings: vi.fn(async () => {}),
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
const root = document.createElement("div");
const ESC = "\u001b", BEL = "\u0007";
const osc = (s: string) => `${ESC}]${s}${BEL}`;
const prompt = (cwd = "/w") => `${osc(`7;file://h${cwd}`)}${osc("133;A")}$ `;


const pause = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const socket = (id: string) => { const s = FakeWs.all.filter((w) => w.url.endsWith(`/${id}`)).at(-1); if (!s) throw new Error(`no socket for ${id}`); return s; };
const feed = async (s: string, id = "one") => { const ws = socket(id); act(() => ws.onmessage?.({ data: new TextEncoder().encode(s).buffer })); await pause(60); };
const tabs = () => [...root.querySelectorAll('[role="tab"]')].map((t) => t.querySelector(".tlabel")?.textContent);
const boot = async () => {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await pause(30);
};

const ask = async (data: unknown) => { await act(async () => { f.on.get("intent")?.({ intent: "open.terminal", data, from: "dev.mini.files" }); }); await pause(30); };
const front = () => root.querySelector('[role="tab"][aria-selected="true"] .tlabel')?.textContent;

beforeEach(() => { FakeWs.all = []; f.sessions = [{ id: "one", customName: "First", status: "running", cwd: "/w/app" }]; });
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove(); document.body.replaceChildren();
  f.on.clear(); f.stored = {}; f.gets = []; f.fail = null; f.goneFolders.clear(); f.room = 99; f.spawned = []; f.launched = null;
  f.toast.mockClear(); f.kill.mockClear();
});

it("opens a new tab in the folder with its name, and puts the command at the prompt without Enter once the shell is ready", async () => {
  await boot();
  await ask({ cwd: `${WORKSPACE}/web`, name: "Web tests", command: "npm test" });
  expect(f.spawned).toEqual([{ cwd: `${WORKSPACE}/web`, name: "Web tests" }]);
  expect(tabs()).toEqual(["First", "Web tests"]);
  expect(front()).toBe("Web tests");
  await feed("Update now? [Y/n] ", "new1");
  await pause(300);
  expect(socket("new1").typed()).toBe("");
  await feed(`\r\n${prompt("/w/web")}`, "new1");
  await vi.waitFor(() => expect(socket("new1").typed()).toBe("npm test"));
  await pause(200);
  expect(socket("new1").typed()).toBe("npm test"); // no Enter follows
  expect(socket("one").typed()).toBe("");
  expect(f.toast).not.toHaveBeenCalled();
});

it("opened by the request itself, it opens that one tab and not an empty one too", async () => {
  f.sessions = [];
  f.launched = { intent: "open.terminal", data: { cwd: "/w/api" } };
  await boot();
  await vi.waitFor(() => expect(f.spawned.length).toBeGreaterThan(0));
  await pause(100);
  expect(f.spawned).toEqual([{ cwd: "/w/api" }]);
});

it("keeps the tabs that were open when the request opened the view", async () => {
  f.launched = { intent: "open.terminal", data: { cwd: "/w/api", name: "api" } };
  await boot();
  await vi.waitFor(() => expect(tabs()).toEqual(["First", "api"]));
  expect(front()).toBe("api");
});

it("says so when the folder is gone, and opens nothing there or anywhere else", async () => {
  f.goneFolders.add("/w/old");
  await boot();
  await ask({ cwd: "/w/old", command: "npm test" });
  expect(f.spawned).toEqual([]);
  expect(tabs()).toEqual(["First"]);
  expect(f.toast.mock.calls).toEqual([["old is gone or can't be opened, so no terminal was opened."]]);
});

it("leaves out a command of more than one line, says so, and still opens the folder", async () => {
  await boot();
  await ask({ cwd: "/w/web", command: "npm test\nrm -rf x" });
  expect(f.spawned).toEqual([{ cwd: "/w/web" }]);
  expect(f.toast.mock.calls).toEqual([["The command was left out: it is not one line of plain text."]]);
  await feed(prompt("/w/web"), "new1");
  await pause(300);
  expect(socket("new1").typed()).toBe("");
});

it("does nothing for another hand-off", async () => {
  await boot();
  await act(async () => { f.on.get("intent")?.({ intent: "share.text", data: { text: "ls" } }); });
  await pause(30);
  expect(f.spawned).toEqual([]);
});

it("puts the command back in the session it ran in, at its empty prompt, and opens no tab", async () => {
  f.sessions.push({ id: "two", customName: "Second", status: "running", cwd: "/w/web" });
  await boot();
  await feed(prompt("/w/app"));
  await ask({ cwd: "/w/web", command: "npm test", session: "two" }); // its tab was not looked at yet: it connects now
  await feed(prompt("/w/web"), "two");
  await vi.waitFor(() => expect(socket("two").typed()).toBe("npm test"));
  expect(f.spawned).toEqual([]);
  expect(front()).toBe("Second");
  expect(socket("two").typed()).toBe("npm test"); // no Enter
  await feed("npm test", "two");
  await ask({ cwd: "/w/web", command: "npm test", session: "two" }); // pressed again: it is there already
  expect(f.spawned).toEqual([]);
  expect(socket("two").typed()).toBe("npm test");
});

it.each([
  ["is busy", `${prompt("/w/app")}sleep 9\r\n${osc("133;C")}`],
  ["is in another folder now", prompt("/w/else")],
])("opens a new tab when that session %s", async (_why, screen) => {
  await boot();
  await feed(prompt("/w/app"));
  await feed(screen);
  await ask({ cwd: "/w/app", command: "npm test", session: "one" });
  expect(f.spawned).toEqual([{ cwd: "/w/app" }]);
  expect(socket("one").typed()).toBe("");
});

it("opens a new tab when something is typed there, or the session is gone", async () => {
  await boot();
  await feed(prompt("/w/app"));
  const box = root.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea");
  await act(async () => { if (box) { box.value = "git"; box.dispatchEvent(new InputEvent("input", { data: "git", inputType: "insertText", bubbles: true })); } });
  await feed("git");
  const before = socket("one").typed();
  expect(before).toBe("git");
  await ask({ cwd: "/w/app", command: "npm test", session: "one" });
  expect(socket("one").typed()).toBe(before);
  await ask({ cwd: "/w/app", command: "npm test", session: "gone" });
  expect(f.spawned).toEqual([{ cwd: "/w/app" }, { cwd: "/w/app" }]);
});

it("puts the next command of a block in the terminal the one before it went to, wherever that is by now", async () => {
  await boot();
  await ask({ cwd: "/w/docs", command: "cd web", steps: "s1" });
  await feed(prompt("/w/docs"), "new1");
  await vi.waitFor(() => expect(socket("new1").typed()).toBe("cd web"));
  await feed(`cd web\r\n${osc("133;C")}${osc("133;D;0")}${prompt("/w/docs/web")}`, "new1");
  await ask({ cwd: "/w/docs", command: "npm ci", steps: "s1" });
  await vi.waitFor(() => expect(socket("new1").typed()).toBe("cd webnpm ci"));
  expect(f.spawned).toEqual([{ cwd: "/w/docs" }]);
  // It runs now: the next one does not wait for it, and starts where it was started.
  await feed(`npm ci\r\n${osc("133;C")}`, "new1");
  await ask({ cwd: "/w/docs", command: "npm test", steps: "s1" });
  expect(f.spawned).toEqual([{ cwd: "/w/docs" }, { cwd: "/w/docs/web" }]);
  // Another block, and another app with the same id, start in the page's own folder.
  await ask({ cwd: "/w/docs", command: "ls", steps: "s2" });
  await act(async () => { f.on.get("intent")?.({ intent: "open.terminal", data: { cwd: "/w/else", command: "ls", steps: "s1" }, from: "dev.mini.editor" }); }); await pause(30);
  expect(f.spawned.slice(2)).toEqual([{ cwd: "/w/docs" }, { cwd: "/w/else" }]);
});
