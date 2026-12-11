// Shared by sidebarLook.test.ts and groupTileLook.test.ts (spec 7.1, 9.1): a small CSS declaration reader and the base lookup, so the two
// tests compare hooked declarations with the base the same way and cannot drift. Style sheets are read as text. It does not read CSS
// nesting; every rule this repository's shell style sheets hold is flat or inside one at-rule.
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LOOK_PROPS } from "@mini/sdk/theme-look";

const SRC = dirname(fileURLToPath(import.meta.url));
export const REPO = join(SRC, "..", "..", "..");
export const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, " ");
export const squash = (s: string) => s.replace(/\s+/g, " ").replace(/\s*([{};])\s*/g, "$1").trim();

/** The commit the spec cites, where the "today" literals live (pinned, so a moving origin/main cannot change it); LOOK_ADOPTION_BASE overrides it (as in tools/check-look-adoption.mjs). */
export const PINNED_BASE = "a0354c4bd";
export function baseText(rel: string): string {
  const run = (...a: string[]) => execFileSync("git", a, { cwd: REPO, encoding: "utf8", maxBuffer: 64 << 20 }).trim();
  const base = process.env.LOOK_ADOPTION_BASE ?? PINNED_BASE;
  return strip(run("show", `${base}:${rel}`));
}

/** Index of the first character of `chars` at bracket depth 0 and outside a string, from `from`; -1 when there is none. */
function topLevel(text: string, from: number, chars: string): number {
  let paren = 0, quote = "";
  for (let i = from; i < text.length; i++) {
    const ch = text[i] as string;
    if (quote) { if (ch === "\\") i++; else if (ch === quote) quote = ""; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(" || ch === "[") paren++;
    else if (ch === ")" || ch === "]") paren--;
    else if (paren === 0 && chars.includes(ch)) return i;
  }
  return -1;
}
/** Index of the `}` that closes the block opened at `open`. */
function closing(text: string, open: number): number {
  let depth = 0, quote = "";
  for (let i = open; i < text.length; i++) {
    const ch = text[i] as string;
    if (quote) { if (ch === "\\") i++; else if (ch === quote) quote = ""; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return i;
  }
  throw new Error(`unclosed block: ${text.slice(open, open + 60)}`);
}
const GROUP_AT_RULES = /^@(?:media|supports|layer|container|scope|document|starting-style|-webkit-keyframes|keyframes)\b/;

export interface Decl { ctx: string; selector: string; prop: string; value: string }
/** Every declaration of a style sheet as (at-rule context, one selector, property, value); a selector list yields one entry per selector. */
export function declarations(css: string, ctx = "", selector: string | null = null, out: Decl[] = []): Decl[] {
  let i = 0;
  while (i < css.length) {
    const stop = topLevel(css, i, "{;");
    const end = stop < 0 ? css.length : stop;
    const head = squash(css.slice(i, end));
    if (stop >= 0 && css[stop] === "{") {
      if (selector !== null) throw new Error(`nested rule "${head}" inside "${selector}": the parser does not read CSS nesting`);
      const close = closing(css, stop);
      const body = css.slice(stop + 1, close);
      if (GROUP_AT_RULES.test(head)) declarations(body, `${ctx} ${head}`.trim(), null, out);
      else declarations(body, ctx, head, out);
      i = close + 1;
      continue;
    }
    i = end + 1;
    if (selector === null || head === "") continue;
    const colon = head.indexOf(":");
    if (colon < 0) continue;
    const prop = head.slice(0, colon).trim();
    const value = head.slice(colon + 1).trim();
    const names = selector.startsWith("@") ? [selector] : splitList(selector);
    for (const name of names) out.push({ ctx, selector: name, prop, value });
  }
  return out;
}
function splitList(selectors: string): string[] {
  const parts: string[] = [];
  let from = 0;
  for (;;) {
    const at = topLevel(selectors, from, ",");
    parts.push(selectors.slice(from, at < 0 ? undefined : at).trim());
    if (at < 0) return parts.filter(Boolean);
    from = at + 1;
  }
}

export interface Hook { name: string; fallback: string | null }
/** Every var(--c-*) in a value, outermost first, with its fallback text (null when it has none); hooks inside a fallback follow. */
export function hooksOf(value: string): Hook[] {
  const found: Hook[] = [];
  for (let at = value.indexOf("var(--c-"); at >= 0; at = value.indexOf("var(--c-", at + 8)) {
    const end = closingParen(value, at + 3);
    const comma = topLevel(value.slice(0, end), at + 4, ",");
    const name = value.slice(at + 4, comma < 0 ? end : comma).trim();
    const fallback = comma < 0 ? null : value.slice(comma + 1, end).trim();
    found.push({ name, fallback });
    if (fallback !== null) found.push(...hooksOf(fallback));
    at = end;
  }
  return found;
}
function closingParen(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i;
  }
  return text.length;
}
/** The value with every var(--c-NAME, fallback) replaced by its fallback; a hook without a fallback is left in place. */
export function restore(value: string): string {
  let out = "";
  let i = 0;
  for (;;) {
    const at = value.indexOf("var(--c-", i);
    if (at < 0) return squash(out + value.slice(i));
    out += value.slice(i, at);
    const end = closingParen(value, at + 3);
    const comma = topLevel(value.slice(0, end), at + 4, ",");
    if (comma < 0) { out += value.slice(at, end + 1); i = end + 1; continue; }
    out += restore(value.slice(comma + 1, end));
    i = end + 1;
  }
}

export const EMITTED = new Set(LOOK_PROPS);
export const key = (d: Decl) => `${d.ctx}\u0000${d.selector}\u0000${d.prop}`;
export const where = (d: Decl) => `${d.ctx ? `${d.ctx} ` : ""}${d.selector} { ${d.prop} }`;
/** The declarations of `now` that read the look, and for each the base values of the same selector and property (empty when the base has none). */
export function hookedAgainstBase(rel: string, text: string) {
  const base = new Map<string, string[]>();
  for (const d of declarations(baseText(rel))) base.set(key(d), [...(base.get(key(d)) ?? []), restore(d.value)]);
  return declarations(text).filter((d) => d.value.includes("var(--c-")).map((d) => ({ d, now: restore(d.value), base: base.get(key(d)) ?? [] }));
}

export const reads = (css: string) => [...css.matchAll(/var\(--c-[a-z0-9-]+/g)].map((m) => m[0].slice(4));
