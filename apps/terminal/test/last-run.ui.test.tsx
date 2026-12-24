// @vitest-environment happy-dom
// The errors of the last run, told to the Editor (`coding.lastrun`): what is told and what is not, that nothing is read until the
// Editor asks, that "again" puts the very command back at its own empty prompt and never runs it, and tsc's watch mode, with
// what `tsc -w` really printed. The real App, `LiveSession`, xterm and `PtyLink`, with a fake WebSocket and a fake Mini.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { ProvideOptions } from "@mini/sdk/link";
import { LAST_RUN_LIMITS, parseLastRun, parseLastRunWords } from "@mini/sdk/last-run";

const f = vi.hoisted(() => ({
  on: new Map<string, (payload?: unknown) => void>(),
  provided: null as null | { id: string; o: unknown },
  published: [] as unknown[],
  openView: vi.fn<(o: unknown) => void>(),
  sent: vi.fn(async (_: unknown) => ({ ok: true })),
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", settings: {}, view: { slot: "pane" }, visible: true,
    wsUrl: (p: string) => `ws://127.0.0.1:1${p}`,
    on: (event: string, cb: (payload?: unknown) => void) => { f.on.set(event, cb); return () => { f.on.delete(event); }; },
    handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: vi.fn(), kill: vi.fn(), list: async () => [{ id: "one", customName: "First", status: "running", cwd: "/w" }, { id: "two", customName: "Second", status: "running", cwd: "/w" }],
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }) },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    intents: { send: f.sent },
    fs: { stat: async (p: string) => ({ exists: ["/w/go.mod", "/w/cart/cart_test.go"].includes(p) }), read: async (p: string) => (p === "/w/go.mod" ? "module example.com/shop\n" : Promise.reject(new Error("not there"))) },
    link: { provide: (id: string, o: unknown) => { if (id === "coding.site") return { publish: () => {}, signal: () => {}, close: () => {} }; f.provided = { id, o }; return { publish: (s: unknown) => { f.published.push(JSON.parse(JSON.stringify(s))); }, signal: () => {}, close: () => {} }; } },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: () => {}, toastError: () => {}, openView: f.openView },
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
const prompt = (cwd = "/w") => `${osc(`7;file://h${cwd}`)}${osc("133;A")}$ ${osc("133;B")}`;
const start = (cmd: string) => `${cmd}\r\n${osc(`7771;cmd;${btoa(cmd)}`)}${osc("133;C")}`;
const ran = (cmd: string, out = "", code = 0, cwd?: string) => `${start(cmd)}${out}${osc(`133;D;${code}`)}${prompt(cwd)}`;
const pause = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const socket = (id = "one") => { const s = FakeWs.all.filter((w) => w.url.endsWith(`/${id}`)).at(-1); if (!s) throw new Error(`no socket for ${id}`); return s; };
const feed = async (s: string, id = "one") => { const ws = socket(id); act(() => ws.onmessage?.({ data: new TextEncoder().encode(s).buffer })); await pause(120); };
const TWO = "src/cart.ts(11,3): error TS2322: Type 'string' is not assignable to type 'number'.\r\nsrc/price.ts(4,1): error TS2304: Cannot find name 'total'.\r\n";
const ONE = "src/price.ts(4,1): error TS2304: Cannot find name 'total'.\r\n";

async function boot() {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(FakeWs.all.length).toBeGreaterThan(0));
  await pause(30);
  await feed(prompt()); // the first chunk is a replay: what follows is news
}
const options = () => f.provided?.o as ProvideOptions;
const EDITOR = { appId: "dev.mini.editor", version: "1.0.0" };
const ask = async () => { expect(options().onOpen?.(EDITOR)).not.toBe(false); await vi.waitFor(() => expect(f.published.length).toBeGreaterThan(0)); };
const state = () => parseLastRun(f.published.at(-1));
const again = (id: unknown, appId = EDITOR.appId) => options().onCall?.("again", { id }, { appId }) as Promise<{ ok: boolean; say?: string }>;

beforeEach(() => { FakeWs.all = []; f.published = []; });
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove(); document.body.replaceChildren(); f.on.clear(); f.openView.mockClear();
}, 20_000);

