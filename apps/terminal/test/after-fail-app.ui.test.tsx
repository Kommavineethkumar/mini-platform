// @vitest-environment happy-dom
// What a person can do right after a command ends, through the whole app: Run the last command again, Ask the Agent about it, and
// (Labs) the line at the foot of the pane after a failure. The real App, `LiveSession`, xterm and `PtyLink`, with a fake WebSocket
// and a fake Mini. The first two work with every lab off.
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
const { FIXED_MS } = await import("../src/afterFailBar");
const { WORKSPACE: WS } = await import("@mini/kit/src/workspacePath");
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
  f.on.clear(); f.disk = null; f.stored = {}; f.sessions = null; f.slot = "pane";
  for (const m of [f.toast, f.copied, f.sent, f.kvSet, f.openView]) m.mockClear();
});

const bar = () => root.querySelector<HTMLElement>(".pane-term:not(.hidden) .after-line");
const lastToast = () => f.toast.mock.lastCall?.[0];
const typed = (id = "one") => socket(id).typed();
const more = async (item: string) => { await press(by("button", "More")); await press(by('[role="menuitem"]', item)); };
interface Asked { intent: string; data: { prompt: string; attachments: { kind: string; title: string; text: string }[] } }
const asked = async (): Promise<Asked> => { await vi.waitFor(() => expect(f.sent).toHaveBeenCalled()); return f.sent.mock.lastCall?.[0] as Asked; };
const ERRORS = (n: number) => Array.from({ length: n }, (_, i) => `a.c:${i + 1}:5: error: e${i + 1}\r\n`).join("");

it("runs the last command again from More, only once a command has finished, with every lab off", async () => {
  await boot();
  await press(by("button", "More"));
  expect(by('[role="menuitem"]', "Run the last command again")).toBeUndefined();
  await press(by("button", "More"));
  await feed(ran("npm test", "no\r\n", 1));
  await more("Run the last command again");
  expect(typed()).toBe("npm test\r");
  expect(f.toast).not.toHaveBeenCalled(); // it is there to see
  expect(document.activeElement?.classList.contains("xterm-helper-textarea")).toBe(true);
});

it("runs it on its shortcut, once per press, also where the person came from another field", async () => {
  await boot();
  await feed(ran("npm test"));
  await chord("y"); await chord("y");
  expect(typed()).toBe("npm test\r"); // the second press came before the shell had started it
  await feed(ran("npm test"));
  await chord("y");
  expect(typed()).toBe("npm test\rnpm test\r");
  await feed(ran("npm test"));
  const field = document.createElement("textarea");
  document.body.append(field);
  await chord("y", field);
  expect(typed()).toBe("npm test\rnpm test\r");
});

