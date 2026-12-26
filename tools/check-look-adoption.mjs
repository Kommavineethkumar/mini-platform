// The adoption checker (docs/superpowers/plans/2026-12-11-theme-format-2.md, phase A0).
//
//   node tools/check-look-adoption.mjs [--structure] [--report] [file.css ...]
//
// An app stylesheet adopts the look by reading some values as `var(--c-NAME, fallback)`. With no file arguments this checks every tracked
// `apps/*` stylesheet and every shell stylesheet (ui/shell/src/**/*.css outside themes/ and frame/frames/, isShellStylesheet). Exit 1 on
// any failure.
//
// THE SHELL PROFILE. The shell is not an app: it draws fills from its own palette (`--sb-sel`, `--raised`...) on top of the kit's, so for a shell
// stylesheet the fallback of a hooked fill is the declaration's own old value, whatever token or literal that is, and the kit slot's token
// (FILL_FALLBACKS) is not required. Everything else holds as for an app: rule 4 is exactly as strict, every `--c-*` is a slot the SDK emits and
// has a fallback, every pair of PAIRS is strict (a list radius counts as a radius the control must hook), and the radius size rules apply. The
// other stylesheets of the shell play the part of an app's sibling stylesheets (a token one declares is read by the others). `--report` gives
// the shell its own section and totals row.
//
//   (no flag)    everything below. Needs git history: it reads each file at `git merge-base HEAD origin/main` (or LOOK_ADOPTION_BASE).
//   --structure  everything below except the zero-change rule. Needs no git history, so it runs on a shallow clone: this is what the gate
//                (`check-look-adoption`) and CI run, and `pnpm check:look-adoption:structure` is the same command.
//   --report     after the checks, print per stylesheet how many radius, shadow and fill declarations are still not hooked (never a failure).
//
// THE ACCEPTED FORMS (spec 7.1 and 7.2). A hook is written `var(--c-NAME, FALLBACK)`, with the whole value of one declaration replaced
// by it (never a part of a list), and nothing else in the declaration changes. NAME is the `variable` column of LOOK_SLOTS in
// sdk/js/src/themeLook.ts, and its suffix names the property it may be read by:
//
//   -r   border-radius (also the longhands such as border-top-left-radius). FALLBACK is either one literal length (`7px`, `0.5rem`, a
//        bare `0`), one kit radius token `var(--r-2xs)` .. `var(--r-3xl)` (`--r-2xs --r-xs --r-sm --r-md --r-lg --r-xl --r-2xl
//        --r-3xl`), or one radius token declared from those in the same APP (`var(--r-in)` where `--r-in: var(--r-sm)`, in this
//        stylesheet or another stylesheet of `apps/<app>/`, or a `calc()` of kit and local tokens; localRadiusTokens in
//        tools/look-adoption-fills.mjs). Every declaration of a local token must be of that kind. The exception to the next rule: a pill
//        today may fall back to `var(--r-pill)` on a chip, badge, button, segmented control or its thumb, and a badge to `var(--r-round)`
//        (PILL_SLOTS, isPillFallback). Or a list of two to four literal lengths (`8px 8px 10px 10px`) that is text-identical to the base
//        value (rule 4): a var() inside the list is a mixed form and fails. Not a percentage, and not a pill or a circle on any other slot (dots,
//        avatars and swatches stay literal). A local token whose value is not made of those (a variable set elsewhere) does not count,
//        and its size is unknown, so it cannot be clamped. The one wrapper allowed is the CLAMP FORM below.
//   -sh  box-shadow. FALLBACK is the shadow the rule has today, whole. Not `currentcolor`, `canvas`, `canvastext` or a focus ring (they are
//        forced-colour or focus paint), and not a hairline ring (`inset 0 0 0 1px var(--hair)`) mixed with a second layer; a ring on its
//        own is fine. The hook may be followed by accent rail layers that stay literal (`box-shadow: var(--c-card-sh, var(--card-shadow)),
//        inset 2px 0 0 var(--agent-line)`): each must be one inset layer with no blur and a plain var() colour (isRailLayer), and rule 4
//        still proves the reduced list is the base's. A hook on a rule that has no box-shadow today may add `box-shadow: var(--c-NAME-sh, none)`, and only with `none`.
//   -c   background or background-color. FALLBACK is the kit token in FILL_FALLBACKS (tools/look-adoption-fills.mjs), the "Today" column of
//        spec 2.1: `--c-chip-c` falls back to `var(--fill2)`, `--c-row-sel-c` to `var(--sel)`, and so on, OR an alias of it the app
//        declares (`var(--tb-pill)` where `--tb-pill: var(--pill)`): every declaration of the alias in the app must end in that token
//        (aliasResolvesTo), and rule 4 also requires the alias to have the same declarations as at the merge-base (aliasDeclarations),
//        so re-pointing an alias cannot change a no-look colour. The -c names that are ink (`chip-glyph-c`, `row-sel-ink-c`) are not
//        read by an app. `--c-pop-c` (a floating panel's fill: menu, popover, dropdown, picker panel, hover card) falls back to `var(--pop)`, or to
//        another of FILL_ALSO["pop-c"] (`--raised`, `--sheet`, `--menu-bg`, `--mat-thin`, `--mat-regular`): rule 4 proves it is the fill the panel has.
//   -wt  font-weight.
//
//   CLAMP FORM. A box that can grow (a textarea, or a rule that sets `min-height` and no `height`) must not take a pill radius, so its field
//   radius is written `min(var(--c-field-r, 7px), 16px)`: exactly `--c-field-r`, exactly the limit `16px`, a fallback that is one literal
//   px length or kit radius token no larger than 16px (so the `min` is the fallback and the default look does not move). On such a rule
//   the plain form `var(--c-field-r, 7px)` fails. Anywhere else the clamp form is allowed but not required.
//   The other two clamps are `min(var(--c-card-r, X), 10px)` on a scrolling card and `min(var(--c-pop-r, X), 12px)` on a popover that is small on its
//   smaller side (a one-row menu): at the popover radius of a look the corners would pass half that side or run into the rows inside.
//
// THE RULES. Each failure names the stylesheet, the rule and the declaration.
//   1. Slots: every `--c-*` is a slot the SDK can emit, read by a property its suffix allows. A stylesheet never declares `--c-*` (only the
//      shell does), and never writes `var(--c-x)` without a fallback.
//   2. Exclusions (spec 7.2): no hook in a `:focus` rule, inside `@keyframes`, or inside a forced-colors block. (One
//      exception: a gated additive rule, see gatedElements, which is the kit's own `@media not (forced-colors...)` form and may read the hook its
//      element's own rule reads, with the same fallback.)
//   3. Twins: the rules that share a stem (the same selector without `:hover`, `.dark` and `[data-theme]`) are hooked together, property by
//      property, or none of them is. Two exemptions, neither for a `.dark` or `[data-theme]` form (it would hide the hooked fill in that
//      theme). A rest `background` that is only a reset (`transparent`, `none` or `inherit`) has no slot to hook. And when the hooked
//      twins are only state fills of a slot with no rest fill (STATE_ONLY_FILL: `--c-row-hov-c`, `--c-row-sel-c`), the literal rest fill
//      is not an un-hooked twin of them, whatever it paints: a row can keep its `--fill` and hook its hover and selected fills.
//   4. Zero change (not in --structure): for every hooked declaration, the declaration with the hook replaced by its fallback is a
//      declaration the merge-base version has under the same selector (and at-rule) and the same property, with the same value. Nothing
//      else in the file is compared, so unrelated edits are not failures, and nothing is pinned to a commit. A new file has no merge-base
//      version, so any hook in it fails. A rule split out of a shared rule is matched selector by selector: it passes when each selector it
//      names has that value for that property in some rule of the merge-base. On a push to main the merge-base is HEAD and this proves
//      nothing; it is for pull requests.
//   5. Chip edge: a rule that hooks `--c-chip-c` also writes a `box-shadow`: `var(--c-chip-sh, none)` on the chip (`none` is allowed as
//      the fallback because the rule had no shadow), or its own shadow, or `box-shadow: none` on a toned or pressed variant, which the
//      kit leaves flat. Without it a look that gives chips an edge instead of a fill (a white chip on a white card) leaves the chip with neither.
//   6. Pairs: a rule that reads one variable of a pair of PAIRS (tools/look-adoption-fills.mjs, from the slot table of spec section 2)
//      is on a control that reads the rest, in this rule or another rule for the same element (same selector without `:hover`,
//      `.dark`, `[data-theme]`, `[aria-selected]`, `[data-selected]`, `[data-current]`, `.sel`, `.selected`, `.active`, under any
//      ancestors). Every pair is STRICT: `--c-row-hov-c` and `--c-row-sel-c` need `--c-row-r`; `--c-card-c` needs `--c-card-r` and
//      `--c-card-sh`, and the same for tile, group, button, segmented control, thumb, badge and chip (radius). `--report` shows 0 in its
//      "half" column, which counts only pairs that are not strict. A missing variable only counts while the element still has a radius
//      (not `0`, not a percentage; a pill or circle IS a radius, and on a slot that is not in PILL_SLOTS the failure says to use the
//      slot that is a pill) or a box-shadow the hook could take. So `.row { border-radius: var(--r-sm) }` with `.row[aria-selected] { background: var(--c-row-sel-c,
//      var(--sel)) }` fails until the base is `border-radius: var(--c-row-r, var(--r-sm))`. The failure names the rule and the variable.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  aliasDeclarations,
  aliasResolvesTo,
  CLAMP_LIMIT_PX,
  CLAMP_LIMITS,
  elementStem,
  FILL_ALSO,
  FILL_FALLBACKS,
  isPillFallback,
  isFlatRadiusList,
  isRadiusFallback,
  isRadiusList,
  localRadiusTokens,
  isRailLayer,
  isRingLayer,
  PAIRS,
  propertyFits,
  radiusPx,
  sameElement,
  shadowExcluded,
  suffixOf,
} from "./look-adoption-fills.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, "..");

