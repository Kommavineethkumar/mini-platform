// How the cells of a column are drawn: as coloured choices, ticks, stars, a bar, or something that opens. It is a way of looking, kept on
// this device with the sheet's place under the id "cells" (views/look.ts) and never in the file: a cell goes on saying "Yes", 4 or "60%",
// written as its column already writes them. A cell that does not read as its column is drawn stays the words it is. Pure.
import type { Column, Sheet } from "@mini/tables";
import { once, wordsOf } from "@mini/tables/ask";
import { tickOf } from "../ticks";
import { type Choices, colOf, type Ref, refOf } from "../views/look";

export const CELLS = "cells";
export type As = "choice" | "tick" | "rating" | "progress" | "link" | "email" | "phone" | "long";
export interface Kind { as: As; name: string; icon: string; /** "Looks like …", in the menu of the heading. */ like: string; /** What a cell that does not fit is not. */ not: string }
export const KINDS: readonly Kind[] = [
  { as: "choice", name: "Coloured choices", icon: "tag", like: "choices", not: "a short word" },
  { as: "tick", name: "Tick box", icon: "check", like: "yes or no", not: "a yes or a no" },
  { as: "rating", name: "Rating", icon: "star", like: "a rating", not: "a number from 1 to 5" },
  { as: "progress", name: "Progress", icon: "chart", like: "progress", not: "a number from 0 to 100" },
  { as: "link", name: "Link", icon: "link", like: "links", not: "a web address" },
  { as: "email", name: "Email", icon: "mail", like: "email addresses", not: "an email address" },
  { as: "phone", name: "Phone number", icon: "phone", like: "phone numbers", not: "a phone number" },
  { as: "long", name: "Long text", icon: "note", like: "long text", not: "text" },
];
export const kindOf = (as: As | undefined): Kind | undefined => KINDS.find((k) => k.as === as);

/** What is kept of one column. */
export interface Kept { at: Ref; as?: As; /** The colours the person gave, by the words in small letters. */ hues?: [fold: string, hue: number][]; /** Choices to pick that no cell has now. */ spare?: string[] }
const MOST = 200;
const isAs = (v: unknown): v is As => KINDS.some((k) => k.as === v);
/** From storage, so everything is looked at. */
export function readKept(set: Choices | undefined): Kept[] {
  return (Array.isArray(set?.cols) ? (set.cols as unknown[]) : []).flatMap((raw) => {
    const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>, at = r.at as Ref | undefined;
    if (!at || typeof at.col !== "string") return [];
    const hues = Array.isArray(r.hues) ? r.hues.filter((h): h is [string, number] => Array.isArray(h) && typeof h[0] === "string" && Number.isInteger(h[1]) && h[1] >= 0 && h[1] < 8).slice(-MOST) : [];
    const spare = Array.isArray(r.spare) ? r.spare.filter((s): s is string => typeof s === "string" && !!s.trim()).slice(-MOST) : [];
    return [{ at, ...(isAs(r.as) ? { as: r.as } : {}), ...(hues.length ? { hues } : {}), ...(spare.length ? { spare } : {}) }];
  });
}
/** What is kept of each column the sheet has now, by its place. */
export function keptBy(sheet: Pick<Sheet, "columns">, set: Choices | undefined): (Kept | undefined)[] {
  const out: (Kept | undefined)[] = sheet.columns.map(() => undefined);
  for (const k of readKept(set)) { const c = colOf(sheet, k.at); if (c >= 0) out[c] ??= k; }
  return out;
}
/** The choices to keep once one column has changed. What is kept of a column that is not there now stays, for Undo may bring it back. */
export function changed(sheet: Pick<Sheet, "columns">, set: Choices | undefined, col: number, change: Partial<Omit<Kept, "at">>): Record<string, unknown> {
  const all = readKept(set), mine = all.find((k) => colOf(sheet, k.at) === col), next = { ...mine, ...change, at: refOf(sheet, col) };
  const rest = all.filter((k) => k !== mine), full = { at: next.at, ...(next.as ? { as: next.as } : {}), ...(next.hues?.length ? { hues: next.hues } : {}), ...(next.spare?.length ? { spare: next.spare } : {}) };
  const cols = Object.keys(full).length > 1 ? [...rest, full] : rest;
  return { cols: cols.length ? cols : undefined };
}

