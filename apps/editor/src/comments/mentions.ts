// Comments on a line (Labs, `labsComments`): people named with @ in a comment. The words keep "@Ben Ito", so an older Editor shows
// them too, and the entry keeps who that is: the id decides, so the right Ben is meant even when two share a name. Words in, people
// out: no view and nothing stored. The same rules as Creative's pins (apps/creative/src/pins.ts).

export interface Named { id: string; name: string }
export const MAX_MENTIONS = 8;

/** The word being typed after an "@" right before the caret, with where the "@" is; null when the caret is not in one. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret), at = before.lastIndexOf("@");
  if (at < 0 || (at > 0 && !/[\s(]/.test(before[at - 1] ?? ""))) return null;
  const query = before.slice(at + 1);
  // A name has at most two spaces in it ("Ana de Souza"), and a new line ends it.
  return /\n/.test(query) || query.length > 40 || query.startsWith(" ") || (query.match(/ /g)?.length ?? 0) > 2 ? null : { start: at, query };
}

const folded = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();

/** The people a query may mean, the best first: names that start with it, then names with a word that does. */
export function suggestPeople(query: string, people: readonly Named[], me: string, max = 5): Named[] {
  const q = folded(query.trim()), seen = new Set([me]), found: { p: Named; far: boolean }[] = [];
  for (const p of people) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    const n = folded(p.name), first = n.startsWith(q);
    if (first || n.split(/\s+/).some((w) => w.startsWith(q))) found.push({ p, far: !first });
  }
  return found.sort((a, b) => Number(a.far) - Number(b.far) || a.p.name.localeCompare(b.p.name)).slice(0, max).map((x) => x.p);
}

/** "@Name " in place of the "@query" being typed: the new text, and where the caret goes. */
export function insertMention(text: string, at: { start: number; query: string }, p: Named): { text: string; caret: number } {
  const put = `@${p.name} `;
  return { text: text.slice(0, at.start) + put + text.slice(at.start + 1 + at.query.length).replace(/^ /, ""), caret: at.start + put.length };
}

export type Part = { text: string } | { person: Named };
/** Words split into plain ones and the mentions in them. The longest name wins, and "@Benno" is not Ben. */
export function splitMentions(text: string, to: readonly Named[]): Part[] {
  const names = to.filter((p) => p.name).sort((a, b) => b.name.length - a.name.length), out: Part[] = [];
  let from = 0;
  for (let i = names.length ? text.indexOf("@") : -1; i >= 0; i = text.indexOf("@", i)) {
    const hit = i > 0 && !/[\s(]/.test(text[i - 1] ?? "") ? undefined : names.find((p) => text.startsWith(p.name, i + 1) && !/^[\p{L}\p{N}]/u.test(text.slice(i + 1 + p.name.length, i + 3 + p.name.length)));
    if (!hit) { i++; continue; }
    if (i > from) out.push({ text: text.slice(from, i) });
    out.push({ person: hit });
    from = i = i + 1 + hit.name.length;
  }
  if (from < text.length || !out.length) out.push({ text: text.slice(from) });
  return out;
}

/** Who is named in `text`, each once: those picked while writing, and those whose whole name was typed and is nobody else's too. */
export function mentionsIn(text: string, picked: readonly Named[], people: readonly Named[] = []): Named[] {
  const chosen = new Set(picked.map((p) => p.name)), many = (name: string) => new Set(people.filter((p) => p.name === name).map((p) => p.id)).size > 1;
  const out = new Map<string, Named>();
  for (const part of splitMentions(text, [...picked, ...people.filter((p) => !chosen.has(p.name) && !many(p.name))])) if ("person" in part && out.size < MAX_MENTIONS) out.set(part.person.id, { id: part.person.id, name: part.person.name });
  return [...out.values()];
}

/** What naming them does, and no more: "Ben Ito and Sam Reyes see it when they open Comments." Empty for nobody. */
export function seesWords(to: readonly Named[]): string {
  const names = to.map((p) => p.name), [one] = names;
  if (!one) return "";
  return names.length === 1 ? `${one} sees it when they open Comments.` : `${names.slice(0, -1).join(", ")} and ${names.at(-1)} see it when they open Comments.`;
}
