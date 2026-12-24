// The days bills are paid, for Schedule to show beside the person's events (`dates.items`, developer/dates-items.md): each
// payment by the bill's name, and the last day to cancel one. Never an amount, which others in the room could read. Pure.
import type { DateItem, DatesInput } from "@mini/sdk/dates";
import { type Bill, cancelBy, isCancelled, paymentsIn, toPay } from "./core";
import { dateText, daysBetween } from "./days";
import { SOON_DAYS } from "./outlook";

/** The id of one payment: the bill page asks Schedule about it by the same one. */
export const payId = (bill: string, date: string): string => `${bill}/pay/${date}`;

export function billDates(bills: readonly Bill[], { from, to }: DatesInput, today: string): DateItem[] {
  return bills.flatMap((b): DateItem[] => {
    const open = { view: "main", params: { bill: b.id } };
    const put = (id: string, day: string, title: string, detail: string): DateItem => ({ id, title, day, detail, open });
    // As on its own row: marked from here once it is due or near, and never when the amount has to be typed.
    const pay = (date: string, item: DateItem): DateItem => (byHand && !b.varies && daysBetween(today, date) <= SOON_DAYS
      ? { ...item, done: { label: "Mark paid", said: "Marked paid", action: "bills.paid.v1", input: { id: b.id, date } } } : item);
    const waiting = toPay(b, today).map((p) => p.date), byHand = b.manual !== undefined;
    // What waits to be paid is something for today, however old it is. One that is paid is done and is not shown.
    const late = waiting.map((date) => pay(date, put(payId(b.id, date), today, b.name, date < today ? `To pay, was due ${dateText(date, today)}` : "To pay")));
    const ahead = isCancelled(b) ? [] : paymentsIn(b, from > today ? from : today, to).map((p) => p.date).filter((d) => !waiting.includes(d) && !b.log[d]?.paid)
      .map((date) => pay(date, put(payId(b.id, date), date, b.name, byHand ? "To pay" : "Paid by itself")));
    const last = cancelBy(b, today);
    const cancel = last && last.payment.date !== b.kept ? [put(`${b.id}/cancel/${last.payment.date}`, last.by, `Last day to cancel ${b.name}`, last.trial ? "Free trial" : `Before the payment of ${dateText(last.payment.date, today)}`)] : [];
    return [...late, ...ahead, ...cancel];
  });
}
