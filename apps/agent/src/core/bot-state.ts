import { HALLWAY, cleanRoom, isHallway, type RoomTag } from "./memory/rooms";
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

/**
 * Customs (labs), round sixty-three: one key, a value per Room. Round sixty-one kept a key as one slot, so a run in Client
 * Birch that set a key Client Atlas also used replaced Atlas's value (and a delete there removed it): a run acting on what
 * sits behind the wall, though it never read it. Now a key keeps one value per Room, and one shared value: the newest
 * written is the entry itself (what a reader with no Room, the legacy copy and older code see, as the last writer always
 * won), and the rest wait in `others`. A run in a Room reads its own value, else the shared one; the hallway reads only the
 * shared one; a write or a delete touches only the value the writer reads, or its own. Nothing here widens what a run reads.
 */
export type BotMemWhere = RoomTag | null | undefined;

/** The Room a value is kept in ("" for shared). */
const slotTag = (e: Pick<BotMemoryEntry, "room">): string => e.room ?? "";

/** Every value one key holds: the newest written first, then the other Rooms' (each without `others`). */
export function botMemorySlots(entry: BotMemoryEntry | undefined): BotMemoryEntry[] {
  if (!entry) return [];
  const { others, ...first } = entry;
  return [first, ...(others ?? [])];
}

/** The values as one entry, the first as the entry itself. */
function joinSlots(slots: readonly BotMemoryEntry[]): BotMemoryEntry | undefined {
  const [first, ...rest] = slots;
  if (!first) return undefined;
  return rest.length ? { ...first, others: [...rest] } : { ...first };
}

/** The Room id a writer or reader is in: the hallway for `null`, none for `undefined`. */
const whereId = (where: BotMemWhere | string): string | undefined => (where === null ? HALLWAY : typeof where === "string" ? where || undefined : where?.id);

/**
 * The value of a key a run in `room` reads: its own Room's, else the shared one (the hallway reads only the shared one).
 * With no Room, the entry as it is (the newest value, as before). Undefined when every value sits in another Room.
 */
export function readableSlot(entry: BotMemoryEntry | undefined, room: BotMemWhere | string): BotMemoryEntry | undefined {
  if (!entry) return undefined;
  const id = whereId(room);
  if (!id) return entry;
  const slots = botMemorySlots(entry);
  const own = isHallway(id) ? undefined : slots.find((s) => s.room === id);
  return own ?? slots.find((s) => !s.room);
}

/** The key's values without the one `room` reads (the whole key with no Room). */
function withoutReadable(entry: BotMemoryEntry | undefined, room: BotMemWhere): BotMemoryEntry | undefined {
  if (!entry || whereId(room) === undefined) return undefined;
  const read = readableSlot(entry, room);
  return joinSlots(botMemorySlots(entry).filter((s) => !read || slotTag(s) !== slotTag(read)));
}

/**
 * Write one value of a key. `slot` (the person's edit in the inspector) names the value by its Room ("" shared) and keeps
 * its tag; otherwise the value takes the writer's tag (`writeTag`). The written value becomes the newest; every other
 * Room's value stays as it was.
 */
function putSlot(entry: BotMemoryEntry | undefined, value: unknown, now: number, room: BotMemWhere, o: { kind?: BotMemoryEntry["kind"]; ttlMs?: number; slot?: string } = {}): BotMemoryEntry {
  const slots = botMemorySlots(entry);
  let tag: Pick<BotMemoryEntry, "room" | "roomName">;
  if (o.slot !== undefined) {
    const at = slots.find((s) => slotTag(s) === o.slot);
    if (!at && slots.length) throw new Error("This memory key changed or is no longer available. Review it before changing it.");
    tag = at?.room ? { room: at.room, ...(at.roomName ? { roomName: at.roomName } : {}) } : {};
  } else tag = writeTag(slots[0], room);
  const t = tag.room ?? "";
  const same = slots.find((s) => slotTag(s) === t);
  const kind = o.kind ?? same?.kind ?? slots[0]?.kind;
  const fresh: BotMemoryEntry = { value, updatedAt: now, ...(kind ? { kind } : {}), ...(o.ttlMs && o.ttlMs > 0 ? { ttlMs: o.ttlMs } : {}), ...tag };
  const rest = slots.filter((s) => slotTag(s) !== t);
  return rest.length ? { ...fresh, others: rest } : fresh;
}

/** Remove what `room` reads of a key (the whole key with no Room). Whether anything went. */
function dropReadable(doc: BotMemoryDoc, key: string, room: BotMemWhere): boolean {
  if (!Object.hasOwn(doc.keys, key)) return false;
  if (whereId(room) === undefined) {
    delete doc.keys[key];
    return true;
  }
  if (!readableSlot(doc.keys[key], room)) return false;
  const rest = withoutReadable(doc.keys[key], room);
  if (rest) doc.keys[key] = rest;
  else delete doc.keys[key];
  return true;
}

/** Cap on the values one key keeps (one per Room and one shared). */
const MAX_SLOTS = 64;

/** One stored value, cleaned; undefined when it is not an object or has expired. */
function readEntry(entry: unknown, now: number): BotMemoryEntry | undefined {
  if (!isPlainRecord(entry)) return undefined;
  const updatedAt = typeof entry.updatedAt === "number" ? entry.updatedAt : 0;
  const ttlMs = typeof entry.ttlMs === "number" && entry.ttlMs > 0 ? entry.ttlMs : undefined;
  if (ttlMs && updatedAt > 0 && now - updatedAt > ttlMs) return undefined;
  const kind = entry.kind === "cursor" || entry.kind === "seen" || entry.kind === "summary" || entry.kind === "note" ? entry.kind : undefined;
  return { value: entry.value, updatedAt, ...(kind ? { kind } : {}), ...(ttlMs ? { ttlMs } : {}), ...entryRoom(entry) };
}

