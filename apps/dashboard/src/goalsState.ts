// Team goals: the shared room behind the card (teamRoom.ts opens and keeps it), and what this person does in it: one more, a number
// typed, done or not, and the goals themselves. How the entries add up is in core/goals.ts. ui/Goals.tsx draws the card,
// ui/GoalPanel.tsx one goal with its steps, ui/GoalDialog.tsx writes one.
import type { CollabUnsentWrite } from "@mini/sdk";
import { signal } from "@preact/signals";
import { typedAs } from "./core/amounts";
import { uid } from "./core/doc";
import { counted, ruleKey, type TaskRule } from "./core/goalTasks";
import {
  GOALS_LAST_KEY, GOALS_ROOM, TOO_FAR, changedGoal, foldsFor, goalId, goalsNow, goalsProblem, newGoal, newStep, newTold, nextNow, noRoomFor, nowId, overOf, rulesOf, sameGoal, stepId, toldId, tooFar, whereWords,
  type Goal, type GoalFields, type GoalValue, type GoalsValue, type NowValue, type SumValue,
} from "./core/goals";
import type { RoomEntry } from "./core/teamLinks";
import { GoalBoards } from "./goalTasksState";
import type { Store } from "./store";
import { TeamRoom, codeOf, perStore, type Room, type Said } from "./teamRoom";

/** Words that are not on the page yet, as they were typed: left, or never taken by the Portal. */
export interface GoalDraft { title: string; target: string; unit: string; at: string; day: string; /** It counts itself from these. */ tasks?: TaskRule }

const GONE = "Someone just removed this goal, so nothing was changed.";
const AFTER = "Someone moved this goal after you, so it stays as it is.";
const CHANGED_AFTER = "Someone changed this goal after you, so it stays as it is.";
const MOVED = "The workspace changed, so the goal was left as it is.";
/** The name of a step: short, since a sum lists many. */
const stepName = (kind: "s" | "t") => uid(kind).slice(0, 18);
const COUNTS_ITSELF = "This goal counts itself from tasks on Board now, so nothing was added by hand.";
const conflict = (e: unknown) => codeOf(e) === "collab_conflict";

export class TeamGoals extends TeamRoom<GoalsValue> {
  /** What the room holds, as it came. Null: not read yet. */
  readonly rows = signal<readonly RoomEntry[] | null>(null);
  readonly draft = signal<GoalDraft | null>(null);
  /** Why a press on the card was not taken, by goal. It stays there until the person presses again. */
  readonly refused = signal<Readonly<Record<string, string>>>({});
  private reading: { from: readonly RoomEntry[] | null; goals: Goal[] } = { from: null, goals: [] };
  /** The boards behind the goals that count themselves, each read once for all of them. */
  readonly tasks: GoalBoards;
  private drawn: { from: unknown[]; goals: Goal[] } = { from: [], goals: [] };
  /** Which of those goals had tasks left when their board was last read, to say when the last one is finished. */
  private wasOpen: ReadonlySet<string> = new Set();
  /** The goals that were reached when the room was last read, to say when a teammate reaches one. */
  private wasReached: ReadonlySet<string> | null = null;

  constructor(store: Store, now?: () => number) {
    super(store, {
      name: GOALS_ROOM, lastKey: GOALS_LAST_KEY, validate: goalsProblem,
      words: {
        forbidden: "You can no longer change these goals, so nothing was saved.",
        shut: "The team's goals could not be opened, so nothing was saved. Try again.",
        personal: "Goals like these are kept in a team workspace.",
        moved: "The workspace changed, so your change to the team's goals may not have been saved there.",
      },
    }, now);
    this.tasks = new GoalBoards(store, () => ({ scope: this.scope.value, rules: rulesOf(this.rows.value ?? []) }), () => this.sayFinished(), this.now);
  }

  override hold(): () => void {
    const room = super.hold(), boards = this.tasks.hold();
    return () => { boards(); room(); };
  }

  protected forget(): void { this.rows.value = null; this.draft.value = null; this.refused.value = {}; this.wasReached = null; this.wasOpen = new Set(); }
  protected known(): boolean { return this.rows.peek() !== null; }
  protected take(entries: readonly RoomEntry[], from: "live" | "offline" | "kept"): void {
    // Offline with nothing kept by the room itself: what is on screen is still the last that was known.
    if (from === "offline" && !entries.length && this.rows.peek()?.length) return;
    if (JSON.stringify(entries) !== JSON.stringify(this.rows.peek())) this.rows.value = entries;
    if (from !== "live") return;
    const reached = this.byHand().filter((g) => !g.tasks && g.reached), was = this.wasReached, one = was && reached.find((g) => !was.has(g.key) && g.log[0] && g.log[0].by !== this.me());
    this.wasReached = new Set(reached.map((g) => g.key));
    if (one) this.store.announce.value = `Your team reached a goal: ${one.title}.`;
  }

