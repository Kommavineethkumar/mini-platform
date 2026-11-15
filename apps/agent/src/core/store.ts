// Conversations, runs and recipes in storage.kv. Indexes hold summaries; full objects live under their own keys.
import { KEY as MEM_KEY } from "./memory/engine";
import { botStateKey } from "./bot-state";
import { PRUNED_IMAGE } from "./vision";
import type { Conversation, ConversationSummary, FileRecord, KvStore, ModelMessage, Recipe, Run, RunSummary } from "./types";

const MEM_CHAT_KEY = MEM_KEY.chat;

export const K = {
  convIndex: "conversations",
  conv: (id: string) => `conv:${id}`,
  botState: botStateKey,
  lock: (id: string) => `conv-lock:${id}`,
  runIndex: "runs",
  run: (id: string) => `run:${id}`,
  recipes: "recipes",
  /** Set by anyone to ask the view that owns the run to stop it (the UI polls it). */
  stop: (runId: string) => `stop:${runId}`,
  /** Pause or resume a run from another view (the Tasks view): `{cmd: "pause" | "resume", at}`; the owner polls it. */
  ctl: (runId: string) => `ctl:${runId}`,
  /** The composer's unsent text for a chat (DC3: deleted with it). */
  failedSend: (convId: string) => `failed-send:${convId}`,
  outbox: (convId: string) => `send-outbox:${convId}`,
  draft: (convId: string) => `draft:${convId}`,
  /** Runs waiting for a free slot, so the Tasks view can list them: `[{id, conversationId, title, at, owner}]`. */
  queued: "tasks:queued",
  /**
   * Chats whose record may be saved while the chat list does not have them yet: `[{id, at}]`. Written before the record
   * (so a crash or a failed list write after it always leaves a durable trace), cleared once the list has the chat, and
   * reconciled on every list read by any view or instance (`listConversations`).
   */
  unindexed: "conversations:unindexed",
  /**
   * A deleted chat's permanent tombstone `{at}`, keyed by a digest of its id (`tombstoneKey`), never the id itself: DC3
   * leaves nothing named after a deleted chat. No save or repair may bring its record or list entry back. While its
   * deletion is under way (or stopped part way) it is `Tombstone` with `pending`: the deletion's durable manifest (every
   * run to remove, written before any is touched, append-only) and the chat's list summary, so the route back to finish it
   * never depends on its record or list entry still being there. Only the deleter's completion clears `pending`.
   */
  deleted: (digest: string) => `conv-deleted:${digest}`,
  /** Chats whose deletion began and has not been confirmed done: `[{id, at}]`. Each list read keeps their route back. */
  deleting: "conversations:deleting",
  /**
   * Every run of a chat (indexed or not; sub-agent runs under their root chat, `Run.rootConversationId`): `[runId]`, keyed
   * by a digest of the chat's id (`runRegistryKey`, DC3). Each run is added, and the chat's tombstone read after that,
   * before any of its data (run index entry or record) is written, so a deletion that re-reads the registry after writing
   * its tombstone (`beginDeletion`) always finds it. It goes with the chat.
   */
  runRegistry: (digest: string) => `conv-runs:${digest}`,
  /** A scratch value deletion swaps once per instance to prove the host's compare-and-swap really works (`proveCas`). */
  casProbe: "storage:cas-probe",
  /**
   * The legacy single tombstone catalog: written by earlier versions only (it hit the host's 1 MiB value limit after
   * ~15k deletions), still read so their deletions keep being caught. New deletions go to `tombstoneShard`.
   */
  tombstones: "conversations:tombstones",
  /**
   * The tombstone digests of every chat whose deletion began, appended before anything of it is removed, sharded by the
   * digest's first hex digit and paged (`tombstoneCatalogKey`). Versions older than tombstones write a deleted chat's
   * record, list entry and runs back blindly; reading this lets every list read find such a chat and remove it again
   * (`listConversations`), however long that writer was suspended. Permanent; a full page never changes again.
   */
  tombstoneShard: (shard: string, page: number) => `conversations:tombstones:${shard}:${page}`,
};

/** Shards of the tombstone catalog (one hex digit of the digest), and entries per page: 4096 × ~67 bytes ≈ 275 KB, well under 1 MiB. */
export const CATALOG_SHARDS = 16;
export const CATALOG_PAGE_MAX = 4096;
/** The catalog page that digest `digest` is appended to (or found in), page `page` of its shard. */
export function tombstoneCatalogKey(digest: string, page: number): string {
  return K.tombstoneShard(digest.slice(0, 1), page);
}

/**
 * What a deleted chat's run record is replaced with, permanently (never removed): the deleter swaps it in by
 * compare-and-swap, and every run save writes by compare-and-swap against what it read, so a save in flight when the
 * deletion finished fails instead of landing an untracked run after it (even if that writer then crashes). It names no id
 * (DC3).
 */
export const RUN_TOMBSTONE = { deletedRun: true } as const;
const isRunTombstone = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v) && (v as { deletedRun?: unknown }).deletedRun === true;

/** Chat deletion on a host without compare-and-swap: refused before anything is written (its manifests could lose ids). */
export class ConversationDeletionUnsupportedError extends Error {
  constructor() {
    super("This host's storage cannot delete chats safely (it has no compare-and-swap); nothing was deleted.");
    this.name = "ConversationDeletionUnsupportedError";
  }
}

/** A chat's tombstone. `pending` until its deleter confirmed every step; `runs`/`summary`/`rev` exist only while pending. */
type Tombstone = { at: number; pending?: true; runs?: string[]; summary?: ConversationSummary; rev?: number };
const asTombstone = (v: unknown): Tombstone | undefined => (v === undefined ? undefined : v && typeof v === "object" ? (v as Tombstone) : { at: 0 });

const SHA_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** SHA-256 of `text` (UTF-8) as hex, synchronously: a save checks the tombstone on every write, without leaving the task. */
export function sha256Hex(text: string): string {
  const msg = encoder.encode(text);
  const len = ((msg.length + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(len);
  buf.set(msg);
  buf[msg.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(len - 8, Math.floor((msg.length * 8) / 2 ** 32));
  view.setUint32(len - 4, (msg.length * 8) >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < len; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15]!, b = w[i - 2]!;
      w[i] = (w[i - 16]! + (rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)) + w[i - 7]! + (rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10))) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h as unknown as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + SHA_K[i]! + w[i]!) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0]! + a) >>> 0; h[1] = (h[1]! + b) >>> 0; h[2] = (h[2]! + c) >>> 0; h[3] = (h[3]! + d) >>> 0;
    h[4] = (h[4]! + e) >>> 0; h[5] = (h[5]! + f) >>> 0; h[6] = (h[6]! + g) >>> 0; h[7] = (h[7]! + hh) >>> 0;
  }
  return [...h].map((x) => x.toString(16).padStart(8, "0")).join("");
}

export const tombstoneDigest = (id: string) => sha256Hex(`mini-agent/conv-tombstone/${id}`);
/** The key of chat `id`'s tombstone: a SHA-256 digest, so storage keeps no trace of the id (DC3). */
export function tombstoneKey(id: string): string {
  return K.deleted(tombstoneDigest(id));
}
/** The key of chat `id`'s registry of unindexed runs (`K.runRegistry`): a digest, as the tombstone's. */
export function runRegistryKey(id: string): string {
  return K.runRegistry(sha256Hex(`mini-agent/conv-runs/${id}`));
}
/** A bot's deletion claim in its outbox (`withBotDeletion`): a fence older versions understand, so it is never removed. */
const isDeletionClaim = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v) && (v as { deleted?: unknown }).deleted === true;
/** The owner of run `r`'s data: the chat whose deletion takes it. */
const runOwner = (r: Pick<Run, "conversationId" | "rootConversationId">) => r.rootConversationId ?? r.conversationId;

/**
 * A repair marker whose chat has no record yet is left alone this long: its writer is most likely between the marker and
 * the record. Liveness only, never safety: past it a reconciler fences the marker's save attempt (`FENCE`) before taking
 * the marker out, so a writer suspended for any length of time can never land its record untracked afterwards.
 */
export const REPAIR_GRACE_MS = 10 * 60_000;

/** Inside a stored record: which write try put it there (`<attempt>:<try>`), so an ambiguous write is resolved by readback. */
export const WRITE_ID = "__writeId";
/**
 * Inside a stored record, or alone at a chat's record key with no record (a fence stub): save attempts that may never
 * land their record. A writer re-reads before every compare-and-swap and stops once its attempt is listed here; any
 * attempt whose compare-and-swap is still in flight expects an older value, so it fails. Writers carry the list forward.
 */
export const FENCE = "__fence";

