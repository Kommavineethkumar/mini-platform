// Names from what is inside (Labs): days and times, read from text, from a name or from a photo, and written the way a folder
// writes them. Pure. A day that could be read two ways (03/04/2026) is not read at all.

export interface Day { y: number; m: number; d: number }
export interface Time { h: number; min: number; s: number }
export interface FoundDay { day: Day; at: number; length: number }

/** How a folder writes its days: "2026-03-14", "14.03.2026", "20260314", or only the month, "2026-03". */
export interface DayForm { order: "ymd" | "dmy" | "mdy" | "ym"; sep: string }
export const ISO: DayForm = { order: "ymd", sep: "-" };

export function realDay(y: number, m: number, d: number): Day | undefined {
  if (!(y >= 1900 && y <= 2099 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return undefined;
  return new Date(Date.UTC(y, m - 1, d)).getUTCDate() === d ? { y, m, d } : undefined;
}
export const realTime = (h: number, min: number, s: number): Time | undefined => h >= 0 && h < 24 && min >= 0 && min < 60 && s >= 0 && s < 60 ? { h, min, s } : undefined;

let months: Map<string, number> | undefined;
/** Month names in the languages Mini meets most, asked of the browser rather than listed here; short ones in English. */
/** Which month a word is, in the languages names are often written in. */
export function monthOf(word: string): number | undefined {
  if (!months) {
    months = new Map();
    for (const lang of ["en", "es", "fr", "de", "it", "pt", "nl"]) for (let m = 0; m < 12; m++) {
      const when = new Date(Date.UTC(2024, m, 15));
      months.set(new Intl.DateTimeFormat(lang, { month: "long", timeZone: "UTC" }).format(when).toLowerCase(), m + 1);
      if (lang === "en") months.set(new Intl.DateTimeFormat(lang, { month: "short", timeZone: "UTC" }).format(when).toLowerCase().slice(0, 3), m + 1);
    }
    months.set("sept", 9);
  }
  return months.get(word.toLowerCase());
}

/** The first day written in `text`. Lines come cut to a sane length by the caller. */
export function findDay(text: string): FoundDay | undefined {
  const found: FoundDay[] = [];
  const add = (m: RegExpExecArray | null, day: (m: RegExpExecArray) => Day | undefined) => { const got = m && day(m); if (m && got) found.push({ day: got, at: m.index, length: m[0].length }); };
  add(/(?<![\d.])(\d{4})([-/._])(\d{1,2})\2(\d{1,2})(?![\d])/.exec(text), (m) => realDay(+(m[1] ?? 0), +(m[3] ?? 0), +(m[4] ?? 0)));
  add(/(?<!\d)(\d{1,2})(?:st|nd|rd|th|\.|º)?[ -](?:de |of )?(\p{L}{3,12})\.?,?[ -](?:de |del )?(\d{4})(?!\d)/iu.exec(text), (m) => realDay(+(m[3] ?? 0), monthOf(m[2] ?? "") ?? 0, +(m[1] ?? 0)));
  add(/(?<!\p{L})(\p{L}{3,12})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})(?!\d)/iu.exec(text), (m) => realDay(+(m[3] ?? 0), monthOf(m[1] ?? "") ?? 0, +(m[2] ?? 0)));
  add(/(?<![\d.])(\d{1,2})([/.-])(\d{1,2})\2(\d{4})(?!\d)/.exec(text), (m) => {
    const a = +(m[1] ?? 0), b = +(m[3] ?? 0), y = +(m[4] ?? 0);
    return a === b || a > 12 ? realDay(y, b, a) : b > 12 ? realDay(y, a, b) : undefined;
  });
  return found.sort((a, b) => a.at - b.at)[0];
}

export interface NameDay extends FoundDay { time?: Time; /** Written with nothing between its parts, as cameras do. */ packed: boolean }

/** The day (and time) in a file's name: "Scan_2026-03-14", "PXL_20260314_103211". */
export function dayInName(stem: string): NameDay | undefined {
  const m = /(?<!\d)(\d{4})([-_. ]?)(\d{2})\2(\d{2})(?!\d{1,2}(?!\d))(?:(?:[-_ T]|(?: at ))?(\d{2})([-_.:]?)(\d{2})(?:\6(\d{2}))?(?!\d(?!\d\d)))?/i.exec(stem);
  if (m) {
    const day = realDay(+(m[1] ?? 0), +(m[3] ?? 0), +(m[4] ?? 0)), time = m[5] ? realTime(+m[5], +(m[7] ?? 0), +(m[8] ?? 0)) : undefined;
    if (day) return { day, at: m.index, length: m[5] && !time ? m[0].length - m[5].length - (m[7] ?? "").length : m[0].length, packed: !m[2], ...(time ? { time } : {}) };
  }
  const written = findDay(stem);
  return written && { ...written, packed: false };
}

const two = (n: number) => String(n).padStart(2, "0");
export function writeDay({ y, m, d }: Day, { order, sep }: DayForm): string {
  const parts = order === "ymd" ? [y, two(m), two(d)] : order === "ym" ? [y, two(m)] : order === "dmy" ? [two(d), two(m), y] : [two(m), two(d), y];
  return parts.join(sep);
}
/** "10.32", or "10.32.11" where two would be the same: a colon cannot be in a file's name. */
export const writeTime = ({ h, min, s }: Time, seconds: boolean) => `${two(h)}.${two(min)}${seconds ? `.${two(s)}` : ""}`;
