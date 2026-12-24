// @vitest-environment happy-dom
// The errors of a server that keeps running, as a person meets them: the line at the foot of its pane, and what the Editor is told. The
// real App, `LiveSession`, xterm and `PtyLink`, with a fake WebSocket and a fake Mini.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { parseLastRun } from "@mini/sdk/last-run";
import * as o from "./serverOutput";

type Offered = { onOpen(from: { appId: string; version: string }): boolean; onClose(from: { appId: string }): void; onCall(name: string, args: unknown, from: { appId: string }): unknown };
const f = vi.hoisted(() => ({
  links: new Map<string, Offered>(),
  told: [] as unknown[],
  runs: [] as unknown[],
  on: new Map<string, (payload?: unknown) => void>(),
  settings: {} as Record<string, unknown>,
  toast: vi.fn<(t: string) => void>(),
  copied: vi.fn(async (_: string) => {}),
  openView: vi.fn<(o: unknown) => void>(),
  sent: vi.fn(async (_: unknown) => ({ ok: true })),
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", get settings() { return f.settings; }, view: { slot: "pane" }, visible: true,
    wsUrl: (p: string) => `ws://127.0.0.1:1${p}`,
    on: (event: string, cb: (payload?: unknown) => void) => { f.on.set(event, cb); return () => { f.on.delete(event); }; },
    handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: vi.fn(), kill: vi.fn(), list: async () => [{ id: "one", customName: "First", status: "running", cwd: "/w" }, { id: "two", customName: "Second", status: "running", cwd: "/w" }],
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }) },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    intents: { send: f.sent },
    link: { provide: (id: string, o: unknown) => { f.links.set(id, o as Offered); return { publish: (s: unknown) => { if (id === "coding.site") f.told.push(s); if (id === "coding.lastrun") f.runs.push(JSON.parse(JSON.stringify(s))); }, signal: () => {}, close: () => {} }; } },
    actions: { list: async () => [{ appId: "dev.mini.agent", id: "agent.chat.v1" }] }, ui: { setTitle: () => {}, toast: f.toast, toastError: () => {}, openView: f.openView },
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
const pause = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const socket = (id = "one") => { const s = FakeWs.all.filter((w) => w.url.endsWith(`/${id}`)).at(-1); if (!s) throw new Error(`no socket for ${id}`); return s; };
const feed = async (s: string, id = "one") => { const ws = socket(id); act(() => ws.onmessage?.({ data: new TextEncoder().encode(s).buffer })); await pause(120); };
async function boot() {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: f.copied } });
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(FakeWs.all.length).toBeGreaterThan(0));
  await pause(30);
  await feed(prompt()); // the first chunk is a replay: what follows is news
}
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`no button ${name}`); await act(async () => { b.click(); }); };
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const settle = () => pause(700);

beforeEach(() => { FakeWs.all = []; f.settings = { labsAfterFail: true }; f.runs = []; });
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove(); document.body.replaceChildren(); f.on.clear(); f.sent.mockClear(); f.toast.mockClear(); f.copied.mockClear();
}, 20_000);

const out = (lines: readonly string[]) => `${lines.join("\r\n")}\r\n`;
const line = () => root.querySelector(".after-line");
const words = () => line()?.querySelector(".after-words")?.textContent ?? null;
const read = () => pause(1300); // once the address is known, a second between two looks
const EDITOR = { appId: "dev.mini.editor", version: "1.0.0" };
const run = () => parseLastRun(f.runs.at(-1));
const serve = async (cmd = "node srv.mjs") => { await feed(start(cmd)); await feed("Listening on http://localhost:3000\r\n"); await settle(); };

it("says calmly that the running server printed an error, goes to its line, counts it instead of saying it again, and lets it go on a restart", async () => {
  await boot(); await serve();
  expect(line()).toBeNull();
  const typing = document.createElement("input");
  document.body.append(typing); typing.focus();
  await feed(out(o.NODE_500)); await read();
  expect(words()).toBe("The server printed an error");
  expect(line()?.querySelector(".after-why")?.textContent).toBe("TypeError: Cannot read properties of undefined (reading 'name')");
  expect(document.activeElement).toBe(typing);
  const box = line();
  await feed(out(o.NODE_500) + out(o.NODE_500)); await read();
  expect(line()).toBe(box); // the same line, not a new one
  expect(words()).toBe("The server printed an error 3 times");
  expect(line()?.querySelector("[role=status]")?.textContent).toBe("The server printed an error"); // not read out at every request
  await press("Go to the line");
  expect(f.sent).toHaveBeenLastCalledWith(expect.objectContaining({ intent: "open.file", data: expect.objectContaining({ path: "/w/srv.mjs", page: { line: 2, column: 38 } }) }));
  await feed(out(o.NODE_AGAIN)); await read(); await pause(800);
  expect(line()).toBeNull();
}, 30_000);

