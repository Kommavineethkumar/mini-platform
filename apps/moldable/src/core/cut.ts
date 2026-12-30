// Words cut to a length without leaving half an emoji, which shows as a box and which some readers refuse.
const high = (s: string, i: number) => { const c = s.charCodeAt(i); return c >= 0xd800 && c <= 0xdbff; };

/** `s` from `start` to `end`; a character that either would cut in two is left out. */
export function cutBoth(s: string, start: number, end: number): string {
  const from = start > 0 && start < s.length && high(s, start - 1) ? start + 1 : start, to = end > 0 && end < s.length && high(s, end - 1) ? end - 1 : end;
  return s.slice(from, Math.max(from, to));
}
/** `s` with no more than `max` letters, the last of them "…" when it was longer. */
export const cut = (s: string, max: number): string => (s.length > max ? `${cutBoth(s, 0, max - 1).trimEnd()}…` : s);
