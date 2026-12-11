// @vitest-environment happy-dom
// Export: the colours an SVG file is written with. The theme's tokens are CSS only a current browser reads
// (`oklch(from AccentColor …)`, `color-mix(…)`), so the file gets what the engine paints for each, as hex.
import { afterEach, describe, expect, it, vi } from "vitest";
import { plainPalette } from "../src/exportImage";
import type { Palette } from "../src/render";

const THEME = "oklch(from AccentColor min(l, 1) c h)";
const pair = (fill: string, stroke: string) => ({ fill, stroke });
const palette = (): Palette => ({
  ground: "#fafafb", ink: "color-mix(in oklab, CanvasText 90%, Canvas)", muted: "rgba(0, 0, 0, 0.06)", accent: THEME, sel: "not a colour", font: "system-ui",
  fills: {
    neutral: pair("#ffffff", THEME), accent: pair(THEME, THEME), ok: pair("transparent", "#11223344"), progress: pair("none", THEME),
    danger: pair(THEME, THEME), private: pair(THEME, THEME), none: pair("transparent", "transparent"),
  },
  peers: [THEME, "#abcdef"],
});

/** What a browser's 2D canvas does with a colour: keeps one it reads, ignores one it does not, and paints a pixel. */
function engine(paints: Record<string, [number, number, number, number]>) {
  let style = "", pixel: [number, number, number, number] = [0, 0, 0, 0];
  const asked: string[] = [];
  const ctx = {
    get fillStyle() { return style; },
    set fillStyle(v: string) { if (v in paints || /^#[0-9a-f]{6}$/i.test(v)) style = v; },
    clearRect() { pixel = [0, 0, 0, 0]; },
    fillRect() { asked.push(style); pixel = paints[style] ?? [0, 0, 0, 0]; },
    getImageData: () => ({ data: pixel }),
  };
  vi.spyOn(document, "createElement").mockImplementation(() => ({ width: 0, height: 0, getContext: () => ctx }) as unknown as HTMLElement);
  return asked;
}

afterEach(() => vi.restoreAllMocks());

describe("plainPalette", () => {
  it("writes each theme colour as the hex the engine paints, with opacity kept", () => {
    engine({ [THEME]: [10, 132, 255, 255], "color-mix(in oklab, CanvasText 90%, Canvas)": [26, 26, 26, 255], "rgba(0, 0, 0, 0.06)": [0, 0, 0, 15] });
    const out = plainPalette(palette());
    expect(out.accent).toBe("#0a84ff");
    expect(out.ink).toBe("#1a1a1a");
    expect(out.muted).toBe("#0000000f");
    expect(out.fills.neutral).toEqual({ fill: "#ffffff", stroke: "#0a84ff" });
    expect(out.peers).toEqual(["#0a84ff", "#abcdef"]);
    expect(out.font).toBe("system-ui");
  });

  it("leaves hex, transparent and none alone, and asks the engine once per colour", () => {
    const asked = engine({ [THEME]: [10, 132, 255, 255] });
    const out = plainPalette(palette());
    expect(out.ground).toBe("#fafafb");
    expect(out.fills.ok).toEqual({ fill: "transparent", stroke: "#11223344" });
    expect(out.fills.progress.fill).toBe("none");
    expect(asked.filter((c) => c === THEME)).toHaveLength(1);
  });

  it("keeps a value the engine does not take as a colour as it was written", () => {
    engine({ [THEME]: [10, 132, 255, 255] });
    expect(plainPalette(palette()).sel).toBe("not a colour");
  });

  it("writes a colour that paints nothing as transparent", () => {
    engine({ [THEME]: [0, 0, 0, 0] });
    expect(plainPalette(palette()).accent).toBe("transparent");
  });

  it("returns the palette as written where there is no 2D canvas", () => {
    vi.spyOn(document, "createElement").mockImplementation(() => ({ getContext: () => null }) as unknown as HTMLElement);
    const pal = palette();
    expect(plainPalette(pal)).toBe(pal);
  });
});