/** The `variable` column of LOOK_SLOTS, read by regular expression: this tool has no TypeScript loader. */
export function readSlots(root = REPO) {
  const text = fs.readFileSync(path.join(root, "sdk/js/src/themeLook.ts"), "utf8");
  const from = text.indexOf("LOOK_SLOTS");
  const names = new Set();
  for (const m of text.slice(Math.max(from, 0)).matchAll(/variable:\s*"([a-z0-9-]+)"/g)) names.add(m[1]);
  return names;
}

// ---------------------------------------------------------------- reading CSS

/** Comments out, each replaced by one space. Strings are left alone. */
export function stripComments(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'") {
      const end = endOfString(text, i);
      out += text.slice(i, end + 1);
      i = end;
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 1;
      out += " ";
    } else out += c;
  }
  return out;
}

function endOfString(text, start) {
  const quote = text[start];
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === quote) return i;
  }
  return text.length - 1;
}

const collapse = (s) => s.replace(/\s+/g, " ").trim();

/**
 * Parses CSS into blocks in document order: `{ kind, selector, atStack, ancestors, decls }`. `atStack` holds the enclosing at-rule
 * preludes (`@media (forced-colors: active)`), `ancestors` the enclosing rule selectors (nesting). A statement such as `@import` is a
 * block of kind "stmt". Declarations are `{ prop, value }` with whitespace collapsed.
 */
export function parseCss(source) {
  const text = stripComments(source);
  const nodes = [];
  const stack = [];
  let buf = "";
  let paren = 0;
  const addItem = (raw) => {
    const item = collapse(raw);
    if (!item) return;
    const top = stack[stack.length - 1];
    const colon = item.indexOf(":");
    if (!top || colon < 0) {
      nodes.push({ kind: "stmt", selector: item, atStack: [], ancestors: [], decls: [] });
      return;
    }
    const prop = item.slice(0, colon).trim();
    top.node.decls.push({ prop: prop.startsWith("--") ? prop : prop.toLowerCase(), value: collapse(item.slice(colon + 1)) });
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'") {
      const end = endOfString(text, i);
      buf += text.slice(i, end + 1);
      i = end;
    } else if (c === "(") {
      paren++;
      buf += c;
    } else if (c === ")") {
      paren = Math.max(0, paren - 1);
      buf += c;
    } else if (paren === 0 && c === "{") {
      const header = collapse(buf);
      buf = "";
      const isAt = header.startsWith("@");
      const node = {
        kind: isAt ? "at" : "rule",
        selector: header,
        atStack: stack.filter((s) => s.node.kind === "at").map((s) => s.node.selector),
        ancestors: stack.filter((s) => s.node.kind === "rule").map((s) => s.node.selector),
        decls: [],
      };
      nodes.push(node);
      stack.push({ node });
    } else if (paren === 0 && c === ";") {
      addItem(buf);
      buf = "";
    } else if (paren === 0 && c === "}") {
      addItem(buf);
      buf = "";
      stack.pop();
    } else buf += c;
  }
  addItem(buf);
  return nodes;
}

/**
 * Replaces each `var(--c-NAME, FALLBACK)` in one value by FALLBACK (balanced parentheses, hooks inside fallbacks too).
 * Returns the reduced text, the hooks found (`{ name, fallback }`, fallback already reduced) and the problems with the form.
 */
