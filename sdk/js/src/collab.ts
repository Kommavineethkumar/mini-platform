// `mini.collab`: collaborative rooms (docs/design/collaborative-sdk-and-accessibility.md).
//
//   const room = await mini.collab.room<Card>("board");
//   room.subscribe("change", () => render(room.view()));
//   if (!room.readOnly) await room.update("card_7", { title: "Ship it" });
//   await room.personal.arrange({ order: ["card_7", "card_2"] });   // my own view; works for read-only roles
//
// A room is a keyed map of entries plus an arrangement map, merged last-writer-wins per key on a sequence number.
// The shell resolves the scope: a personal room lives in `mini.kv` and never leaves the device; a team room goes
// through the host to the portal, with a local cache and an offline queue. Guard order in every shared write:
// closed → permission → validate → size → I/O, so a read-only client never serializes or sends anything.
import type {
  CollabCapabilities, CollabCursor, CollabDoc, CollabDocArrangement, CollabDocEntry, CollabEntry, CollabOrigin, CollabPeer,
  CollabRole, CollabRoomPolicy, CollabScope, MiniEvent, WireLocal, WireOp, WirePresence,
} from "@mini/types";
import { COLLAB_LIMITS, COLLAB_ROLES, COLLAB_ROOM_NAME, collabScopeKey, narrowCapabilities, personalCollabScope } from "@mini/types";
import { isUnknownOp, type CapCaller, type Kv } from "./caps";
import { collabOutbox, hasUnsettledCollabWrites, readKvPrefix, type Draft } from "./collabOutbox";
import { createCollabScopeState } from "./collabScope";
import { CollabClosedError, CollabConflictError, CollabError, CollabPermissionError, MiniApiError } from "./errors";
import { isRetryable } from "./messages";
import { ownWords } from "./ownWords";
import { isRecord, sameData, type Envelope, type InitInfo } from "./protocol";

// ------------------------------------------------------------------ public types

export interface CollabRoomOptions<_T = unknown> {
  /** Follow the visible mode by default, force a private room, or request an independently verified team room. */
  scope?: "auto" | "personal" | "team";
  /** Reject a remote or local value; return a reason string to refuse. */
  validate?: (id: string, value: unknown) => string | null;
  policy?: CollabRoomPolicy;
  /** Presence heartbeat. Default 20 s; 0 disables presence. */
  presenceMs?: number;
  /** Announce confirmation of optimistic exact sets, even when only the sequence and pending status changed. */
  notifySetConfirmation?: boolean;
  /** Max serialized entry size. Default 32 KB (hard cap 64 KB). */
  maxEntryBytes?: number;
  /** Verify an exact existing team room without presence, shared writes, or automatic recovery. */
  previewExisting?: { expected: CollabScope; accept: (snapshot: Record<string, unknown>) => boolean };
  /**
   * A personal room whose app also writes entries from its worker (an action of the agent): which ids those are. The room then hears
   * of them as it does of another window's. Left out, what a worker stored shows when the room is opened again.
   */
  workerWrites?: (id: string) => boolean;
  /** Transport seam (tests, custom backends). Default: `personalDriver` in personal scope, `teamDriver` otherwise. */
  driver?: CollabDriver | ((ctx: CollabDriverContext) => CollabDriver);
}

export type CollabOp<T, A> =
  | { op: "set"; id: string; value: T; ifSeq?: number; base?: T }
  /** `seen`: as `remove` has it, only while the entry is as this person last saw it. */
  | { op: "del"; id: string; ifSeq?: number; seen?: true }
  | { op: "arr"; key: string; value: A | null };

export type CollabResult<V> = { ok: true; value: V } | { ok: false; error: CollabError };
export type CollabStatus = "loading" | "live" | "offline" | "access-removed" | "closed";
export type CollabChangeOrigin = "local" | "remote" | "window";

export interface CollabEvents<T, A> {
  /** A replacement room can reuse entry IDs and revisions. Discard history and in-progress gestures. */
  replaced: undefined;
  change: { entries: CollabEntry<T>[]; removed: string[]; origin: CollabChangeOrigin; by?: CollabPeer };
  arrange: { patch: Record<string, A | null>; origin: CollabChangeOrigin; by?: CollabPeer };
  presence: { peers: CollabPeer[]; joined: CollabPeer[]; left: CollabPeer[] };
  access: { capabilities: CollabCapabilities; role: CollabRole; readOnly: boolean };
  status: { status: CollabStatus };
  conflict: { id: string; mine: T; theirs: CollabEntry<T> };
  /**
   * Writes to a deleted or replaced room, re-sends refused after a portal restore (someone changed the row since, access was taken away,
   * the change is too large), and writes made on top of my own earlier write of the entry that the portal then refused
   * (they were never sent: they were built on it). They are kept on this device, never re-sent on their own, until the app or the person sends
   * them again as ordinary writes or calls `discardUnsent`. `writes` is the whole kept list; `message` can be shown as it is.
   */
  /** `stored` is false when the copy on this device could not be written: the writes are then lost if the app closes. */
  unsent: { writes: CollabUnsentWrite[]; message: string; stored: boolean };
  /** A change to an entry was put with those that wait for the portal (`waiting()`), or none is left of them. */
  waiting: { count: number };
  /**
   * Changes made while offline that the portal has now refused: someone changed the entry since, or access was taken away. The
   * promise of such a write resolved long ago (`pending: true`), so nobody else says it. Not for a write whose promise is still
   * awaited (that one rejects), nor for one in `unsent`. They are not kept: `value` is the only copy of what was written, so give
   * the words back where there are any. `message` can be shown as it is, and holds the words of a single short one; put a button beside
   * it that copies `words`. What was refused
   * before anyone listened comes with the first `subscribe("refused")`. An app that listens to neither this nor `conflict` has
   * Mini show `message` for it, with a button that copies the words.
   */
  refused: { writes: CollabRefusedWrite[]; message: string; /** All that this person wrote in them, in full: `message` cuts a long text. Empty when there are no words. */ words: string };
}

const REFUSED_WAIT_MS = 1500;
/** A change made offline that was refused later. `code` is conflict, forbidden, too_large or invalid. */
export interface CollabRefusedWrite extends CollabUnsentWrite {
  /** With too_large: the change is not too long by itself, the room holds as much as it can. */
  full?: true;
  /** What the change was made from, where the app said: with it, only what two people both changed has to be asked. */
  base?: unknown;
}

/** One change that is kept on this device until the portal can be reached. */
export interface CollabWaitingWrite {
  id: string;
  op: "set" | "del";
  /** What the entry is to become (a set). */
  value?: unknown;
  /** What the portal is known to hold: undefined for an entry that is new. */
  was?: unknown;
  /** When it was made (ms). */
  at: number;
}

/** A write kept on this device for review. Codes include room_changed, room_unverified, conflict and forbidden. */
export interface CollabUnsentWrite {
  /** The entry id, or the arrangement key when `op` is "arr". */
  id: string;
  op: "set" | "del" | "arr";
  /** The value I wrote (a set, or an arrangement); absent for a delete. */
  value?: unknown;
  code: string;
  /** When it was refused (ms). */
  at: number;
  /** Written on top of an earlier write of mine that was refused, so it was never sent. Absent when a restored portal refused it. */
  after?: true;
}

export interface CollabRoom<T, A> {
  readonly name: string;
  readonly scope: CollabScope;
  readonly capabilities: CollabCapabilities;
  /** true when !canWrite. Reactive through subscribe("access"). */
  readonly readOnly: boolean;
  readonly status: CollabStatus;
  /** Set on a fork: where it was copied from. */
  readonly origin: CollabOrigin | undefined;
  /** What the portal says it does for this room beyond storing it, once it has answered. Empty with an older portal, or before
   *  the first answer; always empty for a personal room. */
  readonly features?: readonly string[];

  get(id: string): CollabEntry<T> | undefined;
  entries(): CollabEntry<T>[];
  /** Who removed an entry that is gone, and when, while the portal still says so. Undefined for one that is there. */
  removedBy?(id: string): { by: string; at: number } | undefined;
  /** Per-field server sequence numbers. Untouched fields retain their earlier version. */
  versions(id:string):Record<string,number>;
  arrangement(): Record<string, A>;
  /** Shared doc with the personal overlay applied. */
  view(): { entries: CollabEntry<T>[]; arrangement: Record<string, A> };

  /** Shared writes. They reject with `CollabPermissionError` before any I/O when the role does not allow them. */
  update(id: string, value: T, o?: { ifSeq?: number; base?: T }): Promise<CollabEntry<T>>;
  /** Merge independent field and line edits against the value the editor opened. */
  patch(id: string, fields: Partial<T>, base: T): Promise<CollabEntry<T>>;
  /** `seen`: only while the entry is as this person last saw it, also when the change waits for the portal: somebody's change since is a conflict. */
  remove(id: string, o?: { ifSeq?: number; seen?: true }): Promise<void>;
  arrange(patch: Record<string, A | null>): Promise<void>;
  /** Several ops, applied in order, all-or-nothing on permission. Before settling, report each
   *  confirmed op by its original index, even if a later request failed. Offline drafts have no receipt.
   *  `onRefused` hears of each op the portal did not take, and then none of those is thrown. */
  batch(ops: CollabOp<T, A>[], options?: { onApplied?: (index: number, seq: number) => void; onRefused?: (index: number, error: Error) => void }): Promise<void>;
  /** One exact update or delete of an existing team entry. No merge, offline draft, retry or restore replay.
   * Re-check eligibility immediately before dispatch. A lost reply does not prove the write was not applied. */
  writeNow?(op: { op: "set"; id: string; value: T; ifSeq: number } | { op: "del"; id: string; ifSeq: number }, current: () => boolean): Promise<number>;
  /** Non-throwing variants for UI code. */
  tryUpdate(id: string, value: T): Promise<CollabResult<CollabEntry<T>>>;
  tryArrange(patch: Record<string, A | null>): Promise<CollabResult<void>>;

  /** My own layer over the shared doc. Stored on this device, never sent, allowed for every role. */
  readonly personal: {
    set(id: string, value: T): Promise<void>;
    clear(id?: string): Promise<void>;
    arrange(patch: Record<string, A | null>): Promise<void>;
    has(id: string): boolean;
  };
  /** Copy the shared doc into a new personal room. */
  fork(name?: string): Promise<CollabRoom<T, A>>;
  /** On a fork: entries changed since it was copied. */
  diffFromOrigin(): { id: string; value: T }[];
  /** Bring entries (from a fork) into this room: an ordinary guarded write. */
  adopt(entries: { id: string; value: T }[]): Promise<void>;

  /** Unsent writes kept on this device (see the `unsent` event). */
  unsent(): CollabUnsentWrite[];
  /**
   * Let kept unsent writes go: those, or all of them. Nothing is sent. A string is an entry id (a set or delete of that
   * entry); to let an arrangement write go, pass the write itself (from `unsent()`) or `{ op: "arr", id }`: an entry and an
   * arrangement key may share an id.
   */
  discardUnsent(writes?: (string | Pick<CollabUnsentWrite, "op" | "id">)[]): Promise<void>;
  /** The changes to entries that wait on this device for the portal, oldest first. */
  waiting(): CollabWaitingWrite[];
  /** Take a waiting change back, as if it was never made. False when it went out, or is about to: then it is a change like any other. */
  takeBack(id: string): Promise<boolean>;

  presence(): CollabPeer[];
  /** Latest peers with locally expired heartbeats omitted, even while presence timers are paused. Read-only. */
  freshPresence?(): CollabPeer[];
  /** `live` is ephemeral (an in-flight drag): it rides the heartbeat, is never stored, and `null` clears it. */
  setPresence(p: { selection?: string[]; cursor?: CollabCursor | null; editing?: string | null; live?: Record<string, unknown> | null }): void;

  subscribe<K extends keyof CollabEvents<T, A>>(type: K, cb: (e: CollabEvents<T, A>[K]) => void): () => void;
  close(): void;
}

export interface MiniCollab {
  /** Current scope; throws not_ready before mini.ready(). */
  scope(): CollabScope;
  onScope(cb: (s: CollabScope) => void): () => void;
  /** The Shell-verified team identity of this frame, even while personal mode is selected. */
  teamScope?(): CollabScope | undefined;
  room<T = unknown, A = unknown>(name: string, opts?: CollabRoomOptions<T>): Promise<CollabRoom<T, A>>;
  /** Ask the shell to show this app's personal copy, or the team's again. The shell answers with a new scope. */
  setMode(mode: "personal" | "team"): void;
  /**
   * Show Mini's own view of who can see and change what is here. `item`: the name of what is open, for the view's words. `ask`:
   * somebody who can only look starts at the question to a person who can change that; Mini sends nothing until they press Send.
   * For a press only. Nothing comes back, so an app never learns who is on the list or whether anybody asked.
   */
  who?(opts?: { item?: string; ask?: boolean }): void;
  /**
   * Open Mini's own "Going away" with what this person already told the app: the first and last day away ("2026-12-28"), who covers
   * and a few words. Mini says nothing to anybody until they press its button. For a press only, and only for days that have begun:
   * what a person says of themselves counts at once. Nothing comes back.
   */
  away?(days: { from: string; to: string; words?: string; cover?: { id: string; name: string } }): void;
  /**
   * For changes to team work that this app keeps by itself, outside a room (Board's tasks): how many of them, in what it calls
   * `name`, still wait to be sent. Mini counts them with the rooms' own, in the pill and when the app closes. Say 0 once they are sent.
   */
  keeps?(name: string, waiting: number): void;
}

/** What a room needs from its surroundings. `mini.collab` supplies it; tests pass fakes. */
export interface CollabHost {
  kv: Kv;
  scope(): CollabScope;
  onScope(cb: (s: CollabScope) => void): () => void;
  /** `context.workspace`, passed as `expectedWorkspace` to every kv call. Default: `scope.workspaceId`. */
  workspace?(): string;
  appId?(): string;
  /** Host API call (team rooms only). */
  request?<R = unknown>(method: string, path: string, body?: unknown): Promise<R>;
  /** Fire-and-forget bridge message to the shell (`collab.local`, `collab.status`). */
  post?(type: string, payload: Record<string, unknown>): void;
  /** The shell's `collab.local` relay: changes from this app's other windows. */
  onLocal?(cb: (m: { room: string; scopeKey: string; payload: unknown }) => void): () => void;
  /** Host events (`portal.collab.ops`, `portal.collab.presence`, `portal.resync`). May throw when the socket is not ready. */
  hostEvent?(type: string, cb: (e: MiniEvent) => void): () => void;
  onVisibility?(cb: (visible: boolean) => void): () => void;
  /** The shell's "save now" (`lifecycle` "discarding"): this page most likely goes about 300 ms later. */
  onLeaving?(cb: () => void): () => void;
}

// ------------------------------------------------------------------ drivers

export interface CollabDriverContext {
  room: string; scope: CollabScope; session: string; workspace: string; appId?: string;
  /** Brings a write that is about to wait up to date with this room's own earlier write of the entry, which may have arrived since it was handed over. */
  renew?(op: WireOp): void;
}
export interface CollabSendResult {
  head: number;
  /** Opaque room identity at apply time. A room deletion changes it. */
  roomGeneration?: string;
  /** `at` is the portal's clock when it applied the op (absent from older portals). */
  applied: { i: number; seq: number; value?: unknown; at?: number }[];
  rejected: { i: number; code: string; current?: unknown; message?: string; retained?: WireOp; /** With too_large: the room is full. */ full?: true }[];
  /** The ops were not sent: they wait in the offline queue and come back in a `flushed` event. */
  queued?: true;
}

/**
 * How many of its own acknowledged writes a team room keeps, and for how long, so it can re-send what a portal
 * restored from a backup no longer holds (docs/PORTAL_API.md, "Restore and resend"). Personal rooms keep nothing:
 * they never reach the portal.
 */
export const RESEND_WINDOW = { maxWrites: 200, maxAgeMs: 7 * 86_400_000 } as const;
/**
 * One acknowledged write: the op as the portal applied it (a merged value included), the portal's `at` for it (compared
 * only with the portal's own `at`s), and `kept`, this host's clock when it was acknowledged (the window's age).
 */
export interface SentWrite { op: WireOp; at: number; kept: number; roomGeneration?: string }
const validSent = (s: unknown): s is SentWrite => isRecord(s) && num(s.at) && num(s.kept) && validOp(s.op);

/** The kept writes after `add` was acknowledged: the latest per key, none older than the window, at most its count. */
export function retainSent(list: SentWrite[], add: SentWrite[], now: number, window: { maxWrites: number; maxAgeMs: number } = RESEND_WINDOW): SentWrite[] {
  const byKey = new Map<string, SentWrite>();
  for (const s of [...list, ...add]) { const k = opKey(s.op); byKey.delete(k); byKey.set(k, s); }
  return [...byKey.values()].filter((s) => s.kept >= now - window.maxAgeMs).slice(-window.maxWrites);
}

/**
 * The kept writes a restored portal no longer holds, as ops to send again with their own ids. A row whose `at` is the
 * write's or later holds it (or something written over it since, which wins as it would have). Replay checks the exact
 * revision of the restored entry or arrangement. A tombstone has a revision too, so a fresh deletion after this read
 * cannot be mistaken for the absence of a row in the backup.
 */
export function missingWrites(sent: SentWrite[], doc: Record<string, unknown>): WireOp[] {
  const rows = (m: unknown): Record<string, unknown> => (isRecord(m) ? m : {});
  const entries = rows(doc.entries), arrangement = rows(doc.arrangement);
  const out: WireOp[] = [];
  for (const { op, at, roomGeneration } of sent) {
    if (roomGeneration && typeof doc.roomGeneration === "string" && roomGeneration !== doc.roomGeneration) continue;
    const raw = op.op === "arr" ? arrangement[op.key] : entries[op.id];
    const cur = isRecord(raw) && num(raw.seq) ? raw : null;
    // No `at` (an older portal): cannot tell whose the row is, so leave it alone.
    if (cur && (!num(cur.at) || cur.at >= at)) continue;
    const ifSeq = cur ? (cur.seq as number) : 0;
    if (op.op === "arr") { out.push({ op: "arr", key: op.key, value: op.value, ifSeq }); continue; }
    if (op.op === "del") { if (cur && cur.tomb !== true) out.push({ op: "del", id: op.id, ifSeq }); continue; }
    out.push({ op: "set", id: op.id, value: op.value, ifSeq });
  }
  return out;
}
export interface CollabLoadResult {
  doc?: CollabDoc<unknown, unknown>; ops?: WireOp[]; head: number;
  /** Sequence numbers from the previous snapshot are no longer comparable. */
  generationChanged?: true;
  /** Ops still waiting in the offline queue: the room shows them as pending. */
  queued?: WireOp[];
  /** The doc came from the local cache. */
  offline?: boolean;
  /** A room deletion invalidated even rows with matching sequence numbers. */
  reset?: boolean;
  accessRemoved?: true;
  origin?: CollabOrigin;
}
export type CollabDriverEvent =
  | (WireLocal & { origin?: "remote" | "window" })
  | { k: "status"; status: "live" | "offline" | "access-removed" }
  | { k: "resync" }
  | { k: "flushed"; ops: WireOp[]; result: CollabSendResult; /** A re-send after a portal restore: what it refused is kept as unsent. */ resend?: true;
      /** The driver keeps the unfinished mark until the room has stored every refused write. */
      waitForStorage?: (saved: Promise<boolean>) => void };

export interface CollabDriver {
  readonly roomGeneration?: string;
  readonly features?: readonly string[];
  load(since?: number): Promise<CollabLoadResult>;
  /** Capture the room generation before these changes join the asynchronous send chain. */
  pinGeneration?(ops: WireOp[]): void;
  send(ops: WireOp[]): Promise<CollabSendResult>;
  /** Only drivers guaranteeing one online attempt, with no fallback queue or resend, may implement this. */
  sendNow?(op: WireOp, current: () => boolean): Promise<CollabSendResult>;
  /** Resolves once the room was told of everything the portal took before the last answered write, or when that takes too long. */
  caughtUp?(): Promise<void>;
  presence?(p: WirePresence): void;
  listen(cb: (m: CollabDriverEvent) => void): () => void;
  close(): void;
  setOrigin?(o: CollabOrigin): Promise<void>;
  /** Try the network again now (flush the queue, then reload). */
  reconnect?(): Promise<void>;
  /** Take a change out of the offline queue. False when it is not there any more, or on its way. */
  takeBack?(op: WireOp): Promise<boolean>;
  setReadable?(readable: boolean): void;
  setVisible?(visible: boolean): void;
}

