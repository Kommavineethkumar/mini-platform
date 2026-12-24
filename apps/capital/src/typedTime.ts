// "Write the report 2pm": a time at the end of the words is when the hour starts. Only one that can be nothing else: with am or
// pm, or "at 14:30". Pure.
const AT = /^(.*?\S)[\s,]+(?:(?:at )?(1[0-2]|0?[1-9])(?::([0-5]\d))? ?([ap])\.?m\.?|at ([01]?\d|2[0-3]):([0-5]\d))$/i;

/** The words without the time, and the time as `HH:MM`; null when they end in none. */
export function typedTime(text: string): { words: string; time: string } | null {
  const m = AT.exec(text.trim());
  if (!m?.[1]) return null;
  const hour = m[5] === undefined ? (Number(m[2]) % 12) + (m[4]?.toLowerCase() === "p" ? 12 : 0) : Number(m[5]);
  // "Call from 9am to 11am" is about more than its start.
  if (/\b(?:to|until|till|before|by|and|from)$|[-–]$/i.test(m[1])) return null;
  return { words: m[1].replace(/[\s,]+$/, ""), time: `${String(hour).padStart(2, "0")}:${m[3] ?? m[6] ?? "00"}` };
}
