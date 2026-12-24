// What somebody handed over before they were away, as pure functions (docs/design/collaboration-framework.md, "Before you go"): the list
// on their computer, what became of each thing once they are back, and who covers for them. `awayHanded.ts` feeds these.
import { ID, actor, time, viaName, type Actor, type DiscussionEntry } from "@mini/types/discussionIndex";
import { parseSharedItem } from "@mini/types/sharedItem";

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// ------------------------------------------------------------------ the list

/** One item handed over before being away. `was`: who it was with before, for the way back. `seen`: the person has read where it stands. */
export interface Gone { app: string; view?: string; key: string; title: string; to: Actor; at: number; was?: DiscussionEntry["with"]; seen?: true }
export type GoneBook = Readonly<Record<string, readonly Gone[]>>;
export const PLACES_MAX = 20, GONE_MAX = 50;
/** After this long nobody waits for news of it. */
export const GONE_MS = 90 * 86_400_000;

function parseGone(v: unknown, now: number): Gone | null {
  const item = isObj(v) ? parseSharedItem(v) : null;
  if (!isObj(v) || !item || typeof v.app !== "string" || !ID.test(v.app)) return null;
  const who = (x: unknown): Actor | null => (isObj(x) ? actor(x.id, x.name) : null), to = who(v.to), at = time(v.at), w = isObj(v.was) ? v.was : null;
  if (!to || at === null || now - at > GONE_MS) return null;
  const wTo = who(w?.to), wBy = who(w?.by), wAt = time(w?.at), via = w ? viaName(w.via) : undefined;
  return {
    app: v.app, key: item.key, title: item.title, to, at, ...(typeof v.view === "string" && ID.test(v.view) ? { view: v.view } : {}),
    ...(wTo && wBy && wAt !== null ? { was: { to: wTo, by: wBy, at: wAt, ...(via ? { via } : {}) } } : {}), ...(v.seen === true ? { seen: true as const } : {}),
  };
}
/** As stored; anything else in there is dropped. */
export function parseBook(raw: unknown, now: number): GoneBook {
  if (!isObj(raw)) return {};
  return Object.fromEntries(Object.entries(raw).flatMap(([place, l]) => { const got = (Array.isArray(l) ? l : []).flatMap((g) => parseGone(g, now) ?? []); return got.length ? [[place, got.slice(-GONE_MAX)] as const] : []; }).slice(-PLACES_MAX));
}
export const sameItem = (a: Pick<Gone, "app" | "key">, b: Pick<Gone, "app" | "key">): boolean => a.app === b.app && a.key === b.key;
/** One place's list in place of the one before; an empty one goes. */
export function putGone(book: GoneBook, place: string, list: readonly Gone[]): GoneBook {
  const { [place]: _old, ...rest } = book;
  return Object.fromEntries([...Object.entries(rest), ...(list.length ? [[place, list.slice(-GONE_MAX)] as const] : [])].slice(-PLACES_MAX));
}

// ------------------------------------------------------------------ what became of it

export type Came = { gone: Gone; title: string } & ({ kind: "finished" | "back" | "still" | "moved"; who: string } | { kind: "done" });
const isNews = (c: Came): boolean => c.kind === "finished" || c.kind === "back" || c.kind === "done";

/** Where one item stands. Null: it is not there any more, or this person settled it themselves. */
export function cameOf(g: Gone, e: DiscussionEntry | undefined, me: string): Came | null {
  if (!e) return null;
  const at = { gone: g, title: e.title };
  if (e.resolved) return e.resolved.by.id === me ? null : { ...at, kind: "finished", who: e.resolved.by.name };
  // Whoever had it pressed Done. An older Mini does not say who that was: nobody is named.
  if (!e.with && e.done) return e.done.by.id === me ? null : { ...at, kind: "finished", who: e.done.by.name };
  if (!e.with) return { ...at, kind: "done" };
  if (e.with.to.id === me) return e.with.by.id === me ? null : { ...at, kind: "back", who: e.with.by.name };
  return { ...at, kind: e.with.to.id === g.to.id ? "still" : "moved", who: e.with.to.name };
}
/** What there is to say of the list: everything the first time, after that only what has come of something. */
export const cameNow = (list: readonly Gone[], entryOf: (g: Gone) => DiscussionEntry | undefined, me: string): Came[] =>
  list.flatMap((g) => { const c = cameOf(g, entryOf(g), me); return c && (!g.seen || isNews(c)) ? [c] : []; });
/** What is kept once it was read: what somebody still has, to be named again only when something comes of it. */
export const keptAfter = (list: readonly Gone[], entryOf: (g: Gone) => DiscussionEntry | undefined, me: string): Gone[] =>
  list.flatMap((g) => { const c = cameOf(g, entryOf(g), me); return c && !isNews(c) ? [{ ...g, seen: true as const }] : []; });

const titles = (l: readonly string[]): string => (l.length < 3 ? l.join(" and ") : `${l[0]}, ${l[1]} and ${l.length - 2} more`);
const isAre = (l: readonly string[]): string => (l.length === 1 ? "is" : "are");
/** One sentence for each person and outcome, what is finished first. */
function sentences(all: readonly Came[]): string[] {
  const groups = new Map<string, { c: Came; t: string[] }>();
  for (const kind of ["finished", "done", "back", "moved", "still"] as const) for (const c of all) {
    if (c.kind !== kind) continue;
    const id = JSON.stringify([kind, "who" in c ? c.who : ""]), g = groups.get(id);
    if (g) g.t.push(c.title); else groups.set(id, { c, t: [c.title] });
  }
  return [...groups.values()].map(({ c, t }) => {
    if (c.kind === "finished") return `${c.who} finished ${titles(t)}`;
    if (c.kind === "done") return `${titles(t)} ${isAre(t)} done`;
    if (c.kind === "back") return `${c.who} handed ${titles(t)} back to you`;
    return `${titles(t)} ${isAre(t)} ${c.kind === "still" ? `still with ${c.who}` : `with ${c.who} now`}`;
  });
}
/** "While you were away, Sam finished Launch plan. Budget is still with Leo." Empty when there is nothing to say. */
export const cameWords = (all: readonly Came[]): string => { const l = sentences(all); return l.length ? `While you were away, ${l.join(". ")}.` : ""; };
/** The one line on the home page: the first thing that came of it, or null when nothing did. */
export function cameLine(all: readonly Came[]): string | null {
  const [first, ...more] = sentences(all.filter(isNews));
  return first ? `While you were away, ${first}${more.length ? ", and more" : ""}` : null;
}

// ------------------------------------------------------------------ who covers

/** "Sam has Launch plan.", beside what somebody away says of themselves, when they handed over the very item in question. */
export function covers(e: Pick<DiscussionEntry, "with" | "resolved" | "title"> | undefined, away: string, me: string | undefined): string {
  const w = e?.resolved ? undefined : e?.with;
  if (!e || !w || w.by.id !== away || w.to.id === away) return "";
  return w.to.id === me ? `You have ${e.title}.` : `${w.to.name} has ${e.title}.`;
}
