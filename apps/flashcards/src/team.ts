// A deck shared with a team workspace or project: the rules. Pure; the worker keeps (store.ts), useTeamDecks.ts reads and writes
// the rooms.
//
// Everyone has a deck of their own. A shared one is that same deck with a link to the workspace's: what its cards say goes both
// ways, and when they come back, what is paused and how a review went stay in the person's own storage and are never sent.
// So reviews, the widget and the Agent work on a shared deck as on any other, and without a connection.
//
// The room `deck-<id>`: `deck`, its name and who shared it, and one entry a card, `c:<card>`. Without `deck` it is no longer
// shared: a copy then only loses its link, whatever else is missing. The room `decks` lists them: `d:<id>`, for people to find.
//
// A card remembers what it said when both sides last agreed (`Mark.as`). So it is known which side changed: here only, it is
// sent; there only, it is taken over; on both, what the workspace has stands, since others have read it by then.
import { type Book, type Card, cutTo, type Deck, dropCard, insertCard, NAME_MAX, type Pair, pairKey, allCards, pairProblem, Refusal, replaceCard, tidy, tidyName } from "./decks";
import { cleanPlan, type Plan } from "./schedule";

export const INDEX_ROOM = "decks";
export const deckRoom = (id: string): string => `deck-${id}`;
export const HEAD = "deck";
export const cardEntry = (id: string): string => `c:${id}`;
export const listEntry = (id: string): string => `d:${id}`;
/** Beside it, while people answer its cards together (round.ts). */
export const liveEntry = (id: string): string => `r:${id}`;
/** Beside it, when somebody set a time for a live round. */
export const planEntry = (id: string): string => `t:${id}`;
/** Beside it, while people answer some of its cards in their own time (round.ts). */
export const ownEntry = (id: string): string => `o:${id}`;
/** Beside it, when somebody set a day by which people want to know its cards. */
export const byEntry = (id: string): string => `b:${id}`;
/** Beside it, how many of its cards somebody asks about (checks.ts). */
export const askedEntry = (id: string): string => `q:${id}`;
/** Beside it, how many cards of it wait for somebody who knows the answer (wanted.ts). */
export const openEntry = (id: string): string => `n:${id}`;
/** A room holds 2,000 entries: this many cards and some room to spare. */
export const TEAM_CARDS_MAX = 1900;
/** How many cards one answer of the worker sends on. */
export const PUSH_MAX = 200;
/** How many cards that were taken out by others keep how well the person knew them, for when they are put back. */
const PAST_MAX = 50;
const WHO_MAX = 80;
/** Of more than this, the ones that came last are news. */
export const NEWS_MAX = 300;

/** Which card of the shared deck a card is, and what it said when both sides last agreed. "" when they never did. */
export interface Mark { id: string; as: string }
export interface TeamLink {
  place: string; id: string; where: string;
  /** The shared deck's name as last read, and what the person's own is called for it: two decks of one name are told apart. */
  name: string; as: string;
  edits: number;
  /** Cards deleted here that the workspace still has. */
  gone: string[];
  past: { id: string; plan: Plan; paused?: true }[];
  /** Cards that others added or changed since the person last looked at this deck. Left out until the whole of it was read once: what
   *  was there by then is no news. */
  news?: News;
  /** The day by which the person wants to have begun every card. It is theirs, and set when they said so (decks.ts, `newADay`). */
  by?: number;
}
/** Cards by their ids in the workspace's deck. */
export interface News { added: string[]; changed: string[] }
/** The entries. `from` and `who` are the person who shared it. */
export interface Head { name: string; from: string; who: string }
export interface Listed extends Head { cards: number }
/** A live round that is on, or one that is to be: `at` is when it began, or when it is to begin. */
export interface Live extends Head { at: number }
/** `day` is a day of the calendar, the same one for people in different places (days.ts). */
export interface KnowBy extends Head { day: number; /** Who said that they know it, each for themselves. */ known?: Knower[] }
export interface Knower { from: string; who: string }
/** More people than this are not named, and no more are kept. */
export const KNOWERS_MAX = 100;
/** `day` is the last one to answer on, `tag` the round's own. */
export interface Own extends Head { tag: string; day: number; cards: number }
/** `asked`: how many cards of it wait for somebody to say that they are right, or to change them. */
export interface Asked extends Head { asked: number }
/** `open`: how many cards wait for an answer. */
export interface Open extends Head { open: number }
export interface TeamCard extends Pair { who: string }

