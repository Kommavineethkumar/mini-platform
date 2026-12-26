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
    kv: { get: async (key: string) => key === "snippets/v1" ? [{ id: "fixture", name: "Fixture label", text: "fixture text", run: false }] : undefined, set: async () => {}, delete: async () => {} },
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
});
const dialog = () => document.querySelector('[role="dialog"]');
const pasteButton = () => [...(dialog()?.querySelectorAll("button") ?? [])].find(el => el.textContent === "Paste");
const tab = () => [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find(t => t.textContent?.includes("Second terminal"));
/** Opens the bar's ⋯ More menu and returns its row whose text starts with `start`. */
const moreRow = (start: string) => {
  act(() => root.querySelector<HTMLButtonElement>('button[aria-label="More"]')!.click());
  const found = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el => el.textContent?.trim().startsWith(start));
  if (!found) throw new Error(`Missing ${start} in More`);
  return found;
};

it("steps through the latest query and options even before Find repaints", async () => {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
  await act(() => (root.querySelector('button[aria-label^="Find in this session"]') as HTMLButtonElement).click());
  await vi.waitFor(() => expect(root.querySelector('input[aria-label="Find in terminal output"]')).not.toBeNull());
  const input = root.querySelector('input[aria-label="Find in terminal output"]') as HTMLInputElement;
  const type = (value: string) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(() => type("old query"));
  fixture.find.mockClear();
  await act(() => {
    type("new query");
    (root.querySelector('button[title="Match case"]') as HTMLButtonElement).click();
    (root.querySelector('button[title="Regular expression"]') as HTMLButtonElement).click();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true }));
  });
  expect(fixture.find.mock.calls).toEqual([
    ["one", "new query", { caseSensitive: false, regex: false }, -1, true], // a new search goes up from what is on screen
    ["one", "new query", { caseSensitive: true, regex: false }, 1, false],
    ["one", "new query", { caseSensitive: true, regex: true }, 1, false],
    ["one", "new query", { caseSensitive: true, regex: true }, 1, false], // Shift+Enter: down
  ]);
});

