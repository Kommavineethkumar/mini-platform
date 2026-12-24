// @vitest-environment happy-dom
// The two things a Browser tab, an Agent chat and a Terminal session share (frame/sidebar/tabActions.ts, D102).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { columns, type ViewItem } from "../../state/layout";
import { sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, toasts, winW } from "../../state/store";
import { markReady, registerFrame } from "../bridge";
import { askAgentAbout, askSource, askWords, canOpenBeside, MAX_CONTEXT, newest, openRowBeside, sharedKind } from "./tabActions";

const BROWSER = "dev.mini.browser", AGENT = "dev.mini.agent", TERMINAL = "dev.mini.terminal";
const app = (id: string, name: string, views = ["main"]) => ({ id, enabled: true, scope: { kind: "user" }, manifest: { name, capabilities: [], views: views.map((v) => ({ id: v, title: name, slots: ["pane", "dock"] })) } }) as never;
const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const page: SbEntry = { appId: BROWSER, id: "t1", kind: "tab", title: "Plan", url: "https://a.example/plan", ownerInstance: "b" };
const chat: SbEntry = { appId: AGENT, id: "c1", kind: "chat", title: "Fix the build" };
const shell: SbEntry = { appId: TERMINAL, id: "s1", kind: "session", title: "zsh" };
const shown = () => columns(layout.value).slice(0, layout.value.mode);
let offs: (() => void)[] = [];

/** A Terminal frame that answers `terminal.output.v1` with `text`, and `sidebar.activate`. */
function terminalFrame(id: string, text: string) {
  const asked: { name: string; args: unknown }[] = [];
  const win = { postMessage: (m: { type: string; name: string; args: unknown; id: string }) => {
    if (m.type !== "command") return;
    asked.push({ name: m.name, args: m.args });
    const output = m.name === "terminal.output.v1" ? { text } : { shown: true };
    queueMicrotask(() => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, type: "commandResult", re: m.id, output }, source: win as never, origin: "null" })));
  } } as unknown as Window;
  const r = registerFrame({ itemId: id, appId: TERMINAL, win, hostOrigin: "http://127.0.0.1:7410", handler: vi.fn() });
  markReady(r.ctx);
  offs.push(r.unregister);
  return asked;
}

beforeEach(() => {
  winW.value = 1600;
  toasts.value = [];
  apps.value = [app(BROWSER, "Browser"), app(AGENT, "Agent", ["main", "panel"]), app(TERMINAL, "Terminal")];
  sidebarEntries.value = [page, chat, shell];
  layout.value = { mode: 1, items: [v("b", BROWSER)] };
  focusedId.value = "b";
});
afterEach(() => {
  offs.forEach((f) => { f(); }); offs = [];
  sidebarEntries.value = []; apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null;
  vi.restoreAllMocks();
});

describe("which rows share them", () => {
  it("names a page, a chat and a session, and nothing else", () => {
    expect([page, chat, shell].map(sharedKind)).toEqual(["page", "chat", "session"]);
    expect(sharedKind({ ...chat, kind: "run" })).toBeNull();
    expect(sharedKind({ ...page, redacted: true })).toBeNull();
    // A session the Terminal did not publish cannot be shown by id.
    expect(sharedKind({ ...shell, id: "pty:9" })).toBeNull();
  });

  it("never hands a private row to the Agent, nor one that changed since the menu opened", () => {
    expect(askSource(page)).not.toBeNull();
    expect(askSource({ ...page, private: true })).toBeNull();
    sidebarEntries.value = [{ ...page, private: true }, chat, shell];
    expect(askSource(page)).toBeNull();
    sidebarEntries.value = [{ ...page, url: "https://other.example/" }];
    expect(askSource(page)).toBeNull();
    expect(askSource(shell)).toBeNull();
  });
});

