// What a change to a shared group is called in the team's "What changed" list, after the person's name. Everyone in the workspace reads it,
// so it says what was done: no amounts, no names, nothing of what a cost was for. It is made from what went to the team, so nothing a
// person keeps to themselves is told.
import { budgetOf, sameBudget } from "./budget";
import { isPayment } from "./group";
import type { Change, Whole } from "./team";

const some = (n: number, one: string, more: string): string => (n === 1 ? one : more.replace("#", String(n)));

export function didWords(before: Whole, after: Whole, changes: readonly Change[], undo?: boolean): string | null {
  const entries = changes.filter((c) => c.id.startsWith("e.")), first = entries[0], n = entries.length;
  if (!changes.length) return null;
  if (undo) return "took a change back";
  if (first) {
    const at = (w: Whole) => w.entries.find((e) => `e.${e.id}` === first.id), was = at(before), now = at(after), e = now ?? was;
    if (!e) return null;
    if (was && now && !isPayment(was) && !isPayment(now) && JSON.stringify(was.question) !== JSON.stringify(now.question) && JSON.stringify({ ...was, question: 0 }) === JSON.stringify({ ...now, question: 0 })) return !now.question ? "took a question back" : now.question.kept ? "answered a question about a cost" : "asked about a cost";
    if (!isPayment(e)) return !was ? some(n, "added a cost", "added # costs") : now ? "changed a cost" : some(n, "deleted a cost", "deleted # costs");
    if (!was) return some(n, "wrote down a payment", "wrote down # payments");
    if (!now) return some(n, "deleted a payment", "deleted # payments");
    const had = isPayment(was) && !!was.got, has = isPayment(now) && !!now.got;
    return has && !had ? "confirmed a payment" : "changed a payment";
  }
  if (changes.some((c) => c.id.startsWith("p."))) return "changed who is in the group";
  const { archived, settleBy } = after.group, had = budgetOf(before.group);
  if (before.group.settleBy !== settleBy) return settleBy ? "set a day to settle up by" : "took away the day to settle up by";
  if (!sameBudget(before.group, after.group)) return !budgetOf(after.group) ? "took away the budget" : had ? "changed the budget" : "set a budget";
  return !!before.group.archived === !!archived ? "changed the group’s details" : archived ? "archived the group" : "brought the group back into use";
}
