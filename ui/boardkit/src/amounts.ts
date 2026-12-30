// Reading values out of what an agent wrote. Nothing here throws: a value that does not read falls back to the one given.

export const num = (v: unknown, fallback: number, least = 0, most = 1e12): number => { const n = v == null || v === "" ? Number.NaN : Number(v); return Number.isFinite(n) ? Math.min(most, Math.max(least, n)) : fallback; };
export const text = (v: unknown, fallback: string): string => (typeof v === "string" && v !== "" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : fallback);
export const numbers = (v: unknown, fallback: number[]): number[] => (Array.isArray(v) && v.length ? v.map((n) => num(n, 0)) : fallback);

/** The first number in a few words: "$2,900" is 2900, "Not known" is NaN. */
export const amount = (v: unknown): number => { const m = /-?\d[\d,]*(\.\d+)?/.exec(String(v ?? "")); return m ? Number(m[0].replace(/,/g, "")) : Number.NaN; };

/** What parts a number's whole from the rest of it. */
export type Mark = "." | ",";
/** The first number in a text, as it stands there: "1.234,50" in "1.234,50 €", ".5", "1.5e-7". A space or an apostrophe between thousands is taken out. */
function numberIn(v: string): { body: string; power: string; spaced: boolean } | null {
  let spaced = false;
  const t = v.slice(0, 200).replace(/(?<![\d.,])\d{1,3}(?:[ \u00a0\u2009\u202f'’]\d{3})+(?!\d)/, (all) => { spaced = all.includes(" "); return all.replace(/\D/g, ""); });
  const m = /((?:(?<![\p{L}\p{N}.,)])[.,])?\d(?:[\d.,]*\d)?)([eE][-+]?\d{1,3}(?![\p{L}\p{N}]))?/u.exec(t);
  return m && { body: /^[.,]/.test(m[1]) ? `0${m[1]}` : m[1], power: m[2] ?? "", spaced };
}
/** "2.000" and "1,234": the mark may part thousands, or the rest of the number. */
const open = (body: string): boolean => /^[1-9]\d{0,2}[.,]\d{3}$/.test(body);
/** The mark this number shows for itself, when there is only one way to read it. */
function shown(body: string): Mark | undefined {
  const dots = body.split(".").length - 1, commas = body.split(",").length - 1;
  if (dots && commas) return body.lastIndexOf(".") > body.lastIndexOf(",") ? "." : ",";
  if (dots + commas !== 1) return dots ? "," : commas ? "." : undefined;
  return open(body) ? undefined : dots ? "." : ",";
}
/** The mark that a list of amounts was written with. Whoever wrote one of them "1.200,50" meant thousands by "2.000" too. */
export function markOf(values: readonly unknown[]): Mark | undefined {
  const all = values.flatMap((v) => { const n = typeof v === "string" ? numberIn(v) : null; return n ? [n.body] : []; }), sure = new Set(all.flatMap((b) => shown(b) ?? []));
  return sure.size === 1 ? [...sure][0] : !sure.size && all.some((b) => open(b) && b.includes(",")) ? "." : undefined;
}
/**
 * The number in a text, with a decimal point or a decimal comma. `mark`: as the others beside it have it. `money`: it is an amount of
 * money, which nobody writes with three decimals. What could still be either is read as in English, and `unsure` says so.
 */
export function written(v: string, how: { mark?: Mark; money?: boolean; big?: boolean } = {}): { n: number; unsure: boolean } {
  const found = numberIn(v);
  if (!found) return { n: Number.NaN, unsure: false };
  const { body, power, spaced } = found, both = open(body), dot = body.includes("."), known = how.mark ?? (how.big || power ? "." : undefined);
  const mark = shown(body) ?? known ?? (both && dot && how.money ? "," : "."), [whole, rest = "", ...more] = body.split(mark);
  // Groups of three. India also writes groups of two, with commas.
  const right = !more.length && (/^\d+$/.test(whole) || (mark === "," ? /^\d{1,3}(\.\d{3})+$/ : /^\d{1,3}(,\d{2,3})*,\d{3}$/).test(whole));
  return { n: right ? Number(`${whole.replace(/\D/g, "")}.${rest || "0"}${power}`) : Number.NaN, unsure: right && (spaced || (both && (mark === "," || (dot && !known)))) };
}
/** The amounts of a split, from the card's facts, read together: "1.200,50 €" beside "800 €" is money with a decimal comma. `comma`: they are written with one. */
export function shares(facts: Record<string, unknown> | undefined): { list: number[]; sum: number; comma?: true } {
  const all = Object.values(facts ?? {}), money = all.some((v) => /\p{Sc}|\bEUR\b/iu.test(String(v ?? "")));
  const mark = markOf(all) ?? (money && all.some((v) => { const n = numberIn(String(v ?? "")); return !!n && open(n.body) && n.body.includes("."); }) ? "," : undefined);
  const read = (v: unknown): number => { const n = amount(v), as = n >= 0 ? written(String(v), { mark, money }).n : n; return Number.isFinite(as) ? as : n; };
  const list = all.map(read).filter((n) => n >= 0);
  return { list, sum: list.reduce((a, b) => a + b, 0), ...(mark === "," ? { comma: true } : {}) };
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