it("refuses while something runs, at a half typed line, and when it does not know the command", async () => {
  await boot();
  await chord("y");
  expect(lastToast()).toBe("Run a command first, then you can run it again");
  await feed(ran("npm test") + start("sleep 9"));
  await chord("y");
  expect(lastToast()).toBe("A program is still running in this terminal. Nothing was run");
  await feed(`${osc("133;D;0")}${prompt()}`);
  await feed(ran("export TOKEN=abc"));
  await chord("y");
  expect(lastToast()).toBe("Terminal did not keep that command. Press the up arrow in the terminal to bring it back");
  await feed(ran("npm test"));
  const input = root.querySelector<HTMLTextAreaElement>(".pane-term:not(.hidden) textarea");
  await act(async () => { input?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", keyCode: 38, bubbles: true, cancelable: true } as KeyboardEventInit)); });
  await feed("git push");
  const before = typed();
  await chord("y");
  expect(lastToast()).toBe("Something is already typed at the prompt. Clear it, then run the command again");
  expect(typed()).toBe(before);
});

it("says that Shell integration is off", async () => {
  f.settings = { shellIntegration: false };
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(FakeWs.all.length).toBeGreaterThan(0));
  await feed("$ ");
  await chord("y");
  expect(lastToast()).toBe("Terminal can't see your commands. Turn on Shell integration in its settings, then open a new session");
});

it("puts several lines at the prompt instead of running them, and says the folder when it changed", async () => {
  await boot();
  await feed(ran("echo a\necho b"));
  await chord("y");
  expect(typed()).toBe("");
  expect(lastToast()).toBe("This command has several lines, and this shell would run them at once. Press the up arrow in the terminal to bring it back");
  await feed(`${ESC}[?2004h`);
  await chord("y");
  expect(typed()).toBe(`${ESC}[200~echo a\recho b${ESC}[201~`);
  expect(lastToast()).toBe("It has several lines, so it is at the prompt. Press Enter to run it");
});

it("runs in the folder the shell is in now, and says so when it is another one", async () => {
  await boot();
  await feed(ran("cd web", "", 0, "/w/web"));
  await chord("y");
  expect(typed()).toBe("cd web\r");
  expect(lastToast()).toBe("Running it again in /w/web");
});

it("is each session's own last command", async () => {
  await boot();
  await feed(ran("npm test"));
  await press(by('[role="tab"]', "Second"));
  await feed(prompt() , "two");
  await feed(ran("make"), "two");
  await chord("y");
  expect([typed(), typed("two")]).toEqual(["", "make\r"]);
});

it("asks the Agent about the last command when nothing is selected, and never sends what looks like a secret", async () => {
  await boot();
  await chord("A");
  expect(lastToast()).toBe("Select some terminal output first");
  await feed(ran("make", `API_TOKEN=s3cr3t-value\r\n${ERRORS(2)}`, 2));
  await chord("A");
  const { intent, data } = await asked();
  expect(intent).toBe("ask.agent");
  expect(data.prompt).toBe("Find out why this failed and fix it.");
  expect(data.attachments).toHaveLength(1);
  expect(data.attachments[0]).toMatchObject({ kind: "terminal", title: "make" });
  expect(data.attachments[0]?.text).toContain("Command: make\nFolder: /w\nExit code: 2\nTook: under 1s\nValues that look like secrets are covered.\n\nErrors it named:\na.c:1:5 e1\na.c:2:5 e2\n\nOutput:\n");
  expect(JSON.stringify(data)).not.toContain("s3cr3t");
});

it("covers what looks like a secret in a selection too, and says so in the question", async () => {
  await boot();
  await feed(ran("env", "API_TOKEN=s3cr3t-value\r\nHOME=/w\r\n"));
  const { Terminal } = await import("@xterm/xterm");
  const picked = vi.spyOn(Terminal.prototype, "getSelection").mockReturnValue("API_TOKEN=s3cr3t-value\nHOME=/w");
  await chord("A");
  const { data } = await asked();
  expect(data.attachments[0]?.text).toContain("HOME=/w");
  expect(JSON.stringify(data)).not.toContain("s3cr3t");
  expect(data.prompt).toContain("What looked like a secret is covered.");
  picked.mockRestore();
});

it("answers an agent that reads the terminal with what looks like a secret covered", async () => {
  await boot();
  await feed(ran("env", "API_TOKEN=s3cr3t-value\r\nHOME=/w\r\n"));
  const read = () => f.handlers.get("terminal.output.v1")?.({ sessionId: "one", lines: 50 }) as Promise<{ text: string; covered: boolean }>;
  const { text, covered } = await read();
  expect(text).toContain("API_TOKEN=[covered]\nHOME=/w");
  expect(covered).toBe(true);
  // One that is broken at the edge of the terminal is covered to its end, and a long line is one line.
  await feed(`${"x".repeat(200)} API_TOKEN=${"s3cr3t".repeat(30)} end\r\n`);
  const long = (await read()).text;
  expect(long).toContain(`${"x".repeat(200)} API_TOKEN=[covered] end`);
  expect(long).not.toContain("s3cr3t");
});

it("asks to explain one that passed, from the right-click menu, where a selection keeps its own question", async () => {
  await boot();
  await feed(ran("ls", "x\r\n"));
  const pane = root.querySelector(".pane-term:not(.hidden)");
  await act(async () => { pane?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })); });
  expect(by('[role="menuitem"]', "Run the last command again")).toBeDefined();
  await press(by('[role="menuitem"]', "Ask the Agent about it"));
  expect((await asked()).data.prompt).toBe("Explain this output.");
});

