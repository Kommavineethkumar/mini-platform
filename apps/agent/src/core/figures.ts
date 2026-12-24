// The figures in a text (numbers, shares, times, dates) and when two of them are the same one: "$48.2k" is 48,213. Shared by
// what checks an answer against what was read: a helper's figures (ui/agents/trace.ts) and "Where does this come from?"
// (core/whereFrom.ts). Pure.
export type FigureKind = "number" | "percent" | "time" | "date" | "name";

export interface FigureToken { kind: FigureKind; key: string; value: number; unit: number; at: number; end: number; text: string }

const NOT_AFTER = "(?<![\\w.,/#]|\\w-|\\d:)";
const NOT_BEFORE = "(?!\\w|[.,:]\\d)";
const TOKEN = new RegExp(
  `${NOT_AFTER}(?:(\\d{4}-\\d{2}-\\d{2})|(\\d{1,2}:\\d{2}(?::\\d{2})?)|([$€£₹¥]\\s?)?(\\d{1,3}(?:,\\d{2,3})+|\\d+)(\\.\\d+)?(?:(?:\\s?(k|thousand|million|bn|billion)|(m|b))(?!\\w))?(\\s?%|\\spercent(?!\\w))?)${NOT_BEFORE}`,
  "gi",
);
const TIMES: Readonly<Record<string, number>> = { k: 1e3, thousand: 1e3, million: 1e6, m: 1e6, bn: 1e9, billion: 1e9, b: 1e9 };

/** Every number, share, time and date in a text. `m` and `b` are millions and billions only after a currency ("3m" is three minutes). */
export function figuresIn(text: string): FigureToken[] {
  const out: FigureToken[] = [];
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(text); m; m = TOKEN.exec(text)) {
    let raw = m[0];
    const [, date, time, money, whole = "", part = "", word, letter, percent] = m;
    const base = { at: m.index, value: 0, unit: 0 };
    if (date) { out.push({ ...base, kind: "date", key: date, end: m.index + raw.length, text: raw }); continue; }
    if (time) { out.push({ ...base, kind: "time", key: time.padStart(time.length + (time.indexOf(":") === 1 ? 1 : 0), "0"), end: m.index + raw.length, text: raw }); continue; }
    const scale = word ?? (money ? letter : undefined);
    // "3m" with no currency: the letter is not part of the figure.
    if (letter && !money) raw = raw.slice(0, raw.toLowerCase().lastIndexOf(letter.toLowerCase())).trimEnd();
    const times = scale ? TIMES[scale.toLowerCase()] ?? 1 : 1;
    const value = Number(whole.replace(/,/g, "") + part) * times;
    if (!Number.isFinite(value)) continue;
    const unit = times / 10 ** Math.max(0, part.length - 1);
    out.push({ at: m.index, end: m.index + raw.length, text: raw, value, unit, key: String(value), kind: percent ? "percent" : "number" });
  }
  return out;
}

/** A figure worth checking: a bare 0 to 9 stands in almost anything, and a bare year is a date rather than a finding. */
export function worthChecking(t: FigureToken): boolean {
  if (t.kind !== "number") return true;
  const bare = /^\d+$/.test(t.text);
  return !(bare && (t.value < 10 || (t.text.length === 4 && t.value >= 1900 && t.value < 2100)));
}

/** The same figure: the same words for a time or date, else the same value to the places the answer gives ("48.2k" is 48,213). */
export function sameFigure(a: FigureToken, s: FigureToken): boolean {
  if (a.kind !== s.kind) return false;
  if (a.kind === "time") return a.key === s.key || s.key.startsWith(`${a.key}:`);
  if (a.kind === "date") return a.key === s.key;
  if (a.key === s.key) return true;
  return a.unit < Math.abs(a.value) * 0.06 && Math.abs(Math.round(s.value / a.unit) * a.unit - a.value) < a.unit / 1e6;
}
