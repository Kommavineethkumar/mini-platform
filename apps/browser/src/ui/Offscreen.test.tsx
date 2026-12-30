import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";

const pages = signal<any>({ a: { adapter: "offscreen", wvId: "wv1" } });
const tabs = signal<any>({ activeId: "a", tabs: [{ id: "a", url: "https://a.example/", title: "A" }] });
const hitTest = vi.fn(), send = vi.fn(), openView = vi.fn(), quietToast = vi.fn(), copyText = vi.fn(async () => true), openTab = vi.fn();
const splitTab = vi.fn();
const scope = { workspace: "fixture/engineering" };
const surface = { viewport: { width: 800, height: 600 } };
const bindInput = vi.fn(() => ({ unbind: vi.fn(), focus: vi.fn() }));
vi.mock("../pages", () => ({ pages, evalIn: vi.fn(async () => null), control: vi.fn(), inspectTab: vi.fn(), reopenTab: vi.fn() }));
vi.mock("../state", () => ({ tabs, settings: { value: {} } }));
const edit = vi.fn(async (_id: string, _action: string, _text?: string) => ({ text: "some words" }));
vi.mock("../webview", () => ({ wv: { hitTest, edit } }));
vi.mock("../engines/offscreen", () => ({ attachCanvas: vi.fn(), bindInput, focusSurface: vi.fn(), surfaceOf: () => surface }));
vi.mock("./common", () => ({ titleOf: (tab: any) => tab.title, Popup: ({ children, onClose }: { children: preact.ComponentChildren; onClose(): void }) => h("div", { onKeyDown: (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); } }, children) }));
vi.mock("../mini", () => ({ mini: { context: scope, intents: { send }, ui: { openView } } }));
vi.mock("../live", () => ({ quietToast }));
vi.mock("../tabActions", () => ({ copyText, openTab, splitTab }));
vi.mock("../siteLayoutLive", () => ({ editSite: vi.fn(), revertSite: vi.fn(), siteEditCount: () => 0 }));
const { PageActions } = await import("./PageActions");
const { PageContextMenu } = await import("./PageContextMenu");
const { OffscreenPages } = await import("./Offscreen");
let root: HTMLDivElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  hitTest.mockReset(); send.mockReset().mockResolvedValue({ ok: true }); openView.mockClear(); quietToast.mockClear(); copyText.mockClear(); openTab.mockClear(); splitTab.mockClear();
  pages.value = { a: { adapter: "offscreen", wvId: "wv1", loadCompletion: 1 } };
  tabs.value = { activeId: "a", tabs: [{ id: "a", url: "https://a.example/", title: "A" }] };
  scope.workspace = "fixture/engineering";
});
afterEach(() => { render(null, root); root.remove(); });

