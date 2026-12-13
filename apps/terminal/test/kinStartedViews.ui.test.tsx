// @vitest-environment happy-dom
// Kin (round ninety-six): two Terminal views (two panes, or a pop-out window) keep the "Opened from" link of a shell another
// app's screen started in step. The view that did not start it reads the links again when the host says they were written,
// so the rows it publishes keep the link; and a view that lets a gone session's link go removes only that one from storage,
// never a link the other view kept since it loaded.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const fx = vi.hoisted(() => ({
  listeners: new Map<string, Set<(v: unknown) => void>>(),
  handlers: [] as { name: string; fn: (input: unknown, ctx?: unknown) => unknown }[],
  published: [] as { id: string; from?: unknown }[][],
  kv: new Map<string, unknown>(),
  sessions: [] as Record<string, unknown>[],
  panes: [] as string[],
  spawn: vi.fn(), kill: vi.fn(async () => {}), list: vi.fn(),
  swaps: 0,
  changed: (key: string) => {
    queueMicrotask(() => { for (const fn of fx.listeners.get("storage.changed") ?? []) fn({ type: "storage.changed", at: 1, appId: "dev.mini.terminal", workspace: "w", key }); });
  },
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
    handle: (name: string, fn: (input: unknown, ctx?: unknown) => unknown) => {
      const h = { name, fn };
      fx.handlers.push(h);
      return () => { const i = fx.handlers.indexOf(h); if (i >= 0) fx.handlers.splice(i, 1); };
    },
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(async () => {}), spawn: fx.spawn, list: fx.list, kill: fx.kill, update: vi.fn(async () => {}), keep: fx.keep, setKeep: fx.setKeep },
    sidebar: { set: async (entries: { id: string; from?: unknown }[]) => { fx.published.push(entries); }, on: () => () => {} },
    // The host's storage: every write says so to the Terminal's views, with the key and never the value.
    kv: {
      get: async (k: string) => (fx.kv.has(k) ? JSON.parse(JSON.stringify(fx.kv.get(k))) : undefined),
      set: async (k: string, v: unknown) => { fx.kv.set(k, JSON.parse(JSON.stringify(v))); fx.changed(k); },
      delete: async (k: string) => { fx.kv.delete(k); fx.changed(k); },
      compareExchange: async (k: string, expected: unknown, replacement: unknown) => {
        fx.swaps++;
        if (JSON.stringify(fx.kv.get(k)) !== JSON.stringify(expected)) return false;
        fx.kv.set(k, JSON.parse(JSON.stringify(replacement)));
        fx.changed(k);
        return true;
      },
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
const { KIN_STARTED_KEY } = await import("../src/kinStarted");
const AGENT = "dev.mini.agent";
const roots: HTMLDivElement[] = [];
const need = <T,>(value: T | null | undefined): T => { if (value == null) throw new Error("expected a value"); return value; };
/** Every row for `id` the views published, in order. */
const rowsOf = (id: string) => fx.published.flatMap((list) => list.filter((e) => e.id === id));

let next = 0;
async function mount() {
  const root = document.createElement("div"); document.body.appendChild(root); roots.push(root);
  await act(async () => { render(<App />, root); });
}
/** The `terminal.start.v1` handler of the view mounted `n`th (0 first). */
const startIn = async (n: number, input: Record<string, unknown>, actor: unknown) => {
  const h = need(fx.handlers.filter((x) => x.name === "terminal.start.v1")[n]);
  let out: unknown;
  await act(async () => { out = await h.fn(input, { actor, context: { workspace: "w" }, policy: {} }); });
  return out as { sessionId: string };
};
/** Every view asks the host for its sessions again (as its poll does). */
const relist = async (sessionId: string) => {
  await act(async () => { for (const fn of fx.listeners.get("params") ?? []) fn({ sessionId }); });
};

beforeEach(() => {
  vi.clearAllMocks();
  fx.listeners.clear(); fx.handlers.length = 0; fx.published.length = 0; fx.kv.clear(); fx.panes.length = 0; fx.swaps = 0;
  fx.sessions = [{ id: "a", status: "running", shell: "/bin/zsh", cwd: "/home/v/mini" }];
  fx.list.mockImplementation(async () => fx.sessions.map((s) => ({ ...s })));
  fx.spawn.mockImplementation(async (args: { cwd?: string }) => {
    const id = `p${++next}`;
    fx.sessions.push({ id, status: "running", shell: "/bin/zsh", cwd: args?.cwd ?? "/home/v" });
    return { id };
  });
});
afterEach(async () => {
  for (const root of roots.splice(0)) { await act(async () => { render(null, root); }); root.remove(); }
});

it("the other view's rows keep the link of a shell one view started", async () => {
  await mount();
  await mount();
  await vi.waitFor(() => expect(fx.list.mock.calls.length).toBeGreaterThanOrEqual(2));
  const { sessionId } = await startIn(0, { cwd: "/home/v/mini-wt", kinFrom: "c1" }, { kind: "app", appId: AGENT });
  await vi.waitFor(() => expect(fx.kv.get(KIN_STARTED_KEY)).toEqual({ [sessionId]: { appId: AGENT, id: "c1" } }));
  // The view that did not start it lists the new shell and publishes its row: with the link, as the first view does.
  const before = fx.published.length;
  await relist(sessionId);
  await vi.waitFor(() => expect(fx.published.slice(before).some((list) => list.some((e) => e.id === sessionId))).toBe(true));
  // (A row the first view published before the start answered may say nothing yet, as in round ninety-three.)
  const after = fx.published.slice(before).flatMap((list) => list.filter((e) => e.id === sessionId));
  for (const row of after) expect(row.from).toEqual([{ rel: "opened", id: "c1", appId: AGENT }]);
  expect(fx.swaps).toBeGreaterThan(0);
});

it("a view that lets a gone session's link go keeps the link the other view kept since it loaded", async () => {
  fx.sessions.push({ id: "old", status: "running", shell: "/bin/zsh", cwd: "/home/v/old" });
  fx.kv.set(KIN_STARTED_KEY, { old: { appId: AGENT, id: "c0" } });
  await mount();
  await mount();
  await vi.waitFor(() => expect(rowsOf("old").at(-1)?.from).toEqual([{ rel: "opened", id: "c0", appId: AGENT }]));
  const { sessionId } = await startIn(1, { kinFrom: "c1" }, { kind: "app", appId: AGENT });
  await vi.waitFor(() => expect(fx.kv.get(KIN_STARTED_KEY)).toEqual({ old: { appId: AGENT, id: "c0" }, [sessionId]: { appId: AGENT, id: "c1" } }));
  // The old shell ends; both views list again and let its link go, and only its link.
  fx.sessions = fx.sessions.filter((s) => s.id !== "old");
  await relist(sessionId);
  await vi.waitFor(() => expect(fx.kv.get(KIN_STARTED_KEY)).toEqual({ [sessionId]: { appId: AGENT, id: "c1" } }));
  await relist(sessionId);
  await new Promise((r) => setTimeout(r, 50));
  expect(fx.kv.get(KIN_STARTED_KEY)).toEqual({ [sessionId]: { appId: AGENT, id: "c1" } });
  expect(fx.published.at(-1)?.find((e) => e.id === sessionId)?.from).toEqual([{ rel: "opened", id: "c1", appId: AGENT }]);
});

it("reads nothing again for another key or another workspace", async () => {
  await mount();
  await vi.waitFor(() => expect(fx.list).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 20));
  const get = vi.spyOn(fx.kv, "get");
  await act(async () => {
    for (const fn of fx.listeners.get("storage.changed") ?? []) {
      fn({ type: "storage.changed", at: 1, appId: "dev.mini.terminal", workspace: "w", key: "layout/v1" });
      fn({ type: "storage.changed", at: 1, appId: "dev.mini.terminal", workspace: "other", key: KIN_STARTED_KEY });
    }
  });
  expect(get.mock.calls.filter(([k]) => k === KIN_STARTED_KEY)).toEqual([]);
});
