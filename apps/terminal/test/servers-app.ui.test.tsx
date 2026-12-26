// @vitest-environment happy-dom
// "Running at localhost:5173" and "Port 3000 is already in use" as a person meets them: the real App, `LiveSession`, xterm and
// `PtyLink`, with a fake WebSocket and a fake Mini.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Offered = { onOpen(from: { appId: string; version: string }): boolean; onClose(from: { appId: string }): void };
const f = vi.hoisted(() => ({
  links: new Map<string, Offered>(),
  told: [] as unknown[],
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
    link: { provide: (id: string, o: unknown) => { f.links.set(id, o as Offered); return { publish: (s: unknown) => { if (id === "coding.site") f.told.push(s); }, signal: () => {}, close: () => {} }; } },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: f.toast, toastError: () => {}, openView: f.openView },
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
const bar = () => root.querySelector(".cmdpill")?.textContent ?? "";
const rows = () => [...root.querySelectorAll(".srow .t > span")].map((x) => x.textContent);
const VITE = `\r\n  ${ESC}[32m➜${ESC}[39m  Local:   ${ESC}[36mhttp://localhost:${ESC}[1m5173${ESC}[22m/${ESC}[39m\r\n  ➜  Network: http://192.168.1.20:5173/\r\n`;
const settle = () => pause(700);

beforeEach(() => { FakeWs.all = []; f.settings = {}; });
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove(); document.body.replaceChildren(); f.on.clear(); f.sent.mockClear(); f.toast.mockClear(); f.copied.mockClear();
}, 20_000);

it("says where a running command serves, opens and copies it on a press, and lets it go when the command ends", async () => {
  await boot();
  await feed(start("npm run dev")); await settle();
  expect(bar()).toMatch(/^Running \d/);
  expect(button("Copy address")).toBeUndefined();
  await feed(VITE); await settle();
  expect(bar()).toBe("Running at localhost:5173");
  expect(rows()[0]).toBe("Serving localhost:5173");
  expect(root.querySelector('[role="status"]')?.textContent).toBe("Running at localhost:5173");
  expect(f.sent).not.toHaveBeenCalled(); // nothing opens by itself
  await press("Open localhost:5173");
  expect(f.sent).toHaveBeenCalledWith({ intent: "open.url", data: { url: "http://localhost:5173/", kinFrom: "one" }, beside: true });
  await press("Copy address");
  expect(f.copied).toHaveBeenCalledWith("http://localhost:5173/");
  await feed(`^C${osc("133;D;130")}${prompt()}`);
  expect(bar()).toMatch(/^Failed|^Stopped/);
  expect(button("Open localhost:5173")).toBeUndefined();
  expect(rows()[0]).not.toContain("Serving");
}, 20_000);

it("a shell that comes back to its prompt without saying how the command ended lets it go too", async () => {
  await boot();
  await feed(`${start("npm run dev")}${VITE}`); await settle();
  expect(button("Copy address")).toBeDefined();
  await feed(prompt()); await settle();
  expect(button("Copy address")).toBeUndefined();
}, 20_000);

it("is not taken in by a request, a test, or an address that only passes by", async () => {
  await boot();
  await feed(`${start("curl http://localhost:3000/")}Local: http://localhost:3000/\r\n`); await settle();
  expect(button("Copy address")).toBeUndefined();
  await feed(`${osc("133;D;0")}${prompt()}${start("npm test")}Server running at http://localhost:3000\r\n`); await settle();
  expect(button("Copy address")).toBeUndefined();
  await feed(`${osc("133;D;0")}${prompt()}${start("node build.js")}see http://localhost:3000/ for more\r\n`); await settle();
  expect(button("Copy address")).toBeUndefined();
}, 20_000);

it("waits for an address that arrives in pieces", async () => {
  await boot();
  await feed(`${start("serve")}Listening on http://localhost:51`); await pause(150);
  await feed("73/\r\n"); await settle();
  expect(bar()).toBe("Running at localhost:5173");
}, 20_000);

it("says that the port is taken, and goes to the session that has it", async () => {
  await boot();
  const row = (name: string) => act(async () => { [...root.querySelectorAll<HTMLButtonElement>(".srow")].find((r) => r.textContent?.includes(name))?.click(); });
  await row("Second"); await pause(100); await feed(prompt(), "two"); await row("First");
  const taken = `Error: listen EADDRINUSE: address already in use :::5173\r\n${osc("133;D;1")}${prompt()}`;
  await feed(`${start("npm run dev")}${taken}`); await settle();
  expect(bar()).toBe("Port 5173 is already in use");
  expect(button("Go to that session")).toBeUndefined(); // no session here serves there
  await feed(`${start("npm run dev")}${VITE}`, "two"); await settle();
  expect(rows()).toContain("Serving localhost:5173");
  await press("Go to that session");
  expect(bar()).toBe("Running at localhost:5173");
  expect(root.querySelector('.srow[aria-current="true"]')?.textContent).toContain("Second");
  expect(f.sent).not.toHaveBeenCalled();
}, 20_000);

it("the next command clears the port that was taken", async () => {
  await boot();
  await feed(`${start("npm run dev")}Port 3000 is in use\r\n${osc("133;D;1")}${prompt()}`); await settle();
  expect(bar()).toBe("Port 3000 is already in use");
  await feed(`${start("true")}${osc("133;D;0")}${prompt()}`); await settle();
  expect(bar()).toMatch(/^Done/);
}, 20_000);

it("a watcher whose server fell over says so no more, until it listens again", async () => {
  await boot();
  await feed(`${start("npx nodemon server.js")}Listening on port 3000\r\n`); await settle();
  expect(bar()).toBe("Running at localhost:3000");
  await feed("[nodemon] app crashed - waiting for file changes before starting...\r\n"); await pause(1100);
  expect(bar()).toMatch(/^Running \d/);
  await feed("[nodemon] starting `node server.js`\r\nListening on port 3000\r\n"); await pause(1100);
  expect(bar()).toBe("Running at localhost:3000");
}, 20_000);

it("with the Labs button on, one address has one Open", async () => {
  f.settings = { labsLocalSite: true };
  await boot();
  await feed(`${start("npm run dev")}${VITE}api at http://127.0.0.1:4000/\r\n`); await settle();
  expect([...root.querySelectorAll("button")].filter((b) => /^Open localhost:5173$/.test(b.getAttribute("aria-label") ?? ""))).toHaveLength(1);
  expect(button("Open 127.0.0.1:4000")).toBeDefined();
}, 20_000);

it("tells the Editor alone where a command serves, while the Editor is open, and that it stopped", async () => {
  f.told = [];
  await boot();
  await feed(`${start("npm run dev")}${VITE}`); await settle();
  const link = f.links.get("coding.site");
  expect(f.told).toEqual([]); // nobody asked
  expect(link?.onOpen({ appId: "com.other.app", version: "1.0.0" })).toBe(false);
  expect(link?.onOpen({ appId: "dev.mini.editor", version: "1.0.0" })).toBe(true);
  await pause(20);
  expect(f.told).toEqual([{ v: 1, site: { url: "http://localhost:5173/", label: "localhost:5173" } }]);
  // Another session comes forward: the site is still there.
  await act(async () => { root.querySelectorAll<HTMLElement>(".srow")[1]?.click(); }); await pause(200);
  expect(f.told).toHaveLength(1);
  await feed(`^C${osc("133;D;130")}${prompt()}`); await settle();
  expect(f.told.at(-1)).toEqual({ v: 1, site: null });
}, 20_000);
