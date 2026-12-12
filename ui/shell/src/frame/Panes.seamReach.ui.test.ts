// @vitest-environment happy-dom
// Living seams, round twenty-eight: the bead and the drag glow. A new crossing sends one dot across the seam the way it
// went (left to right, right to left, down into the dock, up out of it), and none when a mark is drawn again for history.
// While a pane's frame drags something, the seams a drop from it could cross are lit, and go out when the drag ends; the
// lab off lights nothing. Pictures only: no press is taken and nothing is said for them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Panes } from "./Panes";
import { columns, weights, type ShellLayout } from "../state/layout";
import { apps, focusedId, layout, winH, winW } from "../state/store";
import { labSeams, resetLabsForTest } from "../state/labs";
import { clearSeams, recordSeam } from "../state/seamsSession";
import { recordAppLift, seamDragFrom } from "../state/seamsCrossed";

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
const three: ShellLayout = { mode: 3, items: [{ id: "a", appId: B, viewId: "main", slot: "pane" }, { id: "n", appId: N, viewId: "main", slot: "pane" }, { id: "x", appId: T, viewId: "main", slot: "pane" }] };
const withDock: ShellLayout = { mode: 2, items: [{ id: "a", appId: B, viewId: "main", slot: "pane" }, { id: "n", appId: N, viewId: "main", slot: "pane" }, { id: "t", appId: T, viewId: "main", slot: "dock" }] };
const reaches = () => [...root.querySelectorAll<HTMLElement>(".seam-reach")];
const beadOf = (sel: string) => root.querySelector<HTMLElement>(`${sel} .seam-bead`);

describe("the bead", () => {
  it("runs the way a new crossing went across a divider", () => {
    labSeams.value = true;
    show(three);
    act(() => { recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "paste", content: "text" }); });
    const bead = must(beadOf('.seam-mark[data-seam="0"]'), "bead");
    expect(bead.dataset.dir).toBe("ltr");
    expect(bead.getAttribute("aria-hidden")).toBe("true");
    act(() => { recordSeam({ from: { app: N, item: "n" }, to: { app: B, item: "a" }, kind: "drop", content: "link" }); });
    expect(must(beadOf('.seam-mark[data-seam="0"]'), "bead").dataset.dir).toBe("rtl");
  });
  it("runs down into the dock and up out of it", () => {
    labSeams.value = true;
    show(withDock);
    act(() => { recordSeam({ from: { app: B, item: "a" }, to: { app: T, item: "t" }, kind: "paste", content: "text" }); });
    expect(must(beadOf('.seam-mark[data-edge="dock"]'), "dock bead").dataset.dir).toBe("down");
    act(() => { recordSeam({ from: { app: T, item: "t" }, to: { app: B, item: "a" }, kind: "paste", content: "text" }); });
    expect(must(beadOf('.seam-mark[data-edge="dock"]'), "dock bead").dataset.dir).toBe("up");
  });
  it("is not drawn for crossings from a while ago, as when a mark is drawn again", () => {
    labSeams.value = true;
    act(() => { recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "paste", content: "text" }, Date.now() - 60_000); });
    show(three);
    expect(root.querySelector('.seam-mark[data-seam="0"]')).not.toBeNull();
    expect(beadOf('.seam-mark[data-seam="0"]')).toBeNull();
  });
});

