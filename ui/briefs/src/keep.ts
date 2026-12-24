// One line of a message kept as a task or an event: which line, the day and the hour it names, and what is asked of the two apps.
// Only a press starts any of it, and only what the small form shows leaves the conversation.
import type { Message } from "@mini/types";
import { previewText, type Names } from "@mini/sdk/conversations";
import { dayAt, daysIn, lineKey, linesOf, type Line } from "./brief";

export type KeptAs = "task" | "event";
/** Where the form can send a line: the two above, or a bot. */
export type KeepTo = KeptAs | "bot";
export interface Keep { as: KeptAs; title: string; /** `YYYY-MM-DD`, or "" for a task with no day. */ day: string; /** `HH:mm`, for an event. */ time: string }
/** A line on its way out, as the form first shows it. */
export interface Draft { key: string; title: string; day: string; time: string }

export const TITLE_MAX: Record<KeptAs, number> = { task: 200, event: 120 };
/** The hour an event gets when its line names none. */
export const USUAL_TIME = "09:00";

const HOUR = /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s?([ap])\.?m\b/i;
const CLOCK = /\b([01]?\d|2[0-3]):([0-5]\d)\b/;
/** The first hour a line names, `HH:mm`: "7:30 pm", "7pm" or "19:30". A bare number is not read as one. */
export function timeIn(line: string): string | null {
  const half = HOUR.exec(line), full = CLOCK.exec(line);
  if (half && (!full || half.index <= full.index)) {
    const h = (Number(half[1]) % 12) + (half[3]?.toLowerCase() === "p" ? 12 : 0);
    return `${String(h).padStart(2, "0")}:${half[2] ?? "00"}`;
  }
  return full ? `${full[1]?.padStart(2, "0")}:${full[2]}` : null;
}

/** The line meant: the one words were selected in, else the one just gone to, else one that names a day to come, else an open question, else the first. */
export function lineToKeep(m: Pick<Message, "id" | "body" | "at">, today: string, hint: { picked?: string; went?: string | null; open?: (key: string) => boolean } = {}): Line | null {
  const lines = linesOf(m.body);
  const own = lines.filter((l) => !l.quoted);
  const by = (key?: string | null) => (key ? lines.find((l) => lineKey(m.id, l) === key) : undefined);
  return by(hint.picked) ?? by(hint.went) ?? own.find((l) => daysIn(l.text, dayAt(m.at)).some((d) => d >= today))
    ?? own.find((l) => hint.open?.(lineKey(m.id, l))) ?? own[0] ?? lines[0] ?? null;
}

/** What the form starts with. `said` is what was selected, when that is part of the line. */
export function draftOf(m: Pick<Message, "id" | "at">, line: Line, names: Names, today: string, said = ""): Draft {
  const words = previewText(line.text, names, TITLE_MAX.task);
  const picked = said.replace(/\s+/g, " ").trim();
  return {
    key: lineKey(m.id, line),
    title: picked && words.includes(picked) ? picked : words,
    day: daysIn(line.text, dayAt(m.at)).find((d) => d >= today) ?? "",
    time: timeIn(line.text) ?? USUAL_TIME,
  };
}

/** Why it cannot be added yet, or null. */
export function keepProblem(k: Keep, now = new Date()): string | null {
  if (!k.title.trim()) return "Give it a name.";
  if (k.as === "task") return null;
  if (!k.day) return "Pick a day.";
  if (!k.time) return "Pick a time.";
  return new Date(`${k.day}T${k.time}`).getTime() < now.getTime() - 60_000 ? "That time has already passed." : null;
}

const isKept = (x: unknown): x is KeptAs => x === "task" || x === "event";
/** What this device remembers was kept in one conversation; anything it does not know is left out. */
export function readKept(x: unknown): Map<string, KeptAs> {
  const lines = x && typeof x === "object" ? (x as { lines?: unknown }).lines : null;
  return new Map(lines && typeof lines === "object" ? Object.entries(lines).filter((e): e is [string, KeptAs] => isKept(e[1])) : []);
}
/** The newest this many lines are remembered for one conversation. */
const KEPT_MAX = 100;
export const keptRecord = (m: ReadonlyMap<string, KeptAs>) => ({ v: 1, lines: Object.fromEntries([...m].slice(-KEPT_MAX)) });
