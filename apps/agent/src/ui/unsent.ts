// Unsent messages that must outlive a view: a new chat's draft and chips, a held draft waiting for its chat, a failed
// first message, and the chips of a chat's unsent draft. One storage value holds them all and every view shares it, so
// each change is a compare-and-swap, and each record names the view that owns it (with a lease that view keeps renewing):
// a record owned by a live view is never offered to, restored or discarded by another one. A record lives until what it
// holds is sent or discarded; when a view goes, what it owned is released (unowned) for the next view to restore, except
// records of runs still going on after it (`close`'s `retain`), which it keeps until those runs are done.
//
// Fencing: every record carries a generation (`gen`) that each change of owner bumps (a claim, a take-over, a release).
// A view writes, renews, releases or removes a record only while storage still has it at the generation this view last
// wrote or claimed (`held`). A view whose lease lapsed while another took the record over, sent it or threw it away
// therefore finds a newer generation (or no record: ids are never reused, so a missing record it held is its tombstone)
// and stops: it never brings back a message that was sent or discarded, nor writes over a newer copy.
//
// Sending takes two atomic writes, and neither trusts a clock. The reservation (`reserve`), the last storage round trip
// before a message is handed to its session: the record it goes out from must still be this view's at the generation it
// holds (a record this view held and lost, or never held but finds in storage, fails closed), what goes out leaves that
// record, and the message gets a durable record of its own, an attempt (`kind: "sending"`, generation 1, this view's).
// The admission (`commit`), made by the session itself right before the message joins a run (queued or steering): the
// attempt must still be this view's at its generation, and it is marked as on its way (`dispatch`). A view suspended
// for any length of time, or whose clock is wrong, can lose its attempt to another view (a claim or discard bumps or
// removes it), but then its admission fails and the message never goes: leases decide only when another view may step
// in, never whether a send is safe. Leases and clocks affect liveness only. An attempt stays until its message is saved
// with its chat; one left by a view that died is offered (as possibly sent once admitted), never sent again on its own.
// Once admitted, an attempt is an execution claim: its run may be going (or about to, in a view that is suspended right
// now), so no lapsed lease and no clock lets another view claim or discard it (`uncertain`). Only the person resolving
// its unknown outcome (`resolve`: "it was sent", or "it was not, restore it") takes it from there.
// Reservations from one record are counted here (`fence`), so two sends of the same draft from this view never both go.
//
// Moving a message in from elsewhere (a bot's journal, whose entry is the message's only other copy) never leaves two
// live copies, nor none: the record is first staged hidden (`stageTransfer`, `transfer` set), which no view offers,
// claims, discards or drops; the source entry is then marked as this move's (`markTransfer` records that it was) and
// taken out; only once that removal is confirmed does the record become an ordinary one (`publishTransfer`). A move that
// cannot finish is undone (`abortTransfer`). The record's id is the move's stable operation id, so a retry or a recovery
// finds the same record and never stages a second copy. Every step is idempotent and settles a lost response by reading
// storage back. The caller holds the source's own lock throughout (the bot's claim), so moves never interleave.
//
// Deleting a chat (`purgeConv`) first writes that chat's own permanent fence, one small storage value per deleted chat
// (`fenceKey`, named by a digest of its id), never an entry in the shared list: one value of 1 MiB could not hold every
// deletion ever made. Then one atomic write takes every record naming it out of the list, whoever holds it, and moves the
// list's purge counter on (`EPOCH_ID`). Every write of the list reads it first and only then the fences of the chats whose
// records it writes (`screen`), so a deletion and a write can never both land: a write that read the list after the fence
// was written sees the fence; one that read it before expects a list the purge has since replaced (its counter only ever
// grows, so that value never comes back), whatever the delay, and its compare-and-swap fails. From then on no view writes,
// offers, claims or keeps a record of that chat, whatever it held, released or edited meanwhile; a view that held one is
// told (`UnsentHost.gone`). Fences of an older version (`tomb` records in the list) are still honoured, and copied to
// their own values the first time a view that has atomic writes reads them (`migrateLegacy`). The in-list fences are
// never removed, by migration or by a purge: older versions honour only those, and one may still be writing (suspended
// for any length of time), so taking one out would let it write a deleted chat's message back.
//
// Every write is announced to the other views (`UnsentSignal`), which read the list again at once, so none keeps offering
// a record another view has claimed or thrown away. App views are sandboxed frames with opaque origins, where a
// BroadcastChannel reaches no other frame: the announcement that crosses them goes through the host (`hostSignal`, the
// app's own `app.event`), and a slow refresh that backs off covers events missed while the host's socket reconnects.
import { jsonBytes, sha256Hex, unsupportedAtomic as noAtomic } from "../core/store";
import type { ContextAttachment, KvStore } from "../core/types";
import type { RecoveredDraft } from "./uiState";

/** The storage value every view shares. */
export const UNSENT_KEY = "ui:recoveredDrafts";
/** How long a view's ownership holds without being renewed (a view that crashed lets go after this). */
export const LEASE_MS = 30_000;
/** How often a view renews its leases while it holds any record (a view holding none runs no timer at all). */
export const HEARTBEAT_MS = 10_000;
/** One storage value holds 1 MiB, in UTF-8: past this, the records being written keep their image chips without the image data. */
export const UNSENT_MAX_BYTES = 700_000;
const ATTEMPTS = 50;
/** A record held by another view is looked at again this long after its lease lapses (its view may have crashed). */
const EXPIRY_SLACK_MS = 250;
/** While other views' records are listed, the list is read again after this long, doubling while nothing changes. */
export const REFRESH_MIN_MS = 5_000;
export const REFRESH_MAX_MS = 60_000;
/** The name of the app's own host event (`app.event`) that announces a write to the shared list. */
export const UNSENT_EVENT = "agent.unsent";

/** What a record holds, as its owner sees it now. Empty (no words, no chips, no lost-image notice) means it is dropped. */
export type UnsentContent = Pick<RecoveredDraft, "kind" | "text" | "attachments" | "reviewedModelRoute"> & { convId?: string; fromConv?: string; lostImages?: number };

/** How views tell each other the shared list changed: through the host across sandboxed frames (`hostSignal`), and a
 *  BroadcastChannel where views share an origin (`broadcastSignal`), together (`bothSignals`). */
export interface UnsentSignal {
  post(): void;
  listen(onChange: () => void): () => void;
}

/** A record this view had and lost to another view: `changed` says it was edited here after this view last saved it. */
export type LostRecord = { id: string; changed: boolean };

export interface UnsentHost {
  /** Every record this view owns, by id, with what it holds now. */
  owned(): Map<string, UnsentContent>;
  /** What can be offered for restoring changed. */
  changed(): void;
  /** Something could not be saved or removed: said to the person, never silent (said again on every failed write, so
   *  the host shows it once while it is still on screen). */
  failed(message: string): void;
  /** Records this view thought it owned were taken over, sent or discarded by another view after its lease lapsed. */
  lost(records: LostRecord[]): void;
  /** Chats that were deleted (fenced by `purgeConv`, here or in another view): whatever this view holds for them is gone. */
  gone?(convIds: string[]): void;
}

/** `uncertain`: the record is an admitted attempt (`dispatch`) whose run may have gone or still go; only an explicit
 *  resolution of its outcome by the person (`Resolve`) may claim or discard it. `unresponsive`: such an attempt still
 *  names the view that admitted it, which stopped renewing it but never let it go (it was not closed: it may be suspended
 *  with its run still going, and would go on with it when it wakes); resolving it needs the person's explicit
 *  acknowledgement of that too (`Resolve.unresponsive`). */
export type ClaimResult = { rec: RecoveredDraft } | { error: "gone" | "busy" | "unsafe" | "uncertain" | "unresponsive" };
export type DiscardResult = "done" | "gone" | "busy" | "unsafe" | "uncertain" | "unresponsive";
/** `resolve`: the person decided the unknown outcome of an admitted attempt (it was sent, or it was not), so it may be
 *  claimed or discarded even though a run may have taken it. Never set on anyone's behalf (a timer, a reload, a lease).
 *  `unresponsive`: the person was also warned that the view which admitted it may still be alive and running it (restoring
 *  may send it twice; saying it was sent may lose it if that run fails) and chose anyway. Without it, an attempt whose
 *  admitting view never let it go is refused (`unresponsive`): the fail-safe is to leave it where it is. */
