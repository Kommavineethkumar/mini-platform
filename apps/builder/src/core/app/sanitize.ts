// Sanitiser and theme bridge for the html app engine (build plan §1.5). The model writes one html
// document with its own colour variables; this module makes it safe to run and makes it follow
// Mini's look:
//   1. all inline scripts become one, and scripts that load from a URL are removed;
//   2. the model's own values for the names Mini already defines (`KIT_OWNED_VARS`) are dropped
//      from its theme blocks, so the kit's values flow through (no alias cycle);
//   3. the theme bridge (`BRIDGE_CSS`) maps the model's names onto the kit's, as the last <style>;
//   4. `<meta http-equiv>` and `<base>` are removed.
//   5. the app's style element (`<style data-mini-style>`, look.ts) is never trusted: only its four words are read,
//      through `readStyle`, and `applyStyle` writes it again from them, once, before step 2, which then skips only
//      an element that is byte for byte the one code just wrote. Whatever else a marked element held is gone, and any
//      other style element, however it is spelled, goes through step 2. Every step finds style elements and reads their
//      attributes with look.ts `styleElements` and `attrsOf`, which read tags as a browser does.
//   6. a script gets the kit helpers it calls and does not declare (kit.ts `helpersFor`).
// The kit's tokens.css is injected before the model's <style> by the preview/package step, not here.
//   7. the app's pictures (draw/pictureArt.ts) are read as plain shapes and written again, so nothing else can be in that block.
// Running `sanitize` on its own output changes nothing. Pure: no DOM, no Preact.

import { applyArt } from "../draw/pictureArt";
import { isPagelessType } from "./jobs";
import { helpersFor } from "./kit";
import { applyStyle, attrsOf, editStyles, readStyle, styleElement } from "./look";

/** Names the kit defines; the model's declarations of them in theme blocks are removed. */
export const KIT_OWNED_VARS = ["--muted", "--accent", "--danger", "--on-accent"] as const;

/** Kit variables the bridge (and the kit values that flow through) rely on. Each must exist in tokens.css. */
export const KIT_VARS = ["--ground", "--raised", "--hair", "--ink", "--font", ...KIT_OWNED_VARS] as const;

/** Maps the prompt's colour names onto the kit's. Never declares `--accent` itself, so there is no cycle. */
export const BRIDGE_CSS =
  ':root,:root.dark,:root[data-theme="dark"],:root:not(.light){--page:var(--ground)!important;--card:var(--raised)!important;--border:var(--hair)!important;--text:var(--ink)!important;--accent-soft:color-mix(in srgb,var(--accent) 12%,transparent)!important}\n' +
  "body{font-family:var(--font)!important}";

export const BRIDGE_ATTR = "data-mini-bridge";

export interface Sanitized {
  html: string;
  /** One plain sentence per change made, for the reply log. Empty when the document was already clean. */
  notes: string[];
}

export function sanitize(input: string): Sanitized {
  const notes: string[] = [];
  const scripts: string[] = [];
  // Scripts are set aside while the markup is edited, so a "<style>" inside a JavaScript string is never touched.
  // NUL is not valid in html and is the mask character below.
  let html = mergeScripts(input.replace(MASK_RE_ALL, ""), notes).replace(SCRIPT_RE, (whole) => `${MASK}${scripts.push(whole) - 1}${MASK}`);
  // Read after scripts are masked, so the marker inside a JavaScript string does not count.
  html = dropOldLooks(html, notes);
  // A new app's style element is written again from its four words before the other styles are cleaned, so the only
  // element left carrying the mark is code's own; any other the model marked, in whatever form, is already gone.
  const style = readStyle(html);
  if (style) html = applyStyle(html, style);
  html = replaceStyles(html, (css) => dropKitOwnedVars(css, notes), style ? styleElement(style) : null);
  // Helpers go to every app whose script calls one it does not declare: an edit to an app made before styles may call
  // uid() too, and without it the call would fail.
  for (let i = 0; i < scripts.length; i++) scripts[i] = withHelpers(scripts[i]);
  html = appendBridge(html, notes);
  html = stripHeadOverrides(html, notes);
  html = html.replace(MASK_RE, (_, i: string) => scripts[Number(i)] ?? "");
  return { html: applyArt(html), notes };
}

