// Ask the team: the shared room behind the questions at the top of the Dashboard (teamRoom.ts opens and keeps it; topRoom.ts knows
// what this person hid, and what arrived while they were at the page), and this person's answers on their way into it.
// ui/Questions.tsx draws it, ui/QuestionDialog.tsx writes one.
import type { CollabUnsentWrite } from "@mini/sdk";
import { signal } from "@preact/signals";
import { uid } from "./core/doc";
import { endWords, nameOf } from "./core/notices";
import {
  QUESTIONS_HIDDEN_KEY, QUESTIONS_LAST_KEY, QUESTIONS_ROOM, answerId, askId, newAnswer, newAsk, noRoomFor, outcomeWords, overOf, picksOf, questionsNow, questionsProblem, sameWords,
  type AskFields, type AskValue, type Question, type QuestionsValue,
} from "./core/questions";
import type { RoomEntry } from "./core/teamLinks";
import type { Store } from "./store";
import { codeOf, perStore, type Room, type Said } from "./teamRoom";
import { TopRoom } from "./topRoom";

/** Words that are not asked yet: typed and left, or never taken by the Portal. */
export type AskDraft = Omit<AskFields, "until">;

const GONE = "This question is no longer up, so it was not changed.";
const ANSWERED = "Somebody has answered by now, so the question and its answers stay as they are. You can still change when it closes.";

export class Questions extends TopRoom<QuestionsValue, Question> {
  readonly draft = signal<AskDraft | null>(null);
  /** What this person pressed, by question, until the Portal has it: shown at once, and the last press is the one that is kept. */
  readonly wanted = signal<Readonly<Record<string, readonly number[]>>>({});
  /** Why an answer was not taken. It stays with the question until the person answers again. */
  readonly refused = signal<Readonly<Record<string, string>>>({});
  private sending = new Set<string>();

  constructor(store: Store, now?: () => number) {
    super(store, {
      name: QUESTIONS_ROOM, lastKey: QUESTIONS_LAST_KEY, validate: questionsProblem,
      words: {
        forbidden: "You can no longer do this here, so nothing was changed.",
        shut: "The team's questions could not be opened, so nothing was changed. Try again.",
        personal: "Questions like these are for a team workspace.",
        moved: "The workspace changed, so this may not have been saved there.",
      },
    }, QUESTIONS_HIDDEN_KEY, now);
  }

  protected override forget(): void { super.forget(); this.draft.value = null; this.wanted.value = {}; this.refused.value = {}; }
  protected listed(entries: readonly RoomEntry[], now: number): Question[] { return questionsNow(entries, now); }
  /** A question that closed is news again: its outcome. */
  protected wording(q: Question): string { return q.closed ? `${q.rev}-closed` : String(q.rev); }
  protected foldIn(q: Question, wording: string): string { return `${q.key}.${wording}.${q.by}`; }
  protected gone(q: Question): number { return q.goneAt; }
  /** Whoever answered and hid the question to have it out of the way still reads how it ended; whoever only hid it does not. */
  folded(q: Question): boolean {
    const hid = this.hidden.value ?? {};
    return this.foldIn(q, this.wording(q)) in hid || (q.closed && this.foldIn(q, String(q.rev)) in hid && !picksOf(q, this.me()).length);
  }
  /** The end of one's own question is news too, unless one closed it oneself. */
  protected override isNews(q: Question, was: string | undefined): boolean {
    return super.isNews(q, was) || (q.by === this.me() && q.closed && !q.early && was !== undefined && was !== this.wording(q));
  }
  protected newsWords(news: readonly Question[], was: ReadonlyMap<string, string>): string {
    const one = news[0] as Question;
    if (news.length > 1) return news.every((q) => q.closed) ? `${news.length} questions have closed.` : `${news.length} questions at the top of the Dashboard are new or have changed.`;
    return one.closed ? `“${one.ask}” has closed: ${outcomeWords(one)}.` : `${nameOf(one)} ${was.has(one.id) ? "changed a question" : "asks"}: ${one.ask}`;
  }

