// Who a message or a task is for: the person somebody typed or said, found among the people of the workspace. Pure: no room, no
// storage, no DOM. What is kept is the name with the portal's id beside it. The id only decides on whose screen "For you" stands, and
// proves nothing: everybody there can read a message, and take a task, whoever it is for.
import { isPerson, parseKey, plain, type TeamHandoff } from "./teamHandoff";
import { parseMessageKey, TO_MOST, type TeamMessage } from "./teamSay";

export interface Person { id: string; name: string; /** Tells two people of one name apart. */ email?: string }

const same = (s: string) => s.normalize("NFC").trim().toLowerCase();
const byName = (a: Person, b: Person) => a.name.localeCompare(b.name) || (a.email ?? "").localeCompare(b.email ?? "") || a.id.localeCompare(b.id);
const tidy = (list: readonly Person[]): Person[] => [...new Map(list.map((p) => [p.id, p])).values()].sort(byName);

/** The people of this workspace as Board lists them, or null when that is no list of this place: `me` has to be on it. */
export function readPeople(answer: unknown, me: string): Person[] | null {
  const list = (answer as { people?: unknown } | null)?.people;
  if (!Array.isArray(list)) return null;
  const people = list.slice(0, 2000).flatMap((p: { id?: unknown; name?: unknown; email?: unknown } | null): Person[] => {
    const id = typeof p?.id === "string" ? p.id.replace(/^user:/, "") : "", name = plain(p?.name, TO_MOST), email = plain(p?.email, 120);
    return isPerson(id) && name ? [{ id, name, ...(email ? { email } : {}) }] : [];
  });
  return people.some((p) => p.id === me) ? tidy(people) : null;
}

/** Without that list: whoever wrote here. The id is the portal's word, the name what that person was called when they wrote. */
export function peopleMet(messages: readonly TeamMessage[], handoffs: readonly TeamHandoff[], me: Person): Person[] {
  const out: Person[] = [me];
  const met = (id: string | undefined, x: { by: string; mine: boolean }) => { if (id && !x.mine && x.by !== "A teammate") out.push({ id, name: x.by }); };
  for (const m of messages) { met(parseMessageKey(m.key)?.writer, m); for (const a of m.answers) met(parseMessageKey(a.key)?.writer, a); }
  for (const h of handoffs) { met(parseKey(h.key)?.author, h); for (const a of h.questions.flatMap((q) => q.answers)) met(parseKey(a.key)?.writer, a); }
  return tidy(out);
}

/** Whom a typed or spoken name fits: everybody with a name, or a part of one, that begins with it; who is called exactly that stands first. Nobody typed yet: everybody. */
export function fitting(typed: string, people: readonly Person[]): Person[] {
  const t = same(typed);
  if (!t) return [...people];
  const fits = people.filter((p) => { const n = same(p.name); return n.startsWith(t) || n.split(/[\s-]+/).some((w) => w.startsWith(t)); });
  return [...fits.filter((p) => same(p.name) === t), ...fits.filter((p) => same(p.name) !== t)];
}

/** What to call each on a list, so that two of one name are told apart. */
export const calledIn = (p: Person, list: readonly Person[]): string => (p.email && list.some((x) => x.id !== p.id && same(x.name) === same(p.name)) ? `${p.name} (${p.email})` : p.name);
