import { describe, expect, it } from "vitest";
import { GROUP_COLOR_NAMES, colorFromInput, colorName } from "./groupColor";
import { GROUP_COLORS } from "./types";

describe("group colours", () => {
  it("maps each colour name to the colour Mini already uses, in the same order as GROUP_COLORS", () => {
    expect(GROUP_COLOR_NAMES).toEqual(["blue", "green", "pink", "purple", "orange", "sky"]);
    for (const [i, name] of GROUP_COLOR_NAMES.entries()) expect(colorFromInput(name)).toBe(GROUP_COLORS[i]);
  });

  it("accepts a name in any letter case and #rrggbb, and refuses everything else", () => {
    expect(colorFromInput("Green")).toBe("#178542");
    expect(colorFromInput("  SKY ")).toBe("#2b8fbd");
    expect(colorFromInput("#AbCdEf")).toBe("#AbCdEf");
    for (const bad of ["", "teal", "#fff", "#12345", "#1234567", "rgb(1,2,3)", "red; x", 5, null, undefined, {}, ["green"]]) {
      expect(colorFromInput(bad)).toBeNull();
    }
  });

  it("names a stored colour, and gives null for one outside the six", () => {
    expect(colorName("#2f6fe4")).toBe("blue");
    expect(colorName("#178542")).toBe("green");
    expect(colorName("#178542".toUpperCase())).toBe("green");
    expect(colorName("#123456")).toBeNull();
    expect(colorName("")).toBeNull();
  });
});