it("answers Mini's bar for the person only, and only while Terminal is in sight", async () => {
  await boot();
  await feed(ran("npm test", "", 1));
  const call = async (id: string, ctx: unknown, input: unknown = {}) => { let r: unknown; await act(async () => { r = await Promise.resolve().then(() => f.handlers.get(id)?.(input, ctx)).catch((e: Error) => e.message); }); return r; };
  const me = { actor: { kind: "user" } };
  for (const ctx of [{ actor: { kind: "agent", runId: "r", appId: "" } }, { actor: { kind: "app", appId: "x" } }, { task: "t" }]) {
    for (const id of ["terminal.last.run.v1", "terminal.last.ask.v1"]) expect(await call(id, ctx)).toBe("Only the person using Mini can do this");
  }
  act(() => f.active?.(false));
  expect(await call("terminal.last.run.v1", me)).toBe("Open Terminal first, so you can see the command");
  act(() => f.active?.(true));
  expect([typed(), f.sent.mock.calls.length]).toEqual(["", 0]);
  expect(await call("terminal.last.run.v1", me)).toEqual({ ok: true });
  expect(typed()).toBe("npm test\r");
  expect(await call("terminal.last.ask.v1", me)).toEqual({ ok: true });
  await asked();
  // "Show" on an alert
  expect(await call("terminal.show.v1", me, { sessionId: "two" })).toEqual({ sessionId: "two" });
  expect(by('[role="tab"][aria-selected="true"]', "Second")).toBeDefined();
  expect(f.openView).toHaveBeenLastCalledWith({ view: "main", params: { sessionId: "two" } });
  expect(await call("terminal.show.v1", me, { sessionId: "gone" })).toBe("That session has closed");
  // Each no carries a code: without one an agent reads that Terminal itself is broken.
  await expect(f.handlers.get("terminal.show.v1")?.({ sessionId: "gone" }, me)).rejects.toMatchObject({ code: "not_found" });
  await expect(f.handlers.get("terminal.last.run.v1")?.({}, { task: "t" })).rejects.toMatchObject({ code: "forbidden" });
});

// ------------------------------------------------------------------ Labs: What to do after a command fails

const failedBar = async (words: string) => { await vi.waitFor(() => expect(bar()?.querySelector(".after-said")?.textContent).toBe(words)); };

it("shows no line with the lab off", async () => {
  await boot();
  await feed(ran("make", ERRORS(3), 2));
  await pause(60);
  expect(root.querySelector(".after-box, .has-after")).toBeNull();
});

it("offers what comes next after a failure, and goes when the next command starts", async () => {
  await boot({ labsAfterFail: true });
  const keyboard = document.activeElement;
  await feed(ran("make", ERRORS(3), 2));
  await failedBar("Failed in under 1s");
  expect(document.activeElement).toBe(keyboard);
  const buttons = () => [...(bar()?.querySelectorAll<HTMLElement>("button:not(.after-said)") ?? [])];
  expect(buttons().map((b) => b.textContent || b.getAttribute("aria-label"))).toEqual(["3 errors", "Ask the Agent", "Run again", "Close"]);
  expect(by("button", /to open/)).toBeUndefined(); // the other lab is off, and stays off
  await press(buttons()[0]);
  expect(f.sent).toHaveBeenLastCalledWith({ intent: "open.file", data: { path: "/w/a.c", mime: "text/plain", page: { line: 1, column: 5 } } });
  expect(buttons()[0]?.textContent).toBe("Next: 2 of 3");
  await press(buttons()[0]);
  expect(f.sent).toHaveBeenLastCalledWith({ intent: "open.file", data: { path: "/w/a.c", mime: "text/plain", page: { line: 2, column: 5 } } });
  await press(buttons()[1]);
  await vi.waitFor(() => expect((f.sent.mock.lastCall?.[0] as Asked | undefined)?.intent).toBe("ask.agent"));
  await press(buttons()[2]);
  expect(typed()).toBe("make\r");
  await feed(start("make"));
  expect(root.querySelector(".after-box, .has-after")).toBeNull();
});

