// What a preview says (src/previewWords.ts): one line for all of it, and a step's text as it would read.
import { describe, expect, it } from "vitest";
import { BOT_TRIGGER, type RecipeStep } from "../src/core";
import type { PracticeAgent, PracticeFate } from "../src/practice";
import { type PreviewStep, changesSomething, previewLine, whatFound, wouldWrite } from "../src/previewWords";
import { Mixed } from "../src/readable";

const step = (action: string, fate: PracticeFate = "held", o: Partial<PreviewStep> = {}): PreviewStep => ({ name: action, action, fate, why: "", ...o });
const LIST = [["x.post.v1", "external"], ["x.wipe.v1", "destructive"], ["x.keep.v1", "local"], ["notes.list.v1", "none"], [BOT_TRIGGER, "none"], ["notes.create.v1", "local"]].map(([id = "", sideEffect]) => ({ id, sideEffect, appId: `dev.mini.${id.split(".")[0]}` }));
const line = (steps: PreviewStep[], agent = false, stopped = false) => previewLine(steps, agent ? { reached: true, parts: [], later: [] } satisfies PracticeAgent : null, stopped, LIST);

describe("the line", () => {
  it("counts the same work together and says nothing has changed", () => {
    expect(line([step("notes.list.v1", "read"), step("notes.create.v1"), step("files.move.v1", "held", { times: 11 }), step("files.move.v1")])).toBe("Would write 1 note and move 12 files. Nothing has changed yet.");
    expect(line([step("notes.create.v1"), step("notes.create.v1"), step(BOT_TRIGGER)], true)).toBe("Would write 2 notes and start 1 bot, then ask Mini’s agent to do the rest. Nothing has changed yet.");
  });
  it("counts a step that goes through a list, as the step says, and names no number it doesn't know", () => {
    expect(line([step("files.move.v1", "held", { why: "It would change something on this device. It would do this for 12 things: “a”, “b”, “c” and 9 more. Shown for the first." })])).toContain("Would move 12 files.");
    expect(line([step("files.move.v1", "held", { why: "It would change something on this device. It would do this once for each file." }), step("files.move.v1")])).toContain("Would move files.");
    expect(line([step("notes.import.v1", "held", { input: { files: [1, 2, 3] } })])).toContain("Would import 3 notes.");
  });
  it("says what asks first, what goes to Trash or for good, and what an action it has no words for does", () => {
    expect(line([step("notes.create.v1"), step("notes.delete.v1", "asks")])).toBe("Would write 1 note. It would also move 1 note to Trash, once you say yes. Nothing has changed yet.");
    expect(line([step("notes.delete.v1", "held", { input: { id: "n", permanent: true } })])).toContain("Would delete 1 note for good.");
    expect(line([step("x.post.v1"), step("x.wipe.v1")])).toContain("Would send 1 thing outside Mini and delete or replace 1 thing.");
  });
  it("is plain about what only reads, waits, is skipped, stops or was stopped", () => {
    expect(line([step("notes.list.v1", "read")])).toBe("Would only read. Nothing has changed yet.");
    expect(line([step("notes.create.v1"), step("a.b.v1", "waits"), step("a.c.v1", "skipped")])).toBe("Would write 1 note. 1 step can only be seen in a real run. 1 step would be skipped. Nothing has changed yet.");
    expect(line([step("notes.create.v1"), step("a.b.v1", "missing"), step("a.c.v1", "after")])).toBe("Would write 1 note. It would stop at step 2. Nothing has changed yet.");
    expect(line([step("a.b.v1", "failed", { carried: true }), step("notes.create.v1")])).toBe("Would write 1 note. Nothing has changed yet.");
    expect(line([step("notes.list.v1", "stopped")], false, true)).toBe("You stopped the test run. Nothing has changed yet.");
    expect(line([], true)).toBe("Would ask Mini’s agent to do it. Nothing has changed yet.");
  });
});

describe("a step's own part", () => {
  it("shows the text as text and plain fields beside it; ids, objects and yes or no wait in the details", () => {
    expect(wouldWrite({ text: "Hello\nthere", title: "Log", id: "n_1", pinned: true, expectedWorkspace: "w", more: { a: 1 } })).toEqual({ text: "Hello\nthere", facts: { title: "Log" }, more: true });
    expect(wouldWrite({ path: "a.md", to: "docs" })).toEqual({ facts: { path: "a.md", to: "docs" }, more: false });
    const mixed = new Mixed([{ text: "See " }, { from: 1 }]);
    expect(wouldWrite({ content: mixed }).text).toBe(mixed);
  });
  it("calls a note by its title where it is known", () => {
    expect(wouldWrite({ id: "n_1", text: "x" }, { n_1: "Plan" }).facts).toEqual({ Note: "Plan" });
    expect(wouldWrite({ url: "https://a.example" }, { "https://a.example": "A page" }).facts).toEqual({ url: "https://a.example" });
  });
  it("what was found loses its wrapping: one note's text, a list, else its plain fields", () => {
    expect(whatFound({ note: { id: "n_1", title: "Plan", text: "# Plan\nGo", updatedAt: 1_798_000_000_000, pinned: false } })).toEqual({ text: "# Plan\nGo", facts: {}, more: true });
    expect(whatFound({ path: "docs", entries: [{ name: "a" }] })).toMatchObject({ list: [{ name: "a" }] });
    expect(whatFound("Hi")).toMatchObject({ text: "Hi" });
    expect(whatFound({ title: "T", body: "B" })).toMatchObject({ text: "B", facts: { title: "T" } });
    expect(whatFound(undefined)).toEqual({ facts: {}, more: false });
  });
});

it("a preview is offered for a recipe with a step the host lists as changing something, and not before the list is known", () => {
  const r = (...a: string[]) => ({ steps: a.map((action): RecipeStep => ({ action })) });
  expect(changesSomething(r("notes.list.v1"), LIST)).toBe(false);
  expect(changesSomething(r("notes.list.v1", "notes.create.v1"), LIST)).toBe(true);
  expect(changesSomething(r(BOT_TRIGGER), LIST)).toBe(true);
  expect(changesSomething(r("notes.create.v1"), [])).toBe(false);
  expect(changesSomething(r(), LIST)).toBe(false);
});
