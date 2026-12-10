// @vitest-environment happy-dom
// Living seams, the dock's top edge (round twenty-six): "the dock's top edge counts as a seam". A crossing between the
// dock and a pane above it draws a mark on the horizontal hairline with its own ledger; one with a pane beside the dock
// does not; a new crossing is said to screen readers, kinds only; the lab off draws nothing; the dock still resizes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Panes, resizing } from "./Panes";
import { columns, weights, type ShellLayout } from "../state/layout";
import { apps, focusedId, layout, winH, winW } from "../state/store";
import { labSeams, resetLabsForTest } from "../state/labs";
import { clearSeams, recordSeam, seamLog } from "../state/seamsSession";
import { politeText } from "../state/announce";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

vi.mock("./CorePage", () => ({ CorePage: () => null }));
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, syncFrameLayerNow: () => {} }));

const B = "dev.mini.browser", N = "dev.mini.notes", T = "dev.mini.terminal";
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
  apps.value = [app(B, "Browser"), app(N, "Notes"), app(T, "Terminal")];
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  clearSeams(); resetLabsForTest();
  apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const show = (l: ShellLayout) => { layout.value = l; act(() => render(h(Panes, {}), root)); };
const withDock = (span?: "all"): ShellLayout => ({
  mode: 2,
  items: [{ id: "a", appId: B, viewId: "main", slot: "pane" }, { id: "n", appId: N, viewId: "main", slot: "pane" }, { id: "t", appId: T, viewId: "main", slot: "dock" }],
  ...(span ? { dockSpan: span } : {}),
});
const dockMark = () => root.querySelector<HTMLElement>('.seam-mark[data-edge="dock"]');
const badge = () => must(dockMark(), "dock mark").querySelector<HTMLButtonElement>(".seam-badge");
const ledger = () => must(must(dockMark(), "dock mark").querySelector<HTMLElement>(".seam-ledger"), "dock ledger");
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const at = (m: number) => Date.UTC(2026, 11, 10, 9, m);

