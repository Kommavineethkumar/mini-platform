// Finding someone by what is typed. Pure.
import type { Contact } from "../types";
import { byName, fold, nameWords, phoneKey, plainDigits } from "./keys";

/** Lower is better. A word takes the best place it is found in; places outside the name come after all of the name's. */
const RANK = { nameStart: 0, nameWord: 1, name: 2, nickname: 3, other: 5, about: 9 } as const;

/** What is searched, folded once per person and search. */
interface Row { name: string; nameWords: string[]; nickname: string; others: string[]; digits: string[]; phones: string[]; about: string }

const rowOf = (c: Contact, named = ""): Row => ({
  name: fold(c.name).trim(),
  nameWords: nameWords(c.name),
  nickname: fold(c.nickname ?? ""),
  others: [c.company ?? "", c.role ?? "", ...c.tags, ...c.emails.map((d) => d.value), ...c.addresses.map((d) => d.value)].map(fold),
  digits: c.phones.map((d) => plainDigits(d.value).replace(/\D/g, "")),
  phones: c.phones.map((d) => d.value),
  about: fold(named ? `${c.about ?? ""}\n${named}` : c.about ?? ""),
});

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

/**
 * People who match every word typed, best first: names that start with it, then names with a word that does, then names that hold
 * it, then the rest of the card, and what is written about them last. Equals are in name order. Nothing typed is everyone.
 * `named`: for people connected to someone who has no card, those names. They are found like what is written about them.
 */
export function findPeople(people: readonly Contact[], query: string, named?: ReadonlyMap<string, string>): Contact[] {
  const all = byName(people);
  const typed = plainDigits(fold(query.slice(0, 200))).trim();
  const words = typed.split(/\s+/).map((w) => w.replace(/^[,;"'“”#]+|[,;"'“”]+$/g, "")).filter(Boolean);
  if (!words.length) return all;
  // Words that are only digits and phone signs, next to each other, are read as one number.
  const units: (string | string[])[] = [];
  for (const word of words) {
    const last = units[units.length - 1];
    if (!/^[\d+().\-/]*\d[\d+().\-/]*$/.test(word)) units.push(word);
    else if (Array.isArray(last)) last.push(word);
    else units.push([word]);
  }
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
