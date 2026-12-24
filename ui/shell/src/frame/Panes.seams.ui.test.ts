// @vitest-environment happy-dom
// Living seams, the drawn seam: a Browser tab moved onto another pane is recorded, a divider something crossed shows a
// count button and its ledger, the lab off draws and records nothing, and the divider still resizes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Panes, resizing } from "./Panes";
import { columns, weights, type ShellLayout } from "../state/layout";
import { apps, focusedId, layout, winH, winW } from "../state/store";
import { setTabDrag } from "../state/tabDrag";
import { labSeams, resetLabsForTest } from "../state/labs";
import { clearSeams, recordSeam, seamLog } from "../state/seamsSession";

/** The value, or a failed test: in place of a non-null assertion. */
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

vi.mock("./CorePage", () => ({ CorePage: () => null }));
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, syncFrameLayerNow: () => {} }));

const B = "dev.mini.browser", N = "dev.mini.notes";
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane", "dock"] }], entry: {}, actions: [] } }) as never;
const ROW = 1200;
let root: HTMLElement;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const box = (width: number, height: number) => ({ x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, width, height, toJSON: () => ({}) }) as DOMRect;
    const id = this.dataset?.pane;
    if (id) {
      const cols = columns(layout.value), w = weights(cols), sum = w.reduce((a, b) => a + b, 0) || 1;
      const k = cols.findIndex((c) => c.id === id);
      return box(k < 0 ? ROW : (must(w[k], "pane weight") / sum) * ROW, 600);
    }
    return this.classList?.contains("panes") ? box(ROW, 800) : box(0, 0);
  });
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((f: FrameRequestCallback) => { f(performance.now()); return 0; });
  root = document.createElement("div"); document.body.append(root);
  winW.value = 1600; winH.value = 858;
  apps.value = [app(B, "Browser"), app(N, "Notes")];
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  setTabDrag(null); clearSeams(); resetLabsForTest();
  apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const show = (l: ShellLayout) => { layout.value = l; act(() => render(h(Panes, {}), root)); };
const browserNotes = (): ShellLayout => ({ mode: 2, items: [{ id: "a", appId: B, viewId: "main", slot: "pane" }, { id: "n", appId: N, viewId: "main", slot: "pane" }] });
const twoBrowsers = (): ShellLayout => ({ mode: 2, items: [{ id: "a", appId: B, viewId: "main", slot: "pane" }, { id: "b", appId: B, viewId: "main", slot: "pane" }] });
const badge = () => root.querySelector<HTMLButtonElement>(".seam-badge");
const ledger = () => root.querySelector<HTMLElement>(".seam-ledger");
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const tab = { appId: B, tabId: "t1", title: "Fares", url: "https://fixture.invalid/fares", sourceInstance: "a" };
// Preact listens for "Drop" where the element has no `ondrop` (happy-dom), as in Panes.tabDrop.ui.test.ts.
const dropOn = (label: string) => act(() => { const z = must(root.querySelector(`[data-tab-drop="${label}"]`), `[data-tab-drop="${label}"]`); z.dispatchEvent(new Event("ondrop" in z ? "drop" : "Drop", { bubbles: true, cancelable: true })); });
const crossings = () => {
  // Two links sent from the Browser pane to Notes (an intent names only the app), and a file dropped pane to pane.
  recordSeam({ from: { app: B, item: "a" }, to: { app: N }, kind: "share", content: "link" }, Date.UTC(2026, 11, 9, 10, 40));
  recordSeam({ from: { app: B, item: "a" }, to: { app: N }, kind: "share", content: "link" }, Date.UTC(2026, 11, 9, 10, 41));
  recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "drop", content: "file" }, Date.UTC(2026, 11, 9, 10, 42));
};