export type Resolve = { resolve?: boolean; unresponsive?: boolean };
/** Where a staged record comes from (`RecoveredDraft.transfer`). */
export type TransferSource = { convId: string; journalId: string };
/** `ok`: reserved; `attempt` names the durable attempt written for it, which its session must `commit` before the message
 *  joins a run (absent where nothing is shared: a host without atomic writes, or nothing asked for); `lostImages`: how
 *  many images the attempt's saved copy could not keep (one storage value of 1 MiB holds every view's records; the
 *  message itself still goes with them, and a restore of the copy says they must be attached again). `lost`: another view
 *  has the record now, or sent or discarded it; `busy`: this view already reserved a send from the same record since the
 *  fence was taken; `unknown`: storage could not be asked, or this view held the record through atomic writes it can no
 *  longer make, so it is not known whether another view took it; `closed`: the view began closing before the reservation
 *  was done, so `close` released the record the message leaves from whole and the attempt is dropped: it must not go. */
export type ReserveResult = { ok: true; attempt?: string; lostImages?: number } | { ok: false; why: "lost" | "busy" | "unknown" | "closed" };
/** What `commit` found: `ok` admitted; `lost` another view took or discarded the attempt, or this view closed without
 *  retaining it (`close`); `unknown` storage did not say. */
export type CommitResult = "ok" | "lost" | "unknown";
/** The record a send goes out from, as it was when the send began (before anything was awaited). */
export type Fence = { id: string; seq: number };
/** What goes out, and the durable attempt to write for it (`attempt.id`; `fromConv`: the chat it goes to, once known). */
export type SendReservation = { text: string; attachments: ContextAttachment[]; attempt?: { id: string; fromConv?: string; reviewedModelRoute?: string } };

/** Nothing worth keeping: no words, no chips, and no notice of images that must be attached again. */
export const isEmpty = (c: Pick<UnsentContent, "text" | "attachments" | "lostImages">) => !c.text.trim() && !c.attachments.length && !(c.lostImages! > 0);
/** Recovery metadata is a label, not an instruction or an approval. */
const reviewedRoute = (value: unknown) =>
  typeof value === "string" && value.length <= 512 && /^[^\s:]+::\S+$/.test(value) ? { reviewedModelRoute: value } : {};
const valid = (v: unknown): RecoveredDraft[] =>
  Array.isArray(v) ? v.filter((r): r is RecoveredDraft => !!r && typeof r.id === "string" && typeof r.text === "string" && Array.isArray(r.attachments))
    .map(({ reviewedModelRoute, ...r }) => ({ ...r, ...reviewedRoute(reviewedModelRoute) })) : [];
const imageData = (list: ContextAttachment[]) => list.filter((a) => a.kind === "image" && a.data).length;
const withoutImageData = (list: ContextAttachment[]) => list.map(({ data, ...a }) => (a.kind === "image" ? a : { ...a, ...(data !== undefined ? { data } : {}) }));
/** A record without its image data (its chips stay), counting what it lost in `lostImages` so a restore says so. */
const slimmed = (r: RecoveredDraft): RecoveredDraft => {
  const attachments = withoutImageData(r.attachments);
  const lostNow = imageData(r.attachments) - imageData(attachments);
  return lostNow ? { ...r, attachments, lostImages: (r.lostImages ?? 0) + lostNow } : r;
};
const unowned = ({ owner: _o, leaseUntil: _l, ...r }: RecoveredDraft): RecoveredDraft => r;
/** A record whose message was reserved for sending (`dispatch`) by a view that never settled it may have gone out. */
const asOffered = (r: RecoveredDraft): RecoveredDraft => (r.dispatch && r.kind === "draft" ? { ...r, kind: "sending" } : r);
const genOf = (r: RecoveredDraft | undefined) => r?.gen ?? 0;
const digests = new Map<string, string>();
/** A deleted chat's fence (`RecoveredDraft.tomb`): a digest, so the list keeps no trace of the chat's id (DC3). */
export function tombOf(convId: string): string {
  let d = digests.get(convId);
  if (d === undefined) {
    if (digests.size > 1000) digests.clear();
    digests.set(convId, (d = sha256Hex(`mini-agent/unsent-tomb/${convId}`)));
  }
  return d;
}
/** The chat a record belongs to, went to, or is being moved out of. */
const chatOf = (r: Pick<RecoveredDraft, "convId" | "fromConv" | "transfer">) => r.convId ?? r.fromConv ?? r.transfer?.convId;
const FENCE_PREFIX = "unsent-fence:";
/** Deleted chat `convId`'s permanent fence: its own storage value, keyed by a digest (DC3: storage never names the chat). */
export const fenceKey = (convId: string) => `${FENCE_PREFIX}${tombOf(convId)}`;
/**
 * The list's purge counter: one record (its `gen`) whatever the number of deletions, moved on by every purge in the same
 * write that takes the chat's records out. Marked `tomb` so no view (an older version included) offers or claims it.
 */
export const EPOCH_ID = "unsent_epoch";
const EPOCH_TOMB = "epoch";
const epochOf = (list: RecoveredDraft[]) => list.find((r) => r.id === EPOCH_ID)?.gen ?? 0;
const withEpoch = (list: RecoveredDraft[], at: number): RecoveredDraft[] => [
  ...list.filter((r) => r.id !== EPOCH_ID),
  { id: EPOCH_ID, kind: "draft", text: "", attachments: [], at, gen: epochOf(list) + 1, tomb: EPOCH_TOMB },
];
/** A deleted chat's fence as an older version kept it: a record in the list itself. */
const isLegacyTomb = (r: RecoveredDraft) => !!r.tomb && r.tomb !== EPOCH_TOMB;
/** What a record holds, to tell whether it was edited since this view last saved it. */
const sigOf = (c: Pick<UnsentContent, "text" | "attachments">) => JSON.stringify([c.text, c.attachments]);
/** A chip as itself, whether or not storage kept its image data. */
const chipOf = ({ data: _d, ...a }: ContextAttachment) => JSON.stringify(a);

/**
 * A record as it can be put back in a composer: image chips whose data storage could not keep are taken out (they would
 * look attached and send nothing), and `lostImages` says how many images must be attached again.
 */
export function usable(r: Pick<RecoveredDraft, "attachments" | "lostImages">): { attachments: ContextAttachment[]; lostImages: number } {
  const attachments = r.attachments.filter((a) => a.kind !== "image" || !!a.data);
  return { attachments, lostImages: Math.max(r.lostImages ?? 0, r.attachments.length - attachments.length) };
}

/** What `hostSignal` needs of the SDK (`Mini`): the app's own host events, and a host request to emit one. */
export interface HostEvents {
  on(event: string, cb: (e: Record<string, unknown>) => void): () => void;
  request(method: string, path: string, body?: unknown): Promise<unknown>;
}

/**
 * Views announce changes through the host: `POST /api/v1/app-events` emits `app.event` to every view of this app over the
 * host's event socket, whatever frame or origin it runs in (sandboxed app frames have opaque origins, which no
 * BroadcastChannel crosses). A view hears its own announcements too (one extra read). None outside the host.
 */
export function hostSignal(host: HostEvents, name = UNSENT_EVENT): UnsentSignal {
  return {
    post: () => { try { void host.request("POST", "/api/v1/app-events", { name }).catch(() => undefined); } catch { /* not ready */ } },
    listen: (l) => {
      try {
        return host.on("app.event", (e) => { if (e?.name === name) l(); });
      } catch {
        return () => undefined; // no event socket here
      }
    },
  };
}

