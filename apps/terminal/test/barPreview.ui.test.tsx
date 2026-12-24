// @vitest-environment happy-dom
// The bar knows the pane, a dry run in Terminal's pane (CONTRACT § 5): when the shell asks through `mini.bar.onPreview`,
// Terminal draws the result in its pane, tells the shell what it drew, takes it away when asked, and types, spawns and
// clears nothing.
import { afterEach, expect, it, vi } from "vitest";
import { enterWord } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";

type Handler = (req: { action: string; input: Record<string, string | number | boolean> }) => { label?: string; end: () => void } | null;
const fixture = vi.hoisted(() => ({
  spawn: vi.fn(), write: vi.fn(), type: vi.fn(), insert: vi.fn(), clear: vi.fn(),
  bar: { handler: null as null | Handler, off: vi.fn() },
  sessions: [
    { id: "one", customName: "First terminal", status: "running" },
    { id: "two", customName: "Second terminal", status: "running" },
  ],
}));

vi.mock("@mini/sdk", () => ({
  mini: {
    theme: "light", settings: {}, view: { slot: "pane" }, visible: true,
    wsUrl: () => "ws://127.0.0.1:1",
    on: () => () => {}, handle: () => () => {},
    onActive: (notify: (value: boolean) => void) => { notify(true); return () => {}; },
    pty: { snapshot: async () => ({ text: "" }), rename: async () => {}, spawn: fixture.spawn, write: fixture.write, list: async () => [...fixture.sessions], kill: async () => {} },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: () => {}, toastError: () => {} },
    updateSettings: async () => {},
    bar: { onPreview: (h: Handler) => { fixture.bar.handler = h; return fixture.bar.off; } },
  },
}));
vi.mock("../src/live", async (actual) => {
  const m = await actual<typeof import("../src/live")>();
  class Pane {
    id = "";
    shown = false;
    bind(id: string) { this.id = id; }
    term = { getSelection: () => "", cols: 80, rows: 24, buffer: { active: { length: 3, baseY: 0, cursorY: 2, getLine: (i: number) => ({ translateToString: () => ["$ make", "done", "$ "][i] }) } } };
    fullText() { return ""; }
    insert(text: string) { fixture.insert(this.id, text); }
    type(text: string) { fixture.type(this.id, text); }
    clear() { fixture.clear(this.id); }
    preloadFind() {}
    clearFind() {}
    place() {}
    show() { this.shown = true; }
    hide() { this.shown = false; }
    focus() {}
    safeFit() {}
    scheduleFit() {}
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
  fixture.bar.handler = null;
  vi.clearAllMocks();
});

const mount = async () => {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(root.querySelector('[role="tab"]')).not.toBeNull());
  await vi.waitFor(() => expect(fixture.bar.handler).not.toBeNull());
};
const ask = (action: string, input: Record<string, string | number | boolean>) => {
  let out: ReturnType<Handler> = null;
  act(() => { out = (fixture.bar.handler as Handler)({ action, input }); });
  return out as ReturnType<Handler>;
};
const strip = () => root.querySelector<HTMLElement>(".bar-dry");
const ghost = () => root.querySelector<HTMLElement>(".bar-dry-pane");

it("draws what would be typed into a session, says so to the shell, and types nothing", async () => {
  await mount();
  const out = ask("terminal.input.v1", { sessionId: "one", data: "npm test", appendNewline: true });
  expect(out?.label).toBe("“npm test” would run in “First terminal”");
  expect(strip()?.textContent).toContain("Would run in “First terminal”. Nothing has run yet.");
  expect(strip()?.querySelector("code")?.textContent).toBe("npm test");
  expect(strip()?.querySelector(".bar-dry-enter")?.textContent).toBe(enterWord());
  expect(strip()?.querySelector("button")).toBeNull();
  act(() => out?.end());
  expect(strip()).toBeNull();
  expect(fixture.write).not.toHaveBeenCalled();
  expect(fixture.type).not.toHaveBeenCalled();
  expect(fixture.insert).not.toHaveBeenCalled();
});

it("covers the pane a clear would empty, with the count, and clears nothing", async () => {
  await mount();
  const out = ask("terminal.clear.v1", {});
  expect(out?.label).toMatch(/^2 lines would be cleared from “(First|Second) terminal”; the prompt stays$/);
  expect(ghost()?.dataset.dryPane).toBe("clear");
  expect(ghost()?.textContent).toBe("Would be cleared");
  expect(fixture.clear).not.toHaveBeenCalled();
  act(() => out?.end());
  expect(ghost()).toBeNull();
});

it("draws a ghost where a split would open, and spawns nothing; a later ask replaces the drawing", async () => {
  await mount();
  const first = ask("terminal.start.v1", { split: "right", name: "repl" });
  expect(first?.label).toMatch(/^A new session, “repl”, would open beside “(First|Second) terminal” in the workspace folder$/);
  expect(ghost()?.dataset.dryPane).toBe("start");
  expect(ghost()?.style.left).toBe("calc(50% + 2px)");
  ask("terminal.input.v1", { sessionId: "one", data: "ls" });
  expect(root.querySelectorAll(".bar-dry")).toHaveLength(1);
  expect(strip()?.dataset.dry).toBe("input");
  act(() => first?.end());
  expect(strip()?.dataset.dry).toBe("input");
  expect(fixture.spawn).not.toHaveBeenCalled();
});

it("answers nothing drawn for an action it does not dry-run, and stops listening when it goes", async () => {
  await mount();
  expect(ask("terminal.output.v1", {})).toBeNull();
  expect(strip()).toBeNull();
  await act(async () => { render(null, root); });
  expect(fixture.bar.off).toHaveBeenCalled();
});
