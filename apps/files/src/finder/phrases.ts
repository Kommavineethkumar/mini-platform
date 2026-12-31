// Find a file (Labs): what a plain phrase says about a file. "pdf from last week", "pictures over 5 MB", "spreadsheet invoice march".
// It understands only what is certain and leaves the rest as words to find. What it took is told with its place in the text, so it can
// be shown and taken back. Words in quotes are always words.
import { backFrom, dateOrder, dayAt, midnight, shortDay, spanWords, unitSpan, type Clock, type Span, type Unit } from "./dates";
import { MB, type KindPick, type Size, type When, type Word } from "./model";
import { fold } from "./words";

export type Part = "kind" | "when" | "size";
export interface Taken { part: Part; from: number; to: number }
export interface Phrase { words: Word[]; kinds: KindPick[]; when?: When; size?: Size; taken: Taken[] }

interface Token { text: string; raw: string; from: number; to: number; quoted?: true }
/** Marks around a word that are not part of it. */
const EDGE = /^[\s,.;:!?()[\]{}…]+|[\s,;:!?()[\]{}…]+$|\.+$/g;
const OPEN = "\"“„«", CLOSE: Record<string, string> = { "\"": "\"", "“": "”", "„": "“”", "«": "»" };
function tokens(text: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text.charAt(i);
    if (/\s/.test(c)) { i++; continue; }
    if (OPEN.includes(c)) {
      // A quote that is not closed yet holds what is typed so far.
      let end = i + 1;
      while (end < text.length && !(CLOSE[c] ?? c).includes(text.charAt(end))) end++;
      const inside = text.slice(i + 1, end).replace(/\s+/g, " ").trim();
      if (inside) out.push({ text: fold(inside), raw: inside, from: i, to: Math.min(text.length, end + 1), quoted: true });
      i = end + 1;
      continue;
    }
    let end = i;
    while (end < text.length && !/\s/.test(text.charAt(end)) && !OPEN.includes(text.charAt(end))) end++;
    const whole = text.slice(i, end);
    // ".psd" keeps its dot; so does "3.4.2026" inside.
    const raw = /^\.[a-z0-9]{1,5}[,;:!?]*$/i.test(whole) ? whole.replace(/[,;:!?]+$/, "") : whole.replace(EDGE, "");
    if (raw) out.push({ text: fold(raw), raw, from: i, to: end });
    i = end;
  }
  return out;
}

// ---- kinds
const KIND_WORDS: Record<string, KindPick> = {
  document: "document", documents: "document", doc: ".docx", docs: "document",
  spreadsheet: "sheet", spreadsheets: "sheet", presentation: "slides", presentations: "slides", slides: "slides", slideshow: "slides",
  picture: "picture", pictures: "picture", photo: "picture", photos: "picture", image: "picture", images: "picture",
  video: "video", videos: "video", movie: "video", movies: "video", audio: "sound", song: "sound", songs: "sound",
  excel: ".xlsx", powerpoint: ".pptx", powerpoints: ".pptx", jpeg: ".jpg", jpegs: ".jpg", xls: ".xlsx", ppt: ".pptx", htm: ".html", heif: ".heic", tiff: ".tif",
  zip: "zip", zips: "zip",
};
for (const e of "pdf docx xlsx csv pptx jpg png gif svg heic webp psd mp3 wav m4a mp4 mov txt rtf epub html json tif".split(" ")) { KIND_WORDS[e] ??= `.${e}`; KIND_WORDS[`${e}s`] ??= `.${e}`; }
/** Two or three words that are certain only together. */
const KIND_PAIRS: Record<string, KindPick> = {
  "word document": ".docx", "word documents": ".docx", "word doc": ".docx", "word docs": ".docx", "word file": ".docx", "word files": ".docx",
  "text file": ".txt", "text files": ".txt", "sound file": "sound", "sound files": "sound", "sound recording": "sound", "sound recordings": "sound", "music file": "sound", "music files": "sound",
  "code file": "code", "code files": "code", "source code": "code", "slide deck": "slides", "slide decks": "slides", "markdown file": ".md", "markdown files": ".md",
  "excel spreadsheet": ".xlsx", "excel spreadsheets": ".xlsx", "excel sheet": ".xlsx", "excel sheets": ".xlsx", "powerpoint presentation": ".pptx", "powerpoint presentations": ".pptx", "powerpoint slides": ".pptx",
  "compressed file": "zip", "compressed files": "zip",
};
const FILE_WORD = /^(files?|documents?|docs?)$/;
const NOT = new Set(["not", "no", "without", "except", "non"]);

