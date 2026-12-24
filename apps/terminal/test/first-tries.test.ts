import { expect, it } from "vitest";
import { firstTries, offerFirstTries, pressedEnter, typedByPerson } from "../src/firstTries";

it("offers a few lines that only look, for each kind of computer", () => {
  for (const os of ["mac", "win", "linux"] as const) {
    const all = firstTries(os);
    expect(all.length).toBeGreaterThan(1);
    expect(all.length).toBeLessThan(5);
    for (const t of all) {
      expect(t.command).not.toMatch(/[\r\n;&>]|\brm\b|\bsudo\b|\bmv\b/);
      expect(t.label).not.toContain(t.command);
    }
  }
});

it("is for someone who has not used Terminal before, and stays until their first command", () => {
  expect(offerFirstTries(undefined, false)).toBe(true);
  expect(offerFirstTries(undefined, true)).toBe(false); // had tabs from before these came
  expect(offerFirstTries("open", true)).toBe(true); // looked, and left without running anything
  expect(offerFirstTries("done", false)).toBe(false);
});

it("tells typing from what the terminal answers by itself", () => {
  expect(typedByPerson("l")).toBe(true);
  expect(typedByPerson("\x1b[200~ls\x1b[201~")).toBe(true);
  expect(typedByPerson("\x1b[5;1R")).toBe(false);
  expect(typedByPerson("\x1b[I")).toBe(false);
  expect(pressedEnter("\r")).toBe(true);
  expect(pressedEnter("\x1b[200~a\rb\x1b[201~")).toBe(false);
});
