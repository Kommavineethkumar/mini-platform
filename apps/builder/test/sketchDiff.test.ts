// The sketch beside the app (Trail, Labs; core/sketchDiff.ts): the sketch an app was made from, read part for part against the
// app's parts now. Same kind and words first (case, space and the punctuation around them aside, repeats counted), then same kind
// in order between the parts both have as renamed; the rest is missing from the app or added in it. Both lists are read strictly.
import { describe, expect, it } from "vitest";
import type { WorkScreenPart } from "@mini/sdk";
import {
  addItRequest, readSketchParts, rowAppWords, rowMeta, rowWords, SKETCH_DIFF_APP_PARTS, sketchDiff, sketchSummary, type SketchRow,
} from "../src/core/sketchDiff";
import { missingParts } from "../src/core/arrivedSketch";

const H = (t: string): WorkScreenPart => ({ k: "heading", t });
const B = (t: string): WorkScreenPart => ({ k: "button", t });
const F = (t: string): WorkScreenPart => ({ k: "field", t });
const states = (rows: readonly SketchRow[]) => rows.map((r) => `${r.state}:${rowWords(r)}`);

describe("sketchDiff: matching", () => {
  it("pairs every part that is in both, as drawn", () => {
    const s = [H("Tally"), F("Name"), B("Add")];
    const d = sketchDiff(s, [H("Tally"), F("Name"), B("Add")]);
    expect(states(d?.rows ?? [])).toEqual(["same:Tally", "same:Name", "same:Add"]);
    expect(d?.counts).toEqual({ sketched: 3, same: 3, renamed: 0, missing: 0, added: 0 });
    expect(d?.rows.map((r) => ("appAt" in r ? r.appAt : -1))).toEqual([0, 1, 2]);
  });

  it("matches case, inner space and the punctuation around the words aside, and keeps the app's own words", () => {
    const d = sketchDiff([B("Save  note"), F("Due date"), H("tally")], [B("save note…"), F("Due date:"), H("“Tally”")]);
    expect(d?.rows.map((r) => r.state)).toEqual(["same", "same", "same"]);
    expect(d?.rows.map((r) => rowAppWords(r))).toEqual(["save note…", "Due date:", "“Tally”"]);
    expect(d?.rows.map((r) => (r.state === "same" ? r.sketch : ""))).toEqual(["Save note", "Due date", "tally"]);
  });

  it("does not match the same words across kinds", () => {
    const d = sketchDiff([B("Name")], [F("Name")]);
    expect(states(d?.rows ?? [])).toEqual(["missing:Name", "added:Name"]);
  });

  it("reads a part with other words of the same kind, in order, as renamed", () => {
    const d = sketchDiff([H("Tally"), B("Log in"), F("Email")], [H("Tally"), B("Sign in"), F("Email")]);
    expect(states(d?.rows ?? [])).toEqual(["same:Tally", "renamed:Sketch: Log in · App: Sign in", "same:Email"]);
    expect(d?.counts.renamed).toBe(1);
  });

  it("pairs the second button with the second button, not with one past a part both have", () => {
    // The sketch's "Export" sits before the field both have; the app's only spare button sits after it: not a rename.
    const d = sketchDiff([B("Add"), B("Export"), F("Name")], [B("Add"), F("Name"), B("Delete")]);
    expect(states(d?.rows ?? [])).toEqual(["same:Add", "missing:Export", "same:Name", "added:Delete"]);
    const e = sketchDiff([B("Add"), B("Export"), F("Name")], [B("Add"), B("Download"), F("Name")]);
    expect(states(e?.rows ?? [])).toEqual(["same:Add", "renamed:Sketch: Export · App: Download", "same:Name"]);
  });

  it("renames in order when several of one kind changed", () => {
    const d = sketchDiff([B("One"), B("Two")], [B("Uno"), B("Dos"), B("Tres")]);
    expect(states(d?.rows ?? [])).toEqual(["renamed:Sketch: One · App: Uno", "renamed:Sketch: Two · App: Dos", "added:Tres"]);
  });

  it("says what the sketch has that the app does not, and lists what only the app has after, in its order", () => {
    const d = sketchDiff([H("Tally"), F("Name"), B("Add"), F("Due date")], [H("Tally"), H("Totals"), F("Name"), B("Add"), B("Clear")]);
    expect(states(d?.rows ?? [])).toEqual(["same:Tally", "same:Name", "same:Add", "missing:Due date", "added:Totals", "added:Clear"]);
    expect(d?.counts).toEqual({ sketched: 4, same: 3, renamed: 0, missing: 1, added: 2 });
  });

  it("counts repeats: two sketched buttons with the same words and one in the app leave one missing", () => {
    const d = sketchDiff([B("Add"), F("Name"), B("Add")], [B("Add"), F("Name")]);
    expect(states(d?.rows ?? [])).toEqual(["same:Add", "same:Name", "missing:Add"]);
    const e = sketchDiff([B("Add")], [B("Add"), B("add")]);
    expect(states(e?.rows ?? [])).toEqual(["same:Add", "added:add"]);
  });

  it("an app with no parts yet has every sketched part missing", () => {
    const d = sketchDiff([H("Tally"), B("Add")], []);
    expect(d?.rows.map((r) => r.state)).toEqual(["missing", "missing"]);
  });

  it("leaves parts with no words (empty, punctuation only) out, as the SDK does, so the panel and the note agree", () => {
    const d = sketchDiff([B("+"), B("Export")], [B(""), B("×")]);
    expect(states(d?.rows ?? [])).toEqual(["missing:Export"]);
    expect(d?.counts.sketched).toBe(1);
    expect(sketchDiff([B("+")], [B("+")])).toBeNull();
    // The "From the sketch" note reads the same: only the part with words is missing.
    expect(missingParts([B("+"), B("Export")], [{ kind: "button", text: "" }, { kind: "button", text: "×" }])).toEqual([B("Export")]);
  });
});

