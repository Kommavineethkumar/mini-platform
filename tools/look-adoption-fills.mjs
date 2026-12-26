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
  "tab-sel-c": "var(--sel)",
  "pop-c": "var(--pop)",
});

/**
 * Other kit fill tokens a slot may also fall back to, because the tab slot is read by tabs that draw their selected pill in several of the
 * kit's fills (`--sel` in the shell, `--fill2` in a sidebar's tab strip). The popover slot is read by floating panels that draw the kit's
 * overlay surfaces (`--pop`, `--sheet`, `--raised`, and the menu and glass materials). Rule 4 still proves the fallback is the fill the
 * rule has today.
 */
export const FILL_ALSO = Object.freeze({
  "tab-sel-c": ["var(--fill2)", "var(--fill)"],
  "row-hov-c": ["var(--sel)", "var(--fill2)"],
  "row-sel-c": ["var(--hover)"],
  "pop-c": ["var(--raised)", "var(--sheet)", "var(--menu-bg)", "var(--mat-thin)", "var(--mat-regular)"],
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
const customIndexCache = new WeakMap();
function customPropIndex(decls) {
  let byName = customIndexCache.get(decls);
  if (byName) return byName;
  byName = new Map();
  for (let i = 0; i < decls.length; i++) {
    const d = decls[i];
    if (d.prop.startsWith("--") && !d.prop.startsWith("--c-")) {
      let arr = byName.get(d.prop);
      if (!arr) { arr = []; byName.set(d.prop, arr); }
      arr.push(d.value.trim().replace(/\s+/g, " "));
    }
  }
  customIndexCache.set(decls, byName);
  return byName;
}

const localRadiusCache = new WeakMap();
export function localRadiusTokens(decls) {
  const cached = localRadiusCache.get(decls);
  if (cached) return cached;
  const byName = customPropIndex(decls);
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
  // A token counts only when EVERY declaration of the name is usable: `--r-in: var(--r-sm)` in one rule and `--r-in: var(--set-elsewhere)`
  // in another leaves a size nobody can state.
  for (let changed = true; changed; ) {
    changed = false;
    for (const [name, values] of byName) {
      if (!tokens.has(name) && values.every(usable)) {
        tokens.add(name);
        changed = true;
      }
    }
  }
  localRadiusCache.set(decls, tokens);
  return tokens;
}

/**
 * Whether a fill fallback written as a stylesheet-local alias, `var(--tb-pill)` where the stylesheet says `--tb-pill: var(--pill)`, is the
 * kit token `want` (`var(--pill)`) after all. The alias is followed through plain `var(--x)` values, and EVERY declaration of every name on
 * the way must end in `want`: an alias that is redeclared to anything else (in another rule, another stylesheet of the app, a theme block)
 * does not resolve, because the checker cannot say which declaration wins where. The name is never trusted, only the declarations.
 * `decls` is the `{ prop, value }` list of the stylesheet and of the other stylesheets of the same app.
 */
const VAR_REF_RE = /^var\(\s*(--[a-z0-9-]+)\s*\)$/i;
export function aliasResolvesTo(text, want, decls) {
  const name = VAR_REF_RE.exec(text.trim())?.[1];
  if (!name) return false;
  const byName = customPropIndex(decls);
  if (!byName.has(name)) return false;
  const target = want.trim();
  const resolves = (value, seen) => {
    if (value === target) return true;
    const nextName = VAR_REF_RE.exec(value)?.[1];
    if (!nextName || seen.has(nextName) || !byName.has(nextName)) return false;
    const next = new Set(seen).add(nextName);
    return byName.get(nextName).every((v) => resolves(v, next));
  };
  return resolves(text.trim(), new Set());
}

/**
 * Every declaration (`--name: value`, in source order, names sorted) of the alias `text` and of each name it passes through, over `decls`.
 * Rule 4 compares this list over the merge-base stylesheets with the one over the current ones: an alias is a fallback only if it
 * meant the same thing before, so re-pointing `--tb-pill` cannot change a no-look colour behind an unchanged `var(--tb-pill)`.
 */
export function aliasDeclarations(text, decls) {
  const byName = customPropIndex(decls);
  const out = new Set();
  const walk = (name) => {
    if (out.has(name)) return;
    out.add(name);
    for (const v of byName.get(name) ?? []) {
      const next = VAR_REF_RE.exec(v)?.[1];
      if (next) walk(next);
    }
  };
  const first = VAR_REF_RE.exec(text.trim())?.[1];
  if (first) walk(first);
  return [...out].sort().map((n) => `${n}: ${(byName.get(n) ?? ["(undeclared)"]).join(" | ")}`);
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

/**
 * A radius list: two to four corners, each a literal length or a kit radius token (`8px 8px 10px 10px`, `0 14px`, `var(--r-md) var(--r-md)
 * var(--r-lg) var(--r-lg)`), or the slash form of two such lists (`A B C D / E F G H`, one to four corners either side). Nothing else is in
 * it: no other var(), no percentage, no hook. A hooked radius may fall back to one when the fallback is the declaration's own value text
 * for text (rule 4 proves that), so a card with unequal corners can read the card radius. A hook inside the list is a mixed form and stays
 * refused.
 */
const radiusCorner = (part) => isLiteralLength(part) || KIT_RADIUS_VAR.test(part);
export function isRadiusList(text) {
  const halves = text.trim().split(/\s+\/\s+/);
  if (halves.length > 2) return false;
  const lists = halves.map((half) => half.split(/\s+/));
  if (!lists.every((parts) => parts.length <= 4 && parts.every(radiusCorner))) return false;
  return halves.length === 2 || lists[0].length >= 2;
}

/** A radius list whose every corner is `0`: nothing for a look to round. */
export function isFlatRadiusList(text) {
  return isRadiusList(text) && text.trim().split(/\s+/).every((part) => part === "/" || Number.parseFloat(part) === 0);
}

/** The one pill fallback a chip may have: a chip that is a pill today reads its radius from the look and falls back to the pill. */
export function isChipPillFallback(text) {
  return /^var\(\s*--r-pill\s*\)$/.test(text.trim());
}

/**
 * The fallback of a radius hook on a control that is a pill (or a circle) today. The size of the look's value is the look's business: the
 * fallback only has to be the old token, which rule 4 proves. `--r-pill` is allowed for the slots whose controls are pills in the apps
 * (chip, badge, button, segmented control and its thumb); `--r-round` (a circle) only for a badge, the numbered or dotted status marker.
 * A card, tile, row, group or field that falls back to a pill is still refused: those are not pill shapes, so it is more likely a wrong
 * slot (rule 6 says so when such a control reads one of their fills).
 */
const PILL_SLOTS = Object.freeze({ "chip-r": ["--r-pill"], "badge-r": ["--r-pill", "--r-round"], "btn-r": ["--r-pill"], "seg-r": ["--r-pill"], "thumb-r": ["--r-pill"] });
export function isPillFallback(name, text) {
  const m = /^var\(\s*(--r-pill|--r-round)\s*\)$/.exec(text.trim());
  return !!m && (PILL_SLOTS[name] ?? []).includes(m[1]);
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

/**
 * The slots that may be written in the clamp form `min(var(--c-NAME, X), LIMIT)`, and the one limit each has, in px. The field clamp keeps a
 * textarea from becoming a stadium. The card clamp (10px) is for a card that scrolls (`overflow: auto` with a `max-height` and little
 * padding): at the card radius of a look (16px under a look with large cards) its first and last scrolled lines would run into the rounded corners.
 * The popover clamp (12px) is for a floating panel under about 32px on its smaller side (a one-row menu, a small hover card), where the popover
 * radius of a look (16px) would exceed half the side and turn it into a stadium, or run into the rows inside.
 */
export const CLAMP_LIMITS = Object.freeze({ "field-r": CLAMP_LIMIT_PX, "card-r": 10, "pop-r": 12 });

/** The spec 7.2 exclusions for a shadow fallback: forced-colour or focus-ring paint stays a literal. */
export function shadowExcluded(text) {
  return /currentcolor|\bcanvas(text)?\b|focus-ring|--focus/i.test(text);
}

/** A hairline ring layer: `inset 0 0 0 1px var(--hair…)`. */
export function isRingLayer(layer) {
  return /(^|\s)0(px)?\s+0(px)?\s+0(px)?\s+1px\s+var\(\s*--hair/i.test(layer);
}

/**
 * An accent rail or ring: one inset layer with no blur, `inset 2px 0 0 var(--agent-line)` or `inset 0 0 0 1px var(--agent-line)`. A
 * hook on the shadow of a card may keep such a layer after it, because a rail is not an elevation: the look replaces the elevation
 * and must not take the rail with it. The colour must be a var() that is not a look variable (`--c-*`) and not a focus ring.
 */
export function isRailLayer(layer) {
  const len = "-?(?:\\d+\\.?\\d*|\\.\\d+)(?:px)?";
  return new RegExp(`^inset\\s+${len}\\s+${len}\\s+0(?:px)?\\s+(?:${len}\\s+)?var\\(\\s*--(?!c-)[a-z0-9-]+\\s*\\)$`, "i").test(layer.trim()) && !shadowExcluded(layer);
}

/**
 * Rule 6 (the pair table): variables of the slot table (spec section 2) that belong together on one control. A rule that reads the
 * `reads` variable leaves the control half-themed unless the control also reads each variable of `needs`: a look that gives rows a
 * radius, or cards an elevation, would otherwise restyle the fill of a control and leave its shape or edge behind. `control` is the
 * name used in the message. `chip-sh` is not here: rule 5 asks it of every rule, because a chip with no shadow at all is the fault.
 *
 * Every pair is `strict`: a stylesheet that reads one of these fills without the radius and shadow that go with it fails the check, and
 * `--report` shows 0 in its "half" column (it counts only pairs that are not strict). A pair set to `strict: false` is only counted there,
 * which is the way to bring in a new pair while its conversions are under way.
 */
export const PAIRS = Object.freeze([
  { control: "row", reads: ["row-hov-c", "row-sel-c"], needs: ["row-r"], strict: true },
  { control: "card", reads: ["card-c"], needs: ["card-r", "card-sh"], strict: true },
  { control: "tile", reads: ["tile-c"], needs: ["tile-r", "tile-sh"], strict: true },
  { control: "group", reads: ["group-c"], needs: ["group-r", "group-sh"], strict: true },
  { control: "button", reads: ["btn-c"], needs: ["btn-r", "btn-sh"], strict: true },
  { control: "segmented control", reads: ["seg-c"], needs: ["seg-r"], strict: true },
  { control: "segmented thumb", reads: ["thumb-c"], needs: ["thumb-r", "thumb-sh"], strict: true },
  { control: "badge", reads: ["badge-c"], needs: ["badge-r"], strict: true },
  { control: "chip", reads: ["chip-c"], needs: ["chip-r"], strict: true },
  // A popover that reads the look's elevation must read its radius: the ring and drop shadow follow the corners. A popover that reads only the radius
  // (or the fill) need not read the elevation: a compound shadow list (`var(--mat-rim), var(--pop-shadow)`) stays literal.
  { control: "popover", reads: ["pop-sh"], needs: ["pop-r"], strict: true },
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
