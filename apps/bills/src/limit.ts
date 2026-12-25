// What the team may pay for its subscriptions in a year. One entry of the room, `l:year`, that whoever looks after the workspace sets and
// everyone sees. It stops nothing: it says how much is left, and what one that somebody asks for would do to that. Pure.
import { perYear } from "./core";
import { capital } from "./outlook";
import { type Entry, type Me, type Person, type Row, type Wish, yearly } from "./teamSubs";

export const LIMIT_KEY = "l:year";
/** In the smallest parts of its currency. Nothing is converted, so only what is paid in that currency counts. */
export interface Limit { kind: "limit"; amount: number; currency: string; by: Person; on: string }
export interface LimitRow { seq: number; limit: Limit }
type Say = (amount: number, currency: string, about?: boolean) => string;

export const limitOf = (entries: readonly Entry[]): LimitRow | undefined => entries.flatMap((e) => (e.id === LIMIT_KEY && e.value.kind === "limit" ? [{ seq: e.seq, limit: e.value }] : []))[0];
/** As with every decision here, the room itself keeps nobody from it. */
export const maySetLimit = (me: Me): boolean => me.manages;

/** Below 0: the team pays that much more than the limit. */
function leftOf({ amount, currency }: Limit, rows: readonly Row[], more = 0): { left: number; about: boolean } {
  const sum = yearly(rows).find((s) => s.currency === currency);
  return { left: Math.round(amount - (sum?.amount ?? 0) - more), about: !!sum?.about };
}
export const isOver = (limit: Limit, rows: readonly Row[]): boolean => leftOf(limit, rows).left < 0;
/** "₹2,140 left of the ₹12,000 for a year". Without its full stop. */
export function limitText(limit: Limit, rows: readonly Row[], say: Say): string {
  const { left, about } = leftOf(limit, rows), all = `the ${say(limit.amount, limit.currency)} for a year`, others = yearly(rows).filter((s) => s.currency !== limit.currency).map((s) => s.currency);
  const words = left > 0 ? `${say(left, limit.currency, about)} left of ${all}` : left < 0 ? `${say(-left, limit.currency, about)} over ${all}` : `nothing left of ${all}`;
  return `${capital(words)}${others.length ? `, without what is paid in ${others.join(" and ")}` : ""}`;
}
/** What paying for one more would come to, as a sentence; nothing where the two can not be compared. */
export function withWish(limit: Limit, rows: readonly Row[], wish: Pick<Wish, "amount" | "currency" | "every" | "unit">, say: Say): string {
  if (wish.currency !== limit.currency) return "";
  const { left, about } = leftOf(limit, rows, perYear(wish, wish.amount)), all = `the ${say(limit.amount, limit.currency)} for a year`;
  return left < 0 ? `With it, ${say(-left, limit.currency, about)} over ${all}.` : left ? `With it, ${say(left, limit.currency, about)} left of ${all}.` : `With it, nothing left of ${all}.`;
}
