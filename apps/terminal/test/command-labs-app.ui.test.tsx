// @vitest-environment happy-dom
// Commands in this session and Errors you can open, through the whole app: the real App, `LiveSession`, xterm and `PtyLink`, with
// a fake WebSocket and a fake Mini. What the person sees and presses, with the labs off, on, and switched while a list is open.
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
const panel = (name = "Commands") => root.querySelector<HTMLElement>(`aside[aria-label="${name}"]`);
const rows = () => [...root.querySelectorAll<HTMLElement>(".spanel [data-prow]")].map((r) => r.querySelector(".mini-lr-title")?.textContent);
const chord = async (key: string) => { await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true })); }); await pause(60); };
const key = async (e: Element | null, k: string) => { await act(async () => { e?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await pause(20); };
const menuFor = async (cmd: string, item: string) => { await press(by("button", `More for ${cmd}`)); await press(by('[role="menuitem"]', item)); };

async function mount(settings: Record<string, unknown>) {
  f.settings = settings;
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await pause(30);
}

async function boot(settings: Record<string, unknown>) {
  f.settings = settings;
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(FakeWs.all.length).toBeGreaterThan(0));
  await pause(30);
  await feed(prompt());
}

beforeEach(() => { FakeWs.all = []; });
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove(); document.body.replaceChildren();
  f.on.clear(); f.stored = {}; f.sessions = null; f.slot = "pane";
  for (const m of [f.toast, f.copied, f.sent, f.kvSet]) m.mockClear();
});

it("with the labs off there is no menu row, no shortcut, no button and no list", async () => {
  await boot({});
  await feed(ran("make", "a.c:3:5: error: x\r\n", 2));
  await press(by("button", "More"));
  const items = [...document.querySelectorAll('[role="menuitem"]')].map((e) => e.textContent);
  expect(items.length).toBeGreaterThan(4);
  expect(items.join()).not.toContain("Commands in this session");
  expect(items.join()).not.toContain("Filter the last output");
  await chord("O");
  expect(root.querySelector(".spanel")).toBeNull();
  expect(by("button", /to open/)).toBeUndefined();
  expect(root.querySelector('aside[aria-label="Sessions"]')).not.toBeNull();
});

it("lists commands newest first in the place of the sessions, and the keyboard moves through them", async () => {
  await boot({ labsCommandList: true });
  await feed(ran("npm ci", "ok\r\n") + ran("npm test", "no\r\n", 1));
  await press(by("button", "More"));
  await press(by('[role="menuitem"]', "Commands in this session"));
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  expect(root.querySelector('aside[aria-label="Sessions"]')).toBeNull();
  expect(rows()).toEqual(["npm test", "npm ci"]);
  expect(panel()?.querySelector(".mini-lr-sub")?.textContent).toMatch(/^Failed · under 1s · just now$/);
  expect(document.activeElement?.textContent).toContain("npm test");
  await key(document.activeElement, "ArrowDown");
  expect(document.activeElement?.textContent).toContain("npm ci");
  await feed(`${ran("cd web", "", 0, "/w/web")}${ran("ls", "x\r\n", 0, "/w/web")}`);
  expect(rows()).toEqual(["ls", "cd web", "npm test", "npm ci"]);
  expect([...root.querySelectorAll(".spanel h3")].map((h) => h.textContent)).toEqual(["/w/web", "/w"]);
  await press(by("button", "Failed only"));
  expect(rows()).toEqual(["npm test"]);
  expect(by(".spanel-note", "1 of 4")).toBeDefined();
  await key(panel(), "Escape");
  expect(panel()).toBeNull();
  expect(root.querySelector('aside[aria-label="Sessions"]')).not.toBeNull();
});

