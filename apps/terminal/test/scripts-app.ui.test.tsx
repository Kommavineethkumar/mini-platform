// @vitest-environment happy-dom
// Labs: Run a project's scripts, through the whole app: the real App, `LiveSession`, xterm and `PtyLink`, with a fake WebSocket and a
// fake Mini whose workspace folder is /w/shop. What a person sees, what Enter and Alt+Enter send to which shell, and the lab off.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { WORKSPACE } from "@mini/kit/src/workspacePath";

const f = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  on: new Map<string, (payload?: unknown) => void>(),
  handlers: new Map<string, (input: unknown, ctx: unknown) => Promise<unknown>>(),
  toast: vi.fn<(m: string) => void>(),
  openView: vi.fn(),
  sessions: [] as Record<string, unknown>[],
  files: {} as Record<string, string>,
  refuse: null as null | string,
  gone: false,
  asked: [] as string[],
  spawned: [] as (string | undefined)[],
}));

vi.mock("@mini/sdk", () => {
  const inside = (p: string) => {
    f.asked.push(p);
    const full = p.replace(/^\$\{workspace\}/, "/w/shop");
    if (f.refuse) throw Object.assign(new Error("no"), { code: f.refuse });
    if (full !== "/w/shop" && !full.startsWith("/w/shop/")) throw Object.assign(new Error("outside"), { code: "forbidden" });
    return full.slice("/w/shop/".length);
  };
  const isDir = (rel: string) => !rel || Object.keys(f.files).some((x) => x.startsWith(`${rel}/`));
  return { mini: {
    theme: "light", get settings() { return f.settings; }, view: { slot: "pane" }, visible: true,
    wsUrl: (p: string) => `ws://127.0.0.1:1${p}`,
    on: (event: string, cb: (payload?: unknown) => void) => { f.on.set(event, cb); return () => { f.on.delete(event); }; },
    handle: (id: string, fn: (input: unknown, ctx: unknown) => Promise<unknown>) => { f.handlers.set(id, fn); return () => { f.handlers.delete(id); }; },
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    fs: {
      stat: async (p: string) => { const rel = inside(p); return isDir(rel) ? { exists: true, kind: "dir", name: rel.split("/").pop() || "shop" } : { exists: false }; },
      list: async (p: string) => {
        const rel = inside(p), start = rel ? `${rel}/` : "";
        const names = new Map(Object.keys(f.files).filter((x) => x.startsWith(start)).map((x) => { const rest = x.slice(start.length); return [rest.split("/")[0], rest.includes("/") ? "dir" : "file"]; }));
        return [...names].map(([name, kind]) => ({ name, kind, size: 10, mtime: 0 }));
      },
      read: async (p: string) => f.files[inside(p)],
    },
    pty: {
      snapshot: vi.fn(), rename: vi.fn(), kill: vi.fn(async () => {}), list: async () => f.sessions.map((s) => ({ ...s })),
      spawn: async (o: { cwd?: string }) => {
        if (f.gone) throw Object.assign(new Error("not a folder"), { code: "invalid_input" });
        f.spawned.push(o.cwd);
        const s = { id: `new${f.spawned.length}`, status: "running", cwd: o.cwd?.replace(/^\$\{workspace\}/, "/w/shop") };
        f.sessions.push(s);
        return s;
      },
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }),
    },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    intents: { send: async () => ({ ok: true }) },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: f.toast, toastError: f.toast, openView: f.openView },
    updateSettings: vi.fn(async () => {}),
  } };
});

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
const start = (cmd: string) => `${cmd}\r\n${osc(`7771;cmd;${btoa(cmd)}`)}${osc("133;C")}`;
const ran = (cmd: string, out = "", code = 0, cwd?: string) => `${start(cmd)}${out}${osc(`133;D;${code}`)}${prompt(cwd)}`;


const pause = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const socket = (id: string) => { const s = FakeWs.all.filter((w) => w.url.endsWith(`/${id}`)).at(-1); if (!s) throw new Error(`no socket for ${id}`); return s; };
const feed = async (s: string, id = "one") => { const ws = socket(id); act(() => ws.onmessage?.({ data: new TextEncoder().encode(s).buffer })); await pause(60); };
const by = <T extends HTMLElement = HTMLElement>(sel: string, words: string) => [...document.querySelectorAll<T>(sel)].find((e) => e.getAttribute("aria-label") === words || e.textContent?.includes(words));
const press = async (e: HTMLElement | null | undefined) => { if (!e) throw new Error("nothing to press"); await act(async () => { e.click(); }); await pause(20); };
const items = () => [...document.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent?.trim() ?? "");
const picker = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Run a script"]');
const field = () => picker()?.querySelector("input") as HTMLInputElement;
const rows = () => [...(picker()?.querySelectorAll('[role="option"]') ?? [])];
const row = (name: string) => rows().find((r) => r.querySelector("b")?.textContent === name);
const foot = () => picker()?.querySelector(".histfoot")?.textContent ?? "";
const settings = async (next: Record<string, unknown>) => { f.settings = next; await act(async () => { f.on.get("settings")?.(); }); await pause(20); };
const boot = async (next: Record<string, unknown> = { labsScripts: true }, cwd = "/w/shop") => {
  f.settings = next;
  f.sessions = [{ id: "one", status: "running", cwd, shell: "/bin/zsh" }];
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(FakeWs.all.length).toBeGreaterThan(0));
  await pause(30);
  await feed(prompt(cwd));
};
const shown = async () => { await vi.waitFor(() => expect(picker()?.querySelector('[role="status"]')?.textContent ?? "").not.toMatch(/^Looking/)); await pause(10); };
const open = async () => { await press(by("button", "More")); await press(by('[role="menuitem"]', "Run a script")); await vi.waitFor(() => expect(picker()).not.toBeNull(), { timeout: 4000 }); await shown(); };
const type = async (v: string) => { await act(async () => { field().value = v; field().dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (name: string, o: KeyboardEventInit = {}) => { await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...o })); }); await pause(20); };