type Took<T> = { n: number; is: T } | undefined;
function kindAt(t: readonly Token[], i: number): Took<KindPick> {
  const a = t[i], b = t[i + 1];
  if (!a || a.quoted) return undefined;
  const pair = b && !b.quoted ? KIND_PAIRS[`${a.text} ${b.text}`] : undefined;
  if (pair) return { n: 2, is: pair };
  const dotted = /^\.([a-z0-9]{1,5})$/.exec(a.text)?.[1];
  const is = dotted ? (KIND_WORDS[dotted]?.startsWith(".") ? KIND_WORDS[dotted] : `.${dotted}` as const) : Object.hasOwn(KIND_WORDS, a.text) ? KIND_WORDS[a.text] : undefined;
  if (!is) return undefined;
  const wide = is.startsWith(".") || is === "zip" ? FILE_WORD : /^files?$/;
  return { n: b && !b.quoted && wide.test(b.text) ? 2 : 1, is };
}

// ---- sizes
const UNITS: Record<string, number> = { b: 1, byte: 1, bytes: 1, kb: 1024, kib: 1024, kilobyte: 1024, kilobytes: 1024, mb: MB, mib: MB, meg: MB, megs: MB, megabyte: MB, megabytes: MB, gb: 1024 * MB, gib: 1024 * MB, gig: 1024 * MB, gigs: 1024 * MB, gigabyte: 1024 * MB, gigabytes: 1024 * MB };
const UNIT_NAME = (bytes: number) => bytes === 1 ? "B" : bytes === 1024 ? "KB" : bytes === MB ? "MB" : "GB";
const numberOf = (text: string): number | undefined => /^\d{1,7}([.,]\d{1,3})?$/.test(text) ? Number(text.replace(",", ".")) : undefined;
interface Amount { n: number; bytes: number; words: string; unit: number }
function amountAt(t: readonly Token[], i: number, unit?: number): Amount | undefined {
  const a = t[i];
  if (!a || a.quoted) return undefined;
  const joined = /^(\d[\d.,]*)([a-z]+)$/.exec(a.text), figure = joined?.[1] ?? a.text;
  const value = numberOf(figure), next = t[i + 1];
  if (value === undefined) return undefined;
  const own = joined ? UNITS[joined[2] ?? ""] : next && !next.quoted ? UNITS[next.text] : undefined;
  if (joined && !own) return undefined;
  const of = own ?? unit;
  return of ? { n: joined || !own ? 1 : 2, bytes: value * of, unit: of, words: `${figure} ${UNIT_NAME(of)}` } : undefined;
}
const MORE = [["more", "than"], ["bigger", "than"], ["larger", "than"], ["greater", "than"], ["at", "least"], ["over"], ["above"], [">"], [">="]];
const LESS = [["less", "than"], ["smaller", "than"], ["at", "most"], ["up", "to"], ["under"], ["below"], ["<"], ["<="]];
const NEAR = [["about"], ["around"], ["roughly"], ["approximately"], ["~"]];
const starts = (t: readonly Token[], i: number, all: readonly string[][]): number => all.find((words) => words.every((w, k) => t[i + k]?.text === w && !t[i + k]?.quoted))?.length ?? 0;
function sizeAt(t: readonly Token[], i: number): Took<Size> {
  const sign = /^([<>~])=?(\d.*)$/.exec(t[i]?.text ?? "");
  if (sign && !t[i]?.quoted) {
    const rest = [{ ...t[i], text: sign[2] ?? "" } as Token, ...t.slice(i + 1, i + 2)], amount = amountAt(rest, 0);
    if (amount) return { n: amount.n, is: sizeOf(sign[1] === ">" ? "more" : sign[1] === "<" ? "less" : "near", amount) };
  }
  if (t[i]?.text === "between" && !t[i]?.quoted) {
    // "between 1 and 5 MB": the unit may stand at the end only.
    for (const step of [1, 2]) {
      if (t[i + 1 + step]?.text !== "and") continue;
      const b = amountAt(t, i + 2 + step), a = b && amountAt(t, i + 1, b.unit);
      if (a && b && a.n === step) { const [lo, hi] = a.bytes <= b.bytes ? [a, b] : [b, a]; return { n: 2 + step + b.n, is: { min: lo.bytes, max: hi.bytes + 1, label: `${lo.words} to ${hi.words}` } }; }
    }
    return undefined;
  }
  for (const [way, all] of [["more", MORE], ["less", LESS], ["near", NEAR]] as const) {
    const n = starts(t, i, all), amount = n ? amountAt(t, i + n) : undefined;
    if (amount) return { n: n + amount.n, is: sizeOf(way, amount) };
  }
  return undefined;
}
const sizeOf = (way: "more" | "less" | "near", { bytes, words }: Amount): Size =>
  way === "more" ? { min: bytes, label: `Over ${words}` } : way === "less" ? { max: bytes, label: `Under ${words}` } : { min: Math.floor(bytes * 0.8), max: Math.ceil(bytes * 1.25), label: `About ${words}` };

