// "With your team" on the home page (frame/HomeTeam.tsx): what teammates did in this workspace or project since this person last
// looked. Pure: no signals, no DOM, no storage. Every row is something Mini already holds for another place, so nothing is fetched:
//   here     who has a shared item open right now (state/peopleHere.ts)
//   talk     an item's discussion with messages this person has not read (state/itemDiscussions.ts)
//   note     an unread row of the inbox: a task given, a mention, an app shared (state/inbox.ts)
//   layout   the team layout is another one than last time (state/sharedLayouts.ts)
//
// "Since you last looked" is a mark for each workspace or project, on this computer: which rows the page had when the person left
// it. It holds what was seen, not a time, because the times come from other computers' clocks.
import { parseSharedItem } from "@mini/types/sharedItem";
import type { DiscussionEntry } from "./itemDiscussionsLogic";
import type { Person } from "./peopleHereLogic";

/** Rows in sight before "Show more". */
export const TEAM_SHOWN = 4;
/** People at work take at most this many of them while there is other news. */
export const HERE_FIRST = 2;

/** The item a row is about, to tell whether another list of the page has it too. */
export interface Thing { appId: string; key: string; title: string }

/** An unread row of the inbox, already in words. */
export interface TeamNote { id: string; stamp: string; at: number; who: string; what: string; title: string; appId: string; /** The title belongs in the sentence ("assigned you Fix login"). */ inline: boolean; /** A task given to this person. */ given?: true; thing?: Thing }

interface Base { key: string; /** What the person has seen once they saw this row: another stamp is news again. */ stamp: string; at: number; thing?: Thing }
export type TeamRow =
  | Base & { kind: "here"; people: Person[]; names: string; place: string }
  | Base & { kind: "talk"; entry: DiscussionEntry; title: string; sub: string; /** Teammates at the item now. */ there: Person[] }
  | Base & { kind: "note"; note: TeamNote; title: string; sub: string }
  | Base & { kind: "layout"; title: string };

/** One line of a teammate's words: no hidden characters, not endless. */
export const teamLine = (v: unknown, otherwise: string): string => parseSharedItem({ key: "n", title: v })?.title ?? otherwise;
const nameOf = (p: Pick<Person, "name">): string => teamLine(p.name, "A teammate");
/** "Priya", "Priya and Sara", "Priya and 2 others". */
export function namesOf(people: readonly Pick<Person, "name">[]): string {
  const [a, b] = people;
  if (!a) return "";
  return !b ? nameOf(a) : people.length === 2 ? `${nameOf(a)} and ${nameOf(b)}` : `${nameOf(a)} and ${people.length - 1} others`;
}

/** Someone at an item: pressing their row once is enough for as long as they stay there. */
export const hereRef = (p: Person): string => JSON.stringify([p.id, p.app?.id, p.item?.key]);
const itemRef = (appId: string, key: string): string => JSON.stringify([appId, key]);

// ------------------------------------------------------------------ what was seen

export interface Look {
  /** Nothing older than this is news. */
  from: number;
  /** What each row said when it was last seen, and when that happened. */
  seen: Readonly<Record<string, readonly [stamp: string, at: number]>>;
}
/** With no mark yet (a new computer, a new workspace), news goes back this far. */
export const FIRST_LOOK_MS = 7 * 86_400_000;
/** The most rows a mark holds; past it the oldest go, and with them everything as old. */
export const SEEN_MAX = 200;
const LAYOUT_KEY = "layout";

const fresh = (look: Look | null, r: Base, now: number): boolean => r.at >= (look?.from ?? now - FIRST_LOOK_MS) && look?.seen[r.key]?.[0] !== r.stamp;

