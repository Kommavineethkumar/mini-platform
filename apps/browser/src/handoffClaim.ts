// The durable, fenced owner record of one tab: which Browser view holds its page, and the transition (if any) that is
// moving it. It lives in app KV under `browser.handoff.tab.<tabId>` and is only ever changed with the host's atomic
// `storage.kv compareExchange`, so of two views (or two documents of one view) racing for a tab exactly one wins.
//
//   { v: 2, epoch, holder?, applied: [hand-off ids], txn?: { id, by, doc, op?, at } }
//
// Every ownership transition goes through it:
//   * a *take* (a pop-out hand-off's move, "Show it here", a drag, an agent taking its tab: `takePageCommitted`) runs as
//     a transaction: `beginTransition` writes `txn` (epoch+1), the caller moves the page, and `commit` swaps exactly
//     the record it wrote for `{holder: me, applied (+ the hand-off id)}` (epoch+1). Ownership and "this hand-off was
//     applied" change in one exchange, so a hand-off is never recorded without the move or the other way round;
//   * a *placement* of a tab nobody holds (`claimHolder`, the automatic claim when a view first shows a page) swaps the
//     record for `{holder: me}` directly.
//
// Fencing. A transaction has no lease that ends it by itself: the record does not assume that a view whose heartbeat
// stopped (OWNER_TTL), or whose transaction is old, has stopped running. A competitor may *preempt* a transaction (a
// hand-off after HANDOFF_LEASE_MS, a person's explicit take at once, an earlier document of the same view at once) by
// writing its own; the preempted mover's `commit` then compares against a record that is gone and fails, whenever it
// runs, and the mover gives the page back (`pages.ts`). A holder that is presumed gone is replaced the same way (epoch
// bump), and when it runs again its heartbeat sees `holder` is someone else and lets the page go. So the only use of
// time is *when* a competitor may proceed; which write wins is decided by the exchange alone.
//
// What this is not:
//   * exactly-once beyond its memory: `applied` keeps the last APPLIED_PER_TAB ids per tab, and the record is only as
//     durable as app KV. A wiped record lets a redelivered move apply again (no tab is closed, no page data dropped).
//   * by itself, a fence on the page: the host enforces that part. A take adopts a live page with its transaction's
//     epoch as a fencing token (`Transition.fence`, `wv.adopt` `fence`), and the host adopts a page only with a token
//     above every token it adopted that page with before. A mover paused before its adoption therefore cannot take
//     the page from a later winner, whatever the timing. A mover that adopted and then stopped (crashed before its
//     commit) leaves the record naming the previous holder with a stale transaction; that holder's heartbeat preempts
//     it after HANDOFF_LEASE_MS and adopts its page back with a higher token (`pages.ts`, `reclaim`; a failed attempt
//     restores the stale marker, `abort({restore})`, so it is retried). Whether the host fences is negotiated before
//     the first adoption under a transaction (`wv.probeAdoptFencing`); on a host that does not (or while unknown) a
//     take under a transaction makes a replacement page instead of adopting, so no adoption there is ever unfenced.
//   * available on hosts without `compareExchange`: there moves with a hand-off id are refused (ATOMIC_UNSUPPORTED) and
//     the other takes fall back to the unfenced owners map (`pages.ts`, `legacy`).
import { KV } from "./core/types";
import type { Owners } from "./core/ownership";
import { mini } from "./mini";

export interface TabTxn { id: string; by: string; doc: string; op?: string; at: number }
export interface TabRecord { v: 2; epoch: number; holder?: string; applied: string[]; txn?: TabTxn }
/** How long a hand-off waits for another view's transaction before preempting it (a deferred commit takes ≤ 30 s). */
export const HANDOFF_LEASE_MS = 45_000;
export const APPLIED_PER_TAB = 64;
export const recordKey = (tabId: string) => `browser.handoff.tab.${tabId}`;

/** The two KV operations the record needs; `get` must throw when storage cannot be read. */
export interface AtomicKv {
  get(key: string): Promise<unknown>;
  /** Replace `expected` (undefined: missing) with `replacement` (undefined: delete) atomically; false when it differed. */
  compareExchange(key: string, expected: unknown, replacement: unknown): Promise<boolean>;
}

