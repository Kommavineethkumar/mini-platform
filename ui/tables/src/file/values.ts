// Reading one written cell: is it a number, a date, a yes or a no? Pure, and shared by CSV files, workbooks and what a person types.

export interface Num {
  n: number;
  decimals: number;
  /** What stands beside it, without spaces: "$", "%", "kg", or "". */
  sign: string;
  /** The same as written, with its space: "₹ ", " kg". */
  form: string;
  before: boolean;
  /** A unit such as "kg", not a currency or a percent sign. */
  unit: boolean;
}

const CODES = "USD|EUR|GBP|INR|JPY|CNY|AUD|CAD|NZD|SGD|HKD|CHF|SEK|NOK|DKK|PLN|CZK|HUF|RON|TRY|ILS|AED|SAR|QAR|ZAR|NGN|KES|EGP|BRL|MXN|ARS|CLP|COP|KRW|TWD|THB|IDR|MYR|PHP|VND|PKR|BDT|LKR|NPR";
const MONEY = `(?:US|CA|AU|NZ|HK|SG|NT|[RACS])?\\$|[€£¥₹₩₽₺₫₪฿₴₦₱₨₵₡₲₸₮₼₾]|Rs\\.?|kr\\.?|zł|Kč|Ft|${CODES}`;
// Only units that are certain: "12 Main" and seat "12A" are not amounts. "k" is left out, as it changes the number.
const UNIT = "°C|°F|°|kg|mg|g|lbs?|oz|km|cm|mm|mi|m|ft|in|ml|l|L|hrs?|h|mins?|secs?|ms|s|TB|GB|MB|KB|kWh|kW|W|px|pt|pcs|km/h|mph|hours|minutes|days|bps|kcal|cal";
const number = (group: string, point: string): RegExp => new RegExp(
  `^([-+]?)((?:${MONEY})\\s?)?([-+]?)(\\d{1,3}(?:${group}\\d{2,3})*${group}\\d{3}|\\d{1,3}(?:[ \\u00a0\\u202f'’]\\d{3})+|\\d+)?(?:${point}(\\d+))?([eE][-+]?\\d{1,3})?(\\s?(?:%|${MONEY}|${UNIT}))?$`, "u");
const POINT = number(",", "\\."), COMMA = number("\\.", ",");
const IS_UNIT = new RegExp(`^(?:${UNIT})$`, "u");

/**
 * A cell as a number: "1,250.40", "$12", "(30)", "4.5%", "12 kg". Null for text, and for codes such as "00731" or a 16-digit
 * number. With `comma` it is read as much of Europe writes it: "1.250,40".
 */
export function readNumber(cell: string, comma = false): Num | null {
  let s = cell.trim();
  if (!s || s.length > 40) return null;
  if (s.includes("\u2212")) s = s.replace("\u2212", "-");
  const owed = s.charCodeAt(0) === 40 && s.endsWith(")");
  if (owed) s = s.slice(1, -1).trim();
  const m = (comma ? COMMA : POINT).exec(s);
  if (!m) return null;
  const [, sign, prefix, sign2, whole, fraction, power, suffix] = m;
  if ((whole === undefined && fraction === undefined) || (sign && sign2) || (prefix && suffix) || (owed && (sign || sign2))) return null;
  const digits = (whole ?? "0").replace(/\D/g, "");
  if ((digits.charCodeAt(0) === 48 && digits.length > 1) || digits.length > 15) return null;
  const n = Number(`${digits}${fraction ? `.${fraction}` : ""}${power ?? ""}`);
  if (!Number.isFinite(n)) return null;
  const minus = owed || (sign || sign2) === "-", form = prefix ?? suffix ?? "", bare = form.trim();
  return { n: minus && n ? -n : n, decimals: Math.max(0, (fraction?.length ?? 0) - Number(power?.slice(1) ?? 0)), sign: bare, form, before: !!prefix, unit: bare !== "" && IS_UNIT.test(bare) };
}

/**
 * Figures that name something and only read as a number: "+919876543210" loses its plus as one, and batch "12E4" becomes 120000.
 * In a column that is not added up, a country's code ("+91") is one of them too. A file that keeps numbers holds these as text.
 */
