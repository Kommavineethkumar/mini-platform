// What a budget was, month by month. A category (and the book, for the whole month) keeps the budget it has now in `limit`, as it always
// did. When that changes, `past` keeps what it was up to the month before, so a month that is over keeps the budget it had. `carry` is
// the month from which what is left at its end moves on into the next one. A book from before `past` was kept has one budget for every
// month, as it had then. Pure.
import { addMonths, isMonth } from "./days";

/** What holds in a month. `carry` is only there beside a limit. */
export interface Plan { limit: number | null; carry?: string }
/** What held up to and including the month `to`, from the month after the step before it. */
export interface Step extends Plan { to: string }
/** The part of a category, or of the book, that is about its budget. */
export interface Planned { limit?: number | null; carry?: string; past?: Step[] }

/** Changes that are kept: one a month at most, so ten years of them. */
const STEPS_MAX = 120;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const plan = (limit: number | null, carry: unknown): Plan => ({ limit, ...(limit !== null && isMonth(carry) ? { carry } : {}) });
const same = (a: Plan, b: Plan): boolean => a.limit === b.limit && a.carry === b.carry;

/** `past` and `carry` as they are kept, without what cannot be read. */
export function readPlanned(stored: Record<string, unknown>, limit: number | null): Pick<Planned, "carry" | "past"> {
  const past: Step[] = [];
  for (const s of Array.isArray(stored.past) ? stored.past : []) {
    if (!isObj(s) || !isMonth(s.to) || s.to <= (past[past.length - 1]?.to ?? "") || !(s.limit === null || isCount(s.limit))) continue;
    past.push({ to: s.to, ...plan(s.limit, s.carry) });
  }
  const { carry } = plan(limit, stored.carry);
  return { ...(carry ? { carry } : {}), ...(past.length ? { past } : {}) };
}

/** What held in a month. */
export function planIn(p: Planned, month: string): Plan {
  const step = p.past?.find((s) => s.to >= month);
  return step ? plan(step.limit, step.carry) : plan(p.limit ?? null, p.carry);
}

/**
 * The same with another budget from `month` on. The months before keep theirs. What is carried over counts from the month it is turned
 * on; turned off and on again in one month, it goes on as it was, so taking a change back leaves nothing behind.
 */
export function setPlan(p: Planned, limit: number | null, carries: boolean, month: string): Planned {
  const last = addMonths(month, -1), was = planIn(p, last), next = plan(limit, carries ? was.carry ?? month : undefined);
  const past = (p.past ?? []).filter((s) => s.to < last);
  if (!same(was, next)) past.push({ to: last, ...was });
  return { ...next, ...(past.length ? { past: past.slice(-STEPS_MAX) } : {}) };
}

/** The same amounts in a currency with more decimals (`times` 10 or 100), or null when one of them cannot be written in fewer. */
export function scalePlanned<P extends Planned>(p: P, times: number): P | null {
  const amounts = [p.limit, ...(p.past ?? []).map((s) => s.limit)].map((n) => (n ?? 0) * times);
  if (!amounts.every(Number.isInteger)) return null;
  const by = (n: number | null): number | null => (n === null ? null : n * times);
  return { ...p, ...(p.limit ? { limit: p.limit * times } : {}), ...(p.past ? { past: p.past.map((s) => ({ ...s, limit: by(s.limit) })) } : {}) };
}

/** What has moved into `month` from the ones before: what was left in each since carrying over was turned on, less what went over. A
 *  month without entries leaves its whole budget. */
export function carriedInto(p: Planned, month: string, spentIn: (month: string) => number): number {
  const { carry } = planIn(p, month);
  let left = 0;
  if (carry) for (let m = carry; m < month; m = addMonths(m, 1)) { const { limit } = planIn(p, m); left = limit === null ? 0 : left + limit - spentIn(m); }
  return left;
}
