// "To bring up" at a meeting (`notes.meeting.add.v1`, `notes.meeting.undo.v1`): a line another app hands over at the
// person's press goes under that heading in the meeting's own note, or waits here until "Take notes" makes the note. Pure:
// reading and saving are in serve.ts.
//
// What is kept (kv `BRING_KEY`, one small list per workspace on this device) is each line with the meeting it is for, where
// it came from, and, once it is in a note, which note and exactly how it reads there. The last is what lets Undo take away
// that line and nothing else, and a second press add nothing.
import { oddRows } from "../unread";
import { scanLines } from "../core";
import { agendaLines, meetingOf } from "./model";
import { isMeetingKey, isTime, sameMeeting, type Meeting } from "./record";

export const BRING_KEY = "meeting.bring";
export const BRING_HEAD = "To bring up";
/** The most lines kept, and the most for one meeting. */
export const KEPT = 300, PER_MEETING = 40;
/** How long after a meeting its lines are kept: long enough for notes written up later. */
export const KEEP_DAYS = 30;
const DAY = 86_400_000, WORDS = 300, LABEL = 40, PARAMS = 4, PARAM = 200;

/** Where a line came from: the app, the view params that open the thing again there, and the app's name as a person says it. */
export interface BringFrom { app: string; params?: Record<string, string>; label: string }
export interface MeetingAddInput {
  key: string;
  series?: string;
  /** The event's title, for what is said when a line can't be added. Not kept. */
  title: string;
  start: number;
  end?: number;
  text: string;
  from?: BringFrom;
  expectedWorkspace?: string;
}
/** `added` false: it was on the list already. `waiting`: the meeting has no note yet, so the line goes in when there is one. */
export interface MeetingAddOutput { id: string; added: boolean; waiting: boolean; noteId?: string }
export interface MeetingUndoInput { id: string; expectedWorkspace?: string }
export interface MeetingUndoOutput { removed: boolean; message?: string }

export interface Bring extends Meeting {
  id: string;
  end: number;
  /** The line as it goes into the note: "- Write the launch post (from Board)". */
  line: string;
  from?: BringFrom;
  /** The app that asked: only it, or the person, takes the line back. */
  by?: string;
  at: number;
  /** The note it went into. `head`: the heading was made for it. */
  noteId?: string;
  head?: true;
}

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const oneLine = (v: unknown, most: number): string => (typeof v === "string" ? v.slice(0, most * 4).replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, most).trim() : "");
const APP = /^[a-z0-9]+(?:[.-][a-z0-9]+){1,7}$/;

/** The known fields of `from`, cut; a param that is not a short word is left out, and a source without an app or a name is none. */
export function bringFrom(v: unknown): BringFrom | undefined {
  const f = rec(v), label = oneLine(f?.label, LABEL);
  if (!f || !label || typeof f.app !== "string" || f.app.length > 100 || !APP.test(f.app)) return undefined;
  const params = Object.entries(rec(f.params) ?? {}).filter((e): e is [string, string] =>
    /^[A-Za-z][A-Za-z0-9]{0,30}$/.test(e[0]) && typeof e[1] === "string" && e[1].length > 0 && e[1].length <= PARAM && !/[\s\p{Cc}]/u.test(e[1])).slice(0, PARAMS);
  return { app: f.app, label, ...(params.length ? { params: Object.fromEntries(params) } : {}) };
}