export const ATOMIC_UNSUPPORTED = "This version of Mini cannot record tab moves safely, so this window did not take the tab. It stays where it was.";
export const FENCED_ERROR = "Another window took this tab while it was moving here. It stays there.";
export const COMMIT_UNCERTAIN = "This window could not confirm that the tab moved here. It keeps the page while Mini finds out.";
export class AtomicUnsupportedError extends Error { constructor() { super(ATOMIC_UNSUPPORTED); this.name = "AtomicUnsupportedError"; } }
export class FencedError extends Error { constructor() { super(FENCED_ERROR); this.name = "FencedError"; } }
/**
 * A commit whose outcome storage did not tell: an exchange failed without an answer and what is stored now could not be
 * read, or no longer shows whether that exchange went through. The commit may have happened, so nothing may be rolled
 * back on it (the page stays); `Transition.settle` resolves it later against the record the commit meant to write.
 */
export class CommitUncertainError extends Error { constructor() { super(COMMIT_UNCERTAIN); this.name = "CommitUncertainError"; } }

/** App KV through the host (`storage.kv`), as the Agent's store uses it. */
export const hostKv: AtomicKv = {
  get: (key) => mini.kv.get(key, mini.context?.workspace),
  async compareExchange(key, expected, replacement) {
    const wrap = (v: unknown) => (v === undefined ? { present: false } : { present: true, value: v });
    let r: { swapped?: unknown } | undefined;
    try {
      r = await mini.cap<{ swapped?: unknown }>("storage.kv", "compareExchange", { key, expected: wrap(expected), replacement: wrap(replacement) });
    } catch (e) {
      // An older host answers an operation it does not have with `invalid_input` ("storage.kv has no operation ...").
      if (/has no operation/.test(String((e as Error)?.message ?? e))) throw new AtomicUnsupportedError();
      throw e;
    } finally {
      (mini.kv as { invalidate?: (key?: string) => void }).invalidate?.(key);
    }
    if (typeof r?.swapped !== "boolean") throw new AtomicUnsupportedError();
    return r.swapped;
  },
};

const token = () => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID ? c.randomUUID().replace(/-/g, "") : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
};
/** This document (one run of a view's code). Two documents of one view never share it. */
export const DOC_ID = token();

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const str = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 128;
/** `null`: no record yet; `"corrupt"`: something that is not a record. A v1 record (leased hand-offs) is read as v2. */
export function parseRecord(raw: unknown): TabRecord | null | "corrupt" {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return "corrupt";
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.applied) || !r.applied.every((x) => typeof x === "string" && ID.test(x))) return "corrupt";
  const applied = r.applied as string[];
  if (r.v === 1) {
    const p = r.pending as { id?: unknown; by?: unknown; until?: unknown } | undefined;
    if (p === undefined) return { v: 2, epoch: 0, applied };
    if (!p || !str(p.id) || !str(p.by) || !Number.isFinite(p.until)) return "corrupt";
    // A v1 lease had no document; read it as another document's, started a lease ago.
    return { v: 2, epoch: 0, applied, txn: { id: `v1${p.id}`, by: p.by, doc: "v1", op: p.id, at: (p.until as number) - HANDOFF_LEASE_MS } };
  }
  if (r.v !== 2 || !Number.isSafeInteger(r.epoch) || (r.epoch as number) < 0) return "corrupt";
  if (r.holder !== undefined && !str(r.holder)) return "corrupt";
  let txn: TabTxn | undefined;
  if (r.txn !== undefined) {
    const t = r.txn as Partial<TabTxn>;
    if (!t || typeof t !== "object" || !str(t.id) || !str(t.by) || !str(t.doc) || !Number.isFinite(t.at) || (t.op !== undefined && !(typeof t.op === "string" && ID.test(t.op)))) return "corrupt";
    txn = { id: t.id, by: t.by, doc: t.doc, at: t.at!, ...(t.op !== undefined ? { op: t.op } : {}) };
  }
  return { v: 2, epoch: r.epoch as number, applied, ...(r.holder !== undefined ? { holder: r.holder as string } : {}), ...(txn ? { txn } : {}) };
}

const record = (epoch: number, applied: string[], holder?: string, txn?: TabTxn): TabRecord =>
  ({ v: 2, epoch, applied: applied.slice(-APPLIED_PER_TAB), ...(holder !== undefined ? { holder } : {}), ...(txn ? { txn } : {}) });