it("says nothing until the Editor asks, then what failed before that, and lets no other app ask", async () => {
  await boot();
  expect(f.provided?.id).toBe("coding.lastrun");
  await feed(ran("npm run typecheck", TWO, 2));
  expect(f.published).toEqual([]);
  expect(options().onOpen?.({ appId: "com.other.app", version: "1.0.0" })).toBe(false);
  await ask();
  expect(state()).toMatchObject({ command: "npm run typecheck", folder: "/w", exit: 2, errors: 2, running: false, left: null, tries: 1, files: [
    { path: "/w/src/cart.ts", problems: [{ line: 11, column: 3, words: "Type 'string' is not assignable to type 'number'. (TS2322)" }] },
    { path: "/w/src/price.ts", problems: [{ line: 4, column: 1 }] },
  ] });
  options().onClose?.({ appId: EDITOR.appId });
  expect(f.published.at(-1)).toEqual({ v: 1, run: null }); // the next to ask is not handed an old run
  const told = f.published.length;
  await feed(ran("npm run typecheck", ONE, 2));
  expect(f.published.length).toBe(told);
}, 20_000);

it("follows the same command: running, one of two left, passed; and other commands change nothing", async () => {
  await boot(); await ask();
  expect(state()).toBeNull();
  await feed(ran("npm run typecheck", TWO, 2));
  const first = state()?.id;
  await feed(ran("git status", "clean\r\n")); await feed(ran("grep -n x a.c", "a.c:1:2: error: x\r\n", 1));
  expect(state()?.id).toBe(first);
  await feed(start("npm run typecheck"));
  expect(state()).toMatchObject({ id: first, running: true, errors: 2 });
  await feed(`${ONE}${osc("133;D;2")}${prompt()}`);
  expect(state()).toMatchObject({ running: false, errors: 1, left: { now: 1, of: 2 }, tries: 2 });
  expect(state()?.id).not.toBe(first);
  await feed(`${start("npm run typecheck")}^C${osc("133;D;130")}${prompt()}`);
  expect(state()).toMatchObject({ running: false, errors: 1 }); // stopped: what was said stays
  await feed(ran("npm run typecheck"));
  expect(state()).toMatchObject({ exit: 0, errors: 0, files: [], tries: 3 });
}, 20_000);

it("never tells a command Terminal did not keep, and covers what looks like a secret", async () => {
  await boot(); await ask();
  const secret = `ghp_${"a1B2".repeat(9)}`;
  await feed(`make\r\n${osc(`7771;cmd;${btoa("make")}`)}${osc("7771;nokeep")}${osc("133;C")}/w/a.c:3:1: error: bad token ${secret}\r\n${osc("133;D;2")}${prompt()}`);
  expect(state()).toMatchObject({ command: null, errors: 1 });
  expect(JSON.stringify(f.published)).not.toContain(secret);
  expect(JSON.stringify(f.published)).not.toContain("make");
}, 20_000);

it("stays within the link: at most 40 problems, and the count says how many there were", async () => {
  await boot(); await ask();
  await feed(ran("make", Array.from({ length: 90 }, (_, i) => `a.c:${i + 1}:5: error: ${"long words ".repeat(30)}${i}\r\n`).join(""), 2));
  const run = state(), n = run?.files.flatMap((x) => x.problems).length ?? 0;
  expect(run?.errors).toBe(90);
  expect(n).toBeGreaterThan(20); expect(n).toBeLessThanOrEqual(LAST_RUN_LIMITS.problems);
  expect(JSON.stringify(f.published.at(-1)).length).toBeLessThanOrEqual(8192);
}, 20_000);

it("again: puts the command back at that session's prompt, brings it forward, and never presses Enter", async () => {
  await boot(); await ask();
  await feed(ran("npm run typecheck", TWO, 2));
  const id = state()?.id;
  expect(await again(id, "com.other.app")).toMatchObject({ ok: false });
  expect(await again("made-up")).toMatchObject({ ok: false });
  expect(f.openView).not.toHaveBeenCalled();
  expect(await again(id)).toEqual({ ok: true });
  expect(f.openView).toHaveBeenLastCalledWith({ view: "main", params: { sessionId: "one" } });
  await vi.waitFor(() => expect(socket().typed()).toContain("npm run typecheck"), { timeout: 3000 });
  await pause(200);
  expect(socket().typed()).not.toMatch(/[\r\n]/);
}, 20_000);

