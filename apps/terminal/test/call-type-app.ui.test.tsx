// @vitest-environment happy-dom
// Copy as call, the Terminal's part (App.tsx `calls.type`): Mini's "Type in Terminal" types one `mini call` line at the prompt
// of the session with the keyboard, through the pane's own paste (never followed by Enter), and the pane takes the keyboard.
// A pane that is busy, a line that is not one plain call, a view out of sight and an agent's call type nothing.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { PaneNow } from "../src/callType";

type Handler = (input: unknown, ctx?: { actor?: { kind: string }; task?: string }) => Promise<unknown>;
const fixture = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  panes: new Map<string, { pasteText: ReturnType<typeof vi.fn>; focus: ReturnType<typeof vi.fn>; now: Partial<PaneNow>; agentSeen?: boolean }>(),
  sessions: [{ id: "one", customName: "First terminal", status: "running", shell: "/bin/zsh" } as Record<string, unknown>],
  looking: true,
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", settings: {}, view: { slot: "pane" }, visible: true,
    wsUrl: () => "ws://127.0.0.1:1",
    on: () => () => {},
    handle: (name: string, fn: Handler) => { fixture.handlers.set(name, fn); return () => { fixture.handlers.delete(name); }; },
    onActive: (notify: (value: boolean) => void) => { notify(fixture.looking); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: vi.fn(), list: async () => fixture.sessions.map((s) => ({ ...s })), kill: vi.fn() },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: vi.fn(), toastError: vi.fn() },
    updateSettings: vi.fn(async () => {}),
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = "";
    accepting = true;
    ended = false;
    pasteText = vi.fn(async (_text: string) => true);
    focus = vi.fn();
    now: Partial<PaneNow> = {};
    agentSeen?: boolean;
    bind(id: string) { this.id = id; fixture.panes.set(id, this); }
    callTypeNow(agent: boolean): PaneNow {
      this.agentSeen = agent;
      return { exists: true, accepting: true, fullscreen: false, running: false, agent, secret: false, typed: false, ...this.now };
    }
    term = { getSelection: () => "", cols: 80, rows: 24 };
    fullText() { return ""; }
    insert() {}
    markTurn() {}
    turnText() { return ""; }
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
    dispose() { fixture.panes.delete(this.id); }
  }
  return { ...m, LiveSession: Pane };
});
vi.mock("../src/ptylink", () => ({ PtyLink: class {} }));

const { App } = await import("../src/App");
const root = document.createElement("div");
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove();
  fixture.panes.clear();
  fixture.looking = true;
  fixture.sessions = [{ id: "one", customName: "First terminal", status: "running", shell: "/bin/zsh" }];
});

async function start() {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
  const pane = fixture.panes.get("one");
  if (!pane) throw new Error("no pane");
  const type = fixture.handlers.get("calls.type");
  if (!type) throw new Error("no calls.type handler");
  return { pane, type };
}

const LINE = `mini call notes.create.v1 '{"title":"<title>"}'`;

it("types the line at the prompt without Enter, and the pane takes the keyboard", async () => {
  const { pane, type } = await start();
  let out: unknown;
  await act(async () => { out = await type({ line: `  ${LINE}  ` }, { actor: { kind: "user" } }); });
  expect(out).toEqual({ typed: true });
  expect(pane.pasteText).toHaveBeenCalledExactlyOnceWith(LINE);
  expect(String(pane.pasteText.mock.calls[0]?.[0])).not.toMatch(/[\r\n]/);
  expect(pane.focus).toHaveBeenCalled();
});

it("types nothing into a pane that is busy, and says why", async () => {
  const { pane, type } = await start();
  for (const [now, reason] of [
    [{ running: true }, "running"],
    [{ fullscreen: true }, "fullscreen"],
    [{ typed: true }, "typed"],
    [{ secret: true }, "secret"],
    [{ accepting: false }, "closed"],
  ] as const) {
    pane.now = now;
    expect(await type({ line: LINE }), reason).toEqual({ typed: false, reason });
  }
  expect(pane.pasteText).not.toHaveBeenCalled();
});

it("types nothing where a coding agent runs in the session", async () => {
  fixture.sessions = [{ id: "one", customName: "First terminal", status: "running", shell: "/bin/zsh", agent: { id: "claude", label: "Claude Code", status: "working" } }];
  const { pane, type } = await start();
  expect(await type({ line: LINE })).toEqual({ typed: false, reason: "agent" });
  expect(pane.agentSeen).toBe(true);
  expect(pane.pasteText).not.toHaveBeenCalled();
});

it("types nothing for a line that is not one plain call, an agent's call, or a view out of sight", async () => {
  const { pane, type } = await start();
  expect(await type({ line: `${LINE}; rm -rf ~` })).toEqual({ typed: false, reason: "line" });
  expect(await type({ line: `${LINE}\nrm -rf ~` })).toEqual({ typed: false, reason: "line" });
  expect(await type({})).toEqual({ typed: false, reason: "line" });
  expect(await type({ line: LINE }, { actor: { kind: "agent" }, task: "run1" })).toEqual({ typed: false, reason: "line" });
  expect(await type({ line: LINE }, { actor: { kind: "agent" } })).toEqual({ typed: false, reason: "line" });
  expect(pane.pasteText).not.toHaveBeenCalled();
});

it("types nothing while the Terminal view is out of sight", async () => {
  fixture.looking = false;
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  const type = fixture.handlers.get("calls.type");
  if (!type) throw new Error("no calls.type handler");
  expect(await type({ line: LINE })).toMatchObject({ typed: false });
  for (const p of fixture.panes.values()) expect(p.pasteText).not.toHaveBeenCalled();
});
