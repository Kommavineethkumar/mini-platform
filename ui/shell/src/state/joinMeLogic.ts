// "Look at this with me", as pure functions (no signals, no fetch): what an ask and an answer look like inside a heartbeat of
// `core/people`, what of a teammate's heartbeat counts as one, and how often anyone may ask. `joinMe.ts` feeds these.
//
// An ask is not a message of its own: it stands in every heartbeat for about a minute, so one that is lost, or that the host folds
// into a newer one, still arrives. A Mini that does not know the fields reads the heartbeat as before.
import type { Context } from "@mini/types";
import { parseSharedItem, type SharedItem } from "@mini/types/sharedItem";
import { bare, type PresenceEvent } from "./inboxLogic";
import { CORE } from "./layout";
import { PEOPLE_TARGET, type Person } from "./peopleHereLogic";

/** How long an ask stands, and how long an answer is shown. */
export const ASK_MS = 60_000;
/** The asker waits a little longer than the ask stands: it began a moment earlier. */
export const ASKED_MS = ASK_MS + 10_000;
/** The same person is asked at most this often. */
export const ASK_AGAIN_MS = 20_000;
/** What is taken in from one teammate, at most this often; their own Mini keeps to `ASK_AGAIN_MS`. */
const TAKE_EVERY_MS = 15_000;
/** One teammate raises a card at most this often. */
const CARD_EVERY_MS = 60_000;
/** Cards up at once; the others wait their turn, so asks never push Mini's other notices away. */
export const CARDS_MAX = 2;
/** Asks held at once, and senders and ids remembered. */
export const HELD_MAX = 12;
const SENDERS_MAX = 64, IDS_MAX = 16;
/** Most people in one ask: more than that is a meeting, and would not fit a heartbeat. */
export const ASK_PEOPLE_MAX = 24;
/** Bytes the asks and answers may add to a heartbeat. The Portal takes 4 KB in all and refuses the rest. */
export const EXTRA_BYTES_MAX = 2400;

export interface JoinItem extends SharedItem { appId: string; viewId?: string }
export type Say = "coming" | "later";

/** What goes into `live` of a heartbeat. */
export interface WireAsk { id: string; app: string; view?: string; key: string; title: string; to: string[] }
export interface WireAnswer { id: string; say: Say }
export interface Extras { asks?: WireAsk[]; answers?: WireAnswer[] }

// ------------------------------------------------------------------ asking

/** One teammate this window asked. Those asked in one press share the id. */
export interface Asked { id: string; name: string; item: JoinItem; at: number; say?: Say; saidAt?: number }
export type AskedBook = ReadonlyMap<string, Asked>;
export interface Answer extends WireAnswer { at: number }

const until = (a: Asked): number => (a.saidAt !== undefined ? a.saidAt + ASK_MS : a.at + ASKED_MS);
export const pruneAsked = (book: AskedBook, now: number): AskedBook => {
  const kept = [...book].filter(([, a]) => now < until(a));
  return kept.length === book.size ? book : new Map(kept);
};

const sameItem = (a: { appId: string; key: string }, b: { appId: string; key: string }): boolean => a.appId === b.appId && a.key === b.key;
const isAt = (p: Person, item: JoinItem): boolean => !!p.app && !!p.item && sameItem({ appId: p.app.id, key: p.item.key }, item);

/** Who may be asked to `item` now: here in this very place, not at it already, and not asked a moment ago or answered just now. */
export function askable(people: readonly Person[], reached: ReadonlySet<string>, item: JoinItem | null, book: AskedBook, now: number): Person[] {
  if (!item) return [];
  return people.filter((p) => {
    if (!reached.has(p.id) || isAt(p, item)) return false;
    const was = book.get(p.id);
    if (!was || now >= until(was)) return true;
    return !was.say && !sameItem(was.item, item) && now - was.at >= ASK_AGAIN_MS;
  });
}

/** What a teammate's row says about the ask: nothing once they are there. */
export function askedNote(p: Person, was: Asked | undefined, now: number): string {
  if (!was || now >= until(was) || (was.say === "coming" && isAt(p, was.item))) return "";
  return was.say === "coming" ? "Coming" : was.say === "later" ? "Not now" : "Asked";
}

/** When something about these will next look different, or null. */
export function nextChange(book: AskedBook, held: readonly { until: number }[], now: number): number | null {
  const times = [...[...book.values()].flatMap((a) => [a.at + ASK_AGAIN_MS, until(a)]), ...held.map((h) => h.until)].filter((t) => t > now);
  return times.length ? Math.min(...times) : null;
}

const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;

/** The asks and answers that stand now, newest first, as far as they fit. An older one that does not fit was sent before. */
export function extrasOf(book: AskedBook, answers: readonly Answer[], now: number): Extras {
  const asks = new Map<string, WireAsk & { at: number }>();
  for (const [to, a] of book) {
    if (a.say || now >= a.at + ASK_MS) continue;
    const was = asks.get(a.id);
    if (was) was.to.push(to);
    else asks.set(a.id, { id: a.id, app: a.item.appId, ...(a.item.viewId ? { view: a.item.viewId } : {}), key: a.item.key, title: a.item.title, to: [to], at: a.at });
  }
  let left = EXTRA_BYTES_MAX;
  const fits = (v: unknown): boolean => { const n = bytes(v) + 1; if (n > left) return false; left -= n; return true; };
  const said = [...answers].filter((a) => now < a.at + ASK_MS).sort((a, b) => b.at - a.at).map(({ id, say }) => ({ id, say })).filter(fits);
  const out: WireAsk[] = [];
  for (const { at: _at, ...ask } of [...asks.values()].sort((a, b) => b.at - a.at)) { if (!fits(ask)) break; out.push(ask); }
  return { ...(out.length ? { asks: out } : {}), ...(said.length ? { answers: said } : {}) };
}

