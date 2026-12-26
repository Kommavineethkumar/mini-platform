// The menu of a page in one of Mini's own lists: a History row's, by right-click and from its More button, and a New Tab tile's, by
// right-click and the menu key.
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
const { mini } = await import("../mini");

let root: HTMLElement;
const written: string[] = [];
beforeEach(() => {
  store.clear(); written.length = 0;
  root = document.body.appendChild(document.createElement("div"));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { written.push(text); } } });
});
afterEach(() => { render(null, root); root.remove(); S.history.value = []; S.bookmarks.value = { folders: [], items: [] }; P.startersHidden.value = null; P.startPick.value = null; vi.clearAllMocks(); });

const must = <T,>(value: T | null | undefined, what: string): T => { if (value === null || value === undefined) throw new Error(`no ${what}`); return value; };
const row = (title: string) => must([...root.querySelectorAll<HTMLButtonElement>(".hist-row .lnk")].find((el) => el.querySelector(".ti")?.textContent === title), title);
const named = (name: string) => must(root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`), name);
const items = () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const rightClick = async (el: HTMLElement) => {
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 60 });
  await act(async () => { el.focus(); el.dispatchEvent(event); });
  expect(event.defaultPrevented).toBe(true);
};
const pick = (label: string) => act(async () => { must(items().find((el) => el.textContent === label), label).click(); await new Promise((done) => setTimeout(done, 10)); });

const history = async (props: Partial<Parameters<typeof P.HistoryPage>[0]> = {}) => {
  const now = Date.now();
  const rows = ["One", "Two", "Three"].map((title, i) => ({ url: `https://${title.toLowerCase()}.fixture.invalid/`, title, visitedAt: now + i, by: "you" as const, ...(title === "Two" ? { profile: "project-a" } : {}) }));
  store.set("browser.history", rows);
  S.history.value = rows;
  await act(() => { render(<P.HistoryPage onOpen={() => {}} {...props} />, root); });
};

it("right-click on a History row opens its menu, and Open in new tab keeps the row's profile", async () => {
  const onOpen = vi.fn(), onOpenBackground = vi.fn();
  await history({ onOpen, onOpenBackground });
  await rightClick(row("Two"));
  expect(items().map((el) => el.textContent)).toEqual(["Open in new tab", "Copy address", "Add to bookmarks", "More from this site", "Remove from history"]);
  await pick("Open in new tab");
  expect(onOpenBackground).toHaveBeenCalledExactlyOnceWith("https://two.fixture.invalid/", "project-a");
  expect(onOpen).not.toHaveBeenCalled();
  expect(items()).toEqual([]);
  expect(document.activeElement).toBe(row("Two"));
});

it("reaches the same History menu from the row's More button, which gets the keyboard back", async () => {
  await history();
  const more = named("More for One");
  expect(more.getAttribute("aria-haspopup")).toBe("menu");
  await act(async () => { more.focus(); more.click(); });
  expect(more.getAttribute("aria-expanded")).toBe("true");
  // No way to open another tab here, so the menu does not offer one.
  expect(items().map((el) => el.textContent)).toEqual(["Copy address", "Add to bookmarks", "More from this site", "Remove from history"]);
  await pick("Copy address");
  expect(written).toEqual(["https://one.fixture.invalid/"]);
  expect(mini.ui.toast).toHaveBeenCalledWith("Address copied");
  expect(document.activeElement).toBe(more);
});

it("bookmarks a page from History, and does not offer it again", async () => {
  await history({ viewer: { private: true, agent: false } });
  await rightClick(row("Three"));
  await pick("Add to bookmarks");
  expect(S.bookmarks.value.items).toMatchObject([{ url: "https://three.fixture.invalid/", title: "Three", folder: null, private: true }]);
  expect(store.get("browser.bookmarks")).toEqual(S.bookmarks.value);
  expect(mini.ui.toast).toHaveBeenCalledWith("Bookmarked “Three”");
  await rightClick(row("Three"));
  expect(items().map((el) => el.textContent)).toEqual(["Copy address", "More from this site", "Remove from history"]);
});

