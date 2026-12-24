// Collections: named boards of cards. The pure part: what a card and a collection hold, how a stored one is read back, and every
// change to one. The store and the words are in ../collections.ts, how a card is read off a page in ../collectCard.ts, the page in
// ui/Collections.tsx.
//
// A card is a page, a picture from a page, or words the person selected on it, always with the address it came from and, if they
// wrote one, their own short note. Everything here is plain text and numbers: a page's words are never kept as markup, and a picture
// is only named here (`pic`), with its small copy in a row of its own, so a board of three hundred cards stays quick to read.
//
// Never here: a page of a private tab or of an agent's tab, or an address that is not a plain web page. No agent action, widget or
// other app is told of collections.
import { sourceUrl } from "@mini/sdk";
import { escapeHtml, passageLink } from "./copySource";
import { STORE_PREFIX, validKey } from "./identity";
import { laterKey, laterTitle, laterUrl } from "./readLater";
import { displayUrl, hostOf } from "./url";

export type CardKind = "page" | "picture" | "words";
/** The small copy of a picture: where its row is (`KV.collectionPicture + id`), its size in pixels and in stored characters. */
export interface CardPicture { id: string; w: number; h: number; size: number }
export interface CardPrice { amount: number; currency: string }
export interface CollectionCard {
  id: string;
  kind: CardKind;
  /** Where it came from. */
  url: string;
  /** The page's title, as one plain line; empty when there was none. */
  title: string;
  addedAt: number;
  /** The words the person selected (`words` cards only). */
  words?: string;
  /** What the page said it cost on the day it was added. */
  price?: CardPrice;
  /** The person's own note. */
  note?: string;
  pic?: CardPicture;
  /** The project profile it was added from (`Tab.profile`), so it opens signed in as it was. Absent = the personal profile. */
  profile?: string;
}
export type CardOrder = "own" | "newest" | "site";
export interface Collection {
  v: 1;
  id: string;
  name: string;
  createdAt: number;
  /** In the person's own order: a new card goes first. */
  cards: CollectionCard[];
  /** How this one is shown. Absent = the person's own order. */
  order?: Exclude<CardOrder, "own">;
  /** Deleted, and kept only until its Undo has gone. Never shown. */
  deletedAt?: number;
}

export const COLLECTIONS_MAX = 50;
export const CARDS_MAX = 300;
export const COLLECTION_NAME_MAX = 60;
export const NOTE_MAX = 500;
export const WORDS_MAX = 2000;
/** The most one collection's row may be, in bytes: the host takes 1 MB for a value. */
export const COLLECTION_BYTES_MAX = 900_000;
/** The most one picture's row may be, in characters, and all of them together. */
export const PICTURE_SIZE_MAX = 72 * 1024;
export const PICTURES_TOTAL_MAX = 32 * 1024 * 1024;
/** The longest side a small copy may say it has. */
const PICTURE_SIDE_MAX = 4096;

// ---------------------------------------------------------------- text

// Control characters and the marks that turn text around, line breaks and tabs aside.
// biome-ignore lint/suspicious/noControlCharactersInRegex: taking them out is the point.
const UNPLAIN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g;
/** Cut to `max` characters without leaving half of one behind. */
const cut = (s: string, max: number) => (s.length <= max ? s : s.slice(0, max).replace(/[\ud800-\udbff]$/, ""));
const paragraphs = (s: string, max: number) =>
  cut(s.replace(/\r\n?/g, "\n").replace(UNPLAIN, " ").replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim(), max).trim();

export const cleanName = (s: string): string => cut(s.replace(UNPLAIN, " ").replace(/\s+/g, " ").trim(), COLLECTION_NAME_MAX).trim();
export const cleanNote = (s: string): string => paragraphs(s, NOTE_MAX);
export const cleanWords = (s: string): string => paragraphs(s, WORDS_MAX);
/** Two names that would look alike in a list. */
export const nameKey = (s: string): string => cleanName(s).normalize("NFKC").toLowerCase();