const withId = (applied: string[], id: string) => [...applied.filter((x) => x !== id), id];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Is the stored value `raw` exactly the record `r` (compared parsed, so the host's key order does not matter)? */
const isRecord = (raw: unknown, r: TabRecord) => { const p = parseRecord(raw); return !!p && p !== "corrupt" && same(p, parseRecord(r)); };

/** The tab's record as stored now. Throws when storage cannot be read; `"corrupt"` for an unreadable value. */
export async function readRecord(kv: Pick<AtomicKv, "get">, tabId: string): Promise<TabRecord | null | "corrupt"> {
  return parseRecord(await kv.get(recordKey(tabId)));
}

/**
 * Transaction ids this module is running: a `beginTransition` still deciding (its exchange may be in flight), or a
 * transition handed to a caller that has not ended (an uncertain commit stays until `settle` resolves it). A marker of
 * this document whose id is not here is *abandoned*: a begin whose exchange went through after its call gave up (an
 * answer lost, then storage unreadable). No caller holds a `Transition` for it, so nothing moved under it and it may
 * be preempted at once, by this document too, which would otherwise wait on it forever.
 */
const running = new Set<string>();
/** Is `txn` a transition this very document is running (not preemptible)? An abandoned marker of it is not. */
export const ownTxn = (txn: TabTxn | undefined, me: string, doc = DOC_ID) => !!txn && txn.by === me && txn.doc === doc && running.has(txn.id);
/** How many exchanges of one begin may fail without an answer before it gives up (each one resolved by a read). */
const BEGIN_UNANSWERED = 3;

export type Begin =
  /** The hand-off `op` is in `applied` already: re-show only, never move. */
  | { kind: "replay" }
  /** The tab moved on since this hand-off was made (`check` said no): leave it where it is. */
  | { kind: "superseded" }
  /** The transaction is ours: move the page, then `commit()` (false: fenced out, give the page back) or `abort()`. */
  | ({ kind: "leased" } & Transition);

export interface Transition {
  readonly tabId: string;
  /** The holder the record named when the transaction began (the view the page is taken from, if any). */
  readonly from: string | undefined;
  /** Another view's (or document's) transaction this one replaced when it began, if any. */
  readonly preempted: TabTxn | undefined;
  /**
   * This transaction's fencing token for the host (`wv.adopt` `fence`): the epoch of the record it wrote. Any take that
   * begins after this one (preempting it, or after it committed) writes a higher epoch, so a host that only adopts with
   * a rising token refuses this mover once a later one adopted the page, however long this mover was paused.
   */
  readonly fence: number;
  /** The transaction marker this take wrote (`txn` of its record). */
  readonly marker: TabTxn;
  /** The record epoch at which `commit` made this view the holder; undefined until a commit went through. */
  readonly committedEpoch: number | undefined;
  /**
   * The host refused `fence` because it adopted the page with `above` before (the record was wiped or replaced, so its
   * epochs started over). Iff the record is still exactly ours, move our epoch past `above` (fencing every competitor
   * the same way, since they must exchange against it) and return true; false when we were preempted meanwhile.
   */
  raiseFence(above: number): Promise<boolean>;
  /** Is the record still exactly the one this transaction wrote (not preempted, not ended)? False when unreadable. */
  current(): Promise<boolean>;
  /**
   * Make this view the holder (and record the hand-off id) iff the record is still exactly ours. True: committed;
   * false: preempted (definitely: another write replaced ours). Rejects with `CommitUncertainError` when storage did
   * not tell which (the commit may have gone through): never treat that as a loss; `settle()` it later.
   */
  commit(): Promise<boolean>;
  /**
   * Resolve a commit that ended uncertain against the record it meant to write: `committed` (it is stored, or it is
   * written now because the record is still exactly ours), `fenced` (provably another write replaced ours),
   * `abandoned` (the record moved on past ours, or was wiped, so which way the commit went is unknowable, but no write
   * of ours can land any more: the transaction ends and the record decides), or still `uncertain` (storage did not
   * answer: the transaction keeps running, so this document starts no overlapping take of the tab). `committed` at once
   * after a commit that went through; `uncertain` before any commit was attempted.
   */
  settle(): Promise<"committed" | "fenced" | "abandoned" | "uncertain">;
  /**
   * End the transaction without a move (the holder stays). A transaction that was preempted is left alone. `restore`:
   * put this (stale) transaction marker back instead of clearing it, at a new epoch, so whatever recovers from it (a
   * holder's `reclaim` after a mover stopped between adoption and commit) still sees it and can try again later. The
   * restored mover stays fenced: its commit compares against a record that is gone.
   */
  abort(opts?: { restore?: TabTxn }): Promise<void>;
}

/**
 * The marker a take leaves when it adopted the live page and then ended without its commit: the host binds the page to
 * this view while the record still names the previous holder, so that holder must take it back (`pages.ts`, `reclaim`).
 * It is this take's marker, already stale (any holder may preempt it at once), under a document id no running document
 * has, so this very document does not mistake it for a take it is still running (`ownTxn`).
 */
export function strandedMarker(t: Pick<Transition, "marker">, now = Date.now()): TabTxn {
  return { ...t.marker, doc: `${t.marker.doc}~`.slice(0, 128), at: Math.min(t.marker.at, now - HANDOFF_LEASE_MS) };
}

export interface BeginOptions {
  /** The hand-off id this take applies (pop-out moves); recorded in `applied` by `commit`. */
  op?: string;
  /** Is the take still current, given the record (and whatever else the caller reads)? Run before writing `txn`. */
  check?(rec: TabRecord | null): Promise<boolean>;
  /** How long another view's transaction blocks this one before it is preempted (0: at once). */
  preemptAfterMs?: number;
  /** This document (tests: two documents of one view in one module). */
  doc?: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Give up waiting after this many rounds (each at most 250 ms). */
  maxRounds?: number;
}

/** Begin a take of `tabId` by view `me`. Throws when storage fails (nothing moved) or the host has no compareExchange. */
export async function beginTransition(kv: AtomicKv, tabId: string, me: string, o: BeginOptions = {}): Promise<Begin> {
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const doc = o.doc ?? DOC_ID;
  const wait = o.preemptAfterMs ?? HANDOFF_LEASE_MS;
  const key = recordKey(tabId);
  const rounds = o.maxRounds ?? Math.ceil(wait / 250) + 40;
  /**
   * Records this begin proposed whose exchange failed without an answer: each may have gone through (now, or later,
   * while it is still in flight). A read that finds exactly one of them stored is that exchange's answer: the take is
   * ours. Their ids stay `running` until this call returns, so this document does not preempt its own pending write.
   */
  const proposed: TabRecord[] = [];
  let unanswered = 0;
  let won: TabRecord | undefined;
  try {
    for (let round = 0; round < rounds; round++) {
      const raw = await kv.get(key);
      const landed = proposed.find((p) => isRecord(raw, p));
      if (landed) { won = landed; return transition(kv, tabId, me, landed, o.op, landedPreempted(landed)); }
      let rec = parseRecord(raw);
      if (rec === "corrupt") {
        if (o.op) {
          // Whether this hand-off was applied is unknown, so it does not move (fail closed). A fresh record replaces the
          // bad one so later takes work again; this id goes into it as handled.
          console.warn(`[browser] unreadable owner record for tab ${tabId}; this move is not applied`);
          await kv.compareExchange(key, raw, record(1, [o.op])).catch(() => false);
          return { kind: "replay" };
        }
        rec = null; // a take without a hand-off id replaces it (whoever wrote it cannot commit against it)
      }
      if (o.op && rec?.applied.includes(o.op)) return { kind: "replay" };
      const t = now();
      const txn = rec?.txn;
      // Another document of this same view, or an abandoned begin of this one: nothing runs under it (one document per
      // view runs at a time, and an abandoned begin handed no caller a transition), and our write fences it anyway.
      const sameViewIdle = !!txn && txn.by === me && !ownTxn(txn, me, doc);
      if (txn && !sameViewIdle) {
        // Ours, still running: wait for it to end. Anyone else's: wait for it, then preempt it (fenced the same way).
        const left = txn.at + wait - t;
        if (txn.doc === doc && txn.by === me) { await sleep(Math.max(1, Math.min(250, left > 0 ? left : 250))); continue; }
        if (left > 0) { await sleep(Math.max(1, Math.min(250, left))); continue; }
      }
      if (o.check && !(await o.check(rec))) return { kind: "superseded" };
      const epoch = (rec?.epoch ?? 0) + 1;
      const mine = record(epoch, rec?.applied ?? [], rec?.holder, { id: token(), by: me, doc, at: t, ...(o.op ? { op: o.op } : {}) });
      running.add(mine.txn!.id);
      preemptedBy.set(mine.txn!.id, txn);
      let swapped: boolean;
      try { swapped = await kv.compareExchange(key, raw ?? undefined, mine); } catch (e) {
        // No answer: it may have gone through. The next read decides against exactly this proposal.
        proposed.push(mine);
        if (++unanswered > BEGIN_UNANSWERED) throw e;
        continue;
      }
      if (!swapped) { running.delete(mine.txn!.id); preemptedBy.delete(mine.txn!.id); continue; } // changed under us: look again
      won = mine;
      return transition(kv, tabId, me, mine, o.op, landedPreempted(mine)); // not spread: `fence` is a live getter
    }
    throw new Error("Another window is still moving this tab. Try again in a moment.");
  } finally {
    // Every proposal but the one that became the transition is abandoned: if it lands later it is preemptible at once.
    for (const p of proposed) if (p !== won) { running.delete(p.txn!.id); preemptedBy.delete(p.txn!.id); }
    if (won) preemptedBy.delete(won.txn!.id);
  }
  /**
   * The transaction the record `p` replaced when it was written. Never one of this document's own (running or
   * abandoned): nothing to restore for those, since no caller moved a page under an abandoned begin.
   */
  function landedPreempted(p: TabRecord) { const txn = preemptedBy.get(p.txn!.id); return txn && !(txn.by === me && txn.doc === doc) ? txn : undefined; }
}
/** Proposal id → the marker the record it was exchanged against carried (what it preempts if it lands). */
const preemptedBy = new Map<string, TabTxn | undefined>();

function transition(kv: AtomicKv, tabId: string, me: string, begun: TabRecord, op?: string, preempted?: TabTxn): { kind: "leased" } & Transition {
  const key = recordKey(tabId);
  const id = begun.txn!.id;
  /** This transaction no longer runs: its marker (if one is still stored) is abandoned, so this document may preempt it. */
  const finish = () => { running.delete(id); };
  let ended: Promise<boolean> | undefined;
  let committedEpoch: number | undefined;
  /** The record this transaction wrote (`raiseFence` replaces it with a higher epoch). */
  let mine = begun;
  /** The record `commit` meant to write (what an uncertain commit is settled against). */
  let intended: TabRecord | undefined;
  /** An uncertain commit found the record moved on past ours: final, though which way it went is unknowable. */
  let abandoned = false;
  /**
   * What is stored says about an exchange of `mine` for `next` that may have gone through: `won` (it is `next`),
   * `pending` (still exactly `mine`: nothing went through, the exchange may be tried again), `lost` (provably someone
   * else's: every writer moves a record it read to exactly the next epoch, so a record at `mine.epoch + 1` that is not
   * `next` is the one write that replaced `mine`, and it was not ours), or `gone` (anything else: `next` may have gone
   * through and been moved on from since, or the record was wiped). `gone` is final: our exchanges compare against
   * exactly `mine`, which carries this transaction's unique id and is never stored again once replaced, so no write
   * of ours, even one still in flight, can land after it.
   */
  const resolve = (stored: unknown, next: TabRecord): "won" | "lost" | "pending" | "gone" => {
    if (isRecord(stored, next)) return "won";
    if (isRecord(stored, mine)) return "pending";
    const rec = parseRecord(stored);
    return rec && rec !== "corrupt" && rec.epoch === mine.epoch + 1 ? "lost" : "gone";
  };
  /**
   * Swap our record for `next`. An exchange that answered `false` before any of ours failed without an answer is a
   * definite loss. Once one failed without an answer it may still have gone through, so a later `false` proves nothing
   * by itself: what is stored decides (`resolve`): `gone` when it does not tell but nothing of ours can land any more,
   * and `uncertain` when storage did not answer (never `lost`: the caller would roll back a move that happened).
   */
  const swap = async (next: TabRecord, ambiguous = false): Promise<"won" | "lost" | "gone" | "uncertain"> => {
    for (let attempt = 0; attempt < 4; attempt++) {
      if (ambiguous) {
        let stored: unknown;
        try { stored = await kv.get(key); } catch { continue; } // unreadable: still unknown, look again
        const verdict = resolve(stored, next);
        if (verdict !== "pending") return verdict;
        // Still exactly ours: no exchange of ours went through, so trying it again cannot apply it twice.
      }
      let swapped: boolean;
      try { swapped = await kv.compareExchange(key, mine, next); } catch { ambiguous = true; continue; }
      if (swapped) return "won";
      if (!ambiguous) return "lost";
    }
    return ambiguous ? "uncertain" : "lost";
  };
  return {
    kind: "leased",
    tabId,
    from: begun.holder,
    preempted,
    get fence() { return mine.epoch; },
    get marker() { return mine.txn!; },
    get committedEpoch() { return committedEpoch; },
    async raiseFence(above: number) {
      if (ended || !Number.isSafeInteger(above) || above < mine.epoch) return false;
      const next: TabRecord = { ...mine, epoch: above + 1 };
      let swapped = false;
      try { swapped = await kv.compareExchange(key, mine, next); } catch {
        // No answer: what is stored decides, against exactly the record we proposed (unreadable: not raised).
        try { swapped = isRecord(await kv.get(key), next); } catch { swapped = false; }
      }
      if (swapped) mine = next;
      return swapped;
    },
    // Compared as a record, not as JSON text: the host hands a stored object back with its keys sorted, whatever order they
    // were written in, so the stored value is never the same text as `mine` (a transaction that asked this was "no longer
    // current" the moment it began, and every move off a real host was fenced out).
    current: async () => { if (ended) return false; try { return isRecord(await kv.get(key), mine); } catch { return false; } },
    commit: () => (ended ??= (async () => {
      const next = record(mine.epoch + 1, op ? withId(mine.applied, op) : mine.applied, me);
      intended = next;
      const outcome = await swap(next);
      if (outcome === "won") committedEpoch = next.epoch;
      if (outcome === "uncertain") throw new CommitUncertainError(); // still running until `settle` resolves it
      finish();
      if (outcome === "gone") { abandoned = true; throw new CommitUncertainError(); } // ended; `settle` says `abandoned`
      return outcome === "won";
    })()),
    async settle() {
      if (committedEpoch !== undefined) return "committed";
      if (abandoned) return "abandoned";
      if (!intended) return "uncertain";
      const outcome = await swap(intended, true);
      if (outcome === "won") committedEpoch = intended.epoch;
      if (outcome === "gone") abandoned = true;
      if (outcome !== "uncertain") finish();
      return outcome === "won" ? "committed" : outcome === "lost" ? "fenced" : outcome === "gone" ? "abandoned" : "uncertain";
    },
    // A no-op once the transaction ended, an uncertain commit included (`settle` resolves that one, never an abort).
    abort: async (opts) => {
      if (ended) { await ended.catch(() => false); return; }
      // Ended either way: a clear that storage did not confirm leaves an abandoned marker, which is preemptible at once.
      await (ended = swap(record(mine.epoch + 1, mine.applied, mine.holder, opts?.restore)).then(() => false)).catch(() => false);
      finish();
    },
  };
}

export interface ClaimHolderOptions {
  /** May this view replace `rec.holder` (another view's, or none)? Only asked when the holder is not already us. */
  allow(rec: TabRecord | null): boolean;
  /** Another view's transaction older than this is preempted (fenced); a younger one makes the claim fail. */
  preemptAfterMs?: number;
  doc?: string;
  now?: () => number;
}

/** Make `me` the holder of `tabId` directly (placing a tab nobody holds). False when not allowed or lost a race. */
export async function claimHolder(kv: AtomicKv, tabId: string, me: string, o: ClaimHolderOptions): Promise<boolean> {
  const key = recordKey(tabId);
  const doc = o.doc ?? DOC_ID;
  const now = o.now ?? Date.now;
  for (let attempt = 0; attempt < 4; attempt++) {
    const raw = await kv.get(key);
    const parsed = parseRecord(raw);
    const rec = parsed === "corrupt" ? null : parsed;
    const txn = rec?.txn;
    if (txn) {
      if (ownTxn(txn, me, doc)) return true; // our own take is running: it decides
      const stale = txn.by === me || now() - txn.at >= (o.preemptAfterMs ?? HANDOFF_LEASE_MS);
      if (!stale) return false;
    } else if (rec?.holder === me) return true;
    if (rec?.holder !== me && !o.allow(rec)) return false;
    if (await kv.compareExchange(key, raw ?? undefined, record((rec?.epoch ?? 0) + 1, rec?.applied ?? [], me))) return true;
  }
  return false;
}

/** The owners map as stored now (not this view's cached copy). Throws when it cannot be read. */
export async function storedOwners(kv: Pick<AtomicKv, "get"> = hostKv): Promise<Owners> {
  const v = await kv.get(KV.owners);
  return v && typeof v === "object" ? (v as Owners) : {};
}