describe("a Browser tab dropped on another pane", () => {
  it("records the crossing, kinds only, and draws it on the divider", () => {
    labSeams.value = true;
    show(twoBrowsers());
    act(() => setTabDrag(tab));
    expect(badge()).toBeNull(); // nothing drawn while a tab is in the air
    dropOn("Move tab here");
    expect(seamLog.value).toEqual([{ from: { app: B, item: "a" }, to: { app: B, item: "b" }, kind: "drop", content: "link", at: expect.any(Number) }]);
    expect(JSON.stringify(seamLog.value)).not.toContain("fixture.invalid");
    expect(badge()?.textContent).toBe("1");
    expect(ledger()?.textContent).toContain("Browser (left) → Browser (right): 1 link, last at ");
  });
  it("records nothing for a drop that makes a new pane", () => {
    labSeams.value = true;
    show({ mode: 1, items: [{ id: "a", appId: B, viewId: "main", slot: "pane" }] });
    act(() => setTabDrag(tab));
    dropOn("Right split");
    expect(layout.value.mode).toBe(2);
    expect(seamLog.value).toEqual([]);
  });
  it("records nothing with the lab off", () => {
    show(twoBrowsers());
    act(() => setTabDrag(tab));
    dropOn("Move tab here");
    expect(must(layout.value.items[1], "second layout item").params).toMatchObject({ tabId: "t1", adoptFrom: "a" }); // the move itself still happens
    expect(seamLog.value).toEqual([]);
    expect(badge()).toBeNull();
  });
});