it("says when a check that worked before last passed and how many files changed since, and hands those to the Editor in one press", async () => {
  const mtimes: Record<string, number> = { "package.json": 1, "cart.js": 1, "tax.js": 1 }, text: Record<string, string> = { "package.json": "{}", "cart.js": "one\n", "tax.js": "tax\n" };
  const rel = (p: string) => p.replace(WS, "/w").replace(/^\/w\/?/, "");
  const files = () => { f.files = Object.fromEntries(Object.entries(text).map(([n, t]) => [`${WS}/${n}`, t])); };
  f.disk = { stat: (p) => { const n = rel(p); return n === "" ? { exists: true, kind: "dir", name: "w" } : n in text ? { exists: true, kind: "file", name: n, size: text[n]?.length, mtime: mtimes[n] } : { exists: false }; },
    list: (p) => (rel(p) === "" ? Object.keys(text).map((n) => ({ name: n, kind: "file", size: text[n]?.length ?? 0, mtime: mtimes[n] ?? 1 })) : []) };
  files();
  await boot({ labsAfterFail: true });
  const since = () => root.querySelector(".pane-term:not(.hidden) .after-since");
  await feed(ran("npm test", "nope\r\n", 1));
  await failedBar("Failed in under 1s");
  await pause(60);
  expect(since()).toBeNull(); // it never passed here
  await feed(ran("npm test", "ok\r\n"));
  await feed(ran("ls", "cart.js\r\n"));
  await pause(60);
  text["cart.js"] = "two\n"; mtimes["cart.js"] = 2; text["new.js"] = "new\n"; files();
  await feed(ran("npm test", "cart broke, TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789\r\n", 1));
  await vi.waitFor(() => expect(since()?.querySelector(".after-words")?.textContent).toBe("Passed just now. 2 files changed since."));
  expect(f.sent).not.toHaveBeenCalled();
  await press(by(".after-since button", "See what changed"));
  await vi.waitFor(() => expect(f.sent).toHaveBeenCalledTimes(1));
  const { intent, data } = (f.sent.mock.lastCall ?? [])[0] as { intent: string; data: { paths: string[]; since: { files: unknown[]; command: string; failed: { text: string } } } };
  expect([intent, data.paths, data.since.command]).toEqual(["show.changes", [`${WS}/cart.js`, `${WS}/new.js`], "npm test"]);
  expect(data.since.files).toEqual([{ path: "cart.js", was: { text: "one\n" } }, { path: "new.js", was: { none: true } }]);
  expect(data.since.failed.text).toContain("cart broke"); expect(data.since.failed.text).not.toContain("ghp_abc");
  await feed(start("npm test"));
  expect(since()).toBeNull();
});

it("says in words that git did not change the branch, and puts the command that sets the changes aside at the prompt", async () => {
  await boot({ labsAfterFail: true });
  await feed(ran("git switch side", "error: Your local changes to the following files would be overwritten by checkout:\r\n\ta.ts\r\n\tsrc/b.ts\r\nPlease commit your changes or stash them before you switch branches.\r\nAborting\r\n", 1));
  await failedBar("Your changes to 2 files would be lost, so git did not switch");
  expect([...(bar()?.querySelectorAll<HTMLElement>("button:not(.after-said)") ?? [])].map((b) => b.textContent || b.getAttribute("aria-label"))).toEqual(["Set them aside first", "Ask the Agent", "Close"]);
  await press(by("button", "Set them aside first"));
  expect(typed()).toContain("git stash push --include-untracked && git switch side"); expect(typed()).not.toContain("\r");
});

