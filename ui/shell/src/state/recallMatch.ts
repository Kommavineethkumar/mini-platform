// Half-remembered, round six (labs.recall; docs/design/mini-vision/command.html#recall): matching what a person half
// remembers, and bringing back only part of a layout. Pure: the palette rows (frame/recallCommands.ts), the clue form
// (frame/RecallClue.tsx) and the store (state/layoutRecallStore.ts) call these.
//
// Fuzzy matching reads a typed clue the way people say it: a misspelled app ("nots", "termnal"), a kind of thing instead
// of an app ("the one with the PDF and notes": a PDF is the Reader), a file or site name kept in a view's params, a room,
// and loose time words ("tuesday afternoon", "last week", "a few days ago", "around 3"). Each clue counts; a layout that
// fits most of them still shows, lower down, and every result says in plain words why it is there ("Notes and a PDF,
// Tuesday 3 PM") and which clue it missed. Words that match nothing anywhere in the record ("stuff", "thing") are left
// out instead of emptying the list.
//
// A partial restore (`recallSubset`) keeps only the panes the person picked, left to right at their remembered widths,
// so it can go through the same undoable path as a full restore.
import { CORE } from "./layout";
import { normalizeWeights } from "./savedLayouts";
import { clueKey, cluesFromQuery, recallChoices, recallSig, type NotItMarks, type RecallClues, type RecallEntry, type RecallRecord, type RecallView } from "./layoutRecall";

type AppName = (appId: string, recorded: string) => string;
const keepName: AppName = (_a, r) => r;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// ------------------------------------------------------------------ spelling

/** Edit distance with swapped neighbours counting as one edit ("wendesday"), giving up past `max`. */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Number.POSITIVE_INFINITY;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length]![b.length]!;
}

/** How many typos a word of this length may carry and still be read: none under 4 letters, one up to 6, two after. */
const typosAllowed = (n: number) => (n < 4 ? 0 : n < 7 ? 1 : 2);

/** How well typed word `q` names word `w`: 1 the same, 0.95 its beginning (2+ letters), 0.8 with a typo or two, else 0. */
export function wordFit(q: string, w: string): number {
  if (!q || !w) return 0;
  if (q === w) return 1;
  if (q.length >= 2 && w.startsWith(q)) return 0.95;
  const t = typosAllowed(q.length);
  if (t && editDistance(q, w, t) <= t) return 0.8;
  // A misspelled beginning of a longer word ("termn" for "terminal").
  if (t && w.length > q.length + 1 && editDistance(q, w.slice(0, q.length), 1) <= 1 && q[0] === w[0]) return 0.75;
  return 0;
}

const wordsOf = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// ------------------------------------------------------------------ kinds of thing ("the PDF", "a web page")

interface Kind { words: readonly string[]; apps: readonly string[]; phrase?: string }
/**
 * Words for a kind of thing and the apps that show it, by the last part of the app id ("dev.mini.reader" is "reader").
 * `phrase` is how a result says it ("a PDF"); without one the app's own name is used.
 */
const KINDS: readonly Kind[] = [
  { words: ["pdf", "pdfs"], apps: ["reader"], phrase: "a PDF" },
  { words: ["document", "documents", "doc", "docs", "paper", "article", "ebook"], apps: ["reader", "editor"], phrase: "a document" },
  { words: ["spreadsheet", "spreadsheets", "table", "excel", "csv", "workbook"], apps: ["tables"], phrase: "a table" },
  // "browser-chromium" is the retired Chromium spike: layouts recorded while it was installed still name it.
  { words: ["web", "website", "site", "page", "webpage", "tab", "tabs", "internet"], apps: ["browser", "browser-chromium"], phrase: "a web page" },
  { words: ["shell", "console", "command", "cli", "bash", "zsh"], apps: ["terminal"] },
  { words: ["note", "notebook", "notepad"], apps: ["notes"] },
  { words: ["code", "coding", "ide", "source"], apps: ["editor", "builder"] },
  { words: ["folder", "folders", "finder", "file", "explorer"], apps: ["files"] },
  { words: ["calendar", "agenda", "meeting", "meetings", "events"], apps: ["schedule"] },
  { words: ["ai", "assistant", "chat", "bot"], apps: ["agent"] },
  { words: ["kanban", "tasks", "todo", "todos", "board"], apps: ["teamboard"] },
  { words: ["drawing", "whiteboard", "sketch", "diagram"], apps: ["canvas"] },
  { words: ["password", "passwords", "secrets"], apps: ["vault"] },
  { words: ["money", "budget", "finance"], apps: ["capital"] },
  { words: ["cpu", "stats", "monitor"], apps: ["sysmon"] },
];
const appTail = (appId: string) => appId.toLowerCase().split(".").pop() ?? appId;

