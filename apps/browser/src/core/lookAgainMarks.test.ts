// @vitest-environment happy-dom
// Look again (Labs), marks in the page: the pure rules and the page script, run here against a page in happy-dom.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MARK_ATTR, MARK_NAME, MAX_MARKS, clearMarksScript, markablePassages, marksScript, passageGist, readMarksResult, stepIndex, stepLine,
} from "./lookAgainMarks";
import type { DiffEntry } from "./lookAgain";
import { runScript } from "./testScript";

type MarksRun = { ok: boolean; found: boolean[]; count: number; index: number; how: string };
const run = (script: string) => runScript<MarksRun>(script);

describe("which passages are marked", () => {
  const entries: DiffEntry[] = [
    { kind: "removed", text: "The old opening paragraph that went away." },
    { kind: "added", text: "  A new   paragraph about the fare. " },
    { kind: "changed", text: "The fare is now €24 each way.", before: "The fare is now €22 each way.", parts: ["The fare is now ", { from: "€22", to: "€24" }, " each way."] },
  ];

  it("marks added and changed text, never removed text, in reading order", () => {
    const p = markablePassages(entries);
    expect(p).toEqual([
      { entry: 1, kind: "added", text: "A new paragraph about the fare." },
      { entry: 2, kind: "changed", text: "The fare is now €24 each way." },
    ]);
    expect(p.some((x) => x.text.includes("old opening"))).toBe(false);
  });

  it("caps how many are marked", () => {
    const many: DiffEntry[] = Array.from({ length: MAX_MARKS + 5 }, (_, i) => ({ kind: "added", text: `Paragraph number ${i} is new here.` }));
    expect(markablePassages(many)).toHaveLength(MAX_MARKS);
    expect(markablePassages(many, 1)).toHaveLength(1);
  });

  it("only removed paragraphs: nothing to mark", () => {
    expect(markablePassages([{ kind: "removed", text: "Gone from the page now." }])).toEqual([]);
  });
});

describe("stepping and what is said", () => {
  it("wraps round at both ends", () => {
    expect(stepIndex(0, 1, 3)).toBe(1);
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(0, -1, 3)).toBe(2);
    expect(stepIndex(5, 0, 3)).toBe(2);
    expect(stepIndex(0, 1, 0)).toBe(0);
  });

  it("says the step and a short form of the passage", () => {
    expect(stepLine({ entry: 0, kind: "added", text: "Doors open at seven." }, 1, 4)).toBe("Change 2 of 4, added: Doors open at seven.");
    expect(stepLine({ entry: 0, kind: "changed", text: "The fare is €24." }, 0, 1)).toBe("Change 1 of 1, changed: The fare is €24.");
    const long = passageGist("word ".repeat(80));
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith("…")).toBe(true);
  });

  it("reads only a well-formed answer from the page", () => {
    expect(readMarksResult(null, 1)).toBeNull();
    expect(readMarksResult({ ok: false }, 1)).toBeNull();
    expect(readMarksResult({ ok: true, found: [true] }, 2)).toBeNull();
    expect(readMarksResult({ ok: true, found: [true, false, true], index: 1, how: "highlight" }, 3)).toEqual({ found: [true, false, true], count: 2, index: 1, how: "highlight" });
    expect(readMarksResult({ ok: true, found: [true], index: 9, how: "?" }, 1)).toEqual({ found: [true], count: 1, index: 0, how: "none" });
  });
});