type Fenced = { [FENCE]?: string[]; [WRITE_ID]?: string };
const fencesOf = (v: unknown): string[] => {
  const f = v && typeof v === "object" ? (v as Fenced)[FENCE] : undefined;
  return Array.isArray(f) ? f.filter((x): x is string => typeof x === "string") : [];
};
/** A real chat record (not a fence stub, not nothing). */
const isRecord = (v: unknown): v is Conversation & Fenced => !!v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string";
/** A stored record as callers see it: no write identity, no fence list. */
function bareRecord(v: unknown): Conversation | undefined {
  if (!isRecord(v)) return undefined;
  const { [WRITE_ID]: _w, [FENCE]: _f, ...rest } = v as Conversation & Fenced;
  return rest as Conversation;
}
/** JSON with sorted keys: whether two stored values are the same value, as the host's compare-and-swap compares them. */
function canon(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x)) ?? "undefined";
}
/**
 * Whether `e` is the host refusing compare-and-swap itself (not a failure of one swap): an adapter's own refusal, a
 * missing op, or a host whose `storage.kv` has no such operation (`unknown_op`: `invalid_input`, naming the op).
 */
export const unsupportedAtomic = (e: unknown) => {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown };
  if (code === "not_found" || code === "unsupported_atomic_response") return true;
  return code === "invalid_input" && typeof message === "string" && message.includes("no operation `compareExchange`");
};

/** Keys of one chat's stored data, for deleting it (DC3). */
export const convKeys = (convId: string) => [K.conv(convId), K.draft(convId), K.failedSend(convId), K.outbox(convId), K.botState(convId), MEM_CHAT_KEY(convId)];

const MAX_INDEX = 500;
/** A saved chat is one storage value and the host takes at most 1 MiB: older images give way well below that. */
export const MAX_CONVERSATION_BYTES = 750_000;
/** The latest turn keeps its own images while the saved chat still fits under this, close to the host's limit. */
export const MAX_LATEST_TURN_BYTES = 950_000;

const PRUNED_BLOCK = { type: "text", text: PRUNED_IMAGE } as const;
const encoder = new TextEncoder();
/** UTF-8 size of a value as storage keeps it (never less than its JSON length). */
const jsonBytes = (v: unknown): number => encoder.encode(JSON.stringify(v)).byteLength;

/** Where the latest turn starts in the history: the person's last message (the run's tool results and steering follow it). */
function latestTurnStart(history: readonly ModelMessage[]): number {
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i]!;
    if (m.role === "user" && (typeof m.content === "string" || m.content.some((b) => b.type !== "tool_result"))) return i;
  }
  return history.length;
}

/**
 * The copy of a chat that goes to storage. When the chat is too big for one storage value, images give way oldest first:
 * the thread's thumbnails, then what the model was shown, down to `MAX_CONVERSATION_BYTES`. The latest turn (the
 * person's last message and what its run added) keeps its images while the chat still fits `MAX_LATEST_TURN_BYTES`.
 * `c` itself is never changed, nor anything it holds: a run keeps showing the model this turn's images.
 */
export function storableConversation(c: Conversation): Conversation {
  let size = jsonBytes(c);
  if (size <= MAX_CONVERSATION_BYTES) return c;
  const items = c.items.slice();
  const history = c.history.slice();
  // Each step changes copies only (of the item or message it touches) and counts exactly what it saved.
  const dropThumbnails = (from: number, to: number, limit: number) => {
    for (let i = from; i < to && size > limit; i++) {
      const it = items[i]!;
      if (it.kind !== "user" || !it.attachments) continue;
      const attachments = it.attachments.slice();
      for (let j = 0; j < attachments.length && size > limit; j++) {
        const a = attachments[j]!;
        if (a.kind !== "image" || a.data === undefined) continue;
        const { data: _data, mediaType: _mediaType, ...label } = a;
        size -= jsonBytes(a) - jsonBytes(label);
        attachments[j] = label;
        items[i] = { ...it, attachments };
      }
    }
  };
  const dropImages = (from: number, to: number, limit: number) => {
    for (let i = from; i < to && size > limit; i++) {
      const m = history[i]!;
      if (typeof m.content === "string") continue;
      const content = m.content.slice();
      for (let j = 0; j < content.length && size > limit; j++) {
        const b = content[j]!;
        if (b.type === "image") {
          size -= jsonBytes(b) - jsonBytes(PRUNED_BLOCK);
          content[j] = { ...PRUNED_BLOCK };
          history[i] = { ...m, content };
        } else if (b.type === "tool_result" && Array.isArray(b.content)) {
          const inner = b.content.slice();
          for (let k = 0; k < inner.length && size > limit; k++) {
            const x = inner[k]!;
            if (x.type !== "image") continue;
            size -= jsonBytes(x) - jsonBytes(PRUNED_BLOCK);
            inner[k] = { ...PRUNED_BLOCK };
            content[j] = { ...b, content: inner };
            history[i] = { ...m, content };
          }
        }
      }
    }
  };
  let lastUser = -1;
  for (let i = items.length - 1; i >= 0 && lastUser < 0; i--) if (items[i]!.kind === "user") lastUser = i;
  const turn = latestTurnStart(history);
  dropThumbnails(0, Math.max(0, lastUser), MAX_CONVERSATION_BYTES);
  dropImages(0, turn, MAX_CONVERSATION_BYTES);
  // Only when the latest turn alone is still too big does it give up images too (its thumbnails first).
  dropThumbnails(Math.max(0, lastUser), items.length, MAX_LATEST_TURN_BYTES);
  dropImages(turn, history.length, MAX_LATEST_TURN_BYTES);
  return { ...c, items, history };
}

/**
 * A copy of `c` with what the person edits in the chat list (pin, archive, name, project, memory, seen) taken from the
 * stored chat `cur`, so a run's long-held copy never writes over those edits.
 */
function withStoredListFields(c: Conversation, cur: Conversation | undefined): Conversation {
  if (!cur) return c;
  const out: Conversation = { ...c, pinned: cur.pinned, archived: cur.archived, project: cur.project, projectId: cur.projectId, projectWorkspace: cur.projectWorkspace, memoryOff: cur.memoryOff };
  if (out.projectId === undefined) delete out.projectId;
  if (out.projectWorkspace === undefined) delete out.projectWorkspace;
  if (out.memoryOff === undefined) delete out.memoryOff;
  if (cur.seenAt !== undefined && cur.seenAt > (c.seenAt ?? 0)) out.seenAt = cur.seenAt;
  if (cur.titleSet) {
    out.title = cur.title;
    out.titleSet = true;
  }
  if (out.botScheduleHint === undefined) out.botScheduleHint = cur.botScheduleHint;
  return out;
}

const LIST_FIELDS = ["pinned", "archived", "project", "projectId", "projectWorkspace", "memoryOff", "seenAt", "title", "titleSet", "botScheduleHint"] as const satisfies readonly (keyof Conversation)[];

/** Keep a copy someone holds for long (a run's) in step with the list fields its save took from storage. */
export function adoptListFields(held: Conversation, saved: Conversation): void {
  for (const k of LIST_FIELDS) {
    if (saved[k] === undefined) Reflect.deleteProperty(held, k);
    else Object.assign(held, { [k]: saved[k] });
  }
}

export function runSummary(r: Run): RunSummary {
  return {
    id: r.id,
    conversationId: r.conversationId,
    title: r.title,
    status: r.status,
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    steps: r.steps.filter((s) => s.kind === "tool").length,
    tokens: r.tokens,
    origin: r.origin,
    ...(r.paused ? { paused: true } : {}),
    ...(r.takenOver ? { takenOver: true } : {}),
    ...(r.parentRunId ? { parentRunId: r.parentRunId } : {}),
  };
}

export function convSummary(c: Conversation): ConversationSummary {
  return {
    id: c.id,
    ...(c.bot ? { bot: true } : {}),
    ...(c.botRole ? { botRole: c.botRole } : {}),
    ...(c.botMode ? { botMode: c.botMode } : {}),
    ...(c.botModel ? { botModel: c.botModel } : {}),
    ...(c.botTriageModel ? { botTriageModel: c.botTriageModel } : {}),
    ...(c.botScheduleHint !== undefined ? { botScheduleHint: c.botScheduleHint } : {}),
    ...(c.botAllowedActions ? { botAllowedActions: [...c.botAllowedActions] } : {}),
    ...(c.quietChecks ? { quietChecks: { ...c.quietChecks } } : {}),
    title: c.title,
    updatedAt: c.updatedAt,
    lastRunId: c.lastRunId,
    lastStatus: c.lastStatus,
    ...(c.pinned ? { pinned: true } : {}),
    ...(c.archived ? { archived: true } : {}),
    ...(c.project ? { project: c.project } : {}),
    ...(c.projectId ? { projectId: c.projectId } : {}),
    ...(c.memoryOff ? { memoryOff: true } : {}),
    ...(isUnread(c) ? { unread: true } : {}),
  };
}

/** A run ended (or waits for the person) after the chat was last seen. */
export function isUnread(c: Pick<Conversation, "doneAt" | "seenAt" | "lastStatus">): boolean {
  if (c.lastStatus === "waiting") return true;
  return !!c.doneAt && c.doneAt > (c.seenAt ?? 0);
}

