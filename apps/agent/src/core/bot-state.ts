import { HALLWAY, cleanRoom, type RoomTag } from "./memory/rooms";
import type { BotMemoryDoc, BotMemoryEntry, KvStore } from "./types";

const MAX_BOT_MEMORY_BYTES = 64 * 1024;
const MAX_SEEN_SET_ITEMS = 500;

export function botStateKey(conversationId: string): string {
  return `bot-state:${conversationId}`;
}

export function botMemoryKey(conversationId: string): string {
  return `bot-mem:${conversationId}`;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** Customs (labs): the Room id a value keeps when its stored tag cannot be read. No run's Room is this, so it stays walled. */
export const SEALED_BOTMEM_ROOM = "_unknown";

/**
 * Customs (labs), round sixty-one: an entry's Room tag as stored, cleaned (`core/customs-botmem.ts`). None, or the
 * hallway's id, is shared; a tag that cannot be read keeps the value walled from every run in a Room or the hallway.
 */
function entryRoom(entry: Record<string, unknown>): Pick<BotMemoryEntry, "room" | "roomName"> {
  if (entry.room === undefined || entry.room === null || entry.room === "") return {};
  const r = cleanRoom({ id: entry.room, name: entry.roomName });
  if (!r) return { room: SEALED_BOTMEM_ROOM };
  if (r.id === HALLWAY) return {};
  return { room: r.id, ...(r.name ? { roomName: r.name } : {}) };
}

/**
 * The Room tag a written value takes. `undefined` keeps the tag the key already had (the person's edit, another caller,
 * a run with the lab off): a value walled in a Room stays walled when someone changes it. `null` writes a shared value
 * (a run in the hallway); a Room writes that Room's tag.
 */
function writeTag(prev: BotMemoryEntry | undefined, room: RoomTag | null | undefined): Pick<BotMemoryEntry, "room" | "roomName"> {
  if (room === null) return {};
  if (room === undefined) return prev?.room ? { room: prev.room, ...(prev.roomName ? { roomName: prev.roomName } : {}) } : {};
  return entryRoom({ room: room.id, roomName: room.name });
}

/** Normalize a `bot-mem:<id>` document, migrating legacy `bot-state:<id>` keys transparently on read. */
export async function readBotMemoryDoc(store: KvStore, conversationId: string, now = Date.now()): Promise<BotMemoryDoc> {
  const raw = await store.get<unknown>(botMemoryKey(conversationId));
  if (isPlainRecord(raw) && raw.v === 2 && isPlainRecord(raw.keys)) {
    const keys: Record<string, BotMemoryEntry> = {};
    for (const [k, entry] of Object.entries(raw.keys)) {
      if (!isPlainRecord(entry)) continue;
      const updatedAt = typeof entry.updatedAt === "number" ? entry.updatedAt : 0;
      const ttlMs = typeof entry.ttlMs === "number" && entry.ttlMs > 0 ? entry.ttlMs : undefined;
      if (ttlMs && updatedAt > 0 && now - updatedAt > ttlMs) continue;
      const kind = entry.kind === "cursor" || entry.kind === "seen" || entry.kind === "summary" || entry.kind === "note" ? entry.kind : undefined;
      keys[k] = { value: entry.value, updatedAt, ...(kind ? { kind } : {}), ...(ttlMs ? { ttlMs } : {}), ...entryRoom(entry) };
    }
    const seen: Record<string, string[]> = {};
    if (isPlainRecord(raw.seen)) {
      for (const [setName, items] of Object.entries(raw.seen)) {
        if (Array.isArray(items)) seen[setName] = items.filter((x): x is string => typeof x === "string").slice(-MAX_SEEN_SET_ITEMS);
      }
    }
    return { v: 2, keys, ...(Object.keys(seen).length ? { seen } : {}), updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : now };
  }

  // Transparent read-through migration from legacy `bot-state:<id>`
  const legacy = await store.get<unknown>(botStateKey(conversationId));
  if (legacy === undefined) return { v: 2, keys: {}, updatedAt: 0 };
  let parsed: unknown = legacy;
  if (typeof legacy === "string") {
    try {
      parsed = JSON.parse(legacy);
    } catch {
      parsed = { note: legacy };
    }
  }
  // Legacy values have no saved timestamp; reads must not invent a new revision.
  const keys: Record<string, BotMemoryEntry> = {};
  if (isPlainRecord(parsed)) {
    for (const [k, v] of Object.entries(parsed)) {
      keys[k] = { value: v, updatedAt: 0 };
    }
  } else {
    keys.value = { value: parsed, updatedAt: 0 };
  }
  return { v: 2, keys, updatedAt: now };
}

export async function writeBotMemoryDoc(store: KvStore, conversationId: string, doc: BotMemoryDoc): Promise<void> {
  const serialized = JSON.stringify(doc);
  if (serialized.length > MAX_BOT_MEMORY_BYTES) {
    throw Object.assign(new Error(`Bot working memory exceeds ${MAX_BOT_MEMORY_BYTES.toLocaleString("en-US")} bytes; delete or shorten old keys first.`), {
      code: "invalid_input",
    });
  }
  await store.set(botMemoryKey(conversationId), doc);
  // Keep legacy key synced as a flat object so older readers stay consistent.
  const flat = flattenBotMemory(doc);
  await store.set(botStateKey(conversationId), Object.keys(flat).length ? JSON.stringify(flat) : undefined);
}

export function flattenBotMemory(doc: BotMemoryDoc): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, entry] of Object.entries(doc.keys)) {
    out[k] = entry.value;
  }
  if (doc.seen && Object.keys(doc.seen).length > 0) {
    out._seen = doc.seen;
  }
  return out;
}

