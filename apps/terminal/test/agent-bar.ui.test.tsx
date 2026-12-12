// @vitest-environment happy-dom
// The agent bar in the Terminal view (App.tsx wiring): it appears under the terminal only while a coding agent runs in the
// focused pane, follows the agent's state, and everything it does is typed into that pane's session. Its Chat button
// lays the conversation over the pane (agentChat.ts) and the terminal comes back with one more press. The host is faked.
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
  marks: [] as string[],
  screen: "",
  apps: [] as string[],
  intents: vi.fn(async (_intent: unknown) => ({ ok: true })),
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
    actions: { list: async () => fixture.apps.map((appId) => ({ appId })) }, ui: { setTitle: () => {}, toast: fixture.toast, toastError: vi.fn() },
    activities: { trigger: fixture.trigger },
    intents: { send: fixture.intents },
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
    markTurn() { fixture.marks.push(this.id); }
    turnText() { return fixture.screen; }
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
  fixture.typed = []; fixture.sent = []; fixture.focused = []; fixture.takes = true; fixture.marks = []; fixture.screen = ""; fixture.apps = []; fixture.intents.mockClear();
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

const bar = () => root.querySelector<HTMLElement>(".agentbar");
const field = () => must(bar()?.querySelector<HTMLTextAreaElement>("textarea"), "the message field");
/** Open the composer the way a person does: the Message button. */
const compose = async () => { await act(async () => { must(barButton("Message"), "Message").click(); }); await vi.waitFor(() => expect(bar()?.querySelector("textarea")).not.toBeNull()); };
const sendButton = () => bar()?.querySelector<HTMLButtonElement>(".absend");
const press = async (key: string, init: KeyboardEventInit = {}) => { await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })); }); };
const barButton = (text: string) => [...(bar()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim().replace(/(⌘L|Ctrl\+Shift\+L)$/, "") === text);
const write = async (text: string) => { await act(async () => { field().value = text; field().dispatchEvent(new Event("input", { bubbles: true })); }); };
const submit = async () => { await press("Enter"); };
const shown = async () => { await vi.waitFor(() => expect(bar()).not.toBeNull()); };

it("shows nothing for an ordinary shell, and the bar once an agent starts in it", async () => {
  await start([shell("one")]);
  expect(bar()).toBeNull();
  await say("one", agent({ tool: "Bash" }));
  await shown();
  expect(bar()?.querySelector(".abmark")?.textContent).toBe("CC");
  expect(bar()?.querySelector(".abstat")?.textContent).toBe("Working: Bash");
  expect(bar()?.querySelector(".abstat")?.getAttribute("title")).toBe("Claude Code is working: Bash");
  // The terminal keeps the keyboard: the composer is closed until it is asked for.
  expect(bar()?.querySelector("textarea")).toBeNull();
  // The agent left: the bar goes with it.
  await say("one", null);
  await vi.waitFor(() => expect(bar()).toBeNull());
});

it("sends a message to the focused session and clears the field", async () => {
  await start([shell("one", { agent: agent({ status: "done" }) })]);
  await shown();
  await compose();
  expect(sendButton()?.disabled).toBe(true);
  await write("run the tests");
  expect(sendButton()?.disabled).toBe(false);
  // Shift+Enter is a new line, not a send.
  await press("Enter", { shiftKey: true });
  expect(fixture.sent).toEqual([]);
  await submit();
  expect(fixture.sent).toEqual([["one", "run the tests"]]);
  expect(field().value).toBe("");
  // The composer stays open for the next message.
  expect(barButton("Message")?.getAttribute("aria-pressed")).toBe("true");
});

it("keeps the message and says why when the session cannot take it", async () => {
  await start([shell("one", { agent: agent({ status: "done" }) })]);
  await shown();
  fixture.takes = false;
  await compose();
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
  await compose();
  expect(field().disabled).toBe(true);
  expect(sendButton()?.disabled).toBe(true);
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

it("Esc closes the composer and hands the keyboard back to the terminal", async () => {
  await start([shell("one", { agent: agent() })]);
  await shown();
  await compose();
  fixture.focused = [];
  await press("Escape");
  expect(fixture.focused).toContain("one");
  expect(bar()?.querySelector("textarea")).toBeNull();
  // Nothing was typed into the session: in the terminal view Esc only closes the composer.
  expect(fixture.typed).toEqual([]);
});

it("is hidden when the setting is off, and nothing else about the agent changes", async () => {
  fixture.settings = { agentBar: false };
  await start([shell("one", { agent: agent() })]);
  await act(async () => {});
  expect(bar()).toBeNull();
  expect(tabOf("Claude Code").querySelector(".tagent")?.textContent).toBe("CC");
});

// ---- the chat view

const chat = () => root.querySelector<HTMLElement>(".agentchat");
const toggle = async (text: string) => { await act(async () => { must(barButton(text), text).click(); }); };

it("Chat lays the conversation over the pane, and Terminal brings the terminal back", async () => {
  await start([shell("one", { agent: agent({ status: "done" }) })]);
  await shown();
  expect(chat()).toBeNull();
  expect(barButton("Terminal")?.getAttribute("aria-pressed")).toBe("true");
  await toggle("Chat");
  await vi.waitFor(() => expect(chat()).not.toBeNull());
  expect(chat()?.getAttribute("data-agent")).toBe("claude");
  expect(chat()?.textContent).toContain("Nothing to show yet");
  expect(barButton("Chat")?.getAttribute("aria-pressed")).toBe("true");
  // A chat always has its composer; the Message button is not needed there.
  expect(bar()?.querySelector("textarea")).not.toBeNull();
  expect(barButton("Message")).toBeUndefined();
  await toggle("Terminal");
  expect(chat()).toBeNull();
  expect(fixture.focused).toContain("one");
});

it("a message from the bar becomes a turn: the prompt, the steps, then what the terminal printed", async () => {
  await start([shell("one", { agent: agent({ status: "done", since: 1 }) })]);
  await shown();
  await toggle("Chat");
  await vi.waitFor(() => expect(chat()).not.toBeNull());
  await write("fix the failing test");
  await submit();
  expect(fixture.marks).toEqual(["one"]);
  await say("one", agent({ status: "working", since: 10, tool: "Bash" }));
  await vi.waitFor(() => expect(chat()?.querySelector(".acyou p")?.textContent).toBe("fix the failing test"));
  expect(chat()?.querySelector(".acsteps")?.textContent).toBe("Used Bash");
  expect(chat()?.querySelector(".acnote")?.getAttribute("aria-label")).toBe("Claude Code is working…");
  expect(chat()?.querySelector(".acword")?.textContent).toBe("Running Bash…");
  expect(chat()?.querySelector(".acnote")?.textContent).toContain("esc to interrupt");
  // Esc in the chat's composer is the agent's own key: it interrupts the turn.
  await press("Escape");
  expect(fixture.typed).toEqual([["one", "\x1b"]]);
  expect(chat()).not.toBeNull();
  // The bar marked the turn when it sent the message: the turn starting does not move the mark.
  expect(fixture.marks).toEqual(["one"]);
  await say("one", agent({ status: "waiting", reason: "permission", since: 11, tool: "Edit", detail: "src/a.ts" }));
  await vi.waitFor(() => expect(chat()?.querySelector(".acsteps")?.textContent).toContain("Asked permission for Edit: src/a.ts"));
  fixture.screen = "╭──────╮\n│ > fix │\n╰──────╯\nThe test passes now.\n\n\n1 file changed";
  await say("one", agent({ status: "done", since: 12 }));
  // Claude Code's reply is read back as prose: the frame of its input box is gone and wrapped lines are joined.
  await vi.waitFor(() => expect([...(chat()?.querySelectorAll(".acprose p") ?? [])].map((el) => el.textContent)).toEqual(["> fix The test passes now.", "1 file changed"]));
  // The steps gave way to the reply, and nothing is shown as raw terminal text.
  expect(chat()?.querySelector(".acsteps")).toBeNull();
  expect(chat()?.querySelector(".acreply")).toBeNull();
  expect(chat()?.querySelector(".acnote")).toBeNull();
});

it("a turn typed in the terminal is marked where it starts and still shows", async () => {
  await start([shell("one", { agent: agent({ status: "done", since: 1, title: "old prompt" }) })]);
  await shown();
  await toggle("Chat");
  await say("one", agent({ status: "working", since: 20, title: "add a readme" }));
  await vi.waitFor(() => expect(chat()?.querySelector(".acyou p")?.textContent).toBe("add a readme"));
  expect(fixture.marks).toEqual(["one"]);
  await say("one", agent({ status: "failed", since: 21, title: "add a readme", error: "out of credit" }));
  await vi.waitFor(() => expect(chat()?.querySelector(".acnote")?.textContent).toBe("Failed: out of credit"));
  // Mini's Agent is not installed here: no hand-off is offered.
  expect(chat()?.textContent).not.toContain("Continue in Mini's Agent");
});

it("Continue in Mini's Agent hands over the conversation and leaves the session alone", async () => {
  fixture.apps = ["dev.mini.agent"];
  await start([shell("one", { agent: agent({ status: "done", since: 1 }) })]);
  await shown();
  await toggle("Chat");
  await say("one", agent({ status: "working", since: 30, title: "ship it" }));
  fixture.screen = "Shipped.";
  await say("one", agent({ status: "done", since: 31, title: "ship it" }));
  await vi.waitFor(() => expect(chat()?.querySelector(".acprose p")?.textContent).toBe("Shipped."));
  // The header names what the agent is working on.
  expect(chat()?.querySelector(".actitle")?.textContent).toBe("ship it");
  const link = must([...(chat()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Continue in Mini's Agent"), "the hand-off");
  await act(async () => { link.click(); });
  const sent = must(fixture.intents.mock.calls[0], "an intent")[0] as { intent: string; data: { prompt: string; attachments: { text: string }[] } };
  expect(sent.intent).toBe("ask.agent");
  expect(sent.data.prompt).toContain("Claude Code");
  expect(sent.data.prompt).toContain("/w/one");
  expect(sent.data.attachments[0]?.text).toBe("You: ship it\nClaude Code: Shipped.");
  expect(fixture.typed).toEqual([]);
});

it("Claude Code's reply is read back as a tool card and prose", async () => {
  await start([shell("one", { agent: agent({ status: "done", since: 1 }) })]);
  await shown();
  await toggle("Chat");
  // No title was reported: the header falls back to the agent's name.
  await vi.waitFor(() => expect(chat()?.querySelector(".actitle")?.textContent).toBe("Claude Code"));
  await say("one", agent({ status: "working", since: 40, tool: "Bash" }));
  fixture.screen = "⏺ Bash(npm test)\n  ⎿  42 passed\n\n⏺ Done, see `a.ts`";
  await say("one", agent({ status: "done", since: 41 }));
  await vi.waitFor(() => expect(chat()?.querySelector(".actools")).not.toBeNull());
  expect(chat()?.querySelector(".acthead")?.textContent).toBe("Used 1 tool");
  const rows = [...(chat()?.querySelectorAll(".actrow") ?? [])];
  expect(rows).toHaveLength(1);
  expect(rows[0]?.querySelector(".actool")?.textContent).toBe("Bash");
  expect(rows[0]?.querySelector(".actargs")?.textContent).toBe("npm test");
  expect(rows[0]?.querySelector(".actres")?.textContent).toBe("42 passed");
  const prose = must(chat()?.querySelector(".acprose p"), "the prose");
  expect(prose.textContent).toBe("Done, see a.ts");
  expect(prose.querySelector("code")?.textContent).toBe("a.ts");
});

it("another agent's reply is shown as the terminal printed it", async () => {
  const codex = (extra: Record<string, unknown>) => agent({ id: "codex", label: "Codex", ...extra });
  await start([shell("one", { agent: codex({ status: "done", since: 1 }) })]);
  await shown();
  await toggle("Chat");
  await say("one", codex({ status: "working", since: 50, tool: "shell" }));
  fixture.screen = "⏺ Bash(npm test)\n  ⎿  42 passed\nAll good.";
  await say("one", codex({ status: "done", since: 51 }));
  await vi.waitFor(() => expect(chat()?.querySelector("pre.acreply")?.textContent).toBe("⏺ Bash(npm test)\n  ⎿  42 passed\nAll good."));
  expect(chat()?.getAttribute("data-agent")).toBe("codex");
  expect(chat()?.querySelector(".acprose, .actools")).toBeNull();
  // Its steps stay: they are all this view knows about what it did.
  expect(chat()?.querySelector(".acsteps")?.textContent).toBe("Used shell");
});

it("Claude's edits become one card of files with the lines they gained and lost, and the rest of the reply stays readable", async () => {
  await start([shell("one", { agent: agent({ status: "done", since: 1 }) })]);
  await shown();
  await toggle("Chat");
  await write("tidy up");
  await submit();
  await say("one", agent({ status: "working", since: Date.now() - 5_000 }));
  const edits = ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts", "f.ts"].map((f, i) => `⏺ Update(src/${f})\n  ⎿  Updated src/${f} with ${i + 1} additions and 1 removal`).join("\n");
  fixture.screen = `${edits}\n⏺ Done. What changed:\n\n  - one thing\n  - see https://example.com/x.`;
  await say("one", agent({ status: "done", since: Date.now() }));
  await vi.waitFor(() => expect(chat()?.querySelector(".acthead")?.textContent).toBe("Edited 6 files"));
  // Four rows show, the rest wait behind one button.
  expect([...(chat()?.querySelectorAll(".actfile") ?? [])].map((el) => el.textContent)).toEqual(["a.ts", "b.ts", "c.ts", "d.ts"]);
  expect(chat()?.querySelector(".actrow .acdelta")?.textContent).toBe("+1 −1");
  expect(chat()?.querySelector(".actfoot")?.textContent).toBe("View changes+21 −6");
  await act(async () => { must(chat()?.querySelector<HTMLButtonElement>(".actmore"), "Show more").click(); });
  expect(chat()?.querySelectorAll(".actfile").length).toBe(6);
  // The paragraph and its list stay apart, and a link the agent printed opens through Mini.
  expect(chat()?.querySelector(".acprose p")?.textContent).toBe("Done. What changed:");
  expect(chat()?.querySelectorAll(".acprose li").length).toBe(2);
  await act(async () => { must(chat()?.querySelector<HTMLAnchorElement>(".acprose a"), "the link").click(); });
  expect((must(fixture.intents.mock.calls.at(-1), "an intent")[0] as { intent: string; data: { url?: string } }).intent).toBe("open.url");
  // Under the message: when it was sent, then send it again, edit it, copy it.
  expect(chat()?.querySelector(".acmeta")?.textContent).toBe("Just now");
  const metaButton = (label: string) => must([...(chat()?.querySelectorAll<HTMLButtonElement>(".acmeta button") ?? [])].find((b) => b.getAttribute("aria-label") === label), label);
  expect([...(chat()?.querySelectorAll(".acmeta button") ?? [])].map((b) => b.getAttribute("aria-label"))).toEqual(["Send this message again", "Edit and send as a new message", "Copy your message"]);
  // Edit puts the words back in the message box and sends nothing; send again types them into the terminal once more.
  await act(async () => { metaButton("Edit and send as a new message").click(); });
  expect(field().value).toBe("tidy up");
  expect(fixture.sent).toEqual([["one", "tidy up"]]);
  await act(async () => { metaButton("Send this message again").click(); });
  expect(fixture.sent).toEqual([["one", "tidy up"], ["one", "tidy up"]]);
});
