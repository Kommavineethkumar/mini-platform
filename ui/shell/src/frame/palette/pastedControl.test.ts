// Copy as call, a pasted line shown on the real control (labs.copycall): which top-bar control runs the pasted action, and the
// sentence that names it.
import { describe, expect, it } from "vitest";
import { controlSentence, sameInput, topbarMatch, type StripLike } from "./pastedControl";

const bar = (visible: StripLike["model"]["visible"], more: StripLike["model"]["more"] = [], extra: Partial<StripLike> = {}): StripLike =>
  ({ appId: "notes", model: { visible, more }, ...extra });
const NEW = { id: "new", title: "New note", icon: "plus", action: "notes.create.v2" };
const RED = { id: "red", title: "Tag it red", icon: "tag", action: "notes.tag.v1", input: { tag: "red" } };
const BLUE = { id: "blue", title: "Tag it blue", icon: "tag", action: "notes.tag.v1", input: { tag: "blue" } };

describe("sameInput", () => {
  it("compares objects by their keys in any order, and a missing key like undefined", () => {
    expect(sameInput({ a: 1, b: [1, { c: "x" }] }, { b: [1, { c: "x" }], a: 1 })).toBe(true);
    expect(sameInput({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(sameInput({}, {})).toBe(true);
    expect(sameInput({ a: 1 }, { a: "1" })).toBe(false);
    expect(sameInput({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(sameInput({ a: null }, {})).toBe(false);
    expect(sameInput([], {})).toBe(false);
  });
});

describe("topbarMatch", () => {
  it("finds the shown button that sends exactly the line's input", () => {
    expect(topbarMatch(bar([RED, BLUE]), "notes", "notes.tag.v1", { tag: "blue" })).toEqual({ where: "topbar", appId: "notes", actionId: "notes.tag.v1", barId: "blue", title: "Tag it blue", exact: true });
    expect(topbarMatch(bar([NEW]), "notes", "notes.create.v2", {})?.exact).toBe(true);
  });

  it("says when a button runs the same action with other values", () => {
    expect(topbarMatch(bar([RED]), "notes", "notes.tag.v1", { tag: "green" })).toMatchObject({ where: "topbar", barId: "red", exact: false });
    expect(topbarMatch(bar([NEW]), "notes", "notes.create.v2", { title: "Plan" })?.exact).toBe(false);
  });

  it("points at More when the action sits under it, and prefers an exact one under More to an inexact one shown", () => {
    expect(topbarMatch(bar([NEW], [RED]), "notes", "notes.tag.v1", { tag: "red" })).toMatchObject({ where: "more", barId: "red", exact: true });
    expect(topbarMatch(bar([BLUE], [RED]), "notes", "notes.tag.v1", { tag: "red" })).toMatchObject({ where: "more", barId: "red", exact: true });
    expect(topbarMatch(bar([BLUE], [RED]), "notes", "notes.tag.v1", { tag: "green" })).toMatchObject({ where: "topbar", barId: "blue", exact: false });
  });

  it("is null for another app's strip, a Builder preview, no strip or no such action", () => {
    expect(topbarMatch(bar([NEW]), "files", "notes.create.v2", {})).toBeNull();
    expect(topbarMatch(bar([NEW], [], { preview: true }), "notes", "notes.create.v2", {})).toBeNull();
    expect(topbarMatch(null, "notes", "notes.create.v2", {})).toBeNull();
    expect(topbarMatch(bar([NEW]), "notes", "notes.delete.v1", {})).toBeNull();
  });
});

describe("controlSentence", () => {
  it("says where the control is and whether it sends the same call", () => {
    expect(controlSentence({ where: "topbar", appId: "notes", actionId: "a", title: "New note", exact: true })).toBe("The New note button in the top bar sends this same call.");
    expect(controlSentence({ where: "topbar", appId: "notes", actionId: "a", title: "Tag it red", exact: false })).toBe("The Tag it red button in the top bar runs the same action with its own values.");
    expect(controlSentence({ where: "more", appId: "notes", actionId: "a", title: "Tag it red", exact: true })).toBe("Tag it red, under More actions in the top bar, sends this same call.");
    expect(controlSentence({ where: "widget", appId: "notes", actionId: "a", title: "Archive", exact: false })).toBe("The Archive button in a sidebar widget runs the same action with its own values.");
  });
});
