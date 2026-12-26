// @vitest-environment happy-dom
// The "Current tab" chip and the reveal of a new background tab, on the real Sidebar. happy-dom lays nothing out, so the
// observer is a stub the test feeds with the selected row's box; the CSS side is checked in current-tab-chip.browser.mjs.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, focusedId, layout, sidebarSheet, winW } from "../../state/store";
import { DEFAULT_LAYOUT, folded, now, sidebarEntries, sidebarLayout, sidebarLoaded } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { glanceManual } from "../../state/glanceSafeStore";
import { labGlance } from "../../state/labSignals";
import { sbDrag } from "./dnd";
import { Sidebar } from "../Sidebar";
import { must } from "../../testSupport";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

const OPENED = Date.now();
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, lastActiveAt: OPENED, ...extra });

class FakeObserver {
  static all: FakeObserver[] = [];
  targets: Element[] = [];
  constructor(readonly cb: IntersectionObserverCallback, readonly init?: IntersectionObserverInit) { FakeObserver.all.push(this); }
  observe(el: Element) { this.targets.push(el); }
  disconnect() { this.targets = []; FakeObserver.all = FakeObserver.all.filter((o) => o !== this); }
  unobserve() {}
  takeRecords() { return []; }
  /** Report the observed row at `top`..`top + 30` inside a list drawn from 100 to 300. */
  see(top: number) {
    const target = this.targets[0];
    if (!target) return;
    const box = (t: number, b: number) => ({ top: t, bottom: b, left: 0, right: 100, width: 100, height: b - t, x: 0, y: t }) as DOMRectReadOnly;
    this.cb([{ target, boundingClientRect: box(top, top + 30), rootBounds: box(100, 300), intersectionRect: box(0, 0), intersectionRatio: 0, isIntersecting: false, time: 0 } as IntersectionObserverEntry], this as never);
  }
}
const see = (top: number) => act(() => { for (const o of [...FakeObserver.all]) o.see(top); });

let root: HTMLElement;
let rects: ReturnType<typeof vi.spyOn>;
let scrolled: ReturnType<typeof vi.fn>;
let frames: FrameRequestCallback[];
const flushFrames = () => act(() => { const run = frames.splice(0); for (const f of run) f(0); });
const nav = () => must(root.querySelector<HTMLElement>("nav.sb-scroll"), "nav");
const chip = () => root.querySelector<HTMLButtonElement>("button.sb-curtab");
const set = (rows: SbEntry[]) => act(() => { sidebarEntries.value = rows; });
const mount = () => act(() => render(h(Sidebar, { sheet: false }), root));
const scrolledTo = () => scrolled.mock.contexts.map((el) => (el as HTMLElement).closest(".sb-item")?.getAttribute("data-entry"));

