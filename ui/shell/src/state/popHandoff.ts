// The handoff state of one pop-out window's app view (`/?pop=<app>/<view>`). Pure: no DOM, no bridge calls.
//
// Every handoff (the cold params in the window's address, and each warm one) has a stable `id`. The shell delivers it
// at least once to a document that can complete it explicitly, and the app makes applying it idempotent by that id:
// together that is the only "exactly once" on offer, and it holds only for apps that do both (the Browser does).
//
// Three things are kept apart:
//   * the view's *state*: the latest handoff a document took, and whether a document *completed* it (`applied`).
//     Every new document of the view starts from it in `init.view.params`. While it is not completed the init also
//     carries its id (`init.view.handoff`) and `resume:false`, so the next document applies it (idempotently) instead of
//     skipping it.
//   * *queued* events: accepted handoffs no document has been given yet, in `seq` order.
//   * *in-flight* events: posted to one document (`doc`) and not settled yet. Only that document's answer settles one.
//     No answer is not an answer: an event stays in flight until it is answered or its document goes away, and then
//     the next document gets it again (`redelivered`), ahead of newer ones.
//
// Documents come in two kinds, told apart by their `hello`:
//   * *capable* (`hello.handoff: 1`): the app has a completion consumer (`mini.onViewParams`). The SDK answers an
//     event only after it finished with it (`output.applied`), and reports the init's handoff with `handoff.done`. The
//     current SDK says so only when the app has such a consumer, and announces one that subscribes (or leaves) after
//     its `hello` with `handoff.mode` (`mode`): from then on the document is judged capable (or not) for later events;
//     its init keeps the semantics it started with. A *receipt* (`output.received` without `applied`) never completes
//     a move, whatever the document said: it is kept in flight like a failure, so the next document gets it again.
//   * *legacy* (older SDKs): they cannot complete anything and may not tell a repeat of their `hello` from a new
//     document. They get at-most-once delivery: an event is never posted to a legacy document twice (it is marked
//     `once`, saved with it), an unanswered one counts as handed out, and the one-time move keys of the Browser
//     (`ONE_TIME_KEYS`) reach a legacy document's init only in its window's very first one.
//
// Nothing accepted is lost to a document that cannot complete it. A *move* accepted for a capable document is never
// posted to a legacy one (it could not report it, and could not apply it safely): when the window's next document
// turns out legacy (an app downgrade, or a reload into an older app), unresolved moves, and every event behind them so
// their order holds, stay queued for the next capable document. The same goes for an init handoff that is a move and
// was not completed. A legacy document still gets the events ahead of the first unresolved move.
//
// A warm *move* is accepted only while the window's document is known to be capable (the last `hello` said so; the
// knowledge is saved with the state, so a reloaded shell keeps it). Before any document said `hello`, or for a legacy
// one, a move is refused at intake: accepting it and then finding out it cannot be completed would acknowledge an
// operation the window may never make. (A move accepted for a capable document whose next document turns out legacy
// waits for a capable one, see above.)
//
// An answer settles an event as `applied` (the app finished it), `received` (best effort), or `failed` (the app's
// listener rejected it: `output.applied: false`). A failed event is not completed: like an unanswered one it stays in
// flight, the document that failed it is not asked again, and the next document gets it again (`redelivered`). An init
// handoff a capable document owes (`init.view.handoff`, not yet `handoff.done {ok:true}`: still applying, failed, or
// never answered) is never overwritten by a later event that document settles (applied or received): the state moves
// on to that event, and the init handoff is kept in flight to that document under its id, so a late `handoff.done`
// settles it, and otherwise the next document gets it again, as an event with its id.
//
// Guarantees, and what they are not:
//   * intake is refused (to the caller, synchronously) on overflow, when the handoff could not be saved, and for a
//     move into a document not known to be capable: an accepted handoff is in this window's store before anyone is
//     told it was accepted;
//   * events are posted in `seq` order, at most once per document;
//   * the cold params in the window's address are never treated as fresh by a shell that cannot read what it saved
//     (blocked or corrupt storage, or a reload without a snapshot): it resumes instead (fails closed);
//   * a failed save after acceptance (settle, complete) keeps the in-memory state but stops intake; the store may then
//     still hold an event as in flight, so a reloaded shell redelivers an event the app already applied. The app's
//     idempotency (the handoff id) is what keeps that from applying twice.

import type { FrameCtx } from "../frame/bridge";