/** A price as it may be kept: a plain amount and a currency's three letters. */
export function cleanPrice(raw: unknown): CardPrice | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { amount, currency } = raw as { amount?: unknown; currency?: unknown };
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0 || amount >= 1e9 || typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) return undefined;
  return { amount: Math.round(amount * 100) / 100, currency };
}
/** "€249.00", in the person's own way of writing money. */
export function priceWords(p: CardPrice | undefined): string {
  if (!p) return "";
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: p.currency, ...(Number.isInteger(p.amount) ? { minimumFractionDigits: 0 } : {}) }).format(p.amount);
  } catch { return `${p.amount} ${p.currency}`; }
}

// ---------------------------------------------------------------- reading back

const ID = /^[a-z]{1,4}_[a-z0-9]{4,40}$/;
export const validId = (v: unknown): v is string => typeof v === "string" && ID.test(v);
const time = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const KINDS: readonly unknown[] = ["page", "picture", "words"];
const cleanProfile = (v: unknown): string | undefined => (typeof v === "string" && v.startsWith(STORE_PREFIX) && validKey(v.slice(STORE_PREFIX.length)) ? v : undefined);

function readPicture(raw: unknown): CardPicture | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { id, w, h, size } = raw as Record<string, unknown>;
  const whole = (v: unknown, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= max;
  return validId(id) && whole(w, PICTURE_SIDE_MAX) && whole(h, PICTURE_SIDE_MAX) && whole(size, PICTURE_SIZE_MAX) ? { id, w, h, size } : undefined;
}

function readCard(raw: unknown): CollectionCard | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!validId(r.id) || !KINDS.includes(r.kind) || typeof r.url !== "string" || typeof r.title !== "string" || !time(r.addedAt)) return null;
  const url = laterUrl(r.url);
  if (!url) return null;
  const words = r.kind === "words" && typeof r.words === "string" ? cleanWords(r.words) : "";
  if (r.kind === "words" && !words) return null;
  const price = cleanPrice(r.price), note = typeof r.note === "string" ? cleanNote(r.note) : "", pic = readPicture(r.pic), profile = cleanProfile(r.profile);
  return {
    id: r.id, kind: r.kind as CardKind, url, title: laterTitle(r.title, url), addedAt: r.addedAt,
    ...(words ? { words } : {}), ...(price ? { price } : {}), ...(note ? { note } : {}), ...(pic ? { pic } : {}), ...(profile ? { profile } : {}),
  };
}

/** A stored collection, read back; a card that cannot be one is left out. Null when the value is not a collection this Mini knows: it is then left as it is. */
export function readCollection(raw: unknown, id: string): Collection | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || r.id !== id || !validId(id) || typeof r.name !== "string" || !time(r.createdAt) || !Array.isArray(r.cards)) return null;
  const seen = new Set<string>(), cards: CollectionCard[] = [];
  for (const x of r.cards) {
    if (cards.length >= CARDS_MAX) break;
    const card = readCard(x);
    if (!card || seen.has(card.id)) continue;
    seen.add(card.id); cards.push(card);
  }
  return {
    v: 1, id, name: cleanName(r.name) || "Collection", createdAt: r.createdAt, cards,
    ...(r.order === "newest" || r.order === "site" ? { order: r.order } : {}), ...(time(r.deletedAt) ? { deletedAt: r.deletedAt } : {}),
  };
}

const PICTURE_DATA = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
/** A stored picture as it may be drawn: a JPEG this app made, of a size it makes. Anything else is no picture. */
export const readPictureData = (raw: unknown): string | null =>
  typeof raw === "string" && raw.length <= PICTURE_SIZE_MAX && PICTURE_DATA.test(raw) ? raw : null;

// ---------------------------------------------------------------- changing

export function newCollection(id: string, name: string, at: number): Collection {
  return { v: 1, id, name: cleanName(name) || "Collection", createdAt: at, cards: [] };
}

/** The card of this page in the collection: the same page to read, wherever in it the address points. */
export const pageCardOf = (c: Pick<Collection, "cards">, url: string): CollectionCard | undefined => {
  const key = laterKey(url);
  return c.cards.find((x) => x.kind === "page" && laterKey(x.url) === key);
};

