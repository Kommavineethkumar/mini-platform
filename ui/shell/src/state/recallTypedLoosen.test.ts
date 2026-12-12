// @vitest-environment happy-dom
// Half-remembered: the palette's typed Layouts I had search when what was typed as sure leaves nothing. One row names the
// clue the clue form will offer to loosen, worked out from the same clues and the same choice the form makes.
import { describe, expect, it } from "vitest";
import { captureRecall, emptyRecall, noteRecall, rankRecall, weakestClue, type RecallRecord } from "./layoutRecall";
import { fuzzyCluesFromQuery } from "./recallMatch";
import type { ShellLayout } from "./layout";
import { typedClueLoosening, typedLoosenLine, typedLoosenTitle } from "./recallTypedLoosen";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };

const NAMES: Record<string, string> = { "dev.mini.browser": "Browser", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.files": "Files" };
const appName = (id: string, recorded: string) => NAMES[id] ?? recorded;
const at = (d: number, hour: number) => new Date(2026, 11, d, hour, 0).getTime();
const NOW = new Date(2026, 11, 9, 15, 0).getTime();
const lay = (...ids: string[]): ShellLayout => ({ mode: ids.length as ShellLayout["mode"], items: ids.map((a, k) => ({ id: `p${k}`, appId: `dev.mini.${a}`, viewId: "main", slot: "pane" as const })) });
function record(): RecallRecord {
  let r: RecallRecord = emptyRecall;
  ([[lay("notes", "browser", "term"), at(4, 10)], [lay("browser", "notes"), at(8, 10)], [lay("term", "notes"), at(8, 14)], [lay("browser", "term"), at(8, 16)], [lay("notes", "files"), at(9, 10)]] as const)
    .forEach(([l, t], k) => {
      const e = captureRecall(l, { maxCols: 3, now: t, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` });
      if (!e) throw new Error("no entry");
      r = noteRecall(r, e, t);
    });
  return r;
}

describe("typedClueLoosening", () => {
  it("names the sure clue that ruled out the most, and how many layouts come back as a maybe", () => {
    const l = typedClueLoosening(record(), "definitely terminal, definitely today", NOW, { appName });
    expect(l).toEqual({ name: "today", to: "maybe", back: 3 });
    expect(typedLoosenTitle(must(l))).toBe("Nothing fits “today” for sure");
    expect(typedLoosenLine(must(l))).toBe("As a maybe, 3 layouts come back. Open the form to loosen it");
  });

  it("names the same clue the clue form offers for those words", () => {
    const r = record();
    const q = "definitely files, definitely yesterday";
    const clues = fuzzyCluesFromQuery(q, r, NOW, appName);
    expect(rankRecall(r, clues, NOW, { appName })).toEqual([]);
    const form = weakestClue(r, clues, NOW, { appName });
    const row = typedClueLoosening(r, q, NOW, { appName });
    // Files alone rules out four of five layouts, yesterday two: Files is the weaker sure clue.
    expect(form?.key).toBe("app:dev.mini.files");
    expect(row).toEqual({ name: "Files", to: "maybe", back: form?.back });
    expect(row?.back).toBe(3);
    expect(typedLoosenLine({ name: "Files", to: "maybe", back: 1 })).toBe("As a maybe, 1 layout comes back. Open the form to loosen it");
  });

  it("offers nothing when something fits, nothing was typed as sure, or nothing is recorded", () => {
    const r = record();
    expect(typedClueLoosening(r, "definitely terminal", NOW, { appName })).toBeNull();
    expect(typedClueLoosening(r, "terminal today", NOW, { appName })).toBeNull();
    expect(typedClueLoosening(r, "definitely zzqx", NOW, { appName })).toBeNull();
    expect(typedClueLoosening(r, "   ", NOW, { appName })).toBeNull();
    expect(typedClueLoosening(emptyRecall, "definitely terminal, definitely today", NOW, { appName })).toBeNull();
  });

  it("does not change the record or the marks it reads", () => {
    const r = record();
    const before = JSON.stringify(r);
    const marks = { [must(r.entries[0]).sig]: { n: 2, at: NOW } };
    typedClueLoosening(r, "definitely terminal, definitely today", NOW, { appName, notIt: marks });
    expect(JSON.stringify(r)).toBe(before);
    expect(marks[must(r.entries[0]).sig]).toEqual({ n: 2, at: NOW });
  });
});
