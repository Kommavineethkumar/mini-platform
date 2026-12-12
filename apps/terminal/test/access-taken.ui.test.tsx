// @vitest-environment happy-dom
// What it can touch: the Terminal follows the person's own press on Mini's map. Its shells taken back: every pane holds (its
// socket closed, nothing sent, its screen kept), one banner says so in plain words, and New session, Close and the host poll
// wait instead of failing with the host's refusal. Put back: the panes reconnect and the person can start again; nothing is
// started by itself.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const fx = vi.hoisted(() => ({
  listeners: new Map<string, Set<(v: unknown) => void>>(),
  handlers: new Map<string, (input: unknown, ctx?: unknown) => unknown>(),
  sidebar: new Map<string, (v: { id: string }) => unknown>(),
  sessions: [] as Record<string, unknown>[],
  panes: [] as { id: string; holds: boolean[] }[],
  opened: [] as unknown[],
  keep: vi.fn(async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false })), spawn: vi.fn(), kill: vi.fn(async () => {}), list: vi.fn(), rename: vi.fn(async () => {}), setKeep: vi.fn(async (mode: string) => ({ mode })),
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", settings: {}, view: { slot: "pane" }, visible: true,
    wsUrl: () => "ws://127.0.0.1:1",
    on: (name: string, fn: (v: unknown) => void) => {
      const set = fx.listeners.get(name) ?? new Set();
      set.add(fn);
      fx.listeners.set(name, set);
      return () => { set.delete(fn); };
    },
    handle: (name: string, fn: (input: unknown) => unknown) => { fx.handlers.set(name, fn); return () => { fx.handlers.delete(name); }; },
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: {
      snapshot: vi.fn(), rename: fx.rename, spawn: fx.spawn, list: fx.list, kill: fx.kill, update: vi.fn(async () => {}),
      keep: fx.keep, setKeep: fx.setKeep,
    },
    sidebar: { set: async () => {}, on: (name: string, fn: (v: { id: string }) => unknown) => { fx.sidebar.set(name, fn); return () => {}; } },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    actions: { list: async () => [] },
    ui: { setTitle: () => {}, toast: vi.fn(), toastError: vi.fn(), openView: (t: unknown) => { fx.opened.push(t); } },
    updateSettings: vi.fn(async () => {}),
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = "";
    ended = false;
    holds: boolean[] = [];
    get accepting() { return !this.holds.at(-1); }
    term = { getSelection: () => "", cols: 80, rows: 24 };
    bind(id: string) { this.id = id; fx.panes.push(this); }
    hold(on: boolean) { this.holds.push(on); }
    fullText() { return "$ make\nbuilt"; }
    insert() {}
    type() {}
    preloadFind() {}
    find() { return Promise.resolve(false); }
    clearFind() {}
    place() {}
    show() {}
    hide() {}
    safeFit() {}
    scheduleFit() {}
    apply() {}
    focus() {}
    dispose() {}
    pasteFromClipboard = vi.fn(async () => true);
  }
  return { ...m, LiveSession: Pane };
});
vi.mock("../src/ptylink", () => ({ PtyLink: class {} }));

const { App } = await import("../src/App");
let root: HTMLDivElement;
const need = <T,>(value: T | null | undefined): T => { if (value == null) throw new Error("expected a value"); return value; };
const say = async (lost: string[], back: string[] = []) => {
  await act(async () => { for (const fn of fx.listeners.get("access") ?? []) fn({ lost, back }); });
};
const banner = () => root.querySelector('[data-access-taken="shells"]');
const newTab = () => need(root.querySelector<HTMLButtonElement>('button[aria-label^="New tab ("]'));

beforeEach(async () => {
  vi.clearAllMocks();
  fx.listeners.clear(); fx.handlers.clear(); fx.sidebar.clear(); fx.panes.length = 0; fx.opened.length = 0;
  fx.sessions = [{ id: "a", status: "running", shell: "/bin/zsh", customName: "build" }];
  fx.list.mockImplementation(async () => fx.sessions.map((s) => ({ ...s })));
  fx.spawn.mockImplementation(async () => { fx.sessions.push({ id: "b", status: "running", shell: "/bin/zsh" }); return { id: "b" }; });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fx.panes.map((p) => p.id)).toEqual(["a"]));
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

it("holds every pane, shows one calm banner and says the running shell keeps running", async () => {
  await say(["host.pty"]);
  expect(fx.panes[0]?.holds).toEqual([true]);
  const text = need(banner()).textContent ?? "";
  expect(text).toContain("The Terminal can no longer run commands here.");
  expect(text).toContain("What ran stays on screen; you can start again once access comes back.");
  expect(text).toContain("The shell that was running keeps running on this computer.");
  expect(root.querySelectorAll('[role="status"].access-taken, [data-access-taken]').length).toBe(1);
  // The session and its tab stay.
  expect(root.querySelectorAll('[role="tab"]').length).toBe(1);
  expect(root.textContent).toContain("build");

  await act(async () => { need(banner()?.querySelector("button")).click(); });
  expect(fx.opened).toEqual([expect.objectContaining({ app: "core", view: "library", params: expect.objectContaining({ appId: "dev.mini.terminal", section: "granted" }) })]);
});

it("starts nothing, closes nothing and asks the host nothing while taken, and says why", async () => {
  await say(["host.pty"]);
  fx.list.mockClear();
  expect(newTab().disabled).toBe(true);

  // An agent's or the topbar's New tab is refused in plain words, and nothing is spawned.
  await expect(act(async () => { await need(fx.handlers.get("terminal.start.v1"))({}); })).rejects.toThrow("The Terminal can no longer run commands here. No session was started.");
  // The keyboard shortcut is the person's press: the banner says why nothing happened.
  await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "T", ctrlKey: true, shiftKey: true })); });
  expect(fx.spawn).not.toHaveBeenCalled();
  expect(banner()?.textContent).toContain("No new session was started. You can start one once access comes back.");

  // Closing from Mini's sidebar would hang the shell up: it waits, and the pane with its scrollback stays.
  let closed: unknown;
  await act(async () => { closed = await need(fx.sidebar.get("close"))({ id: "a" }); });
  expect(closed).toEqual({ closed: false });
  expect(fx.kill).not.toHaveBeenCalled();
  expect(root.querySelectorAll('[role="tab"]').length).toBe(1);
  expect(banner()?.textContent).toContain("That session was not closed, so it keeps running. You can close it once access comes back.");
  expect(root.querySelector(".banner")).toBeNull(); // no raw refusal beside it

  // Nothing above asked the host for its sessions: it would only refuse.
  expect(fx.list).not.toHaveBeenCalled();
});

it("when access comes back the banner goes, panes reconnect, and only the person's press starts a session", async () => {
  await say(["host.pty"]);
  fx.keep.mockClear();
  await say([], ["host.pty"]);
  expect(banner()).toBeNull();
  expect(fx.panes[0]?.holds).toEqual([true, false]);
  await vi.waitFor(() => expect(fx.list).toHaveBeenCalled());
  expect(fx.keep).toHaveBeenCalled(); // the host's copy of Keep terminals is matched again
  expect(fx.spawn).not.toHaveBeenCalled();
  expect(newTab().disabled).toBe(false);

  await act(async () => { newTab().click(); });
  await vi.waitFor(() => expect(fx.spawn).toHaveBeenCalledTimes(1));
});

it("a word about another area is not the Terminal's to explain", async () => {
  await say(["net.fetch", "storage.kv"]);
  expect(banner()).toBeNull();
  expect(fx.panes[0]?.holds).toEqual([]);
});
