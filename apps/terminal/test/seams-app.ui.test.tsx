// @vitest-environment happy-dom
// Living seams wired into the Terminal app (App.tsx, src/seams.ts): a paste that reached a shell is reported by kind with a
// landing token; only the shell's `seam.undo` erases it, in that shell only and while it is in front; a copy names the
// session in front; "Go to where it came from" brings that shell to the front, or says it has closed.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { LiveHooks } from "../src/live";

function must<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("missing value");
  return value;
}

const fixture = vi.hoisted(() => ({
  panes: new Map<string, { hooks: LiveHooks; keys: string[]; sent: number }>(),
  handlers: new Map<string, (input: unknown) => unknown>(),
  listeners: new Map<string, (v: unknown) => void>(),
  crossed: vi.fn<(c: unknown) => boolean>(() => true),
  place: null as null | (() => unknown),
  toast: vi.fn<(message: string) => void>(),
  sessions: [
    { id: "one", customName: "First terminal", status: "running" },
    { id: "two", customName: "Second terminal", status: "running" },
  ],
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", settings: {}, view: { slot: "pane" }, visible: true,
    wsUrl: () => "ws://127.0.0.1:1",
    on: (name: string, fn: (v: unknown) => void) => { fixture.listeners.set(name, fn); return () => fixture.listeners.delete(name); },
    handle: (name: string, fn: (input: unknown) => unknown) => { fixture.handlers.set(name, fn); return () => fixture.handlers.delete(name); },
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    seam: { crossed: fixture.crossed, place: (fn: () => unknown) => { fixture.place = fn; return () => { fixture.place = null; }; } },
    pty: { list: async () => [...fixture.sessions], spawn: async () => ({ id: "new" }), kill: async () => {}, snapshot: async () => ({ text: "" }), rename: async () => {} },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: fixture.toast, toastError: () => {} },
    updateSettings: async () => {},
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = "";
    constructor(_: HTMLElement, private o: { hooks: LiveHooks }) {}
    bind(id: string) { this.id = id; fixture.panes.set(id, { hooks: this.o.hooks, keys: [], sent: 1 }); }
    term = { getSelection: () => "", cols: 80, rows: 24 };
    fullText() { return ""; }
    preloadFind() {}
    clearFind() {}
    place() {}
    show() {}
    hide() {}
    focus() {}
    safeFit() {}
    scheduleFit() {}
    dispose() { fixture.panes.delete(this.id); }
    seamNow() { return { accepting: true, fullscreen: false, running: false, secret: false, sent: fixture.panes.get(this.id)?.sent ?? 0, link: 1 }; }
    seamKeys(data: string) { const p = fixture.panes.get(this.id); if (!p) return false; p.keys.push(data); p.sent++; return true; }
    seamPaste(text: string) { return this.seamKeys(text); }
  }
  return { ...m, LiveSession: Pane };
});
vi.mock("../src/ptylink", () => ({ PtyLink: class {} }));

const { App } = await import("../src/App");
const root = document.createElement("div");
afterEach(async () => {
  await act(async () => { render(null, root); });
  root.remove();
  fixture.panes.clear(); fixture.handlers.clear(); fixture.listeners.clear();
  fixture.crossed.mockClear(); fixture.toast.mockClear();
  fixture.place = null;
});

async function start() {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
}

it("reports a paste by kind with a token, and only seam.undo erases it, in that shell", async () => {
  await start();
  const one = must(fixture.panes.get("one"));
  act(() => one.hooks.onPasted?.("docker compose up", "one"));
  expect(fixture.crossed).toHaveBeenCalledTimes(1);
  const msg = must(fixture.crossed.mock.calls[0])[0] as { kind: string; via: string; landing?: string };
  expect(msg.kind).toBe("text");
  expect(msg.via).toBe("paste");
  expect(msg.landing).toMatch(/^tl[0-9a-f]+\.\d+$/);
  expect(JSON.stringify(msg)).not.toContain("docker");
  expect(one.keys).toEqual([]); // nothing happens without the press
  const undo = must(fixture.handlers.get("seam.undo"));
  expect(await undo({ landing: msg.landing })).toEqual({ ok: true });
  expect(one.keys).toEqual(["\x7f".repeat("docker compose up".length)]);
  expect(await undo({ landing: "tl00.9" })).toEqual({ ok: false, reason: "Terminal no longer knows where that went." });
});

it("a paste after which the person typed is left as it is", async () => {
  await start();
  const one = must(fixture.panes.get("one"));
  act(() => one.hooks.onPasted?.("ls", "one"));
  const { landing } = must(fixture.crossed.mock.calls[0])[0] as { landing: string };
  one.sent++; // a key typed since
  expect(await must(fixture.handlers.get("seam.undo"))({ landing })).toEqual({ ok: false, reason: "It was changed since, so Terminal left it as it is." });
  expect(one.keys).toEqual([]);
});

it("a copy names the session in front, and going back to a closed one says so", async () => {
  await start();
  expect(fixture.place?.()).toEqual({ sessionId: "one", seam: true });
  fixture.sessions.splice(1, 1);
  await act(async () => { fixture.listeners.get("params")?.({ sessionId: "two", seam: true }); });
  await vi.waitFor(() => expect(fixture.toast).toHaveBeenCalledWith("The shell it came from has closed."));
  fixture.sessions.push({ id: "two", customName: "Second terminal", status: "running" });
});
