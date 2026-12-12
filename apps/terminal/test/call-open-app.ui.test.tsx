// @vitest-environment happy-dom
// Copy as call from the Terminal's output (src/callOpen.ts, App.tsx): with the lab on, a selection that is one `mini call` line
// offers "Open in Mini's bar" in the toolbar and the right-click menu; a press posts the line to the shell as `calls.open`,
// with secrets as placeholders. With the lab off, or for any other selection, nothing is offered and nothing is sent.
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
  hooks: null as null | { onSelection(t: string): void; onContextMenu?(x: number, y: number): void },
  command: null as null | ((cmd: { name: string; args?: unknown }) => void),
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", settings: {}, view: { slot: "pane" }, visible: true,
    wsUrl: () => "ws://127.0.0.1:1",
    on: (ev: string, fn: (cmd: { name: string; args?: unknown }) => void) => { if (ev === "command") fixture.command = fn; return () => {}; },
    handle: (name: string, fn: Handler) => { fixture.handlers.set(name, fn); return () => { fixture.handlers.delete(name); }; },
    onActive: (notify: (value: boolean) => void) => { notify(fixture.looking); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: vi.fn(), list: async () => fixture.sessions.map((s) => ({ ...s })), kill: vi.fn(), keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }) },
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
    constructor(_host: unknown, o: { hooks: NonNullable<typeof fixture.hooks> }) { fixture.hooks = o.hooks; }
    bind(id: string) { this.id = id; fixture.panes.set(id, this); }
    callTypeNow(agent: boolean): PaneNow {
      this.agentSeen = agent;
      return { exists: true, accepting: true, fullscreen: false, running: false, agent, secret: false, typed: false, ...this.now };
    }
    term = { getSelection: () => "", cols: 80, rows: 24 };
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
    dispose() { fixture.panes.delete(this.id); }
  }
  return { ...m, LiveSession: Pane };
});
vi.mock("../src/ptylink", () => ({ PtyLink: class {} }));

const { App } = await import("../src/App");
const { setCopyCall } = await import("../src/callOpen");
const { mini } = await import("@mini/sdk");
const root = document.createElement("div");
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove();
  fixture.panes.clear();
  fixture.looking = true;
  setCopyCall(false);
  vi.mocked(mini.ui.toast).mockClear();
  vi.mocked(mini.ui.toastError).mockClear();
  fixture.sessions = [{ id: "one", customName: "First terminal", status: "running", shell: "/bin/zsh" }];
});

async function start() {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
  const pane = fixture.panes.get("one");
  if (!pane) throw new Error("no pane");
  return pane;
}

const LINE = `mini call notes.create.v1 '{"title":"Plan"}'`;
const BUTTON = "Open the selected mini call line in Mini's bar. Nothing runs until you confirm there.";

const parent = { postMessage: vi.fn() };
Object.defineProperty(window, "parent", { value: parent, configurable: true });
const button = () => root.querySelector(`[aria-label="${BUTTON}"]`) as HTMLButtonElement | null;
async function select(text: string) { await act(async () => { fixture.hooks?.onSelection(text); }); }
async function lab(on: boolean) { await act(async () => { fixture.command?.({ name: "labs.copycall", args: { on } }); }); }

it("offers nothing with the lab off, and nothing for a selection that is not one plain call line", async () => {
  parent.postMessage.mockClear();
  await start();
  await select(`$ ${LINE}`);
  expect(button()).toBeNull();
  await lab(true);
  expect(button()).not.toBeNull();
  for (const text of [`${LINE}; rm -rf ~`, `${LINE}\n${LINE}`, "git status", ""]) {
    await select(text);
    expect(button(), text).toBeNull();
  }
  await select(LINE);
  await lab(false);
  expect(button()).toBeNull();
  expect(parent.postMessage).not.toHaveBeenCalled();
});

it("posts the selected line to the shell on the press, and says nothing more", async () => {
  parent.postMessage.mockClear();
  await start();
  await lab(true);
  await select(`vinny@mac ~ % ${LINE}`);
  await act(async () => { button()?.click(); });
  expect(parent.postMessage).toHaveBeenCalledExactlyOnceWith({ mini: 1, type: "calls.open", line: LINE }, "*");
  expect(mini.ui.toast).not.toHaveBeenCalled();
  expect(mini.ui.toastError).not.toHaveBeenCalled();
});

it("sends a secret as a placeholder and says so", async () => {
  parent.postMessage.mockClear();
  await start();
  await lab(true);
  await select(`mini call mail.send.v1 '{"to":"a@b.c","token":"s3cr3t"}'`);
  await act(async () => { button()?.click(); });
  expect(parent.postMessage).toHaveBeenCalledExactlyOnceWith({ mini: 1, type: "calls.open", line: `mini call mail.send.v1 '{"to":"a@b.c","token":"<token>"}'` }, "*");
  expect(JSON.stringify(parent.postMessage.mock.calls)).not.toContain("s3cr3t");
  expect(mini.ui.toast).toHaveBeenCalledExactlyOnceWith("One value looked like a secret, so Mini left it out of the line. Fill it in in the bar.");
});

it("offers the same in the right-click menu", async () => {
  parent.postMessage.mockClear();
  await start();
  await lab(true);
  await select(LINE);
  await act(async () => { fixture.hooks?.onContextMenu?.(10, 10); });
  const item = [...document.querySelectorAll("[role=menuitem], button")].find((el) => el.textContent?.includes("Open in Mini's bar")) as HTMLElement | undefined;
  expect(item).toBeTruthy();
  await act(async () => { item?.click(); });
  expect(parent.postMessage).toHaveBeenCalledExactlyOnceWith({ mini: 1, type: "calls.open", line: LINE }, "*");
});
