// What to call the people of a board in a list of names. Pure.
import type { Person } from "./core";

/** Names by user id: "(you)" on the reader's own, and the email beside a name that two people share. */
export function namesById(people: readonly Person[], meId: string): Map<string, string> {
  const key = (p: Person) => p.name.trim().toLowerCase();
  const count = new Map<string, number>();
  for (const p of people) count.set(key(p), (count.get(key(p)) ?? 0) + 1);
  return new Map(people.map((p) => {
    const shared = (count.get(key(p)) ?? 0) > 1 && !!p.email?.trim();
    return [p.id, `${p.name}${shared ? ` · ${p.email.trim()}` : ""}${p.id === meId && key(p) !== "you" ? " (you)" : ""}`];
  }));
}

/** Alphabetical, the way a person would sort names (case and accents aside, numbers in order). */
export const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });

/** A person's name in a list to pick from: "(you)" on the reader's own, unless the name is "You" already (a personal board). */
export const pickName = (p: { id: string; name: string }, meId: string | undefined): string => (p.id === meId && p.name.trim().toLowerCase() !== "you" ? `${p.name} (you)` : p.name);
