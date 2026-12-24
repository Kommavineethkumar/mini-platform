// @vitest-environment happy-dom
// Labs, Your project's commands, through the whole app: the real App, `LiveSession`, xterm and `PtyLink`, with a fake WebSocket and a
// fake Mini that holds a small project. Also the one line at the foot of a pane with every lab that offers something there.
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
  kvSet: vi.fn(async (key: string, value: unknown) => { f.stored[key] = value; }),
  stored: {} as Record<string, unknown>,
  sessions: null as unknown[] | null,
  handlers: new Map<string, (input: unknown, ctx?: unknown) => unknown>(),
  openView: vi.fn<(o: unknown) => void>(),
  active: null as null | ((v: boolean) => void),
  files: {} as Record<string, string>,
  refuse: "" as string,
  asked: [] as string[],
  watched: new Map<string, (c: { name?: string; kind: string }[]) => void>(),
  spawned: 0,
  access: new Set<(c: unknown) => void>(),
}));
/** Names under a folder of the fake disk; the workspace is /w. */
const under = (p: string) => { const at = p === "${workspace}" ? "/w" : p; if (f.refuse) throw Object.assign(new Error("no"), { code: f.refuse }); if (at !== "/w" && !at.startsWith("/w/")) throw Object.assign(new Error("no"), { code: "forbidden" });
  const out = new Map<string, "file" | "dir">(); for (const k of Object.keys(f.files)) if (k.startsWith(`${at}/`)) { const rest = k.slice(at.length + 1); out.set(rest.split("/")[0] ?? "", rest.includes("/") ? "dir" : "file"); }
  return [...out].map(([name, kind]) => ({ name, kind, size: 1, mtime: 1 })); };

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", get settings() { return f.settings; }, view: { get slot() { return f.slot; } }, visible: true,
    wsUrl: (p: string) => `ws://127.0.0.1:1${p}`,
    on: (event: string, cb: (payload?: unknown) => void) => { if (event === "access") { f.access.add(cb); return () => { f.access.delete(cb); }; } f.on.set(event, cb); return () => { f.on.delete(event); }; },
    handle: (id: string, fn: (input: unknown, ctx?: unknown) => unknown) => { f.handlers.set(id, fn); return () => { f.handlers.delete(id); }; },
    onActive: (notify: (value: boolean) => void) => { f.active = notify; notify(true); return () => { f.active = null; }; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: vi.fn(async () => ({ id: `new${++f.spawned}`, status: "running", cwd: "/w/shop" })), kill: vi.fn(), list: async () => f.sessions ?? [{ id: "one", customName: "First", status: "running", cwd: "/w" }, { id: "two", customName: "Second", status: "running", cwd: "/w" }],
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }) },
    fs: { list: async (p: string) => { f.asked.push(p); return under(p); }, read: async (p: string) => { f.asked.push(p); const t = f.files[p]; if (t === undefined) throw Object.assign(new Error("no"), { code: "not_found" }); return t; }, stat: async (p: string) => { const at = p === "${workspace}" ? "/w" : p; if (f.refuse) throw Object.assign(new Error("no"), { code: f.refuse }); if (at !== "/w" && !at.startsWith("/w/")) throw Object.assign(new Error("no"), { code: "forbidden" }); const dir = Object.keys(f.files).some((k) => k.startsWith(`${at}/`)); return { exists: dir || at in f.files, name: at.split("/").pop(), kind: dir ? "dir" : at in f.files ? "file" : "other", size: 1, mtime: 1 }; },
      watch: async (p: string, cb: (c: { name?: string; kind: string }[]) => void) => { f.watched.set(p, cb); return () => { f.watched.delete(p); }; } },
    kv: { get: async (k: string) => f.stored[k], set: f.kvSet, delete: async () => {} },
    intents: { send: f.sent },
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
const setLabs = async (next: Record<string, unknown>) => { f.settings = next; await act(async () => { f.on.get("settings")?.(); }); await pause(20); };
const by = <T extends HTMLElement = HTMLElement>(sel: string, words: string | RegExp) => [...document.querySelectorAll<T>(sel)].find((e) => (typeof words === "string" ? e.textContent?.includes(words) || e.getAttribute("aria-label") === words : words.test(e.textContent ?? "")));
const press = async (e: HTMLElement | undefined) => { if (!e) throw new Error("nothing to press"); await act(async () => { e.click(); }); await pause(30); };
const chord = async (key: string, on: EventTarget = window) => { await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); }); await pause(60); };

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
  for (const m of [f.toast, f.copied, f.sent, f.kvSet, f.openView]) m.mockClear();
});

