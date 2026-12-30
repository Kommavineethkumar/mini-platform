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
  /** So many times the storage does not answer when the arrangement is asked for. */
  unread: 0,
  wrote: [] as unknown[],
  settings: {} as Record<string, unknown>,
  spawn: vi.fn(async (_: unknown) => { fixture.sessions = [{ id: "new", status: "running", shell: "/bin/zsh" }]; return { id: "new" }; }),
  pasted: [] as string[],
  /** What tells the view that it is on screen (again), when it reads the host's list. */
  look: undefined as ((on: boolean) => void) | undefined,
  /** Panes whose link to the shell is down. */
  away: new Set<string>(),
  kill: vi.fn(async (_id: string) => {}),
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", settings: fixture.settings, view: { slot: "pane" }, visible: true,
    wsUrl: () => "ws://127.0.0.1:1",
    on: () => () => {},
    handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { fixture.look = notify; notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), spawn: fixture.spawn, list: async () => fixture.sessions.map((s) => ({ ...s })), kill: fixture.kill, keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }) },
    kv: { get: async (key: string) => { if (key !== "layout/v1") return undefined; if (fixture.unread-- > 0) throw new Error("storage is busy"); return fixture.layout; }, set: async (key: string, value: unknown) => { if (key === "layout/v1") fixture.wrote.push(value); }, delete: async () => {} },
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
    id = "";
    bind(id: string) { this.id = id; fixture.bound.push(id); }
    get away() { return fixture.away.has(this.id); }
    overWhileAway() { this.ended = true; }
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
    typedNow = "";
    seamPaste(text: string) { fixture.pasted.push(text); return true; }
    marks = { promptLine: 0 };
    callTypeNow() { return { exists: true, accepting: true, fullscreen: false, running: false, secret: false }; }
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
  fixture.unread = 0;
  fixture.wrote = [];
  fixture.away.clear();
  fixture.kill.mockClear();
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

const gone = { tabs: [{ key: "t1", name: "", layout: { kind: "pane", id: "lost" }, focus: "lost" }], active: "t1", schemes: {}, places: { lost: { cwd: "/w" } }, runs: { lost: { command: "npm test", exit: 1, at: Date.now() - 24 * 3600_000, took: 12_000 } } };
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === name);

it("an ended pane says only how the last command ended while past commands are not kept", async () => {
  fixture.layout = gone; fixture.sessions = [];
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.textContent).toMatch(/The last command failed yesterday .*, after 12s/));
  expect(root.textContent).not.toContain("npm test");
  expect(button("Put it back at the prompt")).toBeUndefined();
});

it("with past commands kept, it names the command and puts it at a new prompt, never running it", async () => {
  fixture.settings.persistHistory = true;
  fixture.layout = gone; fixture.sessions = [];
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.textContent).toMatch(/The last command failed yesterday .*, after 12s: npm test/));
  await act(async () => { button("Put it back at the prompt")!.click(); });
  await vi.waitFor(() => expect(fixture.pasted).toEqual(["npm test"]), { timeout: 5_000 });
  expect(fixture.spawn).toHaveBeenCalledTimes(1);
  delete fixture.settings.persistHistory;
});

const saved = () => ({ tabs: [{ key: "t1", name: "Shop", layout: split, focus: "kept" }], active: "t1", schemes: {}, places: {} });

it("asks again for the arrangement when storage does not answer the first time", async () => {
  fixture.layout = saved();
  fixture.unread = 1;
  fixture.sessions = [running("kept")];
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.bound).toContain("kept"), { timeout: 3000 });
  expect(root.querySelector('[role="tab"]')?.textContent).toContain("Shop");
  expect(root.textContent).toContain("Session ended");
});

it("writes nothing over an arrangement it could not read", async () => {
  fixture.layout = saved();
  fixture.unread = 1000;
  fixture.sessions = [running("kept")];
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  // The shell is there to work in all the same.
  await vi.waitFor(() => expect(fixture.bound).toContain("kept"), { timeout: 5000 });
  await act(async () => { await new Promise((r) => setTimeout(r, 1500)); });
  await act(async () => { render(null, root); });
  expect(fixture.wrote).toEqual([]);
});

it("a shell that ended with the Mini it ran in keeps its pane and what it printed; one closed elsewhere goes", async () => {
  fixture.layout = { tabs: [{ key: "t1", name: "", layout: { kind: "pane", id: "kept" }, focus: "kept" }, { key: "t2", name: "", layout: { kind: "pane", id: "other" }, focus: "other" }, { key: "t3", name: "Unseen", layout: { kind: "pane", id: "third" }, focus: "third" }], active: "t1", schemes: {}, places: {} };
  fixture.sessions = [running("kept"), running("other"), running("third")];
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.bound).toContain("kept"));
  const tabs = () => [...root.querySelectorAll('[role="tab"]')].map((t) => t.textContent);
  const lookAgain = () => act(async () => { fixture.look?.(false); fixture.look?.(true); await new Promise((r) => setTimeout(r, 50)); });
  expect(tabs()).toHaveLength(3);
  // Closed in another window: its link is up, and it is only not listed any more.
  fixture.sessions = [running("kept"), running("third")];
  await lookAgain();
  expect(tabs()).toHaveLength(2);
  // Mini started again.
  fixture.away.add("kept"); fixture.sessions = [];
  await lookAgain(); await lookAgain();
  expect(tabs()).toHaveLength(2);
  expect(root.querySelector('[aria-label="Session ended"]')).toBeTruthy();
  expect(root.textContent).not.toContain("No terminal sessions");
  // There is no shell left to stop, so closing it asks the host for nothing.
  await act(async () => { [...root.querySelectorAll("button")].find((b) => /^Close/.test(b.getAttribute("aria-label") ?? ""))?.click(); await new Promise((r) => setTimeout(r, 50)); });
  expect(tabs()).toHaveLength(1);
  expect(fixture.kill).not.toHaveBeenCalled();
});