it("asks the Agent on a press only, with the error and words that fit a server that still runs", async () => {
  await boot(); await serve(); await feed(out(o.NODE_500)); await read();
  expect(f.sent).not.toHaveBeenCalled();
  await press("Ask the Agent");
  await vi.waitFor(() => expect(f.sent).toHaveBeenCalled());
  const { data } = (f.sent.mock.lastCall?.[0] ?? {}) as { data: { prompt: string; attachments: { text: string }[] } };
  expect(data.prompt).toBe("The server that is running printed this error. Find out why and fix it.");
  expect(data.attachments[0]?.text).toContain("It is still running.");
  expect(data.attachments[0]?.text).toContain("srv.mjs:2:38 TypeError");
}, 30_000);

it("dismissed, the same error does not come back until the server started again, and it ends with the server", async () => {
  await boot(); await serve(); await feed(out(o.NODE_500)); await read();
  await press("Dismiss");
  expect(line()).toBeNull();
  await feed(out(o.NODE_500)); await read();
  expect(line()).toBeNull();
  await feed(out(o.NODE_AGAIN) + out(o.NODE_500)); await read();
  expect(words()).toBe("The server printed an error");
  await feed(`^C${osc("133;D;130")}${prompt()}`); await settle();
  expect(line()).toBeNull();
}, 30_000);

it("reads a screen that Vite clears before each message, and an error that is fixed is gone", async () => {
  await boot(); await serve("npm run dev");
  const wipe = `${ESC}[1;1H${ESC}[0J`;
  await feed(`\r\n${wipe}${out(o.VITE_BAD)}`); await read();
  expect(words()).toBe("The server printed an error");
  await feed(`\r\n${wipe}${out(o.VITE_BABEL)}`); await read();
  expect(words()).toBe("The server printed 2 errors");
  await feed(`\r\n${wipe}${out(o.VITE_UPDATE)}`); await read(); await pause(800);
  expect(line()).toBeNull();
}, 30_000);

it("hears a restart of node --watch, which wipes the whole terminal", async () => {
  await boot(); await feed("\r\n".repeat(12)); await serve("node --watch srv.mjs"); await feed(out(o.NODE_500)); await read();
  expect(words()).toBe("The server printed an error");
  await feed(`${ESC}c${out(o.NODE_AGAIN)}`); await read(); await pause(800);
  expect(line()).toBeNull();
  await feed(out(o.NODE_500)); await read();
  expect(words()).toBe("The server printed an error");
}, 30_000);

it("tells the Editor while it asks, also of what was printed before, and what was told before is back once the server is fine", async () => {
  f.settings = {};
  await boot();
  await act(async () => { [...root.querySelectorAll<HTMLElement>(".srow")].find((x) => x.textContent?.includes("Second"))?.click(); }); await pause(200);
  await feed(prompt(), "two");
  await feed(`${start("npm run typecheck")}src/cart.ts(11,3): error TS2322: Not a number.\r\n${osc("133;D;2")}${prompt()}`, "two");
  await act(async () => { [...root.querySelectorAll<HTMLElement>(".srow")].find((x) => x.textContent?.includes("First"))?.click(); }); await pause(200);
  await serve(); await feed(out(o.NODE_500)); await read();
  expect(line()).toBeNull(); // the line is a lab of its own
  expect(f.runs).toEqual([]);
  expect(f.links.get("coding.lastrun")?.onOpen(EDITOR)).not.toBe(false);
  await vi.waitFor(() => expect(run()?.server).toBe(true), { timeout: 5000 });
  expect(run()).toMatchObject({ command: "node srv.mjs", folder: "/w", watching: true, server: true, errors: 1, files: [{ path: "/w/srv.mjs", problems: [{ line: 2, column: 38 }] }] });
  const told = f.runs.length, id = run()?.id;
  await feed(out(o.NODE_500)); await read();
  expect(f.runs.length).toBe(told); // the same error again is nothing new
  await feed(out(o.NODE_AGAIN)); await read(); await pause(800);
  expect(run()).toMatchObject({ command: "npm run typecheck", errors: 1 });
  await feed(out(o.NODE_500)); await read();
  expect(run()?.id).not.toBe(id);
  f.links.get("coding.lastrun")?.onCall("dismiss", { id: run()?.id }, EDITOR);
  expect(run()).toMatchObject({ command: "npm run typecheck" });
}, 40_000);