describe("the page script", () => {
  const g = globalThis as Record<string, unknown>;
  const savedCSS = g.CSS, savedHighlight = g.Highlight;
  beforeEach(() => {
    document.body.innerHTML = `
      <header><nav>Home News Fares</nav></header>
      <article>
        <p>Trains to the coast run every hour from the main station.</p>
        <p>The   fare is now <b>€24</b> each
          way, booked online.</p>
        <p>Doors open at seven. Doors open at seven.</p>
        <script>var note = "A new timetable starts in May for all routes";</script>
        <p>A NEW timetable starts in May for all routes.</p>
        <p>${"Long passage words ".repeat(12)}and then the very end of it, as it was.</p>
      </article>`;
  });
  afterEach(() => {
    run(clearMarksScript);
    g.CSS = savedCSS; g.Highlight = savedHighlight;
    document.body.innerHTML = "";
  });

  it("finds passages across tags, whitespace and case, and skips scripts", () => {
    const r = run(marksScript(["The fare is now €24 each way, booked online.", "A new timetable starts in May for all routes.", "Not on this page at all, anywhere."]));
    expect(r.ok).toBe(true);
    expect(r.found).toEqual([true, true, false]);
    expect(r.count).toBe(2);
  });

  it("without the highlight API, draws boxes that ignore the pointer, and clears them", () => {
    delete g.CSS; delete g.Highlight;
    const r = run(marksScript(["Trains to the coast run every hour from the main station."]));
    expect(r.how).toBe("boxes");
    const layer = document.querySelector<HTMLElement>(`[${MARK_ATTR}="layer"]`);
    expect(layer).not.toBeNull();
    expect(layer!.getAttribute("aria-hidden")).toBe("true");
    expect(layer!.style.pointerEvents).toBe("none");
    run(clearMarksScript);
    expect(document.querySelector(`[${MARK_ATTR}]`)).toBeNull();
  });

  describe("with the highlight API", () => {
    class FakeHighlight { ranges: Range[] = []; add(r: Range) { this.ranges.push(r); } }
    let reg: Map<string, FakeHighlight>;
    beforeEach(() => { reg = new Map(); g.CSS = { highlights: reg }; g.Highlight = FakeHighlight; });

    it("marks every found passage, with the current one apart, and leaves the page's DOM alone", () => {
      const before = document.body.innerHTML;
      const r = run(marksScript(["Trains to the coast run every hour from the main station.", "The fare is now €24 each way, booked online."], 1));
      expect(r).toMatchObject({ ok: true, found: [true, true], count: 2, index: 1, how: "highlight" });
      expect(reg.get(MARK_NAME)!.ranges.map((x) => x.toString())).toEqual(["Trains to the coast run every hour from the main station."]);
      expect(reg.get(`${MARK_NAME}-current`)!.ranges[0].toString().replace(/\s+/g, " ")).toBe("The fare is now €24 each way, booked online.");
      expect(document.body.innerHTML).toBe(before);
    });

    it("marks a repeated sentence where it comes next", () => {
      const r = run(marksScript(["Doors open at seven.", "Doors open at seven."], 1));
      expect(r.found).toEqual([true, true]);
      const first = reg.get(MARK_NAME)!.ranges[0], second = reg.get(`${MARK_NAME}-current`)!.ranges[0];
      expect(first.startOffset).toBeLessThan(second.startOffset);
    });

    it("finds a long passage by its start and end", () => {
      const r = run(marksScript([`${"Long passage words ".repeat(6)}reworded middle ${"Long passage words ".repeat(6)}and then the very end of it, as it was.`]));
      expect(r.found).toEqual([true]);
      expect(reg.get(`${MARK_NAME}-current`)!.ranges[0].toString()).toContain("very end of it, as it was.");
    });

    it("an index past the end starts again at the first", () => {
      expect(run(marksScript(["Trains to the coast run every hour from the main station."], 5)).index).toBe(0);
    });

    it("each run replaces the last; clearing removes the highlights and the style it added", () => {
      run(marksScript(["Trains to the coast run every hour from the main station."]));
      run(marksScript(["Doors open at seven."]));
      expect(reg.get(`${MARK_NAME}-current`)!.ranges.map((x) => x.toString())).toEqual(["Doors open at seven."]);
      run(clearMarksScript);
      expect(reg.size).toBe(0);
      expect(document.querySelector(`[${MARK_ATTR}]`)).toBeNull();
      expect((document as unknown as Record<string, unknown>).__miniLookAgainSheet ?? null).toBeNull();
    });
  });

  it("text with quotes and closing tags stays text", () => {
    document.body.innerHTML = "<p></p>";
    document.querySelector("p")!.textContent = 'He said "</script>hi" and left \u2028 quietly.';
    expect(run(marksScript([`He said "</script>hi" and left quietly.`])).found).toEqual([true]);
  });

  it("a page with no body answers that nothing was found", () => {
    const body = document.body;
    body.remove();
    try { expect(run(marksScript(["Anything at all here."]))).toMatchObject({ ok: true, found: [false], count: 0 }); }
    finally { document.documentElement.appendChild(body); }
  });
});

