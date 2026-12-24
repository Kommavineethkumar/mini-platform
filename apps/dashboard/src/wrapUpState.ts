// Wrap up the day (Labs): the card's reads, its two small records in storage and what its buttons change. Made only while the
// lab is on (WrapUpCard.tsx), so with it off nothing is asked for, read or kept. It adds no tile and changes no layout, and it
// changes nothing on its own: `settle` and `undo` run only from the person's press. The Dashboard has no action for either, so
// no agent and no other app can start them.
import { signal } from "@preact/signals";
import { NO_WORKING_DAYS, readWorkingDays, type WorkingDays } from "@mini/kit";
import { mini } from "@mini/sdk";
import { DashError, asDashError } from "./client";
import { CHECKIN_APP, PLANNED_TODAY, plannedOf } from "./core/closeDay";
import { AGENT_APP, BRIEFING_SOURCES, FOCUS_APP, SCHEDULE_APP, TEAMBOARD_APP } from "./core/briefing";
import {
  CARRY_AHEAD, CARRY_KEY, PICK_TASKS, UPDATE_TASK, addMoved, boardOf, morningOf, parseCarried, undoable, withDay, dayIn,
  type Board, type CarriedDay, type Step,
} from "./core/settle";
import { runSettle, runUndo, type SettleBoard, type SettleEnd } from "./core/settleRun";
import type { WidgetData } from "./core/types";
import { RUNS_ASKED, TASKS_ASKED, TODO_DAYS, WRAP_KEY, dayAfter, dayFor, dayOf, emptyRecord, firstTomorrow, parseRecord, withNote, type WrapInput, type WrapNote, type WrapRecord, type WrapSource } from "./core/wrapup";
import type { Store } from "./store";

/** While the card is open the apps are asked again after this long, at the Dashboard's next minute tick (none while hidden). */
export const READ_AGAIN_MS = 5 * 60_000;
/** An app that takes longer than this no longer holds up the others. */
export const SLOW_MS = 2_500;
/** Back on this window, an older answer is asked for again this soon. */
const SOON_MS = 20_000;
const SAVE_MS = 400;
const NOTES_APP = "dev.mini.notes", DATED_TODOS = "notes.todos.dated.v1", DASHBOARD_APP = "dev.mini.dashboard";

/** What is being changed now. `asking`: Mini asks the person first, and waits for the answer. */
export interface Running { what: "settle" | "undo"; at: number; of: number; asking: boolean }
/** What came of the last press, beyond what the record says: what was left alone, and why. */
export interface Told { text: string; notes: string[] }
type Answers = Omit<WrapInput, "carried" | "seenOpen" | "team">;

const keyFor = (): string => { const project = mini.context?.project; return project ? `${CARRY_KEY}:${project}` : CARRY_KEY; };

export class WrapUp {
  /** Null until read for this workspace, so the card never flashes in and out. */
  readonly record = signal<WrapRecord | null>(null);
  /** What was settled, today and on the days before, as kept on this device. */
  readonly carried = signal<readonly CarriedDay[]>([]);
  readonly input = signal<WrapInput | null>(null);
  /** The days the person works, when they set their own hours in Schedule (Labs); empty when nothing is known. */
  readonly working = signal<WorkingDays>(NO_WORKING_DAYS);
  /** The board as the morning line needs it: null until it was read. */
  readonly morningBoard = signal<Board | null>(null);
  readonly busy = signal(false);
  readonly running = signal<Running | null>(null);
  readonly told = signal<Told | null>(null);
  /** Check-ins is here to write one. */
  readonly canCheckin = signal(false);
  /** Goes up when another window changed what is kept, so that a field here shows it. */
  readonly outside = signal(0);
  /** The line just ticked off, still shown (and still possible to untick) until the next minute tick. */
  readonly ticked = signal<(WrapNote & { at: number }) | null>(null);
  private ws: string;
  private scope: string;
  /** What was settled is kept for each board: a project's, or the workspace's own. */
  private carryKey = keyFor();
  private readAt = -Infinity;
  private morningAt = -Infinity;
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private slow: ReturnType<typeof setTimeout> | null = null;
  private keeping: Promise<unknown> = Promise.resolve();
  private kept = 0;
  private gone = false;
  private stopper: AbortController | null = null;
  /** Tasks seen open here, by day: one of them that is done later that day was finished that day. */
  private open = { day: "", ids: new Set<string>() };
  private off: () => void;

