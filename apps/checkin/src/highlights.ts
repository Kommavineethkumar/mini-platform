// "Highlights": what a team wants to remember of its check-ins. A finished line that somebody marks, a few words of thanks to whoever
// wrote it, and a short answer to the whole check-in. Pure: useHighlights.ts keeps them, EntryHighlights.tsx and DoneLines.tsx show
// them on a check-in, ThanksCard.tsx tells whoever was thanked, and HighlightsPage.tsx gathers them.
//
// In a project they live in its shared room "highlights" (this app's own), and every entry is one person's word: its id ends in who
// wrote it, and it counts only when the Portal recorded it from them (`by`). The line, its writer and its day are kept with it, so
// the page can still tell what was good once the check-in has left the list. While the check-in is here, what an entry says of it is
// held against it, and one that says something else is left out. On one's own the marks are kept on this device (ownHighlights.ts).
//
// Nobody is counted or compared: the page says what was good and who was part of it, never how often.
import { authorId, isAutomatic, isCapped, parseCheckin, sameWords } from "./checkinBody";
import { bare, type Update } from "./core";
import { dateWords } from "./days";
import { hash, keepFor } from "./replies";
import { listNames, type Person } from "./round";
import { weekStart } from "./weeks";

export const ROOM = "highlights";
/** The most characters in a thank-you. More than a few words is a reply. */
export const THANKS_MAX = 200;
const NAME_MAX = 80, WORDS_MAX = 400, LINE_MAX = 600, ID_MAX = 200;
/** Whose an entry is on one's own. */
export const ONLY_ME = "only-me";

/** The short answers to a check-in, in the order they show. */
export const SAYS = [{ id: "well", label: "Well done" }, { id: "helps", label: "This helps me" }, { id: "know", label: "Good to know" }] as const;
export type Say = (typeof SAYS)[number]["id"];
const isSay = (v: unknown): v is Say => SAYS.some(s => s.id === v);

/** One person's short answers to one check-in. */
export interface ReactValue { kind: "react"; on: string; say: Say[]; name: string }
/** `said`: when the check-in was posted. `words` and `line`: the line as sameWords() reads it and as it was written. */
interface AboutLine { on: string; said: number; words: string; line: string; name: string }
/** Without words and line it is for the whole check-in. `at`: when one that was taken back and put back was first written. */
export interface ThanksValue extends AboutLine { kind: "thanks"; to: string; toName: string; text: string; at?: number }
export interface MarkValue extends AboutLine { kind: "mark"; who: string; whoName: string }
export type HighlightValue = ReactValue | ThanksValue | MarkValue;
export interface HighlightEntry { id: string; value: HighlightValue; seq: number; by: string; at: number; pending?: true }

export const reactId = (on: string, by: string): string => `x:${on}~${by}`;
export const thanksId = (on: string, words: string, by: string): string => `t:${on}:${hash(words)}~${by}`;
export const markId = (on: string, words: string, by: string): string => `h:${on}:${hash(words)}~${by}`;

const text = (v: unknown, max: number, min = 1): v is string => typeof v === "string" && v.trim().length >= min && v.length <= max;
const time = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && Math.abs(v) < 8.64e15;
/** Never ends in half a character. */
const cut = (s: string, max: number): string => s.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");

/** Why a value cannot be kept, or null. What does not fit is refused on the way out and left out on the way in. */
export function highlightProblem(id: string, value: unknown): string | null {
  const v = value as Partial<Record<string, unknown>> | null, by = id.slice(id.lastIndexOf("~") + 1);
  if (!v || typeof v !== "object" || !text(v.on, ID_MAX) || !text(v.name, NAME_MAX, 0) || !by || !id.includes("~")) return "not about a check-in";
  if (v.kind === "react") return id === reactId(v.on, by) && Array.isArray(v.say) && v.say.length > 0 && v.say.every(isSay) && new Set(v.say).size === v.say.length ? null : "not a short answer";
  if (!time(v.said) || !text(v.words, WORDS_MAX, 0) || !text(v.line, LINE_MAX, 0)) return "not about a line";
  if (v.kind === "thanks") return id === thanksId(v.on, v.words, by) && text(v.to, ID_MAX) && v.to !== by && text(v.toName, NAME_MAX, 0) && text(v.text, THANKS_MAX, 0)
    && (v.words.trim() === "") === (v.line.trim() === "") && (v.at === undefined || time(v.at)) ? null : "a thank-you needs somebody else to go to";
  return v.kind === "mark" && id === markId(v.on, v.words, by) && v.words.trim() && v.line.trim() && text(v.who, ID_MAX) && text(v.whoName, NAME_MAX, 0) ? null : "not a highlight";
}