// ---- what a cell reads as ------------------------------------------------------------------------------------------
/** The web address in a cell, or null. Only http and https, and nothing that is more than an address. */
export function linkOf(text: string): string | null {
  const t = text.trim();
  if (!t || t.length > 2_000 || /[\s<>"\\^`{|}]/.test(t)) return null;
  const whole = /^https?:\/\//i.test(t) ? t : /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}(?:[/?#:].*)?$/i.test(t) ? `https://${t}` : "";
  try { const u = new URL(whole); return (u.protocol === "https:" || u.protocol === "http:") && u.hostname && !u.username && !u.password ? u.href : null; } catch { return null; }
}
export function mailOf(text: string): string | null {
  const t = text.trim().replace(/^mailto:/i, "");
  return t.length <= 254 && /^[a-z0-9_+][a-z0-9.!#$'*+/=^_`{|}~-]*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}$/i.test(t) ? `mailto:${t.replace(/[#`{|}^']/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}` : null;
}
/** Digits and what stands between them. No star or hash: those can tell a phone to do things. */
export function phoneOf(text: string): string | null {
  const t = text.trim().replace(/^tel:/i, "");
  if (!/^\+?[\d\s().\-/\u00a0]+$/.test(t)) return null;
  const digits = t.replace(/\(0\)/g, t.startsWith("+") ? "" : "0").replace(/\D/g, "");
  return digits.length >= 5 && digits.length <= 15 ? `tel:${t.startsWith("+") ? "+" : ""}${digits}` : null;
}
/** Where a cell leads, for the three kinds that open. */
export const opens = (as: As | undefined, text: string): string | null => (as === "link" ? linkOf(text) : as === "email" ? mailOf(text) : as === "phone" ? phoneOf(text) : null);

const SAMPLE = 400;
/** Some of the rows, from all over the sheet. */
const some = (sheet: Sheet): number[] => { const step = Math.max(1, Math.floor(sheet.rows / SAMPLE)); return Array.from({ length: Math.min(sheet.rows, Math.ceil(sheet.rows / step)) }, (_, i) => i * step); };
/** Shares written as 0.6: a hundredth of what the bar shows. */
const asShares = (sheet: Sheet, col: number): boolean => once(sheet, `shares:${col}`, () => {
  if (sheet.columns[col]?.look.percent) return false;
  let broken = false;
  for (const r of some(sheet)) { const k = sheet.key(r, col); if (k === null) continue; if (k < 0 || k > 1) return false; if (!Number.isInteger(k)) broken = true; }
  return broken;
});
/** How far a cell is, 0 to 100, or null. Past the end it is what it says, and the bar is full. */
export function progressOf(sheet: Sheet, row: number, col: number): number | null {
  const k = sheet.columns[col]?.kind === "number" ? sheet.key(row, col) : null;
  return k === null || k < 0 ? null : asShares(sheet, col) ? Math.round(k * 1e4) / 100 : k;
}
export function ratingOf(sheet: Sheet, row: number, col: number): number | null { const c = sheet.columns[col], k = c?.look.percent ? null : c?.kind === "number" ? sheet.key(row, col) : Number(sheet.text(row, col).trim() || Number.NaN); return k !== null && k >= 0 && k <= 5 ? k : null; }

/** A whole number the way the column writes its own: "4", "4.0", "4,0", "60%", "60 %". */
export function writeNumber(sheet: Sheet, col: number, n: number): string {
  const { look } = sheet.columns[col] as Column, comma = once(sheet, `comma:${col}`, () => some(sheet).some((r) => /\d,\d{1,2}(?:\D*)$/.test(sheet.text(r, col))));
  const said = Number.isInteger(n) ? n.toFixed(look.usual ?? 0) : String(n);
  return `${look.prefix}${comma ? said.replace(".", ",") : said}${look.suffix}`;
}
export const writeProgress = (sheet: Sheet, col: number, n: number): string => (asShares(sheet, col) ? writeNumber(sheet, col, n / 100) : sheet.columns[col]?.kind === "number" ? writeNumber(sheet, col, n) : `${n}%`);

/** Whether a cell can be drawn like that. An empty one always can. */
export function fitsAs(sheet: Sheet, row: number, col: number, as: As): boolean {
  const text = sheet.text(row, col).trim();
  if (!text || as === "long") return true;
  if (as === "choice") return text.length <= 60 && !text.includes("\n");
  if (as === "tick") return tickOf(text) !== undefined;
  if (as === "rating") return ratingOf(sheet, row, col) !== null;
  if (as === "progress") { const p = progressOf(sheet, row, col); return p !== null && p <= 100; }
  return opens(as, text) !== null;
}
export interface Fit { filled: number; fits: number; /** The first row whose cell can be drawn like that. */ example: number }
export const fitOf = (sheet: Sheet, col: number, as: As): Fit => once(sheet, `fit:${col}:${as}`, () => {
  const out: Fit = { filled: 0, fits: 0, example: -1 };
  for (const r of some(sheet)) if (sheet.text(r, col).trim()) { out.filled++; if (fitsAs(sheet, r, col, as)) { out.fits++; if (out.example < 0) out.example = r; } }
  return out;
});

const RATED = /\b(ratings?|stars?|scores?|reviews?|satisfaction|marks?)\b/i, FAR = /\b(progress|done|complete[d]?|completion|percent|status)\b|%/i;
/** What a column plainly holds, or undefined. Nothing follows from it but a word in the menu of its heading. */
export const suggestAs = (sheet: Sheet, col: number): As | undefined => once(sheet, `suggest:${col}`, () => {
  const c = sheet.columns[col], all = (as: As): boolean => { const f = fitOf(sheet, col, as); return f.filled > 1 && f.fits === f.filled; };
  if (!c || c.unnamed) return undefined;
  if (c.kind === "yesno") return "tick";
  if (c.kind === "number" && c.look.percent && all("progress")) return FAR.test(c.name) ? "progress" : undefined;
  if (c.kind === "number" && RATED.test(c.name) && all("rating")) return "rating";
  if (/\b(phone|tel|telephone|mobile|cell)\b/i.test(c.name) && all("phone")) return "phone";
  if (all("email")) return "email";
  if (c.kind !== "text") return undefined;
  if (all("link")) return "link";
  const rows = some(sheet), words = new Set<string>();
  let filled = 0, length = 0, long = 0;
  for (const r of rows) { const t = sheet.text(r, col).trim(); if (t) { filled++; length += t.length; if (t.length > 60 || t.includes("\n")) long++; words.add(t.toLowerCase()); } }
  if (long * 2 > filled) return "long";
  return filled >= 4 && words.size > 1 && words.size <= 12 && filled * 3 >= words.size * 4 && length / filled <= 24 ? "choice" : undefined;
});

export interface Option { fold: string; label: string; /** How many cells say it. */ count: number }
/** The choices of a column: every value there is, and those kept to be picked again, in the order of the alphabet. */
export function optionsOf(sheet: Sheet, col: number, kept: Kept | undefined): Option[] {
  const mine = once(sheet, `options:${col}`, () => { const { folds, labels, counts } = wordsOf(sheet, col); return folds.flatMap((fold, i): Option[] => (fold && counts[i] ? [{ fold, label: labels[i], count: counts[i] }] : [])).sort(byLabel); });
  const there = new Set(mine.map((o) => o.fold)), spare = (kept?.spare ?? []).filter((s) => !there.has(s.trim().toLowerCase()));
  return spare.length ? [...mine, ...spare.map((label) => ({ fold: label.trim().toLowerCase(), label, count: 0 }))].sort(byLabel) : mine;
}
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const byLabel = (a: Option, b: Option): number => collator.compare(a.label, b.label);