/** Announce on every signal there is and hear any of them (a view reads once per burst, `UnsentStore`). */
export function bothSignals(...all: (UnsentSignal | undefined)[]): UnsentSignal | undefined {
  const list = all.filter((x): x is UnsentSignal => !!x);
  if (list.length < 2) return list[0];
  return {
    post: () => { for (const x of list) x.post(); },
    listen: (l) => {
      const offs = list.map((x) => x.listen(l));
      return () => { for (const off of offs) off(); };
    },
  };
}

/** Views of one origin announce changes to the shared list over a BroadcastChannel (none where there is none). */
export function broadcastSignal(name = "mini.agent.unsent"): UnsentSignal | undefined {
  if (typeof BroadcastChannel === "undefined") return undefined;
  let ch: BroadcastChannel;
  try { ch = new BroadcastChannel(name); } catch { return undefined; }
  // (Node's channel would keep a process alive, as in tests; a browser's has no `unref`.)
  (ch as { unref?: () => void }).unref?.();
  const listeners = new Set<() => void>();
  ch.onmessage = () => { for (const l of [...listeners]) l(); };
  return {
    post: () => { try { ch.postMessage(1); } catch { /* closed */ } },
    listen: (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
        if (!listeners.size) try { ch.close(); } catch { /* closed */ }
      };
    },
  };
}

class NoAtomicWrites extends Error {}
/** A write would put back a record of a deleted chat (its fence was found): refused, nothing written. */
class DeletedChatWrite extends Error {
  constructor() { super("That chat was deleted: nothing is kept for it."); }
}
/** The records `next` writes: new, or changed against `list` (the purge counter aside). */
const writesOf = (list: RecoveredDraft[], next: RecoveredDraft[]) => {
  const before = new Map(list.map((r) => [r.id, JSON.stringify(r)]));
  return next.filter((r) => r.id !== EPOCH_ID && before.get(r.id) !== JSON.stringify(r));
};

export class UnsentStore {
  readonly me = `view_${globalThis.crypto.randomUUID()}`;
  /** The shared list as last read or written here. */
  private all: RecoveredDraft[] = [];
  /** Records storage refused (no atomic writes, or an error): kept only while this view lives, and said so. */
  private memory = new Map<string, RecoveredDraft>();
  /** Records let go of (their owner stopped holding them), to be written unowned so they can be restored. */
  private free = new Map<string, UnsentContent>();
  private drops = new Set<string>();
  private dropConvs = new Set<string>();
  private chain: Promise<unknown> = Promise.resolve();
  private queued: Promise<void> | undefined;
  private delayTimer: ReturnType<typeof setTimeout> | undefined;
  private beat: ReturnType<typeof setTimeout> | undefined;
  /** Wakes this view when the soonest lease another view holds lapses, so a crashed view's records get offered. */
  private expiry: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  /**
   * The view is gone but runs it started go on (`close` with `retain`): these records (admitted attempts, and steers
   * whose admission may still land) stay this view's, their leases renewed, until those runs are done. Nothing else is
   * owned or reserved meanwhile; when they are done, what is left of them is released like everything else.
   */
  private closing: ReadonlySet<string> | undefined;
  /** Settles once a closed view let go of everything, its retained records included (`close`). */
  private finished: Promise<void> | undefined;
  /**
   * The fencing tokens: every record this view wrote or claimed as its owner, with the generation it holds and what it
   * last saved. A record whose stored generation (or owner) moved on, or that is gone, is no longer this view's.
   */
  private held = new Map<string, { gen: number; sig: string }>();
  /** Records this view held and then lost to another view, or let go of for any view to take: a send from one of them
   *  without a fencing token is refused, never taken as "nothing to fence" (ids are never reused). */
  private revoked = new Set<string>();
  /** Sends reserved from each record here, so a send that began before another one from the same record was reserved
   *  does not go too (`fence`). */
  private sends = new Map<string, number>();
  /**
   * Attempts reserved here (`reserve`) that the host does not report as owned yet: its send is between the reservation
   * and handing the message to its session. `close` drops them (their send is refused at `commit`), so a view closing in
   * that gap never both releases the record the message left from and sends the message.
   */
  private reserved = new Set<string>();
  private unlisten: (() => void) | undefined;
  /** One read at a time: announcements arriving while one runs are answered by one more read after it. */
  private reading: Promise<void> | undefined;
  private readAgain = false;
  /** The safety refresh (`refreshLater`) and its current delay. */
  private refresh: ReturnType<typeof setTimeout> | undefined;
  private refreshDelay = REFRESH_MIN_MS;
  private lastSeen = "[]";
  /** Chats whose fence this view has read (`fenceKey`): deleted for good, so never forgotten. */
  private dead = new Set<string>();
  /** Older versions' in-list fences this view has confirmed copied to their own values (`migrateLegacy`). */
  private migrated = new Set<string>();
  /**
   * Chats whose fence was absent when read after a list read at this purge counter (`EPOCH_ID`). A purge of one of them
   * that had not written its fence by then moves the counter on when it completes, so any write expecting this counter
   * either lands before that purge (which then takes it out) or fails: the fence needs no reading again until it moves.
   */
  private alive = new Map<string, number>();

  constructor(private kv: KvStore, private host: UnsentHost, private now: () => number = () => Date.now(), private signal?: UnsentSignal) {
    this.unlisten = signal?.listen(() => { if (!this.closed) void this.load(); });
  }

  /** Read the shared list again (what other views kept, released or took since). Calls made while a read runs share one
   *  more read after it, so a burst of announcements costs at most two reads. */
  load(): Promise<void> {
    if (this.reading) {
      this.readAgain = true;
      return this.reading;
    }
    const run = async () => {
      do {
        this.readAgain = false;
        try {
          const list = valid(await this.kv.get(UNSENT_KEY));
          // What is shown follows the chats' fences too (only read again once a purge moved the counter on).
          const shown = [...list, ...this.memory.values()].map(chatOf);
          await this.screen(list, [], [...shown, ...this.heldChats()]).catch(() => undefined);
          this.seen(list);
        } catch {
          // unreadable: keep the last copy
        }
      } while (this.readAgain && !this.closed);
      if (!this.closed && this.all.some((r) => isLegacyTomb(r) && !this.migrated.has(r.tomb!)) && this.kv.compareExchange) void this.serial(() => this.migrateLegacy()).catch(() => undefined);
      // A chat deleted in another view while this one holds records of it: the next write lets them go (`UnsentHost.gone`).
      const dead = this.deadFn(this.all);
      if (!this.closed && [...this.host.owned().values(), ...this.free.values()].some((c) => dead(c.convId ?? c.fromConv))) void this.schedule(0);
      this.host.changed();
    };
    const p = run().finally(() => { this.reading = undefined; });
    this.reading = p;
    return p;
  }

  /** The shared list as storage has it now: kept, and the lease-expiry wake-up and safety refresh set for it. */
  private seen(list: RecoveredDraft[]) {
    this.all = list;
    clearTimeout(this.expiry);
    this.expiry = undefined;
    if (this.closed || this.closing) return;
    const at = this.now();
    const soonest = Math.min(...list.filter((r) => this.busy(r)).map((r) => r.leaseUntil ?? at));
    if (Number.isFinite(soonest)) this.expiry = setTimeout(() => { this.expiry = undefined; void this.load(); }, Math.max(0, soonest - at) + EXPIRY_SLACK_MS);
    this.refreshLater(list);
  }

  /**
   * A missed announcement (the host's socket was reconnecting) must not leave this view offering what another view took:
   * while the list holds records this view does not own, it is read again after a while, sooner after a change, backing
   * off to `REFRESH_MAX_MS` while nothing changes. A list with none of other views' records runs no timer at all.
   */
  private refreshLater(list: RecoveredDraft[]) {
    const sig = JSON.stringify(list);
    if (sig !== this.lastSeen) this.refreshDelay = REFRESH_MIN_MS;
    else this.refreshDelay = Math.min(this.refreshDelay * 2, REFRESH_MAX_MS);
    this.lastSeen = sig;
    clearTimeout(this.refresh);
    this.refresh = undefined;
    if (this.closed || this.closing || !list.some((r) => !r.tomb && r.owner !== this.me)) return;
    this.refresh = setTimeout(() => { this.refresh = undefined; void this.load(); }, this.refreshDelay);
  }

