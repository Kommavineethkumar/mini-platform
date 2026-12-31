// Finding someone by what is typed. Pure.
import type { Contact } from "../types";
import { byName, fold, nameWords, phoneKey, plainDigits } from "./keys";

/** Lower is better. A word takes the best place it is found in; places outside the name come after all of the name's. */
const RANK = { nameStart: 0, nameWord: 1, name: 2, nickname: 3, other: 5, about: 9 } as const;

/** What is searched, folded once per person. */
interface Row { name: string; nameWords: string[]; nickname: string; others: string[]; digits: string[]; phones: string[]; about: string }

const folded = (c: Contact): Row => ({
  name: fold(c.name).trim(),
  nameWords: nameWords(c.name),
  nickname: fold(c.nickname ?? ""),
  others: [c.company ?? "", c.role ?? "", ...c.tags, ...c.emails.map((d) => d.value), ...c.addresses.map((d) => d.value)].map(fold),
  digits: c.phones.map((d) => plainDigits(d.value).replace(/\D/g, "")),
  phones: c.phones.map((d) => d.value),
  about: fold(c.about ?? ""),
});

// Every key typed looks through everyone again. A card is a new object when it changes, so what was worked out from one, and the
// order of a list of them, holds until then.
const rows = new WeakMap<Contact, Row>(), sorted = new WeakMap<readonly Contact[], Contact[]>();
function rowOf(c: Contact, named = ""): Row {
  let row = rows.get(c);
  if (!row) { row = folded(c); rows.set(c, row); }
  return named ? { ...row, about: `${row.about}\n${fold(named)}` } : row;
}
function inOrder(people: readonly Contact[]): Contact[] {
  let all = sorted.get(people);
  if (!all) { all = byName(people); sorted.set(people, all); }
  return all;
}

/** Where a word is found, or -1. A starting match beats one inside by one. */
function rankOf(row: Row, word: string): number {
  if (row.name.startsWith(word)) return RANK.nameStart;
  if (row.nameWords.some((w) => w.startsWith(word))) return RANK.nameWord;
  if (row.name.includes(word)) return RANK.name;
  if (row.nickname.includes(word)) return RANK.nickname + (row.nickname.startsWith(word) ? 0 : 1);
  const other = row.others.filter((text) => text.includes(word));
  if (other.length) return RANK.other + (other.some((text) => text.startsWith(word) || text.includes(` ${word}`)) ? 0 : 1);
  return row.about.includes(word) ? RANK.about : -1;
}

/** Digits typed with spaces are one number ("98765 43210"), however the card writes it. */
function rankNumber(row: Row, parts: string[]): number {
  const typed = parts.join(" "), digits = typed.replace(/\D/g, "");
  if (row.digits.some((d) => d.includes(digits))) return RANK.other;
  if (digits.length >= 9 && row.phones.some((p) => phoneKey(p) === phoneKey(typed))) return RANK.other;
  // Not one number after all: a house number and a postcode, say. Each has to be somewhere.
  let worst = 0;
  for (const part of parts) {
    const bare = part.replace(/\D/g, "");
    const at = Math.max(rankOf(row, part), row.digits.some((d) => d.includes(bare)) ? RANK.other : -1);
    if (at < 0) return -1;
    worst = Math.max(worst, at);
  }
  return worst;
}

const wordsOf = (query: string): string[] => plainDigits(fold(query.slice(0, 200))).trim().split(/\s+/).map((w) => w.replace(/^[,;"'“”#]+|[,;"'“”]+$/g, "")).filter(Boolean);
/** Words that are only digits and phone signs, next to each other, are read as one number. */
function unitsOf(words: string[]): (string | string[])[] {
  const units: (string | string[])[] = [];
  for (const word of words) {
    const last = units[units.length - 1];
    if (!/^[\d+().\-/]*\d[\d+().\-/]*$/.test(word)) units.push(word);
    else if (Array.isArray(last)) last.push(word);
    else units.push([word]);
  }
  return units;
}

/**
 * People who match every word typed, best first: names that start with it, then names with a word that does, then names that hold
 * it, then the rest of the card, and what is written about them last. Equals are in name order. Nothing typed is everyone.
 * `named`: for people connected to someone who has no card, those names. They are found like what is written about them.
 */
export function findPeople(people: readonly Contact[], query: string, named?: ReadonlyMap<string, string>): Contact[] {
  const all = inOrder(people);
  const words = wordsOf(query);
  if (!words.length) return [...all];
  const units = unitsOf(words);
  const found: { person: Contact; score: number }[] = [];
  for (const person of all) {
    const row = rowOf(person, named?.get(person.id));
    let score = row.name.startsWith(words.join(" ")) ? -1 : 0;
    for (const unit of units) {
      const at = Array.isArray(unit) ? rankNumber(row, unit) : rankOf(row, unit);
      if (at < 0) { score = Number.NaN; break; }
      score += at;
    }
    if (!Number.isNaN(score)) found.push({ person, score });
  }
  return found.sort((a, b) => a.score - b.score).map((f) => f.person);
}

/** What a search matched on a card when it is not a word of the name: which part, and what stands there. */
export interface Why { kind: "work" | "phone" | "email" | "tag" | "address" | "about" | "with"; text: string }

/** Around the first word that is there: a long text is cut before it, so that the word is in sight in a narrow row. */
function around(text: string, word: string): string {
  const line = text.replace(/\s+/g, " ").trim(), at = fold(line).indexOf(word);
  if (at < 24) return line;
  const from = line.lastIndexOf(" ", at - 12);
  return `…${line.slice(from < 0 ? at : from + 1)}`;
}

/** Why someone was found, for the line under their name; null when the name says it. `named`: names on their page without a card. */
export function whyFound(c: Contact, query: string, named = ""): Why | null {
  const row = rowOf(c);
  for (const unit of unitsOf(wordsOf(query))) {
    if (Array.isArray(unit)) {
      const typed = unit.join(" "), digits = typed.replace(/\D/g, "");
      const phone = c.phones.find((d, i) => row.digits[i]?.includes(digits) || (digits.length >= 9 && phoneKey(d.value) === phoneKey(typed)));
      if (phone) return { kind: "phone", text: phone.value };
    }
    for (const word of [unit].flat()) {
      if (row.name.includes(word) || row.nickname.includes(word)) continue;
      const has = (text: string | undefined) => !!text && fold(text).includes(word);
      if (has(c.role) || has(c.company)) return { kind: "work", text: [c.role, c.company].filter(Boolean).join(", ") };
      const part = ([["tag", c.tags], ["email", c.emails.map((d) => d.value)], ["address", c.addresses.map((d) => d.value)], ["with", named.split("\n")]] as const)
        .map(([kind, all]) => ({ kind, text: all.find(has) })).find((x) => x.text);
      if (part?.text) return { kind: part.kind, text: part.kind === "address" ? around(part.text, word) : part.text };
      if (has(c.about)) return { kind: "about", text: around(c.about ?? "", word) };
    }
  }
  return null;
}
