// How a value of an app is written in a document. The apps answer plain data (900, "2026-12-24"); this writes it the way a
// person does (€900, Thu 24 Dec 2026, or Thu, Dec 24, 2026 where they write it so). English, like the rest of what Mini writes, and the same in a worker and in the view. Pure.
import { sayDate, SHORT_MONTHS } from "@mini/sdk/days";
import type { FactAs } from "./ask";

const SIGNS: Readonly<Record<string, string>> = { USD: "$", EUR: "€", GBP: "£", INR: "₹", JPY: "¥", CNY: "CN¥", KRW: "₩", BRL: "R$", CAD: "CA$", AUD: "A$", NZD: "NZ$", MXN: "MX$", ILS: "₪", VND: "₫", NGN: "₦", PHP: "₱", UAH: "₴", TRY: "₺" };
const WHOLE = new Set(["JPY", "KRW", "VND", "CLP", "ISK"]);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const CURRENCY = /^[A-Z]{3}$/;

/** Digits in groups: 1,234,567, and 12,34,567 for rupees. */
function grouped(whole: string, currency?: string): string {
  if (currency !== "INR" || whole.length < 4) return whole.replace(/\B(?=(\d{3})+$)/g, ",");
  return `${whole.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ",")},${whole.slice(-3)}`;
}

/** Sums of money in binary leave dust (0.1 + 0.2): everything is worked out to a millionth. */
export const clean = (n: number): number => { const r = Math.round(n * 1e6) / 1e6; return r === 0 ? 0 : r; };

export function numberText(n: number, places = 2): string {
  const [whole = "0", part = ""] = Math.abs(clean(n)).toFixed(places).split(".");
  const rest = part.replace(/0+$/, "");
  const said = `${grouped(whole)}${rest ? `.${rest}` : ""}`;
  return n < 0 && said !== "0" ? `-${said}` : said;
}

export function moneyText(n: number, currency?: string): string {
  const places = currency && WHOLE.has(currency) ? 0 : 2;
  const [whole = "0", part = ""] = Math.abs(clean(n)).toFixed(places).split(".");
  const said = `${grouped(whole, currency)}${part && Number(part) ? `.${part}` : ""}`;
  const minus = n < 0 && /[1-9]/.test(said) ? "-" : "";
  if (!currency) return `${minus}${said}`;
  const sign = SIGNS[currency];
  return sign ? `${minus}${sign}${said}` : `${minus}${currency} ${said}`;
}

const two = (n: number) => String(n).padStart(2, "0");
/** A day or a moment as its parts: `2026-12-24`, `2026-12-24T09:30`, or milliseconds, in the time of the person's device. */
function momentOf(v: unknown, tz: number): { y: number; m: number; d: number; day: number; time?: string } | undefined {
  if (typeof v === "number" && Number.isFinite(v) && v > 1e11) {
    const t = new Date(v + tz * 60_000);
    return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate(), day: t.getUTCDay(), time: `${two(t.getUTCHours())}:${two(t.getUTCMinutes())}` };
  }
  const s = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(v.trim()) : null;
  if (!s) return undefined;
  // With a zone it is a moment; without one it is already the person's own clock.
  if (s[5]) { const at = Date.parse(String(v)); return Number.isFinite(at) ? momentOf(at, tz) : undefined; }
  const y = Number(s[1]), m = Number(s[2]) - 1, d = Number(s[3]), t = new Date(Date.UTC(y, m, d));
  return t.getUTCMonth() === m && t.getUTCDate() === d ? { y, m, d, day: t.getUTCDay(), ...(s[4] ? { time: s[4] } : {}) } : undefined;
}

export function dateText(v: unknown, tz: number): string | undefined {
  const at = momentOf(v, tz);
  return at && sayDate(at.d, SHORT_MONTHS[at.m] ?? "", at.y, DAYS[at.day]);
}
/** "24 Dec 2026, 18:05": when a fact was read. */
export function readText(ms: number, tz: number): string {
  const at = momentOf(ms, tz);
  return at ? `${sayDate(at.d, SHORT_MONTHS[at.m] ?? "", at.y)}, ${at.time}` : "";
}

function durationText(minutes: number): string {
  const all = Math.round(Math.abs(minutes)), h = Math.floor(all / 60), m = all % 60, sign = minutes < 0 && all ? "-" : "";
  return `${sign}${h ? `${numberText(h)} h${m ? ` ${m} min` : ""}` : `${m} min`}`;
}

/** Text of an app on one line of a document. It must not close or open a mark of ours: `[^` is how a fact names its source. */
export const plain = (v: unknown, most = 300): string => {
  const s = String(v).replace(/\s+/g, " ").trim().replace(/\[\^/g, "[").replace(/\{\{/g, "{");
  return s.length > most ? `${s.slice(0, most - 1).trimEnd()}…` : s;
};

/** A value in words, or undefined when it is not what `as` says. */
export function shown(v: unknown, as: FactAs | undefined, o: { currency?: string; tz: number }): string | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  const n = typeof v === "number" ? v : Number.NaN;
  switch (as) {
    case "money": return Number.isFinite(n) ? moneyText(n, o.currency) : undefined;
    case "number": return Number.isFinite(n) ? numberText(n) : undefined;
    case "percent": return Number.isFinite(n) ? `${numberText(n, 1)}%` : undefined;
    case "duration": return Number.isFinite(n) ? durationText(n) : undefined;
    case "date": return dateText(v, o.tz);
    case "time": return momentOf(v, o.tz)?.time ?? (typeof v === "string" && /^\d{1,2}:\d{2}$/.test(v) ? v : undefined);
    default: break;
  }
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (Number.isFinite(n)) return numberText(n);
  if (typeof v === "string") {
    const at = as === undefined ? momentOf(v, o.tz) : undefined;
    return at ? `${dateText(v, o.tz)}${at.time ? `, ${at.time}` : ""}` : plain(v) || undefined;
  }
  if (Array.isArray(v) && v.every((x) => typeof x === "string" || typeof x === "number")) return plain(v.join(", ")) || undefined;
  return undefined;
}
