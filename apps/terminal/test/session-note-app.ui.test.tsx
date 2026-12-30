// @vitest-environment happy-dom
// Save a session as a note through the whole app: the real App, `LiveSession`, xterm and `PtyLink`, with a fake WebSocket and a fake
// Mini. The row, the dialog, what is handed to Notes, Notes missing, no shell integration, and the lab off.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const f = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  on: new Map<string, (payload?: unknown) => void>(),
  toast: vi.fn<(m: string) => void>(),
  sets: [] as unknown[],
  cap: vi.fn<(cap: string, op: string, args: unknown) => Promise<unknown>>(async () => ({})),
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", get settings() { return f.settings; }, view: { slot: "pane" }, visible: true, cap: f.cap,
    wsUrl: (p: string) => `ws://127.0.0.1:1${p}`,
    on: (event: string, cb: (payload?: unknown) => void) => { f.on.set(event, cb); return () => { f.on.delete(event); }; },
    handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: {
      snapshot: vi.fn(), rename: vi.fn(), kill: async () => {}, spawn: vi.fn(), list: async () => [{ id: "one", customName: "First", status: "running", cwd: "/w/app" }],
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }),
    },
    kv: { get: async () => undefined, set: async (...a: unknown[]) => { f.sets.push(a); }, delete: async () => {} },
    intents: { send: async () => ({ ok: true }) },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: f.toast, toastError: f.toast },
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
const prompt = (cwd = "/w") => `${osc(`7;file://h${cwd}`)}${osc("133;A")}$ `;
const start = (cmd: string) => `${cmd}\r\n${osc(`7771;cmd;${btoa(cmd)}`)}${osc("133;C")}`;
const ran = (cmd: string, out = "", code = 0, cwd?: string) => `${start(cmd)}${out}${osc(`133;D;${code}`)}${prompt(cwd)}`;


const nokeep = (cmd: string, out: string) => `${cmd}\r\n${osc(`7771;cmd;${btoa(cmd)}`)}${osc("7771;nokeep")}${osc("133;C")}${out}${osc("133;D;0")}${prompt()}`;
const SECRET = `ghp_${"a1B2c3D4e5".repeat(4)}`;

const pause = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const feed = async (s: string) => { const ws = FakeWs.all.at(-1); act(() => ws?.onmessage?.({ data: new TextEncoder().encode(s).buffer })); await pause(60); };
const by = <T extends HTMLElement = HTMLElement>(sel: string, words: string) => [...document.querySelectorAll<T>(sel)].find((e) => e.getAttribute("aria-label") === words || e.textContent?.includes(words));
const press = async (e: HTMLElement | null | undefined) => { if (!e) throw new Error("nothing to press"); await act(async () => { e.click(); }); await pause(20); };
const items = () => [...document.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent?.trim() ?? "");
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const shown = () => dialog()?.querySelector("pre")?.textContent ?? null;
const says = () => dialog()?.textContent ?? "";
const button = (words: string) => by<HTMLButtonElement>('[role="dialog"] button', words);
const ticks = () => [...(dialog()?.querySelectorAll<HTMLInputElement>('li input[type="checkbox"]') ?? [])];
const settings = async (next: Record<string, unknown>) => { f.settings = next; await act(async () => { f.on.get("settings")?.(); }); await pause(20); };
const title = async (v: string) => { const i = dialog()?.querySelector<HTMLInputElement>("input.inp"); if (!i) throw new Error("no title"); await act(async () => { i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }); };
const open = async () => { await press(by("button", "More")); await press(by('[role="menuitem"]', "Save this session as a note")); await vi.waitFor(() => expect(dialog()).not.toBeNull()); await pause(20); };
const boot = async (next: Record<string, unknown>) => {
  f.settings = next;
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(FakeWs.all.length).toBeGreaterThan(0));
  await pause(30);
};
const ON = { labsSessionNote: true };

beforeEach(() => { FakeWs.all = []; });
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove(); document.body.replaceChildren();
  f.on.clear(); f.sets = []; f.toast.mockClear(); f.cap.mockReset(); f.cap.mockImplementation(async () => ({}));
});

