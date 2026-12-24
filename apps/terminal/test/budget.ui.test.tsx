// @vitest-environment happy-dom
// Terminal with every one of its Labs on, and with none, through the whole app (a fake WebSocket and a fake Mini): "Find any action"
// lists all there is, and the menus stay short.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { MENU_ROWS } from "@mini/kit/src/actions/model";
import { morePages } from "@mini/kit/src/testing/more";
import { settings } from "../manifest.json";

const f = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  slot: "pane",
  on: new Map<string, (payload?: unknown) => void>(),
  toast: vi.fn<(m: string) => void>(),
  copied: vi.fn<(t: string) => Promise<void>>(async () => {}),
  sent: vi.fn(async (_: unknown) => ({ ok: true })),
  update: vi.fn(async (_: unknown) => {}), openView: vi.fn(),
  kvSet: vi.fn(async (_key: string, _value: unknown) => {}),
  stored: {} as Record<string, unknown>,
  sessions: null as unknown[] | null,
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", get settings() { return f.settings; }, view: { get slot() { return f.slot; } }, visible: true,
    wsUrl: (p: string) => `ws://127.0.0.1:1${p}`,
    on: (event: string, cb: (payload?: unknown) => void) => { f.on.set(event, cb); return () => { f.on.delete(event); }; },
    handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: vi.fn(), kill: vi.fn(), list: async () => f.sessions ?? [{ id: "one", customName: "First", status: "running", cwd: "/w" }, { id: "two", customName: "Second", status: "running", cwd: "/w" }],
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }) },
    kv: { get: async (k: string) => f.stored[k], set: f.kvSet, delete: async () => {} },
    intents: { send: f.sent },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, openView: f.openView, toast: f.toast, toastError: f.toast },
    updateSettings: f.update,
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
const ALL = Object.fromEntries(settings.filter((s) => s.key.startsWith("labs")).map((s) => [s.key, true]));
const list = () => root.querySelector<HTMLElement>('.act[role="dialog"]');
const names = () => [...(list()?.querySelectorAll(".act-name") ?? [])].map((e) => e.textContent ?? "");
const field = () => list()?.querySelector("input") as HTMLInputElement;
const type = async (q: string) => { await act(async () => { field().value = q; field().dispatchEvent(new Event("input", { bubbles: true })); }); };
const key = async (init: KeyboardEventInit, on: EventTarget = window) => { const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }); await act(async () => { on.dispatchEvent(e); }); await pause(50); return e; };

async function boot(on: Record<string, unknown>) {
  f.settings = on;
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(FakeWs.all.length).toBeGreaterThan(0));
  await pause(30);
  await feed(prompt());
}
beforeEach(() => { FakeWs.all = []; });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.replaceChildren(); f.on.clear(); f.update.mockClear(); f.openView.mockClear(); });

it("with every lab on and a command that failed, More has ten rows at most, and so has every group in it", async () => {
  await boot(ALL); await feed(ran("make", "a.c:3:5: error: x\r\n", 2));
  await press(by("button", "More"));
  const pages = morePages();
  for (const [page, rows] of Object.entries(pages)) expect(rows.length, page || "the first page").toBeLessThanOrEqual(MENU_ROWS);
  expect(pages[""]?.[0]).toBe("Find any action");
});

it("Find any action: F1 opens it, Enter does it, and a lab that is off is only offered", async () => {
  await boot({});
  expect((await key({ key: "F1" })).defaultPrevented).toBe(true);
  await vi.waitFor(() => expect(names()).toContain("Split right"));
  expect(names()).not.toContain("Commands in this session"); expect(names()).not.toContain("Find any action"); // it is open
  await type("rerun"); expect(names()[0]).toBe("Run the last command again"); // listed, with what it needs
  expect(list()?.textContent).toContain("Run a command first");
  await type("copy on select"); await key({ key: "Enter" }, field());
  expect(list()).toBeNull(); expect(f.update).toHaveBeenCalledWith({ copyOnSelect: expect.any(Boolean) });
  await key({ key: "N", ctrlKey: true, shiftKey: true }); await vi.waitFor(() => expect(list()).not.toBeNull());
  await type("secrets cover screen"); expect(names()).toEqual(["Try in Labs: Cover secrets on screen…"]);
  await key({ key: "Enter" }, field());
  expect(f.openView).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "labs", row: "lab-dev.mini.terminal/labsCoverSecrets" } });
});

it("F1 in a program that fills the screen goes to the program", async () => {
  await boot({}); await feed(`${start("htop")}${ESC}[?1049h${ESC}[H`);
  const area = root.querySelector(".xterm-helper-textarea") as HTMLTextAreaElement;
  await key({ key: "F1", keyCode: 112 } as KeyboardEventInit, area);
  expect(list()).toBeNull(); expect(socket("one").typed()).toContain(`${ESC}OP`);
  await key({ key: "N", ctrlKey: true, shiftKey: true }, area); await vi.waitFor(() => expect(list()).not.toBeNull());
});
