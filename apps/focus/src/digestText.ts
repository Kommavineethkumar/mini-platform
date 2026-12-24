// The focus digest (`focus.session.digest.v1`) in words, ready to show or save. Pure, and only counts and minutes: what a block
// was about is private, so no title is in it.
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Thu 24 Dec" of a `YYYY-MM-DD` day, by hand: the worker's runtime ignores the options of `toLocaleDateString`. */
function dayWords(day: string): string {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${MONTHS[m - 1]}`;
}
/** "4 h 20 min", "2 h", "45 min". */
export function spent(minutes: number): string {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
}

export function digestText(d: { rangeDays: number; days: { date: string; completed: number; focusedMinutes: number }[]; totals: { completed: number; focusedMinutes: number } }): string {
  const period = d.rangeDays === 1 ? "today" : `in the last ${d.rangeDays} days`;
  if (!d.totals.completed) return `No focus blocks finished ${period}.`;
  const total = `${spent(d.totals.focusedMinutes)} of focus ${period}, in ${d.totals.completed} ${d.totals.completed === 1 ? "block" : "blocks"}.`;
  const rows = d.days.filter((x) => x.completed > 0).map((x) => `- ${dayWords(x.date)}: ${spent(x.focusedMinutes)}`);
  return d.rangeDays === 1 ? total : [total, "", ...rows].join("\n");
}