  // ---------------------------------------------------------------- answering
  /** What this person chose, as they see it now. */
  picks(q: Question): readonly number[] { return this.wanted.value[q.id] ?? picksOf(q, this.me()); }
  /** A press on an answer. One of several is taken or left out; one of one takes the place of the other. */
  press(q: Question, i: number): Promise<void> {
    const has = this.picks(q);
    if (!q.many) return has.length === 1 && has[0] === i ? Promise.resolve() : this.choose(q, [i]);
    return this.choose(q, has.includes(i) ? has.filter((x) => x !== i) : [...has, i]);
  }
  /** No answer after all. */
  takeBack(q: Question): Promise<void> { return this.choose(q, []); }

  private async choose(q: Question, picks: readonly number[]): Promise<void> {
    const { [q.id]: _, ...others } = this.refused.peek(), key = this.scope.peek()?.key;
    this.refused.value = others;
    this.wanted.value = { ...this.wanted.peek(), [q.id]: picks };
    if (this.sending.has(q.id)) return; // the one under way goes on with what is wanted now
    this.sending.add(q.id);
    let why: Said = null;
    try {
      for (;;) {
        const want = this.wanted.peek()[q.id];
        if (!want) break; // another workspace by now
        why = await this.send(q, want);
        if (why || this.wanted.peek()[q.id] === want) break;
      }
    } finally { this.sending.delete(q.id); }
    if (key !== this.scope.peek()?.key) return;
    const { [q.id]: _done, ...rest } = this.wanted.peek();
    this.wanted.value = rest;
    if (!why) return;
    // Said on the question, or in a line of its own when that has just gone.
    if (questionsNow(this.rows.peek() ?? [], this.now()).some((x) => x.id === q.id)) this.refused.value = { ...this.refused.peek(), [q.id]: why };
    else this.store.say(why, "warn");
  }
  private send(q: Question, picks: readonly number[]): Promise<Said> {
    return this.change(async (r, self) => {
      const now = questionsNow(r.entries(), this.now()).find((x) => x.id === q.id), id = answerId(q.key, self.id);
      if (!now) return "This question was just taken down.";
      if (now.closed) return picksOf(now, self.id).length ? "This question has just closed, so your answer stays as it was." : "This question has just closed, so your answer was not counted.";
      if (now.rev !== q.rev) return "The question was just changed. Read it again, then answer.";
      if (picks.length) { await r.update(id, newAnswer(q, picks, self.name)); return; }
      if (r.get(id)) await r.remove(id);
      this.store.announce.value = "Your answer is taken back.";
    });
  }
  /** Why the answer this person gave does not count, or null. */
  lost(q: Question): string | null {
    if (this.wanted.value[q.id]) return null;
    const me = this.me(), was = q.lost.find((x) => x.by === me);
    if (!was || (was.why === "changed" && q.closed)) return null;
    return was.why === "late" ? "Your answer came after this closed, so it does not count." : "The question was changed as you answered, so your answer does not count. Choose again.";
  }

  // ---------------------------------------------------------------- one's own questions
  /** Added to what is said of a change that waits on this device. */
  private later(waits: boolean | undefined): string { return waits ? " It is sent when Mini is back online." : ""; }
  noRoom(): string | null { const rows = this.rows.value ?? []; return noRoomFor(questionsNow(rows, this.now()), this.me(), rows.length); }
  /** The question as it is now, by its id. */
  find(id: string): Question | undefined { return questionsNow(this.rows.value ?? [], this.now()).find((q) => q.id === id); }

  ask(v: AskFields): Promise<Said> {
    return this.change(async (r, self) => {
      const all = r.entries(), full = noRoomFor(questionsNow(all, this.now()), self.id, all.length);
      if (full) return full;
      const e = await r.update(askId(uid("q"), self.id), newAsk({ ...v, rev: 1 }, self.name), { ifSeq: 0 });
      this.draft.value = null;
      this.store.say(e.pending ? "Your question goes up when Mini is back online." : `Your question is up. Everyone in ${this.place()} sees it until ${endWords(v.until, this.now())}.`);
    });
  }

