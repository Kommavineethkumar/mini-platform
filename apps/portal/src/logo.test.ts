import { describe, expect, it } from "vitest";
import { cleanSvg, fitIn, wrapPicture } from "./logo";
import { logoProblem } from "./util";

describe("a logo from a file", () => {
  it("keeps only the svg element of a file a design tool saved", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>';
    expect(cleanSvg(`<?xml version="1.0"?>\n<!DOCTYPE svg>\n<!-- made by a tool -->\n${svg}\n`)).toBe(svg);
    expect(logoProblem(cleanSvg(`<?xml version="1.0"?>${svg}`))).toBe("");
  });
  it("adds the namespace an svg copied from a page lacks, once", () => {
    const fixed = cleanSvg('<svg viewBox="0 0 8 8"><path d="M0 0"/></svg>');
    expect(fixed).toBe('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M0 0"/></svg>');
    expect(cleanSvg(fixed)).toBe(fixed);
  });
  it("leaves text that is no svg for the check to refuse", () => {
    expect(cleanSvg(" hello ")).toBe("hello");
    expect(logoProblem(cleanSvg("hello"))).toMatch(/full SVG/);
  });
  it("puts a picture inside an svg the portal accepts", () => {
    expect(logoProblem(wrapPicture("data:image/png;base64,iVBORw0KGgo=", 128))).toBe("");
  });
  it("fits a picture whole in the square, centred, and never enlarges it", () => {
    expect(fitIn(400, 200, 100)).toEqual({ x: 0, y: 25, w: 100, h: 50 });
    expect(fitIn(20, 40, 100)).toEqual({ x: 40, y: 30, w: 20, h: 40 });
    expect(fitIn(5000, 1, 100)).toEqual({ x: 0, y: 50, w: 100, h: 1 });
  });
});
