// What a value of a website is, and how it is said. A program gets numbers, days and addresses; whatever Mini is not sure of stays the
// site's own words. A "$" is never taken for one country's dollar, a day that can be read two ways stays text. Pure.
import { readMoney, readNumber, type PageWords } from "../../core/compareValues";
import { cellText } from "../../core/pageTables";
import { DATA_LIMITS, type Field, type FieldKind, type Value } from "./types";

export type { PageWords };
/** What a site gives for one field of one row, before it is read. */
export type Raw = string | number | boolean | null | undefined;

const line = (s: string, max: number = DATA_LIMITS.text): string => cellText(s, max * 2).replace(/\s+/g, " ").slice(0, max).trim();
const NOTHING = /^(?:|[-–—.…?*]+|n\/?a|null|undefined|nan|none|tba|tbc|tbd)$/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const pad = (n: number): string => String(n).padStart(2, "0");
const real = (y: number, m: number, d: number): boolean => { const t = new Date(Date.UTC(y, m - 1, d)); return y > 1800 && y < 2200 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };
/**
 * A day, or a day and a time, as `YYYY-MM-DD[THH:MM[:SS][zone]]`. Only what can be read in one way: ISO, or a month by its name with a
 * year. The time is the site's own; without a zone none is made up.
 */
export function readDay(raw: string): string | null {
  const s = raw.trim().slice(0, 80);
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?\s?(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(s);
  if (iso) {
    const [, y = "", m = "", d = "", h, min, sec, z] = iso;
    if (!real(+y, +m, +d)) return null;
    return h ? `${y}-${m}-${d}T${h}:${min}${sec ? `:${sec}` : ""}${z ? (/z/i.test(z) ? "Z" : z.length === 5 ? `${z.slice(0, 3)}:${z.slice(3)}` : z) : ""}` : `${y}-${m}-${d}`;
  }
  const time = String.raw`(?:,?\s+(?:at\s+)?(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap])?\.?m?\.?\s*(GMT|UTC|Z|[+-]\d{2}:?\d{2})?)?`;
  const day = new RegExp(String.raw`^(?:\p{L}{2,9}\.?,?\s+)?(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3})[a-z]*\.?,?[\s-]+(\d{4})${time}$`, "iu").exec(s);
  const us = day ? null : new RegExp(String.raw`^(?:\p{L}{3,9}\.?,\s+)?([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})${time}$`, "iu").exec(s);
  const hit = day ? { d: day[1], m: day[2], rest: day } : us ? { d: us[2], m: us[1], rest: us } : null;
  if (!hit) return null;
  const y = Number(hit.rest[3]), m = MONTHS.indexOf((hit.m ?? "").toLowerCase()) + 1, d = Number(hit.d);
  if (!m || !real(y, m, d)) return null;
  const at = `${y}-${pad(m)}-${pad(d)}`;
  if (hit.rest[4] === undefined) return at;
  let h = Number(hit.rest[4]);
  const half = hit.rest[6]?.toLowerCase(), z = hit.rest[7];
  if (half === "p" && h < 12) h += 12;
  if (half === "a" && h === 12) h = 0;
  return h > 23 ? null : `${at}T${pad(h)}:${hit.rest[5]}${z ? (/^[+-]/.test(z) ? (z.includes(":") ? z : `${z.slice(0, 3)}:${z.slice(3)}`) : "Z") : ""}`;
}
/** Seconds or milliseconds since 1970, where the name says that it is a time. */
const stampOf = (n: number): string | null => {
  const ms = n > 1e11 ? n : n * 1000;
  return Number.isFinite(ms) && ms > 9.4e11 && ms < 4.1e12 ? new Date(ms).toISOString().replace(/\.000Z$/, "Z") : null;
};
export const timeName = (name: string): boolean => /(?:^|[\s_.-])(?:time|date|datetime|timestamp|published|created|updated|modified|starts?|ends?|kickoff|departure|arrival|due)(?:$|[\s_.-])|(?:At|Time|Date|Timestamp|On)$|^(?:ts|dt)$/i.test(name) || /[a-z]At$/.test(name);

const PERCENT = /^([-+−]?)\s*(\d[\d.,]*)\s*%$/, SIGNED = /^([-+−])\s*(.+)$|^\((.+)\)$/;
function numberOf(s: string, page: PageWords): number | null {
  const m = SIGNED.exec(s), n = readNumber(m ? m[2] ?? m[3] ?? "" : s, page.lang);
  return n === null ? null : m && m[1] !== "+" ? -n : n;
}
const percentOf = (s: string, page: PageWords): number | null => { const m = PERCENT.exec(s), n = m ? readNumber(m[2] ?? "", page.lang ?? "en") : null; return n === null || !m ? null : /[-−]/.test(m[1] ?? "") ? -n : n; };
function moneyOf(s: string, page: PageWords): { n: number; u: string } | null {
  const m = SIGNED.exec(s), got = readMoney(m ? m[2] ?? m[3] ?? "" : s, page);
  // Whose dollar it is the page did not say: the sign alone, and never a country.
  return got && { n: m && m[1] !== "+" ? -got.n : got.n, u: got.u.replace(/ [^/]*(?=\/|$)/, "").trim() };
}
/** An absolute web address, or null. */
export function linkOf(raw: string, base?: string): string | null {
  const s = raw.trim();
  if (!s || s.length > 2000 || /\s/.test(s) || (!base && !/^https?:\/\//i.test(s))) return null;
  try { const u = new URL(s, base); return u.protocol === "https:" || u.protocol === "http:" ? u.href : null; } catch { return null; }
}

export const isNothing = (raw: Raw): boolean => raw === null || raw === undefined || (typeof raw === "string" && NOTHING.test(line(raw, 40)));

/** A value as this field has them, or null when it is not one: a word where a number should be is a sign that the site changed. */
export function typed(raw: Raw, kind: FieldKind, page: PageWords = {}, base?: string): Value {
  if (isNothing(raw)) return null;
  if (kind === "flag") return typeof raw === "boolean" ? raw : null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    return kind === "number" || kind === "money" || kind === "percent" ? raw : kind === "date" ? stampOf(raw) : kind === "text" ? String(raw) : null;
  }
  if (typeof raw === "boolean") return kind === "text" ? (raw ? "Yes" : "No") : null;
  const s = line(String(raw));
  switch (kind) {
    case "text": return s || null;
    case "link": return linkOf(s, base);
    case "date": return readDay(s) ?? (/^\d{10}(?:\d{3})?$/.test(s) ? stampOf(Number(s)) : null);
    case "number": return numberOf(s, page);
    case "percent": return percentOf(s, page) ?? numberOf(s, page);
    case "money": return moneyOf(s, page)?.n ?? readNumber(s, page.lang, true);
  }
}

/** What a column of values is: a kind only when nearly all of them are of it. `name` tells a time from a number. */
export function kindOf(values: readonly Raw[], page: PageWords = {}, name = ""): { kind: FieldKind; unit?: string } {
  const some = values.filter((v) => !isNothing(v)).slice(0, 200);
  if (!some.length) return { kind: "text" };
  // A column is of a kind when 95 in 100 are; a shop may write "Sold out" where a price should be once in a while.
  const most = (n: number): boolean => n >= some.length * 0.95 || (some.length >= 5 && some.length - n <= 1);
  if (some.every((v) => typeof v === "boolean")) return { kind: "flag" };
  if (some.every((v) => typeof v === "number")) return timeName(name) && some.every((v) => stampOf(v as number)) ? { kind: "date" } : { kind: "number" };
  const words = some.map((v) => (typeof v === "string" ? line(v, 200) : String(v)));
  const money = words.map((w) => moneyOf(w, page)), units = new Set(money.flatMap((m) => (m ? [m.u] : [])));
  if (units.size === 1 && most(money.filter(Boolean).length)) return { kind: "money", unit: [...units][0] as string };
  if (most(words.filter((w) => percentOf(w, page) !== null).length)) return { kind: "percent" };
  if (most(words.filter((w) => readDay(w)).length)) return { kind: "date" };
  if (most(words.filter((w) => /^https?:\/\//i.test(w) && linkOf(w)).length)) return { kind: "link" };
  // "007" and a phone number are words.
  if (most(words.filter((w) => numberOf(w, page) !== null && !/^0\d/.test(w) && w.length <= 18).length)) return { kind: "number" };
  return { kind: "text" };
}

// ------------------------------------------------------------------ how it is said

const grouped = (n: number, least = 0, most = Math.max(least, 6)): string => { try { return n.toLocaleString("en-US", { minimumFractionDigits: least, maximumFractionDigits: most }); } catch { return String(n); } };
const SIGN: Record<string, string> = { USD: "US$", EUR: "€", GBP: "£", INR: "₹", JPY: "¥", KRW: "₩", CAD: "CA$", AUD: "A$" };
/** A value as a person reads it. Empty for one that is not there. */
export function said(v: Value | undefined, f: Pick<Field, "kind" | "unit">): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") {
    if (f.kind === "percent") return `${grouped(v)}%`;
    if (f.kind !== "money") return grouped(v);
    const [cur = "", per] = (f.unit ?? "").split("/"), sum = grouped(Math.abs(v), Number.isInteger(v) ? 0 : 2), mark = SIGN[cur] ?? cur;
    return `${v < 0 ? "−" : ""}${/^[A-Z]{3}$/.test(mark) || /^\p{L}/u.test(mark) && mark.length > 3 ? `${mark} ` : mark}${sum}${per ? ` a ${per}` : ""}`;
  }
  if (f.kind === "date") {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?/.exec(v);
    if (m) return `${Number(m[3])} ${(MONTHS[Number(m[2]) - 1] ?? "").replace(/^./, (c) => c.toUpperCase())} ${m[1]}${m[4] ? `, ${m[4]}${/Z$/.test(v) ? " UTC" : ""}` : ""}`;
  }
  return v;
}

/** The same thing said twice reads the same: for telling rows and columns apart, never shown. */
export const fold = (v: Value | undefined): string => (v === null || v === undefined ? "" : typeof v === "string" ? v.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 200) : String(v));