it("maps the context point to page pixels and includes the host hit result", async () => {
  const menu = vi.fn(); hitTest.mockResolvedValue({ linkUrl: "https://link.example/", selectionText: "Hello" });
  await act(async () => render(h(OffscreenPages, { shownId: "a", onContextMenu: menu }), root));
  const canvas = root.querySelector("canvas")!;
  canvas.getBoundingClientRect = () => ({ left: 10, top: 20, width: 400, height: 300 } as DOMRect);
  await act(async () => { canvas.dispatchEvent(new MouseEvent("contextmenu", { clientX: 110, clientY: 95, bubbles: true, cancelable: true })); });
  expect(hitTest).toHaveBeenCalledWith("wv1", 200, 150, false);
  await vi.waitFor(() => expect(menu).toHaveBeenCalledTimes(1));
  expect(menu).toHaveBeenCalledWith(expect.objectContaining({ tabId: "a", x: 110, y: 95, pageX: 200, pageY: 150, hit: { linkUrl: "https://link.example/", selectionText: "Hello" } }));
});
it("opens a fallback menu within 250ms when the page is busy", async () => {
  const menu = vi.fn(); hitTest.mockReturnValue(new Promise(() => {}));
  await act(async () => render(h(OffscreenPages, { shownId: "a", onContextMenu: menu }), root));
  await act(async () => {
    root.querySelector("canvas")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 270));
  });
  expect(menu).toHaveBeenCalledWith(expect.objectContaining({ hit: {} }));
});
it("blocks context interactions and announces unavailable input while the agent drives", async () => {
  const menu = vi.fn();
  await act(async () => render(h(OffscreenPages, { shownId: "a", interactive: false, onContextMenu: menu }), root));
  const canvas = root.querySelector("canvas");
  if (!canvas) throw new Error("Expected the page canvas.");
  expect(canvas.getAttribute("aria-label")).toBe("Page: A. Page input is unavailable.");
  canvas.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  expect(menu).not.toHaveBeenCalled(); expect(hitTest).not.toHaveBeenCalled();
  expect(root.querySelector("textarea")!.disabled).toBe(true);
  expect(bindInput).toHaveBeenLastCalledWith(surface, expect.anything(), expect.anything(), false);

  await act(async () => render(h(OffscreenPages, { shownId: "a", interactive: true, onContextMenu: menu }), root));
  expect(root.querySelector("canvas")).toBe(canvas);
  expect(canvas.getAttribute("aria-label")).toBe("Page: A. Click it to type into the page.");
  expect(root.querySelector("textarea")!.disabled).toBe(false);
  expect(bindInput).toHaveBeenLastCalledWith(surface, expect.anything(), expect.anything(), true);
  expect(menu).not.toHaveBeenCalled(); expect(hitTest).not.toHaveBeenCalled();
});

it("leaves a right-click the page took to the page, and opens the menu for a key", async () => {
  const menu = vi.fn(); hitTest.mockResolvedValue({ menuTaken: true });
  await act(async () => render(h(OffscreenPages, { shownId: "a", onContextMenu: menu }), root));
  dispatchMenu(root);
  await vi.waitFor(() => expect(hitTest).toHaveBeenCalledTimes(1));
  await new Promise((r) => setTimeout(r, 0));
  expect(menu).not.toHaveBeenCalled();
  hitTest.mockResolvedValue({ linkUrl: "https://link.example/" });
  root.querySelector("textarea")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(menu).toHaveBeenCalledWith(expect.objectContaining({ pageX: 24, pageY: 24, hit: { linkUrl: "https://link.example/" } })));
});
it("has the editing rows in a text field, and no Back or Reload", async () => {
  const at = { tabId: "a", x: 0, y: 0, pageX: 1, pageY: 1 };
  const { capturePageActionSource } = await import("../integrations");
  const open = (hit: object) => act(async () => { const source = capturePageActionSource("a"); render(null, root); if (source) render(h(PageContextMenu, { menu: { ...at, source, hit }, onClose: vi.fn() }), root); });
  const row = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent?.startsWith(name));
  await open({ isEditable: true });
  expect(["Back", "Reload"].map(row)).toEqual([undefined, undefined]);
  expect(row("Cut")?.matches(":disabled, [aria-disabled=true]")).toBe(true);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText: async () => "from elsewhere" } });
  await act(async () => { row("Paste")?.click(); });
  await vi.waitFor(() => expect(edit).toHaveBeenCalledWith("wv1", "paste", "from elsewhere"));
  await open({ isEditable: true, selectionText: "some words" });
  await act(async () => { row("Cut")?.click(); });
  await vi.waitFor(() => expect(copyText).toHaveBeenCalledWith("some words"));
  expect(edit).toHaveBeenCalledWith("wv1", "cut");
  await open({ isEditable: true });
  await act(async () => { row("Select all")?.click(); });
  await vi.waitFor(() => expect(edit).toHaveBeenCalledWith("wv1", "selectAll"));
});

const dispatchMenu = (target: ParentNode) => {
  target.querySelector("canvas")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
};