/**
 * What `AppFrame` asks of a frame that has a handoff controller: `begin` when a document said `hello` (its init's
 * `view.params`, `view.resume` and `view.handoff`), `ready` once that init was posted (post the queued events), `done`
 * when the document reports the init's handoff completed (`handoff.done`).
 */
export interface FrameHandoff { begin(capable: boolean): HandoffInit; ready(ctx: FrameCtx): void; done(id: string, ok: boolean): void; mode(complete: boolean): void }

/** Handoffs not yet settled (queued plus in flight). Matches the desktop's native queue (`PopHandoff::MAX_PENDING`). */
export const MAX_POP_HANDOFFS = 64;

/**
 * Params keys that make a Browser handoff a one-time move (state/tabDrop.ts and the Browser's `windowTab` build them).
 * Re-applying them later can take a tab back from wherever it went since, so a legacy document, which cannot honour
 * `resume`, never gets them twice.
 */
export const ONE_TIME_KEYS = ["moveTab", "adoptFrom"] as const;

/** `once`: posted to a legacy document already (at most once: it is never posted again, it counts as handed out). */
export interface HandoffEntry { seq: number; id: string; params: unknown; redelivered?: boolean; once?: boolean }
/** `once`: its move keys went to a legacy document's init (the window's first): at most once, not held back again. */
export interface HandoffState { seq: number; id: string; params: unknown; applied: boolean; once?: boolean }

/** What a new document of the view starts from. `doc` names that document for `settle`. */
export interface HandoffInit { seq: number; params: unknown; resume: boolean; doc: number; handoff?: string }

export type Intake = { ok: true; seq: number; id: string } | { ok: false; error: string };

/**
 * How an in-flight event ended for the document it was posted to: `applied` (the app's listener finished with it),
 * `received` (an answer without completion: best effort, or a legacy SDK), `failed` (the app's listener rejected it),
 * `unanswered` (no answer in time).
 */
export type Settlement = "applied" | "received" | "failed" | "unanswered";

/** Where the controller keeps its state across a shell reload (the window's `sessionStorage`). */
export interface HandoffStore { load(): unknown; save(snapshot: HandoffSnapshot): void }

/** `capable`: what the last document's `hello` said (absent: no document yet, or a snapshot from before it was kept). */
export interface HandoffSnapshot { v: 3; last: number; started: boolean; confirmed: number; capable?: boolean; state: HandoffState; queue: HandoffEntry[]; inflight: HandoffEntry[] }

export const OVERFLOW_ERROR = "Could not deliver to this window: too many pending requests. Try again when it is ready.";
export const STORAGE_ERROR = "This window cannot save the request, so it did not take it. Reload the window and try again.";
export const LEGACY_MOVE_ERROR = "The app in that window is out of date and cannot take a moved tab safely. Update it, or move the tab another way.";
export const STARTING_MOVE_ERROR = "That window is still starting, so it cannot take a moved tab yet. Try again in a moment.";

/** The `params` a pop-out was opened with (`?params=<json>`). */
export function urlPopParams(search: string): unknown {
  try { const p = new URLSearchParams(search).get("params"); return p ? JSON.parse(p) : undefined; } catch { return undefined; }
}

/** Does `params` carry a one-time move? */
export function isMove(params: unknown): boolean {
  return !!params && typeof params === "object" && !Array.isArray(params) && ONE_TIME_KEYS.some((k) => !!(params as Record<string, unknown>)[k]);
}

/** `params` without its one-time move keys (what a legacy document may see again). */
export function withoutMove(params: unknown): unknown {
  if (!isMove(params)) return params;
  const out = { ...(params as Record<string, unknown>) };
  for (const k of ONE_TIME_KEYS) delete out[k];
  return out;
}

/** A random handoff id; not a secret, unique per window session. */
export function newHandoffId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  const r = c?.randomUUID ? c.randomUUID().replace(/-/g, "") : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  return `h${r}`;
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const isEntry = (e: unknown): e is HandoffEntry =>
  !!e && typeof e === "object" && Number.isSafeInteger((e as HandoffEntry).seq) && (e as HandoffEntry).seq > 0 && ID.test(String((e as HandoffEntry).id));