it("off: no row; on and off apply at once, and an open dialog goes and does not come back", async () => {
  await boot({});
  await feed(ran("ls", "a\r\n"));
  await press(by("button", "More"));
  expect(items().join()).toContain("Export output");
  expect(items().join()).not.toMatch(/as a note/);
  await press(by("button", "More"));
  await settings(ON);
  await open();
  // The log began just now: the last command is known all the same.
  expect(shown()).toContain("```sh\nls\n```");
  await settings({});
  expect(dialog()).toBeNull();
  await settings(ON);
  expect(dialog()).toBeNull();
  expect(f.cap).not.toHaveBeenCalled();
});

it("shows the exact text, hands over that text only on the press, and keeps nothing", async () => {
  await boot(ON);
  await feed(ran("npm test", "\u001b[31m1 failed\u001b[0m <b>\r\n", 1) + ran("cat log", `token: ${SECRET}\r\nfine\r\n`));
  await open();
  expect(ticks().map((t) => t.checked)).toEqual([true, true]);
  expect(shown()).toMatch(/^```sh\nnpm test\n```\n\nFailed with exit code 1(?:, took .+)?\.\n\n```\n1 failed <b>\n```\n\n```sh\ncat log\n```/);
  expect(shown()).toContain("token: <covered>\nfine");
  expect(dialog()?.querySelector("pre b")).toBeNull();
  expect(says()).toContain("1 value that looks like a secret was taken out.");
  expect(says()).toContain("This can miss some");
  expect(document.body.innerHTML.replace(root.innerHTML, "")).not.toContain(SECRET);
  expect(f.cap).not.toHaveBeenCalled();
  await title("  Fixing\tthe test ");
  const text = shown();
  await press(button("Open in Notes"));
  expect(f.cap.mock.calls).toEqual([["shell.views", "open", { appId: "dev.mini.notes", viewId: "capture", slot: "pane", params: { capture: { title: "Fixing the test", text, app: "Terminal", prefer: "page" } } }]]);
  expect(dialog()).toBeNull();
  expect(JSON.stringify(f.sets)).not.toMatch(/npm test|failed/);
});