const emptyDoc = (room: string): CollabDoc<unknown, unknown> => ({ v: 1, room, head: 0, entries: {}, arrangement: {} });
const clone = <V>(v: V): V => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const liveSeq = (r: { seq: number } | undefined): number => (r && !("tomb" in r) ? r.seq : 0);
/** The refusal code, on this device only, of a write made on top of my own earlier write that was not stored. */
const NOT_STORED = "not_stored";
/** How long an answered write waits for what others wrote just before it. */
const CAUGHT_UP_MS = 2_000;
/** How long the portal may take to answer once the host's live feed of it stopped, before the room says it is offline. */
const FEED_ANSWER_MS = 5_000;
/** A save with no answer for this long shows the room as offline. The save itself is still waited for. */
const SAVE_ANSWER_MS = 8_000;
/** A save with no answer for this long is also kept on this computer, so that closing the app cannot lose it. */
const SAVE_KEEP_MS = 2_000;
/** Told to save now, a page is about to go: for this long every save still on its way is kept at once. */
const LEAVING_MS = 1_000;
/** How long such a copy waits before another view may send it: the host gives a request up after 30 s. */
const SAVE_KEPT_FOR_MS = 30_000;
/** With more people than this in a room, a newcomer waits for the next beat of each. */
const ANSWER_PEERS = 20;
const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const validId = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 256;

function validOp(o: unknown): o is WireOp {
  if (!isRecord(o)) return false;
  if (o.seq !== undefined && !num(o.seq)) return false;
  if (o.op === "set") return validId(o.id) && o.value !== undefined;
  if (o.op === "del") return validId(o.id);
  return o.op === "arr" && validId(o.key);
}

function validPresence(p: unknown): p is WirePresence {
  return isRecord(p) && validId(p.session) && validId(p.id) && typeof p.name === "string" && (COLLAB_ROLES as readonly string[]).includes(String(p.role));
}

function validLocal(p: unknown): p is WireLocal {
  if (!isRecord(p)) return false;
  if (p.k === "ops") return typeof p.session === "string" && (p.roomGeneration === undefined || typeof p.roomGeneration === "string") && Array.isArray(p.ops) && p.ops.every(validOp);
  if (p.k === "presence") return validPresence(p.peer);
  return p.k === "bye" && typeof p.session === "string";
}

function readVersions(raw:unknown):Record<string,number> {
  return isRecord(raw)?Object.fromEntries(Object.entries(raw).filter((pair):pair is [string,number]=>num(pair[1]))):{};
}
/** A field JSON drops (`undefined`, a function, a symbol) never counts as set. */
const jsonless = (v: unknown) => v === undefined || typeof v === "function" || typeof v === "symbol";
export function nextFieldVersions(previous:unknown,value:unknown,seq:number,server?:unknown) {
  if(isRecord(server))return {fieldVersions:readVersions(server)};
  const next=isRecord(value)?value:{};
  const versions=readVersions(isRecord(previous)?previous.fieldVersions:undefined);
  // No earlier value (a snapshot load, a new entry): every field present is new, so nothing to serialize.
  if(!isRecord(previous)||!isRecord(previous.value)){
    for(const key of Object.keys(next))if(!jsonless(next[key]))versions[key]=seq;
    return {fieldVersions:versions};
  }
  const old=previous.value;
  // The same reference or primitive is unchanged; only a real difference pays for serializing both sides.
  for(const key of new Set([...Object.keys(old),...Object.keys(next)]))if(old[key]!==next[key]&&JSON.stringify(old[key])!==JSON.stringify(next[key]))versions[key]=seq;
  return {fieldVersions:versions};
}

/** Apply a numbered op to a doc. Higher seq wins; on an equal seq the later `at` wins. Returns whether the doc changed. */
function applyOp(doc: CollabDoc<unknown, unknown>, op: WireOp, fallbackBy = ""): boolean {
  const seq = op.seq;
  if (!num(seq)) return false;
  const by = op.by ?? fallbackBy;
  if (op.op === "arr") {
    const cur = doc.arrangement[op.key];
    if (cur && cur.seq >= seq) return false;
    doc.arrangement[op.key] = op.value === null || op.value === undefined ? { tomb: true, seq, by } : { value: op.value, seq, by };
  } else {
    const at = op.at ?? 0;
    const cur = doc.entries[op.id];
    if (cur && (cur.seq > seq || (cur.seq === seq && cur.at >= at))) return false;
    const metadata = op.op === "set" ? nextFieldVersions(cur,op.value,seq, "fieldVersions" in op ? op.fieldVersions : undefined) : {};
    doc.entries[op.id] = op.op === "set" ? { value: op.value, seq, by, at, ...metadata } : { tomb: true, seq, by, at };
  }
  if (seq > doc.head) doc.head = seq;
  return true;
}

/** A doc kept in kv with one key per entry: `<prefix>/meta`, `<prefix>/e/<id>`, `<prefix>/a/<key>`. Every call is workspace-guarded. */
function kvDocStore(kv: Kv, prefix: string, ws: string) {
  let noMany = false;
  return {
    async load(room: string): Promise<{ doc: CollabDoc<unknown, unknown>; meta?: Record<string, unknown> }> {
      // Entries and arrangement are read by prefix, not the whole room prefix, which also holds the outbox and caches.
      const [rawMeta, entries, arrangement] = await Promise.all([
        kv.get(`${prefix}/meta`, ws), readKvPrefix(kv, `${prefix}/e/`, ws), readKvPrefix(kv, `${prefix}/a/`, ws),
      ]);
      const doc = emptyDoc(room);
      const meta = isRecord(rawMeta) ? rawMeta : undefined;
      const skip = prefix.length + 3;
      for (const [k, v] of entries) if (isRecord(v) && num(v.seq)) doc.entries[k.slice(skip)] = v as unknown as CollabDocEntry<unknown>;
      for (const [k, v] of arrangement) if (isRecord(v) && num(v.seq)) doc.arrangement[k.slice(skip)] = v as unknown as CollabDocArrangement<unknown>;
      let head = num(meta?.head) ? (meta?.head as number) : 0;
      for (const r of [...Object.values(doc.entries), ...Object.values(doc.arrangement)]) if (r.seq > head) head = r.seq;
      doc.head = head;
      return { doc, meta };
    },
    put: (ns: "e" | "a", key: string, rec: unknown) => kv.set(`${prefix}/${ns}/${key}`, rec, ws),
    /** Records and where the room is up to in one write, all or none of it. False: this host cannot, and nothing was written. */
    async putMany(recs: { ns: "e" | "a"; key: string; rec: unknown }[], m: Record<string, unknown>): Promise<boolean> {
      if (!kv.setMany || noMany) return false;
      try { await kv.setMany({ ...Object.fromEntries(recs.map((r) => [`${prefix}/${r.ns}/${r.key}`, r.rec])), [`${prefix}/meta`]: m }, ws); return true; }
      catch (e) { if (!isUnknownOp(e)) throw e; noMany = true; return false; }
    },
    /** Rows, in as few writes as the host takes (a slice is stored whole or not at all), then where the room is up to. Throws when any of it was not stored. */
    async putAll(recs: { ns: "e" | "a"; key: string; rec: unknown }[], m?: Record<string, unknown>): Promise<void> {
      if (kv.setMany && !noMany && recs.length > 1) {
        for (let at = 0; at < recs.length;) {
          const slice: Record<string, unknown> = {};
          for (let size = 0, n = 0; at < recs.length && n < 250 && size < 256_000; n++, at++) {
            const r = recs[at]!;
            slice[`${prefix}/${r.ns}/${r.key}`] = r.rec;
            size += JSON.stringify(r.rec)?.length ?? 0;
          }
          try { await kv.setMany(slice, ws); }
          catch (e) { if (!isUnknownOp(e)) throw e; noMany = true; return this.putAll(recs, m); }
        }
      } else await Promise.all(recs.map((r) => this.put(r.ns, r.key, r.rec)));
      if (m) await this.setMeta(m);
    },
    drop: (ns: "e" | "a", key: string) => kv.delete(`${prefix}/${ns}/${key}`, ws),
    setMeta: (m: Record<string, unknown>) => kv.set(`${prefix}/meta`, m, ws),
  };
}

type RelayHost = Pick<CollabHost, "kv" | "post" | "onLocal" | "hostEvent">;
/** How long after a worker's write the room reads it: an action writes its entries one after another. */
const WORKER_WRITE_MS = 150;

/**
 * Personal rooms: kv only, `collab/v1/p/<room>/…`, guarded by the workspace. No network. Changes reach this app's other
 * windows through the shell's `collab.local` relay under the personal key `p:<workspace>`, never a team key.
 */
