// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { LiveHooks } from "../src/live";

const fixture = vi.hoisted(() => ({
  panes: new Map<string, LiveHooks>(),
  settings: vi.fn(async () => {}),
  visible: null as null | ((value: boolean) => void),
}));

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
    pty: { list: async () => [
      { id: "one", customName: "First terminal", status: "running" },
      { id: "two", customName: "Second terminal", status: "running" },
    ] },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    actions: { list: async () => [] }, ui: { setTitle: () => {}, toast: () => {} },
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
  fixture.settings.mockClear();
});
const dialog = () => document.querySelector('[role="dialog"]');
const pasteButton = () => [...(dialog()?.querySelectorAll("button") ?? [])].find(el => el.textContent === "Paste");
const tab = () => [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find(t => t.textContent?.includes("Second terminal"));

it.each(["tab", "hidden"])("dismisses a paste approval when Terminal changes %s", async (change) => {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
  const first = fixture.panes.get("one")!;
  const valid = first.capturePasteScope!("one");
  expect(valid()).toBe(true);
  let accepted!: Promise<boolean>;
  await act(() => { accepted = first.onConfirmPaste("fixture one\nfixture two", valid); });
  expect(dialog()?.textContent).toContain("fixture two");
  const oldPaste = pasteButton()!;
  const check = dialog()?.querySelector<HTMLInputElement>('input[type="checkbox"]');
  expect(check).not.toBeNull();
  await act(() => check!.click());

  await act(() => {
    if (change === "tab") tab()!.click();
    else fixture.visible!(false);
  });
  expect(dialog()).toBeNull();
  await act(() => { oldPaste.click(); });
  expect(await accepted).toBe(false);
  expect(valid()).toBe(false);
  expect(fixture.settings).not.toHaveBeenCalled();
});
