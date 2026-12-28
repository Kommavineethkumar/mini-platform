// "Who is here", as pure functions (no signals, no fetch): what this window tells teammates about the pane in front, what a
// teammate's heartbeat may say, who is shown with what, and when following someone opens, waits or ends. `peopleHere.ts` feeds these.
//
// The room is Mini's own `core/people` (state/coreRooms.ts). What comes from it was written by a teammate's computer: every field is
// checked here, and the app it names must be one of this workspace's before anything but "Online" is said.
import * as MINI from "@mini/types/appIds";
import type { Context } from "@mini/types";
import { parseSharedItem, type SharedItem } from "@mini/types/sharedItem";
import { PRESENCE_TTL_MS, bare, heardAt, type PresenceEvent, type Teammate } from "./inboxLogic";
import { CORE } from "./layout";

export const PEOPLE_TARGET = "core/people";
/** Windows kept for one teammate; past it the one unheard longest goes, so nobody can fill the book. */
export const SESSIONS_MAX = 8;
/** The most of a teammate's name that is kept, in characters. */
export const NAME_MAX = 80;
/** A name as it may be shown. The Portal lets marks through that hide or reorder text, so a person could look like another. */
export const nameOf = (raw: unknown): string => [...(parseSharedItem({ key: "n", title: raw })?.title ?? "A teammate")].slice(0, NAME_MAX).join("");
/** Following waits until the person has not typed or pressed for this long. */
export const FOLLOW_IDLE_MS = 3000;

// ------------------------------------------------------------------ what a heartbeat says

/** `live` of a heartbeat. Without `app`: somewhere nobody else is told about. Without `key`: in an app, with nothing shared open. */
export interface Live {
  v: 1;
  app?: string; view?: string; key?: string; title?: string;
  /** When the person came to it, by their own clock: which of their windows they used last. */
  since: number;
  /** They were brought there by following someone. Nobody follows that, so two people who follow each other stay put. */
  via?: "follow";
  /** Whom this window follows, by user id: they are told (state/withYou.ts). */
  with?: string;
  /** Whom this person asked to follow them no longer, for a minute. */
  alone?: readonly string[];
}
/** Most people in `alone`: ids are short, and a heartbeat holds 4 KB in all. */
export const ALONE_MAX = 24;

/** Apps that are never named: which passwords, personal hours, money or people somebody looks at is theirs alone. The second row
 *  holds apps that only ever keep the person's own things, so there is nothing in them that a teammate could come to. */
const UNNAMED: ReadonlySet<string> = new Set([CORE, MINI.vault, MINI.capital, MINI.spending, MINI.keepintouch, MINI.sysmon,
  MINI.people, MINI.invoices, MINI.workouts, MINI.vehicles, MINI.countdowns, MINI.watchread]);

/** An app teammates may hear about: one that comes with Mini, or that the team installed. An app the person added for themselves is not. */
export function mayName(app: { id: string; scope?: { kind: string } } | undefined): boolean {
  if (!app || UNNAMED.has(app.id)) return false;
  return app.id.startsWith("dev.mini.") || ["org", "workspace", "project"].includes(app.scope?.kind ?? "");
}

export interface Mine {
  app: { id: string; scope?: { kind: string } } | undefined;
  /** What the app said it shows, through `mini.shared`: the only title or key that ever leaves. */
  item?: SharedItem & { appId: string; viewId: string };
  /** The app works in the person's own copy of the team's place. */
  personalCopy: boolean;
  since: number;
  followed: boolean;
}

