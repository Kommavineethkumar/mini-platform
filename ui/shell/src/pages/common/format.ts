// Small formatting helpers (pure, unit tested).

/** Countdown for a request: "14:52", "1:02:10", or "Expired". */
export function formatCountdown(expiresAt: number, now: number): string {
  const s = Math.floor((expiresAt - now) / 1000);
  if (s <= 0) return "Expired";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}

/** "expires in 15 min", "expires in 40 s", "expired". */
export function expiresIn(expiresAt: number, now: number): string {
  const s = Math.round((expiresAt - now) / 1000);
  if (s <= 0) return "expired";
  if (s < 60) return `expires in ${s} s`;
  if (s < 3600) return `expires in ${Math.round(s / 60)} min`;
  return `expires in ${Math.round(s / 3600)} h`;
}

export function bytes(n?: number): string {
  if (n === undefined || n === null || Number.isNaN(n)) return "Unknown";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

export function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function sameDay(a: number, b: number): boolean {
  const x = new Date(a), y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}

/** Group heading for a timestamp: Today, Yesterday, or "Mon 3 Nov". */
export function dayHeading(ms: number, now = Date.now()): string {
  if (sameDay(ms, now)) return "Today";
  if (sameDay(ms, now - 86_400_000)) return "Yesterday";
  return new Date(ms).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "dev.mini.browser" -> "Browser" (fallback label when no manifest name is known). */
export function humanizeId(id: string): string {
  const last = id.split(".").pop() ?? id;
  return last.replace(/[-_]/g, " ").replace(/^./, (c) => c.toUpperCase());
}

export function fullTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
}
