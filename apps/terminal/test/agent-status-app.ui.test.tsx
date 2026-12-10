// @vitest-environment happy-dom
// Labs: Agent status, the app's part (App.tsx): with the Lab on a new terminal asks the host to answer status probes, the
// session row and the tab show what the program reported, a report re-reads the session list, and an agent that starts
// waiting while Terminal is not on screen raises one alert. With the Lab off none of it happens.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { LiveHooks } from "../src/live";

type Session = Record<string, unknown> & { id: string };
const fixture = vi.hoisted(() => ({
  hooks: new Map<string, LiveHooks>(),
  sessions: [] as Session[],
  /** How many times the app read the session list. */
  lists: 0,
  settings: { labsAgentStatus: true } as Record<string, unknown>,
  active: undefined as ((value: boolean) => void) | undefined,
  onSettings: undefined as (() => void) | undefined,
  spawn: vi.fn(),
  trigger: vi.fn(async (_name: string, _data: unknown, _fallback: unknown) => {}),
  sidebar: vi.fn(async (_entries: unknown[]) => {}),
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", get settings() { return fixture.settings; }, view: { slot: "pane" }, visible: true,
    wsUrl: () => "ws://127.0.0.1:1",
    on: (name: string, fn: () => void) => { if (name === "settings") fixture.onSettings = fn; return () => {}; },
    handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { fixture.active = notify; notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: fixture.spawn, list: async () => { fixture.lists++; return fixture.sessions.map((s) => ({ ...s })); }, kill: vi.fn(async () => {}) },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: vi.fn(), toastError: vi.fn() },
    activities: { trigger: fixture.trigger },
    sidebar: { set: fixture.sidebar, on: () => () => {} },
    updateSettings: vi.fn(async () => {}),
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = "";
    accepting = true;
    ended = false;
    constructor(_: HTMLElement, private o: { hooks: LiveHooks }) {}
    bind(id: string) { this.id = id; fixture.hooks.set(id, this.o.hooks); }
    term = { getSelection: () => "", cols: 80, rows: 24 };
    fullText() { return ""; }
    pasteText() { return Promise.resolve(true); }
    focus() {}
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
    dispose() { fixture.hooks.delete(this.id); }
  }
  return { ...m, LiveSession: Pane };
});
vi.mock("../src/ptylink", () => ({ PtyLink: class {} }));

const { App } = await import("../src/App");
const root = document.createElement("div");
const one = (extra: Record<string, unknown> = {}): Session => ({ id: "one", customName: "Work", status: "running", shell: "/bin/zsh", cwd: "/home/v/work", startedAt: 10, ...extra });
const said = (state: string, extra: Record<string, unknown> = {}) => ({ state, app: "claude", at: Date.now(), ...extra });

afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove();
  fixture.hooks.clear();
  fixture.sessions = [];
  fixture.settings = { labsAgentStatus: true };
  fixture.spawn.mockReset();
  fixture.trigger.mockClear();
  fixture.sidebar.mockClear();
});

async function start() {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.hooks.has("one")).toBe(true));
  const hooks = fixture.hooks.get("one");
  if (!hooks) throw new Error("no pane for the session");
  return hooks;
}
const srow = () => root.querySelector<HTMLElement>(".srow");
function shown(selector = ".srow") {
  const el = root.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`nothing matches ${selector}`);
  return el;
}
/** The program printed a report: the pane says so, and the app reads the session list again after its debounce. */
async function report(hooks: LiveHooks, program: Record<string, unknown> | null) {
  fixture.sessions = [one({ program })];
  await act(async () => { hooks.onProgramStatus?.("one"); });
}

it("shows what the program reported on the session row and the tab, and tells the sidebar", async () => {
  fixture.sessions = [one({ program: said("blocked", { kind: "permission" }) })];
  await start();
  await vi.waitFor(() => expect(srow()?.textContent).toContain("Claude · needs your approval"));
  expect(shown().classList.contains("attn")).toBe(true);
  expect(shown('[role="tab"]').classList.contains("attn")).toBe(true);
  await vi.waitFor(() => expect(fixture.sidebar).toHaveBeenCalled());
  expect(fixture.sidebar.mock.lastCall?.[0]).toEqual([expect.objectContaining({ id: "one", badge: "Claude", state: { active: true, agent: true, loading: false, unread: true } })]);
  // You are looking at Terminal: the row says it, no alert is raised.
  expect(fixture.trigger).not.toHaveBeenCalled();
});

