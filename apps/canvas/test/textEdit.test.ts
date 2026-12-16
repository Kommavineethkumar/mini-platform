import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { editorStyle, typeHere } from "../src/BoardView";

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

describe("where the editor sits", () => {
  const measure = (t: string) => t.length * 10;
  it("centres a sticky's words with the label's padding, at the board's zoom", () => {
    const s = editorStyle("sticky", "hi", { x: 10, y: 20, w: 160, h: 160 }, 160, { x: 0, y: 0, zoom: 2 }, measure);
    expect(s).toMatchObject({ left: 20, top: 40, width: 320, minHeight: 320, textAlign: "center", paddingLeft: 24, paddingRight: 24 });
    expect(s.paddingTop).toBeCloseTo((160 - 16 * 1.3) / 2 * 2);
    // A growing box's height is the draw loop's to set, in step with the box drawn under it.
    expect(s).not.toHaveProperty("height");
  });
  it("lifts a text box's words by the field's half leading, and sizes a shape's label field to the shape", () => {
    expect(editorStyle("text", "hi", { x: 0, y: 100, w: 200, h: 40 }, 40, { x: 0, y: 0, zoom: 1 }, measure).top).toBeCloseTo(100 - 2.4);
    expect(editorStyle("rect", "hi", { x: 0, y: 0, w: 120, h: 90 }, 90, { x: 0, y: 0, zoom: 1 }, measure)).toMatchObject({ height: 90, textAlign: "center" });
  });
});
