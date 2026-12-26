// What Mini already holds with someone: the meetings, notes and tasks that name them, gathered from what Schedule, Notes and
// Board answered. Pure: together-client.ts asks, TogetherSection.tsx draws. Every row says why it is here, a row is here only
// for an email or a full name written out, and nothing is worked out beyond that (docs/design/people.md).
import type { Contact, Together, TogetherRow } from "../types";

const DAY = 86_400_000;
export const AHEAD_DAYS = 60, BACK_DAYS = 90, DONE_DAYS = 30;
/** The most rows kept of each part; what is over is counted in `more`. */
export const CAPS = { coming: 12, open: 20, earlier: 60 } as const;
/** Schedule answers at most this many days, and events, at a time. */
const STRETCH_DAYS = 31, EVENTS_LIMIT = 100;
export const NOTES_LIMIT = 100, TASKS_LIMIT = 500;
/** A person's addresses that are asked about, first ones first. */
export const EMAILS_ASKED = 3;
const LINE_MAX = 140;

export type App = Together["missing"][number]["app"];
export type Why = Together["missing"][number]["why"];
export type Answer = { ok: true; value: unknown } | { ok: false; why: Why };
export interface Sources {
  /** Schedule's answers, one per stretch of days. */
  events: Answer[];
  /** Schedule's answer about the events only the person can see: the ones that name this contact. Left out when it was not asked. */
  own?: Answer;
  /** Notes' answers, one per search. */
  notes: Answer[];
  /** The whole board. */
  tasks: Answer;
  /** The tasks Board says are assigned to one of their addresses. */
  assigned?: Answer[];
}
export interface MetRow extends TogetherRow {
  /** When a meeting ends. */
  until?: number;
}
export interface Gathered extends Together {
  rows: MetRow[];
  /** Rows left out because there were too many. */
  more: number;
  /** Events that came without a title or names, because only the person can see them: they cannot be matched. */
  hidden: number;
  /** An app held more than it gives at once, or one of its answers did not come. */
  partial: boolean;
}

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const recs = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(rec).filter((x) => x !== null) : []);
const oneLine = (v: unknown): string => str(v).replace(/\s+/g, " ").trim();

// ------------------------------------------------------------------ who is named

const norm = (s: string): string => s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
/** Scripts written without spaces between words: a name in them has no second word, and the text goes on right after it. */
const UNSPACED = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}ー]+$/u;

/** A name that says who: two words or more, or a whole name in a script without spaces. A single first name is not one. */
export function isFullName(s: string): boolean {
  const words = norm(s).split(" ").filter((w) => /\p{L}/u.test(w));
  if (words.length >= 2) return true;
  const only = words[0] ?? "", n = [...only].length;
  return UNSPACED.test(only) && (n >= 3 || (n === 2 && /^\p{Script=Han}+$/u.test(only)));
}

export const emailsOf = (c: Contact): string[] =>
  [...new Set(c.emails.map((e) => norm(e.value).replace(/^mailto:/, "")).filter((e) => /^[^\s@]+@[^\s@]+$/.test(e)))].slice(0, EMAILS_ASKED);
/** The names text is searched for: the full name, and what the person calls them when that is a full name too. */
export const namesOf = (c: Contact): string[] => {
  const seen = new Set<string>();
  return [c.name, c.nickname ?? ""].map((s) => s.normalize("NFC").replace(/\s+/g, " ").trim()).filter((s) => isFullName(s) && !seen.has(norm(s)) && !!seen.add(norm(s)));
};
/** What Notes is asked for, the name first. */
export const noteQueries = (c: Contact): string[] => [...namesOf(c), ...emailsOf(c)];
/** Someone with only a first name and no address cannot be told from others, so nothing is looked for. */
export const canBeFound = (c: Contact): boolean => noteQueries(c).length > 0;

