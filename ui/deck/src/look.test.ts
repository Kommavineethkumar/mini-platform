import { afterEach, describe, expect, it, vi } from "vitest";
import { lookOfTeam, svgRatio } from "./look";

afterEach(() => vi.unstubAllGlobals());

describe("svgRatio", () => {
  it("reads the viewBox, else the width and height, else takes it for square", () => {
    expect(svgRatio('<?xml version="1.0"?><svg xmlns="x" viewBox="0 0 200 50" width="10" height="10">')).toBe(4);
    expect(svgRatio('<svg width="30px" height="60px">')).toBe(0.5);
    expect(svgRatio('<svg width="100%" height="100%">')).toBe(1);
    expect(svgRatio("<svg>")).toBe(1);
    expect(svgRatio('<svg viewBox="0 0 0 5">')).toBe(1);
    expect(svgRatio('<svg viewBox="0 0 9999 1">')).toBe(16);
  });
});

describe("lookOfTeam", () => {
  it("is nothing for a personal workspace, and for a team that chose no look", async () => {
    expect(await lookOfTeam(null)).toBeUndefined();
    expect(await lookOfTeam({ name: "Acme" })).toBeUndefined();
  });
  it("keeps the colour when the logo cannot be drawn", async () => {
    vi.stubGlobal("Image", class { src = ""; decode() { return Promise.reject(new Error("bad picture")); } });
    expect(await lookOfTeam({ name: "Acme", color: "#2c9f6b", logoSvg: "<svg/>" })).toEqual({ accent: "#2c9f6b" });
  });
  it("draws the logo as a PNG in its own proportions", async () => {
    const sizes: number[][] = [];
    vi.stubGlobal("Image", class { src = ""; decode() { return Promise.resolve(); } });
    vi.stubGlobal("document", { createElement: () => { const c = { width: 0, height: 0, getContext: () => ({ drawImage: (_: unknown, ...at: number[]) => sizes.push(at) }), toBlob: (cb: (b: Blob) => void) => cb(new Blob([new Uint8Array([7])])) }; return c; } });
    const look = await lookOfTeam({ name: "Acme", logoSvg: '<svg viewBox="0 0 4 1"/>' });
    expect(look?.logo).toMatchObject({ w: 512, h: 128, name: "Acme" });
    expect([...(look?.logo?.png ?? [])]).toEqual([7]);
    expect(sizes).toEqual([[0, 0, 512, 128]]);
  });
});
