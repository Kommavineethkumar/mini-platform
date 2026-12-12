// @vitest-environment happy-dom
// Living seams, round fifty-eight: earlier crossings. The ledger opens on the latest four plus any earlier crossing that
// changed where it came from, so the count's dot always leads to a row; "Show N earlier crossings" lists every crossing of
// the seam the log still holds, each with its own Go to, Undo and Take the change; closing the ledger folds it again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const store = vi.hoisted(() => ({ focusView: vi.fn(), deliverParams: vi.fn() }));
vi.mock("../state/store", () => store);
vi.mock("./focusReturn", () => ({ focusFrontView: vi.fn() }));
const frames = vi.hoisted(() => ({ undo: vi.fn() }));
vi.mock("../state/seamUndo", () => ({ undoCrossing: frames.undo }));

import { SeamMark } from "./SeamMark";
import { labSeams, resetLabsForTest } from "../state/labs";
import { clearSeams, markSourceChanged, recordSeam, seamLog } from "../state/seamsSession";
import { dividerSeams, dockSeam, foldRows, ledgerRows } from "../state/seamDivider";
import { seamPairs } from "../state/seams";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const B = "dev.mini.browser", N = "dev.mini.notes", T = "dev.mini.terminal";
const shown = [{ id: "a", appId: B }, { id: "n", appId: N }];
let root: HTMLElement;

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  labSeams.value = true;
  store.focusView.mockClear(); store.deliverParams.mockClear();
  frames.undo.mockReset();
});
afterEach(() => { act(() => render(null, root)); root.remove(); clearSeams(); resetLabsForTest(); });

const draw = () => {
  const [d] = dividerSeams(seamPairs(seamLog.value), shown, shown);
  act(() => render(h(SeamMark, { seam: must(d, "divider seam"), leftName: "Browser", rightName: "Notes", style: {}, shown }), root));
};
const badge = () => must(root.querySelector<HTMLButtonElement>(".seam-badge"), ".seam-badge");
const ledger = () => must(root.querySelector<HTMLElement>(".seam-ledger"), ".seam-ledger");
const moreBtn = () => root.querySelector<HTMLButtonElement>(".lg-more");
const whats = () => [...root.querySelectorAll(".lg-what")].map((e) => must(e.textContent).split(",")[0]);
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };

/** Six pastes from Browser into Notes, the oldest landed at "l0" (Undo-able) and lifted under "s0" (a living source). */
const six = () => {
  const now = Date.now();
  for (let i = 0; i < 6; i++) {
    recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "paste", content: i === 0 ? "link" : "text", landing: `l${i}`, source: `s${i}` }, now - 60_000 + i * 1000);
  }
};

describe("foldRows", () => {
  it("keeps the latest few and every earlier row still marked changed, and counts the rest", () => {
    six();
    markSourceChanged("a", "s1");
    const all = ledgerRows(seamLog.value, { left: "a", right: "n" }, shown, Number.MAX_SAFE_INTEGER).rows;
    expect(all).toHaveLength(6);
    const f = foldRows(all, 4);
    expect(f.rows.map((r) => r.landing)).toEqual(["l5", "l4", "l3", "l2", "l1"]);
    expect(f.more).toBe(1);
    expect(foldRows(all.slice(0, 3), 4)).toEqual({ rows: all.slice(0, 3), more: 0 });
  });
});

describe("earlier crossings on the ledger", () => {
  it("unfolds every crossing the log holds, with Undo on the earliest, and folds back", async () => {
    six();
    draw();
    act(() => badge().focus());
    expect(root.querySelectorAll(".lg-row")).toHaveLength(4);
    const btn = must(moreBtn(), ".lg-more");
    expect(btn.textContent).toBe("Show 2 earlier crossings");
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    act(() => btn.focus());
    act(() => btn.click());
    expect(ledger().hidden).toBe(false);
    expect(root.querySelectorAll(".lg-row")).toHaveLength(6);
    expect(whats()[5]).toBe("Link pasted from Browser");
    expect(must(moreBtn()).textContent).toBe("Show only the latest");
    expect(must(moreBtn()).getAttribute("aria-expanded")).toBe("true");
    expect(root.querySelector(".lg-rows")?.hasAttribute("data-all")).toBe(true);
    expect(document.activeElement).toBe(moreBtn()); // the keyboard stays on the toggle
    // The earliest row acts like any other, only on its own press.
    frames.undo.mockResolvedValue({ ok: true });
    const undos = [...root.querySelectorAll<HTMLButtonElement>(".lg-undo")];
    expect(undos).toHaveLength(6);
    expect(frames.undo).not.toHaveBeenCalled();
    act(() => must(undos[5]).click());
    await settle();
    expect(frames.undo).toHaveBeenCalledTimes(1);
    expect(frames.undo.mock.calls[0]?.[0]).toEqual({ target: "n", landing: "l0" });
    act(() => must(root.querySelectorAll<HTMLButtonElement>(".lg-go")[5]).click());
    expect(store.focusView).toHaveBeenLastCalledWith("a");
  });

  it("folds again when the ledger closes", () => {
    six();
    draw();
    act(() => badge().focus());
    act(() => must(moreBtn()).click());
    expect(root.querySelectorAll(".lg-row")).toHaveLength(6);
    act(() => { badge().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(ledger().hidden).toBe(true);
    act(() => { badge().blur(); badge().focus(); });
    expect(ledger().hidden).toBe(false);
    expect(root.querySelectorAll(".lg-row")).toHaveLength(4);
    expect(must(moreBtn()).textContent).toBe("Show 2 earlier crossings");
  });

  it("keeps an earlier crossing that changed where it came from on the folded ledger, with Take the change", () => {
    six();
    markSourceChanged("a", "s0");
    draw();
    act(() => badge().focus());
    expect(root.querySelector(".seam-mark")?.hasAttribute("data-changed")).toBe(true);
    expect(root.querySelectorAll(".lg-row")).toHaveLength(5);
    expect(whats()[4]).toBe("Link pasted from Browser");
    expect(root.querySelectorAll(".lg-take")).toHaveLength(1);
    expect(must(moreBtn()).textContent).toBe("Show 1 earlier crossing");
  });

  it("has no toggle with four crossings or fewer", () => {
    for (let i = 0; i < 4; i++) recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "drop", content: "link" }, Date.now() - 4000 + i);
    draw();
    act(() => badge().focus());
    expect(moreBtn()).toBeNull();
    expect(root.querySelectorAll(".lg-row")).toHaveLength(4);
  });

  it("unfolds the dock's top edge the same way", () => {
    const dockShown = [{ id: "a", appId: B }, { id: "t", appId: T }];
    for (let i = 0; i < 5; i++) recordSeam({ from: { app: T, item: "t" }, to: { app: B, item: "a" }, kind: "paste", content: "text" }, Date.now() - 5000 + i);
    const d = must(dockSeam(seamPairs(seamLog.value), { id: "t", appId: T }, [{ id: "a", appId: B }], dockShown), "dock seam");
    act(() => render(h(SeamMark, { seam: d, names: { a: "Browser", t: "Terminal (dock)" }, style: {}, shown: dockShown }), root));
    act(() => badge().focus());
    expect(root.querySelectorAll(".lg-row")).toHaveLength(4);
    act(() => must(moreBtn()).click());
    expect(root.querySelectorAll(".lg-row")).toHaveLength(5);
  });
});
