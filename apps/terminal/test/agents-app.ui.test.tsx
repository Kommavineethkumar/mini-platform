// @vitest-environment happy-dom
// Coding agents in the Terminal view (App.tsx wiring): the tab shows the agent and its state in words, the host's
// `pty.agent` event is applied at once, an agent that needs the person in a tab they are not looking at raises an alert and
// marks its sidebar row, and turning recognition off removes all of it. The host is faked: its side is another branch.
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
  sent: vi.fn(async (_: unknown) => ({ ok: true })),
  sidebar: vi.fn(async (_entries: unknown[]) => {}),
  toast: vi.fn(),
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
    activities: { trigger: fixture.trigger }, intents: { send: fixture.sent },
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
    type() {}
    text() { return "> Fix the build\n\n⏺ On it.\n"; }
    focus() {}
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
const { promptJumpHint } = await import("../src/sessions");
const root = document.createElement("div");
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove();
  fixture.panes.clear();
  fixture.on.clear();
  fixture.settings = {};
  fixture.kv = {};
  fixture.agentCommandsRead = undefined;
  fixture.agentCommandsWrite.mockReset();
  fixture.profileWrite.mockReset();
  fixture.profileRead.mockReset();
  for (const f of [fixture.list, fixture.spawn, fixture.update, fixture.trigger, fixture.sidebar, fixture.toast, fixture.sent]) f.mockClear();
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
const labelled = (label: string) => must([...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((el) => (el.getAttribute("aria-label") ?? el.title) === label || el.textContent?.trim() === label), label);
const newTab = () => { const b = [...root.querySelectorAll("button")].find((el) => /^New tab \(/.test(el.getAttribute("aria-label") ?? el.title)); if (!b) throw new Error(`No New tab button: ${[...root.querySelectorAll("button")].map((el) => el.getAttribute("aria-label") ?? el.title).join(" | ")}`); return b; };
const frontTab = () => must(tabs().find((el) => el.getAttribute("aria-selected") === "true"), "the tab in front");
/** A tab that is not in front, with the id of its session. */
const backTab = (ids: string[]) => { const tab = must(tabs().find((el) => el !== frontTab()), "a tab that is not in front"); return { tab, id: must(ids.find((id) => tab.textContent?.includes(id)), "its session") }; };
const row = (id: string) => must(lastSidebar().find((e) => e.id === id), `sidebar row ${id}`);
const spawned = () => must(fixture.spawn.mock.calls[0], "a spawn")[0];
const say = async (id: string, value: unknown) => { await act(async () => { (fixture.on.get("pty.agent") as Handler | undefined)?.({ id, agent: value }); }); };
interface Row { id: string; title: string; state: Record<string, unknown>; badge?: unknown }
const lastSidebar = (): Row[] => (fixture.sidebar.mock.calls.at(-1)?.[0] ?? []).map((e) => e as Row);

it("a tab shows the agent's mark and name, its latest prompt as the title, and the state in words", async () => {
  await start([shell("one", { agent: agent({ title: "Fix the build", tool: "Bash" }) }), shell("two")]);
  const tab = tabOf("Fix the build");
  expect(tab.querySelector(".tagent")?.textContent).toBe("CC");
  expect(tab.querySelector(".tagent")?.getAttribute("aria-label")).toBe("Claude Code");
  expect(tab.querySelector(".tstat")?.getAttribute("aria-label")).toBe("Claude Code is working: Bash");
  expect(tab.querySelector(".tstat")?.className).toContain("working");
  expect(tab.querySelector(".dot")).toBeNull();
  // The other tab is an ordinary shell: no mark, the usual dot.
  const plain = must(tabs().find((el) => el !== tab), "the other tab");
  expect(plain.querySelector(".tagent, .tstat")).toBeNull();
  expect(plain.querySelector(".dot")).not.toBeNull();
  expect(fixture.trigger).not.toHaveBeenCalled();
});

it("a name the person gave the tab still wins over the agent's title", async () => {
  await start([shell("one", { customName: "api", agent: agent({ title: "Fix the build" }) })]);
  expect(tabOf("api").querySelector(".tagent")?.textContent).toBe("CC");
  expect(root.textContent).not.toContain("Fix the build");
});

it("the host's event is applied at once: waiting in a tab that is not in front alerts and marks the sidebar row", async () => {
  await start([shell("one"), shell("two")]);
  const { tab: back, id: backId } = backTab(["one", "two"]);
  const calls = fixture.list.mock.calls.length;
  await say(backId, agent({ status: "waiting", reason: "permission", tool: "Bash", detail: "rm -rf build", since: 9_000 }));
  expect(fixture.list.mock.calls.length).toBe(calls);
  const stat = must(back.querySelector(".tstat"), "the status mark");
  expect(stat.className).toContain("waiting");
  expect(stat.getAttribute("aria-label")).toBe("Claude Code is waiting for permission: Bash");
  expect(back.getAttribute("title")).toContain("Claude Code is waiting for permission: Bash · rm -rf build");
  expect(fixture.trigger).toHaveBeenCalledTimes(1);
  expect(must(fixture.trigger.mock.calls[0], "an alert").slice(0, 2)).toEqual(["agent.waiting", { agent: "Claude Code", session: `zsh · ${backId}`, what: "Permission needed: Bash", sessionId: backId }]);
  expect(row(backId).state).toMatchObject({ agent: true, unread: true });
  expect(row(backId).badge).toBeUndefined();
  // The same state again (the poll catching up) is not a second alert.
  await say(backId, agent({ status: "waiting", reason: "permission", tool: "Bash", detail: "rm -rf build", since: 9_000 }));
  expect(fixture.trigger).toHaveBeenCalledTimes(1);
  // Looking at the tab clears "unread"; the agent leaving removes the marks.
  await act(async () => { back.click(); });
  await say(backId, agent({ status: "done", since: 12_000 }));
  expect(row(backId).state.unread).toBeUndefined();
  await say(backId, null);
  expect(back.querySelector(".tagent, .tstat")).toBeNull();
  expect(row(backId).state.agent).toBeUndefined();
});

it("in the tab in front, an agent that needs the person is shown and nothing is sent", async () => {
  await start([shell("one")]);
  await say("one", agent({ status: "waiting", reason: "question", detail: "Which branch?" }));
  expect(frontTab().querySelector(".tstat")?.getAttribute("aria-label")).toBe("Claude Code is waiting for your answer");
  expect(fixture.trigger).not.toHaveBeenCalled();
});

it("with notifications turned off the tab still shows the state and nothing is sent", async () => {
  fixture.settings = { agentNotifyWaiting: false, agentNotifyDone: false };
  await start([shell("one"), shell("two")]);
  const { tab: back, id: backId } = backTab(["one", "two"]);
  await say(backId, agent({ status: "waiting", reason: "input" }));
  await say(backId, agent({ status: "failed", error: "Out of credit", since: 9_000 }));
  expect(back.querySelector(".tstat")?.getAttribute("aria-label")).toBe("Claude Code failed: Out of credit");
  expect(fixture.trigger).not.toHaveBeenCalled();
});

it("with recognition off the host's agent is ignored: no marks, no sidebar flags, no alerts", async () => {
  fixture.settings = { agentDetect: false };
  await start([shell("one", { agent: agent({ title: "Fix the build" }) }), shell("two", { agent: agent({ status: "waiting" }) })]);
  await say("two", agent({ status: "waiting", since: 9_000 }));
  expect(root.querySelector(".tagent, .tstat")).toBeNull();
  expect(root.textContent).not.toContain("Fix the build");
  expect(lastSidebar().every((e) => e.state.agent === undefined && e.state.unread === undefined && e.state.loading === undefined)).toBe(true);
  expect(fixture.trigger).not.toHaveBeenCalled();
});

it("what the host sends is never trusted: a value that is not an agent is ignored, one with nothing usable in it is a plain agent that never alerts", async () => {
  await start([shell("one"), shell("two", { agent: "claude" }), shell("three", { agent: 7 })]);
  await say("one", "working");
  await say("missing", agent({ status: "waiting" }));
  expect(root.querySelector(".tagent, .tstat")).toBeNull();
  const { tab: back, id: backId } = backTab(["one", "two", "three"]);
  await say(backId, { status: "exploded", since: "soon" });
  expect(back.querySelector(".tagent")?.getAttribute("aria-label")).toBe("Agent");
  expect(back.querySelector(".tstat")).toBeNull();
  expect(fixture.trigger).not.toHaveBeenCalled();
});

it("a new session is started with shell integration as set and the person's own agent commands", async () => {
  fixture.kv = { "agent-commands/v1": [{ pattern: "bot *", agent: "codex" }, { pattern: "[broken", agent: null }] };
  fixture.spawn.mockImplementation(async () => ({ id: "new" }));
  await start([shell("one")]);
  await act(async () => { newTab().click(); });
  await vi.waitFor(() => expect(fixture.spawn).toHaveBeenCalled());
  expect(spawned()).toMatchObject({ shellIntegration: true, agentPatterns: [{ pattern: "bot *", agent: "codex" }] });
});

it("with shell integration off a new session says so, and sends no agent commands when there are none", async () => {
  fixture.settings = { shellIntegration: false };
  fixture.spawn.mockImplementation(async () => ({ id: "new" }));
  await start([shell("one")]);
  await act(async () => { newTab().click(); });
  await vi.waitFor(() => expect(fixture.spawn).toHaveBeenCalled());
  expect(spawned()).toMatchObject({ shellIntegration: false });
  expect(spawned()).not.toHaveProperty("agentPatterns");
});

it("agent commands saved from the menu are kept and sent to the sessions that are open", async () => {
  await start([shell("one"), shell("gone", { status: "exited", exitCode: 0 })]);
  await act(async () => { labelled("More").click(); });
  await act(async () => { labelled("Agent commands…").click(); });
  await vi.waitFor(() => expect(document.querySelector('input[placeholder="my-agent"]')).not.toBeNull());
  const input = must(document.querySelector<HTMLInputElement>('input[placeholder="my-agent"]'), "the pattern field");
  await act(async () => { input.value = "bot"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { labelled("Add").click(); });
  await act(async () => { labelled("Save").click(); });
  await vi.waitFor(() => expect(fixture.update.mock.calls).toEqual([["one", { agentPatterns: [{ pattern: "bot", agent: null }] }]]));
});

it("agent commands saved here leave the ones another Terminal saved since where they are", async () => {
  fixture.kv = { "agent-commands/v1": [{ pattern: "old", agent: null }, { pattern: "gone", agent: null }] };
  await start([shell("one")]);
  await act(async () => { labelled("More").click(); });
  await act(async () => { labelled("Agent commands…").click(); });
  await vi.waitFor(() => expect(document.querySelector('input[placeholder="my-agent"]')).not.toBeNull());
  fixture.kv = { "agent-commands/v1": [{ pattern: "old", agent: "codex" }, { pattern: "gone", agent: null }, { pattern: "theirs *", agent: null }] };
  await act(async () => { fixture.on.get("storage.changed")?.({ key: "agent-commands/v1" } as never); });
  const input = must(document.querySelector<HTMLInputElement>('input[placeholder="my-agent"]'), "the pattern field");
  await act(async () => { input.value = "bot"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { labelled("Add").click(); });
  await act(async () => { labelled("Remove gone").click(); });
  await act(async () => { labelled("Save").click(); });
  await vi.waitFor(() => expect(fixture.agentCommandsWrite).toHaveBeenCalled());
  expect(fixture.agentCommandsWrite.mock.calls.at(-1)?.[0]).toEqual([{ pattern: "old", agent: "codex" }, { pattern: "bot", agent: null }, { pattern: "theirs *", agent: null }]);
});

it("a prompt jump with nothing to jump to points at the setting when shell integration is off", () => {
  expect(promptJumpHint(false)).toBe("Prompt jumps need shell integration. Turn it on in Terminal's settings, then open a new session.");
  expect(promptJumpHint(true)).toMatch(/^No prompts are marked in this session yet\./);
  expect(promptJumpHint(true) + promptJumpHint(false)).not.toMatch(/OSC|133|PTY/);
});

it("does not let an in-flight terminal list replace a newer agent status", async () => {
  await start([shell("one", { agent: agent() })]);
  const refresh = () => {
    const handler = fixture.on.get("params") as ((payload: { sessionId: string }) => void) | undefined;
    must(handler, "params handler")({ sessionId: "one" });
  };
  let release!: (rows: Record<string, unknown>[]) => void;
  const pending = new Promise<Record<string, unknown>[]>(resolve => { release = resolve; });
  fixture.list.mockImplementationOnce(() => pending);
  const oldCount = fixture.list.mock.calls.length;
  await act(() => { refresh(); });
  expect(fixture.list.mock.calls.length).toBe(oldCount + 1);
  await say("one", agent({ status: "waiting", reason: "question", since: 9_000 }));
  expect(frontTab().querySelector(".tstat")?.getAttribute("aria-label")).toBe("Claude Code is waiting for your answer");
  await act(async () => { release([shell("one", { agent: agent() })]); await pending; });
  expect(frontTab().querySelector(".tstat")?.getAttribute("aria-label")).toBe("Claude Code is waiting for your answer");

  fixture.sessions = [shell("one", { agent: agent({ status: "working", tool: "Read", since: 10_000 }) })];
  await act(async () => { refresh(); });
  await vi.waitFor(() => expect(frontTab().querySelector(".tstat")?.getAttribute("aria-label")).toBe("Claude Code is working: Read"));
  expect(fixture.trigger).not.toHaveBeenCalled();
});


it("doesn't show an older session-list failure after a newer list succeeded", async () => {
  const neighbor = shell("two", { customName: "Other tab" });
  await start([shell("one", { customName: "Before refresh" }), neighbor]);
  const refresh = () => {
    const handler = fixture.on.get("params") as ((payload: { sessionId: string }) => void) | undefined;
    must(handler, "params handler")({ sessionId: "one" });
  };
  const banner = () => root.querySelector('[data-mini-region="banner"]');
  const notice = () => banner()?.textContent;
  const obsoleteError = new Error("Older session refresh failed.");
  let reject!: (reason: Error) => void;
  const pending = new Promise<Record<string, unknown>[]>((_resolve, rejectOld) => { reject = rejectOld; });
  const callCount = fixture.list.mock.calls.length;
  fixture.list.mockImplementationOnce(() => pending);
  try {
    await act(() => { refresh(); });
    expect(fixture.list).toHaveBeenCalledTimes(callCount + 1);

    fixture.sessions = [shell("one", { customName: "Current tab" }), neighbor];
    await act(() => { refresh(); });
    await vi.waitFor(() => expect(frontTab().textContent).toContain("Current tab"));
    expect(notice()).toBeUndefined();
    expect(fixture.list).toHaveBeenCalledTimes(callCount + 2);

    await act(async () => { reject(obsoleteError); await pending.catch(() => {}); });
    expect(banner()).toBeNull();
    expect(frontTab().textContent).toContain("Current tab");
    expect(tabOf("Other tab").getAttribute("aria-selected")).toBe("false");
    expect(fixture.list).toHaveBeenCalledTimes(callCount + 2);

    fixture.list.mockRejectedValueOnce(new Error("Current session refresh failed."));
    await act(() => { refresh(); });
    await vi.waitFor(() => expect(notice()).toContain("Current session refresh failed."));
    expect(frontTab().textContent).toContain("Current tab");
    expect(fixture.list).toHaveBeenCalledTimes(callCount + 3);

    fixture.sessions = [shell("one", { customName: "Recovered tab" }), neighbor];
    await act(() => { refresh(); });
    await vi.waitFor(() => expect(frontTab().textContent).toContain("Recovered tab"));
    expect(banner()).toBeNull();
    expect(fixture.list).toHaveBeenCalledTimes(callCount + 4);
    expect(fixture.spawn).not.toHaveBeenCalled();
    expect(fixture.update).not.toHaveBeenCalled();
    expect(fixture.agentCommandsWrite).not.toHaveBeenCalled();
    expect(fixture.profileWrite).not.toHaveBeenCalled();
  } finally { reject(obsoleteError); }
});

it("keeps agent status events that arrive during the first terminal list", async () => {
  let release!: (rows: Record<string, unknown>[]) => void;
  const pending = new Promise<Record<string, unknown>[]>(resolve => { release = resolve; });
  fixture.sessions = [shell("one", { agent: agent() })];
  fixture.list.mockImplementation(async () => [...fixture.sessions]);
  fixture.list.mockImplementationOnce(() => pending);
  document.body.append(root);
  await act(() => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.list).toHaveBeenCalledTimes(1));
  expect(tabs()).toHaveLength(0);
  await say("one", agent({ status: "waiting", reason: "question", since: 9_000 }));
  await say("missing", agent({ title: "Must not create a terminal tab" }));
  await act(async () => { release(fixture.sessions); await pending; });
  await vi.waitFor(() => expect(tabs()).toHaveLength(1));
  expect(frontTab().querySelector(".tstat")?.getAttribute("aria-label")).toBe("Claude Code is waiting for your answer");
  expect(root.textContent).not.toContain("Must not create a terminal tab");
});

it("waits for the saved agent commands before showing an editable list", async () => {
  let release!: (value: unknown) => void;
  const pending = new Promise<unknown>(resolve => { release = resolve; });
  fixture.agentCommandsRead = pending;
  await start([shell("one")]);
  await act(async () => { labelled("More").click(); });
  await act(async () => { labelled("Agent commands…").click(); });
  expect(document.querySelector('input[placeholder="my-agent"]')).toBeNull();
  expect(document.body.textContent).toContain("Loading saved agent commands");
  expect(fixture.update).not.toHaveBeenCalled();

  await act(async () => { release([{ pattern: "existing", agent: "codex" }]); await pending; });
  const input = must(document.querySelector<HTMLInputElement>('input[placeholder="my-agent"]'), "the pattern field");
  expect(document.querySelector(".prow")?.textContent).toContain("existing");
  await act(() => { input.value = "new-agent"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { labelled("Add").click(); labelled("Save").click(); });
  await vi.waitFor(() => expect(fixture.update).toHaveBeenCalledExactlyOnceWith("one", { agentPatterns: [{ pattern: "existing", agent: "codex" }, { pattern: "new-agent", agent: null }] }));
});

it("retries an unreadable agent command list without changing existing commands", async () => {
  fixture.agentCommandsRead = Promise.reject(new Error("Fixture storage unavailable"));
  void fixture.agentCommandsRead.catch(() => {});
  await start([shell("one")]);
  await act(async () => { labelled("More").click(); });
  await act(async () => { labelled("Agent commands…").click(); });
  expect(document.body.textContent).toContain("Nothing was changed.");
  expect(document.querySelector('input[placeholder="my-agent"]')).toBeNull();
  fixture.agentCommandsRead = undefined;
  fixture.kv = { "agent-commands/v1": [{ pattern: "restore-me", agent: "codex" }] };
  await act(async () => { labelled("Retry").click(); });
  await vi.waitFor(() => expect(document.querySelector(".prow")?.textContent ?? "").toContain("restore-me"));
  expect(fixture.update).not.toHaveBeenCalled();
});

it("keeps an unconfirmed agent command save open and applies it only after a successful retry", async () => {
  let refuse!: (error: Error) => void;
  const pending = new Promise<void>((_ok, reject) => { refuse = reject; });
  fixture.agentCommandsWrite.mockImplementationOnce(() => pending);
  await start([shell("one")]);
  await act(async () => { labelled("More").click(); });
  await act(async () => { labelled("Agent commands…").click(); });
  const input = must(document.querySelector<HTMLInputElement>('input[placeholder="my-agent"]'), "the pattern field");
  await act(() => { input.value = "new-agent"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { labelled("Add").click(); });
  const save = labelled("Save");
  await act(() => { save.click(); save.click(); labelled("Cancel").click(); });
  expect(fixture.agentCommandsWrite).toHaveBeenCalledExactlyOnceWith([{ pattern: "new-agent", agent: null }]);
  expect(fixture.update).not.toHaveBeenCalled();
  expect(document.querySelector(".prow")?.textContent).toContain("new-agent");
  await act(async () => { refuse(new Error("Fixture storage unavailable")); await pending.catch(() => {}); });
  await vi.waitFor(() => expect(document.body.textContent).toContain("Mini couldn’t confirm the save. Your edits are still here."));
  expect(document.querySelector(".prow")?.textContent).toContain("new-agent");
  await act(async () => { labelled("Save").click(); });
  expect(fixture.agentCommandsWrite).toHaveBeenCalledTimes(2);
  await vi.waitFor(() => expect(document.querySelector('input[placeholder="my-agent"]')).toBeNull());
  expect(fixture.update).toHaveBeenCalledExactlyOnceWith("one", { agentPatterns: [{ pattern: "new-agent", agent: null }] });
});

it("does not offer an empty Terminal profile editor after saved profiles are unreadable", async () => {
  const original = { id: "fixture", name: "Preserved profile", shell: "", args: [], cwd: "", env: {}, scheme: "" };
  fixture.profileRead.mockRejectedValueOnce(new Error("Fixture profile storage unavailable")).mockResolvedValueOnce([original]);
  await start([shell("one")]);
  await act(() => labelled("More").click());
  await act(() => manageProfiles().click());
  await vi.waitFor(() => expect(document.body.textContent).toContain("Mini couldn’t read your saved Terminal profiles"));
  expect(document.querySelector(".plist")).toBeNull();
  const retry = labelled("Retry profiles");
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(document.querySelector(".plist")?.textContent).toContain("Preserved profile"));
  expect(fixture.profileRead).toHaveBeenCalledTimes(2);
  expect(fixture.profileWrite).not.toHaveBeenCalled();
  expect(fixture.spawn).not.toHaveBeenCalled();
});

it("keeps a profile it cannot read beside the ones that are changed", async () => {
  const initial = { id: "fixture", name: "Original profile", shell: "", args: [], cwd: "", env: {}, scheme: "" }, odd = { id: "newer", title: "Build box", ssh: { host: "build" } };
  fixture.kv["profiles/v1"] = [odd, initial];
  await start([shell("one")]);
  await act(() => labelled("New tab from a profile").click());
  await act(() => labelled("Terminal profiles…").click());
  await vi.waitFor(() => expect(document.querySelector(".plist")?.textContent).toContain("Original profile"));
  await act(() => labelled("Edit").click());
  const name = must(document.querySelector<HTMLInputElement>('input[placeholder="Node REPL"]'), "profile name");
  await act(() => { name.value = "Saved profile"; name.dispatchEvent(new Event("input", { bubbles: true })); labelled("Keep").click(); });
  await act(() => labelled("Save").click());
  await vi.waitFor(() => expect(document.querySelector(".plist")).toBeNull());
  expect(fixture.profileWrite).toHaveBeenCalledExactlyOnceWith([{ ...initial, name: "Saved profile" }, odd]);
});

it("recovers a Terminal profile save when the reply was lost after the exact write", async () => {
  const initial = { id: "fixture", name: "Original profile", shell: "", args: ["fixture arg"], cwd: "", env: { FIXTURE: "value" }, scheme: "" };
  fixture.kv["profiles/v1"] = [initial];
  fixture.profileWrite.mockImplementationOnce(async value => {
    fixture.kv["profiles/v1"] = value.map(p => ({ ...Object.fromEntries(Object.entries(p).reverse()) }));
    throw new Error("Fixture lost the save reply");
  });
  await start([shell("one")]);
  await act(() => labelled("New tab from a profile").click());
  await act(() => labelled("Terminal profiles…").click());
  await vi.waitFor(() => expect(document.querySelector(".plist")?.textContent).toContain("Original profile"));
  await act(() => labelled("Edit").click());
  const name = must(document.querySelector<HTMLInputElement>('input[placeholder="Node REPL"]'), "profile name");
  await act(() => { name.value = "Saved profile"; name.dispatchEvent(new Event("input", { bubbles: true })); labelled("Keep").click(); });
  await act(() => labelled("Save").click());
  await vi.waitFor(() => expect(document.querySelector(".plist")).toBeNull());
  expect(fixture.profileWrite).toHaveBeenCalledExactlyOnceWith([{ ...initial, name: "Saved profile" }]);
  await act(() => labelled("New tab from a profile").click());
  expect(labelled("Saved profile")).toBeTruthy();
  expect(fixture.spawn).not.toHaveBeenCalled();
});

it("recovers a recorded agent command save without writing again after a lost reply", async () => {
  fixture.agentCommandsWrite.mockImplementationOnce(async value => {
    fixture.kv["agent-commands/v1"] = value;
    throw new Error("Fixture lost the reply after saving");
  });
  await start([shell("one")]);
  await act(async () => { labelled("More").click(); });
  await act(async () => { labelled("Agent commands…").click(); });
  await vi.waitFor(() => expect(document.querySelector('input[placeholder="my-agent"]')).not.toBeNull());
  const input = must(document.querySelector<HTMLInputElement>('input[placeholder="my-agent"]'), "the pattern field");
  await act(() => { input.value = "recorded-agent"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { labelled("Add").click(); labelled("Save").click(); });
  await vi.waitFor(() => expect(fixture.update).toHaveBeenCalledExactlyOnceWith("one", { agentPatterns: [{ pattern: "recorded-agent", agent: null }] }));
  await vi.waitFor(() => expect(document.querySelector('input[placeholder="my-agent"]')).toBeNull());
  expect(fixture.agentCommandsWrite).toHaveBeenCalledExactlyOnceWith([{ pattern: "recorded-agent", agent: null }]);
});

it("offers Terminal or Chat once an agent runs in the pane, and Chat draws over it", async () => {
  await start([shell("one", { agent: agent({ title: "Fix the build" }) })]);
  await vi.waitFor(() => expect(document.querySelector("[data-view-switch]")).toBeTruthy());
  const chat = [...document.querySelectorAll<HTMLButtonElement>("[data-view-switch] button")].find((b) => b.textContent === "Chat")!;
  expect(chat.getAttribute("aria-pressed")).toBe("false");
  await act(async () => { chat.click(); });
  await vi.waitFor(() => expect(document.querySelector("[data-chat-view]")).toBeTruthy());
  expect(chat.getAttribute("aria-pressed")).toBe("true");
});

const profileMenu = () => must(document.querySelector('[role="menu"][aria-label="More"]'), "profiles menu");
const manageProfiles = () => must([...profileMenu().querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(row => row.textContent?.startsWith("Terminal profiles…")), "manage profiles");
const hasProfilePicker = () => !!root.querySelector('[aria-label="New tab from a profile"]');

it("profile status in More identifies an unread saved list and an in-progress retry without starting a shell", async () => {
  const recovered = { id: "fixture", name: "Preserved profile", shell: "", args: [], cwd: "", env: {}, scheme: "" };
  let resolveRetry: (items: unknown[]) => void = () => {};
  const retryRead = new Promise<unknown[]>(resolve => { resolveRetry = resolve; });
  fixture.profileRead.mockRejectedValueOnce(new Error("Fixture profile storage unavailable")).mockReturnValueOnce(retryRead);
  await start([shell("one")]);

  await act(() => labelled("More").click());
  expect(hasProfilePicker()).toBe(false);
  expect(newTab().disabled).toBe(false);
  expect(manageProfiles().textContent).toContain("Couldn’t load saved profiles. Open to retry.");
  expect(fixture.profileRead).toHaveBeenCalledTimes(1);

  await act(() => manageProfiles().click());
  await act(() => labelled("Retry profiles").click());
  const close = must([...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(button => button.textContent?.trim() === "Close"), "close profile loading dialog");
  await act(() => close.click());
  await act(() => labelled("More").click());
  expect(hasProfilePicker()).toBe(false);
  expect(newTab().disabled).toBe(false);
  expect(manageProfiles().textContent).toContain("Loading saved Terminal profiles…");

  await act(async () => { resolveRetry([recovered]); await retryRead; });
  await vi.waitFor(() => expect(hasProfilePicker()).toBe(true));
  expect(manageProfiles().querySelector(".mi-sub")).toBeNull();
  expect(fixture.profileRead).toHaveBeenCalledTimes(2);
  expect(fixture.profileWrite).not.toHaveBeenCalled();
  expect(fixture.spawn).not.toHaveBeenCalled();
  expect(fixture.update).not.toHaveBeenCalled();
});

it("profile status in More keeps an explicitly empty saved list neutral", async () => {
  fixture.profileRead.mockResolvedValueOnce([]);
  await start([shell("one")]);
  await act(() => labelled("More").click());
  expect(hasProfilePicker()).toBe(false);
  expect(newTab().disabled).toBe(false);
  expect(manageProfiles().querySelector(".mi-sub")).toBeNull();
  expect(fixture.profileRead).toHaveBeenCalledTimes(1);
  expect(fixture.profileWrite).not.toHaveBeenCalled();
  expect(fixture.spawn).not.toHaveBeenCalled();
});

// After a coding agent has worked: one quiet button in the bar until the person types, and a row in More.
const seeButton = () => [...root.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "See what changed");
const moreRow = async () => { await act(async () => { labelled("More").click(); }); const row = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((m) => m.textContent?.includes("See what changed")); if (!row) await act(async () => { labelled("More").click(); }); return row; };

it("offers See what changed once an agent's turn ends, and opens the Editor's list; not while it works", async () => {
  fixture.kv = { "workspace-folder/v1": "/w" };
  await start([shell("one", { agent: agent() })]);
  expect(seeButton()).toBeUndefined();
  expect(await moreRow()).toBeUndefined();
  await say("one", agent({ status: "done", since: 60_000 }));
  await act(async () => { must(seeButton(), "See what changed").click(); });
  expect(fixture.sent).toHaveBeenCalledWith({ intent: "show.changes", data: {} });
  await say("one", agent({ status: "working", since: 70_000 }));
  expect(seeButton()).toBeUndefined();
  // Stopped or left in the middle of a turn: it may have changed something.
  await say("one", null);
  expect(seeButton()).toBeDefined();
  must(await moreRow(), "the row in More").click();
  expect(fixture.sent).toHaveBeenCalledTimes(2);
});

it("does not offer it in a folder outside the workspace, or where the workspace folder is not known", async () => {
  fixture.kv = { "workspace-folder/v1": "/other" };
  await start([shell("one", { agent: agent({ status: "done", since: 60_000 }) })]);
  expect(seeButton()).toBeUndefined();
  expect(await moreRow()).toBeUndefined();
});

it("learns the workspace folder from a terminal opened there", async () => {
  await start([shell("one", { agent: agent({ status: "done", since: 60_000 }) })]);
  expect(seeButton()).toBeUndefined();
  fixture.spawn.mockImplementation(async () => { const s = shell("two", { cwd: "/w" }); fixture.sessions = [...fixture.sessions, s]; return s; });
  await act(async () => { newTab().click(); });
  await vi.waitFor(() => expect(tabs().length).toBe(2));
  await act(async () => { tabOf("Claude Code").click(); });
  expect(seeButton()).toBeDefined();
});
