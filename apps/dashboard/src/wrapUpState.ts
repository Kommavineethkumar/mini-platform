// Wrap up the day (Labs): the card's reads and its small record in storage. Made only while the lab is on (WrapUpCard.tsx), so
// with it off nothing is asked for and nothing is read. It adds no tile, changes no layout and does nothing on its own.
import { signal } from "@preact/signals";
import { asDashError } from "./client";
import { CloseDay } from "./closeDayState";
import { AGENT_APP, BRIEFING_SOURCES, FOCUS_APP, SCHEDULE_APP, TEAMBOARD_APP } from "./core/briefing";
import type { WidgetData } from "./core/types";
import { RUNS_ASKED, TASKS_ASKED, WRAP_KEY, dayAfter, dayOf, emptyRecord, firstTomorrow, parseRecord, withNote, type WrapInput, type WrapNote, type WrapRecord, type WrapSource } from "./core/wrapup";
import type { Store } from "./store";

/** While the card is open the apps are asked again after this long, at the Dashboard's next minute tick (none while hidden). */
export const READ_AGAIN_MS = 5 * 60_000;
const SOON_MS = 20_000;
const SAVE_MS = 400;

export class WrapUp {
  /** Null until read for this workspace, so the card never flashes in and out. */
  readonly record = signal<WrapRecord | null>(null);
  readonly input = signal<WrapInput | null>(null);
  readonly busy = signal(false);
  /** The line just ticked off, still shown (and still possible to untick) until the next minute tick. */
  readonly ticked = signal<(WrapNote & { at: number }) | null>(null);
  /** What can be done about what is still open, and the presses that did it. */
  readonly close: CloseDay;
  /** A team's board: others see a changed date. */
  readonly team: boolean;
  private ws: string;
  private scope: string;
  private readAt = -Infinity;
  private seq = 0;
  /** Counts the board's own reads, so an older answer of the whole read never replaces a newer one. */
  private boards = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private gone = false;

  constructor(private store: Store, private now: () => number = Date.now) {
    this.ws = store.docWorkspace;
    this.scope = store.boardScope();
    // A personal board has nobody to assign to; on a team's board only the person's own tasks are theirs to wrap up.
    this.team = store.orgWorkspace() && !!this.ws && !this.ws.startsWith("local:");
    this.close = new CloseDay(store, { board: () => this.board(), here: () => !this.gone && store.boardScope() === this.scope, now });
    void Promise.resolve().then(() => store.kv.get(WRAP_KEY, this.ws)).then(parseRecord, emptyRecord)
      .then((r) => { if (!this.gone) this.record.value = r; });
  }

  private commit(next: WrapRecord, soon = false): void {
    this.record.value = next;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), soon ? SAVE_MS : 0);
  }
  private flush(): void {
    if (!this.timer) return;
    clearTimeout(this.timer); this.timer = null;
    const r = this.record.peek();
    if (r) Promise.resolve().then(() => this.store.kv.set(WRAP_KEY, r, this.ws)).catch((e) => { if (!this.gone) this.store.say(`Couldn't save that: ${asDashError(e).message}`, "warn"); });
  }

  note(words: string): void { const r = this.record.peek(); if (r) this.commit({ ...r, notes: withNote(r.notes, dayOf(this.now()), words) }, true); }
  tick(n: WrapNote): void {
    const r = this.record.peek(); if (!r) return;
    this.ticked.value = { ...n, at: this.now() };
    this.commit({ ...r, notes: r.notes.filter((x) => x.day !== n.day) });
  }
  untick(): void {
    const r = this.record.peek(), n = this.ticked.peek();
    this.ticked.value = null;
    if (r && n) this.commit({ ...r, notes: withNote(r.notes, n.day, n.text) });
  }
  done(on: boolean): void { const r = this.record.peek(); if (r) this.commit({ ...r, doneOn: on ? dayOf(this.now()) : "" }); }
  from(hour: number): void { const r = this.record.peek(); if (r) this.commit({ ...r, from: hour }); }

  private askBoard(): Promise<unknown> { return this.store.readOther("teamboard.tasks.list.v1", { limit: TASKS_ASKED, ...(this.team ? { assignee: "me" } : {}) }); }
  /** The board alone, before and after a change from this card. */
  private async board(): Promise<unknown> {
    const n = ++this.boards, out = await this.askBoard(), i = this.input.peek();
    if (!this.gone && i && n === this.boards) this.input.value = { ...i, board: { installed: true, ...(i.board.privacy ? { privacy: i.board.privacy } : {}), out } };
    return out;
  }
  /** The person went to another app, or the Dashboard was off screen: what is shown may be over, so the next read comes sooner. */
  stale(now = false): void { this.readAt = now ? -Infinity : Math.min(this.readAt, this.now() - READ_AGAIN_MS + SOON_MS); }

  /** Read the sources when they are due (or `now`), each on its own: one that fails never takes the others with it. */
  async read(force = false): Promise<void> {
    if (this.gone || this.store.hidden || this.busy.peek() || (!force && this.now() - this.readAt < READ_AGAIN_MS)) return;
    const seq = ++this.seq, store = this.store, now = this.now();
    this.readAt = now; this.busy.value = true;
    const decl = (app: string, widget?: string) => store.decls.peek().find((w) => w.appId === app && (!widget || w.id === widget));
    const ask = async (app: string, widget: string | undefined, get: () => Promise<unknown>): Promise<WrapSource> => {
      const d = decl(app, widget);
      if (!d) return { installed: false };
      const about = { installed: true, ...(d.privacy ? { privacy: d.privacy } : {}) };
      try { return { ...about, out: await get() }; } catch (e) { return { ...about, error: asDashError(e).message }; }
    };
    const day = dayAfter(now), boards = this.boards, tomorrow = { from: day, to: day };
    let titled = false;
    const events = async () => { const out = await store.readDay(tomorrow); titled = out !== null; return out ?? store.readOther("schedule.events.list.v1", tomorrow); };
    const [requests, runs, focus, board, schedule] = await Promise.all([
      store.cachedRequests().catch(() => null),
      ask(AGENT_APP, undefined, () => store.cachedAgentRuns(RUNS_ASKED)),
      ask(FOCUS_APP, BRIEFING_SOURCES.focus.widget, () => store.readOther("focus.session.digest.v1", { days: 1 })),
      ask(TEAMBOARD_APP, BRIEFING_SOURCES.due.widget, () => this.askBoard()),
      ask(SCHEDULE_APP, BRIEFING_SOURCES.meetings.widget, events),
      this.close.look(),
    ]);
    let next: WidgetData | undefined;
    const widget = decl(SCHEDULE_APP, BRIEFING_SOURCES.meetings.widget);
    // The day names its events, or the person asked that it does not: only a Schedule without it needs its widget's word.
    if (!titled && widget && firstTomorrow(schedule.out, now)?.busy) next = (await store.readApp(widget, undefined).catch(() => undefined)) as WidgetData | undefined;
    if (this.gone || seq !== this.seq) return;
    this.busy.value = false;
    const newer = boards === this.boards ? undefined : this.input.peek()?.board;
    if (!newer && board.out !== undefined) this.close.settle(board.out);
    this.input.value = { requests, runs, focus, board: newer ?? board, schedule, ...(next ? { next } : {}) };
  }

  /** The lab went off, or another workspace is on screen: what was typed is written, nothing else happens. */
  dispose(): void { this.flush(); this.gone = true; }
}
