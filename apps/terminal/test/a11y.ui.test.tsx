// @vitest-environment happy-dom
// What a screen reader is given in Terminal: a page with a heading, tabs that say their state, output it can read once asked, and the end of a command.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { LiveHooks } from "../src/live";

const fx = vi.hoisted(() => ({
  hooks: undefined as unknown as LiveHooks, apply: vi.fn(), on: new Map<string, () => void>(), settings: {} as Record<string, unknown>,
  sessions: [{ id: "one", customName: "Build", status: "running", commandRunning: true }, { id: "two", customName: "Logs", status: "running" }],
}));
vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", get settings() { return fx.settings; }, view: { slot: "pane" }, visible: true, wsUrl: () => "ws://127.0.0.1:1",
    on: (name: string, cb: () => void) => { fx.on.set(name, cb); return () => {}; }, handle: () => () => {},
    onActive: (notify: (v: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: async () => ({ text: "" }), list: async () => [...fx.sessions], keep: async () => ({ mode: "off", available: true, forcedByEnvironment: false }), setKeep: async (mode: string) => ({ mode }) },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} }, actions: { list: async () => [] },
    ui: { setTitle: () => {}, toast: () => {}, toastError: () => {} },
    updateSettings: async (patch: Record<string, unknown>) => { fx.settings = { ...fx.settings, ...patch }; fx.on.get("settings")?.(); },
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = ""; shown = false; term = { getSelection: () => "", cols: 80, rows: 24 };
    constructor(_: HTMLElement, private o: { hooks: LiveHooks }) {}
    bind(id: string) { this.id = id; if (id === "one") fx.hooks = this.o.hooks; }
    apply(s: unknown) { fx.apply(s); }
    preloadFind() {} clearFind() {} place() {} show() { this.shown = true; } hide() { this.shown = false; } focus() {} safeFit() {} scheduleFit() {} dispose() {}
  }
  return { ...m, LiveSession: Pane };
});
vi.mock("../src/ptylink", () => ({ PtyLink: class {} }));
const { App } = await import("../src/App");
const { DEFAULTS, xtermOptions } = await import("../src/settings");
const { commandSaid } = await import("../src/cmdStatus");

const root = document.body.appendChild(document.createElement("div"));
afterEach(async () => { await act(async () => { render(null, root); }); fx.settings = {}; });
const mount = async () => {
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelectorAll('[role="tab"]').length).toBe(2));
  await vi.waitFor(() => expect(fx.hooks).toBeTruthy());
};

it("starts its main area with a heading, and names each tab by its session and state, not by its close button", async () => {
  await mount();
  expect(root.querySelector("main > h1")?.textContent).toBe("Terminal");
  const names = [...root.querySelectorAll('[role="tab"]')].map((t) => t.getAttribute("aria-label"));
  expect(names).toEqual(["Build, running a command", "Logs"]);
});

it("offers to put the output where a screen reader can read it, and turns xterm's own mode on for every session", async () => {
  await mount();
  const button = () => [...root.querySelectorAll<HTMLElement>("main > button")].find((b) => b.textContent === "Let a screen reader read the terminal output");
  expect(button()?.getAttribute("aria-pressed")).toBe("false");
  expect(button()?.tabIndex).toBe(0); // a reader that follows Tab comes to it first
  await act(async () => { button()?.click(); });
  expect(button()?.getAttribute("aria-pressed")).toBe("true");
  expect(fx.apply.mock.lastCall?.[0]).toMatchObject({ screenReader: true });
  expect(xtermOptions(DEFAULTS, "linux").screenReaderMode).toBe(false);
  expect(xtermOptions({ ...DEFAULTS, screenReader: true }, "linux").screenReaderMode).toBe(true);
});

it("says when the command in front fails, and stays quiet for a short one that worked", async () => {
  await mount();
  const said = () => root.querySelector('main > [role="status"]')?.textContent;
  await act(async () => { root.querySelector<HTMLElement>('[role="tab"]')?.click(); });
  await act(async () => { fx.hooks.onCommandStart?.("one"); });
  await act(async () => { fx.hooks.onCommandDone?.(0, "one"); });
  expect(said()).toBe("");
  await act(async () => { fx.hooks.onCommandStart?.("one"); });
  await act(async () => { fx.hooks.onCommandDone?.(2, "one"); });
  expect(said()).toBe("Command failed with exit code 2");
  expect(commandSaid({ since: 0, took: 65_000, exit: 0 })).toBe("Command finished in 1m 5s");
  expect(commandSaid({ since: 0 })).toBe("");
});