describe("the drag glow", () => {
  it("lights the seams beside a pane whose frame drags something, and goes out when the drag ends", () => {
    labSeams.value = true;
    show(three);
    expect(reaches()).toHaveLength(0);
    act(() => { recordAppLift({ app: N, item: "n" }, { via: "drag", ended: false }); });
    expect(seamDragFrom.value).toBe("n");
    expect(reaches().map((r) => r.style.gridColumn)).toEqual(["2", "4"]);
    for (const r of reaches()) expect(r.getAttribute("aria-hidden")).toBe("true");
    act(() => { recordAppLift({ app: N, item: "n" }, { via: "drag", ended: true }); });
    expect(reaches()).toHaveLength(0);
    act(() => { recordAppLift({ app: B, item: "a" }, { via: "drag", ended: false }); });
    expect(reaches().map((r) => r.style.gridColumn)).toEqual(["2", "4"]); // the far divider too (round sixty-six)
    act(() => { recordAppLift({ app: B, item: "a" }, { via: "drag", ended: true }); });
  });
  it("lights the dock's top edge for a drag from the dock, and the divider out of the column it sits under", () => {
    labSeams.value = true;
    show(withDock);
    act(() => { recordAppLift({ app: T, item: "t" }, { via: "drag", ended: false }); });
    const r = reaches();
    expect(r).toHaveLength(2);
    const edge = must(r.find((x) => x.dataset.edge === "dock"), "dock edge glow");
    expect(edge.style.gridRow).toBe("2");
    const divider = must(r.find((x) => x.dataset.edge === undefined), "divider glow");
    expect(divider.style.gridColumn).toBe("2");
    expect(divider.dataset.far).toBeUndefined();
    act(() => { recordAppLift({ app: T, item: "t" }, { via: "drag", ended: true }); });
  });
  it("lights the far divider too, more quietly, for a drag from the first of three columns (round sixty-six)", () => {
    labSeams.value = true;
    show(three);
    act(() => { recordAppLift({ app: B, item: "a" }, { via: "drag", ended: false }); });
    const r = reaches();
    expect(r.map((x) => x.style.gridColumn)).toEqual(["2", "4"]);
    expect(r.map((x) => x.dataset.far !== undefined)).toEqual([false, true]);
    for (const x of r) expect(x.getAttribute("aria-hidden")).toBe("true");
    act(() => { recordAppLift({ app: B, item: "a" }, { via: "drag", ended: true }); });
    expect(reaches()).toHaveLength(0);
    act(() => { recordAppLift({ app: T, item: "x" }, { via: "drag", ended: false }); });
    expect(reaches().map((x) => x.dataset.far !== undefined)).toEqual([true, false]);
    act(() => { recordAppLift({ app: T, item: "x" }, { via: "drag", ended: true }); });
  });
  it("lights the same dividers a drop into the far pane is then drawn on", () => {
    labSeams.value = true;
    show(three);
    act(() => { recordAppLift({ app: B, item: "a" }, { via: "drag", ended: false }); });
    const lit = reaches().map((x) => x.style.gridColumn);
    act(() => { recordAppLift({ app: B, item: "a" }, { via: "drag", ended: true }); });
    act(() => { recordSeam({ from: { app: B, item: "a" }, to: { app: T, item: "x" }, kind: "drop", content: "link" }); });
    const drawn = [...root.querySelectorAll<HTMLElement>(".seam-mark[data-seam]")].map((m) => m.style.gridColumn);
    expect(drawn).toEqual(lit);
  });
  it("lights nothing with the lab off, and goes out when it is turned off mid-drag", () => {
    show(three);
    act(() => { recordAppLift({ app: N, item: "n" }, { via: "drag", ended: false }); });
    expect(reaches()).toHaveLength(0);
    act(() => { labSeams.value = true; });
    act(() => { recordAppLift({ app: N, item: "n" }, { via: "drag", ended: false }); });
    expect(reaches()).toHaveLength(2);
    act(() => { labSeams.value = false; });
    expect(reaches()).toHaveLength(0);
  });
  it("still lets the divider resize from where the glow is", () => {
    labSeams.value = true;
    show(three);
    act(() => { recordAppLift({ app: N, item: "n" }, { via: "drag", ended: false }); });
    expect(root.querySelectorAll(".grip.v")).toHaveLength(2);
    expect(reaches().every((r) => r.querySelector("button, [tabindex]") === null)).toBe(true);
    act(() => { recordAppLift({ app: N, item: "n" }, { via: "drag", ended: true }); });
  });
});
