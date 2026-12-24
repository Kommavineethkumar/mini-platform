// Close the day (Labs, `labsWrapup`): what the wrap-up card sends when the person presses, and what it asks the other apps for
// besides the reads in wrapUpState.ts. The board is read again before every change and after it, so nothing is decided on an
// old answer, and a task is moved back only while its date is still the one this card set. What is due and what may be moved
// is in core/closeDay.ts; the lines are ui/OpenPart.tsx.
import { signal } from "@preact/signals";
import { ALL_MOST, ASKING, CHECKIN_APP, LIST_TASKS, MOVE_TASK, PLANNED_TODAY, changedSince, leftAlone, movedWords, movesOf, nextWorkingDay, plannedOf, refusal, stopsAll, taskIn, unsure, type DueTask, type Move, type Moves, type Planned } from "./core/closeDay";
import type { Store } from "./store";

/** What the card may offer here: from the apps that are installed and answer now. */
export interface Offers { move: boolean; checkin: boolean }
/** "Move all" while it runs, and what it leaves to say. */
export interface AllMoves { is: "moving" | "returning" | "rest"; asking: boolean; problem?: string }

export interface CloseDayDeps {
  /** Read the board again, with the same question the card asked, and show it. */
  board: () => Promise<unknown>;
  /** The board of this card is still the one in front. */
  here: () => boolean;
  now: () => number;
}

export class CloseDay {
  readonly moves = signal<Moves>(new Map());
  readonly all = signal<AllMoves>({ is: "rest", asking: false });
  readonly passed = signal<Planned[]>([]);
  readonly offers = signal<Offers>({ move: false, checkin: false });
  /** Read out once to someone who cannot see the line change. */
  readonly said = signal("");
  /** One press at a time: a second one while Board is asked does nothing. */
  private busy = false;

  constructor(private store: Store, private deps: CloseDayDeps) {}

  /** What is here, and which of today's times are over. A missing or odd answer offers nothing, and says nothing. */
  async look(): Promise<void> {
    const store = this.store;
    const actions = await store.host.actions().catch(() => []);
    const ids = new Set(actions.map((a) => a.id));
    const passed = ids.has(PLANNED_TODAY) ? plannedOf(await store.readOther(PLANNED_TODAY, {}).catch(() => null), this.deps.now()) : [];
    if (!this.deps.here()) return;
    this.offers.value = { move: ids.has(LIST_TASKS) && ids.has(MOVE_TASK), checkin: actions.some((a) => a.appId === CHECKIN_APP) };
    this.passed.value = passed;
  }

  /** A board read later by the card: a moved task that was moved again, finished or taken away since is no longer this card's. */
  settle(board: unknown): void {
    const keep = [...movesOf(this.moves.peek(), this.deps.now())].filter(([id, m]) => m.is === "moving" || m.is === "returning" || (m.is === "moved" && !leftAlone(m.to, taskIn(board, id))));
    if (keep.length !== this.moves.peek().size) this.moves.value = new Map(keep);
  }

  private put(id: string, m: Move | null): void {
    const next = new Map(this.moves.peek());
    if (m) next.set(id, m); else next.delete(id);
    this.moves.value = next;
  }

  /** Set the date and be sure of it: when only the answer was lost, the board says where the task stands. */
  private async send(id: string, due: string, asked: () => void): Promise<void> {
    try { await this.store.changeOther(MOVE_TASK, { id, due }, asked); }
    catch (e) {
      const after = unsure(e) && this.deps.here() ? taskIn(await this.deps.board().catch(() => null), id) : null;
      if (after?.due !== due) throw e;
    }
  }

  private async one(run: () => Promise<void>): Promise<void> {
    if (this.busy || !this.deps.here()) return;
    this.busy = true; this.said.value = "";
    if (this.all.peek().problem) this.all.value = { is: "rest", asking: false };
    try { await run(); } finally { this.busy = false; }
  }

  move(task: DueTask): Promise<void> {
    return this.one(async () => {
      const to = nextWorkingDay(this.deps.now()), at = { task, to };
      const show = (m: Move | null) => { if (this.deps.here()) this.put(task.id, m); };
      show({ ...at, is: "moving", asking: false });
      let asking = false;
      try {
        const why = changedSince(task, taskIn(await this.deps.board(), task.id));
        if (!this.deps.here()) return;
        if (why) { show({ ...at, is: "said", note: why }); this.said.value = why; return; }
        await this.send(task.id, to, () => { asking = true; this.said.value = ASKING; show({ ...at, is: "moving", asking: true }); });
        await this.after();
        show({ ...at, is: "moved" });
        this.said.value = movedWords([task], to);
      } catch (e) { show({ ...at, is: "said", note: refusal(e, asking, false), alert: true }); }
    });
  }