const isState = (e: unknown): e is HandoffState => isEntry(e) && typeof (e as HandoffState).applied === "boolean";
const bySeq = (a: HandoffEntry, b: HandoffEntry) => a.seq - b.seq;
const plain = ({ seq, id, params, redelivered, once }: HandoffEntry): HandoffEntry => ({ seq, id, params, ...(redelivered ? { redelivered: true } : {}), ...(once ? { once: true } : {}) });
/** For a new document: delivered again, no longer marked as posted. */
const again = (e: HandoffEntry): HandoffEntry => ({ seq: e.seq, id: e.id, params: e.params, redelivered: true });

function parseSnapshot(raw: unknown): HandoffSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Partial<HandoffSnapshot>;
  if (s.v !== 3 || !Number.isSafeInteger(s.last) || typeof s.started !== "boolean" || !isState(s.state)) return null;
  if (!Array.isArray(s.queue) || !Array.isArray(s.inflight) || !s.queue.every(isEntry) || !s.inflight.every(isEntry)) return null;
  if (s.queue.length + s.inflight.length > MAX_POP_HANDOFFS) return null;
  const confirmed = Number.isSafeInteger(s.confirmed) ? s.confirmed! : 0;
  return { v: 3, last: s.last!, started: s.started, confirmed, ...(typeof s.capable === "boolean" ? { capable: s.capable } : {}), state: s.state, queue: s.queue, inflight: s.inflight };
}

export interface PopHandoffOptions {
  /** This shell document was loaded by a reload (or back/forward): its address's cold params were seen before. */
  reloaded?: boolean;
  /** Diagnostics for a failed save (the console in the app). */
  onStoreError?: (what: string) => void;
  /** Handoff ids (tests). */
  newId?: () => string;
}

export class PopHandoff {
  private last: number;
  private started: boolean;
  private confirmedSeq: number;
  private state: HandoffState;
  private queue: HandoffEntry[];
  /** Posted to document `doc`, waiting for its answer. */
  private inflight: (HandoffEntry & { doc: number })[] = [];
  private doc = 0;
  /** The current document got the state's handoff in its init (`init.view.handoff`) and has not completed it yet. */
  private initOwed = false;
  /** Whether the current document can complete handoffs (`undefined` until a document said `hello` to this shell). */
  private docCapable: boolean | undefined;
  /** Accepted handoffs are saved before they are acknowledged; without a working store none are accepted. */
  private durable: boolean;
  private readonly newId: () => string;

  /** `cold`: the params in the window's address. A saved snapshot (a reloaded shell) wins over them. */
  constructor(cold: unknown, private readonly store?: HandoffStore, private readonly opts: PopHandoffOptions = {}) {
    this.newId = opts.newId ?? newHandoffId;
    this.last = 1;
    this.started = opts.reloaded === true;
    this.confirmedSeq = 0;
    // A reload without a snapshot already showed these params to a document: never present them as fresh again.
    this.state = { seq: 1, id: this.newId(), params: cold, applied: opts.reloaded === true };
    this.queue = [];
    this.durable = !!store;
    if (!store) return;
    let raw: unknown;
    try { raw = store.load(); } catch { this.durable = false; this.failClosed(); return; }
    if (raw === null || raw === undefined) { this.persist("start"); return; }
    const saved = parseSnapshot(raw);
    if (!saved) { this.failClosed(); this.persist("start"); return; } // Saved but unreadable: never replay the cold open.
    this.last = saved.last;
    this.started = saved.started || this.started;
    this.confirmedSeq = saved.confirmed;
    this.docCapable = saved.capable; // the old shell's document is still the one in the frame until a new one says hello
    this.state = saved.state;
    // The documents those were posted to went with the old shell; whether they applied them is unknown: redeliver,
    // except those a legacy document had (at most once: they count as handed out).
    for (const e of saved.inflight.filter((x) => x.once).sort(bySeq)) this.fold(e);
    this.queue = [...saved.inflight.filter((x) => !x.once).map(again), ...saved.queue.map(plain)].sort(bySeq);
    this.persist("restore");
  }

  private failClosed() { this.started = true; this.state = { ...this.state, applied: true }; }

  /** The latest accepted params (what "Move back to main window" carries). */
  get latest(): unknown {
    let best: HandoffEntry = this.state;
    for (const e of [...this.inflight, ...this.queue]) if (e.seq > best.seq) best = e;
    return best.params;
  }

  /** Highest `seq` a document's SDK answered (diagnostics and tests). */
  get confirmed(): number { return this.confirmedSeq; }

  /** Accepted handoffs that no document has been given yet. */
  get pending(): number { return this.queue.length; }

