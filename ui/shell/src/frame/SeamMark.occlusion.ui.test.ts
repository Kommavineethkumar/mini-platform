// @vitest-environment happy-dom
// Living seams over native pages: the drawn seam holds occlusion so its count and ledger show above a native page, only
// while it is over one; at rest only where the desktop lifts the shell (macOS), and never in a way that keeps pictures up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { SeamMark } from "./SeamMark";
import { labSeams, resetLabsForTest } from "../state/labs";
import { desktopHeld, liftRefused, measureOverlays, occlude, occlusionReasons, snapshots } from "../state/occlusion";
import type { DividerSeam } from "../state/seamDivider";

const seam: DividerSeam = { index: 0, left: "a", right: "n", count: 3, ltr: 3, rtl: 0, lastAt: Date.UTC(2026, 11, 9, 10, 42), kinds: { share: 2, drop: 1 }, contents: { link: 2, file: 1 } };
type Win = Window & { __MINI__?: { desktop?: boolean; platform?: string }; ipc?: { postMessage(s: string): void } };
let root: HTMLElement;
let page: HTMLIFrameElement | null;

const rect = (left: number, top: number, width: number, height: number) => ({ x: left, y: top, left, top, right: left + width, bottom: top + height, width, height, toJSON: () => ({}) }) as DOMRect;

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("seam-badge")) return rect(589, 48, 22, 20);
    if (this.classList.contains("seam-ledger")) return this.hidden ? rect(0, 0, 0, 0) : rect(616, 48, 240, 60);
    if (this.matches("iframe[data-native]")) return rect(600, 40, 600, 600);
    return rect(0, 0, 0, 0);
  });
  root = document.createElement("div"); document.body.append(root);
  page = null;
  labSeams.value = true;
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); page?.remove();
  const w = window as Win;
  delete w.__MINI__; delete w.ipc;
  liftRefused.value = false; desktopHeld.value = false; snapshots.value = null;
  resetLabsForTest();
  vi.restoreAllMocks();
});

const nativePage = () => { page = document.createElement("iframe"); page.setAttribute("data-native", "1"); document.body.append(page); };
const macDesktop = () => { const w = window as Win; w.__MINI__ = { desktop: true, platform: "macos" }; w.ipc = { postMessage: () => {} }; };
const show = () => act(() => render(h(SeamMark, { seam, leftName: "Browser", rightName: "Notes", style: {} }), root));
const mark = () => root.querySelector<HTMLElement>(".seam-mark")!;
const badge = () => root.querySelector<HTMLButtonElement>(".seam-badge")!;
const seamHolds = () => occlusionReasons.value.filter((r) => r === "seam").length;

describe("the drawn seam over native pages", () => {
  it("holds nothing when no native page is under it, even with the ledger open", () => {
    show();
    act(() => badge().focus());
    expect(root.querySelector<HTMLElement>(".seam-ledger")!.hidden).toBe(false);
    expect(seamHolds()).toBe(0);
    expect(mark().hasAttribute("data-over-pages")).toBe(false);
  });

  it("outside a lifting desktop: no hold at rest, a hold while the ledger is open, drawn above the pictures", () => {
    nativePage();
    show();
    expect(seamHolds()).toBe(0); // a lasting hold would turn the pages into pictures for as long as the seam is drawn
    act(() => badge().focus());
    expect(seamHolds()).toBe(1);
    expect(mark().hasAttribute("data-over-pages")).toBe(true);
    act(() => badge().blur());
    expect(seamHolds()).toBe(0);
    expect(mark().hasAttribute("data-over-pages")).toBe(false);
  });

  it("on the macOS desktop: holds at rest so the count shows over the live page", () => {
    macDesktop(); nativePage();
    show();
    expect(seamHolds()).toBe(1);
    act(() => badge().focus());
    expect(seamHolds()).toBe(1); // one hold, opening the ledger joins the lift
    act(() => badge().blur());
    expect(seamHolds()).toBe(1);
  });

  it("lets go when an overlay that needs pictures holds, and comes back only once occlusion is quiet", () => {
    macDesktop(); nativePage();
    show();
    expect(seamHolds()).toBe(1);
    let release!: () => void;
    act(() => { release = occlude("app:dev.mini.browser"); });
    expect(occlusionReasons.value).toEqual(["app:dev.mini.browser"]);
    act(() => { desktopHeld.value = true; release(); });
    expect(seamHolds()).toBe(0); // the desktop still holds (release delay): re-holding now would keep its pictures up
    act(() => { desktopHeld.value = false; });
    expect(seamHolds()).toBe(1);
  });

  it("never holds at rest once the desktop answered a lift with pictures", () => {
    macDesktop(); nativePage();
    liftRefused.value = true;
    show();
    expect(seamHolds()).toBe(0);
  });

  it("releases its hold when it is no longer drawn", () => {
    macDesktop(); nativePage();
    show();
    expect(seamHolds()).toBe(1);
    act(() => render(null, root));
    expect(seamHolds()).toBe(0);
  });
});

describe("its boxes while the shell is lifted", () => {
  it("the count and the open ledger are reported, a closed ledger is not", () => {
    show();
    const closed = measureOverlays(document, null);
    expect(closed.rects).toEqual([{ x: 589, y: 48, w: 22, h: 20, r: 0 }]);
    act(() => badge().focus());
    const open = measureOverlays(document, document.activeElement);
    expect(open.rects).toEqual([{ x: 589, y: 48, w: 22, h: 20, r: 0 }, { x: 616, y: 48, w: 240, h: 60, r: 0 }]);
    expect(open.keyboard).toBe(true); // the focused count holds the keyboard, so keys reach the shell, not the page
  });
});
