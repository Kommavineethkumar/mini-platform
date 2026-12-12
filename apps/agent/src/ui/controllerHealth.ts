// Run health as the view uses it (stage 2): the Noticed read of a finished run, the Issue list, the person's choices,
// "Clear run health data", and the backfill sweep. The one place the stage's UI touches storage. Every method is
// guarded and none throws: a failed read shows nothing (never an error banner, never a false "No issues").
import { THRESHOLDS } from "../core/run-health";
import type { IssueBook, IssueChange } from "../core/run-health-issues";
import { backfillStamps, changeIssueState, clearRunHealth, raiseFloor, readHealthChecked, readIssues, runStampKey } from "../core/run-health-store";
import { issueViews, noticeOf, type RunNotice } from "../core/run-health-view";
import type { AgentStore } from "../core/store";
import type { KvStore, Run } from "../core/types";
import type { UiState } from "./uiState";

/** What the marker needs to know about a run: a notice, nothing to say, or "the stamp is not there yet". */
export type NoticeRead = { state: "notice"; notice: RunNotice } | { state: "none" } | { state: "pending" };

export interface HealthHost {
  readonly store: AgentStore;
  readonly kv: KvStore;
  getState(): UiState;
  set(patch: Partial<UiState>): void;
  /** The runHealth setting, read now (`readSettings(mini.settings).runHealth`). */
  on(): boolean;
  isDisposed(): boolean;
  now?(): number;
}

