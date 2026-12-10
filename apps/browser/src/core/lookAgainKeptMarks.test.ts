// @vitest-environment happy-dom
// Look again (Labs), marks kept until every change is seen: the quiet page script (all alike, none current, no scroll), where
// stepping starts from kept marks, and the number the top band's chip wears.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MARK_NAME, clearMarksScript, marksScript, unseenMarkIndex, type MarkPassage } from "./lookAgainMarks";
import { chipCount } from "./lookAgainSeen";
import { runScript } from "./testScript";

type MarksRun = { ok: boolean; found: boolean[]; count: number; index: number; how: string };
const run = (script: string) => runScript<MarksRun>(script);

describe("the quiet page script", () => {
  const g = globalThis as Record<string, unknown>;
  const savedCSS = g.CSS, savedHighlight = g.Highlight;
  class FakeHighlight { ranges: Range[] = []; add(r: Range) { this.ranges.push(r); } }
  let reg: Map<string, FakeHighlight>;
  beforeEach(() => {
    reg = new Map(); g.CSS = { highlights: reg }; g.Highlight = FakeHighlight;
    document.body.innerHTML = `<article><p>Trains to the coast run every hour from the main station.</p><p>The fare is now €24 each way.</p></article>`;
  });
  afterEach(() => { run(clearMarksScript); g.CSS = savedCSS; g.Highlight = savedHighlight; document.body.innerHTML = ""; vi.restoreAllMocks(); });

  it("marks every passage alike, makes none current and does not scroll", () => {
    const scroll = vi.fn();
    (Element.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView = scroll;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 5000, bottom: 5020, height: 20, left: 0, right: 10, width: 10, x: 0, y: 5000, toJSON() {} } as DOMRect);
    const r = run(marksScript(["Trains to the coast run every hour from the main station.", "The fare is now €24 each way."], 1, true));
    expect(r).toMatchObject({ ok: true, found: [true, true], count: 2, how: "highlight" });
    expect(reg.get(MARK_NAME)?.ranges).toHaveLength(2);
    expect(reg.get(`${MARK_NAME}-current`)?.ranges).toHaveLength(0);
    expect(scroll).not.toHaveBeenCalled();
  });

  it("an ordinary run still has a current mark", () => {
    run(marksScript(["Trains to the coast run every hour from the main station.", "The fare is now €24 each way."], 1));
    expect(reg.get(MARK_NAME)?.ranges).toHaveLength(1);
    expect(reg.get(`${MARK_NAME}-current`)?.ranges).toHaveLength(1);
  });
});

describe("where stepping starts from kept marks", () => {
  const ps: MarkPassage[] = [
    { entry: 0, kind: "added", text: "a" },
    { entry: 2, kind: "added", text: "b" },
    { entry: 3, kind: "changed", text: "c" },
    { entry: 5, kind: "added", text: "d" },
  ];
  it("Next goes to the first change not seen yet, Previous to the last", () => {
    const unseen = (e: number) => e === 2 || e === 3;
    expect(unseenMarkIndex(ps, unseen, 1)).toBe(1);
    expect(unseenMarkIndex(ps, unseen, -1)).toBe(2);
  });
  it("with every passage seen, the first or the last", () => {
    expect(unseenMarkIndex(ps, () => false, 1)).toBe(0);
    expect(unseenMarkIndex(ps, () => false, -1)).toBe(3);
    expect(unseenMarkIndex([], () => true, 1)).toBe(0);
  });
});

describe("the top band's change count", () => {
  it("counts what is not seen yet while some is", () => {
    expect(chipCount({ added: 2, removed: 1, changed: 1, unseen: 2 })).toBe(2);
  });
  it("counts every change when none or all are seen", () => {
    expect(chipCount({ added: 2, removed: 1, changed: 1 })).toBe(4);
    expect(chipCount({ added: 2, removed: 1, unseen: 3 })).toBe(3);
    expect(chipCount({ added: 2, removed: 1, unseen: 0, seen: true })).toBe(3);
  });
});
