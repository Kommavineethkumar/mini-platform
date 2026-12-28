// A team's shared items in Mini's search (docs/design/collaboration-framework.md, "Finding an item"), as pure functions: one list of
// what the shelf, the discussions, the changes and the people here say about the same items, what of it the typed words name, and
// how a row reads. teamFindLive.ts feeds these; no signals and no fetch here.
//
// The list is made once for what the sources hold, not for each key pressed: a search only ranks titles and decisions that are
// there already. All of it was checked where it came in (parseShelfEntry, parseEntry, parseActivity, parseLive); how much of it is
// looked through is bounded here.
import { ago } from "@mini/kit";
import type { Actor } from "@mini/types/discussionIndex";
import type { DecidedThing } from "../../../../apps/schedule/src/decidedHere";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import { ACTIVITY_KEEP, agoWords, type ActivityEntry } from "./teamActivityLogic";
import { namesOf, teamLine } from "./homeTeam";
import type { DiscussionEntry } from "./itemDiscussionsLogic";
import { CORE } from "./layout";
import type { Person } from "./peopleHereLogic";
import { rankItems, type PaletteItem } from "./rank";
import type { ShelfEntry } from "./teamShelfLogic";

/** Rows of the team's in the launcher's list. */
export const TEAM_ROWS = 4;
/** Discussions, and changes, that are looked through: the newest. */
export const LOOKED_THROUGH = 400;

/** One item, with everything the sources say about it. */
export interface TeamItem {
  /** The same for the item in every source (`discussionEntryId`). */
  id: string;
  appId: string;
  viewId?: string;
  key: string;
  title: string;
  /** The app's name; absent when it is not installed here. */
  app?: string;
  /** Why it cannot be opened here, as a sentence; absent when it can. */
  blocked?: string;
  /** Who has it open right now, in words. */
  open?: string;
  shelved?: boolean;
  /** The last comment (ms); there is a discussion when this is set. */
  discussed?: number;
  /** The last change by a teammate. */
  changed?: { name: string; at: number };
  /** Only this person's own changes brought it here, or only what was decided in it: no row by its name, since it is in other lists by that. */
  own?: true;
}

/** Something somebody did with an item, for "what Priya shared last week" (byTeam.ts). */
export interface TeamEvent {
  item: TeamItem;
  /** `kept`: put on the team shelf. `said`: the last comment. `decided`: marked as what was agreed. */
  did: "kept" | "handed" | "changed" | "said" | "decided";
  by: Actor;
  at: number;
  /** Who it was handed to. */
  to?: Actor;
  /** What the app said was done, oldest first; empty for a change nobody described. */
  words?: readonly string[];
  decision?: { id: string; text: string; /** It was decided in a meeting or a poll, and opens there (decidedStore.ts). */ in?: "meeting" | "poll" };
}

export interface TeamSources {
  shelf: Iterable<ShelfEntry>;
  discussions: Iterable<DiscussionEntry>;
  activity: Iterable<ActivityEntry>;
  /** What meetings and polls here decided. */
  decided?: Iterable<DecidedThing>;
  people: readonly Person[];
  /** What the views here show in the same workspace or project: how an item is called right now. */
  views: Iterable<{ appId: string; key: string; title: string }>;
  /** This person: what only they changed is theirs to find already. */
  me: string | undefined;
  /** The app's name, and the sentence for one that is not here or turned off. */
  app: (id: string) => { name?: string; blocked?: string };
}

/** What a candidate stands for: the item by its title, or one of its decisions by its words. */
interface Candidate { item: string; decision?: true; /** The decision itself, when a meeting or a poll made it. */ in?: DecidedThing }
export interface TeamIndex {
  items: ReadonlyMap<string, TeamItem>;
  /** What the words are looked for in. A row of its own for each title and each decision, the same object while it reads the same, so ranking it again is cheap. */
  rows: PaletteItem[];
  /** Everything known that somebody did, this person's own too, the newest first. */
  events: readonly TeamEvent[];
  /** Everyone who did or has something here, by id, this person among them. */
  people: ReadonlyMap<string, string>;
  /** The room of changes is full: what happened before this (ms) may be gone from it. */
  changesFrom?: number;
}
export const NO_TEAM: TeamIndex = { items: new Map(), rows: [], events: [], people: new Map() };

const newest = <T>(all: Iterable<T>, at: (x: T) => number): T[] => [...all].sort((a, b) => at(b) - at(a)).slice(0, LOOKED_THROUGH);