// ------------------------------------------------------------------ the lines of a check-in

export interface DoneLine { words: string; line: string }
/** The words a line is known by here. */
export const wordsIn = (line: string): string => cut(sameWords(line), WORDS_MAX);
/** What a check-in says is finished, each thing once. Nothing for a post that Mini put together: those are other people's lines. */
export function doneLines(u: Pick<Update, "body" | "title">): DoneLine[] {
  if (isAutomatic(u as Update)) return [];
  return (parseCheckin(u.body)?.done ?? []).map(e => ({ words: wordsIn(e.text), line: cut(e.text, LINE_MAX) }));
}
/** Somebody's own check-in that a teammate can answer. */
export const canAnswer = (u: Update, me: string): boolean => { const who = authorId(u); return !!who && who !== me && !String((u.author as { id?: unknown }).id).startsWith("bot:") && !isAutomatic(u); };

// ------------------------------------------------------------------ what was good

interface Said extends Person { entry: string; mine: boolean; at: number; waiting: boolean }
export type Mark = Said;
export interface Thanks extends Said { text: string }
/** One thing to remember: a line that somebody marked or gave thanks for, or thanks for a whole check-in (then without words). */
export interface Moment {
  key: string; on: string; said: number; who: Person; /** It is this person's own line. */ mine: boolean;
  words: string; line: string; marks: Mark[]; thanks: Thanks[];
  /** The check-in is in the list, so it can be opened. */
  listed: boolean;
}
export interface Answered { say: Say; label: string; people: (Person & { mine: boolean; waiting: boolean })[] }

export interface Look {
  /** Null while the check-ins cannot be read: then nothing can be held against them. */
  feed: readonly Update[] | null; me: string; shared: boolean; nameOf(id: string): string | undefined;
}
const keyOf = (on: string, words: string): string => `${on}\n${words}`;

/** Whether a check-in that is not in the list was taken away, rather than being older than what is loaded or newer than the last reading. */
export function takenAway(said: number, feed: readonly Update[], shared: boolean): boolean {
  if (!feed.length) return !shared;
  const times = feed.map(u => u.createdAt), newest = Math.max(...times), oldest = Math.min(...times);
  return (shared ? said <= newest : true) && (said > oldest || !isCapped(feed, shared));
}

/** Everything that was marked or thanked for, the newest check-in first and its lines in their order. */
export function momentsOf(entries: readonly HighlightEntry[], { feed, me, shared, nameOf }: Look): Moment[] {
  const posts = new Map(feed?.map(u => [u.id, u])), lines = new Map<string, DoneLine[]>(), out = new Map<string, Moment>();
  const linesOf = (u: Update) => { const l = lines.get(u.id) ?? doneLines(u); lines.set(u.id, l); return l; };
  for (const e of entries) {
    const v = e.value;
    if (v.kind === "react" || !e.id.endsWith(`~${e.by}`)) continue;
    const who = v.kind === "mark" ? v.who : v.to, whoName = v.kind === "mark" ? v.whoName : v.toName, u = posts.get(v.on);
    if (u ? shared && authorId(u) !== who : !!feed && takenAway(v.said, feed, shared)) continue;
    const there = u && v.words ? linesOf(u).find(l => l.words === v.words) : undefined;
    // What others read cannot be changed, so a line that is not in it was never there. One's own may have been reworded since.
    if (u && v.words && !there && shared) continue;
    const key = keyOf(v.on, v.words), m: Moment = out.get(key) ?? {
      key, on: v.on, said: u?.createdAt ?? v.said, who: { id: who, name: nameOf(who) || whoName || "Someone" }, mine: who === me,
      words: v.words, line: there?.line ?? v.line, marks: [], thanks: [], listed: !!u,
    };
    out.set(key, m);
    const said: Said = { entry: e.id, id: e.by, name: nameOf(e.by) || v.name || "Someone", mine: e.by === me, at: v.kind === "thanks" && v.at !== undefined && v.at < e.at ? v.at : e.at, waiting: e.pending === true };
    if (v.kind === "mark") m.marks.push(said); else m.thanks.push({ ...said, text: v.text.trim() });
  }
  const place = (m: Moment) => { const u = posts.get(m.on), at = u && m.words ? linesOf(u).findIndex(l => l.words === m.words) : -1; return at < 0 ? Infinity : at; };
  for (const m of out.values()) for (const list of [m.marks, m.thanks]) list.sort((a, b) => a.at - b.at || a.entry.localeCompare(b.entry));
  return [...out.values()].map(m => ({ m, at: place(m) })).sort((a, b) => b.m.said - a.m.said || a.m.on.localeCompare(b.m.on) || (a.at === b.at ? 0 : a.at - b.at) || a.m.key.localeCompare(b.m.key)).map(x => x.m);
}