  constructor(private store: Store, private now: () => number = Date.now) {
    this.ws = store.docWorkspace;
    this.scope = store.boardScope();
    const get = (key: string) => this.get(key);
    void Promise.all([get(WRAP_KEY), get(this.carryKey)]).then(([r, c]) => {
      if (this.gone) return;
      this.carried.value = parseCarried(c, dayOf(this.now()));
      this.record.value = parseRecord(r ?? emptyRecord());
    });
    // Another window of the Dashboard wrote: what is kept is shown here too, unless something typed here still waits to be saved.
    this.off = mini.on("storage.changed", (e) => {
      if (e.appId !== DASHBOARD_APP || e.workspace !== this.ws || (e.key !== WRAP_KEY && e.key !== this.carryKey)) return;
      const waits = () => (e.key === WRAP_KEY ? !!this.timer : this.kept > 0 || e.key !== this.carryKey);
      if (waits()) return;
      void get(e.key).then((v) => {
        if (this.gone || waits()) return;
        if (e.key === WRAP_KEY) {
          const next = parseRecord(v);
          if (JSON.stringify(next) !== JSON.stringify(this.record.peek())) { this.record.value = next; this.outside.value++; }
          return;
        }
        const next = parseCarried(v, dayOf(this.now()));
        if (JSON.stringify(next) === JSON.stringify(this.carried.peek())) return;
        this.carried.value = next; this.told.value = null;
        if (this.input.peek()) void this.read(true);
      });
    }) ?? (() => {});
  }

  private get(key: string): Promise<unknown> { return Promise.resolve().then(() => this.store.kv.get(key, this.ws)).catch(() => null); }
  /** Another project's board is on screen: nothing of the one before stands for it. */
  rescope(): void {
    if (this.gone || this.store.boardScope() === this.scope) return;
    this.scope = this.store.boardScope();
    this.seq++; this.readAt = -Infinity; this.morningAt = -Infinity;
    this.input.value = null; this.told.value = null; this.morningBoard.value = null; this.open = { day: "", ids: new Set() };
    const key = keyFor();
    if (key === this.carryKey) return;
    this.carryKey = key; this.carried.value = [];
    void this.get(key).then((c) => { if (!this.gone && key === this.carryKey && !this.carried.peek().length) this.carried.value = parseCarried(c, dayOf(this.now())); });
  }

