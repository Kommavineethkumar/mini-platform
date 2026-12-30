// @vitest-environment happy-dom
// Notices and a web page (frame/Overlays.tsx `useOverPage`): a page is drawn above the window's own HTML, so a notice needs room made
// for it while the two overlap. The page may also come up under a notice that is there already: a request waits until it is answered.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { visibleFrames } from "../state/frames";
import { occlusionReasons } from "../state/occlusion";
import { layout, toast, toasts } from "../state/store";
import { Toasts } from "./Overlays";

let root: HTMLElement, host: HTMLElement;
/** Where the Browser's frame is: over the whole stage, or in a narrow pane on the left. */
let wide = true;
const box = (x: number, y: number, w: number, hh: number) => ({ left: x, top: y, width: w, height: hh, right: x + w, bottom: y + hh, x, y }) as DOMRect;
const held = () => occlusionReasons.value.includes("toast");
/** What the frame layer does when a view comes on screen or leaves it. */
const show = (on: boolean) => act(() => { if (on) delete host.dataset.hidden; else host.dataset.hidden = "1"; visibleFrames.value = new Set(on ? ["v_b"] : []); });

beforeEach(() => {
  vi.useFakeTimers();
  wide = true;
  host = document.createElement("div"); host.className = "fl-host"; host.dataset.hidden = "1";
  const page = document.createElement("iframe"); page.dataset.native = "1"; host.append(page); document.body.append(host);
  (page as unknown as { checkVisibility: () => boolean }).checkVisibility = () => !host.dataset.hidden;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this === page) return wide ? box(274, 48, 1006, 760) : box(274, 48, 400, 760);
    return this.classList.contains("mini-toasts") ? box(844, 700, 420, 104) : box(0, 0, 0, 0);
  });
  root = document.createElement("div"); document.body.append(root);
  toasts.value = [];
  act(() => { render(h(Toasts, {}), root); });
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); host.remove();
  toasts.value = []; visibleFrames.value = new Set(); layout.value = { mode: 1, items: [] };
  vi.useRealTimers(); vi.restoreAllMocks();
});

it("makes room for a notice that was there before the page was opened", () => {
  host.remove();
  act(() => { toast("Allow this?"); });
  expect(held()).toBe(false);
  document.body.append(host);
  show(true);
  expect(held()).toBe(true);
});

it("makes room for a notice when the page comes up under it, and lets the page be when it goes", () => {
  act(() => { toast("Allow this?"); });
  // The Browser waits hidden behind another app: it keeps its last place, and there is no page on screen to make room in.
  expect(held()).toBe(false);
  show(true);
  expect(held()).toBe(true);
  show(false);
  expect(held()).toBe(false);
  show(true);
  act(() => { toasts.value = []; });
  expect(held()).toBe(false);
});

it("follows a page that is moved away from under a notice, or under it", () => {
  show(true);
  act(() => { toast("Saved"); });
  expect(held()).toBe(true);
  wide = false;
  act(() => { layout.value = { ...layout.value, mode: 2 }; });
  act(() => { vi.advanceTimersByTime(500); });
  expect(held()).toBe(false);
  wide = true;
  act(() => { layout.value = { ...layout.value, mode: 1 }; });
  act(() => { vi.advanceTimersByTime(500); });
  expect(held()).toBe(true);
});