/**
 * A runnable inline script, or a scheduled job (jobs.ts), with the kit helpers it calls and does not declare (kit.ts `helpersFor`), added at
 * its end so the model's line numbers stay as they were. Once added they are declared, so a second pass adds nothing.
 */
function withHelpers(script: string): string {
  const m = /^<script\b([^>]*)>([\s\S]*?)(<\/script\s*>)$/i.exec(script);
  if (!m || hasAttr(m[1] ?? "", "src") || !(JS_TYPES.has(scriptType(m[1] ?? "")) || isPagelessType(scriptType(m[1] ?? "")))) return script;
  const helpers = helpersFor(m[2] ?? "");
  if (helpers === "") return script;
  return `<script${m[1]}>${(m[2] ?? "").replace(/\s*$/, "")}\n${helpers}\n${m[3]}`;
}

// The retired per-app look: a <style data-mini-look> the model writes is a second token sheet, which apps no longer
// get. Every whole one is removed, and the attribute is taken off an open tag left without its closing tag.
const OLD_LOOK_RE = /<style\b[^>]*\bdata-mini-look\b[^>]*>[\s\S]*?<\/style\s*>/gi;
const OLD_LOOK_OPEN_RE = /(<style\b[^>]*?)\s*\bdata-mini-look\b(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]*))?/gi;

function dropOldLooks(html: string, notes: string[]): string {
  const out = html.replace(OLD_LOOK_RE, "").replace(OLD_LOOK_OPEN_RE, "$1");
  if (out !== html) notes.push("Removed a look stylesheet; the app uses Mini's styles and its style line.");
  return out;
}

// A private-use character marks where a script was set aside; it never appears in real markup.
const MASK = "\uE000";
const MASK_RE = new RegExp(`${MASK}(\\d+)${MASK}`, "g");
const MASK_RE_ALL = new RegExp(MASK, "g");

// ---- 1. scripts ------------------------------------------------------------------------------

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
/** `type` values the browser runs as classic or module JavaScript. Anything else is a data block and is left alone. */
const JS_TYPES = new Set(["", "text/javascript", "application/javascript", "module", "text/ecmascript", "application/ecmascript"]);

function mergeScripts(html: string, notes: string[]): string {
  const bodies: string[] = [];
  let removed = 0;
  let total = 0;
  let last = -1;
  let n = 0;
  // First pass: collect bodies and remember which match is the last runnable one.
  for (const m of html.matchAll(SCRIPT_RE)) {
    const attrs = m[1] ?? "";
    if (hasAttr(attrs, "src")) {
      removed++;
    } else if (JS_TYPES.has(scriptType(attrs))) {
      bodies.push((m[2] ?? "").trim());
      total++;
      last = n;
    }
    n++;
  }
  if (removed === 0 && total <= 1) return html;
  // The merged script sits where the last runnable script was, so every element it can see stays parsed.
  const merged = `<script>\n${bodies.filter((b) => b !== "").join("\n;\n")}\n</script>`;
  n = 0;
  const out = html.replace(SCRIPT_RE, (whole, attrs: string) => {
    const i = n++;
    if (hasAttr(attrs, "src")) return "";
    if (!JS_TYPES.has(scriptType(attrs))) return whole;
    if (total === 1) return whole;
    return i === last ? merged : "";
  });
  if (total > 1) notes.push(`Merged ${total} scripts into one.`);
  if (removed > 0) notes.push(`Removed ${removed === 1 ? "a script" : `${removed} scripts`} that loaded from a link.`);
  return out;
}