describe("Open beside", () => {
  it("opens a chat and a session in panes of their own beside what is in front", () => {
    expect(openRowBeside(chat)).toBe(true);
    expect(shown().map((i) => i.appId)).toEqual([BROWSER, AGENT]);
    expect(shown()[1]?.params).toEqual({ conversationId: "c1" });
    expect(openRowBeside(shell)).toBe(true);
    expect(shown().find((i) => i.appId === TERMINAL)?.params).toEqual({ sessionId: "s1" });
  });

  it("moves a page to its new pane with the Browser's own move", () => {
    expect(openRowBeside(page)).toBe(true);
    expect(shown().map((i) => i.appId)).toEqual([BROWSER, BROWSER]);
    expect(shown()[1]?.params).toEqual({ tabId: "t1", adoptFrom: "b", moveTab: true });
  });

  it("is not offered for the row in front, with an empty screen, or where only one pane fits", () => {
    expect(canOpenBeside({ ...page, state: { active: true } })).toBe(false);
    expect(canOpenBeside(page)).toBe(true);
    winW.value = 500;
    expect(canOpenBeside(page)).toBe(false);
    winW.value = 1600;
    layout.value = { mode: 1, items: [] };
    expect(canOpenBeside(chat)).toBe(false);
  });
});

describe("Ask the Agent beside it", () => {
  it("attaches a session's latest output, unsent, beside the session", async () => {
    layout.value = { mode: 1, items: [v("t", TERMINAL)] };
    focusedId.value = "t";
    const asked = terminalFrame("t", "$ make\nerror: no rule\n");
    expect(await askAgentAbout(shell)).toBe(true);
    expect(asked.map((a) => a.name)).toEqual(["sidebar.activate", "terminal.output.v1"]);
    expect(asked[1]?.args).toEqual({ sessionId: "s1", lines: 200 });
    expect(shown().map((i) => i.appId)).toEqual([TERMINAL, AGENT]);
    expect(shown()[1]?.viewId).toBe("panel");
    expect(shown()[1]?.params).toEqual({ attachments: [{ kind: "terminal", title: "zsh", text: "$ make\nerror: no rule" }], source: "pair" });
  });

  it("opens nothing for a session with no output", async () => {
    layout.value = { mode: 1, items: [v("t", TERMINAL)] };
    focusedId.value = "t";
    terminalFrame("t", "  \n");
    expect(await askAgentAbout(shell)).toBe(false);
    expect(shown().map((i) => i.appId)).toEqual([TERMINAL]);
    expect(toasts.value.at(-1)?.text).toContain("no output yet");
  });

  it("asks about a chat in a new one, with the chat attached", async () => {
    const invoke = vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: { markdown: "# Fix the build\n\nIt fails." }, invocation: "i1" } as never);
    expect(askWords(chat)).toBe("Ask about it in a new chat");
    expect(await askAgentAbout(chat)).toBe(true);
    expect(invoke).toHaveBeenCalledWith({ action: "agent.chat.export.v1", input: { conversationId: "c1", steps: false } });
    expect(shown()[1]?.params).toEqual({ attachments: [{ kind: "text", title: "Fix the build", text: "# Fix the build\n\nIt fails." }], source: "pair" });
  });

  it("attaches nothing when the chat went private or away while it was read, or could not be read", async () => {
    vi.spyOn(api, "invoke").mockImplementation(async () => { sidebarEntries.value = []; return { status: "ok", output: { markdown: "secret" }, invocation: "i1" } as never; });
    expect(await askAgentAbout(chat)).toBe(false);
    expect(shown()).toHaveLength(1);
    sidebarEntries.value = [chat];
    vi.spyOn(api, "invoke").mockRejectedValue(new Error("no"));
    expect(await askAgentAbout(chat)).toBe(false);
    expect(shown()).toHaveLength(1);
  });

  it("keeps the newest part of a long text, from the start of a line", () => {
    const text = Array.from({ length: 9000 }, (_, i) => `line ${i}`).join("\n");
    const cut = newest(text);
    expect(cut.length).toBeLessThan(MAX_CONTEXT + 40);
    expect(cut).toMatch(/^\(The start is left out\.\)\nline \d+\n/);
    expect(cut.endsWith("line 8999")).toBe(true);
    expect(newest("short\n")).toBe("short");
  });
});