/** An answer came from teammate `from`: the book with it, or the same book when nobody asked them that. */
export function answered(book: AskedBook, from: string, answers: readonly WireAnswer[], now: number): AskedBook {
  const was = book.get(from);
  const say = was && !was.say && now < until(was) ? answers.find((a) => a.id === was.id)?.say : undefined;
  return was && say ? new Map(book).set(from, { ...was, say, saidAt: now }) : book;
}

const names = (all: readonly string[]): string => (all.length < 3 ? all.join(" and ") : `${all.slice(0, 2).join(", ")} and ${all.length - 2} more`);

/** "Priya", or "3 teammates". */
export const whom = (people: readonly { name: string }[]): string => (people.length === 1 ? people.map((p) => p.name).join("") : `${people.length} teammates`);

/** "Priya and Bo are coming. Zed said not now." */
export function answersSay(all: readonly Pick<Asked, "name" | "say">[]): string {
  const coming = all.filter((a) => a.say === "coming").map((a) => a.name), later = all.filter((a) => a.say === "later").map((a) => a.name);
  return [coming.length ? `${names(coming)} ${coming.length === 1 ? "is" : "are"} coming.` : "", later.length ? `${names(later)} said not now.` : ""].filter(Boolean).join(" ");
}

// ------------------------------------------------------------------ being asked

/** An ask a teammate sent, as this window holds it. */
export interface Ask { id: string; from: string; name: string; item: JoinItem; appName: string; until: number }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const idOf = (v: unknown): string | undefined => (typeof v === "string" && ID.test(v) ? v : undefined);
const some = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);

/** A heartbeat of the room for exactly the active place: who sent it, by the Portal's word, and what it says. */
export function beatHere(ev: PresenceEvent & { target?: { id?: unknown } }, active: Context | undefined): { from: string; name: string; mine: boolean; live: Record<string, unknown> } | null {
  if (ev.target?.id !== PEOPLE_TARGET || ev.data?.bye === true || !active?.account || !active.org) return null;
  if (str(ev.account) !== active.account || bare(str(ev.orgId)) !== bare(active.org)) return null;
  if (bare(str(ev.scope?.workspaceId)) !== bare(active.workspace) || bare(str(ev.scope?.projectId)) !== bare(active.project)) return null;
  const from = str(ev.data?.peer?.id), live = (ev.data?.peer as { live?: unknown } | undefined)?.live;
  if (!from || !isObj(live) || live.v !== 1) return null;
  return { from, name: [...str(ev.data?.peer?.name).trim()].slice(0, 80).join("") || "A teammate", mine: ev.mine === true, live };
}

export function parseAnswers(live: Record<string, unknown>): WireAnswer[] {
  return some(live.answers, 16).flatMap((a) => {
    const id = isObj(a) ? idOf(a.id) : undefined;
    return isObj(a) && id && (a.say === "coming" || a.say === "later") ? [{ id, say: a.say }] : [];
  });
}

/** The newest ask in a heartbeat that is for `me`, or null. Every field was written by a teammate's computer. */
export function parseAsk(live: Record<string, unknown>, me: string): { id: string; item: JoinItem } | null {
  for (const a of some(live.asks, 8)) {
    if (!isObj(a) || !some(a.to, 64).includes(me)) continue;
    const id = idOf(a.id), app = idOf(a.app), view = idOf(a.view), item = parseSharedItem(a);
    if (id && app && app !== CORE && item) return { id, item: { appId: app, key: item.key, title: item.title, ...(view ? { viewId: view } : {}) } };
  }
  return null;
}

/** What is remembered of each sender, so a teammate's Mini that asks without end is heard once in a while. */
export interface Heard { ids: readonly string[]; takenAt: number; cardAt: number }
export type HeardBook = ReadonlyMap<string, Heard>;

/** Take an ask in or not: `card` raises one, `list` shows it only in the teammate's row, `drop` is an old one or too many. */
export function takeAsk(book: HeardBook, from: string, id: string, cardUp: boolean, now: number): { how: "card" | "list" | "drop"; book: HeardBook } {
  const was = book.get(from);
  if (was && (was.ids.includes(id) || now - was.takenAt < TAKE_EVERY_MS)) return { how: "drop", book };
  // A newer ask takes the place of the card that is up; a card the person has put away does not come back within the minute.
  const card = cardUp || !was || now - was.cardAt >= CARD_EVERY_MS;
  const next = new Map(book);
  next.delete(from);
  next.set(from, { ids: [id, ...(was?.ids ?? [])].slice(0, IDS_MAX), takenAt: now, cardAt: card && !cardUp ? now : was?.cardAt ?? now });
  // A sender is put last whenever they are heard, so the first is the one unheard longest.
  if (next.size > SENDERS_MAX) next.delete(next.keys().next().value ?? "");
  return { how: card ? "card" : "list", book: next };
}

/** "Priya asks you to join them in Launch plan in Canvas." */
export const askSays = (a: Pick<Ask, "name" | "item" | "appName">): string => `${a.name} asks you to join them in ${a.item.title} in ${a.appName}.`;