/** Words that only say "a layout" or join a sentence: never a clue, never counted against a result. */
export const FILLER = new Set([
  "layout", "layouts", "i", "had", "have", "my", "setup", "split", "panes", "pane", "the", "a", "an", "with", "and", "in", "on", "from", "beside",
  "next", "to", "bring", "back", "arrangement", "one", "ones", "that", "where", "which", "was", "were", "is", "it", "open", "opened", "some", "of",
  "or", "at", "around", "about", "maybe", "think", "like", "for", "this", "last", "ago", "earlier", "time", "when", "there", "side", "by", "up",
  "me", "you", "we", "used", "using", "working", "while", "early", "late", "show", "find",
]);

// ------------------------------------------------------------------ how sure, in words (round thirteen)

/**
 * Words that say how sure the person is of a clue, as typed words (`clueWords` splits "I'm" into "i", "m"). Longer
 * phrases are read first, so "not sure" is a maybe and never "sure". `back` phrases are said after the clue ("Browser for
 * sure"), the rest before it ("definitely Browser", "I think yesterday"). These words are never clues themselves.
 */
const HOW_SURE: readonly { words: readonly string[]; level: "sure" | "maybe"; back?: true }[] = [
  { words: ["i", "m", "not", "sure"], level: "maybe" },
  { words: ["im", "not", "sure"], level: "maybe" },
  { words: ["not", "sure"], level: "maybe" },
  { words: ["i", "m", "sure"], level: "sure" },
  { words: ["im", "sure"], level: "sure" },
  { words: ["i", "am", "sure"], level: "sure" },
  { words: ["pretty", "sure"], level: "sure" },
  { words: ["for", "sure"], level: "sure", back: true },
  { words: ["for", "certain"], level: "sure", back: true },
  { words: ["i", "think"], level: "maybe" },
  { words: ["i", "guess"], level: "maybe" },
  { words: ["sort", "of"], level: "maybe" },
  { words: ["kind", "of"], level: "maybe" },
  { words: ["definitely"], level: "sure" },
  { words: ["certainly"], level: "sure" },
  { words: ["surely"], level: "sure" },
  { words: ["absolutely"], level: "sure" },
  { words: ["sure"], level: "sure" },
  { words: ["maybe"], level: "maybe" },
  { words: ["probably"], level: "maybe" },
  { words: ["perhaps"], level: "maybe" },
  { words: ["possibly"], level: "maybe" },
  { words: ["unsure"], level: "maybe" },
  { words: ["think"], level: "maybe" },
  { words: ["guess"], level: "maybe" },
  { words: ["sorta"], level: "maybe" },
  { words: ["kinda"], level: "maybe" },
];

/** A how-sure phrase that was typed: its level, where it stood among the words left, and which way it points. */
export interface SureMark { level: "sure" | "maybe"; at: number; back: boolean }

/**
 * Take the how-sure phrases out of typed words. `words` is what is left, to be read as clues; each mark's `at` is the index
 * in `words` of the word that came right after it (`words.length` when it ended the query).
 */
export function readSureness(typed: readonly string[]): { words: string[]; marks: SureMark[] } {
  const words: string[] = [];
  const marks: SureMark[] = [];
  for (let k = 0; k < typed.length;) {
    const p = HOW_SURE.find((x) => x.words.every((w, j) => typed[k + j] === w));
    if (p) { marks.push({ level: p.level, at: words.length, back: !!p.back }); k += p.words.length; continue; }
    words.push(typed[k]!);
    k++;
  }
  return { words, marks };
}

/**
 * Which clue each how-sure mark speaks of: the clue that follows it (for "for sure", the one before it), else the nearest
 * one the other way. `spots` places each clue's words by index; a clue of several words has several spots. A later mark
 * on the same clue wins. Returns the level per clue key, only for clues a mark reached.
 */
export function assignSureness(marks: readonly SureMark[], spots: readonly { at: number; key: string }[]): Map<string, "sure" | "maybe"> {
  const out = new Map<string, "sure" | "maybe">();
  if (!spots.length) return out;
  for (const m of marks) {
    const after = spots.filter((s) => s.at >= m.at).sort((a, b) => a.at - b.at)[0];
    const before = spots.filter((s) => s.at < m.at).sort((a, b) => b.at - a.at)[0];
    const hit = m.back ? (before ?? after) : (after ?? before);
    if (hit) out.set(hit.key, m.level);
  }
  return out;
}

// ------------------------------------------------------------------ loose time words

/** The time a clue names: a window of days and/or a band of local hours ([from, to) hours, `to` may pass 24). */
export interface TimeSpec { label: string; from?: number; to?: number; hours?: [number, number] }

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const WEEKDAY_SHORT: Record<string, number> = { sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, weds: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6 };
const PARTS: readonly { words: readonly string[]; hours: [number, number]; label: string }[] = [
  { words: ["morning", "mornings"], hours: [5, 12], label: "morning" },
  { words: ["noon", "midday", "lunch", "lunchtime"], hours: [11, 14], label: "midday" },
  { words: ["afternoon", "afternoons"], hours: [12, 17], label: "afternoon" },
  { words: ["evening", "evenings"], hours: [17, 22], label: "evening" },
  { words: ["night", "nights"], hours: [22, 29], label: "night" },
];
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, couple: 2 };

