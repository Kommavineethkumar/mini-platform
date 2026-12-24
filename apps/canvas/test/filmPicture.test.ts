// @vitest-environment happy-dom
import { CLOSEUPS } from "@mini/boardkit";
import { describe, expect, it } from "vitest";
import { approxCardMeasure } from "../src/cards";
import { drawMermaid, pictures } from "../src/filmPicture";
import type { Palette } from "../src/render";
import { FILLS } from "../src/model";

HTMLCanvasElement.prototype.getContext = (() => ({ measureText: (t: string) => ({ width: 7 * t.length }), set font(_: string) {} })) as never;
const look = { fill: "#fff", stroke: "#111" };
const palette = { ground: "#fff", ink: "#111", muted: "#666", accent: "#26f", sel: "#eee", font: "sans-serif", fills: Object.fromEntries(FILLS.map((f) => [f, look])), peers: [] } as unknown as Palette;
const read = (src: string) => decodeURIComponent(src.slice(src.indexOf(",") + 1));

describe("a scene's drawing", () => {
  it("draws a Mermaid flowchart and a mind map as Canvas does", () => {
    const f = drawMermaid("flowchart LR\n a[Order] -->|new| b[Queue]\n b --> c[Store]", { palette });
    expect(f?.svg).toContain("Order"); expect(f?.w).toBeGreaterThan(100);
    expect(f?.words).toBe("A diagram: Order, Queue, Store.");
    expect(drawMermaid("mindmap\n root((Move))\n  Copy\n  Check", { palette })?.svg).toContain("Check");
  });
  it("leaves out what cannot be drawn, and keeps the rest", () => {
    expect(drawMermaid("sequenceDiagram\n A->>B: hi", { palette })).toBeNull();
    const out = pictures({ diagram: "nonsense", code: "SELECT 1", closeup: { is: "lanes", count: 3 } }, { palette, dark: false, measure: approxCardMeasure, still: true });
    expect(out.map((p) => p.key)).toEqual(["closeup", "code"]);
  });
  it("keeps to its limits whoever wrote it: on a shared board that may be anyone", () => {
    const [p] = pictures({ closeup: { is: "lanes", count: 30_000_000 } }, { palette, dark: false, measure: approxCardMeasure, still: true });
    expect(p.words).toBe("24 at once.");
    expect(pictures({ closeup: { is: "no" } as never }, { palette, dark: false, measure: approxCardMeasure, still: true })).toEqual([]);
  });
  it.each(Object.entries(CLOSEUPS))("draws a %s in the light and the dark theme, with words for a screen reader", (_is, c) => {
    for (const dark of [false, true]) {
      const [p] = pictures({ closeup: JSON.parse(c.example) }, { palette, dark, measure: approxCardMeasure, still: true });
      expect(p.key).toBe("closeup");
      expect(p.words.length).toBeGreaterThan(10);
      expect(new DOMParser().parseFromString(read(p.src), "image/svg+xml").querySelector("parsererror")).toBeNull();
    }
  });
  it("is an image that can run nothing, whatever the text says", () => {
    const evil = "<script>alert(1)</script>";
    for (const p of pictures({ code: evil, diagram: `flowchart LR\n a["${evil}"] --> b`, closeup: { is: "lanes", count: 2, label: evil } }, { palette, dark: true, measure: approxCardMeasure, still: false })) {
      expect(p.src).toMatch(/^data:image\/svg\+xml/);
      expect(read(p.src)).not.toContain("<script");
      expect(new DOMParser().parseFromString(read(p.src), "image/svg+xml").querySelector("parsererror")).toBeNull();
    }
  });
});
