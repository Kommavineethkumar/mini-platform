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

/** The kit radius steps, as `var(--r-md)`. */
const KIT_RADIUS_VAR = /^var\(\s*--r-(2xs|xs|sm|md|lg|xl|2xl|3xl)\s*\)$/;

/**
 * The radius tokens a stylesheet declares itself, as a Set of custom property names (`--r-in`): a custom property whose value is a literal
 * length, a kit radius token, another such local token, or a `calc()` of those. `decls` is the `{ prop, value }` list of every declaration
 * in the stylesheet. An app that builds concentric radii (an inner radius, the panel's inner radius plus its padding) writes its radii
 * through such tokens; the token resolves to what it did before, so a hook may fall back to it.
 */
export function localRadiusTokens(decls) {
  const custom = decls.filter((d) => d.prop.startsWith("--") && !d.prop.startsWith("--c-"));
  const tokens = new Set();
  const usable = (value) => {
    const v = value.trim();
    if (isLiteralLength(v)) return true;
    const known = (name) => /^--r-(2xs|xs|sm|md|lg|xl|2xl|3xl)$/.test(name) || tokens.has(name);
    const replaced = v.replace(/var\(\s*(--[a-z0-9-]+)\s*\)/gi, (_m, name) => (known(name) ? "1px" : "\u0000"));
    if (replaced.includes("\u0000")) return false;
    if (replaced === "1px") return true;
    return /^calc\((?:[\d.\s+\-*/()]|px|rem|em)+\)$/.test(replaced);
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const d of custom) {
      if (!tokens.has(d.prop) && usable(d.value)) {
        tokens.add(d.prop);
        changed = true;
      }
    }
  }
  return tokens;
}

/**
 * What a radius hook's fallback may be: one literal length, one kit radius token (`var(--r-md)`), or one token the stylesheet declares
 * itself (`locals`, from localRadiusTokens). The size of a local token is not known to the checker (radiusPx gives null).
 */
export function isRadiusFallback(text, locals = EMPTY) {
  const t = text.trim();
  if (isLiteralLength(t) || KIT_RADIUS_VAR.test(t)) return true;
  const local = /^var\(\s*(--[a-z0-9-]+)\s*\)$/i.exec(t);
  return !!local && locals.has(local[1]);
}
const EMPTY = new Set();

/** The one pill fallback a chip may have: a chip that is a pill today reads its radius from the look and falls back to the pill. */
export function isChipPillFallback(text) {
  return /^var\(\s*--r-pill\s*\)$/.test(text.trim());
}

/** The size in px of a radius fallback that is `0`, a px length or a kit radius token; null for anything else (rem, em, a list). */
export function radiusPx(text) {
  const t = text.trim();
  const token = KIT_RADIUS_VAR.exec(t);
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

/**
 * Rule 6 (the pair table): variables of the slot table (spec section 2) that belong together on one control. A rule that reads the
 * `reads` variable leaves the control half-themed unless the control also reads each variable of `needs`: a look that gives rows a
 * radius, or cards an elevation, would otherwise restyle the fill of a control and leave its shape or edge behind. `control` is the
 * name used in the message. `chip-sh` is not here: rule 5 asks it of every rule, because a chip with no shadow at all is the fault.
 *
 * `strict` pairs fail the check. The others are only counted by `--report` (the "half" column): the app conversions have not reached
 * them yet (45 card radii and 16 card shadows are still literals), and un-hooked declarations are not a failure yet. When the
 * conversions are done, set `strict: true` on each pair and the check holds them.
 */
export const PAIRS = Object.freeze([
  { control: "row", reads: ["row-hov-c", "row-sel-c"], needs: ["row-r"], strict: true },
  { control: "card", reads: ["card-c"], needs: ["card-r", "card-sh"], strict: false },
  { control: "tile", reads: ["tile-c"], needs: ["tile-r", "tile-sh"], strict: false },
  { control: "group", reads: ["group-c"], needs: ["group-r", "group-sh"], strict: false },
  { control: "button", reads: ["btn-c"], needs: ["btn-r", "btn-sh"], strict: false },
  { control: "segmented control", reads: ["seg-c"], needs: ["seg-r"], strict: false },
  { control: "segmented thumb", reads: ["thumb-c"], needs: ["thumb-r", "thumb-sh"], strict: false },
  { control: "badge", reads: ["badge-c"], needs: ["badge-r"], strict: false },
  { control: "chip", reads: ["chip-c"], needs: ["chip-r"], strict: false },
]);

/**
 * A selector with the parts that name a state of the control rather than the control, so `.row`, `.row:hover` and
 * `.row[aria-selected="true"]` are one element. (`stemOf` in the checker has already taken off `.dark` and `[data-theme]`.)
 */
export function elementStem(selector) {
  return selector
    .replace(/:(hover|active|focus-visible|focus-within)\b/g, "")
    .replace(/\[(aria-selected|aria-current|aria-pressed|aria-checked|data-selected|data-current|data-active|data-state)(?:[~|^$*]?=[^\]]*)?\]/g, "")
    .replace(/\.(sel|selected|is-selected|active|is-active|current)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when two element stems name the same element: equal, or one is the other under extra ancestors (`.app .row` and `.row`). */
export function sameElement(a, b) {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short !== "" && long.endsWith(short) && /[\s>+~]/.test(long[long.length - short.length - 1] ?? "");
}
