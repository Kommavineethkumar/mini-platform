// Replay's rewind drawn over the code (rewindGhost.ts): from a rewind review's unified diff and the text open here, which
// lines a rewind would remove and which it would bring back, and where. A part whose lines moved here since is drawn where
// they stand now; a part whose lines were edited is left out and counted; text where none of it stands is refused. Checked
// against the diffs the Agent really makes (its core/diff.ts).
import { describe, expect, it } from "vitest";
import { GHOST_BACK_MAX, ghostDraw, ghostDrawnText, parseHunks, placeHunk } from "../src/rewindGhost";

type Unified = (path: string, before: string, after: string, opts?: { contextLines?: number; maxChars?: number; isNew?: boolean }) => { unified: string };
// The Agent's own diff, loaded at run time so this package's typecheck does not take in the Agent's sources.
const agentDiff = async (): Promise<Unified> => ((await import(/* @vite-ignore */ `../../agent/src/core/${"diff"}`)) as { computeUnifiedDiff: Unified }).computeUnifiedDiff;

const NOW = "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n";

describe("ghostDraw", () => {
  it("marks removed lines and puts the lines that come back after the right line", async () => {
    const diff = (await agentDiff())("x.ts", NOW, "a\nB1\nB2\nc\nd\ne\nf\ng\nh\nj\nk\n", { contextLines: 3 }).unified;
    const d = ghostDraw(NOW, diff);
    expect(d).toMatchObject({ ok: true, gone: 2, back: 3, complete: true });
    if (!d.ok) throw new Error(d.reason);
    expect(d.marks.gone).toEqual([2, 9]);
    expect(d.marks.back).toEqual([{ after: 2, lines: ["B1", "B2"] }, { after: 10, lines: ["k"] }]);
    expect(ghostDrawnText(d)).toBe("Drawn over the code: 2 lines a rewind would remove are struck through, and 3 lines it would bring back are shown in between, marked “Comes back”. Nothing is applied. It is drawn again as you edit.");
    expect(d).toMatchObject({ left: 0, parts: 1, moved: false });
  });

  it("puts lines that come back at the very top before the first line", async () => {
    const diff = (await agentDiff())("x.ts", NOW, `top\n${NOW}`, { contextLines: 0 }).unified;
    const d = ghostDraw(NOW, diff);
    if (!d.ok) throw new Error(d.reason);
    expect(d.marks).toEqual({ gone: [], back: [{ after: 0, lines: ["top"] }] });
  });

  it("reads a last line with no newline at its end", async () => {
    const now = "one\ntwo", then = "one\nTWO";
    const d = ghostDraw(now, (await agentDiff())("x.ts", now, then).unified);
    if (!d.ok) throw new Error(d.reason);
    expect(d.marks).toEqual({ gone: [2], back: [{ after: 2, lines: ["TWO"] }] });
  });

  it("refuses when the text here is not the text the rewind was worked out from", async () => {
    const diff = (await agentDiff())("x.ts", NOW, NOW.replace("e\n", "E\n")).unified;
    const d = ghostDraw(NOW.replace("d\n", "edited\n"), diff);
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.reason).toMatch(/^Line 4 here is not the line this rewind was worked out from, and the lines it changes were not found anywhere else here/);
  });

  it("draws a part where its lines stand now when lines above it were added or removed here", async () => {
    const diff = (await agentDiff())("x.ts", NOW, NOW.replace("h\n", "H\n"), { contextLines: 2 }).unified;
    const added = ghostDraw(`new 1\nnew 2\n${NOW}`, diff);
    if (!added.ok) throw new Error(added.reason);
    expect(added).toMatchObject({ moved: true, left: 0, parts: 1 });
    expect(added.marks).toEqual({ gone: [10], back: [{ after: 10, lines: ["H"] }] });
    expect(ghostDrawnText(added)).toMatch(/It is drawn again as you edit\. Lines here have moved since it was worked out, so it is drawn where they are now\.$/);
    const removed = ghostDraw(NOW.replace("a\nb\n", ""), diff);
    if (!removed.ok) throw new Error(removed.reason);
    expect(removed.marks).toEqual({ gone: [6], back: [{ after: 6, lines: ["H"] }] });
  });

  it("leaves out a part whose lines were edited here and still draws the rest", async () => {
    const then = NOW.replace("b\n", "B\n").replace("i\n", "I\n");
    const diff = (await agentDiff())("x.ts", NOW, then, { contextLines: 1 }).unified;
    expect(parseHunks(diff).hunks).toHaveLength(2);
    const d = ghostDraw(NOW.replace("c\n", "c edited\n"), diff);
    if (!d.ok) throw new Error(d.reason);
    expect(d).toMatchObject({ left: 1, parts: 2, gone: 1, back: 1, moved: false });
    expect(d.marks).toEqual({ gone: [9], back: [{ after: 9, lines: ["I"] }] });
    expect(ghostDrawnText(d)).toMatch(/ 1 of 2 parts is not drawn, because its lines were edited here since\. The diff above shows it\.$/);
  });

  it("draws nothing where a part would fit two places as well, or on a one-line clue away from its place", () => {
    // The part's lines ("x", "y") stand twice, equally far from where they were: neither is drawn.
    const diff = "--- a/x.ts\n+++ b/x.ts\n@@ -3,2 +3,2 @@\n x\n-y\n+Y\n";
    expect(ghostDraw("x\ny\n-\n-\nx\ny\n", diff)).toMatchObject({ ok: false });
    expect(placeHunk(["x", "y", "-", "-", "x", "y"], ["x", "y"], 3, 1)).toBeUndefined();
    // One nearer than the other: the nearer is drawn.
    expect(placeHunk(["x", "y", "-", "-", "-", "x", "y"], ["x", "y"], 3, 1)).toBe(1);
    // One line is too weak a clue to move by, and blank lines too.
    expect(placeHunk(["a", "}", "b"], ["}"], 1, 1)).toBeUndefined();
    expect(placeHunk(["a", "", "", "b"], ["", ""], 1, 1)).toBeUndefined();
    // Never before the part drawn before it.
    expect(placeHunk(["p", "q", "r", "p", "q"], ["p", "q"], 3, 3)).toBe(4);
  });

  it("refuses a file that was not on disk and a diff with nothing to draw", async () => {
    const isNew = (await agentDiff())("x.ts", "", "then\n", { isNew: true }).unified;
    expect(ghostDraw("", isNew)).toMatchObject({ ok: false, reason: expect.stringMatching(/not on disk/) });
    expect(ghostDraw(NOW, "--- a/x.ts\n+++ b/x.ts\n")).toMatchObject({ ok: false, reason: expect.stringMatching(/changes nothing/) });
  });

  it("draws only whole hunks of a cut diff and says so", async () => {
    const pad = "x".repeat(40);
    const big = `${Array.from({ length: 60 }, (_, i) => `line ${i} ${pad}`).join("\n")}\n`;
    const then = big.replace(`line 2 ${pad}\n`, "two\n").replace(`line 50 ${pad}\n`, "fifty\n");
    const full = (await agentDiff())("x.ts", big, then, { contextLines: 1 }).unified;
    const cut = (await agentDiff())("x.ts", big, then, { contextLines: 1, maxChars: full.length - 60 }).unified;
    expect(cut).toContain("diff truncated");
    expect(parseHunks(cut).complete).toBe(false);
    const d = ghostDraw(big, cut);
    if (!d.ok) throw new Error(d.reason);
    expect(d).toMatchObject({ complete: false, gone: 1, back: 1 });
    expect(d.marks.gone).toEqual([3]);
    expect(ghostDrawnText(d)).toMatch(/Only part of the change is drawn\.$/);
  });

  it("caps the lines drawn coming back", () => {
    const n = GHOST_BACK_MAX + 5;
    const diff = `--- a/x.ts\n+++ b/x.ts\n@@ -1,1 +1,${n + 1} @@\n a\n${Array.from({ length: n }, (_, i) => `+${i}`).join("\n")}\n`;
    const d = ghostDraw("a\n", diff);
    if (!d.ok) throw new Error(d.reason);
    expect(d.back).toBe(GHOST_BACK_MAX);
    expect(d.complete).toBe(false);
  });
});

describe("the review panel's diff of a rewind", () => {
  it("takes hunk headers as line numbers, not as a note", async () => {
    const { parseUnified } = await import("../src/diff");
    const diff = (await agentDiff())("x.ts", NOW, NOW.replace("h\n", "H\n"), { contextLines: 1 }).unified;
    const { rows, note } = parseUnified(diff);
    expect(note).toBeUndefined();
    expect(rows).toEqual([
      { kind: "ctx", a: 7, b: 7, text: "g" }, { kind: "del", a: 8, text: "h" }, { kind: "add", b: 8, text: "H" }, { kind: "ctx", a: 9, b: 9, text: "i" },
    ]);
  });
});
