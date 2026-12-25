// @vitest-environment happy-dom
// Labs: What came in after a pull, through the whole app: the line at the foot of the pane, its list, and what each press sends. The
// real App, `LiveSession`, xterm and `PtyLink`, with a fake WebSocket and a fake Mini. What git moved is in after-pull.test.ts.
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
  stored: {} as Record<string, unknown>,
  files: {} as Record<string, string>,
  old: new Set<string>(),
  said: null as unknown,
  call: vi.fn(async (_name: string, _args: unknown): Promise<unknown> => f.said),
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
    intents: { send: f.sent },
    fs: {
      stat: async (p: string) => (p in f.files ? { exists: true, kind: "file", size: f.files[p]?.length } : Object.keys(f.files).some((k) => k.startsWith(`${p}/`)) ? { exists: true, kind: "dir" } : { exists: false }),
      list: async (p: string) => [...new Set(Object.keys(f.files).filter((k) => k.startsWith(`${p}/`)).map((k) => k.slice(p.length + 1).split("/")[0] ?? ""))].map((name) => ({ name, kind: `${p}/${name}` in f.files ? "file" : "dir", size: 1, mtime: f.old.has(`${p}/${name}`) ? 0 : Date.now() })),
      read: async (p: string, o?: { encoding?: string }) => { const t = f.files[p]; if (t === undefined) throw new Error("not there"); return o?.encoding === "base64" ? { data: btoa(t) } : t; },
    },
    link: { provide: () => undefined, consume: (id: string) => ({ status: { state: "down" }, on: (_: string, fn: (s: unknown) => void) => { queueMicrotask(() => fn({ state: id === "editor.camein" && f.said ? "up" : "down" })); return () => {}; }, call: f.call, close: () => {} }) },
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

await import("../src/afterPullBar"); // it loads with the switch, and a first command must not be quicker than that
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
const by = <T extends HTMLElement = HTMLElement>(sel: string, words: string | RegExp) => [...document.querySelectorAll<T>(sel)].find((e) => (typeof words === "string" ? e.textContent?.includes(words) || e.getAttribute("aria-label") === words : words.test(e.textContent ?? "")));
const press = async (e: HTMLElement | undefined) => { if (!e) throw new Error("nothing to press"); await act(async () => { e.click(); }); await pause(30); };

async function boot(settings: Record<string, unknown> = {}) {
  f.settings = settings;
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(FakeWs.all.length).toBeGreaterThan(0));
  await pause(30);
  await feed(prompt()); // the first chunk is a replay: what follows is news
}

beforeEach(() => { FakeWs.all = []; });
afterEach(async () => {
  vi.useRealTimers();
  await act(async () => { render(null, root); });
  root.remove(); document.body.replaceChildren();
  f.on.clear(); f.stored = {}; f.sessions = null; f.slot = "pane";
  f.files = {}; f.old.clear(); f.said = null;
  for (const m of [f.call, f.toast, f.copied, f.sent, f.kvSet, f.openView]) m.mockClear();
});

const bar = () => root.querySelector<HTMLElement>(".pane-term:not(.hidden) .after-line");
const typed = (id = "one") => socket(id).typed();
const A = "a".repeat(40), B = "b".repeat(40);
const says = () => bar()?.textContent?.replace(/\s+/g, " ") ?? null;
/** git wrote this down just now. */
let nth = 0;
const moved = (what = `pull: Fast-forward ${++nth}`, from = A, to = B) => { f.files["/w/.git/logs/HEAD"] = `${f.files["/w/.git/logs/HEAD"] ?? ""}${from} ${to} Zo <z@x.y> ${Math.floor(Date.now() / 1000)} +0100\t${what}\n`; };
const pull = async (cmd = "git pull", out = "Fast-forward\r\n 3 files changed, 9 insertions(+)\r\n", code = 0) => { await feed(start(cmd)); if (!code) moved(); await feed(`${out}${osc(`133;D;${code}`)}${prompt()}`); await pause(120); };
const LAB = { labsAfterPull: true };

