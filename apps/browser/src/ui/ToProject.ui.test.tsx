// "Add to project…" where a person sees a page (Labs: Projects): More, a link, History, Bookmarks (one, several ticked, a folder), Read later
// and a tab group. Never there while Mini does not offer it, in a private or an agent's tab, or for what no project can keep.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import { setCanAddToProject } from "@mini/kit";

const store = new Map<string, unknown>();
const toast = vi.hoisted(() => vi.fn());
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    context: { workspace: "w" }, audience: {}, call: vi.fn(), on: () => () => {}, handle: () => {}, redactWidget: (data: unknown) => ({ level: "full", data, interactive: false }),
    kv: { get: async (k: string) => structuredClone(store.get(k)), set: async (k: string, v: unknown) => { store.set(k, structuredClone(v)); }, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast, toastError: vi.fn(), openView: vi.fn() }, cap: vi.fn(async () => ({})), request: vi.fn(async () => ({ entries: [] })), intents: { send: vi.fn() },
  },
}));
const S = await import("../state");
const L = await import("../readLater");
const pages = await import("../pages");
const { capturePageActionSource } = await import("../integrations");
const { HistoryPage, BookmarksPage } = await import("./Pages");
const { ReadLaterPage } = await import("./ReadLater");
const { PageContextMenu } = await import("./PageContextMenu");
const { TabStrip } = await import("./TabStrip");

const said = vi.fn(), real = Object.getOwnPropertyDescriptor(window, "parent");
let root: HTMLElement;
beforeEach(() => {
  store.clear(); said.mockClear(); toast.mockClear();
  root = document.body.appendChild(document.createElement("div"));
  Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: said } });
  setCanAddToProject(true);
});
afterEach(() => {
  render(null, root); document.body.innerHTML = ""; setCanAddToProject(false);
  S.history.value = []; S.bookmarks.value = { folders: [], items: [] }; S.tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 }; pages.pages.value = {};
  if (real) Object.defineProperty(window, "parent", real);
});
const settle = () => new Promise((r) => setTimeout(r, 15));
const show = (what: ComponentChild) => act(async () => { render(what, root); await settle(); });
const rows = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const row = (words = "Add to project…") => rows().find((r) => r.querySelector(".t")?.textContent === words);
const buttons = () => [...document.body.querySelectorAll<HTMLButtonElement>("button")];
const press = (el: HTMLElement | undefined, what = "it") => act(async () => { if (!el) throw new Error(`no ${what}`); el.click(); await settle(); });
const button = (words: string) => buttons().find((b) => b.textContent?.trim() === words || b.getAttribute("aria-label") === words);
const asked = () => said.mock.calls.map(([m]) => m).filter((m) => m.type === "project.pick").map((m) => m.items);
const tab = (id: string, x: object = {}) => ({ id, url: `https://${id}.test/`, title: id.toUpperCase(), pinned: false, private: false, agent: false, lastActive: 1, ...x });
const open = (list: ReturnType<typeof tab>[], groups: object[] = []) => { S.tabs.value = { tabs: list, groups, activeId: list[0]?.id ?? null, rev: 1 } as never; };

describe("a link on the page", () => {
  const menu = async (linkUrl: string, x: object = {}) => {
    open([tab("a", x)]);
    pages.pages.value = { a: { adapter: "system", engine: "system", wvId: "wv1", loadCompletion: 1 } } as never;
    const source = capturePageActionSource("a");
    if (!source) throw new Error("no source");
    const onClose = vi.fn();
    await show(<PageContextMenu key={`${linkUrl}${JSON.stringify(x)}`} menu={{ tabId: "a", source, x: 10, y: 10, pageX: 10, pageY: 10, hit: { linkUrl } }} onClose={onClose} />);
    return onClose;
  };
  it("goes by its address, right after Read link later, and opens nothing", async () => {
    const onClose = await menu("https://b.test/x?token=s3");
    const words = rows().map((r) => r.querySelector(".t")?.textContent);
    expect(words.indexOf("Add to project…")).toBe(words.indexOf("Read link later") + 1);
    expect(words.length).toBeLessThanOrEqual(10);
    await press(row());
    expect(asked()).toEqual([[{ url: "https://b.test/x", title: "b.test/x" }]]);
    expect(onClose).toHaveBeenCalledOnce();
    expect(S.tabs.value.tabs).toHaveLength(1);
  });
  it("is not offered on a mail link, in a private or an agent's tab, or while Mini does not offer it", async () => {
    await menu("mailto:v@b.test"); expect(row()).toBeUndefined();
    await menu("https://b.test/", { private: true }); expect(row()).toBeUndefined();
    await menu("https://b.test/", { agent: true }); expect(row()).toBeUndefined();
    setCanAddToProject(false);
    await menu("https://b.test/"); expect(row()).toBeUndefined();
  });
});

