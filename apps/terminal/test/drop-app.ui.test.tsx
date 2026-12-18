// @vitest-environment happy-dom
// Drop files to paste paths, the app's part (App.tsx `dropInto`): the pane dropped on takes the keyboard, the paths are quoted
// for that session's shell (from the host's session list) and go in through the pane's normal `pasteText`, and the person is
// told in one short line what was pasted or why nothing was.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { LiveHooks } from "../src/live";
import type { Dropped } from "../src/drop";

const fixture = vi.hoisted(() => ({
  panes: new Map<string, { hooks: LiveHooks; pane: { pasteText: ReturnType<typeof vi.fn>; focus: ReturnType<typeof vi.fn>; accepting: boolean; ended: boolean } }>(),
  sessions: [
    { id: "one", customName: "First terminal", status: "running", shell: "/bin/zsh" },
    { id: "two", customName: "Second terminal", status: "running", shell: "C:\\Windows\\System32\\cmd.exe" },
  ],
  toast: vi.fn<(message: string) => void>(),
  pasted: true,
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", settings: { labsTermDrop: true }, view: { slot: "pane" }, visible: true,
    wsUrl: () => "ws://127.0.0.1:1",
    on: () => () => {}, handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: vi.fn(), list: async () => [...fixture.sessions], kill: vi.fn() },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: fixture.toast, toastError: vi.fn() },
    updateSettings: vi.fn(async () => {}),
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = "";
    accepting = true;
    ended = false;
    pasteText = vi.fn(async (_text: string) => fixture.pasted);
    focus = vi.fn();
    constructor(_: HTMLElement, private o: { hooks: LiveHooks }) {}
    bind(id: string) { this.id = id; fixture.panes.set(id, { hooks: this.o.hooks, pane: this }); }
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
const root = document.createElement("div");
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove();
  fixture.panes.clear();
  fixture.toast.mockClear();
  fixture.pasted = true;
});

async function start() {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
  return pane("one");
}
function pane(id: string) {
  const p = fixture.panes.get(id);
  if (!p) throw new Error(`no pane ${id}`);
  return p;
}
function drop(hooks: LiveHooks, d: Dropped, id: string) {
  if (!hooks.onDropped) throw new Error("no drop hook");
  hooks.onDropped(d, id);
}
const tabNamed = (name: string) => {
  const t = [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((x) => x.textContent?.includes(name));
  if (!t) throw new Error(`no tab ${name}`);
  return t;
};
const selectedTab = () => root.querySelector('[role="tab"][aria-selected="true"]')?.textContent ?? "";

it("pastes the quoted paths into the pane dropped on, without Enter, and says so", async () => {
  const one = await start();
  await act(async () => { drop(one.hooks, { paths: ["/Users/sam/Docs/release notes.txt"], skipped: 0, text: null }, "one"); });
  expect(one.pane.pasteText).toHaveBeenCalledExactlyOnceWith("'/Users/sam/Docs/release notes.txt'");
  expect(one.pane.focus).toHaveBeenCalled();
  expect(fixture.toast).toHaveBeenCalledWith("Path pasted, quoted for the shell");
});

it("quotes for the shell of the session dropped on, and that pane takes the keyboard", async () => {
  const one = await start();
  // Show the second session's tab first, so its pane exists, then go back to the first.
  await act(() => { tabNamed("Second terminal").click(); });
  await vi.waitFor(() => expect(fixture.panes.has("two")).toBe(true));
  await act(() => { tabNamed("First terminal").click(); });
  expect(selectedTab()).toContain("First terminal");
  const two = pane("two");
  await act(async () => { drop(one.hooks, { paths: ["C:/Users/sam/my notes.txt", "C:/x.txt"], skipped: 1, text: null }, "two"); });
  expect(selectedTab()).toContain("Second terminal");
  expect(two.pane.pasteText).toHaveBeenCalledExactlyOnceWith('"C:\\Users\\sam\\my notes.txt" C:\\x.txt');
  expect(one.pane.pasteText).not.toHaveBeenCalled();
  expect(fixture.toast).toHaveBeenCalledWith("2 paths pasted, quoted for the shell · 1 item had no file path here and was left out");
});

it.each(["stay", "switch", "round trip"])("only returns keyboard focus for a finished drop in its original pane visit (%s)", async (path) => {
  const one = await start();
  await act(() => { tabNamed("Second terminal").click(); });
  await vi.waitFor(() => expect(fixture.panes.has("two")).toBe(true));
  await act(() => { tabNamed("First terminal").click(); });
  let finish!: (pasted: boolean) => void;
  const pending = new Promise<boolean>((resolve) => { finish = resolve; });
  one.pane.pasteText.mockReturnValueOnce(pending);
  await act(() => { drop(one.hooks, { paths: ["/fixture/notes about tea.txt"], skipped: 0, text: null }, "one"); });
  expect(one.pane.pasteText).toHaveBeenCalledExactlyOnceWith("'/fixture/notes about tea.txt'");

  if (path !== "stay") await act(() => { tabNamed("Second terminal").click(); });
  if (path === "round trip") await act(() => { tabNamed("First terminal").click(); });
  const expectedTab = path === "switch" ? "Second terminal" : "First terminal";
  expect(selectedTab()).toContain(expectedTab);
  expect(fixture.panes.get("one")).toBe(one);
  one.pane.focus.mockClear();
  await act(async () => { finish(true); await pending; });
  expect(one.pane.focus).toHaveBeenCalledTimes(path === "stay" ? 1 : 0);
  expect(selectedTab()).toContain(expectedTab);
  expect(pane("two").pane.pasteText).not.toHaveBeenCalled();
  expect(fixture.toast).toHaveBeenCalledWith("Path pasted, quoted for the shell");
});

it("pastes nothing for a drop with no file path, and says why", async () => {
  const one = await start();
  await act(async () => { drop(one.hooks, { paths: [], skipped: 1, text: null }, "one"); });
  expect(one.pane.pasteText).not.toHaveBeenCalled();
  expect(fixture.toast).toHaveBeenCalledWith("Nothing pasted: that has no file path on this computer");
});

it("passes dropped text through the normal paste and says nothing more", async () => {
  const one = await start();
  await act(async () => { drop(one.hooks, { paths: [], skipped: 0, text: "make test" }, "one"); });
  expect(one.pane.pasteText).toHaveBeenCalledExactlyOnceWith("make test");
  expect(fixture.toast).not.toHaveBeenCalled();
});

it("says nothing was pasted when the shell has ended, and stays quiet when a paste is declined", async () => {
  const one = await start();
  one.pane.accepting = false; one.pane.ended = true;
  await act(async () => { drop(one.hooks, { paths: ["/tmp/a"], skipped: 0, text: null }, "one"); });
  expect(one.pane.pasteText).not.toHaveBeenCalled();
  expect(fixture.toast).toHaveBeenCalledWith("This shell has ended: nothing was pasted");
  fixture.toast.mockClear();
  one.pane.accepting = true; one.pane.ended = false;
  fixture.pasted = false;
  await act(async () => { drop(one.hooks, { paths: [], skipped: 0, text: "a\nb" }, "one"); });
  expect(one.pane.pasteText).toHaveBeenCalledOnce();
  expect(fixture.toast).not.toHaveBeenCalled();
});
