// Which words of a text are colours. "#123" can be an issue, "#add" a place on a page and "red" a word, so what stands around one
// decides: the value of a declaration in a style sheet, a colour's own attribute in a page, a string in code. Pure: the caller
// says what is a comment or a string where it knows (./field asks the syntax tree).
import type { Lang } from "../langs/names";
import { type Read, readColour } from "./colour";
import { NAMED } from "./names";

export interface Found extends Read { from: number; to: number; text: string }
/** What the text at a place is part of, as far as it is known. */
export type Part = "comment" | "string" | "code" | "unknown";

const STYLES = new Set<Lang>(["css", "scss", "sass", "less"]), PAGES = new Set<Lang>(["html", "vue", "svelte", "xml"]), CODE = new Set<Lang>(["javascript", "jsx", "typescript", "tsx", "json", "jsonc"]);
export const holdsColours = (lang: Lang): boolean => STYLES.has(lang) || PAGES.has(lang) || CODE.has(lang);
export const isStyles = (lang: Lang): boolean => STYLES.has(lang);

const HEX_OR_FN = /(?<![\w&/#-])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])|(?<![\w-])(?:rgba?|hsla?|oklch)\([^()\n]{3,80}\)/gi;
const WORD = /(?<![\w$@.#/-])[a-z]{3,20}(?![\w(-])/gi;
/** Declarations whose words may be colours; the others' (`font-family: Tan`) are not looked at. */
const COLOUR_PROP = /^(?:--|\$|@)|colou?r|background|^fill$|^stroke$|border|outline|shadow|^(?:column-rule|text-decoration|text-emphasis|accent|caret|scrollbar-color)/i;
const COLOUR_ATTR = /^(?:fill|stroke|color|bgcolor|(?:stop|flood|lighting)-color|text|link|content|value|(?:\w+-)?colou?r|\w+Colou?r)$/i;
/** Before a "#…" that names a place, a part or a number, and not a colour. */
const NOT_ONE = /(?:querySelector(?:All)?|closest|matches|getElementById|locator|\$|find|scrollTo|navigate|push|goto)\s*\(\s*["'`]$|\b(?:href|to|id|hash|anchor|link|url|src|selector|target|path|htmlFor|for|issue|ticket|channel|tag|key)["']?\s*[:=]\s*\{?\s*["'`]$/i;
const COLOUR_WORD = /colou?r|\bhex\b|background|\bbg|fill|stroke|border|shadow|tint|accent|theme|palette|\bink|surface|foreground|primary|secondary|swatch|gradient|\b(?:light|dark|white|black|gr[ae]y)\b/i;

const NEAR = 600;

/**
 * The declaration a place of a style sheet stands in the value of: its property, or null when it is in a selector or between two.
 * `start` and `end` bound the sheet; in Sass by indents a line's end ends it too.
 */
export function declarationAt(text: string, pos: number, start = 0, end = text.length, lines = false): { prop: string; from: number; value: string } | null {
  let i = pos, depth = 0;
  const from = Math.max(start, pos - NEAR), to = Math.min(end, pos + NEAR);
  for (; i > from; i--) {
    const c = text[i - 1];
    if (c === ")") depth++; else if (c === "(") depth = Math.max(0, depth - 1);
    else if (c === "{" && text[i - 2] === "#") break; // #{$interpolated}
    else if (c === "{" || c === "}" || (c === ";" && !depth) || (lines && c === "\n") || (c === "/" && text[i - 2] === "*")) break;
  }
  let j = pos;
  for (; j < to; j++) { const c = text[j]; if (c === "{") return null; if (c === "}" || c === ";" || (lines && c === "\n")) break; }
  const m = /^\s*((?:--|\$|@)?[\w-]+)\s*:/.exec(text.slice(i, pos));
  return m?.[1] ? { prop: m[1], from: i + m[0].length, value: text.slice(i + m[0].length, j) } : null;
}
/** Inside quotes, or an address in `url(…)`. */
const quoted = (before: string): boolean => ((before.match(/"/g) ?? []).length % 2 === 1) || ((before.match(/'/g) ?? []).length % 2 === 1) || /url\([^)]*$/i.test(before);

export function coloursIn(text: string, lang: Lang, range: { from: number; to: number } = { from: 0, to: text.length }, partOf: (pos: number) => Part = () => "unknown", most = 500): Found[] {
  const out: Found[] = [];
  if (!holdsColours(lang)) return out;
  const styles = STYLES.has(lang), page = PAGES.has(lang), indents = lang === "sass", part = text.slice(range.from, range.to);
  /** The style block of a page `pos` is in. */
  const block = (pos: number): { start: number; end: number; script: boolean } | null => {
    const open = text.lastIndexOf("<style", pos), script = text.lastIndexOf("<script", pos), at = Math.max(open, script);
    if (at < 0) return null;
    const name = at === open ? "</style" : "</script", close = text.indexOf(name, at), start = text.indexOf(">", at) + 1;
    return start > 0 && start <= pos && (close < 0 || close >= pos) ? { start, end: close < 0 ? text.length : close, script: at === script } : null;
  };
  const inCode = (pos: number, said: string): boolean => {
    const line = text.lastIndexOf("\n", pos - 1) + 1, before = text.slice(Math.max(line, pos - 200), pos), kind = partOf(pos);
    if (kind === "code") return false;
    if (kind === "unknown" && !quoted(before) && (before.match(/`/g) ?? []).length % 2 === 0) return false;
    if (said[0] !== "#") return true;
    if (NOT_ONE.test(before)) return false;
    const alone = /["'`]$/.test(before) && /^["'`]/.test(text.slice(pos + said.length, pos + said.length + 1)), css = /[\w-]+\s*:\s*[^:;]*$|\b(?:solid|dashed|dotted|\dpx|%)\s*$|gradient\([^;]*$/i.test(before.replace(/^.*["'`]/, ""));
    if (!alone && !css) return false;
    // One short word given to something that does not say it takes a colour.
    if (alone && said.length <= 5 && /\w\(\s*["'`]$/.test(before) && !COLOUR_WORD.test(before)) return false;
    // Three or four digits alone read as a number, unless they are one digit again or something says "colour".
    return css || said.length > 5 || !/^#\d+$/.test(said) || /^#(\d)\1+$/.test(said) || COLOUR_WORD.test(before);
  };
  const inPage = (pos: number, said: string, word: boolean): boolean => {
    const b = block(pos);
    if (b) return b.script ? !word && inCode(pos, said) : inSheet(pos, word, b.start, b.end);
    const tag = text.lastIndexOf("<", pos), shut = text.lastIndexOf(">", pos - 1);
    if (tag < 0 || shut > tag || pos - tag > 4_000) return false;
    const m = /([\w:-]+)\s*=\s*(["'])([^"']*)$/.exec(text.slice(tag, pos));
    if (!m?.[1]) return false;
    const attr = m[1].replace(/^(?::|v-bind:|style:)/, ""), before = m[3] ?? "", end = text.indexOf(m[2] ?? '"', pos);
    if (attr.toLowerCase() === "style") { const d = declarationAt(text, pos, pos - before.length, end < 0 ? pos + said.length : end); return !!d && (!word || COLOUR_PROP.test(d.prop)); }
    return COLOUR_ATTR.test(attr) && !before.trim() && (word ? /^(?:fill|stroke|color|bgcolor|\w+-color)$/i.test(attr) : said.length > 5 || !/^#\d+$/.test(said) || !/^(?:content|value|text)$/i.test(attr));
  };
  const inSheet = (pos: number, word: boolean, start = 0, end = text.length): boolean => {
    const d = declarationAt(text, pos, start, end, indents);
    return !!d && !quoted(text.slice(d.from, pos)) && (!word || COLOUR_PROP.test(d.prop));
  };
  const add = (m: RegExpMatchArray, word: boolean) => {
    const from = range.from + (m.index ?? 0), said = m[0];
    if (out.length >= most || (word && !NAMED.has(said.toLowerCase()))) return;
    const kind = partOf(from);
    if (kind === "comment" || (kind === "unknown" && inNote(text, from, styles || page))) return;
    if (styles ? !inSheet(from, word) : page ? !inPage(from, said, word) : word || !inCode(from, said)) return;
    const read = readColour(said);
    if (read) out.push({ ...read, from, to: from + said.length, text: said });
  };
  for (const m of part.matchAll(HEX_OR_FN)) add(m, false);
  if (styles || page) for (const m of part.matchAll(WORD)) add(m, true);
  return out.sort((a, b) => a.from - b.from);
}
/** In a comment, for a text nothing else is known of. */
function inNote(text: string, pos: number, sheet: boolean): boolean {
  if (text.lastIndexOf("/*", pos) > text.lastIndexOf("*/", pos)) return true;
  const line = text.slice(text.lastIndexOf("\n", pos - 1) + 1, pos), at = line.search(/(?<!:)\/\//);
  return at >= 0 && (sheet ? !/url\(/i.test(line) : !quoted(line.slice(0, at)));
}

// ---------------------------------------------------------------- what it stands on

const TEXT_PROP = /^(?:color|fill|-webkit-text-fill-color|caret-?color)$/i, GROUND_PROP = /^background(?:-?color)?$/i;
export type Against = { colour: Read["colour"]; /** This colour is the text, or what is under it. */ role: "text" | "ground"; prop: string };
/** The other half of the pair in the same rule: the ground of a text's colour, or the text on a ground. `known`: what a variable is. */
export function against(text: string, at: { from: number; to: number }, known: (name: string) => Read["colour"] | undefined = () => undefined): Against | null {
  const line = /(?:^|[{};,(\n])\s*["']?((?:--|\$|@)?[\w-]+)["']?\s*:\s*[^:{};]*$/.exec(text.slice(Math.max(0, at.from - 300), at.from)), prop = line?.[1] ?? "";
  const role = TEXT_PROP.test(prop) ? "text" : GROUND_PROP.test(prop) ? "ground" : null;
  if (!role) return null;
  let start = at.from, end = at.to, depth = 0;
  for (; start > Math.max(0, at.from - 4_000); start--) { const c = text[start - 1]; if (c === "}") depth++; else if (c === "{" && !depth--) break; }
  depth = 0;
  for (; end < Math.min(text.length, at.to + 4_000); end++) { const c = text[end]; if (c === "{") depth++; else if (c === "}" && !depth--) break; }
  // What is nested in the rule is another part's.
  const own = `${text.slice(start, at.from)};${text.slice(at.to, end)}`.replace(/\/\*[\s\S]*?\*\//g, "").replace(/[^;{}]*\{[^{}]*\}/g, ";");
  let found: Against | null = null;
  for (const m of own.matchAll(/(?:^|[;,\n])\s*["']?([\w-]+)["']?\s*:\s*["'`]?([^;\n"'`]+)/g)) {
    const name = m[1] ?? "", value = (m[2] ?? "").replace(/!important/i, "").trim().replace(/,$/, "");
    if (!(role === "text" ? GROUND_PROP : TEXT_PROP).test(name)) continue;
    const variable = /^(?:var\(\s*(--[\w-]+)\s*\)|([$@][\w-]+))$/.exec(value), colour = variable ? known(variable[1] ?? variable[2] ?? "") : readColour(value)?.colour;
    if (colour) found = { colour, role, prop: name };
  }
  return found;
}
