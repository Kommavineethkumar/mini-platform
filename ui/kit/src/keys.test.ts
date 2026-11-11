// keys.ts: typeahead and list stepping, as pure functions.
import { describe, expect, it } from "vitest";
import { createTypeahead, listStep, matchTypeahead, typeaheadChar } from "./keys";

const press = (key: string, mods: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "isComposing", boolean>> = {}) =>
  ({ key, ctrlKey: false, metaKey: false, altKey: false, isComposing: false, ...mods });

describe("typeaheadChar", () => {
  it("takes one printable character", () => {
    expect(typeaheadChar(press("s"))).toBe("s");
    expect(typeaheadChar(press("S"))).toBe("S");
    expect(typeaheadChar(press("é"))).toBe("é");
    expect(typeaheadChar(press("3"))).toBe("3");
  });
  it("ignores shortcuts, named keys, Space, composition and control characters", () => {
    for (const mod of ["ctrlKey", "metaKey", "altKey"] as const) expect(typeaheadChar(press("s", { [mod]: true }))).toBeNull();
    for (const key of ["Enter", "ArrowDown", "Tab", "Escape", "Dead", "Shift", " ", "", "\u0007"]) expect(typeaheadChar(press(key))).toBeNull();
    expect(typeaheadChar(press("k", { isComposing: true }))).toBeNull();
  });
});

describe("matchTypeahead", () => {
  const labels = ["Open", "Settings", "Share", "Sign out", "Équipe", "  Quit"];
  it("moves to the next item starting with a letter and wraps", () => {
    expect(matchTypeahead(labels, "s", -1)).toBe(1);
    expect(matchTypeahead(labels, "s", 1)).toBe(2);
    expect(matchTypeahead(labels, "s", 3)).toBe(1);
  });
  it("ignores case, accents and leading spaces", () => {
    expect(matchTypeahead(labels, "e", 0)).toBe(4);
    expect(matchTypeahead(labels, "É", 0)).toBe(4);
    expect(matchTypeahead(labels, "q", 0)).toBe(5);
  });
  it("keeps the current item while a longer query still matches it", () => {
    expect(matchTypeahead(labels, "se", 1)).toBe(1);
    expect(matchTypeahead(labels, "sh", 1)).toBe(2);
    expect(matchTypeahead(labels, "sig", 0)).toBe(3);
  });
  it("cycles items with one initial when the same letter is typed again, unless that exact prefix exists", () => {
    expect(matchTypeahead(labels, "ss", 1)).toBe(2);
    expect(matchTypeahead(labels, "sss", 2)).toBe(3);
    expect(matchTypeahead(["Notes", "Noon", "nn tools"], "nn", 0)).toBe(2);
  });
  it("returns -1 when nothing matches or there is nothing to match", () => {
    expect(matchTypeahead(labels, "z", 0)).toBe(-1);
    expect(matchTypeahead(labels, "", 0)).toBe(-1);
    expect(matchTypeahead([], "s", -1)).toBe(-1);
  });
});

describe("createTypeahead", () => {
  it("joins characters typed close together and starts over after a pause", () => {
    let t = 1000;
    const ta = createTypeahead(500, () => t);
    expect(ta.push("s")).toBe("s");
    t += 200; expect(ta.push("e")).toBe("se");
    t += 600; expect(ta.push("q")).toBe("q");
    ta.reset(); expect(ta.push("a")).toBe("a");
  });
});

describe("listStep", () => {
  it("steps and stops at the ends", () => {
    expect(listStep("ArrowDown", 0, 3)).toBe(1);
    expect(listStep("ArrowDown", 2, 3)).toBe(2);
    expect(listStep("ArrowUp", 0, 3)).toBe(0);
    expect(listStep("ArrowUp", 2, 3)).toBe(1);
  });
  it("wraps when asked", () => {
    expect(listStep("ArrowDown", 2, 3, true)).toBe(0);
    expect(listStep("ArrowUp", 0, 3, true)).toBe(2);
  });
  it("jumps with Home and End, starts from nothing and clamps a stale index", () => {
    expect(listStep("Home", 2, 3)).toBe(0);
    expect(listStep("End", 0, 3)).toBe(2);
    expect(listStep("ArrowDown", -1, 3)).toBe(0);
    expect(listStep("ArrowUp", -1, 3)).toBe(2);
    expect(listStep("ArrowUp", 9, 3)).toBe(1);
  });
  it("ignores other keys and empty lists", () => {
    expect(listStep("ArrowLeft", 0, 3)).toBeNull();
    expect(listStep("Enter", 0, 3)).toBeNull();
    expect(listStep("ArrowDown", 0, 0)).toBeNull();
  });
});
