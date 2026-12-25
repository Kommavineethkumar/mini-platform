// @vitest-environment happy-dom
// Someone's first terminal: a press puts the command at the prompt and does not run it, another press takes its place, and the
// strip is gone for good after the first command. Someone who has used Terminal never sees it.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { LiveHooks } from "../src/live";

const fixture = vi.hoisted(() => ({
  kv: new Map<string, unknown>(), panes: new Map<string, LiveHooks>(), insert: vi.fn(), input: vi.fn(), type: vi.fn(),
  sessions: [] as { id: string; status: string }[],
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", settings: {}, view: { slot: "pane" }, visible: true, wsUrl: () => "ws://127.0.0.1:1",
    on: () => () => {}, handle: () => () => {}, onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: vi.fn(), rename: vi.fn(), kill: vi.fn(), list: async () => fixture.sessions,
      spawn: async () => { fixture.sessions = [{ id: "one", status: "running" }]; return { id: "one" }; },
      keep: async () => ({ mode: "off" as const, available: true, forcedByEnvironment: false }), setKeep: async (mode: string) => ({ mode }) },
    kv: { get: async (k: string) => fixture.kv.get(k), set: async (k: string, v: unknown) => { fixture.kv.set(k, v); }, delete: async () => {} },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: vi.fn(), toastError: vi.fn() }, updateSettings: vi.fn(async () => {}),
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = "";
    constructor(_: HTMLElement, private o: { hooks: LiveHooks }) {}
    bind(id: string) { this.id = id; fixture.panes.set(id, this.o.hooks); }
    term = { getSelection: () => "", cols: 80, rows: 24, input: (s: string) => { fixture.input(s); this.o.hooks.onInput?.(s, this.id); } };
    fullText() { return ""; }
    insert(text: string) { fixture.insert(text); this.o.hooks.onInput?.(text, this.id); }
    type(text: string) { fixture.type(text); }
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
const strip = () => root.querySelector('[aria-label="Things to try"]');
const press = (text: string) => act(() => {
  const b = [...(strip()?.querySelectorAll("button") ?? [])].find((x) => (x.getAttribute("aria-label") ?? x.textContent ?? "").includes(text));
  if (!b) throw new Error(`No ${text}`);
  b.click();
});
const open = async () => {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
};
const close = async () => { await act(async () => { render(null, root); }); root.remove(); fixture.panes.clear(); };
afterEach(async () => { await close(); fixture.kv.clear(); fixture.sessions = []; vi.clearAllMocks(); });

it("types a command without running it, swaps it for another, and goes after the first command", async () => {
  await open();
  await vi.waitFor(() => expect(strip()).not.toBeNull());
  await press("this folder");
  expect(fixture.insert).toHaveBeenLastCalledWith("ls -l");
  expect(strip()?.textContent).toContain("Press Enter to run it");
  await press("disk space");
  expect(fixture.input).toHaveBeenCalledExactlyOnceWith("\x7f".repeat(5));
  expect(fixture.insert).toHaveBeenLastCalledWith("df -h");
  await act(() => fixture.panes.get("one")?.onInput?.("\r", "one"));
  expect(strip()).toBeNull();
  expect(fixture.kv.get("firstTries/v1")).toBe("done");
  await close();
  await open();
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(strip()).toBeNull();
});

it("steps aside when someone types a line of their own, and never shows to someone who used Terminal before", async () => {
  await open();
  await vi.waitFor(() => expect(strip()).not.toBeNull());
  await act(() => fixture.panes.get("one")?.onInput?.("\x1b[1;1R", "one"));
  expect(strip()).not.toBeNull();
  await act(() => fixture.panes.get("one")?.onInput?.("g", "one"));
  expect(strip()).toBeNull();
  expect(fixture.kv.get("firstTries/v1")).toBe("open"); // a stray key, so far
  await act(() => fixture.panes.get("one")?.onInput?.("\r", "one"));
  expect(fixture.kv.get("firstTries/v1")).toBe("done"); // the command was their own: it does not come back the next time
  await close();
  fixture.kv.clear();
  fixture.kv.set("layout/v1", { tabs: [] });
  fixture.sessions = [{ id: "one", status: "running" }];
  await open();
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(strip()).toBeNull();
});
