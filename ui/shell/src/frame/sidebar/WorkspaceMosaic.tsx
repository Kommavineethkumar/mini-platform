// A workspace's badge (Night Shift): a 14 × 14 tile, a gradient in one of three palettes, ordered-dithered with an 8 × 8
// Bayer matrix so it reads as a small pixel mosaic. The workspace's id picks the palette and the gradient's angle, so a
// workspace keeps its badge. Drawn on a canvas; where there is no 2D context it falls back to the CSS gradient.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, ariaKeyShortcuts } from "@mini/kit";

export const MOSAIC_SIZE = 14;
/** Three palettes, dark to light: ember (coral), emerald, dusk. */
export const MOSAIC_PALETTES: readonly (readonly [string, string, string])[] = [
  ["#3a160b", "#e2531a", "#ffc29e"],
  ["#0b2716", "#12924a", "#9cf0bd"],
  ["#141a3d", "#4f6bff", "#c3ccff"],
];
/** The classic 8 × 8 Bayer index matrix (thresholds are (v + 0.5) / 64). */
const BAYER8 = [
  [0, 32, 8, 40, 2, 34, 10, 42], [48, 16, 56, 24, 50, 18, 58, 26], [12, 44, 4, 36, 14, 46, 6, 38], [60, 28, 52, 20, 62, 30, 54, 22],
  [3, 35, 11, 43, 1, 33, 9, 41], [51, 19, 59, 27, 49, 17, 57, 25], [15, 47, 7, 39, 13, 45, 5, 37], [63, 31, 55, 23, 61, 29, 53, 21],
];

/** FNV-1a: a stable 32-bit hash of the seed. */
export function mosaicHash(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/** The palette and gradient angle a seed gets. */
export function mosaicSpec(seed: string): { palette: readonly [string, string, string]; angle: number } {
  const h = mosaicHash(seed || "workspace");
  return { palette: MOSAIC_PALETTES[h % MOSAIC_PALETTES.length]!, angle: ((h >>> 8) % 360) };
}

/**
 * Which palette stop (0, 1, 2) each pixel takes: the gradient position t ∈ [0, 1] along the angle, scaled over the two
 * bands between the three stops, and dithered between a band's two stops by the Bayer threshold. Pure (unit tested).
 */
export function mosaicIndices(seed: string, size = MOSAIC_SIZE): Uint8Array {
  const { angle } = mosaicSpec(seed);
  const a = (angle * Math.PI) / 180, dx = Math.cos(a), dy = Math.sin(a);
  const half = (size - 1) / 2, reach = half * (Math.abs(dx) + Math.abs(dy)) || 1;
  const out = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const t = Math.min(1, Math.max(0, ((x - half) * dx + (y - half) * dy) / (2 * reach) + 0.5)) * 2;
      const band = Math.min(1, Math.floor(t));
      const frac = t - band;
      out[y * size + x] = band + (frac > (BAYER8[y % 8]![x % 8]! + 0.5) / 64 ? 1 : 0);
    }
  }
  return out;
}

export function WorkspaceMosaic({ seed, label }: { seed: string; /** Set when the badge stands alone; otherwise it is decoration. */ label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [fallback, setFallback] = useState(false);
  const { palette, angle } = mosaicSpec(seed);
  useLayoutEffect(() => {
    const c = ref.current;
    if (!c) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try { ctx = c.getContext("2d"); } catch { ctx = null; }
    if (!ctx || typeof ctx.createImageData !== "function") { setFallback(true); return; }
    const img = ctx.createImageData(MOSAIC_SIZE, MOSAIC_SIZE);
    const rgb = palette.map((hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16)));
    mosaicIndices(seed).forEach((stop, i) => { const [r, g, b] = rgb[stop]!; img.data.set([r!, g!, b!, 255], i * 4); });
    ctx.putImageData(img, 0, 0);
  }, [seed, fallback]);
  const a11y = label ? { role: "img" as const, "aria-label": label } : { "aria-hidden": "true" as const };
  if (fallback) return <span class="ws-mosaic fb" style={{ background: `linear-gradient(${angle + 90}deg, ${palette[0]}, ${palette[1]}, ${palette[2]})` }} {...a11y} />;
  return <canvas ref={ref} class="ws-mosaic" width={MOSAIC_SIZE} height={MOSAIC_SIZE} {...a11y} />;
}

/**
 * A workspace in the switcher: the kit's menu row (`.mi`) with the workspace's mosaic in the icon column. `shortcut` is the key
 * that jumps to it, written at the end like the kit's MenuItem does (and told to assistive technology as `aria-keyshortcuts`).
 */
export function WorkspaceMenuItem({ seed, children, check, indent, shortcut, onClick }: { seed: string; children: string; check?: boolean; indent?: number; shortcut?: string; onClick: () => void }) {
  return (
    <button type="button" role="menuitem" class="mi ws-mi" onClick={onClick} aria-current={check ? "true" : undefined} aria-keyshortcuts={shortcut ? ariaKeyShortcuts(shortcut) : undefined} style={{ paddingLeft: indent ? 8 + indent : undefined }}>
      <span class="mi-ic"><WorkspaceMosaic seed={seed} /></span>
      <span class="t">{children}</span>
      {check && <span class="mi-ic"><Icon name="check" size={13} /></span>}
      {shortcut && <span class="mi-k" aria-hidden="true">{shortcut}</span>}
    </button>
  );
}