beforeEach(() => {
  FakeWs.all = [];
  f.files = { "package.json": '{"scripts":{"test":"node --test","type check":"tsc","pretest":"x"}}', "web/justfile": "# Start it\ndev:\nship to:\n", "web/src/a.ts": "" };
});
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove(); document.body.replaceChildren();
  f.on.clear(); f.handlers.clear(); f.asked = []; f.refuse = null; f.gone = false; f.spawned = [];
  f.toast.mockClear(); f.openView.mockClear();
});

it("with the lab off there is no row, no key, and not one file is asked for", async () => {
  await boot({});
  await press(by("button", "More"));
  expect(items().join()).not.toMatch(/script/i);
  await press(by("button", "More"));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "J", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
  await pause(30);
  expect(picker()).toBeNull();
  await expect(f.handlers.get("terminal.scripts.v1")?.({}, undefined)).rejects.toThrow("Settings › Labs");
  expect(f.asked).toEqual([]);
});

it("reads nothing until it is opened, then shows each script with its exact command, and Enter runs it here", async () => {
  await boot();
  expect(f.asked).toEqual([]);
  await open();
  expect(rows().map((r) => [r.querySelector("b")?.textContent, r.querySelector("code")?.textContent])).toEqual([["test", "npm run test"], ["type check", "npm run 'type check'"]]);
  expect(document.activeElement).toBe(field());
  expect(foot()).toMatch(/run(?! in a new tab)/);
  await type("type");
  await key("Enter");
  expect(picker()).toBeNull();
  expect(socket("one").typed()).toBe("npm run 'type check'\r");
  expect(f.spawned).toEqual([]);
});

it("Alt+Enter, and the row's own button, only put it at the prompt", async () => {
  await boot();
  await open();
  await key("Enter", { altKey: true });
  expect(socket("one").typed()).toBe("npm run test");
  await feed(`\r\n${prompt("/w/shop")}`);
  await open();
  await press([...(row("type check")?.querySelectorAll("button") ?? [])][0]);
  expect(socket("one").typed()).toBe("npm run testnpm run 'type check'");
});

it("with something typed or a command running, it runs in a new tab in the script's folder once that shell is ready", async () => {
  await boot();
  await feed(start("sleep 9"));
  await open();
  expect(foot()).toContain("run in a new tab");
  await key("Enter");
  await vi.waitFor(() => expect(f.spawned).toEqual([WORKSPACE]));
  await pause(300);
  expect(socket("new1").typed()).toBe("");
  await feed(prompt("/w/shop"), "new1");
  await vi.waitFor(() => expect(socket("new1").typed()).toBe("npm run test\r"), { timeout: 3000 });
  expect(socket("one").typed()).toBe("");
});

it("in a folder further down, offers that folder's first and runs the workspace folder's own in its folder", async () => {
  await boot(undefined, "/w/shop/web/src");
  await open();
  expect([...(picker()?.querySelectorAll('[role="group"]') ?? [])].map((g) => g.getAttribute("aria-label"))).toEqual(["justfile in web", "package.json in shop"]);
  expect(foot()).not.toContain("new tab"); // just finds its justfile from here
  await type("ship");
  expect(row("ship")?.textContent).toContain("needs to");
  expect(foot()).toContain("put it at the prompt");
  await key("Enter");
  expect(socket("one").typed()).toBe("just ship ");
});

it("says how the last run ended, and puts it first the next time", async () => {
  await boot();
  await feed(ran("npm run 'type check'", "", 2, "/w/shop"));
  await open();
  expect(rows()[0]?.textContent).toMatch(/^type check.*Failed just now/);
  await key("Escape");
  await feed(ran("npm test", "", 0, "/w/shop")); // the short way to type it
  await open();
  expect(rows()[0]?.textContent).toMatch(/^test.*Passed just now/);
  await key("Escape");
  await feed(start("npm run test"));
  await open();
  expect(row("test")?.textContent).toContain("Running now");
});

it("says in one sentence that Terminal may not look there, with the way to allow it", async () => {
  f.refuse = "capability_not_granted";
  await boot();
  await open();
  expect(picker()?.textContent).toContain("Terminal is not allowed to look in your workspace folder");
  await press(by("button", "Open in Library"));
  expect(f.openView).toHaveBeenCalledTimes(1);
  expect(picker()).toBeNull();
});

it("outside the workspace folder it says so, and never runs the script in the wrong folder", async () => {
  await boot(undefined, "/etc");
  await open();
  expect(picker()?.textContent).toContain("outside your workspace folder");
  f.gone = true;
  await key("Enter");
  await vi.waitFor(() => expect(f.toast).toHaveBeenCalledWith("Your workspace folder is gone or can't be opened, so nothing was run."));
  expect(socket("one").typed()).toBe("");
});

it("closes for another picker, for another lab setting and on Escape; the bar opens it for the person only", async () => {
  await boot();
  const bar = f.handlers.get("terminal.scripts.v1");
  await expect(bar?.({}, { actor: { kind: "agent" } })).rejects.toThrow("Only the person");
  await act(async () => { await bar?.({}, undefined); });
  await shown();
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "r", ctrlKey: true, altKey: true, bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(document.querySelector('[aria-label="Command history"]')).not.toBeNull());
  expect(picker()).toBeNull();
  await open();
  expect(document.querySelector('[aria-label="Command history"]')).toBeNull();
  await key("Escape");
  expect(picker()).toBeNull();
  await open();
  await settings({});
  expect(picker()).toBeNull();
});
