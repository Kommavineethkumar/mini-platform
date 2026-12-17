// History list helpers: search, category counts, day grouping and the week summary for "History & backup".
import type { Row } from "./core";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The local calendar date of `now` as YYYY-MM-DD. */
export function isoDay(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function parseDay(day: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

/** "Today", "Yesterday", or a short date such as "Mon 14 Dec" (with the year when it is not this year). */
export function dayLabel(day: string, today: string): string {
  const d = parseDay(day);
  const t = parseDay(today);
  if (!d || !t) return day || "No date";
  const diff = Math.round((t.getTime() - d.getTime()) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  const base = `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === t.getFullYear() ? base : `${base} ${d.getFullYear()}`;
}

const text = (v: unknown) => (typeof v === "string" ? v : "");

/** Hours whose intention, output, expected output or category holds every word of `query`, in `category` when one is set. */
export function filterHours(hours: Row[], query: string, category: string | null): Row[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return hours.filter((h) => {
    if (category && h.category !== category) return false;
    if (!words.length) return true;
    const hay = [h.intention, h.output, h.expectedOutput, h.category].map(text).join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Each category used by at least one hour, with its count, most used first (ties keep first-seen order). */
export function categoryCounts(hours: Row[]): { category: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const h of hours) if (typeof h.category === "string" && h.category) counts.set(h.category, (counts.get(h.category) ?? 0) + 1);
  return [...counts].map(([category, count]) => ({ category, count })).sort((a, b) => b.count - a.count);
}

/** Hours grouped by day, newest day first and latest start first within a day. */
export function groupByDay(hours: Row[], today: string): { day: string; label: string; hours: Row[] }[] {
  const sorted = [...hours].sort((a, b) => `${text(b.date)} ${text(b.startTime)}`.localeCompare(`${text(a.date)} ${text(a.startTime)}`));
  const groups: { day: string; label: string; hours: Row[] }[] = [];
  for (const h of sorted) {
    const day = text(h.date);
    const last = groups.at(-1);
    if (last && last.day === day) last.hours.push(h);
    else groups.push({ day, label: dayLabel(day, today), hours: [h] });
  }
  return groups;
}

/** Completed hours from Monday of this week to today, and the category used most among them. */
export function weekSummary(hours: Row[], today: string): { logged: number; topCategory: string | null } {
  const t = parseDay(today);
  if (!t) return { logged: 0, topCategory: null };
  const monday = new Date(t);
  monday.setDate(t.getDate() - ((t.getDay() + 6) % 7));
  const from = isoDay(monday);
  const week = hours.filter((h) => h.status === "completed" && text(h.date) >= from && text(h.date) <= today);
  return { logged: week.length, topCategory: categoryCounts(week)[0]?.category ?? null };
}

/** `text` cut into parts, with each match of a word of `query` (any case) marked as a hit. */
export function highlight(text: string, query: string): { text: string; hit: boolean }[] {
  const words = query.split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words.length || !text) return [{ text, hit: false }];
  const re = new RegExp(`(${words.join("|")})`, "gi");
  // split with one capturing group puts each match at an odd index.
  return text.split(re).map((part, i) => ({ text: part, hit: i % 2 === 1 })).filter((part) => part.text);
}
