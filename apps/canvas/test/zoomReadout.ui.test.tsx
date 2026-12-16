// @vitest-environment happy-dom
// The zoom readout in the toolbar marks a zoom under way: a thin line under "125%" shows while the zoom changes and goes
// once it has rested, never on opening the board, never announced, never in print, and without a fade under reduced motion.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { useZoomStirring, ZOOM_REST_MS } from "../src/zoomReadout";

const css = readFileSync(join(__dirname, "..", "src", "styles.css"), "utf8");

function Readout({ zoom }: { zoom: number }) {
  const stirring = useZoomStirring(zoom);
  return <span class="num zoom-readout" data-stirring={stirring ? "" : undefined}>{Math.round(zoom * 100)}%</span>;
}

describe("useZoomStirring", () => {
  let host: HTMLElement;
  const show = (zoom: number) => act(() => { render(<Readout zoom={zoom} />, host); });
  const stirring = () => {
    const indicator = host.querySelector(".zoom-readout");
    if (!indicator) throw new Error("Missing zoom readout");
    return indicator.hasAttribute("data-stirring");
  };

  beforeEach(() => { vi.useFakeTimers(); host = document.createElement("div"); document.body.append(host); });
  afterEach(() => { render(null, host); host.remove(); vi.useRealTimers(); });

  it("stays quiet when the board opens", () => {
    show(1);
    expect(stirring()).toBe(false);
    act(() => { vi.advanceTimersByTime(ZOOM_REST_MS * 2); });
    expect(stirring()).toBe(false);
  });

  it("marks a change and lets it go about a second and a half after the zoom rests", () => {
    show(1);
    show(1.25);
    expect(stirring()).toBe(true);
    expect(host.textContent).toBe("125%");
    act(() => { vi.advanceTimersByTime(ZOOM_REST_MS - 10); });
    show(1.5);
    act(() => { vi.advanceTimersByTime(ZOOM_REST_MS - 10); });
    expect(stirring()).toBe(true);
    act(() => { vi.advanceTimersByTime(20); });
    expect(stirring()).toBe(false);
  });

  it("rests for about a second and a half", () => {
    expect(ZOOM_REST_MS).toBeGreaterThanOrEqual(1000);
    expect(ZOOM_REST_MS).toBeLessThanOrEqual(2000);
  });
});

describe("the readout's styles", () => {
  const rule = (sel: string) => css.split("\n").find((l) => l.startsWith(sel)) ?? "";

  it("moves only opacity and transform, with token durations, and takes no pointer", () => {
    const base = rule(".canvas-app .zoom-readout::after {");
    expect(base).toMatch(/content: ""/);
    expect(base).toMatch(/pointer-events: none/);
    expect(base).toMatch(/transition: opacity var\(--dur-[a-z]+\) var\(--ease\), transform var\(--dur-[a-z]+\) var\(--ease\);/);
    expect(base).not.toMatch(/\d+m?s\b/);
  });

  it("has no transition under reduced motion, from the system or from Mini's own setting", () => {
    expect(css).toContain(':root[data-motion="reduced"] .canvas-app .zoom-readout::after { transition: none; }');
    const media = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce) {"));
    expect(media.slice(0, media.indexOf("\n}"))).toContain(".canvas-app .zoom-readout::after { transition: none; }");
  });

  it("is left out of print", () => {
    expect(css).toMatch(/@media print \{ \.canvas-app \.zoom-readout::after \{ display: none; \} \}/);
  });
});
