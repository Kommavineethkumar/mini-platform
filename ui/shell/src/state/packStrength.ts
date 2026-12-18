// How strongly a theme's surfaces are tinted: Low leans them towards grey, High pushes them further from it, Medium is the
// pack as written. The maths is in linear light, per surface: the grey of the same luminance g, and the surface moved to
// g + k (c - g). Low (k < 1) therefore keeps each surface's luminance, so text on it reads the same. High (k > 1) can move
// luminance a little, so it is checked against the same contrast floors a pack is accepted under, and a mode that would
// break one is drawn as written. Text, accent, lines and everything else of the pack are never touched.
// The choice is the person's own and belongs to this device: localStorage, Medium removes the key (same shape as the
// chosen pack's key), anything unreadable means Medium.
import { signal } from "@preact/signals";
import { parseColor, relativeLuminance, type Rgb } from "@mini/kit";
import { checkContrast, packById, type PackMode, type PackPalette, type ThemePack } from "./themePack";

export type PackStrength = "low" | "medium" | "high";
export const PACK_STRENGTHS: readonly PackStrength[] = ["low", "medium", "high"];
export const PACK_STRENGTH_LS = "mini.themePackStrength";
/** How far each strength moves a surface's tint from the grey of its own luminance (first guesses, tuned by eye on the ten built-ins). */
const FACTOR: Record<PackStrength, number> = { low: 0.45, medium: 1, high: 1.4 };
const SURFACES = ["ground", "raised", "raised2", "desk", "side", "wash", "field"] as const;
const MODES: readonly PackMode[] = ["light", "dark"];

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const toHex = (c: readonly number[]): string => `#${c.map((n) => Math.round(Math.min(1, Math.max(0, n)) * 255).toString(16).padStart(2, "0")).join("")}`;

/** One surface colour rescaled; a colour with transparency, or one that is not a plain colour, is left as written. */
function rescale(color: string, k: number): string {
  const parsed = parseColor(color);
  if (parsed?.alpha !== 1) return color;
  const rgb: Rgb = parsed.rgb;
  const grey = relativeLuminance(rgb); // already linear light: the grey of the same luminance
  const out = rgb.map((c) => gam(grey + k * (lin(c) - grey)));
  return toHex(out);
}

function strengthenMode(p: PackPalette, k: number): PackPalette {
  const next: PackPalette = { ...p };
  for (const s of SURFACES) next[s] = rescale(p[s], k);
  return next;
}

const drawn = new WeakMap<ThemePack, Partial<Record<PackStrength, ThemePack>>>();

/** The pack as it is drawn at this strength; the pack itself for Medium. */
export function strengthenPack(pack: ThemePack, strength: PackStrength): ThemePack {
  if (strength === "medium") return pack;
  const kept = drawn.get(pack)?.[strength];
  if (kept) return kept;
  const k = FACTOR[strength];
  const next: ThemePack = { ...pack };
  for (const mode of MODES) {
    const candidate = strengthenMode(pack[mode], k);
    if (strength === "high") {
      const was: string[] = []; const now: string[] = [];
      checkContrast(pack[mode], mode, was); checkContrast(candidate, mode, now);
      if (now.length > was.length) continue; // a floor would break: this mode keeps the surfaces as written
    }
    next[mode] = candidate;
  }
  drawn.set(pack, { ...drawn.get(pack), [strength]: next });
  return next;
}

/** The saved strength; anything missing or unreadable is Medium. */
export function readStrength(): PackStrength {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(PACK_STRENGTH_LS) ?? "null");
    return v === "low" || v === "high" ? v : "medium";
  } catch { return "medium"; } // private mode or damaged: the pack as written
}

export const packStrength = signal<PackStrength>(readStrength());

/** Choose a strength. A write the storage refuses still holds for this window, like the theme choice itself. */
export function setPackStrength(strength: PackStrength): void {
  packStrength.value = strength;
  try { if (strength === "medium") localStorage.removeItem(PACK_STRENGTH_LS); else localStorage.setItem(PACK_STRENGTH_LS, JSON.stringify(strength)); } catch { /* private mode */ }
}

/** The chosen pack as the shell draws it: the pack for this id at the chosen strength, or null for Mini's own colours. */
export function drawnPack(id: string | null): ThemePack | null {
  const pack = packById(id);
  return pack ? strengthenPack(pack, packStrength.value) : null;
}
