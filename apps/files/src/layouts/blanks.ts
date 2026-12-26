// Folder layouts (Labs): the words in names that change each time. Finds them by comparing a folder's name with the ones beside it,
// takes them out of names and texts, and puts new ones in. Pure.
import { dateName, dateSource, findDates, type DateForm } from "./dates";

/** How a blank's words stand in one place: "harbour-cafe" is “Harbour cafe” in small letters with dashes. */
export interface Style { letters?: "lower" | "upper" | "title"; join?: string }
/** A piece of a name or a text: words that stay, or a blank. */
export type Part = string | { blank: string; as?: Style };
/** Words that change. With a `form` they are a date, written that way. */
export interface Blank extends Partial<DateForm> { id: string; name: string; /** What it was in the folder the layout came from. */ example: string }

export const LIMITS = { blanks: 8, name: 40, value: 120 };

/** Written without spaces between words, so a neighbouring letter says nothing about where a word ends. */
const RUN_ON = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const LETTER = /[\p{L}\p{M}]/u, DIGIT = /\p{N}/u, BETWEEN = "[\\s\\-_.]+";
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordsOf = (text: string) => text.split(/[\s\-_.]+/u).filter(Boolean);

export function styled(value: string, as: Style | undefined): string {
  if (!as) return value;
  const words = wordsOf(value), text = as.join === undefined ? value : words.join(as.join);
  return as.letters === "lower" ? text.toLowerCase() : as.letters === "upper" ? text.toUpperCase()
    : as.letters === "title" ? text.replace(/(^|[\s\-_.])(\p{L})/gu, (_, before: string, first: string) => before + first.toUpperCase()) : text;
}
const STYLES: Style[] = [undefined, "-", "_", ".", "", " "].flatMap((join) => ([undefined, "lower", "upper", "title"] as const).map((letters) => ({ ...(letters ? { letters } : {}), ...(join === undefined ? {} : { join }) })));
/** The style that turns `value` into exactly `text`, or nothing: then they are other words. */
const styleOf = (value: string, text: string): Style | undefined => STYLES.find((as) => styled(value, as) === text);

/** Whether a word may end between these two characters. */
function parted(inside: string, outside: string | undefined, date: boolean): boolean {
  if (!outside) return true;
  if (DIGIT.test(inside) && DIGIT.test(outside)) return false;
  if (!LETTER.test(outside) && !DIGIT.test(outside)) return true;
  return RUN_ON.test(inside) || RUN_ON.test(outside) || (date && DIGIT.test(inside));
}

export interface Changing extends Pick<Blank, "id" | "form"> { value: string }

/** Where `words` stand in `text`. In a `text` that is read, not a name, small letters are only taken where several words agree. */
function places(text: string, words: Changing, prose: boolean): { from: number; to: number; as?: Style }[] {
  const { value, form } = words, date = !!form, pieces = wordsOf(value), out: { from: number; to: number; as?: Style }[] = [];
  if (value.length < (prose ? 3 : 1) || !pieces.length) return out;
  const find = new RegExp(date ? escaped(value) : pieces.map(escaped).join(pieces.length > 1 ? `(?:${BETWEEN}|)` : ""), "giu");
  for (const hit of text.matchAll(find)) {
    const from = hit.index, to = from + hit[0].length, chars = [...hit[0]];
    if (!parted(chars[0] ?? "", [...text.slice(Math.max(0, from - 2), from)].at(-1), date) || !parted(chars.at(-1) ?? "", [...text.slice(to, to + 2)][0], date)) continue;
    // The year in 2026-03-14 belongs to that day, not to the folder's year.
    if (date && (/\d[-./]$/.test(text.slice(0, from)) || /^[-./](?:0[1-9]|1[0-2])(?!\d)/.test(text.slice(to)))) continue;
    if (hit[0] === value) { out.push({ from, to }); continue; }
    const as = date ? undefined : styleOf(value, hit[0]);
    if (as && (!prose || as.letters === "upper" || pieces.length > 1)) out.push({ from, to, as });
  }
  return out;
}

/** `text` with the words of `blanks` taken out, the longest first. */
export function cut(text: string, blanks: readonly Changing[], prose = false): Part[] {
  let parts: Part[] = [text];
  for (const one of [...blanks].sort((a, b) => b.value.length - a.value.length)) {
    parts = parts.flatMap((part) => {
      if (typeof part !== "string") return [part];
      const out: Part[] = [];
      let at = 0;
      for (const { from, to, as } of places(part, one, prose)) { if (from > at) out.push(part.slice(at, from)); out.push({ blank: one.id, ...(as ? { as } : {}) }); at = to; }
      if (at < part.length) out.push(part.slice(at));
      return out;
    });
  }
  return parts;
}
export const blanksIn = (parts: readonly Part[]): string[] => parts.flatMap((part) => typeof part === "string" ? [] : [part.blank]);
/** The words again, with new ones in the blanks. */
export const fill = (parts: readonly Part[], value: (blank: string) => string): string => parts.map((part) => typeof part === "string" ? part : styled(value(part.blank), part.as)).join("");

// ---------------------------------------------------------------- what a folder's name says

