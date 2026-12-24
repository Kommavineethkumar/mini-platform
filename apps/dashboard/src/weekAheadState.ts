// The week ahead (Labs): the card's reads and the one thing it keeps, the week it was hidden for. Made only while the lab is on
// (WeekAheadCard.tsx), so with it off nothing is asked for, read or kept. It only reads: nothing in another app is changed from here.
//
// It reads when the card opens, when the Dashboard comes back to the front, and when another week begins; there is no timer. The
// titles of the day and of time set aside come through reads of its own that no tile can use (host.ts), and stay in memory.
import { signal } from "@preact/signals";
import { NO_WORKING_DAYS, readWorkingDays, type WorkingDays } from "@mini/kit";
import { mini } from "@mini/sdk";
import { asDashError } from "./client";
import { BRIEFING_SOURCES, TEAMBOARD_APP } from "./core/briefing";
import { dayOf } from "./core/days";
import { noon } from "./core/settle";
import { EVENTS_ASKED, SCHEDULE_APP, WEEK_KEY, hiddenWeek, weekFor, type WeekInput } from "./core/weekahead";
import { TASKS_ASKED, type WrapSource } from "./core/wrapup";
import type { Store } from "./store";

/** An app that takes longer than this no longer holds up the others. */
export const SLOW_MS = 2_500;
/** Back on the Dashboard, an answer younger than this still stands. */
export const FRESH_MS = 20_000;
/** Time set aside is looked for this many days past the week shown: a task due in it can have its time later. */
const BLOCKS_PAST = 14;
/** Board's "Plan today": the lengths given to what was picked. */
const PICKED = "teamboard.today.list.v1";
const DASHBOARD_APP = "dev.mini.dashboard";

export class WeekAhead {
  readonly input = signal<WeekInput | null>(null);
  readonly busy = signal(false);
  /** The Monday of the week that was hidden; null until it was read, so the card never flashes in and out. */
  readonly hidden = signal<string | null>(null);
  /** The days the person works, when they set their own hours in Schedule (Labs); empty when nothing is known. */
  readonly working = signal<WorkingDays>(NO_WORKING_DAYS);
  private ws: string;
  private scope: string;
  private readAt = -Infinity;
  /** The last day that was asked for. */
  private upTo = "";
  private seq = 0;
  private slow: ReturnType<typeof setTimeout> | null = null;
  private gone = false;
  private off: () => void;

  constructor(private store: Store, private now: () => number = Date.now) {
    this.ws = store.docWorkspace;
    this.scope = store.boardScope();
    const get = () => Promise.resolve().then(() => store.kv.get(WEEK_KEY, this.ws)).then(hiddenWeek, () => "").then((v) => { if (!this.gone) this.hidden.value = v; });
    void get();
    this.off = mini.on("storage.changed", (e) => { if (e.appId === DASHBOARD_APP && e.workspace === this.ws && e.key === WEEK_KEY) void get(); }) ?? (() => {});
  }

  /** Hidden until the week that begins on another Monday; with "" it is shown again. */
  hide(monday: string): void {
    this.hidden.value = monday;
    Promise.resolve().then(() => this.store.kv.set(WEEK_KEY, { hidden: monday }, this.ws)).catch((e) => { if (!this.gone) this.store.say(`Couldn't save that: ${asDashError(e).message}`, "warn"); });
  }

  /** Another project's board is on screen: nothing of the one before stands for it. */
  rescope(): void {
    if (this.gone || this.store.boardScope() === this.scope) return;
    this.scope = this.store.boardScope();
    this.seq++; this.readAt = -Infinity; this.input.value = null;
  }
  /** Something was opened from here and may be changed there: the next look reads again. */
  stale(): void { this.readAt = -Infinity; }

  private personal(): boolean { return !this.store.orgWorkspace() || !this.ws || this.ws.startsWith("local:"); }
  private decl(app: string, widget?: string) { return this.store.decls.peek().find((w) => w.appId === app && (!widget || w.id === widget)); }

