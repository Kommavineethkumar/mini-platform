// Your week in review (Labs): the card's reads, the little it keeps, and the one note it makes. Made only while the lab is on
// (WeekReviewCard.tsx), so with it off nothing is asked for, read or kept. It reads when the card opens and when the Dashboard comes
// back to the front; there is no timer. It writes only on the person's press, and only into Notes: one note for a week, which is
// opened and never changed from here once it is made. The Dashboard has no action for it, so no agent and no other app can.
import { signal } from "@preact/signals";
import { NO_WORKING_DAYS, readWorkingDays, type WorkingDays } from "@mini/kit";
import { mini } from "@mini/sdk";
import { asDashError } from "./client";
import { BOARD_APP, noon } from "./core/settle";
import { SCHEDULE_APP } from "./core/weekahead";
import { CAPITAL_APP, DECIDED_QUERY, FOCUS_APP, NOTES_APP, REVIEW_KEY, keptFor, weekInHand, type Kept, type ReviewInput, type ReviewWeek } from "./core/weekreview";
import { TASKS_ASKED, type WrapSource } from "./core/wrapup";
import type { Store } from "./store";
import { FRESH_MS, SLOW_MS } from "./weekAheadState";

const DASHBOARD_APP = "dev.mini.dashboard";
const TASKS = "teamboard.tasks.list.v1", SEARCH = "notes.search.v1", TICKED = "notes.todos.ticked.v1", DIGESTS = "focus.digest.list.v1", HOURS = "capital.hour.list.v1";
const CREATE = "notes.create.v1", GET = "notes.get.v1", LIST = "notes.list.v1", TRASH = "notes.delete.v1";
/** Notes asked for with something decided in them, blocks (all that Focus keeps) and hours of Capital, the latest first. */
const NOTES_ASKED = 100, BLOCKS_ASKED = 200, HOURS_ASKED = 400;
type Reads = Omit<ReviewInput, "ticked"> & { ticked: unknown };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export class WeekReview {
  readonly input = signal<ReviewInput | null>(null);
  readonly busy = signal(false);
  /** What is kept for the week in hand; null until it was read, so the card never flashes in and out. */
  readonly kept = signal<Kept | null>(null);
  /** The days the person works, when they set their own hours in Schedule (Labs); empty when nothing is known. */
  readonly working = signal<WorkingDays>(NO_WORKING_DAYS);
  readonly writing = signal(false);
  /** Notes is here and can make a note. */
  readonly canWrite = signal(false);
  private ws: string;
  private scope: string;
  private week = "";
  private readAt = -Infinity;
  private hoursAt = -Infinity;
  private seq = 0;
  private slow: ReturnType<typeof setTimeout> | null = null;
  private saving: Promise<unknown> = Promise.resolve();
  private gone = false;
  private off: () => void;

  constructor(private store: Store, private now: () => number = Date.now) {
    this.ws = store.docWorkspace;
    this.scope = store.boardScope();
    this.off = mini.on("storage.changed", (e) => { if (e.appId === DASHBOARD_APP && e.workspace === this.ws && e.key === REVIEW_KEY) void this.load(); }) ?? (() => {});
  }

  /** The week the card is about now. Another one begins with nothing of the one before. */
  turn(): void {
    const { first } = weekInHand(this.now());
    if (this.gone || first === this.week) return;
    this.week = first; this.hoursAt = -Infinity;
    this.forget(); this.kept.value = null;
    void this.load(); void this.hours();
  }
  /** The hours the person works in that week, from which it follows when the card shows. */
  async hours(): Promise<void> {
    const now = this.now(), { first, last } = weekInHand(now);
    if (this.gone || this.store.hidden || now - this.hoursAt < FRESH_MS) return;
    this.hoursAt = now;
    const working = readWorkingDays(await this.store.readHours({ from: first, to: last }));
    if (!this.gone && first === this.week && JSON.stringify([...working]) !== JSON.stringify([...this.working.peek()])) this.working.value = working;
  }

  // ---------------------------------------------------------------- what is kept
  private stored(): Promise<Kept> { const { week } = this; return Promise.resolve().then(() => this.store.kv.get(REVIEW_KEY, this.ws)).catch(() => null).then((v) => keptFor(v, week)); }
  private async load(): Promise<void> {
    const { week } = this, next = await this.stored();
    if (!this.gone && week === this.week && JSON.stringify(next) !== JSON.stringify(this.kept.peek())) this.kept.value = next;
  }
  /** One change on top of what is stored now, one after the other: another window may have written since. */
  private keep(change: Partial<Kept>): void {
    const cur = this.kept.peek();
    if (!cur) return;
    this.kept.value = { ...cur, ...change };
    this.saving = this.saving.then(async () => {
      if (cur.week === this.week) await this.store.kv.set(REVIEW_KEY, { ...await this.stored(), ...change }, this.ws);
    }).catch((e) => { if (!this.gone) this.store.say(`Couldn't save that: ${asDashError(e).message}`, "warn"); });
  }
  hide(on: boolean): void { this.keep({ hidden: on }); }
  /** Leave a line out of what is written up, or take it back in. */
  leave(id: string, out: boolean): void { const off = this.kept.peek()?.off ?? []; this.keep({ off: out ? [...off.filter((x) => x !== id), id] : off.filter((x) => x !== id) }); }

  // ---------------------------------------------------------------- reading
  private forget(): void { this.seq++; this.readAt = -Infinity; this.input.value = null; }
  /** Another project's board is on screen: nothing of the one before stands for it. */
  private rescope(): void { if (this.store.boardScope() !== this.scope) { this.scope = this.store.boardScope(); this.forget(); } }
  /** Something was opened from here and may be changed there: the next look reads again. */
  stale(): void { this.readAt = -Infinity; }

  /** Each app on its own: one that is missing, refuses or is slow never takes the others with it. Only what is here is asked. */
  async read(week: ReviewWeek): Promise<void> {
    const { store } = this, now = this.now();
    if (this.gone || store.hidden) return;
    this.rescope();
    if (now - this.readAt < FRESH_MS) return;
    this.readAt = now; this.busy.value = true;
    const seq = ++this.seq, had = this.input.peek(), got: Partial<Reads> = {}, current = () => !this.gone && seq === this.seq;
    let late = false;
    const show = () => {
      if (!current()) return;
      const src = (k: "board" | "notes" | "focus" | "capital" | "meetings"): WrapSource => got[k] ?? had?.[k] ?? { installed: true, waiting: true };
      this.input.value = { board: src("board"), notes: src("notes"), focus: src("focus"), capital: src("capital"), meetings: src("meetings"), ticked: "ticked" in got ? got.ticked : had?.ticked };
    };
    if (this.slow) clearTimeout(this.slow);
    this.slow = setTimeout(() => { late = true; show(); }, SLOW_MS);
    const list = await store.host.actions({ ids: [CREATE, TASKS, SEARCH, TICKED, DIGESTS, HOURS] }).catch(() => null), here = new Set(list?.map((a) => a.id));
    if (!current()) return;
    this.canWrite.value = here.has(CREATE);
    const personal = !store.orgWorkspace() || !this.ws || this.ws.startsWith("local:"), from = noon(week.first).setHours(0, 0, 0, 0);
    const about = (app: string) => { const p = store.decls.peek().find((w) => w.appId === app)?.privacy; return { installed: true, ...(p ? { privacy: p } : {}) }; };
    const ask = async (app: string, on: boolean, get: () => Promise<unknown>): Promise<WrapSource> => {
      if (!on) return { installed: false };
      try { return { ...about(app), out: await get() }; } catch (e) { return { ...about(app), error: asDashError(e).message }; }
    };
    const keep = (k: keyof Reads) => (v: unknown) => { Object.assign(got, { [k]: v }); if (late) show(); };
    await Promise.all([
      // On a team's board only the person's own tasks are theirs; a personal board has nobody to assign to.
      ask(BOARD_APP, here.has(TASKS), () => store.readOther(TASKS, { limit: TASKS_ASKED, ...(personal ? {} : { assignee: "me" }) })).then(keep("board")),
      ask(NOTES_APP, here.has(SEARCH), () => store.readOther(SEARCH, { query: DECIDED_QUERY, limit: NOTES_ASKED })).then(keep("notes")),
      (here.has(TICKED) ? store.readOther(TICKED, { since: from }).catch(() => null) : Promise.resolve(null)).then(keep("ticked")),
      ask(FOCUS_APP, here.has(DIGESTS), () => store.readOther(DIGESTS, { sinceDays: Math.ceil((now - from) / 86_400_000) + 1, limit: BLOCKS_ASKED })).then(keep("focus")),
      ask(CAPITAL_APP, here.has(HOURS), () => store.readOther(HOURS, { limit: HOURS_ASKED })).then(keep("capital")),
      // The list above leaves this one out on purpose (host.ts), so its own read says whether it is here.
      ask(SCHEDULE_APP, true, () => store.readOutcomes({ from: week.first, to: week.last })).then((s) => keep("meetings")(s.error || s.out ? s : { installed: false })),
    ]);
    if (!current()) return;
    if (this.slow) { clearTimeout(this.slow); this.slow = null; }
    this.busy.value = false;
    show();
  }

  // ---------------------------------------------------------------- the note
  private openNote(id: string): void { this.store.open({ app: NOTES_APP, view: "main", params: { noteId: id } }); }
  /** Whether the note that was made is still there. Null: Notes did not answer, so nothing can be said. */
  private async there(id: string): Promise<boolean | null> {
    const got = await this.store.readOther(GET, { id }).catch(() => null);
    if (isObj(got) && isObj(got.note) && got.note.id === id) return true;
    // Deleted or in Trash, if Notes answers anything else.
    return this.store.readOther(LIST, { limit: 1 }).then((l) => (isObj(l) && Array.isArray(l.notes) ? false : null), () => null);
  }
  /** Opens the note that was made. One that is gone is not made again by this: the card comes back with the lines to write up. */
  async reopen(): Promise<void> {
    const { store } = this, id = this.kept.peek()?.note;
    if (this.writing.peek() || !id) return;
    this.writing.value = true;
    const there = await this.there(id);
    this.writing.value = false;
    if (this.gone) return;
    if (there) this.openNote(id);
    else if (there === null) store.say("Notes did not answer. Try again in a moment.", "warn");
    else { this.keep({ note: "" }); store.say("That note is not in Notes any more. You can write your week up again.", "info"); }
  }
  /** Opens the week's note, which is made the first time. A second press, here or in another window, finds the one that is there and leaves it as it is. */
  async write(text: string): Promise<void> {
    const { store, week } = this;
    if (this.writing.peek() || !this.kept.peek()) return;
    this.writing.value = true;
    try {
      const id = (await this.stored()).note || this.kept.peek()?.note, there = id ? await this.there(id) : false;
      if (this.gone || week !== this.week) return;
      if (there === null) { store.say("Notes did not answer, so nothing was made. Try again in a moment.", "warn"); return; }
      if (id && there) { if (this.kept.peek()?.note !== id) this.keep({ note: id }); this.openNote(id); return; }
      const made = await store.changeOther(CREATE, { text, kind: "note", ...(this.ws ? { expectedWorkspace: this.ws } : {}) }), note = isObj(made) && typeof made.id === "string" ? made.id : "";
      if (this.gone || week !== this.week) return;
      if (!note) { store.say("Notes did not say whether the note was made. Look in Notes before you try again.", "warn"); return; }
      this.keep({ note });
      const back = isObj(made) && isObj(made.undo) && made.undo.action === TRASH && isObj(made.undo.input) && made.undo.input.id === note ? made.undo.input : null;
      store.say("Your week is written up in Notes.", "check", undefined, back ? () => void this.undo(note, back) : undefined);
      this.openNote(note);
    } catch (e) {
      if (!this.gone) store.say(`Couldn't make the note: ${asDashError(e).message}`, "warn");
    } finally { this.writing.value = false; }
  }
  /** Back to Trash, which Notes refuses once the note was changed. */
  private async undo(note: string, input: unknown): Promise<void> {
    try {
      await this.store.changeOther(TRASH, input);
      if (this.kept.peek()?.note === note) this.keep({ note: "" });
      if (!this.gone) this.store.say("The note is in Trash.", "check");
    } catch (e) { if (!this.gone) this.store.say(`The note stays: ${asDashError(e).message}`, "warn"); }
  }

  /** The lab went off, or another workspace is on screen: late answers are dropped. */
  dispose(): void { this.gone = true; if (this.slow) clearTimeout(this.slow); this.off(); }
}
