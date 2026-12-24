// A block that was cancelled with time left: "Back to" on the Dashboard offers it, and Focus opens with its words and about the time
// that was left, ready to start. Pure. Within 10 minutes Focus itself can bring the very block back (undo.ts); this is for later that day.
export const CUT_LEFT_MIN = 5;
export interface CutShort { title: string; minutesLeft: number; at: number }
interface Cancelled { title?: unknown; status?: unknown; endsAt?: unknown; completedAt?: unknown; remainingMs?: unknown }

/** `{}` when there is none: nothing cancelled, too little left, no words to know it by, or not today. */
export function cutOf(s: Cancelled | undefined, now: number): { block?: CutShort } {
  if (s?.status !== "cancelled" || typeof s.title !== "string" || !s.title.trim() || typeof s.completedAt !== "string" || typeof s.endsAt !== "string") return {};
  const at = Date.parse(s.completedAt), left = typeof s.remainingMs === "number" ? s.remainingMs : Date.parse(s.endsAt) - at, minutesLeft = Math.round(left / 60_000);
  const today = new Date(now).toDateString() === new Date(at).toDateString();
  return Number.isFinite(minutesLeft) && minutesLeft >= CUT_LEFT_MIN && today && at <= now ? { block: { title: s.title.trim().slice(0, 120), minutesLeft, at } } : {};
}

/** What the Dashboard opens Focus with. Read as untrusted. */
export function againOf(params: unknown): { title: string; minutes: number } | null {
  const a = (params as { again?: unknown } | null | undefined)?.again as { title?: unknown; minutes?: unknown } | null | undefined;
  const title = typeof a?.title === "string" ? a.title.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, 120) : "";
  return title ? { title, minutes: typeof a?.minutes === "number" && Number.isFinite(a.minutes) ? Math.max(1, Math.min(180, a.minutes)) : 25 } : null;
}
/** The shortest preset that is long enough for what was left, else the longest. */
export const presetFor = <T extends { minutes: number }>(presets: readonly T[], minutes: number): T | undefined =>
  [...presets].sort((a, b) => a.minutes - b.minutes).find((p) => p.minutes >= minutes) ?? [...presets].sort((a, b) => b.minutes - a.minutes)[0];
