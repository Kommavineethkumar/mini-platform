// The words in a piece of HTML somebody else made: a field of an Anki card, a step of a recipe. Nothing in it is run, opened or
// fetched; tags are taken off and breaks become line breaks. One pass from front to back, so a damaged or hostile text costs no
// more than its length. Pure, and it needs no window.

const NAMED: Record<string, string> = Object.assign(Object.create(null) as Record<string, string>, {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", sbquo: "‚", ldquo: "“", rdquo: "”",
  bdquo: "„", bull: "•", euro: "€", trade: "™", larr: "←", rarr: "→", frasl: "⁄", ensp: " ", emsp: " ", thinsp: " ", zwnj: "", zwj: "", OElig: "Œ", oelig: "œ",
  frac13: "⅓", frac23: "⅔", frac15: "⅕", frac18: "⅛", frac38: "⅜", frac58: "⅝", frac78: "⅞",
});
// The names of the characters from 160 to 255, in order.
"nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml"
  .split(" ").forEach((name, i) => { NAMED[name] = String.fromCharCode(160 + i); });

/** `&amp;`, `&#233;` and `&#xE9;` as the characters they stand for. One that is not known stays as it is written. */
export const unescapeHtml = (text: string): string => text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]{1,8}));/g, (whole, dec?: string, hex?: string, name?: string) => {
  if (name !== undefined) return NAMED[name] ?? whole;
  const code = dec === undefined ? Number.parseInt(hex ?? "", 16) : Number(dec);
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : whole;
});

/** What a browser puts on lines of its own. */
const BLOCK = /^\/?(?:p|div|li|ul|ol|tr|table|h[1-6]|hr|blockquote|section|article|dt|dd|pre)$/;
/** What it never shows, content and all. */
const UNSEEN = new Set(["script", "style", "template", "noscript", "head", "title"]);

/** Whether this looks like HTML rather than plain words that hold a "<". */
export const looksLikeHtml = (text: string): boolean => /<\/?[a-z][a-z0-9]*[\s/>]|&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]{1,7});/i.test(text);

export function htmlText(html: string): string {
  let out = "", i = 0;
  // Spaces and line breaks in the source are one space, as a browser shows them.
  const words = (from: number, to: number): void => { out += unescapeHtml(html.slice(from, to).replace(/[ \t\r\n\f]+/g, " ")); };
  while (i < html.length) {
    const open = html.indexOf("<", i);
    if (open < 0) break;
    const comment = html.startsWith("<!--", open);
    if (!comment && !/[a-z/!?]/i.test(html.charAt(open + 1))) { words(i, open + 1); i = open + 1; continue; }
    const mark = comment ? "-->" : ">", end = html.indexOf(mark, open + 1);
    // A tag that never closes: the rest is words.
    if (end < 0) break;
    words(i, open);
    i = end + mark.length;
    if (comment) continue;
    const name = /^\/?[a-z][a-z0-9]*/i.exec(html.slice(open + 1, open + 14))?.[0].toLowerCase() ?? "";
    // The end of one block and the start of the next are one line break; each <br> is one of its own.
    if (name === "br" || (BLOCK.test(name) && !out.endsWith("\n") && !out.endsWith("\n "))) out += "\n";
    if (UNSEEN.has(name)) {
      const close = closing(html, name, i);
      if (close < 0) return tidy(out);
      i = close;
    }
  }
  words(i, html.length);
  return tidy(out);
}

/** Where `</name` begins, whatever its case, or -1. */
function closing(html: string, name: string, from: number): number {
  const find = new RegExp(`</${name}`, "gi");
  find.lastIndex = from;
  return find.exec(html)?.index ?? -1;
}

const tidy = (text: string): string => text.replace(/\u00a0/g, " ").split("\n").map((l) => l.replace(/ +/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
