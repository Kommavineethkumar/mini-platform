// Bringing chats in and taking them back. What came in is written down (which chat, which import) before a chat is saved, so an
// import that stops part way can still be taken back, and a file chosen twice shows what is here already. Only ids are kept.
import { usedSince, type BroughtFrom } from "./brought";
import { IMPORT_BYTES_MAX, asConversation, type FoundChat, type ReadChat } from "./chats-import";
import { MAX_INDEX, updateKv, type AgentStore } from "./store";
import type { Conversation, KvStore } from "./types";

export const IMPORTS_KEY = "chats-import:v1";
/** Room left in the chat list for new chats: it holds 500, and a full one drops its oldest. */
export const LIST_SPARE = 50;
const BATCH_CHATS = 40;
/** One write of the store takes 4 MB, the chat list included. */
const BATCH_BYTES = 3_000_000;

export interface ChatsImport { id: string; at: number; from: BroughtFrom[] }
interface Kept extends ChatsImport { /** The file's key for each chat, and the chat it became. */ chats: Record<string, string> }
interface Book { imports: Kept[] }

const bookOf = (v: unknown): Book => {
  const raw = v && typeof v === "object" ? (v as { imports?: unknown }).imports : undefined;
  return { imports: (Array.isArray(raw) ? raw : []).filter((i): i is Kept => !!i && typeof i === "object" && typeof (i as Kept).id === "string" && !!(i as Kept).chats && typeof (i as Kept).chats === "object") };
};

export interface Here {
  /** Keys of chats that are in the list now. */
  keys: Set<string>;
  /** How many more chats fit. */
  room: number;
  /** The newest import that still has chats here. */
  last?: ChatsImport & { count: number };
}

export async function chatsHere(store: AgentStore, kv: KvStore): Promise<Here> {
  const [list, saved] = await Promise.all([store.listConversations(), kv.get<unknown>(IMPORTS_KEY)]);
  const ids = new Set(list.map((c) => c.id)), keys = new Set<string>();
  let last: Here["last"];
  for (const i of bookOf(saved).imports) {
    let count = 0;
    for (const [key, id] of Object.entries(i.chats)) if (ids.has(id)) { keys.add(key); count++; }
    if (count && i.at && (!last || i.at > last.at)) last = { id: i.id, at: i.at, from: i.from, count };
  }
  return { keys, room: Math.max(0, MAX_INDEX - LIST_SPARE - list.length), ...(last ? { last } : {}) };
}

/** Which of the found chats are ticked at first: the newest that are not here yet, as many as fit. */
export function firstPick(found: readonly FoundChat[], here: Here): Set<string> {
  const out = new Set<string>();
  let bytes = 0;
  for (const c of found) {
    if (here.keys.has(c.key)) continue;
    if (out.size >= here.room || bytes + c.bytes > IMPORT_BYTES_MAX) break;
    out.add(c.key);
    bytes += c.bytes;
  }
  return out;
}

/** Saves the chats a few dozen at a time. `tell` hears how many are in. */
export async function saveChats(store: AgentStore, kv: KvStore, chats: AsyncIterable<ReadChat>, o: { now: number; newId: (prefix: string) => string; tell?: (done: number) => void }): Promise<ChatsImport & { count: number }> {
  const here = await chatsHere(store, kv), ids = new Set((await store.listConversations()).map((c) => c.id));
  const kept: Kept = { id: o.newId("import"), at: o.now, from: [], chats: {} };
  let batch: Conversation[] = [], size = 0, count = 0, all = 0;
  const flush = async (): Promise<void> => {
    if (!batch.length) return;
    const now = { ...kept, from: [...kept.from], chats: { ...kept.chats } };
    // First the note, then the chats. Imports whose chats are all gone are dropped from the note here.
    await updateKv<Book>(kv, IMPORTS_KEY, (v) => ({ imports: [now, ...bookOf(v).imports.filter((i) => i.id !== now.id && Object.values(i.chats).some((id) => ids.has(id)))] }));
    await store.addConversations(batch);
    count += batch.length;
    batch = [];
    size = 0;
    o.tell?.(count);
  };
  for await (const c of chats) {
    if (here.keys.has(c.key) || c.key in kept.chats) continue;
    if (all + c.bytes > IMPORT_BYTES_MAX || count + batch.length >= here.room) break;
    const id = o.newId("conv"), conv = asConversation(c, id, o.now), bytes = JSON.stringify(conv).length * 3;
    if (batch.length >= BATCH_CHATS || size + bytes > BATCH_BYTES) await flush();
    batch.push(conv);
    kept.chats[c.key] = id;
    if (!kept.from.includes(c.from)) kept.from.push(c.from);
    size += bytes;
    all += c.bytes;
  }
  await flush();
  return { id: kept.id, at: kept.at, from: kept.from, count };
}

export interface TakenBack { gone: number; /** Used since, so they stay. */ stayed: number }

/**
 * Takes back an import: its chats go, except those the person has used or changed since. `remove` deletes one chat with
 * everything kept for it: `open`, the chat on screen, goes that way, and all of them where storage cannot take many at once.
 */
export async function takeBack(store: AgentStore, kv: KvStore, importId: string, o: { remove: (id: string) => Promise<unknown>; open?: string; tell?: (done: number) => void }): Promise<TakenBack> {
  const found = bookOf(await kv.get<unknown>(IMPORTS_KEY)).imports.find((i) => i.id === importId), out: TakenBack = { gone: 0, stayed: 0 };
  if (!found) return out;
  const listed = new Set((await store.listConversations()).map((c) => c.id)), ids = Object.values(found.chats).filter((id) => listed.has(id));
  const many = await store.removeUntouched(ids.filter((id) => id !== o.open), (c) => !usedSince(c), o.tell);
  if (many) { out.gone = many.gone.length; out.stayed = many.stayed.length; }
  for (const id of many ? ids.filter((x) => x === o.open) : ids) {
    const c = await store.getConversation(id);
    if (!c) continue;
    if (usedSince(c) || (await store.getDraft(id))) out.stayed++;
    else { await o.remove(id); out.gone++; }
    o.tell?.(out.gone + out.stayed);
  }
  // What stays is the person's own now: it keeps its place in the note only so the same chat is not brought in twice.
  await updateKv<Book>(kv, IMPORTS_KEY, (v) => ({ imports: bookOf(v).imports.map((i) => (i.id === importId ? { ...i, at: 0 } : i)) }));
  return out;
}