  /** A board was just read. Only what changed while this Mini was looking is said. */
  private sayFinished(): void {
    const live = this.list().filter((g) => g.tasks && g.look?.state === "count" && !g.look.old), id = (g: Goal) => `${g.key} ${ruleKey(g.tasks ?? {})}`;
    const one = live.find((g) => g.reached && this.wasOpen.has(id(g)));
    this.wasOpen = new Set(live.filter((g) => !g.reached).map(id));
    if (one) this.store.announce.value = `Your team reached a goal: ${one.title}.`;
  }

  time(): number { return this.now(); }
  /** The goals as they are, each with its own count for this person. Read in a component, it draws again when they change. */
  list(): Goal[] {
    const goals = this.byHand(), from = [goals, this.tasks.boards.value, this.tasks.counts.value];
    if (from.some((x, i) => x !== this.drawn.from[i])) this.drawn = { from, goals: goals.map((g) => this.count(g)) };
    return this.drawn.goals;
  }
  private count(g: Goal): Goal { return g.tasks ? counted(g, this.tasks.look(g.tasks)) : g; }
  /** The goals as the room has them: one that counts itself is where somebody left it by hand. */
  private byHand(): Goal[] {
    const rows = this.rows.value;
    if (this.reading.from !== rows) this.reading = { from: rows, goals: goalsNow(rows ?? []) };
    return this.reading.goals;
  }
  find(key: string): Goal | undefined { return this.list().find((g) => g.key === key); }
  noRoom(): string | null { return noRoomFor(this.list(), this.rows.value?.length ?? 0); }

  protected override conflict(id: string, theirs: RoomEntry | undefined): void {
    const [kind, key = ""] = id.split("."), title = this.find(key)?.title;
    if (kind === "now" && title) this.store.say(`Someone else set “${title}” while you were offline, so theirs was kept. Look whether it is still right.`, "info");
    if (kind === "goal") this.store.say(theirs && !(theirs.value as GoalValue).gone ? "Someone else changed the same goal while you were offline, so theirs was kept." : "Someone else removed a goal you changed while you were offline.", "info");
  }
  /** Changes the Portal would not take after all: say so once. The words of a new goal are kept. */
  protected unsent(r: Room<GoalsValue>, all: readonly CollabUnsentWrite[]): void {
    const lost = all.filter((w) => !w.id.startsWith("sum.") && w.op === "set"), added = lost.flatMap((w) => (w.id.startsWith("goal.") && !r.get(w.id) && goalsProblem(w.id, w.value) === null ? [w.value as GoalValue] : [])).at(-1);
    if (added && !this.draft.peek()) this.draft.value = { title: added.title, target: added.target === undefined ? "" : typedAs(added.target), unit: added.unit ?? "", at: added.start ? typedAs(added.start) : "", day: added.day ?? "", ...(added.tasks ? { tasks: added.tasks } : {}) };
    if (lost.length) this.store.say(added ? `“${added.title}” did not reach your team. Its words are kept for when you add a goal again.` : "Some of what you did on the team's goals did not reach your team. Look at the numbers again.", "warn");
  }

  // ---------------------------------------------------------------- moving a goal on
  private later(e: { pending?: boolean }): string { return e.pending ? " It is sent when Mini is back online." : ""; }
  private in(r: Room<GoalsValue>, key: string): Goal | undefined { return goalsNow(r.entries()).find((g) => g.key === key); }
  private words(r: Room<GoalsValue>, key: string): string { const g = this.in(r, key); return g ? `${g.title}: ${whereWords(g)}.` : ""; }

  /** Say on the goal why a press was not taken, or in a line of its own when the goal has just gone. */
  async pressed(g: Goal, run: () => Promise<Said>): Promise<void> {
    const { [g.key]: _, ...rest } = this.refused.peek(), scope = this.scope.peek()?.key;
    this.refused.value = rest;
    const why = await run();
    if (!why || scope !== this.scope.peek()?.key) return;
    if (this.find(g.key)) this.refused.value = { ...this.refused.peek(), [g.key]: why };
    else this.store.say(why, "warn");
  }

