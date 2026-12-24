// History and Bookmarks without a mouse: the arrow keys walk the bookmarks, and removing a row keeps the place in the list.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const store = new Map<string, unknown>();
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    context: {}, audience: {}, call: vi.fn(), on: () => () => {}, redactWidget: (data: unknown) => ({ level: "full", data, interactive: false }),
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, structuredClone(v)); }, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() }, cap: vi.fn(async () => ({})), request: vi.fn(async () => ({})),
  },
}));
const S = await import("../state");
const P = await import("./Pages");

let root: HTMLElement;
beforeEach(() => { store.clear(); root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { render(null, root); root.remove(); S.history.value = []; S.bookmarks.value = { folders: [], items: [] }; });
const focused = () => document.activeElement as HTMLElement;
const named = (name: string) => { const b = root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`); if (!b) throw new Error(`no ${name}`); return b; };
const press = (el: HTMLElement) => act(async () => { el.focus(); el.click(); await new Promise((done) => setTimeout(done, 10)); });
const key = async (name: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init });
  await act(() => { focused().dispatchEvent(event); });
  return event;
};

it("moves to the next page after one is removed from History, and to the search after the last", async () => {
  const now = Date.now();
  const rows = ["One", "Two", "Three"].map((title, i) => ({ url: `https://${title.toLowerCase()}.fixture.invalid/`, title, visitedAt: now + i, by: "you" as const }));
  store.set("browser.history", rows);
  S.history.value = rows;
  await act(() => { render(<P.HistoryPage onOpen={() => {}} />, root); });
  await press(named("Remove Two from history"));
  await vi.waitFor(() => expect(focused()).toBe(named("Remove One from history")));
  await press(focused());
  await vi.waitFor(() => expect(focused()).toBe(named("Remove Three from history")));
  await press(focused());
  await vi.waitFor(() => expect((focused() as HTMLInputElement).placeholder).toBe("Search history"));
});

const bookmarks = async () => {
  const items = ["One", "Two", "Three"].map((title, i) => ({ id: title, url: `https://${title.toLowerCase()}.fixture.invalid/`, title, folder: null, addedAt: i + 1 }));
  store.set("browser.bookmarks", { folders: [], items });
  S.bookmarks.value = { folders: [], items };
  await act(() => { render(<P.BookmarksPage onOpen={() => {}} />, root); });
};

it("walks the bookmarks with the arrow keys", async () => {
  await bookmarks();
  const links = [...root.querySelectorAll<HTMLElement>("button[data-bookmark-id]")];
  links[0]?.focus();
  expect((await key("ArrowDown")).defaultPrevented).toBe(true);
  expect(focused()).toBe(links[1]);
  await key("ArrowDown");
  await key("ArrowDown");
  expect(focused()).toBe(links[2]);
  await key("ArrowUp");
  expect(focused()).toBe(links[1]);
  expect((await key("ArrowUp", { metaKey: true })).defaultPrevented).toBe(false);
  expect(focused()).toBe(links[1]);
});

it("moves to the next bookmark after one is removed, and to the heading after the last", async () => {
  await bookmarks();
  await press(named("Remove bookmark Two"));
  await vi.waitFor(() => expect(focused()).toBe(named("Remove bookmark Three")));
  await press(focused());
  await vi.waitFor(() => expect(focused()).toBe(named("Remove bookmark One")));
  await press(focused());
  await vi.waitFor(() => expect(focused().textContent).toBe("Bookmarks"));
});

/** As browsers do: a control that is turned off loses the keyboard. */
const offLosesFocus = () => {
  const watch = new MutationObserver(() => {
    const at = document.activeElement as HTMLButtonElement;
    if (!at.disabled) return;
    // happy-dom does not blur a disabled control.
    Object.defineProperty(at, "disabled", { value: false, configurable: true });
    at.blur();
    Reflect.deleteProperty(at, "disabled");
  });
  watch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["disabled"] });
  return () => watch.disconnect();
};
const inFolders = async (props: Partial<Parameters<typeof P.BookmarksPage>[0]> = {}) => {
  const folders = [{ id: "f1", name: "Work" }, { id: "f2", name: "Home" }];
  const items = ["One", "Two"].map((title, i) => ({ id: title, url: `https://${title.toLowerCase()}.fixture.invalid/`, title, folder: "f1", addedAt: i + 1 }));
  store.set("browser.bookmarks", { folders, items });
  S.bookmarks.value = { folders, items };
  await act(() => { render(<P.BookmarksPage onOpen={() => {}} {...props} />, root); });
};
const pressText = (text: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === text); if (!b) throw new Error(`no ${text}`); return press(b); };

it("stays in the name field after a new folder is saved, ready for the next one", async () => {
  await inFolders();
  const stop = offLosesFocus();
  try {
    const field = root.querySelector<HTMLInputElement>(".bm-new input");
    if (!field) throw new Error("no field");
    await act(async () => { field.focus(); field.value = "Trips"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await key("Enter");
    await vi.waitFor(() => expect(S.bookmarks.value.folders.map((f) => f.name)).toContain("Trips"));
    await vi.waitFor(() => expect(focused()).toBe(root.querySelector(".bm-new input")));
  } finally { stop(); }
});

it("goes to what was renamed when the rename is undone", async () => {
  await inFolders();
  for (const [what, from, at] of [["bookmark", "One", '[data-bookmark-id="One"]'], ["folder", "Work", '[data-flip-key="f1"] button.row']] as const) {
    await press(named(`Rename ${what} ${from}`));
    const field = root.querySelector<HTMLInputElement>(`input[aria-label="New name for ${what} ${from}"]`);
    if (!field) throw new Error("no rename field");
    await act(async () => { field.focus(); field.value = "Other"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await key("Enter");
    await vi.waitFor(() => expect(root.textContent).toContain(`Renamed “${from}” to “Other”`));
    await pressText("Undo");
    await vi.waitFor(() => expect(root.textContent).not.toContain("Renamed “"));
    await vi.waitFor(() => expect(focused()).toBe(root.querySelector(at)));
  }
});

it("stays on Open all once the folder's tabs are open, and on Delete folder when the folder could not be deleted", async () => {
  let open = () => {};
  await inFolders({ onOpenBackground: () => new Promise<string>((done) => { open = () => done("t"); }) });
  const stop = offLosesFocus();
  try {
    await pressText("Work2");
    await pressText("Open all 2");
    expect(focused()).toBe(document.body);
    await act(async () => { open(); await Promise.resolve(); });
    await act(async () => { open(); await new Promise((done) => setTimeout(done, 10)); });
    await vi.waitFor(() => expect(focused().textContent).toBe("Open all 2"));
    const { mini } = await import("../mini");
    vi.spyOn(mini.kv, "set").mockRejectedValueOnce(new Error("fixture"));
    await press(named("Delete folder Home"));
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t delete the folder"));
    expect(focused().closest(".bm-folder")?.textContent).toContain("Home");
  } finally { stop(); }
});