// ---- dates
/** A stretch of time that was named. `soft`: these words may just as well stand in the file's name. */
interface Named { n: number; span: Span; label: string; soft?: true }
interface Lexicon { months: Map<string, number>; shortMonths: Map<string, number>; weekdays: Map<string, number>; said: { words: string[]; unit: Unit; back: number }[]; order: string }
const EN = "en-US";
const LEXICONS = new Map<string, Lexicon>();
function lexicon(locale: string | undefined): Lexicon {
  const key = locale ?? "", had = LEXICONS.get(key);
  if (had) return had;
  const out: Lexicon = { months: new Map(), shortMonths: new Map([["sept", 9]]), weekdays: new Map(), said: [], order: dateOrder(locale) };
  const split = (text: string) => tokens(text).map((x) => x.text);
  for (const at of new Set([EN, locale ?? EN])) try {
    const name = (options: Intl.DateTimeFormatOptions, date: Date) => fold(new Intl.DateTimeFormat(at, options).format(date)).replace(/\.$/, "");
    for (let m = 0; m < 12; m++) {
      const date = new Date(2024, m, 15);
      // Some languages say a month another way beside a day ("3 марта"), so both ways are known.
      for (const word of [name({ month: "long" }, date), ...new Intl.DateTimeFormat(at, { month: "long", day: "numeric" }).formatToParts(date).flatMap((p) => p.type === "month" ? fold(p.value) : [])]) if (/^\p{L}+$/u.test(word)) out.months.set(word, m + 1);
      const short = name({ month: "short" }, date);
      if (/^\p{L}{2,}$/u.test(short) && !out.months.has(short)) out.shortMonths.set(short, m + 1);
    }
    for (let d = 0; d < 7; d++) { const word = name({ weekday: "long" }, new Date(2024, 0, 1 + d)); if (/^\p{L}+$/u.test(word)) out.weekdays.set(word, d + 1); }
    const said = new Intl.RelativeTimeFormat(at, { numeric: "auto" });
    for (const unit of ["day", "week", "month", "year"] as const) for (const back of [0, 1]) {
      const words = split(said.format(-back, unit));
      if (words.length && !words.some((w) => /\d/.test(w))) out.said.push({ words, unit, back });
    }
  } catch { /* A locale this device does not know: English still is. */ }
  for (const word of ["past", "previous"]) for (const unit of ["month", "year", "week"] as const) if (word === "previous") out.said.push({ words: [word, unit], unit, back: 1 });
  LEXICONS.set(key, out);
  return out;
}
const SAID_LABEL: Record<Unit, [string, string]> = { day: ["Today", "Yesterday"], week: ["This week", "Last week"], month: ["This month", "Last month"], year: ["This year", "Last year"] };
const COUNTS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const unitOf = (word: string | undefined): Unit | undefined => /^(day|week|month|year)s?$/.exec(word ?? "")?.[1] as Unit | undefined;
const many = (n: number, unit: Unit) => `${n} ${unit}${n === 1 ? "" : "s"}`;
const yearOf = (text: string | undefined, clock: Clock): number | undefined => {
  if (!text || !/^(19[89]\d|20\d\d)$/.test(text)) return undefined;
  const year = Number(text);
  return year <= new Date(clock.now).getFullYear() ? year : undefined;
};
const monthSpan = (year: number, month: number): Span => ({ from: new Date(year, month - 1, 1).getTime(), to: new Date(year, month, 1).getTime() });
const daySpan = (at: number): Span => ({ from: at, to: midnight(at, 1) });