it("drops a delayed hit test after the same-address document reloads", async () => {
  const menu = vi.fn();
  let finish!: (hit: { selectionText: string }) => void;
  hitTest.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  await act(async () => render(h(OffscreenPages, { shownId: "a", onContextMenu: menu }), root));
  await act(() => { dispatchMenu(root); });
  expect(hitTest).toHaveBeenCalledOnce();
  pages.value = { a: { ...pages.value.a, loadCompletion: 2 } };
  await act(async () => { finish({ selectionText: "Old selection" }); await new Promise(r => setTimeout(r, 0)); });
  expect(menu).not.toHaveBeenCalled();
});

it("does not show a delayed context menu from a tab that is no longer selected", async () => {
  const menu = vi.fn();
  let finish!: (hit: { selectionText: string }) => void;
  hitTest.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  await act(async () => render(h(OffscreenPages, { shownId: "a", onContextMenu: menu }), root));
  await act(() => { dispatchMenu(root); });
  expect(hitTest).toHaveBeenCalledOnce();
  tabs.value = { ...tabs.value, activeId: "b", tabs: [...tabs.value.tabs, { id: "b", url: "https://b.example/", title: "B" }] };
  await act(async () => { finish({ selectionText: "Previous tab selection" }); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(menu).not.toHaveBeenCalled();
});

it.each(["same-address reload", "workspace change", "current visit"])("keeps an open context menu's selection bound to its source (%s)", async (change) => {
  const menu = vi.fn(), close = vi.fn();
  hitTest.mockResolvedValue({ selectionText: "Deliberately selected text" });
  await act(async () => render(h(OffscreenPages, { shownId: "a", onContextMenu: menu }), root));
  await act(async () => { dispatchMenu(root); });
  await vi.waitFor(() => expect(menu).toHaveBeenCalledOnce());
  await act(async () => render(h(PageContextMenu, { menu: menu.mock.calls[0][0], onClose: close }), root));
  const ask = [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === "Ask the agent about the selection")!;
  if (change === "same-address reload") pages.value = { a: { ...pages.value.a, loadCompletion: 2 } };
  if (change === "workspace change") scope.workspace = "fixture/design";
  await act(async () => { ask.click(); });
  expect(close).toHaveBeenCalledOnce();
  if (change === "current visit") {
    expect(send).toHaveBeenCalledExactlyOnceWith({ beside: true, intent: "ask.agent", data: { prompt: "Explain this selection from A",
      attachments: [{ kind: "page", title: "A", url: "https://a.example/", text: "Deliberately selected text" }] } });
  } else {
    expect(send).not.toHaveBeenCalled();
    expect(quietToast).toHaveBeenCalledWith("The page or workspace changed. Select the content again.");
  }
});

it("accepts one direct action per page menu, then accepts an action on a newly opened menu", async () => {
  const menu = vi.fn(), close = vi.fn();
  hitTest.mockResolvedValue({ linkUrl: "https://link.example/" });
  await act(async () => render(h(OffscreenPages, { shownId: "a", onContextMenu: menu }), root));
  await act(async () => dispatchMenu(root));
  await vi.waitFor(() => expect(menu).toHaveBeenCalledOnce());
  const first = menu.mock.calls[0][0];
  const item = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text)!;
  await act(async () => render(h(PageContextMenu, { menu: first, onClose: close }), root));
  await act(async () => { item("Open link in new tab").click(); item("Open link in new tab").click(); item("Copy link address").click(); });
  expect(close).toHaveBeenCalledOnce();
  expect(openTab).toHaveBeenCalledExactlyOnceWith("https://link.example/", { after: "a", parentId: "a", private: false });
  expect(copyText).not.toHaveBeenCalled();
  await act(async () => render(h(PageContextMenu, { menu: { ...first }, onClose: close }), root));
  await act(async () => item("Copy link address").click());
  expect(close).toHaveBeenCalledTimes(2);
  expect(copyText).toHaveBeenCalledExactlyOnceWith("https://link.example/", expect.any(Function));
});

it("a link or image opened from the page menu remembers the tab it came from (Kin opener)", async () => {
  const menu = vi.fn(), close = vi.fn();
  hitTest.mockResolvedValue({ linkUrl: "https://link.example/", srcUrl: "https://img.example/a.png", mediaType: "image" });
  await act(async () => render(h(OffscreenPages, { shownId: "a", onContextMenu: menu }), root));
  await act(async () => dispatchMenu(root));
  await vi.waitFor(() => expect(menu).toHaveBeenCalledOnce());
  const item = (text: string) => { const b = [...root.querySelectorAll("button")].find(x => x.textContent?.trim() === text); if (!b) throw new Error(`no menu item ${text}`); return b; };
  for (const [label, url] of [["Open link in new tab", "https://link.example/"], ["Open link in split pane", "https://link.example/"], ["Open image in new tab", "https://img.example/a.png"]] as const) {
    openTab.mockClear().mockResolvedValue("new");
    await act(async () => render(h(PageContextMenu, { menu: { ...menu.mock.calls[0][0] }, onClose: close }), root));
    // The split pane and image address rows wait behind More… (a fresh menu starts at rest).
    if (label === "Open link in split pane" || label === "Open image in new tab") await act(async () => item("More…").click());
    await act(async () => item(label).click());
    await vi.waitFor(() => expect(openTab).toHaveBeenCalledOnce());
    expect(openTab.mock.calls[0]).toEqual([url, expect.objectContaining({ after: "a", parentId: "a" })]);
  }
});

it("shares the context menu action lock with its Agent and Notes items", async () => {
  const menu = vi.fn(), close = vi.fn();
  hitTest.mockResolvedValue({ linkUrl: "https://link.example/", selectionText: "Reviewed selection" });
  await act(async () => render(h(OffscreenPages, { shownId: "a", onContextMenu: menu }), root));
  await act(async () => dispatchMenu(root));
  await vi.waitFor(() => expect(menu).toHaveBeenCalledOnce());
  await act(async () => render(h(PageContextMenu, { menu: menu.mock.calls[0][0], onClose: close }), root));
  const item = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text)!;
  await act(async () => item("More…").click());
  await act(async () => { item("Ask the agent about the selection").click(); item("Save selection to Notes").click(); item("Open link in new tab").click(); });
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0]).toMatchObject({ intent: "ask.agent" });
  expect(openTab).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});

