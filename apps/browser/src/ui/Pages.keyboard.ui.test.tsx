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
