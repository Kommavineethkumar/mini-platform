// @vitest-environment happy-dom
// Living seams, across an empty slot (round sixty-eight): a crossing between two panes with an empty slot between them is
// drawn on both dividers beside that slot. Each mark names the two panes, each ledger names both ends, a new crossing glows
// and is heard once, Go to where it came from and Undo work from either, and the lab off draws nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Panes } from "./Panes";
import { columns, weights, type ShellLayout } from "../state/layout";
import { apps, focusedId, layout, winH, winW } from "../state/store";
import { labSeams, resetLabsForTest } from "../state/labs";
import { clearSeams, recordSeam, seamLog } from "../state/seamsSession";
import { politeText, resetAnnouncements } from "../state/announce";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

vi.mock("./CorePage", () => ({ CorePage: () => null }));
vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, syncFrameLayerNow: () => {} }));

const B = "dev.mini.browser", N = "dev.mini.notes", E = "dev.mini.editor", T = "dev.mini.terminal";
const app = (id: string, name: string) => ({ id, enabled: true, manifest: { name, views: [{ id: "main", title: name, slots: ["pane", "dock"] }], entry: {}, actions: [] } }) as never;
const ROW = 1500;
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
  winW.value = 1900; winH.value = 900;
  apps.value = [app(B, "Browser"), app(N, "Notes"), app(E, "Editor"), app(T, "Terminal")];
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  clearSeams(); resetLabsForTest(); resetAnnouncements();
  apps.value = []; layout.value = { mode: 1, items: [] }; focusedId.value = null;
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
});

const show = (l: ShellLayout) => { layout.value = l; act(() => render(h(Panes, {}), root)); };
// Three columns, the middle one empty: Browser on the left, Notes on the right.
const gap: ShellLayout = {
  mode: 3,
  items: [{ id: "a", appId: B, viewId: "main", slot: "pane", col: 0 }, { id: "n", appId: N, viewId: "main", slot: "pane", col: 2 }],
};
// The same with a Terminal dock under the first column, and with the first column empty above it.
const gapDock: ShellLayout = { ...gap, items: [...gap.items, { id: "t", appId: T, viewId: "main", slot: "dock" }] };
const dockAlone: ShellLayout = {
  mode: 2,
  items: [{ id: "n", appId: N, viewId: "main", slot: "pane", col: 1 }, { id: "t", appId: T, viewId: "main", slot: "dock" }],
};
const mark = (i: number) => root.querySelector<HTMLElement>(`.seam-mark[data-seam="${i}"]`);
const badgeOf = (i: number) => must(must(mark(i), `mark ${i}`).querySelector<HTMLButtonElement>(".seam-badge"), "badge");
const ledgerOf = (i: number) => must(must(mark(i), `mark ${i}`).querySelector<HTMLElement>(".seam-ledger"), "ledger");
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const at = (m: number) => Date.UTC(2026, 11, 12, 9, m);