  // ---------------------------------------------------------------- the line, the hour, folded or not
  private commit(next: WrapRecord, soon = false): void {
    this.record.value = next;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), soon ? SAVE_MS : 0);
  }
  private flush(): void {
    if (!this.timer) return;
    clearTimeout(this.timer); this.timer = null;
    const r = this.record.peek();
    if (r) Promise.resolve().then(() => this.store.kv.set(WRAP_KEY, r, this.ws)).catch((e) => this.unsaved(e));
  }
  private unsaved(e: unknown): void { if (!this.gone) this.store.say(`Couldn't save that: ${asDashError(e).message}`, "warn"); }

  /** `from`: the day it is for, the one that open tasks are carried to. */
  note(words: string, from?: string): void { const r = this.record.peek(); if (r) this.commit({ ...r, notes: withNote(r.notes, dayOf(this.now()), words, from) }, true); }
  /** The day today's line is for turned out to be another one (their own working days have been read since): it goes there. */
  noteFor(from: string): void {
    const r = this.record.peek(), n = r?.notes.find((x) => x.day === dayOf(this.now()));
    if (n && dayFor(n) !== from) this.note(n.text, from);
  }
  tick(n: WrapNote): void {
    const r = this.record.peek(); if (!r) return;
    this.ticked.value = { ...n, at: this.now() };
    this.commit({ ...r, notes: r.notes.filter((x) => x.day !== n.day) });
  }
  untick(): void {
    const r = this.record.peek(), n = this.ticked.peek();
    this.ticked.value = null;
    if (r && n) this.commit({ ...r, notes: withNote(r.notes, n.day, n.text, n.from) });
  }
  done(on: boolean): void { const r = this.record.peek(); if (r) this.commit({ ...r, doneOn: on ? dayOf(this.now()) : "" }); }
  from(hour: number): void { const r = this.record.peek(); if (r) this.commit({ ...r, from: hour }); }

  // ---------------------------------------------------------------- reading
  private personal(): boolean { return !this.store.orgWorkspace() || !this.ws || this.ws.startsWith("local:"); }
  /** A personal board has nobody to assign to; on a team's board only the person's own tasks are theirs to wrap up. */
  private tasks(): Promise<unknown> { return this.store.readOther("teamboard.tasks.list.v1", { limit: TASKS_ASKED, ...(this.personal() ? {} : { assignee: "me" }) }); }
  private decl(app: string, widget?: string) { return this.store.decls.peek().find((w) => w.appId === app && (!widget || w.id === widget)); }

  /** What was picked for today, which of today's times are over and which are to come, which to-dos in Notes were for today, and what this Board can do. A missing or odd answer says nothing. */
  private async plan(): Promise<Pick<WrapInput, "picks" | "passed" | "day" | "canPick" | "fixed" | "dated">> {
    const { store } = this, all = await store.host.actions({ ids: [DATED_TODOS, PLANNED_TODAY, PICK_TASKS, UPDATE_TASK], apps: [TEAMBOARD_APP, CHECKIN_APP] }).catch(() => null), ids = new Set(all?.map((a) => a.id));
    if (!this.gone) this.canCheckin.value = !!all?.some((a) => a.appId === CHECKIN_APP);
    const now = this.now(), first = new Date(now); first.setHours(12, 0, 0, 0); first.setDate(first.getDate() - TODO_DAYS);
    const todos = this.decl(NOTES_APP, "todos") && ids.has(DATED_TODOS) ? store.readOther(DATED_TODOS, { today: dayOf(now), from: dayOf(first.getTime()), to: dayOf(now) }).catch(() => null) : null;
    if (!this.decl(TEAMBOARD_APP)) return { dated: await todos };
    const [dated, picks, passed, day] = await Promise.all([
      todos,
      store.readOther("teamboard.today.list.v1", {}).catch(() => null),
      ids.has(PLANNED_TODAY) ? store.readOther(PLANNED_TODAY, {}).catch(() => null) : null,
      this.decl(SCHEDULE_APP) ? store.readDay({ from: dayOf(now), to: dayOf(now), limit: 100 }) : null,
    ]);
    return { dated, picks, day, passed: plannedOf(passed, this.now()), canPick: ids.has(PICK_TASKS), fixed: !!all?.length && !ids.has(UPDATE_TASK) };
  }
  /** The days the person works, where they set their own hours in Schedule (Labs): what is carried goes to the next of them. */
  private workingDays(now: number): Promise<WorkingDays> {
    const d = new Date(now), last = new Date(d.getFullYear(), d.getMonth(), d.getDate() + CARRY_AHEAD, 12);
    return this.store.readHours({ from: dayOf(now), to: dayOf(last.getTime()) }).then(readWorkingDays);
  }
  /** The person went to another app, or the Dashboard was off screen: what is shown may be over, so the next read comes sooner. */
  stale(now = false): void { this.readAt = now ? -Infinity : Math.min(this.readAt, this.now() - READ_AGAIN_MS + SOON_MS); }

  /** Read the sources when they are due (or `force`), each on its own: one that fails or is slow never takes the others with it. */
  async read(force = false): Promise<void> {
    const store = this.store, now = this.now();
    if (this.gone || store.hidden) return;
    this.rescope();
    if (!force && now - this.readAt < READ_AGAIN_MS) return;
    const seq = ++this.seq, day = dayOf(now), tomorrow = dayAfter(now);
    this.readAt = now; this.busy.value = true;
    const got: Partial<Answers> = {}, had = this.input.peek();
    const show = () => {
      if (this.gone || seq !== this.seq) return;
      const src = (k: "runs" | "focus" | "notes" | "board" | "schedule"): WrapSource => got[k] ?? had?.[k] ?? { installed: true, waiting: true };
      this.saw(got.board, day);
      this.input.value = {
        requests: got.requests !== undefined ? got.requests : had?.requests ?? null, runs: src("runs"), focus: src("focus"), notes: src("notes"), board: src("board"), schedule: src("schedule"),
        dated: "dated" in got ? got.dated : had?.dated, day: "day" in got ? got.day : had?.day,
        picks: "picks" in got ? got.picks : had?.picks, passed: got.passed ?? had?.passed ?? [], canPick: got.canPick ?? had?.canPick ?? false, fixed: got.fixed ?? had?.fixed ?? false,
        ...(got.next ?? had?.next ? { next: got.next ?? had?.next } : {}),
      };
    };
    let late = false;
    if (this.slow) clearTimeout(this.slow);
    this.slow = setTimeout(() => { late = true; show(); }, SLOW_MS);
    const keep = <K extends keyof Answers>(k: K) => (v: Answers[K]) => { got[k] = v; if (late) show(); };
    const ask = async (app: string, widget: string | undefined, get: () => Promise<unknown>): Promise<WrapSource> => {
      const d = this.decl(app, widget);
      if (!d) return { installed: false };
      const about = { installed: true, ...(d.privacy ? { privacy: d.privacy } : {}) };
      try { return { ...about, out: await get() }; } catch (e) { return { ...about, error: asDashError(e).message }; }
    };
    const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
    const schedule = async (): Promise<void> => {
      const day = { from: tomorrow, to: tomorrow };
      let titled = false;
      const s = await ask(SCHEDULE_APP, BRIEFING_SOURCES.meetings.widget, async () => { const out = await store.readDay(day); titled = out !== null; return out ?? store.readOther("schedule.events.list.v1", day); });
      const widget = this.decl(SCHEDULE_APP, BRIEFING_SOURCES.meetings.widget);
      // The day names its events, or the person asked that it does not: only a Schedule without it needs its widget's word.
      if (!titled && widget && firstTomorrow(s.out, now)?.busy) got.next = (await store.readApp(widget, undefined).catch(() => undefined)) as WidgetData | undefined;
      keep("schedule")(s);
    };
    await Promise.all([
      store.cachedRequests().catch(() => null).then(keep("requests")),
      ask(AGENT_APP, undefined, () => store.cachedAgentRuns(RUNS_ASKED)).then(keep("runs")),
      // Two days back, then only today's are used: today can be longer than 24 hours.
      ask(FOCUS_APP, BRIEFING_SOURCES.focus.widget, () => store.readOther("focus.digest.list.v1", { sinceDays: 2, limit: 200 })).then(keep("focus")),
      ask(NOTES_APP, "todos", () => store.readOther("notes.todos.ticked.v1", { since: midnight.getTime() })).then(keep("notes")),
      Promise.all([this.plan(), ask(TEAMBOARD_APP, BRIEFING_SOURCES.due.widget, () => this.tasks())]).then(([p, b]) => { Object.assign(got, p); keep("board")(b); }),
      schedule(),
      this.workingDays(now).then((days) => { if (!this.gone && seq === this.seq && JSON.stringify([...days]) !== JSON.stringify([...this.working.peek()])) this.working.value = days; }),
    ]);
    if (this.gone || seq !== this.seq) return;
    if (this.slow) { clearTimeout(this.slow); this.slow = null; }
    this.busy.value = false;
    show();
  }
  private saw(source: WrapSource | undefined, day: string): void {
    const b = source ? boardOf(source.out) : null;
    if (this.open.day !== day) this.open = { day, ids: new Set() };
    for (const t of b?.tasks ?? []) if (!t.done) this.open.ids.add(t.id);
  }
  /** What the card is worked out from. */
  whole(i: WrapInput): WrapInput {
    return { ...i, team: !this.personal(), carried: this.carried.value, seenOpen: this.open.day === dayOf(this.now()) ? this.open.ids : new Set() };
  }

  // ---------------------------------------------------------------- settling the day
  /** Written one after another over what is stored by then, so that two windows add up. */
  private keep(day: string, edit: (d: CarriedDay) => CarriedDay, key = this.carryKey): void {
    const today = dayOf(this.now());
    if (key === this.carryKey) this.carried.value = withDay(this.carried.peek(), day, edit);
    this.kept++;
    this.keeping = this.keeping.then(async () => {
      await this.store.kv.set(key, { days: withDay(parseCarried(await this.store.kv.get(key, this.ws), today), day, edit) }, this.ws);
    }).catch((e) => this.unsaved(e)).finally(() => { this.kept--; });
  }
  private board(): SettleBoard {
    const { store, scope } = this, stopper = new AbortController();
    this.stopper = stopper;
    const waits = (asking: boolean) => () => { const r = this.running.peek(); if (r) this.running.value = { ...r, asking }; };
    // The person's own press: when a rule of Mini asks first, they answer it in Requests, and this waits for the answer.
    const press = (action: string, input: unknown) => store.changeOther(action, input, { onPending: waits(true), onAllowed: waits(false), signal: stopper.signal }).finally(waits(false));
    return {
      read: async () => { const b = boardOf(await this.tasks()); if (!b) throw new DashError("internal", "Its answer could not be read."); return b; },
      update: (input) => press(UPDATE_TASK, input),
      pick: async (day, change) => { const out = (await press(PICK_TASKS, { day, ...change })) as { added?: unknown; removed?: unknown } | null; const ids = change.add ? out?.added : out?.removed; return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : []; },
      // A window that closes, or the lab going off, ends it after the change under way.
      goOn: () => !this.gone && !stopper.signal.aborted && store.boardScope() === scope,
      now: () => this.now(),
    };
  }
  /** Stop after the change under way; one that waits for the person's answer is not made. */
  stop(): void { this.stopper?.abort(); }

  /** The one press: makes the steps and keeps what was made, each as soon as it is. `day` is the day the card was drawn for. */
  async settle(steps: readonly Step[], day: string): Promise<void> {
    if (this.running.peek() || !steps.length) return;
    const key = this.carryKey;
    this.told.value = null;
    this.running.value = { what: "settle", at: 0, of: steps.length, asking: false };
    const end = await runSettle(steps, this.board(), (m) => this.keep(day, (d) => addMoved(d, m), key), (at, of) => { this.running.value = { what: "settle", at, of, asking: false }; });
    // One that only waits for its time today was not decided: it is asked about again once that is over.
    const left = steps.filter((s) => s.kind === "leave" && !s.waits).map((s) => s.id);
    if (left.length && !end.stopped) this.keep(day, (d) => ({ ...d, left: [...new Set([...d.left, ...left])] }), key);
    await this.finish(end, end.notes.length && !end.stopped && !undoable(dayIn(this.carried.peek(), day)).length ? "Nothing was changed." : "", key);
  }
  /** Puts back everything this card settled that day, but for what has changed since. */
  async undo(day: string): Promise<void> {
    const was = dayIn(this.carried.peek(), day), moved = undoable(was);
    if (this.running.peek() || !was) return;
    const key = this.carryKey;
    this.told.value = null;
    this.running.value = { what: "undo", at: 0, of: moved.length, asking: false };
    const end = await runUndo(moved, this.board(), (at, of) => { this.running.value = { what: "undo", at, of, asking: false }; });
    const back = new Set(end.back), kept = new Set(end.kept), n = back.size;
    this.keep(day, (d) => ({ ...d, left: end.stopped ? d.left : [], moved: d.moved.filter((m) => !back.has(m.id)).map((m) => (kept.has(m.id) ? { ...m, kept: true as const } : m)) }), key);
    await this.finish(end, n ? `${n} put back.` : moved.length ? "Nothing was put back." : "They are listed again.", key);
  }
  private async finish(end: SettleEnd, words: string, key: string): Promise<void> {
    await this.keeping;
    this.running.value = null; this.stopper = null;
    if (this.gone) return;
    if (key === this.carryKey) this.told.value = { text: words, notes: end.notes };
    // The board's own tiles stand right under the card, and would go on calling what was moved overdue.
    this.store.refreshApp(TEAMBOARD_APP);
    await this.read(true);
  }

  // ---------------------------------------------------------------- the next morning
  /** Whether there is a line about what was carried over, and what is still open of it. Asks the Board only when there is one. */
  async readMorning(): Promise<void> {
    this.rescope();
    const now = this.now();
    if (this.gone || this.store.hidden || now - this.morningAt < READ_AGAIN_MS || !morningOf(this.carried.peek(), null, now) || !this.decl(TEAMBOARD_APP)) return;
    this.morningAt = now;
    const key = this.carryKey;
    const b = await this.tasks().then(boardOf, () => null);
    if (this.gone || !b || b.held >= TASKS_ASKED || key !== this.carryKey) return;
    this.morningBoard.value = b;
    const m = morningOf(this.carried.peek(), b, now);
    if (m && !m.ids.length) this.closeMorning(m.days);
  }
  showedMorning(days: readonly string[]): void { const today = dayOf(this.now()); for (const day of days) if (!dayIn(this.carried.peek(), day)?.shown) this.keep(day, (d) => ({ ...d, shown: today })); }
  closeMorning(days: readonly string[]): void { for (const day of days) this.keep(day, (d) => ({ ...d, closed: true })); }

  /** The lab went off, or another workspace is on screen: what was typed is written, nothing else happens. */
  dispose(): void { this.flush(); this.gone = true; if (this.slow) clearTimeout(this.slow); this.off(); }
}
