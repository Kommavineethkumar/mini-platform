// @vitest-environment happy-dom
// Words put on a page run the way they did while they were typed (fill/canvas.ts), also where a line has two scripts in it.
import { afterEach, expect, it, vi } from "vitest";
import { drawing, runsRtl } from "../src/fill/canvas";

afterEach(() => { vi.restoreAllMocks(); });

it("a line runs the way of its first letter, as the box it was typed in", () => {
  expect(["Zoë שלום", "12 rue مرحبا", "東京 שלום", "123", ""].map(runsRtl)).toEqual([false, false, false, false, false]);
  expect(["שלום Zoë", "12 שלום", "(مرحبا) 12"].map(runsRtl)).toEqual([true, true, true]);
});
it("the saved copy draws it that way", () => {
  const drawn: [string, string][] = [];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    const ctx = { canvas: this, direction: "", font: "", textAlign: "", measureText: (t: string) => ({ width: t.length * 50 }), fillText: (t: string) => { drawn.push([t, ctx.direction]); }, getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) };
    return ctx as never;
  });
  drawing.letters("Zoë שלום"); drawing.letters("שלום Zoë");
  expect(drawn).toEqual([["Zoë שלום", "ltr"], ["שלום Zoë", "rtl"]]);
});
