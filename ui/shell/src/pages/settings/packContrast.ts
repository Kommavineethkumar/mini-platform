// The "Checked: contrast 4.8:1" line under one of your packs (flow SET-11): the weakest text a person reads in the pack, light and
// dark, on every surface it can sit on. The same pairs, at the same 4.5:1 bar, that the pack's own check (state/themePack.ts
// checkContrast) refuses a file for; the faint grey is a mark to find (3:1), not text, so it is left out of the number.
import { contrastRatio } from "@mini/kit";
import type { PackPalette, ThemePack } from "../../state/themePack";

const SURFACES = ["ground", "raised", "raised2", "desk", "side", "wash", "field"] as const;
const TEXTS = ["ink", "ink2", "muted"] as const;

/** The lowest contrast of the pack's text on its surfaces, in both modes. */
export function packWeakestContrast(pack: Pick<ThemePack, "light" | "dark">): number {
  let low = Number.POSITIVE_INFINITY;
  for (const p of [pack.light, pack.dark] as PackPalette[]) {
    for (const s of SURFACES) for (const t of TEXTS) low = Math.min(low, contrastRatio(p[t], p[s]));
    if (p.accent && p.onAccent) low = Math.min(low, contrastRatio(p.onAccent, p.accent));
  }
  return low;
}

/** "Checked: contrast 4.8:1". Rounded down, so a pack that only just passes never reads as more than it is. */
export function contrastLine(pack: Pick<ThemePack, "light" | "dark">): string {
  const r = Math.floor(packWeakestContrast(pack) * 10) / 10;
  return `Checked: contrast ${r.toFixed(1)}:1`;
}