  /** Posted handoffs no document has answered yet. */
  get unanswered(): number { return this.inflight.length; }

  /** The current document can complete handoffs (`undefined` before any `hello`). */
  get capable(): boolean | undefined { return this.docCapable; }

  /** Whether the init's handoff has been completed (diagnostics and tests). */
  get stateApplied(): boolean { return this.state.applied; }

  /**
   * A warm handoff arrived. Refused (synchronously, to the caller) when too many wait, when it cannot be saved, or when
   * it is a move and the window's document is not known to be capable (legacy, or none said `hello` yet).
   */
  accept(params: unknown): Intake {
    if (this.queue.length + this.inflight.length >= MAX_POP_HANDOFFS) return { ok: false, error: OVERFLOW_ERROR };
    if (!this.durable) return { ok: false, error: STORAGE_ERROR };
    if (isMove(params) && this.docCapable !== true) return { ok: false, error: this.docCapable === false ? LEGACY_MOVE_ERROR : STARTING_MOVE_ERROR };
    const entry: HandoffEntry = { seq: this.last + 1, id: this.newId(), params };
    this.last = entry.seq;
    this.queue.push(entry);
    if (!this.persist("accept")) {
      this.queue.pop();
      this.last = entry.seq - 1;
      return { ok: false, error: STORAGE_ERROR };
    }
    return { ok: true, seq: entry.seq, id: entry.id };
  }

  /**
   * A document said `hello`: what its `init` carries. A capable document resumes only from a completed state; until a
   * document completes it, each new one gets it again with its id. Events in flight to an earlier document are queued
   * again (`redelivered`) for a capable document, and count as handed out for a legacy one.
   */
  begin(capable: boolean): HandoffInit {
    const resume = capable ? this.state.applied : this.started || this.state.applied;
    this.started = true;
    this.doc++;
    this.docCapable = capable;
    this.initOwed = capable && !this.state.applied && this.state.params !== undefined; // no params: nothing to lose
    if (!capable && !resume && isMove(this.state.params)) this.state = { ...this.state, once: true };
    if (this.inflight.length) {
      // Posted to an earlier document and not settled: redelivered, except what a legacy document had (handed out).
      // A legacy document never gets a move this way (`drain` holds moves back from it), so nothing accepted is lost.
      const earlier = this.inflight.map(plain).sort(bySeq);
      this.inflight = [];
      for (const e of earlier.filter((x) => x.once)) this.fold(e);
      this.queue = [...earlier.filter((x) => !x.once).map(again), ...this.queue].sort(bySeq);
    }
    this.persist("begin");
    const params = !capable && resume ? withoutMove(this.state.params) : this.state.params;
    return { seq: this.state.seq, params, resume, doc: this.doc, ...(capable && !this.state.applied ? { handoff: this.state.id } : {}) };
  }

  /**
   * The current document got its `init` and is ready: the queued events to post to it, in order. They are in flight
   * until `settle`. When that cannot be saved nothing is handed out (it stays queued for the next `drain`): a reloaded
   * shell must not believe an event it posted was never posted. Events go out as accepted (a legacy document gets each
   * at most once; a move reaches one only when it was accepted for a capable document, see the header).
   */
  drain(): { doc: number; entries: HandoffEntry[] } {
    if (!this.started || !this.queue.length) return { doc: this.doc, entries: [] };
    // A legacy document gets nothing behind an unresolved move (its init's, or a queued one): order is kept for the
    // capable document that will apply the move.
    let n = this.queue.length;
    if (this.docCapable === false) {
      const blocked = !this.state.applied && !this.state.once && isMove(this.state.params);
      const firstMove = this.queue.findIndex((e) => isMove(e.params));
      n = blocked ? 0 : firstMove < 0 ? n : firstMove;
    }
    if (!n) return { doc: this.doc, entries: [] };
    const before = this.queue;
    const out = this.queue.slice(0, n).map((e) => (this.docCapable === false ? { ...e, once: true } : e));
    this.queue = this.queue.slice(n);
    this.inflight.push(...out.map((e) => ({ ...e, doc: this.doc })));
    if (!this.persist("drain")) {
      this.inflight.splice(this.inflight.length - out.length);
      this.queue = before;
      return { doc: this.doc, entries: [] };
    }
    return { doc: this.doc, entries: out.map(({ once: _o, ...e }) => e) };
  }