function namedAt(t: readonly Token[], i: number, clock: Clock, led: boolean): Named | undefined {
  const a = t[i], word = (k: number) => t[i + k]?.quoted ? undefined : t[i + k]?.text;
  if (!a || a.quoted) return undefined;
  const lex = lexicon(clock.locale);
  const thisYear = new Date(clock.now).getFullYear();

  // "today", "last week", and the same in the person's own language.
  let said: Lexicon["said"][number] | undefined;
  for (const s of lex.said) if (s.words.every((w, k) => word(k) === w) && s.words.length > (said?.words.length ?? 0)) said = s;
  if (said) return { n: said.words.length, span: unitSpan(said.unit, said.back, clock), label: SAID_LABEL[said.unit][said.back === 1 ? 1 : 0] };
  if (word(0) === "last" && word(1) === "night") return { n: 2, span: { from: midnight(clock.now, -1), to: midnight(clock.now, 1) }, label: "Since yesterday" };

  // "last 3 days", "past month"
  if (word(0) === "last" || word(0) === "past") {
    const counted = word(1) !== undefined && /^\d{1,3}$/.test(word(1) ?? "") ? Number(word(1)) : COUNTS[word(1) ?? ""];
    const few = word(1) === "few" ? 3 : word(1) === "couple" ? 2 : undefined;
    const skip = word(1) === "couple" && word(2) === "of" ? 3 : 2;
    const n = counted ?? few, unit = unitOf(word(n === undefined ? 1 : few ? skip : 2));
    if (unit && n !== undefined && n > 0) return { n: (few ? skip : 2) + 1, span: { from: backFrom(clock, n, unit) }, label: few && word(1) === "few" ? `Last few ${unit}s` : `Last ${many(n, unit)}` };
    if (unit && word(0) === "past" && word(1) === unit) return { n: 2, span: { from: backFrom(clock, 1, unit) }, label: `Last ${unit === "day" ? "24 hours" : many(1, unit)}` };
    const day = word(0) === "last" ? lex.weekdays.get(word(1) ?? "") : undefined;
    if (day) return { n: 2, ...weekday(day, clock, true) };
  }
  // "3 weeks ago", "a few weeks ago": about then, since nobody counts exactly.
  {
    let k = 0, about = false;
    if (word(k) === "about" || word(k) === "around" || word(k) === "maybe") { k++; about = true; }
    const article = word(k) === "a" ? 1 : 0;
    const few = word(k + article) === "few", couple = word(k + article) === "couple";
    if (few || couple) {
      const at = k + article + 1 + (couple && word(k + article + 1) === "of" ? 1 : 0), unit = unitOf(word(at));
      if (unit && word(at + 1) === "ago") return few
        ? { n: at + 2, span: { from: backFrom(clock, 6, unit), to: midnight(backFrom(clock, 2, unit), 1) }, label: `A few ${unit}s ago` }
        : { n: at + 2, ...ago(2, unit, clock, "A couple of") };
    }
    const n = /^\d{1,3}$/.test(word(k) ?? "") ? Number(word(k)) : COUNTS[word(k) ?? ""], unit = unitOf(word(k + 1));
    if (n && unit && word(k + 2) === "ago") return { n: k + 3, ...ago(n, unit, clock, about ? "About" : undefined) };
  }
  // 2026-03-04, 2026-03
  const iso = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(a.text);
  if (iso && yearOf(iso[1], clock)) {
    const year = Number(iso[1]), month = Number(iso[2]);
    if (iso[3] === undefined) return month >= 1 && month <= 12 ? { n: 1, span: monthSpan(year, month), label: monthLabel(year, month, clock), soft: true } : undefined;
    const at = dayAt(year, month, Number(iso[3]));
    return at === undefined ? undefined : { n: 1, span: daySpan(at), label: shortDay(at, clock), soft: true };
  }
  // 3/4/2026, 3.4.26: which is the day is as the person's own country writes it, unless only one way is a day at all.
  const figures = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})$/.exec(a.text);
  if (figures) {
    const x = Number(figures[1]), y = Number(figures[3]), year = Number(figures[4]?.length === 2 ? `20${figures[4]}` : figures[4]);
    const dayFirst = lex.order.indexOf("d") < lex.order.indexOf("m");
    const at = (dayFirst ? dayAt(year, y, x) : dayAt(year, x, y)) ?? (dayFirst ? dayAt(year, x, y) : dayAt(year, y, x));
    if (at !== undefined && at <= clock.now) return { n: 1, span: daySpan(at), label: shortDay(at, clock), soft: true };
  }
  // "3 March 2026", "March 3", "march"
  const monthAt = (k: number, short: boolean) => { const w = (word(k) ?? "").replace(/\.$/, ""); return lex.months.get(w) ?? (short ? lex.shortMonths.get(w) : undefined); };
  const dayNumber = (k: number) => { const m = /^(\d{1,2})(st|nd|rd|th)?$/.exec(word(k) ?? ""); return m ? Number(m[1]) : undefined; };
  const fullDay = (day: number, month: number, k: number): Named | undefined => {
    const said = yearOf(word(k), clock), at = dayAt(said ?? thisYear, month, day);
    // Without a year it is the last one that has been.
    const then = at !== undefined && !said && at > clock.now ? dayAt(thisYear - 1, month, day) : at;
    return then === undefined || then > clock.now ? undefined : { n: said ? k + 1 : k, span: daySpan(then), label: shortDay(then, clock), soft: true };
  };
  const d0 = dayNumber(0);
  if (d0) { const of = word(1) === "of" ? 1 : 0, month = monthAt(1 + of, true), day = month && fullDay(d0, month, 2 + of); if (day) return day; }
  const month = monthAt(0, led || dayNumber(1) !== undefined || yearOf(word(1), clock) !== undefined);
  if (month) {
    const d1 = dayNumber(1), day = d1 ? fullDay(d1, month, 2) : undefined;
    if (day) return day;
    const said = yearOf(word(1), clock), year = said ?? (month > new Date(clock.now).getMonth() + 1 ? thisYear - 1 : thisYear);
    if (new Date(year, month - 1, 1).getTime() <= clock.now) return { n: said ? 2 : 1, span: monthSpan(year, month), label: monthLabel(year, month, clock), soft: true };
  }
  // "last March": the one before this, when it is March now.
  const past = word(0) === "last" ? lex.months.get(word(1) ?? "") : undefined;
  if (past) { const year = past > new Date(clock.now).getMonth() ? thisYear - 1 : thisYear; return { n: 2, span: monthSpan(year, past), label: monthLabel(year, past, clock) }; }
  const day = lex.weekdays.get(a.text);
  if (day) return { n: 1, ...weekday(day, clock, false), soft: true };
  // A year alone may be a number of anything: only after "in", "from" or "before".
  const year = led ? yearOf(a.text, clock) : undefined;
  return year ? { n: 1, span: { from: new Date(year, 0, 1).getTime(), to: new Date(year + 1, 0, 1).getTime() }, label: String(year), soft: true } : undefined;
}
const monthLabel = (year: number, month: number, clock: Clock) => new Date(year, month - 1, 1).toLocaleDateString(clock.locale, { month: "long", ...(year === new Date(clock.now).getFullYear() ? {} : { year: "numeric" }) });
function weekday(day: number, clock: Clock, last: boolean): { span: Span; label: string } {
  const today = new Date(clock.now).getDay() || 7, back = (today - day + 7) % 7 || (last ? 7 : 0), at = midnight(clock.now, -back);
  return { span: daySpan(at), label: new Date(at).toLocaleDateString(clock.locale, { weekday: "long", day: "numeric", month: "short" }) };
}
function ago(n: number, unit: Unit, clock: Clock, lead?: string): { span: Span; label: string } {
  const label = `${lead ? `${lead} ` : ""}${lead === "A couple of" ? `${unit}s` : many(n, unit)} ago`.replace(/^\w/, (c) => c.toUpperCase());
  if (unit === "day") return { span: lead ? { from: backFrom(clock, n + 1, unit), to: midnight(backFrom(clock, Math.max(0, n - 1), unit), 1) } : daySpan(backFrom(clock, n, unit)), label };
  if (unit === "year") return { span: unitSpan("year", n, clock), label };
  // Half of one either way, and never less than half a week.
  const at = backFrom(clock, n, unit), half = unit === "week" ? 4 : 16;
  return { span: { from: midnight(at, -half), to: midnight(at, half + 1) }, label };
}

