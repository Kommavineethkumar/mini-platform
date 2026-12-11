// @vitest-environment happy-dom
// Half-remembered, Not it loosens a clue in the clue form (labs.recall; command.html#recall: "Not it loosens your weakest
// clue instead of starting over"). After "Not it" on a "Layouts I had" result, while layouts are still left, the form
// offers the one sure clue whose loosening adds the most layouts that do not fit now. Maybes are never offered, nothing is
// dropped, and layouts already fitting or said "Not it" are not counted as new.
import { describe, expect, it } from "vitest";
import type { ShellLayout, ViewItem } from "./layout";
import { captureRecall, clueKey, clueName, emptyRecall, noteRecall, notItClueLoosening, notItClueOffer, rankRecall, type RecallClues, type RecallRecord } from "./layoutRecall";

const NAMES: Record<string, string> = { browser: "Browser", notes: "Notes", term: "Terminal", files: "Files" };
const v = (id: string, appId: string): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
// Wednesday 9 December 2026, 15:00 local time.
const NOW = new Date(2026, 11, 9, 15, 0).getTime();
const at = (d: number, h: number) => new Date(2026, 11, d, h, 0).getTime();
const lay = (...ids: string[]): ShellLayout => ({ mode: ids.length as ShellLayout["mode"], items: ids.map((a, k) => v(`p${k}`, a)) });

function rec(): RecallRecord {
  let r = emptyRecall;
  const add = (l: ShellLayout, t: number, k: number) => {
    const e = captureRecall(l, { maxCols: 3, now: t, where: { workspace: "ws" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `e${k}` });
    if (!e) throw new Error("no recall entry");
    r = noteRecall(r, e, t);
  };
  // Oldest first, as the record is kept.
  add(lay("notes", "browser", "term"), at(4, 10), 5); // five days ago, Notes
  add(lay("browser", "notes"), at(8, 10), 1); // yesterday, Notes
  add(lay("term", "notes"), at(8, 14), 2); // yesterday, Notes
  add(lay("browser", "term"), at(8, 16), 3); // yesterday, no Notes
  add(lay("notes", "files"), at(9, 10), 4); // today, Notes
  return r;
}
const apps = (x: { entry: { panes: { appId: string }[] } }) => x.entry.panes.map((p) => p.appId).join("+");
const sigOf = (r: RecallRecord, a: string) => {
  const e = r.entries.find((x) => x.panes.map((p) => p.appId).join("+") === a);
  if (!e) throw new Error(`no layout ${a}`);
  return e.sig;
};
const SURE: RecallClues = { apps: ["notes"], when: "yesterday", sure: [clueKey.app("notes"), clueKey.when] };

describe("Not it loosens a clue in the clue form", () => {
  it("offers the sure clue that adds the most layouts not shown now, made a maybe", () => {
    const r = rec();
    expect(rankRecall(r, SURE, NOW).map(apps).sort()).toEqual(["browser+notes", "term+notes"]);
    const hidden = new Set([sigOf(r, "browser+notes")]);
    // Notes made a maybe adds one layout from yesterday; yesterday made a maybe adds two with Notes.
    const l = notItClueLoosening(r, SURE, NOW, { hidden });
    expect(l).toMatchObject({ key: clueKey.when, to: "maybe", back: 2 });
    expect(l?.clues).toEqual({ apps: ["notes"], when: "yesterday", sure: [clueKey.app("notes")] });
    expect(rankRecall(r, l?.clues ?? SURE, NOW, { hidden }).map(apps)).toEqual(["term+notes", "notes+files", "notes+browser+term"]);
    expect(notItClueOffer(clueName(SURE, clueKey.when), 2)).toBe("Not that one? Make “yesterday” a maybe and 2 more layouts fit.");
    expect(notItClueOffer("Notes", 1)).toBe("Not that one? Make “Notes” a maybe and 1 more layout fits.");
  });

  it("does not count layouts said Not it, and picks the first clue on a tie", () => {
    const r = rec();
    const hidden = new Set([sigOf(r, "browser+notes"), sigOf(r, "notes+files")]);
    // Each loosening now adds one: the Notes clue, picked first, is offered.
    expect(notItClueLoosening(r, SURE, NOW, { hidden })).toMatchObject({ key: clueKey.app("notes"), back: 1 });
  });

  it("never offers a maybe clue, and offers nothing when no sure clue adds a layout", () => {
    const r = rec();
    const hidden = new Set([sigOf(r, "browser+notes")]);
    expect(notItClueLoosening(r, { apps: ["notes"], when: "yesterday" }, NOW, { hidden })).toBeNull();
    expect(notItClueLoosening(r, { apps: [] }, NOW, { hidden })).toBeNull();
    // Sure of Notes only: every layout with Notes already fits, so a maybe adds the one without it.
    expect(notItClueLoosening(r, { apps: ["notes"], sure: [clueKey.app("notes")] }, NOW, { hidden })).toMatchObject({ back: 1 });
    // With that one said Not it too, nothing is left to add.
    const more = new Set([...hidden, sigOf(r, "browser+term")]);
    expect(notItClueLoosening(r, { apps: ["notes"], sure: [clueKey.app("notes")] }, NOW, { hidden: more })).toBeNull();
  });
});
