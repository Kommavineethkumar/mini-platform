// "Open in Tables": the bills in use as a table of their own, for whichever app takes the `open.table` intent (docs/CONTRACT.md § 3.8).
// Bills never names that app to the shell and never requires it. The table is a copy: nothing written there comes back.
import { mini } from "@mini/sdk";
import { columnDecimals, type Money } from "@mini/sdk/view-money";
import { type BillOut, billsWord, groups } from "./outlook";

const COLUMNS = ["Name", "Amount", "How often", "Next payment", "Kind", "In a year", "Changes each time", "Paid with", "Note"];
/** A larger one may not reach the view, although Mini answers that it did (docs/CONTRACT.md § 3.8). */
const MAX_HANDED = 850 * 1024 - 4096;

export interface HandedTable { name: string; columns: string[]; rows: string[][] }

/**
 * The bills in use, in the order of the list. "Amount" is one payment, also where several wait. Words go as they are: the intent runs
 * no cell as a formula, and Tables marks such a cell when it saves a file. Null when it is too much to arrive.
 */
export function handedTable(bills: readonly BillOut[], money: Money, day: string): HandedTable | null {
  const { cash } = money, inUse = groups(bills).flatMap((g) => g.bills), minor = (n: number): number => Math.round(n * 10 ** cash.scale);
  const column = (amounts: number[]): string[] => { const decimals = columnDecimals(amounts, cash); return amounts.map((n) => (n / 10 ** cash.scale).toFixed(decimals)); };
  const amounts = column(inUse.map((b) => minor(b.amount))), years = column(inUse.map((b) => minor(b.perYear)));
  const table = {
    name: `Bills on ${day}`, columns: COLUMNS,
    rows: inUse.map((b, i) => [b.name, amounts[i] ?? "", b.howOften, b.next ?? "", b.kind, b.perYear ? years[i] ?? "" : "", b.changesEachTime ? "Yes" : "", b.paidWith ?? "", b.note ?? ""]),
  };
  return new TextEncoder().encode(JSON.stringify(table)).length <= MAX_HANDED ? table : null;
}

/** Hands them over. What to say once they are open, or null where Mini says it itself. Throws in words for the person. */
export async function openInTables(bills: readonly BillOut[], money: Money, day: string): Promise<{ text: string; sub?: string } | null> {
  const table = handedTable(bills, money, day);
  if (!table) throw new Error("These bills are too much to hand over at once. Export them as CSV, then open that file in Tables.");
  const sent = await mini.intents.send({ intent: "open.table", data: { ...table } }).catch(() => null);
  if (sent?.ok) return { text: `Opened a copy of ${billsWord(table.rows.length)} in Tables`, ...(table.rows.length < bills.length ? { sub: "Bills that are over are not part of it." } : {}) };
  if (sent?.status === "none") throw new Error("Add Tables from the Library to open your bills as a table.");
  // Mini says itself what waits for a yes, and why the app that was asked said no.
  if (sent && (sent.handler || sent.status === "cancelled" || sent.status === "pending")) return null;
  throw new Error("Tables could not be opened. Try again.");
}
