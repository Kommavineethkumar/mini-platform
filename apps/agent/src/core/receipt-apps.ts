// What `agent.receipt.review.v1` reads: the three apps as they are now, and whether the receipt was saved before. Each app is
// asked for no more than the receipt needs. One that is not installed, or does not answer, is left out of the review.
import { readSaved, reviewReceipt, reviewText, type AppsNow, type ReceiptReview, type SavedReceipt } from "./receipt";
import type { KvStore } from "./types";

export type Read = <T>(action: string, input: unknown) => Promise<T>;
/** The most entries Spending gives for a month, and it never keeps more. */
const MONTH_ENTRIES = 2500;

async function appsNow(read: Read, shape: { date: string; things: string[]; bill: boolean }): Promise<AppsNow> {
  const spending = async (): Promise<AppsNow["spending"]> => {
    // A shop's own day and the day it was written down can fall on each side of a month's end.
    const months = [...new Set([-1, 0, 1].map((n) => new Date(Date.parse(`${shape.date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 7)))];
    const [setup, ...lists] = await Promise.all([
      read<{ currency: { code: string }; categories: { name: string; hidden: boolean }[] }>("spending.setup.v1", {}),
      ...months.map((month) => read<{ entries: NonNullable<AppsNow["spending"]>["entries"] }>("spending.month.v1", { month, limit: MONTH_ENTRIES })),
    ]);
    return { currency: setup.currency.code, categories: setup.categories.filter((c) => !c.hidden).map((c) => c.name), entries: lists.flatMap((l) => l.entries) };
  };
  const belongings = async (): Promise<AppsNow["belongings"]> => {
    const all = await read<{ currency: string; things: NonNullable<AppsNow["belongings"]>["things"] }>("belongings.search.v1", { limit: 200 });
    return { currency: all.currency, things: all.things };
  };
  const bills = async (): Promise<AppsNow["bills"]> => {
    const all = await read<{ currency?: { code?: string } | string; bills: { name: string; group: string }[] }>("bills.list.v1", {});
    return { currency: (typeof all.currency === "string" ? all.currency : all.currency?.code) ?? "", bills: all.bills.map((b) => ({ name: b.name, over: b.group === "over" })) };
  };
  const quiet = <T>(go: () => Promise<T>): Promise<T | undefined> => go().catch(() => undefined);
  const [s, t, b] = await Promise.all([quiet(spending), shape.things.length ? quiet(belongings) : undefined, shape.bill ? quiet(bills) : undefined]);
  return { ...(s ? { spending: s } : {}), ...(t ? { belongings: t } : {}), ...(b ? { bills: b } : {}) };
}

export async function receiptReview(input: unknown, d: { read: Read; kv: Pick<KvStore, "get">; today: string; newId: () => string }): Promise<{ review: ReceiptReview; message: string }> {
  const saved = async (key: string): Promise<SavedReceipt[]> => readSaved(await d.kv.get(key).catch(() => undefined));
  const review = await reviewReceipt(input, { today: d.today, id: d.newId(), apps: (shape) => appsNow(d.read, shape), saved });
  return { review, message: reviewText(review) };
}
