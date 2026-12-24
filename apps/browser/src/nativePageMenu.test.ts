// @vitest-environment happy-dom
// The page menu on a page the built-in engine draws: what it opens with (nativePageMenu.ts).
import { beforeEach, expect, it, vi } from "vitest";
import type { WebviewEvent } from "./webview";

const h = vi.hoisted(() => ({ evalIn: vi.fn(), words: vi.fn(), active: "t1", same: true }));
vi.mock("./pages", () => ({ evalIn: h.evalIn }));
vi.mock("./state", () => ({ tabs: { peek: () => ({ activeId: h.active }) } }));
vi.mock("./integrations", () => ({ capturePageActionSource: (tabId: string) => ({ tabId, wvId: "wv1" }), isCurrentPageActionSource: () => h.same, readPageSelection: h.words }));
import { KEY_POINT_SCRIPT, nativePageMenu } from "./nativePageMenu";

const rect = { left: 100, top: 50, width: 400, height: 300 };
const ev = (more: Partial<WebviewEvent>): WebviewEvent => ({ type: "webview.event", id: "wv1", event: "contextMenu", vw: 800, vh: 600, ...more });
beforeEach(() => { h.evalIn.mockReset(); h.words.mockReset(); h.active = "t1"; h.same = true; });

it("opens where the pointer was, on a zoomed page too, with the link and the picture there", async () => {
  const menu = await nativePageMenu("t1", ev({ x: 200, y: 100, linkUrl: "https://a.example/", srcUrl: "https://a.example/p.png", mediaType: "image" }), rect);
  expect(menu).toMatchObject({ tabId: "t1", x: 200, y: 100, pageX: 200, pageY: 100, hit: { linkUrl: "https://a.example/", srcUrl: "https://a.example/p.png", mediaType: "image" } });
  expect(h.words).not.toHaveBeenCalled();
});

it("reads the selected words, and opens without them when the page is busy", async () => {
  h.words.mockResolvedValueOnce("the tide");
  expect((await nativePageMenu("t1", ev({ x: 1, y: 1, selected: true }), rect))?.hit).toEqual({ selectionText: "the tide" });
  h.words.mockReturnValueOnce(new Promise(() => {}));
  expect((await nativePageMenu("t1", ev({ x: 1, y: 1, selected: true }), rect))?.hit).toEqual({});
});

it("opens at what has focus when a key asked for it, else at the top of the page", async () => {
  h.evalIn.mockResolvedValueOnce({ x: 40, y: 80 });
  expect(await nativePageMenu("t1", ev({ byKey: true }), rect)).toMatchObject({ pageX: 40, pageY: 80, x: 120, y: 90 });
  expect(h.evalIn).toHaveBeenCalledWith("t1", KEY_POINT_SCRIPT);
  h.evalIn.mockResolvedValueOnce(null);
  expect(await nativePageMenu("t1", ev({ byKey: true }), rect)).toMatchObject({ pageX: 24, pageY: 24 });
});

it("does not open for another tab's page, or once the page has changed", async () => {
  expect(await nativePageMenu("t1", ev({ x: 1, y: 1, id: "old" }), rect)).toBeNull();
  h.active = "t2";
  expect(await nativePageMenu("t1", ev({ x: 1, y: 1 }), rect)).toBeNull();
  h.active = "t1"; h.same = false;
  expect(await nativePageMenu("t1", ev({ x: 1, y: 1 }), rect)).toBeNull();
  expect(await nativePageMenu("t1", ev({ x: 1, y: 1 }), null)).toBeNull();
});

it("finds the place of the focused control in the page", () => {
  const b = document.body.appendChild(document.createElement("button"));
  b.getBoundingClientRect = () => ({ left: 30, right: 90, top: 10, bottom: 34, width: 60, height: 24 }) as DOMRect;
  const run = () => new Function(`return ${KEY_POINT_SCRIPT}`)() as unknown;
  expect(run()).toBeNull();
  b.focus();
  expect(run()).toEqual({ x: 32, y: 32 });
  b.remove();
});
