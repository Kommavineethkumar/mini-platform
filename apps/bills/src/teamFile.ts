// The team's subscriptions taken out of Mini, for whoever does the accounts: a CSV that a spreadsheet opens, and the same as a message. Pure.
import { toCsv } from "@mini/bring/csv";
import { toDecimal } from "@mini/sdk/money";
import { perYear } from "./core";
import { dateText, fullDate } from "./days";
import { type Limit, limitText } from "./limit";
import { byText, cashOf, countText, howOften, type Row, stateText, type User, useText, yearly, type YearSum } from "./teamSubs";

const HEADER = ["Name", "Amount", "Currency", "How often", "Changes each time", "In a year", "Next payment", "Status", "Last day to cancel", "Looked after by", "Seats", "Used by", "Not needed by", "Cancelled on", "What to know"];
const STATUS: Record<Row["where"], string> = { decide: "Keep or cancel", cancel: "To be cancelled", running: "Running", over: "Cancelled" };
/** Money in a sentence, in the currency it was written down in. */
export type SayPrice = (amount: number, currency: string, about?: boolean) => string;
export type SayYear = (sums: readonly YearSum[]) => string;

const names = (users: readonly User[], uses: boolean): string => users.filter((u) => u.uses === uses).map((u) => u.name).join(", ");
/** Those that run on first, by name: a list for the accounts is looked up, not worked through from the top. */
const byName = (rows: readonly Row[]): Row[] => [...rows].sort((a, b) => Number(a.where === "over") - Number(b.where === "over") || a.sub.name.localeCompare(b.sub.name) || a.key.localeCompare(b.key));

/** Everything the list says of each one, those that are cancelled last. */
export function teamCsv(rows: readonly Row[]): string {
  return toCsv([HEADER, ...byName(rows).map(({ sub, where, next, by, trial, users, seats }) => {
    const cash = cashOf(sub.currency), over = where === "over";
    // A payment that is not to come is left out: its row would be added up with the others.
    const last = !over && (where !== "running" || sub.cancelDays !== undefined) ? by : "";
    return [
      sub.name, toDecimal(sub.amount, cash), sub.currency, howOften(sub), sub.varies ? "Yes" : "", over ? "" : toDecimal(perYear(sub, sub.amount), cash), over ? "" : next,
      trial && where === "running" ? "Free trial" : STATUS[where], last, sub.owner.name, seats ?? "", names(users, true), names(users, false), sub.over ?? "", sub.about ?? "",
    ];
  })]);
}
/** The running ones as a message: what they cost in a year, then a line for each. */
export function teamText(team: string, rows: readonly Row[], today: string, say: SayPrice, sayYear: SayYear, limit?: Limit): string {
  const now = byName(rows).filter((r) => r.where !== "over"), sums = yearly(rows);
  const line = (r: Row) => [`${r.sub.name}: ${say(r.sub.amount, r.sub.currency, r.sub.varies)} ${howOften(r.sub)}`, stand(r, today), `${r.sub.owner.name} looks after it`, useText(r)].filter(Boolean).join(", ");
  return [`What ${team} pays for, ${fullDate(today)}`, sums.length ? `${countText(rows)}, ${sayYear(sums)}.${limit ? ` ${limitText(limit, rows, say)}.` : ""}` : `${countText(rows)}.`, now.map(line).join("\n")].filter(Boolean).join("\n\n");
}
const stand = (r: Row, today: string): string => (r.where === "decide" ? `keep or cancel it ${byText(r.by, today)}` : r.where === "cancel" ? `to be cancelled ${byText(r.by, today)}` : r.trial ? `free until ${dateText(r.trial, today)}` : stateText(r, today).replace(/^R/, "r"));