it("ended: a run of the Editor's own is only listened to by the Editor's word, and while the lab that remembers passes is on", async () => {
  await boot(); await ask();
  const ended = (by: string) => options().onCall?.("ended", { command: "npm test", cwd: "/w", exit: 0, endedAt: 1 }, { appId: by });
  expect(await ended("com.other.app")).toMatchObject({ ok: false });
  expect(await ended(EDITOR.appId)).toBeNull();
}, 20_000);

it("again: refuses with the reason when that session is not at an empty prompt in the same folder", async () => {
  await boot(); await ask();
  await feed(ran("npm test", TWO, 1));
  const id = state()?.id;
  await feed(start("sleep 100"));
  expect((await again(id)).say).toBe("A program is still running in this terminal. Nothing was run");
  await feed(`${osc("133;D;0")}${prompt("/other")}`);
  expect((await again(id)).say).toBe("That terminal is in another folder now. Go back there to run the command again");
  await feed(ran("cd /w", "", 0, "/w"));
  await feed(ran("npm test", ONE, 1));
  expect((await again(id)).say).toContain("newer run");
  expect(socket().typed()).toBe("");
}, 20_000);

it("tsc -w: each finished check is a run, read only when it says it is done and the counts agree", async () => {
  await boot(); await ask();
  const G = (s: string) => `${ESC}[90m${s}${ESC}[0m`;
  const clear = `${ESC}[2J${ESC}[3J${ESC}[H`;
  const err = (line: number) => `${ESC}[96ma.ts${ESC}[0m:${ESC}[93m${line}${ESC}[0m:${ESC}[93m14${ESC}[0m - ${ESC}[91merror${ESC}[0m${G(" TS2322: ")}Type 'number' is not assignable to type 'string'.\r\n\r\n${ESC}[7m${line}${ESC}[0m export const b: string = 1;\r\n${ESC}[7m ${ESC}[0m ${ESC}[91m             ~${ESC}[0m\r\n\r\n`;
  await feed(`${start("npx tsc -w")}${clear}[${G("11:28:13 AM")}] Starting compilation in watch mode...\r\n\r\n`);
  await pause(350);
  expect(state()).toBeNull();
  await feed(`${err(1)}${err(2)}`); await pause(350);
  expect(state()).toBeNull();
  await feed(`[${G("11:28:16 AM")}] Found 2 errors. Watching for file changes.\r\n\r\n`); await pause(350);
  expect(state()).toMatchObject({ command: "npx tsc -w", errors: 2, watching: true, running: false, files: [{ path: "/w/a.ts", problems: [{ line: 1, column: 14 }, { line: 2 }] }] });
  await feed(`${clear}[${G("11:28:20 AM")}] File change detected. Starting incremental compilation...\r\n\r\n`); await pause(350);
  expect(state()).toMatchObject({ errors: 2, running: true });
  await feed(`${err(2)}[${G("11:28:20 AM")}] Found 1 error. Watching for file changes.\r\n\r\n`); await pause(350);
  expect(state()).toMatchObject({ errors: 1, running: false, left: { now: 1, of: 2 } });
  // A check that came and went within one look counts from when it was heard, not from the one before it.
  await pause(900);
  await feed(`${clear}[${G("11:28:22 AM")}] File change detected. Starting incremental compilation...\r\n\r\n${err(1)}[${G("11:28:22 AM")}] Found 1 error. Watching for file changes.\r\n\r\n`); await pause(350);
  expect(state()).toMatchObject({ errors: 1, files: [{ problems: [{ line: 1 }] }] });
  expect(state()?.took).toBeLessThan(700);
  expect((await again(state()?.id)).say).toContain("still running");
  await feed(`${clear}[${G("11:28:24 AM")}] File change detected. Starting incremental compilation...\r\n\r\n[${G("11:28:24 AM")}] Found 0 errors. Watching for file changes.\r\n\r\n`); await pause(350);
  expect(state()).toMatchObject({ exit: 0, errors: 0, watching: true, running: false });
  await feed(`${clear}[${G("11:28:30 AM")}] File change detected. Starting incremental compilation...\r\n\r\nsomething this does not read\r\n[${G("11:28:30 AM")}] Found 3 errors. Watching for file changes.\r\n\r\n`); await pause(350);
  expect(state()).toBeNull(); // three were said and none could be read: no guess
}, 30_000);

