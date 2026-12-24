// Folder layouts (Labs): the state of "Keep this layout…" before and as it is changed: which words are blanks, and what an older layout
// says about the same folder. Pure.
import { blanksIn, cut, LIMITS, valuesIn, type Changing, type Offer } from "./blanks";
import type { DateForm } from "./dates";
import { allSeen, type Seen } from "./look";
import { fold, rowsOf, type Layout } from "./model";

/** One line of “What changes each time”. */
export interface Word extends Partial<DateForm> { id: string; value: string; name: string; on: boolean; why: string }

export const wordsFrom = (offers: readonly Offer[], id: () => string): Word[] => offers.slice(0, LIMITS.blanks).map((offer) => ({ ...offer, value: offer.value.normalize("NFC"), id: id() }));
export const changing = (words: readonly Word[]): Changing[] => words.filter((word) => word.on).map(({ id, value, form }) => ({ id, value, form }));

/** In how many of these names a blank's words stand. */
export function usedIn(names: readonly string[], words: readonly Word[]): Map<string, number> {
  const out = new Map<string, number>(), blanks = words.map(({ id, value, form }) => ({ id, value, form }));
  for (const name of names) for (const id of new Set(blanksIn(cut(name, blanks)))) out.set(id, (out.get(id) ?? 0) + 1);
  return out;
}

/** What is wrong with a blank's name, or nothing. */
export function nameWrong(word: Pick<Word, "id" | "name">, words: readonly Word[]): string {
  const name = word.name.trim();
  if (!name) return "Give it a name.";
  if (name.length > LIMITS.name) return `Use ${LIMITS.name} characters at most.`;
  return words.some((other) => other.on && other.id !== word.id && fold(other.name.trim()) === fold(name)) ? "Another blank has this name." : "";
}

/** What an older layout says about this folder: the same blanks with the words they have here, and what it held. */
export function fromLayout(layout: Layout, root: Seen, id: () => string): { words: Word[]; picks: Set<string>; fresh: Set<string> } | undefined {
  const values = valuesIn(layout.root.name, layout.blanks, root.was ?? root.name);
  if (!values) return undefined;
  const value = (blank: string) => values[blank] ?? layout.blanks.find((b) => b.id === blank)?.example ?? "";
  const base = root.path.includes("/") ? root.path.slice(0, root.path.lastIndexOf("/")) : "";
  const held = new Set(rowsOf(layout, value, { base }).map((row) => `${row.kind} ${fold(row.path)}`));
  // Compared by the names a layout would give, since those are what it holds.
  const picks = new Set<string>(), fresh = new Set<string>();
  const visit = (at: Seen, path: string, kept: boolean) => {
    for (const kid of at.kids) {
      const here = `${path}/${kid.name}`, holds = kept && held.has(`${kid.kind} ${fold(here)}`);
      if (holds) picks.add(kid.path); else if (kept) fresh.add(kid.path);
      visit(kid, here, holds);
    }
  };
  visit(root, base ? `${base}/${root.name}` : root.name, true);
  if (!allSeen(root).some((one) => picks.has(one.path)) && held.size > 1) return undefined;
  return { words: layout.blanks.map((blank) => ({ id: id(), value: value(blank.id), name: blank.name, on: true, why: `In “${layout.name}”`, ...(blank.form ? { form: blank.form } : {}), ...(blank.lang ? { lang: blank.lang } : {}) })).filter((word) => word.value), picks, fresh };
}

/** The first words of a layout's name: “Client project” in a folder of clients, else what the folder is called without its date. */
export function firstName(words: readonly Word[], root: Seen): string {
  const what = words.find((word) => word.on && !word.form)?.name;
  if (what && what !== "Name") return what === "Client" ? "Client project" : what === "Place" ? "Trip" : what;
  const kept = cut(root.name, changing(words)).filter((part): part is string => typeof part === "string").join(" ").replace(/\s+/g, " ").replace(/^[\s\-–,_.]+|[\s\-–,_.]+$/gu, "");
  return (kept || root.name).slice(0, 80);
}
