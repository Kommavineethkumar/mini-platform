// Days as the screens need them: today's date here, and the day a "Talk again" choice lands on. Local days, never times.
import { addDays, dayWords } from "../core/days";
import type { KeepUp } from "../types";

const two = (n: number) => String(n).padStart(2, "0");
export const isoDay = (d: Date): string => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const noon = (iso: string): Date => { const [y, m, d] = iso.split("-").map(Number) as [number, number, number]; return new Date(y, m - 1, d, 12); };

export const daysBetween = (from: string, to: string): number => Math.round((noon(to).getTime() - noon(from).getTime()) / 86_400_000);

/** "4 January", with the year only when it is another one. */
export function dayOf(iso: string, today: string): string {
  const [year, month, day] = iso.split("-").map(Number) as [number, number, number];
  return dayWords(iso.slice(0, 4) === today.slice(0, 4) || daysBetween(today, iso) < 120 && daysBetween(today, iso) > -120 ? { month, day } : { month, day, year });
}

/** The choices of "Talk again". The day each lands on is counted from today. */
export const TALK_CHOICES: { label: string; days: number; every?: true }[] = [
  { label: "In a week", days: 7 },
  { label: "In a month", days: 30 },
  { label: "Every month", days: 30, every: true },
  { label: "Every 3 months", days: 91, every: true },
];

export const keepUpFrom = (choice: { days: number; every?: true }, today: string, was?: KeepUp): KeepUp =>
  ({ by: addDays(today, choice.days), ...(choice.every ? { everyDays: choice.days } : {}), ...(was?.lastTalked ? { lastTalked: was.lastTalked } : {}) });

export function everyWords(days: number): string {
  if (days >= 28 && days <= 31) return "Every month";
  if (days >= 89 && days <= 93) return "Every 3 months";
  if (days === 7) return "Every week";
  return `Every ${days} days`;
}

/** How soon, to follow other words: "today", "tomorrow", "in 12 days", "in 4 months", "2 days ago". */
export function howSoon(inDays: number): string {
  if (inDays === 0) return "today";
  if (inDays === 1) return "tomorrow";
  if (inDays === -1) return "yesterday";
  if (inDays < 0) return `${-inDays} days ago`;
  return inDays < 60 ? `in ${inDays} days` : `in ${Math.round(inDays / 30.4)} months`;
}