export function reduceValue(value) {
  const hooks = [];
  const problems = [];
  const walk = (s) => {
    let out = "";
    let i = 0;
    while (i < s.length) {
      const at = s.indexOf("var(", i);
      if (at < 0 || (at > 0 && /[A-Za-z0-9_-]/.test(s[at - 1]))) {
        const stop = at < 0 ? s.length : at + 4;
        out += s.slice(i, stop);
        i = stop;
        continue;
      }
      out += s.slice(i, at);
      const head = /^var\(\s*--c-([A-Za-z0-9_-]+)\s*([,)])/.exec(s.slice(at));
      if (!head) {
        out += "var(";
        i = at + 4;
        continue;
      }
      if (head[2] === ")") {
        problems.push(`--c-${head[1]} has no fallback: write var(--c-${head[1]}, <the literal it replaces>)`);
        out += head[0];
        i = at + head[0].length;
        continue;
      }
      const open = at + head[0].length;
      let depth = 1;
      let j = open;
      for (; j < s.length && depth > 0; j++) {
        if (s[j] === '"' || s[j] === "'") j = endOfString(s, j);
        else if (s[j] === "(") depth++;
        else if (s[j] === ")") depth--;
      }
      const fallback = walk(s.slice(open, depth === 0 ? j - 1 : j).trim());
      hooks.push({ name: head[1], fallback });
      out += fallback;
      i = j;
    }
    return out;
  };
  const text = walk(value);
  if (/--c-/.test(text) && !problems.length) problems.push("mentions a --c- name outside var(--c-NAME, fallback)");
  return { text, hooks, problems };
}

// ---------------------------------------------------------------- the checks

const UNSET_GATE = /^color-mix\(\s*in srgb,\s*var\(--c-[A-Za-z0-9_-]+\)\s+0%,\s*var\(--[A-Za-z0-9_-]+\)\s*\)$/;

const show = (n) => (n.atStack.length ? `${n.atStack.join(" ")} { ${n.selector} }` : n.selector);

/**
 * One declaration value with its hooks replaced by their fallbacks: `{ clamp, r, text }`. `r` is the `reduceValue` result and `text` the
 * reduced value to compare. The clamp form `min(var(--c-field-r, 7px), 16px)` reduces to its fallback `7px` (the `min` is that value
 * whenever the fallback is at most the limit, which the hook check enforces); `clamp` is null for every other value.
 */
function reducedForm(value) {
  const clamp = parseClamp(value);
  if (clamp) {
    const r = reduceValue(clamp.inner);
    if (r.hooks.length) return { clamp, r, text: clamp.important ? `${r.text} !important` : r.text };
  }
  const r = reduceValue(value);
  return { clamp: null, r, text: r.text };
}

/** The last compound selector of a selector: `.a > .b:hover` -> `.b:hover`. */
const lastCompound = (selector) => collapse(selector).split(/\s*[>+~]\s*|\s+/).pop();
const keyOf = (node, prop) => `${node.atStack.join("\n")}\n${node.selector}\n${prop}`;
/** The same key for one selector of a comma list: a rule split out of a shared rule is proved against each part of the merge-base's rule. */
const partKeyOf = (node, part, prop) => `part\n${node.atStack.join("\n")}\n${collapse(part)}\n${prop}`;

/** The merge-base file as `selector + at-rules + property` -> the set of values it gives that property there, hooks reduced. */
function indexBase(base) {
  const index = new Map();
  for (const node of parseCss(base)) {
    for (const decl of node.decls) {
      const text = reducedForm(decl.value).text;
      const keys = [keyOf(node, decl.prop), ...(node.kind === "rule" ? topLevel(node.selector).map((part) => partKeyOf(node, part, decl.prop)) : [])];
      for (const key of keys) {
        if (!index.has(key)) index.set(key, new Set());
        index.get(key).add(text);
      }
    }
  }
  return index;
}

/**
 * Rule 4, the zero-change proof, for one hooked declaration whose reduced value is `text`: the merge-base version must have the same
 * selector and property with that value. The one thing it may lack is a `box-shadow` that the hook adds with the fallback `none`.
 * Returns the failure as text, or null.
 */
function zeroChange(baseValues, node, prop, text, isShadowHook, kitValues = null) {
  const values = baseValues.get(keyOf(node, prop));
  if (values?.has(text)) return null;
  // A gated additive rule (see gatedElements) has no merge-base counterpart by construction and applies only under a look. The hook it
  // reads must be one the element's own rule (the same selector without the gate and the state) already has at the merge-base, with this
  // fallback: a selected tab keeps its selected fill on hover. A different fallback, or a property the element never had, still fails.
  const elements = gatedElements(node);
  if (elements?.length && elements.every((el) => baseValues.get(`part\n\n${el}\n${prop}`)?.has(text))) return null;
  // A gated additive hover rule that puts back what the kit's own hover rule draws for the element: the kit's `.row:hover` reads
  // `var(--c-row-hov-c, var(--hover))`, an app rule of equal specificity (`.ag-list .row { background: transparent }`) hides it, and the gated
  // rule restates it with the kit's own text. Only `:hover` (and `:not(:disabled)`) selectors, and only a value the kit's rule for that last
  // compound has; it applies under a look only, so nothing changes without one.
  if (elements?.length && kitValues && topLevel(node.selector).map(collapse).every((part) => {
    const el = part.slice(ADDITIVE_MARK.exec(part)[0].length).replace(/(?::not\(:disabled\))+$/, "");
    return /:hover$/.test(el) && kitValues.get(`\n${lastCompound(el)}\n${prop}`)?.has(text);
  })) return null;
  // A rule with no counterpart at the merge-base that restates what the kit draws for the element it names (`.lead-tile > .mini-tile`
  // restating the kit's `.mini-tile`) changes nothing with no look: its fallback is the kit's own declaration, at the merge-base.
  if (!values && kitValues && node.kind === "rule" && node.atStack.length === 0 && topLevel(node.selector).every((part) => kitValues.get(`\n${lastCompound(part)}\n${prop}`)?.has(text))) return null;
  // A rule split out of a shared one (`.a, .b { r: 7px }` became `.a { r: hook } .b, .c { r: hook }`) has the merge-base's value for every
  // selector it names, each in some rule of the base, even though no base rule has this exact selector list.
  if (node.kind === "rule" && topLevel(node.selector).every((part) => baseValues.get(partKeyOf(node, part, prop))?.has(text))) return null;
  if (!values) {
    if (prop === "box-shadow" && isShadowHook && stripImportant(text) === "none") return null;
    return `declaration "${prop}: ${text}" is not in the merge-base version of this rule (a hook only replaces a value that was already there; the one new declaration allowed is box-shadow with the fallback none)`;
  }
  return `declaration "${prop}: ${text}" where the merge-base version has ${[...values].map((v) => `"${prop}: ${v}"`).join(" or ")}`;
}

/**
 * Every custom-property declaration of this stylesheet and of the other stylesheets of the same app (`siblings`, their texts).
 * Only what a `--*` name is declared as matters here, so non-custom declarations are skipped once per stylesheet.
 */
