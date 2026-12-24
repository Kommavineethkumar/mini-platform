// What stands where in an open task: only what says something is in sight, a place once taken is kept, and the notes are as tall
// as their words.
import { expect, it } from "vitest";
import type { FieldDef } from "../src/core";
import { ABOUT, inSight, notesRows, partsOf, placeParts, stepsLead, type PartsInput } from "../src/taskLayout";

const field = (id: string, more: Partial<FieldDef> = {}): FieldDef => ({ id, name: id, type: "text", ...more }) as FieldDef;
const input = (over: Partial<PartsInput> = {}): PartsInput => ({ task: { labels: [], fields: {} }, milestoneId: "", labels: [], risk: "", values: {}, fields: [], cleared: [], milestones: false, ...over });
const places = (at: PartsInput, now = at) => placeParts(partsOf(now), inSight(partsOf(at)));

it("folds away everything a plain task leaves empty, with the blockers last", () => {
  expect(places(input({ milestones: true, fields: [field("size")] }))).toEqual({ shown: [], folded: ["milestone", "labels", "field:size", "risk", "blockers"], open: false });
  expect(places(input()).folded).not.toContain("milestone"); // nothing to choose from
});

it("keeps in sight what is filled in or has to be, always in the same order", () => {
  const p = places(input({ task: { labels: ["Docs"], risk: "low", milestoneId: "m1", fields: { size: "L" }, blockedBy: [{ id: "x", title: "Sign", done: true }] }, fields: [field("size"), field("team", { required: true }), field("cost")] }));
  expect(p).toEqual({ shown: ["milestone", "labels", "field:size", "field:team", "risk", "blockers"], folded: ["field:cost"], open: false });
});

it("does not count the Decision label, which the line under the title says", () => {
  expect(places(input({ task: { labels: ["Decision"], fields: {} }, labels: ["Decision"] })).shown).toEqual([]);
  expect(places(input({ task: { labels: ["Decision", "Docs"], fields: {} } })).shown).toEqual(["labels"]);
});

it("moves nothing while the task is open: a value typed behind the fold opens it, one taken away stays in sight", () => {
  const empty = input(), typed = input({ risk: "high" });
  expect(places(empty, typed)).toEqual({ shown: [], folded: ["labels", "risk", "blockers"], open: true });
  expect(places(typed, empty).shown).toEqual(["risk"]);
  const size = field("size"); // a field the board got meanwhile, and one that became required
  expect(places(empty, input({ fields: [size] }))).toMatchObject({ folded: ["labels", "field:size", "risk", "blockers"], open: false });
  expect(places(empty, input({ fields: [size], cleared: [size] })).open).toBe(true);
});

it("puts steps over the notes only when the notes say nothing else, and never moves the box someone types in", () => {
  expect([stepsLead("", false), stepsLead("- [ ] a\n- [x] b", false), stepsLead("Bring this\n- [ ] a", false), stepsLead("- [ ] a", true)]).toEqual([true, true, false, false]);
});

it("gives the notes the rows their words take, from three to twelve", () => {
  expect([notesRows(""), notesRows("One\nTwo\nThree\nFour\n\n"), notesRows("x".repeat(62 * 5 + 1)), notesRows("a\n".repeat(80))]).toEqual([3, 4, 6, 12]);
});

it("says what Mini knows in one fixed order", () => { expect(ABOUT).toEqual(["created", "origin", "note", "planned", "focused", "went", "elsewhere"]); });