it("accepts one toolbar page action before closing, and one after an explicit reopen", async () => {
  const close = vi.fn();
  const item = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text)!;
  const show = (key: string) => act(async () => render(h(PageActions, { key, tabId: "a", selection: "Reviewed selection", onDone: close }), root));
  await show("first-opening");
  await act(async () => {
    item("Ask the agent about the selection").click();
    item("Ask the agent about the selection").click();
    item("Save selection to Notes").click();
  });
  expect(close).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledExactlyOnceWith({ beside: true, intent: "ask.agent", data: {
    prompt: "Explain this selection from A",
    attachments: [{ kind: "page", title: "A", url: "https://a.example/", text: "Reviewed selection" }],
  } });
  await show("second-opening");
  await act(async () => item("Save selection to Notes").click());
  expect(close).toHaveBeenCalledTimes(2);
  // "Save selection to Notes" opens Notes' capture sheet with the reviewed selection; the Browser itself saves nothing.
  expect(send).toHaveBeenCalledTimes(1);
  expect(openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ app: "dev.mini.notes", view: "capture", params: expect.objectContaining({ capture: expect.objectContaining({ selection: "Reviewed selection" }) }) }));
});

it.each(["same-address reload", "workspace change", "tab change"])("refuses a stale toolbar menu after %s", async (changed) => {
  const close = vi.fn();
  const show = (key: string) => act(async () => render(h(PageActions, { key, tabId: "a", selection: "Reviewed selection", onDone: close }), root));
  const ask = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Ask the agent about the selection")!;
  await show("old");
  if (changed === "same-address reload") pages.value = { a: { ...pages.value.a, loadCompletion: 2 } };
  if (changed === "workspace change") scope.workspace = "fixture/design";
  if (changed === "tab change") tabs.value = { ...tabs.value, activeId: "other" };
  await act(async () => ask().click());
  expect(close).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
  expect(quietToast).toHaveBeenCalledWith("The page or workspace changed. Select the content again.");
  tabs.value = { ...tabs.value, activeId: "a" };
  await show("fresh");
  await act(async () => ask().click());
  expect(send).toHaveBeenCalledTimes(1);
});

