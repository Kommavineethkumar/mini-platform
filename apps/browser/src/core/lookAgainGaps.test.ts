// @vitest-environment happy-dom
// Look again, a step for removed paragraphs (pure part): which removed paragraphs get a stop, where each stood, and the order of stops.
import { afterEach, describe, expect, it, vi } from "vitest";
import { meaningfulChanges } from "./lookAgain";
import { rewritePairs } from "./lookAgainBefore";
import { gapStepLine, gapStops, hasStops, keptCountLabel, keptGapsLine, keptMixedLine, stopIndex, stopsOf, unseenGapCount, unseenStopIndex, whereLine } from "./lookAgainGaps";
import { markablePassages, marksScript } from "./lookAgainMarks";
import { runScript } from "./testScript";

const text = (...ps: string[]) => ps.join("\n\n");
const KEEP1 = "The harbour office is open every day of the week for questions.";
const KEEP2 = "Bicycles travel free on every sailing when there is room on deck.";
const GONE = "The winter timetable notice is no longer needed on this page.";
const NEW = "A new café opens at the pier next month for all travellers.";
const of = (before: string[], after: string[]) => {
  const prev = text(...before), latest = text(...after);
  const { entries } = meaningfulChanges(prev, latest);
  const pairs = rewritePairs(prev, latest, entries);
  return { entries, gaps: gapStops(prev, latest, entries, pairs) };
};

describe("gapStops", () => {
  it("gives a removed paragraph that replaced nothing a stop, by the paragraph before where it stood", () => {
    const { entries, gaps } = of([KEEP1, GONE, KEEP2], [KEEP1, KEEP2]);
    expect(entries.map((e) => e.kind)).toEqual(["removed"]);
    expect(gaps).toEqual([{ entry: 0, near: { text: KEEP1, end: true } }]);
  });

  it("uses the paragraph after it when it was first on the page", () => {
    const { gaps } = of([GONE, KEEP1, KEEP2], [KEEP1, KEEP2]);
    expect(gaps).toEqual([{ entry: 0, near: { text: KEEP1, end: false } }]);
  });

  it("skips short paragraphs as neighbours, and gives none when nothing is left", () => {
    expect(of([KEEP1, "Share", GONE], [KEEP1, "Share"]).gaps).toEqual([{ entry: 0, near: { text: KEEP1, end: true } }]);
    expect(of(["Menu", GONE], ["Menu"]).gaps).toEqual([{ entry: 0 }]);
  });

  it("leaves out a removed paragraph that a new one rewrote", () => {
    const { entries, gaps } = of(
      [KEEP1, "Viewings by appointment only, call the agent.", KEEP2],
      [KEEP1, "Viewings on Saturday morning, book a slot with the agent.", KEEP2],
    );
    expect(entries.map((e) => e.kind)).toEqual(["removed", "added"]);
    expect(gaps).toEqual([]);
  });

  it("keeps reading order among several, with an added paragraph as a neighbour too", () => {
    const { entries, gaps } = of([GONE, KEEP1, KEEP2, "An old line about parking near the ferry terminal."], [KEEP1, NEW, KEEP2]);
    expect(entries.map((e) => e.kind)).toEqual(["removed", "added", "removed"]);
    expect(gaps.map((g) => g.entry)).toEqual([0, 2]);
    expect(gaps[1].near).toEqual({ text: KEEP2, end: true });
  });
});

describe("stops", () => {
  const { entries, gaps } = of([GONE, KEEP1, KEEP2], [KEEP1, NEW, KEEP2, "Another new paragraph about the late summer sailings."]);
  const passages = markablePassages(entries);

  it("puts marks and removed paragraphs in one reading order", () => {
    expect(entries.map((e) => e.kind)).toEqual(["removed", "added", "added"]);
    const stops = stopsOf(passages, gaps);
    expect(stops.map((s) => s.kind)).toEqual(["gap", "mark", "mark"]);
    expect(stopIndex(stops, { index: 1 })).toBe(2);
    expect(stopIndex(stops, { index: 1, gap: 0 })).toBe(0);
    expect(stopsOf(passages).map((s) => s.kind)).toEqual(["mark", "mark"]);
  });

  it("starts from the first or last stop not seen yet", () => {
    const stops = stopsOf(passages, gaps);
    expect(unseenStopIndex(stops, (e) => e !== 0, 1)).toBe(1);
    expect(unseenStopIndex(stops, (e) => e === 0, -1)).toBe(0);
    expect(unseenStopIndex(stops, () => false, -1)).toBe(2);
  });

  it("says each step in words", () => {
    expect(gapStepLine(GONE, 0, 3)).toBe(`Change 1 of 3, removed: ${GONE}`);
    expect(whereLine({ text: KEEP1, end: true })).toBe(`It came after “${KEEP1}”.`);
    expect(whereLine({ text: KEEP1, end: false })).toBe(`It came before “${KEEP1}”.`);
    expect(whereLine(undefined)).toBe("");
  });
});

