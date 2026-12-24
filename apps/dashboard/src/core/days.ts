// Local calendar days, for the evening card and what it carries over. Counted on the calendar: a clock change makes a day 23 or 25 hours long.
const pad = (n: number) => String(n).padStart(2, "0");
/** The local day of a moment, `YYYY-MM-DD`. */
export function dayOf(ts: number): string { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
/** The local day after the one `ts` is in. */
export function dayAfter(ts: number): string { const d = new Date(ts); return dayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 12).getTime()); }