/** The short answers to each check-in, in the order of SAYS, with who gave them. */
export function answersOf(entries: readonly HighlightEntry[], { me, nameOf }: Pick<Look, "me" | "nameOf">): Map<string, Answered[]> {
  const out = new Map<string, Answered[]>();
  for (const e of [...entries].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))) {
    const v = e.value;
    if (v.kind !== "react" || e.id !== reactId(v.on, e.by)) continue;
    const all = out.get(v.on) ?? SAYS.map(({ id, label }): Answered => ({ say: id, label, people: [] }));
    out.set(v.on, all);
    for (const a of all) if (v.say.includes(a.say)) a.people.push({ id: e.by, name: nameOf(e.by) || v.name || "Someone", mine: e.by === me, waiting: e.pending === true });
  }
  return new Map([...out].map(([on, all]) => [on, all.filter(a => a.people.length)]));
}
const mineFirst = (people: readonly { name: string; mine: boolean }[]): string => listNames([...people.filter(p => p.mine).map(() => "You"), ...people.filter(p => !p.mine).map(p => p.name)]);
export const answeredBy = (a: Pick<Answered, "people">): string => mineFirst(a.people);
/** "Marked by you and Ben". */
export const markedBy = (marks: readonly Mark[]): string => `Marked by ${mineFirst(marks).replace(/^You/, "you")}`;

// ------------------------------------------------------------------ the page: by week or month, and by person or words

export type Span = "week" | "month";
export interface Group { start: number; title: string; sub: string; items: Moment[] }
export const readSpan = (saved: unknown): Span => (saved === "month" ? "month" : "week");
const monthStart = (at: number, add = 0): number => { const d = new Date(at); return new Date(d.getFullYear(), d.getMonth() + add, 1).getTime(); };
const capital = (s: string): string => s.charAt(0).toLocaleUpperCase() + s.slice(1);

export function groupsOf(moments: readonly Moment[], span: Span, now: number): Group[] {
  const out: Group[] = [];
  for (const m of moments) {
    const start = span === "week" ? weekStart(m.said) : monthStart(m.said), last = out.at(-1);
    if (last?.start === start) { last.items.push(m); continue; }
    const end = (span === "week" ? weekStart(start, 1) : monthStart(start, 1)) - 1, d = new Date(start), year = d.getFullYear() !== new Date(now).getFullYear();
    const days = `${dateWords(start, now)} to ${dateWords(end, now)}`;
    const title = span === "month" ? capital(d.toLocaleDateString(undefined, { month: "long", ...(year ? { year: "numeric" } : {}) }))
      : start === weekStart(now) ? "This week" : start === weekStart(now, -1) ? "Last week" : days;
    out.push({ start, title, sub: span === "month" ? (start === monthStart(now) ? "This month" : "") : title === days ? "" : days, items: [m] });
  }
  return out;
}

