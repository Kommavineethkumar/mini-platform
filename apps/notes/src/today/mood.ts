// The mood of a day (Journal): one plain line under the title of its note, "Mood: Good", so that it is there in every other
// app that opens the file. Words of the person's own on that line stay when a mood is picked or taken away.
import { scanLines, titleSpan } from "../core";

export const MOODS = ["Great", "Good", "Okay", "Low", "Hard"] as const;
export type Mood = (typeof MOODS)[number];

const LINE = /^\s*(?:[-*]\s+)?(\*\*)?mood\s*:\s*(\*\*)?\s*(.*?)\s*$/i;
/** How many lines with words under the title the mood is looked for in: further down it is a word of the story. */
const REACH = 3;

interface Found { line: number; mood?: Mood; rest: string }
/** The first word when it is a mood, and what the person wrote after it. */
function split(words: string): { mood?: Mood; rest: string } {
  const m = words.match(/^(\p{L}+)(?:[\s,.;:–-]+(.*))?$/u), mood = MOODS.find((x) => x.toLowerCase() === m?.[1]?.toLowerCase());
  return mood ? { mood, rest: m?.[2] ?? "" } : { rest: words };
}
function find(text: string): Found | null {
  const title = titleSpan(text), from = title ? text.slice(0, title.start).split("\n").length : 0, lines = scanLines(text.slice(0, 4000));
  for (let i = from, seen = 0; i < lines.length && seen < REACH; i++) {
    const l = lines[i];
    if (!l?.text.trim()) continue;
    seen++;
    const m = l.code ? null : l.text.match(LINE);
    if (m) return { line: i, ...split(m[3] ?? "") };
  }
  return null;
}

/** The mood of a day's note, and the person's own words beside it. */
export function moodOf(text: string): { mood?: Mood; rest: string } | null {
  const f = find(text);
  return f && { ...(f.mood ? { mood: f.mood } : {}), rest: f.rest };
}

/** The line the mood stands on, 0 for the first; -1 when there is none. */
export const moodLine = (text: string): number => find(text)?.line ?? -1;

/** The note without its mood line: what there is to read. */
export function withoutMood(text: string): string {
  const f = find(text);
  return f ? text.split("\n").filter((_, i) => i !== f.line).join("\n") : text;
}

/** The note with `mood`, or with none. Nothing else in it changes; asked for what it already says, it is the same text. */
export function withMood(text: string, mood: Mood | null): string {
  const f = find(text), lines = text.split("\n"), cr = text.includes("\r\n") ? "\r" : "";
  if (f) {
    if (f.mood === (mood ?? undefined)) return text;
    const raw = lines[f.line] ?? "", said = [mood, f.rest].filter(Boolean).join(", ");
    if (said) { lines[f.line] = `${raw.slice(0, raw.indexOf(":") + 1)}${raw.slice(raw.indexOf(":") + 1).startsWith("**") ? "**" : ""} ${said}${raw.endsWith("\r") ? "\r" : ""}`; return lines.join("\n"); }
    // The empty line that came with it goes too.
    lines.splice(f.line, !(lines[f.line - 1] ?? "").trim() && !(lines[f.line + 1] ?? "x").trim() ? 2 : 1);
    return lines.join("\n");
  }
  if (!mood) return text;
  const title = titleSpan(text), line = `Mood: ${mood}${cr}`;
  if (!title) return `${line}\n${text}`;
  const at = text.slice(0, title.start).split("\n").length;
  const rest = lines.slice(at), body = (rest[0] ?? "x").trim() ? rest : rest.slice(1);
  const head = lines.slice(0, at);
  if (cr && !head[at - 1]?.endsWith("\r")) head[at - 1] += cr;
  return [...head, cr, line, cr, ...(body.length ? body : [""])].join("\n");
}