const customDeclsByText = new Map();
function customDeclsOfText(text) {
  let out = customDeclsByText.get(text);
  if (out) return out;
  out = [];
  for (const n of parseMemo(text)) {
    for (const d of n.decls) if (d.prop.startsWith("--") && !d.prop.startsWith("--c-")) out.push(d);
  }
  customDeclsByText.set(text, out);
  return out;
}
function appDecls(parsed, siblings) {
  const out = [];
  for (const n of parsed) {
    for (const d of n.decls) if (d.prop.startsWith("--") && !d.prop.startsWith("--c-")) out.push(d);
  }
  for (const text of siblings) {
    const sub = customDeclsOfText(text);
    for (let i = 0; i < sub.length; i++) out.push(sub[i]);
  }
  return out;
}

/** parseCss of a sibling stylesheet, remembered: the shell's 110 stylesheets are each the sibling of the other 109. */
const parsedSiblings = new Map();
function parseMemo(text) {
  if (!parsedSiblings.has(text)) parsedSiblings.set(text, parseCss(text));
  return parsedSiblings.get(text);
}

const FOCUS = /:focus/;
const KEYFRAMES = /^@(-[a-z]+-)?keyframes\b/i;
const FORCED = /forced-colors/i;
/** The one at-rule the kit gates its additive rules with: it applies in neither forced colours nor more contrast. */
const ADDITIVE_MEDIA = "@media not ((forced-colors: active) or (prefers-contrast: more))";
/** The mark gate that opens each selector of an additive rule (`:where(...)` or not): a look is active and contrast is not "more". */
const ADDITIVE_MARK = /^(?::where\(:root\[data-look(?:~="[a-z0-9-]+")?\]:not\(\[data-contrast="more"\]\)\)|:root\[data-look(?:~="[a-z0-9-]+")?\]:not\(\[data-contrast="more"\]\))\s+/;
/**
 * A gated additive rule (kit style, spec 2.1): the only at-rule is `ADDITIVE_MEDIA`, no nesting, and every selector of the list opens with
 * the mark gate. Returns the element each selector names, the gate and the trailing state pseudo-classes (`:hover`, `:active`,
 * `:not(:disabled)`) stripped (`... .sections button[aria-current]:hover:not(:disabled)` -> `.sections button[aria-current]`); null for any
 * other rule. Such a rule never applies without a look, so it may read a hook the same element's own rule already reads.
 */
function gatedElements(node) {
  if (node.kind !== "rule" || node.ancestors.length || node.atStack.length !== 1 || collapse(node.atStack[0]) !== ADDITIVE_MEDIA) return null;
  const elements = [];
  for (const part of topLevel(node.selector).map(collapse)) {
    const gate = ADDITIVE_MARK.exec(part);
    if (!gate) return null;
    elements.push(part.slice(gate[0].length).replace(/(?::hover|:active|:not\(:disabled\))+$/, ""));
  }
  return elements;
}
/** The fill variables of a slot that has no rest fill: only a hover or a selected fill (`row-hov-c`, `row-sel-c`). */
const STATE_ONLY_FILL = /^row-(hov|sel)-c$/;

/** Splits on commas that are not inside parentheses. */
function topLevel(text) {
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") depth--;
    else if (text[i] === "," && depth === 0) {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(text.slice(from));
  return parts.map((p) => p.trim()).filter(Boolean);
}

/**
 * A fill that is only a reset: `background: transparent` (or `none`, `inherit`) on a control. No fill token can stand in for it, so it has no
 * slot to hook, and the twin rule does not count it as an un-hooked twin of a hooked `:hover` or selected fill.
 */
function isFillReset(decl) {
  return /^background(?:-color)?$/.test(decl.prop) && /^(?:transparent|none|inherit)(?:\s*!important)?$/i.test(decl.value.trim());
}

/** True for a `.dark` or `[data-theme]` form: a reset there would hide the hooked fill of the base rule in that theme, so it stays a twin. */
function themeVariant(selector) {
  return stemOf(selector) !== collapse(selector.replace(/:hover\b/g, ""));
}

/** The selector without its `:hover`, `.dark` and `[data-theme]` parts: rules with the same stem are twins. */
function stemOf(selector) {
  return collapse(
    selector
      .replace(/:hover\b/g, "")
      .replace(/(^|[\s>+~])(html|body|:root)?\.dark\b/g, "$1")
      .replace(/(^|[\s>+~])(html|body|:root)?\[data-theme[^\]]*\]/g, "$1")
      .replace(/(^|[\s>+~])\.dark\b/g, "$1")
      .replace(/\.dark\b/g, "")
      .replace(/\[data-theme[^\]]*\]/g, ""),
  );
}

const stripImportant = (v) => v.replace(/\s*!important\s*$/i, "");

/**
 * The clamp form `min(var(--c-NAME, X), 16px)`, written with the one limit `CLAMP_LIMIT_PX`: `{ inner, important }` where `inner` is
 * the `var(...)` call, or null when the value is not of that shape. It does not look inside the call.
 */
export function parseClamp(value) {
  const m = /^min\(\s*(var\(.*\))\s*,\s*(\d+\.?\d*|\.\d+)px\s*\)(\s*!important)?$/i.exec(value);
  if (!m) return null;
  let depth = 0;
  for (let i = 0; i < m[1].length; i++) {
    if (m[1][i] === "(") depth++;
    else if (m[1][i] === ")" && --depth === 0 && i < m[1].length - 1) return null;
  }
  return { inner: m[1], limit: Number(m[2]), important: Boolean(m[3]) };
}

/** A box that can grow taller than one line: a textarea, or a rule with a `min-height` and no `height`. */
function growable(node) {
  if (topLevel(node.selector).some((part) => /\btextarea\b/i.test(part))) return true;
  const has = (p) => node.decls.some((d) => d.prop === p);
  return has("min-height") && !has("height") && !has("block-size");
}

/**
 * `box-shadow: var(--c-card-sh, <today's elevation>), inset 2px 0 0 var(--agent-line)`: the hook replaces the elevation layers and the
 * accent rail or ring layers after them stay, so a look that restyles the card keeps its rail. Only box-shadow, only the -sh slots, and
 * only layers that isRailLayer accepts; rule 4 still proves that the reduced list is the merge-base's text.
 */
function keepsRails(prop, hook, bare) {
  if (prop !== "box-shadow" || !hook.name.endsWith("-sh") || !bare.startsWith(hook.fallback)) return false;
  if (!bare.slice(hook.fallback.length).trimStart().startsWith(",")) return false;
  const layers = topLevel(bare.slice(hook.fallback.length).trimStart().slice(1));
  return layers.length > 0 && layers.every(isRailLayer);
}

