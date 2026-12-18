// Two screens compared part for part (workScreenCompare.ts; docs/design/trail.md "The sketch beside the app" and "What the app
// changed from the sketch"): a sketch against the app made from it. Same kind and words first (case, space and the punctuation
// around them aside, repeats counted), then same kind in order between the parts both have as renamed; the rest is missing from
// the app or added in it. Both lists are read strictly. Builder's panel and Creative's peek read this one answer.
import { describe, expect, it } from "vitest";
import type { WorkScreenPart } from "../src/workFeedback";
import { compareWorkScreens, hasWorkWords, readWorkParts, WORK_COMPARE_LIMITS, workWordsKey, type WorkCompareRow } from "../src/workScreenCompare";
import * as sdk from "../src/index";

const H = (t: string): WorkScreenPart => ({ k: "heading", t });
const B = (t: string): WorkScreenPart => ({ k: "button", t });
const F = (t: string): WorkScreenPart => ({ k: "field", t });
const words = (r: WorkCompareRow) => (r.state === "renamed" ? `${r.sketch} > ${r.app}` : r.state === "added" ? r.app : r.sketch);
const states = (rows: readonly WorkCompareRow[] | undefined) => (rows ?? []).map((r) => `${r.state}:${words(r)}`);

describe("compareWorkScreens: matching", () => {
  it("pairs every part that is in both, as drawn, with both places", () => {
    const d = compareWorkScreens([H("Tally"), F("Name"), B("Add")], [H("Tally"), F("Name"), B("Add")]);
    expect(states(d?.rows)).toEqual(["same:Tally", "same:Name", "same:Add"]);
    expect(d?.counts).toEqual({ sketched: 3, same: 3, renamed: 0, missing: 0, added: 0 });
    expect(d?.rows.map((r) => ("appAt" in r ? r.appAt : -1))).toEqual([0, 1, 2]);
    expect(d?.rows.map((r) => ("at" in r ? r.at : -1))).toEqual([0, 1, 2]);
    expect(d?.app).toEqual([H("Tally"), F("Name"), B("Add")]);
  });

  it("matches case, inner space and the punctuation around the words aside, and keeps each side's own words", () => {
    const d = compareWorkScreens([B("Save  note"), F("Due date"), H("tally")], [B("save note…"), F("Due date:"), H("“Tally”")]);
    expect(d?.rows.map((r) => r.state)).toEqual(["same", "same", "same"]);
    expect(d?.rows.map((r) => (r.state === "same" ? r.app : ""))).toEqual(["save note…", "Due date:", "“Tally”"]);
    expect(d?.rows.map((r) => (r.state === "same" ? r.sketch : ""))).toEqual(["Save note", "Due date", "tally"]);
  });

  it("does not match the same words across kinds", () => {
    expect(states(compareWorkScreens([B("Name")], [F("Name")])?.rows)).toEqual(["missing:Name", "added:Name"]);
  });

  it("reads a part with other words of the same kind, in order, as renamed", () => {
    const d = compareWorkScreens([H("Tally"), B("Log in"), F("Email")], [H("Tally"), B("Sign in"), F("Email")]);
    expect(states(d?.rows)).toEqual(["same:Tally", "renamed:Log in > Sign in", "same:Email"]);
    expect(d?.counts.renamed).toBe(1);
  });

  it("pairs the second button with the second button, not with one past a part both have", () => {
    const d = compareWorkScreens([B("Add"), B("Export"), F("Name")], [B("Add"), F("Name"), B("Delete")]);
    expect(states(d?.rows)).toEqual(["same:Add", "missing:Export", "same:Name", "added:Delete"]);
    const e = compareWorkScreens([B("Add"), B("Export"), F("Name")], [B("Add"), B("Download"), F("Name")]);
    expect(states(e?.rows)).toEqual(["same:Add", "renamed:Export > Download", "same:Name"]);
  });

  it("renames in order when several of one kind changed", () => {
    const d = compareWorkScreens([B("One"), B("Two")], [B("Uno"), B("Dos"), B("Tres")]);
    expect(states(d?.rows)).toEqual(["renamed:One > Uno", "renamed:Two > Dos", "added:Tres"]);
  });

  it("lists what the sketch has that the app does not, then what only the app has, in its order", () => {
    const d = compareWorkScreens([H("Tally"), F("Name"), B("Add"), F("Due date")], [H("Tally"), H("Totals"), F("Name"), B("Add"), B("Clear")]);
    expect(states(d?.rows)).toEqual(["same:Tally", "same:Name", "same:Add", "missing:Due date", "added:Totals", "added:Clear"]);
    expect(d?.counts).toEqual({ sketched: 4, same: 3, renamed: 0, missing: 1, added: 2 });
    expect(d?.rows.filter((r) => r.state === "added").map((r) => ("appAt" in r ? r.appAt : -1))).toEqual([1, 4]);
  });

  it("counts repeats: two sketched buttons with the same words and one in the app leave one missing", () => {
    expect(states(compareWorkScreens([B("Add"), F("Name"), B("Add")], [B("Add"), F("Name")])?.rows)).toEqual(["same:Add", "same:Name", "missing:Add"]);
    expect(states(compareWorkScreens([B("Add")], [B("Add"), B("add")])?.rows)).toEqual(["same:Add", "added:add"]);
  });

  it("an app with no parts yet has every sketched part missing", () => {
    expect(compareWorkScreens([H("Tally"), B("Add")], [])?.rows.map((r) => r.state)).toEqual(["missing", "missing"]);
  });

  it("leaves parts with no words (empty, spaces, punctuation only) out of the comparison on both sides", () => {
    const d = compareWorkScreens([H("Tally"), B("+"), B("Add"), B("…")], [B(""), H("Tally"), B("-"), B("  "), B("Add"), B("×")]);
    expect(states(d?.rows)).toEqual(["same:Tally", "same:Add"]);
    expect(d?.counts).toEqual({ sketched: 2, same: 2, renamed: 0, missing: 0, added: 0 });
    // Places still point into the lists as read, so a surface can mark the right part.
    expect(d?.rows.map((r) => (r.state === "same" ? `${r.at}>${r.appAt}` : ""))).toEqual(["0>1", "2>4"]);
    expect(d?.sketch).toHaveLength(4);
    expect(d?.app).toHaveLength(6);
    // A wordless part never pairs as renamed with a worded one, nor shows as missing or added.
    expect(states(compareWorkScreens([B("Log in")], [B("+")])?.rows)).toEqual(["missing:Log in"]);
    expect(states(compareWorkScreens([B("+"), B("Log in")], [B("Sign in")])?.rows)).toEqual(["renamed:Log in > Sign in"]);
  });

  it("has nothing to compare when no sketched part has words", () => {
    expect(compareWorkScreens([B("+"), B("  ")], [B("Add")])).toBeNull();
  });

  it("is deterministic: the same lists give the same answer, and the inputs are left as they were", () => {
    const s = [H("Tally"), B("Log in"), B("Add")];
    const a = [H("Tally"), B("Sign in"), F("Note")];
    const before = JSON.stringify([s, a]);
    expect(compareWorkScreens(s, a)).toEqual(compareWorkScreens(s, a));
    expect(JSON.stringify([s, a])).toBe(before);
  });
});

