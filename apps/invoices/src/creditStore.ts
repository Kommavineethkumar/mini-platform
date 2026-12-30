// Where credit notes are kept: `creditbook` (their own next number) and one key for each (`credit:<id>`). What everything else needs of one
// (its number, its day and what it took back) stands on its invoice, and so in the row of that invoice, so there is no second list that
// could say something else. All of it is written through the same `Draft`, in the same step and under the same check of `book`.
import type { WorkerCtx } from "@mini/sdk/worker";
import { type CreditNote, readCredit } from "./credit";
import { isObj, listOf, type Row } from "./invoice";
import { canCount, freeFrom, nextAfter, numberKey, upcoming } from "./numbers";
import { type Draft, getMany, over, refuse, whole } from "./store";

const BOOK = "creditbook", CREDIT = "credit:";
const FIRST = "CN-001";

export interface CreditBook {
  v: 1;
  /** What the next credit note gets. They count by themselves. */
  next: string;
  /** Numbers of deleted ones that had gone out: they are never given again. */
  gone: string[];
}
const readBook = (v: unknown): CreditBook => {
  const b = isObj(v) ? v : {};
  return { v: 1, next: typeof b.next === "string" && canCount(b.next) ? b.next : FIRST, gone: Array.isArray(b.gone) ? b.gone.filter((g): g is string => typeof g === "string") : [] };
};
const wholeBook = (v: unknown): unknown => whole(v, "How your credit notes are numbered", (b) => b.next === undefined || typeof b.next === "string");
export const readCreditBook = async (ctx: WorkerCtx): Promise<CreditBook> => readBook(wholeBook((await getMany(ctx, [BOOK]))[BOOK]));

/** A credit note as it is listed, from the row of its invoice. */
export interface CreditRow { id: string; number: string; date: string; total: number; invoice: Row }
export const creditRows = (rows: readonly Row[]): CreditRow[] => rows.flatMap((r) => (r.credited ?? []).map((c) => ({ id: c.id, number: c.number, date: c.date, total: c.total, invoice: r })));

const unreadable = (number: string): Error => refuse(`Credit note ${number} could not be read. Nothing was changed, and what was kept is still there. An update of Invoices, or a backup, may bring it back.`, "conflict");
/** The credit notes with these ids, in this order. One that cannot be read is said so: what is left of its invoice cannot be known without it. */
export async function creditNotes(ctx: WorkerCtx, of: readonly { id: string; number: string }[]): Promise<CreditNote[]> {
  if (!of.length) return [];
  const kept = await getMany(ctx, of.map((c) => CREDIT + c.id));
  return of.map((c) => { const note = readCredit(kept[CREDIT + c.id]); if (!note) throw unreadable(c.number); return note; });
}

interface Back { list: { id: string; was: CreditNote | null; rev: number | null }[]; next: { was: string; now: string } }
export function creditsBack(v: unknown): Back | null {
  if (!isObj(v) || !isObj(v.next)) return null;
  return { list: listOf(v.list).map((c) => ({ id: String(c.id), was: readCredit(c.was), rev: typeof c.rev === "number" ? c.rev : null })), next: { was: String(v.next.was), now: String(v.next.now) } };
}

/** The credit notes a change works on. `write` puts what changed into the step of the draft it was opened with. */
export class Credits {
  book: CreditBook;
  private readonly bookWas: CreditBook;
  private readonly kept = new Map<string, unknown>();
  private readonly was = new Map<string, CreditNote | null>();
  private readonly now = new Map<string, CreditNote | null>();

  private constructor(private readonly ctx: WorkerCtx, private readonly draft: Draft, private readonly before: unknown) {
    this.book = readBook(wholeBook(before));
    this.bookWas = JSON.parse(JSON.stringify(this.book)) as CreditBook;
  }
  /** Read after the draft's own `book`, whose check then covers these keys too: every change of either raises its rev. */
  static async open(ctx: WorkerCtx, draft: Draft): Promise<Credits> { return new Credits(ctx, draft, (await getMany(ctx, [BOOK]))[BOOK]); }

