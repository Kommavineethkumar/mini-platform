// @vitest-environment happy-dom
// Half-remembered: Not it on the palette's typed Layouts I had rows. After Not it, one line names what the clue form will
// offer for the same words with the same layouts hidden: the sure clue that adds the most while layouts are left, or the
// weakest clue when none are. Worked out from the same clues and the same choice the form makes.
import { describe, expect, it } from "vitest";
import { captureRecall, emptyRecall, noteRecall, notItClueLoosening, rankRecall, weakestClue, type RecallRecord } from "./layoutRecall";
import { fuzzyCluesFromQuery } from "./recallMatch";
import type { ShellLayout } from "./layout";
import { typedNotItLine, typedNotItLoosening } from "./recallTypedNotIt";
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
const sigOf = (r: RecallRecord, a: string) => must(r.entries.find((x) => x.panes.map((p) => p.appId.replace("dev.mini.", "")).join("+") === a)).sig;
const Q = "definitely notes, definitely yesterday";

describe("typedNotItLoosening", () => {
  it("names the sure clue the form will offer after Not it, while layouts are left", () => {
    const r = record();
    const hidden = new Set([sigOf(r, "browser+notes")]);
    const l = must(typedNotItLoosening(r, Q, NOW, { hidden, appName }));
    // Yesterday made a maybe adds two layouts with Notes; Notes made a maybe adds one from yesterday.
    expect(l).toEqual({ name: "yesterday", to: "maybe", back: 2, empty: false });
    expect(typedNotItLine(l)).toBe("Not that one? Make “yesterday” a maybe and 2 more layouts fit.");
    // The same clue and count the clue form works out from those words with that layout hidden.
    const clues = fuzzyCluesFromQuery(Q, r, NOW, appName);
    const form = must(notItClueLoosening(r, clues, NOW, { hidden, appName }));
    expect([form.key, form.back]).toEqual(["when", 2]);
  });

  it("when Not it hid every layout the form lists, names the weakest clue as the form does", () => {
    const r = record();
    const hidden = new Set([sigOf(r, "browser+notes"), sigOf(r, "term+notes")]);
    const clues = fuzzyCluesFromQuery(Q, r, NOW, appName);
    expect(rankRecall(r, clues, NOW, { hidden, appName })).toEqual([]);
    const l = must(typedNotItLoosening(r, Q, NOW, { hidden, appName }));
    const form = must(weakestClue(r, clues, NOW, { hidden, appName }));
    expect(l).toEqual({ name: form.key === "when" ? "yesterday" : "Notes", to: "maybe", back: form.back, empty: true });
    expect(typedNotItLine(l)).toBe(`Nothing left. Loosen “${l.name}”?`);
  });

  it("offers nothing with nothing hidden, only maybes typed, no clue the form reads, or nothing recorded", () => {
    const r = record();
    const hidden = new Set([sigOf(r, "browser+notes")]);
    expect(typedNotItLoosening(r, Q, NOW, { hidden: new Set(), appName })).toBeNull();
    // A maybe only ranks, so while layouts are left it is never offered.
    expect(typedNotItLoosening(r, "notes yesterday", NOW, { hidden, appName })).toBeNull();
    expect(typedNotItLoosening(r, "definitely zzqx", NOW, { hidden, appName })).toBeNull();
    expect(typedNotItLoosening(r, "   ", NOW, { hidden, appName })).toBeNull();
    expect(typedNotItLoosening(emptyRecall, Q, NOW, { hidden, appName })).toBeNull();
  });

  it("does not change the record it reads", () => {
    const r = record();
    const before = JSON.stringify(r);
    typedNotItLoosening(r, Q, NOW, { hidden: new Set([sigOf(r, "browser+notes")]), appName });
    expect(JSON.stringify(r)).toBe(before);
  });
});
