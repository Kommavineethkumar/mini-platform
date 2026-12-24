// Collections: the store (per workspace, as bookmarks are) and every change to it. The pure rules are in core/collections.ts, how a card
// is read off a page in ./collectCard.ts, the page in ui/Collections.tsx.
//
// One row for each collection (`KV.collection` + id) and one for each card's small picture (`KV.collectionPicture` + id). A change is
// worked out on what is stored now and written in one step together with the pictures that come or go with it, so another Browser view
// never loses a card and no picture is left without one. A removed card's picture goes at once and waits only in memory for Undo; a
// deleted collection is hidden, and its rows go when its Undo has gone.
//
// Only a person's press ends up here. No agent action reads or writes these rows, and no other app is told of them.
import { signal } from "@preact/signals";
import {
  addCard, cardName, COLLECTIONS_MAX, CARDS_MAX, cleanName, collectionText, fitsStore, nameKey, newCollection, orderCollections, pageCardOf, picturesSize,
  PICTURES_TOTAL_MAX, readCollection, readPictureData, removeCard, restoreCard, setDeleted, validId,
  type Collection, type CollectionCard,
} from "./core/collections";
import { KV } from "./core/types";
import { copyRich } from "./clipboardRich";
import { mini } from "./mini";
import type { SmallPicture } from "./smallPicture";
import { uid } from "./state";

/** The person's collections, the one that got a card last first. */
export const collections = signal<Collection[]>([]);
/** "loading" until they were read in this workspace; "unavailable" when they could not be. */
export const collectionsStatus = signal<"loading" | "unavailable" | "ready">("loading");
/** Rows that hold a collection this Mini cannot read (a newer one wrote it): left as they are, and said on the page. */
export const collectionsUnread = signal(0);
/** The collection a card went to last, offered first the next time. */
export const lastCollection = signal<string | undefined>(undefined);
/** Which collection each tab's Collections page has open. Kept here so that a look at another tab does not lose the place. */
export const openedCollection = signal<Readonly<Record<string, string>>>({});
export function showCollection(tabId: string, id: string | null): void {
  const { [tabId]: _was, ...rest } = openedCollection.peek();
  openedCollection.value = id ? { ...rest, [tabId]: id } : rest;
}

export const UNCONFIRMED = "Couldn’t save that. Check the collection before trying again.";
/** A reason a change was not made, in words for the person. */
export class CollectionRefused extends Error {}
const refuse = (text: string) => new CollectionRefused(text);
/** What to say when a change failed: the refusal's own words, else `words`. */
export const whyNot = (e: unknown, words: string = UNCONFIRMED): string => (e instanceof CollectionRefused ? e.message : words);

// ---------------------------------------------------------------- store

const rowOf = (id: string) => `${KV.collection}${id}`;
const pictureRow = (id: string) => `${KV.collectionPicture}${id}`;
/** A deleted collection whose Undo was lost with its page (Mini was closed) is cleared at the next look, after this long. */
const DELETED_KEEP_MS = 10 * 60_000;
const ATTEMPTS = 8;

let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
};
const workspaceNow = () => mini.context?.workspace;

/** Everything as last read, the deleted ones waiting for their Undo included. */
let all = new Map<string, Collection>();
function show() {
  collections.value = orderCollections([...all.values()].filter((c) => c.deletedAt === undefined));
}

async function readAll(ws: string | undefined): Promise<{ key: string; value: unknown }[]> {
  if (mini.kv.getPrefix) {
    try { return await mini.kv.getPrefix<unknown>(KV.collection, 500, ws); } catch { /* an older host: read them one by one */ }
  }
  const keys = await mini.kv.list(KV.collection, ws);
  return Promise.all(keys.map(async (key) => ({ key, value: await mini.kv.get<unknown>(key, ws) })));
}

