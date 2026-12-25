// "Hand over before you are away": what somebody has open goes to teammates for a few days, in one go. Pure: useHandovers.ts keeps
// the room, HandoverEdit.tsx is where it is written, and Handovers.tsx shows it to whoever wrote it, whoever takes a line, and the
// rest of the project.
//
// The project's shared room "handover" (this app's own) holds two kinds of entry. "handover": one for each person, their whole list,
// so two windows of one person meet in it and two people never do. "answer": one for each line and person, what the teammate named on
// it says: that they have it or cannot take it, and later what came of it. Each counts only when the Portal recorded it from the
// very person its id names, and an answer only from whoever the line names now.
//
// An answer is to the line as it then was. Each line carries a number that goes up when its words change or it goes to somebody (`n`),
// and the answer the number it was given to, so nobody is held to words they did not see. Both times are calendar days, read
// where each person is.
import { dateWords, dayStart, dayString, localDay, plusDays } from "./days";
import { helpWords, shortText, type OpenBlocker } from "./openBlockers";
import type { Need } from "./askHelp";
import { tidyWords } from "./questions";
import type { Person } from "./round";
import { checklistOf, type SignEntry } from "./signoffs";
import { nextWorkingDay } from "./yourDay";

export const ROOM = "handover";
/** Together they stay well inside the 64 KB of one entry, in any script. */
export const MOST = 30, TEXT_MAX = 300, WORDS_MAX = 200;
const NAME_MAX = 80, ID_MAX = 200, N_MAX = 1_000_000;
/** The furthest day somebody can be back. */
export const AWAY_MAX = 366;

/** `to`: who takes it. Left out while nobody is chosen. */
export interface Line { id: string; text: string; to?: Person; n: number }
/** `back`: the day they are here again, "YYYY-MM-DD". `closed`: over for everyone; it stays a while without its lines, so that it can be put back. */
export interface HandoverValue { kind: "handover"; name: string; back: string; lines: Line[]; closed?: true }
export type Outcome = "done" | "left";
/** `who`: whose handover the line is in. `words`: a few more, to what was said last. */
export interface AnswerValue { kind: "answer"; who: string; line: string; n: number; name: string; say: "have" | "cant"; came?: Outcome; words?: string }
export type HandValue = HandoverValue | AnswerValue;
export interface HandEntry { id: string; value: HandValue; seq: number; by: string; at: number; pending?: true }

export const handoverId = (by: string): string => `h:${by}`;
export const answerId = (line: string, by: string): string => `a:${line}~${by}`;