  /** Each app on its own: one that is missing, refuses or is slow never takes the others with it. */
  async read(force = false): Promise<void> {
    const { store } = this, now = this.now();
    if (this.gone || store.hidden) return;
    this.rescope();
    const span = weekFor(now, this.working.peek());
    if (!force && now - this.readAt < FRESH_MS && span.last === this.upTo) return;
    const seq = ++this.seq, today = dayOf(now), last = span.last;
    this.readAt = now; this.upTo = last; this.busy.value = true;
    const had = this.input.peek(), got: Partial<WeekInput> = {};
    let late = false;
    const current = () => !this.gone && seq === this.seq;
    const show = () => {
      if (!current()) return;
      const src = (k: "schedule" | "board"): WrapSource => got[k] ?? had?.[k] ?? { installed: true, waiting: true };
      this.input.value = { schedule: src("schedule"), board: src("board"), blocks: "blocks" in got ? got.blocks : had?.blocks, picks: "picks" in got ? got.picks : had?.picks, working: this.working.peek() };
    };
    if (this.slow) clearTimeout(this.slow);
    this.slow = setTimeout(() => { late = true; show(); }, SLOW_MS);
    const keep = (v: Partial<WeekInput>) => { Object.assign(got, v); if (late) show(); };
    const ask = async (app: string, widget: string | undefined, get: () => Promise<unknown>): Promise<WrapSource> => {
      const d = this.decl(app, widget) ?? this.decl(app);
      if (!d) return { installed: false };
      const about = { installed: true, ...(d.privacy ? { privacy: d.privacy } : {}) };
      try { return { ...about, out: await get() }; } catch (e) { return { ...about, error: asDashError(e).message }; }
    };
    const until = noon(last); until.setDate(until.getDate() + BLOCKS_PAST);
    const days = { from: today, to: last, limit: EVENTS_ASKED }, schedule = !!this.decl(SCHEDULE_APP), board = !!this.decl(TEAMBOARD_APP);
    await Promise.all([
      // The time set aside comes with the events, never after them: without it a planned task would first be counted as a meeting.
      Promise.all([
        ask(SCHEDULE_APP, BRIEFING_SOURCES.meetings.widget, async () => (await store.readDay(days)) ?? store.readOther("schedule.events.list.v1", days)),
        schedule ? store.readBlocks({ from: today, to: dayOf(until.getTime()) }) : null,
        schedule ? store.readHours({ from: today, to: last }).then(readWorkingDays) : NO_WORKING_DAYS,
      ]).then(([s, blocks, working]) => {
        if (current() && JSON.stringify([...working]) !== JSON.stringify([...this.working.peek()])) this.working.value = working;
        keep({ schedule: s, blocks });
      }),
      // On a team's board only the person's own tasks are theirs to do; a personal board has nobody to assign to.
      ask(TEAMBOARD_APP, BRIEFING_SOURCES.due.widget, () => store.readOther("teamboard.tasks.list.v1", { limit: TASKS_ASKED, ...(this.personal() ? {} : { assignee: "me" }) })).then((b) => keep({ board: b })),
      (board ? store.host.actions({ ids: [PICKED] }).then((l) => (l.some((x) => x.id === PICKED) ? store.readOther(PICKED, {}) : null)).catch(() => null) : Promise.resolve(null)).then((picks) => keep({ picks })),
    ]);
    if (!current()) return;
    if (this.slow) { clearTimeout(this.slow); this.slow = null; }
    this.busy.value = false;
    show();
    // Their own hours say this week's work is over: the coming week is shown, and its days were not asked for yet.
    if (weekFor(now, this.working.peek()).last > last) void this.read(true);
  }

  /** The lab went off, or another workspace is on screen: late answers are dropped. */
  dispose(): void { this.gone = true; if (this.slow) clearTimeout(this.slow); this.off(); }
}