export const TAG = /^[a-z0-9]{6,24}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const short = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

export const shortWho = (v: unknown): v is string => short(v, WHO_MAX);

/** Why a value from a room is not one of its entries, or null. Checked by everyone who reads, since anyone may have written it. */
export function indexProblem(id: string, v: unknown): string | null {
  if (id.startsWith("r:")) return TAG.test(id.slice(2)) && isHead(v) && Number.isFinite(v.at) ? null : "not a live round";
  if (id.startsWith("t:")) return TAG.test(id.slice(2)) && isHead(v) && isMoment(v.at) ? null : "not a time for a live round";
  if (id.startsWith("o:")) return TAG.test(id.slice(2)) && isHead(v) && typeof v.tag === "string" && TAG.test(v.tag) && isDay(v.day) && Number.isInteger(v.cards) && (v.cards as number) > 0 ? null : "not a round in one's own time";
  if (id.startsWith("b:")) return TAG.test(id.slice(2)) && isHead(v) && isDay(v.day) && (v.known === undefined || (Array.isArray(v.known) && v.known.length <= KNOWERS_MAX && v.known.every((k) => isObj(k) && short(k.from, 200) && short(k.who, WHO_MAX)))) ? null : "not a day to know a deck by";
  if (id.startsWith("q:")) return TAG.test(id.slice(2)) && isHead(v) && Number.isInteger(v.asked) && (v.asked as number) > 0 ? null : "not how many cards are asked about";
  if (id.startsWith("n:")) return TAG.test(id.slice(2)) && isHead(v) && Number.isInteger(v.open) && (v.open as number) > 0 ? null : "not how many cards wait for an answer";
  const good = id.startsWith("d:") && TAG.test(id.slice(2)) && isHead(v) && Number.isInteger((v as unknown as Listed).cards) && (v as unknown as Listed).cards >= 0;
  return good ? null : "not a shared deck";
}
/** A day that a calendar here can name. */
export const isDay = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0 && (v as number) < 100_000;
/** A moment a clock can show. */
const isMoment = (v: unknown) => Number.isInteger(v) && Math.abs(v as number) <= 8.64e15;
const isHead = (v: unknown): v is Record<string, unknown> => isObj(v) && short(v.name, NAME_MAX) && tidyName(v.name) === v.name && short(v.from, 200) && short(v.who, WHO_MAX);
export function deckProblem(id: string, v: unknown): string | null {
  if (id === HEAD) return isHead(v) ? null : "not the head of a deck";
  if (!id.startsWith("c:") || !TAG.test(id.slice(2)) || !isObj(v) || typeof v.front !== "string" || typeof v.back !== "string" || !short(v.who, WHO_MAX)) return "not a card";
  return tidy(v.front) === v.front && tidy(v.back) === v.back ? pairProblem({ front: v.front, back: v.back }) : "not a card";
}
/** A person's name as it is written into a room. */
export const cleanWho = (name: string): string => cutTo(tidyName(name), WHO_MAX) || "Someone";

