// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import jsQR from "jsqr";
import { PairQr } from "./PairQr";

let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it.each([
  "https://mini.example.com/#pair=mpair_test-only-0123456789",
  `https://${"named-host-".repeat(5)}example.com/#pair=mpair_${"0123456789abcdef".repeat(4)}`,
  "https://mini.example.com/#pair=test-%2B%26%3D%23%2F",
])("decodes the rendered SVG back to its exact pairing URL (%#)", async (value) => {
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  const store = vi.spyOn(Storage.prototype, "setItem");
  await act(() => render(h(PairQr, { value }), root));
  const svg = root.querySelector("svg")!;
  expect(svg.getAttribute("role")).toBe("img");
  expect(svg.querySelector("rect")?.getAttribute("fill")).toBe("#fff");
  expect(svg.querySelector("path")?.getAttribute("fill")).toBe("#000");
  expect(root.querySelector("img, image, use, script, foreignObject, [href], [src]")).toBeNull();
  // Rasterize the actual emitted SVG unit-square path, then decode with an independent library.
  const size = Number(svg.getAttribute("viewBox")!.split(" ")[2]);
  const scale = 4;
  const width = size * scale;
  const pixels = new Uint8ClampedArray(width * width * 4).fill(255);
  const path = svg.querySelector("path")!.getAttribute("d")!;
  const modules = [...path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)];
  expect(modules.map(([command]) => command).join("")).toBe(path);
  for (const [, xs, ys] of modules) {
    const x = Number(xs), y = Number(ys);
    expect(Math.min(x, y)).toBeGreaterThanOrEqual(4);
    expect(Math.max(x, y)).toBeLessThan(size - 4);
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
      const offset = ((y * scale + dy) * width + x * scale + dx) * 4;
      pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = 0;
    }
  }
  expect(jsQR(pixels, width, width)?.data).toBe(value);
  expect(fetcher).not.toHaveBeenCalled();
  expect(store).not.toHaveBeenCalled();
});
