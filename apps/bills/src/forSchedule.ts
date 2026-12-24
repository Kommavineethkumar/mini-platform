// The days bills are paid, for Schedule to show beside the person's events (`dates.items`, developer/dates-items.md): each
// payment by the bill's name, and the last day to cancel one. Never an amount, which others in the room could read. Pure.
import type { DateItem, DatesInput } from "@mini/sdk/dates";
import { type Bill, cancelBy, isCancelled, paymentsIn, toPay } from "./core";
import { dateText } from "./days";

export function billDates(bills: readonly Bill[], { from, to }: DatesInput, today: string): DateItem[] {
  return bills.flatMap((b): DateItem[] => {
    const open = { view: "main", params: { bill: b.id } };
    const put = (kind: string, date: string, day: string, title: string, detail: string): DateItem => ({ id: `${b.id}/${kind}/${date}`, title, day, detail, open });
    const waiting = toPay(b, today).map((p) => p.date), byHand = b.manual !== undefined;
    // What waits to be paid is something for today, however old it is. One that is paid is done and is not shown.
    const late = waiting.map((date) => put("pay", date, today, b.name, date < today ? `To pay, was due ${dateText(date, today)}` : "To pay"));
    const ahead = isCancelled(b) ? [] : paymentsIn(b, from > today ? from : today, to).map((p) => p.date).filter((d) => !waiting.includes(d) && !b.log[d]?.paid)
      .map((date) => put("pay", date, date, b.name, byHand ? "To pay" : "Paid by itself"));
    const last = cancelBy(b, today);
    const cancel = last && last.payment.date !== b.kept ? [put("cancel", last.payment.date, last.by, `Last day to cancel ${b.name}`, last.trial ? "Free trial" : `Before the payment of ${dateText(last.payment.date, today)}`)] : [];
    return [...late, ...ahead, ...cancel];
  });
}