it("keeps the commands that are ticked, with or without what they printed", async () => {
  await boot(ON);
  await feed(ran("first", "one\r\n") + ran("second", `key=${SECRET}\r\n`) + ran("third", "three\r\n"));
  await open();
  expect(button("Keep all")?.disabled).toBe(true);
  await press(button("Only the last one"));
  expect(ticks().map((t) => t.checked)).toEqual([false, false, true]);
  expect(shown()).toMatch(/^```sh\nthird\n/);
  expect(shown()).not.toMatch(/first|second/);
  expect(says()).not.toContain("taken out");
  await press(ticks()[1]);
  expect(shown()).toMatch(/second[\s\S]+third/);
  expect(says()).toContain("1 value that looks like a secret was taken out.");
  await press(by('[role="dialog"] label', "Include what they printed")?.querySelector("input"));
  expect(shown()).not.toMatch(/three|covered/);
  await press(ticks()[1]); await press(ticks()[2]);
  expect(shown()).toBeNull();
  expect(says()).toContain("Choose a command to keep.");
  expect(button("Open in Notes")?.disabled).toBe(true);
  await press(button("Keep all"));
  expect(ticks().every((t) => t.checked)).toBe(true);
});

it("does not go without a title, or with one that holds a secret", async () => {
  await boot(ON);
  await feed(ran("ls", "a\r\n"));
  await open();
  await title("   ");
  expect(button("Open in Notes")?.disabled).toBe(true);
  await title(SECRET);
  expect(says()).toContain("The title looks like it holds a secret.");
  expect(button("Open in Notes")?.disabled).toBe(true);
  await title("Fine");
  expect(button("Open in Notes")?.disabled).toBe(false);
});

it("Notes missing: says so in plain words and keeps everything, and works the next time", async () => {
  f.cap.mockRejectedValueOnce(Object.assign(new Error("That app is not installed here."), { code: "not_found" }));
  await boot(ON);
  await feed(ran("a", "1\r\n") + ran("b", "2\r\n"));
  await open();
  await title("Mine");
  await press(button("Only the last one"));
  await press(button("Open in Notes"));
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("Notes was not found here.");
  expect(dialog()?.querySelector<HTMLInputElement>("input.inp")?.value).toBe("Mine");
  expect(ticks().map((t) => t.checked)).toEqual([false, true]);
  await press(button("Open in Notes"));
  expect(f.cap).toHaveBeenCalledTimes(2);
  expect(dialog()).toBeNull();
});

it("two presses in one moment hand it over once, and turning the lab off meanwhile is no error", async () => {
  let done = () => {};
  f.cap.mockImplementation(() => new Promise((r) => { done = () => r({}); }));
  await boot(ON);
  await feed(ran("a", "1\r\n"));
  await open();
  const go = button("Open in Notes");
  await act(async () => { go?.click(); go?.click(); });
  expect(f.cap).toHaveBeenCalledTimes(1);
  await settings({});
  expect(dialog()).toBeNull();
  await act(async () => { done(); });
  expect(f.toast).not.toHaveBeenCalled();
});

it("a command kept private is not offered, and its lines do not come in another way", async () => {
  await boot(ON);
  await feed(nokeep(" quiet thing", "whisper\r\n"));
  await open();
  expect(says()).toContain("Nothing to save yet");
  expect(says()).toContain("1 command is not listed");
  expect(says()).not.toMatch(/quiet|whisper/);
  await press(button("Close"));
  await feed(ran("ls", "a\r\n"));
  await open();
  expect(ticks()).toHaveLength(1);
  expect(says()).toContain("1 command is not listed");
  expect(says()).not.toMatch(/quiet|whisper/);
});

it("without shell integration: the end of the terminal, a broken row joined before it is read for secrets; and nothing at all", async () => {
  await boot({ ...ON, shellIntegration: false });
  await open();
  expect(says()).toContain("Run a command first");
  expect(button("Open in Notes")).toBeUndefined();
  await press(button("Close"));
  await feed(`$ echo hi\r\nhi\r\n${"-".repeat(70)} ${SECRET} end\r\n$ `);
  await open();
  expect(ticks()).toHaveLength(0);
  expect(shown()).toMatch(/^```\n\$ echo hi\nhi\n-+ <covered> end\n\$\n```$/);
  expect(says()).toContain("turn on Shell integration");
});

it("a value that a program itself broke at the terminal's edge is taken out of both rows", async () => {
  await boot(ON);
  const line = `${"-".repeat(200)} token=${SECRET}`;
  const cols = () => Number(/"cols":(\d+)/.exec(FakeWs.all.flatMap((w) => w.sent).filter((x) => typeof x === "string").join())?.[1] ?? 80);
  const at = line.length - (line.length % cols());
  expect(at).toBeGreaterThan(210); // the break falls inside the value
  await feed(ran("show", `${line.slice(0, at)}\r\n${line.slice(at)}\r\nfine\r\n`));
  await open();
  expect(shown()).toContain("token=<covered>\n<covered>\nfine");
});

it("opens from Commands in this session with only the ones chosen there, and not while the lab is off", async () => {
  await boot({ ...ON, labsCommandList: true });
  await feed(ran("first", "one\r\n") + ran("second", "two\r\n") + ran("third", "three\r\n"));
  const list = async () => { await press(by("button", "More")); await press(by('[role="menuitem"]', "Commands in this session")); await vi.waitFor(() => expect(by("button", "Select")).toBeDefined()); await press(by("button", "Select")); };
  await list();
  await press(document.querySelectorAll<HTMLElement>('.spanel [role="checkbox"]')[1]);
  await press(by("button", "Save as a note…"));
  await vi.waitFor(() => expect(dialog()).not.toBeNull());
  await pause(20);
  expect(ticks().map((t) => t.checked)).toEqual([false, true, false]);
  expect(shown()).toMatch(/^```sh\nsecond\n```/);
  expect(shown()).not.toMatch(/first|third/);
  await press(button("Cancel"));
  await settings({ labsCommandList: true });
  await press(by("button", "Select"));
  expect(by("button", "Save as a note…")).toBeUndefined();
  expect(by("button", "Save as snippet…")).toBeDefined();
});
