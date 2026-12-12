// @vitest-environment happy-dom
// Living seams, Undo one item: a crossing whose receiving app named where it landed has Undo on its ledger row. Only the
// press asks that pane to take it back out; the row then says it was taken back out, or why not. No row without a landing
// offers Undo.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const store = vi.hoisted(() => ({ focusView: vi.fn(), deliverParams: vi.fn() }));
vi.mock("../state/store", () => store);
vi.mock("./focusReturn", () => ({ focusFrontView: vi.fn() }));
const frames = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../state/seamUndo", async (orig) => {
  const real = await orig<typeof import("../state/seamUndo")>();
  return { ...real, undoCrossing: (row: { target: string; landing: string }, name: string) => real.undoCrossing(row, name, { call: frames.call }) };
});

import { SeamMark } from "./SeamMark";
import { labSeams, resetLabsForTest } from "../state/labs";
import { clearSeams, recordSeam, seamLog } from "../state/seamsSession";
import { dividerSeams } from "../state/seamDivider";
import { seamPairs } from "../state/seams";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const B = "dev.mini.browser", N = "dev.mini.notes";
const shown = [{ id: "a", appId: B }, { id: "n", appId: N }];
let root: HTMLElement;

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  labSeams.value = true;
  frames.call.mockReset();
});
afterEach(() => { act(() => render(null, root)); root.remove(); clearSeams(); resetLabsForTest(); });

const draw = () => {
  const [d] = dividerSeams(seamPairs(seamLog.value), shown, shown);
  act(() => render(h(SeamMark, { seam: must(d, "divider seam"), leftName: "Browser", rightName: "Notes", style: {}, shown }), root));
};
const open = () => act(() => must(root.querySelector<HTMLButtonElement>(".seam-badge"), ".seam-badge").focus());
const undos = () => [...root.querySelectorAll<HTMLButtonElement>(".lg-undo")];
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); }); };

describe("Undo on the seam's ledger", () => {
  it("is offered only where the receiving app named where it landed", () => {
    const now = Date.now();
    recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "paste", content: "link", landing: "n1" }, now - 2000);
    recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "drop", content: "file" }, now - 1000);
    draw(); open();
    expect(undos()).toHaveLength(1);
    expect(must(undos()[0]).getAttribute("aria-label")).toBe("Undo: take this link back out of Notes");
    expect(frames.call).not.toHaveBeenCalled(); // nothing happens without the press
  });

  it("asks that pane on the press, then says it was taken back out", async () => {
    recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "paste", content: "text", landing: "n7" });
    frames.call.mockResolvedValue({ output: { ok: true } });
    draw(); open();
    act(() => must(undos()[0]).click());
    await settle();
    draw();
    expect(frames.call).toHaveBeenCalledWith("n", "seam.undo", { landing: "n7" });
    expect(undos()).toHaveLength(0);
    expect(must(root.querySelector(".lg-done")).textContent).toBe("Taken back out");
  });

  it("shows the app's reason when it could not, and keeps Undo for another try", async () => {
    recordSeam({ from: { app: B, item: "a" }, to: { app: N, item: "n" }, kind: "paste", content: "text", landing: "n8" });
    frames.call.mockResolvedValue({ output: { ok: false, reason: "Open the note it went into in this pane, then try again." } });
    draw(); open();
    act(() => must(undos()[0]).click());
    await settle();
    expect(must(root.querySelector(".lg-undo-note")).textContent).toBe("Open the note it went into in this pane, then try again.");
    expect(undos()).toHaveLength(1);
    expect(seamLog.value[0]?.undone).toBeUndefined();
  });
});
