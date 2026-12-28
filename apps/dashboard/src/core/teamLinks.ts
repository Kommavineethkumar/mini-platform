// Team links: the list of links a team keeps together. Pure: what is in the shared room, which of it may be shown, the order,
// and the words for who added what. teamLinksState.ts holds the room; ui/TeamLinks.tsx and ui/TeamLinksEditor.tsx draw it.
//
// Four kinds of entry, so two people changing the list at once never write the same one unless they mean the same thing:
//   link.<key>   what it opens and the title it came with. Written once, so `by` and `at` (the Portal's) say who added it and when.
//   title.<key>  the title it was given later.
//   url.<key>    the web address it was given later. An app from before this kind drops it and goes on opening, and showing, the
//                address the link came with; rewriting `link.<key>` instead would lose who added the link.
//   place.<key>  where it was moved to.
// Removing takes only `link.<key>` away. Putting it back finds whatever others did to its title, address and place in the meantime.
import { carriesSignIn } from "@mini/types/pageAddress";
import { ADDRESS_WANTED, CORE_PAGES, siteName, webAddress } from "./links";
import { plain } from "./teamToday";

export const LINKS_ROOM = "team-links";
/** The list as this computer last saw it, in `storage.kv` (per workspace): shown while the room opens, and offline. */
export const LINKS_LAST_KEY = "dashboard.teamLinks.last";
export const TITLE_MAX = 80;
export const LINKS_MAX = 100;
/** Shown at most: a few more than may be added, for links added by several people at the same moment. */
const SHOWN_MAX = 150;
const NAME_MAX = 64, ADDRESS_MAX = 2000, KEY_MAX = 200;
/** What is left of a removed link is cleared away after this long; until then an Undo can still find it. */
const LEFT_MS = 24 * 3_600_000;
const JUST_NOW_MS = 2 * 60_000;