describe("marksScript with a place", () => {
  it("carries the neighbour, never anything else, and is plain without one", () => {
    const s = marksScript(["A passage"], 0, true, { text: KEEP1, end: true });
    expect(s).toContain(`var G=${JSON.stringify({ t: KEEP1, e: true })};`);
    expect(marksScript(["A passage"])).toContain("var G=null;");
    expect(marksScript(["A passage"], 0, true, { text: "", end: true })).toContain("var G=null;");
  });
});

describe("marksScript with a place, in a page", () => {
  afterEach(() => { document.body.innerHTML = ""; vi.restoreAllMocks(); });

  it("draws every mark alike and scrolls to the paragraph where the removed text stood", () => {
    document.body.innerHTML = `<p id="a">${KEEP1}</p><p id="b">${NEW}</p><p id="c">${KEEP2}</p>`;
    const scrolled: string[] = [];
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) { scrolled.push(this.id); });
    const r = runScript<{ ok: boolean; count: number; placed: boolean }>(marksScript([NEW], 0, true, { text: KEEP2, end: true }));
    expect(r).toMatchObject({ ok: true, count: 1, placed: true });
    expect(scrolled).toEqual(["c"]);
    expect(document.body.innerHTML).not.toContain(GONE);
  });

  it("answers placed false when the neighbour is not on the page, and does not scroll", () => {
    document.body.innerHTML = `<p id="b">${NEW}</p>`;
    const spy = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
    const r = runScript<{ ok: boolean; placed: boolean }>(marksScript([NEW], 0, true, { text: KEEP2, end: false }));
    expect(r).toMatchObject({ ok: true, placed: false });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("a page whose only changes are removals", () => {
  afterEach(() => { document.body.innerHTML = ""; vi.restoreAllMocks(); });

  it("has stops though it has nothing to mark", () => {
    const { entries, gaps } = of([KEEP1, GONE, KEEP2], [KEEP1, KEEP2]);
    expect(markablePassages(entries)).toEqual([]);
    expect(hasStops(entries, gaps)).toBe(true);
    expect(hasStops(entries, [])).toBe(false);
    expect(hasStops([], undefined)).toBe(false);
    const added = of([KEEP1], [KEEP1, NEW]);
    expect(hasStops(added.entries, added.gaps)).toBe(true);
  });

  it("scrolls to where the removed text stood with no passages, drawing nothing", () => {
    document.body.innerHTML = `<p id="a">${KEEP1}</p><p id="c">${KEEP2}</p>`;
    const scrolled: string[] = [];
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) { scrolled.push(this.id); });
    const r = runScript<{ ok: boolean; count: number; found: boolean[]; how: string; placed: boolean }>(marksScript([], 0, true, { text: KEEP1, end: true }));
    expect(r).toMatchObject({ ok: true, count: 0, found: [], how: "none", placed: true });
    expect(scrolled).toEqual(["a"]);
    expect(document.querySelector("[data-mini-look-again]")).toBeNull();
    expect(document.body.innerHTML).not.toContain(GONE);
  });

  it("answers as before with no passages and no place", () => {
    document.body.innerHTML = `<p>${KEEP1}</p>`;
    const spy = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
    expect(runScript(marksScript([], 0, false, null))).toMatchObject({ ok: true, count: 0, how: "none" });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("removal stops kept for a later look", () => {
  const gaps = [{ entry: 0 }, { entry: 2 }, { entry: 3 }];
  const ids = ["a", "b", "c", undefined];
  it("counts only the removal stops not seen yet, and none without an id", () => {
    expect(unseenGapCount(gaps, ids, [])).toBe(2);
    expect(unseenGapCount(gaps, ids, ["a"])).toBe(1);
    expect(unseenGapCount(gaps, ids, ["a", "c"])).toBe(0);
    expect(unseenGapCount(undefined, ids, [])).toBe(0);
    expect(unseenGapCount([], ids)).toBe(0);
  });
  it("says what is left in plain words", () => {
    expect(keptGapsLine(1)).toBe("1 removed paragraph hasn’t been seen yet. Next change shows where it was.");
    expect(keptGapsLine(3)).toBe("3 removed paragraphs haven’t been seen yet. Next change shows where they were.");
  });
  it("counts unseen removed paragraphs beside the marks on a mixed page", () => {
    expect(keptCountLabel(3, 0)).toBe("3 marked");
    expect(keptCountLabel(0, 2)).toBe("2 not seen");
    expect(keptCountLabel(3, 1)).toBe("3 marked, 1 removed");
    expect(keptMixedLine(1, 1)).toBe("1 change is still marked in the page, and 1 removed paragraph hasn’t been seen yet. Next change goes to the first one you haven’t seen.");
    expect(keptMixedLine(2, 3)).toBe("2 changes are still marked in the page, and 3 removed paragraphs haven’t been seen yet. Next change goes to the first one you haven’t seen.");
  });
});