/** The mark after these rows were seen. `layoutRev`: the team layout as it is, so that the next one is a change. */
export function markSeen(look: Look | null, rows: readonly Base[], now: number, layoutRev?: string): Look {
  const from = look?.from ?? now - FIRST_LOOK_MS;
  const seen: Record<string, readonly [string, number]> = { ...look?.seen };
  for (const r of rows) seen[r.key] = [r.stamp, r.at];
  // The first team layout this computer meets is no change; from then on only seeing it moves the mark.
  if (layoutRev && !seen[LAYOUT_KEY]) seen[LAYOUT_KEY] = [layoutRev, now];
  const { [LAYOUT_KEY]: layout, ...rest } = seen;
  const all = Object.entries(rest).sort((a, b) => b[1][1] - a[1][1]);
  const gone = all[SEEN_MAX];
  return { from: gone ? Math.max(from, gone[1][1] + 1) : from, seen: { ...Object.fromEntries(all.slice(0, SEEN_MAX)), ...(layout ? { [LAYOUT_KEY]: layout } : {}) } };
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** Marks as stored on this computer, by place; anything else in there is dropped. */
export function parseLooks(raw: unknown): Record<string, Look> {
  const out: Record<string, Look> = {};
  if (isObj(raw)) for (const [place, l] of Object.entries(raw)) {
    if (!isObj(l) || !num(l.from) || !isObj(l.seen)) continue;
    out[place] = { from: l.from, seen: Object.fromEntries(Object.entries(l.seen).flatMap(([k, s]) => (Array.isArray(s) && typeof s[0] === "string" && num(s[1]) ? [[k, [s[0], s[1]] as const]] : []))) };
  }
  return out;
}
/** Places a mark is kept for; the one left longest ago goes first. */
export const PLACES_MAX = 40;
export function putLook(all: Record<string, Look>, place: string, look: Look, max = PLACES_MAX): Record<string, Look> {
  const { [place]: _old, ...rest } = all;
  return Object.fromEntries([...Object.entries(rest), [place, look] as const].slice(-max));
}

/** A row was seen once it had been on the page for this long and the person was still there. */
export const LOOK_MS = 2000;
/** Coming back to the window sooner than this is the same look: the rows stay. */
export const AWAY_MS = 5 * 60_000;
/** Since when each row has been on the page, as it is now. */
export type Sight = ReadonlyMap<string, { row: Base; since: number }>;
export const inSight = (was: Sight, rows: readonly Base[], now: number): Sight =>
  new Map(rows.map((row) => { const had = was.get(row.key); return [row.key, { row, since: had?.row.stamp === row.stamp ? had.since : now }]; }));
/**
 * The rows the person has seen: on the page for a moment before their last move, key or press here. A page nobody was in front of
 * (Mini locked itself, the screen went to sleep) marks nothing. Who is here is not news to be done with, so it is never marked.
 */
export const seenRows = (sight: Sight, lastInput: number): Base[] =>
  [...sight.values()].filter(({ row, since }) => !row.key.startsWith("here/") && lastInput - since >= LOOK_MS).map((s) => s.row);

// ------------------------------------------------------------------ the rows

export interface TeamInput {
  /** This person's id. */
  me: string | undefined;
  people: readonly Person[];
  /** The index of discussions, and what this person has not read in one. A teammate's Mini wrote the entries (`parseEntry`). */
  entries: Iterable<DiscussionEntry>;
  unread(e: DiscussionEntry): number;
  /** Is it one the person hears about (state/itemYours.ts)? Those come before the other discussions. */
  yours?(e: DiscussionEntry): boolean;
  notes: readonly TeamNote[];
  layout: { name: string; rev: string } | null;
  look: Look | null;
  /** People (`hereRef`) whose row was pressed. */
  gone: ReadonlySet<string>;
  /** Is this thing in "Right now" already? */
  covered(t: Thing): boolean;
  now: number;
  /** "5 min ago". */
  ago(at: number): string;
  appName(appId: string): string;
}

const newest = (a: Base, b: Base) => b.at - a.at || (a.key < b.key ? -1 : 1);

/**
 * A card above can say itself that a task was given to this person ("Asha handed work over to you", the welcome): that row is the card's
 * to say. Only that one: a comment on the task, or a teammate in it, is news the card does not have.
 */
export function saidOnCards(rows: readonly TeamRow[], onCard: (t: Thing, stamp: string) => boolean): { rows: TeamRow[]; said: TeamRow[] } {
  const said = rows.filter((r) => r.kind === "note" && r.note.given && r.thing && onCard(r.thing, r.stamp));
  return { rows: said.length ? rows.filter((r) => !said.includes(r)) : [...rows], said };
}

/**
 * What teammates did, most useful first: who is at work, then the discussions (one handed to this person first, then their own), then the inbox,
 * then the layout. An item is one row: its discussion also says who is there now.
 */
export function teamRows(i: TeamInput): TeamRow[] {
  const at = new Map<string, Person[]>();
  for (const p of i.people) {
    if (!p.app || !p.item || p.id === i.me || i.gone.has(hereRef(p)) || i.covered({ appId: p.app.id, key: p.item.key, title: p.item.title })) continue;
    const ref = itemRef(p.app.id, p.item.key);
    at.set(ref, [...(at.get(ref) ?? []), p]);
  }
  const talks: (TeamRow & { kind: "talk"; handed: boolean; yours: boolean })[] = [];
  for (const entry of i.entries) {
    const n = i.unread(entry);
    // A teammate's clock can be ahead; nothing here happened later than now.
    const when = Math.min(entry.lastAt, i.now);
    const thing = { appId: entry.app, key: entry.key, title: entry.title };
    const row = { key: `talk/${entry.id}`, stamp: String(entry.lastSeq), at: when, thing };
    if (!n || entry.last.id === i.me || !fresh(i.look, row, i.now) || i.covered(thing)) continue;
    const ref = itemRef(entry.app, entry.key), there = at.get(ref) ?? [];
    at.delete(ref);
    // Handing over writes one message, at that moment. Anything said since is the newer news.
    const w = entry.with, handed = !!w && w.to.id === i.me && w.by.id !== i.me && w.at === entry.lastAt;
    const what = handed ? `${w.by.name} handed this to you` : n === 1 ? `New comment from ${entry.last.name}` : `${n} new comments, the last from ${entry.last.name}`;
    talks.push({ ...row, kind: "talk", entry, title: entry.title, there, handed, yours: i.yours?.(entry) ?? false, sub: `${what} · ${there.length ? `${namesOf(there)} ${there.length === 1 ? "is" : "are"} there now` : i.ago(when)}` });
  }
  talks.sort((a, b) => Number(b.handed) - Number(a.handed) || Number(b.yours) - Number(a.yours) || newest(a, b));
  const here = [...at.values()].map((people): TeamRow => {
    const p = people[0] as Person, item = p.item as NonNullable<Person["item"]>, app = p.app as NonNullable<Person["app"]>;
    return {
      kind: "here", key: `here/${itemRef(app.id, item.key)}`, stamp: "", at: i.now, people, names: namesOf(people), place: `${item.title} in ${app.name}`,
      thing: { appId: app.id, key: item.key, title: item.title },
    };
  });
  const notes = i.notes.map((note): TeamRow => {
    const title = teamLine(note.title, "");
    const said = `${teamLine(note.who, "A teammate")} ${note.what}`;
    return {
      kind: "note", key: `note/${note.id}`, stamp: note.stamp, at: Math.min(note.at, i.now), note, ...(note.thing ? { thing: note.thing } : {}),
      title: note.inline && title ? `${said} ${title}` : said, sub: `${(!note.inline && title) || i.appName(note.appId)} · ${i.ago(note.at)}`,
    };
  }).filter((r) => fresh(i.look, r, i.now) && !(r.thing && i.covered(r.thing))).sort(newest);
  const last = i.look?.seen[LAYOUT_KEY]?.[0];
  const layout: TeamRow[] = i.layout && last && last !== i.layout.rev ? [{ kind: "layout", key: LAYOUT_KEY, stamp: i.layout.rev, at: i.now, title: teamLine(i.layout.name, "Team layout") }] : [];
  return [...here.slice(0, HERE_FIRST), ...talks.map(({ handed: _h, yours: _y, ...r }): TeamRow => r), ...notes, ...layout, ...here.slice(HERE_FIRST)];
}

/** Things of the team shelf on the page at once; the sheet has the rest. */
export const SHELF_SHOWN = 3;
/**
 * What the page shows of the team shelf (state/teamShelf.ts), in the shelf's order: what opens here and is not on the page
 * already. `more`: the shelf has something else.
 */
export function shelfShown<T extends { blocked?: string }>(rows: readonly T[], covered: (r: T) => boolean): { rows: T[]; more: boolean } {
  const shown = rows.filter((r) => !r.blocked && !covered(r)).slice(0, SHELF_SHOWN);
  return { rows: shown, more: rows.length > shown.length };
}

/** The same thing in two lists: its app's row for it, by the id the app gave both, else by its name in that app. */
export const sameThing = (t: Thing, row: { appId: string; id: string; title: string }): boolean => row.appId === t.appId && (row.id === t.key || row.title.trim() === t.title);
