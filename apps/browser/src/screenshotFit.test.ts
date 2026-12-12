import { afterEach, describe, expect, it, vi } from "vitest";
import { SCREENSHOT_MAX_EDGE, fitDimensions, fitScreenshot } from "./screenshotFit";

/** A decodable image of the given size, and a canvas that records what it was asked to draw and encode. */
function stubImage(width: number, height: number) {
  class FakeImage {
    naturalWidth = width;
    naturalHeight = height;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_: string) { queueMicrotask(() => this.onload?.()); }
  }
  vi.stubGlobal("Image", FakeImage);
  const drawn: number[][] = [];
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: (_i: unknown, _x: number, _y: number, w: number, h: number) => drawn.push([w, h]) }), toDataURL: vi.fn(() => "data:image/jpeg;base64,SMALL") };
  vi.spyOn(document, "createElement").mockReturnValue(canvas as unknown as HTMLCanvasElement);
  return { canvas, drawn };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("fitDimensions", () => {
  it("keeps the aspect ratio and caps the longest side", () => {
    expect(fitDimensions(3200, 1800, 1600)).toEqual({ w: 1600, h: 900 });
    expect(fitDimensions(900, 4000, 1600)).toEqual({ w: 360, h: 1600 });
  });
  it("leaves an image that fits alone", () => {
    expect(fitDimensions(1600, 1000, 1600)).toBeNull();
    expect(fitDimensions(0, 0, 1600)).toBeNull();
  });
});

describe("fitScreenshot", () => {
  it("does not decode a screenshot the host says already fits", async () => {
    const shot = { mime: "image/jpeg", data: "JPEG", width: 1200, height: 800 };
    expect(await fitScreenshot(shot, 80)).toBe(shot);
  });
  it("shrinks an oversized screenshot to a JPEG whose longest side is the cap", async () => {
    const { canvas, drawn } = stubImage(3200, 1800);
    const out = await fitScreenshot({ mime: "image/png", data: "BIG", width: 3200, height: 1800 }, 80);
    expect(out).toEqual({ mime: "image/jpeg", data: "SMALL", width: SCREENSHOT_MAX_EDGE, height: 900 });
    expect(drawn).toEqual([[1600, 900]]);
    expect(canvas.toDataURL).toHaveBeenCalledWith("image/jpeg", 0.8);
  });
  it("finds the size itself when the host gave none", async () => {
    stubImage(2000, 500);
    expect(await fitScreenshot({ mime: "image/png", data: "BIG" }, 80)).toMatchObject({ mime: "image/jpeg", width: 1600, height: 400 });
  });
  it("returns the picture untouched when it cannot be decoded", async () => {
    class BrokenImage { onerror: (() => void) | null = null; set src(_: string) { queueMicrotask(() => this.onerror?.()); } }
    vi.stubGlobal("Image", BrokenImage);
    const shot = { mime: "image/png", data: "???", width: 4000, height: 3000 };
    expect(await fitScreenshot(shot, 80)).toBe(shot);
  });
});
