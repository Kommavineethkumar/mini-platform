// Random page palettes for the "Surprise me" button. Pure functions, no DOM: the page script applies the
// result and scripts/palette.test.mjs checks the contrast guarantee.

/** The page tokens a palette replaces. Everything else on the page derives from these. */
export const PALETTE_VARS = ["--ink", "--ink-deep", "--surface", "--cell", "--raised", "--hair", "--dim", "--silver", "--bright", "--dot"];

/** Tokens used as backgrounds, and tokens used as text colour. Every text token must read on every background. */
export const SURFACE_VARS = ["--ink", "--ink-deep", "--surface", "--cell", "--raised"];
export const TEXT_VARS = ["--silver", "--bright", "--dot"];

/** WCAG 2.x minimum contrast for body text. */
export const MIN_CONTRAST = 4.5;

const hex2 = (n) => Math.round(n * 255).toString(16).padStart(2, "0");

/** HSL (h in degrees, s and l in 0..100) to "#rrggbb". */
export function hslToHex(h, s, l) {
  const sat = s / 100, light = l / 100;
  const k = (n) => (n + h / 30) % 12;
  const a = sat * Math.min(light, 1 - light);
  const f = (n) => light - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return `#${hex2(f(0))}${hex2(f(8))}${hex2(f(4))}`;
}

/** WCAG relative luminance of "#rrggbb". */
export function luminance(hex) {
  const lin = (i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(1) + 0.7152 * lin(3) + 0.0722 * lin(5);
}

/** WCAG contrast ratio between two "#rrggbb" colours (1..21). */
export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Raise lightness in 1% steps until `hue`/`sat` reaches `MIN_CONTRAST` against every colour in `against`. */
function lightenToContrast(hue, sat, from, against) {
  for (let l = from; l <= 100; l += 1) {
    const hex = hslToHex(hue, sat, l);
    if (against.every((bg) => contrast(hex, bg) >= MIN_CONTRAST)) return hex;
  }
  return hslToHex(hue, sat, 100);
}

/**
 * A dark palette with one tinted hue for the surfaces and a second, unrelated hue for the accent. Text and
 * accent are lightened until they reach 4.5:1 on the lightest surface, so they pass on every surface.
 * `rand` returns a number in [0, 1); inject it for tests.
 */
export function randomPalette(rand = Math.random) {
  const hue = rand() * 360;
  const sat = 10 + rand() * 10;
  const base = 6 + rand() * 3;
  const tone = (offset) => hslToHex(hue, sat, base + offset);
  const raised = tone(6.5);
  const surfaces = [tone(0), raised];
  const accentHue = (hue + 90 + rand() * 180) % 360;
  return {
    "--ink": tone(0),
    "--ink-deep": tone(-2),
    "--surface": tone(2.5),
    "--cell": tone(4.5),
    "--raised": raised,
    "--hair": tone(14),
    "--dim": tone(20),
    "--silver": lightenToContrast(hue, 6, 62, surfaces),
    "--bright": hslToHex(hue, 15, 95),
    "--dot": lightenToContrast(accentHue, 80 + rand() * 20, 58, surfaces),
  };
}

/**
 * Read back a stored palette. Anything that is not JSON with a "#rrggbb" for every palette token, or whose
 * text colours miss `MIN_CONTRAST` on the surfaces, is ignored, so a stale or edited entry never makes the page unreadable.
 */
export function parsePalette(text) {
  let value;
  try { value = JSON.parse(text ?? ""); } catch { return null; }
  if (!value || typeof value !== "object") return null;
  if (!PALETTE_VARS.every((name) => typeof value[name] === "string" && /^#[0-9a-f]{6}$/.test(value[name]))) return null;
  const surfaces = SURFACE_VARS.map((name) => value[name]);
  const readable = TEXT_VARS.every((name) => surfaces.every((bg) => contrast(value[name], bg) >= MIN_CONTRAST));
  if (!readable) return null;
  return Object.fromEntries(PALETTE_VARS.map((name) => [name, value[name]]));
}