export interface LinkTarget { url?: string; app?: string; view?: string }
/** `name`: how the writer is called, as they were when they wrote it. Who they are is only ever `by`. */
export interface LinkValue extends LinkTarget { title: string; name: string; pos: string; /** Put back after it was removed. */ back?: true }
export interface TitleValue { title: string; name: string }
export interface AddressValue { url: string; name: string }
export interface PlaceValue { pos: string }
export type LinksValue = LinkValue | TitleValue | AddressValue | PlaceValue;
/** What the room gives for an entry (`CollabEntry`). */
export interface RoomEntry { id: string; value: unknown; seq: number; by: string; at: number; pending?: boolean }
interface Who { by: string; name: string; at: number }
export interface TeamLink extends LinkTarget {
  key: string; title: string; pos: string; seq: number; pending: boolean;
  added: Who & { back: boolean };
  renamed?: Who;
  /** Who gave it the address it opens now, when that is not the one it came with. */
  readdressed?: Who;
  /** The title entry's `seq` (0: none yet), to notice a title that changed while this person was typing one. */
  titleSeq: number;
  /** The same for its address. */
  urlSeq: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
const APP = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/, VIEW = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const split = (id: string): [kind: string, key: string] | null => {
  const at = id.indexOf("."), key = id.slice(at + 1);
  return at > 0 && KEY.test(key) ? [id.slice(0, at), key] : null;
};
export const linkId = (key: string) => `link.${key}`;
export const titleId = (key: string) => `title.${key}`;
export const addressId = (key: string) => `url.${key}`;
export const placeId = (key: string) => `place.${key}`;

// ---------------------------------------------------------------- where a link goes

export const HAS_LOGIN = "This address has a name or password in it, and everyone would see it. Take it out first.";
export const HAS_CODE = "This link may hold a sign-in code, and everyone would see it. Use the page's link without the code.";
/** An address that may be opened from the list: what Quick links takes, short enough, and with no name or password in it. */
function openable(text: string): string | null {
  const url = text.length <= ADDRESS_MAX ? webAddress(text) : null;
  return url && url.length <= ADDRESS_MAX && !hasLogin(url) ? url : null;
}
/** An address the team may be given: one that may be opened, and that lets nobody in as someone else. */
export function teamAddress(text: string): string | null {
  const url = openable(text);
  return url && !carriesSignIn(url) ? url : null;
}
export function hasLogin(address: string): boolean {
  try { const u = new URL(webAddress(address) ?? ""); return !!(u.username || u.password); } catch { return false; }
}

/** What to say about a typed address that `teamAddress` does not take. */
export const addressProblem = (text: string): string => (hasLogin(text) ? HAS_LOGIN : openable(text) ? HAS_CODE : ADDRESS_WANTED);

/**
 * What a stored value opens, checked again on the way out: a web address, an app's view, or one of Mini's own pages. Else null.
 * A link stays in the list, where it can be changed or removed, also when `teamAddress` would not take its address.
 */
export function targetOf(v: unknown): LinkTarget | null {
  if (!isObj(v)) return null;
  if (v.url !== undefined) {
    // Only an address written whole is one here: a teammate's page would have made it so.
    const url = typeof v.url === "string" && /^https?:\/\//i.test(v.url) && v.app === undefined ? openable(v.url) : null;
    return url ? { url } : null;
  }
  if (typeof v.app !== "string" || !APP.test(v.app)) return null;
  if (v.app === "core") return CORE_PAGES.some(([p]) => p === v.view) ? { app: "core", view: v.view as string } : null;
  if (v.view !== undefined && (typeof v.view !== "string" || !VIEW.test(v.view))) return null;
  return { app: v.app, view: v.view ?? "main" };
}

const SITE_SHOWN = 40;
/** The site a link opens, as it is shown beside the title. A very long one keeps its end, where the site's own name is. */
export function siteShown(url: string): string {
  const site = siteName(url);
  return site.length > SITE_SHOWN ? `…${site.slice(-SITE_SHOWN)}` : site;
}

// ---------------------------------------------------------------- the order

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const digit = (n: number) => DIGITS.charAt(n);
const MID = digit(31);
const at = (c: string | undefined) => (c === undefined ? 0 : DIGITS.indexOf(c));
const validPos = (v: unknown): v is string => typeof v === "string" && v.length <= KEY_MAX && /^[0-9A-Za-z]*[1-9A-Za-z]$/.test(v);

function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    let n = 0;
    while ((a[n] ?? "0") === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const lo = at(a[0]), hi = b === null ? DIGITS.length : at(b[0]);
  if (hi - lo > 1) return digit(Math.round((lo + hi) / 2));
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return digit(lo) + midpoint(a.slice(1), null);
}
/** A key between two others (null: the start, or the end). `a` is before `b`. */
export function between(a: string | null, b: string | null): string {
  if (a === null) {
    if (b === null) return MID;
    const last = at(b[b.length - 1]);
    return last > 1 ? b.slice(0, -1) + digit(last - 1) : `${b.slice(0, -1)}0${MID}`;
  }
  if (b !== null) return midpoint(a, b);
  const last = at(a[a.length - 1]);
  return last < DIGITS.length - 1 ? a.slice(0, -1) + digit(last + 1) : a + MID;
}

type Placed = Pick<TeamLink, "key" | "pos">;
const inOrder = (a: Placed, b: Placed) => (a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/** The key for a link added at the end of the list. */
export function endPos(list: readonly Placed[]): string {
  const pos = between(list.at(-1)?.pos ?? null, null);
  return validPos(pos) ? pos : MID;
}

/**
 * The places to write so that `key` stands at `to`. One, as a rule. Links added at the same moment can share a place: then the
 * ones that would stand on the wrong side of it move along. Empty when it stands there already.
 */
export function moveTo(list: readonly Placed[], key: string, to: number): Placed[] {
  const one = list.find((l) => l.key === key);
  if (!one || to < 0 || to >= list.length || list[to] === one) return [];
  const rest = list.filter((l) => l !== one);
  const before = rest[to - 1]?.pos ?? null;
  let end = to;
  if (before !== null) while ((rest[end]?.pos ?? "~") <= before) end++; // "~" stands after every key
  const next = rest[end]?.pos ?? null, out: Placed[] = [];
  let last = before;
  for (const l of [one, ...rest.slice(to, end)]) { last = between(last, next); out.push({ key: l.key, pos: last }); }
  if (out.every((p) => validPos(p.pos))) return out;
  // Moved back and forth so often that the keys ran out of room: number the whole list afresh.
  const fresh: Placed[] = [];
  for (const l of [...rest.slice(0, to), one, ...rest.slice(to)]) fresh.push({ key: l.key, pos: between(fresh.at(-1)?.pos ?? null, null) });
  return fresh;
}

// ---------------------------------------------------------------- the list

/** Why the room must not keep a value (the room's `validate`), or null when it may. */
export function linksProblem(id: string, v: unknown): string | null {
  const [kind] = split(id) ?? [];
  if (!isObj(v)) return "not a link";
  if (kind === "place") return validPos(v.pos) ? null : "not a place";
  if (kind === "url") return v.app === undefined && targetOf(v)?.url ? null : "not an address";
  if (!plain(v.title, TITLE_MAX)) return "no title";
  if (kind === "title") return null;
  if (kind !== "link") return "not a link";
  return !validPos(v.pos) ? "not a place" : targetOf(v) ? null : "not an address";
}

/** The links in the room, in order. Whatever is not surely a link that may be opened is left out. */
export function readLinks(entries: readonly RoomEntry[]): TeamLink[] {
  const good = new Map<string, RoomEntry>();
  for (const e of entries) if (linksProblem(e.id, e.value) === null) good.set(e.id, e);
  const who = (e: RoomEntry): Who => ({ by: e.by, name: plain((e.value as { name?: unknown }).name, NAME_MAX), at: e.at });
  const out: TeamLink[] = [];
  for (const e of good.values()) {
    const [kind, key] = split(e.id) ?? [], to = targetOf(e.value);
    if (kind !== "link" || !key || !to) continue;
    const v = e.value as LinkValue, title = good.get(titleId(key)), place = good.get(placeId(key)), url = good.get(addressId(key));
    out.push({
      key, ...(url ? targetOf(url.value) : to), seq: e.seq, titleSeq: title?.seq ?? 0, urlSeq: url?.seq ?? 0,
      title: plain((title?.value as TitleValue | undefined)?.title ?? v.title, TITLE_MAX),
      pos: (place?.value as PlaceValue | undefined)?.pos ?? v.pos,
      pending: !!(e.pending || title?.pending || url?.pending),
      added: { ...who(e), back: v.back === true },
      ...(title ? { renamed: who(title) } : {}),
      ...(url ? { readdressed: who(url) } : {}),
    });
  }
  return out.sort(inOrder).slice(0, SHOWN_MAX);
}

/** What is left of links removed over a day ago: their later titles, addresses and places, which nobody can reach any more. */
export function leftovers(entries: readonly RoomEntry[], now: number): RoomEntry[] {
  const here = new Set(entries.map((e) => e.id));
  return entries.filter((e) => {
    const [kind, key = ""] = split(e.id) ?? [];
    return (kind === "title" || kind === "url" || kind === "place") && !here.has(linkId(key)) && !e.pending && now - e.at > LEFT_MS;
  }).slice(0, 40);
}

export const newTitle = (title: string, name: string): TitleValue => ({ title: plain(title, TITLE_MAX), name: plain(name, NAME_MAX) });

// ---------------------------------------------------------------- words

/** When something was done, for a list that lives for months: the time today, then the day. */
export function dayWords(at: number, now: number): string {
  if (!Number.isFinite(at) || at <= 0) return "";
  if (now - at < JUST_NOW_MS) return "just now";
  const d = new Date(at), n = new Date(now);
  if (d.toDateString() === n.toDateString()) return `today at ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
  if (d.toDateString() === new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1).toDateString()) return "yesterday";
  return d.toLocaleDateString(undefined, { day: "numeric", month: "long", ...(d.getFullYear() === n.getFullYear() ? {} : { year: "numeric" }) });
}

/** Who added a link and when, and who gave it its title or its address if that came later. Whose it is comes from `by`, the name is what they go by. */
export function whoWords(l: TeamLink, me: string | undefined, now: number): string {
  const say = (did: string, w: Who) => [`${did} by ${w.by === me ? "you" : w.name || "a teammate"}`, dayWords(w.at, now)].filter(Boolean).join(", ");
  return [say(l.added.back ? "Put back" : "Added", l.added), ...(l.renamed ? [say("Renamed", l.renamed)] : []), ...(l.readdressed ? [say("Address changed", l.readdressed)] : [])].map((s) => `${s}.`).join(" ");
}