it("copies a command and its output, and puts one at the prompt without Enter, unless a program is running", async () => {
  await boot({ labsCommandList: true });
  await feed(ran("npm test", "one\r\ntwo\r\n", 1) + ran("true"));
  await chord("O");
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  await menuFor("npm test", "Copy command");
  expect(f.copied).toHaveBeenLastCalledWith("npm test");
  await menuFor("npm test", "Copy output");
  expect(f.copied).toHaveBeenLastCalledWith("one\ntwo");
  expect(f.toast).toHaveBeenLastCalledWith("Copied 2 lines");
  await menuFor("true", "Copy output");
  expect(f.toast).toHaveBeenLastCalledWith("That command printed nothing");
  await menuFor("npm test", "Copy command and output");
  expect(f.copied).toHaveBeenLastCalledWith("```\n$ npm test\none\ntwo\n```");
  expect(f.toast).toHaveBeenLastCalledWith("Copied the command and 2 lines");
  await menuFor("true", "Copy command and output");
  expect(f.copied).toHaveBeenLastCalledWith("```\n$ true\n```");
  expect(f.toast).toHaveBeenLastCalledWith("Copied the command. It printed nothing");
  await menuFor("npm test", "Put at the prompt");
  expect(socket("one").typed()).toBe("npm test");
  await feed(start("sleep 9"));
  await menuFor("npm test", "Put at the prompt");
  expect(socket("one").typed()).toBe("npm test");
  expect(f.toast).toHaveBeenLastCalledWith("A program is running in this terminal. Nothing was put at the prompt");
});

it("copies the last command with its output from More and the right-click menu, not while one runs or when its text was not kept", async () => {
  await boot({});
  const items = () => [...document.querySelectorAll('[role="menuitem"]')].map((r) => r.textContent ?? "");
  const more = async () => { await press(by("button", "More")); const rest = by('[role="menuitem"]', "More…"); if (rest) await press(rest); };
  const shut = () => key(document.activeElement, "Escape");
  const BOTH = "Copy last command and output";
  await press(by("button", "More"));
  expect(items().join()).not.toContain(BOTH);
  await shut();
  await feed(ran("npm test", "one\r\ntwo\r\n", 1));
  await more();
  await press(by('[role="menuitem"]', BOTH));
  expect(f.copied).toHaveBeenLastCalledWith("```\n$ npm test\none\ntwo\n```");
  expect(f.toast).toHaveBeenLastCalledWith("Copied the command and 2 lines");
  expect(document.activeElement?.classList.contains("xterm-helper-textarea")).toBe(true);

  f.copied.mockClear();
  await act(async () => { root.querySelector(".pane-term:not(.hidden) .xterm")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })); });
  expect(items()).toContain("Copy last command's output");
  expect(items()).not.toContain(BOTH);
  await press(by('[role="menuitem"]', "More…"));
  await press(by('[role="menuitem"]', BOTH));
  expect(f.copied).toHaveBeenCalledExactlyOnceWith("```\n$ npm test\none\ntwo\n```");

  await feed(ran("curl --token abc123 x.test", "ok\r\n"));
  await more();
  expect(items()).toContain("Copy last command's output");
  expect(items()).not.toContain(BOTH);
  await shut();
  await feed(start("sleep 9"));
  await more();
  expect(items().join()).not.toContain("Copy last command");
});

it("does not put several lines at a prompt that would run each as it arrives", async () => {
  await boot({ labsCommandList: true });
  await feed(ran("rm a\nrm b"));
  await chord("O");
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  await menuFor("rm a …", "Put at the prompt");
  expect(socket("one").typed()).toBe("");
  expect(f.toast).toHaveBeenLastCalledWith("This command has several lines, and this shell would run them at once. Copy it instead");
  await feed(`${ESC}[?2004h`); // the shell takes a paste as text
  await menuFor("rm a …", "Put at the prompt");
  expect(socket("one").typed()).toBe(`${ESC}[200~rm a\rrm b${ESC}[201~`);
});

it("keeps the keyboard on its row when a command arrives, and in the list when selecting ends", async () => {
  await boot({ labsCommandList: true });
  await feed(ran("npm ci") + ran("npm test"));
  await chord("O");
  await vi.waitFor(() => expect(document.activeElement?.textContent).toContain("npm test"));
  await feed(ran("ls"));
  expect(rows()).toEqual(["ls", "npm test", "npm ci"]);
  expect(document.activeElement?.textContent).toContain("npm test");
  await press(by("button", "Select"));
  const box = root.querySelectorAll<HTMLElement>('.spanel [role="checkbox"]')[1];
  box?.focus();
  await key(box ?? null, "Escape");
  expect(document.activeElement?.closest(".spanel [data-prow]")?.textContent).toContain("npm test");
  await key(document.activeElement, "Escape");
  expect(panel()).toBeNull();
});

