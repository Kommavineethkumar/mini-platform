// Whether Team today shows today or a week (core/teamWeek.ts). It is kept for the session on this device and nowhere else: nobody is
// told, and the next time Mini opens it starts at today.
import { signal, type Signal } from "@preact/signals";
import { WEEK_KEY, mondayOf, showsNow, type Shows } from "./core/teamWeek";
import type { Store } from "./store";
import { perStore } from "./teamRoom";

function kept(): number | null {
  try { const n = Number(sessionStorage.getItem(WEEK_KEY) ?? NaN); return Number.isInteger(n) ? n : null; } catch { return null; /* no storage here: it lasts as long as the page */ }
}
/** The Monday that was turned to, or null for today. */
export const turned: (store: Store) => Signal<number | null> = perStore(() => signal(kept()));
export function turnTo(at: Signal<number | null>, to: Shows, now: number): void {
  const monday = to === "today" ? null : mondayOf(now) + (to === "next" ? 7 : 0);
  if (showsNow(at.peek(), now) === to) return;
  at.value = monday;
  try { if (monday === null) sessionStorage.removeItem(WEEK_KEY); else sessionStorage.setItem(WEEK_KEY, String(monday)); } catch { /* as above */ }
}
