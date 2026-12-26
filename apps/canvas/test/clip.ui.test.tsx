// @vitest-environment happy-dom
// The Inspect panel's "Contents" control for frames (ReviewPanel.tsx): one batch for however many frames are selected,
// nothing for a viewer or for a selection with no frame, and one undo puts every frame back. The undo here is the
// model's (stepHistory), as review.ui.test.tsx does it: the panel only hands its operations to onWrite.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { ReviewPanel, type ReviewPanelProps } from "../src/ReviewPanel";
import { emptyHistory, record, stepHistory, transact, type BoxShape, type Doc, type DocOp, type ShapeId } from "../src/model";

const [F1, F2, F3, R] = ["c2:1", "c2:2", "c2:3", "c2:4"] as ShapeId[];
const shape = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 100, h: 50, rot: 0, fill: "accent", stroke: "accent", ...o });
const frame = (o: Partial<BoxShape> = {}) => shape({ kind: "frame", w: 300, h: 200, fill: "neutral", stroke: "neutral", ...o });
const base = (): Doc => new Map<ShapeId, BoxShape>([[F1, frame()], [F2, frame({ x: 400 })], [F3, frame({ x: 800, clip: true })], [R, shape({ x: 50 })]]);
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

let host: HTMLElement | null = null;
afterEach(() => { if (host) { render(null, host); host.remove(); host = null; } });

function mount(o: Partial<ReviewPanelProps> = {}) {
  const writes: DocOp[][] = [];
  const props: ReviewPanelProps = {
    doc: base(), selection: [F1, F2], readOnly: false, onWrite: (ops) => { writes.push(ops); return ops.length > 0; },
    frame: null, frameName: () => "Frame", threads: [], comments: { room: null, readOnly: false, full: false },
    me: { id: "usr_me", name: "Me" }, onOpenComments: vi.fn(), onClose: vi.fn(), ...o,
  };
  const el = document.createElement("div");
  host = el;
  document.body.append(el);
  act(() => { render(<ReviewPanel {...props} />, el); });
  return { el, writes };
}

const contents = (el: HTMLElement) => el.querySelector<HTMLElement>('[role="radiogroup"][aria-label^="Contents"]');
const choose = async (el: HTMLElement, label: string) => {
  const b = [...must(contents(el)).querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent === label);
  await act(async () => { must(b).click(); });
};
const keysOf = (d: Doc, id: ShapeId) => Object.keys(must(d.get(id)));

describe("the Contents control", () => {
  it("offers Show all and Clip to frame for a frame, with the current choice selected", () => {
    const { el } = mount({ selection: [F3] });
    expect([...must(contents(el)).querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Show all", "Clip to frame"]);
    expect(must(must(contents(el)).querySelector('[aria-checked="true"]')).textContent).toBe("Clip to frame");
    expect(must(contents(el)).getAttribute("aria-label")).toBe("Contents");
  });

  it("writes one batch with one update for each of two selected frames, and one undo puts both back", async () => {
    const start = base();
    const { el, writes } = mount({ doc: start, selection: [F1, F2] });
    await choose(el, "Clip to frame");
    expect(writes).toEqual([[{ op: "update", id: F1, patch: { clip: true } }, { op: "update", id: F2, patch: { clip: true } }]]);
    const t = transact(start, must(writes[0]));
    expect(t.doc.get(F1)).toMatchObject({ clip: true });
    expect(t.doc.get(F2)).toMatchObject({ clip: true });
    // One step back: neither frame holds the field again, not even as `false` or `undefined`.
    const back = stepHistory(record(emptyHistory(), t.inverse), t.doc, "undo");
    expect(back?.doc).toEqual(start);
    expect(keysOf(must(back).doc, F1)).not.toContain("clip");
    expect(keysOf(must(back).doc, F2)).not.toContain("clip");
  });

  it("turning it off writes no `clip` key, and leaves a frame that was already off alone", async () => {
    const start = base();
    const { el, writes } = mount({ doc: start, selection: [F1, F3] });
    expect(must(contents(el)).getAttribute("aria-label")).toBe("Contents, mixed");
    expect(contents(el)?.querySelector('[aria-checked="true"]')).toBeNull();
    await choose(el, "Show all");
    // Only F3 changes: F1 already shows all.
    expect(writes).toEqual([[{ op: "update", id: F3, patch: { clip: undefined } }]]);
    const after = transact(start, must(writes[0])).doc;
    expect(keysOf(after, F3)).not.toContain("clip");
  });

  it("from a mixed pair, Clip to frame changes only the frame that was off", async () => {
    const { el, writes } = mount({ selection: [F1, F3] });
    await choose(el, "Clip to frame");
    expect(writes).toEqual([[{ op: "update", id: F1, patch: { clip: true } }]]);
  });

  it("offers a keyboard entry into mixed frame contents without choosing anything on focus", async () => {
    const { el, writes } = mount({ selection: [F1, F3] });
    const control = must(contents(el));
    const options = [...control.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    expect(options.map(option => option.tabIndex)).toEqual([0, -1]);
    expect(control.querySelector('[aria-checked="true"]')).toBeNull();
    options[0]?.focus();
    expect(document.activeElement).toBe(options[0]);
    expect(writes).toEqual([]);
    await act(async () => { options[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); });
    expect(writes).toEqual([[{ op: "update", id: F1, patch: { clip: true } }]]);
  });

  it("is absent for a viewer", () => {
    const { el } = mount({ selection: [F1, F2], readOnly: true });
    expect(contents(el)).toBeNull();
    expect(el.textContent).not.toContain("Clip to frame");
  });

  it("is absent when no frame is selected, and when nothing is", () => {
    expect(contents(mount({ selection: [R] }).el)).toBeNull();
    expect(contents(mount({ selection: [] }).el)).toBeNull();
  });

  it("with a rect and a frame selected it acts on the frame alone", async () => {
    const { el, writes } = mount({ selection: [R, F1] });
    await choose(el, "Clip to frame");
    expect(writes).toEqual([[{ op: "update", id: F1, patch: { clip: true } }]]);
  });
});
