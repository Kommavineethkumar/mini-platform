// @vitest-environment happy-dom
// Copy as call from a line the Agent shows (frontier.html#copy-as-call: "paste a line into Mini ... a line someone sent you is
// shown, not run in the dark"; LABS-BUILT.md "Copy as call"). The Agent's "Open in the bar" sends `calls.open {line}`; the shell
// puts the line in ⌘K's bar as if pasted, only with the lab on, only from the Agent, only while its frame has the keyboard, only
// a `mini call` line and at most once a second. The palette names where the line came from, and its confirm step's own press is
// still the only thing that runs it. The real shell bridge and the real palette; the host is mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen, paletteSeed } from "../state/store";
import { emptyLayout } from "../state/layout";
import { labBar, labCopyCall } from "../state/labs";
import { api } from "../api/client";
import { markReady, registerFrame } from "./bridge";
import { wireCallAgent } from "./callAgent";
import { OPEN_GAP_MS, frameHasFocus, openCallLine, openedFrom, openedLine, resetCallOpen } from "./callOpen";
import { Palette } from "./Palette";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const AGENT = "dev.mini.agent";
const NOTES = "dev.mini.notes";
const SCHEMA = { type: "object", properties: { title: { type: "string" } }, required: ["title"] };
const HOST_ACTIONS = [{ id: "notes.create.v2", title: "Create note", sideEffect: "local", handler: "worker", appId: NOTES, appName: "Notes", input: SCHEMA }];

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => HOST_ACTIONS, coreSettings: async () => ({}), iconUrl: () => "", invoke: vi.fn(async () => ({ status: "ok" })) } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const LINE = `mini call notes.create.v2 '{"title":"Plan"}'`;
const focused = () => true;
const agentCtx = { itemId: "agent-1", appId: AGENT, win: {} as Window };
const TERMINAL = "dev.mini.terminal";
const termCtx = { itemId: "term-1", appId: TERMINAL, win: {} as Window };
const invoke = () => api.invoke as unknown as ReturnType<typeof vi.fn>;
const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [
    { id: NOTES, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: "Notes", views: [{ id: "main", title: "Notes" }], actions: [] } },
    { id: AGENT, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: "Agent", views: [{ id: "main", title: "Agent" }], actions: [] } },
    { id: TERMINAL, enabled: true, version: "1", scope: { kind: "personal" }, manifest: { name: "Terminal", views: [{ id: "main", title: "Terminal" }], actions: [] } },
  ] as never;
  layout.value = emptyLayout();
  labBar.value = false;
  labCopyCall.value = true;
  paletteOpen.value = false;
  paletteSeed.value = "";
  resetCallOpen();
});
afterEach(() => {
  labCopyCall.value = false;
  paletteOpen.value = false;
  paletteSeed.value = "";
  resetCallOpen();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("when the shell puts a line in the bar", () => {
  it("opens the bar with the line from the Agent's focused frame, and names the Agent", () => {
    expect(openCallLine(agentCtx, `  ${LINE}  `, { hasFocus: focused, now: 10_000 })).toBeNull();
    expect(paletteOpen.value).toBe(true);
    expect(paletteSeed.value).toBe(LINE);
    expect(openedFrom(LINE)).toBe("Agent");
    expect(openedFrom("mini call notes.list.v1")).toBeNull();
  });

  it("refuses with the lab off, from another app, without the keyboard, for other text, and twice in a second", () => {
    labCopyCall.value = false;
    expect(openCallLine(agentCtx, LINE, { hasFocus: focused, now: 10_000 })).toBe("off");
    labCopyCall.value = true;
    expect(openCallLine({ ...agentCtx, appId: NOTES }, LINE, { hasFocus: focused, now: 10_000 })).toBe("app");
    expect(openCallLine(agentCtx, LINE, { hasFocus: () => false, now: 10_000 })).toBe("focus");
    expect(openCallLine(agentCtx, "rm -rf ~", { hasFocus: focused, now: 10_000 })).toBe("not-a-line");
    expect(openCallLine(agentCtx, `mini call x '${"a".repeat(17_000)}'`, { hasFocus: focused, now: 10_000 })).toBe("not-a-line");
    expect(paletteOpen.value).toBe(false);
    expect(openCallLine(agentCtx, LINE, { hasFocus: focused, now: 10_000 })).toBeNull();
    paletteOpen.value = false;
    expect(openCallLine(agentCtx, LINE, { hasFocus: focused, now: 10_000 + OPEN_GAP_MS - 1 })).toBe("too-soon");
    expect(paletteOpen.value).toBe(false);
    expect(openCallLine(agentCtx, LINE, { hasFocus: focused, now: 10_000 + OPEN_GAP_MS })).toBeNull();
  });

  it("takes a line the person selected in the Terminal the same way, and still only with its frame focused", () => {
    expect(openCallLine(termCtx, LINE, { hasFocus: () => false, now: 10_000 })).toBe("focus");
    expect(openCallLine(termCtx, LINE, { hasFocus: focused, now: 10_000 })).toBeNull();
    expect(paletteSeed.value).toBe(LINE);
    expect(openedFrom(LINE)).toBe("Terminal");
  });

  it("forgets where the line came from once the bar closes", () => {
    openCallLine(agentCtx, LINE, { hasFocus: focused, now: 10_000 });
    expect(openedLine.value?.app).toBe(AGENT);
    paletteOpen.value = false;
    wireCallAgent();
    expect(openedLine.value).toBeNull();
  });

  it("knows a frame has the keyboard only when its iframe is the shell's focused element", () => {
    const iframe = document.createElement("iframe");
    iframe.dataset.item = "agent-1";
    const spy = vi.spyOn(document, "activeElement", "get").mockReturnValue(iframe);
    expect(frameHasFocus(agentCtx)).toBe(true);
    expect(frameHasFocus({ itemId: "notes-1", win: {} as Window })).toBe(false);
    spy.mockReturnValue(document.body);
    expect(frameHasFocus(agentCtx)).toBe(false);
  });
});

describe("through the bridge", () => {
  const say = (win: Window, data: Record<string, unknown>) =>
    window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" }));

  it("the Agent's calls.open opens the bar only while its frame has the keyboard", () => {
    wireCallAgent();
    const win = { postMessage: () => {} } as unknown as Window;
    const reg = registerFrame({ itemId: "agent-9", appId: AGENT, win, hostOrigin: "http://127.0.0.1:7410", handler: () => {} });
    markReady(reg.ctx);
    const iframe = document.createElement("iframe");
    iframe.dataset.item = "agent-9";
    const spy = vi.spyOn(document, "activeElement", "get").mockReturnValue(document.body);
    say(win, { type: "calls.open", line: LINE });
    expect(paletteOpen.value).toBe(false);
    spy.mockReturnValue(iframe);
    say(win, { type: "calls.open", line: 42 });
    expect(paletteOpen.value).toBe(false);
    say(win, { type: "calls.open", line: LINE });
    expect(paletteOpen.value).toBe(true);
    expect(paletteSeed.value).toBe(LINE);
    reg.unregister();
  });
});

describe("in the bar", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => render(null, root)); root.remove(); });
  const input = () => must(root.querySelector<HTMLInputElement>(".pal-head input"), ".pal-head input");

  it("says the line came from the Agent, fills the form and runs nothing until the confirm step's own press", async () => {
    openCallLine(agentCtx, LINE, { hasFocus: focused, now: 10_000 });
    act(() => render(h(Palette, {}), root)); await flush();
    expect(root.querySelector(".pal-item[aria-selected='true']")?.textContent ?? "").toContain("Run the pasted line: Create note");
    const note = must(root.querySelector(".pal-pasted"), ".pal-pasted").textContent ?? "";
    expect(note).toContain("From a line in the Agent.");
    expect(note).toContain("Mini asks before it runs");
    expect(must(root.querySelector<HTMLInputElement>("#pf_title"), "#pf_title").value).toBe("Plan");
    act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); await flush();
    expect(invoke()).not.toHaveBeenCalled();
    expect(root.querySelector(".pal-confirm")).not.toBeNull();
    // Once the person changes the line it is theirs: the note no longer names the Agent.
    act(() => { input().value = `mini call notes.create.v2 '{"title":"Other"}'`; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush();
    expect(must(root.querySelector(".pal-pasted"), ".pal-pasted").textContent).toContain("From a pasted line.");
    expect(invoke()).not.toHaveBeenCalled();
  });

  it("says a line from the Terminal came from the Terminal, and a placeholder is a field to fill in", async () => {
    openCallLine(termCtx, `mini call notes.create.v2 '{"title":"<title>"}'`, { hasFocus: focused, now: 10_000 });
    act(() => render(h(Palette, {}), root)); await flush();
    const note = must(root.querySelector(".pal-pasted"), ".pal-pasted").textContent ?? "";
    expect(note).toContain("From a line in the Terminal.");
    expect(note).toContain("Fill in: ");
    expect(must(root.querySelector<HTMLInputElement>("#pf_title"), "#pf_title").value).toBe("");
    act(() => { input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); await flush();
    expect(invoke()).not.toHaveBeenCalled();
  });
});