  /** So much more, or less: an entry of its own, so everybody's counts, whoever else presses now. */
  add(g: Goal, d: number, note?: string): Promise<Said> {
    return this.change(async (r, self) => {
      const now = this.in(r, g.key);
      if (!now) return GONE;
      if (now.tasks) return COUNTS_ITSELF;
      if (now.target === null) return "This goal was just changed and has no number any more.";
      if (tooFar(now.total + d)) return TOO_FAR;
      const step = stepName("s"), id = stepId(g.key, step), e = await r.update(id, newStep(d, self.name, note), { ifSeq: 0 });
      this.offerUndo(`${this.words(r, g.key)}${this.later(e)}`, async (back, me) => {
        if (back.get(id)) { await back.remove(id); return; }
        // It is in this person's sum by now: then the opposite is a step, too. Taken back in another window, there is nothing to do.
        const sum = back.entries().find((x) => x.id.startsWith(`sum.${g.key}.`) && x.by === me.id)?.value as SumValue | undefined;
        if (sum?.in.includes(step)) await back.update(stepId(g.key, stepName("s")), newStep(-d, me.name), { ifSeq: 0 });
      }, "Your step is taken back.", MOVED);
    });
  }

  /** The number as somebody read it off (`to`), or done and not done. `seen`: the typed number this person had before them (its `seq`). */
  set(g: Goal, v: { to: number } | { done: boolean }, note?: string, seen?: number): Promise<Said> {
    return this.change(async (r, self) => {
      const now = this.in(r, g.key);
      if (!now) return GONE;
      if (now.tasks) return COUNTS_ITSELF;
      if (("to" in v) !== (now.target !== null)) return "This goal was just changed. Look at it again.";
      // Somebody else was first with the same: then it is as this person wants it. With a note they are told, since that is not kept.
      const there = (x: Goal) => ("to" in v ? x.total === v.to && !note?.trim() : x.reached === v.done);
      if (there(now)) return;
      if ("to" in v && seen !== undefined && seen !== now.nowSeq && now.nowBy !== self.id) return this.typedSince(now, g);
      if ("to" in v && now.total === v.to) return "It is at this number already.";
      const d = "to" in v ? v.to - now.total : 0, typed = stepName("t"), id = nowId(g.key), e = r.get(id);
      // What comes on top of the presses this person saw. One that is on its way from somebody else counts on top of the number typed here.
      const next = nextNow(r.entries(), g.key, typed, "to" in v ? { off: (now.off ?? now.start) + d } : { done: v.done });
      // Who and why first, then the number itself: only that makes it count.
      const told = r.update(toldId(g.key, typed), newTold(d, self.name, note, "to" in v ? undefined : v.done), { ifSeq: 0 });
      told.catch(() => {});
      let kept: { pending?: boolean };
      try { kept = await r.update(id, next, e?.pending ? undefined : { ifSeq: e?.seq ?? 0 }); }
      catch (x) {
        void told.then(() => r.remove(toldId(g.key, typed))).catch(() => {});
        if (!conflict(x)) throw x;
        const cur = this.in(r, g.key);
        if (!cur) return GONE;
        return there(cur) ? undefined : this.typedSince(cur, g);
      }
      await told;
      this.offerUndo(`${this.words(r, g.key)}${this.later(kept)}`, async (back, me) => {
        const cur = back.get(id), was = cur?.value as NowValue | undefined;
        if (!cur || !was || cur.by !== me.id || was.refs.at(-1) !== typed) return AFTER;
        const { off, done, ...rest } = was;
        const prior: NowValue = { ...rest, refs: was.refs.slice(0, -1), ...(off === undefined ? {} : { off: off - d }), ...("done" in v ? { done: !v.done } : done === undefined ? {} : { done }) };
        try { await back.update(id, prior, cur.pending ? undefined : { ifSeq: cur.seq }); }
        catch (x) { if (conflict(x)) return AFTER; throw x; }
        await back.remove(toldId(g.key, typed)).catch(() => {}); // it no longer counts, and is cleared later at the latest
      }, "Your change is taken back.", MOVED);
    });
  }
  private typedSince(now: Goal, g: Goal): string {
    const by = now.nowBy === this.me() ? "You" : now.log.find((s) => s.typed && s.by === now.nowBy)?.name || "Someone";
    return g.target === null ? `${by} just marked this goal, so it stays as it is.` : `${by} just typed a number, and it is at ${whereWords(now)} now. Save again to use yours.`;
  }

  // ---------------------------------------------------------------- the goals themselves
  put(v: GoalFields): Promise<Said> {
    return this.change(async (r, self) => {
      const all = r.entries(), full = noRoomFor(goalsNow(all).map((g) => this.count(g)), all.length);
      if (full) return full;
      const e = await r.update(goalId(uid("g")), newGoal(v, self.name, this.now()), { ifSeq: 0 });
      this.draft.value = null;
      if (this.store.goalsHidden.peek()) this.store.showGoals(true); // hidden, it would seem to have gone nowhere
      this.store.say(e.pending ? `${v.title} is added.${this.later(e)}` : `${v.title} is added. Everyone in ${this.place()} sees it.`);
    });
  }

