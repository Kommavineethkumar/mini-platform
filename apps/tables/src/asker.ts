// A question in plain words, from the field to the answer. It is read on this device first; only when that is not sure, and the
// person lets it, their model is asked to put the words into a question. A model never sees rows and never gives a figure: what
// it sends back is a question checked against the table, and code counts. No DOM; the model is behind `Door`.
import type { Question, Sheet } from "@mini/tables";
import type { Desk, SheetView } from "./desk";
import { modelAnswer, modelRequest, read, say, unadded } from "./parts";
import { type ModelWent, unsure, WORKING } from "./words";

/** The person's model, as far as Tables needs one. */
export interface Door {
  /** The person's setting. */
  on(): boolean;
  /** Whether a model is set up and may be used. */
  ready(): Promise<boolean>;
  /** One reply, as text. Rejects when `signal` ends it. */
  ask(letter: { system: string; user: string }, signal: AbortSignal): Promise<string>;
}
export interface AskerDeps { desk: Desk; door: Door; /** The person's own clock, for "last month". */ now?(): number; limitMs?: number }

/** Longer than this nobody waits for a sentence they can press together themselves. */
const LIMIT = 20_000;
/** Reading a longer table's words takes a moment, so the field shows first that it is at work. */
const QUICK_ROWS = 5000;

interface Job { v: SheetView; stop: AbortController; how: "stopped" | "slow" }

export class Asker {
  private job: Job | null = null;
  constructor(private readonly d: AskerDeps) {}

  /** The person has waited long enough: the closest reading is shown instead. */
  stop(): void { this.job?.stop.abort(); }
  /** Nothing more comes of what was asked: another question, or the answer was put away. */
  drop(): void { const { job } = this; this.job = null; job?.stop.abort(); if (job?.v.talk.busy) this.d.desk.say({ ...job.v.talk, busy: false, wait: undefined }, job.v); }

  async ask(typed: string): Promise<void> {
    const { desk } = this.d, f = desk.front, v = desk.view(f), words = typed.trim();
    if (!f || !v || !words) return;
    this.drop();
    const job: Job = { v, stop: new AbortController(), how: "stopped" };
    this.job = job;
    if (v.shown.rows > QUICK_ROWS) { desk.say({ words: typed, busy: true }, v); await new Promise((r) => setTimeout(r, 30)); if (this.job !== job) return; }
    const at = this.d.now?.() ?? Date.now(), mine = read(v.shown, words, at);
    if (mine.sure && mine.question) { this.job = null; desk.ask(mine.question, { words: typed }, f, v); return; }

    const { went, question } = await this.model(job, v.shown, words, typed, at);
    if (this.job !== job) return;
    this.job = null;
    const sent = went !== "unasked";
    // What the person has typed meanwhile stays in the field.
    const field = v.talk.words;
    // Rows counted where a sum was asked for look like an answer: what keeps the column from being added up is said beside them.
    const why = (question ?? mine.question)?.measure.of === "rows" || (!question && !mine.question) ? unadded(v.shown, words) : null, said = why ? say.unaddedWords(v.shown, why) : undefined;
    if (question) { desk.ask(question, { words: field, byModel: true, ...(said ? { note: said } : {}) }, f, v); return; }
    const note = said ?? unsure(mine.missed, went, !!mine.question, headings(v.shown, v.starters), mine.second === undefined ? undefined : v.shown.columns[mine.second]?.name);
    if (mine.question) desk.ask(mine.question, { words: field, note, sent }, f, v); else desk.putAway({ words: field, note, sent }, f, v);
  }

  private async model(job: Job, sheet: Sheet, words: string, typed: string, at: number): Promise<{ went: ModelWent; question?: Question }> {
    const { desk, door } = this.d;
    if (!door.on()) return { went: "unasked" };
    desk.say({ words: typed, busy: true }, job.v);
    let sent = false;
    const timer = setTimeout(() => { job.how = "slow"; job.stop.abort(); }, this.d.limitMs ?? LIMIT);
    const over = new Promise<never>((_, no) => { job.stop.signal.addEventListener("abort", () => no(new Error("over")), { once: true }); });
    over.catch(() => { /* heard below, or no one is waiting any more */ });
    try {
      if (!(await Promise.race([door.ready(), over])) || this.job !== job) return { went: "unasked" };
      sent = true;
      desk.say({ words: job.v.talk.words, busy: true, wait: WORKING, sent }, job.v);
      const reply = await Promise.race([door.ask(modelRequest(sheet, words, at), job.stop.signal), over]);
      // The table may have been changed meanwhile: the question has to fit it as it is now.
      const question = modelAnswer(job.v.shown, reply);
      return question ? { went: "unsure", question } : { went: "unsure" };
    } catch { return { went: job.stop.signal.aborted ? (sent || job.how === "slow" ? job.how : "unasked") : sent ? "failed" : "unasked" }; } finally { clearTimeout(timer); }
  }
}

/** Two headings to name as examples: the ones a question would most likely be about. */
function headings(sheet: Sheet, starters: readonly Question[] | null): string[] {
  const q = starters?.[0], at = q ? [q.by?.column, q.measure.of === "rows" ? undefined : q.measure.column] : [];
  return [...new Set([...at.filter((c): c is number => c !== undefined), 0, 1])].map((c) => sheet.columns[c]?.name).filter((n): n is string => !!n && n.length <= 24).slice(0, 2);
}