/** Whole words only: "Asha Rao" is not in "Asha Raonar", nor "Ann Lee" in "Mary-Ann Lee". */
function nameRe(name: string): RegExp {
  const body = name.split(" ").map(escapeRe).join("\\s+");
  if (UNSPACED.test(name) && [...name].length >= 3) return new RegExp(body, "iu");
  return new RegExp(`(?<![\\p{L}\\p{N}\\p{M}]|[\\p{L}\\p{N}][-\\u2010\\u2011'\\u2019])${body}(?![\\p{L}\\p{N}\\p{M}]|[-\\u2010\\u2011]\\p{L})`, "iu");
}
/** The whole address: not the end of a longer one, nor the start of a longer domain. */
const emailRe = (email: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}._%+-])${escapeRe(email)}(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}]|@)`, "iu");

interface Term { kind: "name" | "email"; text: string; re: RegExp }
const termsOf = (c: Contact): Term[] => [
  ...namesOf(c).map((text): Term => ({ kind: "name", text, re: nameRe(text) })),
  ...emailsOf(c).map((text): Term => ({ kind: "email", text, re: emailRe(text) })),
];

interface Hit { term: Term; from: number; to: number }
function hitIn(text: string, terms: readonly Term[]): Hit | null {
  for (const term of terms) {
    const m = term.re.exec(text);
    if (m) return { term, from: m.index, to: m.index + m[0].length };
  }
  return null;
}
/** Where a line names them, for drawing it. The line must be one `gather` gave. */
export function namedAt(line: string, c: Contact): { from: number; to: number } | null {
  const hit = hitIn(line, termsOf(c));
  return hit && { from: hit.from, to: hit.to };
}

/** `line` cut to LINE_MAX around the name, at spaces where there are any, and never through a character. */
function cutAround(line: string, from: number, to: number): string {
  if (line.length <= LINE_MAX) return line;
  const room = Math.max(0, LINE_MAX - (to - from));
  let a = Math.max(0, from - Math.floor(room / 2)), b = Math.min(line.length, a + LINE_MAX);
  a = Math.max(0, Math.min(a, b - LINE_MAX));
  if (a > 0) { const gap = line.slice(a, from).search(/\s/); if (gap >= 0) a += gap + 1; }
  if (b < line.length) { const gap = line.slice(to, b).search(/\s\S*$/); if (gap >= 0) b = to + gap; }
  if (/^[\udc00-\udfff]/.test(line.slice(a))) a++;
  if (/[\ud800-\udbff]$/.test(line.slice(0, b))) b--;
  return `${a > 0 ? "…" : ""}${line.slice(a, b).trim()}${b < line.length ? "…" : ""}`;
}

/** The marks a list, a heading or bold text is written with are not words. */
const plain = (line: string): string => line.replace(/^\s*(?:(?:#{1,6}|>|[-*+]|\d+[.)])\s+|\[[ xX]\]\s+)+/, "").replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();
/** The first line of a text that names them, the name before an address. */
function lineNaming(text: string, terms: readonly Term[], skip = ""): { hit: Hit; line: string } | null {
  const lines = text.normalize("NFC").split(/\r?\n/).map(plain).filter((l) => l && l !== skip);
  for (const term of terms) for (const l of lines) {
    const hit = hitIn(l, [term]);
    if (hit) return { hit, line: cutAround(l, hit.from, hit.to) };
  }
  return null;
}
const whyNamed = (t: Term): string => (t.kind === "name" ? `Names ${t.text}` : `Has ${t.text}`);

// ------------------------------------------------------------------ days

const pad = (n: number): string => String(n).padStart(2, "0");
const dayKey = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** The local day `n` days from the one `now` is in; calendar days, so a clock change does not shift it. */
const dayFrom = (now: number, n: number): string => { const d = new Date(now); return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); };
/** `YYYY-MM-DD`, with or without `THH:mm`, local, in ms. */
export function localTime(v: unknown): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(str(v));
  if (!m) return undefined;
  const [y = 0, mo = 0, d = 0, h = 0, mi = 0] = m.slice(1).map((x) => Number(x ?? 0));
  const at = new Date(y, mo - 1, d, h, mi);
  return at.getMonth() === mo - 1 && at.getDate() === d ? at.getTime() : undefined;
}
const daysApart = (at: number, now: number): number => {
  const a = new Date(at), b = new Date(now);
  return Math.round((Date.UTC(a.getFullYear(), a.getMonth(), a.getDate()) - Date.UTC(b.getFullYear(), b.getMonth(), b.getDate())) / DAY);
};

export interface EventsAsk { from: string; to: string; limit: number }
/** What Schedule is asked, from today first: the coming 60 days and the last 90, in stretches it answers. */
export function eventAsks(now: number): EventsAsk[] {
  const asks: EventsAsk[] = [];
  const add = (a: number, b: number) => asks.push({ from: dayFrom(now, a), to: dayFrom(now, b), limit: EVENTS_LIMIT });
  for (let a = 0; a <= AHEAD_DAYS; a += STRETCH_DAYS) add(a, Math.min(AHEAD_DAYS, a + STRETCH_DAYS - 1));
  for (let b = -1; b >= -BACK_DAYS; b -= STRETCH_DAYS) add(Math.max(-BACK_DAYS, b - STRETCH_DAYS + 1), b);
  return asks;
}
/** What Schedule is asked about the events only the person can see: whom, over the same days. */
export const ownAsk = (c: Contact, now: number): { who: string[]; from: string; to: string } => ({ who: noteQueries(c), from: dayFrom(now, -BACK_DAYS), to: dayFrom(now, AHEAD_DAYS) });
/** The rest of a stretch that held more events than one answer: from the day the answer stopped on. Null when there is none to ask. */
export function restOf(ask: EventsAsk, answer: unknown): EventsAsk | null {
  const a = rec(answer);
  if (a?.truncated !== true) return null;
  const last = str(recs(a.events).at(-1)?.day);
  return last > ask.from && last <= ask.to ? { ...ask, from: last } : null;
}

// ------------------------------------------------------------------ meetings

const REPEATS: Record<string, string> = { daily: "every day", weekdays: "every weekday", weekly: "every week", monthly: "every month", yearly: "every year" };
const ANSWERS = [["coming", "coming"], ["maybe", "said maybe"], ["cannot", "cannot come"]] as const;

function meetings(answers: readonly unknown[], c: Contact, terms: readonly Term[], now: number): { rows: MetRow[]; hidden: number } {
  const emails = terms.filter((t) => t.kind === "email");
  const full = isFullName(c.name) ? norm(c.name) : "";
  const byEmail = (who: string) => hitIn(who.normalize("NFC"), emails) !== null;
  const isThem = (who: string) => byEmail(who) || (full !== "" && norm(who) === full);
  const found = new Map<string, MetRow>(), hidden = new Set<string>();
  for (const e of answers.flatMap((a) => recs(rec(a)?.events))) {
    const start = localTime(e.start), end = localTime(e.end), id = str(e.id);
    if (start === undefined) continue;
    // A private event is a time and nothing else: it cannot be said to be with anyone.
    if (e.busy === true || !id) { hidden.add(`${str(e.start)} ${str(e.end)}`); continue; }
    const people = Array.isArray(e.people) ? e.people.map(str) : [], title = oneLine(e.title).normalize("NFC");
    const until = end ?? start, coming = until > now;
    let why = "";
    if (people.some(isThem)) why = "Invited";
    else if (isThem(str(e.host))) why = "Hosted by them";
    else if (hitIn(title, terms)) why = "Named in the title";
    if (!why) continue;
    const said = rec(e.answers);
    const answer = why === "Invited" && coming ? ANSWERS.find(([k]) => Array.isArray(said?.[k]) && said[k].some((n) => isThem(str(n))))?.[1] : undefined;
    const repeats = REPEATS[str(e.repeats)];
    const row: MetRow = {
      kind: "meeting", id: `${id}@${start}`, title: title || "An event", at: start, until, why: [why, answer, repeats].filter(Boolean).join(", "),
      // Schedule opens a day, not one event. The view adds the moment of the press, without which Schedule ignores the day.
      open: { app: "dev.mini.schedule", view: "main", params: { day: dayKey(new Date(start)) } },
    };
    // A meeting that repeats is one meeting: the next time of it, and the last.
    const series = repeats ? `${id} ${coming}` : row.id, had = found.get(series);
    if (!had || (coming ? start < (had.at ?? 0) : start > (had.at ?? 0))) found.set(series, row);
  }
  return { rows: [...found.values()], hidden: hidden.size };
}

// ------------------------------------------------------------------ notes and tasks

function notes(answers: readonly unknown[], terms: readonly Term[]): MetRow[] {
  const found = new Map<string, MetRow>();
  for (const n of answers.flatMap((a) => recs(rec(a)?.notes))) {
    const id = str(n.id), title = oneLine(n.title).normalize("NFC");
    // Notes leaves Trash out itself; a note that says it is there is not shown either.
    if (!id || found.has(id) || n.deletedAt || n.trashedAt) continue;
    const inText = lineNaming(str(n.text), terms, title), inTitle = hitIn(title, terms);
    if (!inText && !inTitle) continue;
    found.set(id, {
      kind: "note", id, title: title || "Untitled note", ...(typeof n.updatedAt === "number" ? { at: n.updatedAt } : {}),
      why: inText ? whyNamed(inText.hit.term) : "Named in the title", ...(inText ? { line: inText.line } : {}),
      open: { app: "dev.mini.notes", view: "main", params: { noteId: id } },
    });
  }
  return [...found.values()];
}

function tasks(board: unknown, assigned: readonly unknown[], c: Contact, terms: readonly Term[], now: number): { row: MetRow; updatedAt: number }[] {
  const full = isFullName(c.name) ? norm(c.name) : "", theirs = new Set(assigned.flatMap((a) => recs(rec(a)?.tasks).map((t) => str(t.id))));
  const about = rec(rec(board)?.board), columns = recs(about?.columns);
  // A board says which column is done, or the last one is; a board with a single column has none.
  const done = str(about?.doneColumn) || (columns.length > 1 ? str(columns.at(-1)?.id) : "");
  const seen = new Set<string>();
  return [board, ...assigned].flatMap((a) => recs(rec(a)?.tasks)).flatMap((t) => {
    const id = str(t.id), title = oneLine(t.title).normalize("NFC"), updatedAt = typeof t.updatedAt === "number" ? t.updatedAt : 0;
    if (!id || !title || seen.has(id)) return [];
    seen.add(id);
    const isDone = done !== "" && str(t.columnId) === done;
    // Board does not say when a task was finished, only when it last changed.
    if (isDone && updatedAt < now - DONE_DAYS * DAY) return [];
    const inTitle = hitIn(title, terms), inNotes = lineNaming(str(t.notes), terms), who = str(t.assignee);
    const why = theirs.has(id) ? "Assigned to them" : full && norm(who) === full ? `Assigned to ${oneLine(who)}` : inTitle ? "Named in the title" : inNotes ? whyNamed(inNotes.hit.term) : "";
    if (!why) return [];
    const at = isDone ? updatedAt : localTime(t.due);
    const row: MetRow = {
      kind: "task", id, title, ...(at === undefined ? {} : { at }), why, ...(inNotes ? { line: inNotes.line } : {}), ...(isDone ? { done: true } : {}),
      open: { app: "dev.mini.teamboard", view: "main", params: { task: id } },
    };
    return [{ row, updatedAt }];
  });
}

// ------------------------------------------------------------------ together

const values = (answers: readonly Answer[]): unknown[] => answers.flatMap((a) => (a.ok ? [a.value] : []));
/** Schedule says a failure in words, with no events. */
const readable = (a: Answer): Answer => (a.ok && str(rec(a.value)?.problem) ? { ok: false, why: "failed" } : a);
const reached = (list: unknown, limit: number): boolean => Array.isArray(list) && list.length >= limit;

/**
 * The rows for a person's page: the next meeting, the open tasks by due day, then the rest newest first. `at` of a done task is
 * when it last changed, since Board does not say when it was finished.
 */
export function gather(contact: Contact, sources: Sources, now: number): Gathered {
  const terms = termsOf(contact), events = sources.events.map(readable);
  const own = rec(sources.own?.ok ? sources.own.value : null), told = own !== null && own.off !== true && !str(own.problem);
  const met = meetings([...values(events), ...(told ? [own] : [])], contact, terms, now);
  // Schedule looked through the private ones itself: the busy blocks beside them have nothing to add.
  if (told) met.hidden = 0;
  const work = sources.tasks.ok ? tasks(sources.tasks.value, values(sources.assigned ?? []), contact, terms, now) : [];

  const coming = met.rows.filter((r) => isComing(r, now)).sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  const open = work.filter((t) => !t.row.done)
    .sort((a, b) => (a.row.at ?? Number.MAX_VALUE) - (b.row.at ?? Number.MAX_VALUE) || b.updatedAt - a.updatedAt).map((t) => t.row);
  const earlier = [...met.rows.filter((r) => !isComing(r, now)), ...notes(values(sources.notes), terms), ...work.filter((t) => t.row.done).map((t) => t.row)]
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const [next, ...later] = coming.slice(0, CAPS.coming);
  const rows = [...(next ? [next] : []), ...open.slice(0, CAPS.open), ...later.reverse(), ...earlier.slice(0, CAPS.earlier)];

  const missing: Together["missing"] = [];
  let partial = false;
  for (const [app, answers] of [["Schedule", events], ["Notes", sources.notes], ["Board", [sources.tasks]]] as const) {
    const bad = answers.find((a) => !a.ok);
    if (!bad || bad.ok) continue;
    if (answers.some((a) => a.ok)) partial = true; else missing.push({ app, why: bad.why });
  }
  partial ||= (told && own.incomplete === true) || values(events).some((v) => rec(v)?.incomplete === true) || values(sources.notes).some((v) => reached(rec(v)?.notes, NOTES_LIMIT))
    || values([sources.tasks]).some((v) => reached(rec(v)?.tasks, TASKS_LIMIT));
  return { rows, missing, more: coming.length + open.length + earlier.length - rows.length, hidden: met.hidden, partial };
}

/** A meeting that has not ended. */
const isComing = (r: MetRow, now: number): boolean => r.kind === "meeting" && (r.until ?? r.at ?? 0) > now;

/** The rows as the page shows them, at this moment. */
export function partsOf(rows: readonly MetRow[], now: number): { next: MetRow | undefined; later: MetRow[]; open: MetRow[]; earlier: MetRow[] } {
  const [next, ...later] = rows.filter((r) => isComing(r, now)).sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  const open = rows.filter((r) => r.kind === "task" && !r.done);
  // A meeting that ended while the page was open joins the others where its time puts it.
  const earlier = rows.filter((r) => !isComing(r, now) && !(r.kind === "task" && !r.done)).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  return { next, later, open, earlier };
}

// ------------------------------------------------------------------ words

const timeWords = (at: number): string => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const cap = (s: string): string => s.charAt(0).toLocaleUpperCase() + s.slice(1);
/** "Today", "Tomorrow", "Yesterday", "Friday" for a day of the coming week, else "Dec 3", with the year when that could be read as another one. */
export function dayWords(at: number, now: number): string {
  const n = daysApart(at, now), d = new Date(at);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n === -1) return "Yesterday";
  if (n > 1 && n < 7) return cap(d.toLocaleDateString([], { weekday: "long" }));
  return d.toLocaleDateString([], { month: "short", day: "numeric", ...(d.getFullYear() === new Date(now).getFullYear() || Math.abs(n) < 180 ? {} : { year: "numeric" }) });
}
/** When a row is, in words: "Tomorrow, 10:30", "Now, until 11:00", "Due Friday", "Dec 3". Empty for an open task with no day. */
export function whenWords(r: MetRow, now: number): string {
  if (r.at === undefined) return "";
  if (r.kind === "task" && !r.done) {
    const n = daysApart(r.at, now), day = dayWords(r.at, now);
    return `${n < 0 ? "Was due" : "Due"} ${Math.abs(n) <= 1 ? day.toLowerCase() : day}`;
  }
  if (!isComing(r, now)) return dayWords(r.at, now);
  if (r.at > now) return `${dayWords(r.at, now)}, ${timeWords(r.at)}`;
  const until = r.until ?? r.at;
  return `Now, until ${daysApart(until, now) === 0 ? timeWords(until) : dayWords(until, now).replace("Tomorrow", "tomorrow")}`;
}

const listed = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
/** One line for every app that could not be read: "Schedule and Notes are not installed. Board could not be read." */
export function missingWords(missing: Together["missing"]): string {
  const of = (why: Why) => missing.filter((m) => m.why === why).map((m) => m.app);
  const absent = of("absent"), refused = of("refused"), failed = of("failed");
  return [
    absent.length ? `${listed(absent)} ${absent.length > 1 ? "are" : "is"} not installed.` : "",
    refused.length ? `People is not allowed to read ${listed(refused)}.` : "",
    failed.length ? `${listed(failed)} could not be read.` : "",
  ].filter(Boolean).join(" ");
}
/** What the empty page says, naming only the apps that answered. Empty when none did: then only `missingWords` is true. */
export function nothingWords(name: string, missing: Together["missing"]): string {
  const read = (["Schedule", "Notes", "Board"] as const).filter((a) => !missing.some((m) => m.app === a));
  return read.length ? `Nothing with ${name} in ${listed(read).replace(/ and (?=\S+$)/, " or ")} yet.` : "";
}
export const hiddenWords = (n: number): string =>
  n === 0 ? "" : n === 1 ? "One private event came without a title or names, so it could not be matched." : `${n} private events came without a title or names, so they could not be matched.`;
