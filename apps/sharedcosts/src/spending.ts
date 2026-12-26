// My shares in Spending, Mini's app for what one spends: one by one when the person asks, or all of a group's from the day its
// switch was turned on. A cost remembers what was written for it (`Cost.spent`), and its id is the key Spending knows the entry
// by, so a share is not written twice even when Mini stopped between the two. An entry the person changed there is left alone.
// In a group a team shares all of this stays with the person (store.ts, `mine:<id>`): the others neither see it nor change it.
import type { WorkerCtx } from "@mini/sdk/worker";
import { currencyOf } from "@mini/types/currencies";
import { type Cost, effectsOf, type Entry, type Group, isPayment } from "./group";
import { toDecimal } from "./money";
import { change, type Draft, forget, open, refuse } from "./store";

/** The most written in one go; the rest follows in the next. */
const AT_ONCE = 40;

/** What stands in Spending for a cost: my part of it, in the group's currency. Null when I have none. */
export function shareOf(e: Entry, group: Pick<Group, "people" | "currency">): NonNullable<Cost["spent"]> | null {
  const me = group.people.find((p) => p.me)?.id, amount = isPayment(e) ? 0 : effectsOf(e, group.currency).find((x) => x.person === me)?.part ?? 0;
  return amount > 0 && !isPayment(e) ? { amount, date: e.date, what: e.what } : null;
}

type Result = "changed" | "removed" | "kept" | "gone";
const NOT_THERE = "Spending is not installed here, or it is turned off.";
const isGone = (e: unknown): boolean => (e as { code?: string } | null)?.code === "not_found";
/** Why Spending said no, in words. An older one without these actions counts as not there. */
const whyNot = (e: unknown): string => (isGone(e) ? NOT_THERE : (e as { message?: string } | null)?.message || "Spending did not answer.");

export interface SpendingState { /** It is there and keeps the group's currency. */ ready: boolean; /** Why not, when it is not. */ why?: string; /** It is there, but in another currency. */ differs?: true; /** The group's costs whose share is there. */ ids: string[] }
export async function stateOf(ctx: WorkerCtx, group: Pick<Group, "id" | "currency">): Promise<SpendingState> {
  try {
    const r = await ctx.invoke<{ currency: string; entries: { key: string }[] }>("spending.linked.v1", { prefix: `${group.id}.` });
    if (r.currency !== group.currency) return { ready: false, why: `Spending is in ${currencyOf(r.currency).name} and this group is in ${currencyOf(group.currency).name}, so nothing can be written there.`, differs: true, ids: [] };
    return { ready: true, ids: r.entries.map((e) => e.key) };
  } catch (e) {
    return { ready: false, why: whyNot(e), ids: [] };
  }
}

/** Asked before anything new is written. A Spending from before 0.2.0 has no such action: it would take the entry but not its key, so it could be written twice and never be taken out again. */
const takesKeys = (ctx: WorkerCtx) => ctx.invoke("spending.linked.v1", {});
const updateThere = async (ctx: WorkerCtx, key: string, to: Record<string, unknown>): Promise<Result> => (await ctx.invoke<{ result: Result }>("spending.linked.update.v1", { key, ...to })).result;
async function addThere(ctx: WorkerCtx, id: string, s: NonNullable<Cost["spent"]>, g: Group): Promise<boolean> {
  const now = { amount: toDecimal(s.amount, g.currency), currency: g.currency, what: s.what, date: s.date };
  const { already, entry } = await ctx.invoke<{ already?: boolean; entry: { amount: number; what: string; date: string } }>("spending.add.v1", { key: id, ...now, note: `My share, ${g.name}` });
  // One from before the cost was changed, when Mini stopped in between: it becomes what the share is now.
  if (already && (entry.amount !== now.amount || entry.what !== now.what || entry.date !== now.date)) await updateThere(ctx, id, now);
  return !already;
}

/** Keeps what was written for each cost, or null when it is not there any more. */
async function remember(ctx: WorkerCtx, group: string, marks: ReadonlyMap<string, Cost["spent"] | null>): Promise<void> {
  if (!marks.size) return;
  await change(ctx, group, (d) => {
    for (const e of d.entries) {
      const mark = marks.get(e.id);
      if (mark === undefined || isPayment(e)) continue;
      const { spent: _was, ...rest } = e;
      d.take(e);
      d.put(mark ? { ...rest, spent: mark } : rest);
    }
    return () => {};
  }, { quiet: true });
}