/** A new card, first in the person's own order. Unchanged when it is full or the card is there already. */
export const addCard = (c: Collection, card: CollectionCard): Collection =>
  (c.cards.length >= CARDS_MAX || c.cards.some((x) => x.id === card.id) ? c : { ...c, cards: [card, ...c.cards] });

export const removeCard = (c: Collection, id: string): Collection =>
  (c.cards.some((x) => x.id === id) ? { ...c, cards: c.cards.filter((x) => x.id !== id) } : c);

/** Undo of a removal: back at the place it left. */
export function restoreCard(c: Collection, card: CollectionCard, index: number): Collection {
  if (c.cards.length >= CARDS_MAX || c.cards.some((x) => x.id === card.id)) return c;
  const at = Math.max(0, Math.min(index, c.cards.length));
  return { ...c, cards: [...c.cards.slice(0, at), card, ...c.cards.slice(at)] };
}

export function setNote(c: Collection, id: string, note: string): Collection {
  const old = c.cards.find((x) => x.id === id), clean = cleanNote(note);
  if (!old || (old.note ?? "") === clean) return c;
  const { note: _was, ...rest } = old;
  return { ...c, cards: c.cards.map((x) => (x === old ? { ...rest, ...(clean ? { note: clean } : {}) } : x)) };
}

/** Put a card before another one, or last (null), in the person's own order. */
export function placeCard(c: Collection, id: string, before: string | null): Collection {
  const card = c.cards.find((x) => x.id === id);
  if (!card || before === id) return c;
  const rest = c.cards.filter((x) => x !== card), at = before === null ? rest.length : rest.findIndex((x) => x.id === before);
  if (at < 0) return c;
  const cards = [...rest.slice(0, at), card, ...rest.slice(at)];
  return cards.every((x, i) => x === c.cards[i]) ? c : { ...c, cards };
}
/** One place earlier (-1) or later (1). */
export function stepCard(c: Collection, id: string, by: -1 | 1): Collection {
  const at = c.cards.findIndex((x) => x.id === id), to = at + by;
  if (at < 0 || to < 0 || to >= c.cards.length) return c;
  return placeCard(c, id, c.cards[by === 1 ? to + 1 : to]?.id ?? null);
}

export function renameCollection(c: Collection, name: string): Collection {
  const clean = cleanName(name);
  return clean && clean !== c.name ? { ...c, name: clean } : c;
}
export function orderCollection(c: Collection, order: CardOrder): Collection {
  if ((c.order ?? "own") === order) return c;
  const { order: _was, ...rest } = c;
  return order === "own" ? rest : { ...rest, order };
}
export const setDeleted = (c: Collection, at: number | null): Collection => {
  const { deletedAt: was, ...rest } = c;
  return at === null ? (was === undefined ? c : rest) : { ...rest, deletedAt: at };
};

/** Every picture's stored characters, a deleted collection's too while it waits for its Undo. */
export const picturesSize = (all: readonly Collection[]): number =>
  all.reduce((n, c) => n + c.cards.reduce((m, x) => m + (x.pic?.size ?? 0), 0), 0);

const bytes = new TextEncoder();
/** Whether the host can keep this collection as one value. */
export const fitsStore = (c: Collection): boolean => c.cards.length < 60 || bytes.encode(JSON.stringify(c)).length <= COLLECTION_BYTES_MAX;

// ---------------------------------------------------------------- how it is shown

export const cardOrderOf = (v: unknown): CardOrder => (v === "newest" || v === "site" ? v : "own");
export function orderCards(cards: readonly CollectionCard[], order: CardOrder): CollectionCard[] {
  if (order === "newest") return [...cards].sort((a, b) => b.addedAt - a.addedAt);
  if (order === "site") return [...cards].sort((a, b) => cardSite(a).localeCompare(cardSite(b)) || b.addedAt - a.addedAt);
  return [...cards];
}
export const cardSite = (c: Pick<CollectionCard, "url">): string => hostOf(c.url).replace(/^www\./, "");
/** What a card is called: its page's title, else its address without the scheme. */
export const cardName = (c: Pick<CollectionCard, "title" | "url">): string => c.title || displayUrl(c.url) || c.url;