  /** Whether a chat is deleted, as far as this view knows: its fence was read, or `list` has an older version's fence. */
  private deadFn(list: RecoveredDraft[]): (convId: string | undefined) => boolean {
    const tombs = new Set(list.flatMap((r) => (isLegacyTomb(r) ? [r.tomb!] : [])));
    return (convId) => !!convId && (this.dead.has(convId) || (tombs.size > 0 && tombs.has(tombOf(convId))));
  }

  /** The chats of what this view holds or let go of, not written yet. */
  private heldChats(): (string | undefined)[] {
    return [...this.host.owned().values(), ...this.free.values()].map((c) => c.convId ?? c.fromConv);
  }

  /**
   * Read the fences of the chats that records in `next` write (new or changed against `list`, the list as just read), and
   * of `extra`, unless known: deleted already, or seen alive at `list`'s purge counter. True when one turned out deleted,
   * so the write must be worked out again. Throws when a fence cannot be read: a write that cannot rule out a deletion
   * does not happen.
   */
  private async screen(list: RecoveredDraft[], next: RecoveredDraft[], extra: Iterable<string | undefined> = []): Promise<boolean> {
    const epoch = epochOf(list);
    const dead = this.deadFn(list);
    const chats = new Set<string>();
    const consider = (c: string | undefined) => { if (c && !dead(c) && this.alive.get(c) !== epoch) chats.add(c); };
    for (const r of writesOf(list, next)) consider(chatOf(r));
    for (const c of extra) consider(c);
    let found = false;
    for (const c of chats) {
      if ((await this.kv.get<unknown>(fenceKey(c))) !== undefined) {
        this.dead.add(c);
        this.alive.delete(c);
        found = true;
      } else this.alive.set(c, epoch);
    }
    return found;
  }

  /**
   * An older version's fences (`tomb` records in the list) get their own values too, so this version's screening finds
   * them by key. The in-list records stay: they are the only fences older versions honour, and an older version may still
   * be writing the list (no assumption that a suspended one stopped), so removing one would let it bring a deleted chat's
   * message back. Each fence value is written once; one that exists is left as it is.
   */
  private async migrateLegacy(): Promise<void> {
    const digests = [...new Set(valid(await this.kv.get(UNSENT_KEY)).filter(isLegacyTomb).map((r) => r.tomb!))];
    for (const d of digests) {
      if (this.migrated.has(d)) continue;
      const key = `${FENCE_PREFIX}${d}`;
      if ((await this.kv.get<unknown>(key)) === undefined) await this.kv.set(key, { at: this.now() });
      this.migrated.add(d);
    }
  }

  /** A record still owned by another view, whose lease lapsed (or it would be `busy`): that view never let it go. */
  private unreleased(r: RecoveredDraft): boolean {
    return !!r.owner && r.owner !== this.me;
  }

  /** A record owned by another view whose lease still holds. */
  private busy(r: RecoveredDraft): boolean {
    return !!r.owner && r.owner !== this.me && (r.leaseUntil ?? 0) > this.now();
  }

  /** Unsent messages offered for restoring: not owned by a live view, not a chat's chips (`forChat`). Oldest first. */
  offered(): RecoveredDraft[] {
    const mine = this.host.owned();
    const byId = new Map<string, RecoveredDraft>();
    for (const r of this.all) byId.set(r.id, r);
    for (const r of this.memory.values()) byId.set(r.id, r);
    const dead = this.deadFn(this.all);
    return [...byId.values()]
      .filter((r) => !r.transfer && !r.tomb && !dead(r.fromConv) && !r.convId && !isEmpty(r) && !mine.has(r.id) && r.owner !== this.me && !this.busy(r) && !this.drops.has(r.id))
      .map(asOffered)
      .sort((a, b) => a.at - b.at);
  }

  /** A chat's kept chips (and any words its draft could not save) that no live view holds, ready to be claimed. */
  forChat(convId: string): RecoveredDraft | undefined {
    const mine = this.host.owned();
    if (this.deadFn(this.all)(convId)) return undefined;
    const r = [...this.memory.values(), ...this.all].find((x) => !x.transfer && x.convId === convId && !isEmpty(x) && !mine.has(x.id) && !this.busy(x) && !this.dropConvs.has(convId));
    return r && asOffered(r);
  }

  /** Every chat a record known here belongs to or went to (`convId`, `fromConv`), whoever holds it. */
  chatsNamed(): string[] {
    const ids = new Set<string>();
    for (const r of [...this.all, ...this.memory.values()]) for (const id of [r.convId, r.fromConv]) if (id) ids.add(id);
    return [...ids];
  }