const NONE: NoticeRead = { state: "none" };
const PENDING: NoticeRead = { state: "pending" };
const FINISHED: readonly string[] = ["done", "error", "stopped"];
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export class HealthActions {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private started = false;
  private stopped = false;
  /** The last pass stopped with stampable runs left: the next one comes sooner. */
  private more = false;
  private pass: Promise<number> | undefined;
  private loadSeq = 0;
  /** Stamps already read, by `runId|status`, oldest first. Only a stamp that is the run's own is kept. */
  private readonly stamps = new Map<string, unknown>();
  private book: { at: number; book: IssueBook } | undefined;
  /** Runs whose stamp could not be written, with the time they may be tried again (the sweep leaves them alone until then). */
  private readonly failed = new Map<string, number>();
  /** "Clear run health data" calls in progress (a counter: the first of two overlapping Clears must not re-open the gate). */
  private clearing = 0;
  /** The clock reading at which the floor was last raised for an off switch (one write per reading). */
  private offFloorAt = -1;
  /** Bumped by every cache drop: a read that began before one does not fill a cache after it. */
  private epoch = 0;

  constructor(private readonly h: HealthHost) {}

  private now(): number {
    return this.h.now?.() ?? Date.now();
  }

  private disposed(): boolean {
    try { return this.h.isDisposed(); } catch { return true; }
  }

  private dropCaches(): void {
    this.stamps.clear();
    this.book = undefined;
    this.epoch += 1;
  }

  enabled(): boolean {
    try { return this.h.on(); } catch { return false; }
  }

  /** Only a finished, top-level, real run has a marker: a stopped-by-person run, a waiting one, a sub-agent, dry or ephemeral run has none. */
  private eligible(run: Run): boolean {
    return FINISHED.includes(run.status) && !run.parentRunId && !run.dryRun && !run.ephemeral;
  }

  /**
   * Arms the sweep: one pass after `sweepDelayMs`, then one every `sweepEveryMs`. Idempotent, and permanent after `stop()`.
   * With the setting off nothing is armed (an idle view runs no timer); a later `start()`, once it is on, arms it.
   */
  start(): void {
    if (this.started || this.stopped || !this.enabled()) return;
    this.started = true;
    this.schedule(THRESHOLDS.sweepDelayMs);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(ms: number): void {
    this.timer = setTimeout(() => { this.timer = undefined; void this.tick(); }, ms);
  }

  private async tick(): Promise<void> {
    try { await this.sweep(); } catch { /* a sweep never throws; the next one comes anyway */ }
    if (this.stopped || this.disposed()) return;
    if (!this.enabled()) { this.started = false; return; }
    this.schedule(this.more ? THRESHOLDS.sweepMoreMs : THRESHOLDS.sweepEveryMs);
  }

  /** The switch seen off raises the floor ("off means not recorded"), once per clock reading. Never rejects. */
  private noteOff(): void {
    if (this.enabled() || this.disposed() || this.clearing > 0) return;
    const at = this.now();
    if (at === this.offFloorAt) return;
    this.offFloorAt = at;
    void raiseFloor(this.h.kv, at);
  }

  /** One backfill pass (shared by callers that start together): how many runs it stamped. Off or disposed: `0`. */
  sweep(): Promise<number> {
    if (!this.enabled() || this.disposed() || this.clearing > 0) {
      this.more = false;
      this.noteOff();
      return Promise.resolve(0);
    }
    if (this.pass) return this.pass;
    const pass = backfillStamps(this.h.store, this.h.kv, { now: () => this.now(), batch: THRESHOLDS.sweepBatch, failed: this.failed })
      .then((r) => { this.more = r.more === true; return r.stamped; }, () => { this.more = false; return 0; })
      .then((stamped) => {
        this.pass = undefined;
        if (stamped > 0) {
          try {
            this.dropCaches();
            if (this.h.getState().health !== undefined) void this.loadIssues();
          } catch { /* the list refreshes on the next load */ }
        }
        return stamped;
      });
    this.pass = pass;
    return pass;
  }

  /**
   * The marker's read of one run. The stamp is cached (keyed by run and status), the answer is not: it is computed from the
   * stamp and the Issue book on every call, so a person's Mute or an Issue that opened later is followed, never frozen.
   */
  async runNotice(run: Run): Promise<NoticeRead> {
    try {
      if (!this.enabled() || !this.eligible(run)) return NONE;
      const key = `${run.id}|${run.status}`;
      const epoch = this.epoch;
      let stamp = this.stamps.get(key);
      if (stamp === undefined) {
        const read = await this.h.kv.get<unknown>(runStampKey(run.id));
        if (!isObject(read) || read.runId !== run.id || read.status !== run.status) return PENDING;
        stamp = read;
        if (epoch === this.epoch) this.remember(key, stamp);
      }
      const notice = noticeOf(stamp, run, await this.readBook());
      return notice ? { state: "notice", notice } : NONE;
    } catch {
      // An unreadable stamp is not a clean result; fresh views can retry on their bounded schedule.
      return PENDING;
    }
  }

  private remember(key: string, stamp: unknown): void {
    this.stamps.delete(key);
    this.stamps.set(key, stamp);
    while (this.stamps.size > THRESHOLDS.noticeCache) {
      const oldest = this.stamps.keys().next();
      if (oldest.done) break;
      this.stamps.delete(oldest.value);
    }
  }

  private async readBook(): Promise<IssueBook> {
    const cached = this.book;
    if (cached && this.now() - cached.at < THRESHOLDS.bookCacheMs) return cached.book;
    const epoch = this.epoch;
    const book = await readIssues(this.h.kv);
    if (epoch === this.epoch) this.book = { at: this.now(), book };
    return book;
  }

  /**
   * Reads the Issue list into `UiState.health`. A newer load wins over an older one still waiting. A read that fails changes
   * nothing, except that when no rows were ever read the tab is told so (`unread`): it then says nothing about issues.
   */
  async loadIssues(): Promise<void> {
    const seq = ++this.loadSeq;
    const epoch = this.epoch;
    try {
      if (this.disposed()) return;
      if (!this.enabled()) {
        this.h.set({ health: { loading: false, on: false, issues: [] } });
        return;
      }
      if (this.h.getState().health === undefined) this.h.set({ health: { loading: true, on: true, issues: [] } });
      const read = await readHealthChecked(this.h.kv);
      if (seq !== this.loadSeq || this.disposed()) return;
      if (read === undefined) {
        const cur = this.h.getState().health;
        if (cur === undefined || cur.loading || !cur.on) this.h.set({ health: { loading: false, on: true, issues: [], unread: true } });
        return;
      }
      if (epoch === this.epoch) this.book = { at: this.now(), book: read.book };
      this.h.set({ health: { loading: false, on: true, issues: issueViews(read.book, read.ring.rows, this.now()) } });
    } catch {
      // The view keeps what it shows.
    }
  }

  /** One of the person's choices on one Issue. The Noticed lines follow it: both caches are dropped. */
  async changeIssue(fp: string, change: IssueChange): Promise<"changed" | "unchanged" | "failed"> {
    try {
      const outcome = await changeIssueState(this.h.kv, fp, change, () => this.now());
      this.dropCaches();
      await this.loadIssues();
      return outcome;
    } catch {
      return "failed";
    }
  }

  /** "Clear run health data". No off-gate: it works while the switch is off. `true` when the store was cleared. */
  async clearData(): Promise<boolean> {
    this.clearing += 1;
    try {
      // A pass already running finishes first; a new one does nothing while this runs. Its floor is read again per run anyway.
      await this.pass?.catch(() => undefined);
      const cleared = await clearRunHealth(this.h.store, this.h.kv, () => this.now());
      this.failed.clear();
      this.dropCaches();
      await this.loadIssues();
      return cleared !== undefined;
    } catch {
      return false;
    } finally {
      this.clearing -= 1;
    }
  }
}