export async function setBotMemoryEntry(
  store: KvStore,
  conversationId: string,
  key: string,
  value: unknown,
  opts: { kind?: BotMemoryEntry["kind"]; ttlMs?: number; now?: number; room?: RoomTag | null } = {},
): Promise<BotMemoryDoc> {
  const cleanKey = key.trim();
  if (!cleanKey || cleanKey.length > 120) {
    throw Object.assign(new Error("Memory key must be 1 to 120 characters."), { code: "invalid_input" });
  }
  const now = opts.now ?? Date.now();
  const doc = await readBotMemoryDoc(store, conversationId, now);
  if (value === null || value === undefined) {
    delete doc.keys[cleanKey];
  } else {
    doc.keys[cleanKey] = {
      value,
      updatedAt: now,
      ...(opts.kind ? { kind: opts.kind } : doc.keys[cleanKey]?.kind ? { kind: doc.keys[cleanKey]!.kind } : {}),
      ...(opts.ttlMs && opts.ttlMs > 0 ? { ttlMs: opts.ttlMs } : {}),
      ...writeTag(doc.keys[cleanKey], opts.room),
    };
  }
  doc.updatedAt = now;
  await writeBotMemoryDoc(store, conversationId, doc);
  return doc;
}

export async function patchBotMemoryObject(
  store: KvStore,
  conversationId: string,
  patch: Record<string, unknown>,
  now = Date.now(),
  room?: RoomTag | null,
): Promise<BotMemoryDoc> {
  const doc = await readBotMemoryDoc(store, conversationId, now);
  for (const [rawKey, value] of Object.entries(patch)) {
    const k = rawKey.trim();
    if (!k || k.length > 120) continue;
    if (value === null || value === undefined) delete doc.keys[k];
    else doc.keys[k] = { value, updatedAt: now, ...(doc.keys[k]?.kind ? { kind: doc.keys[k]?.kind } : {}), ...writeTag(doc.keys[k], room) };
  }
  doc.updatedAt = now;
  await writeBotMemoryDoc(store, conversationId, doc);
  return doc;
}

