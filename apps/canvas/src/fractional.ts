// Fractional indexes: z-order positions as strings that sort with plain `<`, so a shape moves in front of or behind
// others by writing its own `pos` and nothing else. A key is a base-62 fraction in (0, 1) that never ends in "0".

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const MID = DIGITS[31]!;
const at = (c: string | undefined): number => (c === undefined ? 0 : DIGITS.indexOf(c));

export const validPos = (s: unknown): s is string => typeof s === "string" && /^[0-9A-Za-z]{1,512}$/.test(s) && !s.endsWith("0");

/** A key strictly between `a` and `b` (`a < b`); `b` null means 1. */
function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    let n = 0;
    while ((a[n] ?? "0") === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const lo = at(a[0]), hi = b === null ? DIGITS.length : at(b[0]);
  if (hi - lo > 1) return DIGITS[Math.round((lo + hi) / 2)]!;
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return DIGITS[lo]! + midpoint(a.slice(1), null);
}

/** Bringing to front repeats this: bump the last digit, so keys grow one character per 30 appends. */
function after(a: string): string {
  const last = at(a[a.length - 1]);
  return last < DIGITS.length - 1 ? a.slice(0, -1) + DIGITS[last + 1] : a + MID;
}

function before(b: string): string {
  const last = at(b[b.length - 1]);
  return last > 1 ? b.slice(0, -1) + DIGITS[last - 1] : `${b.slice(0, -1)}0${MID}`;
}

/** A position between two neighbours; null for no neighbour on that side. */
export function between(a: string | null, b: string | null): string {
  if (a !== null && b !== null && a >= b) throw new Error(`fractional index: "${a}" is not before "${b}"`);
  if (a === null) return b === null ? MID : before(b);
  return b === null ? after(a) : midpoint(a, b);
}
