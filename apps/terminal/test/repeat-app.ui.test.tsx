// @vitest-environment happy-dom
// Labs: Run again when you save, through the whole app: the real App, `LiveSession`, xterm and `PtyLink`, with a fake WebSocket and a
// fake Mini whose workspace folder is /w. The row in More and its press, what a save sends to which shell, the pill, and Stop.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { WORKSPACE } from "@mini/kit/src/workspacePath";

const f = vi.hoisted(() => ({
  settings: { labsRepeat: true } as Record<string, unknown>,
  on: new Map<string, Set<(payload?: unknown) => void>>(),
  handlers: new Map<string, (input: unknown, ctx: unknown) => Promise<unknown>>(),
  toast: vi.fn<(m: string) => void>(),
  consumed: new Map<string, { state?: (v: unknown) => void; status?: (v: unknown) => void }>(),
  folders: { shop: ["src", "docs"], src: ["parts", "node_modules", ".cache"], parts: ["small"] } as Record<string, string[]>,
  watched: new Map<string, (c: { name?: string; kind: string }[]) => void>(),
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", get settings() { return f.settings; }, view: { slot: "pane" }, visible: true, context: { workspace: "ws" },
    wsUrl: (p: string) => `ws://127.0.0.1:1${p}`,
    on: (event: string, cb: (payload?: unknown) => void) => { const s = f.on.get(event) ?? new Set(); s.add(cb); f.on.set(event, s); return () => { s.delete(cb); }; },
    handle: (id: string, fn: (input: unknown, ctx: unknown) => Promise<unknown>) => { f.handlers.set(id, fn); return () => {}; },
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    fs: {
      stat: async (p: string) => { const full = p.replace(/^\$\{workspace\}/, "/w"); if (!`${full}/`.startsWith("/w/")) throw new Error("outside"); return { exists: true, kind: "dir", name: full.split("/").pop() }; },
      list: async (p: string) => (f.folders[p.slice(p.lastIndexOf("/") + 1)] ?? []).map((name) => ({ name, kind: "dir", size: 0, mtime: 0 })),
      watch: async (p: string, cb: (c: { name?: string; kind: string }[]) => void) => { f.watched.set(p, cb); return () => { f.watched.delete(p); }; },
    },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: vi.fn(), kill: vi.fn(), list: async () => [{ id: "one", customName: "First", status: "running", cwd: "/w/shop" }, { id: "two", customName: "Second", status: "running", cwd: "/w/shop" }],
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }) },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    intents: { send: async () => ({ ok: true }) },
    link: {
      provide: () => ({ publish: () => {}, signal: () => {}, close: () => {} }),
      consume: (id: string) => { const h: Record<string, (v: unknown) => void> = {}; f.consumed.set(id, h); return { on: (e: string, fn: (v: unknown) => void) => { h[e] = fn; return () => { delete h[e]; }; }, close: () => { f.consumed.delete(id); } }; },
    },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: f.toast, toastError: f.toast, openView: () => {} },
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
const prompt = (cwd = "/w/shop") => `${osc(`7;file://h${cwd}`)}${osc("133;A")}$ ${osc("133;B")}`;
const start = (cmd: string) => `${cmd}\r\n${osc(`7771;cmd;${btoa(cmd)}`)}${osc("133;C")}`;
const end = (out: string, code: number) => `${out}${osc(`133;D;${code}`)}${prompt()}`;
const pause = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const socket = (id = "one") => { const s = FakeWs.all.filter((w) => w.url.endsWith(`/${id}`)).at(-1); if (!s) throw new Error(`no socket for ${id}`); return s; };
const feed = async (s: string, id = "one") => { const ws = socket(id); act(() => ws.onmessage?.({ data: new TextEncoder().encode(s).buffer })); await pause(120); };
const TWO = "src/cart.ts(11,3): error TS2322: Type 'string' is not assignable to type 'number'.\r\nsrc/price.ts(4,1): error TS2304: Cannot find name 'total'.\r\n";
const CMD = "npm run typecheck", ROW = "Run this again when files are saved";
const button = (name: string | RegExp) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((b) => { const t = `${b.getAttribute("aria-label") ?? ""}\n${b.textContent ?? ""}`; return typeof name === "string" ? t.includes(name) : name.test(t); });
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`no button ${name}`); act(() => b.click()); await pause(40); };
const more = async () => { await act(async () => { document.querySelector<HTMLElement>('.acts button[aria-label="More"]')?.click(); }); await pause(20); };
const closeMenu = async () => { act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await pause(20); };
let count = 7;
const editorSave = async () => { act(() => f.consumed.get("editor.saved")?.state?.({ count: ++count, at: Date.now(), path: "src/cart.ts" })); await pause(550); };
const pillText = () => document.querySelector(".repeatpill .cmdpill")?.textContent ?? null;

beforeEach(async () => {
  FakeWs.all = []; f.settings = { labsRepeat: true }; f.consumed.clear(); f.watched.clear();
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(FakeWs.all.length).toBeGreaterThan(0));
  await pause(30);
  await feed(prompt());
});
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove(); document.body.replaceChildren(); f.on.clear(); f.toast.mockClear();
}, 20_000);
const arm = async () => {
  await feed(`${start(CMD)}${end(TWO, 2)}`);
  await more(); await press(ROW);
  await vi.waitFor(() => expect(pillText()).toBe("Repeats on save"));
  act(() => f.consumed.get("editor.saved")?.state?.({ count, at: 0 })); // where the Editor's count stands
  await pause(20);
};