export function loadCollections(): Promise<void> {
  const ws = workspaceNow();
  return serial(async () => {
    if (workspaceNow() !== ws) return;
    try {
      const [rows, prefs] = await Promise.all([readAll(ws), mini.kv.get<unknown>(KV.collectionPrefs, ws).catch(() => undefined)]);
      if (workspaceNow() !== ws) return;
      const next = new Map<string, Collection>();
      let unread = 0;
      for (const { key, value } of rows) {
        const id = key.slice(KV.collection.length), c = readCollection(value, id);
        if (c) next.set(id, c); else if (value !== undefined && value !== null) unread++;
      }
      all = next;
      collectionsUnread.value = unread;
      const last = (prefs as { last?: unknown } | null | undefined)?.last;
      lastCollection.value = validId(last) ? last : undefined;
      collectionsStatus.value = "ready";
      show();
    } catch {
      if (workspaceNow() === ws && collectionsStatus.peek() !== "ready") collectionsStatus.value = "unavailable";
      return;
    }
    const old = [...all.values()].filter((c) => c.deletedAt !== undefined && Date.now() - c.deletedAt > DELETED_KEEP_MS);
    for (const c of old) void clearDeleted(c.id);
  });
}

/** Read once in a workspace, for the first press that needs them. */
export async function needCollections(): Promise<void> {
  if (collectionsStatus.peek() !== "ready") await loadCollections();
}

async function reloadOne(id: string): Promise<void> {
  const ws = workspaceNow();
  await serial(async () => {
    const raw = await mini.kv.get<unknown>(rowOf(id), ws);
    if (workspaceNow() !== ws) return;
    const c = readCollection(raw, id);
    all = new Map(all);
    if (c) all.set(id, c); else all.delete(id);
    show();
  }).catch(() => {});
}

interface Write { checks: Record<string, unknown>; entries: Record<string, unknown>; deleteKeys: string[] }
const wrap = (value: unknown) => (value === undefined ? { present: false } : { present: true, value });
const noSuchOp = (e: unknown) => {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown };
  return code === "unsupported_role" || code === "not_found" || (code === "invalid_input" && typeof message === "string" && /has no operation/.test(message));
};
/** All of it or nothing. False = something else changed first: read again. A host without the operation writes row by row, the pictures first. */
async function write(w: Write, ws: string | undefined): Promise<boolean> {
  const checks = Object.fromEntries(Object.entries(w.checks).map(([k, v]) => [k, wrap(v)]));
  try {
    const r = await mini.cap<{ swapped?: unknown }>("storage.kv", "compareExchangeMany", { expectedWorkspace: ws, checks, entries: w.entries, deleteKeys: w.deleteKeys });
    if (typeof r?.swapped === "boolean") return r.swapped;
  } catch (e) { if (!noSuchOp(e)) throw e; }
  const rows = Object.entries(w.entries).sort(([a], [b]) => Number(b.startsWith(KV.collectionPicture)) - Number(a.startsWith(KV.collectionPicture)));
  for (const [k, v] of rows) await mini.kv.set(k, v, ws);
  for (const k of w.deleteKeys) await mini.kv.delete(k, ws);
  return true;
}

export interface Change { put?: Collection[]; drop?: string[]; pictures?: Record<string, string>; dropPictures?: string[] }
/** Change the named collections on top of what is stored now. `work` gets each as it is (undefined when it is not there); null = nothing to do. */
async function change(ids: readonly string[], work: (now: ReadonlyMap<string, Collection>) => Change | null): Promise<void> {
  const ws = workspaceNow();
  await serial(async () => {
    const same = () => { if (workspaceNow() !== ws) throw new Error("The workspace changed."); };
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      same();
      const raws = await Promise.all(ids.map((id) => mini.kv.get<unknown>(rowOf(id), ws)));
      same();
      const now = new Map<string, Collection>(), checks: Record<string, unknown> = {};
      ids.forEach((id, i) => {
        checks[rowOf(id)] = raws[i];
        const c = readCollection(raws[i], id);
        if (c) now.set(id, c); else if (raws[i] !== undefined) throw new Error("A stored collection could not be read.");
      });
      const next = work(now);
      if (!next) return;
      for (const c of next.put ?? []) if (!fitsStore(c)) throw refuse(`“${c.name}” is full. Start another collection, or remove some cards.`);
      const ok = await write({
        checks,
        entries: { ...Object.fromEntries(Object.entries(next.pictures ?? {}).map(([id, data]) => [pictureRow(id), data])), ...Object.fromEntries((next.put ?? []).map((c) => [rowOf(c.id), c])) },
        deleteKeys: [...(next.drop ?? []).map(rowOf), ...(next.dropPictures ?? []).map(pictureRow)],
      }, ws);
      if (!ok) continue;
      same();
      all = new Map(all);
      for (const c of next.put ?? []) all.set(c.id, c);
      for (const id of next.drop ?? []) all.delete(id);
      for (const [id, data] of Object.entries(next.pictures ?? {})) keepPicture(id, data);
      for (const id of next.dropPictures ?? []) shown.delete(id);
      show();
      return;
    }
    throw new Error("The collection kept changing while saving.");
  });
}

