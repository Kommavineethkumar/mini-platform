// @vitest-environment happy-dom
// Command history fed by shell integration (App.tsx wiring): the host's `pty.command` event adds the line the shell ran,
// a line the shell's history left out (`command: null`) and a line typed with a leading space are never kept, keystrokes
// at a reporting shell's prompt are not counted twice, and a picked line is put back at the prompt to run again.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { LiveHooks } from "../src/live";

const fixture = vi.hoisted(() => ({
  panes: new Map<string, LiveHooks>(),
  on: new Map<string, (payload: Record<string, unknown>) => void>(),
  insert: vi.fn(),
  kvSet: vi.fn(async (_key: string, _value: unknown) => {}),
  settings: {} as Record<string, unknown>,
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", get settings() { return fixture.settings; }, view: { slot: "pane" }, visible: true,
    wsUrl: () => "ws://127.0.0.1:1",
    on: (event: string, cb: (payload: Record<string, unknown>) => void) => { fixture.on.set(event, cb); return () => { fixture.on.delete(event); }; },
    handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: vi.fn(), kill: vi.fn(), list: async () => [{ id: "one", customName: "First terminal", status: "running" }],
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }) },
    kv: { get: async () => undefined, set: fixture.kvSet, delete: async () => {} },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: vi.fn(), toastError: vi.fn() },
    updateSettings: vi.fn(async () => {}),
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = "";
    constructor(_: HTMLElement, private o: { hooks: LiveHooks }) {}
    bind(id: string) { this.id = id; fixture.panes.set(id, this.o.hooks); }
    term = { getSelection: () => "", cols: 80, rows: 24 };
    fullText() { return ""; }
    insert(text: string) { fixture.insert(this.id, text); }
    type() {}
    preloadFind() {}
    find() { return Promise.resolve(false); }
    clearFind() {}
    place() {}
    show() {}
    hide() {}
    focus() {}
    safeFit() {}
    scheduleFit() {}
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
  fixture.insert.mockClear();
  fixture.kvSet.mockClear();
  fixture.settings = {};
});

const openHistory = async () => {
  act(() => root.querySelector<HTMLButtonElement>('button[aria-label="More"]')?.click());
  const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el => el.textContent?.trim().startsWith("Command history…"));
  if (!row) throw new Error("Missing Command history in More");
  await act(() => row.click());
};
const rows = () => [...root.querySelectorAll<HTMLElement>('[aria-label="Command history"] [role="option"]')].map(el => el.textContent);

it("keeps what the shell reports, leaves out what it keeps out, and puts a picked line back at the prompt", async () => {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
  const hooks = fixture.panes.get("one");
  const command = fixture.on.get("pty.command");
  if (!hooks || !command) throw new Error("The view does not listen for pty.command");

  await act(() => {
    hooks.onCommand?.("cargo te", "one", true); // before the shell reported anything: from the keystrokes
    command({ id: "one", command: "cargo test --all", exitCode: 1, cwd: "/w" });
    command({ id: "one", command: null, exitCode: 0, cwd: "/w" });
    command({ id: "elsewhere", command: "not this view's", exitCode: 0, cwd: "/w" });
    hooks.onCommand?.("git sta", "one", true); // completed with Tab: the shell's report is the line
    command({ id: "one", command: "git status", exitCode: 0, cwd: "/w" });
    hooks.onCommand?.(" export SECRET_THING=1", "one", false);
    hooks.onCommand?.("uptime", "one", false); // typed inside a program the shell runs (ssh)
  });
  await openHistory();
  await vi.waitFor(() => expect(rows().length).toBeGreaterThan(0));
  expect(rows()).toEqual(["uptime", "git status", "cargo test --all", "cargo te"]);

  const second = root.querySelectorAll<HTMLElement>('[aria-label="Command history"] [role="option"]')[1];
  if (!second) throw new Error("Missing the second history row");
  await act(() => second.click());
  expect(fixture.insert).toHaveBeenCalledExactlyOnceWith("one", "git status");
});

it("keeps the reported history in this workspace's storage when the person turned that on", async () => {
  fixture.settings = { persistHistory: true };
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
  await act(() => fixture.on.get("pty.command")?.({ id: "one", command: "make build", exitCode: 0, cwd: "/w" }));
  await vi.waitFor(() => expect(fixture.kvSet).toHaveBeenCalledWith("history/v1", ["make build"]), { timeout: 3000 });
});