describe("a crossing over an empty slot", () => {
  it("is drawn on both dividers beside the empty slot, each naming the two panes", () => {
    labSeams.value = true;
    show(gap);
    expect(root.querySelectorAll(".seam-mark")).toHaveLength(0);
    act(() => { recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "paste", content: "text" }, at(10)); });
    expect(root.querySelectorAll(".seam-mark")).toHaveLength(2);
    for (const i of [0, 1]) {
      expect(badgeOf(i).textContent).toBe("1");
      expect(badgeOf(i).getAttribute("aria-label")).toBe("Seam between Browser and Notes: 1 crossed this session");
      act(() => badgeOf(i).focus());
      const lg = ledgerOf(i);
      expect(lg.hidden).toBe(false);
      expect(must(lg.querySelector(".lg-line"), ".lg-line").textContent).toBe(`Browser → Notes: 1 piece of text, last at ${clock(at(10))}`);
      expect([...lg.querySelectorAll(".lg-what")].map((r) => r.textContent)).toEqual([`Text pasted from Browser into Notes, ${clock(at(10))}`]);
      expect(must(lg.querySelector(".lg-go"), ".lg-go").getAttribute("aria-label")).toBe("Go to where it came from: Browser");
    }
  });

  it("glows on both marks for a new crossing, and is heard once", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(at(11));
    labSeams.value = true;
    show(gap);
    politeText.value = "";
    const heard: string[] = [];
    const off = politeText.subscribe((t) => { if (t) heard.push(t); });
    act(() => { recordSeam({ from: { app: N, item: "n" }, to: { app: B, item: "a" }, kind: "drop", content: "link" }, at(11)); });
    for (const i of [0, 1]) {
      expect(must(mark(i), `mark ${i}`).querySelector(".seam-line.fresh")).not.toBeNull();
      expect(must(mark(i), `mark ${i}`).querySelector(".seam-bead")?.getAttribute("data-dir")).toBe("rtl");
    }
    act(() => { vi.advanceTimersByTime(1000); });
    return Promise.resolve().then(() => {
      off();
      expect(heard).toEqual(["Link dropped from Notes into Browser."]);
    });
  });

  it("goes back to the pane it came from, from either divider", () => {
    labSeams.value = true;
    show(gap);
    focusedId.value = "n";
    act(() => { recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "paste", content: "text" }, at(12)); });
    act(() => badgeOf(1).focus());
    vi.mocked(window.requestAnimationFrame).mockImplementation(() => 0);
    act(() => must(ledgerOf(1).querySelector<HTMLButtonElement>(".lg-go"), ".lg-go").click());
    expect(focusedId.value).toBe("a");
  });

  it("offers Undo for a crossing whose receiving pane named where it landed", () => {
    labSeams.value = true;
    show(gap);
    act(() => { recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "paste", content: "text", landing: "L1" }, at(13)); });
    act(() => badgeOf(0).focus());
    expect(must(ledgerOf(0).querySelector(".lg-undo"), ".lg-undo").getAttribute("aria-label")).toBe("Undo: take this text back out of Notes");
  });

  it("keeps the dock's own edge and draws a dock-to-right crossing over the empty middle", () => {
    labSeams.value = true;
    show(gapDock);
    act(() => { recordSeam({ from: { app: T, item: "t" }, to: { app: N, item: "n" }, kind: "paste", content: "text" }, at(14)); });
    expect(root.querySelector('.seam-mark[data-edge="dock"]')).toBeNull();
    expect(root.querySelectorAll(".seam-mark")).toHaveLength(2);
    act(() => badgeOf(1).focus());
    expect([...ledgerOf(1).querySelectorAll(".lg-what")].map((r) => r.textContent)).toEqual([`Text pasted from Terminal (dock) into Notes, ${clock(at(14))}`]);
    expect(must(ledgerOf(1).querySelector(".lg-line"), ".lg-line").textContent).toBe(`Terminal (dock) → Notes: 1 piece of text, last at ${clock(at(14))}`);
  });

  it("lets a dock under an empty first column cross the divider beside it", () => {
    labSeams.value = true;
    show(dockAlone);
    act(() => { recordSeam({ from: { app: N, item: "n" }, to: { app: T, item: "t" }, kind: "paste", content: "text" }, at(15)); });
    expect(root.querySelectorAll(".seam-mark")).toHaveLength(1);
    expect(badgeOf(0).getAttribute("aria-label")).toBe("Seam between Terminal (dock) and Notes: 1 crossed this session");
    act(() => badgeOf(0).focus());
    expect([...ledgerOf(0).querySelectorAll(".lg-what")].map((r) => r.textContent)).toEqual([`Text pasted from Notes into Terminal (dock), ${clock(at(15))}`]);
  });

  it("draws nothing with the lab off", () => {
    show(gap);
    act(() => { recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "paste", content: "text" }, at(16)); });
    expect(root.querySelectorAll(".seam-mark")).toHaveLength(0);
    expect(seamLog.value).toEqual([]);
  });
});