/** Read collections again when another view changes one or the workspace switches. Nothing is read before the first press that needs them. */
export function startCollections(): () => void {
  const stops = [
    mini.on?.("context", () => {
      all = new Map(); shown.clear(); collections.value = []; collectionsUnread.value = 0; lastCollection.value = undefined; openedCollection.value = {};
      const wanted = collectionsStatus.peek() !== "loading";
      collectionsStatus.value = "loading";
      if (wanted) void loadCollections();
    }),
    mini.on?.("storage.changed", (e: { appId?: string; workspace?: string; key?: string }) => {
      if (collectionsStatus.peek() !== "ready" || e.appId !== mini.app?.id || e.workspace !== workspaceNow() || !e.key?.startsWith(KV.collection)) return;
      void reloadOne(e.key.slice(KV.collection.length));
    }),
  ];
  return () => { for (const stop of stops) stop?.(); };
}

function remember(id: string) {
  lastCollection.value = id;
  const ws = workspaceNow();
  // Only a help for the next time: nothing is said when it could not be kept.
  void serial(() => mini.kv.set(KV.collectionPrefs, { v: 1, last: id }, ws)).catch(() => {});
}

// ---------------------------------------------------------------- pictures

/** Pictures read lately, the oldest look first, so a board drawn again does not read them again. */
const shown = new Map<string, string>();
const SHOWN_MAX = 400;
function keepPicture(id: string, data: string) {
  shown.delete(id); shown.set(id, data);
  if (shown.size > SHOWN_MAX) { const oldest = shown.keys().next().value; if (oldest !== undefined) shown.delete(oldest); }
}
export const pictureNow = (id: string): string | undefined => shown.get(id);
/** A card's small picture, or null when it is not there. Asks made together become one read (the SDK batches them). */
export async function loadPicture(id: string): Promise<string | null> {
  const here = shown.get(id);
  if (here) return here;
  const ws = workspaceNow();
  try {
    const data = readPictureData(await mini.kv.get<unknown>(pictureRow(id), ws));
    if (data && workspaceNow() === ws) keepPicture(id, data);
    return data;
  } catch { return null; }
}

// ---------------------------------------------------------------- what a press does

export interface NewCard { kind: CollectionCard["kind"]; url: string; title: string; words?: string; price?: CollectionCard["price"]; note?: string; profile?: string }
export type Target = { id: string } | { name: string };
/** What an addition did, for its toast and its Undo. `noPicture`: the card is there and its picture is not, since the pictures are full. */
export interface Added { collection: Collection; card: CollectionCard; made: boolean; noPicture: boolean }

const FULL_COLLECTIONS = `You have ${COLLECTIONS_MAX} collections, which is the most Mini keeps. Delete one you no longer need first.`;
const fullCards = (name: string) => `“${name}” is full (${CARDS_MAX} cards). Choose another collection, or remove some cards.`;
const GONE = "That collection is no longer there. Choose another one.";

