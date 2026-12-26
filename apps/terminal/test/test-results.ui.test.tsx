// @vitest-environment happy-dom
// After a run of tests that fails (Labs, What to do after a command fails): which ones, one press to each, and only those run again. The
// real App, `LiveSession`, xterm and `PtyLink`, with a fake WebSocket and a fake Mini, on what the runners really print.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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
    fs: { stat: async (p: string) => ({ exists: ["/w/go.mod", "/w/cart/cart_test.go"].includes(p) }), read: async (p: string) => (p === "/w/go.mod" ? "module example.com/shop\n" : Promise.reject(new Error("not there"))) },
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
  for (const m of [f.toast, f.copied, f.sent, f.kvSet, f.openView]) m.mockClear();
});

const bar = () => root.querySelector<HTMLElement>(".pane-term:not(.hidden) .after-line");
const lastToast = () => f.toast.mock.lastCall?.[0];
const typed = (id = "one") => socket(id).typed();
const btn = (words: string | RegExp) => by<HTMLButtonElement>("button", words);
const out = (name: string) => readFileSync(resolve("../../ui/kit/test/fixtures/testruns", `${name}.txt`), "utf8").replaceAll("/w/shop", "/w").replaceAll("\n", "\r\n");
const rows = () => [...root.querySelectorAll<HTMLElement>(".after-tests li")].map((l) => l.textContent);
const opened = () => f.sent.mock.lastCall?.[0];

it("says how many tests failed, lists them, and opens the one that is pressed", async () => {
  await boot({ labsAfterFail: true });
  await feed(ran("python3 -m pytest", out("pytest"), 1));
  await vi.waitFor(() => expect(bar()?.textContent).toContain("3 tests failed"));
  expect(bar()?.textContent).not.toContain("error");
  expect(root.querySelector(".after-tests")).toBeNull(); // calm until it is asked for
  const toggle = btn("3 tests failed");
  expect(toggle?.getAttribute("aria-expanded")).toBe("false");
  await press(toggle);
  expect(btn("3 tests failed")?.getAttribute("aria-expanded")).toBe("true");
  expect(rows()).toEqual([
    "test_adds_uptests/test_cart.py, line 9 · assert 6 == 5",
    "TestCoupon › test_offtests/test_cart.py, line 14 · ValueError: no coupon: $(id)",
    "test_names[it's 5]tests/test_cart.py, line 22 · assert \"it's 5\" == 'ok'",
  ]);
  await press(root.querySelectorAll<HTMLElement>(".after-tests li button")[1]);
  expect(opened()).toEqual({ intent: "open.file", data: { path: "/w/tests/test_cart.py", mime: "text/plain", page: { line: 14 } } });
  expect(typed()).toBe("");
});

const GO = "--- FAIL: TestTotal (0.00s)\r\n    cart_test.go:6: total = 6, want 5\r\nFAIL\r\nFAIL\texample.com/shop/cart\t0.009s\r\nFAIL\r\n";
it("opens a failed Go test in the folder of the package Go printed", async () => {
  await boot({ labsAfterFail: true });
  await feed(ran("go test ./...", GO, 1));
  await vi.waitFor(() => expect(btn("1 test failed")).toBeTruthy());
  await press(btn("1 test failed"));
  expect(rows()).toEqual(["TestTotalcart/cart_test.go, line 6 · total = 6, want 5"]);
  await press(root.querySelector<HTMLElement>(".after-tests li button") ?? undefined);
  expect(opened()).toEqual({ intent: "open.file", data: { path: "/w/cart/cart_test.go", mime: "text/plain", page: { line: 6 } } });
});

it("offers the same for a run that another app started and that ended before its tab was opened", async () => {
  const command = "python3 -m pytest";
  f.settings = { labsAfterFail: true };
  f.sessions = [{ id: "one", customName: command, status: "running", cwd: "/w", startCwd: "/w" }];
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(FakeWs.all.length).toBeGreaterThan(0));
  await pause(30);
  await feed(prompt() + ran(command, out("pytest"), 1)); // all of it is what the shell printed before
  await vi.waitFor(() => expect(bar()?.textContent).toMatch(/^Failed3 tests failed/)); // how long it took is not known
  await press(btn("3 tests failed"));
  expect(rows()).toHaveLength(3);
  await press(btn("Run only these again"));
  expect(typed()).toMatch(/^python3 -m pytest tests\/test_cart\.py::test_adds_up .*\r$/);
  await feed(ran(typed().slice(0, -1), "============================== 3 passed in 0.02s ===============================\r\n"));
  await vi.waitFor(() => expect(bar()?.textContent).toContain("All 3 pass now"));
});

it("says nothing of an older failure in a shell of the person's own", async () => {
  f.settings = { labsAfterFail: true };
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(FakeWs.all.length).toBeGreaterThan(0));
  await pause(30);
  await feed(prompt() + ran("python3 -m pytest", out("pytest"), 1));
  await pause(100);
  expect(bar()).toBeNull();
});