const same = (a: NonNullable<Cost["spent"]>, b: NonNullable<Cost["spent"]>): boolean => a.amount === b.amount && a.date === b.date && a.what === b.what;
const waits = (e: Entry, g: Group): boolean => {
  // In a shared group nothing is taken out while the person has not said, or is just saying again, who they are.
  if (isPayment(e) || (g.team && !g.people.some((p) => p.me))) return false;
  const now = shareOf(e, g);
  return e.spent ? !now || !same(e.spent, now) : !!now && g.spend !== undefined && e.date >= g.spend;
};

/** What became of a share in Spending, in words. */
export const WORDS = {
  added: "Your share is in Spending too.", changed: "Your share in Spending is changed too.", removed: "Your share is taken out of Spending too.",
  stays: "Your share in Spending stays as it is, because you changed it there.", left: "Your share stays in Spending, because you changed it there.",
} as const;

/**
 * Brings Spending in line with the group: one cost after it changed, or all of them. Shares that are to be written are, ones that
 * changed follow, and one I have no part in any more is taken out, also when a teammate deleted its cost. While Spending is away
 * or in another currency new shares wait.
 */
export async function follow(ctx: WorkerCtx, group: string, only?: string): Promise<{ said?: string; /** For one cost: whether its share counts as written now. */ there: boolean; added: number; more: boolean }> {
  const d: Draft = await open(ctx, group), g = d.group, due = d.entries.filter((e): e is Cost => (only === undefined || e.id === only) && waits(e, g)).reverse();
  const marks = new Map<string, Cost["spent"] | null>();
  const over = only === undefined ? d.orphans.slice(0, AT_ONCE) : [], out = new Set<string>();
  let said: string | undefined, added = 0;
  try {
    for (const id of over) { await updateThere(ctx, id, { remove: true }); out.add(id); }
    if (due.some((e) => !e.spent)) await takesKeys(ctx);
    for (const e of due.slice(0, AT_ONCE)) {
      const now = shareOf(e, g);
      if (!e.spent && now) { if (await addThere(ctx, e.id, now, g)) added++; marks.set(e.id, now); said = WORDS.added; continue; }
      const r = await updateThere(ctx, e.id, now ? { amount: toDecimal(now.amount, g.currency), currency: g.currency, date: now.date, what: now.what } : { remove: true });
      marks.set(e.id, now);
      said = r === "changed" ? WORDS.changed : r === "removed" ? WORDS.removed : r === "kept" ? (now ? WORDS.stays : WORDS.left) : undefined;
    }
  } catch (e) {
    // A new share waits without a word: the switch in the group says what is in the way. One that is there already is spoken of.
    if (only !== undefined && due[0]?.spent) said = `Your share in Spending stays as it is. ${whyNot(e)}`;
    else if (only === undefined && !isGone(e)) throw refuse(whyNot(e), "conflict");
  } finally {
    await remember(ctx, group, marks);
    if (out.size) await forget(ctx, group, out);
  }
  return { ...(said ? { said } : {}), there: marks.has(only ?? "") ? !!marks.get(only ?? "") : d.entries.some((e) => e.id === only && !isPayment(e) && e.spent), added, more: marks.size + out.size > 0 && Math.max(due.length, d.orphans.length) > AT_ONCE };
}

/** After a cost was deleted: its share goes too. The cost keeps the mark in the bin. `removed`: the share was there, so bringing the cost back brings it back. */
export async function takeAway(ctx: WorkerCtx, id: string): Promise<{ removed: boolean; said?: string }> {
  try {
    const r = await updateThere(ctx, id, { remove: true });
    return { removed: r === "removed", ...(r === "removed" ? { said: WORDS.removed } : r === "kept" ? { said: WORDS.left } : {}) };
  } catch (e) {
    return { removed: false, said: `Your share stays in Spending. ${whyNot(e)}` };
  }
}

/** Writes the share of one cost, whatever the switch says. False: it was there. */
export async function putThere(ctx: WorkerCtx, e: Cost, g: Group): Promise<boolean> {
  const now = shareOf(e, g);
  if (!now) throw refuse(`You have no share in “${e.what}”.`, "conflict");
  let fresh: boolean;
  try { await takesKeys(ctx); fresh = await addThere(ctx, e.id, now, g); } catch (err) { throw refuse(whyNot(err), "conflict"); }
  await remember(ctx, g.id, new Map([[e.id, now]]));
  return fresh;
}

/** Takes the share of one cost out again. False: the person changed it there, so it stays. */
export async function takeOut(ctx: WorkerCtx, e: Cost, g: Group): Promise<boolean> {
  let r: Result;
  try { r = await updateThere(ctx, e.id, { remove: true }); } catch (err) { throw refuse(whyNot(err), "conflict"); }
  if (r === "kept") return false;
  // With the switch on it would be written again at once, so it stays marked: the person took it out.
  if (g.spend === undefined || e.date < g.spend) await remember(ctx, g.id, new Map([[e.id, null]]));
  return true;
}
