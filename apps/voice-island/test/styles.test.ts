import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const rule = (selector: string) => css.split("\n").find((l) => l.startsWith(`${selector} {`)) ?? "";

describe("the bar over the orb", () => {
  // The bar spans the whole band and is drawn after the orb, so unless it lets pointer events through, the orb under it can never be clicked.
  it("the bar itself takes no pointer events, only its buttons do", () => {
    expect(rule(".vi-bar")).toContain("pointer-events: none");
    expect(rule(".vi-bar button")).toContain("pointer-events: auto");
  });
});
