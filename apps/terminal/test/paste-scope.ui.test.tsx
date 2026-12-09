// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { LiveHooks } from "../src/live";

const fixture = vi.hoisted(() => ({
  panes: new Map<string, LiveHooks>(),
  settings: vi.fn(async () => {}),
  toast: vi.fn<(message: string) => void>(),
  toastError: vi.fn<(message: string) => void>(),
  snapshot: vi.fn<(id: string) => Promise<{ text: string }>>(),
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
    pty: { snapshot: fixture.snapshot, list: async () => [
      { id: "one", customName: "First terminal", status: "running" },
      { id: "two", customName: "Second terminal", status: "running" },
    ] },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {} },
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
    term = { getSelection: () => "" };
    fullText() { return ""; }
    preloadFind() {}
    async find() { return true; }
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
  fixture.settings.mockClear();
  fixture.toast.mockClear(); fixture.toastError.mockClear();
  fixture.snapshot.mockReset();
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

it("starts a fresh Find when switching panes and rejects late background pane counts", async () => {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
  const field = () => root.querySelector<HTMLInputElement>('input[aria-label="Find in terminal output"]');
  const openFind = async () => {
    await act(() => {
      root.querySelector<HTMLButtonElement>('button[aria-label^="Find in this session"]')!.click();
    });
    await vi.waitFor(() => expect(field()).not.toBeNull());
  };
  const report = (pane: string, total: number) => {
    const handle = fixture.panes.get(pane)?.onFindResults as ((index: number, count: number, id: string) => void) | undefined;
    handle?.(0, total, pane);
  };
  const typeQuery = (query: string) => act(() => {
    const input = field()!;
    input.value = query;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await openFind();
  await typeQuery("first query");
  await act(() => report("one", 3));
  expect(root.querySelector(".findn")?.textContent).toBe("1 of 3");
  await act(() => { tab()!.click(); });
  await vi.waitFor(() => expect(fixture.panes.has("two")).toBe(true));
  expect(field()).toBeNull();
  await openFind();
  expect(field()?.value).toBe("");
  await typeQuery("second query");
  await act(() => report("two", 2));
  await act(() => report("one", 99));
  expect(root.querySelector(".findn")?.textContent).toBe("1 of 2");
});

it.each(["switch", "hide"])("drops a delayed Terminal export after a pane %s", async (change) => {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
  let release!: (v: { text: string }) => void;
  const pending = new Promise<{ text: string }>(resolve => { release = resolve; });
  fixture.snapshot.mockReturnValueOnce(pending);
  const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  try {
    await act(() => { fixture.panes.get("one")!.onShortcut?.("export"); });
    expect(fixture.snapshot).toHaveBeenCalledExactlyOnceWith("one");
    await act(() => {
      if (change === "switch") tab()!.click();
      else fixture.visible!(false);
    });
    await act(async () => { release({ text: "synthetic session output" }); await pending; });
    expect(download).not.toHaveBeenCalled();
  } finally { download.mockRestore(); }
});

it("reports unavailable scrollback without exporting a blank file and permits a fresh export", async () => {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
  fixture.snapshot.mockRejectedValueOnce(new Error("fixture host unavailable"))
    .mockResolvedValueOnce({ text: "recovered synthetic scrollback" });
  const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  try {
    await act(async () => { fixture.panes.get("one")!.onShortcut?.("export"); });
    expect(download).not.toHaveBeenCalled();
    expect(fixture.toastError).toHaveBeenCalledExactlyOnceWith("Could not read terminal output. Try exporting again.");
    expect(fixture.snapshot).toHaveBeenCalledExactlyOnceWith("one");
    await act(async () => { fixture.panes.get("one")!.onShortcut?.("export"); });
    expect(fixture.snapshot).toHaveBeenCalledTimes(2);
    expect(download).toHaveBeenCalledTimes(1);
    expect(fixture.toast).toHaveBeenLastCalledWith(expect.stringMatching(/^Saved /));
  } finally { download.mockRestore(); }
});
