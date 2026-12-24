// Asking everyone whether they use a subscription, before it is kept or cancelled. The question is one entry beside the subscription; the
// answers are what each person says of it anyway. Pure.
import { dateText, daysBetween, localDay } from "./days";
import { type Entry, looksAfter, type Me, needsMe, type Row, rowsOf, type User } from "./teamSubs";

/** A question nobody took back is over after this long. */
const OPEN_DAYS = 30;
/** What somebody said this long before they were asked still counts: nobody is asked what they just said. */
const FRESH_DAYS = 30;
const DAY_MS = 864e5;

/** The question that is open. One about a subscription that was decided about since is not. */
export function questionOf(row: Row, today: string): Row["question"] {
  const { question: q, sub, where, renewal } = row;
  return q && where !== "over" && where !== "cancel" && sub.plan?.for !== renewal && daysBetween(q.on, today) <= OPEN_DAYS ? q : undefined;
}
/** Said since the question, or not long before it. */
export const fresh = (u: Pick<User, "seq" | "at">, q: NonNullable<Row["question"]>): boolean => u.seq > q.seq || u.at >= q.at - FRESH_DAYS * DAY_MS;
/** May ask everyone: it is still to be decided about, and nobody asked yet. */
export const mayAsk = (row: Row, me: Me, today: string): boolean => looksAfter(row.sub, me) && (row.where === "decide" || row.where === "running") && row.sub.plan?.for !== row.renewal && !questionOf(row, today);
/** Somebody else asks me, and I have not said yet. */
export function asksUse(row: Row, me: Me, today: string): boolean {
  const q = questionOf(row, today), mine = row.users.find((u) => u.id === me.id);
  return !!q && !me.looks && q.by.id !== me.id && !(mine && fresh(mine, q));
}
/** Asked of me, but for those that wait for my decision anyway: the list has each one in one place. */
export const asksFirst = (row: Row, me: Me, today: string): boolean => asksUse(row, me, today) && !needsMe(row, me);

/** For the morning reminder: how many wait for my answer. */
export const questionsFor = (entries: readonly Entry[], me: Pick<Me, "id" | "looks">, today: string): number =>
  rowsOf(entries, today).filter((r) => asksUse(r, { ...me, name: "", manages: false }, today)).length;

/** "You asked everyone today. 2 have answered." */
export function askedText(row: Row, me: Pick<Me, "id">, today: string): string {
  const q = questionOf(row, today);
  if (!q) return "";
  const n = row.users.filter((u) => u.id !== q.by.id && fresh(u, q)).length;
  return `${q.by.id === me.id ? "You" : q.by.name} asked everyone ${q.on === today ? "today" : dateText(q.on, today)}. ${n === 0 ? "Nobody has answered yet." : n === 1 ? "1 has answered." : `${n} have answered.`}`;
}
/** ", said on 3 March" for an answer from before the question; empty for one that counts. */
export function agoText(u: User, row: Row, today: string): string {
  const q = questionOf(row, today);
  return q && !fresh(u, q) ? `, said ${dateText(localDay(u.at), today)}` : "";
}