describe("the dock's top edge", () => {
  it("draws a crossing between the dock and the pane above it, with its own ledger", () => {
    labSeams.value = true;
    show(withDock());
    expect(dockMark()).toBeNull();
    act(() => { recordSeam({ from: { app: B, item: "a" }, to: { app: T, item: "t" }, kind: "paste", content: "text" }, at(40)); });
    act(() => { recordSeam({ from: { app: T, item: "t" }, to: { app: B, item: "a" }, kind: "drop", content: "link" }, at(42)); });
    const mark = must(dockMark(), "dock mark");
    expect(mark.dataset.seam).toBe("dock");
    expect(mark.style.gridRow).toBe("2");
    expect(root.querySelectorAll(".seam-mark")).toHaveLength(1); // the divider between the columns carries nothing
    const b = must(badge(), "badge");
    expect(b.textContent).toBe("2");
    expect(b.getAttribute("aria-label")).toBe("Seam between Terminal (dock) and Browser: 2 crossed this session");
    expect(b.getAttribute("aria-controls")).toBe("seam-ledger-dock");
    act(() => b.focus());
    expect(ledger().hidden).toBe(false);
    expect(ledger().getAttribute("aria-label")).toBe("Seam ledger, Terminal (dock) and Browser");
    expect(must(ledger().querySelector(".lg-line"), ".lg-line").textContent).toBe(`Browser ↔ Terminal (dock): 1 piece of text, 1 link, last at ${clock(at(42))}`);
    expect([...ledger().querySelectorAll(".lg-what")].map((r) => r.textContent)).toEqual([
      `Link dropped from Terminal (dock), ${clock(at(42))}`,
      `Text pasted from Browser, ${clock(at(40))}`,
    ]);
  });
  it("takes the panes above every column when the dock spans them all", () => {
    labSeams.value = true;
    show(withDock("all"));
    act(() => { recordSeam({ from: { app: N, item: "n" }, to: { app: T, item: "t" }, kind: "paste", content: "text" }, at(1)); });
    act(() => { recordSeam({ from: { app: B, item: "a" }, to: { app: T, item: "t" }, kind: "paste", content: "text" }, at(2)); });
    const mark = must(dockMark(), "dock mark");
    expect(mark.style.gridColumn).toBe("1 / -1");
    expect(must(badge(), "badge").getAttribute("aria-label")).toBe("Seam between Terminal (dock) and Browser and Notes: 2 crossed this session");
    expect(must(ledger().querySelector(".lg-line"), ".lg-line").textContent).toMatch(/^Browser and Notes → Terminal \(dock\): 2 pieces of text, last at /);
  });
  it("does not draw a crossing with the pane beside a dock under the first column", () => {
    labSeams.value = true;
    show(withDock());
    act(() => { recordSeam({ from: { app: N, item: "n" }, to: { app: T, item: "t" }, kind: "paste", content: "text" }, at(1)); });
    expect(dockMark()).toBeNull();
    expect(seamLog.value).toHaveLength(1); // still in the log, for Settings › Labs
  });
  it("goes back to the pane a crossing came from, and Clear seams lands on the dock's grip", () => {
    labSeams.value = true;
    show(withDock());
    focusedId.value = "a";
    act(() => { recordSeam({ from: { app: T, item: "t" }, to: { app: B, item: "a" }, kind: "paste", content: "text" }, at(5)); });
    act(() => must(badge(), "badge").focus());
    vi.mocked(window.requestAnimationFrame).mockImplementation(() => 0);
    act(() => must(ledger().querySelector<HTMLButtonElement>(".lg-go"), ".lg-go").click());
    expect(focusedId.value).toBe("t");
    act(() => must(badge(), "badge").focus());
    act(() => must(ledger().querySelector<HTMLButtonElement>(".lg-clear"), ".lg-clear").click());
    expect(seamLog.value).toEqual([]);
    expect(dockMark()).toBeNull();
    expect(document.activeElement?.classList.contains("grip")).toBe(true);
    expect(document.activeElement?.classList.contains("h")).toBe(true);
  });
  it("says a new crossing to screen readers, kinds only, but not crossings from a while ago", async () => {
    labSeams.value = true;
    politeText.value = "";
    show(withDock());
    act(() => { recordSeam({ from: { app: B, item: "a" }, to: { app: T, item: "t" }, kind: "paste", content: "text" }); });
    await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
    expect(politeText.value).toBe("Text pasted from Browser into Terminal (dock).");
    act(() => { recordSeam({ from: { app: T, item: "t" }, to: { app: B, item: "a" }, kind: "drop", content: "link" }); });
    await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
    expect(politeText.value).toBe("Link dropped from Terminal (dock) into Browser.");
    // Drawn again for crossings from a minute ago (as after a layout change brings the dock back): nothing said.
    act(() => render(null, root));
    politeText.value = "";
    clearSeams();
    act(() => { recordSeam({ from: { app: T, item: "t" }, to: { app: B, item: "a" }, kind: "paste", content: "text" }, Date.now() - 60_000); });
    show(withDock());
    expect(dockMark()).not.toBeNull();
    await act(async () => { await new Promise((r) => setTimeout(r, 900)); });
    expect(politeText.value).toBe("");
  });
  it("draws nothing with the lab off, and the dock still resizes with a seam drawn", () => {
    show(withDock());
    act(() => { seamLog.value = [{ from: { app: B, item: "a" }, to: { app: T, item: "t" }, kind: "paste", content: "text", at: 1 }]; });
    expect(dockMark()).toBeNull();
    act(() => { labSeams.value = true; seamLog.value = [{ from: { app: B, item: "a" }, to: { app: T, item: "t" }, kind: "paste", content: "text", at: 1 }]; });
    expect(dockMark()).not.toBeNull();
    const grip = must(root.querySelector<HTMLElement>(".grip.h"), ".grip.h");
    const ptr = (el: HTMLElement, type: string, y: number) => act(() => { el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientY: y, pointerId: 1 })); });
    ptr(must(badge(), "badge"), "pointerdown", 500);
    expect(resizing.value).toBe(false);
    ptr(grip, "pointerdown", 500);
    expect(resizing.value).toBe(true);
    ptr(grip, "pointerup", 450);
    expect(resizing.value).toBe(false);
    expect(dockMark()).not.toBeNull();
  });
});
