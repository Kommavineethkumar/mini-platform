// @vitest-environment happy-dom
// Half-remembered: Not it on the palette's typed "Things I had" rows. After Not it, one line names what the sketch the
// same words open will offer with the same things hidden: the sure clue that adds the most while things are left, or the
// weakest clue when none are. Worked out from the same sketch and the same choice the sketch makes.
import { describe, expect, it } from "vitest";
import { captureRecall, emptyRecall, noteRecall, type RecallRecord } from "./layoutRecall";
import type { ShellLayout, ViewItem } from "./layout";
import { besideRecall } from "./recallBeside";
import { notItLoosening, seedSketch, sketchRecall, sketchThingKey, weakestSketchClue } from "./recallSketch";
import { TYPED_THING_NOT_IT_SAID, typedThingNotItLine, typedThingNotItLoosening } from "./recallTypedThingNotIt";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };

const NAMES: Record<string, string> = { "dev.mini.files": "Files", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal" };
const appName = (id: string, recorded: string) => NAMES[id] ?? recorded;
const NOW = new Date(2026, 11, 9, 12, 0).getTime();
const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
// Five tables, each left of a note.
const FILES = ["budget-q3.csv", "budget-q3-final.csv", "budget-q2.csv", "pricing-q3.csv", "pricing-q3-draft.csv"];
function record(): RecallRecord {
  let r: RecallRecord = emptyRecall;
  FILES.forEach((file, k) => {
    const at = NOW - (6 - k) * 3_600_000;
    const l: ShellLayout = { mode: 2, items: [pane(`f${k}`, "dev.mini.files", { path: `/Users/me/${file}` }), pane(`n${k}`, "dev.mini.notes", { noteId: `n${k}` })] };
    const e = must(captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }));
    r = noteRecall(r, e, at);
  });
  return r;
}
const Q = "definitely the budget q3 table left of notes";
const keyOf = (r: RecallRecord, file: string) => {
  const hit = must(besideRecall(r, Q, NOW, { appName, limit: 10 }).find((h) => h.label.includes(file)));
  return sketchThingKey(hit.view);
};

describe("typedThingNotItLoosening", () => {
  it("hides by the sketch's own key, so a typed row and a sketch result are the same thing", () => {
    const r = record();
    const s = must(seedSketch(r, Q, NOW, appName));
    const typed = besideRecall(r, Q, NOW, { appName, limit: 10 }).map((h) => sketchThingKey(h.view)).sort();
    expect(sketchRecall(r, s, NOW, { appName }).map((h) => h.key).sort()).toEqual(typed);
  });

  it("names the word the sketch will offer to take out after Not it, while things are left", () => {
    const r = record();
    const hidden = new Set([keyOf(r, "budget-q3-final.csv")]);
    const l = must(typedThingNotItLoosening(r, Q, NOW, { hidden, appName }));
    // Without "budget" the two pricing tables fit; without "q3" only budget-q2 does.
    expect(l).toEqual({ name: "budget", to: "word", back: 2, empty: false });
    expect(typedThingNotItLine(l)).toBe("Not that one? Take “budget” out of the name and 2 more things fit.");
    // The same word and count the sketch works out from those words with that thing hidden.
    const sk = must(notItLoosening(r, must(seedSketch(r, Q, NOW, appName)), NOW, { hidden, appName }));
    expect([sk.to, sk.word, sk.back]).toEqual(["word", "budget", 2]);
  });

  it("a sure name of one word is offered as a maybe, as in the sketch", () => {
    const r = record();
    const q = "definitely the q3 table left of notes";
    const hit = must(besideRecall(r, q, NOW, { appName, limit: 10 }).find((h) => h.label.includes("pricing-q3.csv")));
    const hidden = new Set([sketchThingKey(hit.view)]);
    const l = must(typedThingNotItLoosening(r, q, NOW, { hidden, appName }));
    expect(l).toEqual({ name: "“q3” in its name", to: "maybe", back: 1, empty: false });
    expect(typedThingNotItLine(l)).toBe("Not that one? Make “q3” in its name a maybe and 1 more thing fits.");
    const sk = must(notItLoosening(r, must(seedSketch(r, q, NOW, appName)), NOW, { hidden, appName }));
    expect([sk.to, sk.back]).toEqual(["maybe", 1]);
  });

  it("when Not it hid every thing the sketch lists, names the weakest clue as the sketch does", () => {
    const r = record();
    const hidden = new Set([keyOf(r, "budget-q3-final.csv"), keyOf(r, "budget-q3.csv")]);
    const s = must(seedSketch(r, Q, NOW, appName));
    expect(sketchRecall(r, s, NOW, { hidden, appName })).toEqual([]);
    const l = must(typedThingNotItLoosening(r, Q, NOW, { hidden, appName }));
    const sk = must(weakestSketchClue(r, s, NOW, { hidden, appName }));
    expect([l.to, l.back, l.empty]).toEqual([sk.to, sk.back, true]);
    expect(l).toEqual({ name: "budget", to: "word", back: 2, empty: true });
    expect(typedThingNotItLine(l)).toBe("Nothing left with every word. Take “budget” out of the name?");
    expect(typedThingNotItLine({ name: "Notes", to: "maybe", back: 1, empty: true })).toBe("Nothing left. Loosen “Notes”?");
    expect(typedThingNotItLine({ name: "Yesterday", to: "maybe", back: 1, empty: false })).toBe("Not that one? Make “Yesterday” a maybe and 1 more thing fits.");
  });

  it("offers nothing with nothing hidden, only maybes typed, words that start no sketch, or nothing recorded", () => {
    const r = record();
    const hidden = new Set([keyOf(r, "budget-q3-final.csv")]);
    expect(typedThingNotItLoosening(r, Q, NOW, { hidden: new Set(), appName })).toBeNull();
    // A maybe only ranks, so while things are left it is never offered.
    expect(typedThingNotItLoosening(r, "the budget q3 table left of notes", NOW, { hidden, appName })).toBeNull();
    expect(typedThingNotItLoosening(r, "definitely zzqx", NOW, { hidden, appName })).toBeNull();
    expect(typedThingNotItLoosening(r, "   ", NOW, { hidden, appName })).toBeNull();
    expect(typedThingNotItLoosening(emptyRecall, Q, NOW, { hidden, appName })).toBeNull();
  });

  it("does not change the record it reads, and says it is hidden for this search and ranks lower next time", () => {
    const r = record();
    const before = JSON.stringify(r);
    typedThingNotItLoosening(r, Q, NOW, { hidden: new Set([keyOf(r, "budget-q3.csv")]), appName });
    expect(JSON.stringify(r)).toBe(before);
    expect(TYPED_THING_NOT_IT_SAID).toBe("Not it, noted. It is hidden for this search and will rank lower next time.");
  });
});