export async function deleteBotMemoryEntry(store: KvStore, conversationId: string, key: string, now = Date.now(), expectedEntry?: string): Promise<boolean> {
  const cleanKey = key.trim();
  if (!cleanKey) return false;
  const doc = await readBotMemoryDoc(store, conversationId, now);
  if (expectedEntry !== undefined &&
      (!Object.hasOwn(doc.keys, cleanKey) || JSON.stringify(doc.keys[cleanKey]) !== expectedEntry)) {
    throw new Error("This memory key changed or is no longer available. Review it before deleting.");
  }
  if (!Object.hasOwn(doc.keys, cleanKey)) return false;
  delete doc.keys[cleanKey];
  doc.updatedAt = now;
  await writeBotMemoryDoc(store, conversationId, doc);
  return true;
}

/** Atomic dedup helper for watcher bots: separates `ids` into `unseen` (newly added) and `seen` (already recorded). */
export async function markBotSeenIds(
  store: KvStore,
  conversationId: string,
  setName: string,
  ids: string[],
  opts: { dryRun?: boolean; now?: number } = {},
): Promise<{ unseen: string[]; alreadySeen: string[]; total: number }> {
  const cleanSet = setName.trim().slice(0, 80) || "default";
  const now = opts.now ?? Date.now();
  const doc = await readBotMemoryDoc(store, conversationId, now);
  const existing = doc.seen?.[cleanSet] ?? [];
  const known = new Set(existing);
  const unseen: string[] = [];
  const alreadySeen: string[] = [];
  for (const raw of ids) {
    const id = typeof raw === "string" ? raw.trim().slice(0, 200) : "";
    if (!id) continue;
    if (known.has(id)) {
      alreadySeen.push(id);
    } else {
      known.add(id);
      unseen.push(id);
      existing.push(id);
    }
  }
  const bounded = existing.slice(-MAX_SEEN_SET_ITEMS);
  if (!opts.dryRun && unseen.length > 0) {
    doc.seen = { ...(doc.seen ?? {}), [cleanSet]: bounded };
    doc.updatedAt = now;
    await writeBotMemoryDoc(store, conversationId, doc);
  }
  return { unseen, alreadySeen, total: bounded.length };
}

/** Compact prompt summary (<= 1.2 KB) of a bot's working memory so large state does not bloat every model turn. */
export function formatBotMemoryPrompt(doc: BotMemoryDoc): string | undefined {
  const entries = Object.entries(doc.keys);
  const seenSets = Object.entries(doc.seen ?? {});
  if (!entries.length && !seenSets.length) return undefined;
  const lines: string[] = [];
  for (const [k, entry] of entries.slice(0, 24)) {
    const raw = typeof entry.value === "string" ? entry.value : JSON.stringify(entry.value);
    const limit = entry.kind === "summary" ? 420 : 160;
    const preview = raw.length > limit ? `${raw.slice(0, limit)}…` : raw;
    lines.push(`- ${k}${entry.kind ? ` (${entry.kind})` : ""}: ${preview}`);
  }
  if (entries.length > 24) lines.push(`- …${entries.length - 24} more keys (use bot_state_list / bot_state_get)`);
  for (const [name, list] of seenSets.slice(0, 8)) {
    lines.push(`- seen[${name}]: ${list.length} item${list.length === 1 ? "" : "s"} tracked`);
  }
  return lines.join("\n");
}

export async function readBotState(store: KvStore, conversationId: string): Promise<string | undefined> {
  const doc = await readBotMemoryDoc(store, conversationId);
  const flat = flattenBotMemory(doc);
  if (Object.keys(flat).length > 0) return JSON.stringify(flat);
  const value = await store.get<unknown>(botStateKey(conversationId));
  if (value === undefined) return undefined;
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

export async function clearBotState(store: KvStore, conversationId: string): Promise<void> {
  for (const key of [botStateKey(conversationId), botMemoryKey(conversationId)]) {
    if (store.delete) await store.delete(key);
    else await store.set(key, undefined);
  }
}
