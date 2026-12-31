// Recordings: what one is and where its pieces are kept. Pure, and everything read back is checked field by field.
//
// A recording is made of parts of about fifteen seconds. Each part is a sound file that plays by itself, and is kept as soon as the
// microphone hands it over, so a window that closes loses the last few seconds at most and never the recording. The keys:
//
//   voice.rec.info:<who>:<id>        when it was made and its parts. Written by the session, which records.
//   voice.rec.mine:<who>:<id>        its name and highlights. Written by the view, where the person gives them.
//   voice.rec.words:<who>:<id>:<n>   what is said in part n, and when. Written by the session.
//   voice.rec.sound:<who>:<id>:<n>   the sound of part n.
//
// `who` is empty in a person's own workspace and the person's id in a team's: Mini keeps a team workspace's data for everybody who signs
// in on this computer, and what one of them recorded is theirs alone.

/** A word (with the marks that touch it) and when it is said, in ms from the start of its part. */
export type Word = readonly [text: string, start: number, end: number];
/** `exact`: the speech service said when. Else it was worked out from where in the sound somebody talks. */
export interface PartWords { words: Word[]; exact: boolean }
export interface Part {
  ms: number;
  mime: string;
  /** The size of the sound, in bytes. */
  size: number;
  /** How loud it is, LEVELS_PER_S times a second, each a digit in base 36. */
  levels: string;
  /** Turned into text, not yet, or it did not work. */
  text: "todo" | "done" | "failed";
}
export interface Info { id: string; at: number; /** It is being recorded. Left behind by a Mini that closed in the middle. */ live: boolean; /** Mini closed in the middle of it, so the last seconds may be missing. */ cut: boolean; parts: Part[]; /** Why writing it down did not work, for the person. */ problem: string }

export const COLORS = ["yellow", "green", "blue", "pink"] as const;
export type Color = (typeof COLORS)[number];
export const COLOR_NAMES: Record<Color, string> = { yellow: "Yellow", green: "Green", blue: "Blue", pink: "Pink" };
/** A highlight goes by time, so it stays where it is when the words are written down again. */
export interface Mark { id: string; start: number; end: number; color: Color; note: string; /** The words, as they were when it was made. */ text: string }
export interface Mine { title: string; marks: Mark[]; /** When it was deleted, 0 when it is not. Its pieces go a moment later, so Undo has all of it. */ gone: number }

export interface Recording extends Info, Mine { ms: number; size: number }

export const LEVELS_PER_S = 8;
export const PART_MS = 15_000;
/** The longest one recording may be. */
export const MAX_MS = 2 * 60 * 60_000;
/** How long more can be added to one. Mini deletes the oldest pieces first, and a recording goes whole when its first piece does (service.ts), so what is added may not be much younger than the beginning. */
export const ADD_MS = 24 * 60 * 60_000;
/** All of them together: about 20 hours. */
export const MAX_BYTES = 300 * 1024 * 1024;
export const TITLE_MAX = 120;
export const NOTE_MAX = 500;
export const MARKS_MAX = 500;
const PARTS_MAX = 1500;
const WORDS_MAX = 4000;

export const PREFIX = "voice.rec.";
export type Kind = "info" | "mine" | "words" | "sound";
/** The start of every key of this kind for this person. */
export const kindKey = (kind: Kind, who: string): string => `${PREFIX}${kind}:${encodeURIComponent(who)}:`;
export const keyOf = (kind: Kind, who: string, id: string, n?: number): string => `${kindKey(kind, who)}${id}${n === undefined ? "" : `:${n}`}`;
export const isId = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9]{6,24}$/.test(v);
export const newId = (now: number): string => `${now.toString(36)}${Math.random().toString(36).slice(2, 8).padEnd(6, "0")}`;

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const num = (v: unknown, max = Number.MAX_SAFE_INTEGER): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : null);
const words = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

function readPart(v: unknown): Part | null {
  const p = rec(v), ms = num(p?.ms, MAX_MS), size = num(p?.size);
  if (!p || ms === null || size === null || typeof p.mime !== "string" || !/^(audio|video)\/[\w.+-]+(;.*)?$/.test(p.mime)) return null;
  return { ms, size, mime: p.mime, levels: typeof p.levels === "string" && /^[0-9a-z]*$/.test(p.levels) ? p.levels : "", text: p.text === "done" || p.text === "failed" ? p.text : "todo" };
}
/** Null for what is no recording. A part that cannot be read makes all of it unreadable: what comes after it would be at the wrong time. */
export function readInfo(v: unknown): Info | null {
  const r = rec(v), at = num(r?.at);
  if (!r || !isId(r.id) || at === null || !Array.isArray(r.parts) || r.parts.length > PARTS_MAX) return null;
  const parts = r.parts.map(readPart);
  return parts.every((p): p is Part => p !== null) ? { id: r.id, at, live: r.live === true, cut: r.cut === true, parts, problem: words(r.problem, 400) } : null;
}
export function readMine(v: unknown): Mine {
  const r = rec(v), marks = Array.isArray(r?.marks) ? r.marks : [];
  return {
    title: words(r?.title, TITLE_MAX), gone: num(r?.gone) ?? 0,
    marks: marks.slice(0, MARKS_MAX).flatMap((m) => {
      const x = rec(m), start = num(x?.start, MAX_MS * 2), end = num(x?.end, MAX_MS * 2);
      if (!x || !isId(x.id) || start === null || end === null || end < start) return [];
      const color: Color = COLORS.find((c) => c === x?.color) ?? COLORS[0];
      return [{ id: x.id, start, end, color, note: words(x.note, NOTE_MAX), text: words(x.text, 2000) }];
    }).sort((a, b) => a.start - b.start),
  };
}
export function readWords(v: unknown): PartWords | null {
  const r = rec(v);
  if (!r || !Array.isArray(r.words)) return null;
  const list = r.words.slice(0, WORDS_MAX).filter((w): w is [string, number, number] => Array.isArray(w) && typeof w[0] === "string" && w[0] !== "" && num(w[1]) !== null && num(w[2]) !== null && w[2] >= w[1]);
  return { words: list.map((w) => [w[0], w[1], w[2]] as const), exact: r.exact === true };
}

