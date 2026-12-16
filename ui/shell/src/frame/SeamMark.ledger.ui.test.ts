// @vitest-environment happy-dom
// Living seams, round fifteen: the ledger is something to act on. Each row goes back to the pane it came from and, when that
// pane's app said where it was lifted, hands the app its own place back (`view.params`), only on the press; the seam fades
// after a quiet while; the foot shows the session's total and Clear seams. Kinds only, never what crossed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const store = vi.hoisted(() => ({ focusView: vi.fn(), deliverParams: vi.fn() }));
vi.mock("../state/store", () => store);
vi.mock("./focusReturn", () => ({ focusFrontView: vi.fn() }));

import { SeamMark } from "./SeamMark";
import { labSeams, resetLabsForTest } from "../state/labs";
import { clearSeams, recordSeam, seamLog, seamTotal } from "../state/seamsSession";
import { dividerSeams, SEAM_QUIET_MS } from "../state/seamDivider";
import { seamPairs } from "../state/seams";

/** The value, or a failed test: in place of a non-null assertion. */
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const B = "dev.mini.browser", N = "dev.mini.notes";
const shown = [{ id: "a", appId: B }, { id: "n", appId: N }];
let root: HTMLElement;

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  labSeams.value = true;
  store.focusView.mockClear(); store.deliverParams.mockClear();
});
afterEach(() => { act(() => render(null, root)); root.remove(); clearSeams(); resetLabsForTest(); vi.useRealTimers(); });

const draw = () => {
  const [d] = dividerSeams(seamPairs(seamLog.value), shown, shown);
  act(() => render(h(SeamMark, { seam: must(d, "divider seam"), leftName: "Browser", rightName: "Notes", style: {}, shown }), root));
};
const badge = () => must(root.querySelector<HTMLButtonElement>(".seam-badge"), ".seam-badge");
const ledger = () => must(root.querySelector<HTMLElement>(".seam-ledger"), ".seam-ledger");
const gos = () => [...root.querySelectorAll<HTMLButtonElement>(".lg-go")];

describe("the ledger's rows", () => {
  it("go to the pane it came from, and hand back the place only that pane's app gave", () => {
    const now = Date.now();
    recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "drop", content: "link" }, now - 2000);
    recordSeam({ from: { app: N, item: "n" }, to: { app: B, item: "a" }, kind: "paste", content: "text", place: { noteId: "n_1" } }, now - 1000);
    draw();
    act(() => badge().focus());
    expect([...root.querySelectorAll(".lg-what")].map((e) => must(e.textContent, ".lg-what text").split(",")[0])).toEqual(["Text pasted from Notes", "Link dropped from Browser"]);
    act(() => must(gos()[0], "first .lg-go").click());
    expect(store.focusView).toHaveBeenCalledWith("n");
    expect(store.deliverParams).toHaveBeenCalledWith("n", { noteId: "n_1" });
    act(() => badge().focus());
    act(() => must(gos()[1], "second .lg-go").click());
    expect(store.focusView).toHaveBeenLastCalledWith("a");
    expect(store.deliverParams).toHaveBeenCalledTimes(1); // no place, nothing handed to the app
  });

  it("never keeps a place that could carry words or an address", () => {
    recordSeam({ from: { app: N, item: "n" }, to: { app: B, item: "a" }, kind: "paste", content: "text", place: { q: "meeting notes" } });
    recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "paste", content: "link", place: { url: "https://fixture.invalid/x" } });
    expect(seamLog.value.every((s) => !("place" in s))).toBe(true);
    draw();
    expect(root.textContent).not.toMatch(/fixture|meeting/);
  });

  it("lists the latest four and counts the rest", () => {
    for (let i = 0; i < 6; i++) recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "drop", content: "file" }, Date.now() - 6000 + i * 1000);
    draw();
    expect(gos()).toHaveLength(4);
    expect(must(root.querySelector(".lg-more"), ".lg-more").textContent).toBe("Show 2 earlier crossings");
  });

  it("Escape from a row closes the ledger and puts the keyboard back on the count", () => {
    recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "drop", content: "link" });
    draw();
    act(() => badge().focus());
    act(() => must(gos()[0], "first .lg-go").focus());
    expect(ledger().hidden).toBe(false); // moving into the ledger keeps it open
    act(() => { must(gos()[0], "first .lg-go").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(ledger().hidden).toBe(true);
    expect(document.activeElement).toBe(badge());
  });
});

describe("the ledger's foot", () => {
  it("shows the session's total, past the log's cap, and Clear seams forgets it all", () => {
    recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "drop", content: "link" });
    recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "drop", content: "link" });
    draw();
    expect(must(root.querySelector(".lg-total"), ".lg-total").textContent).toBe("2 crossings between panes in this window this session");
    act(() => badge().focus());
    act(() => must(root.querySelector<HTMLButtonElement>(".lg-clear"), ".lg-clear").click());
    expect(seamLog.value).toEqual([]);
    expect(seamTotal.value).toBe(0);
  });
  it("turning the lab off forgets the total too", () => {
    recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "drop", content: "link" });
    labSeams.value = false;
    expect(seamTotal.value).toBe(0);
  });
});

describe("a quiet seam", () => {
  it("fades once nothing has crossed for a while, and comes back on hover", () => {
    vi.useFakeTimers();
    recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "drop", content: "link" });
    draw();
    const mark = must(root.querySelector(".seam-mark"), ".seam-mark");
    expect(mark.hasAttribute("data-quiet")).toBe(false);
    act(() => { vi.advanceTimersByTime(SEAM_QUIET_MS + 100); });
    expect(mark.hasAttribute("data-quiet")).toBe(true);
    act(() => { badge().dispatchEvent(new MouseEvent("mouseenter")); });
    expect(mark.hasAttribute("data-quiet")).toBe(false);
  });
});

describe("the over-a-page check", () => {
  it("is not run while the window is hidden, and catches up when it is shown", () => {
    vi.useFakeTimers();
    let shown = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => shown });
    try {
      recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "drop", content: "link" });
      draw();
      const measure = vi.spyOn(Element.prototype, "getBoundingClientRect");
      shown = "hidden"; document.dispatchEvent(new Event("visibilitychange"));
      measure.mockClear();
      act(() => { vi.advanceTimersByTime(4500); });
      expect(measure).not.toHaveBeenCalled();
      shown = "visible"; document.dispatchEvent(new Event("visibilitychange"));
      act(() => { vi.advanceTimersByTime(1500); });
      expect(measure).toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      delete (document as { visibilityState?: unknown }).visibilityState;
    }
  });
});