  /** `q`: the question as this person opened it. Its words change only while nobody has answered; when it closes can change until then. */
  edit(q: Question, v: AskFields): Promise<Said> {
    return this.change(async (r, self) => {
      const e = r.get(q.id), now = questionsNow(r.entries(), this.now()).find((x) => x.id === q.id);
      if (!e || !now || q.by !== self.id) return GONE;
      if (now.closed) return "This question has closed, so it was not changed.";
      const same = sameWords(q, v);
      if (!same && now.people) return ANSWERED;
      if (same && v.until === q.until) return;
      const next = newAsk({ ...v, rev: same ? now.rev : Math.max(now.rev, q.rev) + 1 }, self.name);
      let kept: { pending?: boolean };
      try { kept = await r.update(q.id, next, e.pending ? undefined : { ifSeq: q.seq }); }
      catch (x) { if (codeOf(x) === "collab_conflict") return r.get(q.id) ? "You changed this question in another window. Save again to use this one." : GONE; throw x; }
      this.store.say(`${same ? `Your question is now open until ${endWords(v.until, this.now())}.` : "Your question is changed."}${this.later(kept.pending)}`);
    });
  }

  closeNow(q: Question): Promise<Said> {
    return this.change(async (r, self) => {
      const e = r.get(q.id), now = questionsNow(r.entries(), this.now()).find((x) => x.id === q.id);
      if (!e || !now || now.closed || q.by !== self.id) return;
      const value = structuredClone(e.value) as AskValue;
      const kept = await r.update(q.id, { ...value, closed: true }, e.pending ? undefined : { ifSeq: e.seq });
      this.offerUndo(`Your question is closed for everyone. ${outcomeWords(now)}.${this.later(kept.pending)}`, async (back) => {
        const cur = back.get(q.id);
        if (!cur) return GONE;
        if (value.until <= this.now()) return "Its time is over by now, so it stays closed.";
        await back.update(q.id, value, cur.pending ? undefined : { ifSeq: cur.seq });
      }, "Your question is open again.", "The workspace changed, so the question stays closed.");
    });
  }

  takeDown(q: Question): Promise<Said> {
    return this.change(async (r, self) => {
      const e = r.get(q.id);
      if (!e || q.by !== self.id) return;
      const value = structuredClone(e.value);
      await r.remove(q.id);
      // The same words and version: the answers people gave are still theirs.
      this.offerUndo(`Your question is taken down for everyone.${this.later(r.status === "offline")}`, (now) => now.update(q.id, value, { ifSeq: 0 }).catch((x) => { if (codeOf(x) !== "collab_conflict") throw x; }),
        "Your question is up again, with its answers.", "The workspace changed, so the question was not put back.");
    });
  }

  // ---------------------------------------------------------------- upkeep
  protected override conflict(): void { /* every entry has one writer: nothing to decide between people */ }
  protected unsent(r: Room<QuestionsValue>, all: readonly CollabUnsentWrite[]): void {
    const mine = all.filter((w) => w.op === "set" && questionsProblem(w.id, w.value) === null), lost = mine.filter((w) => w.id.startsWith("ask.")).at(-1);
    if (lost) {
      const v = lost.value as AskValue;
      if (!r.get(lost.id) && !this.draft.peek()) this.draft.value = { ask: v.ask, answers: v.answers, many: v.many };
      this.store.say("Your question did not reach your team. Its words are kept for when you ask again.", "warn");
    } else if (mine.length) this.store.say("An answer of yours did not reach your team. Look at the question again.", "warn");
  }

  /** At a minute tick: a question may have closed, entries nothing needs are cleared, and a room that would not open is tried again. */
  tick(): void {
    this.tryAgain();
    if (this.room?.status === "live") this.arrivals();
    const me = this.me();
    if (this.room && me && !this.busy) this.sweep(overOf(this.room.entries(), me, this.now()));
  }
}

/** The Dashboard's one Questions. Nothing opens until something holds it. */
export const questions = perStore((store) => new Questions(store));