function checkHook({ hook, node, decl, whole, clamp, slots, locals, customDecls, profile = "app" }) {
  const out = [];
  const name = hook.name;
  if (!slots.has(name)) return [`--c-${name} is not a slot of LOOK_SLOTS (sdk/js/src/themeLook.ts)`];
  const suffix = suffixOf(name);
  if (!suffix || !propertyFits(name, decl.prop)) {
    return [`--c-${name} may not be read by "${decl.prop}": its suffix "${suffix ?? "(none)"}" belongs to ${{ r: "border-radius", sh: "box-shadow", c: "background", wt: "font-weight" }[suffix] ?? "no property"}`];
  }
  if (!whole) {
    out.push(`--c-${name} replaces only part of the value of "${decl.prop}": a hook replaces the whole value, never a part of a list${suffix === "r" ? " (the one wrapper allowed is min(var(--c-field-r, <length up to 16px>), 16px))" : ""}`);
  }
  if (clamp) {
    const px = radiusPx(hook.fallback);
    const limit = CLAMP_LIMITS[name];
    if (limit === undefined || clamp.limit !== limit || px === null || px > limit) {
      out.push(`--c-${name} in a clamp: the clamp form is exactly min(var(--c-field-r, <px length or kit radius token up to ${CLAMP_LIMIT_PX}px>), ${CLAMP_LIMIT_PX}px), or min(var(--c-card-r, <up to ${CLAMP_LIMITS["card-r"]}px>), ${CLAMP_LIMITS["card-r"]}px) on a scrolling card, or min(var(--c-pop-r, <up to ${CLAMP_LIMITS["pop-r"]}px>), ${CLAMP_LIMITS["pop-r"]}px) on a popover under about 32px on its smaller side`);
    }
  } else if (name === "field-r" && growable(node)) {
    out.push(`--c-field-r on a box that can grow (a textarea, or a rule with min-height and no height) must be clamped: min(var(--c-field-r, ${hook.fallback}), ${CLAMP_LIMIT_PX}px)`);
  }
  if (node.selector.split(",").some((s) => FOCUS.test(s)) || node.ancestors.some((s) => FOCUS.test(s))) {
    out.push(`--c-${name} is inside a focus rule: the focus ring is excluded (spec 7.2)`);
  }
  if (node.atStack.some((a) => KEYFRAMES.test(a))) out.push(`--c-${name} is inside @keyframes: animated values are excluded (spec 7.2)`);
  if (node.atStack.some((a) => FORCED.test(a)) && !gatedElements(node)) out.push(`--c-${name} is inside a forced-colors block: forced-colour paint is excluded (spec 7.2)`);
  if (suffix === "r" && !isRadiusFallback(hook.fallback, locals) && !isPillFallback(name, hook.fallback) && !(isRadiusList(hook.fallback) && !clamp)) {
    out.push(`--c-${name} fallback "${hook.fallback}" is not one literal length, one kit radius token (--r-2xs to --r-3xl), one radius token this stylesheet declares or a list of two to four literal lengths: a radius hook replaces the whole radius, and a list holds only literal lengths (spec 7.1)`);
  }
  // The shell draws fills from its own palette (`--sb-sel`, `--raised`...), so its fallback is the declaration's own old value, whatever it is;
  // rule 4 proves that value is unchanged. Only an app is held to the kit slot's token.
  if (suffix === "c" && decl.prop.startsWith("background") && profile !== "shell") {
    const want = FILL_FALLBACKS[name];
    if (!want) out.push(`--c-${name} has no fill fallback in FILL_FALLBACKS: an app stylesheet may not hook it`);
    else if (collapse(hook.fallback) !== want && !(FILL_ALSO[name] ?? []).includes(collapse(hook.fallback)) && !aliasResolvesTo(collapse(hook.fallback), want, customDecls)) out.push(`--c-${name} fallback "${hook.fallback}" must be exactly ${want}${FILL_ALSO[name] ? ` or ${FILL_ALSO[name].join(" or ")}` : ""} (the kit token it draws today)`);
  }
  if (suffix === "sh") {
    if (shadowExcluded(hook.fallback)) out.push(`--c-${name} fallback "${hook.fallback}" is excluded: currentcolor, canvas, canvastext and focus-ring shadows stay literal (spec 7.2)`);
    const layers = topLevel(hook.fallback);
    if (layers.length > 1 && layers.some(isRingLayer)) {
      out.push(`--c-${name} fallback "${hook.fallback}" mixes a hairline ring layer with a second layer: leave it whole (spec 7.2)`);
    }
  }
  return out;
}

/**
 * Checks one stylesheet. `current` and `base` are its text now and at the merge-base. Returns the failures as strings, each starting
 * with the file; empty when the file passes.
 */
