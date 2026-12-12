// A sub-agent's report as one display line (core/subagents.ts `reportSummary`): cut on a whole word with "…", never
// longer than asked; and the thread's tolerance for summaries stored before the engine marked its cuts (`markCut`).
import { describe, expect, it } from "vitest";
import { reportSummary } from "../src/core/subagents";
import { childLine, markCut } from "../src/ui/parts";

describe("reportSummary", () => {
  it("keeps a line that fits as it is, with the plain finished lead and extra spaces left out", () => {
    expect(reportSummary("Status: finished.\nFound   three\nnotes.", 80)).toBe("Found three notes.");
    const exact = `${"x".repeat(79)}.`;
    expect(reportSummary(exact, 80)).toBe(exact);
  });

  it("cuts a longer line on a whole word and marks the cut, within the limit", () => {
    const report = "There are three notes. Two are open: Release checklist and Release checklist (copy), both from May.";
    const line = reportSummary(report, 60);
    expect(line).toBe("There are three notes. Two are open: Release checklist and…");
    expect(line.length).toBeLessThanOrEqual(60);
    for (const n of [7, 12, 30, 61, 80, 90]) {
      const cut = reportSummary(report, n);
      expect(cut.length, String(n)).toBeLessThanOrEqual(n);
      expect(cut.endsWith("…"), String(n)).toBe(true);
      // Every word kept is a whole word of the report.
      for (const w of cut.slice(0, -1).split(" ").filter(Boolean)) expect(report.split(" ").map((x) => x.replace(/[,;:]$/, ""))).toContain(w.replace(/[,;:]$/, ""));
    }
  });

  it("drops a comma or colon the cut leaves at the end, and cuts a single long word only when it must", () => {
    expect(reportSummary("Two are open: Release checklist and the copy", 15)).toBe("Two are open…");
    expect(reportSummary("Supercalifragilistic", 8)).toBe("Superca…");
    expect(reportSummary("Anything", 0)).toBe("");
  });
});

describe("markCut, for runs stored before the engine marked its cuts", () => {
  it("marks an old summary cut mid-word at the limit on the word before it", () => {
    const old = `${"word ".repeat(39)}cutof`;
    expect(old).toHaveLength(200);
    expect(markCut(old, 200)).toBe(`${"word ".repeat(38)}word…`);
  });

  it("leaves the engine's own marked cut, a shorter line and a complete sentence at the limit as they are", () => {
    const marked = reportSummary("word ".repeat(60), 200);
    expect(markCut(marked, 200)).toBe(marked);
    expect(childLine(markCut(marked, 200))).toBe(marked);
    expect(markCut("All fine", 200)).toBe("All fine");
    const sentence = `${"a".repeat(78)}.`.padStart(80, "b");
    expect(sentence).toHaveLength(80);
    expect(markCut(sentence, 80)).toBe(sentence);
  });

  it("never drops a whole word before the engine's mark", () => {
    expect(childLine("Two are open: Release checklist and…")).toBe("Two are open: Release checklist and…");
  });
});
