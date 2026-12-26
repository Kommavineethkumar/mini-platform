// Repeating invoices in storage: one key for each (`repeat:<id>`), read and written inside the same step as the invoices
// (`Draft.beside` in store.ts). A date is noted on it in the very write that makes the draft of that date, so a date cannot become
// two drafts, whichever window or Agent asks and wherever a run was broken off.
import type { WorkerCtx } from "@mini/sdk/worker";
import { numberKey } from "./numbers";
import { type Draft, over, type Pair, refuse, type Undoable, under } from "./store";
import { readRepeat, type Repeat } from "./repeat";

const REPEAT = "repeat:";
export const REPEATS_MAX = 200;

const readAll = (pairs: readonly Pair[]): { list: Repeat[]; unread: number } => {
  const list = pairs.flatMap((p) => { const r = readRepeat(p.value); return r && REPEAT + r.id === p.key ? [r] : []; });
  return { list, unread: pairs.length - list.length };
};
/** All that can be read, and how many cannot. Those are left as they are, and make nothing. */
export const readRepeats = async (ctx: WorkerCtx): Promise<{ list: Repeat[]; unread: number }> => readAll(await under(ctx, REPEAT));

/** The repeating invoices of one change. */
export class Repeats {
  private readonly now = new Map<string, Repeat>();
  private readonly changed = new Set<string>();
  private constructor(private readonly d: Draft, private readonly stored: Map<string, unknown>, private readonly was: Map<string, Repeat>) { for (const r of was.values()) this.now.set(r.id, r); }

  static async of(d: Draft): Promise<Repeats> {
    const pairs = await d.under(REPEAT);
    return new Repeats(d, new Map(pairs.map((p) => [p.key, p.value])), new Map(readAll(pairs).list.map((r) => [r.id, r])));
  }

  get all(): Repeat[] { return [...this.now.values()]; }
  get(id: string): Repeat | undefined { return this.now.get(id); }

  put(r: Repeat, rev = this.d.rev): Repeat {
    const was = this.was.get(r.id), key = REPEAT + r.id, kept = { ...r, rev };
    if (!this.now.has(r.id) && this.stored.size >= REPEATS_MAX) throw refuse(`There can be up to ${REPEATS_MAX} repeating invoices. Delete one that ended first.`, "conflict");
    this.now.set(r.id, kept);
    this.changed.add(r.id);
    this.d.beside.entries[key] = was ? over(this.stored.get(key), was, kept) : kept;
    return kept;
  }
  drop(r: Repeat): void { this.now.delete(r.id); this.changed.add(r.id); delete this.d.beside.entries[REPEAT + r.id]; this.d.beside.deleteKeys.push(REPEAT + r.id); }

  /** What `Draft.remember` keeps, so that this change can be taken back. */
  undoing(): Pick<Undoable, "repeats"> {
    return this.changed.size ? { repeats: [...this.changed].map((id) => ({ id, was: this.was.get(id) ?? null, rev: this.now.get(id)?.rev ?? null })) } : {};
  }
}

/** Puts repeating invoices back as they were before a change, unless something came after it. */
export async function undoRepeats(d: Draft, back: Undoable): Promise<void> {
  if (!back.repeats?.length) return;
  const repeats = await Repeats.of(d);
  for (const { id, was, rev } of back.repeats) {
    const now = repeats.get(id), before = readRepeat(was);
    if ((now?.rev ?? null) !== rev) throw refuse("The repeating invoice was changed since, so this can no longer be taken back.", "conflict");
    if (before) repeats.put(before, before.rev);
    else if (now) {
      repeats.drop(now);
      // Its client was kept with it, as with an invoice.
      const name = numberKey(now.template.client.name);
      if (![...d.rows().map((r) => r.client), ...repeats.all.map((r) => r.template.client.name)].some((c) => numberKey(c) === name)) d.clients = d.clients.filter((c) => numberKey(c.name) !== name || c.before);
    }
  }
}
