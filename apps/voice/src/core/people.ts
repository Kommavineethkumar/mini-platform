// Who a message or a task is for: the person somebody typed or said, found among the people of the workspace. Pure: no room, no
// storage, no DOM. What is kept is the name with the portal's id beside it. The id only decides on whose screen "For you" stands, and
// proves nothing: everybody there can read a message, and take a task, whoever it is for.
import { isPerson, ownerOf, parseKey, plain, type HandoffTask, type TeamHandoff } from "./teamHandoff";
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

/** Everybody who is called exactly this. */
export const calledExactly = (name: string, people: readonly Person[]): Person[] => (same(name) ? people.filter((p) => same(p.name) === same(name)) : []);

/** Whom a task is plainly for on the Board, among `everybody` there: who took it, else who was picked for it, else the only one called exactly what it says. Never a guess: somebody who was picked and is gone is not taken for another of that name. */
export function plainlyFor(t: HandoffTask, me: string, everybody: readonly Person[]): Person | undefined {
  const id = ownerOf(t, me)?.replace(/^user:/, ""), fits = id ? everybody.filter((p) => p.id === id) : calledExactly(t.for ?? "", everybody);
  return fits.length === 1 ? fits[0] : undefined;
}

/** The task as it goes to the Board: for this person, or for nobody. The name it had stays in words only where nobody was chosen instead. */
export function givenTo(t: HandoffTask, who: Person | undefined, chosen: boolean): HandoffTask {
  const { for: name, forId: _, ...rest } = t;
  return { ...rest, taken: null, ...(who ? { for: who.name, forId: who.id } : name && !chosen ? { for: name } : {}) };
}

/** What to call each on a list, so that two of one name are told apart. */
export const calledIn = (p: Person, list: readonly Person[]): string => (p.email && list.some((x) => x.id !== p.id && same(x.name) === same(p.name)) ? `${p.name} (${p.email})` : p.name);