/** `was`: the list before this one, whose rows are used again where nothing about them changed. */
export function teamIndex(from: TeamSources, was: TeamIndex = NO_TEAM): TeamIndex {
  const items = new Map<string, TeamItem>(), decisions: { item: string; id: string; text: string; in?: DecidedThing }[] = [], events: TeamEvent[] = [];
  const at = (appId: string, key: string, title: string, viewId?: string): TeamItem | null => {
    if (appId === CORE) return null;
    const id = discussionEntryId(appId, key), have = items.get(id);
    if (have) { if (!have.viewId && viewId) have.viewId = viewId; return have; }
    const { name, blocked } = from.app(appId);
    const made: TeamItem = { id, appId, key, title, ...(viewId ? { viewId } : {}), ...(name ? { app: name } : {}), ...(blocked ? { blocked } : {}) };
    items.set(id, made);
    return made;
  };
  // In the order their titles are trusted (`titleOfLink` has the same): the first that names an item gives it its title.
  for (const e of newest(from.discussions, (x) => x.lastAt)) {
    const i = at(e.app, e.key, e.title, e.view);
    if (!i) continue;
    i.discussed = e.lastAt;
    if (e.count > 0) events.push({ item: i, did: "said", by: e.last, at: e.lastAt });
    if (e.with) events.push({ item: i, did: "handed", by: e.with.by, at: e.with.at, to: e.with.to });
    for (const d of e.decided ?? []) if (d.text) { decisions.push({ item: i.id, id: d.id, text: d.text }); events.push({ item: i, did: "decided", by: d.by, at: d.at, decision: { id: d.id, text: d.text } }); }
  }
  for (const e of from.shelf) { const i = at(e.app, e.key, e.title, e.view); if (i) { i.shelved = true; events.push({ item: i, did: "kept", by: e.by, at: e.at }); } }
  const there = new Map<string, Person[]>();
  for (const p of from.people) {
    const i = p.app && p.item ? at(p.app.id, p.item.key, p.item.title, p.item.viewId) : null;
    if (i) there.set(i.id, [...(there.get(i.id) ?? []), p]);
  }
  for (const [id, people] of there) { const i = items.get(id); if (i) i.open = `${namesOf(people)} ${people.length === 1 ? "has" : "have"} it open`; }
  const changes = newest(from.activity, (x) => x.at);
  for (const e of changes) {
    const had = items.has(discussionEntryId(e.app, e.key)), i = at(e.app, e.key, e.title, e.view);
    if (!i) continue;
    events.push({ item: i, did: "changed", by: e.by, at: e.at, words: e.did });
    if (e.by.id === from.me) { if (!had) i.own = true; continue; }
    delete i.own;
    i.changed ??= { name: teamLine(e.by.name, "A teammate"), at: e.at };
  }
  for (const d of newest(from.decided ?? [], (x) => x.at)) {
    if (d.from !== "meeting" && d.from !== "poll") continue;
    const key = d.opens.by === "view" ? d.opens.params.eventId ?? "" : d.opens.key, appId = d.opens.by === "poll" ? CORE : d.opens.app;
    const id = discussionEntryId(appId, key), had = items.get(id), i: TeamItem | null = had ?? (d.opens.by === "poll" ? { id, appId, key, title: d.about, app: "Poll" } : at(appId, key, d.about));
    if (!i || !d.text) continue;
    if (!had) { i.own = true; items.set(id, i); }
    decisions.push({ item: id, id: d.id, text: d.text, in: d });
    events.push({ item: i, did: "decided", by: d.who ?? { id: "", name: "" }, at: d.at, decision: { id: d.id, text: d.text, in: d.from } });
  }
  for (const v of from.views) { const i = items.get(discussionEntryId(v.appId, v.key)); if (i && v.title) i.title = v.title; }

  const people = new Map<string, string>();
  const known = (p: Actor): void => { if (p.id && !people.has(p.id)) people.set(p.id, teamLine(p.name, "A teammate")); };
  for (const p of from.people) known(p);
  events.sort((a, b) => b.at - a.at);
  for (const e of events) { known(e.by); if (e.to) known(e.to); }

  const old = new Map(was.rows.map((r) => [r.id, r]));
  const row = (id: string, title: string, data: Candidate): PaletteItem => { const r = old.get(id); return r?.title === title && (r.data as Candidate).in === data.in ? r : { id, kind: "shared", title, data }; };
  return {
    items, events, people,
    ...(changes.length >= ACTIVITY_KEEP ? { changesFrom: changes.at(-1)?.at ?? 0 } : {}),
    rows: [
      ...[...items.values()].filter((i) => i.title && !i.own).map((i) => row(`${TEAM_ROW}${i.id}`, i.title, { item: i.id })),
      ...decisions.map((d) => row(`${TEAM_DECISION}${d.item}:${d.id}`, d.text, { item: d.item, decision: true, ...(d.in ? { in: d.in } : {}) })),
    ],
  };
}

export const TEAM_ROW = "team:", TEAM_DECISION = "team-decision:";

/** What the words name, best first, as `rankItems` gives any list: titles and decisions alone, never an app's name or a reason. */
export const rankTeam = (index: TeamIndex, query: string): PaletteItem[] => (query.trim() && index.rows.length ? rankItems(index.rows, query, "all") : []);