const CHANGED = new Set(["changed", "modified", "edited", "saved", "updated", "made", "created", "written", "taken", "dated"]);
const IN = new Set(["in", "on", "from", "of", "during"]);
function whenAt(t: readonly Token[], i: number, clock: Clock): Took<When> {
  let k = 0;
  const word = (at: number) => t[i + at]?.quoted ? undefined : t[i + at]?.text;
  // "I last changed it in March": said to be about the change, so it is not looked for in names.
  const told = CHANGED.has(word(0) ?? "");
  if (told) k = 1;
  const lead = word(k) ?? "";
  if (lead === "between" || lead === "from") {
    const a = namedAt(t, i + k + 1, clock, true), join = a ? word(k + 1 + a.n) : undefined;
    const b = a && join && (lead === "between" ? join === "and" : ["to", "until", "till"].includes(join)) ? namedAt(t, i + k + 2 + a.n, clock, true) : undefined;
    if (a && b && a.span.from !== undefined && b.span.from !== undefined) {
      // "from November to January", "from March to May 2025": without a year of its own, the first is the last one before the second.
      const n = k + 2 + a.n + b.n, yearSaid = t.slice(i + k + 1, i + k + 1 + a.n).some((x) => /\d{4}|\d[/.-]\d+[/.-]\d/.test(x.text));
      if (a.span.from > b.span.from && !yearSaid && a.soft && b.soft) {
        const d = new Date(a.span.from), back = (years: number) => new Date(d.getFullYear() - years, d.getMonth(), d.getDate()).getTime();
        let years = 1;
        while (back(years) > b.span.from) years++;
        const span = { from: back(years), to: b.span.to };
        return { n, is: { ...span, label: spanWords(span, clock) } };
      }
      const [lo, hi] = a.span.from <= b.span.from ? [a, b] : [b, a], span = { from: lo.span.from, to: hi.span.to };
      return { n, is: { ...span, label: `${lo.label} to ${hi.label}` } };
    }
  }
  const EDGE_WORDS: Record<string, (s: Span, label: string) => When | undefined> = {
    before: (s, label) => s.from === undefined ? undefined : { to: s.from, label: `Before ${lower(label)}` },
    after: (s, label) => s.to === undefined ? undefined : { from: s.to, label: `After ${lower(label)}` },
    since: (s, label) => s.from === undefined ? undefined : { from: s.from, label: `Since ${lower(label)}` },
    until: (s, label) => s.to === undefined ? undefined : ({ to: s.to, label: `Until ${lower(label)}` }),
  };
  const edge = Object.hasOwn(EDGE_WORDS, lead) ? EDGE_WORDS[lead] : undefined;
  if (edge) {
    const the = word(k + 1) === "the" ? 1 : 0, named = namedAt(t, i + k + 1 + the, clock, true), is = named && edge(named.span, named.label);
    return named && is ? { n: k + 1 + the + named.n, is } : undefined;
  }
  let led = 0;
  if (IN.has(lead)) led = word(k + 1) === "the" ? 2 : 1;
  if (lead === "the") led = 1;
  const named = namedAt(t, i + k + led, clock, led > 0 && lead !== "of" && lead !== "the");
  if (!named) return undefined;
  const or = named.soft && !told ? t.slice(i + k + led, i + k + led + named.n).map((x) => x.text) : undefined;
  return { n: k + led + named.n, is: { ...named.span, label: named.label, ...(or ? { or } : {}) } };
}
const lower = (label: string) => /^(Today|Yesterday|This|Last|A few|A couple|About) ?/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label;