function upsert<T extends { id: string }>(list: T[], item: T, sortKey: (x: T) => number): T[] {
  const next = list.filter((x) => x.id !== item.id);
  next.push(item);
  next.sort((a, b) => sortKey(b) - sortKey(a));
  return next.slice(0, MAX_INDEX);
}

/**
 * A chat's record was written, but the chat list (its index) could not be updated after it. The chat holds what was
 * saved (`committed`, as `saveConversation` would have returned it), so a caller must treat that save as done, never as
 * failed (a message it carried is in the chat). The list is repaired later (`reindexConversation`).
 */
export class ConversationIndexError extends Error {
  constructor(readonly committed: Conversation, readonly cause: unknown) {
    super(`The chat was saved, but the chat list could not be updated (${cause instanceof Error ? cause.message : String(cause)}).`);
    this.name = "ConversationIndexError";
  }
}

/** The chat was deleted (it has a tombstone): it is never saved or listed again, from any view or instance. */
export class ConversationDeletedError extends Error {
  readonly code = "not_found";
  constructor(readonly conversationId: string) {
    super("That chat was deleted.");
    this.name = "ConversationDeletedError";
  }
}

/**
 * The chat's record write had an unknown outcome (its storage call failed after it may have landed) and it could not be
 * settled: no readback showed this write, and storage could not be fenced against it landing later. The message it
 * carried may be in the chat: callers keep it as possibly sent, never as unsent. Its repair marker (if any) is kept.
 */
export class ConversationWriteUncertainError extends Error {
  constructor(readonly conversation: Conversation, readonly cause: unknown) {
    super(`It is not known whether the chat was saved (${cause instanceof Error ? cause.message : String(cause)}).`);
    this.name = "ConversationWriteUncertainError";
  }
}

/**
 * This save attempt was fenced by a reconciler (its marker outlived `REPAIR_GRACE_MS` with no record): it did not and
 * never will write the record. Definitive: nothing of it was saved.
 */
export class ConversationFencedError extends Error {
  constructor(readonly conversationId: string) {
    super("The chat could not be saved: this save was held up so long that it was cancelled. Nothing of it was saved.");
    this.name = "ConversationFencedError";
  }
}

/** A durable repair marker: `attempt` names the save that wrote it (markers of older versions have none). */
type RepairMarker = { id: string; attempt?: string; at: number };
const sameMarker = (a: RepairMarker, b: RepairMarker) => a.id === b.id && a.attempt === b.attempt && a.at === b.at;

export class AgentStore {
  // Serialize writes per key so overlapping saves from one process never interleave read-modify-write.
  private chain = new Map<string, Promise<unknown>>();
  /** Runs this instance registered already (`registerRun`): `<chat>\n<run>`. */
  private registered = new Set<string>();
  /** Whether this host's compare-and-swap was seen to answer (`proveCas`); proven once, kept for the instance. */
  private casProven = false;
  private readonly now: () => number;
  constructor(readonly kv: KvStore, opts: { now?: () => number } = {}) {
    this.now = opts.now ?? Date.now;
  }