/** The one thing worth saying about an item: who has it open, else that it is on the shelf, else the last that happened to it. */
export function whyTeam(i: TeamItem, now: number): string {
  if (i.open) return i.open;
  if (i.shelved) return "on the team shelf";
  if (i.changed && i.changed.at > (i.discussed ?? 0)) return `${i.changed.name} changed it ${agoWords(ago(i.changed.at, now))}`;
  return i.discussed ? `discussed ${agoWords(ago(i.discussed, now))}` : "";
}
const sentence = (s: string): string => s.replace(/\.$/, "");
/** "Canvas · on the team shelf". An item that cannot be opened here says why instead. */
export function teamSub(i: TeamItem, now: number, decision = false): string {
  const said = decision ? `decided in ${i.title}` : whyTeam(i, now);
  if (i.blocked) return decision ? `D${said.slice(1)}. ${sentence(i.blocked)}` : sentence(i.blocked);
  return [i.app, said].filter(Boolean).join(" · ");
}

/** What another list may have of the same item: an app's own find, by its app and the id it has there. */
interface Found { appId: string; kind: string; ref?: string }
/** Is what an app found this item? Some apps put the kind at the front of a shared key ("task:42"). */
export const sameItem = (h: Partial<Found>, i: Pick<TeamItem, "appId" | "key">): boolean => !!h.ref && h.appId === i.appId && (i.key === h.ref || i.key === `${h.kind}:${h.ref}`);

/** A row's data. `ref` and `title` are what "Open now" knows a thing by (frame/palette/openNow.ts). */
export interface TeamRowData { appId: string; ref: string; title: string; team: TeamItem; decision?: true; /** The decision's own id, when it was made in a meeting or a poll: it opens there. */ decided?: string; /** The row its own app found for the same item, for what else can be done with it. */ found?: PaletteItem }

/**
 * The rows for `ranked` (`rankTeam`, or what calmRows left of it): each item once, by its title when that is named, else by the
 * decision that is, at the better of the two places. `skip`: items that have a row of their own already.
 */
export function teamRows(index: TeamIndex, ranked: readonly PaletteItem[], now: number, skip: (i: TeamItem) => boolean = () => false): PaletteItem[] {
  const titled = new Map(ranked.flatMap((r) => { const d = r.data as Candidate; return d.decision ? [] : [[d.item, r] as const]; }));
  const out: PaletteItem[] = [], seen = new Set<string>();
  for (const r of ranked) {
    if (out.length >= TEAM_ROWS) break;
    const id = (r.data as Candidate).item, i = index.items.get(id);
    if (!i || seen.has(id)) continue;
    seen.add(id);
    if (skip(i)) continue;
    const shown = titled.get(id) ?? r, decision = shown !== titled.get(id);
    out.push({
      ...shown, sub: teamSub(i, now, decision), ...(decision ? { icon: "check" } : {}),
      data: { appId: i.appId, ref: i.key, title: i.title, team: i, ...(decision ? { decision: true as const } : {}), ...(decision && (shown.data as Candidate).in ? { decided: (shown.data as Candidate).in?.id } : {}) } satisfies TeamRowData,
    });
  }
  return out;
}

/** The team's rows, and the finds of the apps that are not about the same items: those stand behind the team's row. */
export function foldFound<H extends Found>(rows: readonly PaletteItem[], hits: readonly H[], asRows: (hits: H[]) => PaletteItem[]): { rows: PaletteItem[]; hits: H[] } {
  if (!rows.length || !hits.length) return { rows: [...rows], hits: [...hits] };
  const gone = new Set<H>();
  const out = rows.map((r) => {
    // What was decided in a meeting is not the meeting: that stays a row of its own.
    const d = r.data as TeamRowData, same = d.decided ? [] : hits.filter((h) => sameItem(h, d.team));
    for (const h of same) gone.add(h);
    const [found] = asRows(same.slice(0, 1));
    return found ? { ...r, data: { ...d, found } } : r;
  });
  return { rows: out, hits: hits.filter((h) => !gone.has(h)) };
}

export const teamOf = (it: PaletteItem | undefined): TeamRowData | null => (it?.kind === "shared" ? (it.data as TeamRowData) : null);

// ---------------------------------------------------------------- choosing one, to put in words (teamPick.ts)

/** How well a name fits what was typed: from its start (0), from the start of its words (1), or not at all. Every typed word must start one. */
export function nameFits(title: string, query: string): 0 | 1 | null {
  const t = title.toLocaleLowerCase(), q = query.trim().toLocaleLowerCase();
  if (t.startsWith(q)) return 0;
  const words = t.split(/[^\p{L}\p{N}]+/u);
  return q.split(/\s+/).every((w) => words.some((x) => x.startsWith(w))) ? 1 : null;
}
