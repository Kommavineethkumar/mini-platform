// "Open in Tables": the entries on screen as a table of their own, for whichever app takes the `open.table` intent (docs/CONTRACT.md
// § 3.8). Spending never names that app to the shell and never requires it. The table is a copy: nothing written there comes back.
import { mini } from "@mini/sdk";
import { columnDecimals, type Money } from "@mini/sdk/view-money";
import type { EntryOut } from "./answers";
import { type Desk, signedOf } from "./shared";

const COLUMNS = ["Date", "What", "Category", "Amount", "Note"];
/** A larger one may not reach the view, although Mini answers that it did (docs/CONTRACT.md § 3.8). Room is left for the name. */
export const MAX_HANDED = 850 * 1024 - 4096;
const NAME_MAX = 50;
const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;

export interface HandedTable { name: string; columns: string[]; rows: string[][] }

/**
 * The entries as a table, the oldest first as in the file that Export saves. `entries` come newest first; where they are too much to
 * hand over at once the oldest stay behind, and the name of the table says so. Money back has a minus, so the column adds up. Words
 * go as they are: the intent runs no cell as a formula, and Tables marks such a cell when it saves a file.
 * `all`: how many there are, when more than `entries`.
 */
export function handedTable(about: string, entries: readonly EntryOut[], money: Money, all = entries.length): HandedTable {
  const { scale } = money.cash, amounts = entries.map((e) => signedOf(e, money)), decimals = columnDecimals(amounts, money.cash), rows: string[][] = [];
  let room = MAX_HANDED;
  for (const [i, e] of entries.entries()) {
    const row = [e.date, e.what, e.category, ((amounts[i] ?? 0) / 10 ** scale).toFixed(decimals), e.note ?? ""];
    room -= bytes(row) + 1;
    if (room < 0) break;
    rows.push(row);
  }
  const name = `Spending, ${[...about].slice(0, NAME_MAX).join("")}`;
  return { name: rows.length < all ? `${name}, newest ${rows.length}` : name, columns: COLUMNS, rows: rows.reverse() };
}

/** Hands them over and says how it went. `moneyIn`: some came in too, which has no place among what was spent. */
export async function openInTables(desk: Desk, about: string, entries: readonly EntryOut[], all: number, moneyIn: boolean): Promise<void> {
  const table = handedTable(about, entries, desk.money, all), n = table.rows.length;
  const sent = await mini.intents.send({ intent: "open.table", data: { ...table } }).catch(() => null);
  if (sent?.ok) desk.tell(`Opened a copy of ${n < all ? `the newest ${n} of ${all} entries` : n === 1 ? "1 entry" : `${n} entries`} in Tables.${n < all ? " The rest did not fit." : ""}${moneyIn ? " Money in is not part of it." : ""}`);
  else if (sent?.status === "none") desk.fail(new Error("Add Tables from the Library to open these entries as a table."));
  // Mini says itself what waits for a yes, and why the app that was asked said no.
  else if (!sent || !(sent.handler || sent.status === "cancelled" || sent.status === "pending")) desk.fail(new Error("Tables could not be opened. Try again."));
}
