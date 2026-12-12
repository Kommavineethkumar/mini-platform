// Turns Mini's real theme packs (ui/shell/src/themes/*/theme.json) into homepage palettes for the "Mini themes" button.
// Pure and DOM-free: sync-assets.mjs writes the result to public/vendor/packs.json, and the page validates each entry
// again with parsePalette before it paints one.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PALETTE_VARS, parsePalette } from "../public/palette.js";

const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (rgb) => `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

/** `#rrggbb` or `#rrggbbaa`: an alpha colour is laid over `ground`, because the page has no transparent tokens. */
function opaque(color, ground) {
  if (!/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color)) return null;
  const hex = color.toLowerCase();
  if (hex.length === 7) return hex;
  const alpha = parseInt(hex.slice(7, 9), 16) / 255;
  const [fg, bg] = [channels(hex), channels(ground)];
  return toHex(fg.map((c, i) => c * alpha + bg[i] * (1 - alpha)));
}

/**
 * The page palette for one pack's dark tokens, or null when the pack has no usable dark set or its text would miss
 * the 4.5:1 floor on a surface (parsePalette is the judge, so the page and the sync agree).
 */
export function packPalette(theme) {
  const t = theme?.tokens?.dark;
  if (!t) return null;
  const ground = opaque(t.ground, "#000000");
  if (!ground) return null;
  const pick = (...names) => names.map((n) => t[n]).find((v) => typeof v === "string");
  const solid = (...names) => opaque(pick(...names) ?? "", ground);
  const palette = {
    "--ink": ground,
    "--ink-deep": toHex(channels(ground).map((c) => c * 0.65)),
    "--surface": solid("raised"),
    "--cell": solid("field"),
    "--raised": solid("wash", "field"),
    "--hair": solid("hair"),
    "--dim": solid("x-dim", "faint"),
    "--silver": solid("muted"),
    "--bright": solid("ink"),
    "--dot": solid("accent"),
  };
  if (PALETTE_VARS.some((name) => !palette[name])) return null;
  return parsePalette(JSON.stringify(palette));
}

/** Every pack under `themesDir` that maps cleanly, as `{ id, name, palette }`, in folder order. `skipped` names the rest. */
export function readPacks(themesDir) {
  const packs = [];
  const skipped = [];
  for (const dir of readdirSync(themesDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
    let theme;
    try { theme = JSON.parse(readFileSync(join(themesDir, dir, "theme.json"), "utf8")).theme; } catch { continue; }
    const palette = packPalette(theme);
    if (palette) packs.push({ id: theme.id, name: theme.name, palette });
    else skipped.push(theme?.id ?? dir);
  }
  return { packs, skipped };
}
