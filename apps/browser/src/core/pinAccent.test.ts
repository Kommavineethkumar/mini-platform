import { describe, expect, it } from "vitest";
import { accentHex } from "./pinAccent";

describe("accentHex", () => {
  it("turns the page colour text into a lowercase #rrggbb", () => {
    expect(accentHex("rgb(47, 111, 228)")).toBe("#2f6fe4");
    expect(accentHex("rgb(0,0,0)")).toBe("#000000");
    expect(accentHex("  rgb(255, 255, 255) ")).toBe("#ffffff");
    expect(accentHex("#2F6FE4")).toBe("#2f6fe4");
    expect(accentHex("#abc")).toBe("#aabbcc");
  });

  it("refuses alpha, functions, extra text and anything that is not a colour", () => {
    for (const bad of [
      "rgba(1, 2, 3, 0.5)", "rgb(1, 2, 3, 0.5)", "rgb(1 2 3 / 50%)", "url(x)", "var(--a)", "red", "rgb(1, 2, 3); x",
      "rgb(256, 0, 0)", "rgb(1.5, 2, 3)", "rgb(-1, 2, 3)", "#12345", "#1234", "#12345678", "", "rgb(1, 2)", "javascript:1",
      `rgb(1, 2, 3)${" ".repeat(70)}x`, "rgb(1, 2, 3) url(x)",
    ]) expect(accentHex(bad), bad).toBeUndefined();
  });

  it("refuses values that are not text", () => {
    for (const bad of [undefined, null, 5, {}, ["rgb(1, 2, 3)"], true]) expect(accentHex(bad)).toBeUndefined();
  });
});