/** When it last got a card, or was made. */
export const touchedAt = (c: Collection): number => c.cards.reduce((a, x) => Math.max(a, x.addedAt), c.createdAt);
export const orderCollections = (all: readonly Collection[]): Collection[] => [...all].sort((a, b) => touchedAt(b) - touchedAt(a) || a.name.localeCompare(b.name));

const searchText = (s: string) => s.normalize("NFKC").toLowerCase();
export const searchWords = (s: string): string[] => searchText(s).split(/\s+/).filter(Boolean);
export const cardMatches = (c: CollectionCard, words: readonly string[]): boolean => {
  const text = searchText([c.title, displayUrl(c.url), c.words, c.note].filter(Boolean).join("\n"));
  return words.every((w) => text.includes(w));
};
export const nameMatches = (c: Pick<Collection, "name">, words: readonly string[]): boolean => { const n = searchText(c.name); return words.every((w) => n.includes(w)); };

/** The few pictures that stand for a collection on the overview: its first ones, in the order it is shown. */
export const coverPictures = (c: Collection, most = 3): CardPicture[] =>
  orderCards(c.cards, c.order ?? "own").flatMap((x) => (x.pic ? [x.pic] : [])).slice(0, most);

export const countWords = (n: number): string => (n === 0 ? "No cards yet" : `${n} ${n === 1 ? "card" : "cards"}`);

/** The web pages of these cards, each once, as "Open all" opens them. */
export function cardPages(cards: readonly CollectionCard[]): string[] {
  const seen = new Set<string>(), out: string[] = [];
  for (const c of cards) { const k = laterKey(c.url); if (!seen.has(k)) { seen.add(k); out.push(c.url); } }
  return out;
}

// ---------------------------------------------------------------- as text

/** Where a card's link goes when it is written down: the shared rule's address (no name, password or session in it), at the words for a quote. */
const linkOf = (c: CollectionCard): string => (c.words && passageLink(c.url, c.words)) || sourceUrl(c.url) || "";
/** The collection as text with its links, and the same as rich text for a document. Pictures stay behind: they are small copies for the board. */
export function collectionText(name: string, cards: readonly CollectionCard[]): { text: string; html: string } {
  const text = [name], html = [`<h2>${escapeHtml(name)}</h2>`];
  for (const c of cards) {
    const link = linkOf(c), title = cardName(c), price = priceWords(c.price);
    text.push([
      ...(c.words ? [`“${c.words}”`] : []), `${title}${price ? `, ${price}` : ""}`, ...(link ? [link] : []), ...(c.note ? [`Note: ${c.note}`] : []),
    ].join("\n"));
    const lines = (s: string) => escapeHtml(s).replace(/\n/g, "<br>");
    html.push(`${c.words ? `<blockquote>${lines(c.words)}</blockquote>` : ""}<p>${link ? `<a href="${escapeHtml(link)}">${escapeHtml(title)}</a>` : escapeHtml(title)}${price ? `, ${escapeHtml(price)}` : ""}${c.note ? `<br>${lines(c.note)}` : ""}</p>`);
  }
  return { text: text.join("\n\n"), html: html.join("") };
}

// ---------------------------------------------------------------- choosing one

/** The collections as the "Add to collection" list shows them: the one used last on top, then the ones that got a card last. */
export function pickOrder(all: readonly Collection[], lastId: string | undefined): Collection[] {
  const list = orderCollections(all), last = list.find((c) => c.id === lastId);
  return last ? [last, ...list.filter((c) => c !== last)] : list;
}
/** What the typed words find: the matching collections, the one of exactly that name, and whether a new one may be made of them. */
export function pickFor(all: readonly Collection[], typed: string): { rows: Collection[]; exact?: Collection; create?: string } {
  const words = searchWords(typed), name = cleanName(typed), rows = words.length ? all.filter((c) => nameMatches(c, words)) : [...all];
  const exact = name ? all.find((c) => nameKey(c.name) === nameKey(name)) : undefined;
  return { rows: exact ? [exact, ...rows.filter((c) => c !== exact)] : rows, ...(exact ? { exact } : {}), ...(name && !exact ? { create: name } : {}) };
}
