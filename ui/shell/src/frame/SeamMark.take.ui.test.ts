// @vitest-environment happy-dom
// Living seams, a living source: a crossing whose source changed says so on its ledger row, the count carries a mark and
// the seam stays awake. "Take the change" shows only where the receiving app named where it landed; only its press asks
// the two panes, and the row then drops the mark.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const store = vi.hoisted(() => ({ focusView: vi.fn(), deliverParams: vi.fn() }));
vi.mock("../state/store", () => store);
vi.mock("./focusReturn", () => ({ focusFrontView: vi.fn() }));
const frames = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../state/seamTake", async (orig) => {
  const real = await orig<typeof import("../state/seamTake")>();
  return { ...real, takeChange: (row: import("../state/seamTake").TakeRow, n: { from: string; to: string }) => real.takeChange(row, n, { call: frames.call }) };
});

import { SeamMark } from "./SeamMark";
import { labSeams, resetLabsForTest } from "../state/labs";
import { clearSeams, markSourceChanged, recordSeam, seamLog } from "../state/seamsSession";
import { dividerSeams } from "../state/seamDivider";
import { seamPairs } from "../state/seams";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const N = "dev.mini.notes", E = "dev.mini.editor";
const shown = [{ id: "a", appId: N }, { id: "b", appId: E }];
let root: HTMLElement;

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  labSeams.value = true;
  frames.call.mockReset();
});
afterEach(() => { act(() => render(null, root)); root.remove(); clearSeams(); resetLabsForTest(); });

const draw = () => {
  const [d] = dividerSeams(seamPairs(seamLog.value), shown, shown);
  act(() => render(h(SeamMark, { seam: must(d, "divider seam"), leftName: "Notes", rightName: "Editor", style: {}, shown }), root));
};
const open = () => act(() => must(root.querySelector<HTMLButtonElement>(".seam-badge"), ".seam-badge").focus());
const takes = () => [...root.querySelectorAll<HTMLButtonElement>(".lg-take")];
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };

describe("Take the change on the seam's ledger", () => {
  it("says what changed, marks the count, keeps the seam awake, and offers the press only with a landing", () => {
    const long = Date.now() - 60 * 60_000;
    recordSeam({ from: { app: N, item: "a" }, to: { app: E, item: "b" }, kind: "paste", content: "text", source: "s1", landing: "e1" }, long);
    recordSeam({ from: { app: N, item: "a" }, to: { app: E, item: "b" }, kind: "paste", content: "text", source: "s2" }, long + 1);
    draw();
    expect(root.querySelector(".seam-mark")?.hasAttribute("data-quiet")).toBe(true);
    markSourceChanged("a", "s1"); markSourceChanged("a", "s2");
    draw(); open();
    const mark = must(root.querySelector(".seam-mark"));
    expect(mark.hasAttribute("data-changed")).toBe(true);
    expect(mark.hasAttribute("data-quiet")).toBe(false);
    expect(must(root.querySelector(".seam-badge")).getAttribute("aria-label")).toContain("2 changed where they came from");
    expect(root.querySelectorAll(".lg-changed")).toHaveLength(2);
    expect(takes()).toHaveLength(1);
    expect(must(takes()[0]).getAttribute("aria-label")).toBe("Take the change: replace this text in Editor with how it reads in Notes now");
    expect(frames.call).not.toHaveBeenCalled(); // nothing moves without the press
  });

  it("asks the two panes on the press, then drops the mark", async () => {
    recordSeam({ from: { app: N, item: "a" }, to: { app: E, item: "b" }, kind: "drop", content: "text", source: "s1", landing: "e1" });
    markSourceChanged("a", "s1");
    frames.call.mockImplementation(async (_i: string, _a: string, name: string) => (name === "seam.source" ? { output: { ok: true, text: "fresh" } } : { output: { ok: true } }));
    draw(); open();
    act(() => must(takes()[0]).click());
    await settle();
    draw();
    expect(frames.call).toHaveBeenNthCalledWith(1, "a", N, "seam.source", { source: "s1" });
    expect(frames.call).toHaveBeenNthCalledWith(2, "b", E, "seam.update", { landing: "e1", text: "fresh" });
    expect(takes()).toHaveLength(0);
    expect(root.querySelector(".lg-changed")).toBeNull();
    expect(root.querySelector(".seam-mark")?.hasAttribute("data-changed")).toBe(false);
  });

  it("shows why not and keeps the press for another try", async () => {
    recordSeam({ from: { app: N, item: "a" }, to: { app: E, item: "b" }, kind: "paste", content: "text", source: "s1", landing: "e1" });
    markSourceChanged("a", "s1");
    frames.call.mockResolvedValue({ output: { ok: false, reason: "That passage is no longer in the note." } });
    draw(); open();
    act(() => must(takes()[0]).click());
    await settle();
    expect(must(root.querySelector(".lg-undo-note")).textContent).toBe("That passage is no longer in the note.");
    expect(takes()).toHaveLength(1);
  });
});