// ---- the whole
/** Small words that say nothing about a file. They are looked for only in quotes, or when nothing else is left. */
const SMALL = new Set(("a an the my our your his her their its it's it is was were be been had has have i we you think thought maybe some any and or of in on at to for from by with about around that this which there " +
  "something somewhere called named like file files one please find me look looking").split(" "));

export function understand(text: string, clock: Clock): Phrase {
  const t = tokens(text), out: Phrase = { words: [], kinds: [], taken: [] }, words: Token[] = [];
  const take = (part: Part, i: number, n: number) => { const a = t[i], b = t[i + n - 1]; if (a && b) out.taken.push({ part, from: a.from, to: b.to }); };
  let lastKind = -2;
  for (let i = 0; i < t.length;) {
    const token = t[i];
    if (!token) break;
    const size = out.size ? undefined : sizeAt(t, i);
    if (size) { out.size = size.is; take("size", i, size.n); i += size.n; continue; }
    const when = out.when ? undefined : whenAt(t, i, clock);
    if (when) { out.when = when.is; take("when", i, when.n); i += when.n; continue; }
    const kind = NOT.has(t[i - 1]?.text ?? "") ? undefined : kindAt(t, i);
    if (kind) {
      if (!out.kinds.includes(kind.is)) out.kinds.push(kind.is);
      // "pictures and videos": the "and" between them went with them.
      const joined = lastKind === i - 1 && /^(and|or)$/.test(t[i - 1]?.text ?? "") ? 1 : 0;
      take("kind", i - joined, kind.n + joined);
      i += kind.n; lastKind = i;
      continue;
    }
    words.push(token);
    i++;
  }
  const real = words.filter((w) => w.quoted || !SMALL.has(w.text)), left = real.length || out.taken.length ? real : words, seen = new Set<string>();
  for (const w of left) if (!seen.has(w.text)) { seen.add(w.text); out.words.push(w.quoted ? { text: w.text, quoted: true } : { text: w.text }); }
  return out;
}

/** The text without what was understood as this part of it. */
export function without(text: string, phrase: Phrase, part: Part): string {
  let out = "", at = 0;
  for (const span of [...phrase.taken].filter((x) => x.part === part).sort((a, b) => a.from - b.from)) { out += `${text.slice(at, span.from)} `; at = span.to; }
  return (out + text.slice(at)).replace(/\s+/g, " ").replace(/\s+([,.;])/g, "$1").replace(/^[\s,.;]+|[\s,;]+$/g, "");
}