it("runs the command again in that session after a save in the Editor, and the pill says how it went", async () => {
  await arm();
  // The folder itself, src and what is in it: not docs, and nothing a tool writes for itself.
  expect([...f.watched.keys()].map((p) => p.slice(WORKSPACE.length))).toEqual(["/shop", "/shop/src", "/shop/src/parts", "/shop/src/parts/small"]);
  await pause(500);
  expect(socket().typed()).toBe(""); // the press alone runs nothing
  expect(document.querySelector('[role=tab] [aria-label="Repeats on save"]')).not.toBeNull();
  await editorSave();
  expect(socket().typed()).toBe(`${CMD}\r`);
  await feed(start(CMD));
  expect(pillText()).toMatch(/^Repeats on save · Running/);
  await feed(end(TWO, 2)); await vi.waitFor(() => expect(pillText()).toBe("Repeats on save · 2 errors"));
  await editorSave(); await feed(`${start(CMD)}${end("", 0)}`);
  await vi.waitFor(() => expect(pillText()).toBe("Repeats on save · Passed"));
  expect(socket().typed()).toBe(`${CMD}\r${CMD}\r`);
}, 20_000);

it("also follows the files of its own folder, not what the command just wrote, and lets nothing follow after Stop", async () => {
  await arm();
  const change = async (name: string) => { act(() => { f.watched.get(`${WORKSPACE}/shop/src`)?.([{ name, kind: "modified" }]); }); await pause(550); };
  await change(".cart.ts.swp");
  expect(socket().typed()).toBe("");
  await change("cart.ts");
  expect(socket().typed()).toBe(`${CMD}\r`);
  await feed(`${start(CMD)}${end("", 0)}`);
  await change("generated.ts");
  expect(socket().typed()).toBe(`${CMD}\r`);
  await press(`Stop running ${CMD}`);
  expect(pillText()).toBeNull();
  expect(f.watched.size + f.consumed.size).toBe(0);
  await pause(2100); await change("cart.ts");
  expect(socket().typed()).toBe(`${CMD}\r`);
}, 20_000);

it("stops when something is typed or run there, with a line that says so; a terminal's own answers do not count", async () => {
  await arm();
  await feed(`${ESC}[c`); // the shell asks what the terminal is, and xterm answers
  expect(socket().typed()).toContain("\u001b[?");
  expect(pillText()).not.toBeNull();
  await feed(start("ls")); // something else ran
  expect(pillText()).toBeNull();
  expect(f.toast).toHaveBeenLastCalledWith(`${CMD} no longer runs when you save, because something else ran in its terminal`);
}, 20_000);

it("stops with the lab, and when the folder changes", async () => {
  await arm();
  await feed(prompt("/w/other"));
  expect(pillText()).toBeNull();
  await feed(prompt()); await arm();
  f.settings = { labsRepeat: false };
  act(() => { for (const cb of f.on.get("settings") ?? []) cb(); }); await pause(20);
  expect(pillText()).toBeNull();
  await more();
  expect(button(ROW)).toBeUndefined();
  await closeMenu();
}, 20_000);

it("is not offered for what deletes or goes out, nor for a full-screen program, nor outside the workspace folder", async () => {
  for (const c of ["git push", "rm -rf dist", "npm run deploy"]) {
    await feed(`${start(c)}${end("", 0)}`);
    await more(); expect(button("Run the last command again")).toBeDefined(); expect(button(ROW)).toBeUndefined(); await closeMenu();
  }
  await feed(`${start("myedit a.ts")}${ESC}[?1049hx${ESC}[?1049l${end("", 0)}`);
  await more(); expect(button(ROW)).toBeUndefined(); await closeMenu();
  await feed(prompt("/elsewhere"));
  await feed(`${start(CMD)}${osc("133;D;1")}${prompt("/elsewhere")}`);
  await more(); await press(ROW);
  expect(pillText()).toBeNull();
  expect(f.toast).toHaveBeenLastCalledWith(expect.stringMatching(/not in your workspace folder/));
}, 20_000);

it("Mini's bar: the person's own press only, and the same press stops it", async () => {
  const call = async (input: unknown, ctx: unknown) => f.handlers.get("terminal.last.repeat.v1")?.(input, ctx);
  await feed(`${start(CMD)}${end(TWO, 2)}`);
  await expect(call({}, { actor: { kind: "agent" } })).rejects.toThrow("Only the person");
  await act(async () => { expect(await call({}, { actor: { kind: "user" } })).toEqual({ repeats: true }); });
  expect(pillText()).toBe("Repeats on save");
  await act(async () => { expect(await call({}, undefined)).toEqual({ repeats: false }); });
  expect(pillText()).toBeNull();
}, 20_000);

it("follows only so many folders, so a second command that repeats finds room", async () => {
  const was = f.folders.src;
  f.folders.src = Array.from({ length: 30 }, (_, i) => `part${i}`);
  try {
    const { folderSaves } = await import("../src/repeatSaves");
    const first = folderSaves("shop", () => {});
    await vi.waitFor(() => expect(f.watched.size).toBe(9));
    await pause(30);
    expect(f.watched.size).toBe(9);
    const second = folderSaves("other", () => {});
    await vi.waitFor(() => expect(f.watched.has(`${WORKSPACE}/other`)).toBe(true));
    first(); second();
    expect(f.watched.size).toBe(0);
  } finally { f.folders.src = was; }
});