const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const addDays = (t: number, n: number) => { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); };
const startOfWeek = (t: number) => { const s = startOfDay(t); return addDays(s, -((new Date(s).getDay() + 6) % 7)); };
const atHour = (day: number, h: number) => { const d = new Date(day); d.setHours(h, 0, 0, 0); return d.getTime(); };

/** A weekday read with abbreviations, plurals and a typo or two ("tusday", "wendesday", "thurs"), or -1. */
export function fuzzyWeekday(w: string): number {
  if (w in WEEKDAY_SHORT) return WEEKDAY_SHORT[w]!;
  if (w.length < 5) return -1;
  const s = w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w;
  const exact = WEEKDAYS.indexOf(s);
  if (exact >= 0) return exact;
  let best = -1, bestD = 3;
  for (let k = 0; k < 7; k++) {
    const d = editDistance(s, WEEKDAYS[k]!, 2);
    if (d <= typosAllowed(s.length) && d < bestD) { best = k; bestD = d; }
  }
  return best;
}
/** `w` is `target`, or a misspelling of it when both are long enough that a typo cannot make another word ("yesterdy"). */
const fuzzyIs = (w: string, target: string) => w === target || (w.length >= 6 && target.length >= 6 && editDistance(w, target, 2) <= typosAllowed(target.length));
const partOf = (w: string) => PARTS.find((p) => p.words.some((x) => fuzzyIs(w, x)));

/** "3pm", "3", "15:00", "9:30am" with an optional following "am"/"pm": the hour (0..23), or -1. Bare numbers need `bare`. */
function clockOf(w: string, next: string | undefined, bare: boolean): { h: number; used: number } {
  const m = /^(\d{1,2})(?::(\d{2}))?(am|pm)?$/.exec(w);
  if (!m) return { h: -1, used: 0 };
  let h = Number(m[1]);
  const suffix = m[3] ?? (next === "am" || next === "pm" ? next : undefined);
  if (!suffix && !m[2] && !bare) return { h: -1, used: 0 };
  if (h > 23 || (suffix && (h < 1 || h > 12))) return { h: -1, used: 0 };
  if (suffix === "pm" && h < 12) h += 12;
  else if (suffix === "am" && h === 12) h = 0;
  else if (!suffix && !m[2] && h >= 1 && h <= 6) h += 12; // "at 3" means the afternoon
  return { h, used: !m[3] && suffix ? 2 : 1 };
}

const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Read the loose time words in `words`: today, yesterday, tonight, this morning, last night, a weekday (typos and
 * "last tuesday" too, inside "last week" when both are said), this week, last week, the weekend, N days ago, a few days
 * ago, the other day, recently, this month, last month, a part of the day, and a clock time ("around 3", "3pm").
 * Several are read together ("tuesday afternoon"). Returns the time (or none) and the words left over.
 */
