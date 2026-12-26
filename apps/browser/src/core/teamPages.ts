// The team's reading list: pages people in one workspace or project put in front of each other, each with who added it and why, and
// what each of them has read. The pure part: what may leave this computer, what is believed of what comes in, and the rows a page
// shows. The room and the words are in ../teamPages.ts, the list in ui/TeamPages.tsx, the line over an open page in ui/TeamPageNote.tsx.
//
// What crosses is only what a person typed or saw in the "Add to team reading list" dialog and then pressed Add on: an address with
// its sign-in parts taken out, the page's title, and their own words. Never a private tab's page, never an address only this computer
// can open, and never that somebody has a page open. "Read" is said only when a person presses it.
//
// The room holds one entry for each page (`p:<id>`) and one for each reader (`r:<person>`, the ids they have read), so a big team
// does not fill it with a mark for every page and person.
import type { CollabEntry } from "@mini/types";
import { laterKey, laterTitle } from "./readLater";
import { isDay } from "./teamNeeded";
import { displayUrl, isWebUrl } from "./url";
import { shareableUrl } from "./walkthrough";

export const TEAM_PAGES_ROOM = "team-pages";
export const TEAM_PAGES_MAX = 200;
export const WHY_MAX = 200;
export const TITLE_MAX = 200;
const NAME_MAX = 200, ID_MAX = 128;

export interface Person { id: string; name: string }
export interface TeamPage { v: 1; url: string; title: string; why?: string; /** The day the team is to have read it by ("2026-12-26"), when who added it said one. */ needed?: string; at: number; by: Person }
export interface TeamReads { v: 1; read: string[]; by: Person }
export type TeamEntry = TeamPage | TeamReads;

// ---------------------------------------------------------------- what may leave

/** Parts of an address that let its holder in, beyond the ones a walkthrough takes out: anything named like a secret, whatever comes before or after. */
const SECRET_PART = /token|secret|passw|signature|credential|assertion|jwt|saml|api[-_]?key|(^|[-_.])otp$/i;
/** A signed token or a sign-in ticket by its shape, whatever its part is called. */
const SECRET_VALUE = /^(eyJ[\w-]+\.|ST-\d+-|sk-|gh[opsu]_)/;
const LOOPBACK = /^(localhost|.+\.localhost|127(\.\d{1,3}){3}|0\.0\.0\.0|\[::1?\]|\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\])$/i;
const NEARBY = /^(10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}|169\.254(\.\d{1,3}){2}|\[f[cd][0-9a-f]{2}:.*\]|\[fe[89ab][0-9a-f]:.*\]|[^.:[\]]+|.+\.(local|lan|home|internal|home\.arpa))$/i;

