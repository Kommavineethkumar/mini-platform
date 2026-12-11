// Data and helpers shared by tools/check-look-adoption.mjs and its tests
// (docs/superpowers/specs/2026-12-11-theme-format-2-design.md sections 2.1 and 7; plan phase A0).

/**
 * For each fill variable an app stylesheet may adopt, the one kit token its fallback must be: the "Today" column of spec 2.1.
 * A `-c` hook whose fallback is anything else changes what the app draws, or reads a colour that is not a plain fill.
 */
export const FILL_FALLBACKS = Object.freeze({
  "seg-c": "var(--fill2)",
  "thumb-c": "var(--raised)",
  "row-hov-c": "var(--hover)",
  "row-sel-c": "var(--sel)",
  "tile-c": "var(--raised)",
  "badge-c": "var(--fill2)",
  "chip-c": "var(--fill2)",
  "btn-c": "var(--pill)",
  "card-c": "var(--raised)",
  "group-c": "var(--fill)",
});

const PROPERTY_FAMILIES = {
  r: /^border(-(top|bottom|start|end|left|right))*-radius$/,
  sh: /^box-shadow$/,
  c: /^background(-color)?$/,
  wt: /^font-weight$/,
};

/** The suffix that types a look variable (`btn-r` is `r`), or null when the name has none of the four. */
export function suffixOf(name) {
  const m = /-(r|sh|c|wt)$/.exec(name);
  return m ? m[1] : null;
}

/** True when `prop` is a property the variable `name` may appear in. */
export function propertyFits(name, prop) {
  const suffix = suffixOf(name);
  if (!suffix) return false;
  return PROPERTY_FAMILIES[suffix].test(prop);
}

/** A radius fallback must be one literal length (`6px`, `0.5rem`, a bare `0`): not a list, not a percentage, not a token. */
export function isLiteralLength(text) {
  return /^(0|-?(\d+\.?\d*|\.\d+)(px|rem|em))$/.test(text.trim());
}

/** The kit radius scale (ui/kit/src/tokens.css), in px. `--r-round` and `--r-pill` are shapes, not steps, and are not listed. */
const RADIUS_TOKEN_PX = Object.freeze({ "2xs": 2, xs: 4, sm: 6, md: 8, lg: 10, xl: 12, "2xl": 14, "3xl": 16 });

/** What a radius hook's fallback may be: one literal length, or one kit radius token (`var(--r-md)`). */
export function isRadiusFallback(text) {
  return isLiteralLength(text) || /^var\(\s*--r-(2xs|xs|sm|md|lg|xl|2xl|3xl)\s*\)$/.test(text.trim());
}

/** The size in px of a radius fallback that is `0`, a px length or a kit radius token; null for anything else (rem, em, a list). */
export function radiusPx(text) {
  const t = text.trim();
  const token = /^var\(\s*--r-(2xs|xs|sm|md|lg|xl|2xl|3xl)\s*\)$/.exec(t);
  if (token) return RADIUS_TOKEN_PX[token[1]];
  if (t === "0") return 0;
  const px = /^(\d+\.?\d*|\.\d+)px$/.exec(t);
  return px ? Number(px[1]) : null;
}

/** The limit of the clamp form `min(var(--c-field-r, X), 16px)`, in px. */
export const CLAMP_LIMIT_PX = 16;

/** The spec 7.2 exclusions for a shadow fallback: forced-colour or focus-ring paint stays a literal. */
export function shadowExcluded(text) {
  return /currentcolor|\bcanvas(text)?\b|focus-ring|--focus/i.test(text);
}

/** A hairline ring layer: `inset 0 0 0 1px var(--hair…)`. */
export function isRingLayer(layer) {
  return /(^|\s)0(px)?\s+0(px)?\s+0(px)?\s+1px\s+var\(\s*--hair/i.test(layer);
}