export function onlyWritten(cell: string, adds = true): boolean {
  const s = cell.trim();
  return /^\d+e\d+$/i.test(s) || (adds ? /^\+\d{10,}$/ : /^\+\d+$/).test(s);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const FULL = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const monthOf = (word: string): number => { const w = word.toLowerCase(), i = MONTHS.indexOf(w.slice(0, 3)); return i >= 0 && (w.length === 3 || w === "sept" || FULL[i] === w) ? i + 1 : 0; };
// The zone, if one is written, is read past and never applied: the clock as written is what the person sees.
const CLOCK = "(?:(?:T|[ ,]+)(\\d{1,2}):(\\d{2})(?::(\\d{2})(?:[.,]\\d+)?)?\\s*([ap]m)?\\s*(?:Z|UTC|GMT|[-+]\\d{2}:?\\d{2})?)?";
const YMD = new RegExp(`^(\\d{4})[-/.](\\d{1,2})[-/.](\\d{1,2})${CLOCK}$`, "i");
const SHORT = new RegExp(`^(\\d{1,2})([-/.])(\\d{1,2})\\2(\\d{4}|\\d{2})${CLOCK}$`, "i");
const DAY_MONTH = new RegExp(`^(?:[a-z]{3,9},? )?(\\d{1,2})(?:st|nd|rd|th)?[- /]([a-z]{3,9})\\.?,?[- /](\\d{4}|\\d{2})${CLOCK}$`, "i");
const MONTH_DAY = new RegExp(`^(?:[a-z]{3,9},? )?([a-z]{3,9})\\.? (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})${CLOCK}$`, "i");

export interface When {
  /** Read with the day first, and with the month first. The same for any date that can only be read one way. */
  day: number | null;
  month: number | null;
  timed: boolean;
}

const build = (year: string, month: number, date: string, h?: string, mi?: string, s?: string, half?: string): number | null => {
  let y = Number(year), hour = Number(h ?? 0);
  // Two figures of a year split as Excel splits them: 29 is 2029, 30 is 1930.
  if (year.length === 2) y += y < 30 ? 2000 : 1900;
  if (half) { if (hour < 1 || hour > 12) return null; hour = (hour % 12) + (half.toLowerCase() === "pm" ? 12 : 0); }
  const minute = Number(mi ?? 0), second = Number(s ?? 0), d = Number(date);
  if (!month || month > 12 || hour > 23 || minute > 59 || second > 59) return null;
  const t = Date.UTC(y, month - 1, d, hour, minute, second), back = new Date(t);
  return back.getUTCDate() === d && back.getUTCMonth() === month - 1 ? t : null;
};

/** A cell as a day, with a time of day if it carries one. Null for anything else, such as "2026" or "March". */
export function readWhen(cell: string): When | null {
  const s = cell.trim();
  if (s.length < 6 || s.length > 48) return null;
  const c = s.charCodeAt(0);
  if (c >= 48 && c <= 57) {
    let m = YMD.exec(s);
    if (m) { const t = build(m[1], Number(m[2]), m[3], m[4], m[5], m[6], m[7]); return t === null ? null : { day: t, month: t, timed: m[4] !== undefined }; }
    m = SHORT.exec(s);
    if (m) {
      // "1.2.10" is a version; a day written short with points has two figures each.
      if (m[2] === "." && m[4].length === 2 && (m[1].length < 2 || m[3].length < 2)) return null;
      const day = build(m[4], Number(m[3]), m[1], m[5], m[6], m[7], m[8]);
      const month = m[2] === "." ? day : build(m[4], Number(m[1]), m[3], m[5], m[6], m[7], m[8]);
      return day === null && month === null ? null : { day, month, timed: m[5] !== undefined };
    }
  }
  let m = DAY_MONTH.exec(s);
  if (m) { const t = build(m[3], monthOf(m[2]), m[1], m[4], m[5], m[6], m[7]); return t === null ? null : { day: t, month: t, timed: m[4] !== undefined }; }
  m = MONTH_DAY.exec(s);
  if (!m) return null;
  const t = build(m[3], monthOf(m[1]), m[2], m[4], m[5], m[6], m[7]);
  return t === null ? null : { day: t, month: t, timed: m[4] !== undefined };
}
/** The same, as one time: `dayFirst` settles 03/04/2026. */
export const readDate = (cell: string, dayFirst: boolean): number | null => { const w = readWhen(cell); return w ? (dayFirst ? w.day : w.month) : null; };

/** A time of day or a length of time as a share of a day: "14:30", "2:30 pm", "26:15:00". */
export function readClock(cell: string): number | null {
  const m = /^(\d{1,4}):(\d{2})(?::(\d{2}))?\s*([ap]m)?$/i.exec(cell.trim());
  if (!m || Number(m[2]) > 59 || Number(m[3] ?? 0) > 59) return null;
  let h = Number(m[1]);
  if (m[4]) { if (h < 1 || h > 12) return null; h = (h % 12) + (m[4].toLowerCase() === "pm" ? 12 : 0); }
  return (h * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0)) / 86_400;
}

const YES_NO: Readonly<Record<string, number>> = Object.assign(Object.create(null) as Record<string, number>, { yes: 1, no: 0, true: 1, false: 0, y: 1, n: 0 });
export const readYesNo = (cell: string): number | null => { const s = cell.trim(); return s.length > 5 ? null : YES_NO[s.toLowerCase()] ?? null; };

/** What people and programs write for "nothing here". Such a cell says nothing about what its column holds. */
export const saysNothing = (s: string): boolean => /^(?:[-–—.?]+|n\/?a|null|nil|nan|#(?:n\/a|ref!|div\/0!|value!|name\?|num!|null!|spill!|calc!|field!|getting_data))$/i.test(s);

export const hasDigit = (s: string): boolean => { for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c >= 48 && c <= 57) return true; } return false; };

/** 03/04/2026 where this person lives: day first, or month first? */
export function localDayFirst(): boolean {
  try {
    const parts = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "numeric", year: "numeric" }).formatToParts(new Date(2026, 1, 3)).map((p) => p.type);
    return parts.indexOf("day") < parts.indexOf("month");
  } catch { return true; }
}
