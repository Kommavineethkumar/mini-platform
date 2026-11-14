import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";

const pages = signal<any>({ a: { adapter: "offscreen", wvId: "wv1" } });
const tabs = signal<any>({ tabs: [{ id: "a", url: "https://a.example/", title: "A" }] });
const hitTest = vi.fn();
const surface = { viewport: { width: 800, height: 600 } };
const bindInput = vi.fn(() => ({ unbind: vi.fn(), focus: vi.fn() }));
vi.mock("../pages", () => ({ pages }));
vi.mock("../state", () => ({ tabs }));
vi.mock("../webview", () => ({ wv: { hitTest } }));
vi.mock("../engines/offscreen", () => ({ attachCanvas: vi.fn(), bindInput, focusSurface: vi.fn(), surfaceOf: () => surface }));
vi.mock("./common", () => ({ titleOf: (tab: any) => tab.title }));
const { OffscreenPages } = await import("./Offscreen");
let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); hitTest.mockReset(); });
afterEach(() => { render(null, root); root.remove(); });

it("maps the context point to page pixels and includes the host hit result", async () => {
  const menu = vi.fn(); hitTest.mockResolvedValue({ linkUrl: "https://link.example/", selectionText: "Hello" });
  await act(async () => render(h(OffscreenPages, { shownId: "a", onContextMenu: menu }), root));
  const canvas = root.querySelector("canvas")!;
  canvas.getBoundingClientRect = () => ({ left: 10, top: 20, width: 400, height: 300 } as DOMRect);
  await act(async () => { canvas.dispatchEvent(new MouseEvent("contextmenu", { clientX: 110, clientY: 95, bubbles: true, cancelable: true })); });
  expect(hitTest).toHaveBeenCalledWith("wv1", 200, 150);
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
it("blocks context interactions and keyboard binding while the agent drives", async () => {
  const menu = vi.fn();
  await act(async () => render(h(OffscreenPages, { shownId: "a", interactive: false, onContextMenu: menu }), root));
  root.querySelector("canvas")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  expect(menu).not.toHaveBeenCalled(); expect(hitTest).not.toHaveBeenCalled();
  expect(root.querySelector("textarea")!.disabled).toBe(true);
  expect(bindInput).toHaveBeenLastCalledWith(surface, expect.anything(), expect.anything(), false);
});
