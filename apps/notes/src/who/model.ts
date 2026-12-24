// "Give a to-do to a teammate" (labs, `labsTodoWho`), the rules: who a to-do line names, what a person's own typing gave to
// whom, and the words the one who is named is told. Pure, no view here. docs/design/note-todo-people.md.
//
// The note's text is the only place it is kept: "- [ ] Send the deck @Priya" is what every app and an older Notes read. A name
// is a teammate's when it is their whole name after "@", or a first name that only one of them has.
import { mentionToken } from "@mini/sdk/conversations";
import { userAddress } from "@mini/types";
import { shortHash } from "@mini/types/itemDiscussion";
import { TASK_LINE, scanLines } from "../core";
import { nameOf, type Author } from "../comments/model";
import { plainWords } from "../todos/model";

/** `me`: the person here. */
export interface Mate extends Author { me: boolean }
/** Where a teammate is named in some words: the "@" and the name, `at` to `end`. */
export interface Named { who: Mate; at: number; end: number }

const fold = (s: string): string => s.normalize("NFC").toLocaleLowerCase();
/** Code and web addresses name nobody. As long as the text, so a place in one is the same place in the other. */
const words = (text: string): string => text.replace(/(`+)[\s\S]*?\1/g, (m) => " ".repeat(m.length)).replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, (m) => " ".repeat(m.length));
const ENDS = /^(?:$|[\s.,!?;:)\]'’*_~])/;

/** Everyone `text` names, in order. A name that fits two people is nobody's: it is not guessed whose it is. */
export function namedIn(text: string, people: readonly Mate[]): Named[] {
  if (!text.includes("@") || !people.length) return [];
  const out: Named[] = [], said = words(text), known = people.map((who) => ({ who, name: fold(nameOf(who)) }));
  for (const m of said.matchAll(/(^|[\s([*_~])@(?=\p{L})/gu)) {
    const at = (m.index ?? 0) + (m[1] ?? "").length, rest = fold(said.slice(at + 1));
    let fits: Mate[] = [], long = 0;
    for (const { who, name } of known) {
      if (name.length < long || !rest.startsWith(name) || !ENDS.test(rest.slice(name.length))) continue;
      if (name.length > long) { fits = []; long = name.length; }
      fits.push(who);
    }
    if (!fits.length) {
      const first = /^[\p{L}\p{M}\p{N}_-]+/u.exec(rest)?.[0] ?? "";
      if (first && ENDS.test(rest.slice(first.length))) { fits = known.filter((k) => k.name.split(" ")[0] === first).map((k) => k.who); long = first.length; }
    }
    const [who] = fits;
    if (who && fits.length === 1) out.push({ who, at, end: at + 1 + long });
  }
  return out;
}

export interface Line { /** 0-based. */ line: number; /** The words after the box, as written. */ text: string }
/** The words of an open to-do line, or null for any other line. */
export function openWords(line: string): string | null {
  const m = TASK_LINE.exec(line.replace(/\r$/, ""));
  return m?.[2] === " " ? (m[3] ?? "").slice(1).trim() || null : null;
}
/** Every open to-do of the note, code left out. */
export const openLines = (note: string): Line[] => (note.includes("[ ]") ? scanLines(note).flatMap(({ text, code }, line) => { const w = code ? null : openWords(text); return w ? [{ line, text: w }] : []; }) : []);
/** The open to-dos of the note that name the person here. */
export const mineIn = (note: string, people: readonly Mate[]): Line[] => (note.includes("@") ? openLines(note).filter((l) => namedIn(l.text, people).some((n) => n.who.me)) : []);
/** "2 to-dos here are yours". */
export const yoursWords = (n: number): string => (n === 1 ? "1 to-do here is yours" : `${n.toLocaleString("en-US")} to-dos here are yours`);

// ---------------------------------------------------------------- what this person's typing gave

/** A to-do this person gave somebody by typing: the words of its line as they stand now. */
export interface Gift { who: Author; text: string }

/** The whole lines in which two texts differ. */
function changed(was: string, now: string): { was: string[]; now: string[] } {
  const most = Math.min(was.length, now.length);
  let a = 0, z = 0;
  while (a < most && was.charCodeAt(a) === now.charCodeAt(a)) a++;
  while (z < most - a && was.charCodeAt(was.length - 1 - z) === now.charCodeAt(now.length - 1 - z)) z++;
  const from = a ? now.lastIndexOf("\n", a - 1) + 1 : 0;
  const cut = (s: string) => { const end = s.indexOf("\n", s.length - z); return s.slice(from, end < 0 ? s.length : end).split("\n"); };
  return { was: cut(was), now: cut(now) };
}

/**
 * What this person has given, after their typing made `was` into `now`. One they gave before follows its line while that is
 * written on, and goes with the name. `gives`: the change may give something. Pasted, dropped and undone lines do not, and
 * neither do several lines at once: words that are only moved tell nobody.
 */
export function follow(was: string, now: string, had: readonly Gift[], people: readonly Mate[], gives: boolean): Gift[] {
  if (was === now || !(had.length || now.includes("@"))) return [...had];
  const at = changed(was, now), before = at.was.flatMap((l) => openWords(l) ?? []), after = at.now.flatMap((l) => openWords(l) ?? []);
  const free = [...after], out: Gift[] = [];
  const names = (text: string, id: string) => namedIn(text, people).some((n) => n.who.id === id);
  for (const g of had) {
    if (!before.includes(g.text)) { out.push(g); continue; }
    const text = after.includes(g.text) ? g.text : free.find((t) => names(t, g.who.id));
    if (text !== undefined) out.push({ ...g, text });
  }
  if (!gives || at.now.length > 2) return out;
  for (const who of new Map(after.flatMap((t) => namedIn(t, people)).map((n) => [n.who.id, n.who])).values()) {
    const more = after.filter((t) => names(t, who.id)).length - before.filter((t) => names(t, who.id)).length;
    if (who.me || more <= 0) continue;
    const { me: _, ...author } = who;
    for (const text of after.filter((t) => names(t, who.id) && !before.includes(t) && !out.some((g) => g.who.id === who.id && g.text === t)).slice(-more)) out.push({ who: author, text });
  }
  return out;
}

/** A to-do by its words alone, without names, capitals and spaces: what it is told under, once, and what a link finds it by. */
export const markOf = (text: string): string => shortHash(plainWords(text).replace(/(^|\s)@\S+/g, " ").toLocaleLowerCase().replace(/\s+/g, " ").trim());
/** The to-do a link leads to: the one with these words, else one of the reader's own. */
export const lineFor = (note: string, mark: string, people: readonly Mate[]): Line | undefined => openLines(note).find((l) => markOf(l.text) === mark) ?? mineIn(note, people)[0];

/** The words of the to-do with `who` as a true mention, for `wordsNaming`. */
export function told(text: string, who: Author, people: readonly Mate[]): string {
  const said = plainWords(text), to = userAddress(who.id);
  let out = said;
  if (to) for (const n of namedIn(said, people).filter((x) => x.who.id === who.id).reverse()) out = out.slice(0, n.at) + mentionToken(to) + out.slice(n.end);
  return out;
}