it("says what came in, offers the first thing to do and lists the rest; each waits at the prompt", async () => {
  f.files = { "/w/package.json": "{}", "/w/package-lock.json": "{}", "/w/.nvmrc": "22\n", "/w/go.mod": "" };
  f.said = { files: 12, commits: 3, changed: [".nvmrc", "package-lock.json", "go.mod"], names: [] };
  await boot(LAB);
  await pull();
  expect(says()).toBe("12 files came in from 3 commitsSee themGet Node 222 more");
  expect(f.call.mock.lastCall?.[1]).toEqual({ folder: "/w", from: A, to: B, paths: [".nvmrc", "package-lock.json", "go.mod"], examples: [] });
  await press(by("button", "2 more to do"));
  await press(by(".after-rows button", "Install packages"));
  expect(typed()).toMatch(/npm ci/);
  expect(typed()).not.toMatch(/npm ci[^\n\r]*[\r\n]/);
  expect(root.querySelector(".after-rows")).toBeNull();
  // It went well: what is left comes back. Another command takes the line away.
  await feed(ran("npm ci"));
  expect(says()).toBe("2 things left to do after the pullGet Node 221 more");
  await feed(ran("ls"));
  expect(bar()).toBeNull();
});

it("opens exactly those changes in the Editor, and the settings that are missing by name alone", async () => {
  f.files = { "/w/.env.example": "A=1\nMAIL=\nTAX=\n", "/w/.env": "A=hush\n" };
  f.old.add("/w/.env");
  f.said = { files: 1, commits: 1, changed: [], names: ["TAX"] };
  await boot(LAB);
  await pull();
  await press(by("button", "See them"));
  expect(f.sent.mock.lastCall?.[0]).toEqual({ intent: "show.changes", data: { between: { folder: "/w", from: A, to: B }, title: "What came in" } });
  const add = by("button", "Add 1 missing setting");
  expect(add?.title).toMatch(/^1 new setting is missing from \.env\./);
  await press(add);
  expect(f.sent.mock.lastCall?.[0]).toEqual({ intent: "open.file", data: { path: "/w/.env", mime: "text/plain", settings: { example: "/w/.env.example", names: ["TAX"] } } });
  expect(JSON.stringify([f.sent.mock.calls, f.call.mock.calls, document.body.innerHTML])).not.toContain("hush");
});

it("without the Editor it says what git printed", async () => {
  await boot(LAB);
  await pull();
  expect(says()).toBe("3 files came inSee them");
});

it("says nothing when nothing moved, when the pull failed, and with the switch off", async () => {
  await boot(LAB);
  f.files = { "/w/.git/logs/HEAD": `${A} ${B} Zo <z@x.y> 1700000000 +0100\tpull: Fast-forward\n` };
  await feed(ran("git pull", "Already up to date.\r\n")); await pause(120);
  expect(bar()).toBeNull();
  await pull("git pull", "fatal: no\r\n", 1);
  expect(bar()).toBeNull();
  await act(async () => { render(null, root); });
  FakeWs.all = [];
  await boot({});
  await pull();
  expect(bar()).toBeNull();
});

it("a pull again right after it finds nothing new is no news", async () => {
  await boot(LAB);
  await pull();
  expect(says()).not.toBeNull();
  await feed(ran("git pull", "Already up to date.\r\n")); await pause(120);
  expect(bar()).toBeNull();
});

it("one line at a time: a conflict has it alone, and what came in takes the place of 'Fixed'", async () => {
  await boot({ ...LAB, labsAfterFail: true });
  await pull("git pull", "CONFLICT (content): Merge conflict in a.txt\r\nAutomatic merge failed; fix conflicts and then commit the result.\r\n", 1);
  expect(root.querySelectorAll(".after-line")).toHaveLength(1);
  expect(says()).toMatch(/^1 file is in conflict/);
  await pull();
  expect(root.querySelectorAll(".after-line")).toHaveLength(1);
  expect(says()).toMatch(/^3 files came in/);
});
