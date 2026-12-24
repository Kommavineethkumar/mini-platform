// Make a table from these files (Labs): how a cell is written on screen, what a person may type into it, and what is said beside it. Pure.
import { currencyOf, typedAmount } from "./amounts";
import type { Column, Kind } from "./columns";
import { typedDay } from "./days";
import type { Fact } from "./find";
import type { Value } from "./table";

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** 03/04/2026 as this computer writes it. */
export function monthFirstHere(): boolean {
  try { const parts = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "numeric", year: "numeric" }).formatToParts(new Date(2026, 1, 3)).map((p) => p.type); return parts.indexOf("month") < parts.indexOf("day"); } catch { return false; }
}
const commaHere = (() => { try { return (1.5).toLocaleString().includes(","); } catch { return false; } })();

export const dayWords = (iso: string): string => { const at = Date.parse(`${iso}T00:00:00Z`); return Number.isFinite(at) ? new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : iso; };
const SIGNS: Record<string, string> = { $: "$", "¥": "¥", kr: "kr " };
/** "1,234.50", or with its currency "€1,234.50". */
export function amountWords(v: string, currency = ""): string {
  const n = Number(v);
  if (!v || !Number.isFinite(n)) return v;
  if (/^[A-Z]{3}$/.test(currency)) { try { return n.toLocaleString(undefined, { style: "currency", currency }); } catch { /* A code nobody knows is written as it is. */ } }
  const plain = Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return `${n < 0 ? "−" : ""}${SIGNS[currency] ?? ""}${plain}${currency && !SIGNS[currency] ? ` ${currency}` : ""}`;
}
export const shown = (v: string, kind: Kind, currency = ""): string => (!v ? "" : kind === "amount" && /^-?\d+(\.\d+)?$/.test(v) ? amountWords(v, currency) : kind === "day" && /^\d{4}-\d\d-\d\d$/.test(v) ? dayWords(v) : v);

/** What a typed text comes to for this column, or why it can't stand there. */
export function typed(text: string, column: Column, kind: Kind, monthFirst: boolean): { v: string } | { wrong: string } {
  const s = text.replace(/\s+/g, " ").trim().slice(0, 300);
  if (!s) return { v: "" };
  if (column.id === "currency") return { v: currencyOf(s) ?? s.slice(0, 12) };
  if (column.id.startsWith("own:")) return { v: s };
  if (kind === "amount") { const v = typedAmount(s, commaHere ? "comma" : "point"); return v === undefined ? { wrong: "Type an amount, like 1,234.50." } : { v }; }
  if (kind === "day") { const v = typedDay(s, monthFirst); return v === undefined ? { wrong: "Type a date, like 14 Mar 2026." } : { v }; }
  return { v: s };
}
/** What the field starts with: a text that comes to the same value when nothing in it is changed. */
export function editable(v: string, column: Column, kind: Kind, monthFirst: boolean): string {
  const nice = shown(v, kind), back = typed(nice, column, kind, monthFirst);
  return "v" in back && back.v === v ? nice : v;
}

/** Why a cell asks to be looked at. */
export function whyWords(value: Value | undefined, column: Column, kind: Kind, silent = false): string {
  if (silent && !value?.v) return "Mini can't read a picture. Type what you see.";
  if (!value || (!value.v && !value.why)) return "Not found. Type it, or press it in the file.";
  if (value.by === "agent") return "From the Agent. Check it against the marked words.";
  const why: Record<NonNullable<Fact["why"]>, string> = {
    two: `More than one ${kind === "day" ? "date" : kind === "amount" ? "amount" : "place"} here could be it.`,
    weak: column.id === "from" ? "This looks like who sent it, but nothing says so." : "Nothing beside it says that this is it.",
    order: "The day and the month can be read either way.", sum: "Several lines of tax, added up.",
    none: "Nothing here says which amount is the total. Press it in the file.", style: "This can be a thousand and more, or one and a bit.",
  };
  return value.why ? why[value.why] : "";
}
