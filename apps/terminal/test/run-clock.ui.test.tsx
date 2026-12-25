// @vitest-environment happy-dom
// The clock of a command that was already running, or had ended, when this window opened on its session (another workspace, a restart):
// the screen is read back then, and what it says does not say when. The real App, `LiveSession`, xterm and `PtyLink`.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const f = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  slot: "pane",
  on: new Map<string, (payload?: unknown) => void>(),
  toast: vi.fn<(m: string) => void>(),
  copied: vi.fn<(t: string) => Promise<void>>(async () => {}),
  sent: vi.fn(async (_: unknown) => ({ ok: true })),
  kvSet: vi.fn(async (_key: string, _value: unknown) => {}),
  tell: vi.fn(async (..._: unknown[]) => {}),
  stored: {} as Record<string, unknown>,
  files: {} as Record<string, string>,
  /** A workspace folder with files in it, for "It passed before". */
  disk: null as null | { stat(p: string): unknown; list(p: string): unknown },
  sessions: null as unknown[] | null,
  handlers: new Map<string, (input: unknown, ctx?: unknown) => unknown>(),
  openView: vi.fn<(o: unknown) => void>(),
  active: null as null | ((v: boolean) => void),
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", get settings() { return f.settings; }, view: { get slot() { return f.slot; } }, visible: true,
    wsUrl: (p: string) => `ws://127.0.0.1:1${p}`,
    on: (event: string, cb: (payload?: unknown) => void) => { f.on.set(event, cb); return () => { f.on.delete(event); }; },
    handle: (id: string, fn: (input: unknown, ctx?: unknown) => unknown) => { f.handlers.set(id, fn); return () => { f.handlers.delete(id); }; },
    onActive: (notify: (value: boolean) => void) => { f.active = notify; notify(true); return () => { f.active = null; }; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: vi.fn(), kill: vi.fn(), list: async () => f.sessions ?? [{ id: "one", customName: "First", status: "running", cwd: "/w" }, { id: "two", customName: "Second", status: "running", cwd: "/w" }],
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }) },
    kv: { get: async (k: string) => f.stored[k], set: f.kvSet, delete: async () => {} },
    activities: { trigger: f.tell },
    intents: { send: f.sent },
    fs: { stat: async (p: string) => f.disk?.stat(p) ?? { exists: p === "/w/.git" }, list: async (p: string) => f.disk?.list(p) ?? Promise.reject(new Error("not there")), read: async (p: string) => f.files[p] ?? Promise.reject(new Error("not there")) },
    actions: { list: async () => [{ appId: "dev.mini.agent", id: "agent.chat.v1" }] }, ui: { setTitle: () => {}, toast: f.toast, toastError: f.toast, openView: f.openView },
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
Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: f.copied } });

const { App } = await import("../src/App");
const root = document.createElement("div");
const ESC = "\u001b", BEL = "\u0007";
const osc = (s: string) => `${ESC}]${s}${BEL}`;
const prompt = (cwd = "/w") => `${osc(`7;file://h${cwd}`)}${osc("133;A")}$ `;
const start = (cmd: string) => `${cmd}\r\n${osc(`7771;cmd;${btoa(cmd)}`)}${osc("133;C")}`;
const ran = (cmd: string, out = "", code = 0, cwd?: string) => `${start(cmd)}${out}${osc(`133;D;${code}`)}${prompt(cwd)}`;

const pause = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const socket = (id: string) => { const s = FakeWs.all.filter((w) => w.url.endsWith(`/${id}`)).at(-1); if (!s) throw new Error(`no socket for ${id}`); return s; };
const feed = async (s: string, id = "one") => { const ws = socket(id); act(() => ws.onmessage?.({ data: new TextEncoder().encode(s).buffer })); await pause(180); };

const pill = () => root.querySelector(".cmdpill")?.textContent;
const MIN = 60_000;
const session = (id: string, more: Record<string, unknown> = {}) => ({ id, customName: id, status: "running", cwd: "/w", ...more });

async function boot(sessions: unknown[]) {
  f.sessions = sessions;
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(FakeWs.all.length).toBeGreaterThan(0));
  await pause(30);
}

beforeEach(() => { FakeWs.all = []; });
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove(); document.body.replaceChildren();
  f.on.clear(); f.sessions = null; f.tell.mockClear();
});

it("goes on from when the command started, not from when the window opened", async () => {
  await boot([session("one", { commandRunning: true, commandStartedAt: Date.now() - 5 * MIN, commandEndedAt: null })]);
  await feed(prompt() + start("npm run build"));
  expect(pill()).toMatch(/^Running 5:0\d$/);
  await feed(`${osc("133;D;0")}${prompt()}`);
  expect(pill()).toMatch(/^Done · 5m( \ds)?$/);
});

it("says how long the last command took when it had ended before", async () => {
  const from = Date.now() - 10 * MIN;
  await boot([session("one", { commandRunning: false, lastExitCode: 0, commandStartedAt: from, commandEndedAt: from + 2 * MIN })]);
  await feed(prompt() + ran("ls") + ran("npm run build"));
  expect(pill()).toBe("Done · 2m");
  // The next one is seen from its start, whatever the list still says.
  await feed(start("ls"));
  expect(pill()).toBe("Running 0:00");
});

it("gives no time when nobody kept it", async () => {
  await boot([session("one", { commandRunning: true })]);
  await feed(prompt() + start("npm run build"));
  expect(pill()).toBe("Running");
  await feed(`${osc("133;D;1")}${prompt()}`);
  expect(pill()).toBe("Failed");
});

it("tells about a long command that ends elsewhere with its whole time, and nothing about one that had ended", async () => {
  await boot([session("one"), session("two", { commandRunning: true, commandStartedAt: Date.now() - 3 * MIN })]);
  const tab = (n: number) => act(async () => { const t = root.querySelectorAll<HTMLElement>('[role="tab"]')[n]; t?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); t?.click(); });
  await feed(prompt());
  await tab(1);
  await vi.waitFor(() => expect(() => socket("two")).not.toThrow());
  await tab(0);
  await feed(prompt() + ran("sleep 40") + start("npm test"), "two");
  expect(f.tell).not.toHaveBeenCalled();
  await feed(`${osc("133;D;0")}${prompt()}`, "two");
  expect(f.tell).toHaveBeenCalledOnce();
  expect(f.tell.mock.lastCall?.slice(0, 2)).toMatchObject(["command.finished", { title: "two", exit: 0, took: expect.stringMatching(/^3m/) as string }]);
});
