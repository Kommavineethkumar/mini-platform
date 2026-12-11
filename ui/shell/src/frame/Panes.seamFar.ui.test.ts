// @vitest-environment happy-dom
// Living seams, every seam a crossing went over (round forty-eight): a crossing between the left and right panes of three,
// or between a dock under the first column and the pane in the second, is drawn on each divider between them. Each ledger
// names both ends, Go to where it came from works from either, a screen reader hears it once, and the lab off draws nothing.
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
const three: ShellLayout = {
  mode: 3,
  items: [{ id: "a", appId: B, viewId: "main", slot: "pane" }, { id: "e", appId: E, viewId: "main", slot: "pane" }, { id: "n", appId: N, viewId: "main", slot: "pane" }],
};
const dockFirst: ShellLayout = {
  mode: 2,
  items: [{ id: "a", appId: B, viewId: "main", slot: "pane" }, { id: "n", appId: N, viewId: "main", slot: "pane" }, { id: "t", appId: T, viewId: "main", slot: "dock" }],
};
const mark = (i: number) => root.querySelector<HTMLElement>(`.seam-mark[data-seam="${i}"]`);
const badgeOf = (i: number) => must(must(mark(i), `mark ${i}`).querySelector<HTMLButtonElement>(".seam-badge"), "badge");
const ledgerOf = (i: number) => must(must(mark(i), `mark ${i}`).querySelector<HTMLElement>(".seam-ledger"), "ledger");
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const at = (m: number) => Date.UTC(2026, 11, 11, 9, m);

describe("a crossing between panes that are not neighbours", () => {
  it("is drawn on both dividers between the left and right panes of three, naming both ends", () => {
    labSeams.value = true;
    show(three);
    expect(root.querySelectorAll(".seam-mark")).toHaveLength(0);
    act(() => { recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "drop", content: "link" }, at(40)); });
    expect(root.querySelectorAll(".seam-mark")).toHaveLength(2);
    for (const i of [0, 1]) {
      expect(badgeOf(i).textContent).toBe("1");
      act(() => badgeOf(i).focus());
      const lg = ledgerOf(i);
      expect(lg.hidden).toBe(false);
      expect(must(lg.querySelector(".lg-line"), ".lg-line").textContent).toBe(`Browser → Notes: 1 link, last at ${clock(at(40))}`);
      expect([...lg.querySelectorAll(".lg-what")].map((r) => r.textContent)).toEqual([`Link dropped from Browser into Notes, ${clock(at(40))}`]);
      expect(must(lg.querySelector(".lg-go"), ".lg-go").getAttribute("aria-label")).toBe("Go to where it came from: Browser");
    }
    expect(badgeOf(0).getAttribute("aria-label")).toBe("Seam between Browser and Editor: 1 crossed this session");
    expect(badgeOf(1).getAttribute("aria-label")).toBe("Seam between Editor and Notes: 1 crossed this session");
  });

  it("keeps a neighbour's own row as before beside one from further off", () => {
    labSeams.value = true;
    show(three);
    act(() => { recordSeam({ from: { app: E, item: "e" }, to: { app: N, item: "n" }, kind: "paste", content: "text" }, at(41)); });
    act(() => { recordSeam({ from: { app: N, item: "n" }, to: { app: B, item: "a" }, kind: "paste", content: "text" }, at(42)); });
    act(() => badgeOf(1).focus());
    const lg = ledgerOf(1);
    expect(must(lg.querySelector(".lg-line"), ".lg-line").textContent).toBe(`Browser and Editor ↔ Notes: 2 pieces of text, last at ${clock(at(42))}`);
    expect([...lg.querySelectorAll(".lg-what")].map((r) => r.textContent)).toEqual([
      `Text pasted from Notes into Browser, ${clock(at(42))}`,
      `Text pasted from Editor, ${clock(at(41))}`,
    ]);
    // The first divider only had the far one.
    act(() => badgeOf(0).focus());
    expect([...ledgerOf(0).querySelectorAll(".lg-what")].map((r) => r.textContent)).toEqual([`Text pasted from Notes into Browser, ${clock(at(42))}`]);
  });

  it("goes back to the pane it came from from either divider", () => {
    labSeams.value = true;
    show(three);
    focusedId.value = "n";
    act(() => { recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "paste", content: "text" }, at(43)); });
    act(() => badgeOf(1).focus());
    vi.mocked(window.requestAnimationFrame).mockImplementation(() => 0);
    act(() => must(ledgerOf(1).querySelector<HTMLButtonElement>(".lg-go"), ".lg-go").click());
    expect(focusedId.value).toBe("a");
  });

  it("is heard once, though two marks draw it", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(at(44));
    labSeams.value = true;
    show(three);
    politeText.value = "";
    const heard: string[] = [];
    const off = politeText.subscribe((t) => { if (t) heard.push(t); });
    act(() => { recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "drop", content: "link" }, at(44)); });
    act(() => { vi.advanceTimersByTime(1000); });
    return Promise.resolve().then(() => {
      off();
      expect(heard).toEqual(["Link dropped from Browser into Notes."]);
    });
  });

  it("draws a crossing between a dock under the first column and the second column on the divider, not the dock's edge", () => {
    labSeams.value = true;
    show(dockFirst);
    act(() => { recordSeam({ from: { app: T, item: "t" }, to: { app: N, item: "n" }, kind: "paste", content: "text" }, at(45)); });
    expect(root.querySelector('.seam-mark[data-edge="dock"]')).toBeNull();
    act(() => badgeOf(0).focus());
    expect(must(ledgerOf(0).querySelector(".lg-line"), ".lg-line").textContent).toBe(`Terminal (dock) → Notes: 1 piece of text, last at ${clock(at(45))}`);
    expect([...ledgerOf(0).querySelectorAll(".lg-what")].map((r) => r.textContent)).toEqual([`Text pasted from Terminal (dock) into Notes, ${clock(at(45))}`]);
  });

  it("draws nothing with the lab off", () => {
    show(three);
    act(() => { recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "drop", content: "link" }, at(46)); });
    expect(root.querySelectorAll(".seam-mark")).toHaveLength(0);
    expect(seamLog.value).toEqual([]);
  });
});