  /** `was`: the goal as this person opened it. What somebody made of it since is not written over unseen. */
  edit(shown: Goal, v: GoalFields): Promise<Said> {
    const was = shown.hand ?? shown;
    // It gets its number only now: where it starts makes up for what was counted on it before.
    const at = v.at === undefined ? undefined : v.at - (was.total - was.start);
    return sameGoal(was, v) ? Promise.resolve(null) : this.write(was, (value, name) => changedGoal(value, { ...v, ...(at === undefined ? {} : { at }) }, name), `${v.title} is changed for everyone.`);
  }
  /** A reached goal stays in sight for everyone, or folds away after its day. */
  keep(was: Goal, on: boolean): Promise<Said> {
    return this.write(was, ({ keep: _, ...value }) => ({ ...value, ...(on ? { keep: true } : {}) }), on ? `${was.title} stays in sight for everyone.` : `${was.title} folds away after the day it was reached.`);
  }
  private write(was: Goal, next: (value: GoalValue, name: string) => GoalValue, said: string): Promise<Said> {
    return this.change(async (r, self) => {
      const id = goalId(was.key), e = r.get(id);
      if (!e || (e.value as GoalValue).gone) return GONE;
      const before = structuredClone(e.value) as GoalValue;
      let now: { pending?: boolean };
      try { now = await r.update(id, next(before, self.name), e.pending ? undefined : { ifSeq: was.seq }); }
      catch (x) {
        if (!conflict(x)) throw x;
        const cur = this.in(r, was.key);
        return cur ? `${cur.by === self.id ? "You" : cur.name || "Someone"} just changed this goal: “${cur.title}”${cur.tasks ? ", which counts itself from tasks" : cur.target === null ? "" : `, ${whereWords(cur)}`}. Save again to use yours.` : GONE;
      }
      this.offerUndo(`${said}${this.later(now)}`, async (back, me) => {
        const cur = back.get(id);
        if (!cur || cur.by !== me.id || (cur.value as GoalValue).gone) return CHANGED_AFTER;
        try { await back.update(id, { ...before, name: me.name, did: "changed" }, cur.pending ? undefined : { ifSeq: cur.seq }); }
        catch (x) { if (conflict(x)) return CHANGED_AFTER; throw x; }
      }, `${before.title} is as it was.`, MOVED);
    });
  }

  /** Gone for everyone. Its entry stays for a day and says so, with everything that was counted, so that Undo brings all of it back. */
  remove(was: Goal): Promise<Said> {
    return this.change(async (r, self) => {
      const id = goalId(was.key), e = r.get(id), value = e && (structuredClone(e.value) as GoalValue);
      if (!e || !value || value.gone) return;
      let now: { pending?: boolean };
      try { now = await r.update(id, { ...value, name: self.name, gone: true }, e.pending ? undefined : { ifSeq: was.seq }); }
      catch (x) { if (conflict(x)) return this.in(r, was.key) ? `Someone just changed ${was.title}, so it was not removed.` : null; throw x; }
      this.offerUndo(`${was.title} is removed for everyone.${this.later(now)}`, async (back, me) => {
        const cur = back.get(id);
        if (cur && !(cur.value as GoalValue).gone) return; // someone put it back first
        await back.update(id, { ...value, name: me.name, did: "back" }, cur?.pending ? undefined : { ifSeq: cur?.seq ?? 0 }).catch((x) => { if (!conflict(x)) throw x; });
      }, `${was.title} is back.`, "The workspace changed, so the goal was not put back.");
    });
  }

  // ---------------------------------------------------------------- upkeep
  /** At a minute tick: add up this person's older presses, clear what nothing needs, and try a room that would not open. */
  tick(): void {
    this.tryAgain();
    this.tasks.tick();
    const me = this.me();
    if (!this.room || !me || this.busy || this.room.readOnly || this.room.status !== "live") return;
    this.sweep(overOf(this.room.entries(), me, this.now()));
    void this.fold(this.room, me);
  }
  /** The sum first, and only once the Portal has it the presses that are in it. In between they are in both, and count once. */
  private async fold(r: Room<GoalsValue>, me: string): Promise<void> {
    this.busy++;
    try { for (const f of foldsFor(r.entries(), me, this.now())) await r.update(f.id, f.value, { ifSeq: f.ifSeq }); }
    catch { /* another window did it, or the next tick does */ }
    finally { this.busy--; }
    if (r === this.room) this.sweep(overOf(r.entries(), me, this.now()));
  }
}

/** The Dashboard's one list of the team's goals. Nothing opens until something holds it. */
export const teamGoals = perStore((store) => new TeamGoals(store));