  private serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.chain.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.chain.set(key, next.catch(() => undefined));
    return next;
  }

  /** A bot edit/delete must exclude turns in every view and worker. */
  async withBotLock<T>(id: string, fn: () => Promise<T>, releaseOnError = false, force = false): Promise<T> {
    if (!force && !(await this.getConversation(id))?.bot) return fn();
    const cas = this.kv.compareExchange?.bind(this.kv);
    if (!cas) throw new Error("Atomic storage is unavailable.");
    const owner = { id: globalThis.crypto.randomUUID(), at: Date.now() };
    if (!await cas(K.lock(id), undefined, owner)) throw new Error("This bot has an active or interrupted run. Check it before recovery.");
    let result: T;
    try { result = await fn(); }
    catch (e) {
      // Metadata edits cannot dispatch host actions; do not strand a claim if their write fails.
      if (releaseOnError) await cas(K.lock(id), owner, undefined);
      throw e;
    }
    if (!await cas(K.lock(id), owner, undefined)) throw new Error("Bot claim changed before release.");
    return result;
  }

  private async updateIndex<T>(key: string, update: (items: T[]) => T[]): Promise<void> {
    await this.serial(key, async () => {
      for (let tries = 0; tries < 100; tries++) {
        const current = await this.kv.get<T[]>(key);
        const next = update(Array.isArray(current) ? current : []);
        if (!this.kv.compareExchange) { await this.kv.set(key, next); return; }
        try {
          if (await this.kv.compareExchange(key, current, next)) return;
        } catch (e) {
          // Older hosts cannot atomically maintain indexes. Bot claims themselves never fall back.
          if (!unsupportedAtomic(e)) throw e;
          await this.kv.set(key, next); return;
        }
      }
      throw new Error(`Could not update ${key} after concurrent changes.`);
    });
  }

  /** One atomic value contains both the index and payloads; never fall back to non-atomic writes. */
  async updateOutbox<T extends { id: string }>(id: string, update: (items: T[]) => T[]): Promise<T[]> {
    const cas = this.kv.compareExchange?.bind(this.kv);
    if (!cas) throw new Error("Atomic storage is unavailable.");
    const key = K.outbox(id);
    for (let n = 0; n < 100; n++) {
      const old = await this.kv.get<T[]>(key);
      if (old !== undefined && !Array.isArray(old)) throw new Error("Invalid outbox data.");
      const next = update(old ?? []);
      if (await cas(key, old, next)) return next;
    }
    throw new Error("Outbox changed too often; message was not sent.");
  }

  /** A permanent tombstone wins the same CAS as message admission, including stale views. */
  async withBotDeletion<T>(id: string, fn: (check: () => Promise<void>) => Promise<T>): Promise<T> {
    const cas = this.kv.compareExchange?.bind(this.kv);
    if (!cas) throw new Error("Atomic storage is unavailable.");
    const key = K.outbox(id);
    for (let n = 0; n < 100; n++) {
      const old = await this.kv.get<unknown>(key);
      const previous = old as { deleted?: boolean; id?: string; started?: boolean } | undefined;
      if (old !== undefined && !Array.isArray(old) && (!previous?.deleted || !previous.id)) throw new Error("Invalid deletion claim.");
      if (Array.isArray(old) && old.length) throw new Error("Resolve saved messages before deleting this bot.");
      const tombstone = previous?.deleted ? previous : { deleted: true, id: globalThis.crypto.randomUUID() };
      if (!await cas(key, old, tombstone)) continue;
      const check = async () => {
        if (!await cas(key, tombstone, { ...tombstone, started: true })) throw new Error("Deletion claim changed; bot was not deleted.");
      };
      return fn(check);
    }
    throw new Error("Outbox changed too often; bot was not deleted.");
  }

  async recoverBotDeletion(id: string, observed: unknown): Promise<boolean> {
    if (!observed || typeof observed !== "object" || (observed as { deleted?: unknown }).deleted !== true || (observed as { started?: unknown }).started) return false;
    if (!(await this.getConversation(id))?.bot || !this.kv.compareExchange) return false;
    return this.withBotLock(id, async () => {
      if (!(await this.getConversation(id))?.bot) return false;
      return this.kv.compareExchange!(K.outbox(id), observed, []);
    }, true);
  }

  async recoverBotLock(id: string, observed: unknown): Promise<boolean> {
    if (!observed || !this.kv.compareExchange) return false;
    return this.kv.compareExchange(K.lock(id), observed, undefined);
  }

  /** The chat has a tombstone (`deleteConversation`), finished or not. */
  async isDeleted(id: string): Promise<boolean> {
    return (await this.kv.get<unknown>(tombstoneKey(id))) !== undefined;
  }

  /** `pending` while the chat's deletion has not finished (its deleter is at work, or stopped part way), `done` after. */
  async deletionState(id: string): Promise<"none" | "pending" | "done"> {
    const t = await this.kv.get<{ pending?: unknown }>(tombstoneKey(id));
    return t === undefined ? "none" : t && typeof t === "object" && t.pending === true ? "pending" : "done";
  }

  /** Chats with a durable repair marker (`K.unindexed`). */
  async pendingRepairs(): Promise<RepairMarker[]> {
    const v = await this.kv.get<RepairMarker[]>(K.unindexed);
    return Array.isArray(v) ? v.filter((m) => m && typeof m.id === "string") : [];
  }

  /** Add this save's own marker next to any other writer's (never replacing one: each writer removes only its own). */
  private addMarker(m: RepairMarker): Promise<void> {
    return this.updateIndex<RepairMarker>(K.unindexed, (list) => [...list.filter((x) => !sameMarker(x, m)), m]);
  }

  /** Take out exactly marker `m` (by its writer's attempt), never another writer's marker of the same chat. */
  private removeMarker(m: RepairMarker): Promise<void> {
    return this.updateIndex<RepairMarker>(K.unindexed, (list) => list.filter((x) => !sameMarker(x, m)));
  }

  /** Compare-and-swap, or `undefined` when this host has none (or cannot say whether it swapped): callers fall back. */
  private async tryCas(key: string, expected: unknown, replacement: unknown): Promise<boolean | undefined> {
    if (!this.kv.compareExchange) return undefined;
    try {
      return await this.kv.compareExchange(key, expected, replacement);
    } catch (e) {
      if (unsupportedAtomic(e)) return undefined;
      throw e;
    }
  }

  /** The chat's stored record value, as is (a record, a fence stub, or nothing). */
  private rawRecord(id: string): Promise<unknown> {
    return this.kv.get<unknown>(K.conv(id));
  }

  /**
   * Make sure save attempt `attempt` of chat `id` never lands its record from now on: `fenced` once storage lists it in
   * the record key's fences (a stub when there is no record), `landed` if the current record is that attempt's own write
   * (it already landed; nothing of it is left in flight). `unsupported` on a host without atomic storage, whose writers
   * cannot be fenced at all (they write without compare-and-swap either).
   */
  private async fenceAttempt(id: string, attempt: string): Promise<"fenced" | "landed" | "unsupported"> {
    for (let tries = 0; tries < 20; tries++) {
      const v = await this.rawRecord(id);
      if (fencesOf(v).includes(attempt)) return "fenced";
      const w = v && typeof v === "object" ? (v as Fenced)[WRITE_ID] : undefined;
      if (typeof w === "string" && w.startsWith(`${attempt}:`)) return "landed";
      const fences = [...fencesOf(v), attempt];
      const next = isRecord(v) ? { ...v, [FENCE]: fences } : { [FENCE]: fences };
      const r = await this.tryCas(K.conv(id), v, next);
      if (r === undefined) return "unsupported";
      if (r) return "fenced";
    }
    throw new Error("The chat's record changed too often to be fenced.");
  }

  /**
   * Remove a deleted chat's record. A record that carries fences becomes a content-free fence stub instead of nothing:
   * resetting it to nothing would let an attempt that read nothing before the tombstone land its compare-and-swap (ABA).
   */
  private async deleteRecord(id: string): Promise<void> {
    for (let tries = 0; tries < 20; tries++) {
      const v = await this.rawRecord(id);
      if (v === undefined || (!isRecord(v) && fencesOf(v).length)) return;
      const fences = fencesOf(v);
      const r = await this.tryCas(K.conv(id), v, fences.length ? { [FENCE]: fences } : undefined);
      if (r) return;
      if (r === undefined) { if (fences.length) await this.kv.set(K.conv(id), { [FENCE]: fences }); else await this.kv.delete?.(K.conv(id)); return; }
    }
    throw new Error("The chat's record changed too often to be removed.");
  }

  /**
   * A deleted chat (tombstone): its list entry and record go (again: a save or repair racing the deletion may have put
   * them back after the deleter removed them). Each marker of `markers` (a save attempt of this chat) is fenced first and
   * only then taken out, so its writer can never land the record later untracked, however long it was suspended. Live
   * writers are fenced too: the chat is gone, none of them may save it. A marker of an older version (no attempt) is
   * taken out once the record is gone, as before (such writers do not use compare-and-swap, so no fence holds them).
   */
  private async settleDeleted(id: string, markers: RepairMarker[]): Promise<void> {
    for (const m of markers) if (m.attempt) await this.fenceAttempt(id, m.attempt);
    await this.deleteRecord(id);
    // The list entry goes last: a failure here leaves the markers, so a reconciler tries the whole thing again.
    await this.updateIndex<ConversationSummary>(K.convIndex, (list) => list.filter((x) => x.id !== id));
    for (const m of markers) await this.removeMarker(m);
  }

  async listConversations(): Promise<ConversationSummary[]> {
    // Reconcile durable repair markers first: a chat saved by any view whose list write failed (or that crashed after
    // its record) is listed again from its record; a deleted one never is.
    const ids = new Set((await this.pendingRepairs().catch(() => [])).map((m) => m.id));
    // A deletion under way (or stopped part way, in any view) keeps its route back: listed until it is confirmed done.
    for (const d of await this.kv.get<{ id?: unknown }[]>(K.deleting).catch(() => undefined) ?? []) if (d && typeof d.id === "string") ids.add(d.id);
    for (const id of ids) await this.reindexConversation(id).catch(() => undefined);
    const v = await this.kv.get<ConversationSummary[]>(K.convIndex);
    const list = Array.isArray(v) ? v : [];
    const back = await this.writtenBackByOlderVersions(list);
    return back.size ? list.filter((x) => !back.has(x.id)) : list;
  }

  /**
   * Chats of `list` (and of the run index) that were deleted, written back by a version older than tombstones (it saves
   * blindly, with no repair marker): their deletion runs again, so the record, list entry and runs go once more. They are
   * never listed, even when that cleanup fails (it is tried again on the next list read). Throws when the tombstones
   * cannot be read: a list that cannot rule out a deleted chat is not shown.
   */
  private async writtenBackByOlderVersions(list: ConversationSummary[]): Promise<Set<string>> {
    const digests = await this.catalogDigests();
    const back = new Set<string>();
    if (!digests.size) return back;
    const ids = new Set([...list.map((x) => x.id), ...(await this.rawRuns()).map((r) => r.conversationId)]);
    for (const id of ids) {
      // Pending deletions keep their own route back (`K.deleting`): only finished ones written back are taken again.
      if (!id || !digests.has(tombstoneDigest(id)) || (await this.deletionState(id)) !== "done") continue;
      back.add(id);
      await this.deleteConversation(id).catch(() => undefined);
    }
    return back;
  }
  async getConversation(id: string): Promise<Conversation | undefined> {
    return bareRecord(await this.rawRecord(id));
  }
  /**
   * Save a chat. A run holds its chat in memory for a long time, so the fields the person edits in the list meanwhile
   * (pin, archive, name, project, seen) are taken from what is stored instead of being written over. `c` is never
   * changed (a too-big chat is trimmed in the stored copy only, see `storableConversation`); the result is `c` with
   * the stored list fields, before any trimming.
   *
   * Throws `ConversationDeletedError` / `ConversationFencedError` / a plain error when nothing was saved,
   * `ConversationIndexError` when the record holds the save but the list may not, and `ConversationWriteUncertainError`
   * when it is not known whether the record holds it.
   */
  saveConversation(c: Conversation, o: { raw?: boolean } = {}): Promise<Conversation> {
    return this.serial(K.conv(c.id), () => this.writeConversation(c, o));
  }

  private async writeConversation(c: Conversation, o: { raw?: boolean }): Promise<Conversation> {
    const id = c.id;
    // Not listed yet (a new chat, or one whose earlier list write failed): a durable repair marker goes first, so the
    // record is never written without a trace that outlives this view (a failure here fails the save, nothing written).
    const index = await this.kv.get<ConversationSummary[]>(K.convIndex);
    const listed = Array.isArray(index) && index.some((x) => x.id === id);
    if (await this.isDeleted(id)) throw new ConversationDeletedError(id);
    const attempt = globalThis.crypto.randomUUID();
    const marker: RepairMarker | undefined = listed ? undefined : { id, attempt, at: this.now() };
    if (marker) await this.addMarker(marker);
    let next: Conversation;
    try {
      next = await this.commitRecord(c, o, attempt);
    } catch (e) {
      if (e instanceof ConversationWriteUncertainError) {
        // The record may hold this save (or may still get it): the marker stays, so whichever way it went, a reconciler
        // lists it, or fences it once stale (and removes a deleted chat's record again).
        throw e;
      }
      // Definitively not written (refused, fenced, or every compare-and-swap lost): its own marker can go.
      if (marker) await this.removeMarker(marker).catch(() => undefined);
      throw e;
    }
    // The record is the chat: from here the save happened, whatever the list does (the marker stays for repair).
    let indexError: unknown;
    try {
      await this.updateIndex<ConversationSummary>(K.convIndex, (list) => upsert(list, convSummary(storableConversation(next)), (x) => x.updatedAt));
    } catch (e) {
      indexError = e;
    }
    // A deletion that landed meanwhile (in any view) is checked whatever the list write did: a list write that failed
    // must not skip it, or the deleted transcript would stay. Its own attempt landed already, so fencing it is moot.
    let deletion: "none" | "pending" | "done";
    try {
      deletion = await this.deletionState(id);
    } catch (e) {
      // Not known whether a deletion raced this save. The record holds the save, so it is reported saved; the marker (if
      // any) stays for a reconciler, which settles a deleted chat from it.
      throw new ConversationIndexError(next, e);
    }
    if (deletion !== "none") {
      // The person deleted the chat: what this save put back goes once the deletion is done; while it is under way its
      // deleter owns the record and route (a failure leaves the marker for a reconciler).
      const markers = marker ? [marker] : [];
      await (deletion === "pending" ? this.keepDeletionRoute(id, markers) : this.settleDeleted(id, markers)).catch(() => undefined);
      throw new ConversationDeletedError(id);
    }
    if (indexError !== undefined) throw new ConversationIndexError(next, indexError);
    // A marker left behind (this failing) is harmless: the next list read finds its write landed and clears it.
    if (marker) await this.removeMarker(marker).catch(() => undefined);
    return next;
  }

  /**
   * Write the chat's record with compare-and-swap against what was read right before (the tombstone checked after that
   * read, so a record that disappeared under a deleter fails the swap or shows the tombstone). Each try carries its own
   * write identity (`WRITE_ID`), so a storage call that fails ambiguously is resolved by reading back: this write landed,
   * or the value is fenced against it ever landing (a definitive failure, its error thrown), or it stays uncertain.
   */
  private async commitRecord(c: Conversation, o: { raw?: boolean }, attempt: string): Promise<Conversation> {
    const key = K.conv(c.id);
    const cas = this.kv.compareExchange?.bind(this.kv);
    let atomic = !!cas;
    for (let tries = 0; tries < 20; tries++) {
      const observed = await this.rawRecord(c.id);
      if (fencesOf(observed).includes(attempt)) throw new ConversationFencedError(c.id);
      if (await this.isDeleted(c.id)) throw new ConversationDeletedError(c.id);
      const next = o.raw ? c : withStoredListFields(c, bareRecord(observed));
      const writeId = `${attempt}:${tries}`;
      const fences = fencesOf(observed);
      const stored = { ...storableConversation(next), [WRITE_ID]: writeId, ...(fences.length ? { [FENCE]: fences } : {}) };
      try {
        if (!atomic) { await this.kv.set(key, stored); return next; }
        if (await cas!(key, observed, stored)) return next;
        continue;
      } catch (e) {
        if (atomic && unsupportedAtomic(e)) { atomic = false; tries--; continue; }
        const r = await this.settleAmbiguous(key, observed, writeId, atomic).catch(() => "uncertain" as const);
        if (r === "landed") return next;
        // Fenced: it can never land, so it definitively failed (not retried: storage just failed it).
        if (r === "fenced") throw e;
        throw new ConversationWriteUncertainError(next, e);
      }
    }
    throw new Error("The chat changed too often to be saved; nothing was saved.");
  }

  /**
   * A record write `writeId` (expecting `observed`) failed without saying whether it landed. Read back: its own write
   * identity means it `landed`. Otherwise it may still land later, unless storage no longer holds `observed`: a value
   * with a write identity or fence list never comes back once replaced, so then it can never land (`fenced`). Still
   * `observed`, the same value is swapped for one with a new identity, which fences it the same way. Nothing (`observed`
   * undefined) can come back (a deletion), so a changed value then proves nothing: `uncertain`, as without atomic storage.
   */
  private async settleAmbiguous(key: string, observed: unknown, writeId: string, atomic: boolean): Promise<"landed" | "fenced" | "uncertain"> {
    const cas = this.kv.compareExchange?.bind(this.kv);
    for (let tries = 0; tries < 5; tries++) {
      const v = await this.kv.get<unknown>(key);
      if (v && typeof v === "object" && (v as Fenced)[WRITE_ID] === writeId) return "landed";
      if (!atomic || !cas) return "uncertain";
      if (canon(v) !== canon(observed)) return observed === undefined ? "uncertain" : "fenced";
      const fence = `fence:${globalThis.crypto.randomUUID()}`;
      const replacement = isRecord(v) ? { ...v, [WRITE_ID]: fence } : { [FENCE]: [...fencesOf(v), fence] };
      if (await cas(key, v, replacement)) return "fenced";
    }
    return "uncertain";
  }

  /**
   * Put chat `id` in the chat list from its stored record (its first save may have written the record but not the list,
   * `ConversationIndexError`). Idempotent: the entry is derived from the record as stored now (after any save of it in
   * flight here), never from a copy held in memory. A deleted chat (tombstone) is taken out of the list instead, even if
   * a racing save wrote it back. Markers are taken out only when their attempt is proven unable to land untracked: its
   * own write is the current record, or it was fenced (only past `REPAIR_GRACE_MS`, a liveness choice: a younger one's
   * writer is left to finish). A marker added while this runs is never touched. True once the list has it.
   */
  reindexConversation(id: string): Promise<boolean> {
    return this.serial(K.conv(id), async () => {
      const markers = (await this.pendingRepairs()).filter((m) => m.id === id);
      const deletion = await this.deletionState(id);
      if (deletion === "pending") return this.keepDeletionRoute(id, markers);
      if (deletion === "done") { await this.settleDeleted(id, markers); await this.forgetDeleting(id); return false; }
      const stale = (m: RepairMarker) => this.now() - m.at >= REPAIR_GRACE_MS;
      const done: RepairMarker[] = [];
      for (const m of markers) {
        if (!m.attempt) {
          // An older version's marker: those writers cannot be fenced (plain writes), so it goes once stale or listed.
          if (stale(m) || isRecord(await this.rawRecord(id))) done.push(m);
          continue;
        }
        if (!stale(m)) {
          const v = await this.rawRecord(id);
          const w = v && typeof v === "object" ? (v as Fenced)[WRITE_ID] : undefined;
          if (typeof w === "string" && w.startsWith(`${m.attempt}:`)) done.push(m);
          continue;
        }
        await this.fenceAttempt(id, m.attempt);
        done.push(m);
      }
      const stored = bareRecord(await this.rawRecord(id));
      if (stored) {
        await this.updateIndex<ConversationSummary>(K.convIndex, (list) => upsert(list, convSummary(stored), (x) => x.updatedAt));
        // A deletion that landed while this ran: its deleter may have cleaned up before the entry above was written.
        const late = await this.deletionState(id);
        if (late === "pending") return this.keepDeletionRoute(id, markers);
        if (late === "done") { await this.settleDeleted(id, markers); await this.forgetDeleting(id); return false; }
      }
      for (const m of done) await this.removeMarker(m);
      return !!stored;
    });
  }
  /**
   * A deletion not finished (`pending`): its deleter may be at work, or may have crashed part way, at any step. Only the
   * deleter's completion (`completeDeletion`) says it is done; the record being gone proves nothing (it may never have been
   * written, or a racing step may have removed it before the runs were). So the chat stays listed, from its record or
   * else from the summary its tombstone keeps, as the route back to finish it; only the markers' save attempts are fenced
   * (none of them may land a record now) and taken out. True while the chat is listed.
   */
  private async keepDeletionRoute(id: string, markers: RepairMarker[]): Promise<boolean> {
    for (const m of markers) if (m.attempt) await this.fenceAttempt(id, m.attempt);
    const stored = bareRecord(await this.rawRecord(id));
    const summary = stored ? convSummary(stored) : asTombstone(await this.kv.get<unknown>(tombstoneKey(id)))?.summary;
    if (summary) await this.updateIndex<ConversationSummary>(K.convIndex, (list) => (list.some((x) => x.id === id) ? list : upsert(list, summary, (x) => x.updatedAt)));
    for (const m of markers) if (m.attempt || this.now() - m.at >= REPAIR_GRACE_MS) await this.removeMarker(m);
    // Its deleter may have finished meanwhile (after taking the entry out): what was put back above goes again. One that
    // finishes after this read takes the entry out itself once it is done (`completeDeletion`).
    if ((await this.deletionState(id)) === "done") {
      await this.settleDeleted(id, []);
      await this.forgetDeleting(id);
      return false;
    }
    return !!summary;
  }

  /** Everything the chat's runs made (files, from the runs' ledgers), and the ids of those runs, before the chat is deleted. */
  async chatFiles(id: string): Promise<{ files: FileRecord[]; runIds: string[] }> {
    const c = await this.getConversation(id);
    const runIds = new Set<string>();
    for (const it of c?.items ?? []) if (it.kind === "run") runIds.add(it.runId);
    for (const r of await this.rawRuns()) if (r.conversationId === id) runIds.add(r.id);
    const files: FileRecord[] = [];
    for (const rid of [...runIds]) {
      const run = await this.getRun(rid);
      for (const st of run?.steps ?? []) if (st.subRunId) runIds.add(st.subRunId);
      for (const f of run?.files ?? []) files.push(f);
    }
    return { files, runIds: [...runIds] };
  }

  /**
   * Add runs `add` to chat `id`'s deletion manifest, creating its tombstone (`pending`, with `summary` for the route back)
   * if there is none: one compare-and-swap, append-only, so concurrent deleters and late run saves only ever add ids and
   * none is lost however they interleave or crash. `touch` writes even when nothing is new (`rev`), so a completion that
   * read the tombstone before this fails its swap and looks again (`completeDeletion`). A finished deletion is returned
   * as it is (nothing can be added to it). Never written without compare-and-swap: a host that refuses it fails this
   * with `ConversationDeletionUnsupportedError` and nothing is written (a blind write could lose a concurrent append).
   */
  private async recordManifest(id: string, add: Iterable<string>, o: { summary?: ConversationSummary; touch?: boolean } = {}): Promise<Tombstone> {
    const key = tombstoneKey(id);
    const ids = [...add];
    for (let tries = 0; tries < 50; tries++) {
      const cur = await this.kv.get<unknown>(key);
      const t = asTombstone(cur);
      if (t && t.pending !== true) return t;
      const summary = t?.summary ?? o.summary;
      const next: Tombstone = {
        at: typeof t?.at === "number" ? t.at : this.now(),
        pending: true,
        runs: [...new Set([...(t?.runs ?? []), ...ids])],
        ...(summary ? { summary } : {}),
        ...(o.touch || t?.rev !== undefined ? { rev: (t?.rev ?? 0) + (o.touch ? 1 : 0) } : {}),
      };
      if (t && canon(t) === canon(next)) return t;
      const r = await this.tryCas(key, cur, next);
      if (r === undefined) throw new ConversationDeletionUnsupportedError();
      if (r) return next;
    }
    throw new Error("The chat's deletion changed too often to be recorded; nothing of it was removed.");
  }

  /** Every run of chat `id` storage can name now: its transcript's, the run index's and its registry's. */
  private async scanRuns(id: string, c: Conversation | undefined): Promise<Set<string>> {
    const ids = new Set<string>();
    for (const it of c?.items ?? []) if (it.kind === "run") ids.add(it.runId);
    for (const r of await this.rawRuns()) if (r.conversationId === id) ids.add(r.id);
    for (const rid of await this.registeredRuns(id)) ids.add(rid);
    return ids;
  }

  /** Chat `id`'s registered runs (`K.runRegistry`). */
  private async registeredRuns(id: string): Promise<string[]> {
    const v = await this.kv.get<unknown>(runRegistryKey(id));
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  }

  /**
   * Name run `rid` in chat `id`'s registry (once per instance), before any of its data is written. The caller reads the
   * chat's tombstone after this returns (`saveRun`): a registration that lands after a deletion re-read the registry
   * (`beginDeletion`) also lands after its tombstone, so that read refuses the save before any data is written.
   */
  private async registerRun(id: string, rid: string): Promise<void> {
    const mark = `${id}\n${rid}`;
    if (this.registered.has(mark)) return;
    await this.updateIndex<string>(runRegistryKey(id), (list) => (list.includes(rid) ? list : [...list, rid]));
    this.registered.add(mark);
  }

  /** Take runs `rids` (all of them when omitted) out of chat `id`'s registry; an empty registry goes. */
  private async unregisterRuns(id: string, rids?: Set<string>): Promise<void> {
    const key = runRegistryKey(id);
    for (let tries = 0; tries < 50; tries++) {
      const cur = await this.kv.get<unknown>(key);
      if (cur === undefined) return;
      const left = rids && Array.isArray(cur) ? cur.filter((x) => !rids.has(x as string)) : [];
      if (Array.isArray(cur) && left.length === cur.length) return;
      const r = await this.tryCas(key, cur, left.length ? left : undefined);
      if (r === undefined) { if (left.length) await this.kv.set(key, left); else await this.deleteKey(key); return; }
      if (r) return;
    }
    throw new Error("The chat's run registry changed too often to be cleared.");
  }

  /**
   * Swap run `rid`'s record for the permanent `RUN_TOMBSTONE` by compare-and-swap. A save in flight either landed before
   * (and is overwritten here) or reads a changed value and its own swap fails (`writeRun`): nothing lands after, even if
   * that writer crashes before its post-check.
   */
  private async fenceRun(rid: string): Promise<void> {
    const key = K.run(rid);
    for (let tries = 0; tries < 50; tries++) {
      const cur = await this.kv.get<unknown>(key);
      if (isRunTombstone(cur)) return;
      const r = await this.tryCas(key, cur, RUN_TOMBSTONE);
      if (r === undefined) throw new ConversationDeletionUnsupportedError();
      if (r) return;
    }
    throw new Error("A task record kept changing while the chat was being deleted. Delete it again to finish.");
  }

  /**
   * Prove, before any deletion state is written, that this host's compare-and-swap answers: a host adapter may define
   * `compareExchange` and still refuse the operation (`unsupportedAtomic`), and deletion must fail closed then with
   * nothing written. A swap that answers `false` (a racing probe) proves it as well as `true`.
   */
  private async proveCas(): Promise<void> {
    if (this.casProven) return;
    if (!this.kv.compareExchange) throw new ConversationDeletionUnsupportedError();
    const cur = await this.kv.get<unknown>(K.casProbe);
    const r = await this.tryCas(K.casProbe, cur, { at: this.now() });
    if (r === undefined) throw new ConversationDeletionUnsupportedError();
    this.casProven = true;
  }

  /** Write run `r` by compare-and-swap against what was read; a fenced (deleted) run is never written over. */
  private async writeRun(r: Run, owner: string | undefined): Promise<void> {
    const key = K.run(r.id);
    for (let tries = 0; tries < 50; tries++) {
      const cur = await this.kv.get<unknown>(key);
      if (isRunTombstone(cur)) throw new ConversationDeletedError(owner ?? r.conversationId);
      const ok = await this.tryCas(key, cur, r);
      // No compare-and-swap: deletion is refused on such a host (`beginDeletion`), so no fence can exist to lose.
      if (ok === undefined) { await this.kv.set(key, r); return; }
      if (ok) return;
    }
    throw new Error("The task record changed too often to be saved.");
  }

  /**
   * Append `digest` to its catalog shard: the first page of its shard with room, by compare-and-swap (concurrent
   * appenders retry; none loses another's digest). Full pages never change again.
   */
  private async catalogTombstone(digest: string): Promise<void> {
    for (let page = 0, tries = 0; tries < 10_000; tries++) {
      const key = tombstoneCatalogKey(digest, page);
      const cur = await this.kv.get<unknown>(key);
      const list = Array.isArray(cur) ? cur.filter((d): d is string => typeof d === "string") : [];
      if (list.includes(digest)) return;
      if (list.length >= CATALOG_PAGE_MAX) { page++; continue; }
      const r = await this.tryCas(key, cur, [...list, digest]);
      if (r === undefined) throw new ConversationDeletionUnsupportedError();
      if (r) return;
    }
    throw new Error("The deleted-chat catalog changed too often to be updated.");
  }

  /** Full catalog pages, cached: they never change again. */
  private readonly fullPages = new Map<string, string[]>();

  /** Every catalogued tombstone digest: the legacy single catalog and every page of every shard. Read failures throw. */
  private async catalogDigests(): Promise<Set<string>> {
    const out = new Set<string>();
    const legacy = await this.kv.get<unknown>(K.tombstones);
    if (Array.isArray(legacy)) for (const d of legacy) if (typeof d === "string") out.add(d);
    for (let s = 0; s < CATALOG_SHARDS; s++) {
      const shard = s.toString(16);
      for (let page = 0; ; page++) {
        const key = K.tombstoneShard(shard, page);
        let list = this.fullPages.get(key);
        if (!list) {
          const v = await this.kv.get<unknown>(key);
          if (!Array.isArray(v)) break;
          list = v.filter((d): d is string => typeof d === "string");
          if (list.length >= CATALOG_PAGE_MAX) this.fullPages.set(key, list);
        }
        for (const d of list) out.add(d);
        if (list.length < CATALOG_PAGE_MAX) break;
      }
    }
    return out;
  }

  /** Delete `key`; throws on a host that cannot delete (a deletion is never reported done with data left). */
  private async deleteKey(key: string): Promise<void> {
    if (!this.kv.delete) throw new Error("Storage cannot delete chat data; the chat was not fully deleted.");
    await this.kv.delete(key);
  }

  /**
   * `runs` closed over the sub-runs they started (each read before anything is removed), every one found recorded in the
   * manifest first (`recordManifest`) while the deletion is pending, so removing a parent never loses its children's ids.
   */
  private async closeManifest(id: string, runs: Set<string>, pending: boolean): Promise<Set<string>> {
    const seen = new Set<string>();
    for (;;) {
      const found: string[] = [];
      for (const rid of runs) {
        if (seen.has(rid)) continue;
        seen.add(rid);
        for (const st of (await this.getRun(rid))?.steps ?? []) if (st.subRunId && !runs.has(st.subRunId)) found.push(st.subRunId);
      }
      if (!found.length) return runs;
      if (pending) await this.recordManifest(id, found);
      for (const f of found) runs.add(f);
    }
  }

  /**
   * Begin (or resume) chat `id`'s deletion before anything of it is removed: its tombstone, holding the durable manifest of
   * every run to remove (sub-runs included) and its list summary, then the chat in the deletions under way (`K.deleting`),
   * so whichever step a deleter crashes at, or races another deleter at, the run ids and the route back survive. Returns
   * the runs to remove (for a deletion already done, the ones storage still names: stragglers of racing saves).
   */
  private async beginDeletion(id: string, c: Conversation | undefined): Promise<Set<string>> {
    // Fail closed before anything is written: without compare-and-swap the manifest, registry and catalog updates can
    // lose ids to a concurrent writer, and run records cannot be fenced (`RUN_TOMBSTONE`), so safety cannot be proven.
    await this.proveCas();
    const scanned = await this.scanRuns(id, c);
    let t = await this.recordManifest(id, scanned, { ...(c ? { summary: convSummary(c) } : {}) });
    if (t.pending === true) {
      // Read again now that the tombstone is there: a run registered before it was written is named here, and one
      // registered after it reads the tombstone before writing anything (`saveRun`). Nothing escapes both.
      const late = [...(await this.scanRuns(id, undefined))].filter((rid) => !scanned.has(rid) && !t.runs?.includes(rid));
      if (late.length) t = await this.recordManifest(id, late);
    }
    await this.catalogTombstone(tombstoneDigest(id));
    const pending = t.pending === true;
    const runs = await this.closeManifest(id, new Set(pending ? t.runs ?? [] : scanned), pending);
    if (pending) await this.updateIndex<{ id: string; at: number }>(K.deleting, (list) => (list.some((x) => x.id === id) ? list : [...list, { id, at: this.now() }]));
    return runs;
  }

  /** The runs `runs` go (traces, stop and pause flags), and only then the run index entries of them and of chat `id`. */
  private async removeRuns(id: string, runs: Set<string>): Promise<void> {
    // Newest found first: sub-runs before the runs that started them, so even a reader without the manifest (an older
    // version) can still find what is left from a parent.
    for (const rid of [...runs].reverse()) {
      await this.fenceRun(rid);
      await this.deleteKey(K.stop(rid));
      await this.deleteKey(K.ctl(rid));
    }
    if ((await this.rawRuns()).some((r) => r.conversationId === id || runs.has(r.id))) {
      await this.updateIndex<RunSummary>(K.runIndex, (list) => list.filter((r) => r.conversationId !== id && !runs.has(r.id)));
    }
  }

  private async removeQueued(id: string): Promise<void> {
    await this.serial(K.queued, async () => {
      const q = await this.kv.get<{ conversationId?: string }[]>(K.queued);
      if (Array.isArray(q) && q.some((x) => x.conversationId === id)) await this.kv.set(K.queued, q.filter((x) => x.conversationId !== id));
    });
  }

  /**
   * The deleter's very last step, the only one that ends `pending`: every run of the manifest (including ones a late save
   * appended, `refuseRunOfDeleted`) is confirmed gone, with its run index entry, and the tombstone is swapped to `{at}`
   * against exactly the value those checks read (an append meanwhile fails the swap, and it looks again). Then the chat
   * leaves the list (again: a repair may have put its route back meanwhile) and the deletions under way.
   */
  private async completeDeletion(id: string): Promise<void> {
    const key = tombstoneKey(id);
    let done = false;
    let purges = 0;
    for (let tries = 0; tries < 50 && !done; tries++) {
      const cur = await this.kv.get<unknown>(key);
      const t = asTombstone(cur);
      if (!t || t.pending !== true) { done = true; break; }
      const runs = new Set(t.runs ?? []);
      const left: string[] = [];
      for (const rid of runs) {
        // A run is gone once its record is the permanent run tombstone (a missing record is not proof: a save in flight
        // could still land it untracked) and its flags are gone.
        if (!isRunTombstone(await this.kv.get<unknown>(K.run(rid)))) { left.push(rid); continue; }
        for (const k of [K.stop(rid), K.ctl(rid)]) if ((await this.kv.get<unknown>(k)) !== undefined) { left.push(rid); break; }
      }
      const index = await this.rawRuns();
      const registry = await this.registeredRuns(id);
      // Runs indexed or registered for the chat that the manifest does not have yet (saved after it was written): recorded
      // first.
      const strays = [...index.filter((r) => r.conversationId === id).map((r) => r.id), ...registry].filter((rid) => !runs.has(rid));
      if (strays.length) { await this.recordManifest(id, strays); continue; }
      if (left.length || index.some((r) => runs.has(r.id))) {
        if (++purges > 5) throw new Error("Some of the chat's task records could not be removed. Delete it again to finish.");
        await this.removeRuns(id, await this.closeManifest(id, runs, true));
        continue;
      }
      // Every run is gone: the registry goes, and then everything else kept for the chat is confirmed gone too, read back
      // (a host without compare-and-swap, or an older version writing meanwhile, may have left or put back some of it).
      if ((await this.kv.get<unknown>(runRegistryKey(id))) !== undefined) { await this.unregisterRuns(id); continue; }
      const leftovers = await this.leftoversOf(id);
      if (leftovers.length) {
        if (++purges > 5) throw new Error("Some of the chat's data could not be removed. Delete it again to finish.");
        await this.dropChatKeys(id);
        await this.settleMarkersOf(id);
        continue;
      }
      const finished: Tombstone = { at: typeof t.at === "number" ? t.at : this.now() };
      const r = await this.tryCas(key, cur, finished);
      if (r === undefined) { await this.kv.set(key, finished); done = true; }
      else done = r;
    }
    if (!done) throw new Error("The chat's runs kept changing while it was being deleted. Delete it again to finish.");
    await this.updateIndex<ConversationSummary>(K.convIndex, (list) => list.filter((x) => x.id !== id));
    await this.forgetDeleting(id);
  }

  /**
   * What is still kept for chat `id` besides its runs: its record (a content-free fence stub is not data), its other keys
   * (a bot's deletion claim stays: older versions honor it), and its repair markers. Read back, never assumed.
   */
  private async leftoversOf(id: string): Promise<string[]> {
    const out: string[] = [];
    if (isRecord(await this.rawRecord(id))) out.push(K.conv(id));
    for (const k of convKeys(id)) {
      if (k === K.conv(id)) continue;
      const v = await this.kv.get<unknown>(k);
      if (v !== undefined && !(k === K.outbox(id) && isDeletionClaim(v))) out.push(k);
    }
    if ((await this.pendingRepairs()).some((m) => m.id === id)) out.push(K.unindexed);
    return out;
  }

  /** Chat `id`'s keys other than its record go; its outbox stays only while it holds a bot's deletion claim. */
  private async dropChatKeys(id: string): Promise<void> {
    for (const k of convKeys(id)) {
      if (k === K.conv(id)) continue;
      if (k === K.outbox(id) && isDeletionClaim(await this.kv.get<unknown>(k))) continue;
      await this.deleteKey(k);
    }
  }

  /** Chat `id` leaves the deletions under way (its deletion is done). */
  private async forgetDeleting(id: string): Promise<void> {
    const list = await this.kv.get<{ id?: unknown }[]>(K.deleting);
    if (Array.isArray(list) && list.some((x) => x?.id === id)) await this.updateIndex<{ id: string }>(K.deleting, (l) => l.filter((x) => x.id !== id));
  }

  /**
   * Run `r` of chat `owner` (its root chat for a sub-agent run), when that chat's deletion began: while it is pending the
   * run joins the manifest (always touching it, so a completion racing this save looks again and removes it); once it is
   * done the run came too late for the manifest and goes now, with its index and registry entries. Either way the save
   * fails (`ConversationDeletedError`): a run never goes on for a deleted chat. Fails closed: a tombstone that cannot be
   * read, or a manifest or removal that fails, fails the save with that error, never as if no deletion were there.
   */
  private async refuseRunOfDeleted(r: Run, owner: string): Promise<void> {
    const t = asTombstone(await this.kv.get<unknown>(tombstoneKey(owner)));
    if (!t) return;
    const after = t.pending === true ? await this.recordManifest(owner, [r.id], { touch: true }) : t;
    if (after.pending !== true) {
      await this.removeRuns(owner, new Set([r.id]));
      await this.unregisterRuns(owner, new Set([r.id]));
    }
    throw new ConversationDeletedError(owner);
  }

  /**
   * Delete a chat and everything kept for it (DC3): the transcript, every run (the traces, with sub-agent runs and their
   * stop and pause flags), the run index entries that carry its usage, its unsent draft, and its queued starts. Other
   * chats are untouched, and so are files the agent made in the person's folders.
   *
   * The tombstone with the run manifest goes first (`beginDeletion`): every save and repair checks it after its own
   * writes, so none of them can bring the chat back however they interleave with this, in any view or instance. Then its
   * queued starts and keys; the run records, and only after them their index entries; `beforeUnlist` (what the caller
   * keeps elsewhere for the chat, such as unsent messages in every view); the record and list entry; and last the
   * completion. A failure or crash at any step leaves the deletion pending and listed, and calling this again finishes it.
   */
  async deleteConversation(id: string, o: { beforeUnlist?: () => Promise<void> } = {}): Promise<void> {
    // Before anything is written: a host that cannot delete would report a chat gone that storage still keeps.
    if (!this.kv.delete) throw new Error("Storage cannot delete chat data; the chat was not deleted.");
    const c = await this.getConversation(id);
    if (c?.bot) return this.deleteBotConversation(id, c, o);
    const runs = await this.beginDeletion(id, c);
    await this.removeQueued(id);
    await this.dropChatKeys(id);
    await this.removeRuns(id, runs);
    await o.beforeUnlist?.();
    await this.settleMarkersOf(id);
    await this.updateIndex<ConversationSummary>(K.convIndex, (list) => list.filter((x) => x.id !== id));
    await this.completeDeletion(id);
  }

  /**
   * The deleter's step for the record: it goes (fence-aware, `deleteRecord`) and every repair marker of the chat is fenced
   * and then taken out (`settleDeleted`), never just removed: a save in flight could otherwise land its record after it
   * untracked. A failure fails the deletion (it stays pending and listed; the markers stay durable, and a retry or the next
   * list read settles them the same way): a marker whose attempt may still land is never left behind a completed deletion.
   */
  private async settleMarkersOf(id: string): Promise<void> {
    await this.deleteRecord(id);
    const markers = (await this.pendingRepairs()).filter((m) => m.id === id);
    await this.settleDeleted(id, markers);
  }

  /** A bot's deletion: as a chat's, except that its outbox (the deletion claim, `withBotDeletion`) stays to the end. */
  private async deleteBotConversation(id: string, c: Conversation, o: { beforeUnlist?: () => Promise<void> }): Promise<void> {
    const runs = await this.beginDeletion(id, c);
    await this.removeQueued(id);
    await this.dropChatKeys(id);
    await this.removeRuns(id, runs);
    await this.finishBotDeletion(id, o);
  }

  /**
   * A bot's deletion past its data (also the retry of one whose record is already gone): the manifest's runs are confirmed
   * gone, `beforeUnlist` runs (unsent messages kept for the bot in every view), and only then do the record and list entry
   * go and the deletion completes. A failure or crash before that leaves the deletion pending and listed: its route back.
   */
  async finishBotDeletion(id: string, o: { beforeUnlist?: () => Promise<void> } = {}): Promise<void> {
    if (!this.kv.delete) throw new Error("Storage cannot delete bot data.");
    await this.removeRuns(id, await this.beginDeletion(id, await this.getConversation(id)));
    await this.dropChatKeys(id);
    await o.beforeUnlist?.();
    await this.settleMarkersOf(id);
    await this.updateIndex<ConversationSummary>(K.convIndex, (list) => list.filter((x) => x.id !== id));
    await this.completeDeletion(id);
  }

  /** Keep a chat's list fields (pin, archive, name, project, seen) in step with its stored object. */
  async updateConversation(id: string, patch: Partial<Pick<Conversation, "pinned" | "archived" | "title" | "titleSet" | "project" | "projectId" | "projectWorkspace" | "memoryOff" | "seenAt" | "botRole" | "botInstructions" | "botMode" | "botModel" | "botTriageModel" | "botScheduleHint" | "botAllowedActions" | "quietChecks">>): Promise<Conversation | undefined> {
    return this.serial(K.conv(id), async () => {
      const c = await this.getConversation(id);
      if (!c) return undefined;
      const next: Conversation = { ...c, ...patch };
      if (patch.pinned === false) delete next.pinned;
      if (patch.archived === false) delete next.archived;
      if (patch.project === "") {
        delete next.project;
        delete next.projectId;
        delete next.projectWorkspace;
      }
      if (patch.memoryOff === false) delete next.memoryOff;
      if ("botModel" in patch && !patch.botModel) delete next.botModel;
      if ("botTriageModel" in patch && !patch.botTriageModel) delete next.botTriageModel;
      if ("botScheduleHint" in patch && !patch.botScheduleHint) delete next.botScheduleHint;
      if ("botAllowedActions" in patch && !patch.botAllowedActions?.length) delete next.botAllowedActions;
      await this.writeConversation(next, { raw: true });
      return next;
    });
  }

  async getDraft(convId: string): Promise<string> {
    const v = await this.kv.get<string>(K.draft(convId));
    return typeof v === "string" ? v : "";
  }
  async setDraft(convId: string, text: string): Promise<void> {
    if (!text.trim()) {
      await this.kv.delete?.(K.draft(convId));
      return;
    }
    await this.kv.set(K.draft(convId), text.slice(0, 20_000));
  }

  /** Chats whose title or messages contain every word of `query` (newest first), with a short excerpt. */
  async searchConversations(query: string, limit = 30): Promise<{ id: string; title: string; excerpt?: string }[]> {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const out: { id: string; title: string; excerpt?: string }[] = [];
    for (const sum of (await this.listConversations()).slice(0, 200)) {
      if (out.length >= limit) break;
      const title = sum.title.toLowerCase();
      if (words.every((w) => title.includes(w))) {
        out.push({ id: sum.id, title: sum.title });
        continue;
      }
      const c = await this.getConversation(sum.id);
      if (!c) continue;
      const texts = c.items.filter((i): i is Extract<typeof i, { kind: "user" }> => i.kind === "user").map((i) => i.text);
      const hit = texts.find((t) => words.every((w) => t.toLowerCase().includes(w)));
      if (hit) {
        const at = hit.toLowerCase().indexOf(words[0]);
        out.push({ id: sum.id, title: sum.title, excerpt: (at > 30 ? "…" : "") + hit.slice(Math.max(0, at - 30), at + 90).replace(/\s+/g, " ").trim() });
      }
    }
    return out;
  }

  private async rawRuns(): Promise<RunSummary[]> {
    const v = await this.kv.get<RunSummary[]>(K.runIndex);
    return Array.isArray(v) ? v : [];
  }
  async listRuns(): Promise<RunSummary[]> {
    const v = await this.rawRuns();
    const deleted = new Map<string, boolean>();
    for (const run of v) {
      if (!deleted.has(run.conversationId)) deleted.set(run.conversationId, await this.isDeleted(run.conversationId));
    }
    return v.filter((run) => !deleted.get(run.conversationId));
  }
  async getRun(id: string): Promise<Run | undefined> {
    const v = await this.kv.get<unknown>(K.run(id));
    return v === undefined || v === null || isRunTombstone(v) ? undefined : (v as Run);
  }
  /**
   * Save run `r`. Every run (indexed or not) is first named in its chat's registry (its root chat, for a sub-agent run),
   * and only then is the chat's tombstone read: a run of a deleted chat is never written, and a deletion that began
   * before the registration landed re-reads the registry after its tombstone (`beginDeletion`), so whatever this save
   * writes next, even if it crashes right after, is in that deletion's manifest and goes with it.
   *
   * The record is written by compare-and-swap (`writeRun`): once a deletion fenced it (`RUN_TOMBSTONE`) nothing lands.
   * The run index entry is admitted the same way (`admitIndexEntry`): it is written and the record is read after it, and
   * the deleter fences the record before it clears the index, so an entry that lands after that clearing sees the fence
   * and is taken out again. After the writes the tombstone is read again: a deletion that began meanwhile gets the run
   * (manifest, or removal once done) and the save fails. Every failure of these steps fails the save.
   */
  async saveRun(r: Run, index = true): Promise<void> {
    const owner = runOwner(r);
    if (owner) {
      await this.registerRun(owner, r.id);
      await this.refuseRunOfDeleted(r, owner);
    }
    await this.writeRun(r, owner);
    if (index) await this.admitIndexEntry(r, owner);
    if (owner) await this.refuseRunOfDeleted(r, owner);
  }

  /**
   * Write run `r`'s index entry, then read its record: a fenced record means a deletion took the run and may already have
   * cleared the index (it fences first, `removeRuns`), so the entry is taken out again and the save fails. A writer that
   * crashes between the two leaves at most an entry of a deleted top-level chat; the next chat list read deletes that
   * chat again (`writtenBackByOlderVersions`), clearing it.
   */
  private async admitIndexEntry(r: Run, owner: string | undefined): Promise<void> {
    await this.updateIndex<RunSummary>(K.runIndex, (list) => upsert(list, runSummary(r), (x) => x.startedAt));
    if (!isRunTombstone(await this.kv.get<unknown>(K.run(r.id)))) return;
    await this.updateIndex<RunSummary>(K.runIndex, (list) => list.filter((x) => x.id !== r.id));
    throw new ConversationDeletedError(owner ?? r.conversationId);
  }

  async listRecipes(): Promise<Recipe[]> {
    const v = await this.kv.get<Recipe[]>(K.recipes);
    return Array.isArray(v) ? v : [];
  }
  async saveRecipe(r: Recipe): Promise<void> {
    await this.serial(K.recipes, async () => {
      const list = await this.listRecipes();
      await this.kv.set(K.recipes, [r, ...list.filter((x) => x.id !== r.id)].slice(0, 200));
    });
  }
}

/** In-memory KvStore (tests, previews). */
export class MemoryKv implements KvStore {
  data = new Map<string, unknown>();
  async compareExchange(key: string, expected: unknown | undefined, replacement: unknown | undefined): Promise<boolean> {
    if (JSON.stringify(this.data.get(key)) !== JSON.stringify(expected)) return false;
    if (replacement === undefined) this.data.delete(key);
    else this.data.set(key, structuredClone(replacement));
    return true;
  }
  async get<T>(key: string): Promise<T | undefined> {
    const v = this.data.get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }
  async set(key: string, value: unknown): Promise<void> {
    this.data.set(key, structuredClone(value));
  }
  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }
}

export function titleFrom(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (!t) return "New chat";
  const first = t.split(/(?<=[.?!])\s/)[0] ?? t;
  const s = first.length <= 60 ? first : first.slice(0, 57).replace(/\s+\S*$/, "") + "…";
  return s.replace(/[.]$/, "");
}