it("re-reads the session list when a report arrives, and the row follows", async () => {
  fixture.sessions = [one()];
  const hooks = await start();
  await vi.waitFor(() => expect(srow()).not.toBeNull());
  expect(shown().textContent).not.toContain("Claude");
  await report(hooks, said("working", { msg: "Running tests", progress: 40 }));
  await vi.waitFor(() => expect(shown().textContent).toContain("Claude · working · 40% · Running tests"));
  expect(shown().classList.contains("busy")).toBe(true);
  // The host drops the report once the shell is back at its prompt: the row goes back to the plain line.
  await report(hooks, null);
  await vi.waitFor(() => expect(shown().textContent).not.toContain("Claude"));
});

it("raises one alert when an agent starts waiting while Terminal is not on screen, and none for the same state again", async () => {
  fixture.sessions = [one({ program: said("working") })];
  const hooks = await start();
  await vi.waitFor(() => expect(srow()?.textContent).toContain("Claude · working"));
  await act(async () => { fixture.active?.(false); });
  await report(hooks, said("blocked", { kind: "permission", msg: "rm -rf build" }));
  await vi.waitFor(() => expect(fixture.trigger).toHaveBeenCalledOnce());
  expect(fixture.trigger).toHaveBeenCalledWith(
    "agent.attention",
    { title: "Work", agent: "Claude", what: "needs-you", line: "Needs your approval" },
    { title: "Claude needs you: Work", priority: "high" },
  );
  // The program's own note stays in Terminal.
  expect(JSON.stringify(fixture.trigger.mock.calls)).not.toContain("rm -rf");
  expect(JSON.stringify(fixture.sidebar.mock.calls)).not.toContain("rm -rf");
  await report(hooks, said("blocked", { kind: "permission" }));
  await new Promise((r) => setTimeout(r, 400));
  expect(fixture.trigger).toHaveBeenCalledOnce();
});

it("asks the host to answer status probes for a terminal it opens, only with the Lab on", async () => {
  const spawned = (id: string) => { fixture.sessions = [one({ id })]; return { id }; };
  fixture.spawn.mockImplementation(async () => spawned("one"));
  await start();
  expect(fixture.spawn).toHaveBeenCalledOnce();
  expect(fixture.spawn.mock.calls[0]?.[0]).toMatchObject({ programStatus: true });
});

it("with the Lab off: no probe answers, no agent line, no attention, no alert", async () => {
  fixture.settings = {};
  fixture.spawn.mockImplementation(async () => { fixture.sessions = [one()]; return { id: "one" }; });
  const hooks = await start();
  expect(fixture.spawn).toHaveBeenCalledOnce();
  expect(fixture.spawn.mock.calls[0]?.[0]).toEqual({ cols: 80, rows: 24 });
  await vi.waitFor(() => expect(srow()).not.toBeNull());
  await act(async () => { fixture.active?.(false); });
  // Output full of reports (a program that sends them, or a scrollback replay) costs nothing: the list is not read again.
  const lists = fixture.lists;
  await report(hooks, said("blocked", { kind: "permission" }));
  await report(hooks, said("working"));
  await new Promise((r) => setTimeout(r, 400));
  expect(fixture.lists).toBe(lists);
  expect(shown().textContent).not.toContain("Claude");
  expect(shown().classList.contains("attn")).toBe(false);
  expect(fixture.trigger).not.toHaveBeenCalled();
  expect(JSON.stringify(fixture.sidebar.mock.calls)).not.toContain("Claude");
});

it("turning the Lab off takes the agent line away at once", async () => {
  fixture.sessions = [one({ program: said("blocked", { kind: "question" }) })];
  await start();
  await vi.waitFor(() => expect(srow()?.textContent).toContain("Claude · has a question"));
  fixture.settings = {};
  await act(async () => { fixture.onSettings?.(); });
  await vi.waitFor(() => expect(shown().textContent).not.toContain("Claude"));
  expect(shown().classList.contains("attn")).toBe(false);
});

it("notices a working agent that went quiet while Terminal is in the background, and stops calling its row busy", async () => {
  // It last printed just under the quiet limit ago, and then nothing more: killed, hung, or its SSH link dropped.
  fixture.sessions = [one({ program: said("working"), lastOutputAt: Date.now() - 89_700 })];
  await start();
  await vi.waitFor(() => expect(fixture.sidebar.mock.lastCall?.[0]).toEqual([expect.objectContaining({ id: "one", state: { active: true, agent: true, loading: true, unread: false } })]));
  // Not looked at: the 30 s poll is off and no output means no event, so only the quiet check can find out.
  await act(async () => { fixture.active?.(false); });
  await vi.waitFor(() => expect(fixture.sidebar.mock.lastCall?.[0]).toEqual([expect.objectContaining({ id: "one", badge: "Claude", state: { active: true } })]), { timeout: 4000 });
  expect(fixture.trigger).not.toHaveBeenCalled();
});