export function readTime(words: readonly string[], now: number): { time?: TimeSpec; rest: string[]; restAt: number[] } {
  const today = startOfDay(now);
  const rest: string[] = [];
  /** Where each word of `rest` stood in `words`: every other word was read as time. */
  const restAt: number[] = [];
  const windows: { from: number; to: number; label: string; week?: boolean }[] = [];
  const weekdays: { wd: number; label: string }[] = [];
  let hours: { h: [number, number]; label: string; clock: boolean } | undefined;
  const setHours = (h: [number, number], label: string, clock: boolean) => { if (!hours || clock || !hours.clock) hours = { h, label, clock }; };
  for (let k = 0; k < words.length; k++) {
    const w = words[k]!, next = words[k + 1], prev = words[k - 1];
    const take = (n: number) => { k += n - 1; };
    if ((w === "last" || w === "past" || w === "previous") && next === "week") { const s = startOfWeek(now); windows.push({ from: addDays(s, -7), to: s, label: "last week", week: true }); take(2); continue; }
    if (w === "this" && next === "week") { windows.push({ from: startOfWeek(now), to: addDays(today, 1), label: "this week", week: true }); take(2); continue; }
    if ((w === "last" || w === "this" || w === "the") && next && /^weekends?$/.test(next) || /^weekends?$/.test(w)) {
      const wd = new Date(today).getDay();
      let sat = addDays(startOfWeek(now), 5); // this week's Saturday
      if (sat > today || (w === "last" && (wd === 6 || wd === 0))) sat = addDays(sat, -7);
      windows.push({ from: sat, to: addDays(sat, 2), label: "the weekend" });
      if (!/^weekends?$/.test(w)) take(2);
      continue;
    }
    if (w === "last" && next === "month") { const d = new Date(today); d.setDate(1); const s = d.getTime(); d.setMonth(d.getMonth() - 1); windows.push({ from: d.getTime(), to: s, label: "last month" }); take(2); continue; }
    if (w === "this" && next === "month") { const d = new Date(today); d.setDate(1); windows.push({ from: d.getTime(), to: addDays(today, 1), label: "this month" }); take(2); continue; }
    if (w === "last" && next === "night") { windows.push({ from: atHour(addDays(today, -1), 17), to: atHour(today, 5), label: "last night" }); take(2); continue; }
    if (w === "this" && next && partOf(next)) { const p = partOf(next)!; windows.push({ from: today, to: addDays(today, 1), label: "today" }); setHours(p.hours, p.label, false); take(2); continue; }
    if (fuzzyIs(w, "today")) { windows.push({ from: today, to: addDays(today, 1), label: "today" }); continue; }
    if (fuzzyIs(w, "yesterday")) { windows.push({ from: addDays(today, -1), to: today, label: "yesterday" }); continue; }
    if (fuzzyIs(w, "tonight")) { windows.push({ from: today, to: addDays(today, 1), label: "tonight" }); setHours([17, 29], "evening", false); continue; }
    if (fuzzyIs(w, "recently")) { windows.push({ from: addDays(today, -2), to: addDays(today, 1), label: "recently" }); continue; }
    if (w === "other" && next === "day") { windows.push({ from: addDays(today, -5), to: today, label: "the other day" }); take(2); continue; }
    // "3 days ago", "two days ago", "a couple of days ago", "a few days ago", "a week ago", "a few weeks ago"
    const n = /^\d+$/.test(w) ? Number(w) : NUMBER_WORDS[w] ?? (w === "few" ? -1 : w === "a" && (next === "week" || next === "day") ? 1 : undefined);
    if (n !== undefined) {
      const j = words[k + 1] === "of" ? k + 2 : k + 1;
      const unit = words[j], ago = words[j + 1] === "ago";
      if (unit && /^(days?|weeks?)$/.test(unit) && (ago || n === -1)) {
        const week = unit.startsWith("week");
        if (n === -1) windows.push(week ? { from: addDays(today, -28), to: addDays(today, -10), label: "a few weeks ago" } : { from: addDays(today, -4), to: addDays(today, -1), label: "a few days ago" });
        else if (week) windows.push({ from: addDays(today, -7 * n - 2), to: addDays(today, -7 * n + 3), label: `${n === 1 ? "a week" : `${n} weeks`} ago` });
        else windows.push({ from: addDays(today, -n), to: addDays(today, -n + 1), label: `${n === 1 ? "a day" : `${n} days`} ago` });
        k = ago ? j + 1 : j;
        continue;
      }
    }
    const wd = fuzzyWeekday(w);
    if (wd >= 0) { weekdays.push({ wd, label: title(WEEKDAYS[wd]!) }); continue; }
    const p = partOf(w);
    if (p) { setHours(p.hours, p.label, false); continue; }
    const c = clockOf(w, next, prev === "at" || prev === "around" || prev === "about");
    if (c.h >= 0) {
      const label = new Date(atHour(today, c.h)).toLocaleTimeString(undefined, { hour: "numeric" });
      setHours([c.h - 1, c.h + 2], `around ${label}`, true);
      take(c.used);
      continue;
    }
    rest.push(w);
    restAt.push(k);
  }
  // Weekdays: inside a week that was said ("tuesday last week"), else the most recent one before today.
  const week = windows.find((x) => x.week);
  for (const d of weekdays) {
    let s: number;
    if (week) s = addDays(week.from, (d.wd + 6) % 7);
    else s = addDays(today, -(((new Date(today).getDay() - d.wd + 7) % 7) || 7));
    windows.push({ from: s, to: addDays(s, 1), label: d.label });
  }
  if (!windows.length && !hours) return { rest, restAt };
  // Every window must hold: their overlap, or the narrowest one when they do not overlap.
  let from: number | undefined, to: number | undefined;
  if (windows.length) {
    from = Math.max(...windows.map((x) => x.from));
    to = Math.min(...windows.map((x) => x.to));
    if (from >= to) { const n = [...windows].sort((a, b) => a.to - a.from - (b.to - b.from))[0]!; from = n.from; to = n.to; }
  }
  const dayLabels = windows.filter((x) => !(week && x === week && weekdays.length)).map((x) => x.label);
  const label = [...new Set([...dayLabels, ...(hours ? [hours.label] : [])])].join(" ");
  return { time: { label, ...(from !== undefined && to !== undefined ? { from, to } : {}), ...(hours ? { hours: hours.h } : {}) }, rest, restAt };
}