describe("the drawn seam", () => {
  it("shows a count button on the divider and its ledger on hover and focus", async () => {
    labSeams.value = true;
    show(browserNotes());
    act(crossings);
    const b = must(badge(), "badge");
    expect(b.textContent).toBe("3");
    expect(b.getAttribute("aria-label")).toBe("Seam between Browser and Notes: 3 crossed this session");
    expect(b.closest(".grip")).toBeNull(); // beside the grip, not inside it
    expect(b.getAttribute("aria-describedby")).toBe(must(must(ledger(), "ledger").querySelector(".lg-line"), ".lg-line").id);
    expect(b.getAttribute("aria-controls")).toBe(must(ledger(), "ledger").id);
    expect(must(ledger(), "ledger").hidden).toBe(true);
    act(() => { b.dispatchEvent(new MouseEvent("mouseenter")); });
    expect(must(ledger(), "ledger").hidden).toBe(false);
    expect(must(must(ledger(), "ledger").querySelector(".lg-line"), ".lg-line").textContent).toBe(`Browser → Notes: 2 links, 1 file, last at ${clock(Date.UTC(2026, 11, 9, 10, 42))}`);
    expect(must(ledger(), "ledger").textContent).toContain("1 dropped, 2 sent");
    act(() => { b.dispatchEvent(new MouseEvent("mouseleave")); });
    expect(must(ledger(), "ledger").hidden).toBe(false); // a moment's grace to reach the ledger
    await act(async () => { await new Promise((r) => setTimeout(r, 260)); });
    expect(must(ledger(), "ledger").hidden).toBe(true);
    act(() => b.focus());
    expect(must(ledger(), "ledger").hidden).toBe(false);
    act(() => { b.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(must(ledger(), "ledger").hidden).toBe(true);
  });
  it("glows for a new crossing only, not when the mark is drawn again after a drag", () => {
    labSeams.value = true;
    show(browserNotes());
    act(crossings);
    expect(must(root.querySelector(".seam-line"), ".seam-line").classList.contains("fresh")).toBe(true);
    act(() => setTabDrag(tab));
    expect(root.querySelector(".seam-mark")).toBeNull();
    act(() => setTabDrag(null));
    expect(must(root.querySelector(".seam-line"), ".seam-line").classList.contains("fresh")).toBe(false);
    act(() => { recordSeam({ from: { app: N, item: "n" }, to: { app: B, item: "a" }, kind: "drop", content: "text" }); });
    expect(must(root.querySelector(".seam-line"), ".seam-line").classList.contains("fresh")).toBe(true);
    expect(must(must(ledger(), "ledger").querySelector(".lg-line"), ".lg-line").textContent).toMatch(/^Browser ↔ Notes: 2 links, 1 piece of text, 1 file, last at /);
  });
  it("lists the latest crossings, each with a way back to the pane it came from (round fifteen)", () => {
    labSeams.value = true;
    show(browserNotes());
    focusedId.value = "n";
    act(crossings);
    act(() => must(badge(), "badge").focus());
    const rows = [...must(ledger(), "ledger").querySelectorAll(".lg-row")];
    expect(rows.map((r) => must(r.querySelector(".lg-what"), ".lg-what").textContent)).toEqual([
      `File dropped from Browser, ${clock(Date.UTC(2026, 11, 9, 10, 42))}`,
      `Link sent from Browser, ${clock(Date.UTC(2026, 11, 9, 10, 41))}`,
      `Link sent from Browser, ${clock(Date.UTC(2026, 11, 9, 10, 40))}`,
    ]);
    expect(must(must(ledger(), "ledger").querySelector(".lg-total"), ".lg-total").textContent).toBe("3 crossings between panes in this window this session");
    const go = must(must(rows[0], "first ledger row").querySelector<HTMLButtonElement>(".lg-go"), ".lg-go");
    expect(go.textContent).toBe("Go to where it came from");
    vi.mocked(window.requestAnimationFrame).mockImplementation(() => 0); // no app frames here for the keyboard to land in
    act(() => go.click());
    expect(focusedId.value).toBe("a");
    act(() => must(badge(), "badge").focus());
    act(() => must(must(ledger(), "ledger").querySelector<HTMLButtonElement>(".lg-clear"), ".lg-clear").click());
    expect(seamLog.value).toEqual([]);
    expect(badge()).toBeNull();
    expect(document.activeElement?.classList.contains("grip")).toBe(true); // the keyboard lands on the divider, not on nothing
  });
  it("never holds what crossed", () => {
    labSeams.value = true;
    show(browserNotes());
    act(crossings);
    expect(must(root.querySelector(".seam-mark"), ".seam-mark").textContent).not.toMatch(/fixture|Fares/);
  });
  it("draws nothing for an app-only end when two panes show that app", () => {
    labSeams.value = true;
    show({ mode: 3, items: [...browserNotes().items, { id: "n2", appId: N, viewId: "main", slot: "pane" }] });
    act(() => { recordSeam({ from: { app: B, item: "a" }, to: { app: N }, kind: "share", content: "text" }); });
    expect(badge()).toBeNull();
  });
  it("draws nothing with the lab off, even with a log", () => {
    show(browserNotes());
    act(() => { seamLog.value = [{ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "drop", content: "link", at: 1 }]; });
    expect(root.querySelector(".seam-mark")).toBeNull();
    act(() => { labSeams.value = true; seamLog.value = [{ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "drop", content: "link", at: 1 }]; });
    expect(root.querySelector(".seam-mark")).not.toBeNull();
    act(() => { labSeams.value = false; });
    expect(root.querySelector(".seam-mark")).toBeNull(); // off forgets the log and the mark goes with it
  });
});

describe("resizing with a seam drawn", () => {
  const grip = () => must(root.querySelector<HTMLElement>(".grip.v"), ".grip.v");
  const ptr = (el: HTMLElement, type: string, x: number) => act(() => { el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, pointerId: 1 })); });
  it("still drags the divider, and a press on the count does not start a resize", () => {
    labSeams.value = true;
    show(browserNotes());
    act(crossings);
    ptr(must(badge(), "badge"), "pointerdown", 600);
    expect(resizing.value).toBe(false);
    const before = columns(layout.value).map((c) => c.size);
    ptr(grip(), "pointerdown", 600);
    expect(resizing.value).toBe(true);
    ptr(grip(), "pointermove", 700);
    ptr(grip(), "pointerup", 700);
    expect(resizing.value).toBe(false);
    expect(columns(layout.value).map((c) => c.size)).not.toEqual(before);
    expect(badge()?.textContent).toBe("3");
  });
  it("leaves the divider's keys to the grip", () => {
    labSeams.value = true;
    show(browserNotes());
    act(crossings);
    const before = columns(layout.value).map((c) => c.size);
    act(() => { must(badge(), "badge").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); });
    expect(columns(layout.value).map((c) => c.size)).toEqual(before);
    act(() => { grip().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); });
    expect(columns(layout.value).map((c) => c.size)).not.toEqual(before);
  });
});
