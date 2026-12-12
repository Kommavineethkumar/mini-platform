// @vitest-environment happy-dom
// The agent bar in the Terminal view (App.tsx wiring): it appears under the terminal only while a coding agent runs in the
// focused pane, follows the agent's state, and everything it does is typed into that pane's session. The host is faked.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

type Handler = (payload: { id: string; agent: unknown }) => void;
const fixture = vi.hoisted(() => ({
  sessions: [] as Record<string, unknown>[],
  settings: {} as Record<string, unknown>,
  kv: {} as Record<string, unknown>,
  agentCommandsRead: undefined as Promise<unknown> | undefined,
  agentCommandsWrite: vi.fn(async (_value: unknown) => {}),
  profileRead: vi.fn(),
  profileWrite: vi.fn(async (_value: Record<string, unknown>[]) => {}),
  on: new Map<string, (payload: never) => void>(),
  panes: new Set<string>(),
  list: vi.fn(),
  spawn: vi.fn(),
  update: vi.fn(async (_id: string, _meta: unknown) => ({})),
  trigger: vi.fn(async () => "sent"),
  sidebar: vi.fn(async (_entries: unknown[]) => {}),
  toast: vi.fn(),
  typed: [] as [string, string][],
  sent: [] as [string, string][],
  focused: [] as string[],
  takes: true,
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", get settings() { return fixture.settings; }, view: { slot: "pane" }, visible: true,
    wsUrl: () => "ws://127.0.0.1:1",
    on: (event: string, cb: (payload: never) => void) => { fixture.on.set(event, cb); return () => { fixture.on.delete(event); }; },
    handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: fixture.spawn, list: fixture.list, kill: vi.fn(), update: fixture.update },
    kv: { get: async (key: string) => key === "agent-commands/v1" && fixture.agentCommandsRead ? fixture.agentCommandsRead : key === "profiles/v1" ? fixture.profileRead() : fixture.kv[key], set: async (key: string, value: unknown) => { if (key === "agent-commands/v1") await fixture.agentCommandsWrite(value);
      if (key === "profiles/v1") await fixture.profileWrite(value as Record<string, unknown>[]); }, delete: async () => {} },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: fixture.toast, toastError: vi.fn() },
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
    integrated = false;
    bind(id: string) { this.id = id; fixture.panes.add(id); }
    term = { getSelection: () => "", cols: 80, rows: 24 };
    fullText() { return ""; }
    insert() {}
    type(data: string) { fixture.typed.push([this.id, data]); }
    sendMessage(text: string) { fixture.sent.push([this.id, text]); return fixture.takes; }
    focus() { fixture.focused.push(this.id); }
    preloadFind() {}
    find() { return Promise.resolve(false); }
    clearFind() {}
    place() {}
    show() {}
    hide() {}
    safeFit() {}
    scheduleFit() {}
    apply() {}
    jumpPrompt() {}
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
  fixture.on.clear();
  fixture.settings = {};
  fixture.typed = []; fixture.sent = []; fixture.focused = []; fixture.takes = true;
  fixture.kv = {};
  fixture.agentCommandsRead = undefined;
  fixture.agentCommandsWrite.mockReset();
  fixture.profileWrite.mockReset();
  fixture.profileRead.mockReset();
  for (const f of [fixture.list, fixture.spawn, fixture.update, fixture.trigger, fixture.sidebar, fixture.toast]) f.mockClear();
});

const agent = (extra: Record<string, unknown> = {}) => ({ id: "claude", label: "Claude Code", status: "working", reason: null, title: null, tool: null, detail: null, error: null, rich: true, since: 5_000, startedAt: 1_000, ...extra });
const shell = (id: string, extra: Record<string, unknown> = {}) => ({ id, status: "running", shell: "/bin/zsh", cwd: `/w/${id}`, ...extra });

async function start(sessions: Record<string, unknown>[]) {
  fixture.sessions = sessions;
  fixture.profileRead.mockImplementation(async () => fixture.kv["profiles/v1"]);
  fixture.list.mockImplementation(async () => [...fixture.sessions]);
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelectorAll('[role="tab"]').length).toBe(sessions.length));
  await act(async () => {});
}
const must = <T,>(value: T | null | undefined, what: string): T => { if (value == null) throw new Error(`Missing: ${what}`); return value; };
const tabs = () => [...root.querySelectorAll<HTMLElement>('[role="tab"]')];
const tabOf = (text: string) => { const t = tabs().find((el) => el.textContent?.includes(text)); if (!t) throw new Error(`No tab reads ${text}: ${tabs().map((el) => el.textContent).join(" | ")}`); return t; };
const frontTab = () => must(tabs().find((el) => el.getAttribute("aria-selected") === "true"), "the tab in front");
const say = async (id: string, value: unknown) => { await act(async () => { (fixture.on.get("pty.agent") as Handler | undefined)?.({ id, agent: value }); }); };

