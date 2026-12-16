// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { LiveHooks } from "../src/live";

const fixture = vi.hoisted(() => ({
  panes: new Map<string, LiveHooks>(),
  insert: vi.fn(), type: vi.fn(),
  find: vi.fn(async (_id: string, _query: string, _options: unknown, _dir: 1 | -1, _incremental: boolean) => true),
  settings: vi.fn(async () => {}),
  spawn: vi.fn<() => Promise<{ id: string }>>(),
  kill: vi.fn<(id: string) => Promise<void>>(),
  sessions: [
    { id: "one", customName: "First terminal", status: "running" },
    { id: "two", customName: "Second terminal", status: "running" },
  ],
  toast: vi.fn<(message: string) => void>(),
  toastError: vi.fn<(message: string) => void>(),
  snapshot: vi.fn<(id: string) => Promise<{ text: string }>>(),
  rename: vi.fn<(id: string, name: string | null) => Promise<void>>(),
  visible: null as null | ((value: boolean) => void),
  profiles: [] as { id: string; name: string }[],
}));

const removeFixtureSession = (id: string) => {
  const index = fixture.sessions.findIndex(s => s.id === id);
  if (index >= 0) fixture.sessions.splice(index, 1);
};

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", settings: {}, view: { slot: "pane" }, visible: true,
    wsUrl: () => "ws://127.0.0.1:1",
    on: () => () => {}, handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => {
      fixture.visible = notify;
      notify(true);
      return () => { fixture.visible = null; };
    },
    pty: { snapshot: fixture.snapshot, rename: fixture.rename, spawn: fixture.spawn, list: async () => [...fixture.sessions],
      kill: (id: string) => fixture.kill.getMockImplementation()
        ? fixture.kill(id)
        : Promise.resolve(removeFixtureSession(id)),
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: "off" | "ask" | "on") => ({ mode }) },
    kv: { get: async (key: string) => key === "profiles/v1" ? fixture.profiles : undefined, set: async () => {}, delete: async () => {} },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: fixture.toast, toastError: fixture.toastError },
    updateSettings: fixture.settings,
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = "";
    shown = false;
    constructor(_: HTMLElement, private o: { hooks: LiveHooks }) {}
    bind(id: string) { this.id = id; fixture.panes.set(id, this.o.hooks); }
    term = { getSelection: () => "", cols: 80, rows: 24 };
    clear() {}
    fullText() { return ""; }
    insert(text: string) { fixture.insert(this.id, text); }
    type(text: string) { fixture.type(this.id, text); }
    preloadFind() {}
    find(query: string, options: unknown, dir: 1 | -1, incremental: boolean) { return fixture.find(this.id, query, options, dir, incremental); }
    clearFind() {}
    place() {}
    show() { this.shown = true; }
    hide() { this.shown = false; }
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
  fixture.insert.mockClear(); fixture.type.mockClear();
  fixture.find.mockClear();
  fixture.settings.mockClear();
  fixture.toast.mockClear(); fixture.toastError.mockClear();
  fixture.snapshot.mockReset();
  fixture.rename.mockReset();
  fixture.spawn.mockReset();
  fixture.kill.mockReset();
  fixture.sessions.splice(0, fixture.sessions.length,
    { id: "one", customName: "First terminal", status: "running" },
    { id: "two", customName: "Second terminal", status: "running" });
  fixture.profiles = [];
});

const labels = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].map(el => el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "");
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(el => el.textContent?.trim() ?? "");
const row = (start: string) => {
  const found = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el => el.textContent?.trim().startsWith(start));
  if (!found) throw new Error(`Missing ${start}: ${rows().join(" | ")}`);
  return found;
};
const button = (label: string) => {
  const found = root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!found) throw new Error(`Missing ${label}: ${labels("button[aria-label]").join(" | ")}`);
  return found;
};
const start = async () => {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
};

it("keeps the bar to New tab, Find and More", async () => {
  await start();
  const bar = labels('[data-mini-region="tab-bar"] button[aria-label]').filter(l => !l.startsWith("Close "));
  expect(bar.some(l => l.startsWith("New tab ("))).toBe(true);
  expect(bar.some(l => l.startsWith("Find in this session"))).toBe(true);
  expect(bar).toContain("More");
  for (const gone of ["Ask the agent", "Command history", "Snippets (", "Split right ("]) expect(bar.some(l => l.startsWith(gone))).toBe(false);
});

it("lists the bar's folded tools in More, each one reaching its target", async () => {
  await start();
  await act(() => button("More").click());
  expect(rows()).toEqual(["Split right", "Split down", "Command history…", "Snippets…", "Export output…", "Terminal profiles…", "Agent commands…"].map(r => expect.stringContaining(r)));
  await act(() => row("Command history…").click());
  await vi.waitFor(() => expect(document.querySelector('[aria-label="Command history"]')).not.toBeNull());
  await act(() => button("More").click());
  await act(() => row("Snippets…").click());
  await vi.waitFor(() => expect(document.querySelector('[aria-label="Snippets"]')).not.toBeNull());
  await act(() => button("More").click());
  await act(() => row("Terminal profiles…").click());
  await vi.waitFor(() => expect(labels('[role="dialog"]').some(l => l.includes("Terminal profiles"))).toBe(true));
});

it("has no profile menu with just the default profile; More still reaches Terminal profiles…", async () => {
  await start();
  expect(root.querySelector('button[aria-label="New tab from a profile"]')).toBeNull();
  await act(() => button("More").click());
  expect(row("Terminal profiles…")).toBeTruthy();
});

it("folds Split right per profile behind More… and lands on the first revealed row", async () => {
  fixture.profiles = [{ id: "work", name: "Work" }];
  await start();
  await vi.waitFor(async () => {
    await act(() => button("New tab from a profile").click());
    expect(rows().some(r => r.startsWith("Work"))).toBe(true);
  });
  expect(rows().some(r => r.startsWith("Split right"))).toBe(false);
  await act(() => row("More…").click());
  expect(rows().some(r => r.startsWith("More…"))).toBe(false);
  expect(row("Split right: Work")).toBe(document.activeElement);
});

it("keeps the right-click menu short without a selection, with the rest behind More…", async () => {
  await start();
  await act(() => fixture.panes.get("one")?.onContextMenu(10, 10));
  const rest = rows();
  expect(rest.some(r => r.startsWith("Paste"))).toBe(true);
  expect(rest.some(r => r.startsWith("Find…"))).toBe(true);
  expect(rest.some(r => r.startsWith("More…"))).toBe(true);
  expect(rest.some(r => r.startsWith("Close this pane"))).toBe(true);
  for (const gone of ["Copy", "Ask the agent", "Clear output", "Command history…", "Snippets…", "Split right", "Split down", "Export output…"]) expect(rest.some(r => r.startsWith(gone))).toBe(false);
  await act(() => row("More…").click());
  for (const shown of ["Clear output", "Command history…", "Snippets…", "Split right", "Split down", "Export output…"]) expect(row(shown)).toBeTruthy();
  expect(row("Clear output")).toBe(document.activeElement);
});

it("offers Copy and Ask the agent once something is selected", async () => {
  await start();
  await act(() => { fixture.panes.get("one")?.onSelection("some output"); });
  await act(() => fixture.panes.get("one")?.onContextMenu(10, 10));
  expect(row("Copy")).toBeTruthy();
  expect(row("Ask the agent")).toBeTruthy();
  expect(row("Save selection as snippet…")).toBeTruthy();
});