/** Is local hour `h` inside the band [a, b) (b may pass 24, as night does)? */
const inBand = (h: number, [a, b]: [number, number]) => b - a >= 24 || ((h - a) % 24 + 24) % 24 < b - a;
/** The first moment in [lo, hi] whose local hour is in the band, checked at each hour mark, or null. */
function firstIn(lo: number, hi: number, band: [number, number]): number | null {
  const hourOf = (t: number) => new Date(t).getHours();
  if (inBand(hourOf(lo), band)) return lo;
  const d = new Date(lo); d.setMinutes(0, 0, 0);
  for (let t = d.getTime() + HOUR, n = 0; t <= hi && n < 24 * 14; t += HOUR, n++) if (inBand(hourOf(t), band)) return t;
  return hi > lo && inBand(hourOf(hi), band) ? hi : null;
}

/**
 * How well an entry fits a time: 1 inside it, 0.5 a day outside its days or an hour outside its hours (0.25 both), else 0.
 * `at` is the moment of the entry that fits best, for the result's line.
 */
export function timeFit(e: Pick<RecallEntry, "at" | "until">, t: TimeSpec): { fit: number; at: number } {
  let lo = e.at, hi = e.until, day = 1;
  if (t.from !== undefined && t.to !== undefined) {
    if (e.at < t.to && e.until >= t.from) { lo = Math.max(e.at, t.from); hi = Math.max(lo, Math.min(e.until, t.to - 1)); }
    else day = (e.until < t.from ? t.from - e.until : e.at - t.to) <= DAY ? 0.5 : 0;
  }
  if (!day) return { fit: 0, at: e.at };
  if (!t.hours) return { fit: day, at: lo };
  const hit = firstIn(lo, hi, t.hours);
  if (hit !== null) return { fit: day, at: hit };
  const near = firstIn(lo, hi, [t.hours[0] - 1, t.hours[1] + 1]);
  return near !== null ? { fit: day * 0.5, at: near } : { fit: 0, at: e.at };
}

/** "Tuesday 3 PM", "Yesterday 10 AM", "Today 9 AM", "3 Nov 3 PM": a result's time, to the hour. */
export function describeWhen(t: number, now: number, locale?: string): string {
  const clock = new Date(t).toLocaleTimeString(locale, { hour: "numeric" });
  const day = startOfDay(t), today = startOfDay(now);
  const d = day === today ? "Today" : day === addDays(today, -1) ? "Yesterday"
    : day > addDays(today, -7) ? new Date(t).toLocaleDateString(locale, { weekday: "long" }) : new Date(t).toLocaleDateString(locale, { day: "numeric", month: "short" });
  return `${d} ${clock}`;
}

// ------------------------------------------------------------------ matching names

/** Something an entry can be named by: words, how strongly they count, how a result says it, and which pane it is. */
export interface Facet { words: string[]; weight: number; phrase: string; pane?: number }