it("counts the files in conflict after a merge, and opens the first one that is not settled at its first conflict", async () => {
  const both = "a\n<<<<<<< HEAD\n1\n=======\n2\n>>>>>>> side\n";
  f.files = { "/w/src/cart.ts": both, "/w/src/price.ts": both };
  await boot({ labsAfterFail: true });
  await feed(ran("git merge side", "Auto-merging src/cart.ts\r\nCONFLICT (content): Merge conflict in src/cart.ts\r\nCONFLICT (content): Merge conflict in src/price.ts\r\nAutomatic merge failed; fix conflicts and then commit the result.\r\n", 1, "/w/docs"));
  await failedBar("2 files are in conflict");
  expect([...(bar()?.querySelectorAll<HTMLElement>("button:not(.after-said)") ?? [])].map((b) => b.textContent || b.getAttribute("aria-label"))).toEqual(["Settle them", "Ask the Agent", "Close"]);
  await press(by("button", "Settle them"));
  await vi.waitFor(() => expect(f.sent).toHaveBeenLastCalledWith({ intent: "open.file", data: { path: "/w/src/cart.ts", mime: "text/plain", page: { line: 2 } } }));
  f.files["/w/src/cart.ts"] = "a\n1\n";
  await press(by("button", "Settle them"));
  await vi.waitFor(() => expect(f.sent).toHaveBeenLastCalledWith({ intent: "open.file", data: { path: "/w/src/price.ts", mime: "text/plain", page: { line: 2 } } }));
  f.files["/w/src/price.ts"] = "a\n1\n";
  await press(by("button", "Settle them"));
  await vi.waitFor(() => expect(lastToast()).toBe("No conflicts are left in these files"));
});

it("counts the errors in one place when they can also be opened from a list, and opens that list from the line", async () => {
  await boot({ labsAfterFail: true, labsOpenErrors: true });
  await feed(ran("make", ERRORS(3), 2));
  await failedBar("Failed in under 1s");
  const inTabs = () => by("button", /to open$/);
  await vi.waitFor(() => expect(inTabs()).toBeUndefined());
  const list = () => by(".after-line button", "Show all of them in a list");
  await press(list());
  await vi.waitFor(() => expect(by(".spanel h2", "Errors to open")).toBeDefined());
  expect(root.querySelectorAll(".spanel [data-prow]")).toHaveLength(3);
  await press(list());
  expect(root.querySelector(".spanel")).toBeNull();
  // Closed, the line counts nothing any more: the tab bar does.
  await press(by(".after-line button", "Close"));
  await vi.waitFor(() => expect(inTabs()?.textContent).toMatch(/^3 errors/));
  // One error needs no list, and a line without errors says nothing about them.
  await feed(ran("make", ERRORS(1), 2));
  await vi.waitFor(() => expect(bar()?.querySelector("button.btn")?.textContent).toBe("1 of 3 errors left"));
  expect(list()).toBeUndefined();
  await setLabs({ labsAfterFail: true });
  await feed(ran("make", ERRORS(2), 2));
  await failedBar("Failed in under 1s");
  expect(list()).toBeUndefined();
});

it("counts the errors down over the runs, and says for a moment that it passes", async () => {
  await boot({ labsAfterFail: true });
  await feed(ran("make", ERRORS(5), 2));
  await vi.waitFor(() => expect(bar()?.querySelector("button.btn")?.textContent).toBe("5 errors"));
  await feed(ran("git status", "x\r\n"));
  expect(bar()).toBeNull();
  await feed(ran("make", ERRORS(2), 2));
  await vi.waitFor(() => expect(bar()?.querySelector("button.btn")?.textContent).toBe("2 of 5 errors left"));
  const later = setTimeout;
  const clock = vi.spyOn(globalThis, "setTimeout").mockImplementation(((fn: () => void, ms?: number) => later(fn, ms === FIXED_MS ? 600 : ms)) as typeof setTimeout);
  await feed(ran("make", "ok\r\n"));
  await failedBar("Fixed: passed after 3 tries");
  expect(bar()?.querySelectorAll("button")).toHaveLength(0);
  expect(bar()?.getAttribute("role")).toBe("status");
  await vi.waitFor(() => expect(bar()).toBeNull(), { timeout: 2000 });
  clock.mockRestore();
});

