// @vitest-environment happy-dom
// Closing by mistake: a tab with a command that still runs asks first, a closed tab can come back from the page the last one leaves, and
// a shell that ended by itself says so, with a way on. Closing the other tabs, a new one from the empty room beside them, and where a dragged one goes.
import { act } from "preact/test-utils";
import { render } from "preact";
import { afterEach, expect, it, vi } from "vitest";

interface Listed { id: string; status: string; cwd?: string; commandRunning?: boolean; foreground?: unknown; exitCode?: number }
interface Hooks { onExit(code: number | null, id: string): void; onCommandStart?(id: string): void }
const h = vi.hoisted(() => ({ sessions: [] as unknown[], hooks: [] as unknown[], panes: new Map<string, { ended: boolean }>(), side: new Map<string, (a: { id: string }) => Promise<unknown>>(), kill: vi.fn(), spawn: vi.fn() }));
const list = () => h.sessions as Listed[];

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", settings: {}, view: { slot: "pane" }, visible: true, wsUrl: () => "ws://127.0.0.1:1",
    on: () => () => {}, handle: () => () => {}, onActive: (notify: (v: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: h.spawn, list: async () => [...h.sessions], kill: h.kill },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    sidebar: { set: async () => {}, on: (name: string, fn: (a: { id: string }) => Promise<unknown>) => { h.side.set(name, fn); return () => {}; } },
    actions: { list: async () => [] }, activities: { trigger: async () => {} }, ui: { setTitle: () => {}, toast: vi.fn(), toastError: vi.fn() }, updateSettings: vi.fn(async () => {}),
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = ""; accepting = true; ended = false; resumeAt: number | null = null; focus = vi.fn();
    term = { getSelection: () => "", cols: 80, rows: 24 };
    constructor(_el: unknown, o: { hooks: Hooks }) { h.hooks.push(o.hooks); }
    bind(id: string) { this.id = id; h.panes.set(id, this); }
    fullText() { return ""; } insert() {} type() {} preloadFind() {} find() { return Promise.resolve(false); } clearFind() {}
    place() {} show() {} hide() {} safeFit() {} scheduleFit() {} apply() {} dispose() {}
  }
  return { ...m, LiveSession: Pane };
});
vi.mock("../src/ptylink", () => ({ PtyLink: class {} }));

const { App } = await import("../src/App");
const root = document.createElement("div");
const tabs = () => [...root.querySelectorAll('[role="tablist"] [role="tab"]')];
const find = (label: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label);
const press = async (label: string) => { const b = find(label); if (!b) throw new Error(`no "${label}"`); await act(async () => { b.click(); }); };
const dialog = () => document.querySelector('[role="dialog"]');
const open = async (sessions: Listed[]) => {
  h.sessions = sessions;
  h.kill.mockImplementation(async (id: string) => { h.sessions = list().filter((s) => s.id !== id); });
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(tabs()).toHaveLength(sessions.length));
};
const closeTab = () => press(root.querySelector(".tclose")?.getAttribute("aria-label") ?? "Close");
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); h.hooks = []; h.panes.clear(); h.kill.mockReset(); h.spawn.mockReset(); });

it("asks before it stops a command that still runs", async () => {
  await open([{ id: "a", status: "running", cwd: "/w/site", commandRunning: true, foreground: { name: "npm" } }]);
  await closeTab();
  expect(dialog()?.textContent).toContain("Stop “npm” and close this tab?");
  expect(h.kill).not.toHaveBeenCalled();
  await press("Keep it open");
  expect(dialog()).toBeNull();
  expect(tabs()).toHaveLength(1);
  await closeTab();
  await press("Stop and close");
  await vi.waitFor(() => expect(tabs()).toHaveLength(0));
  expect(h.kill).toHaveBeenCalledExactlyOnceWith("a");
});

it("closes a tab at its prompt at once, and offers it back on the page that is left", async () => {
  await open([{ id: "a", status: "running", cwd: "/w/site" }]);
  await closeTab();
  expect(dialog()).toBeNull();
  await vi.waitFor(() => expect(tabs()).toHaveLength(0));
  await vi.waitFor(() => expect(find("Reopen closed tab")).toBeTruthy());
});

it("asks for the sidebar's × too, and says that nothing was closed", async () => {
  await open([{ id: "a", status: "running", cwd: "/w/site", commandRunning: true }, { id: "b", status: "running", cwd: "/w/b" }]);
  let said: unknown;
  await act(async () => { said = await h.side.get("close")?.({ id: "a" }); });
  expect(said).toEqual({ closed: false });
  expect(dialog()?.textContent).toContain("Stop the command and close this tab?");
  await press("Keep it open");
  await act(async () => { said = await h.side.get("close")?.({ id: "b" }); });
  expect(said).toEqual({ closed: true });
});

