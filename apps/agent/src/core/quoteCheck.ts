// Whether a passage really stands in a source's own text. A model can quote words nobody wrote, so an answer that shows a
// quote as backed has to look for it on the device first (compare.ts). Pure: text in, an answer out, nothing opened or sent.
//
// Copies of one passage differ in ways that change no word: curly or straight quotes, the kind of dash, a soft hyphen, a word
// broken over two lines of a PDF, a line break where there was a space. Those are folded on both sides. A changed letter, a
// left-out word or two passages joined into one is not found, on purpose.

// biome-ignore lint/suspicious/noMisleadingCharacterClass: single characters that are not seen, not a joined emoji
const UNSEEN = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;

/** Text with everything folded that says how a passage was set, never what it says. */
export function foldText(s: string): string {
  return s
    .normalize("NFKC")
    .replace(UNSEEN, "")
    // Marks a note or a page's text writes around words: **bold**, __bold__, `code` and [words](address).
    .replace(/\[([^[\]\n]{1,300})\]\((?:https?:\/\/|\/|#)[^\s()]*\)/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/[\u2018\u2019\u201a\u201b\u2032\u00b4]/g, "'")
    .replace(/[\u201c-\u201f\u2033\u00ab\u00bb]|''/g, "\"")
    .replace(/[\u2010-\u2015\u2212\u2043]/g, "-")
    .replace(/\s*-[\s-]*/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** A word broken over two lines loses its hyphen: "infor-" and "mation" on the next line. Only a small letter carries a word on. */
const mendBreaks = (s: string): string => s.replace(/(\p{L})(?:-|\u2010|\u00ad)[^\S\n]*\r?\n\s*(?=\p{Ll})/gu, "$1");

/** Scripts written without spaces between words: there an edge inside a run of letters is no half word. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const joins = (a: string | undefined, b: string | undefined): boolean =>
  !!a && !!b && /[\p{L}\p{N}]/u.test(a) && /[\p{L}\p{N}]/u.test(b) && !UNSPACED.test(a) && !UNSPACED.test(b);

/** Where `want` stands in `have` as whole words, or -1. "art" does not stand in "party", nor "42" in "1423". */
function wholeAt(have: string, want: string): number {
  for (let at = have.indexOf(want); at >= 0; at = have.indexOf(want, at + 1)) {
    const end = at + want.length;
    if (!joins(have[at - 1], want[0]) && !joins(want[want.length - 1], have[end])) return at;
  }
  return -1;
}

/** The quote as a model may hand it over: without the marks around it, or the dots that say it was cut. */
function wantedForms(quote: string): string[] {
  const folded = foldText(quote);
  const bare = folded.replace(/^(?:"|'|\.{3}|\s)+/, "").replace(/(?:"|'|\.{3}|\s)+$/, "");
  const open = bare.replace(/[.,;:]+$/, "");
  return [...new Set([folded, bare, open])].filter((q) => (q.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 2);
}

/** The heading each page of a PDF has in the text the Agent is given (composerAdd.ts `pdfAttachText`). */
const PAGE_HEAD = /^\[Page (\d{1,6})(?: \([^\]\n]*\))?\][^\S\n]*$/gm;

/** The text without its page headings, and where in the folded text each page starts: a passage may run over a page's end. */
function pagesOf(text: string, fold: (s: string) => string): { have: string; starts: { at: number; page: number }[] } {
  const starts: { at: number; page: number }[] = [];
  let have = "", from = 0, page: number | undefined;
  const add = (part: string) => {
    const t = fold(part);
    if (!t) return;
    if (have) have += " ";
    if (page !== undefined) starts.push({ at: have.length, page });
    have += t;
  };
  for (const m of text.matchAll(PAGE_HEAD)) {
    add(text.slice(from, m.index));
    from = m.index + m[0].length;
    page = Number(m[1]);
  }
  add(text.slice(from));
  return { have, starts };
}

export interface QuoteFound { /** The page of a PDF it starts on, when the text says where its pages begin. */ page?: number }

/** A source's text made ready once, for looking up many quotes. `paged`: its "[Page 3]" lines are headings, not words. */
export function quoteFinder(text: string, paged = false): (quote: string) => QuoteFound | null {
  const read = (s: string) => (paged ? pagesOf(s, foldText) : { have: foldText(s), starts: [] });
  const whole = read(text);
  const mended = mendBreaks(text);
  const forms = mended === text ? [whole] : [whole, read(mended)];
  return (quote) => {
    for (const want of wantedForms(quote)) {
      for (const { have, starts } of forms) {
        const at = wholeAt(have, want);
        if (at < 0) continue;
        const page = starts.filter((s) => s.at <= at).pop()?.page;
        return page ? { page } : {};
      }
    }
    return null;
  };
}