/** 53 bits of the words, as base 36. */
function fingerprint(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** What was asked, checked and cut. The id follows from the meeting, the source and the words, so a second press is the first one again. */
export function bringOf(input: MeetingAddInput, by: string | undefined, now: number): Bring {
  const m = meetingOf(input, input?.start);
  if (typeof input.title !== "string") throw Object.assign(new Error('"title" must be the event\'s title'), { code: "invalid_input" });
  if (input.end !== undefined && (!isTime(input.end) || input.end <= m.start)) throw Object.assign(new Error('"end" must be a time after "start"'), { code: "invalid_input" });
  const line = agendaLines(oneLine(input.text, WORDS))[0];
  if (!line) throw Object.assign(new Error('"text" must say what to bring up'), { code: "invalid_input" });
  const from = bringFrom(input.from);
  return {
    id: `b_${fingerprint(JSON.stringify([m.key, from?.app ?? "", Object.entries(from?.params ?? {}).sort(), line]))}`,
    ...m, end: input.end ?? m.start, line: from ? `${line} (from ${from.label})` : line,
    ...(from ? { from } : {}), ...(by ? { by } : {}), at: now,
  };
}

/** What storage holds, made safe. */
export function bringList(stored: unknown): Bring[] {
  const rows = rec(stored)?.lines;
  return (Array.isArray(rows) ? rows : []).filter((r): r is Bring => {
    const b = rec(r) as Partial<Bring> | null;
    return !!b && typeof b.id === "string" && /^b_[a-z0-9]{1,16}$/.test(b.id) && isMeetingKey(b.key) && (b.series === undefined || isMeetingKey(b.series))
      && isTime(b.start) && isTime(b.end) && isTime(b.at) && typeof b.line === "string" && /^- \S/.test(b.line) && !b.line.includes("\n") && b.line.length <= WORDS + LABEL + 20
      && (b.noteId === undefined || (typeof b.noteId === "string" && /^n_[a-z0-9]{1,40}$/.test(b.noteId)));
  });
}
/** The list as it is stored in place of `was`. A line in it that cannot be read stays until its meeting is long over. */
export function storedBring(lines: readonly Bring[], was: unknown, now: number): { lines: unknown[] } {
  const odd = oddRows((was ?? undefined) && (rec(was)?.lines ?? "none"), (r) => bringList({ lines: [r] }).length > 0, "What you wanted to bring up in meetings");
  return { lines: [...lines, ...odd.filter((r) => { const end = rec(r)?.end; return !isTime(end) || end + KEEP_DAYS * DAY > now; })] };
}

/** The lines of this very meeting, in the order they were added. */
export const forMeeting = (all: readonly Bring[], m: Meeting): Bring[] => all.filter((b) => sameMeeting(b, m)).sort((a, b) => a.at - b.at);

/** Without what is long over, and never more than `KEPT`: lines that are in a note already go first, then the oldest. */
export function keptLines(all: readonly Bring[], now: number): Bring[] {
  const left = all.filter((b) => b.end + KEEP_DAYS * DAY > now);
  if (left.length <= KEPT) return left;
  const drop = new Set([...left].sort((a, b) => Number(!!b.noteId) - Number(!!a.noteId) || a.at - b.at).slice(0, left.length - KEPT));
  return left.filter((b) => !drop.has(b));
}

// ------------------------------------------------------------------ in the note

const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const bare = (raw: string | undefined): string => (raw ?? "").replace(/\r$/, "");

/** The lines under "To bring up": from the one after the heading up to the next heading. Null without the heading. */
function section(markdown: string): { lines: string[]; head: number; end: number } | null {
  const lines = markdown.split("\n"), seen = scanLines(markdown);
  const heading = (i: number) => (seen[i]?.code ? null : HEADING.exec(bare(lines[i])));
  const head = lines.findIndex((_, i) => heading(i)?.[2]?.toLowerCase() === BRING_HEAD.toLowerCase());
  if (head < 0) return null;
  let end = head + 1;
  while (end < lines.length && !heading(end)) end++;
  return { lines, head, end };
}
const LIST = /^ {0,1}(?:[-*+]|\d{1,3}[.)])\s+(?!\[[xX]\])\S/;

/** How many things the note still has to bring up: the list lines right under the heading, without the ticked ones. */
export function bringCount(markdown: string): number {
  const s = section(markdown);
  return s ? s.lines.slice(s.head + 1, s.end).filter((l) => LIST.test(bare(l))).length : 0;
}

const placeOf = (markdown: string, line: string): { s: NonNullable<ReturnType<typeof section>>; at: number } | null => {
  const s = section(markdown);
  const at = s ? s.lines.findIndex((l, i) => i > s.head && i < s.end && bare(l) === line) : -1;
  return s && at >= 0 ? { s, at } : null;
};
/** Whether the line still reads so under the heading. */
export const hasLine = (markdown: string, line: string): boolean => placeOf(markdown, line) !== null;

/** The note with the lines at the end of its "To bring up" list; `head` when that heading had to be made, before the first one. */
export function putLines(markdown: string, added: readonly string[]): { text: string; head: boolean } {
  const cr = markdown.includes("\r\n") ? "\r" : "", s = section(markdown), put = added.map((l) => l + cr);
  if (s) {
    let last = s.end - 1;
    while (last > s.head && !bare(s.lines[last]).trim()) last--;
    const list = last > s.head && /^\s*(?:[-*+]|\d{1,9}[.)])\s/.test(bare(s.lines[last]));
    s.lines.splice(last + 1, 0, ...(list ? [] : [cr]), ...put, ...(last + 1 === s.end && s.end < s.lines.length ? [cr] : []));
    return { text: s.lines.join("\n"), head: false };
  }
  const lines = markdown.split("\n"), seen = scanLines(markdown);
  // The first line is the note's title, whatever it is written as.
  const next = lines.findIndex((l, i) => i > 0 && !seen[i]?.code && HEADING.test(bare(l)));
  const part = [`## ${BRING_HEAD}${cr}`, cr, ...put];
  if (next > 0) lines.splice(next, 0, ...part, cr);
  else {
    while (lines.length > 1 && !bare(lines[lines.length - 1]).trim()) lines.pop();
    lines.push(...(cr && !lines[lines.length - 1]?.endsWith("\r") ? [`${lines.pop()}${cr}`] : []), cr, ...part, "");
  }
  return { text: lines.join("\n"), head: true };
}

/** The note without the line, and without the heading when it was made for it and nothing else is there. Null when the line was changed, moved, or has something under it. */
export function takeLine(markdown: string, line: string, head: boolean): string | null {
  const found = placeOf(markdown, line);
  if (!found) return null;
  const { s: { lines, head: top, end }, at } = found;
  if (at + 1 < end && /^\s{2,}\S/.test(bare(lines[at + 1]))) return null;
  lines.splice(at, 1);
  if (head && lines.slice(top + 1, end - 1).every((l) => !bare(l).trim())) lines.splice(top, end - 1 - top);
  return lines.join("\n");
}

/** What is said when a line stays. */
export const STAYS = {
  changed: "The line was changed in the notes since, so it stays there.",
  gone: "It is not on the list any more.",
  readOnly: "You marked these notes as read only for agents and apps, so nothing was changed.",
  full: `There are ${PER_MEETING} things to bring up at this meeting already. Take some off first.`,
} as const;