export function liveOf(m: Mine): Live {
  const base = { v: 1 as const, since: m.since, ...(m.followed ? { via: "follow" as const } : {}) };
  if (m.item) return { ...base, app: m.item.appId, view: m.item.viewId, key: m.item.key, title: m.item.title };
  return m.app && !m.personalCopy && mayName(m.app) ? { ...base, app: m.app.id } : base;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const idOf = (v: unknown): string | undefined => (typeof v === "string" && ID.test(v) ? v : undefined);

/** A teammate's `live`, or null when it is not one. A field that is wrong is dropped; so is an item without an app to open it. */
export function parseLive(raw: unknown, now: number): Live | null {
  if (!isObj(raw) || raw.v !== 1) return null;
  const app = idOf(raw.app);
  const item = app ? parseSharedItem(raw) : null;
  const view = idOf(raw.view);
  const leads = str(raw.with).slice(0, 200), alone = (Array.isArray(raw.alone) ? raw.alone.slice(0, ALONE_MAX) : []).filter((x): x is string => typeof x === "string" && x.length <= 200);
  // A clock ahead of ours must not keep an old window on top for ever.
  const since = typeof raw.since === "number" && Number.isFinite(raw.since) && raw.since > 0 ? Math.min(raw.since, now) : 0;
  return {
    v: 1, since, ...(app && app !== CORE ? { app } : {}), ...(item && app !== CORE ? { key: item.key, title: item.title, ...(view ? { view } : {}) } : {}),
    ...(raw.via === "follow" ? { via: "follow" as const } : {}), ...(leads ? { with: leads } : {}), ...(alone.length ? { alone } : {}),
  };
}

// ------------------------------------------------------------------ who was heard from

interface Seen { id: string; name: string; session: string; account: string; org: string; workspace: string; project: string; seenAt: number; live: Live | null }
/** One entry for each window of each teammate: `account|org|user|session`. A window is in one workspace or project at a time. */
export type PeopleBook = ReadonlyMap<string, Seen>;

/**
 * Fold one event in. Only the room `core/people` counts, and never our own beats, from this computer or another. A `bye` takes one
 * window away, not the person: they may have Mini open elsewhere.
 */
export function applyPeople(book: PeopleBook, ev: PresenceEvent & { target?: { id?: unknown } }, now: number): PeopleBook {
  if (ev.mine === true || ev.target?.id !== PEOPLE_TARGET) return book;
  const id = str(ev.data?.peer?.id), session = str(ev.data?.session).slice(0, 200), account = str(ev.account), org = bare(str(ev.orgId));
  if (!id || !session || !account || !org) return book;
  const key = JSON.stringify([account, org, id, session]);
  const workspace = bare(str(ev.scope?.workspaceId)), project = bare(str(ev.scope?.projectId));
  const was = book.get(key);
  if (ev.data?.bye === true) {
    // A late goodbye to the place the window has since left says nothing about where it is now.
    if (!was || was.workspace !== workspace || was.project !== project) return book;
    const next = new Map(book);
    next.delete(key);
    return next;
  }
  const seenAt = heardAt(ev, now);
  if (was && was.seenAt > seenAt) return book;
  const next = new Map(book);
  const live = parseLive((ev.data?.peer as { live?: unknown } | undefined)?.live, now);
  next.set(key, { id, name: nameOf(ev.data?.peer?.name), session, account, org, workspace, project, seenAt, live });
  if (!was) {
    const theirs = [...next].filter(([, s]) => s.id === id && s.account === account && s.org === org);
    if (theirs.length > SESSIONS_MAX) next.delete(theirs.reduce((a, b) => (b[1].seenAt < a[1].seenAt ? b : a))[0]);
  }
  return next;
}

export function prunePeople(book: PeopleBook, now: number): PeopleBook {
  const kept = [...book].filter(([, s]) => now - s.seenAt <= PRESENCE_TTL_MS);
  return kept.length === book.size ? book : new Map(kept);
}

/** One person, as the list shows them. */
export interface Person extends Teammate {
  /** The app in front of them, when it is one of this workspace's and they show it. */
  app?: { id: string; name: string };
  /** What they have open in it, when it opens here too. */
  item?: SharedItem & { viewId?: string };
  /** They got there by following someone. */
  led: boolean;
}

/**
 * Who is here: everyone heard from in the active team place, as the window they used last has it, by name. `others` are teammates only
 * heard from in an app's own room (an older Mini, say): they are online, and nothing more is known.
 *
 * In a workspace its projects' people are here too, but their items live in the project and would not open from here, so only the app is said.
 */
export function peopleIn(book: PeopleBook, active: Context | undefined, now: number, appOf: (id: string) => { enabled: boolean; name: string } | undefined, others: readonly Teammate[] = []): Person[] {
  if (!active?.account || !active.org) return [];
  const org = bare(active.org), ws = bare(active.workspace), project = bare(active.project);
  const best = new Map<string, Seen>();
  for (const s of book.values()) {
    if (now - s.seenAt > PRESENCE_TTL_MS || s.account !== active.account || s.org !== org) continue;
    if (ws && s.workspace && s.workspace !== ws) continue;
    if (project && s.project && s.project !== project) continue;
    const was = best.get(s.id);
    const later = !was || (s.live?.since ?? 0) > (was.live?.since ?? 0) || ((s.live?.since ?? 0) === (was.live?.since ?? 0) && s.seenAt > was.seenAt);
    if (later) best.set(s.id, s);
  }
  const people = new Map<string, Person>(others.map((o) => [o.id, { id: o.id, name: nameOf(o.name), seenAt: o.seenAt, led: false }]));
  for (const s of best.values()) {
    const app = s.live?.app ? appOf(s.live.app) : undefined;
    const named = app?.enabled && s.live?.app ? { id: s.live.app, name: app.name } : undefined;
    const item = named && s.live?.key && s.live.title && s.workspace === ws && s.project === project
      ? { key: s.live.key, title: s.live.title, ...(s.live.view ? { viewId: s.live.view } : {}) } : undefined;
    people.set(s.id, { id: s.id, name: s.name, seenAt: s.seenAt, led: s.live?.via === "follow", ...(named ? { app: named } : {}), ...(item ? { item } : {}) });
  }
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

/** What the list says, whenever each was last heard from: the same words mean nothing has to be drawn again. */
export const shownAs = (people: readonly Person[]): string => JSON.stringify(people.map(({ seenAt: _, ...p }) => p));

/** The teammates heard from in exactly the active place: what is open here opens there too, and what this window says reaches them. */
export function reachedIn(book: PeopleBook, active: Context | undefined, now: number): Set<string> {
  const out = new Set<string>();
  if (!active?.account || !active.org) return out;
  for (const s of book.values()) {
    if (now - s.seenAt <= PRESENCE_TTL_MS && s.account === active.account && s.org === bare(active.org) && s.workspace === bare(active.workspace) && s.project === bare(active.project)) out.add(s.id);
  }
  return out;
}

/** Whether this is the item they have open. */
export const isAt = (p: Pick<Person, "app" | "item">, item: { appId: string; key: string }): boolean => !!p.app && p.app.id === item.appId && p.item?.key === item.key;

/** The people of `list` at this item. `was`, the last answer, comes back while nothing a person would see has changed, so nothing is drawn again. */
export function peopleAt(list: readonly Person[], item: { appId: string; key: string }, was: readonly Person[] = []): readonly Person[] {
  const at = list.filter((p) => isAt(p, item));
  return at.length === was.length && at.every((p, i) => p.id === was[i]?.id && p.name === was[i]?.name && p.item?.viewId === was[i]?.item?.viewId) ? was : at;
}

/** People named in full before the rest become a number. */
const NAMED = 3;
/** "Priya and Leo have this open", "Priya, Leo, Ana and 2 others have this open". */
export function openSays(people: readonly { name: string }[]): string {
  const more = people.length - NAMED;
  const all = [...people.slice(0, NAMED).map((p) => p.name), ...(more > 0 ? [`${more} ${more === 1 ? "other" : "others"}`] : [])];
  return `${all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all.join("")} ${people.length === 1 ? "has" : "have"} this open`;
}

/** "Sprint plan in Canvas", "In Canvas", or "Online". */
export const placeOf = (p: Pick<Person, "app" | "item">): string => (!p.app ? "Online" : p.item ? `${p.item.title} in ${p.app.name}` : `In ${p.app.name}`);

// ------------------------------------------------------------------ following

export interface Following {
  id: string; name: string;
  /** The teammate's item last gone to (`refOf`), so going nowhere new opens nothing. */
  seen: string | null;
  /** The pane the person was in when it began or that following opened: leaving it by hand ends it. */
  pane: string | null;
  /** The item that pane should show; once it has (`landed`), another one there was opened by hand. */
  key: string | null; landed: boolean;
  /** This pane's item came from following, not from the person. */
  jumped: boolean;
}

/** The pane in front here, with the shared item it shows. */
export interface Front { pane: string; appId: string; key: string | null }

export const refOf = (p: Person): string | null => (p.app && p.item ? JSON.stringify([p.app.id, p.item.key]) : null);

export const startFollowing = (p: Pick<Person, "id" | "name">, front: Front | null): Following =>
  ({ id: p.id, name: p.name, seen: null, pane: front?.pane ?? null, key: null, landed: false, jumped: false });

/** The pane in front changed: the same following, one that has arrived, or null when the person went somewhere by hand. */
export function followFront(f: Following, front: Front | null): Following | null {
  if ((front?.pane ?? null) !== f.pane) return null;
  if (!f.key || !front?.key) return f;
  if (front.key === f.key) return f.landed ? f : { ...f, landed: true };
  return f.landed ? null : f;
}

/** What following does about where the teammate is now: open their item, note that it is already in front, or nothing. */
export function followNext(f: Following, p: Person, front: Front | null): "open" | "here" | "stay" {
  const ref = refOf(p);
  if (!ref || p.led || ref === f.seen) return "stay";
  return front?.key === p.item?.key && front?.appId === p.app?.id ? "here" : "open";
}

/** Whether what is in front here came from following: said to teammates so nobody follows it back. */
export const wasLed = (f: Following | null, front: Front | null): boolean => !!f?.jumped && !!front && front.pane === f.pane && (!f.landed || front.key === f.key);

/** How much longer to wait before opening something over a person who is typing or pressing. */
export const idleWait = (lastInputAt: number, now: number): number => Math.max(0, lastInputAt + FOLLOW_IDLE_MS - now);

/** Where a followed teammate is when there is nothing to go to: the chip says it, and nothing moves. Empty while they are at a shared item. */
export function followNote(p: Pick<Person, "app" | "item" | "led">): string {
  if (p.led) return "Following someone else";
  return p.item ? "" : p.app ? placeOf(p) : "Nothing shared open";
}

/** The same as a sentence, for a screen reader. */
export function followSays(p: Person): string {
  if (p.led) return `${p.name} is following someone else.`;
  return p.item && p.app ? `${p.name} is in ${p.item.title} in ${p.app.name}.` : p.app ? `${p.name} is in ${p.app.name}.` : `${p.name} has nothing shared open.`;
}