const text = (v: unknown, max: number, min = 1): v is string => typeof v === "string" && v.trim().length >= min && v.length <= max;
const count = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= N_MAX;
const isId = (v: unknown): v is string => typeof v === "string" && /^[\w-]{1,64}$/.test(v);
export const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T00:00Z`)) && new Date(`${v}T00:00Z`).toISOString().startsWith(v);

/** Why a value cannot be kept, or null. What does not fit is refused on the way out and left out on the way in. */
export function handProblem(id: string, value: unknown): string | null {
  const v = value as Partial<Record<string, unknown>> | null;
  if (!v || typeof v !== "object" || !text(v.name, NAME_MAX, 0)) return "not a handover";
  if (v.kind === "answer") {
    if (!isId(v.line) || !text(v.who, ID_MAX) || !count(v.n) || !id.startsWith(answerId(v.line, "")) || id === answerId(v.line, "")) return "not this line’s answer";
    return (v.say === "have" || v.say === "cant") && (v.came === undefined || (v.say === "have" && (v.came === "done" || v.came === "left"))) && (v.words === undefined || text(v.words, WORDS_MAX)) ? null : "an answer needs what was said";
  }
  if (v.kind !== "handover" || !id.startsWith(handoverId("")) || id === handoverId("") || !isDay(v.back) || (v.closed !== undefined && v.closed !== true)) return "a handover needs the day its writer is back";
  const lines = v.lines, fits = (l: Partial<Record<keyof Line, unknown>> | null) => {
    const to = l?.to as Partial<Person> | null | undefined;
    return !!l && typeof l === "object" && isId(l.id) && text(l.text, TEXT_MAX) && count(l.n) && (to === undefined || (!!to && typeof to === "object" && text(to.id, ID_MAX) && text(to.name, NAME_MAX, 0)));
  };
  if (!Array.isArray(lines) || lines.length > MOST || (!lines.length && !v.closed) || !lines.every(fits)) return "a handover needs its lines";
  return new Set(lines.map(l => l.id)).size === lines.length ? null : "a handover has each line once";
}

// ------------------------------------------------------------------ what is handed over, and what came of it

export type State = "nobody" | "waits" | "have" | "cant" | "done" | "left";
export interface Row {
  id: string; n: number; text: string; state: State;
  to?: Person & { mine: boolean; /** The project's people are known and they are not among them. */ gone?: true };
  words?: string;
  /** They answered, and the line was changed after that. */
  changed?: true;
}
export interface Handover {
  who: string; name: string; mine: boolean; back: string; at: number;
  /** The day has come. */
  over: boolean;
  /** Written while this computer was offline, so nobody else has it yet. */
  unsent: boolean;
  rows: Row[];
}
/** After this many days nobody but its writer is shown a handover that was never closed. */
export const SHOWN_AFTER = 14;
const days = (from: string, to: string): number => localDay(dayStart(to)) - localDay(dayStart(from));

/** Every handover that is on, the first one to end first. `people`: who can add to the project, when that is known. */
export function handoversOf(entries: readonly HandEntry[], me: string, nameOf: (id: string) => string | undefined, today: string, people?: readonly Pick<Person, "id">[] | null): Handover[] {
  const byId = new Map(entries.map(e => [e.id, e]));
  return entries.flatMap((e): Handover[] => {
    const v = e.value;
    if (v.kind !== "handover" || v.closed || e.id !== handoverId(e.by) || (e.by !== me && days(v.back, today) >= SHOWN_AFTER)) return [];
    const rows = v.lines.map(({ id, n, text: words, to }): Row => {
      if (!to) return { id, n, text: words, state: "nobody" };
      const said = byId.get(answerId(id, to.id)), a = said?.value, own = said && a?.kind === "answer" && said.by === to.id && a.who === e.by ? a : undefined, now = own?.n === n ? own : undefined;
      return {
        id, n, text: words, state: !now ? "waits" : now.say === "cant" ? "cant" : now.came ?? "have",
        to: { id: to.id, name: nameOf(to.id) || to.name || "Someone", mine: to.id === me, ...(people && !people.some(p => p.id === to.id) ? { gone: true as const } : {}) },
        ...(now?.words ? { words: now.words } : {}), ...(own && !now ? { changed: true as const } : {}),
      };
    });
    return [{ who: e.by, name: nameOf(e.by) || v.name || "Someone", mine: e.by === me, back: v.back, at: e.at, over: v.back <= today, unsent: e.pending === true, rows }];
  }).sort((a, b) => a.back.localeCompare(b.back) || a.name.localeCompare(b.name) || a.who.localeCompare(b.who));
}

/** The lines that name me. */
export const myRows = (h: Handover): Row[] => h.rows.filter(r => r.to?.mine);
/** Those I am still to answer. */
export const waitsForMe = (h: Handover): Row[] => myRows(h).filter(r => r.state === "waits");
/** I have something of theirs, or am asked to. */
export const isTaker = (h: Handover): boolean => !h.mine && myRows(h).some(r => r.state !== "cant");
/** While its writer is away, a line that nobody has or will have. */
export const needsSomeone = (h: Handover, r: Row): boolean => !h.over && (r.state === "nobody" || r.state === "cant" || (!!r.to?.gone && r.state !== "done" && r.state !== "left"));

/** Something in it is the reader's to press now, so it stands open. */
export const callsForMe = (h: Handover): boolean => h.mine ? h.over || h.rows.some(r => r.state === "cant" || (needsSomeone(h, r) && !!r.to))
  : myRows(h).some(r => r.state === "waits" || (h.over && r.state === "have"));

// ------------------------------------------------------------------ in words

export const things = (n: number): string => `${n} ${n === 1 ? "thing" : "things"}`;
/** "tomorrow", "Monday", then "5 Jan": the day somebody is back. */
export function backWords(back: string, today: string): string {
  const ahead = days(today, back);
  if (ahead === 0) return "today";
  if (ahead === 1) return "tomorrow";
  const at = dayStart(back);
  return ahead > 1 && ahead < 7 ? new Date(at).toLocaleDateString(undefined, { weekday: "long" }) : dateWords(at, dayStart(today));
}
const some = (list: readonly [number, string][]): string => list.flatMap(([n, words]) => n ? [`${n} ${words}`] : []).join(", ");
const how = (rows: readonly Row[], state: State): number => rows.filter(r => r.state === state).length;

/** The one line that stands for a handover, for whoever reads it. */
export function titleOf(h: Handover, today: string): string {
  const until = `until ${backWords(h.back, today)}`, mine = myRows(h);
  if (h.mine) {
    if (!h.over) return `You hand over ${things(h.rows.length)} ${until}`;
    const done = how(h.rows, "done"), left = how(h.rows, "left");
    return `You are back: ${some([[done, "done"], [left, "left for you"], [h.rows.length - done - left, "with no word"]])}`;
  }
  const taken = mine.filter(r => r.state !== "cant");
  if (!taken.length) return h.over ? `${h.name} handed over ${things(h.rows.length)}` : `${h.name} hands over ${things(h.rows.length)} ${until}`;
  if (h.over) { const open = how(taken, "have") + how(taken, "waits"); return open ? `${h.name} is back. Say what came of ${things(open)}` : `${h.name} is back, and sees what you did`; }
  return waitsForMe(h).length ? `${h.name} hands you ${things(taken.length)} ${until}` : `You have ${things(taken.length)} from ${h.name} ${until}`;
}
/** Where its lines stand, for whoever wrote it: "2 taken, 1 waits for an answer". Nothing once they are back, as the title says it. */
export function standing(h: Handover): string {
  if (h.over) return "";
  const need = h.rows.filter(r => needsSomeone(h, r)), rest = h.rows.filter(r => !need.includes(r)), n = how(rest, "waits");
  return some([[how(rest, "have"), "taken"], [how(rest, "done"), "done"], [how(rest, "left"), "left for you"], [n, n === 1 ? "waits for an answer" : "wait for an answer"], [need.length, "with nobody"]]);
}
/** What stands under a line. `mine`: the reader wrote the handover. */
export function rowWords(h: Handover, r: Row): string {
  if (!r.to) return h.over ? "Nobody had this" : "Nobody has this yet";
  const you = r.to.mine, who = you ? "You" : r.to.name, back = h.mine ? "you" : h.name;
  if (r.to.gone && (r.state === "waits" || r.state === "have") && !you) return `${who} ${r.state === "have" ? "had this, and " : ""}can no longer answer here`;
  switch (r.state) {
    case "waits": return you ? (r.changed ? `${h.name} changed this after you answered` : h.over ? "You have not answered" : "") : h.over ? `${who} did not answer` : `${who} has not answered yet`;
    case "have": return you ? "You have it" : h.over ? `${who} had this, and has not said what came of it` : `${who} has it`;
    case "cant": return you ? "You cannot take it" : `${who} cannot take it`;
    case "done": return `${who} marked it done`;
    default: return `${who} left it for ${back}`;
  }
}

// ------------------------------------------------------------------ writing one

/** A line while it is being written. */
export interface DraftLine { id: string; text: string; to?: Person }
/** What the lines say, ready to share, or the sentence that says what to put right first. A line nobody wrote in is left out. `was`: the handover it changes. */
export function readDraft(back: string, lines: readonly DraftLine[], was: HandoverValue | undefined, today: string): { back: string; lines: Line[] } | { problem: string } {
  const before = new Map(was?.lines.map(l => [l.id, l])), out: Line[] = [];
  for (const { id, text: raw, to } of lines) {
    const words = tidyWords(raw), old = before.get(id);
    if (!words) continue;
    if (words.length > TEXT_MAX) return { problem: `Keep a line to ${TEXT_MAX} characters. “${words.slice(0, 40).trimEnd()}…” has ${words.length}.` };
    const same = old && old.text === words && old.to?.id === to?.id;
    out.push(same ? old : { id, text: words, ...(to ? { to } : {}), n: (old?.n ?? 0) + 1 });
  }
  if (!out.length) return { problem: "Write at least one thing to hand over." };
  if (out.length > MOST) return { problem: `${MOST} lines at most. Take out ${out.length - MOST}.` };
  if (!isDay(back)) return { problem: "Choose the day you are back." };
  const ahead = days(today, back);
  if (ahead < 1) return { problem: "Choose a day after today. It is the first day you are here again." };
  return ahead > AWAY_MAX ? { problem: "Choose a day within a year." } : { back, lines: out };
}
/** The same handover with one line in somebody else's hands. Null when it no longer has that line. */
export const givenTo = (v: HandoverValue, line: string, to: Person): HandoverValue | null =>
  v.lines.some(l => l.id === line) ? { ...v, lines: v.lines.map(l => l.id === line ? { ...l, to, n: l.n + 1 } : l) } : null;

/** Everybody the lines name, each once. */
export const takersOf = (lines: readonly Pick<DraftLine, "text" | "to">[]): Person[] => [...new Map(lines.flatMap(l => l.to && l.text.trim() ? [[l.to.id, l.to] as const] : [])).values()];

// ------------------------------------------------------------------ what is mine and open

/** `key`: the same for the same thing, so it is offered once. */
export interface Offered { key: string; text: string }
const cutTo = (s: string): string => { const t = tidyWords(s); return t.length <= TEXT_MAX ? t : `${t.slice(0, TEXT_MAX - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…`; };

/** What the open blockers and handovers say is mine: my blockers, what I was asked and have not answered, whom I help, and what I have from somebody else who is away. */
export function openOf(open: readonly OpenBlocker[], needs: readonly Need[], handovers: readonly Handover[]): Offered[] {
  const asked = new Set(needs.map(n => n.b.key));
  return [
    ...open.filter(b => b.mine).map(b => ({ key: `b:${b.key}`, text: `In my way: ${b.text}${b.helpers.length ? ` (${helpWords(b.helpers)})` : ""}` })),
    ...needs.map(({ b }) => ({ key: `b:${b.key}`, text: `Answer ${b.name} about “${shortText(b.text)}”` })),
    ...open.filter(b => !b.mine && !asked.has(b.key) && b.helpers.some(h => h.mine)).map(b => ({ key: `b:${b.key}`, text: `Help ${b.name} with “${shortText(b.text)}”` })),
    ...handovers.filter(h => !h.mine).flatMap(h => myRows(h).filter(r => r.state === "have").map(r => ({ key: `h:${r.id}`, text: `From ${h.name}: ${r.text}` }))),
  ].map(o => ({ ...o, text: cutTo(o.text) }));
}
/**
 * The sign-offs I still owe. A line of a release checklist names nobody, so only my own word says that one is mine: I said it is not
 * ready, or I signed it and it reads otherwise now. What somebody else signed since is no longer open.
 */
export function owedSignoffs(entries: readonly SignEntry[], milestones: readonly { id: string; title: string }[], me: string, now: number): Offered[] {
  return milestones.flatMap(m => checklistOf(entries, m.id, me, () => undefined, now).lines
    .filter(l => l.state !== "signed" && l.said.some(s => s.mine && (!s.counts || s.say === "not_ready")))
    .map(l => ({ key: `s:${l.id}`, text: cutTo(`Sign off “${l.title}” for ${m.title}`) })));
}

// ------------------------------------------------------------------ what Schedule says

/** Schedule's answer about the day, for this app's own screen. Only the dates are kept of it: not what the days are called, and nothing of it is shared. */
export const DAY_ACTION = "schedule.day.v1";
export const AHEAD_DAYS = 30;
/** `from`: the first day away. `end`: the day after the last. */
export interface Away { from: string; end: string }
const WHOLE = /^(\d{4}-\d{2}-\d{2})T00:00$/;

/**
 * The next days off, when they begin today or tomorrow: whole days on the person's own schedule, at least two in a row. They say
 * nothing of being away, so this is a question to ask and never a fact (away.ts reads what somebody said themselves). Null when there are none, or it is no answer.
 */
export function awaySoon(out: unknown, today: string): Away | null {
  const answer = out && typeof out === "object" ? out as Record<string, unknown> : null;
  if (!answer || !Array.isArray(answer.events) || typeof answer.problem === "string") return null;
  const spans = answer.events.flatMap((x): Away[] => {
    const e = (x && typeof x === "object" ? x : {}) as Record<string, unknown>, from = typeof e.start === "string" ? WHOLE.exec(e.start)?.[1] : undefined, end = typeof e.end === "string" ? WHOLE.exec(e.end)?.[1] : undefined;
    if (!isDay(from) || !isDay(end) || end <= from || !(e.busy === true || e.private === true || e.mine === true)) return [];
    return [{ from, end }];
  }).sort((a, b) => a.from.localeCompare(b.from) || b.end.localeCompare(a.end));
  const joined: Away[] = [];
  for (const s of spans) {
    const last = joined.at(-1);
    if (!last || s.from > last.end) joined.push(s);
    else if (s.end > last.end) joined[joined.length - 1] = { from: last.from, end: s.end };
  }
  return joined.find(s => s.from >= today && s.from <= plusDays(today, 1) && days(s.from, s.end) >= 2) ?? null;
}

/** The first working day at or after the end of the days away. */
export const backAfter = (a: Away): string => dayString(nextWorkingDay(dayStart(plusDays(a.end, -1))));

// ------------------------------------------------------------------ keeping the room from filling up

const DAY = 86_400_000, NEARLY_FULL = 0.9;
/**
 * My own entries that no page goes by any more, never anyone else's: my handover a week after I closed it, or two months after I was
 * back, and my answers to lines that have been gone, or somebody else's, for a week. A day is enough when the room is nearly full.
 */
export function outdated(entries: readonly HandEntry[], me: string, today: string, now: number, limit: number): { id: string; seq: number }[] {
  const wait = entries.length >= limit * NEARLY_FULL ? DAY : 7 * DAY, byId = new Map(entries.map(e => [e.id, e]));
  return entries.filter(e => {
    if (e.by !== me || e.pending) return false;
    const v = e.value;
    if (v.kind === "handover") return v.closed ? now - e.at > wait : days(v.back, today) > 60;
    const from = byId.get(handoverId(v.who)), of = from?.by === v.who && from.value.kind === "handover" ? from.value : undefined;
    return !(of && !of.closed && of.lines.some(l => l.id === v.line && l.to?.id === me)) && now - Math.max(e.at, from?.at ?? 0) > wait;
  }).map(e => ({ id: e.id, seq: e.seq }));
}