it("stays away for what was stopped or only looked, for a command from before, and once it is closed or the lab is off", async () => {
  await boot();
  await feed(ran("make", ERRORS(1), 2));
  await setLabs({ labsAfterFail: true });
  await pause(60);
  expect(bar()).toBeNull();
  for (const [cmd, code] of [["npm run dev", 130], ["grep x a", 1], ["true", 0]] as const) { await feed(ran(cmd, "", code)); await pause(40); expect(bar(), cmd).toBeNull(); }
  await feed(ran("false; npm test", "it broke\r\n", 1));
  await failedBar("Failed in under 1s");
  expect(bar()?.querySelector("button.btn")?.textContent).toBe("Ask the Agent"); // no error with a place, so none to open
  await press(by(".after-line button", "Close"));
  expect(bar()).toBeNull();
  await feed(ran("npm test", "", 1));
  await failedBar("Failed in under 1s");
  await setLabs({});
  expect(root.querySelector(".after-box, .has-after")).toBeNull();
});

it("offers no Run again for a command that was not kept, and belongs to its own session", async () => {
  await boot({ labsAfterFail: true });
  await feed(ran("curl -H 'Authorization: Bearer abcdefghijkl' x; make", ERRORS(1), 2));
  await failedBar("Failed in under 1s");
  expect(by(".after-line button", "Run again")).toBeUndefined();
  await press(by('[role="tab"]', "Second"));
  expect(bar()).toBeNull();
  await press(by('[role="tab"]', "First"));
  await failedBar("Failed in under 1s");
});

it("moves the drawn terminal up only where the line would cover the prompt, and back after", async () => {
  await boot({ labsAfterFail: true });
  const pane = root.querySelector<HTMLElement>(".pane-term:not(.hidden)");
  const rect = (top: number, height: number) => ({ top, height, bottom: top + height, left: 0, right: 100, width: 100, x: 0, y: top, toJSON() {} }) as DOMRect;
  if (!pane) throw new Error("no pane");
  const shift = () => Number.parseInt(pane.style.getPropertyValue("--after-shift") || "0", 10);
  vi.spyOn(pane, "getBoundingClientRect").mockReturnValue(rect(0, 250));
  const screen = pane.querySelector<HTMLElement>(".xterm-screen");
  if (!screen) throw new Error("no screen");
  vi.spyOn(screen, "getBoundingClientRect").mockImplementation(() => rect(shift(), 240)); // 24 rows of 10
  const high = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(30);
  await feed(ran("make", "x\r\n", 2));
  await failedBar("Failed in under 1s");
  expect(shift()).toBe(0); // the prompt is far above it
  await feed(ran("make", "x\r\n".repeat(60), 2));
  await vi.waitFor(() => expect(shift()).toBe(-20)); // written to 240, and the line starts at 220
  await feed("npm"); // typing does not move it again
  expect(shift()).toBe(-20);
  await press(by(".after-line button", "Close"));
  expect(shift()).toBe(0);
  high.mockRestore();
});

// ---- a chat put the command back after its fix (`open.terminal` with `reply`): sameChat.ts
const backFrom = async (data: Record<string, unknown> = {}, from = "dev.mini.agent") => { await act(async () => { f.on.get("intent")?.({ intent: "open.terminal", data: { command: "npm test", cwd: "/w", session: "one", reply: { chat: "conv_1" }, ...data }, from }); }); await pause(60); };
const rightClick = async () => { await act(async () => { root.querySelector(".pane-term:not(.hidden) .xterm")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 40 })); }); await pause(30); };
const row = (words: string) => by('[role="menuitem"]', words);

