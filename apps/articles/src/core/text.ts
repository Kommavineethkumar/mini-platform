// Turning what a site sends into plain words: entities, tags, cutting. No DOM (the worker has none), and every loop is linear in what
// it is given, because it is a stranger's text. Pure, no imports.

const LATIN1 = "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml";
const NAMED = new Map<string, string>([
  ["amp", "&"], ["lt", "<"], ["gt", ">"], ["quot", '"'], ["apos", "'"],
  ["ndash", "\u2013"], ["mdash", "\u2014"], ["lsquo", "\u2018"], ["rsquo", "\u2019"], ["sbquo", "\u201a"], ["ldquo", "\u201c"], ["rdquo", "\u201d"], ["bdquo", "\u201e"],
  ["hellip", "\u2026"], ["bull", "\u2022"], ["dagger", "\u2020"], ["Dagger", "\u2021"], ["permil", "\u2030"], ["prime", "\u2032"], ["Prime", "\u2033"], ["lsaquo", "\u2039"], ["rsaquo", "\u203a"],
  ["euro", "\u20ac"], ["trade", "\u2122"], ["ensp", "\u2002"], ["emsp", "\u2003"], ["thinsp", "\u2009"], ["zwnj", "\u200c"], ["zwj", "\u200d"], ["lrm", "\u200e"], ["rlm", "\u200f"],
  ["larr", "\u2190"], ["uarr", "\u2191"], ["rarr", "\u2192"], ["darr", "\u2193"], ["harr", "\u2194"], ["minus", "\u2212"], ["infin", "\u221e"], ["asymp", "\u2248"], ["ne", "\u2260"], ["le", "\u2264"], ["ge", "\u2265"], ["radic", "\u221a"], ["sum", "\u2211"],
  ["OElig", "\u0152"], ["oelig", "\u0153"], ["Scaron", "\u0160"], ["scaron", "\u0161"], ["Yuml", "\u0178"], ["fnof", "\u0192"], ["circ", "\u02c6"], ["tilde", "\u02dc"], ["hearts", "\u2665"], ["check", "\u2713"],
  ["alpha", "\u03b1"], ["beta", "\u03b2"], ["gamma", "\u03b3"], ["delta", "\u03b4"], ["epsilon", "\u03b5"], ["lambda", "\u03bb"], ["mu", "\u03bc"], ["pi", "\u03c0"], ["sigma", "\u03c3"], ["theta", "\u03b8"], ["omega", "\u03c9"], ["Delta", "\u0394"], ["Sigma", "\u03a3"], ["Omega", "\u03a9"],
  ...LATIN1.split(" ").map((name, i) => [name, String.fromCharCode(160 + i)] as [string, string]),
]);

/** Windows-1252 0x80 to 0x9F: sites write &#146; for an apostrophe, and browsers read it so. */
export const CP1252 = "\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178";

function codePoint(n: number): string {
  if (n >= 0x80 && n < 0xa0) return CP1252.charAt(n - 0x80);
  if (!(n > 0 && n <= 0x10ffff) || (n >= 0xd800 && n < 0xe000)) return "\ufffd";
  if (n < 32 && n !== 9 && n !== 10 && n !== 13) return "";
  return String.fromCodePoint(n);
}

/**
 * Entities as their characters: the named ones HTML has and feeds use, and numbers. A name we do not know stays as it is written, so
 * nothing a document declares for itself is ever put in (a "billion laughs" stays one line).
 */
export function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(?:#(\d{1,8})|#x([0-9a-f]{1,8})|([a-z][a-z0-9]{1,11}));/gi, (whole, dec: string | undefined, hex: string | undefined, name: string | undefined) =>
    dec ? codePoint(Number(dec)) : hex ? codePoint(Number.parseInt(hex, 16)) : (NAMED.get(name ?? "") ?? NAMED.get((name ?? "").toLowerCase()) ?? whole));
}

export const escapeHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The longest tag read with care for quotes; past it a tag ends at the first ">". */
const TAG_MAX = 64_000;