export function personalDriver(host: RelayHost, ctx: CollabDriverContext, workerWrites?: (id: string) => boolean): CollabDriver {
  const prefix = `collab/v1/p/${ctx.room}`, store = kvDocStore(host.kv, prefix, ctx.workspace);
  const relayKey = collabScopeKey("personal", { workspaceId: ctx.scope.workspaceId });
  const by = ctx.scope.self?.id ?? "me";
  const listeners = new Set<(m: CollabDriverEvent) => void>();
  let doc: CollabDoc<unknown, unknown> | null = null;
  let origin: CollabOrigin | undefined;
  let closed = false;

  const ensure = async () => {
    if (doc) return doc;
    const r = await store.load(ctx.room);
    const cutoff = Date.now() - COLLAB_LIMITS.tombstoneMs;
    for (const [id, e] of Object.entries(r.doc.entries)) {
      if ("tomb" in e && e.at < cutoff) { delete r.doc.entries[id]; void store.drop("e", id).catch(() => {}); }
    }
    origin = isRecord(r.meta?.origin) ? (r.meta?.origin as unknown as CollabOrigin) : undefined;
    doc = r.doc;
    return doc;
  };
  const meta = (d: Pick<CollabDoc<unknown, unknown>, "head">) => ({ v: 1, head: d.head, ...(origin ? { origin } : {}) });
  const relay = (payload: WireLocal) => host.post?.("collab.local", { room: ctx.room, scopeKey: relayKey, payload });

  const off = host.onLocal?.((m) => {
    if (closed || m.room !== ctx.room || m.scopeKey !== relayKey || !validLocal(m.payload)) return;
    const p = m.payload;
    if (p.k === "ops") {
      if (p.session === ctx.session) return;
      if (doc) for (const op of p.ops) applyOp(doc, op);
      listeners.forEach((cb) => { cb({ ...p, origin: "window" }); });
    } else listeners.forEach((cb) => { cb(p); });
  });

  // What the app's worker stored, once it is stored: its own saves come by here too, and are what the doc already has.
  const written = new Set<string>();
  let soon: ReturnType<typeof setTimeout> | undefined;
  const readWritten = async () => {
    soon = undefined;
    const ids = [...written];
    written.clear();
    const recs = await Promise.all(ids.map(async (id) => [id, await host.kv.get(`${prefix}/e/${id}`, ctx.workspace)] as const));
    if (closed || !doc) return;
    const d = doc, ops: WireOp[] = [];
    for (const [id, r] of recs) {
      if (!isRecord(r) || !num(r.seq) || r.seq <= (d.entries[id]?.seq ?? 0)) continue;
      const from = { id, seq: r.seq, by: typeof r.by === "string" ? r.by : by, at: num(r.at) ? r.at : 0 };
      const op: WireOp = "value" in r ? { op: "set", value: r.value, ...from } : { op: "del", ...from };
      if (applyOp(d, op)) ops.push(op);
    }
    if (ops.length) listeners.forEach((cb) => { cb({ k: "ops", head: d.head, session: "", ops, origin: "window" }); });
  };
  let offStored: (() => void) | undefined;
  if (workerWrites) try {
    offStored = host.hostEvent?.("storage.changed", (e) => {
      const { key, workspace } = e as { key?: unknown; workspace?: unknown }, at = `${prefix}/e/`;
      if (closed || typeof key !== "string" || !key.startsWith(at) || (workspace !== undefined && workspace !== ctx.workspace) || !workerWrites(key.slice(at.length))) return;
      written.add(key.slice(at.length));
      soon ??= setTimeout(() => { readWritten().catch(() => { /* read again when the room opens */ }); }, WORKER_WRITE_MS);
    });
  } catch { /* no event socket yet: what the worker stores shows when the room opens again */ }

  return {
    async load() { doc = null; const d = await ensure(); return { doc: clone(d), head: d.head, ...(origin ? { origin } : {}) }; },
    async send(ops) {
      const d = await ensure();
      const res: CollabSendResult = { head: d.head, applied: [], rejected: [] };
      const done: WireOp[] = [];
      // Changes of different entries go to storage together, in one write with where the room is up to.
      let waiting: { i: number; op: WireOp; seq: number; ns: "e" | "a"; key: string; rec: unknown }[] = [];
      const write = async () => {
        const now = waiting, last = now.at(-1);
        waiting = [];
        if (!last) return;
        const together = await store.putMany(now, meta({ head: last.seq }));
        for (const w of now) {
          // Storage first: a guarded failure (the workspace changed under us) must not leave the write half-applied in memory.
          if (!together) await store.put(w.ns, w.key, w.rec);
          applyOp(d, w.op);
          res.applied.push({ i: w.i, seq: w.seq });
          done.push(w.op);
        }
        if (!together) await store.setMeta(meta(d));
      };
      for (let i = 0; i < ops.length; i++) {
        const op = ops[i];
        if (!op) continue;
        const ns = op.op === "arr" ? "a" : "e", key = op.op === "arr" ? op.key : op.id;
        // A second write of the same entry reads what the first one left.
        if (waiting.some((w) => w.ns === ns && w.key === key)) await write();
        if (op.op !== "arr" && op.ifSeq !== undefined && op.ifSeq !== liveSeq(d.entries[op.id])) {
          const cur = d.entries[op.id];
          res.rejected.push({ i, code: "conflict", ...(cur ? { current: clone(cur) } : {}) });
          continue;
        }
        const seq = d.head + waiting.length + 1;
        const numbered: WireOp = op.op === "arr" ? { op: "arr", key: op.key, value: op.value, seq, by: op.by ?? by }
          : op.op === "set" ? { op: "set", id: op.id, value: op.value, seq, by: op.by ?? by, at: op.at ?? Date.now() }
          : { op: "del", id: op.id, seq, by: op.by ?? by, at: op.at ?? Date.now() };
        const scratch = emptyDoc(ctx.room);
        applyOp(scratch, numbered);
        waiting.push({ i, op: numbered, seq, ns, key, rec: numbered.op === "arr" ? scratch.arrangement[numbered.key] : scratch.entries[numbered.id] });
      }
      await write();
      res.head = d.head;
      if (done.length) relay({ k: "ops", head: d.head, session: ctx.session, ops: done });
      return res;
    },
    listen(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    async setOrigin(o) { const d = await ensure(); origin = o; await store.setMeta(meta(d)); },
    close() { closed = true; off?.(); offStored?.(); clearTimeout(soon); listeners.clear(); },
  };
}

const OFFLINE_STATUS = new Set([404, 502, 503, 504]);
const isAccessRemoved = (e: unknown): boolean => e instanceof MiniApiError && e.status === 404 && isRecord(e.detail) && e.detail.code === "access_removed";
/** The portal cannot be reached, or its collab routes are not there yet: work from the cache and queue. */
const isOffline = (e: unknown): boolean => !(e instanceof MiniApiError) || e.code === "network_error" || e.code === "timeout" || e.code === "not_ready" || (OFFLINE_STATUS.has(e.status) && !isAccessRemoved(e));
/**
 * Asked after `isOffline`: the portal cannot take the ops now (signed out, a timeout, its rate limit, a server error), so
 * they wait and go again. Only a refusal of the ops themselves (400, 403, 409, 413, 422, ...) drops them.
 */
const isTransient = (e: unknown): boolean => isRetryable(e) || (e instanceof MiniApiError && e.status >= 500);
/** How long to wait before sending again after a transient refusal: what the answer asked for, else 0.5 s doubling, at most 60 s. */
const retryDelayMs = (e: unknown, attempt: number): number => {
  const asked = e instanceof MiniApiError ? e.retryAfterMs : undefined;
  return Math.min(60_000, Math.max(250, asked ?? 500 * 2 ** attempt));
};
/**
 * JSON without halves of characters. An app that cuts a text at its limit can leave half an emoji at the end, and a host or a portal
 * refuses a whole request that holds one, with every other change in it. (`JSON.stringify` writes such a half as an escape, and
 * nothing else; a backslash that somebody typed is two.)
 */
const wholeChars = (json: string): string => (json.includes("\\ud") ? json.replace(/(\\\\)|\\ud[89a-f][0-9a-f]{2}/g, (_half, typed: string | undefined) => typed ?? "") : json);
/** The portal takes no more into this room (its `room is full` answer), as against one change that is too large by itself. */
const isFull = (e: unknown): boolean => e instanceof MiniApiError && e.status === 413 && isRecord(e.detail) && num(e.detail.maxEntries);
const FULL_WORDS = "There is no room left here for more. Something has to be removed first.";
// Team workspace ids arrive both bare and qualified (`<account>/<ws>` from the host, `<org>:<ws>` elsewhere).
const bareId = (x: unknown): string => { const s = String(x ?? ""); return s.slice(Math.max(s.lastIndexOf(":"), s.lastIndexOf("/")) + 1); };
const sameId = (a: unknown, b: unknown): boolean => a !== undefined && b !== undefined && (a === b || bareId(a) === bareId(b));
const opKey = (op: WireOp): string => (op.op === "arr" ? `a:${op.key}` : `e:${op.id}`);
const queuedMerge = new WeakSet<WireOp>();

export type TeamRoomRecoveryState = "clear" | "pending-writes" | "restore-check" | "unverified";
const teamRoomPrefix = (scope: CollabScope, room: string) => `collab/v1/t/${scope.key}/${room}`;
const teamRoomPath = (scope: CollabScope, room: string) => {
  const id = scope.kind === "project" ? scope.projectId ?? "" : scope.workspaceId;
  return `/api/v1/collab/${encodeURIComponent(scope.kind)}/${encodeURIComponent(id)}/${encodeURIComponent(room)}`;
};

function isSameTeamWriter(host: CollabHost, expected: CollabScope, workspace: string, current: CollabScope): boolean {
  return current.kind === expected.kind && current.key === expected.key && current.self?.id === expected.self?.id &&
    current.capabilities.canRead && current.capabilities.canWrite && (host.workspace?.() ?? current.workspaceId) === workspace;
}


/**
 * Inspect local recovery state against an already verified, fresh room snapshot. This does not open a room, change
 * the outbox, or reconcile a restore. "clear" is advisory, not permission to publish or a fence against other windows.
 */
export async function inspectTeamRoomRecovery(
  host: CollabHost, room: string, expected: CollabScope, snapshotEpoch: unknown,
): Promise<TeamRoomRecoveryState> {
  if (!COLLAB_ROOM_NAME.test(room) || typeof snapshotEpoch !== "number" || !Number.isSafeInteger(snapshotEpoch) ||
      snapshotEpoch < 0 || expected.kind === "personal" || !expected.self?.id) return "unverified";
  let off: (() => void) | undefined;
  try {
    const workspace = host.workspace?.() ?? expected.workspaceId;
    const inScope = (s: CollabScope) => isSameTeamWriter(host, expected, workspace, s);
    if (!inScope(host.scope())) return "unverified";
    let unchanged = true;
    off = host.onScope((s) => { if (!inScope(s)) unchanged = false; });
    const prefix = teamRoomPrefix(expected, room);
    const pending = await hasUnsettledCollabWrites(host.kv, prefix, workspace);
    const [epoch, owed] = pending ? [undefined, undefined] : await Promise.all([
      host.kv.get(`${prefix}/epoch`, workspace), host.kv.get(`${prefix}/resend-owed`, workspace),
    ]);
    const sentKey = `${prefix}/sent`;
    const hasSent = !pending && epoch === undefined && owed === undefined && (await host.kv.list(sentKey, workspace)).includes(sentKey);
    if (!unchanged || !inScope(host.scope())) return "unverified";
    if (pending) return "pending-writes";
    if (owed !== undefined || (epoch !== undefined && epoch !== snapshotEpoch) || hasSent) return "restore-check";
    return "clear";
  } catch {
    return "unverified";
  } finally {
    off?.();
  }
}

export type TeamRoomStage = Exclude<TeamRoomRecoveryState, "clear"> | "ready" | "not-current";

/**
 * Stage a fresh, existing team room for a caller-specific check without constructing a live room or replaying history.
 * The snapshot and local inspection are not a lease. Revalidate the room and write authority when actually attaching.
 */
export async function stageExistingTeamRoom(
  host: CollabHost, name: string, expected: CollabScope, accept: (snapshot: Record<string, unknown>) => boolean,
): Promise<TeamRoomStage> {
  return (await readExistingTeamRoom(host, name, expected, accept)).status;
}

type ExistingTeamSnapshot = { status: "ready"; doc: CollabDoc<unknown, unknown> } | { status: Exclude<TeamRoomStage, "ready"> };
function relevantTeamResync(event: MiniEvent, orgId: string): { restored: boolean } | undefined {
  const data = isRecord(event.data) ? event.data : {};
  const org = event.orgId ?? data.orgId;
  if (typeof org === "string" && !sameId(org, orgId)) return;
  return { restored: data.restored === true || event.restored === true };
}

async function readExistingTeamRoom(
  host: CollabHost, name: string, expected: CollabScope, accept: (snapshot: Record<string, unknown>) => boolean,
): Promise<ExistingTeamSnapshot> {
  if (!COLLAB_ROOM_NAME.test(name) || expected.kind === "personal" || !expected.account || !expected.orgId ||
      !expected.self?.id || (expected.kind === "project" && !expected.projectId) || !host.request) return { status: "unverified" };
  let unsubscribe: (() => void) | undefined;
  let stopRestore: (() => void) | undefined;
  try {
    const workspace = host.workspace?.() ?? expected.workspaceId;
    const inScope = (s: CollabScope) => isSameTeamWriter(host, expected, workspace, s);
    if (!inScope(host.scope())) return { status: "unverified" };
    let valid = true;
    unsubscribe = host.onScope((s) => { if (!inScope(s)) valid = false; });
    stopRestore = host.hostEvent?.("portal.resync", (event) => {
      if (relevantTeamResync(event, expected.orgId!)?.restored) valid = false;
    });
    const query = `?account=${encodeURIComponent(expected.account)}&org=${encodeURIComponent(expected.orgId)}`;
    const response = await host.request("GET", teamRoomPath(expected, name) + query);
    if (!valid || !inScope(host.scope())) return { status: "unverified" };
    const body = isRecord(response) ? response : undefined;
    const doc = isRecord(body?.doc) ? body.doc : body;
    if (doc?.v !== 1 || doc.room !== name || !isRecord(doc.entries) || !accept(doc)) return { status: "not-current" };
    const recovery = await inspectTeamRoomRecovery(host, name, expected, body?.restoreEpoch);
    if (!valid || !inScope(host.scope())) return { status: "unverified" };
    return recovery === "clear" ? { status: "ready", doc: normalizeDoc(doc, name) } : { status: recovery };
  } catch {
    return { status: "unverified" };
  } finally {
    unsubscribe?.();
    stopRestore?.();
  }
}

/** An existing-room preview deliberately does not instantiate or wrap the replaying team driver. */
function existingTeamPreviewDriver(
  host: CollabHost, ctx: CollabDriverContext, preview: NonNullable<CollabRoomOptions["previewExisting"]>,
): CollabDriver {
  const { expected, accept } = preview;
  const listeners = new Set<(event: CollabDriverEvent) => void>();
  let closed = false, invalid = false, loaded = false;
  const emit = (event: CollabDriverEvent) => { if (!closed) for (const fn of listeners) fn(event); };
  const invalidate = () => {
    if (closed || invalid) return;
    invalid = true;
    emit({ k: "status", status: "access-removed" });
  };
  const refresh = () => { if (loaded && !closed && !invalid) emit({ k: "resync" }); };
  const inScope = (scope: CollabScope) => isSameTeamWriter(host, expected, ctx.workspace, scope);
  const stopScope = host.onScope((scope) => { if (!inScope(scope)) invalidate(); });
  let stopResync: (() => void) | undefined;
  try {
    stopResync = host.hostEvent?.("portal.resync", (event) => {
      const state = relevantTeamResync(event, expected.orgId ?? "");
      if (state?.restored) invalidate();
      else if (state) refresh();
    });
  } catch (e) {
    stopScope();
    throw e;
  }
  return {
    async load() {
      if (closed) throw new CollabClosedError("The preview was closed.");
      if (invalid || !inScope(host.scope())) return { head: 0, accessRemoved: true };
      const result = await readExistingTeamRoom(host, ctx.room, expected, accept);
      if (closed) throw new CollabClosedError("The preview was closed.");
      if (invalid || !inScope(host.scope()) || (loaded && result.status === "not-current")) {
        invalidate();
        return { head: 0, accessRemoved: true };
      }
      if (result.status !== "ready") throw new CollabError("collab_offline", "Mini could not safely preview this room.");
      loaded = true;
      return { doc: result.doc, head: result.doc.head };
    },
    async send() { throw new CollabError("collab_offline", "Shared changes are unavailable in an existing-room preview."); },
    listen(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    async reconnect() { refresh(); },
    setVisible(visible) { if (visible) refresh(); },
    setReadable(readable) { if (!readable) invalidate(); },
    close() {
      if (closed) return;
      closed = true;
      stopScope();
      stopResync?.();
      listeners.clear();
    },
  };
}

/**
 * Team rooms: `/api/v1/collab/{scopeKind}/{scopeId}/{room}` on the host (which proxies to the portal with the person's
 * token and takes the app id from the app token), host events `portal.collab.ops` / `portal.collab.presence` /
 * `portal.resync`, and the shell's `collab.local` relay for same-device echo. A read cache and the pending-op queue
 * live under `collab/v1/t/<scopeKey>/<room>/…`; when the host answers 404 or cannot be reached the room keeps working
 * from them and flushes on reconnect.
 */
export function teamDriver(host: CollabHost, ctx: CollabDriverContext): CollabDriver {
  const { room, scope, session } = ctx;
  const prefix = teamRoomPrefix(scope, room);
  const accessKey = `${prefix}/access-removed`;
  const store = kvDocStore(host.kv, prefix, ctx.workspace);
  const enc = encodeURIComponent;
  const base = teamRoomPath(scope, room);
  const qs = (extra: Record<string, string | number> = {}) => {
    const all: Record<string, string | number | undefined> = { account: scope.account, org: scope.orgId, ...extra };
    const parts = Object.entries(all).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${enc(k)}=${enc(String(v))}`);
    return parts.length ? `?${parts.join("&")}` : "";
  };
  async function request<R>(method: string, path: string, body?: unknown): Promise<R> {
    if (!host.request) throw new MiniApiError("network_error", "No host connection for team rooms.");
    try { return await host.request<R>(method, path, body); }
    catch (e) { if (isAccessRemoved(e)) removeAccess(); throw e; }
  }

  const listeners = new Set<(m: CollabDriverEvent) => void>();
  const emit = (m: CollabDriverEvent) => { if (!closed) listeners.forEach((cb) => { cb(m); }); };
  /** Highest seq written to the cache per key, so a late lower-seq op cannot overwrite a newer cached value. */
  const cachedSeq = new Map<string, number>();
  let online = false, closed = false, visible = true;
  let scopeReadable = scope.capabilities.canRead, accessRemoved = false, accessVersion = 0;
  const outbox = collabOutbox(host.kv, prefix, ctx.workspace, validOp);
  const shownDrafts = new Map<string, Draft>();
  /** Stored copies of saves whose request is still open here. The queue does not send past them. */
  const kept = new Set<string>();
  /** Saves with no answer yet: each keeps its copy when called. */
  const inFlight = new Set<() => void>();
  let leavingUntil = 0;
  // A first offline open and legacy queue rows can target only a room with no recorded deletion.
  const initialGeneration = "initial";
  let roomGeneration: string | undefined;
  let features: readonly string[] = [];
  // Unlike roomGeneration, this never comes from KV, a POST receipt or the initial fallback.
  // Only a live Portal load can establish support for the strict one-shot generation guard.
  let loadedGeneration: string | undefined;
  // A replacement can already have the same head, or a higher one, than the deleted room.
  const differentGeneration = (r: unknown) =>
    isRecord(r) && typeof r.roomGeneration === "string" && r.roomGeneration !== (roomGeneration ?? initialGeneration);
  /** Whole reads under way. The room starts no second one meanwhile, and the running one may have been answered before the news. */
  let reading = 0;
  /** Another room took this one's place: read it whole, and look once more after a read that is already running. */
  function readReplacement() {
    if (reading) catchUpRequested = true;
    emit({ k: "resync" });
  }
  const pinned = new WeakMap<WireOp, string>();
  const persisting = new Map<string, { result?: CollabSendResult }>();
  const completed = new Map<Draft, boolean>();
  let head = 0, cacheHead = 0, retries = 0;
  /** The stored copy has every row through `seq`, read in one run of the portal (`restoreEpoch`), so an open need not write them again. */
  let cachedWhole: { seq: number; epoch: number } | undefined;
  // The cursor covers every change through this seq. A receipt or inline event can observe a higher head across a gap.
  let covered = 0, snapshotVersion = 0;
  /** The run of the portal (`restoreEpoch`) the document in hand was read in. */
  let epochRead: number | undefined;
  let resetPending = false;
  let catchingUp: Promise<void> | null = null, catchUpRequested = false, loaded = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let syncing: Promise<void> | null = null;
  let flushRequested = false;

  let prepared: Promise<void> | undefined;
  const prepare = () => (prepared ??= (async () => {
    const [removed, meta] = await Promise.all([
      host.kv.get(accessKey, ctx.workspace).catch(() => undefined),
      host.kv.get(`${prefix}/meta`, ctx.workspace).catch(() => undefined),
    ]);
    if (removed === true) removeAccess(false);
    if (isRecord(meta) && num(meta.head)) cacheHead = meta.head;
    if (isRecord(meta) && typeof meta.roomGeneration === "string") roomGeneration = meta.roomGeneration;
    if (isRecord(meta) && isRecord(meta.whole) && num(meta.whole.seq) && num(meta.whole.epoch)) cachedWhole = { seq: meta.whole.seq, epoch: meta.whole.epoch };
  })());
  let saving: Promise<unknown> = Promise.resolve();
  /** This room's own acknowledged writes within `RESEND_WINDOW`, loaded on first use. */
  let sent: SentWrite[] | null = null;
  const loadSent = async (): Promise<SentWrite[]> => {
    if (sent) return sent;
    let v: unknown;
    try { v = await host.kv.get(`${prefix}/sent`, ctx.workspace); } catch { /* no cache: nothing kept */ }
    return (sent ??= Array.isArray(v) ? v.filter(validSent) : []);
  };
  /** Acknowledged writes not yet folded into `sent`; non-empty means one drain is queued on `saving` and takes them all. */
  let pendingSent: SentWrite[] = [];
  let deletions = 0;
  /**
   * Keep acknowledged writes in receipt order. Acks that land while a write is in flight join one queued drain, so a
   * burst costs about two writes of the list instead of one per ack. The drain sits on `saving`, which `recover` awaits.
   */
  const remember = (add: SentWrite[]) => {
    if (!add.length) return;
    const queued = pendingSent.length > 0;
    pendingSent.push(...add);
    if (queued) return;
    const started = deletions;
    saving = saving.then(async () => {
      if (started !== deletions) return;
      const batch = pendingSent;
      pendingSent = [];
      const previous = await loadSent();
      if (started !== deletions) return;
      sent = retainSent(previous, batch, Date.now());
      await host.kv.set(`${prefix}/sent`, sent, ctx.workspace);
    }).catch(() => {});
  };
  /** Set by a `portal.resync` that says the portal was restored; cleared once `recover` ran. */
  let restorePending = false;
  // A failed disk write leaves recovery owed. Do not turn the next reload into a tight retry loop.
  let storageBlocked = false;
  let savingCache: Promise<unknown> = Promise.resolve();
  function cacheDoc(doc: CollabDoc<unknown, unknown>, rollback = false, changed = false, whole?: number) {
    if (rollback || (whole !== undefined && cachedWhole && cachedWhole.epoch !== whole)) cachedSeq.clear();
    // Only a copy of this very room, from this run of the portal: after a restore or a deletion the same numbers name other rows.
    const known = whole !== undefined && !rollback && !changed && cachedWhole?.epoch === whole ? cachedWhole.seq : 0;
    const recs: { ns: "e" | "a"; key: string; rec: { seq: number } }[] = [];
    for (const ns of ["e", "a"] as const) {
      for (const [id, row] of Object.entries(ns === "e" ? doc.entries : doc.arrangement)) {
        const key = `${ns}:${id}`;
        if (row.seq <= (cachedSeq.get(key) ?? 0)) continue;
        cachedSeq.set(key, row.seq);
        if (row.seq > known) recs.push({ ns, key: id, rec: row });
      }
    }
    if (rollback || changed) cachedWhole = undefined;
    const next = whole === undefined ? undefined : { seq: doc.head, epoch: whole };
    const moved = rollback || changed || doc.head > cacheHead || (next !== undefined && (next.seq !== cachedWhole?.seq || next.epoch !== cachedWhole.epoch));
    cacheHead = rollback || changed ? doc.head : Math.max(cacheHead, doc.head);
    if (!recs.length && !moved) return;
    const generation = roomGeneration, at = cacheHead;
    savingCache = savingCache.then(async () => {
      if (rollback) {
        const old = (await store.load(room)).doc;
        const gone = (["e", "a"] as const).flatMap((ns) => {
          const was = ns === "e" ? old.entries : old.arrangement, is = ns === "e" ? doc.entries : doc.arrangement;
          return Object.keys(was).filter((id) => !Object.hasOwn(is, id)).map((id) => store.drop(ns, id));
        });
        await Promise.allSettled(gone);
      }
      const meta = (whole: typeof cachedWhole) => ({ v: 1, head: at, ...(generation ? { roomGeneration: generation } : {}), ...(whole ? { whole } : {}) });
      try {
        await store.putAll(recs, moved ? meta(next ?? cachedWhole) : undefined);
        if (next && generation === roomGeneration) cachedWhole = next;
      } catch {
        // A row that was not stored is written again with the next whole read.
        cachedWhole = undefined;
        for (const r of recs) cachedSeq.delete(`${r.ns}:${r.key}`);
        if (moved) await store.setMeta(meta(undefined));
      }
    }).catch(() => {});
  }

  /**
   * The host's signal is a live event with no backlog, so a room that was closed when it went out never hears it. Each
   * full load therefore carries the host's `restoreEpoch` (the portal epoch it last saw), and the room remembers the one
   * it last synced under in its own kv key. Only a different value means a restore happened while the room was closed:
   * then the kept writes are checked and the missing ones re-sent. The same value, or none remembered yet (first open,
   * a profile from before this), is an ordinary open and re-sends nothing: a room deleted on purpose has no rows or
   * tombstones left, so a re-send there would bring it back.
   */
  const epochKey = `${prefix}/epoch`;
  const rememberEpoch = (epoch: number) => host.kv.set(epochKey, epoch, ctx.workspace).catch(() => {});
  /**
   * "A re-send is unfinished": its own key, never an epoch. Set after the re-send's read, only when at least one kept
   * write is missing; cleared when every missing write was answered (applied, a compare-and-set conflict, or a permanent
   * refusal), whether or not the host supplied an epoch. A re-send cut short (closed, app quit, offline, a refusal being
   * retried) leaves it, and the next open finishes the re-send. A re-send that finds nothing missing never writes it.
   */
  const owedKey = `${prefix}/resend-owed`;
  /** A changed epoch whose re-send is under way: remembered once that re-send ran, so a failed one is checked again on the next open. */
  let epochAfterResend: number | null = null;
  const setOwed = () => host.kv.set(owedKey, true, ctx.workspace).catch(() => {});
  const clearOwed = () => host.kv.delete(owedKey, ctx.workspace).catch(() => {});
  /** On a full load: finish an unfinished re-send; otherwise the epoch rule (only when the host supplied an epoch). */
  async function checkOpen(now: number | undefined, doc: Record<string, unknown>) {
    if (closed || restorePending || storageBlocked) return;
    // Asked for together, so they are one request.
    const [owed, was] = await Promise.all([
      host.kv.get(owedKey, ctx.workspace).catch(() => undefined),
      num(now) ? host.kv.get(epochKey, ctx.workspace).then((v) => ({ v }), (e: unknown) => ({ e })) : undefined,
    ]);
    if (owed === true) {
      if (closed || restorePending) return;
      restorePending = true;
      void resynced();
      return;
    }
    if (!num(now) || !was) return;
    if ("e" in was) throw was.e;
    await checkEpoch(now, was.v, doc);
  }
  async function checkEpoch(now: number, was: unknown, doc: Record<string, unknown>) {
    if (was === now || closed || restorePending) return;
    if (!num(was) || !missingWrites(await loadSent(), doc).length) { void rememberEpoch(now); return; }
    if (closed || restorePending) return;
    epochAfterResend = now;
    restorePending = true;
    void resynced();
  }
  /** Best-effort cache write of numbered ops. */
  const cache = (ops: WireOp[]) => {
    const scratch = emptyDoc(room);
    for (const op of ops) applyOp(scratch, op);
    cacheDoc(scratch);
  };
  function observe(ops: WireOp[], announced: unknown) {
    const seqs = ops.flatMap((op) => num(op.seq) ? [op.seq] : []).sort((a, b) => a - b);
    head = Math.max(head, num(announced) ? announced : 0, seqs.at(-1) ?? 0);
    for (const seq of seqs) if (seq === covered + 1) covered = seq;
  }
  function applyDelta(ops: WireOp[], since: number, announced: unknown) {
    // A delta confirms its whole range, including overwritten rows omitted by the portal.
    if (since <= covered && num(announced)) covered = Math.max(covered, announced);
    observe(ops, announced);
    cache(ops);
  }
  const goOffline = () => {
    if (accessRemoved) return;
    loadedGeneration = undefined;
    if (online) { online = false; emit({ k: "status", status: "offline" }); }
    schedule();
  };
  /** When the host's live feed last came back. What fails right after that was sent on the connection from before. */
  let feedBackAt = -Infinity;
  const schedule = () => {
    if (timer || closed || !visible || online || !scopeReadable) return;
    const once = Date.now() - feedBackAt < 30_000;
    feedBackAt = -Infinity;
    timer = setTimeout(() => { timer = null; void sync(); }, once ? 500 : Math.min(60_000, 5_000 * 2 ** retries++));
  };
  /** Set while the queue waits out a transient refusal (`isTransient`); nothing is sent before it fires. */
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let refusals = 0, retryAt = 0;
  const flushLater = (e: unknown, delayMs?: number) => {
    if (closed) return;
    if (flushTimer) return retryAt;
    const delay = delayMs ?? retryDelayMs(e, refusals++);
    retryAt = Date.now() + delay;
    flushTimer = setTimeout(() => { flushTimer = null; void sync(); }, delay);
    return retryAt;
  };

  function removeAccess(persist = true) {
    if (!accessRemoved) {
      accessRemoved = true;
      accessVersion++;
      online = false;
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
      if (persist) savingCache = savingCache.then(() => host.kv.set(accessKey, true, ctx.workspace)).catch(() => {});
      emit({ k: "status", status: "access-removed" });
    }
    schedule();
  }

  async function post(ops: WireOp[], replayGeneration?: string, drafts?: Draft[]): Promise<CollabSendResult> {
    const changes = ops.map((o) => (o.op === "arr" ? { op: o.op, key: o.key, value: o.value } : o.op === "set" ? { op: o.op, id: o.id, value: o.value, ...("base" in o ? { base: o.base } : {}), ...(o.ifSeq !== undefined ? { ifSeq: o.ifSeq } : {}) } : { op: o.op, id: o.id, ...(o.ifSeq !== undefined ? { ifSeq: o.ifSeq } : {}) }));
    // Older portals reject unknown op tags. An ignored optional field on an ordinary set would be unsafe.
    const body = { session, ops: changes.map((o, i) => {
      if (replayGeneration !== undefined) return { ...o, op: "restore", restoreOp: o.op, roomGeneration: replayGeneration, ifSeq: ops[i].ifSeq };
      const expected = drafts ? drafts[i].stored.roomGeneration : pinned.get(ops[i]) ?? roomGeneration;
      return { ...o, roomGeneration: expected ?? initialGeneration };
    }) };
    const sentFrom = roomGeneration ?? initialGeneration;
    const r = await request<Record<string, unknown>>("POST", `${base}/ops${qs()}`, body);
    refusals = 0;
    // The POST may have succeeded just before a deletion, with its answer arriving after
    // we loaded the replacement. Neither its numbered rows nor its conflict rows belong here.
    if (sentFrom !== (roomGeneration ?? initialGeneration) && (r?.roomGeneration ?? sentFrom) === sentFrom) {
      return { head, applied: [], rejected: ops.map((_, i) => ({ i, code: "room_changed" })) };
    }
    const applied = (Array.isArray(r?.applied) ? r.applied : []).filter((a): a is { i: number; seq: number; value?: unknown } => isRecord(a) && num(a.i) && num(a.seq));
    const rejected = (Array.isArray(r?.rejected) ? r.rejected : []).filter((a): a is { i: number; code: string; current?: unknown } => isRecord(a) && num(a.i)).map((a) => ({ ...a, code: String(a.code ?? "invalid") }));
    return { head: num(r?.head) ? r.head : head, applied, rejected,
      ...(typeof r?.roomGeneration === "string" ? { roomGeneration: r.roomGeneration } : {}) };
  }
  /** After the portal numbered our ops: cache them and echo to this app's other windows ahead of the feed. */
  function accepted(ops: WireOp[], r: CollabSendResult, retain = true) {
    const done: WireOp[] = [], kept: SentWrite[] = [];
    for (const a of r.applied) {
      const op = ops[a.i];
      if (!op) continue;
      const value = op.op === "set" && a.value !== undefined ? a.value : op.op === "del" ? undefined : op.value;
      done.push({ ...op, ...(op.op === "set" && a.value !== undefined ? { value } : {}), ...(op.op !== "arr" && num(a.at) ? { at: a.at } : {}), seq: a.seq, by: op.by ?? scope.self?.id } as WireOp);
      // Kept bare (no base, ifSeq or seq): a re-send after a restore is a fresh compare-and-set (`missingWrites`).
      if (num(a.at)) kept.push({ op: op.op === "arr" ? { op: "arr", key: op.key, value } : op.op === "set" ? { op: "set", id: op.id, value } : { op: "del", id: op.id }, at: a.at, kept: Date.now(), ...(r.roomGeneration ? { roomGeneration: r.roomGeneration } : {}) });
    }
    if (r.rejected.some((row) => row.code === "room_replaced")) readReplacement();
    else if (r.roomGeneration && !roomGeneration) roomGeneration = r.roomGeneration;
    observe(done, r.head);
    void catchUp();
    if (!done.length) return;
    if (retain) remember(kept);
    if (accessRemoved) return;
    cache(done);
    host.post?.("collab.local", { room, scopeKey: scope.key, payload: { k: "ops", head: r.head, session, ops: done,
      ...(r.roomGeneration ? { roomGeneration: r.roomGeneration } : {}) } satisfies WireLocal });
  }

  async function cleanCompleted() {
    for (const [draft, applied] of completed) {
      await outbox.complete(draft, applied);
      completed.delete(draft);
    }
  }

  function relayResults(part: Draft[], res: CollabSendResult) {
    const ids = part.map((draft) => draft.stored.id);
    const payload = { k: "queue-result", session, ids, ...res };
    const compact = { ...payload, reload: true,
      applied: res.applied.map(({ i, seq }) => ({ i, seq })), rejected: res.rejected.map(({ i, code }) => ({ i, code })),
    };
    host.post?.("collab.local", { room, scopeKey: scope.key, payload: byteLength(JSON.stringify(payload)) <= 60 * 1024 ? payload : compact });
  }

  /** Keep a copy of changes whose request got no answer yet. Storage that refuses leaves the save as it was. */
  async function keepCopies(ops: WireOp[]): Promise<Draft[]> {
    const drafts: Draft[] = [];
    try {
      const order = await outbox.reserve(ops.length);
      for (const [i, op] of ops.entries()) {
        drafts.push(await outbox.enqueue(order + i, op, undefined, false, Date.now() + SAVE_KEPT_FOR_MS, ({ stored }) => kept.add(stored.id), pinned.get(op) ?? roomGeneration ?? initialGeneration));
      }
    } catch (e) { console.error("[mini] collab could not keep a copy of a save", e); }
    return drafts;
  }

  /**
   * An entry made and then changed while the change waits is one draft, the change on what I had made (`base`). The portal
   * never had that, so it refuses the change, and says so by naming nothing that was ever there: then the entry goes out as
   * the new one it is. The first try keeps its `base`, for an entry that arrived although its answer did not.
   */
  async function postDrafts(part: Draft[]): Promise<CollabSendResult> {
    const res = await post(part.map((draft) => draft.op), undefined, part), rejected: CollabSendResult["rejected"] = [], fresh: { i: number; draft: Draft; op: WireOp }[] = [];
    for (const r of res.rejected) {
      const draft = part[r.i], op = draft?.op;
      if (draft && op?.op === "set" && r.code === "conflict" && r.current === undefined && op.base !== undefined && op.ifSeq === 0) { const { base: _made, ...bare } = op; fresh.push({ i: r.i, draft, op: bare }); }
      else rejected.push(r);
    }
    if (!fresh.length) return res;
    let again: CollabSendResult;
    // No answer: they stay in the queue, while what the first request did counts.
    try { again = await post(fresh.map((f) => f.op), undefined, fresh.map((f) => f.draft)); } catch { return { ...res, rejected }; }
    const place = <R extends { i: number }>(r: R): R => ({ ...r, i: fresh[r.i]?.i ?? -1 });
    return { ...res, ...again, applied: [...res.applied, ...again.applied.map(place)], rejected: [...rejected, ...again.rejected.map(place)] };
  }

  const refusal = (e: unknown): { code: string; full?: true } => {
    const status = e instanceof MiniApiError ? e.status : 0;
    return { code: status === 403 ? "forbidden" : status === 413 ? "too_large" : "invalid", ...(isFull(e) ? { full: true as const } : {}) };
  };
  /** The changes of a request that was refused whole, one at a time and in order. What gets no answer is left for the next run. */
  async function postEach(part: Draft[], renew: () => Promise<boolean>, last: boolean): Promise<CollabSendResult> {
    const res: CollabSendResult = { head, applied: [], rejected: [] };
    for (const [i, draft] of part.entries()) {
      if ((closed && !last) || accessRemoved || !await renew()) break;
      try {
        const one = await postDrafts([draft]);
        res.head = one.head;
        if (one.roomGeneration) res.roomGeneration = one.roomGeneration;
        res.applied.push(...one.applied.map((a) => ({ ...a, i })));
        res.rejected.push(...one.rejected.map((r) => ({ ...r, i })));
      } catch (e) {
        if (accessRemoved || isOffline(e) || isTransient(e)) break;
        res.rejected.push({ i, ...refusal(e) });
      }
    }
    return res;
  }

  /** `last`: the room is closed. What is refused then stays in the queue: the next one to open the room is told. */
  async function flushQueue(renew: () => Promise<boolean>, last = false) {
    await cleanCompleted();
    for await (const part of outbox.batches(COLLAB_LIMITS.opsPerRequest)) {
      if (part.some((draft) => kept.has(draft.stored.id))) return flushLater(undefined, 1_000);
      const wait = Math.max(...part.map((draft) => draft.stored.notBefore ?? 0)) - Date.now();
      if (wait > 0) return flushLater(undefined, wait);
      if ((closed && !last) || accessRemoved || !await renew()) return;
      if ((closed && !last) || accessRemoved) return;
      const ops = part.map((draft) => draft.op);
      let res: CollabSendResult;
      try { res = await postDrafts(part); } catch (e) {
        if (accessRemoved) return;
        if (isOffline(e)) throw e;
        if (isTransient(e)) return flushLater(e);
        const why = refusal(e);
        // The portal takes a request whole or not at all. One change it has no room for must not take the others in it along.
        if (why.code !== "forbidden" && part.length > 1) res = await postEach(part, renew, last);
        else res = { head, applied: [], rejected: part.map((_, i) => ({ i, ...why })) };
      }
      if (last) res = { ...res, rejected: [] };
      const receipts = new Map(res.rejected.map(({ i }) => [i, false]));
      for (const { i } of res.applied) receipts.set(i, true);
      accepted(ops, res);
      let saved: Promise<boolean> | undefined;
      emit({ k: "flushed", ops, result: res, waitForStorage: (p) => { saved = p; } });
      // A stale queued write is the only durable copy until its private draft has been stored.
      if (res.rejected.some((r) => (r.code === "room_changed" || r.code === "room_replaced")) && !await saved) {
        for (const r of res.rejected) if ((r.code === "room_changed" || r.code === "room_replaced")) receipts.delete(r.i);
      }
      part.forEach((draft, i) => {
        const applied = receipts.get(i);
        if (applied === undefined) return;
        completed.set(draft, applied);
        if (shownDrafts.get(opKey(draft.op))?.stored.id === draft.stored.id) shownDrafts.delete(opKey(draft.op));
      });
      await cleanCompleted();
      if (!accessRemoved) relayResults(part, res);
      if (part.some((_, i) => !receipts.has(i))) return flushLater(undefined);
    }
  }

  /**
   * A change can still wait for a run under way when its room is closed, as in an app that opens a room for one change. Nobody
   * else would send it before the room is opened again. Without a connection it waits, as any other.
   */
  async function sendRest() {
    await syncing;
    if (scopeReadable && !accessRemoved) await outbox.drain((renew) => flushQueue(renew, true)).catch(() => {});
  }

  /** Flush the queue in order, then, when we were offline, check the portal answers and ask the room to reload. */
  function sync(): Promise<void> {
    if (flushTimer) return Promise.resolve();
    return (syncing ??= (async () => {
      try {
        await prepare();
        if (!scopeReadable || closed) return;
        if (accessRemoved) { emit({ k: "resync" }); return; }
        if (completed.size || (await outbox.read()).length) {
          if (!await outbox.drain(flushQueue)) { flushLater(undefined); return; }
          if (flushTimer) return;
        }
        if (!online && !closed && !accessRemoved) {
          const since = covered, version = snapshotVersion;
          const r = await request<Record<string, unknown>>("GET", `${base}${qs({ since })}`);
          if (closed || accessRemoved) return;
          online = true; retries = 0;
          // Usually this answer is all that was missed. The room is read again whole when it may be another one: deleted and
          // made anew, restored from a backup, or a portal or host that cannot say.
          const missed = since > 0 && version === snapshotVersion && !restorePending && !resetPending && Array.isArray(r?.ops) && !differentGeneration(r) &&
            num(r.head) && r.head >= head && epochRead !== undefined && r.restoreEpoch === epochRead ? r.ops.filter(validOp) : null;
          if (missed) {
            applyDelta(missed, since, r.head);
            loadedGeneration = typeof r.roomGeneration === "string" && r.roomGeneration.trim() ? r.roomGeneration : undefined;
            if (missed.length) emit({ k: "ops", head: r.head as number, session: "", ops: missed, origin: "remote" });
          }
          emit({ k: "status", status: "live" });
          if (!missed) await resynced();
        }
      } catch (e) {
        if (accessRemoved) return;
        if (!isOffline(e)) console.error("[mini] collab sync failed", e);
        if (completed.size) flushLater(e);
        else goOffline();
      } finally {
        syncing = null;
        if (flushRequested) {
          flushRequested = false;
          if (online && !closed) queueMicrotask(() => void sync());
        }
        // A restore signalled while this run was past its own `resynced()` (or waiting on a flush timer) is not lost.
        if (restorePending && online && !closed) void resynced();
      }
    })());
  }

  /** Finish a recovery batch only once refused writes have been stored as private drafts. */
  async function finishRecovery(ops: WireOp[], result: CollabSendResult, receipts: Map<string, SentWrite>): Promise<boolean> {
    let stored: Promise<boolean> | undefined;
    emit({ k: "flushed", ops, result, resend: true, waitForStorage: (p) => { stored = p; } });
    if (!result.rejected.length) return true;
    if (!await stored) { storageBlocked = true; return false; }
    // A discarded draft must not return at the next restore. Remove only the precise receipts we
    // checked, preserving acknowledgements that arrived while the request or disk write was in flight.
    const retired = new Set(result.rejected.map(({ i }) => ops[i] && receipts.get(opKey(ops[i]))));
    saving = saving.then(async () => {
      const remaining = (await loadSent()).filter((s) => !retired.has(s));
      await host.kv.set(`${prefix}/sent`, remaining, ctx.workspace);
      sent = remaining;
    }).catch(() => { storageBlocked = true; });
    await saving;
    return !storageBlocked;
  }

  /**
   * A live restore signal is meaningful even on a host that never learned the old epoch. Compare
   * receipts against the full document. Only the same room generation can accept a replay. A lost
   * write from another generation or an older portal stays on this device for explicit recovery.
   * An interrupted request or failed draft save leaves the mark for the next open.
   */
  async function recover(): Promise<boolean> {
    const started = deletions;
    storageBlocked = false;
    await saving;
    const list = retainSent(await loadSent(), [], Date.now());
    if (!list.length) { await clearOwed(); return true; }
    // Access removed: nothing is re-sent, and the mark stays so the re-send is finished if access comes back.
    if (accessRemoved) return false;
    const before = Math.max(head, cacheHead);
    const r = await request<Record<string, unknown>>("GET", `${base}${qs()}`);
    if (started !== deletions) return true;
    if (accessRemoved) return false;
    if (num(r?.restoreEpoch)) epochAfterResend = r.restoreEpoch;
    const raw = isRecord(r?.doc) ? r.doc : isRecord(r) ? r : {};
    const restoredHead = num(r?.head) ? r.head : raw.head;
    // Prune the old cache before a resend can bring the portal back to its previous head.
    if (num(restoredHead) && restoredHead < before) cacheDoc(normalizeDoc(raw, room), true);
    const missing = missingWrites(list, raw);
    if (!missing.length) { await clearOwed(); return true; }
    await setOwed();
    if (closed || accessRemoved) return false;
    const generation = typeof r?.roomGeneration === "string" && r.roomGeneration ? r.roomGeneration : undefined;
    const receipts = new Map(list.map((s) => [opKey(s.op), s]));
    const lost: WireOp[] = [], held: WireOp[] = [];
    const rejected: CollabSendResult["rejected"] = [];
    for (const op of missing) {
      const expected = receipts.get(opKey(op))?.roomGeneration;
      if (generation && generation === expected) lost.push(op);
      else {
        rejected.push({ i: held.length, code: generation && expected ? "room_changed" : "room_unverified" });
        held.push(op);
      }
    }
    if (held.length && !await finishRecovery(held, { head, applied: [], rejected }, receipts)) return false;
    for (let i = 0; i < lost.length; i += COLLAB_LIMITS.opsPerRequest) {
      if (started !== deletions) return true;
      if (closed || accessRemoved) return false;
      const part = lost.slice(i, i + COLLAB_LIMITS.opsPerRequest);
      let res: CollabSendResult;
      try { res = await post(part, generation); } catch (e) {
        if (isOffline(e) || isTransient(e)) throw e;
        console.error("[mini] collab re-send after a portal restore was refused", e);
        const status = e instanceof MiniApiError ? e.status : 0;
        const code = status === 403 ? "forbidden" : status === 409 ? "conflict" : status === 413 ? "too_large" : "invalid";
        res = { head, applied: [], rejected: part.map((_, j) => ({ i: j, code })) };
      }
      // Only an answered part counts: `accepted` keeps what the portal applied, a compare-and-set conflict is resolved.
      // What the portal refused is not dropped: the room keeps it as unsent and tells the app (`resend`).
      accepted(part, res);
      if (!await finishRecovery(part, res, receipts)) return false;
    }
    await clearOwed();
    return true;
  }
  /** A re-send in progress: a signal that arrives meanwhile makes it run once more instead of starting a second one. */
  let recovering = false;
  /**
   * Set while a re-send after a restore waits out a transient refusal; `resynced` runs again when it fires. Meanwhile
   * each sync that ends (the `restorePending` check after a flush) calls `resynced`, which skips the re-send while this
   * timer is set but still emits `resync`, so the room reloads; retries go on while the room is open (back-off capped at 60 s).
   */
  let recoverTimer: ReturnType<typeof setTimeout> | null = null;
  let recoverRefusals = 0;
  /** After a resync: re-send what a restore lost (when it was one), then ask the room to reload. */
  async function resynced() {
    if (restorePending && !recoverTimer && !recovering) {
      recovering = true;
      try {
        while (restorePending && !closed) {
          restorePending = false;
          if (!(await recover())) {
            // Access removed mid re-send: keep the signal, so the re-send runs if access comes back.
            if (accessRemoved) restorePending = true;
            break;
          }
          recoverRefusals = 0;
          // A second signal during this run: go again (fresh read) before the epoch counts as synced.
          if (!restorePending && epochAfterResend !== null) { await rememberEpoch(epochAfterResend); epochAfterResend = null; }
        }
      } catch (e) {
        if (accessRemoved) { restorePending = true; return; }
        if (isOffline(e)) { restorePending = true; goOffline(); return; }
        if (isTransient(e) && !closed) {
          // The restored portal is there but cannot answer yet (a 5xx, its rate limit): the lost writes go again later,
          // without the user doing anything. Dropping the signal here would lose them for good.
          restorePending = true;
          recoverTimer = setTimeout(() => { recoverTimer = null; if (online && !closed) void resynced(); }, retryDelayMs(e, recoverRefusals++));
        } else {
          console.error("[mini] collab re-send after a portal restore failed", e);
        }
      } finally {
        recovering = false;
      }
    }
    emit({ k: "resync" });
  }

  /** Fetch across gaps from the last covered seq. HTTP deltas contain the latest row per key, so they can be sparse. */
  function catchUp(force = false): Promise<void> {
    if (closed || accessRemoved) return Promise.resolve();
    if (force) catchUpRequested = true;
    if (catchingUp) return catchingUp;
    if (!online || (covered >= head && !catchUpRequested)) return Promise.resolve();
    catchingUp = fillGap();
    return catchingUp;
  }
  async function fillGap(): Promise<void> {
    try {
      let target: number, version: number;
      do {
        catchUpRequested = false;
        target = head;
        version = snapshotVersion;
        const since = covered;
        const r = await request<Record<string, unknown>>("GET", `${base}${qs({ since })}`);
        if (closed || !online) return;
        if (version !== snapshotVersion) continue;
        // A room nothing was ever written in has no cursor to read on from: the portal answers with the whole of it, still empty.
        const stillEmpty = since === 0 && head === 0 && r?.head === 0 && num(r.restoreEpoch) && r.restoreEpoch === epochRead;
        if (differentGeneration(r) || (!stillEmpty && (isRecord(r?.doc) || isRecord(r?.entries)))) { readReplacement(); return; }
        if (Array.isArray(r?.ops)) {
          const ops = r.ops.filter(validOp);
          applyDelta(ops, since, r.head);
          if (ops.length) emit({ k: "ops", head: num(r.head) ? r.head : head, session: "", ops, origin: "remote" });
        }
      } while (!closed && online && (catchUpRequested || (covered < head && (snapshotVersion !== version || head > target))));
    } catch (e) { if (!closed && isOffline(e)) goOffline(); }
    finally { catchingUp = null; }
  }

  /** The event's payload when it is about this room in this scope (I3: anything else is dropped here). */
  function mine(e: MiniEvent): Record<string, unknown> | null {
    const d = isRecord(e.data) ? e.data : (e as Record<string, unknown>);
    const target = isRecord(e.target) ? String(e.target.id ?? "") : "";
    const slash = target.lastIndexOf("/");
    const name = typeof e.room === "string" ? e.room : typeof d.room === "string" ? d.room : target.slice(slash + 1);
    if (name !== room) return null;
    const app = slash > 0 ? target.slice(0, slash) : typeof e.appId === "string" ? e.appId : "";
    if (app && ctx.appId && app !== ctx.appId) return null;
    // Workspace ids are compared bare (the host sends them so), so two accounts' workspaces of one name only differ here.
    const account = typeof e.account === "string" ? e.account : typeof d.account === "string" ? d.account : undefined;
    if (account !== undefined && scope.account && account !== scope.account) return null;
    const key = e.scopeKey ?? d.scopeKey;
    if (key !== undefined) return key === scope.key ? d : null;
    const s = isRecord(e.scope) ? e.scope : null;
    if (!s || s.kind !== scope.kind || !sameId(s.workspaceId, scope.workspaceId)) return null;
    if (scope.kind === "project" && !sameId(s.projectId, scope.projectId)) return null;
    if (typeof e.orgId === "string" && scope.orgId && !sameId(e.orgId, scope.orgId)) return null;
    return d;
  }

  const offs: (() => void)[] = [];
  const sub = (type: string, cb: (e: MiniEvent) => void) => { try { const off = host.hostEvent?.(type, cb); if (off) offs.push(off); } catch { /* event socket not ready: loads and the relay still work */ } };
  const socketGap = () => {
    if (closed || accessRemoved) return;
    // Heard before the room was asked for, as every room does that opens while the socket is up: the read to come has it all.
    if (!loaded && !reading) return;
    if (!online && loaded) void sync();
    else void catchUp(true);
  };
  sub("hello", socketGap);
  sub("events.lagged", socketGap);
  sub("portal.collab.ops", (e) => {
    const d = mine(e);
    if (!d) return;
    if (d.deleted === true) {
      if (closed || accessRemoved) return;
      // A confirmed deletion retires receipts even if a later restore finds no replacement room.
      deletions++;
      pendingSent = [];
      sent = [];
      saving = saving.then(() => host.kv.delete(`${prefix}/sent`, ctx.workspace)).catch(() => {});
      snapshotVersion++;
      resetPending = true;
      roomGeneration = loadedGeneration = undefined;
      head = 0;
      covered = 0;
      cacheDoc(emptyDoc(room), true);
      emit({ k: "resync" });
      return;
    }
    if (!online) {
      // The first read may have been answered before this change was made, and is online by the time `sync` looks: read on after it.
      if (!loaded) catchUpRequested = true;
      void sync();
      return;
    }
    if (d.session === session) return;
    if (differentGeneration(d)) { readReplacement(); return; }
    if (!Array.isArray(d.ops)) { observe([], d.head); void catchUp(); return; }
    const ops = d.ops.filter(validOp).map((o) => ({ ...o, by: o.by ?? (typeof e.actorId === "string" ? e.actorId : undefined), ...(o.op !== "arr" ? { at: o.at ?? (num(e.at) ? e.at : undefined) } : {}) }) as WireOp);
    cache(ops);
    observe(ops, d.head);
    emit({ k: "ops", head: num(d.head) ? d.head : head, session: typeof d.session === "string" ? d.session : "", ops, origin: "remote" });
    void catchUp();
  });
  sub("portal.collab.presence", (e) => {
    if (accessRemoved) return;
    const d = mine(e);
    if (!d) return;
    const peer = isRecord(d.peer) ? d.peer : d;
    if (d.bye === true && typeof peer.session === "string") emit({ k: "bye", session: peer.session });
    else if (validPresence(peer)) emit({ k: "presence", peer });
  });
  sub("portal.resync", (e) => {
    if (typeof e.orgId === "string" && scope.orgId && !sameId(e.orgId, scope.orgId)) return;
    // The host sets `restored` when the portal's event epoch changed (a restart or a restore: `recover` tells them apart).
    const d = isRecord(e.data) ? e.data : (e as Record<string, unknown>);
    if (d.restored === true || (e as Record<string, unknown>).restored === true) restorePending = true;
    if (online) void resynced(); else void sync();
  });
  // The network or the portal is back: look now, also in a hidden view (its unsent changes go out), not when the back-off ends.
  const backAgain = () => {
    if (online || closed || accessRemoved) return;
    retries = 0;
    if (timer) { clearTimeout(timer); timer = null; }
    void sync();
  };
  // The host's live feed of this org stopped or came back. Stopped may be only the feed, so the portal is asked: a room that
  // looks live while nothing can reach it is the worst of the two.
  const askNow = async () => {
    // A connection that hangs open refuses nothing: with the feed gone quiet too, no answer in this time is an answer.
    const wait = setTimeout(() => { if (!closed && !accessRemoved) goOffline(); }, FEED_ANSWER_MS);
    try { await catchUp(true); } finally { clearTimeout(wait); }
  };
  sub("portal.feed", (e) => {
    const d = isRecord(e.data) ? e.data : (e as Record<string, unknown>);
    if (d.account !== scope.account || typeof d.orgId !== "string" || !sameId(d.orgId, scope.orgId)) return;
    if (d.open === true) { feedBackAt = Date.now(); backAgain(); } else if (visible) void askNow();
  });
  const network = globalThis as Partial<Pick<Window, "addEventListener" | "removeEventListener">>;
  if (network.addEventListener) {
    network.addEventListener("online", backAgain);
    offs.push(() => network.removeEventListener?.("online", backAgain));
  }
  const offLocal = host.onLocal?.((m) => {
    if (closed || accessRemoved || m.room !== room || m.scopeKey !== scope.key) return;
    const receipt = m.payload;
    if (isRecord(receipt) && receipt.k === "queue-result") {
      if (receipt.session === session || !Array.isArray(receipt.ids) || !Array.isArray(receipt.applied) || !Array.isArray(receipt.rejected)) return;
      const drafts = new Map([...shownDrafts.values()].map((draft) => [draft.stored.id, draft]));
      const appliedByIdx = new Map<number, Record<string, unknown>>();
      for (let k = 0; k < receipt.applied.length; k++) {
        const value = receipt.applied[k];
        if (isRecord(value) && typeof value.i === "number" && num(value.seq) && !appliedByIdx.has(value.i)) appliedByIdx.set(value.i, value);
      }
      const rejectedByIdx = new Map<number, Record<string, unknown>>();
      for (let k = 0; k < receipt.rejected.length; k++) {
        const value = receipt.rejected[k];
        if (isRecord(value) && typeof value.i === "number" && typeof value.code === "string" && !rejectedByIdx.has(value.i)) rejectedByIdx.set(value.i, value);
      }
      for (const [i, id] of receipt.ids.entries()) {
        if (typeof id !== "string") continue;
        const draft = drafts.get(id), writing = persisting.get(id);
        if (!draft && !writing) continue;
        const a = appliedByIdx.get(i);
        const r = rejectedByIdx.get(i);
        if (!a && !r) continue;
        const result: CollabSendResult = differentGeneration(receipt)
          ? { head, applied: [], rejected: [{ i: 0, code: "room_changed" }] }
          : { head: num(receipt.head) ? receipt.head : head,
          applied: a ? [{ ...a, i: 0 } as CollabSendResult["applied"][number]] : [], rejected: r ? [{ ...r, i: 0 } as CollabSendResult["rejected"][number]] : [],
        };
        if (writing) writing.result = result;
        else if (draft) {
          shownDrafts.delete(opKey(draft.op));
          emit({ k: "flushed", ops: [draft.op], result });
        }
      }
      if (receipt.reload === true) emit({ k: "resync" });
      return;
    }
    if (!validLocal(m.payload)) return;
    const p = m.payload;
    if (p.k !== "ops") { emit(p); return; }
    if (p.session === session) return;
    if (differentGeneration(p)) { readReplacement(); return; }
    cache(p.ops);
    observe(p.ops, p.head);
    emit({ ...p, origin: "window" });
    void catchUp();
  });
  if (offLocal) offs.push(offLocal);
  const offLeaving = host.onLeaving?.(() => {
    leavingUntil = Date.now() + LEAVING_MS;
    for (const keepNow of inFlight) keepNow();
  });
  if (offLeaving) offs.push(offLeaving);

  async function loadDrafts(generation?: string) {
    const rows = await outbox.read();
    // Still drain older drafts into private storage, but never overlay them on the replacement room.
    const visible = rows.filter((d) => !generation || (d.stored.roomGeneration ?? initialGeneration) === generation);
    shownDrafts.clear();
    for (const draft of visible) shownDrafts.set(opKey(draft.op), draft);
    return { count: rows.length, ops: visible.map(({ op }) => op) };
  }

  return {
    get roomGeneration() { return roomGeneration; },
    get features() { return features; },
    load: async function load(since = 0): Promise<CollabLoadResult> {
      loadedGeneration = undefined;
      await prepare();
      const denied = { head: 0, accessRemoved: true } as const;
      if (!scopeReadable) { removeAccess(); return denied; }
      const version = accessVersion;
      const recheckingAccess = accessRemoved;
      const snapshot = snapshotVersion;
      if (recheckingAccess || resetPending) since = 0;
      reading++;
      try {
        const before = Math.max(head, cacheHead);
        let r = await request<Record<string, unknown>>("GET", `${base}${qs(since ? { since } : {})}`);
        if (version !== accessVersion) return denied;
        if (since && Array.isArray(r?.ops) && differentGeneration(r)) {
          since = 0;
          r = await request<Record<string, unknown>>("GET", `${base}${qs()}`);
          if (version !== accessVersion) return denied;
        }
        const raw = isRecord(r?.doc) ? r.doc : isRecord(r?.entries) ? r : undefined;
        const ops = Array.isArray(r?.ops) ? r.ops.filter(validOp) : undefined;
        const doc = raw ? normalizeDoc(raw, room) : undefined;
        if (recheckingAccess && !doc) { schedule(); return denied; }
        if (isRecord(r)) features = Array.isArray(r.features) ? r.features.filter((f): f is string => typeof f === "string") : [];
        const next = typeof r.roomGeneration === "string" ? r.roomGeneration : undefined;
        const q = await loadDrafts(next);
        if (version !== accessVersion) return denied;
        if (resetPending && snapshot !== snapshotVersion && !closed) return load();
        const replaced = next !== undefined && next !== roomGeneration && before > 0;
        const reset = resetPending || replaced;
        const changed = !!doc && (resetPending || next !== roomGeneration);
        if (doc) {
          resetPending = false;
          if (num(r.head)) doc.head = Math.max(doc.head, r.head);
          roomGeneration = next;
          const rollback = recheckingAccess || doc.head < before || (changed && before > 0);
          covered = doc.head;
          snapshotVersion++;
          head = rollback ? doc.head : Math.max(head, doc.head);
          epochRead = num(r.restoreEpoch) ? r.restoreEpoch : undefined;
          cacheDoc(doc, rollback, changed, epochRead);
        } else if (ops) applyDelta(ops, since, r.head);
        else if (num(r?.head)) head = Math.max(head, r.head);
        if (recheckingAccess) {
          savingCache = savingCache.then(() => host.kv.delete(accessKey, ctx.workspace)).catch(() => {});
          accessRemoved = false;
        }
        loadedGeneration = (doc || ops) && next?.trim() ? next : undefined;
        online = true; retries = 0;
        if (timer) { clearTimeout(timer); timer = null; }
        if (q.count || (recheckingAccess && restorePending)) setTimeout(() => void sync(), 0);
        if (raw && !since) void checkOpen(num(r?.restoreEpoch) ? r.restoreEpoch : undefined, raw).catch(() => {});
        // Let the room adopt the snapshot before delivering a delta for changes that raced the read.
        if (catchUpRequested || (doc && covered < head)) queueMicrotask(() => void catchUp());
        return { ...(doc ? { doc } : {}), ...(ops ? { ops } : {}), head, queued: q.ops, reset, ...(changed ? { generationChanged: true as const } : {}) };
      } catch (e) {
        if (accessRemoved) { await savingCache; schedule(); return denied; }
        if (!isOffline(e)) throw e;
        online = false;
        schedule();
        await savingCache;
        const [c, q] = await Promise.all([store.load(room), loadDrafts(roomGeneration)]);
        if (accessRemoved) return denied;
        if (c.doc.head > head) head = c.doc.head;
        return { doc: c.doc, head: c.doc.head, offline: true, queued: q.ops };
      } finally {
        reading--;
        loaded = true;
      }
    },
    caughtUp: () => covered >= head ? Promise.resolve() : Promise.race([catchUp(), new Promise<void>((done) => { setTimeout(done, CAUGHT_UP_MS); })]),
    pinGeneration(ops) {
      for (const op of ops) {
        // Editing an older pending value must not retarget it to a newly opened replacement.
        const prior = shownDrafts.get(opKey(op));
        pinned.set(op, (prior ? prior.stored.roomGeneration : roomGeneration) ?? initialGeneration);
      }
    },
    async sendNow(op, current) {
      await prepare();
      // Never step in front of drafts or enter the outbox/recovery path, even if a reply is lost.
      const ready = () => online && !closed && scopeReadable && !accessRemoved && !resetPending && !syncing && !flushTimer &&
        !recovering && !restorePending && !storageBlocked && !shownDrafts.size && !persisting.size &&
        !!loadedGeneration && loadedGeneration === roomGeneration && pinned.get(op) === loadedGeneration;
      if (!ready() || (await outbox.read()).length || !ready() || !current()) {
        throw new CollabError("collab_offline", "The shared change could not be sent immediately.");
      }
      const result = await post([op]);
      accepted([op], result, false);
      return result;
    },
    async send(ops) {
      await prepare();
      // Keep the generation the user edited through a failed send and a later offline flush.
      const generation = roomGeneration, started = deletions;
      let copies: Promise<Draft[]> | undefined;
      const dropCopies = async () => {
        const drafts = await copies ?? [];
        copies = undefined;
        for (const draft of drafts) {
          if (shownDrafts.get(opKey(draft.op))?.stored.id === draft.stored.id) shownDrafts.delete(opKey(draft.op));
          // A copy that cannot be removed now is sent again later, where the portal's own check decides.
          await outbox.complete(draft, true).catch(() => {});
          kept.delete(draft.stored.id);
        }
      };
      if (online && !syncing && !(await outbox.read()).length && online && !syncing) {
        const wait = setTimeout(() => { if (!closed) goOffline(); }, SAVE_ANSWER_MS);
        const keepNow = () => { copies ??= keepCopies(ops); };
        const keep = setTimeout(keepNow, SAVE_KEEP_MS);
        inFlight.add(keepNow);
        if (Date.now() < leavingUntil) keepNow();
        try {
          const r = await post(ops);
          accepted(ops, r);
          const waited = copies, drafts = await copies ?? [];
          await dropCopies();
          // Another window opened meanwhile shows the copy as waiting to be sent: tell it how that ended.
          if (drafts.length === ops.length && !accessRemoved) relayResults(drafts, r);
          if ((waited || !online) && !accessRemoved && !closed) void sync();
          return r;
        } catch (e) {
          if (!accessRemoved) {
            if (isOffline(e)) goOffline();
            else if (isTransient(e)) flushLater(e);
            else { await dropCopies(); throw e; }
          }
        } finally { clearTimeout(wait); clearTimeout(keep); inFlight.delete(keepNow); }
      }
      const result: CollabSendResult = { head, applied: [], rejected: [] };
      let queued = false;
      let order: number;
      try { order = await outbox.reserve(ops.length); }
      catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        await dropCopies();
        return { head, applied: [], rejected: ops.map((op, i) => ({ i, code: "storage", message, retained: shownDrafts.get(opKey(op))?.op })) };
      }
      for (const [i, op] of ops.entries()) {
        const k = opKey(op);
        const prior = shownDrafts.get(k);
        const writing: { result?: CollabSendResult } = {};
        let id: string | undefined;
        try {
          const draft = await outbox.enqueue(order + i, op, prior, queuedMerge.has(op), flushTimer ? retryAt : 0, ({ stored }) => {
            id = stored.id;
            persisting.set(id, writing);
          }, pinned.get(op) ?? roomGeneration ?? initialGeneration, ctx.renew);
          if (writing.result) {
            if (shownDrafts.get(k) === prior) shownDrafts.delete(k);
            // The peer may have finished the old write while our local KV store was still saving it.
            if (started !== deletions || (generation && generation !== roomGeneration)) {
              result.rejected.push({ i, code: "room_replaced" });
              continue;
            }
            result.head = Math.max(result.head, writing.result.head);
            result.applied.push(...writing.result.applied.map((a) => ({ ...a, i })));
            result.rejected.push(...writing.result.rejected.map((r) => ({ ...r, i })));
          } else { shownDrafts.set(k, draft); queued = true; }
        } catch (e) {
          result.rejected.push({ i, code: "storage", message: e instanceof Error ? e.message : String(e), retained: shownDrafts.get(k)?.op });
        } finally {
          if (id) persisting.delete(id);
        }
      }
      // Only now that the queue holds these changes itself.
      await dropCopies();
      if (accessRemoved) await savingCache;
      else if (closed) { if (online || syncing) void sendRest(); }
      // Also while still offline: a run that has already emptied the queue may be about to say the room is live.
      else if (syncing) flushRequested = true;
      else if (online) void sync();
      return queued ? { ...result, queued: true } : result;
    },
    presence(p) {
      if (accessRemoved) return;
      host.post?.("collab.local", { room, scopeKey: scope.key, payload: { k: "presence", peer: p } satisfies WireLocal });
      if (online) void request("POST", `${base}/presence${qs()}`, p).catch(() => {});
    },
    listen(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
    reconnect() {
      if (timer) { clearTimeout(timer); timer = null; }
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
      return closed ? Promise.resolve() : sync();
    },
    async takeBack(op) {
      // A run that is under way may just be sending it.
      if (syncing) await syncing.catch(() => {});
      const k = opKey(op), draft = shownDrafts.get(k);
      if (online || syncing || closed || !draft || !(await outbox.drop(draft))) return false;
      if (shownDrafts.get(k) === draft) shownDrafts.delete(k);
      return true;
    },
    setReadable(readable) {
      const changed = scopeReadable !== readable;
      if (scopeReadable && !readable && accessRemoved) accessVersion++;
      scopeReadable = readable;
      if (!readable) removeAccess();
      else if (changed && accessRemoved) schedule();
    },
    setVisible(v) {
      visible = v;
      if (!v && timer) { clearTimeout(timer); timer = null; }
      if (v) backAgain();
    },
    close() {
      if (closed) return;
      host.post?.("collab.local", { room, scopeKey: scope.key, payload: { k: "bye", session } satisfies WireLocal });
      closed = true;
      if (shownDrafts.size && !flushTimer && (online || syncing)) void sendRest();
      if (timer) { clearTimeout(timer); timer = null; }
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
      if (recoverTimer) { clearTimeout(recoverTimer); recoverTimer = null; }
      offs.forEach((o) => { o(); });
      listeners.clear();
    },
  };
}

/** A doc from the network or a cache, with anything malformed dropped. */
function normalizeDoc(raw: Record<string, unknown>, room: string): CollabDoc<unknown, unknown> {
  const doc = emptyDoc(room);
  if (isRecord(raw.entries)) for (const [id, e] of Object.entries(raw.entries)) {
    if (!validId(id) || !isRecord(e) || !num(e.seq)) continue;
    const by = String(e.by ?? ""), at = num(e.at) ? e.at : 0;
    doc.entries[id] = e.tomb === true || e.value === undefined ? { tomb: true, seq: e.seq, by, at } : { value: e.value, seq: e.seq, by, at, ...nextFieldVersions(undefined,e.value,e.seq,e.fieldVersions) };
  }
  if (isRecord(raw.arrangement)) for (const [key, a] of Object.entries(raw.arrangement)) {
    if (!validId(key) || !isRecord(a) || !num(a.seq)) continue;
    const by = String(a.by ?? "");
    doc.arrangement[key] = a.tomb === true || a.value === undefined || a.value === null ? { tomb: true, seq: a.seq, by } : { value: a.value, seq: a.seq, by };
  }
  let head = num(raw.head) ? raw.head : 0;
  for (const r of [...Object.values(doc.entries), ...Object.values(doc.arrangement)]) if (r.seq > head) head = r.seq;
  doc.head = head;
  return doc;
}

// ------------------------------------------------------------------ the room

const newSession = (): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return `s_${c?.randomUUID ? c.randomUUID().replace(/-/g, "").slice(0, 12) : Math.random().toString(36).slice(2, 14)}`;
};
const hueOf = (id: string): number => { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0; return h % 8; };
const COLLAB_ENCODER = new TextEncoder();
const byteLength = (s: string): number => COLLAB_ENCODER.encode(s).length;

function permissionError(action: "write" | "arrange", scope: CollabScope): CollabPermissionError {
  // Removed from it, this device no longer knows its name, and the label is its id.
  const { project, workspace } = scope.label, where = project || (workspace && !workspace.endsWith(scope.workspaceId) ? workspace : "this workspace");
  const who = scope.kind === "project" ? "a project manager" : "a workspace admin";
  const text = !scope.capabilities.canRead ? `You no longer have access to ${scope.kind === "project" && !project ? "this project" : where}. Ask ${who} to add you again.`
    : action === "write"
    ? `You have view-only access to ${where} (${scope.role}). Ask ${who} for edit access.`
    : `Your role in ${where} (${scope.role}) cannot rearrange the shared layout. Ask ${who} for access, or arrange your personal view instead.`;
  return new CollabPermissionError(action, scope.role, scope.kind, text);
}

/** Lets `fork()` record where a fork came from without widening the public room interface. */
const originSetters = new WeakMap<object, (o: CollabOrigin) => Promise<void>>();

export async function createCollabRoom<T = unknown, A = unknown>(host: CollabHost, name: string, opts: CollabRoomOptions<T> = {}): Promise<CollabRoom<T, A>> {
  if (typeof name !== "string" || !COLLAB_ROOM_NAME.test(name)) {
    throw new CollabError("collab_invalid", `"${String(name).slice(0, 80)}" is not a valid room name: use 1 to 64 lower-case letters, digits, ".", "_" or "-", starting with a letter or digit.`);
  }
  /** A room forced to personal keeps the person's own copy even while the app shows a team scope. */
  const roomScope = (s: CollabScope): CollabScope => (opts.scope === "personal" && s.kind !== "personal" ? personalCollabScope(s.workspaceId, s.label) : s);
  let scope = roomScope(host.scope());
  if (opts.scope === "team" && scope.kind === "personal") throw new CollabError("collab_offline", "The team scope is not available.");
  const preview = opts.previewExisting;
  if (preview && (opts.driver || scope.kind === "personal" || !scope.capabilities.canRead ||
      !scope.capabilities.canWrite || scope.key !== preview.expected.key || scope.self?.id !== preview.expected.self?.id)) {
    throw new CollabError("collab_offline", "Mini could not safely preview this room.");
  }
  const policy = preview ? { write: [], arrange: [] } : opts.policy;
  let caps = narrowCapabilities(scope.capabilities, scope.role, policy);
  const session = newSession();
  const workspace = host.workspace?.() ?? scope.workspaceId;
  const ctx: CollabDriverContext = { room: name, scope, session, workspace, appId: host.appId?.(), renew: (op) => { rebase(op); } };
  const driver: CollabDriver = preview ? existingTeamPreviewDriver(host, ctx, preview) : opts.driver ? (typeof opts.driver === "function" ? opts.driver(ctx) : opts.driver) : scope.kind === "personal" ? personalDriver(host, ctx, opts.workerWrites) : teamDriver(host, ctx);
  const me = scope.self?.id ?? "me";
  const maxBytes = Math.max(1, Math.min(opts.maxEntryBytes ?? COLLAB_LIMITS.entryBytes, COLLAB_LIMITS.entryBytesMax));

  let doc = emptyDoc(name);
  let origin: CollabOrigin | undefined;
  let status: CollabStatus = "loading";
  let closed = false;
  /** Optimistic local writes not yet numbered, by key ("e:<id>" / "a:<key>"). Shown over `doc` until settled. */
  const pending = new Map<string, WireOp>();
  const durableDrafts = new WeakSet<WireOp>();
  /** Batched sets the portal is to merge against `base`, with the `acks` count when each was prepared. */
  const merging = new WeakMap<WireOp, number>();
  /** Per entry key, my last write the portal applied, as I sent it (not as merged), numbered by `acks`. */
  const acked = new Map<string, { value: unknown; n: number }>();
  let acks = 0;
  /** Writes whose `ifSeq` the room reads for the caller (`update` and `patch` without one); a caller's own is kept. */
  const roomRead = new WeakSet<CollabOp<T, A>>();
  /**
   * A write whose `ifSeq` the room read while my own earlier write of the entry was not stored yet: that earlier write.
   * The `ifSeq` predates it, so `rebase` moves it on once its `fate` is known (AP-15, ruling 24).
   */
  const readOver = new WeakMap<WireOp, WireOp>();
  /** The version of the entry each removal of mine was made on. */
  const takenAt = new WeakMap<WireOp, number>();
  /**
   * What became of a write of mine: the seq it was stored at as sent, or the code it was refused or not stored with.
   * One the portal merged has neither: what is stored is not what the later write was built on.
   */
  const fate = new WeakMap<WireOp, { seq?: number; code?: string }>();
  const overlayE = new Map<string, T>(), overlayA = new Map<string, A>();
  const overlayPrefix = `collab/v1/o/${scope.key}/${name}`;
  const subs = new Map<string, Set<(e: any) => void>>();
  let chain: Promise<unknown> = Promise.resolve();

  const emit = <K extends keyof CollabEvents<T, A>>(type: K, e: CollabEvents<T, A>[K]) => {
    subs.get(type)?.forEach((cb) => { try { cb(e); } catch (err) { console.error("[mini] collab listener failed", err); } });
  };

  const canRead = () => caps.canRead && status !== "access-removed" && !closed;
  const roomCaps = () => canRead() ? caps : { ...caps, canRead: false, canWrite: false, canArrange: false };
  const roomKeys = () => [
    ...Object.keys(doc.entries).map((id) => `e:${id}`), ...Object.keys(doc.arrangement).map((key) => `a:${key}`),
    ...pending.keys(), ...[...overlayE.keys()].map((id) => `e:${id}`), ...[...overlayA.keys()].map((key) => `a:${key}`),
  ];

  // ---- writes a re-send after a restore could not save: kept on this device, one per entry id or arrangement key
  const unsentKey = `collab/v1/u/${scope.key}/${name}`;
  let unsentList: CollabUnsentWrite[] = [];
  const validUnsent = (w: unknown): w is CollabUnsentWrite =>
    isRecord(w) && typeof w.id === "string" && (w.op === "set" || w.op === "del" || w.op === "arr") && typeof w.code === "string" && num(w.at);
  /** The key of a kept write: an entry and an arrangement key with the same id are different writes. */
  const unsentId = (w: Pick<CollabUnsentWrite, "op" | "id">) => `${w.op === "arr" ? "a" : "e"}:${w.id}`;
  /**
   * The saved list, read once and merged under the one in memory (a write refused since wins over its saved copy by
   * entry id or arrangement key). Every save waits for it: a refusal that lands while the room is still loading must
   * not overwrite writes kept in an earlier session. Resolves false when the saved list could not be read; nothing
   * is written then, so what is on the device stays there.
   */
  let unsentRead: Promise<boolean> | null = null;
  const readUnsent = () => unsentRead ??= scope.kind === "personal" ? Promise.resolve(true) :
    host.kv.get(unsentKey, workspace).then((saved) => {
      if (!Array.isArray(saved)) return true;
      const merged = new Map(saved.filter(validUnsent).map((w) => [unsentId(w), w]));
      for (const w of unsentList) merged.set(unsentId(w), w);
      unsentList = [...merged.values()];
      return true;
    }, (e) => { console.error("[mini] collab could not read the unsent writes kept on this device", e); return false; });
  /** kv writes of the list, one after another, so the last one stored is the latest list. True once it is stored. */
  let unsentSaving: Promise<boolean> = Promise.resolve(true);
  const saveUnsent = () => {
    unsentSaving = unsentSaving.then(readUnsent).then(async (read) => {
      if (!read) return false;
      const list = unsentList.map((w) => ({ ...w }));
      await (list.length ? host.kv.set(unsentKey, list, workspace) : host.kv.delete(unsentKey, workspace));
      return true;
    }).catch((e) => { console.error("[mini] collab could not store the unsent writes", e); return false; });
    return unsentSaving;
  };
  const unsentMessage = (n: number, stored: boolean) => !n ? "" :
    `${n} change${n === 1 ? "" : "s"} ${unsentList.some((w) => w.code === "room_changed")
      ? "could not be saved because the room was deleted or replaced." : !unsentList.every((w) => w.after) ? "made before the portal was restored could not be saved."
      : unsentList.every((w) => w.code === "conflict") ? `could not be saved, because someone changed ${n === 1 ? "it" : "them"} first.` : `could not be saved, because the change before ${n === 1 ? "it" : "them"} was not.`} ${stored
      ? `${n === 1 ? "It is" : "They are"} kept on this device until ${n === 1 ? "it is" : "they are"} sent again or discarded.`
      : `${n === 1 ? "It" : "They"} could not be stored on this device either, and ${n === 1 ? "is" : "are"} lost if the app closes.`}`;
  const emitUnsent = (stored: boolean) =>
    emit("unsent", { writes: unsentList.map((w) => ({ ...w })), message: unsentMessage(unsentList.length, stored), stored });
  /** Keep what the portal refused in a re-send after a restore, store it, and tell the app whether it is stored. */
  async function keepUnsent(ops: WireOp[], res: CollabSendResult, replay = false, after = false) {
    if (scope.kind === "personal" || !res.rejected.length) return true;
    if (replay) await readUnsent();
    const at = Date.now();
    const kept = new Map(unsentList.map((w) => [unsentId(w), w]));
    for (const r of res.rejected) {
      const op = ops[r.i];
      if (!op) continue;
      const w: CollabUnsentWrite = op.op === "arr" ? { id: op.key, op: "arr", value: op.value, code: r.code, at }
        : op.op === "set" ? { id: op.id, op: "set", value: op.value, code: r.code, at } : { id: op.id, op: "del", code: r.code, at };
      // A newer offline edit may already have been saved when the older receipt is checked.
      if (replay && (r.code === "room_changed" || r.code === "room_replaced") && kept.get(opKey(op))?.code === "room_changed") continue;
      kept.set(opKey(op), after ? { ...w, after: true } : w);
    }
    unsentList = [...kept.values()];
    return saveUnsent().then((stored) => { emitUnsent(stored); return stored; });
  }

  // ---- offline writes refused later: their promise has resolved, so the room says it; held until somebody listens
  let refusedHeld: { write: CollabRefusedWrite; /** The words in it that are this person's. */ words: string }[] = [];
  /** The words in a value that is mostly words, short enough for a notice. */
  const wordsOf = (value: unknown): string => {
    const said = isRecord(value) ? [value.text, value.title, value.name].find((v): v is string => typeof v === "string" && !!v.trim()) : undefined;
    const line = said?.replace(/\s+/g, " ").trim() ?? "", chars = [...line];
    return chars.length > 120 ? `${chars.slice(0, 119).join("").trimEnd()}…` : line;
  };
  /** `last`: nobody has listened for a while. An app that listens to `conflict` has its own words for it. */
  function tellRefused(last = false) {
    const listened = !!subs.get("refused")?.size;
    if (!refusedHeld.length || (!listened && (!last || subs.get("conflict")?.size))) return;
    const writes = refusedHeld.map((h) => h.write), words = refusedHeld.map((h) => h.words).filter(Boolean), n = writes.length, one = n === 1;
    refusedHeld = [];
    const every = (code: RegExp) => writes.every((w) => code.test(w.code)), full = writes.filter((w) => w.full).length;
    const reason = every(/conflict/) ? `: someone changed ${one ? "it" : "them"} first.` : every(/forbidden/) ? ": you can only look here now."
      : full === n ? ": there is no room left here for more." : every(/too_large/) && !full ? `: ${one ? "it is" : "they are"} too large.` : ".";
    const said = one ? wordsOf(writes[0]?.value) : "";
    const event = { writes, words: words.join("\n\n"), message: `${one ? "A change" : `${n} changes`} you made offline could not be saved${reason}${said && ` It said “${said}”.`}` };
    if (listened) emit("refused", event);
    else host.post?.("toast", { text: event.message, tone: "error", ...copyOf(words) });
  }
  const copyOf = (words: string[]) => (words.length ? { copy: words.join("\n\n") } : {});
  /** This person's words in a change, without what the entry already said. */
  const mineIn = (op: WireOp): string => {
    if (op.op !== "set") return "";
    const there = doc.entries[op.id];
    return ownWords(op.value, [op.base, there && !("tomb" in there) ? there.value : undefined]);
  };
  /** Access is taken away while changes wait. They stay on this device, where nobody sees them: say so while the words can be given back. */
  function tellStranded() {
    const ops = [...pending.values()].filter((op) => durableDrafts.has(op)), one = ops.length === 1;
    if (!ops.length || scope.kind === "personal") return;
    const words = ops.map(mineIn).filter(Boolean), said = one ? wordsOf({ text: words[0] }) : "";
    host.post?.("toast", { tone: "error", ...copyOf(words),
      text: `${one ? "A change" : `${ops.length} changes`} you made could not be sent: you no longer have access here. ${one ? "It goes" : "They go"} out if you get access again.${said && ` It said “${said}”.`}` });
  }
  function refusedLater(ops: WireOp[], res: CollabSendResult) {
    if (scope.kind === "personal") return;
    for (const { i, code, full } of res.rejected) {
      const op = ops[i];
      if (!op || code === "storage" || code === "room_changed" || code === "room_replaced") continue;
      const value = op.op === "del" ? undefined : op.value ?? undefined;
      // What is there now is what was asked for: nothing was lost.
      if (canRead() && sameData(op.op === "arr" ? arrOf(op.key) : theirsOf(op.id).value, value)) continue;
      refusedHeld.push({ words: mineIn(op), write: { id: op.op === "arr" ? op.key : op.id, op: op.op, ...(value === undefined ? {} : { value }), code, at: Date.now(), ...(full ? { full } : {}), ...(op.op === "set" && op.base !== undefined ? { base: op.base } : {}) } });
    }
    tellRefused();
    // The queue of an earlier session goes out while the app is still starting: give it time to listen.
    if (refusedHeld.length) setTimeout(() => tellRefused(true), REFUSED_WAIT_MS);
  }

  // ---- reads
  const entryOf = (id: string): CollabEntry<T> | undefined => {
    if (!canRead()) return;
    const p = pending.get(`e:${id}`);
    if (p) return p.op === "set" ? { id, value: p.value as T, seq: doc.head + 0.5, by: me, at: p.at ?? 0, pending: true } : undefined;
    const r = doc.entries[id];
    return r && !("tomb" in r) ? { id, value: r.value as T, seq: r.seq, by: r.by, at: r.at } : undefined;
  };
  const arrOf = (key: string): A | undefined => {
    if (!canRead()) return;
    const p = pending.get(`a:${key}`);
    if (p && p.op === "arr") return p.value === null ? undefined : (p.value as A);
    const r = doc.arrangement[key];
    return r && !("tomb" in r) ? (r.value as A) : undefined;
  };
  const allEntries = (): CollabEntry<T>[] => {
    const ids = new Set(Object.keys(doc.entries));
    for (const k of pending.keys()) if (k[0] === "e") ids.add(k.slice(2));
    const out: CollabEntry<T>[] = [];
    for (const id of ids) { const e = entryOf(id); if (e) out.push(e); }
    return out;
  };
  const allArrangement = (): Record<string, A> => {
    const keys = new Set(Object.keys(doc.arrangement));
    for (const k of pending.keys()) if (k[0] === "a") keys.add(k.slice(2));
    const out: Record<string, A> = {};
    for (const key of keys) { const v = arrOf(key); if (v !== undefined) out[key] = v; }
    return out;
  };
  /** What is there now, for a conflict report. `value` is undefined when the entry is gone. */
  const theirsOf = (id: string): CollabEntry<T> => {
    const r = canRead() ? doc.entries[id] : undefined;
    return { id, value: (r && !("tomb" in r) ? r.value : undefined) as T, seq: r?.seq ?? 0, by: r?.by ?? "", at: r?.at ?? 0 };
  };

  /** Tell listeners what these keys look like now. */
  function refresh(keys: Iterable<string>, originOf: CollabChangeOrigin, by?: CollabPeer) {
    const entries: CollabEntry<T>[] = [], removed: string[] = [], patch: Record<string, A | null> = {};
    let arranged = false;
    for (const k of new Set(keys)) {
      const id = k.slice(2);
      if (k[0] === "e") { const e = entryOf(id); if (e) entries.push(e); else removed.push(id); }
      else { arranged = true; patch[id] = arrOf(id) ?? null; }
    }
    if (entries.length || removed.length) emit("change", { entries, removed, origin: originOf, ...(by ? { by } : {}) });
    if (arranged) emit("arrange", { patch, origin: originOf, ...(by ? { by } : {}) });
  }

  // ---- status, throttled to 2/s towards the shell pill
  let lastStatusPost = -Infinity;
  let statusTimer: ReturnType<typeof setTimeout> | null = null;
  /** Changes kept on this device until the portal takes them. One on its way right now is not one: a count that blinks says nothing. */
  const waiting = () => {
    let n = 0;
    if (scope.kind !== "personal") for (const op of pending.values()) if (durableDrafts.has(op)) n++;
    return n;
  };
  let saidWaiting = 0;
  let heardWaiting = 0;
  const tellWaiting = () => {
    const count = waiting();
    if (closed) return;
    if (count !== saidWaiting) postStatus();
    if (count || heardWaiting) { heardWaiting = count; emit("waiting", { count }); }
  };
  // The shell already hides its collaboration pill for a closed room.
  const statusPayload = () => ({ room: name, status: status === "access-removed" ? "closed" : status, readOnly: !roomCaps().canWrite, ...((saidWaiting = waiting()) ? { waiting: saidWaiting } : {}), peers: [...peers.values()].map((p) => ({ id: p.id, name: p.name, role: p.role, hue: p.hue, ...(p.editing ? { editing: p.editing } : {}) })) });
  function postStatus() {
    if (preview || !host.post) return;
    const wait = lastStatusPost + 500 - Date.now();
    if (wait <= 0) { lastStatusPost = Date.now(); host.post("collab.status", statusPayload()); }
    else statusTimer ??= setTimeout(() => { statusTimer = null; lastStatusPost = Date.now(); host.post?.("collab.status", statusPayload()); }, wait);
  }
  function setStatus(s: CollabStatus) {
    if (closed || s === status) return;
    status = s;
    emit("status", { status });
    postStatus();
  }
  function announceAccess() {
    const current = roomCaps();
    emit("access", { capabilities: { ...current }, role: scope.role, readOnly: !current.canWrite });
    postStatus();
  }

  // ---- presence
  const presenceMs = opts.presenceMs ?? COLLAB_LIMITS.presenceMs;
  const peers = new Map<string, CollabPeer>();
  const seenAt = new Map<string, number>();
  const peerTimers = new Map<string, ReturnType<typeof setTimeout>>();
  let mine: { selection?: string[]; cursor?: CollabCursor; editing?: string; live?: Record<string, unknown> } = {};
  let visible = true;
  let beat: ReturnType<typeof setInterval> | null = null;
  let presenceTimer: ReturnType<typeof setTimeout> | null = null;
  let answerTimer: ReturnType<typeof setTimeout> | null = null;
  let lastPresence = -Infinity;
  const canBeat = () => presenceMs > 0 && !!scope.self && !!driver.presence && !closed && visible && canRead();
  const sendPresence = () => {
    if (!canBeat()) return;
    const self = scope.self;
    if (!self) return;
    lastPresence = Date.now();
    let beat: WirePresence = { session, id: self.id, name: self.name, role: scope.role, ...mine, at: Date.now() };
    // The portal refuses an oversized heartbeat whole, which would hide the cursor too: shed `live`, then the selection's tail.
    const over = () => byteLength(JSON.stringify(beat)) > COLLAB_LIMITS.presenceBytes;
    if (beat.live && over()) {
      const { live: _dropped, ...rest } = beat;
      beat = rest;
    }
    while (beat.selection?.length && over()) beat = { ...beat, selection: beat.selection.slice(0, beat.selection.length >> 1) };
    driver.presence?.(beat);
  };
  const startBeat = () => { if (!canBeat() || beat) return; sendPresence(); beat = setInterval(sendPresence, presenceMs); };
  const stopBeat = () => {
    if (beat) { clearInterval(beat); beat = null; }
    if (presenceTimer) { clearTimeout(presenceTimer); presenceTimer = null; }
    if (answerTimer) { clearTimeout(answerTimer); answerTimer = null; }
  };
  /** Somebody who just came sees who is here at once, not at each one's next beat. Not in a crowd, where everybody would answer everybody. */
  const answer = () => {
    if (answerTimer || !beat || peers.size > ANSWER_PEERS) return;
    const asked = Date.now();
    // Those who come together are answered once, and not all of the room answers in the same moment.
    answerTimer = setTimeout(() => { answerTimer = null; if (lastPresence <= asked) sendPresence(); }, Math.max(lastPresence + 1000 - asked, 100 + Math.random() * 400));
  };
  const peerDeadline = (s: string) => (seenAt.get(s) ?? 0) + COLLAB_LIMITS.peerSilenceMs;
  const armPeer = (s: string) => {
    const old = peerTimers.get(s);
    if (old) clearTimeout(old);
    if (!visible) return;
    peerTimers.set(s, setTimeout(() => peerGone(s), Math.max(0, peerDeadline(s) - Date.now())));
  };
  function peerSeen(p: WirePresence) {
    if (presenceMs <= 0 || p.session === session) return;
    const isNew = !peers.has(p.session);
    const peer: CollabPeer = { id: p.id, name: p.name, role: p.role, session: p.session, hue: hueOf(p.id), at: num(p.at) ? p.at : Date.now(), ...(Array.isArray(p.selection) ? { selection: p.selection.map(String) } : {}), ...(isRecord(p.cursor) ? { cursor: p.cursor } : {}), ...(typeof p.editing === "string" ? { editing: p.editing } : {}), ...(isRecord(p.live) ? { live: p.live } : {}) };
    peers.set(p.session, peer);
    seenAt.set(p.session, Date.now());
    armPeer(p.session);
    emit("presence", { peers: [...peers.values()], joined: isNew ? [peer] : [], left: [] });
    if (isNew) answer();
    postStatus();
  }
  function peerGone(s: string) {
    const peer = peers.get(s);
    const t = peerTimers.get(s);
    if (t) clearTimeout(t);
    peerTimers.delete(s); seenAt.delete(s);
    if (!peer || closed) return;
    peers.delete(s);
    emit("presence", { peers: [...peers.values()], joined: [], left: [peer] });
    postStatus();
  }
  const peerBySession = (s: string): CollabPeer | undefined => peers.get(s);

  // ---- incoming
  function removeRoomAccess() {
    if (status === "access-removed") return;
    const keys = roomKeys();
    const left = [...peers.values()];
    stopBeat();
    peerTimers.forEach(clearTimeout); peerTimers.clear(); seenAt.clear(); peers.clear();
    mine = {};
    tellStranded();
    doc = emptyDoc(name);
    setStatus("access-removed");
    announceAccess();
    refresh(keys, "remote");
    if (left.length) emit("presence", { peers: [], joined: [], left });
  }

  function remoteOps(ops: WireOp[], originOf: "remote" | "window", by?: CollabPeer) {
    const touched: string[] = [];
    for (const op of ops) {
      if (!validOp(op)) continue;
      if (op.op === "set" && opts.validate && opts.validate(op.id, op.value) !== null) continue;
      const k = opKey(op);
      if (applyOp(doc, op) && !pending.has(k)) touched.push(k);
    }
    refresh(touched, originOf, by);
  }

  /** Take a load result. With `announce`, listeners hear what changed against the doc we had. */
  function adopt(r: CollabLoadResult, announce: boolean) {
    if (r.accessRemoved || !caps.canRead) { removeRoomAccess(); return; }
    const regainingAccess = status === "access-removed";
    if (regainingAccess && (r.offline || !r.doc)) return;
    const before = new Map<string, number>();
    if (announce) {
      for (const [id, e] of Object.entries(doc.entries)) before.set(`e:${id}`, "tomb" in e ? -e.seq : e.seq);
      for (const [key, a] of Object.entries(doc.arrangement)) before.set(`a:${key}`, "tomb" in a ? -a.seq : a.seq);
    }
    if (r.doc) {
      const next = normalizeDoc(r.doc as unknown as Record<string, unknown>, name);
      if (opts.validate) for (const [id, e] of Object.entries(next.entries)) if (!("tomb" in e) && opts.validate(id, e.value) !== null) delete next.entries[id];
      doc = next;
    } else if (r.ops) for (const op of r.ops) if (validOp(op) && !(op.op === "set" && opts.validate && opts.validate(op.id, op.value) !== null)) applyOp(doc, op);
    if (num(r.head) && r.head > doc.head) doc.head = r.head;
    if (r.origin) origin = r.origin;
    const touched: string[] = [];
    if (r.generationChanged) {
      // Old optimistic rows must stop masking the replacement, even before their POST settles.
      touched.push(...pending.keys());
      pending.clear();
      acked.clear();
    }
    if (r.queued) {
      const queued = new Set(r.queued);
      for (const [key, op] of pending) {
        if (durableDrafts.has(op) && !queued.has(op)) { pending.delete(key); touched.push(key); }
      }
      for (const op of [...r.queued].reverse()) {
        const key = opKey(op);
        durableDrafts.add(op);
        if (!pending.has(key)) { pending.set(key, op); touched.push(key); }
      }
    }
    if (announce && r.generationChanged) emit("replaced", undefined);
    if (regainingAccess) {
      setStatus("live");
      announceAccess();
      if (announce) refresh(roomKeys(), "remote");
      startBeat();
      return;
    }
    if (announce) {
      const after = new Map<string, number>();
      for (const [id, e] of Object.entries(doc.entries)) after.set(`e:${id}`, "tomb" in e ? -e.seq : e.seq);
      for (const [key, a] of Object.entries(doc.arrangement)) after.set(`a:${key}`, "tomb" in a ? -a.seq : a.seq);
      for (const k of new Set([...before.keys(), ...after.keys()])) {
        if ((r.reset || r.generationChanged || before.get(k) !== after.get(k)) && !pending.has(k)) touched.push(k);
      }
      refresh(touched, "remote");
    }
    setStatus(r.offline ? "offline" : "live");
    tellWaiting();
  }

  let reloading: Promise<void> | null = null;
  const reload = (announce = true): Promise<void> => (reloading ??= (async () => {
    try { const r = await driver.load(0); if (!closed) adopt(r, announce); }
    catch (e) {
      if (!announce) throw e;
      if (!closed && canRead()) {
        if (!preview) console.error("[mini] collab reload failed", e);
        setStatus("offline");
      }
    }
    finally { reloading = null; }
  })());

  function onDriver(m: CollabDriverEvent) {
    if (closed) return;
    switch (m.k) {
      case "ops": if (canRead() && m.session !== session) remoteOps(m.ops, m.origin ?? "remote", peerBySession(m.session)); break;
      case "presence": if (canRead() && validPresence(m.peer)) peerSeen(m.peer); break;
      case "bye": peerGone(m.session); break;
      case "status": if (m.status === "access-removed") removeRoomAccess(); else if (canRead()) setStatus(m.status); break;
      case "resync": if (caps.canRead) void reload(); break;
      case "flushed": {
        settle(m.ops, m.result);
        if (!m.resend) refusedLater(m.ops, m.result);
        const rejected = m.resend ? m.result.rejected : m.result.rejected.filter((r) => (r.code === "room_changed" || r.code === "room_replaced"));
        if (rejected.length) {
          const saved = keepUnsent(m.ops, { ...m.result, rejected }, m.resend);
          m.waitForStorage?.(saved);
        }
        break;
      }
    }
  }

  // ---- shared writes
  function rejection(op: WireOp, code: string, theirs: CollabEntry<T>, full = false): CollabError {
    if (code === "room_replaced") return new CollabError("collab_invalid", "This shared room was deleted or replaced. Review your unsent change before applying it again.");
    if (code === "room_changed") return new CollabError("collab_invalid", "This room was deleted or replaced. Check your unsent changes.");
    if (code === NOT_STORED) return new CollabError("collab_invalid", "An earlier change to this entry was not stored, so this one, made on top of it, was not stored either.");
    if (/conflict/.test(code)) return new CollabConflictError(theirs);
    if (/forbidden/.test(code)) return permissionError(op.op === "arr" ? "arrange" : "write", scope);
    if (/too_large/.test(code)) return new CollabError("collab_too_large", full ? FULL_WORDS : "The portal refused this change: it is too large.");
    return new CollabError("collab_invalid", `The portal refused this change (${code}).`);
  }

  /** Fold a send result into the doc. Returns one error (or null) per op. */
  function settle(ops: WireOp[], res: CollabSendResult): (CollabError | null)[] {

    const errors: (CollabError | null)[] = ops.map(() => null);
    const applied = new Map(res.applied.map((a) => [a.i, a]));
    const rejected = new Map(res.rejected.map((r) => [r.i, r]));
    const stale: string[] = [];
    ops.forEach((op, i) => {
      const k = opKey(op);
      const isMine = pending.get(k) === op;
      const accepted = applied.get(i);
      if (accepted !== undefined) {
        const seq = accepted.seq;
        op.seq = seq;
        // My own entry says when the portal took it, as everybody else's copy of it does, not what this device's clock said.
        if (op.op !== "arr" && num(accepted.at)) op.at = accepted.at;
        if (op.op === "set") acked.set(k, { value: op.value, n: ++acks });
        // A removed entry is compared at 0 from then on (`liveSeq`), so a write read over my remove expects 0.
        fate.set(op, accepted.value !== undefined ? {} : { seq: op.op === "del" ? 0 : seq });
        if (op.op === "set" && accepted.value !== undefined) op.value = accepted.value;
        // A later edit of this key made while this one was in flight waits in the queue on this one's base: move it on.
        const next = pending.get(k);
        if (next && next !== op) rebase(next);
        const won = applyOp(doc, op, me);
        // An exact set also changes visible metadata from tentative to a confirmed sequence even when its value is identical.
        // Merged writes retain the older notification behavior; this matters for strict reviewed changes.
        if (isMine) { pending.delete(k); if (!won || accepted.value !== undefined || (opts.notifySetConfirmation && op.op === "set" && op.base === undefined)) stale.push(k); }
        return;
      }
      const r = rejected.get(i);
      if (!r) { if (res.queued) durableDrafts.add(op); return; } // queued: stays pending
      fate.set(op, { code: r.code });
      if (isMine) { pending.delete(k); stale.push(k); }
      if (r.code === "storage") {
        if (isMine && r.retained) { pending.set(k, r.retained); durableDrafts.add(r.retained); }
        errors[i] = new CollabError("collab_offline", `Could not save the offline change${r.message ? `: ${r.message}` : "."}`);
        return;
      }
      if (op.op === "arr") { errors[i] = rejection(op, r.code, theirsOf("")); return; }
      const cur = r.current;
      if (isRecord(cur) && num(cur.seq)) {
        const by = String(cur.by ?? ""), at = num(cur.at) ? cur.at : 0;
        // What a teammate's own copy of the app wrote is checked here as it is on every other way in.
        applyOp(doc, cur.tomb === true || cur.value === undefined || (opts.validate && opts.validate(op.id, cur.value) !== null) ? { op: "del", id: op.id, seq: cur.seq, by, at } : { op: "set", id: op.id, value: cur.value, seq: cur.seq, by, at });
      }
      const theirs = theirsOf(op.id);
      errors[i] = rejection(op, r.code, theirs, r.full);
      if (canRead()) emit("conflict", { id: op.id, mine: (op.op === "set" ? op.value : undefined) as T, theirs });
    });
    if (num(res.head) && res.head > doc.head) doc.head = res.head;
    refresh(stale, "remote");
    tellWaiting();
    return errors;
  }

  function mapSendError(e: unknown, op: WireOp): unknown {
    // Personal rooms only talk to kv: its failures (a workspace guard, a full disk) are not portal answers.
    if (e instanceof CollabError || !(e instanceof MiniApiError) || scope.kind === "personal") return e;
    if (e.status === 403) return permissionError(op.op === "arr" ? "arrange" : "write", scope);
    if (e.status === 409) return new CollabConflictError(theirsOf(op.op === "arr" ? "" : op.id));
    if (e.status === 413) return new CollabError("collab_too_large", isFull(e) ? FULL_WORDS : "This change is too large for the room.", e.detail);
    return e;
  }

  /**
   * Just before a write goes out, bring it up to date with my own earlier write of the entry, which it was made on top of.
   * Returns the code to refuse it with, unsent, when that earlier write was refused or not stored.
   */
  function rebase(op: WireOp): string | undefined {
    // An `ifSeq` the room read before my earlier write was stored (0 for a create still in flight, AP-15) would refuse
    // this write as a conflict with myself. Stored as sent, the earlier write is what this one expects: compare against
    // its seq, so anyone else's write after it is still caught. Merged by a portal, what is stored is not only mine, so
    // the old `ifSeq` stays and the portal merges or refuses. Refused or not stored, nothing this write was built on is
    // there: it is not applied over nothing.
    const prior = readOver.get(op);
    const was = prior && fate.get(prior);
    if (was?.code !== undefined) return was.code;
    if (op.op === "arr") return undefined;
    if (was?.seq !== undefined) op.ifSeq = was.seq;
    // A merging set: an earlier write of the key the portal applied after this one was prepared is part of what the
    // portal holds, and this one was built on it, so it is the base.
    const since = merging.get(op);
    const last = acked.get(opKey(op));
    if (op.op === "set" && since !== undefined && last && last.n > since) op.base = last.value;
    return undefined;
  }

  /** Send a part, except the writes `rebase` refuses: those come back as refused, in their places, and are kept unsent. */
  async function sendPart(part: WireOp[]): Promise<CollabSendResult> {
    const refused = new Map<number, string>();
    part.forEach((op, i) => { const code = rebase(op); if (code !== undefined) refused.set(i, code); });
    if (!refused.size) return driver.send(part);
    // Each sent op with its place in `part`, so the receipt's indexes map back.
    const sent = part.flatMap((op, i) => (refused.has(i) ? [] : [{ op, i }]));
    const res: CollabSendResult = sent.length ? await driver.send(sent.map((s) => s.op)) : { head: doc.head, applied: [], rejected: [] };
    const place = (i: number) => sent[i]?.i ?? -1;
    const mine: CollabSendResult["rejected"] = [...refused].map(([i, code]) => ({ i, code }));
    keepUnsent(part, { head: res.head, applied: [], rejected: mine }, false, true);
    return {
      ...res,
      applied: res.applied.map((a) => ({ ...a, i: place(a.i) })),
      rejected: [...res.rejected.map((r) => ({ ...r, i: place(r.i) })), ...mine],
    };
  }

  /** Show the ops at once, then send them in order behind any earlier write. */
  function commit(wire: WireOp[], immediate?: () => boolean): Promise<(CollabError | null)[]> {
    driver.pinGeneration?.(wire);
    const now = Date.now();
    // Bind the edit before it waits behind an earlier request.
    for (const op of wire) {
      op.by = me;
      if (op.op !== "arr") op.at = now;
      pending.set(opKey(op), op);
    }
    refresh(wire.map(opKey), "local");
    const run = chain.then(async () => {
      const errors: (CollabError | null)[] = wire.map(() => null);
      for (let at = 0; at < wire.length; at += COLLAB_LIMITS.opsPerRequest) {
        const part = wire.slice(at, at + COLLAB_LIMITS.opsPerRequest);
        let res: CollabSendResult;
        try {
          if (closed) throw new CollabClosedError(`The room "${name}" was closed before this change was sent.`);
          if (immediate) {
            const op = part[0];
            if (!driver.sendNow || !op || op.op === "arr") throw new CollabError("collab_invalid", "Immediate writes are unavailable.");
            const current = () => !closed && status === "live" && caps.canWrite && canRead() && pending.get(opKey(op)) === op &&
              liveSeq(doc.entries[op.id]) === op.ifSeq && immediate();
            if (!current()) throw new CollabError("collab_invalid", "The shared entry is no longer current.");
            res = await driver.sendNow(op, current);
            const receipt = res.applied[0] ?? res.rejected[0];
            if (res.queued || res.applied.length + res.rejected.length !== 1 || receipt?.i !== 0) {
              throw new CollabError("collab_offline", "The shared change was not confirmed.");
            }
          } else res = await sendPart(part);
          const stale = res.rejected.filter((r) => (r.code === "room_changed" || r.code === "room_replaced"));
          if (stale.length) {
            if (!immediate) await keepUnsent(part, { ...res, rejected: stale });
            if (!closed && canRead()) void reload();
          }
        } catch (e) {
          // Nothing was stored: take the optimistic values back so the view shows what is really there.
          const back: string[] = [];
          for (const op of wire.slice(at)) {
            fate.set(op, { code: NOT_STORED });
            const k = opKey(op);
            if (pending.get(k) === op) { pending.delete(k); back.push(k); }
          }
          if (!closed) refresh(back, "local");
          throw mapSendError(e, part[0]!);
        }
        if (closed) continue;
        settle(part, res).forEach((e, i) => { errors[at + i] = e; });
      }
      return errors;
    });
    chain = run.catch(() => {});
    return run;
  }

  const guardClosed = () => { if (closed) throw new CollabClosedError(`The room "${name}" is closed.`); };
  const guardRead = () => { if (!canRead()) throw new CollabError("collab_forbidden", `Access to the room "${name}" was removed.`); };
  function checkValue(id: unknown, value: unknown, what = "Entry") {
    if (!validId(id)) throw new CollabError("collab_invalid", `${what} ids are strings of 1 to 256 characters.`);
    const reason = opts.validate ? opts.validate(id, value) : null;
    if (reason !== null && reason !== undefined) throw new CollabError("collab_invalid", `"${id}" was refused: ${reason}`);
    let json: string | undefined;
    try { json = JSON.stringify(value); } catch { json = undefined; }
    if (json === undefined) throw new CollabError("collab_invalid", `The value of "${id}" cannot be stored: it must be JSON.`);
    json = wholeChars(json);
    const size = byteLength(json);
    if (size > maxBytes) throw new CollabError("collab_too_large", `"${id}" is ${size} bytes; the limit for one entry is ${maxBytes}.`, { size, limit: maxBytes });
    return JSON.parse(json) as unknown;
  }

  /** Every guard, in order, for every op, before anything is shown or sent: closed → permission → validate → size. */
  function prepare(ops: CollabOp<T, A>[]): WireOp[] {
    guardClosed();
    guardRead();
    if (!Array.isArray(ops)) throw new CollabError("collab_invalid", "batch() takes an array of ops.");
    for (const op of ops) {
      const action = isRecord(op) && op.op === "arr" ? "arrange" : "write";
      if (action === "write" ? !caps.canWrite : !caps.canArrange) throw permissionError(action, scope);
    }
    const wire: WireOp[] = ops.map((op) => {
      if (op.op === "arr") {
        if (!validId(op.key)) throw new CollabError("collab_invalid", "Arrangement keys are strings of 1 to 256 characters.");
        if (op.value === null || op.value === undefined) return { op: "arr", key: op.key, value: null };
        let json: string | undefined;
        try { json = JSON.stringify(op.value); } catch { json = undefined; }
        if (json === undefined) throw new CollabError("collab_invalid", `The arrangement value of "${op.key}" must be JSON.`);
        if (byteLength(json) > maxBytes) throw new CollabError("collab_too_large", `The arrangement value of "${op.key}" is over the ${maxBytes} byte limit.`);
        return { op: "arr", key: op.key, value: JSON.parse(json) };
      }
      if (op.ifSeq !== undefined && !num(op.ifSeq)) throw new CollabError("collab_invalid", "ifSeq must be a number.");
      if (op.op === "set" && op.base !== undefined && op.ifSeq === undefined) {
        // While an earlier edit of this key is unacknowledged, the caller's base already holds it.
        // Start from that edit's base, which `rebase` moves on if the edit lands
        // first (an offline queue may instead replace it, and then it never lands).
        const prior = pending.get(`e:${op.id}`);
        const chained = prior?.op === "set" && prior.base !== undefined ? prior : undefined;
        const set: WireOp = { op: "set", id: op.id, value: checkValue(op.id, op.value), base: chained ? chained.base : checkValue(op.id, op.base), ifSeq: chained?.ifSeq ?? liveSeq(doc.entries[op.id]) };
        merging.set(set, acks);
        queuedMerge.add(set);
        if (prior) readOver.set(set, prior);
        return set;
      }
      if (op.op === "set") {
        // "Only where nothing stands", said of an entry that my own removal took away, still waiting to be stored (Undo without a
        // connection): it goes by the version the removal was made on, so somebody else's change since is still a conflict.
        const waiting = pending.get(`e:${op.id}`), gone = op.ifSeq === 0 && waiting?.op === "del" ? waiting : undefined;
        const ifSeq = gone ? takenAt.get(gone) ?? op.ifSeq : op.ifSeq;
        const set: WireOp = { op: "set", id: op.id, value: checkValue(op.id, op.value), ...(op.base !== undefined ? {base:checkValue(op.id,op.base)} : {}), ...(ifSeq !== undefined ? { ifSeq } : {}) };
        // The room read this `ifSeq` (`update`, `patch`): it predates my own write of the entry still unstored, if any.
        const prior = roomRead.has(op) || gone ? waiting : undefined;
        if (prior) readOver.set(set, prior);
        return set;
      }
      if (op.op !== "del" || !validId(op.id)) throw new CollabError("collab_invalid", 'Each op is {op: "set" | "del" | "arr", …} with a string id or key.');
      const del: WireOp = { op: "del", id: op.id, ...(op.ifSeq !== undefined ? { ifSeq: op.ifSeq } : {}) };
      // Read by the room (`remove` with `seen`) before my own change of the entry is stored: it goes by what that one becomes.
      const before = roomRead.has(op) ? pending.get(`e:${op.id}`) : undefined;
      if (before) readOver.set(del, before);
      takenAt.set(del, liveSeq(doc.entries[op.id]));
      return del;
    });
    // Compare-and-set against what we know: a stale `ifSeq` never leaves this device, unless the portal is to merge it.
    for (const op of wire) {
      if (op.op === "arr" || op.ifSeq === undefined || merging.has(op) || op.ifSeq === liveSeq(doc.entries[op.id])) continue;
      const theirs = theirsOf(op.id);
      emit("conflict", { id: op.id, mine: (op.op === "set" ? op.value : undefined) as T, theirs });
      throw new CollabConflictError(theirs);
    }
    return wire;
  }

  /** What `seen` goes by. It takes the place of my own change that waits, so it is what that one was made from. One I just added goes by what becomes of that. */
  function asSeen(op: CollabOp<T, A> & { op: "del" }): CollabOp<T, A> {
    const mine = pending.get(`e:${op.id}`), at = (mine?.op === "set" && durableDrafts.has(mine) ? mine.ifSeq : undefined) ?? liveSeq(doc.entries[op.id]);
    const del: CollabOp<T, A> = { op: "del", id: op.id, ...(at || mine ? { ifSeq: at } : {}) };
    if (at || mine) roomRead.add(del);
    return del;
  }

  async function run(ops: CollabOp<T, A>[], onApplied?: (index: number, seq: number) => void, onRefused?: (index: number, error: Error) => void): Promise<WireOp[]> {
    const wire = prepare(ops);
    if (!wire.length) return wire;
    try {
      const errors = await commit(wire);
      // Whoever writes their own entry and then looks who was first ("I'll do it") sees everyone that came before them.
      await driver.caughtUp?.();
      if (onRefused) errors.forEach((e, i) => { if (e) onRefused(i, e); });
      const first = errors.find((e) => e !== null);
      if (first && !onRefused) throw first;
      return wire;
    } finally {
      // settle() assigns a sequence only on acknowledgement. The visible room can already
      // contain another writer's edit or a newer optimistic value by the time we get here.
      if (onApplied) wire.forEach((op, i) => { if (num(op.seq)) onApplied(i, op.seq); });
    }
  }
  /** One set. Without an `ifSeq` from the caller, the room reads it here, and `rebase` may move it on (`roomRead`);
   *  a `merge` set instead goes without one, and the portal merges it from `base`. */
  async function write(id: string, value: T, ifSeq: number | undefined, base: T | undefined, merge = false): Promise<CollabEntry<T>> {
    const op: CollabOp<T, A> = { op: "set", id, value, ...(merge ? {} : { ifSeq: ifSeq ?? liveSeq(doc.entries[id]) }), ...(base !== undefined ? { base } : {}) };
    if (ifSeq === undefined && !merge) roomRead.add(op);
    const [w] = await run([op]);
    guardRead();
    const wireSeq = w?.seq;
    const numbered = num(wireSeq);
    return { id, value: (w as { value: T }).value, seq: num(wireSeq) ? wireSeq : doc.head + 0.5, by: me, at: (w as { at?: number }).at ?? Date.now(), ...(numbered ? {} : { pending: true as const }) };
  }
  const asResult = async <V>(p: Promise<V>): Promise<CollabResult<V>> => {
    try { return { ok: true, value: await p }; }
    catch (e) {
      if (e instanceof CollabError) return { ok: false, error: e };
      const offline = e instanceof MiniApiError && (e.code === "network_error" || e.code === "timeout");
      return { ok: false, error: new CollabError(offline ? "collab_offline" : "collab_invalid", e instanceof Error ? e.message : String(e), e) };
    }
  };

  // ---- personal overlay (never reaches a driver)
  const overlaySet = (ns: "e" | "a", key: string, value: unknown) => host.kv.set(`${overlayPrefix}/${ns}/${key}`, { value }, workspace);
  const overlayDrop = (ns: "e" | "a", key: string) => host.kv.delete(`${overlayPrefix}/${ns}/${key}`, workspace);
  const overlayEntry = (id: string): CollabEntry<T> => { const shared = entryOf(id); return { id, value: overlayE.get(id) as T, seq: shared?.seq ?? 0, by: me, at: shared?.at ?? 0 }; };
  /** The view changed for this person only: tell listeners with the entry as `view()` now shows it. */
  function overlayChanged(ids: string[]) {
    if (!canRead()) return;
    const entries: CollabEntry<T>[] = [], removed: string[] = [];
    for (const id of ids) { if (overlayE.has(id)) entries.push(overlayEntry(id)); else { const e = entryOf(id); if (e) entries.push(e); else removed.push(id); } }
    if (entries.length || removed.length) emit("change", { entries, removed, origin: "local" });
  }

  const room: CollabRoom<T, A> = {
    name,
    get scope() { return scope; },
    get capabilities() { return { ...roomCaps() }; },
    get readOnly() { return !roomCaps().canWrite; },
    get status() { return status; },
    get origin() { return origin; },
    get features() { return driver.features ?? []; },

    get: entryOf,
    removedBy(id) { const r = canRead() ? doc.entries[id] : undefined; return r && "tomb" in r && !entryOf(id) ? { by: r.by, at: r.at } : undefined; },
    versions(id) {const row:unknown=canRead()?doc.entries[id]:undefined;return isRecord(row)?readVersions(row.fieldVersions):{};},
    entries: allEntries,
    arrangement: allArrangement,
    view() {
      if (!canRead()) return { entries: [], arrangement: {} };
      const entries = allEntries().map((e) => (overlayE.has(e.id) ? overlayEntry(e.id) : e));
      const shared = new Set(entries.map((e) => e.id));
      for (const id of overlayE.keys()) if (!shared.has(id)) entries.push(overlayEntry(id));
      return { entries, arrangement: { ...allArrangement(), ...Object.fromEntries(overlayA) } };
    },

    async update(id, value, o) {
      // A base without an `ifSeq` asks the portal to merge (no compare-and-set here).
      return write(id, value, o?.ifSeq, o?.base, o?.base !== undefined && o?.ifSeq === undefined);
    },
    async patch(id, fields, base) {
      guardRead();
      const current = entryOf(id);
      if (!isRecord(base) || !isRecord(current?.value) || !isRecord(fields)) throw new CollabError("collab_invalid", "Field edits need an object entry.");
      const mine = { ...base, ...fields };
      const merged = mergeFields(base, mine, current.value);
      if (!merged.ok) { emit("conflict", {id, mine: mine as T, theirs: current}); throw new CollabConflictError(current); }
      // Expect what the room holds: `current.seq` is a placeholder while my own write of the entry is unstored.
      return write(id, merged.value as T, undefined, current.value);
    },
    async remove(id, o) {
      const op = { op: "del" as const, id, ...(o?.ifSeq !== undefined ? { ifSeq: o.ifSeq } : {}) };
      await run([o?.seen ? asSeen(op) : op]);
    },
    async arrange(patch) {
      guardClosed();
      guardRead();
      if (!caps.canArrange) throw permissionError("arrange", scope);
      if (!isRecord(patch)) throw new CollabError("collab_invalid", "arrange() takes an object of key → value (null removes a key).");
      await run(Object.entries(patch).map(([key, value]) => ({ op: "arr" as const, key, value: value as A | null })));
    },
    async batch(ops, options) { await run(Array.isArray(ops) ? ops.map((o) => (isRecord(o) && o.op === "del" && o.seen ? asSeen(o) : o)) : ops, options?.onApplied, options?.onRefused); },
    async writeNow(op, current) {
      const wire = prepare([op]), change = wire[0];
      if (scope.kind === "personal" || !driver.sendNow || !change || change.op === "arr" ||
        (change.op === "set" && change.base !== undefined) || !change.ifSeq || !Number.isSafeInteger(change.ifSeq) ||
        pending.has(opKey(change)) || status !== "live" || !current()) {
        throw new CollabError("collab_invalid", "An immediate change needs an online team entry at its exact revision.");
      }
      const [error] = await commit(wire, current);
      if (error) throw error;
      if (!change.seq) throw new CollabError("collab_offline", "The shared change was not confirmed.");
      return change.seq;
    },
    tryUpdate: (id, value) => asResult(room.update(id, value)),
    tryArrange: (patch) => asResult(room.arrange(patch)),

    personal: {
      async set(id, value) {
        guardClosed();
        const clean = checkValue(id, value) as T;
        await overlaySet("e", id, clean);
        overlayE.set(id, clean);
        overlayChanged([id]);
      },
      async clear(id) {
        guardClosed();
        if (id !== undefined) {
          if (!overlayE.has(id)) return;
          await overlayDrop("e", id);
          overlayE.delete(id);
          overlayChanged([id]);
          return;
        }
        const ids = [...overlayE.keys()], keys = [...overlayA.keys()];
        await Promise.all([...ids.map((k) => overlayDrop("e", k)), ...keys.map((k) => overlayDrop("a", k))]);
        overlayE.clear(); overlayA.clear();
        overlayChanged(ids);
        if (keys.length && canRead()) emit("arrange", { patch: Object.fromEntries(keys.map((k) => [k, arrOf(k) ?? null])), origin: "local" });
      },
      async arrange(patch) {
        guardClosed();
        if (!isRecord(patch)) throw new CollabError("collab_invalid", "personal.arrange() takes an object of key → value (null removes a key).");
        const out: Record<string, A | null> = {};
        for (const [key, value] of Object.entries(patch)) {
          if (!validId(key)) throw new CollabError("collab_invalid", "Arrangement keys are strings of 1 to 256 characters.");
          if (value === null || value === undefined) { await overlayDrop("a", key); overlayA.delete(key); out[key] = arrOf(key) ?? null; }
          else { const clean = clone(value) as A; await overlaySet("a", key, clean); overlayA.set(key, clean); out[key] = clean; }
        }
        if (canRead() && Object.keys(out).length) emit("arrange", { patch: out, origin: "local" });
      },
      has: (id) => overlayE.has(id),
    },

    async fork(forkName) {
      guardClosed();
      guardRead();
      const target = forkName ?? `${name.slice(0, 59)}.fork`;
      const { driver: _driver, policy: _policy, ...rest } = opts;
      const fork = await createCollabRoom<T, A>(host, target, { ...rest, scope: "personal" });
      try {
        guardRead();
        const source = allEntries(), keep = new Set(source.map((e) => e.id)), layout = allArrangement();
        const ops: CollabOp<T, A>[] = [
          ...fork.entries().filter((e) => !keep.has(e.id)).map((e) => ({ op: "del" as const, id: e.id })),
          ...source.map((e) => ({ op: "set" as const, id: e.id, value: e.value })),
          ...Object.keys(fork.arrangement()).filter((k) => !(k in layout)).map((key) => ({ op: "arr" as const, key, value: null })),
          ...Object.entries(layout).map(([key, value]) => ({ op: "arr" as const, key, value })),
        ];
        await fork.batch(ops);
        const base = fork.entries().reduce((m, e) => Math.max(m, e.seq), 0);
        await originSetters.get(fork)?.({ scopeKey: scope.key, room: name, head: doc.head, base, at: Date.now() });
      } catch (e) { fork.close(); throw e; }
      return fork;
    },
    unsent() { return unsentList.map((w) => ({ ...w })); },
    waiting() {
      if (!canRead() || scope.kind === "personal") return [];
      return [...pending.values()].flatMap((op): CollabWaitingWrite[] => {
        if (op.op === "arr" || !durableDrafts.has(op)) return [];
        const was = theirsOf(op.id).value as unknown;
        return [{ id: op.id, op: op.op, ...(op.op === "set" ? { value: op.value } : {}), ...(was === undefined ? {} : { was }), at: op.at ?? 0 }];
      }).sort((a, b) => a.at - b.at);
    },
    async takeBack(id) {
      guardClosed();
      const k = `e:${id}`, op = pending.get(k);
      if (!op || !durableDrafts.has(op) || !driver.takeBack || !(await driver.takeBack(op))) return false;
      if (pending.get(k) === op) { pending.delete(k); refresh([k], "local"); tellWaiting(); }
      return true;
    },
    async discardUnsent(writes) {
      // Matched on the unsent key, not the bare id (final review B-2); a plain string is an entry id.
      const drop = writes ? new Set(writes.map((w) => unsentId(typeof w === "string" ? { op: "set", id: w } : w))) : null;
      const next = drop ? unsentList.filter((w) => !drop.has(unsentId(w))) : [];
      if (next.length === unsentList.length) return;
      unsentList = next;
      emitUnsent(await saveUnsent());
    },
    diffFromOrigin() {
      const o = origin;
      return o ? allEntries().filter((e) => e.seq > o.base).map((e) => ({ id: e.id, value: e.value })) : [];
    },
    async adopt(entries) {
      guardClosed();
      guardRead();
      if (!caps.canWrite) throw permissionError("write", scope);
      if (!Array.isArray(entries)) throw new CollabError("collab_invalid", "adopt() takes an array of {id, value}.");
      await run(entries.map((e) => ({ op: "set" as const, id: e.id, value: e.value })));
    },

    presence: () => [...peers.values()],
    freshPresence() {
      const now = Date.now();
      return [...peers.values()].filter(p => peerDeadline(p.session) > now);
    },
    setPresence(p) {
      if (closed || !isRecord(p)) return;
      const next = { ...mine };
      if (p.selection !== undefined) next.selection = p.selection.map(String);
      if (p.cursor === null) delete next.cursor; else if (p.cursor !== undefined) next.cursor = p.cursor;
      if (p.editing === null) delete next.editing; else if (p.editing !== undefined) next.editing = p.editing;
      if (p.live === null) delete next.live; else if (isRecord(p.live)) next.live = clone(p.live);
      mine = next;
      if (!canBeat()) return;
      // At most 10 a second: cursors move far faster than anyone needs to see.
      const wait = lastPresence + 100 - Date.now();
      if (wait <= 0) sendPresence();
      else presenceTimer ??= setTimeout(() => { presenceTimer = null; sendPresence(); }, wait);
    },

    subscribe(type, cb) {
      const set = subs.get(type) ?? new Set();
      if (!subs.has(type)) subs.set(type, set);
      set.add(cb);
      if (type === "refused" && refusedHeld.length) queueMicrotask(() => tellRefused());
      return () => { set.delete(cb); };
    },
    close() {
      if (closed) return;
      stopBeat();
      peerTimers.forEach(clearTimeout); peerTimers.clear();
      if (statusTimer) { clearTimeout(statusTimer); statusTimer = null; }
      offScope(); offVisibility?.(); offDriver();
      try { driver.close(); } catch (e) { console.error("[mini] collab driver close failed", e); }
      status = "closed";
      closed = true;
      peers.clear(); pending.clear();
      emit("status", { status });
      if (!preview) host.post?.("collab.status", statusPayload());
      subs.clear();
    },
  };

  originSetters.set(room, async (o) => { if (!driver.setOrigin) return; await driver.setOrigin(o); origin = o; });

  const offDriver = driver.listen(onDriver);
  // I4: a different scope key means a different room. Same key: only the access may have changed.
  const offScope = host.onScope((s) => {
    if (closed) return;
    const next = roomScope(s);
    if (next.key !== scope.key) { room.close(); return; }
    const nextCaps = narrowCapabilities(next.capabilities, next.role, policy);
    const changed = next.role !== scope.role || nextCaps.canRead !== caps.canRead || nextCaps.canWrite !== caps.canWrite || nextCaps.canArrange !== caps.canArrange;
    scope = next; caps = nextCaps;
    driver.setReadable?.(caps.canRead);
    if (!caps.canRead) removeRoomAccess();
    else if (status === "access-removed") void reload();
    else if (changed) announceAccess();
  });
  const offVisibility = host.onVisibility?.((v) => {
    if (closed || v === visible) return;
    visible = v;
    driver.setVisible?.(v);
    if (v) { startBeat(); for (const s of peers.keys()) armPeer(s); }
    else { stopBeat(); peerTimers.forEach(clearTimeout); peerTimers.clear(); } // idle is free: no timers while hidden
  });

  try {
    if (!caps.canRead) { driver.setReadable?.(false); removeRoomAccess(); }
    const readOverlay = async () => {
      for (const [k, v] of await readKvPrefix(host.kv, `${overlayPrefix}/`, workspace)) {
        const rest = k.slice(overlayPrefix.length + 1);
        if (!isRecord(v) || v.value === undefined) continue;
        if (rest.startsWith("e/")) overlayE.set(rest.slice(2), v.value as T);
        else if (rest.startsWith("a/")) overlayA.set(rest.slice(2), v.value as A);
      }
    };
    // The saved unsent list is merged with any refusal that landed meanwhile (`readUnsent`), never replaced by it.
    await Promise.all([caps.canRead ? reload(false) : undefined, preview ? undefined : readOverlay(), preview ? undefined : readUnsent()]);
    if (preview && room.status !== "live") throw new CollabError("collab_offline", "Mini could not safely preview this room.");
    if (closed) throw new CollabClosedError(`The room "${name}" was closed while it was loading.`);
  } catch (e) {
    room.close();
    throw e;
  }
  startBeat();
  return room;
}

// ------------------------------------------------------------------ mini.collab

/** What `makeCollab` needs from `createMini` beside the host caller: the init info and the bridge. */
export interface CollabAccess {
  /** The init info; throws `not_ready` before `mini.ready()`. */
  init(): InitInfo;
  /** Listen for a shell → app bridge message. May be called before the bridge exists. */
  onBridge(type: string, cb: (m: Envelope) => void): void;
  post(type: string, payload: Record<string, unknown>): void;
  request(type: string, payload: Record<string, unknown>, timeoutMs?: number): Promise<Record<string, unknown>>;
  hostEvent(type: string, cb: (e: MiniEvent) => void): () => void;
  onVisibility(cb: (visible: boolean) => void): () => void;
}

export function makeCollab(c: CapCaller, a: CollabAccess): MiniCollab {
  const { scope, refine, host } = createCollabScopeState(c, a);
  return {
    scope,
    onScope: host.onScope,
    async room(name, opts) {
      a.init();
      await refine();
      return createCollabRoom(host, name, opts);
    },
    setMode(mode) {
      a.init();
      a.post("collab.mode", { mode });
    },
    who(opts = {}) {
      a.init();
      a.post("collab.who", { ...(opts.item ? { item: opts.item.slice(0, 120) } : {}), ...(opts.ask ? { ask: true } : {}) });
    },
    away({ from, to, words, cover }) {
      a.init();
      a.post("collab.away", { from, to, ...(words ? { words: words.slice(0, 120) } : {}), ...(cover ? { cover: { id: cover.id, name: cover.name.slice(0, 120) } } : {}) });
    },
    keeps(name, waiting) {
      a.init();
      a.post("collab.keeps", { room: name, waiting });
    },
  };
}

/** A conservative three-way line merge. Overlapping changes require a person to choose. */
export function mergeText(base: string, mine: string, theirs: string): string | null {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  const lines = base.split("\n");
  const edit = (text: string) => {
    const next = text.split("\n"); let start=0, end=lines.length, finish=next.length;
    while(start<end && start<finish && lines[start]===next[start])start++;
    while(end>start && finish>start && lines[end-1]===next[finish-1]){end--;finish--;}
    return {start,end,lines:next.slice(start,finish)};
  };
  const a=edit(mine), b=edit(theirs);
  if (a.end>b.start && b.end>a.start || a.start===b.start) return null;
  const result=[...lines];
  for(const e of [a,b].sort((x,y)=>y.start-x.start))result.splice(e.start,e.end-e.start,...e.lines);
  return result.join("\n");
}
export function mergeFields(base: Record<string, unknown>, mine: Record<string, unknown>, theirs: Record<string, unknown>): {ok:true;value:Record<string, unknown>} | {ok:false;fields:string[]} {
  const value:Record<string,unknown>={}, conflicts:string[]=[];
  const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
  for(const key of new Set([...Object.keys(base),...Object.keys(mine),...Object.keys(theirs)])) {
    const b=base[key],m=mine[key],t=theirs[key];
    if(equal(m,t)||equal(b,t))value[key]=m;
    else if(equal(b,m))value[key]=t;
    else if(typeof b==="string"&&typeof m==="string"&&typeof t==="string") {const text=mergeText(b,m,t);if(text===null)conflicts.push(key);else value[key]=text;}
    else conflicts.push(key);
  }
  return conflicts.length?{ok:false,fields:conflicts}:{ok:true,value};
}