it("read: gives the Agent the run as Ask the Agent about it does, with secrets covered, and nobody else", async () => {
  await boot();
  const AGENT = { appId: "dev.mini.agent", version: "1.0.0" }, secret = `ghp_${"a1B2".repeat(9)}`;
  expect(options().onOpen?.(AGENT)).toBe(true);
  await vi.waitFor(() => expect(f.published.length).toBeGreaterThan(0));
  await feed(ran("npm run typecheck", `token ${secret}\r\n${TWO}`, 2));
  const id = state()?.id, read = (by: string, what: unknown = id) => options().onCall?.("read", { id: what }, { appId: by });
  const said = parseLastRunWords(await read(AGENT.appId));
  expect(said).toMatchObject({ ok: true, title: "npm run typecheck", ran: { command: "npm run typecheck", cwd: "/w", session: "one" } });
  expect(said.ok && said.text).toContain("src/cart.ts:11:3 Type 'string' is not assignable");
  expect(JSON.stringify(said)).not.toContain(secret);
  expect(await read(EDITOR.appId)).toMatchObject({ ok: false });
  expect(await read(AGENT.appId, "made-up")).toMatchObject({ ok: false });
  expect(await again(id, AGENT.appId)).toMatchObject({ ok: false }); // the Agent never puts a command at a prompt this way
  expect(f.sent).not.toHaveBeenCalled();
}, 20_000);

const GO = "--- FAIL: TestTotal (0.00s)\r\n    cart_test.go:6: total = 6, want 5\r\nFAIL\r\nFAIL\texample.com/shop/cart\t0.009s\r\nFAIL\r\n";
it("tells the Editor the file of a Go test once it is found by its package", async () => {
  await boot(); await ask();
  await feed(ran("go test ./...", GO, 1));
  await vi.waitFor(() => expect(state()?.tests).toEqual({ failed: 1, whole: [], list: [{ name: "TestTotal", path: "/w/cart/cart_test.go", line: 6, words: "total = 6, want 5" }] }));
});

it("tells which tests failed, by file and line, and which of them pass once only those ran again", async () => {
  await boot(); await ask();
  const summary = (rows: string, end: string) => `=========================== short test summary info ============================\r\n${rows}${end}\r\n`;
  await feed(ran("pytest", `tests/test_cart.py F.F [100%]\r\n_____ test_adds _____\r\n\r\ntests/test_cart.py:9: AssertionError\r\n${summary("FAILED tests/test_cart.py::test_adds - assert 6 == 5\r\nFAILED tests/test_cart.py::TestOff::test_ten - ValueError: no\r\n", "==== 2 failed, 1 passed in 0.04s ====")}`, 1));
  expect(state()?.tests).toEqual({ failed: 2, whole: ["/w/tests/test_cart.py"], list: [
    { name: "test_adds", path: "/w/tests/test_cart.py", line: 9, words: "assert 6 == 5" }, { name: "TestOff > test_ten", path: "/w/tests/test_cart.py", words: "ValueError: no" },
  ] });
  const only = "pytest tests/test_cart.py::test_adds tests/test_cart.py::TestOff::test_ten";
  await feed(start(only));
  expect(state()?.running).toBe(true);
  await feed(`==== 2 passed in 0.02s ====\r\n${osc("133;D;0")}${prompt()}`);
  expect(state()).toMatchObject({ exit: 0, running: false, command: only, tests: { failed: 0, whole: [], list: [{ name: "test_adds", passed: true }, { name: "TestOff > test_ten", passed: true }] } });
}, 20_000);
