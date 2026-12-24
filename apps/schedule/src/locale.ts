// How this person's clock and week read, from the browser's language.
import type { WeekStart } from "./model";

/** Whether this person's clock reads 1–12 with AM and PM. */
export function localeHour12(): boolean {
  try { return new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ?? true; } catch { return true; }
}

/** Sunday where this person's week starts on Sunday, Monday everywhere else (and where the browser cannot say). */
export function localeWeekStart(): WeekStart {
  try {
    const locale = new Intl.Locale(navigator.language) as Intl.Locale & { weekInfo?: { firstDay?: number }; getWeekInfo?: () => { firstDay?: number } };
    return (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay === 7 ? 0 : 1;
  } catch { return 1; }
}
