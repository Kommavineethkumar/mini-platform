// The team's subscriptions as a message, for whoever does the accounts. Pure.
import { dateText, fullDate } from "./days";
import { type Limit, limitText } from "./limit";
import { byText, countText, howOften, type Row, stateText, useText, yearly, type YearSum } from "./teamSubs";

/** Money in a sentence, in the currency it was written down in. */
export type SayPrice = (amount: number, currency: string, about?: boolean) => string;
export type SayYear = (sums: readonly YearSum[]) => string;

/** Those that run on first, by name: a list for the accounts is looked up, not worked through from the top. */
const byName = (rows: readonly Row[]): Row[] => [...rows].sort((a, b) => Number(a.where === "over") - Number(b.where === "over") || a.sub.name.localeCompare(b.sub.name) || a.key.localeCompare(b.key));

/** The running ones as a message: what they cost in a year, then a line for each. */
export function teamText(team: string, rows: readonly Row[], today: string, say: SayPrice, sayYear: SayYear, limit?: Limit): string {
  const now = byName(rows).filter((r) => r.where !== "over"), sums = yearly(rows);
  const line = (r: Row) => [`${r.sub.name}: ${say(r.sub.amount, r.sub.currency, r.sub.varies)} ${howOften(r.sub)}`, stand(r, today), `${r.sub.owner.name} looks after it`, useText(r)].filter(Boolean).join(", ");
  return [`What ${team} pays for, ${fullDate(today)}`, sums.length ? `${countText(rows)}, ${sayYear(sums)}.${limit ? ` ${limitText(limit, rows, say)}.` : ""}` : `${countText(rows)}.`, now.map(line).join("\n")].filter(Boolean).join("\n\n");
}
const stand = (r: Row, today: string): string => (r.where === "decide" ? `keep or cancel it ${byText(r.by, today)}` : r.where === "cancel" ? `to be cancelled ${byText(r.by, today)}` : r.trial ? `free until ${dateText(r.trial, today)}` : stateText(r, today).replace(/^R/, "r"));