/** Normalize a `bot-mem:<id>` document, migrating legacy `bot-state:<id>` keys transparently on read. */
export async function readBotMemoryDoc(store: KvStore, conversationId: string, now = Date.now()): Promise<BotMemoryDoc> {
  const raw = await store.get<unknown>(botMemoryKey(conversationId));
  if (isPlainRecord(raw) && raw.v === 2 && isPlainRecord(raw.keys)) {
    const keys: Record<string, BotMemoryEntry> = {};
    for (const [k, entry] of Object.entries(raw.keys)) {
      if (!isPlainRecord(entry)) continue;
      const first = readEntry(entry, now);
      const rest = (Array.isArray(entry.others) ? entry.others : []).slice(0, MAX_SLOTS).map((o) => readEntry(o, now)).filter((o): o is BotMemoryEntry => !!o);
      // Newest first: when the entry itself has expired, the newest of the others takes its place.
      const ordered = first ? [first, ...rest] : rest.sort((a, b) => b.updatedAt - a.updatedAt);
      const seenTags = new Set<string>();
      const slots = ordered.filter((s) => !seenTags.has(slotTag(s)) && !!seenTags.add(slotTag(s)));
      const joined = joinSlots(slots);
      if (joined) keys[k] = joined;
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
  opts: { kind?: BotMemoryEntry["kind"]; ttlMs?: number; now?: number; room?: RoomTag | null; slot?: string } = {},
): Promise<BotMemoryDoc> {
  const cleanKey = key.trim();
  if (!cleanKey || cleanKey.length > 120) {
    throw Object.assign(new Error("Memory key must be 1 to 120 characters."), { code: "invalid_input" });
  }
  const now = opts.now ?? Date.now();
  const doc = await readBotMemoryDoc(store, conversationId, now);
  if (value === null || value === undefined) {
    dropReadable(doc, cleanKey, opts.room);
  } else {
    doc.keys[cleanKey] = putSlot(doc.keys[cleanKey], value, now, opts.room, { kind: opts.kind, ttlMs: opts.ttlMs, slot: opts.slot });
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
    if (value === null || value === undefined) dropReadable(doc, k, room);
    else doc.keys[k] = putSlot(doc.keys[k], value, now, room);
  }
  doc.updatedAt = now;
  await writeBotMemoryDoc(store, conversationId, doc);
  return doc;
}

/**
 * Delete a key. `where.room` (a run, or the hallway as `null`) removes only the value that reader reads; `where.slot` (the
 * person in the inspector) removes the one value kept in that Room ("" shared), and `expectedEntry` is then that value as
 * shown. With neither, the whole key goes, as before.
 */
export async function deleteBotMemoryEntry(store: KvStore, conversationId: string, key: string, now = Date.now(), expectedEntry?: string, where: { room?: RoomTag | null; slot?: string } = {}): Promise<boolean> {
  const cleanKey = key.trim();
  if (!cleanKey) return false;
  const doc = await readBotMemoryDoc(store, conversationId, now);
  const entry = Object.hasOwn(doc.keys, cleanKey) ? doc.keys[cleanKey] : undefined;
  const slot = where.slot === undefined ? entry : botMemorySlots(entry).find((s) => slotTag(s) === where.slot);
  if (expectedEntry !== undefined && (!slot || JSON.stringify(slot) !== expectedEntry)) {
    throw new Error("This memory key changed or is no longer available. Review it before deleting.");
  }
  if (!entry || !slot) return false;
  if (where.slot !== undefined) {
    const rest = joinSlots(botMemorySlots(entry).filter((s) => slotTag(s) !== where.slot));
    if (rest) doc.keys[cleanKey] = rest;
    else delete doc.keys[cleanKey];
  } else if (!dropReadable(doc, cleanKey, where.room)) return false;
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

/**
 * Customs (labs), round sixty-three: replace what `room` reads of a bot's memory with `obj` (the older whole-object write of
 * `agent.bot.state.v1`), leaving every value kept in another Room as it was. Each key keeps the kind it had there.
 */
export async function replaceBotMemoryFor(store: KvStore, conversationId: string, obj: Record<string, unknown>, room: RoomTag | null, now = Date.now()): Promise<BotMemoryDoc> {
  const prior = await readBotMemoryDoc(store, conversationId, now);
  const keys: Record<string, BotMemoryEntry> = {};
  for (const [k, e] of Object.entries(prior.keys)) {
    const rest = withoutReadable(e, room);
    if (rest) keys[k] = rest;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined) continue;
    keys[k] = putSlot(keys[k], v, now, room, { kind: readableSlot(prior.keys[k], room)?.kind });
  }
  const doc: BotMemoryDoc = { v: 2, keys, ...(prior.seen ? { seen: prior.seen } : {}), updatedAt: now };
  await writeBotMemoryDoc(store, conversationId, doc);
  return doc;
}

/**
 * Customs (labs), round sixty-three: clear what `room` reads of a bot's memory, and its seen-lists (ids it handled, shared),
 * leaving every value kept in another Room. When nothing is left, the memory is cleared whole, as before.
 */
export async function clearBotMemoryFor(store: KvStore, conversationId: string, room: RoomTag | null, now = Date.now()): Promise<void> {
  const prior = await readBotMemoryDoc(store, conversationId, now);
  const keys: Record<string, BotMemoryEntry> = {};
  for (const [k, e] of Object.entries(prior.keys)) {
    const rest = withoutReadable(e, room);
    if (rest) keys[k] = rest;
  }
  if (!Object.keys(keys).length) return clearBotState(store, conversationId);
  await writeBotMemoryDoc(store, conversationId, { v: 2, keys, updatedAt: now });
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