export function checkText({ file, current, base, slots, structure = false, siblings = [], baseSiblings = [], profile = "app", kit = null, _customDecls = null }) {
  const errors = [];
  const fail = (rule, message) => errors.push(`${file}: ${rule ? `rule "${rule}": ` : ""}${message}`);
  const parsed = parseMemo(current);
  // Custom properties are read across the whole app: a token this stylesheet reads may be declared in another stylesheet of the same app.
  const customDecls = _customDecls ?? appDecls(parsed, siblings);
  const locals = localRadiusTokens(customDecls);
  const baseValues = structure ? null : indexBase(base ?? "");
  const kitValues = structure || kit == null ? null : indexBase(kit);
  const baseDecls = structure ? null : appDecls(parseMemo(base ?? ""), baseSiblings);

  const entries = [];
  for (const node of parsed) {
    for (const decl of node.decls) {
      if (decl.prop.startsWith("--c-")) {
        fail(node.selector, `declares ${decl.prop}: only the shell sets look variables`);
        continue;
      }
      // The unset gate: `--x: color-mix(in srgb, var(--c-N) 0%, <colour>)` is invalid while --c-N is unset, so a reader `var(--x, <old value>)`
      // keeps the old value with no look. A fallback inside it would make it always valid, so it has none, and the rule must read it with one.
      if (UNSET_GATE.test(decl.value.trim()) && decl.prop.startsWith("--") && node.decls.some((d) => d.value.includes(`var(${decl.prop},`))) continue;
      const { clamp, r, text } = reducedForm(decl.value);
      for (const p of r.problems) fail(show(node), `declaration "${decl.prop}": ${p}`);
      const bare = stripImportant(r.text);
      for (const hook of r.hooks) {
        const whole = bare === hook.fallback || keepsRails(decl.prop, hook, bare);
        for (const m of checkHook({ hook, node, decl, whole, clamp, slots, locals, customDecls, profile })) fail(show(node), `declaration "${decl.prop}": ${m}`);
      }
      if (baseDecls && profile !== "shell") {
        // An alias fallback (`var(--tb-pill)` for `var(--pill)`) is the kit token only through what the alias is declared as. Rule 4 compares
        // the fallback's text, so the alias must also have meant the same at the merge-base: the same declarations, in this stylesheet and in
        // the other stylesheets of the app, as they were there.
        for (const hook of r.hooks) {
          const want = decl.prop.startsWith("background") && hook.name.endsWith("-c") ? FILL_FALLBACKS[hook.name] : null;
          const fb = collapse(hook.fallback);
          if (!want || fb === want || !aliasResolvesTo(fb, want, customDecls)) continue;
          const now = aliasDeclarations(fb, customDecls).join("\n");
          if (now !== aliasDeclarations(fb, baseDecls).join("\n")) {
            fail(show(node), `declaration "${decl.prop}": --c-${hook.name} fallback "${hook.fallback}" is an alias whose declarations differ from the merge-base (now: ${now.replace(/\n/g, "; ")}; there: ${aliasDeclarations(fb, baseDecls).join("; ") || "none"}): the no-look colour could change; write the old value, or leave the alias as it was (spec 7.1 rule 4)`);
          }
        }
      }
      if (baseValues && r.hooks.length) {
        const message = zeroChange(baseValues, node, decl.prop, text, r.hooks.length === 1 && r.hooks[0].name.endsWith("-sh"), kitValues);
        if (message) fail(show(node), message);
      }
      if (node.kind === "rule") for (const part of topLevel(node.selector)) entries.push({ node, part, prop: decl.prop, hooked: r.hooks.length > 0, names: r.hooks.map((h) => h.name), noSlot: isFillReset(decl) });
    }
    if (node.kind === "rule" && chipBare(node)) {
      fail(show(node), "hooks --c-chip-c but has no box-shadow: a look that gives chips an edge instead of a fill (--c-chip-sh) would leave this chip with neither; add box-shadow: var(--c-chip-sh, none), or box-shadow: none on a toned or pressed variant");
    }
  }

  // Twins: rules with the same stem (their :hover, .dark and [data-theme] forms) must be hooked together, property by property.
  const groups = new Map();
  for (const e of entries) {
    const key = `${e.node.atStack.join("\n")}\n${stemOf(e.part)}\n${e.prop}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e);
  }
  for (const list of groups.values()) {
    const hooked = list.filter((e) => e.hooked);
    if (!hooked.length) continue;
    // A fill slot that only has a hover or selected state (`row-hov-c`, `row-sel-c`) names no rest fill: the control has no variable for the
    // rest rule to read, so a rest fill that stays a literal is not an un-hooked twin of it. (`.dark` and `[data-theme]` forms still are.)
    const stateOnly = hooked.every((h) => h.names.length > 0 && h.names.every((n) => STATE_ONLY_FILL.test(n)));
    for (const e of list) {
      const restOfState = stateOnly && !themeVariant(e.part) && !/:hover\b/.test(e.part);
      if (!e.hooked && !(e.noSlot && !themeVariant(e.part)) && !restOfState && hooked.some((h) => h.part !== e.part)) {
        fail(e.part, `declaration "${e.prop}" is not hooked, but its twin "${hooked.find((h) => h.part !== e.part).part}" is: hook all twins of a property or none (spec 7.1)`);
      }
    }
  }
  // `lists`: in the shell a list radius is a radius a hook could take, so a control that hooks its fill must hook it. (An app stylesheet is
  // judged as it always was, where a list radius leaves a control that reads a fill alone: apps/island `.vbtn` is the one such control.)
  for (const f of pairFindings(parsed, siblings, { lists: profile === "shell", _customDecls: customDecls })) if (f.strict) fail(f.rule, f.message);
  return errors;
}

/** True for a rule whose declarations are focus, `@keyframes` or forced-colour paint: spec 7.2 keeps those out of the look. */
function excludedContext(node) {
  return (
    node.selector.split(",").some((s) => FOCUS.test(s)) ||
    node.ancestors.some((s) => FOCUS.test(s)) ||
    node.atStack.some((a) => KEYFRAMES.test(a) || FORCED.test(a))
  );
}

/** Whether a declaration is a radius or a shadow that a hook could still take (the same test the report counts): "r", "sh" or null. */
function hookable(decl, locals, lists) {
  const { r, text } = reducedForm(decl.value);
  if (r.hooks.length) return null;
  const value = stripImportant(text);
  if (propertyFits("x-r", decl.prop)) {
    if (isRadiusFallback(value, locals) && radiusPx(value) !== 0) return "r";
    if (lists && isRadiusList(value) && !isFlatRadiusList(value)) return "r";
    // a pill or a circle is a radius too: a slot of PILL_SLOTS may hook it, so a control that has one is not "nothing to hook" for those
    return /^var\(\s*(--r-pill|--r-round)\s*\)$/.test(value) ? `r:${value}` : null;
  }
  if (decl.prop === "box-shadow") return value !== "none" && !/^(inherit|initial|unset|revert)$/i.test(value) && !shadowExcluded(value) ? "sh" : null;
  return null;
}

/**
 * Rule 6, the pair table (PAIRS in tools/look-adoption-fills.mjs): a rule that reads one variable of a pair must be on a control that
 * reads the rest of it, in this rule or in another rule for the same element (its stem: no `:hover`, `.dark`, `[data-theme]`,
 * `[aria-selected]`, `.sel`, and so on, under any ancestors). A missing variable is only a failure when the element still has a radius or
 * a shadow of its own that the hook could take: an element with no radius, or only a pill, has nothing to hook. Returns
 * `{ rule, strict, message }`; only the strict pairs of PAIRS fail the check, the others are counted by `--report`.
 */
export function pairFindings(parsed, siblings = [], { lists = false, _customDecls = null } = {}) {
  const locals = localRadiusTokens(_customDecls ?? appDecls(parsed, siblings));
  const findings = [];
  const elements = [];
  for (const node of parsed) {
    if (node.kind !== "rule" || excludedContext(node)) continue;
    const hooks = new Set();
    const open = new Set();
    for (const decl of node.decls) {
      const { r } = reducedForm(decl.value);
      for (const h of r.hooks) hooks.add(h.name);
      const kind = hookable(decl, locals, lists);
      if (kind) open.add(kind);
    }
    for (const part of topLevel(node.selector)) elements.push({ node, part, stem: elementStem(stemOf(part)), hooks, open });
  }
  const matesCache = new Map();
  const seen = new Set();
  for (const e of elements) {
    for (const pair of PAIRS) {
      const read = pair.reads.find((name) => e.hooks.has(name));
      if (!read) continue;
      let mates = matesCache.get(e.stem);
      if (!mates) {
        mates = elements.filter((o) => sameElement(o.stem, e.stem));
        matesCache.set(e.stem, mates);
      }
      for (const need of pair.needs) {
        if (mates.some((o) => o.hooks.has(need))) continue;
        const kind = suffixOf(need);
        // A pill or a circle is a radius too. A slot of PILL_SLOTS may hook it; for any other slot (a card, a row, a tile) it is a
        // half-converted control all the same: the fill is the look's and the radius is not, and the slot is probably the wrong one.
        const pills = mates.flatMap((o) => [...o.open].filter((k) => k.startsWith("r:")).map((k) => k.slice(2)));
        const pillOnly = kind === "r" && !mates.some((o) => o.open.has("r")) && pills.length > 0;
        if (!mates.some((o) => o.open.has(kind)) && !(kind === "r" && pills.length)) continue;
        const key = `${e.part}\n${need}`;
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push({ rule: show(e.node), strict: pair.strict, message: `hooks --c-${read} but its ${pair.control} "${e.stem}" does not hook --c-${need}: a look that restyles the ${pair.control}'s fill would leave its ${kind === "r" ? "radius" : "shadow"} behind (spec 7.1 rule 6); ${pillOnly && !pills.some((v) => isPillFallback(need, v)) ? `its radius is ${pills[0]}, which --c-${need} may not fall back to: hook the slot that is a pill (--c-btn-r, --c-chip-r, --c-badge-r, --c-seg-r, --c-thumb-r), not this one` : `hook it too, as var(--c-${need}, <the value it has today>)`}` });
      }
    }
  }
  return findings;
}