describe("the lists", () => {
  it("History offers it for a page the person visited, not for one an agent did, nor in a private tab", async () => {
    const list = [{ url: "https://a.test/", title: "Tram", visitedAt: Date.now(), by: "you" as const, profile: "project-birch" }, { url: "https://b.test/", title: "Run", visitedAt: Date.now() - 1, by: "agent" as const }];
    S.history.value = list; store.set("browser.history", list);
    await show(<HistoryPage onOpen={() => {}} />);
    await press(button("More for Run"), "More of the agent's visit"); expect(row()).toBeUndefined();
    await press(button("More for Tram"), "More");
    await press(row());
    expect(asked()).toEqual([[{ url: "https://a.test/", title: "Tram" }]]);
    expect(rows()).toEqual([]);
    await show(<HistoryPage key="p" onOpen={() => {}} viewer={{ private: true, agent: false }} />);
    await press(button("More for Tram"), "More"); expect(row()).toBeUndefined();
  });

  const marks = (n: number, folder: string | null = "f") => ({ folders: [{ id: "f", name: "Trip" }], items: Array.from({ length: n }, (_, i) => ({ id: `b${i}`, url: `https://m${i}.test/`, title: `Mark ${i}`, folder, addedAt: n - i })) });
  it("Bookmarks offers it for one, for the ticked ones and for a folder", async () => {
    S.bookmarks.value = marks(3) as never;
    await show(<BookmarksPage onOpen={() => {}} />);
    expect(button("Add to project…")).toBeUndefined(); // no folder is chosen
    await press(button("More for Mark 1"), "More"); await press(row());
    await press(button("Select")); expect(button("Add to project…")).toBeUndefined();
    await press(document.querySelector<HTMLElement>('[data-bookmark-id="b0"]') ?? undefined); await press(document.querySelector<HTMLElement>('[data-bookmark-id="b2"]') ?? undefined);
    await press(button("Add to project…")); await press(button("Done"));
    await press(buttons().find((b) => b.classList.contains("row") && b.textContent?.startsWith("Trip")), "the folder");
    await press(button("Add to project…"));
    expect(asked().map((a) => a.map((i: { title: string }) => i.title))).toEqual([["Mark 1"], ["Mark 0", "Mark 2"], ["Mark 0", "Mark 1", "Mark 2"]]);
  });
  it("says it when a folder has more than can go at once, and when some can't go at all", async () => {
    S.bookmarks.value = marks(60) as never;
    await show(<BookmarksPage onOpen={() => {}} />);
    const folder = () => buttons().find((b) => b.classList.contains("row") && b.textContent?.startsWith("Trip"));
    await press(folder()); await press(button("Add the first 50 to a project…"));
    expect(asked()[0]).toHaveLength(50);
    const few = marks(2); few.items[1] = { ...few.items[1], url: `https://m.test/${"x".repeat(2100)}` } as never;
    await act(async () => { S.bookmarks.value = few as never; await settle(); });
    await press(button("Add to project…"));
    expect(asked()[1]).toHaveLength(1);
    expect(toast).toHaveBeenLastCalledWith("1 of 2 is left out, because a project can't keep its address.");
  });

  it("Read later offers it in a row's menu", async () => {
    store.set("browser.readLater", { v: 1, items: [{ id: "l1", url: "https://a.test/story", title: "Story", addedAt: Date.now() }] });
    await L.loadReadLater();
    await show(<ReadLaterPage viewerId="v" onOpen={() => {}} onOpenTeam={() => {}} />);
    await press(button("More for Story"), "More"); await press(row());
    expect(asked()).toEqual([[{ url: "https://a.test/story", title: "Story" }]]);
    await show(<ReadLaterPage key="p" viewerId="v" viewerPrivate onOpen={() => {}} onOpenTeam={() => {}} />);
    await press(button("More for Story"), "More"); expect(row()).toBeUndefined();
  });
});

describe("the tab strip", () => {
  const menuOf = async (name: string) => {
    await act(async () => { [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.includes(name))?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); await settle(); });
    if (row("More…")) await press(row("More…"));
  };
  it("offers a tab, and its group with every page that can go, by their ids", async () => {
    const g = { group: "g" };
    open([tab("a", g), tab("b", g), tab("p", { ...g, private: true }), tab("r", { ...g, agent: true }), tab("n", { ...g, url: "mini://newtab" }), tab("z")], [{ id: "g", name: "Trip", color: "#123456", collapsed: false }]);
    await show(<TabStrip />);
    await menuOf("B"); await press(row("Add this group to a project…"));
    await menuOf("B"); await press(row());
    expect(asked().map((a) => a.map((i: { id: string }) => i.id))).toEqual([["a", "b"], ["b"]]);
    await menuOf("Z"); expect(row("Add this group to a project…")).toBeUndefined(); expect(row()).toBeDefined();
  });
  it("offers nothing on a private tab, or with one in front", async () => {
    open([tab("a", { private: true }), tab("b")]);
    await show(<TabStrip />);
    await menuOf("A"); expect(row()).toBeUndefined();
    await menuOf("B"); expect(row()).toBeUndefined();
  });
});