it("opens no list while there is no session to list commands of", async () => {
  f.sessions = [];
  await mount({ labsCommandList: true });
  await chord("O");
  await pause(80);
  expect(root.querySelector(".spanel")).toBeNull();
});

it("lists the sessions beside the terminal once there is more than the one in its tab", async () => {
  f.sessions = [{ id: "one", customName: "First", status: "running", cwd: "/w" }];
  await boot({});
  expect(root.querySelectorAll('[role="tab"]')).toHaveLength(1);
  expect(root.querySelector('aside[aria-label="Sessions"]')).toBeNull();
  await act(async () => { render(null, root); });
  f.sessions = null;
  await boot({});
  expect(root.querySelectorAll('aside[aria-label="Sessions"] .srow')).toHaveLength(2);
});

it("starts the snippet form with the commands just picked, and does not restart one being written", async () => {
  await boot({ labsCommandList: true });
  await feed(ran("npm ci") + ran("ls"));
  await chord("O");
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  const save = async (i: number) => {
    await press(by("button", "Select"));
    await press(root.querySelectorAll<HTMLElement>('.spanel [role="checkbox"]')[i]);
    await press(by("button", "Save as snippet…"));
  };
  const form = () => root.querySelector<HTMLInputElement>('[aria-label="Snippets"] input'), text = () => root.querySelector<HTMLTextAreaElement>('[aria-label="Snippets"] textarea')?.value;
  await save(1);
  await vi.waitFor(() => expect(text()).toBe("npm ci"));
  const name = form();
  if (!name) throw new Error("no form");
  await act(async () => { name.value = "Install"; name.dispatchEvent(new Event("input", { bubbles: true })); });
  await chord("P");
  expect([form()?.value, text()]).toEqual(["Install", "npm ci"]);
  await save(0);
  expect([form()?.value, text()]).toEqual(["", "ls"]);
});

it("turns a selection into steps, or into the snippet form that saves it", async () => {
  await boot({ labsCommandList: true });
  await feed(ran("npm ci") + ran("export TOKEN=abc") + ran("npm run build"));
  await chord("O");
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  expect(rows()).toEqual(["npm run build", "Command not kept", "npm ci"]);
  expect(panel()?.innerHTML).not.toContain("abc");
  await press(by("button", "Select"));
  const boxes = () => [...root.querySelectorAll<HTMLElement>('.spanel [role="checkbox"]')];
  expect(by<HTMLButtonElement>("button", "Copy as steps")?.disabled).toBe(true);
  for (const b of boxes()) await press(b); // newest first, with the one that has no text among them
  expect(boxes().map((b) => b.getAttribute("aria-checked"))).toEqual(["true", "false", "true"]);
  await press(by("button", "Copy as steps"));
  expect(f.copied).toHaveBeenLastCalledWith("1. `npm ci`\n2. `npm run build`");
  expect(boxes()).toHaveLength(0);
  await press(by("button", "Select"));
  for (const b of boxes()) await press(b);
  await press(by("button", "Save as snippet…"));
  await vi.waitFor(() => expect(root.querySelector('[aria-label="Snippets"] textarea')).not.toBeNull());
  expect(root.querySelector<HTMLTextAreaElement>('[aria-label="Snippets"] textarea')?.value).toBe("npm ci\nnpm run build");
  expect(f.kvSet).not.toHaveBeenCalledWith("snippets/v1", expect.anything()); // nothing is saved before the person names it
  expect(socket("one").typed()).toBe("");
});

it("Escape leaves selecting before it closes the list, and a full snippet list is said instead of losing one", async () => {
  f.stored["snippets/v1"] = Array.from({ length: 200 }, (_, i) => ({ id: `s${i}`, name: `n${i}`, text: "x" }));
  await boot({ labsCommandList: true });
  await feed(ran("npm ci"));
  await chord("O");
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  await press(by("button", "Select"));
  await press(root.querySelector<HTMLElement>('.spanel [role="checkbox"]') ?? undefined);
  await press(by("button", "Save as snippet…"));
  expect(f.toast).toHaveBeenLastCalledWith("You have 200 snippets, the most Terminal keeps. Delete one first");
  expect(root.querySelector('[aria-label="Snippets"]')).toBeNull();
  await key(panel(), "Escape");
  expect(panel()?.querySelector('[role="checkbox"]')).toBeNull();
  await key(panel(), "Escape");
  expect(panel()).toBeNull();
});