it("when the command a chat put back fails again, every way to ask goes to that chat, with how far it is", async () => {
  await boot({ labsAfterFail: true });
  await feed(ran("npm test", ERRORS(2), 1));
  await chord("a");
  expect((await asked()).data).not.toHaveProperty("chat");
  f.sent.mockClear();
  await backFrom();
  expect(typed()).toBe("npm test"); // at the prompt, not run
  await feed(ran("npm test", ERRORS(1), 1));
  await vi.waitFor(() => expect(bar()).not.toBeNull());
  await press(by(".after-line button", "Tell the Agent it still fails"));
  const told = { intent: "ask.agent", replyTo: "dev.mini.agent", data: { prompt: "It still fails: 1 of 2 errors left.", chat: "conv_1", attachments: [{ kind: "terminal", title: "npm test", ran: { command: "npm test", cwd: "/w", session: "one" } }] } };
  expect(await asked()).toMatchObject(told);
  f.sent.mockClear();
  await chord("a");
  expect(await asked()).toMatchObject({ replyTo: "dev.mini.agent", data: { chat: "conv_1" } });
  f.sent.mockClear();
  await rightClick();
  expect(row("Tell the Agent it still fails")).toBeDefined();
  await press(row("Ask in a new chat"));
  expect((await asked()).data).toMatchObject({ prompt: "Find out why this failed and fix it.", chat: "new" });
  expect(f.sent.mock.lastCall?.[0]).not.toHaveProperty("replyTo");
  await rightClick(); // that chat has it now
  expect(row("Ask the Agent about it")).toBeDefined();
  expect(row("Ask in a new chat")).toBeUndefined();
}, 20_000);

it("says it passed, and tells the chat only on a press", async () => {
  await boot({ labsAfterFail: true });
  await backFrom();
  await feed(ran("npm test"));
  await vi.waitFor(() => expect(bar()?.textContent).toContain("Fixed: passed after 2 tries"));
  expect(f.sent).not.toHaveBeenCalled();
  await press(by(".after-line button", "Tell the Agent it passed"));
  expect(await asked()).toMatchObject({ replyTo: "dev.mini.agent", data: { prompt: "It passes now.", chat: "conv_1" } });
}, 20_000);

it("says that a command failed once: the bar's pill gives way to the line, and comes back when the line is closed", async () => {
  await boot({ labsAfterFail: true });
  const pill = () => root.querySelector(".cmdpill");
  await feed(ran("make", ERRORS(2), 2));
  await vi.waitFor(() => expect(bar()?.textContent).toContain("Failed"));
  expect(pill()).toBeNull();
  // What a press on the pill did is on the line's own words.
  expect(by("button", "The last command failed with exit code 2 after under 1s. Show where it started")).toBeTruthy();
  await press(by(".after-line button", "Close"));
  expect(pill()?.textContent).toContain("Failed");
  await feed(ran("make"));
  await vi.waitFor(() => expect(pill()?.textContent).toContain("Done"));
});

it("keeps More to ten rows, and everything else one press away in it", async () => {
  await boot({ labsAfterFail: true, labsScripts: true, labsRepeat: true, labsCommandList: true, labsOutputFilter: true, labsSetups: true, labsSayIt: true });
  await feed(ran("npm test", "no\r\n", 1));
  await press(by("button", "More"));
  const rows = () => [...document.querySelectorAll('[role="menuitem"]')].map((r) => r.textContent ?? "");
  expect(rows()).toHaveLength(10);
  expect(rows().at(-1)).toBe("More…");
  for (const kept of ["Run a script…", "Run the last command again"]) expect(rows().some((r) => r.startsWith(kept))).toBe(true);
  await press(by('[role="menuitem"]', "More…"));
  for (const waited of ["Terminal profiles…", "Agent commands…", "Export output…", "Copy last command's output"]) expect(rows().some((r) => r.startsWith(waited))).toBe(true);
});

it("gives one time for a command, in the bar and in the line, however slowly the marks are handled", async () => {
  await boot({ labsAfterFail: true });
  const real = Date.now.bind(Date);
  let late = 0;
  // Each look at the clock comes 700 ms after the one before: two of them for one end would not agree.
  const clock = vi.spyOn(Date, "now").mockImplementation(() => { late += 700; return real() + late; });
  try { await feed(ran("make", ERRORS(2), 2)); } finally { clock.mockRestore(); }
  await vi.waitFor(() => expect(bar()?.textContent).toContain("Failed"));
  const line = /Failed (?:after|in) (under 1s|\d+s)/.exec(bar()?.textContent ?? "")?.[1];
  await press(by(".after-line button", "Close"));
  expect(line).toBeTruthy();
  expect(root.querySelector(".cmdpill")?.textContent).toBe(`Failed · ${line}`);
});
