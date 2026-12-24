// @vitest-environment happy-dom
// The plus on Terminal's row in Mini's sidebar: one new session per press, also when the press is what opens Terminal.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const fx = vi.hoisted(() => ({
  listeners: new Map<string, Set<(v: unknown) => void>>(),
  handlers: new Map<string, (input: unknown, ctx?: unknown) => unknown>(),
  kv: new Map<string, unknown>(),
  sessions: [] as Record<string, unknown>[],
  panes: [] as string[],
  sidebar: new Map<string, () => unknown>(),
  spawn: vi.fn(), kill: vi.fn(async () => {}), list: vi.fn(),
  keep: vi.fn(async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false })), setKeep: vi.fn(async (mode: string) => ({ mode })),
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
    handle: (name: string, fn: (input: unknown, ctx?: unknown) => unknown) => { fx.handlers.set(name, fn); return () => { fx.handlers.delete(name); }; },
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(async () => {}), spawn: fx.spawn, list: fx.list, kill: fx.kill, update: vi.fn(async () => {}), keep: fx.keep, setKeep: fx.setKeep },
    sidebar: { set: async () => {}, on: (name: string, fn: () => unknown) => { fx.sidebar.set(name, fn); return () => {}; } },
    kv: {
      get: async (k: string) => fx.kv.get(k),
      set: async (k: string, v: unknown) => { fx.kv.set(k, JSON.parse(JSON.stringify(v))); },
      delete: async (k: string) => { fx.kv.delete(k); },
    },
    actions: { list: async () => [] },
    ui: { setTitle: () => {}, toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() },
    updateSettings: vi.fn(async () => {}),
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = "";
    ended = false;
    accepting = true;
    term = { getSelection: () => "", cols: 80, rows: 24 };
    bind(id: string) { this.id = id; fx.panes.push(id); }
    hold() {}
    fullText() { return ""; }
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
let next = 0;
const mount = () => act(async () => { root = document.createElement("div"); document.body.appendChild(root); render(<App />, root); });
const plus = () => act(async () => { await vi.waitFor(() => expect(fx.sidebar.has("create")).toBe(true)); await fx.sidebar.get("create")?.(); });

beforeEach(() => {
  vi.clearAllMocks();
  fx.listeners.clear(); fx.handlers.clear(); fx.sidebar.clear(); fx.kv.clear(); fx.panes.length = 0;
  fx.sessions = [{ id: "a", status: "running", shell: "/bin/zsh", cwd: "/home/v/mini" }];
  fx.list.mockImplementation(async () => fx.sessions.map((s) => ({ ...s })));
  fx.spawn.mockImplementation(async (args: { cwd?: string }) => {
    const id = `p${++next}`;
    fx.sessions.push({ id, status: "running", shell: "/bin/zsh", cwd: args?.cwd ?? "/home/v" });
    return { id };
  });
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

it("starts a session beside the ones that run", async () => {
  await mount();
  await vi.waitFor(() => expect(fx.panes).toContain("a"));
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
  await plus();
  expect(fx.spawn).toHaveBeenCalledTimes(1);
  expect(fx.kill).not.toHaveBeenCalled();
});

it("starts one when the press opened a Terminal whose sessions still run", async () => {
  await mount();
  await plus();
  await act(async () => { await vi.waitFor(() => expect(fx.spawn).toHaveBeenCalledTimes(1)); });
});

it("starts one, not two, when the press opened a Terminal with no session", async () => {
  fx.sessions = [];
  await mount();
  await plus();
  await act(async () => { await vi.waitFor(() => expect(fx.spawn).toHaveBeenCalled()); await new Promise((r) => setTimeout(r, 100)); });
  expect(fx.spawn).toHaveBeenCalledTimes(1);
});