// Attributes are read by look.ts `attrsOf`, the same reader that finds the style element.
function attrValue(attrs: string, name: string): string | undefined {
  return attrsOf(attrs).get(name.toLowerCase());
}

function hasAttr(attrs: string, name: string): boolean {
  return attrsOf(attrs).has(name.toLowerCase());
}

/** The `type` of a `<script>` from its attribute text, read attribute by attribute as a browser does. Every reader of scripts uses this one. */
export function scriptType(attrs: string): string {
  return (attrValue(attrs, "type") ?? "").trim().toLowerCase();
}

/** Where the page's first runnable inline script is (after `sanitize` there is at most one) and what it says. */
export interface RunnableScript {
  /** Offsets of the whole `<script …>…</script>` element. */
  start: number;
  end: number;
  /** True for `type="module"`, which runs after the document is parsed. */
  module: boolean;
  body: string;
  /** Offset of the first character of `body`. */
  bodyStart: number;
}

export function runnableScript(html: string): RunnableScript | null {
  for (const m of html.matchAll(SCRIPT_RE)) {
    const attrs = m[1] ?? "";
    const type = scriptType(attrs);
    if (hasAttr(attrs, "src") || !JS_TYPES.has(type)) continue;
    const start = m.index ?? 0;
    return { start, end: start + m[0].length, module: type === "module", body: m[2] ?? "", bodyStart: start + m[0].indexOf(">") + 1 };
  }
  return null;
}

// ---- 2. kit-owned variables in theme blocks -----------------------------------------------------