  /** Save what this view owns now: soon (`delayMs`, typing), or right away. Changes coalesce into one write. */
  schedule(delayMs = 0): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (delayMs > 0) {
      if (!this.delayTimer) this.delayTimer = setTimeout(() => { this.delayTimer = undefined; void this.schedule(0); }, delayMs);
      return Promise.resolve();
    }
    clearTimeout(this.delayTimer);
    this.delayTimer = undefined;
    // One write waiting is enough: it reads the owners' state when it runs, so it carries every change made before it.
    this.queued ??= this.serial(() => { this.queued = undefined; return this.reconcile(); }).catch(() => undefined);
    return this.queued;
  }

  /** Everything changed so far is in storage (or was refused, and said so). */
  flush(): Promise<void> {
    return this.schedule(0);
  }

  /** Stop owning a record: it is written unowned, whole, to be offered for restoring. */
  release(id: string, content: UnsentContent) {
    if (isEmpty(content)) this.drop(id);
    else this.free.set(id, content);
    void this.schedule(0);
  }

  /**
   * `release`, then wait for storage to hold it. True once it is saved; false if storage refused it (it is then offered
   * only from this view, which will not outlive it), so a caller about to delete the only other copy must not.
   */
  async keep(id: string, content: UnsentContent): Promise<boolean> {
    if (isEmpty(content)) return false;
    this.release(id, content);
    await this.flush();
    return !this.free.has(id) && !this.memory.has(id);
  }

  /** Remove a record this view owns (its message was sent, discarded, or moved into another record). */
  drop(id: string) {
    this.reserved.delete(id);
    this.free.delete(id);
    this.drops.add(id);
    void this.schedule(0);
  }

  /** A chat was deleted: its kept chips go too (unless a live view is holding them). */
  dropConv(convId: string) {
    this.dropConvs.add(convId);
    void this.schedule(0);
  }

  /** Take ownership of a record (to restore it), atomically: only one view gets it, never one a live view holds, and
   *  never an admitted attempt unless the person resolved its outcome (`resolve`). */
  claim(id: string, opts: Resolve = {}): Promise<ClaimResult> {
    return this.serial(async () => {
      const kept = this.memory.get(id);
      if (kept && !kept.owner) {
        if (kept.dispatch && !opts.resolve) return { error: "uncertain" };
        // A copy only this view has may be of a chat deleted meanwhile, in any view: its fence is read now, never assumed
        // from the list as last seen (a deletion elsewhere does not reach this view's memory).
        const chat = chatOf(kept);
        if (chat) {
          let gone: boolean;
          try {
            gone = this.deadFn(this.all)(chat) || (await this.kv.get<unknown>(fenceKey(chat))) !== undefined;
          } catch {
            return { error: "unsafe" };
          }
          if (gone) {
            this.dead.add(chat);
            this.forget(id);
            this.host.changed();
            return { error: "gone" };
          }
        }
        // Only this view has its latest copy: its new owner writes it (over any older saved copy) from now on.
        this.forget(id);
        this.revoked.delete(id);
        this.host.changed();
        return { rec: kept };
      }
      let out: ClaimResult = { error: "gone" };
      let token: { gen: number; sig: string } | undefined;
      try {
        // (The change may run again, after a retry or a fence found deleted: what it decides is applied only after.)
        await this.swap((list) => {
          token = undefined;
          const r = list.find((x) => x.id === id);
          if (!r || r.tomb || this.deadFn(list)(chatOf(r))) { out = { error: "gone" }; return undefined; }
          // Mid-move (staged, not published): no view's to take until its source is confirmed gone.
          if (this.busy(r) || r.transfer) { out = { error: "busy" }; return undefined; }
          if (r.dispatch && !opts.resolve) { out = { error: "uncertain" }; return undefined; }
          if (r.dispatch && this.unreleased(r) && !opts.unresponsive) { out = { error: "unresponsive" }; return undefined; }
          const gen = genOf(r) + 1;
          out = { rec: asOffered({ ...unowned(r), gen }) };
          token = { gen, sig: sigOf({ text: r.text, attachments: usable(r).attachments }) };
          // (Its "on its way" mark stays in what is returned, so the person is told it may have gone out, but not in the
          // stored record: what this view writes from now on is its own draft.)
          return list.map((x) => (x.id === id ? { ...x, owner: this.me, leaseUntil: this.now() + LEASE_MS, gen, dispatch: undefined } : x));
        });
      } catch (e) {
        if (e instanceof NoAtomicWrites) return { error: "unsafe" };
        throw e;
      }
      if (token) {
        this.free.delete(id);
        // A fresh claim: this view let the record go before, or lost it, and holds it again.
        this.revoked.delete(id);
        this.held.set(id, token);
      }
      // Claimed elsewhere or gone: what this view offered was out of date, and the list it shows is now the stored one.
      this.host.changed();
      return out;
    });
  }

  /**
   * Throw a record away for good, in storage and in this view, unless a live view holds it (or it is an admitted attempt
   * whose outcome the person has not resolved, `resolve`). The copy in this view goes
   * only once storage no longer has one (or never had one): a failed removal leaves it offered, never half-gone.
   */
  discard(id: string, opts: Resolve = {}): Promise<DiscardResult> {
    return this.serial(async () => {
      const inMemory = this.memory.has(id);
      // (Set inside the swap's callback: typed wide so the checks after it are not narrowed away.)
      let out = (inMemory ? "done" : "gone") as DiscardResult;
      try {
        await this.swap((list) => {
          const r = list.find((x) => x.id === id);
          if (!r) return undefined;
          if (this.busy(r) || r.transfer) { out = "busy"; return undefined; }
          if (r.dispatch && !opts.resolve) { out = "uncertain"; return undefined; }
          if (r.dispatch && this.unreleased(r) && !opts.unresponsive) { out = "unresponsive"; return undefined; }
          out = "done";
          return list.filter((x) => x.id !== id);
        });
      } catch (e) {
        if (!(e instanceof NoAtomicWrites)) throw e;
        // Nothing in storage can be removed safely; only a copy that was never there can go.
        if (this.all.some((x) => x.id === id)) return "unsafe";
      }
      if (out !== "busy" && out !== "uncertain" && out !== "unresponsive") this.forget(id);
      this.host.changed();
      return out;
    });
  }

  /** The records staged by moves from chat `convId` (all chats without it) that are not finished, as storage has them now. */
  async transfers(convId?: string): Promise<RecoveredDraft[]> {
    const list = valid(await this.kv.get(UNSENT_KEY));
    return list.filter((r) => !!r.transfer && (!convId || r.transfer.convId === convId));
  }

  /** Record `id` as storage has it now (staged or not), or undefined. */
  async stored(id: string): Promise<RecoveredDraft | undefined> {
    return valid(await this.kv.get(UNSENT_KEY)).find((r) => r.id === id);
  }

  /** Whether storage has record `id` held by another live view, or mid-move, so it is not this view's to take (read only). */
  async heldElsewhere(id: string): Promise<boolean> {
    const r = await this.stored(id);
    return !!r && !r.tomb && (this.busy(r) || !!r.transfer);
  }

  /**
   * Stage move `id` (its stable operation id) from `from`: written hidden, unowned, so no view offers, claims or discards
   * it. Idempotent: `staged` when storage has it staged (written now, or by an earlier try), `published` when that move
   * already finished, `taken` when the id names a record of something else. Throws when storage cannot say (nothing in
   * the source may be touched then; a copy that landed anyway stays hidden for recovery to undo).
   */
  stageTransfer(id: string, content: UnsentContent, from: TransferSource): Promise<"staged" | "published" | "taken"> {
    return this.serial(async () => {
      let out: "staged" | "published" | "taken" = "staged";
      const landed = (list: RecoveredDraft[]) => list.some((r) => r.id === id && r.transfer?.journalId === from.journalId);
      await this.swapConfirmed((list) => {
        const cur = list.find((r) => r.id === id);
        if (cur) {
          out = cur.transfer ? (cur.transfer.journalId === from.journalId ? "staged" : "taken") : cur.fromConv === from.convId ? "published" : "taken";
          return undefined;
        }
        out = "staged";
        const rec: RecoveredDraft = {
          id, kind: content.kind, text: content.text, attachments: content.attachments, at: this.now(), gen: 1,
          ...(content.fromConv ? { fromConv: content.fromConv } : {}), ...(content.lostImages ? { lostImages: content.lostImages } : {}),
          transfer: { convId: from.convId, journalId: from.journalId },
        };
        const next = [...list, rec];
        return jsonBytes(next) > UNSENT_MAX_BYTES ? [...list, slimmed(rec)] : next;
      }, landed);
      this.host.changed();
      return out;
    });
  }

  /** Record that move `id`'s source entry was confirmed marked as its own. False when no such staged record exists. */
  markTransfer(id: string): Promise<boolean> {
    return this.serial(async () => {
      let found = false;
      await this.swapConfirmed((list) => {
        const cur = list.find((r) => r.id === id);
        found = !!cur?.transfer;
        if (!cur?.transfer || cur.transfer.marked) return undefined;
        return list.map((r) => (r.id === id ? { ...r, transfer: { ...cur.transfer!, marked: true } } : r));
      }, (list) => list.some((r) => r.id === id && r.transfer?.marked));
      return found;
    });
  }

  /**
   * Finish move `id`: its source entry is confirmed gone, so the record becomes an ordinary unowned one (next generation),
   * offered or claimed like any other. `published` (now or earlier) or `gone` (no such record).
   */
  publishTransfer(id: string): Promise<"published" | "gone"> {
    return this.serial(async () => {
      let out: "published" | "gone" = "gone";
      await this.swapConfirmed((list) => {
        const cur = list.find((r) => r.id === id);
        out = cur ? "published" : "gone";
        if (!cur?.transfer) return undefined;
        const { transfer: _t, ...rest } = cur;
        return list.map((r) => (r.id === id ? { ...rest, gen: genOf(cur) + 1 } : r));
      }, (list) => list.some((r) => r.id === id && !r.transfer));
      this.host.changed();
      return out;
    });
  }

  /** Undo move `id`: its staged record goes (its source still has the message, or never will again). Never a published one. */
  abortTransfer(id: string): Promise<void> {
    return this.serial(async () => {
      await this.swapConfirmed(
        (list) => (list.some((r) => r.id === id && r.transfer) ? list.filter((r) => !(r.id === id && r.transfer)) : undefined),
        (list) => !list.some((r) => r.id === id && r.transfer),
      );
      this.host.changed();
    });
  }

  /**
   * Chat `convId` was deleted: its own permanent fence is written first (`fenceKey`), then every record naming it goes
   * from storage, whichever view holds it (an owner's lease, an admitted attempt and a staged move included: the chat is
   * gone, and with it what was kept for it, DC3), in one atomic write that also moves the purge counter on, always (even
   * with nothing to take out): no view writes, offers or claims one of its records again, not a view whose lease outlives
   * this or that was suspended for any length of time, not a stale release with edits made since, not a move. Settles
   * once storage has the fence and that write (a lost answer is settled by reading back: the counter moved past the list
   * this write expected and none of its records is left); throws when storage cannot say, so a deletion never reports
   * success while a copy may still be offered or written. The views holding one find out on their next write or read
   * (`UnsentHost.gone`). Storage grows by one small value per deleted chat; the shared list does not grow at all.
   */
  purgeConv(convId: string): Promise<void> {
    return this.serial(async () => {
      const named = (r: RecoveredDraft) => chatOf(r) === convId;
      await this.kv.set(fenceKey(convId), { at: this.now() });
      this.dead.add(convId);
      this.alive.delete(convId);
      /** The purge counter of the list the last try expected. */
      let base = 0;
      try {
        await this.swap((list) => {
          base = epochOf(list);
          // An older version's in-list fence of this chat stays (it carries no chat id, so `named` never matches it).
          return withEpoch(list.filter((r) => !named(r)), this.now());
        });
      } catch (e) {
        if (e instanceof NoAtomicWrites) {
          // No atomic writes: this version never saves a record in storage here (each view keeps its own in memory), but
          // an older version may have. Confirmed by reading back, never assumed: records of the chat still stored cannot
          // be taken out safely without compare-and-swap, so the purge fails (the deletion is not reported done).
          const back = valid(await this.kv.get(UNSENT_KEY));
          if (back.some(named)) throw new Error("Unsent messages an older version stored for this chat cannot be removed on this host (no atomic writes)");
        } else {
          let back: RecoveredDraft[];
          try { back = valid(await this.kv.get(UNSENT_KEY)); } catch { throw e; }
          if (!(epochOf(back) > base && !back.some(named))) throw e;
          this.seen(back);
        }
      }
      for (const [id, r] of [...this.memory]) if (named(r)) this.memory.delete(id);
      for (const [id, c] of [...this.free]) if (c.convId === convId || c.fromConv === convId) { this.free.delete(id); this.revoke(id); }
      this.dropConvs.delete(convId);
      this.host.changed();
    });
  }

  /** `swap`, where a write whose response was lost is settled by reading storage back (`landed`); throws if it did not. */
  private async swapConfirmed(change: (list: RecoveredDraft[]) => RecoveredDraft[] | undefined, landed: (list: RecoveredDraft[]) => boolean): Promise<void> {
    try {
      await this.swap(change);
    } catch (e) {
      if (e instanceof NoAtomicWrites) throw new Error("This host cannot move messages between views safely (no atomic writes)");
      let back: RecoveredDraft[];
      try { back = valid(await this.kv.get(UNSENT_KEY)); } catch { throw e; }
      if (!landed(back)) throw e;
      this.seen(back);
    }
  }

  /** The record a send goes out from, as it is now: taken when the send begins, before anything is awaited (`reserve`). */
  fence(id: string | undefined): Fence | undefined {
    return id ? { id, seq: this.sends.get(id) ?? 0 } : undefined;
  }

  /**
   * The last storage round trip before a message is handed to its session, in one atomic write:
   * - `fence`, the record the message leaves from: storage must still have it as this view's, at the generation this view
   *   holds, or the send must not happen (`lost`; the host is told, as on any write that finds it fenced off). A record
   *   this view lost or let go of earlier (its token gone), or one it holds no token for that storage has, fails closed
   *   too. What goes out leaves it (its words, and the chips that went), so a view that later takes it over never gets
   *   the message to send again. A send reserved from the same record since the fence was taken makes this one `busy`.
   * - `send.attempt`: the message's own durable record, this view's (`kind: "sending"`, generation 1), kept until the
   *   message is saved with its chat. Its session admits it with `commit` right before it joins a run.
   * No lease or clock is consulted: a reservation is not a promise that the send happens, only the admission decides.
   * Fails closed: a record this view held through atomic writes it can no longer make, or a write that failed, is
   * `unknown`. Only where this view never wrote these records (a host without atomic writes, where nothing is shared) is
   * there nothing to reserve: `ok`, without an attempt to admit.
   */
  reserve(fence: Fence | undefined, send: SendReservation): Promise<ReserveResult> {
    return this.serial(async () => {
      // A view that is going sends nothing new.
      if (this.closed || this.closing) return { ok: false, why: "closed" };
      if (fence && (this.sends.get(fence.id) ?? 0) !== fence.seq) return { ok: false, why: "busy" };
      const h = fence ? this.held.get(fence.id) : undefined;
      // A token this view had and lost (or gave up) is a tombstone, not an absence of fencing.
      if (fence && !h && this.revoked.has(fence.id)) return { ok: false, why: "lost" };
      const attempt = send.attempt;
      const sent = new Set(send.attachments.map(chipOf));
      let lost = false;
      /** The fenced record's token once the message left it (what is left of it, possibly nothing, in its place). */
      let rest: { gen: number; sig: string } | undefined;
      /** Images the attempt's saved copy could not keep (the message itself still carries them). */
      let dropped = 0;
      try {
        await this.swap((list) => {
          lost = false;
          rest = undefined;
          const at = this.now();
          let next = list;
          if (fence) {
            const cur = list.find((x) => x.id === fence.id);
            if (h ? !cur || cur.owner !== this.me || genOf(cur) !== h.gen : !!cur) { lost = true; return undefined; }
            if (cur) {
              const text = cur.text.trim() === send.text.trim() ? "" : cur.text;
              const attachments = cur.attachments.filter((a) => !sent.has(chipOf(a)));
              // (Left in place even when nothing is left, keeping its place among the others for what is typed next; an
              // empty record is never offered, and this view's next write of it drops it if its composer stays empty.)
              next = next.map((x) => (x.id === fence.id ? { ...x, text, attachments } : x));
              rest = { gen: genOf(cur), sig: sigOf({ text, attachments }) };
            }
          }
          // A message on its way to a deleted chat goes nowhere: never kept for it.
          if (attempt && this.deadFn(list)(attempt.fromConv)) { lost = true; return undefined; }
          if (attempt) {
            next = [...next.filter((x) => x.id !== attempt.id), {
              id: attempt.id, kind: "sending", text: send.text, attachments: send.attachments, at, gen: 1, owner: this.me, leaseUntil: at + LEASE_MS,
              ...(attempt.fromConv ? { fromConv: attempt.fromConv } : {}), ...reviewedRoute(attempt.reviewedModelRoute),
            }];
          }
          // One value holds every view's records: images too large for it are not a reason to refuse the send. The
          // records this write is about (the attempt, and what is left of the draft it left) keep their chips without
          // the image data, counted (`lostImages`) so a restore says which must be attached again. The message itself
          // goes out whole: its session gets every image from memory, never from this copy.
          dropped = 0;
          if (jsonBytes(next) > UNSENT_MAX_BYTES) {
            const own = new Set([fence?.id, attempt?.id]);
            next = next.map((x) => {
              if (!own.has(x.id)) return x;
              const s = slimmed(x);
              if (x.id === attempt?.id) dropped = (s.lostImages ?? 0) - (x.lostImages ?? 0);
              return s;
            });
          }
          return next;
        });
      } catch (e) {
        // Never written through atomic writes by this view (none here): nothing in storage is this view's to fence.
        if (e instanceof NoAtomicWrites && !h) {
          if (fence) this.sends.set(fence.id, fence.seq + 1);
          return { ok: true };
        }
        return { ok: false, why: "unknown" };
      }
      if (fence && rest) this.held.set(fence.id, rest);
      if (!lost && (this.closed || this.closing)) {
        // `close` ran while this write was in flight: it already released the record the message leaves from as its
        // composer still had it (the words and chips that were about to go), and its own write comes after this one. The
        // send loses: the attempt just written is dropped by that write, so the message is kept once, never also sent.
        if (attempt) {
          this.held.set(attempt.id, { gen: 1, sig: sigOf(send) });
          this.drops.add(attempt.id);
        }
        return { ok: false, why: "closed" };
      }
      if (lost) {
        if (h) {
          const c = this.ownedNow().get(fence!.id);
          this.revoke(fence!.id);
          this.host.lost([{ id: fence!.id, changed: !c || sigOf(c) !== h.sig }]);
        }
        this.host.changed();
        return { ok: false, why: "lost" };
      }
      // (The fenced record stays this view's, with what is left of it, set above; one it had not written yet stays
      // unwritten until it is.)
      if (fence) this.sends.set(fence.id, fence.seq + 1);
      if (attempt) {
        this.held.set(attempt.id, { gen: 1, sig: sigOf(send) });
        this.reserved.add(attempt.id);
      }
      // (Renewed on the next heartbeat like every record this view holds.)
      this.heartbeat(true);
      return { ok: true, ...(attempt ? { attempt: attempt.id } : {}), ...(dropped ? { lostImages: dropped } : {}) };
    });
  }

  /**
   * Admit a reserved attempt into its run, in one atomic write and with no clock involved: it must still be this view's,
   * at the generation it was reserved at (no other view claimed or discarded it meanwhile, however long this view was
   * suspended), and is marked as on its way (`dispatch`). It stays this view's until its message is saved with its chat.
   */
  commit(id: string): Promise<CommitResult> {
    return this.serial(async () => {
      // A closed view admits nothing; a closing one only what it retained for its runs (`close`).
      if (this.closed || (this.closing && !this.closing.has(id))) return "lost";
      const h = this.held.get(id);
      if (!h) return this.revoked.has(id) ? "lost" : "unknown";
      let lost = false;
      try {
        await this.swap((list) => {
          lost = false;
          const cur = list.find((x) => x.id === id);
          if (!cur || cur.owner !== this.me || genOf(cur) !== h.gen) { lost = true; return undefined; }
          return cur.dispatch ? undefined : list.map((x) => (x.id === id ? { ...x, dispatch: this.now() } : x));
        });
      } catch {
        return "unknown";
      }
      if (lost) {
        this.revoke(id);
        this.host.changed();
        return "lost";
      }
      return "ok";
    });
  }

  /** This view no longer holds record `id` and must never act on it again without a fresh token. */
  private revoke(id: string) {
    this.held.delete(id);
    this.revoked.add(id);
  }

  /** Nothing of a record is left to write from this view (a pending release would bring a discarded message back). */
  private forget(id: string) {
    this.memory.delete(id);
    this.free.delete(id);
    this.drops.delete(id);
    this.held.delete(id);
  }

  /** What this view owns now: everything its host holds, or, once it is going (`closing`), only the records it retains. */
  private ownedNow(): Map<string, UnsentContent> {
    const all = this.host.owned();
    const keep = this.closing;
    return keep ? new Map([...all].filter(([id]) => keep.has(id))) : all;
  }

  /**
   * The view is going: everything it owns is released for the next view, and leases stop being renewed. Except `retain`:
   * admitted attempts (and steers whose admission may still land) of runs that go on after the view (its sessions are
   * not stopped by closing it). Released, another view would see them unowned and could restore or discard them on the
   * person's word alone while they may still be sending, or still be admitted after. So they stay this view's, at the
   * same generation (an admission still in flight lands), their leases renewed, until `until` settles (those runs are
   * done); what is left of them then (a run that failed leaves its message possibly sent) is released like the rest. Had
   * the page died meanwhile, its runs died too: the lease lapses with the record still naming this view (`unresponsive`),
   * so resolving it needs the person's acknowledgement of that. Resolves once the first write (the release of the rest)
   * landed; `settled` resolves once everything is let go.
   */
  close(opts: { retain?: Iterable<string>; until?: Promise<unknown> } = {}): Promise<void> {
    if (this.closed || this.closing) return this.chain.then(() => undefined);
    clearTimeout(this.delayTimer);
    clearTimeout(this.expiry);
    clearTimeout(this.refresh);
    this.refresh = undefined;
    this.delayTimer = undefined;
    this.unlisten?.();
    this.unlisten = undefined;
    const owned = this.host.owned();
    // Reserved but never handed to a session: refused at `commit` from now on, so dropped (its record was released whole).
    for (const id of this.reserved) if (!owned.has(id)) this.drops.add(id);
    this.reserved.clear();
    // Only what this view holds a token for and has something in: anything else has nothing to keep running.
    const retain = new Set([...(opts.retain ?? [])].filter((id) => this.held.has(id) && !!owned.get(id) && !isEmpty(owned.get(id)!)));
    for (const [id, c] of owned) {
      if (retain.has(id)) continue;
      if (isEmpty(c)) this.drops.add(id);
      else this.free.set(id, c);
    }
    if (!retain.size || !opts.until) {
      clearTimeout(this.beat);
      this.closed = true;
      this.finished = this.serial(() => this.reconcile({ owned: new Map() })).catch(() => undefined);
      return this.finished;
    }
    this.closing = retain;
    const first = this.serial(() => this.reconcile()).catch(() => undefined);
    this.finished = opts.until.then(() => undefined, () => undefined).then(() => this.finish());
    return first;
  }

  /** The runs a closed view kept records for are done: what is left of them is released, and the view stops. */
  private finish(): Promise<void> {
    const left = this.ownedNow();
    this.closing = undefined;
    this.closed = true;
    clearTimeout(this.beat);
    this.beat = undefined;
    clearTimeout(this.delayTimer);
    this.delayTimer = undefined;
    for (const [id, c] of left) {
      if (isEmpty(c)) this.drops.add(id);
      else this.free.set(id, c);
    }
    return this.serial(() => this.reconcile({ owned: new Map() })).catch(() => undefined);
  }

  /** Settles once a closed view let go of everything it held (at once, or after the runs it retained records for). */
  settled(): Promise<void> {
    return this.finished ?? this.chain.then(() => undefined);
  }

  /** Renew leases while this view holds something; stop the timer the moment it holds nothing. */
  private heartbeat(holding: boolean) {
    if (!holding || this.closed) {
      clearTimeout(this.beat);
      this.beat = undefined;
      return;
    }
    this.beat ??= setTimeout(() => {
      this.beat = undefined;
      void this.schedule(0);
    }, HEARTBEAT_MS);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const done = this.chain.then(fn, fn);
    this.chain = done.catch(() => undefined);
    return done;
  }

  /**
   * Compare-and-swap the shared list; `change` returns undefined for "nothing to write". Throws without atomic writes.
   * `chats`: chats whose fences are read on every try even when nothing of theirs is written (what the caller holds).
   */
  private async swap(change: (list: RecoveredDraft[]) => RecoveredDraft[] | undefined, chats: (string | undefined)[] = []): Promise<void> {
    const cas = this.kv.compareExchange?.bind(this.kv);
    if (!cas) throw new NoAtomicWrites();
    for (let n = 0; n < ATTEMPTS; n++) {
      const old = await this.kv.get<unknown>(UNSENT_KEY);
      const list = valid(old);
      let next = change(list);
      const writes = (n: RecoveredDraft[] | undefined): n is RecoveredDraft[] => !!n && JSON.stringify(n) !== JSON.stringify(list);
      // The fences of the chats this write writes records of, read after the list (`screen`): one found deleted is
      // worked out again without them. (Ends: each round adds a chat to the deleted ones.)
      let found = await this.screen(list, writes(next) ? next : [], chats);
      while (found) {
        next = change(list);
        found = writes(next) && await this.screen(list, next);
      }
      // A change that writes a deleted chat's record all the same (it does not look at deletions) fails closed.
      const dead = this.deadFn(list);
      if (next && writesOf(list, next).some((r) => dead(chatOf(r)))) throw new DeletedChatWrite();
      if (!next || JSON.stringify(next) === JSON.stringify(list)) {
        this.seen(list);
        return;
      }
      let swapped: boolean;
      try {
        swapped = await cas(UNSENT_KEY, old, next);
      } catch (e) {
        if (noAtomic(e)) throw new NoAtomicWrites();
        throw e;
      }
      if (swapped) {
        this.seen(next);
        this.signal?.post();
        return;
      }
    }
    throw new Error("Unsent messages changed too often in other views to save.");
  }

  /** Make storage match what this view owns now, what it let go of and what it dropped, in one atomic write. */
  private async reconcile(o: { owned?: Map<string, UnsentContent> } = {}): Promise<void> {
    const owned = o.owned ?? this.ownedNow();
    const free = new Map(this.free);
    const drops = new Set(this.drops);
    const dropConvs = new Set(this.dropConvs);
    const at = this.now();
    const lease = at + LEASE_MS;
    // Filled by `build` (run again on every compare-and-swap retry, against what storage holds then).
    let lost: LostRecord[] = [];
    let nextHeld = new Map<string, { gen: number; sig: string }>();
    let letGo = new Set<string>();
    /** Records this view held and no longer may act on (lost to another view, or released): a later send from one fails. */
    let revokedNow = new Set<string>();
    /** Deleted chats (fenced, `purgeConv`) whose records this view still held or let go of: they are not written. */
    let deadNow = new Set<string>();
    /** Ids of fresh records for newer edits whose original another view took (stable across retries). */
    const fresh = new Map<string, string>();
    const build = (list: RecoveredDraft[]): RecoveredDraft[] => {
      lost = [];
      nextHeld = new Map();
      letGo = new Set();
      revokedNow = new Set();
      deadNow = new Set();
      const dead = this.deadFn(list);
      const byId = new Map(list.map((r) => [r.id, r]));
      /** This view may still change record `id` (stored as `cur`): it holds its generation, or it never held it and no
       *  live view does. A record it held that is gone or moved on was taken, sent or discarded elsewhere. */
      const mine = (id: string, cur: RecoveredDraft | undefined) => {
        const h = this.held.get(id);
        if (h) return !!cur && cur.owner === this.me && genOf(cur) === h.gen;
        return !cur || !this.busy(cur);
      };
      const out = list.filter((r) => {
        // Mid-move: only its move settles it (`publishTransfer`, `abortTransfer`), never a drop or a deleted chat.
        if (r.transfer) return true;
        const chat = r.convId ?? r.fromConv;
        // Of a deleted chat (a write that raced its purge), even one this view still holds: never kept.
        if (dead(chat)) { if (this.held.has(r.id)) revokedNow.add(r.id); return false; }
        const holds = owned.get(r.id);
        if (holds && !isEmpty(holds)) return true;
        const gone = !!holds || drops.has(r.id) || (!!chat && dropConvs.has(chat));
        if (gone && mine(r.id, r)) { letGo.add(r.id); return false; }
        return true;
      });
      const write = (rec: RecoveredDraft) => {
        const i = out.findIndex((r) => r.id === rec.id);
        if (i >= 0) out[i] = rec;
        else out.push(rec);
      };
      const recOf = (id: string, c: UnsentContent, cur: RecoveredDraft | undefined, gen: number, owner: boolean): RecoveredDraft => ({
        id, kind: c.kind, text: c.text, attachments: c.attachments, at: cur?.at ?? at, gen,
        ...(c.convId ? { convId: c.convId } : {}), ...(c.fromConv ? { fromConv: c.fromConv } : {}), ...(c.lostImages ? { lostImages: c.lostImages } : {}),
        ...reviewedRoute(c.reviewedModelRoute ?? (c.kind !== "draft" ? cur?.reviewedModelRoute : undefined)),
        ...(owner ? { owner: this.me, leaseUntil: lease } : {}),
        // An admitted attempt stays marked as on its way through every later write of it (renewed or let go of) while
        // its outcome is unknown (`sending`). Only the view that still holds it (`put` writes nothing it lost) can say
        // otherwise, from its session's own verdict: `failed`, its run refused it or never started, so it did not go.
        ...(cur?.dispatch && c.kind === "sending" ? { dispatch: cur.dispatch } : {}),
      });
      const put = (id: string, c: UnsentContent, owner: boolean) => {
        const cur = byId.get(id);
        const h = this.held.get(id);
        // Mid-move: never written over (nor copied, which would be a second live copy) from here.
        if (cur?.transfer) return;
        // Its chat was deleted: nothing of it is written again, by its owner or as a release (edits made since included).
        const chat = c.convId ?? c.fromConv;
        if (dead(chat)) {
          if (h) revokedNow.add(id);
          deadNow.add(chat!);
          return;
        }
        if (!mine(id, cur)) {
          // Fenced: another view has it now (or sent or discarded it). Never written over, never brought back.
          const changed = !h || sigOf(c) !== h.sig;
          if (h) revokedNow.add(id);
          if (owner) lost.push({ id, changed });
          else if (changed) {
            // Let go of with edits made here after this view last saved it: those edits are kept, as a record of their own.
            let id2 = fresh.get(id);
            if (!id2) { id2 = `kept_${globalThis.crypto.randomUUID()}`; fresh.set(id, id2); }
            write(recOf(id2, c, undefined, 1, false));
          }
          return;
        }
        // The owner renewing keeps its generation; a new owner, a take-over or a release starts the next one.
        const gen = owner && h ? h.gen : genOf(cur) + 1;
        write(recOf(id, c, cur, gen, owner));
        if (owner) nextHeld.set(id, { gen, sig: sigOf(c) });
        // Released for any view to take: never this view's again without a fresh claim.
        else revokedNow.add(id);
      };
      for (const [id, c] of owned) if (!isEmpty(c)) put(id, c, true);
      for (const [id, c] of free) if (!owned.has(id)) put(id, c, false);
      if (jsonBytes(out) <= UNSENT_MAX_BYTES) return out;
      // Too large for one value: the records written here keep their image chips without the image data.
      const written = new Set([...owned.keys(), ...free.keys(), ...fresh.values()]);
      return out.map((r) => (written.has(r.id) ? slimmed(r) : r));
    };
    try {
      // (What this view holds is screened too, so a record of a chat deleted elsewhere is told as gone, never as lost.)
      await this.swap(build, [...owned.values(), ...free.values()].filter((c) => !isEmpty(c)).map((c) => c.convId ?? c.fromConv));
    } catch (e) {
      // Storage refused: what this view holds stays in memory (owned records live in the composer anyway; released ones
      // are offered from here), and the person is told it will not survive this view.
      for (const [id, c] of [...owned, ...free]) {
        if (isEmpty(c)) { this.memory.delete(id); continue; }
        this.memory.set(id, { id, kind: c.kind, text: c.text, attachments: c.attachments, at, ...(c.convId ? { convId: c.convId } : {}), ...(c.fromConv ? { fromConv: c.fromConv } : {}), ...(c.lostImages ? { lostImages: c.lostImages } : {}), ...reviewedRoute(c.reviewedModelRoute), ...(owned.has(id) ? { owner: this.me } : {}) });
      }
      for (const id of drops) this.memory.delete(id);
      // Still show what other views kept, if it can be read.
      try { this.seen(valid(await this.kv.get(UNSENT_KEY))); } catch { /* unreadable: keep the last copy */ }
      const why = e instanceof NoAtomicWrites
        ? "This host cannot save unsent messages safely across views (no atomic writes)"
        : `Unsent messages could not be saved (${e instanceof Error ? e.message : String(e)})`;
      const msg = `${why}: they are kept only while this view is open.`;
      // A passing error is tried again with the next renewal; a host without atomic writes never will be.
      if (!(e instanceof NoAtomicWrites)) this.heartbeat([...owned.values()].some((c) => !isEmpty(c)));
      this.host.failed(msg);
      this.host.changed();
      return;
    }
    // Only what this write carried is settled: a release or drop made while it ran waits for the next one.
    // (A release made while a write that still owned the record ran, e.g. `close` behind a queued write, was written as
    // owned, not released: it stays for the next write.)
    for (const [id, c] of free) if (!owned.has(id) && this.free.get(id) === c) this.free.delete(id);
    for (const id of drops) this.drops.delete(id);
    // Attempts the host reports as owned were handed to their sessions: no longer between reservation and send.
    for (const id of owned.keys()) this.reserved.delete(id);
    for (const id of dropConvs) this.dropConvs.delete(id);
    for (const id of [...owned.keys(), ...free.keys(), ...drops]) this.memory.delete(id);
    // The fencing tokens follow what was written: renewed or new ones kept, let-go and lost ones forgotten.
    for (const id of letGo) this.held.delete(id);
    for (const id of revokedNow) this.revoke(id);
    for (const r of lost) this.revoke(r.id);
    for (const [id, h] of nextHeld) this.held.set(id, h);
    if (lost.length) this.host.lost(lost);
    if (deadNow.size) this.host.gone?.([...deadNow]);
    this.heartbeat([...owned.values()].some((c) => !isEmpty(c)));
    this.host.changed();
  }
}
