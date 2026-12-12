// @vitest-environment happy-dom
// Shells a detached terminal host kept through a quit (Keep terminals, I46): after Mini starts again the host lists them and
// this view puts each back in the place the saved layout gave it and attaches to it. A pane whose shell is not listed any more
// says "Session ended" and nothing attaches to it.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const fixture = vi.hoisted(() => ({
  bound: [] as string[],
  sessions: [] as Record<string, unknown>[],
  layout: undefined as unknown,
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", settings: {}, view: { slot: "pane" }, visible: true,
    wsUrl: () => "ws://127.0.0.1:1",
    on: () => () => {},
    handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: vi.fn(), list: async () => fixture.sessions.map((s) => ({ ...s })), kill: vi.fn(), keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }) },
    kv: { get: async (key: string) => (key === "layout/v1" ? fixture.layout : undefined), set: async () => {}, delete: async () => {} },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: vi.fn(), toastError: vi.fn() },
    updateSettings: vi.fn(async () => {}),
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    ended = false;
    accepting = true;
    term = { getSelection: () => "", cols: 80, rows: 24 };
    bind(id: string) { fixture.bound.push(id); }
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
    focus() {}
    dispose() {}
  }
  return { ...m, LiveSession: Pane };
});
vi.mock("../src/ptylink", () => ({ PtyLink: class {} }));

const { App } = await import("../src/App");
const root = document.createElement("div");
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove();
  fixture.bound = [];
});

const running = (id: string) => ({ id, customName: `Kept ${id}`, status: "running", shell: "/bin/zsh" });
const split = { kind: "split", dir: "row", ratio: 0.5, a: { kind: "pane", id: "kept" }, b: { kind: "pane", id: "lost" } };

it("puts a kept shell back in its saved place and attaches to it; a shell the host no longer lists says it ended", async () => {
  fixture.layout = { tabs: [{ key: "t1", name: "", layout: split, focus: "kept" }], active: "t1", schemes: {}, places: {} };
  fixture.sessions = [running("kept")];
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.bound).toContain("kept"));
  expect(fixture.bound).not.toContain("lost");
  expect(root.querySelectorAll('[role="tab"]').length).toBe(1);
  expect(root.textContent).toContain("Session ended");
});