it.each(["Open link in new tab", "Ask the agent about the selection"])("retires %s as soon as the popover requests dismissal", async action => {
  const menu = vi.fn(), close = vi.fn();
  hitTest.mockResolvedValue({ linkUrl: "https://link.example/", selectionText: "Reviewed selection" });
  await act(async () => render(h(OffscreenPages, { shownId: "a", onContextMenu: menu }), root));
  await act(async () => dispatchMenu(root));
  await vi.waitFor(() => expect(menu).toHaveBeenCalledOnce());
  const first = menu.mock.calls[0][0];
  const item = (text: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text);
    if (!found) throw new Error(`Missing ${text} action`);
    return found;
  };
  await act(async () => render(h(PageContextMenu, { menu: first, onClose: close }), root));
  await act(async () => {
    const old = item(action);
    old.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    old.click();
  });
  expect(openTab).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
  await act(async () => render(h(PageContextMenu, { menu: { ...first }, onClose: close }), root));
  await act(async () => item("Copy link address").click());
  expect(copyText).toHaveBeenCalledExactlyOnceWith("https://link.example/", expect.any(Function));
  expect(close).toHaveBeenCalledTimes(2);
});

it.each(["workspace changes", "another active tab", "switched away and back", "source stays current"])("splits a new link tab only while its source still owns the pane (%s)", async (change) => {
  const menu = vi.fn();
  hitTest.mockResolvedValue({ linkUrl: "https://link.example/" });
  await act(async () => render(h(OffscreenPages, { shownId: "a", onContextMenu: menu }), root));
  await act(async () => dispatchMenu(root));
  await vi.waitFor(() => expect(menu).toHaveBeenCalledOnce());
  let opened = (_id: string) => {};
  openTab.mockReturnValueOnce(new Promise<string>(resolve => { opened = resolve; }));
  await act(async () => render(h(PageContextMenu, { menu: menu.mock.calls[0][0], onClose: vi.fn() }), root));
  await act(async () => [...root.querySelectorAll("button")].find(node => node.textContent?.trim() === "More…")?.click());
  const split = [...root.querySelectorAll("button")].find(node => node.textContent?.trim() === "Open link in split pane");
  if (!split) throw new Error("Missing split pane action");
  await act(async () => split.click());
  expect(openTab).toHaveBeenCalledExactlyOnceWith("https://link.example/", {
    after: "a", parentId: "a", private: false, activate: false,
  });
  if (change === "workspace changes") scope.workspace = "fixture/new-workspace";
  if (change === "another active tab" || change === "switched away and back") {
    await act(() => {
      tabs.value = { activeId: "b", tabs: [...tabs.peek().tabs, { id: "b", url: "https://other.fixture.invalid/", title: "B" }] };
      if (change === "switched away and back") tabs.value = { ...tabs.peek(), activeId: "a" };
    });
    expect(tabs.peek().tabs.some((row: { id: string }) => row.id === "a")).toBe(true);
  }
  await act(async () => opened("opened-background-tab"));
  if (change === "source stays current") expect(splitTab).toHaveBeenCalledExactlyOnceWith("opened-background-tab");
  else expect(splitTab).not.toHaveBeenCalled();
  expect(openTab).toHaveBeenCalledOnce();
  if (change === "another active tab" || change === "switched away and back") {
    expect(quietToast).toHaveBeenCalledExactlyOnceWith("Link kept in a background tab. It wasn’t opened in a split pane.");
  }
});
