import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { typeHere } from "../src/BoardView";

const css = readFileSync(join(__dirname, "..", "src", "styles.css"), "utf8");

describe("the in-place text editor", () => {
  it("shows a quiet hint only in an empty sticky or text box", () => {
    expect(typeHere("sticky")).toBe("Type here");
    expect(typeHere("text")).toBe("Type here");
    expect(typeHere("rect")).toBeUndefined();
    expect(typeHere("frame")).toBeUndefined();
    expect(typeHere(undefined)).toBeUndefined();
  });

  it("eases in with opacity and transform only, short, and not at all with reduced motion", () => {
    const keyframes = /@keyframes canvas-edit-in \{([\s\S]*?)\}\s*\}/.exec(css)?.[1] ?? "";
    expect(keyframes).toMatch(/opacity/);
    const props = [...keyframes.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]);
    expect(new Set(props)).toEqual(new Set(["opacity", "transform"]));
    expect(css).toMatch(/\.canvas-app \.text-edit \{[^}]*animation: canvas-edit-in var\(--dur-base, 100ms\)/);
    const reduced = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/\.canvas-app \.text-edit \{ animation: none; \}/);
  });
});
