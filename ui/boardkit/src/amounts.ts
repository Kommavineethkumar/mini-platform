// Reading values out of what an agent wrote. Nothing here throws: a value that does not read falls back to the one given.

export const num = (v: unknown, fallback: number, least = 0, most = 1e12): number => { const n = v == null || v === "" ? Number.NaN : Number(v); return Number.isFinite(n) ? Math.min(most, Math.max(least, n)) : fallback; };
export const text = (v: unknown, fallback: string): string => (typeof v === "string" && v !== "" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : fallback);
export const numbers = (v: unknown, fallback: number[]): number[] => (Array.isArray(v) && v.length ? v.map((n) => num(n, 0)) : fallback);

/** The first number in a few words: "$2,900" is 2900, "Not known" is NaN. */
export const amount = (v: unknown): number => { const m = /-?\d[\d,]*(\.\d+)?/.exec(String(v ?? "")); return m ? Number(m[0].replace(/,/g, "")) : Number.NaN; };
/** The amounts of a split, from the card's facts. */
export function shares(facts: Record<string, unknown> | undefined): { list: number[]; sum: number } {
  const list = Object.values(facts ?? {}).map(amount).filter((n) => n >= 0);
  return { list, sum: list.reduce((a, b) => a + b, 0) };
}

/** A real day, with its time if it has one. Null for words, and for a day no calendar has. */
export function day(when: unknown): { at: number; time: string } | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d)(?::\d\d)?)?$/.exec(typeof when === "string" ? when : "");
  if (!m) return null;
  const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])), d = new Date(at);
  if (d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) return null;
  if (m[4] && (Number(m[4]) > 23 || Number(m[5]) > 59)) return null;
  return { at, time: m[4] ? `${m[4]}:${m[5]}` : "" };
}
/** Looks like a day but may not be one: for telling "2027-02-30" from a few words. */
export const dayLike = (when: unknown): boolean => typeof when === "string" && /^\d{4}-\d\d-\d\d/.test(when);