it("says so when a page could not be bookmarked from History", async () => {
  await history();
  const write = vi.spyOn(mini.kv, "set").mockRejectedValue(new Error("refused"));
  try { await rightClick(row("One")); await pick("Add to bookmarks"); } finally { write.mockRestore(); }
  expect(mini.ui.toastError).toHaveBeenCalledWith("Could not confirm this bookmark. Check Bookmarks before trying again.");
  expect(mini.ui.toast).not.toHaveBeenCalled();
});

it("removes a page from History through its menu, and the keyboard stays in the list", async () => {
  await history();
  await rightClick(row("Two"));
  await pick("Remove from history");
  await vi.waitFor(() => expect([...root.querySelectorAll(".hist-row .ti")].map((el) => el.textContent)).toEqual(["Three", "One"]));
  await vi.waitFor(() => expect(document.activeElement?.closest(".hist-row")?.textContent).toContain("One"));
});

const start = async (props: Partial<Parameters<typeof P.StartPage>[0]> = {}) => {
  await act(async () => { render(<P.StartPage onOpen={() => {}} privateTab={false} {...props} />, root); await new Promise((done) => setTimeout(done, 10)); });
};
const visited = () => { S.history.value = ["One", "Two"].map((title, i) => ({ url: `https://${title.toLowerCase()}.fixture.invalid/`, title, visitedAt: Date.now() + i, by: "you" as const })); };
const tile = (title: string) => must([...root.querySelectorAll<HTMLButtonElement>("button.start-tile, .starter-open")].find((el) => el.querySelector(".n")?.textContent === title), title);

it("right-click on a New Tab tile opens its menu, and leaves the tab alone", async () => {
  visited();
  const onOpen = vi.fn(), onOpenBackground = vi.fn(), onOpenBeside = vi.fn();
  await start({ onOpen, onOpenBackground, onOpenBeside });
  await rightClick(tile("One"));
  expect(items().map((el) => el.textContent)).toEqual(["Open in new tab", "Open beside this tab", "Copy address", "Add to bookmarks", "Keep on New Tab", "Don’t show this site here"]);
  await pick("Open in new tab");
  expect(onOpenBackground).toHaveBeenCalledExactlyOnceWith("https://one.fixture.invalid/");
  await rightClick(tile("Two"));
  await pick("Open beside this tab");
  expect(onOpenBeside).toHaveBeenCalledExactlyOnceWith("https://two.fixture.invalid/");
  expect(onOpen).not.toHaveBeenCalled();
});

it("the menu key opens the focused tile's menu, and the tile gets the keyboard back", async () => {
  visited();
  await start();
  for (const init of [{ key: "F10", shiftKey: true }, { key: "ContextMenu" }]) {
    const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
    await act(async () => { tile("Two").focus(); tile("Two").dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    expect(items().map((el) => el.textContent)).toEqual(["Copy address", "Add to bookmarks", "Keep on New Tab", "Don’t show this site here"]);
    await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await vi.waitFor(() => expect(items()).toEqual([]));
    expect(document.activeElement).toBe(tile("Two"));
  }
});

it("bookmarks a page from its New Tab tile, and a bookmark's own tile does not offer it", async () => {
  visited();
  await start();
  await rightClick(tile("One"));
  await pick("Add to bookmarks");
  expect(S.bookmarks.value.items.map((mark) => mark.url)).toEqual(["https://one.fixture.invalid/"]);
  expect(S.bookmarks.value.items[0]?.private).toBeUndefined();
  await rightClick(tile("One"));
  expect(items().map((el) => el.textContent)).toEqual(["Copy address", "Keep on New Tab", "Don’t show this site here"]);
});

it("a suggested site has the same menu, without a second bookmark control", async () => {
  await start({ onOpenBackground: vi.fn() });
  await rightClick(tile("Wikipedia"));
  expect(items().map((el) => el.textContent)).toEqual(["Open in new tab", "Copy address"]);
  await pick("Copy address");
  expect(written).toEqual(["https://en.wikipedia.org/"]);
});