/** The address the team may get, or null. A name and password, and every part that signs somebody in, are left out. */
export function teamUrl(raw: string): string | null {
  const safe = shareableUrl(raw);
  if (!safe) return null;
  const u = new URL(safe);
  const secret = ([k, v]: [string, string]) => SECRET_PART.test(k) || SECRET_VALUE.test(v);
  for (const [k] of [...u.searchParams].filter(secret)) u.searchParams.delete(k);
  if (u.hash.includes("=") && [...new URLSearchParams(u.hash.replace(/^#[^?]*\?|^#[!/]*/, ""))].some(secret)) u.hash = "";
  return LOOPBACK.test(u.hostname) ? null : u.toString();
}

/**
 * A long run of letters and digits that nobody typed: the kind of code an "anyone with the link" address holds. A headline in an
 * address is words joined by dashes, so one of the pieces between them must itself mix letters and digits.
 */
const looksLikeCode = (s: string) => (s.match(/[A-Za-z0-9_-]{20,}/g) ?? []).some((run) =>
  run.split(/[-_]/).some((p) => p.length >= 12 && /\d/.test(p) && /[A-Za-z]/.test(p)));

export type Refusal = "private" | "notWeb" | "here";
export interface Offer {
  url: string; title: string;
  /** Sign-in parts were taken out of the address. */
  cut: boolean;
  /** The address holds a long code, so it may open the page for anyone who has it. */
  code: boolean;
  /** Only people on the same network can open it. */
  nearby: boolean;
}
/** Empty for an address that is still being typed, such as "https://". */
function hostOf(url: string): string { try { return new URL(url).hostname; } catch { return ""; } }
/** What would be shared of a page, before anything is, or why it cannot be. */
export function teamOffer(p: { url: string; title: string; private?: boolean }): Offer | Refusal {
  if (p.private) return "private";
  if (!isWebUrl(p.url)) return "notWeb";
  const url = teamUrl(p.url);
  if (!url) return LOOPBACK.test(hostOf(p.url)) ? "here" : "notWeb";
  const u = new URL(url);
  let path = u.pathname + u.search + u.hash;
  try { path = decodeURIComponent(path); } catch { /* as written */ }
  return { url, title: laterTitle(p.title, url).slice(0, TITLE_MAX), cut: url !== new URL(p.url).toString(), code: looksLikeCode(path), nearby: NEARBY.test(u.hostname) };
}

/** The person's own words as one plain line. */
export const cleanWhy = (s: string): string => laterTitle(s, "").slice(0, WHY_MAX).trim();

// ---------------------------------------------------------------- what is believed

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
export const isPerson = (v: unknown): v is Person => isObj(v) && isText(v.id, ID_MAX) && v.id !== "" && isText(v.name, NAME_MAX);
export const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const PAGE_ID = /^p:[A-Za-z0-9_-]{4,64}$/;

function isPage(v: unknown): v is TeamPage {
  return isObj(v) && v.v === 1 && typeof v.url === "string" && teamUrl(v.url) === v.url && isText(v.title, TITLE_MAX) && laterTitle(v.title, "") === v.title
    && (v.why === undefined || (isText(v.why, WHY_MAX) && v.why !== "" && cleanWhy(v.why) === v.why)) && (v.needed === undefined || isDay(v.needed)) && isTime(v.at) && isPerson(v.by);
}
const isReads = (v: unknown): v is TeamReads =>
  isObj(v) && v.v === 1 && isPerson(v.by) && Array.isArray(v.read) && v.read.length <= TEAM_PAGES_MAX * 2 && v.read.every((x) => typeof x === "string" && PAGE_ID.test(x));

/** The room's `validate`. */
export function teamPagesProblem(id: string, value: unknown): string | null {
  if (PAGE_ID.test(id)) return isPage(value) ? null : "That is not a page for the reading list.";
  if (id.startsWith("r:")) return isReads(value) ? null : "That is not a list of read pages.";
  return "The reading list does not hold that.";
}

// ---------------------------------------------------------------- the rows

export interface TeamRow extends TeamPage {
  id: string; mine: boolean;
  /** I said I have read it. */
  read: boolean;
  /** Everyone else who said so. */
  readers: Person[];
  /** Still on its way to the team. */
  pending: boolean;
}

/**
 * The list, newest first. An entry counts only as what the Portal says its writer wrote: a page in somebody else's name, or read marks
 * for somebody else, are left out. Two people who added one page at the same moment make one row, the first of them.
 */
export function teamRows(entries: readonly CollabEntry<TeamEntry>[], me: string | undefined): TeamRow[] {
  const readers = new Map<string, Person[]>();
  for (const e of entries) {
    if (!e.id.startsWith("r:") || !isReads(e.value) || e.value.by.id !== e.by || e.id !== `r:${e.by}`) continue;
    for (const id of new Set(e.value.read)) readers.set(id, [...(readers.get(id) ?? []), e.value.by]);
  }
  const rows = entries.flatMap((e): TeamRow[] => {
    if (!PAGE_ID.test(e.id) || !isPage(e.value) || e.value.by.id !== e.by) return [];
    const all = readers.get(e.id) ?? [];
    return [{ ...e.value, id: e.id, mine: e.by === me, read: all.some((p) => p.id === me), readers: all.filter((p) => p.id !== me && p.id !== e.by), pending: !!e.pending }];
  }).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  const seen = new Set<string>();
  return rows.filter((r) => { const k = laterKey(r.url); return !seen.has(k) && !!seen.add(k); }).reverse();
}

/** Waiting for me: someone else added it and I have not said I read it. */
export const isNew = (r: TeamRow): boolean => !r.mine && !r.read;
export const findTeamPage = <T extends { url: string }>(rows: readonly T[], url: string): T | undefined => {
  const clean = rows.length ? teamUrl(url) : null;
  return clean ? rows.find((r) => laterKey(r.url) === laterKey(clean)) : undefined;
};
/** My read marks with `id` in or out, and ids of pages no longer on the list let go. */
export const markedReads = (old: TeamReads | undefined, me: Person, id: string, read: boolean, live: ReadonlySet<string>): TeamReads => {
  const rest = (old?.read ?? []).filter((x) => x !== id && live.has(x));
  return { v: 1, read: read ? [...rest, id] : rest, by: me };
};

export const teamPageName = (r: Pick<TeamPage, "title" | "url">): string => r.title || displayUrl(r.url) || r.url;
/** "Ben", "Ben and Asha", "Ben, Asha and Vic", "Ben, Asha and 3 others". Empty for nobody. */
export function peopleWords(names: readonly string[]): string {
  const [a = "", b, c] = names;
  if (!b) return a;
  if (!c) return `${a} and ${b}`;
  return names.length === 3 ? `${a}, ${b} and ${c}` : `${a}, ${b} and ${names.length - 2} others`;
}
/** "Read by Ben and Asha". Empty when nobody has. */
export const readersWords = (readers: readonly Person[]): string => (readers.length ? `Read by ${peopleWords(readers.map((p) => p.name || "Someone"))}` : "");