describe("sketchDiff: reading", () => {
  it("cuts over-long words to 60 characters, as the app's parts are cut", () => {
    const long = "w".repeat(80);
    const d = sketchDiff([B(long)], [B(`${"w".repeat(59)}…`)]);
    const r = d?.rows[0];
    expect(r?.state).toBe("same");
    expect(r && r.state === "same" ? r.sketch : "").toHaveLength(60);
    expect(r && r.state === "same" ? r.sketch.endsWith("…") : false).toBe(true);
  });

  it("puts words on one line", () => {
    expect(readSketchParts([{ k: "heading", t: "  Two\nlines\t" }])).toEqual([{ k: "heading", t: "Two lines" }]);
  });

  it("refuses a malformed part outright: another key, a missing key, an unknown kind, words that aren't text, not an object", () => {
    for (const bad of [
      { k: "button", t: "Add", id: "x" }, { k: "button" }, { t: "Add" }, { k: "image", t: "Logo" },
      { k: "button", t: 3 }, null, "Add", ["button", "Add"],
    ]) {
      expect(readSketchParts([B("Fine"), bad])).toBeNull();
      expect(sketchDiff([B("Fine"), bad], [B("Fine")])).toBeNull();
      expect(sketchDiff([B("Fine")], [B("Fine"), bad])).toBeNull();
    }
  });

  it("refuses anything but a list, an empty sketch and a sketch of more than 40 parts", () => {
    expect(sketchDiff(null, [])).toBeNull();
    expect(sketchDiff({ 0: B("Add") }, [])).toBeNull();
    expect(sketchDiff([], [B("Add")])).toBeNull();
    expect(sketchDiff([B("Add")], "Add")).toBeNull();
    expect(sketchDiff(Array.from({ length: 41 }, (_, i) => B(`B${i}`)), [])).toBeNull();
    expect(sketchDiff(Array.from({ length: 40 }, (_, i) => B(`B${i}`)), [])?.rows).toHaveLength(40);
  });

  it("compares at most the first 120 of the app's parts", () => {
    const app = Array.from({ length: SKETCH_DIFF_APP_PARTS + 30 }, (_, i) => F(`F${i}`));
    const d = sketchDiff([F("F0")], app);
    expect(d?.counts.added).toBe(SKETCH_DIFF_APP_PARTS - 1);
  });
});

describe("sketchDiff: words", () => {
  it("sums it up in one plain line", () => {
    expect(sketchSummary({ counts: { sketched: 6, same: 4, renamed: 0, missing: 2, added: 0 } })).toBe("4 of 6 sketched parts are in the app.");
    expect(sketchSummary({ counts: { sketched: 6, same: 3, renamed: 1, missing: 2, added: 1 } })).toBe("4 of 6 sketched parts are in the app; 1 has other words.");
    expect(sketchSummary({ counts: { sketched: 3, same: 1, renamed: 2, missing: 0, added: 0 } })).toBe("All 3 sketched parts are in the app; 2 have other words.");
    expect(sketchSummary({ counts: { sketched: 3, same: 1, renamed: 0, missing: 2, added: 0 } })).toBe("1 of 3 sketched parts is in the app.");
    expect(sketchSummary({ counts: { sketched: 1, same: 1, renamed: 0, missing: 0, added: 0 } })).toBe("The sketched part is in the app.");
    expect(sketchSummary({ counts: { sketched: 1, same: 0, renamed: 0, missing: 1, added: 0 } })).toBe("The sketched part isn't in the app yet.");
  });

  it("names each row's kind and state", () => {
    const d = sketchDiff([H("Tally"), B("Log in"), F("Due")], [H("Tally"), B("Sign in"), B("Clear")]);
    expect(d?.rows.map(rowMeta)).toEqual(["Heading · In the app", "Button · Other words in the app", "Field · Not in the app yet", "Button · Added in the app"]);
    expect(d?.rows.map(rowAppWords)).toEqual(["Tally", "Sign in", null, "Clear"]);
  });

  it("Add it asks for one part, where the sketch has it, in the words of the note's Add them", () => {
    const d = sketchDiff([H("Tally"), F("Name"), B("Export")], [H("Tally"), F("Name")]);
    const missing = d?.rows.find((r) => r.state === "missing");
    expect(d && missing ? addItRequest(d, missing) : null)
      .toBe("Add the part from the sketch that isn't in the app yet, where the sketch has it: a button “Export” after the field “Name”.");
    const first = sketchDiff([B("Start"), H("Tally")], [H("Tally")]);
    const m0 = first?.rows[0];
    expect(first && m0 ? addItRequest(first, m0) : null).toBe("Add the part from the sketch that isn't in the app yet, where the sketch has it: a button “Start” before the heading “Tally”.");
    const same = d?.rows[0];
    expect(d && same ? addItRequest(d, same) : "x").toBeNull();
  });
});