it("shows a search field once there are many, and says when nothing matches", async () => {
  await boot({ labsCommandList: true });
  await feed(Array.from({ length: 8 }, (_, i) => ran(`echo ${i}`)).join(""));
  await chord("O");
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  const field = () => root.querySelector<HTMLInputElement>('.spanel input[type="text"]');
  expect(field()).toBeNull();
  await feed(ran("git status"));
  const box = field();
  if (!box) throw new Error("no search field");
  await act(async () => { box.value = "git"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(rows()).toEqual(["git status"]);
  await act(async () => { box.value = "zzz"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(by(".spanel-none", "No commands match.")).toBeDefined();
});

it("goes to a command, and says so when it is no longer there", async () => {
  await boot({ labsCommandList: true });
  await feed(ran("npm ci", "ok\r\n") + ran("npm test", "no\r\n"));
  await chord("O");
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  await press(root.querySelector<HTMLElement>(".spanel [data-prow]") ?? undefined);
  expect(f.toast).not.toHaveBeenCalled();
  expect(panel()?.contains(document.activeElement) || document.activeElement === document.body).toBe(true); // beside the terminal, the list stays to look at the next one
  await chord("K"); // clear
  await press(root.querySelector<HTMLElement>(".spanel [data-prow]") ?? undefined);
  expect(f.toast).toHaveBeenLastCalledWith("That command has scrolled out of the terminal");
});

it("lies over a narrow terminal, and gets out of the way once a command is chosen", async () => {
  f.slot = "dock";
  await boot({ labsCommandList: true, labsOpenErrors: true });
  await feed(ran("make", "a.c:3:5: error: x\r\n", 2));
  await vi.waitFor(() => expect(by("button", "1 error to open")).toBeDefined());
  expect(by("button", "1 error to open")?.textContent).toBe("1 error");
  await chord("O");
  await vi.waitFor(() => expect(panel()?.classList.contains("over")).toBe(true));
  await press(root.querySelector<HTMLElement>(".spanel [data-prow]") ?? undefined);
  expect(root.querySelector(".spanel")).toBeNull();
  expect(document.activeElement?.classList.contains("xterm-helper-textarea")).toBe(true);
});

it("says plainly why the list is empty", async () => {
  f.settings = { labsCommandList: true, shellIntegration: false };
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(FakeWs.all.length).toBeGreaterThan(0));
  await feed("$ ");
  await chord("O");
  await vi.waitFor(() => expect(panel()?.textContent).toContain("Shell integration is off. Turn it on in Terminal's settings"));
  await setLabs({ labsCommandList: true });
  await feed("ls\r\n$ ");
  expect(panel()?.textContent).toContain("Commands");
  await feed(prompt());
  expect(panel()?.textContent).toContain("Commands you run from now on are listed here.");
});

it("follows the session in front, and closes when its lab is turned off", async () => {
  await boot({ labsCommandList: true });
  await feed(ran("only in one"));
  await chord("O");
  await vi.waitFor(() => expect(rows()).toEqual(["only in one"]));
  await press(by('[role="tab"]', "Second"));
  await feed(prompt() + ran("only in two"), "two");
  expect(rows()).toEqual(["only in two"]);
  expect(panel()?.contains(document.activeElement)).toBe(false); // switching tabs does not take the keyboard from the shell
  await setLabs({});
  expect(root.querySelector(".spanel")).toBeNull();
  await setLabs({ labsCommandList: true });
  expect(root.querySelector(".spanel")).toBeNull(); // not waiting to come back
  await chord("O");
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  expect(rows()).toEqual([]); // what was known before is gone
});

it("keeps the start and the last two names of a long folder in sight, and writes it whole in its tip", async () => {
  await boot({ labsCommandList: true });
  await feed(ran("cd deep", "", 0, "/w/clients/site/packages/kit"));
  await feed(ran("ls"));
  await chord("o");
  const head = root.querySelector(".spanel h3");
  expect(head?.querySelector(".from")?.textContent).toBe("/w/clients/site");
  expect(head?.querySelector(".end")?.textContent).toBe("/packages/kit");
  expect(head?.getAttribute("title")).toBe("/w/clients/site/packages/kit");
});

it("offers the errors of a failed command, opens each at its line, and goes when the next command starts", async () => {
  await boot({ labsOpenErrors: true });
  await feed(ran("make", "ok\r\n"));
  expect(by("button", /to open/)).toBeUndefined();
  await feed(ran("cd lib && make", "a.c:3:5: error: first\r\na.c:9:1: warning: later\r\nb.c:1:2: error: second\r\n", 2));
  const button = () => by<HTMLButtonElement>("button", /^2 errors to open$/);
  await vi.waitFor(() => expect(button()).toBeDefined());
  await press(button());
  await vi.waitFor(() => expect(panel("Problems to open")).not.toBeNull());
  expect(rows()).toEqual(["first", "later", "second"]);
  expect([...root.querySelectorAll(".spanel h3")].map((h) => h.textContent)).toEqual(["lib/a.c", "lib/b.c"]);
  await press(root.querySelector<HTMLElement>(".spanel [data-prow]") ?? undefined);
  expect(f.sent).toHaveBeenLastCalledWith({ intent: "open.file", data: { path: "/w/lib/a.c", mime: "text/plain", page: { line: 3, column: 5 } } });
  expect(by(".spanel-note", "1 of 3")).toBeDefined();
  await press(by("button", "Open the next one")); await press(by("button", "Open the next one"));
  expect(f.sent).toHaveBeenLastCalledWith({ intent: "open.file", data: { path: "/w/lib/b.c", mime: "text/plain", page: { line: 1, column: 2 } } });
  expect(by<HTMLButtonElement>("button", "Open the next one")?.disabled).toBe(true);
  await feed(start("make"));
  expect(button()).toBeUndefined();
  expect(root.querySelector(".spanel")).toBeNull();
});

it("never takes the keyboard from somewhere else when the errors change or go", async () => {
  await boot({ labsOpenErrors: true });
  await feed(ran("make", "a.c:3:5: error: first\r\n", 2));
  await vi.waitFor(() => expect(by("button", /to open$/)).toBeDefined());
  await press(by("button", /to open$/));
  await vi.waitFor(() => expect(panel("Errors to open")?.contains(document.activeElement)).toBe(true));
  const elsewhere = document.createElement("input");
  document.body.append(elsewhere);
  elsewhere.focus();
  // The next one fails so fast that the list changes in place.
  await feed(ran("make", "b.c:3:5: error: second\r\n", 2));
  await vi.waitFor(() => expect(rows()).toEqual(["second"]));
  expect(document.activeElement).toBe(elsewhere);
  await feed(start("make"));
  expect(root.querySelector(".spanel")).toBeNull();
  expect(document.activeElement).toBe(elsewhere);
  await feed(`a.c:1:1: error: third\r\n${osc("133;D;2")}${prompt()}`);
  await vi.waitFor(() => expect(by("button", /to open$/)).toBeDefined());
  await press(by("button", /to open$/));
  await vi.waitFor(() => expect(panel("Errors to open")?.contains(document.activeElement)).toBe(true));
  await feed(start("make")); // the list had the keyboard, so the terminal gets it
  expect(document.activeElement?.classList.contains("xterm-helper-textarea")).toBe(true);
});

it("shows nothing for a failure with no place in it, and drops an open list with its lab", async () => {
  await boot({ labsOpenErrors: true });
  await feed(ran("false", "it broke\r\n", 1));
  expect(by("button", /to open/)).toBeUndefined();
  await feed(ran("make", "a.c:3:5: warning: w\r\n", 2));
  await vi.waitFor(() => expect(by("button", /^1 warning to open$/)).toBeDefined());
  await press(by("button", /^1 warning to open$/));
  await vi.waitFor(() => expect(panel("Warnings to open")).not.toBeNull());
  await setLabs({});
  expect(root.querySelector(".spanel")).toBeNull();
  expect(by("button", /to open/)).toBeUndefined();
});

it("opens what a running command started through Mini, shows no token, and lists the other addresses", async () => {
  await boot({ labsLocalSite: true });
  await feed(ran("ls", "http://localhost:1/\r\n"));
  expect(by("button", /^Open localhost/)).toBeUndefined();
  await feed(`${start("jupyter lab")}http://localhost:8888/lab?token=s3cret\r\n`); await pause(200);
  expect(by("button", /^Open localhost:8888$/)?.getAttribute("aria-label")).toBe("Open localhost:8888");
  expect(root.innerHTML.split('class="tabs"')[1]?.split('class="screen-area"')[0]).not.toContain("s3cret");
  expect(by("button", "Other addresses")).toBeUndefined();
  expect(f.sent).not.toHaveBeenCalled(); // never by itself
  await press(by("button", /^Open localhost:8888$/));
  expect(f.sent).toHaveBeenLastCalledWith({ intent: "open.url", data: { url: "http://localhost:8888/lab?token=s3cret", kinFrom: "one" } });
  await feed("http://0.0.0.0:9000/\r\n"); await pause(200);
  await press(by("button", "Other addresses"));
  await press(by('[role="menuitem"]', "Open localhost:9000"));
  expect(f.sent).toHaveBeenLastCalledWith({ intent: "open.url", data: { url: "http://localhost:9000/", kinFrom: "one" } });
  await press(by('[role="tab"]', "Second"));
  expect(by("button", /^Open localhost/)).toBeUndefined();
  await press(by('[role="tab"]', "First"));
  expect(by("button", /^Open localhost:8888$/)).toBeDefined();
  await setLabs({});
  expect(by("button", /^Open localhost/)).toBeUndefined();
});

it("takes the address away when its command ends", async () => {
  f.slot = "dock";
  await boot({ labsLocalSite: true });
  await feed(`${start("npm run dev")}  Local: http://localhost:5173/\r\n`); await pause(200);
  expect(by("button", "Open localhost:5173")?.textContent).toBe("Open"); // beside the pill, which says where in a narrow bar (servers.tsx)
  expect(root.querySelector(".cmdpill")?.textContent).toBe("localhost:5173");
  await feed(`${osc("133;D;130")}${prompt()}`);
  expect(by("button", "Open localhost:5173")).toBeUndefined();
});

const filterPanel = () => root.querySelector<HTMLElement>('section[aria-label="Filter the output"]');
const filterRows = () => [...root.querySelectorAll(".ofil-row code")].map((c) => c.textContent);

it("filters the last output from More, gives the keyboard back, and closes with its lab or its session", async () => {
  await boot({ labsOutputFilter: true });
  const openIt = async () => { await press(by("button", "More")); await press(by('[role="menuitem"]', "Filter the last output…")); };
  await openIt();
  expect(f.toast).toHaveBeenLastCalledWith("There is no output to filter yet. Run a command first");
  await feed(ran("npm test", "one\r\ntwo\r\nthree\r\n", 1));
  await openIt();
  await vi.waitFor(() => expect(filterRows()).toEqual(["one", "two", "three"]));
  expect(document.activeElement).toBe(filterPanel()?.querySelector("input"));
  await press(filterPanel()?.querySelector<HTMLElement>(".ofil-count") ?? undefined);
  expect(filterPanel()?.contains(document.activeElement)).toBe(true); // a press inside does not hand the keyboard to the shell
  await key(document.activeElement, "Escape");
  expect(filterPanel()).toBeNull();
  expect(document.activeElement?.classList.contains("xterm-helper-textarea")).toBe(true);
  expect(socket("one").typed()).toBe("");
  await openIt();
  await vi.waitFor(() => expect(filterPanel()).not.toBeNull());
  await press(by('[role="tab"]', "Second"));
  expect(filterPanel()).toBeNull();
  await press(by('[role="tab"]', "First"));
  expect(filterPanel()).toBeNull();
  await openIt();
  await vi.waitFor(() => expect(filterPanel()).not.toBeNull());
  await setLabs({ labsCommandList: true });
  expect(filterPanel()).toBeNull();
  expect(document.activeElement?.classList.contains("xterm-helper-textarea")).toBe(true); // not left on the page
  await press(by("button", "More"));
  expect(by('[role="menuitem"]', "Filter the last output…")).toBeUndefined();
});

it("filters any command's output from its row in the list, only while both labs are on", async () => {
  await boot({ labsCommandList: true });
  await feed(ran("npm ci", "alpha\r\nbeta\r\n") + ran("npm test", "gamma\r\n"));
  await chord("O");
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  await press(by("button", "More for npm ci"));
  expect(by('[role="menuitem"]', "Copy output")).toBeDefined();
  expect(by('[role="menuitem"]', "Filter the output…")).toBeUndefined();
  await key(document.activeElement, "Escape");
  await setLabs({ labsCommandList: true, labsOutputFilter: true });
  await menuFor("npm ci", "Filter the output…");
  await vi.waitFor(() => expect(filterRows()).toEqual(["alpha", "beta"]));
  expect(panel()).not.toBeNull(); // beside the terminal, both stay
});

it("covers secrets, says so in More, stops and starts there for one session, and covers the filtered lines too", async () => {
  await boot({ labsCoverSecrets: true, labsOutputFilter: true });
  const covers = () => root.querySelectorAll(".pane-term:not(.hidden) .secret-cover").length;
  const more = async (item: string) => { await press(by("button", "More")); await press(by('[role="menuitem"]', item)); };
  await feed(ran("cat .env", "API_TOKEN=abc\r\nPORT=3000\r\n"));
  expect(covers()).toBe(1);
  await more("Filter the last output…");
  await vi.waitFor(() => expect(filterRows()).toEqual(["API_TOKEN=███", "PORT=3000"]));
  await key(document.activeElement, "Escape");
  await more("Secrets covered");
  expect(covers()).toBe(0);
  expect(document.activeElement?.classList.contains("xterm-helper-textarea")).toBe(true);
  await press(by('[role="tab"]', "Second"));
  await feed("API_TOKEN=abc\r\n", "two");
  expect(covers()).toBe(1); // the other session still covers
  await press(by('[role="tab"]', "First"));
  await more("Cover secrets in this session");
  expect(covers()).toBe(1);
  await setLabs({ labsOutputFilter: true });
  expect(covers()).toBe(0);
  await press(by("button", "More"));
  expect(by('[role="menuitem"]', /ecrets/)).toBeUndefined();
  expect(document.querySelector(".has-covers, .secret-covers")).toBeNull();
});

it("covers secrets in the lists about commands too, and still copies the real one", async () => {
  await boot({ labsCoverSecrets: true, labsCommandList: true, labsOutputFilter: true });
  const token = `ghp_${"aB3dE6gH9".repeat(4)}`;
  await feed(ran(`gh repo clone ${token}`, "ok\r\n"));
  await chord("O");
  await vi.waitFor(() => expect(panel()?.textContent).toContain("gh repo clone █"));
  expect(panel()?.innerHTML).not.toContain(token);
  await press([...root.querySelectorAll<HTMLElement>("[data-prow-more]")][0]);
  await press(by('[role="menuitem"]', "Filter the output…"));
  await vi.waitFor(() => expect(filterPanel()?.querySelector("h2")?.textContent).toContain("gh repo clone █"));
  expect(filterPanel()?.innerHTML).not.toContain(token);
  await press([...root.querySelectorAll<HTMLElement>("[data-prow-more]")][0]);
  await press(by('[role="menuitem"]', "Copy command"));
  expect(f.copied).toHaveBeenLastCalledWith(`gh repo clone ${token}`);
});

it("puts a snippet of several lines at the prompt without running any of it, unless it is one that runs", async () => {
  f.stored["snippets/v1"] = [{ id: "a", name: "Clean", text: "cd web\nrm -r build\n", run: false }, { id: "b", name: "Build", text: "cd web\nmake", run: true }];
  await boot({});
  const pick = async (name: string) => { await chord("P"); await vi.waitFor(() => expect(by('[role="option"]', name)).toBeDefined()); await press(by('[role="option"]', name)); await pause(60); };
  await pick("Clean"); // this shell would run each line as it comes: asked first
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("rm -r build");
  expect(socket("one").typed()).toBe("");
  await press(by('[role="dialog"] button', "Cancel"));
  await feed(`${ESC}[?2004h`);
  await pick("Clean");
  expect(socket("one").typed()).toBe(`${ESC}[200~cd web\rrm -r build${ESC}[201~`);
  await pick("Build");
  expect(socket("one").typed()).toBe(`${ESC}[200~cd web\rrm -r build${ESC}[201~cd web\rmake\r`);
});