/** What a card says, short: two cards that say the same have the same. */
export function saying({ front, back }: Pair): string {
  const text = `${front}\n\u0000${back}`;
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

// ---------------------------------------------------------------- as it is kept

export function cleanMark(v: unknown): Mark | undefined {
  return isObj(v) && typeof v.id === "string" && TAG.test(v.id) && typeof v.as === "string" && v.as.length <= 16 ? { id: v.id, as: v.as } : undefined;
}
export function cleanTeam(v: unknown): TeamLink | undefined {
  if (!isObj(v) || !short(v.place, 500) || typeof v.id !== "string" || !TAG.test(v.id) || typeof v.name !== "string" || typeof v.as !== "string") return undefined;
  const ids = (list: unknown) => (Array.isArray(list) ? list.filter((i): i is string => typeof i === "string" && TAG.test(i)) : []);
  const past = (Array.isArray(v.past) ? v.past : []).flatMap((p) => (isObj(p) && typeof p.id === "string" && TAG.test(p.id) ? [{ id: p.id, plan: cleanPlan(p.plan), ...(p.paused === true ? { paused: true as const } : {}) }] : []));
  const news = isObj(v.news) ? { added: ids(v.news.added).slice(-NEWS_MAX), changed: ids(v.news.changed).slice(-NEWS_MAX) } : undefined;
  return { place: v.place, id: v.id, where: typeof v.where === "string" ? v.where : "", name: v.name, as: v.as, edits: Number.isSafeInteger(v.edits) ? (v.edits as number) : 0, gone: ids(v.gone), past: past.slice(-PAST_MAX), ...(news ? { news } : {}), ...(isDay(v.by) ? { by: v.by } : {}) };
}

// ---------------------------------------------------------------- what the person changes (decks.ts calls these)

/** Something in this deck changed that is for everyone. */
export function touched(deck: Deck): void { if (deck.team) deck.team.edits++; }
export function takenOut(deck: Deck, card: Card): void {
  if (!deck.team) return;
  touched(deck);
  if (card.shared && !deck.team.gone.includes(card.shared.id)) deck.team.gone.push(card.shared.id);
}
/** A deleted card on its way back. The workspace may have lost it by now: then it is sent again, as the same card. */
export function putBack(deck: Deck, { shared, ...card }: Card): Card {
  if (!deck.team || !shared) { touched(deck); return card; }
  const waiting = deck.team.gone.includes(shared.id);
  deck.team.gone = deck.team.gone.filter((id) => id !== shared.id);
  touched(deck);
  return { ...card, shared: waiting ? shared : { id: shared.id, as: "" } };
}

/** Make this deck a copy of a shared one. `again`: of the one it was a copy of before, so its cards are still the same ones. */
export function link(book: Book, to: { place: string; id: string; where: string; name: string }, again: boolean): void {
  if (!again) for (const card of allCards(book)) if (card.shared) { const { shared: _was, ...own } = card; replaceCard(book, own); }
  book.deck.team = { ...to, as: book.deck.name, edits: 1, gone: [], past: [] };
}

/** What somebody else did to a card. One that is new to the person stays new when it is changed after that. */
function hear(team: TeamLink, id: string, what: keyof News): void {
  const { news } = team;
  if (!news || news.added.includes(id) || news.changed.includes(id)) return;
  news[what] = [...news[what], id].slice(-NEWS_MAX);
}
export const newsOf = (team: TeamLink | undefined, id: string | undefined): keyof News | undefined =>
  !id ? undefined : team?.news?.added.includes(id) ? "added" : team?.news?.changed.includes(id) ? "changed" : undefined;
/** The person has seen these. Others may have come in since the page was drawn: they stay news. */
export function looked(team: TeamLink, ids: ReadonlySet<string>): void {
  if (team.news) for (const what of ["added", "changed"] as const) team.news[what] = team.news[what].filter((id) => !ids.has(id));
}

/** A name that none of the person's other decks has. */
export function freeName(name: string, where: string, taken: readonly string[]): string {
  const has = new Set(taken.map((t) => t.toLowerCase()));
  for (let n = 0; ; n++) {
    const end = n === 0 ? "" : n === 1 && where ? ` (${where})` : ` (${n})`;
    const next = tidyName(`${cutTo(name, Math.max(1, NAME_MAX - end.length))}${end}`).slice(0, NAME_MAX);
    if (!has.has(next.toLowerCase())) return next;
  }
}

// ---------------------------------------------------------------- both sides the same

export interface Incoming {
  /** Cards of the shared deck that are new or changed since the last time, in any number of parts. */
  cards: readonly ({ id: string; /** The person wrote it, on another computer it may be. */ mine?: boolean; /** Just what this copy sent. */ sent?: boolean } & Pair)[];
  /** With the last part: every card the shared deck has now, and its name. */
  all?: { ids: readonly string[]; name: string };
  /** False for someone who may only look: then nothing is sent. */
  write: boolean;
  /** The names of the person's other decks. */
  taken: readonly string[];
  newId: () => string;
}
/** What the workspace does not have yet. `here`: cards that stay only in this copy, for lack of room or of a right to write.
 *  `lost`: what the person had changed here and not sent, where the workspace's words stand now. */
export interface Outgoing { set: ({ id: string } & Pair)[]; del: string[]; name?: string; here: number; lost?: ({ id: string } & Pair)[] }

const remark = (book: Book, card: Card, shared: Mark, pair: Pair = card): Card => replaceCard(book, { ...card, front: pair.front, back: pair.back, shared });

export function bringTogether(book: Book, { cards, all, write, taken, newId }: Incoming): Outgoing {
  const team = book.deck.team;
  if (!team) throw new Refusal("This deck is not shared any more.", "conflict");
  const { edits } = team, own = new Map<string, Card>(), alone = new Map<string, Card>(), gone = new Set(team.gone);
  for (const c of allCards(book)) if (c.shared) own.set(c.shared.id, c); else alone.set(pairKey(c), c);
  const lost: NonNullable<Outgoing["lost"]> = [];
  for (const theirs of cards) {
    if (gone.has(theirs.id)) continue;
    const as = saying(theirs), mark = { id: theirs.id, as }, mine = own.get(theirs.id);
    if (!mine) {
      // Written here as well, before it was known: one card, not two.
      const twin = alone.get(pairKey(theirs)), past = team.past.find((p) => p.id === theirs.id);
      if (twin) { alone.delete(pairKey(theirs)); own.set(theirs.id, remark(book, twin, mark, theirs)); continue; }
      const card = insertCard(book, { front: theirs.front, back: theirs.back, shared: mark, ...(past ? { plan: past.plan, ...(past.paused ? { paused: true as const } : {}) } : {}) });
      if (past) team.past = team.past.filter((p) => p !== past); else if (!theirs.mine) hear(team, theirs.id, "added");
      own.set(theirs.id, card);
    } else if (mine.shared?.as !== as) {
      // Changed here once more while the words before it were on their way: the change goes next.
      if (saying(mine) === as || theirs.sent) own.set(theirs.id, remark(book, mine, mark));
      else if (mine.shared?.as) { if (saying(mine) !== mine.shared.as) lost.push({ id: theirs.id, front: mine.front, back: mine.back }); own.set(theirs.id, remark(book, mine, mark, theirs)); if (!theirs.mine) hear(team, theirs.id, "changed"); }
    }
  }
  const out: Outgoing = { set: [], del: [], here: 0, ...(lost.length ? { lost } : {}) };
  if (all) {
    const there = new Set(all.ids);
    for (const mine of own.values()) {
      const mark = mine.shared;
      if (!mark?.as || there.has(mark.id)) continue;
      // Deleted by somebody else. One that was changed here meanwhile stays, and goes back to everyone.
      if (saying(mine) !== mark.as) { remark(book, mine, { id: mark.id, as: "" }); continue; }
      dropCard(book, mine.id);
      team.past = [...team.past, { id: mark.id, plan: mine.plan, ...(mine.paused ? { paused: true as const } : {}) }].slice(-PAST_MAX);
    }
    team.gone = team.gone.filter((id) => there.has(id));
    team.news = { added: (team.news?.added ?? []).filter((id) => there.has(id)), changed: (team.news?.changed ?? []).filter((id) => there.has(id)) };
    if (all.name === book.deck.name) { team.name = all.name; team.as = all.name; }
    else if (all.name !== team.name) { team.name = all.name; book.deck.name = team.as = freeName(all.name, team.where, taken); }
    else if (write && book.deck.name !== team.as) out.name = book.deck.name;
    let left = TEAM_CARDS_MAX - there.size;
    for (const c of allCards(book)) {
      if (c.shared?.as && saying(c) === c.shared.as) continue;
      const isNew = !c.shared || !there.has(c.shared.id);
      if (!write || (isNew && left <= 0)) { out.here++; continue; }
      if (isNew) left--;
      if (out.set.length >= PUSH_MAX) continue;
      const shared = c.shared ?? { id: newId(), as: "" };
      if (!c.shared) remark(book, c, shared);
      out.set.push({ id: shared.id, front: c.front, back: c.back });
    }
    if (write) out.del = [...team.gone];
  }
  // What came from there is nothing to send back.
  team.edits = edits;
  return out;
}