/** Put a card on a collection, or on a new one of that name. Throws `CollectionRefused` with the words to show when it cannot be. */
export async function addToCollection(what: NewCard, to: Target, picture: SmallPicture | null): Promise<Added> {
  await needCollections();
  if (collectionsStatus.peek() !== "ready") throw refuse("Couldn’t load your collections. Try again in a moment.");
  const name = "name" in to ? cleanName(to.name) : "";
  const there = "name" in to ? collections.peek().find((c) => nameKey(c.name) === nameKey(name)) : undefined;
  const made = "name" in to && !there, id = "id" in to ? to.id : there?.id ?? uid("c");
  if ("name" in to && !name) throw refuse("Give the collection a name.");
  if (made && collections.peek().length >= COLLECTIONS_MAX) throw refuse(FULL_COLLECTIONS);
  const at = Date.now(), noPicture = !!picture && picturesSize([...all.values()]) + picture.data.length > PICTURES_TOTAL_MAX;
  const pic = picture && !noPicture ? { id: uid("p"), w: picture.w, h: picture.h, size: picture.data.length } : undefined;
  const { kind, url, title, words, price, note, profile } = what;
  const card: CollectionCard = { id: uid("k"), kind, url, title, addedAt: at, ...(words ? { words } : {}), ...(price ? { price } : {}), ...(note ? { note } : {}), ...(pic ? { pic } : {}), ...(profile ? { profile } : {}) };
  let done: Collection | undefined;
  await change([id], (now) => {
    const cur = now.get(id) ?? (made ? newCollection(id, name, at) : undefined);
    if (!cur || cur.deletedAt !== undefined) throw refuse(GONE);
    if (card.kind === "page" && pageCardOf(cur, card.url)) throw refuse(`This page is already in “${cur.name}”.`);
    if (cur.cards.length >= CARDS_MAX) throw refuse(fullCards(cur.name));
    done = addCard(cur, card);
    return { put: [done], ...(pic && picture ? { pictures: { [pic.id]: picture.data } } : {}) };
  });
  if (!done) throw new Error("Nothing was added.");
  remember(id);
  return { collection: done, card, made, noPicture };
}

/** Undo of an addition: the card goes, and a collection made for it goes with it while it holds nothing else. */
export const undoAdd = (a: Added): Promise<void> => change([a.collection.id], (now) => {
  const cur = now.get(a.collection.id);
  if (!cur?.cards.some((c) => c.id === a.card.id)) return null;
  const next = removeCard(cur, a.card.id), dropPictures = a.card.pic ? [a.card.pic.id] : [];
  return a.made && !next.cards.length ? { drop: [cur.id], dropPictures } : { put: [next], dropPictures };
});

export async function makeCollection(name: string): Promise<Collection> {
  await needCollections();
  const clean = cleanName(name);
  if (!clean) throw refuse("Give the collection a name.");
  if (collections.peek().some((c) => nameKey(c.name) === nameKey(clean))) throw refuse(`You already have a collection called “${clean}”.`);
  if (collections.peek().length >= COLLECTIONS_MAX) throw refuse(FULL_COLLECTIONS);
  const c = newCollection(uid("c"), clean, Date.now());
  await change([c.id], () => ({ put: [c] }));
  return c;
}

/** One change to one collection (a note, its order, its name). Nothing is written when `fn` gives the same one back. */
export const editCollection = (id: string, fn: (c: Collection) => Collection): Promise<void> => change([id], (now) => {
  const cur = now.get(id);
  if (!cur) throw refuse(GONE);
  const next = fn(cur);
  return next === cur ? null : { put: [next] };
});

export async function renameTo(id: string, name: string): Promise<void> {
  const clean = cleanName(name);
  if (!clean) throw refuse("Give the collection a name.");
  if (collections.peek().some((c) => c.id !== id && nameKey(c.name) === nameKey(clean))) throw refuse(`You already have a collection called “${clean}”.`);
  await editCollection(id, (c) => (c.name === clean ? c : { ...c, name: clean }));
}

/** Take a card off its collection. Answers its way back, picture included, or null when it was gone already. */
export async function takeCard(id: string, cardId: string): Promise<(() => Promise<void>) | null> {
  const card = all.get(id)?.cards.find((c) => c.id === cardId), data = card?.pic ? await loadPicture(card.pic.id) : null;
  let gone: { card: CollectionCard; index: number } | undefined;
  await change([id], (now) => {
    const cur = now.get(id), index = cur?.cards.findIndex((c) => c.id === cardId) ?? -1, was = cur?.cards[index];
    gone = was && { card: was, index };
    return cur && was ? { put: [removeCard(cur, cardId)], dropPictures: was.pic ? [was.pic.id] : [] } : null;
  });
  if (!gone) return null;
  const { card: was, index } = gone;
  return () => change([id], (now) => {
    const cur = now.get(id);
    if (!cur) throw refuse(GONE);
    const { pic, ...bare } = was, back = restoreCard(cur, pic && data ? was : bare, index);
    if (back === cur) throw refuse(cur.cards.length >= CARDS_MAX ? fullCards(cur.name) : "That card is already back.");
    return { put: [back], ...(pic && data ? { pictures: { [pic.id]: data } } : {}) };
  });
}