/** Where the tag that starts at `from` ends: the index of its ">", seeing past one inside quotes. -1 when there is none. */
export function tagEnd(s: string, from: number): number {
  const first = s.indexOf(">", from);
  if (first < 0) return -1;
  // A quote opens a value only after "=": one in the middle of a broken tag is just a character.
  let quote = 0, equals = false;
  const stop = Math.min(s.length, from + TAG_MAX);
  for (let i = from; i < stop; i++) {
    const c = s.charCodeAt(i);
    if (quote) { if (c === quote) quote = 0; continue; }
    if (c === 62) return i;
    if ((c === 34 || c === 39) && equals) quote = c;
    if (c > 32) equals = c === 61;
  }
  return first;
}

/** Elements whose text is not for reading. */
const SILENT = new Set(["script", "style", "noscript", "template", "svg", "iframe", "object", "head"]);
/** Elements that do not end a word: "<b>re</b>read" is one. */
const INLINE = new Set(["a", "abbr", "b", "bdi", "bdo", "cite", "code", "del", "dfn", "em", "font", "i", "ins", "kbd", "mark", "q", "s", "samp", "small", "span", "strong", "sub", "sup", "time", "tt", "u", "var", "wbr"]);

/** HTML as one line of plain text: no tags, entities as characters, white space folded. */
export function plainText(html: string): string {
  let out = "", at = 0;
  while (at < html.length) {
    const lt = html.indexOf("<", at);
    if (lt < 0) { out += html.slice(at); break; }
    const next = html.charCodeAt(lt + 1);
    const tag = (next >= 65 && next <= 90) || (next >= 97 && next <= 122) || next === 47 || next === 33 || next === 63;
    if (!tag) { out += html.slice(at, lt + 1); at = lt + 1; continue; } // "5 < 6"
    out += html.slice(at, lt);
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      if (end < 0) break;
      at = end + 3;
      continue;
    }
    const end = tagEnd(html, lt + 1);
    if (end < 0) break; // cut in the middle of a tag
    const name = /^\/?([a-z][a-z0-9]*)/i.exec(html.slice(lt + 1, lt + 24))?.[1]?.toLowerCase() ?? "";
    at = end + 1;
    if (!INLINE.has(name)) out += " ";
    if (next !== 47 && SILENT.has(name) && html.charCodeAt(end - 1) !== 47) {
      const close = new RegExp(`</${name}`, "gi");
      close.lastIndex = at;
      const m = close.exec(html);
      if (!m) break;
      at = m.index;
    }
  }
  return fold(decodeEntities(out));
}

const TITLE_TAG = /<\/?(?:a|abbr|b|big|br|cite|code|del|div|em|font|h[1-6]|i|img|ins|kbd|mark|p|q|s|small|span|strong|sub|sup|tt|u|wbr)(?:\s[^<>]*)?\/?>/gi;

/** A title that may hold a little HTML. Only formatting is taken out, so a post about "the <title> tag" keeps its name. */
export const titleText = (s: string): string => fold(decodeEntities(s.slice(0, 4000).replace(TITLE_TAG, (t) => (/^<\/?(?:br|div|h|p)/i.test(t) ? " " : ""))));

/** One line: control characters and runs of white space become one space, and characters that turn text around are left out. */
export const fold = (s: string): string => s.replace(/[\u200b\u202a-\u202e\u2066-\u2069\ufeff\u00ad]/g, "").replace(/[\s\p{Cc}]+/gu, " ").trim();

/** At most `max` characters, cut between words, with "…" when something was cut. */
export function cutAtWord(s: string, max: number): string {
  if (s.length <= max) return s;
  let cut = s.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  if (space > max * 0.6) cut = cut.slice(0, space); // text without spaces (Chinese, Japanese) is cut where it is
  return `${cut.replace(/[\ud800-\udbff]$/, "").replace(/[\s,;:.\u2026\u2013\u2014-]+$/, "")}…`;
}
