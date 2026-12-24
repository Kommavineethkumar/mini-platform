// Dates written in several ways in one column. Only a date that can be read one way is written anew: "2026-04-03", "3 Apr 2026" and
// "25/04/2026" are certain, 3/4/2026 is not, whatever the others in its column look like, and neither is the century of "3 Apr 45".
// The way most of them have wins. The time of day goes along as it was written. Pure.
import { readWhen } from "../file/values";
import { clean } from "./clean";

export interface Dates { mended: { word: number; to: string }[]; unclear: number[]; /** Some can only be day first and others only month first, so those that can be both are read by guess. */ clash: boolean; ways: number }

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const CLOCK = /(?:T|[ ,]+)\d{1,2}:\d{2}.*$/i;

interface Seen {
  /** The way it is written, without what the day itself brings along (a second figure, capitals). */
  form: string;
  /** Read for certain, as the ms of its day. */
  day: number | null;
  /** Two figures were written, and the ms above takes them for 20.. */
  short: boolean;
  order: "dm" | "md" | "both" | "";
  /** Whether a single figure has a nought before it; null where both have two anyway. */
  padded: boolean | null;
  clock: string;
}
const at = (y: number, m: number, d: number): number | null => { const t = Date.UTC(y, m - 1, d), back = new Date(t); return m >= 1 && m <= 12 && back.getUTCDate() === d && back.getUTCMonth() === m - 1 ? t : null; };
const padding = (a: string, b: string): boolean | null => ([a, b].some((x) => x.length === 1) ? false : [a, b].some((x) => x.startsWith("0")) ? true : null);

export function seen(cell: string): Seen | null {
  const s = clean(cell);
  if (!readWhen(s)) return null;
  const clock = CLOCK.exec(s)?.[0] ?? "", date = s.slice(0, s.length - clock.length);
  let m = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/.exec(date);
  if (m) return { form: `ymd ${m[2]}`, day: at(+(m[1] ?? 0), +(m[3] ?? 0), +(m[4] ?? 0)), short: false, order: "", padded: padding(m[3] ?? "", m[4] ?? ""), clock };
  m = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})$/.exec(date);
  if (m) {
    const [, a = "", sep = "", b = "", year = ""] = m, short = year.length === 2, y = short ? 2000 + +year : +year, form = `dmy ${sep} ${year.length}`, padded = padding(a, b);
    // Points stand between day, month and year in that order wherever they are used.
    const dm = at(y, +b, +a), md = sep === "." ? null : at(y, +a, +b), ymd = short && sep !== "." ? at(2000 + +a, +b, +year) : null;
    const ways = new Set([dm, md, ymd].filter((t) => t !== null)), order = dm !== null && md !== null && dm !== md ? "both" : dm === md ? "" : dm !== null ? "dm" : "md";
    return { form, day: ways.size === 1 ? [...ways][0] ?? null : null, short, order: ways.size > 1 && order !== "both" ? "" : order, padded, clock };
  }
  m = /^(\d{1,2})([- /])([a-z]{3,9})(\.?,?)([- /])(\d{4}|\d{2})$/i.exec(date);
  if (m) { const t = readWhen(date)?.day ?? null, year = m[6] ?? "", short = year.length === 2; return { form: `d${m[2]}${(m[3] ?? "").length > 3 ? "LONG" : "MON"}${m[4]}${m[5]}${year.length}`, day: named(t, year), short, order: "", padded: padding(m[1] ?? "", "10"), clock }; }
  m = /^([a-z]{3,9})(\.?) (\d{1,2})(,?) (\d{4})$/i.exec(date);
  if (m) return { form: `${(m[1] ?? "").length > 3 ? "LONG" : "MON"}${m[2]} d${m[4]} 4`, day: readWhen(date)?.day ?? null, short: false, order: "", padded: padding(m[3] ?? "", "10"), clock };
  return null;
}
/** With two figures for the year, as if they were of this century: `datesIn` asks the other dates whether they are. */
const named = (t: number | null, year: string): number | null => { if (t === null || year.length === 4) return t; const d = new Date(t); return at(2000 + +year, d.getUTCMonth() + 1, d.getUTCDate()); };

function write(form: string, order: "dm" | "md", padded: boolean, t: number): string {
  const d = new Date(t), y = d.getUTCFullYear(), m = d.getUTCMonth(), two = (n: number): string => (padded ? String(n).padStart(2, "0") : String(n)), day = two(d.getUTCDate()), month = two(m + 1);
  if (form.startsWith("ymd ")) return [y, month, day].join(form.slice(4));
  if (form.startsWith("dmy ")) { const [, sep = "/"] = form.split(" "); return [...(order === "md" ? [month, day] : [day, month]), y].join(sep); }
  return form.replace(/LONG|MON|d|4$/g, (part) => (part === "LONG" ? LONG[m] : part === "MON" ? SHORT[m] : part === "d" ? day : String(y)) ?? "");
}

export async function datesIn(list: readonly string[], counts: ArrayLike<number>, turn?: () => Promise<void>): Promise<Dates | null> {
  const all: (Seen | null)[] = [], forms = new Map<string, { rows: number; padded: number; bare: number }>();
  let dm = 0, md = 0, filled = 0, read = 0, first = Number.POSITIVE_INFINITY, last = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < list.length; i++) {
    const s = seen(list[i] ?? ""), n = counts[i] ?? 0;
    all.push(s);
    if (turn && (i & 255) === 255) await turn();
    if (list[i]?.trim()) filled += n;
    if (!s) continue;
    read += n;
    let f = forms.get(s.form);
    if (!f) { f = { rows: 0, padded: 0, bare: 0 }; forms.set(s.form, f); }
    f.rows += n;
    if (s.padded) f.padded += n; else if (s.padded === false) f.bare += n;
    if (s.order === "dm" && !s.form.includes(".")) dm += n; else if (s.order === "md") md += n;
    if (s.day !== null && !s.short) { const y = new Date(s.day).getUTCFullYear(); first = Math.min(first, y); last = Math.max(last, y); }
  }
  const clash = dm > 0 && md > 0;
  if ((forms.size < 2 && !clash) || read < filled * 0.9) return null;
  // The century is only known where the other dates of the column are around the same time.
  const sure = (s: Seen): number | null => { if (s.day === null || !s.short) return s.day; const y = new Date(s.day).getUTCFullYear(); return y >= first - 1 && y <= last + 1 && y - 100 < first - 1 ? s.day : null; };
  // A year of two figures says less than one of four, so nothing is written that way anew.
  const target = [...forms].filter(([form]) => !form.endsWith("2")).filter(([form]) => !form.startsWith("dmy ") || form.includes(".") || (dm > 0) !== (md > 0)).sort((a, b) => b[1].rows - a[1].rows)[0];
  const out: Dates = { mended: [], unclear: [], clash, ways: forms.size };
  for (const [i, s] of all.entries()) {
    if (turn && (i & 255) === 255) await turn();
    if (!s) continue;
    if (s.form === target?.[0]) continue;
    // In the way it is written now it says as much as it did: only a date that would be read in two ways is worth a word.
    const day = sure(s);
    if (day === null) { if (s.order === "both" || s.day === null) out.unclear.push(i); continue; }
    if (!target) continue;
    const to = write(target[0], md > 0 && !target[0].includes(".") ? "md" : "dm", target[1].padded >= target[1].bare, day) + s.clock;
    if (to !== list[i]) out.mended.push({ word: i, to });
  }
  return out.mended.length || (clash && out.unclear.length) ? out : null;
}