export const lengthOf = (parts: readonly Pick<Part, "ms">[]): number => parts.reduce((a, p) => a + p.ms, 0);
export const sizeOf = (parts: readonly Pick<Part, "size">[]): number => parts.reduce((a, p) => a + p.size, 0);
export const whole = (info: Info, mine: Mine): Recording => ({ ...info, ...mine, ms: lengthOf(info.parts), size: sizeOf(info.parts) });
/** Where each part starts, in ms from the start of the recording. */
export function startsOf(parts: readonly Pick<Part, "ms">[]): number[] {
  let at = 0;
  return parts.map((p) => { const s = at; at += p.ms; return s; });
}

/** "written": every part is. "waiting": some were never tried. "failed": some did not work. */
export function textState(r: Pick<Info, "parts">): "written" | "waiting" | "failed" {
  return r.parts.some((p) => p.text === "failed") ? "failed" : r.parts.some((p) => p.text === "todo") ? "waiting" : "written";
}

/** Whether "Record more" is offered: null when it is not, else why it has to wait, "" when it does not. `going`: something is being recorded. */
export function addMore(r: Pick<Recording, "at" | "live" | "ms">, going: boolean, now: number): { why: string } | null {
  if (r.live || now - r.at >= ADD_MS) return null;
  return { why: r.ms >= MAX_MS - 1000 ? "It is two hours long, the most one may be" : going ? "Finish the recording that is going on first" : "" };
}

/** What it is called until the person names it: the day and the time it began, as they say them, with the year once that is over. */
export const nameFor = (at: number, now = Date.now()): string => `Recording, ${new Date(at).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", ...(new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }), hour: "numeric", minute: "2-digit" })}`;
export const nameOf = (r: Pick<Recording, "title" | "at">): string => r.title || nameFor(r.at);

const two = (n: number) => String(n).padStart(2, "0");
/** "0:07", "12:30", "1:02:03". */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}
/** The same for a screen reader: "1 minute 5 seconds". */
export function spokenClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000)), of = [[Math.floor(s / 3600), "hour"], [Math.floor((s % 3600) / 60), "minute"], [s % 60, "second"]] as const;
  return of.filter(([n]) => n > 0).map(([n, w]) => `${n} ${w}${n === 1 ? "" : "s"}`).join(" ") || "0 seconds";
}
/** "under a minute", "12 min", "1 h 5 min". */
export function lasts(ms: number): string {
  const s = Math.round(ms / 1000), m = Math.round(s / 60);
  return s < 60 ? `${s} s` : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}
export const megabytes = (bytes: number): string => (bytes > 0 && bytes < 1024 * 1024 ? "under 1 MB" : `${Math.round(bytes / 1024 / 1024)} MB`);

/** A raw level (0..1) as one digit. Speech is quiet by that measure (about 0.02 to 0.2), so the square root spreads it out. */
export const levelDigit = (raw: number): string => Math.min(35, Math.round(Math.sqrt(Math.max(0, raw)) * 60)).toString(36);
export const levelsOf = (s: string): number[] => Array.from(s, (c) => Number.parseInt(c, 36) / 35);
/** `bars` heights (0..1) for the whole recording: the loudest moment of each stretch, by time and not by how many levels a part has. */
export function wave(parts: readonly Part[], bars: number): number[] {
  const out = new Array<number>(bars).fill(0), total = lengthOf(parts);
  if (!total) return out;
  let at = 0;
  for (const p of parts) {
    const l = levelsOf(p.levels);
    l.forEach((v, i) => {
      const from = Math.floor(((at + (p.ms * i) / l.length) / total) * bars), to = Math.max(from + 1, Math.ceil(((at + (p.ms * (i + 1)) / l.length) / total) * bars));
      for (let b = from; b < Math.min(bars, to); b++) out[b] = Math.max(out[b] ?? 0, v);
    });
    at += p.ms;
  }
  const top = Math.max(0.2, ...out);
  return out.map((v) => v / top);
}