const THEME_SELECTOR = /:root|\.dark\b|\[data-theme\b/i;
const KIT_OWNED_DECL = new RegExp(`(?<=^|[;{\\s])(${KIT_OWNED_VARS.join("|")})\\s*:[^;}]*;?`, "g");

/**
 * Runs `fix` on the text of every <style> except a bridge (which `appendBridge` removes and writes again) and `own`, the
 * element code just wrote, matched byte for byte: a marked element the model wrote is cleaned like any other.
 */
function replaceStyles(html: string, fix: (css: string) => string, own: string | null): string {
  return editStyles(html, (el) =>
    hasAttr(el.attrs, BRIDGE_ATTR) || (own !== null && html.slice(el.start, el.end) === own) ? null : `<style${el.attrs}>${fix(el.css)}</style>`,
  );
}

function dropKitOwnedVars(css: string, notes: string[]): string {
  const dropped = new Set<string>();
  const out = walkRules(css, false, (body) =>
    body.replace(KIT_OWNED_DECL, (_decl: string, name: string) => {
      dropped.add(name);
      return "";
    }),
  );
  if (dropped.size > 0) {
    notes.push(`Removed the app's own ${[...dropped].sort().join(", ")} so Mini's colours apply.`);
  }
  return out;
}

/**
 * Walks top-level rules of `css`. Rule bodies whose selector names a theme (or that sit inside a
 * `@media (prefers-color-scheme)` block) go through `fix`. Other at-rules with blocks are walked
 * into; comments and strings are skipped so their braces do not count.
 */
function walkRules(css: string, inTheme: boolean, fix: (body: string) => string): string {
  let out = "";
  let i = 0;
  while (i < css.length) {
    const open = findOutside(css, i, "{");
    if (open < 0) return out + css.slice(i);
    const close = matchingBrace(css, open);
    if (close < 0) return out + css.slice(i);
    const prelude = css.slice(i, open);
    const body = css.slice(open + 1, close);
    // A statement such as `@import …;` before the rule stays in the prelude untouched.
    const head = prelude.replace(/\/\*[\s\S]*?\*\//g, "");
    const stmt = head.slice(head.lastIndexOf(";") + 1).trim();
    let next: string;
    if (stmt.startsWith("@")) {
      const nested = /^@(media|supports|layer|container|document)\b/i.test(stmt);
      const theme = inTheme || /prefers-color-scheme/i.test(stmt);
      next = nested ? walkRules(body, theme, fix) : body;
    } else {
      next = inTheme || THEME_SELECTOR.test(stmt) ? fix(body) : body;
    }
    out += `${prelude}{${next}}`;
    i = close + 1;
  }
  return out;
}

/** Index of `ch` at or after `from`, skipping comments and quoted strings; -1 if none. */
function findOutside(css: string, from: number, ch: string): number {
  for (let i = from; i < css.length; i++) {
    const c = css[i];
    if (c === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      if (end < 0) return -1;
      i = end + 1;
    } else if (c === '"' || c === "'") {
      i = skipString(css, i);
    } else if (c === ch) {
      return i;
    }
  }
  return -1;
}

function matchingBrace(css: string, open: number): number {
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    const c = css[i];
    if (c === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      if (end < 0) return -1;
      i = end + 1;
    } else if (c === '"' || c === "'") {
      i = skipString(css, i);
    } else if (c === "{") {
      depth++;
    } else if (c === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Index of the closing quote of the string that starts at `start` (or the end of the text). */
function skipString(css: string, start: number): number {
  const quote = css[start];
  for (let i = start + 1; i < css.length; i++) {
    if (css[i] === "\\") i++;
    else if (css[i] === quote) return i;
  }
  return css.length;
}

// ---- 3. theme bridge -------------------------------------------------------------------------

const BRIDGE_TAG = `<style ${BRIDGE_ATTR}>\n${BRIDGE_CSS}\n</style>`;

/**
 * Puts the bridge as the last child of <head>. Styles the model placed after <head> are moved
 * into <head> first, in order, so the bridge is also the document's last <style>.
 */
function appendBridge(input: string, notes: string[]): string {
  // Every element carrying the bridge mark goes, whoever wrote it; only code's own is put back.
  let html = editStyles(input, (el) => (hasAttr(el.attrs, BRIDGE_ATTR) ? "" : null));
  const headClose = html.search(/<\/head\s*>/i);
  // With no </head>, every style moves into the head this function makes.
  const from = Math.max(headClose, 0);
  const moved: string[] = [];
  const tail = html.slice(from);
  html =
    html.slice(0, from) +
    editStyles(tail, (el) => {
      moved.push(tail.slice(el.start, el.end));
      return "";
    });
  if (moved.length > 0 && headClose >= 0) notes.push(`Moved ${moved.length === 1 ? "a style" : `${moved.length} styles`} into the head.`);
  const insert = moved.join("\n") + BRIDGE_TAG;
  if (headClose >= 0) return insertAt(html, headClose, insert);
  // No </head>: close the head the model opened, or make one, just before <body> (or after <html …>,
  // or at the very start).
  const headOpen = /<head\b[^>]*>/i.exec(html);
  const block = headOpen ? `${insert}</head>` : `<head>${insert}</head>`;
  const body = html.search(/<body\b/i);
  if (body >= 0) return insertAt(html, body, block);
  const open = headOpen ?? /<html\b[^>]*>/i.exec(html) ?? /^\s*<!doctype[^>]*>/i.exec(html);
  return insertAt(html, open ? open.index + open[0].length : 0, block);
}

function insertAt(text: string, at: number, insert: string): string {
  return text.slice(0, at) + insert + text.slice(at);
}

// ---- 4. head overrides -----------------------------------------------------------------------

const META_EQUIV_RE = /<meta\b[^>]*\bhttp-equiv\b[^>]*>/gi;
const BASE_RE = /<base\b[^>]*>/gi;

function stripHeadOverrides(html: string, notes: string[]): string {
  let metas = 0;
  let bases = 0;
  const out = html
    .replace(META_EQUIV_RE, () => {
      metas++;
      return "";
    })
    .replace(BASE_RE, () => {
      bases++;
      return "";
    });
  if (metas > 0) notes.push(`Removed ${metas === 1 ? "a <meta http-equiv> tag" : `${metas} <meta http-equiv> tags`}.`);
  if (bases > 0) notes.push("Removed the <base> tag.");
  return out;
}
