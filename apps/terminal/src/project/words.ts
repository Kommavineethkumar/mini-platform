// Labs: Your project's commands. How long something took and how long ago it was. By itself: the line at the foot of a pane needs no more.

/** "1.8 s", "12 s", "2 min 5 s". */
export function took(ms: number): string {
  const t = Math.max(0, ms) / 1000;
  if (t < 9.95) return `${Math.max(0.1, Math.round(t * 10) / 10)} s`;
  const s = Math.round(t);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min${s % 60 ? ` ${s % 60} s` : ""}` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}
export function ago(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}