it("says that a shell is over, stops its clock, and starts again in its place", async () => {
  await open([{ id: "a", status: "running", cwd: "/w/site" }]);
  const hooks = h.hooks[0] as Hooks;
  await act(async () => { hooks.onCommandStart?.("a"); });
  expect(root.textContent).toContain("Running");
  const pane = h.panes.get("a");
  if (pane) pane.ended = true;
  h.sessions = [{ id: "a", status: "exited", cwd: "/w/site", exitCode: 0 }];
  // The screen's text is read a moment late, so `exit` itself can start after the shell is over.
  await act(async () => { hooks.onExit(0, "a"); hooks.onCommandStart?.("a"); });
  await vi.waitFor(() => expect(root.textContent).toContain("This session has ended."));
  expect(root.textContent).not.toContain("Running");
  h.kill.mockRejectedValue(new Error("gone"));
  h.spawn.mockImplementation(async () => { h.sessions = [{ id: "new", status: "running", cwd: "/w/site" }]; return { id: "new" }; });
  await press("Start again here");
  await vi.waitFor(() => expect(h.spawn).toHaveBeenCalledWith(expect.objectContaining({ cwd: "/w/site" })));
  await vi.waitFor(() => expect(root.textContent).not.toContain("This session has ended."));
  expect(tabs()).toHaveLength(1);
  // Nothing is asked for a shell that is over.
  expect(dialog()).toBeNull();
});

const tabMenu = async (i: number, words: string) => {
  await act(async () => { tabs()[i]?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent?.startsWith(words))?.click(); });
};

it("closes the other tabs at once, and keeps one where a command runs", async () => {
  const { mini } = await import("@mini/sdk");
  await open([{ id: "a", status: "running", cwd: "/w/a" }, { id: "b", status: "running", cwd: "/w/b", commandRunning: true, foreground: { name: "npm" } }, { id: "c", status: "running", cwd: "/w/c" }]);
  await tabMenu(2, "Close other tabs");
  await vi.waitFor(() => expect(tabs()).toHaveLength(2));
  expect(h.kill.mock.calls).toEqual([["a"]]);
  expect(dialog()).toBeNull();
  await vi.waitFor(() => expect(mini.ui.toast).toHaveBeenLastCalledWith(expect.stringMatching(/^A command is running in .+, so it stays open$/)));
  expect(tabs()[1]?.getAttribute("aria-selected")).toBe("true");
});

it("opens a tab on a double press beside the tabs", async () => {
  await open([{ id: "a", status: "running", cwd: "/w/a" }]);
  h.spawn.mockResolvedValue({ id: "n" });
  await act(async () => { root.querySelector(".tab-room")?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
  await vi.waitFor(() => expect(h.spawn).toHaveBeenCalledOnce());
});

it("a line says where a dragged tab goes, and nothing else dropped there gets one", async () => {
  await open(["a", "b", "c"].map((id) => ({ id, status: "running", cwd: `/w/${id}` })));
  const cells = () => [...root.querySelectorAll<HTMLElement>(".tab-cell")], marks = () => cells().map((x) => x.dataset.drop ?? "");
  // Preact listens under the name it was given where the page has no such event (happy-dom has none for dragging).
  const fire = (el: Element | null | undefined, name: string) => act(async () => { const type = el && `on${name.toLowerCase()}` in el ? name.toLowerCase() : name; el?.dispatchEvent(new Event(type, { bubbles: true, cancelable: true })); });
  await fire(cells()[2], "DragOver"); expect(marks()).toEqual(["", "", ""]); // a file, say
  await fire(tabs()[1], "DragStart");
  await fire(cells()[2], "DragOver"); expect(marks()).toEqual(["", "", "after"]);
  await fire(cells()[0], "DragOver"); expect(marks()).toEqual(["before", "", ""]);
  await fire(cells()[1], "DragOver"); expect(marks()).toEqual(["", "", ""]);
  await fire(tabs()[1], "DragEnd");
  await fire(cells()[0], "DragOver"); expect(marks()).toEqual(["", "", ""]);
  const name = tabs()[1]?.textContent;
  await fire(tabs()[1], "DragStart"); await fire(cells()[0], "DragOver"); await fire(cells()[0], "Drop");
  expect([tabs()[0]?.textContent, marks()]).toEqual([name, ["", "", ""]]);
});
