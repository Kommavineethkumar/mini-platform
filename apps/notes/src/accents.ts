// Words found however their accents are typed: "cafe" finds "Café", and "são" finds "Sao". A letter with an accent is looked for as
// the letter alone. Scripts whose marks are part of
// the word (Tamil, Hindi, Arabic) are left as they are written. No view.

const ACCENTED = /[\u00c0-\u024f\u1e00-\u1eff]|[\u0300-\u036f]/, EACH = new RegExp(ACCENTED, "g");

let plain: Map<string, string> | undefined, dressed: Map<string, string> | undefined;
function tables(): { plain: Map<string, string>; dressed: Map<string, string> } {
  if (plain && dressed) return { plain, dressed };
  plain = new Map([["đ", "d"], ["ħ", "h"], ["ı", "i"], ["ł", "l"], ["ø", "o"], ["ŧ", "t"]]);
  for (const [from, to] of [[0xc0, 0x24f], [0x1e00, 0x1eff]] as const) for (let c = from; c <= to; c++) {
    const letter = String.fromCharCode(c), apart = letter.normalize("NFD");
    if (/^[a-z][\u0300-\u036f]+$/.test(apart)) plain.set(letter, apart.charAt(0));
  }
  dressed = new Map();
  for (const [letter, base] of plain) dressed.set(base, (dressed.get(base) ?? "") + letter);
  dressed.set("i", `${dressed.get("i") ?? ""}İ`);
  return { plain, dressed };
}

/** Text already in lower case with its accents off. As long as it was, but for an accent kept as a mark of its own after its letter: that goes. */
export function unaccent(low: string): string {
  if (!ACCENTED.test(low)) return low;
  const { plain } = tables();
  return low.replace(EACH, (c) => plain.get(c) ?? (c >= "\u0300" && c <= "\u036f" ? "" : c));
}

/** How a text is searched: in lower case and without accents. */
export const folded = (s: string): string => unaccent(s.toLowerCase());

const WORD = /["“”]([^"“”]+)(?:["“”]|$)|\S+/g;
/** What a search asks for, folded: each word, and words in quotation marks as they stand together (`"south wall"`), also before the second mark is typed. */
export function searchTerms(query: string): string[] {
  const out: string[] = [];
  for (const m of query.matchAll(WORD)) {
    const t = folded((m[1] ?? m[0]).trim().replace(/\s+/g, " "));
    if (t) out.push(t);
  }
  return out;
}

/** The search without its quotation marks: every word for itself. */
export const unquoted = (query: string): string => query.replace(/["“”]/g, " ").trim().replace(/\s+/g, " ");

/** A pattern (to be used with the flag "i") that finds folded `term` in a text as it is written. */
export function asWritten(term: string): string {
  const { dressed } = tables();
  let out = "";
  for (const c of term) {
    const more = dressed.get(c);
    // An accent kept as a mark of its own after its letter goes with it, so the whole letter is marked.
    out += more ? `[${c}${more}][\\u0300-\\u036f]*` : c.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  }
  return out;
}

/** Splits a text at every place one of `terms` stands (odd pieces are the found ones); null with nothing to find. */
export const termsPattern = (terms: readonly string[]): RegExp | null => (terms.length ? new RegExp(`(${terms.map(asWritten).join("|")})`, "gi") : null);
