// @vitest-environment happy-dom
// "Take notes beside this" is a place tab data leaves the Browser: a private tab is refused before anything of it is read and
// has no row, and a public page hands over its address, its title and the chosen words alone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";

const pages = signal<Record<string, unknown>>({ pub: { wvId: "wv1", loadCompletion: 1 }, priv: { wvId: "wv2", loadCompletion: 1 } });
const tabs = signal<{ tabs: Record<string, unknown>[]; activeId?: string }>({ tabs: [] });
const openView = vi.fn(), toast = vi.fn(), quietToast = vi.fn();
const call = vi.fn(async (action: string, input: { key?: string }): Promise<unknown> => (action === "notes.beside.find.v1"
  ? { keys: ["page:public.example/post?page=2"], ...(input.key ? { note: { id: "n1", title: "Harbour" } } : {}) } : { status: "added", note: { id: "n1", title: "Harbour" }, undo: "u" }));
vi.mock("./pages", () => ({ pages, evalIn: vi.fn(), control: vi.fn(), inspectTab: vi.fn(), reopenTab: vi.fn() }));
vi.mock("./mini", () => ({ mini: { context: { workspace: "w" }, call, actions: { list: async () => [] }, on: vi.fn(() => () => {}), ui: { openView, toast, toastError: vi.fn() } }, isVisible: () => true }));
vi.mock("./state", () => ({ tabs, settings: { value: {}, peek: () => ({}) } }));
vi.mock("./live", () => ({ quietToast }));
vi.mock("./tabActions", () => ({ copyText: vi.fn(), openTab: vi.fn(), splitTab: vi.fn() }));
vi.mock("./shell", () => ({ postShell: vi.fn() }));
vi.mock("./siteLayoutLive", () => ({ editSite: vi.fn(), revertSite: vi.fn(), siteEditCount: () => 0 }));
vi.mock("./ui/common", () => ({ Popup: ({ children }: { children: preact.ComponentChildren }) => h("div", { role: "menu" }, children) }));
const { addToNote, readingOfTab, resetReadingNote, takeNotesBeside } = await import("./readingNote");
const { compareCards } = await import("./readingTableStart");
const { PageContextMenu } = await import("./ui/PageContextMenu");
const { capturePageActionSource } = await import("./integrations");

let read: string[] = [], root: HTMLDivElement;
beforeEach(() => {
  vi.clearAllMocks(); resetReadingNote(); read = [];
  root = document.createElement("div"); document.body.append(root);
  const priv = { id: "priv", url: "https://private.example/diary", title: "MARKER", private: true };
  tabs.value = { activeId: "pub", tabs: [
    { id: "pub", url: "https://public.example/post?page=2#c", title: "Post", profile: "MARKER" },
    new Proxy(priv, { get: (t, k) => { read.push(String(k)); return t[k as keyof typeof t]; } }), { id: "start", url: "mini://newtab", title: "New tab" },
  ] };
});
afterEach(() => { render(null, root); root.remove(); });
const labels = () => [...root.querySelectorAll("button")].map((b) => b.textContent?.trim() ?? "");
const menu = async (tabId: string, selectionText?: string) => {
  const source = capturePageActionSource(tabId) as NonNullable<ReturnType<typeof capturePageActionSource>>;
  await act(async () => { render(h(PageContextMenu, { menu: { tabId, source, x: 1, y: 1, pageX: 1, pageY: 1, hit: { selectionText } as never }, onClose: vi.fn() }), root); });
  await tick();
};
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const press = (label: string) => act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label)?.click(); await new Promise((r) => setTimeout(r, 5)); });

describe("a private tab", () => {
  it("is refused before its address or title is read", async () => {
    takeNotesBeside("priv"); await addToNote("priv", "words");
    expect(quietToast.mock.calls).toEqual([["Private pages are not shared with other apps."], ["Private pages are not shared with other apps."]]);
    expect(read.filter((k) => k !== "id" && k !== "private")).toEqual([]);
    expect(call).not.toHaveBeenCalled(); expect(openView).not.toHaveBeenCalled();
  });
  it("has neither row, and Notes is not asked", async () => {
    await menu("priv", "secret words"); await press("More…");
    expect(labels()).toContain("Save page to Notes");
    expect(labels()).not.toContain("Take notes beside this");
    expect(labels().some((l) => l.startsWith("Add to “"))).toBe(false);
    expect(call).not.toHaveBeenCalled();
  });
});

describe("a page", () => {
  it("opens its note from More…, with the address and title alone", async () => {
    await menu("pub"); await press("More…"); await press("Take notes beside this");
    expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.notes", view: "beside", slot: "pane", params: { url: "https://public.example/post?page=2", title: "Post", at: expect.any(Number) } });
  });
  it("offers its note for selected words at rest, and hands them over on the press", async () => {
    await menu("pub", "high water");
    expect(labels()).toContain("Add to “Harbour”");
    await press("Add to “Harbour”");
    expect(call.mock.calls.at(-1)).toEqual(["notes.beside.add.v1", { reading: { url: "https://public.example/post?page=2", title: "Post" }, text: "high water" }]);
    expect(toast).toHaveBeenCalledExactlyOnceWith("Added to “Harbour”", "Undo add", "Open note");
  });
  it("adds nothing once the tab shows another page, and is none for a page that is not on the web or an agent's tab", async () => {
    const source = capturePageActionSource("pub");
    tabs.value = { ...tabs.value, tabs: tabs.value.tabs.map((t) => (t.id === "pub" ? { ...t, url: "https://public.example/other" } : t)) };
    await addToNote("pub", "words", source);
    expect(call).not.toHaveBeenCalled();
    expect(readingOfTab({ url: "mini://newtab" })).toBeNull();
    expect(readingOfTab({ url: "https://a.example/", agent: true })).toBeNull();
  });
  it("offers a reading table with a row for the page, which opens beside with the words", async () => {
    call.mockImplementation(async (_a: string, input: { key?: string }) => ({ keys: [], tables: ["page:public.example/post?page=2"], ...(input.key ? { table: { id: "t1", title: "Papers", team: "Design" } } : {}) }));
    await menu("pub", "high water");
    await press("Add to “Papers” (shared)…");
    expect(openView).toHaveBeenCalledExactlyOnceWith({ app: "dev.mini.notes", view: "beside", slot: "pane", params: { noteId: "t1", mode: "preview", table: { at: expect.any(Number), add: { reading: { url: "https://public.example/post?page=2", title: "Post" }, words: "high water" } } } });
    openView.mockClear();
    await addToNote("priv", "secret", undefined, true);
    expect(openView).not.toHaveBeenCalled();
  });
  it("starts one from a collection's pages, each once, with nothing that can carry a session", async () => {
    const card = (id: string, url: string, title = "") => ({ id, kind: "page" as const, url, title, addedAt: 1 });
    expect(compareCards([card("1", "https://a.example/x?token=s#p", "A"), card("2", "https://a.example/x?token=s", "A again"), card("3", "https://b.example/")])).toBe(true);
    expect(openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ params: { table: { at: expect.any(Number), start: { pick: false, sources: [{ kind: "page", url: "https://a.example/x", title: "A" }, { kind: "page", url: "https://b.example/" }] } } } }));
  });
});