describe("compareWorkScreens: reading", () => {
  it("cuts over-long words to 60 characters, as the app's parts are cut", () => {
    const d = compareWorkScreens([B("w".repeat(80))], [B(`${"w".repeat(59)}…`)]);
    const r = d?.rows[0];
    expect(r?.state).toBe("same");
    expect(r && r.state === "same" ? r.sketch : "").toHaveLength(60);
  });

  it("puts words on one line", () => {
    expect(readWorkParts([{ k: "heading", t: "  Two\nlines\t" }])).toEqual([{ k: "heading", t: "Two lines" }]);
  });

  it("reads a part whose words are empty once trimmed as a part with no words, in its place", () => {
    expect(readWorkParts([B("Fine"), { k: "button", t: " \n\t " }, B("+")])).toEqual([B("Fine"), B(""), B("+")]);
  });

  it("refuses a malformed part outright: another key, a missing key, an unknown kind, words that aren't text, not an object", () => {
    for (const bad of [
      { k: "button", t: "Add", id: "x" }, { k: "button" }, { t: "Add" }, { k: "image", t: "Logo" },
      { k: "button", t: 3 }, null, "Add", ["button", "Add"],
    ]) {
      expect(readWorkParts([B("Fine"), bad])).toBeNull();
      expect(compareWorkScreens([B("Fine"), bad], [B("Fine")])).toBeNull();
      expect(compareWorkScreens([B("Fine")], [B("Fine"), bad])).toBeNull();
    }
  });

  it("refuses anything but a list, an empty sketch and a sketch of more than 40 parts", () => {
    expect(compareWorkScreens(null, [])).toBeNull();
    expect(compareWorkScreens({ 0: B("Add") }, [])).toBeNull();
    expect(compareWorkScreens([], [B("Add")])).toBeNull();
    expect(compareWorkScreens([B("Add")], "Add")).toBeNull();
    expect(compareWorkScreens(Array.from({ length: 41 }, (_, i) => B(`B${i}`)), [])).toBeNull();
    expect(compareWorkScreens(Array.from({ length: 40 }, (_, i) => B(`B${i}`)), [])?.rows).toHaveLength(40);
  });

  it("compares at most the first 120 of the app's parts", () => {
    const app = Array.from({ length: WORK_COMPARE_LIMITS.appParts + 30 }, (_, i) => F(`F${i}`));
    const d = compareWorkScreens([F("F0")], app);
    expect(d?.counts.added).toBe(WORK_COMPARE_LIMITS.appParts - 1);
    expect(d?.app).toHaveLength(WORK_COMPARE_LIMITS.appParts);
  });
});

describe("workWordsKey", () => {
  it("folds case and inner space and leaves off the punctuation around the words", () => {
    expect(workWordsKey("  “Due  Date:” ")).toBe("due date");
    expect(workWordsKey("Add…")).toBe("add");
    expect(workWordsKey("+")).toBe("");
  });

  it("says whether words carry anything to compare", () => {
    expect([" Add ", "3", "+", "", "  ", "…", "“ ”"].map(hasWorkWords)).toEqual([true, true, false, false, false, false, false]);
    expect(sdk.hasWorkWords).toBe(hasWorkWords);
  });

  it("is exported from the SDK's index", () => {
    expect(sdk.compareWorkScreens).toBe(compareWorkScreens);
    expect(sdk.workWordsKey).toBe(workWordsKey);
  });
});