interface Piece { text: string; date?: DateForm }
/** “Acme, website 2026” is three pieces: two of words and a year. */
function piecesOf(name: string, langs: readonly string[]): Piece[] {
  const out: Piece[] = [];
  const words = (text: string) => {
    for (const piece of text.split(/\s+[-–—|]\s+|\s*[,;()[\]+&]\s*|_{1,}/u)) {
      const clean = piece.replace(/^[\s\-–—_.]+|[\s\-–—_.]+$/gu, "");
      if (clean) out.push({ text: clean });
    }
  };
  let at = 0;
  for (const { at: from, text, form, lang } of findDates(name, langs)) { words(name.slice(at, from)); out.push({ text, date: { form, ...(lang ? { lang } : {}) } }); at = from + text.length; }
  words(name.slice(at));
  return out;
}
const shapeOf = (pieces: readonly Piece[]) => pieces.map((p) => p.date?.form ?? "words").join(" ");
const same = (a: string | undefined, b: string | undefined) => a?.toLowerCase() === b?.toLowerCase();

/** “Clients” holds clients: what one of them is called. */
const KINDS: [RegExp, string][] = [
  [/^(clients?|customers?|accounts?)$/i, "Client"], [/^(projects?|jobs?|work)$/i, "Project"], [/^(trips?|travels?|holidays?|vacations?)$/i, "Place"], [/^(events?|weddings?|shoots?)$/i, "Event"],
  [/^(courses?|classes)$/i, "Course"], [/^(cases?|matters?)$/i, "Case"], [/^(people|team|staff)$/i, "Person"], [/^(properties|houses?|homes?)$/i, "Property"], [/^(suppliers?|vendors?)$/i, "Supplier"],
];
const wordFor = (parent: string): string => {
  for (const word of wordsOf(parent).reverse()) { const found = KINDS.find(([kind]) => kind.test(word)); if (found) return found[1]; }
  return "Name";
};

const whyOf = ({ other, pieces }: { other: string; pieces: readonly Piece[] }, i: number) => pieces.length > 1 ? `“${pieces[i]?.text}” in “${other}”` : `The folder beside it is “${other}”`;

export interface Offer extends Partial<DateForm> { value: string; name: string; /** Taken without asking: folders beside it show that it changes. */ on: boolean; why: string }

/**
 * The words in `name` that are likely to be others next time. `beside` are the names of the folders next to it; the ones written the same
 * way ("Harbour cafe 2026", "North bakery 2025") show which words change and which are always there.
 */
export function offerBlanks(name: string, beside: readonly string[], parent: string, langs: readonly string[] = ["en"]): Offer[] {
  const mine = piecesOf(name, langs), shape = shapeOf(mine);
  const like = beside.filter((other) => !same(other, name)).map((other) => ({ other, pieces: piecesOf(other, langs) })).filter(({ pieces }) => shapeOf(pieces) === shape);
  const out: Offer[] = [], used = new Set<string>();
  const call = (word: string) => { let free = word; for (let n = 2; used.has(free); n++) free = `${word} ${n}`; used.add(free); return free; };
  const texts = mine.filter((piece) => !piece.date).length;
  for (const [i, piece] of mine.entries()) {
    if (piece.date) {
      const other = like.find(({ pieces }) => !same(pieces[i]?.text, piece.text));
      out.push({ value: piece.text, name: call(dateName(piece.date)), ...piece.date, on: true, why: other ? whyOf(other, i) : "A date usually changes" });
      continue;
    }
    const others = like.map(({ pieces }) => pieces[i]?.text ?? "");
    if (!like.length) {
      // Alone, a name without a date is all blank: the next folder cannot have the same one.
      out.push({ value: piece.text, name: call(texts === 1 ? wordFor(parent) : "Name"), on: mine.length === 1, why: mine.length === 1 ? "The name of the folder itself" : "Tick it if it changes" });
      continue;
    }
    if (others.every((other) => same(other, piece.text))) continue;
    // Words most of them share at the start or the end are part of the layout: “Trip to Lisbon”, “Trip to Oslo”.
    let words = piece.text.split(/\s+/u);
    const all = others.map((other) => other.split(/\s+/u)), half = Math.max(1, Math.ceil(all.length / 2));
    let front = 0, back = 0;
    while (front < words.length - 1 && all.filter((o) => o.length > front + 1 && words.slice(0, front + 1).every((w, k) => same(w, o[k]))).length >= half) front++;
    words = words.slice(front);
    while (back < words.length - 1 && all.filter((o) => o.length > back + 1 && same(o.at(-1 - back), words.at(-1 - back))).length >= half) back++;
    const value = back ? words.slice(0, -back).join(" ") : words.join(" ");
    const other = like.find(({ pieces }) => !same(pieces[i]?.text, piece.text));
    out.push({ value, name: call(out.some((o) => !o.form) ? "Name" : wordFor(parent)), on: true, why: other ? whyOf(other, i) : "" });
  }
  return out;
}

/** What the blanks of a layout are in `name`, when it was made the way `parts` says: “Harbour cafe 2026” gives Client and Year back. */
export function valuesIn(parts: readonly Part[], blanks: readonly Blank[], name: string): Record<string, string> | undefined {
  const order: string[] = [];
  const source = parts.map((part) => {
    if (typeof part === "string") return escaped(part);
    const blank = blanks.find((b) => b.id === part.blank);
    order.push(part.blank);
    return `(${blank?.form ? dateSource({ form: blank.form, lang: blank.lang }) : ".+?"})`;
  }).join("");
  const hit = new RegExp(`^${source}$`, "iu").exec(name);
  if (!hit) return undefined;
  const out: Record<string, string> = {};
  for (const [i, id] of order.entries()) out[id] ??= hit[i + 1] ?? "";
  return out;
}