const bar = () => root.querySelector<HTMLElement>(".pane-term:not(.hidden) .after-line");
const lastToast = () => f.toast.mock.lastCall?.[0];
const typed = (id = "one") => socket(id).typed();


const FAILED = "✖ adds up (1ms)\r\n✔ b (1ms)\r\nℹ tests 2\r\nℹ suites 0\r\nℹ pass 1\r\nℹ fail 1\r\nℹ cancelled 0\r\nℹ skipped 0\r\nℹ todo 0\r\nℹ duration_ms 9\r\n\r\n✖ failing tests:\r\n\r\ntest at test/a.test.js:5:1\r\n✖ adds up (1ms)\r\n  Error: too little\r\n      at x (file:///w/shop/test/a.test.js:6:3)\r\n";
const PASSED = "✔ adds up (1ms)\r\nℹ tests 1\r\nℹ pass 1\r\nℹ fail 0\r\n";
const PKG = JSON.stringify({ scripts: { test: "node --test", build: "tsc", deploy: "echo x" } });
const ON = { labsProject: true };
/** The person's own change on Mini's map. */
const access = (lost: string[], back: string[]) => { for (const fn of f.access) fn({ lost, back }); };
const picker = () => root.querySelector<HTMLElement>(".projpick");
const names = () => [...root.querySelectorAll(".projpick .prow")].map((e) => `${e.querySelector(".n")?.textContent} | ${e.querySelector(".cmd")?.textContent}`);
const field = () => { const e = root.querySelector<HTMLInputElement>(".projpick input"); if (!e) throw new Error("no picker"); return e; };
const write = async (text: string) => { await act(async () => { field().value = text; field().dispatchEvent(new Event("input", { bubbles: true })); }); await pause(10); };
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await pause(60); };
const run = () => root.querySelector<HTMLElement>(".project-run");
const labels = () => [...(bar()?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("aria-label")).filter((l) => !l?.endsWith("Show where it started")); // the words themselves
/** The shell is in the project. */
async function inShop(settings: Record<string, unknown> = ON) {
  f.files = { "/w/shop/package.json": PKG, "/w/shop/.git/HEAD": "", "/w/shop/src/a.js": "", "/w/shop/test/a.test.js": "", ...f.files };
  f.sessions = [{ id: "one", customName: "First", status: "running", cwd: "/w/shop" }];
  await boot(settings);
  await feed(ran("cd shop", "", 0, "/w/shop"));
  await pause(60);
}
const open = async () => { await chord("j"); await vi.waitFor(() => expect(names().length).toBeGreaterThan(0)); };
afterEach(() => { f.files = {}; f.refuse = ""; f.asked = []; f.watched.clear(); f.spawned = 0; });

it("off, reads nothing, shows nothing and leaves the key alone", async () => {
  await inShop({});
  await chord("j");
  await feed(ran("npm test", FAILED, 1, "/w/shop"));
  expect(f.asked).toEqual([]);
  expect(root.querySelector(".projpick, .project-run, .after-line")).toBeNull();
});

it("shows Run… in a project only while the shell waits, and runs what is picked in this session", async () => {
  await inShop();
  await vi.waitFor(() => expect(run()?.textContent).toBe("Run…"), { timeout: 8000 });
  await feed(start("sleep 9"));
  expect(run()).toBeNull();
  await feed(`${osc("133;D;0")}${prompt("/w/shop")}`);
  await press(run()?.querySelector("button") ?? undefined);
  await vi.waitFor(() => expect(names()).toEqual(["test | npm run test", "build | npm run build", "deploy | npm run deploy"]));
  expect(typed()).toBe("");
  await write("test price");
  expect(names()[0]).toBe("test | npm run test -- price");
  await key("Enter");
  expect(typed()).toBe("npm run test -- price\r");
  expect(picker()).toBeNull();
  expect(document.activeElement?.classList.contains("xterm-helper-textarea")).toBe(true);
});

it("puts it at the prompt with Alt, and beside with Ctrl; a session with a coding agent gets nothing typed, a new tab does", async () => {
  await inShop();
  await open();
  await write("build");
  await key("Enter", { altKey: true });
  expect(typed()).toBe("npm run build");
  await feed(`${osc("133;D;0")}${prompt("/w/shop")}`);
  f.sessions = [{ id: "one", customName: "First", status: "running", cwd: "/w/shop", agent: { id: "claude", label: "Claude Code", mark: "C", status: "working" } }];
  await act(async () => { f.active?.(false); f.active?.(true); });
  await pause(60);
  expect(run()).toBeNull();
  await open();
  expect(picker()?.textContent).toContain("A coding agent is running here. The script runs in a new tab.");
  expect(picker()?.querySelector(".pwatch")).toBeNull();
  await write("test");
  await key("Enter");
  expect(typed()).toBe("npm run build");
  await vi.waitFor(() => expect(f.spawned).toBe(1));
});

it("keeps how each command went, whoever typed it, and puts pinned ones in the bar", async () => {
  await inShop();
  await feed(ran("npm run build", "x", 1, "/w/shop"));
  await vi.waitFor(() => expect(f.kvSet.mock.calls.some(([k]) => k.startsWith("project/v1:"))).toBe(true));
  const saved = f.kvSet.mock.calls.find(([k]) => k.startsWith("project/v1:"));
  expect(saved?.[1]).toMatchObject({ runs: [{ command: "npm run build", folder: "shop", exit: 1, count: 1 }] });
  await open();
  expect(names()[0]).toBe("build | npm run build");
  expect(root.querySelector(".projpick .prow")?.textContent).toMatch(/Failed just now, 0\.\d s/);
  await press(by(".projpick button", "Keep build in the bar"));
  await key("Escape");
  await press(root.querySelector<HTMLElement>(".project-pin") ?? undefined);
  expect(typed()).toBe("npm run build\r");
});

it("puts what ran lately first, and names the file and folder of the others", async () => {
  f.files = { "/w/shop/package.json": JSON.stringify({ workspaces: ["packages/*"], scripts: { test: "x" } }), "/w/shop/packages/ui/package.json": JSON.stringify({ scripts: { lint: "y", test: "z" } }) };
  await inShop();
  await feed(ran("(cd packages/ui && npm run lint)", "", 0, "/w/shop"));
  await vi.waitFor(() => expect(f.kvSet.mock.calls.some(([k]) => k.startsWith("project/v1:"))).toBe(true));
  await open();
  expect(names()).toEqual(["lint | (cd packages/ui && npm run lint)", "test | npm run test", "test | (cd packages/ui && npm run test)"]);
  expect([...root.querySelectorAll(".pgroup")].map((e) => e.textContent)).toEqual(["Run lately", "package.json in shop", "package.json in packages/ui"]);
  expect(root.querySelectorAll('.projpick [aria-selected="true"]').length).toBe(1);
});

it("a recipe that can't run without something waits at the prompt for it, or takes it from the field", async () => {
  f.files = { "/w/shop/justfile": "tag version:\n  echo\n" };
  await inShop();
  await open();
  await write("tag");
  expect(picker()?.textContent).toContain("needs version");
  await key("Enter");
  expect(typed()).toBe("just tag ");
  await feed(`\r\n${prompt("/w/shop")}`);
  await open();
  await write("tag 2");
  await key("Enter");
  expect(typed()).toBe("just tag just tag 2\r");
});

it("says plainly why there is no list: no permission, outside the workspace, nothing to run", async () => {
  f.refuse = "capability_not_granted";
  await inShop();
  expect(run()).toBeNull();
  await chord("j");
  await vi.waitFor(() => expect(picker()?.textContent).toContain("Terminal is not allowed to look in your workspace folder"));
  await press(by(".projpick button", "Open in Library"));
  expect(f.openView).toHaveBeenCalledTimes(1);
  expect(picker()).toBeNull();
  // The results of a test run need no file at all.
  await feed(ran("npm test", FAILED, 1, "/w/shop"));
  expect(bar()?.textContent).toContain("1 passed, 1 failed");
  // Allowed again on the map: it is there without opening Terminal anew.
  f.refuse = "";
  await act(async () => { access([], ["host.fs"]); });
  await feed(ran("cd /tmp", "", 0, "/tmp"));
  await chord("j");
  await vi.waitFor(() => expect(picker()?.textContent).toContain("This terminal is outside your workspace folder"));
});

it("lists the failed tests, opens one in the Editor and runs only that one", async () => {
  await inShop();
  await feed(ran("npm test", FAILED, 1, "/w/shop"));
  expect(bar()?.textContent).toMatch(/1 passed, 1 failed, 0\.\d s/);
  await press(by(".after-line button", "Show the failed test"));
  const panel = () => root.querySelector<HTMLElement>('.spanel[aria-label="Failed tests"]');
  await vi.waitFor(() => expect(panel()?.textContent).toContain("adds up"));
  expect(panel()?.textContent).toContain("too little");
  expect(panel()?.textContent).toContain("test/a.test.js, line 6");
  await press(panel()?.querySelector<HTMLElement>("[data-prow]") ?? undefined);
  expect(f.sent.mock.lastCall?.[0]).toMatchObject({ intent: "open.file", data: { path: "/w/shop/test/a.test.js", page: { line: 6, column: 3 } } });
  await press(by(".spanel button", "Run only adds up"));
  const line = "node --test --test-name-pattern='adds up$' test/a.test.js";
  expect(typed()).toBe(`${line}\r`);
  await feed(ran(line, PASSED, 0, "/w/shop"));
  expect(panel()?.querySelector('[aria-label="Passed when it ran alone"]')).not.toBeNull();
  await feed(ran("npm test", PASSED, 0, "/w/shop"));
  expect(panel()).toBeNull(); // nothing failed any more
});

const more = async (item: string) => { await press(by(".after-line button", "More for this command")); await press(by('[role="menuitem"]', item)); };

it("runs again when a file changes and stops as soon as the person types there", async () => {
  await inShop();
  await feed(ran("npm test", FAILED, 1, "/w/shop"));
  await more("Run it again when a file changes");
  await vi.waitFor(() => expect([...f.watched.keys()].sort()).toEqual(["/w/shop", "/w/shop/src", "/w/shop/test"]));
  expect(bar()?.textContent).toContain("Watching");
  act(() => f.watched.get("/w/shop/src")?.([{ name: "a.js", kind: "modified" }]));
  await vi.waitFor(() => expect(typed()).toBe("npm test\r"));
  await feed(start("npm test"));
  expect(bar()?.textContent).toContain("Watching, running");
  await feed(`${PASSED}${osc("133;D;0")}${prompt("/w/shop")}`);
  await vi.waitFor(() => expect(bar()?.textContent).toMatch(/Watching, last passed \d/));
  expect(labels()).toContain("Stop watching");
  const term = root.querySelector<HTMLTextAreaElement>(".pane-term:not(.hidden) textarea");
  await act(async () => { term?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", keyCode: 38, bubbles: true, cancelable: true } as KeyboardEventInit)); });
  await pause(30);
  expect(f.watched.size).toBe(0);
  expect(lastToast()).toBe("Stopped watching, because you typed here");
});

it("stops watching when its lab goes off, its session closes, or the permission is taken back", async () => {
  await inShop();
  const watch = async () => { await feed(ran("npm test", FAILED, 1, "/w/shop")); await more("Run it again when a file changes"); await vi.waitFor(() => expect(f.watched.size).toBe(3)); };
  await watch();
  await act(async () => { access(["host.fs"], []); });
  expect(f.watched.size).toBe(0);
  expect(lastToast()).toBe("Stopped watching: Terminal may no longer read this project's files");
  await act(async () => { access([], ["host.fs"]); });
  await pause(40);
  await watch();
  await setLabs({});
  expect(f.watched.size).toBe(0);
  expect(root.querySelector(".after-watch, .project-run")).toBeNull();
});

it("leaves running it again to Run again when you save where that is on too", async () => {
  await inShop({ ...ON, labsRepeat: true });
  await open();
  expect(picker()?.querySelector(".pwatch")).toBeNull();
  await key("Escape");
  await feed(ran("npm run test", FAILED, 1, "/w/shop"));
  await vi.waitFor(() => expect(bar()).not.toBeNull());
  const more = by(".after-line button", "More for this command");
  if (more) { await press(more); expect(document.body.textContent).not.toContain("Run it again when a file changes"); }
  expect(f.watched.size).toBe(0);
});

it("never offers to run a command again by itself that sends something", async () => {
  await inShop({ ...ON, labsAfterFail: true });
  await feed(ran("npm run deploy", "no\r\n", 1, "/w/shop"));
  await press(by(".after-line button", "More for this command"));
  const item = by<HTMLButtonElement>('[role="menuitem"]', "Run it again when a file changes");
  expect(item?.disabled).toBe(true);
  expect(item?.textContent).toContain("only runs when you press");
});

const EVERY = { ...ON, labsAfterFail: true, labsSayIt: true, labsOpenErrors: true };
const above = () => [...root.querySelectorAll(".tabs button")].map((b) => b.getAttribute("aria-label")).filter((l) => l && /went wrong|to open/.test(l));
const ERROR = "a.c:1:5: error: e1\r\na.c:2:5: error: e2\r\n";

it("is the one home for help after a failure: at most three actions, the rest in its menu, no second buttons above", async () => {
  await inShop(EVERY);
  await feed(ran("make x", ERROR, 1, "/w/shop"));
  expect(labels()).toEqual(["2 errors. Open the first one", "Show all of them in a list", "What went wrong?", "Run again", "More for this command", "Close"]);
  expect(above()).toEqual([]);
  await press(by(".after-line button", "More for this command"));
  expect([...document.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent)).toEqual(["Ask the Agent", "Run it again when a file changes"]);
  await press(by(".after-line button", "More for this command"));
  await press(by(".after-line button", "Show all of them in a list"));
  await vi.waitFor(() => expect(root.querySelector('.spanel[aria-label="Errors to open"]')).not.toBeNull());
  await press(by(".after-line button", "What went wrong?"));
  await vi.waitFor(() => expect(root.querySelector('.say[aria-label="What went wrong"]')).not.toBeNull());
  // Closed, the same things are where they were before.
  await press(by(".after-line button", "Close"));
  expect(above().sort()).toEqual(["2 errors to open", "What went wrong?"]);
});

it("runs all the failed tests once more, from the list, and each lab has one list of them", async () => {
  await inShop({ ...ON, labsAfterFail: true });
  await feed(ran("node --test", FAILED.replace("✖ failing tests:", "✖ failing tests:\r\n\r\ntest at test/b.test.js:2:1\r\n✖ writes (1ms)\r\n  Error: no\r\n      at y (file:///w/shop/test/b.test.js:3:3)").replace("ℹ fail 1", "ℹ fail 2"), 1, "/w/shop"));
  await vi.waitFor(() => expect(labels()).toContain("Show the 2 failed tests"));
  expect(root.querySelector(".after-count")).toBeNull();
  await press(by(".after-line button", "Show the 2 failed tests"));
  await vi.waitFor(() => expect(root.querySelector(".tests-foot button")).not.toBeNull());
  await press(root.querySelector<HTMLElement>(".tests-foot button") ?? undefined);
  expect(typed()).toMatch(/^node --test (?=.*adds up)(?=.*writes).*\r$/);
});

it("takes the tests in as well, and says when they pass again", async () => {
  await inShop(EVERY);
  await feed(ran("npm test", FAILED, 1, "/w/shop"));
  expect(labels()).toEqual(["Show the failed test", "What went wrong?", "Run again", "More for this command", "Close"]);
  await feed(ran("npm test", PASSED, 0, "/w/shop"));
  expect(bar()?.textContent).toMatch(/1 passed, 0\.\d s\. Fixed: passed after 2 tries/);
});

it("never shows the list twice: the button in the bar, or a row of More while there is none", async () => {
  await inShop(ON);
  const row = async () => { await press(by(".tabs button", "More")); const has = !!by('[role="menuitem"]', "Run a script…"); await press(by(".tabs button", "More")); return has; };
  await vi.waitFor(() => expect(run()).not.toBeNull());
  expect(await row()).toBe(false);
  await feed(start("sleep 9"));
  expect(run()).toBeNull();
  expect(await row()).toBe(true);
});

it("each lab alone is as it was: the line with its three, the button above, the list of errors", async () => {
  await inShop({ labsAfterFail: true });
  await feed(ran("make x", ERROR, 1, "/w/shop"));
  expect(labels()).toEqual(["2 errors. Open the first one", "Ask the Agent", "Run again", "Close"]);
  await setLabs({ labsSayIt: true, labsOpenErrors: true });
  await feed(ran("make x", ERROR, 1, "/w/shop"));
  expect(bar()).toBeNull();
  expect(above().sort()).toEqual(["2 errors to open", "What went wrong?"]);
});