const TLD = new Set(["www", "com", "org", "net", "io", "dev", "app", "co", "uk", "de", "html", "htm", "test", "localhost"]);
/** The words a view's kept params can be found by: a site's name, a file's name and its kind. */
export function paramFacets(v: RecallView, pane: number): Facet[] {
  const out: Facet[] = [];
  for (const val of Object.values(v.params ?? {})) {
    if (typeof val !== "string" || val.length < 3) continue;
    const url = /^https?:\/\/([^/?#]+)([^?#]*)/i.exec(val);
    if (url) {
      const host = url[1]!.toLowerCase().replace(/^www\./, "").replace(/:\d+$/, "");
      const last = url[2]!.split("/").filter(Boolean).pop() ?? "";
      out.push({ words: [...wordsOf(host).filter((x) => !TLD.has(x)), ...wordsOf(decodeSafe(last)).filter((x) => !TLD.has(x) && x.length > 2)], weight: 0.85, phrase: host, pane });
      if (/\.pdf$/i.test(last)) out.push({ words: ["pdf", "pdfs"], weight: 0.9, phrase: "a PDF", pane });
      continue;
    }
    if (!/[\\/]/.test(val) && !/\.[a-z0-9]{1,5}$/i.test(val)) continue;
    const base = val.split(/[\\/]/).filter(Boolean).pop() ?? "";
    if (!base) continue;
    const ext = /\.([a-z0-9]{1,5})$/i.exec(base)?.[1]?.toLowerCase();
    out.push({ words: wordsOf(base).filter((x) => x !== ext), weight: 0.85, phrase: base.length > 40 ? `${base.slice(0, 39)}…` : base, pane });
    if (ext === "pdf") out.push({ words: ["pdf", "pdfs"], weight: 0.9, phrase: "a PDF", pane });
    const shape = ext ? SHAPES.find((x) => x.exts.includes(ext)) : undefined;
    if (shape) out.push({ words: [...shape.words], weight: 0.9, phrase: shape.phrase, pane });
  }
  return out;
}

/**
 * The shape of a thing, read from a kept file's extension (nothing is opened or read): "the table", "the picture", "the
 * code". A title that says it ("Q3 pricing table") is found by its own words.
 */
export const SHAPES: readonly { id: "table" | "image" | "code"; exts: readonly string[]; words: readonly string[]; phrase: string }[] = [
  { id: "table", exts: ["csv", "tsv", "xlsx", "xls", "ods", "numbers"], words: ["table", "tables", "spreadsheet", "spreadsheets", "sheet", "sheets", "csv"], phrase: "a table" },
  { id: "image", exts: ["png", "jpg", "jpeg", "gif", "webp", "svg", "heic", "bmp", "tif", "tiff"], words: ["image", "images", "picture", "pictures", "photo", "photos", "screenshot", "png", "jpg"], phrase: "a picture" },
  { id: "code", exts: ["ts", "tsx", "js", "jsx", "mjs", "py", "rs", "go", "java", "kt", "swift", "c", "h", "cpp", "cs", "rb", "php", "sh", "sql"], words: ["code", "source", "script"], phrase: "code" },
];

/** A view's kept title as words it can be found by ("Atlas notes" finds "the Atlas notes"). Short and joining words are left out. */
export function titleFacet(v: RecallView, pane: number): Facet | undefined {
  if (!v.title) return undefined;
  const words = [...new Set(wordsOf(v.title).filter((w) => w.length > 2 && !FILLER.has(w)))];
  if (!words.length) return undefined;
  return { words, weight: 0.95, phrase: titlePhrase(v.title), pane };
}
/** How a result quotes a kept title: “Atlas notes”, cut at 40 characters. */
export const titlePhrase = (t: string) => `“${t.length > 40 ? `${t.slice(0, 39)}…` : t}”`;
const decodeSafe = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

/** Everything one view can be found by: its app (name, misspelled, a kind of thing), its view, and a kept site or file. */
export function viewFacets(v: RecallView, pane: number, appName: AppName = keepName): Facet[] {
  const name = appName(v.appId, v.app) || v.app || v.appId;
  const tail = appTail(v.appId);
  const out: Facet[] = [{ words: [...new Set([...wordsOf(name), ...wordsOf(v.app), ...wordsOf(tail)])], weight: 1, phrase: name, pane }];
  if (v.viewId !== "main") out.push({ words: wordsOf(v.viewId), weight: 0.9, phrase: name, pane });
  for (const k of KINDS) if (k.apps.includes(tail) || k.apps.includes(name.toLowerCase())) out.push({ words: [...k.words], weight: 0.9, phrase: k.phrase ?? name, pane });
  out.push(...paramFacets(v, pane));
  const t = titleFacet(v, pane);
  if (t) out.push(t);
  return out;
}
/** Everything entry `e` can be found by. Views are numbered left to right, then the dock. */
function facetsOf(e: RecallEntry, appName: AppName): Facet[] {
  const out: Facet[] = viewsOf(e).flatMap((v, pane) => viewFacets(v, pane, appName));
  if (e.room) out.push({ words: wordsOf(e.room), weight: 1, phrase: `room ${e.room}` });
  if (e.workspaceName) out.push({ words: wordsOf(e.workspaceName), weight: 1, phrase: e.workspaceName });
  return out;
}
/** An entry's views: its columns left to right, then the dock. Partial restore picks by these numbers. */
export function viewsOf(e: Pick<RecallEntry, "panes" | "dock">): RecallView[] {
  return [...[...e.panes].sort((a, b) => a.col - b.col), ...(e.dock ? [e.dock] : [])];
}

export function bestFacet(tok: string, facets: readonly Facet[]): { score: number; f?: Facet } {
  let score = 0, f: Facet | undefined;
  for (const x of facets) {
    let s = 0;
    for (const w of x.words) s = Math.max(s, wordFit(tok, w));
    s *= x.weight;
    if (s > score || (s === score && s > 0 && f && f.pane === undefined && x.pane !== undefined)) { score = s; f = x; }
  }
  return { score, f };
}

// ------------------------------------------------------------------ ranking

export interface FuzzyRecallHit {
  entry: RecallEntry;
  /** 0..1, after any "Not it" marks. */
  score: number;
  /** Why it is here, in plain words: "Notes and a PDF, Tuesday 3 PM". */
  reason: string;
  /** Clues it did not fit: "no Terminal", "close to Tuesday". */
  misses: string[];
  /** The views the clue named, by number (columns left to right, then the dock): the panes a partial restore starts with. */
  panes: number[];
  /** The moment of the entry that fits the time clue best (when it started standing, without one). */
  at: number;
  notIt: number;
  /**
   * Round thirteen, how sure in words: true when the query said how sure ("definitely Browser", "maybe yesterday"). The
   * clues typed as sure (all of which this layout fits: one that misses a sure clue is left out), and the other clues it
   * fits or missed, for the same line a pressed chip gives (`clueLine`).
   */
  howSure: boolean;
  sure: string[];
  maybeFits: string[];
  maybeMisses: string[];
}

/** A result needs more than half its clues to fit (before "Not it" marks) to show: two of three, or one with a typo. */
export const FUZZY_MIN = 0.6;
const NOT_IT_FACTOR = 0.6;
const and = (xs: readonly string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const bare = (phrase: string) => phrase.replace(/^an? /, "");

/** The words of a typed clue: lower case, split on anything that is not a letter, digit or colon. */
export const clueWords = (query: string) => query.toLowerCase().split(/[^\p{L}\p{N}:]+/u).filter(Boolean);

/**
 * The recorded layouts a half-remembered clue points to, best first, one per distinct layout (its best-fitting time, the
 * newest on a tie). Each name word counts by how well it fits (same word, beginning, typo, a kind of thing, a file or site
 * name); the time counts as one more clue. A word that fits nothing in the whole record is ignored. A query with no
 * readable clue finds nothing. `notIt` lowers a layout by 0.6 per mark.
 */
export function fuzzyRecall(r: RecallRecord, query: string, now: number, o: { limit?: number; appName?: AppName; notIt?: NotItMarks; locale?: string } = {}): FuzzyRecallHit[] {
  const appName = o.appName ?? keepName;
  const { words: all, marks } = readSureness(clueWords(query));
  const { time, rest, restAt } = readTime(all, now);
  const candidates = rest.map((w, j) => ({ w, at: restAt[j]! })).filter((x) => !FILLER.has(x.w) && !/^\d+$/.test(x.w));
  const facets = r.entries.map((e) => facetsOf(e, appName));
  // Words that fit something somewhere; the rest are noise. Remember how the best fit names it, for "no X".
  const tokens: { w: string; at: number; anywhere: string; sure: boolean }[] = [];
  for (const { w, at: pos } of candidates) {
    let best = 0, phrase = "";
    for (const fs of facets) { const b = bestFacet(w, fs); if (b.score > best) { best = b.score; phrase = b.f!.phrase; } }
    if (best > 0) tokens.push({ w, at: pos, anywhere: phrase, sure: false });
  }
  if (!tokens.length && !time) return [];
  // How sure, in words: each mark reaches the name word or the time beside it.
  const timeAt = all.map((_, i) => i).filter((i) => !restAt.includes(i));
  const levels = assignSureness(marks, [...tokens.map((t, i) => ({ at: t.at, key: `w${i}` })), ...(time ? timeAt.map((i) => ({ at: i, key: "time" })) : [])]);
  tokens.forEach((t, i) => { t.sure = levels.get(`w${i}`) === "sure"; });
  const timeSure = levels.get("time") === "sure";
  const howSure = levels.size > 0;

  const best = new Map<string, FuzzyRecallHit>();
  for (let k = r.entries.length - 1; k >= 0; k--) {
    const e = r.entries[k]!;
    let sum = 0, out = false;
    const named: { phrase: string; pane?: number }[] = [];
    const misses: string[] = [];
    const sure: string[] = [], maybeFits: string[] = [];
    const once = (xs: string[], x: string) => { if (!xs.includes(x)) xs.push(x); };
    for (const t of tokens) {
      const b = bestFacet(t.w, facets[k]!);
      // A name typed as sure has to fit: a layout without it leaves the list, as with a sure chip.
      if (t.sure && !(b.score > 0)) { out = true; break; }
      sum += b.score;
      if (b.score > 0 && b.f) { if (!named.some((n) => n.phrase === b.f!.phrase)) named.push({ phrase: b.f.phrase, pane: b.f.pane }); once(t.sure ? sure : maybeFits, b.f.phrase); }
      else once(misses, `no ${bare(t.anywhere)}`);
    }
    if (out) continue;
    let at = e.at, weight = tokens.length;
    if (time) {
      const tf = timeFit(e, time);
      // A time typed as sure needs the layout inside it, not a day or an hour off.
      if (timeSure && tf.fit < 1) continue;
      sum += tf.fit; weight += 1; at = tf.at;
      if (tf.fit < 1) misses.push(tf.fit > 0 ? `close to ${time.label}` : `not ${time.label}`);
      else once(timeSure ? sure : maybeFits, time.label);
    }
    const raw = sum / weight;
    if (raw < FUZZY_MIN) continue;
    const marks = o.notIt?.[e.sig]?.n ?? 0;
    const score = raw * NOT_IT_FACTOR ** marks;
    const prev = best.get(e.sig);
    if (prev && prev.score >= score) continue;
    const ordered = [...named].sort((a, b) => (a.pane ?? 99) - (b.pane ?? 99));
    const reason = title([and(ordered.slice(0, 3).map((n) => n.phrase)), describeWhen(at, now, o.locale)].filter(Boolean).join(", "));
    const panes = [...new Set(named.flatMap((n) => (n.pane === undefined ? [] : [n.pane])))].sort((a, b) => a - b);
    best.set(e.sig, { entry: e, score, reason, misses, panes, at, notIt: marks, howSure, sure, maybeFits: maybeFits.filter((x) => !sure.includes(x)), maybeMisses: misses });
  }
  return [...best.values()].sort((a, b) => b.score - a.score || b.at - a.at).slice(0, o.limit ?? 5);
}

/**
 * The clue form's chips from typed words, reading misspellings and kinds of thing too ("nots and the pdf" picks Notes and
 * the Reader). "Roughly when" comes from `cluesFromQuery`; apps and the room are read here, so a joining word ("a", "the")
 * never picks an app that starts with it.
 */
export function fuzzyCluesFromQuery(query: string, r: RecallRecord, now: number, appName: AppName = keepName): RecallClues {
  // Round thirteen: how-sure words ("definitely", "I think") come out first and mark the clue beside them, as S would.
  const { words: all, marks } = readSureness(clueWords(query));
  const { apps: _a, room: _r, ...base } = cluesFromQuery(all.join(" "), r, now, appName);
  const { rest, restAt } = readTime(all, now);
  const words = rest.map((w, j) => ({ w, at: restAt[j]! })).filter((x) => !FILLER.has(x.w));
  const choices = recallChoices(r, appName);
  const apps: string[] = [];
  const spots: { at: number; key: string }[] = [];
  for (const a of choices.apps) {
    const tail = appTail(a.id);
    const names = [...wordsOf(a.name), tail];
    const kinds = KINDS.filter((k) => k.apps.includes(tail)).flatMap((k) => k.words);
    const hits = words.filter(({ w }) => names.some((n) => wordFit(w, n) > 0) || kinds.some((x) => wordFit(w, x) >= 0.8));
    if (hits.length) { apps.push(a.id); for (const x of hits) spots.push({ at: x.at, key: clueKey.app(a.id) }); }
  }
  const roomHit = (rm: string) => words.filter(({ w }) => wordsOf(rm).some((x) => wordFit(w, x) > 0));
  const room = choices.rooms.find((rm) => roomHit(rm).length > 0);
  if (room) for (const x of roomHit(room)) spots.push({ at: x.at, key: clueKey.room });
  // A workspace named in the words ("the layout in Design"): only words no app or room took, and only when the record
  // holds more than one named workspace, since one alone tells no layout apart.
  const taken = new Set(spots.map((x) => x.at));
  const free = words.filter((x) => !taken.has(x.at));
  const wsHit = (name: string) => free.filter(({ w }) => wordsOf(name).some((x) => wordFit(w, x) >= 0.8));
  const workspace = choices.workspaces.length > 1 ? choices.workspaces.find((ws) => wsHit(ws.name).length > 0) : undefined;
  if (workspace) for (const x of wsHit(workspace.name)) spots.push({ at: x.at, key: clueKey.workspace });
  if (base.when) all.forEach((_, i) => { if (!restAt.includes(i)) spots.push({ at: i, key: clueKey.when }); });
  const sure = [...assignSureness(marks, spots)].filter(([, l]) => l === "sure").map(([key]) => key);
  return { ...base, apps, ...(room ? { room } : {}), ...(workspace ? { workspace } : {}), ...(sure.length ? { sure } : {}) };
}

// ------------------------------------------------------------------ partial restore

/**
 * The entry with only the views numbered in `picks` (columns left to right, then the dock): the picked columns close up
 * left to right and keep their remembered widths relative to each other. Null when nothing valid is picked.
 */
export function recallSubset(e: RecallEntry, picks: readonly number[]): RecallEntry | null {
  const sorted = [...e.panes].sort((a, b) => a.col - b.col);
  const want = new Set(picks);
  const panes = sorted.filter((_, i) => want.has(i));
  const dock = e.dock && want.has(sorted.length) ? e.dock : undefined;
  if (!panes.length && !dock) return null;
  if (panes.length === sorted.length && !!dock === !!e.dock) return e;
  const mode = Math.max(1, panes.length) as RecallEntry["mode"];
  const weights = panes.length ? normalizeWeights(panes.map((p) => e.weights[p.col] ?? 1)) : [1];
  const base = { ...e, mode, weights, panes: panes.map((p, col) => ({ ...p, col })) };
  if (!dock) delete (base as Partial<RecallEntry>).dock; else base.dock = dock;
  return { ...base, sig: recallSig(base) };
}

/** How a picker names view `i` of an entry: "Left: Notes", "Right: Reader", "Dock: Terminal". */
export function paneLabel(e: Pick<RecallEntry, "panes" | "dock">, i: number, appName: AppName = keepName): string {
  const views = viewsOf(e);
  const v = views[i];
  if (!v) return "";
  const name = appName(v.appId, v.app) || (v.appId === CORE ? "Mini" : v.appId);
  if (e.dock && i === views.length - 1) return `Dock: ${name}`;
  const n = e.panes.length;
  const where = n === 1 ? "Main" : n === 2 ? (i === 0 ? "Left" : "Right") : (["Left", "Middle", "Right"][i] ?? `Column ${i + 1}`);
  return `${where}: ${name}`;
}