  undo(id: string): Promise<void> {
    return this.one(async () => {
      const m = this.moves.peek().get(id);
      if (m?.is !== "moved") return;
      const at = { task: m.task, to: m.to }, show = (next: Move | null) => { if (this.deps.here()) this.put(id, next); };
      show({ ...at, is: "returning", asking: false });
      let asking = false;
      try {
        const why = leftAlone(m.to, taskIn(await this.deps.board(), id));
        if (!this.deps.here()) return;
        if (why) { show({ ...at, is: "said", note: why }); this.said.value = why; return; }
        await this.send(id, m.task.due, () => { asking = true; this.said.value = ASKING; show({ ...at, is: "returning", asking: true }); });
        await this.after();
        show(null);
        this.said.value = "Moved back.";
      } catch (e) { show({ ...at, is: "moved", problem: refusal(e, asking, true) }); }
    });
  }

  /** Every task named, one after the other. It stops at an answer the next one would get as well, and says how far it came. */
  moveAll(tasks: readonly DueTask[]): Promise<void> {
    const to = nextWorkingDay(this.deps.now());
    return this.many(tasks.slice(0, ALL_MOST).map((task) => ({ task, to })), false);
  }
  undoAll(ids: readonly string[]): Promise<void> {
    const list = ids.flatMap((id) => { const m = this.moves.peek().get(id); return m?.is === "moved" ? [{ task: m.task, to: m.to }] : []; });
    return this.many(list, true);
  }
  private many(list: { task: DueTask; to: string }[], back: boolean): Promise<void> {
    return this.one(async () => {
      if (!list.length) return;
      const here = this.deps.here, working = back ? "returning" : "moving";
      this.moves.value = new Map([...this.moves.peek(), ...list.map((x): [string, Move] => [x.task.id, { ...x, all: true, is: working, asking: false }])]);
      this.all.value = { is: working, asking: false };
      const went = new Set<string>();
      let skipped = 0, problem = "", asking = false;
      try {
        const board = await this.deps.board();
        for (const { task, to } of list) {
          if (!here()) return;
          const now = taskIn(board, task.id);
          if (back ? leftAlone(to, now) : changedSince(task, now)) { skipped++; continue; }
          try {
            await this.send(task.id, back ? task.due : to, () => { asking = true; this.said.value = ASKING; if (here()) this.all.value = { is: working, asking: true }; });
            went.add(task.id);
          } catch (e) { problem = refusal(e, asking, back); if (stopsAll(e)) break; }
          if (asking && here()) { asking = false; this.all.value = { is: working, asking: false }; }
        }
        await this.after();
      } catch (e) { problem = refusal(e, false, back); }
      if (!here()) return;
      const next = new Map(this.moves.peek());
      for (const x of list) {
        if (went.has(x.task.id) !== back) next.set(x.task.id, { ...x, all: true, is: "moved" }); else next.delete(x.task.id);
      }
      this.moves.value = next;
      const left = list.length - went.size;
      const words = !left ? "" : problem ? `${went.size ? `${went.size} of ${list.length} ${back ? "moved back" : "moved"}. ${problem.replace(/^Not moved(?: back)?\. /, "")}` : problem}`
        : `${left === 1 ? "One" : left} had changed on Board, so ${left === 1 ? "it was" : "they were"} left as ${left === 1 ? "it is" : "they are"}.`;
      this.all.value = { is: "rest", asking: false, ...(words ? { problem: words } : {}) };
      // What did not go is an alert of its own in the card.
      this.said.value = words ? "" : back ? "Moved back." : movedWords(list.map((x) => x.task), list[0]?.to ?? "");
      if (skipped && back) this.settle(await this.deps.board().catch(() => null));
    });
  }

  /** What Board says after a change. When it cannot be read the change still stands, so nothing is made of it. */
  private async after(): Promise<void> { if (this.deps.here()) await this.deps.board().catch(() => undefined); }
}