  async get(id: string): Promise<CreditNote | null> {
    const now = this.now.get(id);
    if (now !== undefined) return now;
    if (this.was.has(id)) return this.was.get(id) ?? null;
    const stored = (await getMany(this.ctx, [CREDIT + id]))[CREDIT + id], note = readCredit(stored);
    this.kept.set(id, stored);
    this.was.set(id, note);
    return note;
  }
  put(note: CreditNote, rev = this.draft.rev): CreditNote {
    const kept = { ...note, rev };
    if (!this.was.has(note.id)) this.was.set(note.id, null);
    this.now.set(note.id, kept);
    return kept;
  }
  /** A mark that is no change of it: its rev stays. */
  note(note: CreditNote): void { this.now.set(note.id, note); }

  /** Numbers that may not be given: those of the others, and of deleted ones that went out. The invoices of this change count as they are now. */
  used(except?: string): Set<string> { return new Set([...creditRows(this.draft.rows()).filter((c) => c.id !== except).map((c) => numberKey(c.number)), ...this.book.gone]); }
  /** What the next one gets today. */
  upcoming(): string { return upcoming(this.book.next, this.draft.today, this.draft.book.currency, this.used()); }
  /** The number of a new one is in use: the next goes on from it. Called once it stands on its invoice. */
  count(note: CreditNote): void { this.book.next = nextAfter(note.number, this.book.next, creditRows(this.draft.rows()).every((c) => c.id === note.id)); this.settleNext(); }
  settleNext(): void { this.book.next = freeFrom(this.book.next, this.used()); }

  /** Takes one away, once it is off its invoice, and says what becomes of its number, by the same rule as for an invoice. */
  remove(note: CreditNote): string {
    this.now.set(note.id, null);
    if (note.out) this.book.gone = [...this.book.gone, numberKey(note.number)];
    else if (nextAfter(note.number, note.number, false) === this.book.next) this.book.next = note.number;
    this.settleNext();
    return note.out ? `Its number stays used. The next credit note is ${this.upcoming()}.` : `The next credit note gets ${this.upcoming()}.`;
  }

  /** How to take this change back, for `Draft.remember`. */
  back(): Back { return { list: [...this.now].map(([id, c]) => ({ id, was: this.was.get(id) ?? null, rev: c?.rev ?? null })), next: { was: this.bookWas.next, now: this.book.next } }; }

  /** Puts the credit notes of a change back as they were, after their invoices. Says so when one could not keep its number. */
  async takeBack(back: Back): Promise<string> {
    const free = this.book.next === back.next.now;
    let renumbered = "";
    for (const { id, was, rev } of back.list) {
      const now = await this.get(id);
      if ((now?.rev ?? null) !== rev) throw refuse(`${now?.number ?? was?.number ?? "The credit note"} was changed since, so this can no longer be taken back.`, "conflict");
      if (!was) { if (now) this.remove(now); continue; }
      this.book.gone = this.book.gone.filter((g) => g !== numberKey(was.number));
      const number = this.used(id).has(numberKey(was.number)) ? freeFrom(this.upcoming(), this.used(id)) : was.number;
      this.put({ ...was, number }, number === was.number ? was.rev : undefined);
      if (number === was.number) continue;
      renumbered = `${was.number} is in use now, so it came back as ${number}.`;
      const inv = await this.draft.get(was.invoice.id);
      if (inv?.credits) this.draft.put({ ...inv, credits: inv.credits.map((c) => (c.id === id ? { ...c, number } : c)) });
    }
    if (free) this.book.next = back.next.was;
    this.settleNext();
    return renumbered;
  }

  write(): void {
    const { entries, deleteKeys } = this.draft.beside;
    if (JSON.stringify(this.book) !== JSON.stringify(this.bookWas)) entries[BOOK] = over(this.before, this.bookWas, this.book);
    for (const [id, note] of this.now) {
      if (!note) { deleteKeys.push(CREDIT + id); continue; }
      const kept = this.kept.get(id), was = readCredit(kept);
      entries[CREDIT + id] = was ? over(kept, was, note) : note;
    }
  }
}
