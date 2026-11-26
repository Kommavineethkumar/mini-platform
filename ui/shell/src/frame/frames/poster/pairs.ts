// Poster's numbering and colours (ui/mock/designs/poster.css): every app is numbered by its place in the dock, and wears one of
// the pack's six colour pairs (tokens --x-c1…--x-c6, with the inks --x-k1…--x-k6 that read on them), cycling after six.

/** How many colour pairs the pack gives. */
export const PAIRS = 6;

/** The colour pair (1 to PAIRS) the app at a 1-based position wears; the seventh app starts over at the first pair. */
export function pairOf(position: number): number {
  const n = Math.max(1, Math.floor(position));
  return ((n - 1) % PAIRS) + 1;
}

/** A position as the mock prints it: two digits ("01"), more when there are a hundred apps or more. */
export function twoDigit(position: number): string {
  return String(Math.max(0, Math.floor(position))).padStart(2, "0");
}

/** The 1-based position of an app among the dock's apps, or null when it is not one of them (no app, a hidden app). */
export function positionOf(ids: readonly string[], appId: string | null | undefined): number | null {
  if (!appId) return null;
  const i = ids.indexOf(appId);
  return i < 0 ? null : i + 1;
}