it("with the keyboard: the list opens on its first row, the arrows walk it, Esc goes back to where it was opened", async () => {
  await boot({ labsAfterFail: true });
  await feed(ran("python3 -m pytest", out("pytest"), 1));
  await vi.waitFor(() => expect(btn("3 tests failed")).toBeTruthy());
  const key = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); return document.activeElement?.textContent?.split("tests/")[0]; };
  const toggle = btn("3 tests failed"); toggle?.focus();
  await act(async () => { toggle?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); }); // a mouse leaves the keyboard where it is
  expect(document.activeElement).toBe(toggle);
  await press(btn("3 tests failed")); expect(rows()).toEqual([]);
  await press(btn("3 tests failed"));
  expect(document.activeElement?.textContent).toContain("test_adds_up");
  expect(await key("ArrowDown")).toBe("TestCoupon › test_off");
  expect(await key("End")).toBe("test_names[it's 5]");
  expect(await key("ArrowDown")).toBe("test_names[it's 5]");
  expect(await key("Home")).toBe("test_adds_up");
  await key("Escape");
  expect([rows(), document.activeElement]).toEqual([[], btn("3 tests failed")]);
  await key("Escape");
  expect([!!bar(), document.activeElement?.className]).toEqual([true, "xterm-helper-textarea"]); // back at the prompt, and the line stays
  expect(typed()).toBe("");
});

it("runs only the failed ones on a press, and says when they all pass", async () => {
  await boot({ labsAfterFail: true });
  await feed(ran("python3 -m pytest", out("pytest"), 1));
  await vi.waitFor(() => expect(btn("3 tests failed")).toBeTruthy());
  await press(btn("3 tests failed"));
  await press(btn("Run only these again"));
  const only = "python3 -m pytest tests/test_cart.py::test_adds_up tests/test_cart.py::TestCoupon::test_off 'tests/test_cart.py::test_names[it'\\''s 5]'";
  expect(typed()).toBe(`${only}\r`);
  // One is left, and it can be run alone again.
  await feed(ran(only, "=========================== short test summary info ============================\r\nFAILED tests/test_cart.py::test_adds_up - assert 6 == 5\r\n========================= 1 failed, 2 passed in 0.04s ==========================\r\n", 1));
  await vi.waitFor(() => expect(bar()?.textContent).toContain("1 of 3 tests still fails"));
  await press(btn("1 of 3 tests still fails"));
  expect(rows()).toEqual(["test_adds_uptests/test_cart.py, no line named · assert 6 == 5"]);
  await press(root.querySelector<HTMLElement>(".after-tests li button") ?? undefined);
  expect(opened()).toEqual({ intent: "open.file", data: { path: "/w/tests/test_cart.py" } });
  expect(btn("Run only this again")).toBeTruthy();
  await feed(ran("python3 -m pytest", "============================== 5 passed in 0.04s ===============================\r\n"));
  await vi.waitFor(() => expect(bar()?.textContent).toContain("It passes now."));
});

it("all of them pass now", async () => {
  await boot({ labsAfterFail: true });
  await feed(ran("python3 -m pytest", out("pytest"), 1));
  await vi.waitFor(() => expect(btn("3 tests failed")).toBeTruthy());
  await press(btn("3 tests failed"));
  await press(btn("Run only these again"));
  await feed(ran(typed().slice(0, -1), "============================== 3 passed in 0.02s ===============================\r\n"));
  await vi.waitFor(() => expect(bar()?.textContent).toContain("All 3 pass now."));
});

it("does not claim a pass for tests that were not run", async () => {
  await boot({ labsAfterFail: true });
  await feed(ran("npm test", out("node"), 1));
  await vi.waitFor(() => expect(btn("2 tests failed")).toBeTruthy());
  await feed(ran("npm test", "\u2139 pass 1\r\n\u2139 fail 0\r\n"));
  await vi.waitFor(() => expect(bar()?.textContent).toContain("Fixed: passed after 2 tries"));
});

it("a row whose folder is not named says so and does nothing, and a run that can't be narrowed says why", async () => {
  await boot({ labsAfterFail: true });
  await feed(ran("go test ./... | tee log", out("go"), 1));
  await vi.waitFor(() => expect(btn("2 tests failed")).toBeTruthy());
  await press(btn("2 tests failed"));
  expect(rows()[0]).toBe("TestAddsUpcart_test.go, line 7, in a folder the output does not name · total = 6, want 5");
  await press(root.querySelector<HTMLElement>(".after-tests li button") ?? undefined);
  expect(f.sent).not.toHaveBeenCalled();
  expect(btn(/Run only/)).toBeUndefined();
  expect(root.querySelector(".after-tests")?.textContent).toContain("Use Run again");
});

it("will not run them from another folder, and Escape closes the list", async () => {
  await boot({ labsAfterFail: true });
  await feed(ran("cd sub; npm test".slice(8), out("node"), 1, "/w/other"));
  await vi.waitFor(() => expect(btn("2 tests failed")).toBeTruthy());
  await press(btn("2 tests failed"));
  await press(btn("Run only these again"));
  expect(typed()).toBe("");
  expect(lastToast()).toBe("This terminal is in another folder now. Go back there to run only these again");
  await act(async () => { root.querySelector(".after-tests")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  await pause(20);
  expect(root.querySelector(".after-tests")).toBeNull();
});
