// @vitest-environment happy-dom
// Kin (round ninety-three): a session that another app's own screen starts through `terminal.start.v1` (Mini's Agent's "Open a
// terminal here") names that app's row in its sidebar row, only when the host stamped the caller as that app; the link is kept
// beside the layout so a reload of the Terminal still says it, and it goes with its session.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const fx = vi.hoisted(() => ({
  listeners: new Map<string, Set<(v: unknown) => void>>(),
  handlers: new Map<string, (input: unknown, ctx?: unknown) => unknown>(),
  published: [] as { id: string; from?: unknown }[][],
  kv: new Map<string, unknown>(),
  sessions: [] as Record<string, unknown>[],
  panes: [] as string[],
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
    sidebar: { set: async (entries: { id: string; from?: unknown }[]) => { fx.published.push(entries); }, on: () => () => {} },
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
const { KIN_STARTED_KEY } = await import("../src/kinStarted");
const AGENT = "dev.mini.agent";
let root: HTMLDivElement;
const need = <T,>(value: T | null | undefined): T => { if (value == null) throw new Error("expected a value"); return value; };
const lastRow = (id: string) => fx.published.at(-1)?.find((e) => e.id === id);

let next = 0;
async function mount() {
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fx.panes).toContain("a"));
}
const start = async (input: Record<string, unknown>, actor: unknown) => {
  let out: unknown;
  await act(async () => { out = await need(fx.handlers.get("terminal.start.v1"))(input, { actor, context: { workspace: "w" }, policy: {} }); });
  return out as { sessionId: string };
};

beforeEach(() => {
  vi.clearAllMocks();
  fx.listeners.clear(); fx.handlers.clear(); fx.published.length = 0; fx.kv.clear(); fx.panes.length = 0;
  fx.sessions = [{ id: "a", status: "running", shell: "/bin/zsh", cwd: "/home/v/mini" }];
  fx.list.mockImplementation(async () => fx.sessions.map((s) => ({ ...s })));
  fx.spawn.mockImplementation(async (args: { cwd?: string }) => {
    const id = `p${++next}`;
    fx.sessions.push({ id, status: "running", shell: "/bin/zsh", cwd: args?.cwd ?? "/home/v" });
    return { id };
  });
});
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); });

it("a session the Agent's screen starts names the chat's row, and keeps it beside the layout", async () => {
  await mount();
  const { sessionId } = await start({ cwd: "/home/v/mini-wt", name: "mini/fix", kinFrom: "c1" }, { kind: "app", appId: AGENT });
  await vi.waitFor(() => expect(lastRow(sessionId)?.from).toEqual([{ rel: "opened", id: "c1", appId: AGENT }]));
  expect(fx.spawn).toHaveBeenCalledWith(expect.objectContaining({ cwd: "/home/v/mini-wt" }));
  expect(fx.kv.get(KIN_STARTED_KEY)).toEqual({ [sessionId]: { appId: AGENT, id: "c1" } });
  // The session that was there before says nothing new.
  expect(lastRow("a")).not.toHaveProperty("from");
});

it("a session an agent run starts names the run's chat, as the guard filled it in (round one hundred and forty-four)", async () => {
  await mount();
  const { sessionId } = await start({ cwd: "/home/v/mini-wt", kinFrom: "c7" }, { kind: "agent", runId: "r1", appId: AGENT });
  await vi.waitFor(() => expect(lastRow(sessionId)?.from).toEqual([{ rel: "opened", id: "c7", appId: AGENT }]));
  // The shell runs exactly what it would have run: the link changes nothing it is given.
  expect(fx.spawn).toHaveBeenCalledWith(expect.objectContaining({ cwd: "/home/v/mini-wt" }));
  expect(JSON.stringify(fx.spawn.mock.calls)).not.toContain("c7");
  expect(fx.kv.get(KIN_STARTED_KEY)).toEqual({ [sessionId]: { appId: AGENT, id: "c7" } });
  expect(lastRow("a")).not.toHaveProperty("from");
});

it("names nothing for a run that may not share (no kinFrom), a run with no app, or the Terminal's own run", async () => {
  await mount();
  const ids = [
    (await start({}, { kind: "agent", runId: "r1", appId: AGENT })).sessionId,
    (await start({ kinFrom: "c1" }, { kind: "agent", runId: "r2" })).sessionId,
    (await start({ kinFrom: "c1" }, { kind: "agent", runId: "r3", appId: "dev.mini.terminal" })).sessionId,
  ];
  await vi.waitFor(() => expect(fx.published.at(-1)?.map((e) => e.id)).toEqual(expect.arrayContaining(ids)));
  for (const id of ids) expect(lastRow(id)).not.toHaveProperty("from");
  expect(fx.kv.has(KIN_STARTED_KEY)).toBe(false);
});

it("names nothing for a person, the Terminal itself or no kinFrom", async () => {
  await mount();
  const ids = [
    (await start({ kinFrom: "c1" }, { kind: "user" })).sessionId,
    (await start({ kinFrom: "c1" }, { kind: "app", appId: "dev.mini.terminal" })).sessionId,
    (await start({}, { kind: "app", appId: AGENT })).sessionId,
    (await start({ kinFrom: "c1" }, undefined)).sessionId,
  ];
  await vi.waitFor(() => expect(fx.published.at(-1)?.map((e) => e.id)).toEqual(expect.arrayContaining(ids)));
  for (const id of ids) expect(lastRow(id)).not.toHaveProperty("from");
  expect(fx.published.flat().some((e) => e.from)).toBe(false);
  expect(fx.kv.has(KIN_STARTED_KEY)).toBe(false);
});

it("says it again after a reload, and forgets a session that is gone", async () => {
  fx.sessions.push({ id: "p9", status: "running", shell: "/bin/zsh", cwd: "/home/v/mini-wt" });
  fx.kv.set(KIN_STARTED_KEY, { p9: { appId: AGENT, id: "c1" }, gone: { appId: AGENT, id: "c2" } });
  await mount();
  await vi.waitFor(() => expect(lastRow("p9")?.from).toEqual([{ rel: "opened", id: "c1", appId: AGENT }]));
  await vi.waitFor(() => expect(fx.kv.get(KIN_STARTED_KEY)).toEqual({ p9: { appId: AGENT, id: "c1" } }));
});