const bar = () => root.querySelector<HTMLFormElement>(".agentbar");
const field = () => must(bar()?.querySelector<HTMLInputElement>("input"), "the message field");
const barButton = (text: string) => [...(bar()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === text);
const write = async (text: string) => { await act(async () => { field().value = text; field().dispatchEvent(new Event("input", { bubbles: true })); }); };
const submit = async () => { await act(async () => { must(bar(), "the bar").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); };
const shown = async () => { await vi.waitFor(() => expect(bar()).not.toBeNull()); };

it("shows nothing for an ordinary shell, and the bar once an agent starts in it", async () => {
  await start([shell("one")]);
  expect(bar()).toBeNull();
  await say("one", agent({ tool: "Bash" }));
  await shown();
  expect(bar()?.querySelector(".abmark")?.textContent).toBe("CC");
  expect(bar()?.querySelector(".abstat")?.textContent).toBe("Working: Bash");
  expect(bar()?.querySelector(".abstat")?.getAttribute("title")).toBe("Claude Code is working: Bash");
  // The agent left: the bar goes with it.
  await say("one", null);
  await vi.waitFor(() => expect(bar()).toBeNull());
});

it("sends a message to the focused session and clears the field", async () => {
  await start([shell("one", { agent: agent({ status: "done" }) })]);
  await shown();
  expect(barButton("Send")?.disabled).toBe(true);
  await write("run the tests");
  expect(barButton("Send")?.disabled).toBe(false);
  await submit();
  expect(fixture.sent).toEqual([["one", "run the tests"]]);
  expect(field().value).toBe("");
});

it("keeps the message and says why when the session cannot take it", async () => {
  await start([shell("one", { agent: agent({ status: "done" }) })]);
  await shown();
  fixture.takes = false;
  await write("hello");
  await submit();
  expect(field().value).toBe("hello");
  expect(fixture.toast).toHaveBeenCalledWith("Not connected to this terminal: nothing was sent");
});

it("Stop presses Esc in the session while Claude Code works", async () => {
  await start([shell("one", { agent: agent() })]);
  await shown();
  await act(async () => { must(barButton("Stop"), "Stop").click(); });
  expect(fixture.typed).toEqual([["one", "\x1b"]]);
});

it("a permission request closes the field and offers Allow and Deny", async () => {
  await start([shell("one", { agent: agent({ status: "waiting", reason: "permission", tool: "Bash" }) })]);
  await shown();
  expect(bar()?.querySelector(".abstat")?.textContent).toBe("Needs permission: Bash");
  expect(field().disabled).toBe(true);
  expect(barButton("Send")).toBeUndefined();
  await act(async () => { must(barButton("Allow"), "Allow").click(); });
  expect(fixture.typed).toEqual([["one", "1"]]);
  await act(async () => { must(barButton("Deny"), "Deny").click(); });
  expect(fixture.typed.at(-1)).toEqual(["one", "\x1b"]);
});

it("follows the pane in front: another tab's agent does not show here", async () => {
  await start([shell("one"), shell("two", { agent: agent() })]);
  const front = frontTab();
  const withAgent = tabOf("Claude Code");
  if (front === withAgent) await shown(); else expect(bar()).toBeNull();
  const other = must(tabs().find((el) => el !== frontTab()), "the other tab");
  await act(async () => { other.click(); });
  if (front === withAgent) await vi.waitFor(() => expect(bar()).toBeNull()); else await shown();
});

it("Esc in the field hands the keyboard back to the terminal", async () => {
  await start([shell("one", { agent: agent() })]);
  await shown();
  fixture.focused = [];
  await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(fixture.focused).toContain("one");
});

it("is hidden when the setting is off, and nothing else about the agent changes", async () => {
  fixture.settings = { agentBar: false };
  await start([shell("one", { agent: agent() })]);
  await act(async () => {});
  expect(bar()).toBeNull();
  expect(tabOf("Claude Code").querySelector(".tagent")?.textContent).toBe("CC");
});
