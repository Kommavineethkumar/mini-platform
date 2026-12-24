// Sound and video: how much of it is read, how a time is written, and the places kept while Files is open. Pure: no imports.

/** Read from the host in pieces of this size: it gives at most 10 MB at a time. */
export const PIECE = 8 * 1024 * 1024;
/** A whole file is held while it plays, so there is an end to it. */
export const MOST = 200 * 1024 * 1024;

/** "0:07", "12:40", "1:02:05". Nothing for a length nobody knows. */
export function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  const s = Math.floor(seconds), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}
/** The same for someone who hears it: "2 minutes 5 seconds". */
export function spoken(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  const s = Math.floor(seconds), part = (n: number, one: string) => n ? `${n} ${one}${n === 1 ? "" : "s"}` : "";
  return [part(Math.floor(s / 3600), "hour"), part(Math.floor(s / 60) % 60, "minute"), part(s % 60, "second")].filter(Boolean).join(" ") || "0 seconds";
}

/** Shorter ones begin at the beginning. */
const LONG = 120;
/** Worth coming back to: some way in, and not at its end. */
export const worthKeeping = (at: number, length: number): boolean => Number.isFinite(length) && length >= LONG && at >= 5 && at < length - 10;

const MOST_PLACES = 100;
const places = new Map<string, number>();
/** Where a recording was left. The size is in the key: another file under the same name begins at the beginning. */
export const placeKey = (workspace: string | undefined, path: string, size: number): string => `${workspace ?? ""}\n${size}\n${path}`;
export const placeOf = (key: string): number | undefined => places.get(key);
export function keepPlace(key: string, at: number, length: number): void {
  places.delete(key);
  if (!worthKeeping(at, length)) return;
  places.set(key, at);
  if (places.size > MOST_PLACES) for (const oldest of places.keys()) { places.delete(oldest); break; }
}

export const SPEEDS = ["1", "1.5", "2"] as const;
export type Speed = (typeof SPEEDS)[number];