describe("the page script inside web components and frames", () => {
  const g = globalThis as Record<string, unknown>;
  const savedCSS = g.CSS, savedHighlight = g.Highlight;
  class FakeHighlight { ranges: Range[] = []; add(r: Range) { this.ranges.push(r); } }
  let reg: Map<string, FakeHighlight>;
  beforeEach(() => {
    reg = new Map(); g.CSS = { highlights: reg }; g.Highlight = FakeHighlight;
    document.body.innerHTML = `<article><p>Trains to the coast run every hour from the main station.</p><fare-card id="host"><span slot="note">Booked online only.</span></fare-card><p>Closing words of the story are here.</p></article>`;
    const sr = document.getElementById("host")!.attachShadow({ mode: "open" });
    sr.innerHTML = `<div class="card"><p>The fare is now €24 each way.</p><p><slot name="note">No note.</slot> Seats are limited.</p></div>`;
  });
  afterEach(() => {
    run(clearMarksScript);
    g.CSS = savedCSS; g.Highlight = savedHighlight;
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });
  /** An iframe for the walk to meet; happy-dom does not load frames and says so on the console, which these tests hush. */
  const quietFrame = () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    return document.createElement("iframe");
  };

  it("finds a passage drawn inside an open shadow root and marks it there", () => {
    const r = run(marksScript(["The fare is now €24 each way."]));
    expect(r).toMatchObject({ found: [true], count: 1, how: "highlight" });
    const range = reg.get(`${MARK_NAME}-current`)!.ranges[0];
    expect(range.toString()).toBe("The fare is now €24 each way.");
    expect(range.startContainer.getRootNode()).toBe(document.getElementById("host")!.shadowRoot);
  });

  it("puts the highlight style into the shadow root, and clearing takes it out again", () => {
    run(marksScript(["The fare is now €24 each way."]));
    const sr = document.getElementById("host")!.shadowRoot as ShadowRoot & Record<string, unknown>;
    expect(sr.__miniLookAgainSheet).toBeTruthy();
    run(clearMarksScript);
    expect(sr.__miniLookAgainSheet ?? null).toBeNull();
    expect(reg.size).toBe(0);
    expect(sr.querySelector(`[${MARK_ATTR}]`)).toBeNull();
  });

  it("reads slotted text where the slot draws it, and splits a passage that crosses into the shadow root", () => {
    const r = run(marksScript(["Booked online only. Seats are limited."]));
    expect(r.found).toEqual([true]);
    const ranges = reg.get(`${MARK_NAME}-current`)!.ranges;
    expect(ranges.map((x) => x.toString().trim())).toEqual(["Booked online only.", "Seats are limited."]);
    expect(ranges[0].startContainer.getRootNode()).toBe(document);
  });

  it("keeps reading order across the component", () => {
    const r = run(marksScript(["Closing words of the story are here.", "Trains to the coast run every hour from the main station.", "The fare is now €24 each way."]));
    expect(r.found).toEqual([true, true, true]);
  });

  it("leaves the component's DOM alone", () => {
    const sr = document.getElementById("host")!.shadowRoot!;
    const before = sr.innerHTML;
    run(marksScript(["The fare is now €24 each way."]));
    expect(sr.innerHTML).toBe(before);
  });

  it("finds a passage in a same-origin frame, marks it in the frame's document and clears it there", () => {
    const frameDoc = document.implementation.createHTMLDocument("frame");
    frameDoc.body.innerHTML = "<p>The ferry leaves at noon from pier four.</p>";
    const frame = quietFrame();
    Object.defineProperty(frame, "contentDocument", { get: () => frameDoc });
    document.querySelector("article")!.appendChild(frame);
    const r = run(marksScript(["The ferry leaves at noon from pier four."]));
    expect(r.found).toEqual([true]);
    // A document with no window of its own has no highlight registry: boxes, drawn in that document.
    expect(frameDoc.querySelector(`[${MARK_ATTR}="layer"]`)).not.toBeNull();
    expect(document.querySelector(`[${MARK_ATTR}="layer"]`)).toBeNull();
    run(clearMarksScript);
    expect(frameDoc.querySelector(`[${MARK_ATTR}]`)).toBeNull();
  });

  it("a frame from another site is left out", () => {
    const frame = quietFrame();
    Object.defineProperty(frame, "contentDocument", { get: () => { throw new Error("SecurityError"); } });
    document.querySelector("article")!.appendChild(frame);
    expect(run(marksScript(["The fare is now €24 each way.", "Not in any frame here."])).found).toEqual([true, false]);
  });

  it("without the highlight API, boxes cover text inside the component too", () => {
    delete g.CSS; delete g.Highlight;
    const r = run(marksScript(["The fare is now €24 each way."]));
    expect(r).toMatchObject({ found: [true], how: "boxes" });
    expect(document.querySelector(`[${MARK_ATTR}="layer"]`)).not.toBeNull();
    run(clearMarksScript);
    expect(document.querySelector(`[${MARK_ATTR}]`)).toBeNull();
  });
});
