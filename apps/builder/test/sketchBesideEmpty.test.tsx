// @vitest-environment happy-dom
// The sketch beside the app (Trail, Labs; ui/SketchBeside.tsx), Polish: a comparison with no rows (nothing with words on either
// side) shows one calm sentence instead of a summary over an empty list. The SDK answers null for a sketch with no words, so the
// empty answer is put in by hand here, as a guard for any other way it could come.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/core/sketchDiff", async (original) => {
  const m = await original<typeof import("../src/core/sketchDiff")>();
  return { ...m, sketchDiff: () => ({ sketch: [{ k: "button", t: "+" }], app: [], rows: [], counts: { sketched: 0, same: 0, renamed: 0, missing: 0, added: 0 } }) };
});
import { SKETCH_EMPTY_WORDS, useSketchBeside, type UseSketchBeside } from "../src/ui/SketchBeside";

let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); });

function Harness(o: UseSketchBeside) {
  const sb = useSketchBeside(o);
  return h("div", null, sb?.toggle ?? null, sb?.panel ?? null);
}

describe("the Sketch panel with nothing to compare", () => {
  it("says so in one calm sentence, with no summary and no empty list", async () => {
    const o: UseSketchBeside = { on: true, sketch: [{ k: "button", t: "+" }], parts: [], project: "p1", onPoint: vi.fn(), onAdd: vi.fn() };
    act(() => { render(h(Harness, o), root); });
    await act(async () => { root.querySelector<HTMLButtonElement>("button.bd-sb-toggle")?.click(); });
    const panel = root.querySelector("aside.bd-sb");
    expect(panel?.querySelector(".bd-sb-empty")?.textContent).toBe(SKETCH_EMPTY_WORDS);
    expect(SKETCH_EMPTY_WORDS).toBe("There are no parts with words to compare in the sketch or the app.");
    expect(panel?.querySelector(".bd-sb-sum")).toBeNull();
    expect(panel?.querySelectorAll(".bd-sb-list")).toHaveLength(0);
  });
});