  /**
   * Document `doc` answered event `seq`, or did not answer in time. An answer folds the event into the state (completed:
   * later documents resume from it). No answer folds it only for a legacy document (at most once); for a capable one it
   * stays in flight, and the next document gets it again. A failure (the app's listener rejected it) is not a
   * completion: it stays in flight the same way. An answer from a replaced document is ignored.
   */
  settle(seq: number, doc: number, how: Settlement) {
    if (doc !== this.doc) return;
    const i = this.inflight.findIndex((e) => e.seq === seq && e.doc === doc);
    if (i < 0) return;
    if (how === "failed" || (how === "unanswered" && this.docCapable)) return;
    // A receipt is not a completion: a move only counts as applied when the app's consumer said so (see the header).
    if (how === "received" && isMove(this.inflight[i].params) && !this.inflight[i].once) return;
    const [e] = this.inflight.splice(i, 1);
    // A later event settled while this document still owes its init's handoff (applying it, failed it, or never
    // answered it). Keep that handoff in flight to this document under its id: a late `handoff.done` settles it there,
    // and otherwise the next document gets it again. The state moves on to the event.
    if (this.initOwed && !this.state.applied && e.seq > this.state.seq) {
      this.initOwed = false;
      this.inflight.push({ seq: this.state.seq, id: this.state.id, params: this.state.params, doc });
      this.inflight.sort(bySeq);
    }
    this.fold(e);
    if (how !== "unanswered" && e.seq > this.confirmedSeq) this.confirmedSeq = e.seq;
    this.persist("settle");
  }

  /**
   * The current document finished the init's handoff `id` (`handoff.done`): later documents resume from it. A failed
   * one (`ok: false`) is not completed: the next document gets it again, with its id.
   */
  done(id: string, ok = true) {
    if (!ok) return; // still owed: a later event does not overwrite it (`settle`), and the next document gets it again
    if (this.state.id !== id) {
      // The init handoff was kept in flight (a later event overtook it, see `settle`), and is now reported done after all.
      const i = this.inflight.findIndex((e) => e.id === id && e.doc === this.doc);
      if (i < 0) return;
      const [e] = this.inflight.splice(i, 1);
      if (e.seq > this.confirmedSeq) this.confirmedSeq = e.seq;
      this.persist("done");
      return;
    }
    if (this.state.applied) return;
    this.initOwed = false;
    this.state = { ...this.state, applied: true };
    if (this.state.seq > this.confirmedSeq) this.confirmedSeq = this.state.seq;
    this.persist("done");
  }

  /**
   * The current document's completion consumer came or went after its `hello` (`handoff.mode`). Later events (and move
   * intake) follow it; the init keeps the semantics it started with.
   */
  mode(complete: boolean) {
    if (!this.doc || this.docCapable === complete) return;
    this.docCapable = complete;
    this.persist("mode");
  }

  private fold(e: HandoffEntry) {
    if (e.seq > this.state.seq) this.state = { seq: e.seq, id: e.id, params: e.params, applied: true }; // drops `once`
  }

  /** Save, and say whether it worked. A failed save stops intake (fail closed) but keeps the in-memory state. */
  private persist(what: string): boolean {
    if (!this.store) return false;
    try {
      this.store.save({
        v: 3, last: this.last, started: this.started, confirmed: this.confirmedSeq, ...(this.docCapable !== undefined ? { capable: this.docCapable } : {}),
        state: this.state, queue: this.queue.map(plain),
        inflight: this.inflight.map(plain),
      });
      return true;
    } catch {
      this.durable = false;
      this.opts.onStoreError?.(what);
      return false;
    }
  }
}

/** A `sessionStorage`-backed store for one window's view (it survives a reload of that window's shell). */
export function sessionHandoffStore(key: string): HandoffStore | undefined {
  try {
    if (typeof sessionStorage === "undefined") return undefined;
    const k = `mini.pop.handoff.${key}`;
    return {
      load: () => { const raw = sessionStorage.getItem(k); return raw ? JSON.parse(raw) : null; },
      save: (s) => { sessionStorage.setItem(k, JSON.stringify(s)); },
    };
  } catch { return undefined; }
}

/** This shell document came from a reload or back/forward navigation (its address was loaded before). */
export function reloadedNavigation(): boolean {
  try {
    const nav = performance.getEntriesByType?.("navigation")?.[0] as { type?: string } | undefined;
    return nav?.type === "reload" || nav?.type === "back_forward";
  } catch { return false; }
}