/** Move a card to another collection, or a new one of that name. Its picture's row stays where it is. Answers its way back. */
export async function moveCard(from: string, cardId: string, to: Target): Promise<{ to: Collection; undo(): Promise<void> }> {
  const name = "name" in to ? cleanName(to.name) : "";
  if ("name" in to && !name) throw refuse("Give the collection a name.");
  const there = "name" in to ? collections.peek().find((c) => nameKey(c.name) === nameKey(name)) : undefined;
  const made = "name" in to && !there, id = "id" in to ? to.id : there?.id ?? uid("c");
  if (made && collections.peek().length >= COLLECTIONS_MAX) throw refuse(FULL_COLLECTIONS);
  if (id === from) throw refuse("The card is in that collection already.");
  let moved: { card: CollectionCard; index: number; to: Collection } | undefined;
  await change([from, id], (now) => {
    const src = now.get(from), dst = now.get(id) ?? (made ? newCollection(id, name, Date.now()) : undefined);
    const index = src?.cards.findIndex((c) => c.id === cardId) ?? -1, card = src?.cards[index];
    if (!src || !card) throw refuse("That card is no longer there.");
    if (!dst || dst.deletedAt !== undefined) throw refuse(GONE);
    if (card.kind === "page" && pageCardOf(dst, card.url)) throw refuse(`That page is already in “${dst.name}”.`);
    if (dst.cards.length >= CARDS_MAX) throw refuse(fullCards(dst.name));
    moved = { card, index, to: addCard(dst, card) };
    return { put: [removeCard(src, cardId), moved.to] };
  });
  if (!moved) throw new Error("Nothing was moved.");
  const was = moved;
  remember(id);
  return {
    to: was.to,
    undo: () => change([from, id], (now) => {
      const src = now.get(from), dst = now.get(id), card = dst?.cards.find((c) => c.id === cardId);
      if (!src || src.deletedAt !== undefined) throw refuse(GONE);
      if (!dst || !card) throw refuse("That card is no longer there.");
      const back = restoreCard(src, card, was.index);
      if (back === src) throw refuse(fullCards(src.name));
      const rest = removeCard(dst, cardId);
      return made && !rest.cards.length ? { put: [back], drop: [id] } : { put: [back, rest] };
    }),
  };
}

/** Delete a collection: it is hidden at once, and its rows go with `clearDeleted` when its Undo has gone. */
export const deleteCollection = (id: string): Promise<void> => editCollection(id, (c) => setDeleted(c, Date.now()));
export const undoDelete = (id: string): Promise<void> => change([id], (now) => {
  const cur = now.get(id);
  if (!cur) throw refuse("That collection can’t be brought back now.");
  if (collections.peek().length >= COLLECTIONS_MAX) throw refuse(FULL_COLLECTIONS);
  return { put: [setDeleted(cur, null)] };
});
/** Its Undo has gone: the deleted collection's rows go, its pictures with it. Tried again at the next look when it fails. */
export const clearDeleted = (id: string): Promise<void> => change([id], (now) => {
  const cur = now.get(id);
  return cur?.deletedAt === undefined ? null : { drop: [id], dropPictures: cur.cards.flatMap((c) => (c.pic ? [c.pic.id] : [])) };
}).catch(() => {});

/** Copy cards as text with their links; a document that takes rich text gets the links on their titles. */
export const copyCards = (name: string, cards: readonly CollectionCard[]): Promise<boolean> => copyRich(collectionText(name, cards));

export const shortName = (s: string, max = 50): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
export const cardWords = (c: CollectionCard): string => shortName(cardName(c));