it("does not end a tab rename during composition, and saves the final name only once", async () => {
  fixture.rename.mockResolvedValue(undefined);
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(tab()).toBeDefined());
  const key = (target: HTMLElement, name: string, init: KeyboardEventInit = {}) =>
    target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init }));
  const start = async () => {
    await act(() => { key(tab() as HTMLElement, "F2"); });
    return root.querySelector<HTMLInputElement>('[aria-label="Tab name"]') as HTMLInputElement;
  };
  const box = await start();
  const type = (el: HTMLInputElement, value: string) => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); };
  await act(() => {
    box.dispatchEvent(new Event("compositionstart", { bubbles: true }));
    type(box, "途中");
    key(box, "Enter", { isComposing: true });
    key(box, "Escape");
    box.dispatchEvent(new Event("compositionend", { bubbles: true }));
    key(box, "Enter", { repeat: true });
  });
  expect(fixture.rename).not.toHaveBeenCalled();
  expect(root.querySelector('[aria-label="Tab name"]')).toBe(box);
  await act(() => {
    type(box, "作業メモ");
    key(box, "Enter");
    box.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
  expect(fixture.rename).toHaveBeenCalledExactlyOnceWith("two", "作業メモ");
  expect(root.querySelector('[aria-label="Tab name"]')).toBeNull();
  const cancelled = await start();
  await act(() => {
    type(cancelled, "Discard this");
    key(cancelled, "Escape");
    cancelled.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
  expect(fixture.rename).toHaveBeenCalledTimes(1);
});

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

it.each([false, true])("keeps a split out of the newer selection (original pane closed: %s)", async (closeOriginal) => {
  let release!: () => void;
  const pending = new Promise<{ id: string }>((resolve) => {
    release = () => {
      fixture.sessions.push({ id: "three", customName: "Split session", status: "running" });
      resolve({ id: "three" });
    };
  });
  fixture.spawn.mockReturnValue(pending);
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
  const split = moreRow("Split right");
  await act(() => split.click());
  expect(fixture.spawn).toHaveBeenCalledTimes(1);
  await act(() => tab()!.click());
  expect(tab()?.getAttribute("aria-selected")).toBe("true");
  if (closeOriginal) {
    await act(() => root.querySelector<HTMLButtonElement>('button[aria-label="Close First terminal"]')!.click());
    await vi.waitFor(() => expect(root.querySelectorAll('[role="tab"]')).toHaveLength(1));
  }
  await act(async () => { release(); await pending; });
  await vi.waitFor(() => expect(fixture.panes.has("three")).toBe(true));
  const tabs = [...root.querySelectorAll<HTMLElement>('[role="tab"]')];
  expect(tabs).toHaveLength(2);
  const selected = tabs.find(t => t.getAttribute("aria-selected") === "true");
  expect(selected?.textContent).toContain("Second terminal");
  expect(selected?.querySelector(".tcount")).toBeNull();
  if (closeOriginal) {
    expect(tabs[1]?.textContent).toContain("Split session");
    expect(fixture.toast).toHaveBeenCalledWith("The original pane is no longer available. Opened a new tab.");
  } else {
    expect(tabs[0]?.querySelector(".tcount")?.textContent).toBe("2");
  }
});

it("sends one terminal close and allows an explicit retry after refusal", async () => {
  let refuse!: (error: Error) => void;
  const pending = new Promise<never>((_, reject) => { refuse = reject; });
  void pending.catch(() => {});
  fixture.kill.mockReturnValueOnce(pending).mockImplementation(async id => removeFixtureSession(id));
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
  const close = () => root.querySelector<HTMLButtonElement>('button[aria-label="Close First terminal"]')!;
  try {
    await act(() => { close().click(); close().click(); });
    expect(fixture.kill).toHaveBeenCalledExactlyOnceWith("one");
    await act(async () => { refuse(new Error("Fixture could not close the terminal")); await pending.catch(() => {}); });
    await vi.waitFor(() => expect(root.textContent).toContain("Fixture could not close the terminal"));
    expect(close()).not.toBeNull();
    expect(fixture.kill).toHaveBeenCalledTimes(1);
    await act(() => close().click());
    await vi.waitFor(() => expect(close()).toBeNull());
    expect(fixture.kill).toHaveBeenCalledTimes(2);
    expect(tab()).toBeDefined();
  } finally { refuse(new Error("Fixture cleanup")); }
});

it("starts a fresh Find when switching panes and rejects late background pane counts", async () => {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
  const field = () => root.querySelector<HTMLInputElement>('input[aria-label="Find in terminal output"]');
  const openFind = async () => {
    await act(() => {
      (root.querySelector('button[aria-label^="Find in this session"]') as HTMLButtonElement).click();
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

it("runs the last search of a session again when Find opens there again, also after a look at another session", async () => {
  document.body.append(root);
  await act(async () => { render(<App />, root); });
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
  const field = () => root.querySelector<HTMLInputElement>('input[aria-label="Find in terminal output"]');
  const openFind = async () => {
    await act(async () => { root.querySelector<HTMLButtonElement>('button[aria-label^="Find in this session"]')!.click(); });
    await vi.waitFor(() => expect(field()).not.toBeNull());
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  };
  const goTo = (name: string) => act(async () => { [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.includes(name))!.click(); });
  await openFind();
  expect(fixture.find).not.toHaveBeenCalled();
  await act(() => { const input = field()!; input.value = "failed"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => root.querySelector<HTMLButtonElement>('button[aria-label="Match case"]')!.click());
  await act(() => root.querySelector<HTMLButtonElement>('button[aria-label="Close find"]')!.click());
  expect(field()).toBeNull();
  fixture.find.mockClear();
  await openFind();
  expect(field()?.value).toBe("failed");
  expect(fixture.find.mock.calls).toEqual([["one", "failed", { caseSensitive: true, regex: false }, -1, true]]);
  await act(() => { (fixture.panes.get("one")?.onFindResults as ((i: number, n: number, id: string) => void) | undefined)?.(2, 17, "one"); });
  expect(root.querySelector(".findn")?.textContent).toBe("3 of 17");

  await goTo("Second terminal");
  await vi.waitFor(() => expect(fixture.panes.has("two")).toBe(true));
  await openFind();
  expect(field()?.value).toBe("");
  await goTo("First terminal");
  expect(field()).toBeNull();
  fixture.find.mockClear();
  await openFind();
  expect(field()?.value).toBe("failed");
  expect(fixture.find.mock.calls).toEqual([["one", "failed", { caseSensitive: true, regex: false }, -1, true]]);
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

it("never inserts a snippet into the next terminal after switching panes", async () => {
  document.body.append(root);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
  const opener = async () => { const row = moreRow("Snippets…"); await act(() => row.click()); };
  const snippet = () => root.querySelector<HTMLElement>('[aria-label="Snippets"] [role="option"]');
  await opener();
  await vi.waitFor(() => expect(snippet()).not.toBeNull());
  const old = snippet(), second = tab();
  if (!old || !second) throw new Error("Missing snippet or second Terminal tab");
  await act(() => { second.click(); old.click(); });
  expect(fixture.insert).not.toHaveBeenCalled();
  expect(fixture.type).not.toHaveBeenCalled();
  expect(snippet()).toBeNull();

  await opener();
  await vi.waitFor(() => expect(snippet()).not.toBeNull());
  await act(() => snippet()?.click());
  expect(fixture.insert).toHaveBeenCalledExactlyOnceWith("two", "fixture text");
  expect(fixture.type).not.toHaveBeenCalled();
});

it("leaves both terminals untouched when an old history result fires on tab switch", async () => {
  document.body.append(root);
  await act(() => render(<App />, root));
  await vi.waitFor(() => expect(fixture.panes.has("one")).toBe(true));
  fixture.panes.get("one")?.onCommand?.("fixture history line", "one", false);
  const opener = async () => { const row = moreRow("Command history…"); await act(() => row.click()); };
  const item = () => root.querySelector<HTMLElement>('[aria-label="Command history"] [role="option"]');
  await opener();
  await vi.waitFor(() => expect(item()).not.toBeNull());
  const old = item(), second = tab();
  if (!old || !second) throw new Error("Missing history item or second Terminal tab");
  await act(() => { second.click(); old.click(); });
  expect(fixture.insert).not.toHaveBeenCalled();
  expect(fixture.type).not.toHaveBeenCalled();
  expect(item()).toBeNull();
  await opener();
  await vi.waitFor(() => expect(item()).not.toBeNull());
  await act(() => item()?.click());
  expect(fixture.insert).toHaveBeenCalledExactlyOnceWith("two", "fixture history line");
  expect(fixture.type).not.toHaveBeenCalled();
});