// ---------------------------------------------------------------- the base file and the command

const SHELL_SRC = "ui/shell/src/";

/**
 * A shell stylesheet: ui/shell/src/**.css outside themes/ (the theme packs) and frame/frames/ (the other window frames). Its checks are the
 * shell profile of checkText: a fill falls back to the declaration's own old value rather than to the kit slot's token.
 */
export function isShellStylesheet(rel) {
  return rel.startsWith(SHELL_SRC) && /\.css$/.test(rel) && !rel.startsWith(`${SHELL_SRC}themes/`) && !rel.startsWith(`${SHELL_SRC}frame/frames/`);
}

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
}

/** `git show $(git merge-base HEAD origin/main):<file>`, or null when the file is not at the merge-base. */
export function readBase(file, { cwd = REPO, ref = process.env.LOOK_ADOPTION_BASE || "origin/main" } = {}) {
  const base = git(["merge-base", "HEAD", ref], cwd).trim();
  try {
    return git(["show", `${base}:${file}`], cwd);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- the report (--report)

/** Rule 5 (chip edge): a rule that hooks the chip fill (`--c-chip-c`) and writes no `box-shadow` at all, not even `none`. */
function chipBare(node) {
  const hooksChipFill = node.decls.some((d) => reducedForm(d.value).r.hooks.some((h) => h.name === "chip-c"));
  return hooksChipFill && !node.decls.some((d) => d.prop === "box-shadow");
}

/**
 * Counts, in one stylesheet, the declarations that rule 1 to 4 would let an app hook but that are not hooked yet: a radius that is one
 * literal length or kit radius token (not `0`), a box-shadow that is not a focus or forced-colour paint and not `none`, and a fill that
 * is exactly a kit token of FILL_FALLBACKS. Focus rules, `@keyframes` and forced-colors blocks do not count. These are upper bounds:
 * which control a rule draws (step 2 of the decision procedure) is for a person.
 */
export function reportText(source, siblings = [], { _customDecls = null } = {}) {
  const counts = { radius: 0, shadow: 0, fill: 0, half: 0 };
  const parsed = parseMemo(source);
  const customDecls = _customDecls ?? appDecls(parsed, siblings);
  const locals = localRadiusTokens(customDecls);
  counts.half = pairFindings(parsed, siblings, { _customDecls: customDecls }).filter((f) => !f.strict).length;
  const fillTokens = new Set(Object.values(FILL_FALLBACKS));
  for (const node of parsed) {
    if (node.kind !== "rule") continue;
    if (node.atStack.some((a) => KEYFRAMES.test(a) || FORCED.test(a))) continue;
    if (topLevel(node.selector).some((s) => FOCUS.test(s)) || node.ancestors.some((s) => FOCUS.test(s))) continue;
    for (const decl of node.decls) {
      const { r, text } = reducedForm(decl.value);
      const value = stripImportant(text);
      if (r.hooks.length) continue;
      if (/^border(-(top|bottom|start|end|left|right))*-radius$/.test(decl.prop) && isRadiusFallback(value, locals) && radiusPx(value) !== 0) counts.radius++;
      else if (decl.prop === "box-shadow" && value !== "none" && !shadowExcluded(value)) counts.shadow++;
      else if (/^background(-color)?$/.test(decl.prop) && (fillTokens.has(value) || [...fillTokens].some((want) => aliasResolvesTo(value, want, customDecls)))) counts.fill++;
    }
  }
  return counts;
}

/** True when `git merge-base HEAD origin/main` is HEAD itself, so the zero-change rule compares the tree with itself. */
export function baseIsHead({ cwd = REPO, ref = process.env.LOOK_ADOPTION_BASE || "origin/main" } = {}) {
  return git(["merge-base", "HEAD", ref], cwd).trim() === git(["rev-parse", "HEAD"], cwd).trim();
}

export function main(argv, { cwd = REPO, root = REPO, log = console.log } = {}) {
  const flags = argv.filter((a) => a.startsWith("--"));
  const unknown = flags.filter((a) => a !== "--structure" && a !== "--report");
  if (unknown.length) {
    log(`look adoption: unknown option ${unknown.join(" ")} (use --structure and --report)`);
    return 2;
  }
  const structure = flags.includes("--structure");
  const slots = readSlots(root);
  if (!structure && baseIsHead({ cwd })) log("look adoption: the merge-base is HEAD (a push to main), so the zero-change rule has nothing to compare; run it on a branch");
  const args = argv.filter((a) => !a.startsWith("--"));
  const listTracked = () => git(["ls-files", "--", "apps", SHELL_SRC], cwd).split("\n").filter((f) => /\.css$/.test(f));
  const allTracked = args.length ? (() => { try { return listTracked(); } catch { return []; } })() : listTracked();
  const tracked = allTracked.filter((f) => !isShellStylesheet(f) && !f.startsWith(SHELL_SRC));
  const shellTracked = allTracked.filter(isShellStylesheet);
  const relOf = (file) => path.relative(cwd, path.resolve(cwd, file)).split(path.sep).join("/");
  // A stylesheet named on the command line that belongs to a theme or to another window frame is not guarded: say so rather than check it as an app.
  const outOfScope = (args.length ? args : []).filter((f) => relOf(f).startsWith(SHELL_SRC) && !isShellStylesheet(relOf(f)));
  for (const f of outOfScope) log(`look adoption: ${f} is a theme or window-frame stylesheet (ui/shell/src/themes, ui/shell/src/frame/frames): not guarded, skipped`);
  const files = args.length ? args.filter((f) => !outOfScope.includes(f)) : [...tracked, ...shellTracked];
  const appOf = (rel) => /^apps\/[^/]+\//.exec(rel)?.[0] ?? null;
  const fileTexts = new Map();
  const textOf = (f) => {
    if (!fileTexts.has(f)) fileTexts.set(f, fs.readFileSync(path.resolve(cwd, f), "utf8"));
    return fileTexts.get(f);
  };
  const groupDeclsCache = new Map();
  const groupCustomDeclsOf = (rel, current) => {
    if (isShellStylesheet(rel)) {
      let cached = groupDeclsCache.get("__shell__");
      if (!cached) {
        const all = [];
        for (const f of shellTracked) {
          if (!fs.existsSync(path.resolve(cwd, f))) continue;
          const sub = customDeclsOfText(textOf(f));
          for (let i = 0; i < sub.length; i++) all.push(sub[i]);
        }
        cached = all;
        groupDeclsCache.set("__shell__", cached);
      }
      if (shellTracked.includes(rel)) return cached;
      return [...customDeclsOfText(current), ...cached];
    }
    const app = appOf(rel);
    if (!app) return customDeclsOfText(current);
    let cached = groupDeclsCache.get(app);
    if (!cached) {
      const all = [];
      for (const f of tracked) {
        if (!f.startsWith(app) || !fs.existsSync(path.resolve(cwd, f))) continue;
        const sub = customDeclsOfText(textOf(f));
        for (let i = 0; i < sub.length; i++) all.push(sub[i]);
      }
      cached = all;
      groupDeclsCache.set(app, cached);
    }
    if (tracked.includes(rel)) return cached;
    return [...customDeclsOfText(current), ...cached];
  };
  const siblingsOf = (rel) => {
    if (isShellStylesheet(rel)) return shellTracked.filter((f) => f !== rel && fs.existsSync(path.resolve(cwd, f))).map(textOf);
    const app = appOf(rel);
    return app ? tracked.filter((f) => f !== rel && f.startsWith(app) && fs.existsSync(path.resolve(cwd, f))).map(textOf) : [];
  };
  const baseCache = new Map();
  const mergeBase = structure ? null : git(["merge-base", "HEAD", process.env.LOOK_ADOPTION_BASE || "origin/main"], cwd).trim();
  const readBaseCached = (f) => {
    if (baseCache.has(f)) return baseCache.get(f);
    let out = null;
    try { out = git(["show", `${mergeBase}:${f}`], cwd); } catch { out = null; }
    baseCache.set(f, out);
    return out;
  };
  const baseTreeCache = new Map();
  const baseSiblingsOf = (rel) => {
    const app = appOf(rel);
    if (!app) return [];
    let names = baseTreeCache.get(app);
    if (!names) {
      try { names = git(["ls-tree", "-r", "--name-only", mergeBase, "--", app], cwd).split("\n").filter((f) => /\.css$/.test(f)); } catch { names = []; }
      baseTreeCache.set(app, names);
    }
    return names.filter((f) => f !== rel).map(readBaseCached).filter((t) => t != null);
  };
  const kit = structure ? null : readBaseCached("ui/kit/src/tokens.css");
  let failed = false;
  const rows = [];
  for (const file of files) {
    const abs = path.resolve(cwd, file);
    const rel = path.relative(cwd, abs).split(path.sep).join("/");
    const current = fileTexts.get(rel) ?? fs.readFileSync(abs, "utf8");
    const base = structure ? null : readBaseCached(rel);
    const _customDecls = groupCustomDeclsOf(rel, current);
    const siblings = _customDecls ? [] : siblingsOf(rel);
    const baseSiblings = structure ? [] : baseSiblingsOf(rel);
    const profile = isShellStylesheet(rel) ? "shell" : "app";
    const errors = checkText({ file, current, base, slots, structure, siblings, baseSiblings, profile, kit, _customDecls });
    for (const e of errors) log(e);
    if (errors.length) failed = true;
    if (flags.includes("--report")) rows.push({ file, shell: profile === "shell", ...reportText(current, siblings, { _customDecls }) });
  }
  if (!failed) log(`look adoption${structure ? " (structure only)" : ""}: ${files.length} stylesheet${files.length === 1 ? "" : "s"} ok`);
  if (rows.length) printReport(rows, log);
  return failed ? 1 : 0;
}

function printReport(rows, log) {
  const apps = rows.filter((r) => !r.shell);
  const shellRows = rows.filter((r) => r.shell);
  if (apps.length) printTable(apps, log, [
    "look adoption report: declarations an app could still hook (upper bounds; the control a rule draws is not checked)",
    '"half" counts the controls that read a fill but not the radius or shadow that goes with it (the non-strict pairs of PAIRS)',
  ]);
  // The shell has its own section and its own totals row, so the app totals stay comparable from one run to the next.
  if (shellRows.length) printTable(shellRows, log, [
    "shell stylesheets (ui/shell/src, outside themes/ and frame/frames/): declarations the shell could still hook (upper bounds; the fills counted are the kit's tokens only)",
  ]);
}

function printTable(rows, log, heading) {
  const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
  const total = (r) => r.radius + r.shadow + r.fill + r.half;
  const open = rows.filter((r) => total(r) > 0).sort((a, b) => total(b) - total(a) || a.file.localeCompare(b.file));
  for (const line of heading) log(line);
  log("radius shadow fill half  stylesheet");
  for (const r of open) log(`${String(r.radius).padStart(6)} ${String(r.shadow).padStart(6)} ${String(r.fill).padStart(4)} ${String(r.half).padStart(4)}  ${r.file}`);
  log(`${String(sum("radius")).padStart(6)} ${String(sum("shadow")).padStart(6)} ${String(sum("fill")).padStart(4)} ${String(sum("half")).padStart(4)}  total: ${open.length} of ${rows.length} stylesheets have some`);
}

// ---------------------------------------------------------------- Z7: nothing in the code is specific to one theme

const WORD = new RegExp(`\\b${["m", "ist"].join("")}\\b`, "i");
const SKIPPED = (p) => /\.test\./.test(p) || /\.browser\.mjs$/.test(p) || p.startsWith(`ui/shell/src/themes/${["m", "ist"].join("")}/`);

/**
 * Z7. `files` are `{ path, text }` already limited to code and data files. Every line naming the theme is a failure unless the file is
 * allow-listed and the line matches one of that file's patterns. An allow-listed file `required(path)` says must have an entry gets a
 * failure when none of its lines match (a stale entry). Returns failures as strings.
 */
export function scanMist(files, { allow, required }) {
  const out = [];
  const byPath = new Map(allow.map((a) => [a.path, a]));
  for (const f of files) {
    if (SKIPPED(f.path)) continue;
    const entry = byPath.get(f.path);
    let matched = 0;
    f.text.split("\n").forEach((line, i) => {
      if (!WORD.test(line)) return;
      if (entry?.patterns.some((p) => p.test(line))) matched++;
      else out.push(`${f.path}:${i + 1}: names a theme in code (${entry ? "not the allowed line" : "file is not allow-listed"}): ${line.trim()}`);
    });
    if (entry && !matched && required(f.path)) out.push(`${f.path}: the allow-listed entry is stale: no line matches it`);
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