/** Everybody who wrote a line, marked one or gave thanks, by name. */
export function peopleIn(moments: readonly Moment[]): Person[] {
  const all = new Map<string, Person>();
  for (const m of moments) for (const p of [m.who, ...m.marks, ...m.thanks]) if (!all.has(p.id)) all.set(p.id, { id: p.id, name: p.name });
  return [...all.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
/** `person`: their lines, and what they gave thanks for. Every word must be somewhere in the line, the thanks or the names. */
export function fits(m: Moment, person: string | null, query: string): boolean {
  if (person && m.who.id !== person && !m.thanks.some(t => t.id === person)) return false;
  const hay = [m.line, m.who.name, ...m.thanks.flatMap(t => [t.name, t.text])].join(" ").toLocaleLowerCase();
  return query.toLocaleLowerCase().split(/\s+/).filter(Boolean).every(w => hay.includes(w));
}

const things = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
/** The one large line of the page: "4 highlights and 2 thank-yous this week". */
export function headline(items: readonly Moment[], now: number): string {
  for (const [from, when] of [[weekStart(now), "this week"], [weekStart(now, -1), "since last week"], [monthStart(now), "this month"], [-Infinity, "to look back on"]] as const) {
    const some = items.filter(m => m.said >= from), marks = some.filter(m => m.marks.length).length, thanks = some.reduce((n, m) => n + m.thanks.length, 0);
    if (!marks && !thanks) continue;
    return `${[marks ? things(marks, "highlight", "highlights") : "", thanks ? things(thanks, "thank-you", "thank-yous") : ""].filter(Boolean).join(" and ")} ${when}`;
  }
  return "";
}

/** "Ben: “Saved me a day”", or "Ben" when they left it at thank you. */
export const thanksWords = (t: Pick<Thanks, "name" | "mine" | "text">, you = false): string => `${you && t.mine ? "You" : t.name}${t.text ? `: “${t.text}”` : ""}`;
/** What the page shows, as text to paste somewhere else. */
export function asText(groups: readonly Group[], shared: boolean, now: number): string {
  const out: string[] = ["Highlights"];
  for (const g of groups) {
    out.push("", g.sub ? `${g.title}, ${g.sub}` : g.title);
    for (const m of g.items) {
      const day = dateWords(m.said, now);
      out.push(`- ${m.line || `Thanks to ${m.who.name}`} (${shared && m.line ? `${m.who.name}, ` : ""}${day})`, ...m.thanks.map(t => `  - ${m.line ? "Thanks from " : ""}${thanksWords(t)}`));
    }
  }
  return out.join("\n");
}

// ------------------------------------------------------------------ for whoever was thanked, once

/** One thing somebody did for a line of mine since I last saw it. */
export interface News { moment: Moment; thanks: Thanks[]; marks: Mark[] }
/** Someone who opens this for the first time is shown the last week's, and not every one there ever was. */
export const FIRST_LOOK_MS = 7 * 86_400_000;
export const readSeen = (saved: unknown, now: number): number => { const at = (saved as { to?: unknown } | null | undefined)?.to; return time(at) ? at : now - FIRST_LOOK_MS; };

export function newsFor(moments: readonly Moment[], since: number): News[] {
  const fresh = <T extends Said>(list: readonly T[]): T[] => list.filter(s => !s.mine && !s.waiting && s.at > since);
  return moments.flatMap((moment): News[] => {
    const thanks = fresh(moment.thanks), marks = fresh(moment.marks);
    return moment.mine && (thanks.length || marks.length) ? [{ moment, thanks, marks }] : [];
  });
}
/** The newest of these, to remember them as seen. */
export const newsTo = (news: readonly News[]): number => news.reduce((t, n) => Math.max(t, ...n.thanks.map(x => x.at), ...n.marks.map(x => x.at)), 0);
/** "Ben and Cara thanked you", or "Ben marked your work as a highlight". */
export function newsTitle(news: readonly News[]): string {
  const names = (list: readonly Said[]) => [...new Map(list.map(s => [s.id, s.name])).values()];
  const thanks = names(news.flatMap(n => n.thanks)), marks = names(news.flatMap(n => n.marks));
  return thanks.length ? `${listNames(thanks)} thanked you` : marks.length ? `${listNames(marks)} marked your work as a highlight` : "";
}

// ------------------------------------------------------------------ keeping the room from filling up

/** My own short answers under check-ins that have left the list, once their room is needed (keepFor in replies.ts). Highlights and thanks stay. */
export function outdated(entries: readonly HighlightEntry[], me: string, feed: readonly Pick<Update, "id">[], now: number, limit: number): string[] {
  const listed = new Set(feed.map(u => u.id)), keep = keepFor(entries.length, limit);
  return entries.filter(e => e.value.kind === "react" && e.by === me && !e.pending && !listed.has(e.value.on) && now - e.at > keep).map(e => e.id);
}

/** Who wrote a check-in, as an entry keeps it. */
export const writerOf = (u: Update): Person => ({ id: bare((u.author as { id?: string } | undefined)?.id) || ONLY_ME, name: u.author?.name.trim() || "Someone" });