beforeEach(() => {
  FakeObserver.all = [];
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
  vi.stubGlobal("cancelAnimationFrame", () => { frames = []; });
  scrolled = vi.fn();
  HTMLElement.prototype.scrollIntoView = scrolled as never;
  rects = vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  root = document.createElement("div"); document.body.appendChild(root);
  apps.value = [{ id: "browser", enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", capabilities: [] } }] as never;
  layout.value = { mode: 1, items: [{ id: "browser-view", appId: "browser", viewId: "main", slot: "pane" }] }; focusedId.value = "browser-view";
  winW.value = 1200; sidebarSheet.value = false; folded.value = new Set(); now.value = OPENED;
  sidebarLayout.value = "browser"; sidebarLoaded.value = true;
  sidebarEntries.value = [tab("Docs", { state: { active: true } }), tab("Spec"), tab("Mail")];
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); document.body.innerHTML = "";
  sidebarEntries.value = []; sidebarLayout.value = DEFAULT_LAYOUT; sidebarSheet.value = false; sidebarLoaded.value = false; sbDrag.value = null;
  rects.mockRestore(); vi.resetAllMocks(); vi.unstubAllGlobals();
});

it("watches the tab in what scrolls it: the list, or its app's own rows when they have more than fits", () => {
  mount();
  const roots = () => FakeObserver.all.map((o) => o.init?.root).filter(Boolean);
  expect(roots()).toContain(nav());
  const box = must(root.querySelector<HTMLElement>(".sb-appitems"), "the app's rows");
  Object.defineProperties(box, { scrollHeight: { value: 900 }, clientHeight: { value: 200 } });
  set([tab("Docs", { state: { active: true } }), tab("Spec"), tab("Mail"), tab("Plan")]);
  expect(roots()).toContain(box);
});

it("shows no chip while the selected tab is in view, and one on the edge it left by", () => {
  mount();
  expect(chip()).toBeNull();
  see(140);
  expect(chip()).toBeNull();
  see(40);
  expect(chip()?.classList.contains("above")).toBe(true);
  see(340);
  expect(chip()?.classList.contains("below")).toBe(true);
  see(150);
  expect(chip()).toBeNull();
});

it("watches the list itself, with the selected row as its one target", () => {
  mount();
  expect(FakeObserver.all).toHaveLength(1);
  expect(FakeObserver.all[0]?.init?.root).toBe(nav());
  expect(FakeObserver.all[0]?.targets[0]?.closest(".sb-item")?.getAttribute("data-entry")).toBe(keyOf(tab("Docs")));
});

it("sits beside the list, not inside the part that fades", () => {
  mount(); see(40);
  const c = must(chip(), "chip");
  expect(nav().contains(c)).toBe(false);
  expect(c.parentElement?.classList.contains("sb-listwrap")).toBe(true);
  expect(c.getAttribute("aria-label")).toBe("Show current tab: Docs");
  expect(c.textContent).toContain("Docs");
});

it("is not an arrow-key stop of the list", () => {
  mount(); see(40);
  const c = must(chip(), "chip");
  c.focus();
  act(() => { c.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(document.activeElement).toBe(c);
  expect(nav().querySelector(".sb-curtab")).toBeNull();
});

it("scrolls to the tab and keeps focus on it when pressed, without opening anything", () => {
  mount(); see(40);
  const row = must(nav().querySelector<HTMLElement>('.sb-item.sel[data-kind="tab"] .sb-r'), "row");
  const focus = vi.spyOn(row, "focus");
  act(() => { must(chip(), "chip").click(); });
  expect(scrolled.mock.contexts).toContain(row);
  expect(scrolled).toHaveBeenCalledWith({ block: "center", inline: "nearest", behavior: "smooth" });
  expect(focus).toHaveBeenCalledWith({ preventScroll: true });
});

it("says only 'Current tab' for a redacted row", () => {
  set([tab("Docs", { state: { active: true }, redacted: true, title: "Private item" }), tab("Spec")]);
  mount(); see(40);
  expect(chip()?.getAttribute("aria-label")).toBe("Show current tab");
  expect(chip()?.textContent).toBe("Current tab");
});

it("says only 'Current tab' while the audience is away", () => {
  labGlance.value = true; glanceManual.value = "away";
  try {
    mount(); see(40);
    expect(chip()?.textContent).toBe("Current tab");
    expect(chip()?.getAttribute("title")).toBe("Show current tab");
  } finally { labGlance.value = false; glanceManual.value = "you"; }
});

it("has no chip when no selected tab is drawn", () => {
  set([tab("Spec"), tab("Mail")]);
  mount(); see(40);
  expect(chip()).toBeNull();
});

it("scrolls a tab that opens in the background into view, on the next frame", () => {
  mount();
  scrolled.mockClear();
  set([tab("Docs", { state: { active: true } }), tab("Spec"), tab("Mail"), tab("Fresh", { openedAt: Date.now() })]);
  expect(scrolled).not.toHaveBeenCalled();
  flushFrames();
  expect(scrolledTo()).toEqual([keyOf(tab("Fresh"))]);
  expect(scrolled).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
});

it("does not scroll for the first list, a restored tab, a bulk open or a selected tab", () => {
  mount();
  flushFrames();
  scrolled.mockClear();
  set([tab("Docs", { state: { active: true } }), tab("Spec"), tab("Mail"), tab("Old", { openedAt: Date.now() - 60_000 })]);
  flushFrames();
  set([tab("Docs", { state: { active: true } }), tab("Spec"), tab("Mail"), tab("Old"), tab("N1"), tab("N2"), tab("N3"), tab("N4")]);
  flushFrames();
  set([tab("Docs"), tab("Spec"), tab("Mail"), tab("Old"), tab("N1"), tab("N2"), tab("N3"), tab("N4"), tab("Front", { state: { active: true } })]);
  flushFrames();
  // Only the new foreground tab follows (the row's own effect); no background row is chased.
  expect(scrolledTo()).toEqual([keyOf(tab("Front"))]);
});

it("does not scroll while a filter is being edited or a row is being dragged", () => {
  mount();
  scrolled.mockClear();
  const input = document.createElement("input"); const box = document.createElement("div"); box.className = "sb-filter"; box.appendChild(input); document.body.appendChild(box);
  input.focus();
  set([tab("Docs", { state: { active: true } }), tab("Spec"), tab("Mail"), tab("A")]);
  flushFrames();
  input.blur();
  sbDrag.value = tab("Spec");
  set([tab("Docs", { state: { active: true } }), tab("Spec"), tab("Mail"), tab("A"), tab("B")]);
  flushFrames();
  expect(scrolled).not.toHaveBeenCalled();
});
