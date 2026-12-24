// How the agent's run stands, on its own chat's board (Live board, Labs): what the Agent says of it (`doc.now`), the paper notes that show
// what was said about a card and whether the run has taken it, and what can be given to a card. useRun.tsx shows it.
import type { Mood } from "@mini/boardkit";

export const RUN_STATES = ["working", "paused", "asking", "approval", "waiting", "done", "stopped"] as const;
/** `doc.now`, as the Agent writes it (apps/agent core/liveboard/now.ts). */
export interface RunNow {
  state: (typeof RUN_STATES)[number];
  ask?: { request: string; prompt: string; choices: { id: string; label: string }[]; words?: boolean; elsewhere?: boolean };
  review?: { request: string; title: string };
  taken?: string[];
}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

export function validNow(v: unknown): v is RunNow {
  if (!isObj(v) || !(RUN_STATES as readonly unknown[]).includes(v.state)) return false;
  const { ask, review, taken } = v;
  if (ask !== undefined && !(isObj(ask) && str(ask.request, 200) && str(ask.prompt, 600) && Array.isArray(ask.choices) && ask.choices.length <= 8 && ask.choices.every((c) => isObj(c) && str(c.id, 40) && str(c.label, 100)))) return false;
  if (review !== undefined && !(isObj(review) && str(review.request, 200) && str(review.title, 200))) return false;
  if (taken !== undefined && !(Array.isArray(taken) && taken.length <= 20 && taken.every((t) => str(t, 100)))) return false;
  return (v.state !== "asking" || ask !== undefined) && (v.state !== "approval" || review !== undefined);
}

export const moodOf = (now: RunNow | undefined): Mood => {
  switch (now?.state) {
    case "asking": case "approval": case "waiting": return "ask";
    case "paused": case "stopped": return "stop";
    case "done": return "done";
    default: return "work";
  }
};
/** The run is there to be paused, stopped or told something. */
export const isLive = (now: RunNow | undefined): boolean => !!now && now.state !== "done" && now.state !== "stopped";

// ---------------------------------------------------------------- paper notes

/** Something said about a card, on paper beside it. `lost`: the run ended before it took it. */
export interface Note { id: string; task: string; card: string; text: string; file?: boolean; at: number; state: "waiting" | "taken" | "lost"; takenAt?: number }
/** A note that was taken stays this long, to be seen. */
export const NOTE_STAYS_MS = 45_000;
const NOTES_MAX = 12;

export const addNote = (notes: readonly Note[], n: Omit<Note, "state">): Note[] => [...notes, { ...n, state: "waiting" as const }].slice(-NOTES_MAX);
/** The notes after the run was heard from: the taken ones marked, the old ones put away. The same array when nothing changed. */
export function heardNotes(notes: readonly Note[], task: string, now: RunNow | undefined, at: number): Note[] {
  const taken = new Set(now?.taken), ended = now !== undefined && !isLive(now);
  const next = notes.flatMap((n): Note[] => {
    if (n.takenAt !== undefined && at - n.takenAt >= NOTE_STAYS_MS) return [];
    if (n.task !== task || n.state !== "waiting") return [n];
    return taken.has(n.id) ? [{ ...n, state: "taken", takenAt: at }] : ended ? [{ ...n, state: "lost", takenAt: at }] : [n];
  });
  return next.length === notes.length && next.every((n, i) => n === notes[i]) ? (notes as Note[]) : next;
}
/** What a note says at its foot. */
export const noteFoot = (n: Pick<Note, "state" | "file">, paused: boolean): string =>
  n.state === "taken" ? (n.file ? "Read" : "Taken") : n.state === "lost" ? "It ended before this" : paused ? "Waits until it goes on" : n.file ? "Reads it at the next step" : "Takes it at the next step";

// ---------------------------------------------------------------- what can be given to a card

/** What was given is somebody's writing, its name included: it goes as `file`, never in the words the run takes as the person's (`say`). */
export interface Given { kind: "file" | "link" | "words"; /** What the note shows. */ label: string; say: string; file: { name: string; text: string } }
export const FILE_MAX = 40_000;
/** Files taken from one drop. */
export const GIVE_MAX = 5;
const oneLine = (s: string, max: number): string => { const t = s.replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
const webLink = (s: string): string | null => { try { const u = new URL(s.trim()); return (u.protocol === "https:" || u.protocol === "http:") && !/\s/.test(s.trim()) ? u.href : null; } catch { return null; } };

export function giveLink(raw: string): Given | null {
  const url = webLink(raw);
  return url && url.length <= 2000 ? { kind: "link", label: oneLine(new URL(url).host + new URL(url).pathname.replace(/\/$/, ""), 60), say: "Use the link given on the board.", file: { name: "Link", text: url } } : null;
}
/** Text that was dropped: a link when it is one. It is material somebody wrote, so the run gets it the way it gets a file. */
export function giveWords(raw: string): Given | null {
  const text = raw.trim();
  if (!text) return null;
  return giveLink(text) ?? (text.length > FILE_MAX ? null : { kind: "words", label: oneLine(text, 60), say: "Use these words, given on the board.", file: { name: "Dropped text", text } });
}
/** A file, read as text. Not text, or more than the run can take: why not, in words for the person. */
export function giveFile(name: string, bytes: Uint8Array): Given | { problem: string } {
  const called = oneLine(name, 60) || "The file";
  if (bytes.length > FILE_MAX * 4) return { problem: `${called} is too long for a card. Put it in the project's files and tell me its name.` };
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return { problem: `${called} isn't a text file. Give it to me in the chat instead.` }; }
  if (text.includes("\u0000")) return { problem: `${called} isn't a text file. Give it to me in the chat instead.` };
  if (!text.trim()) return { problem: `${called} is empty.` };
  if (text.length > FILE_MAX) return { problem: `${called} is too long for a card. Put it in the project's files and tell me its name.` };
  return { kind: "file", label: called, say: "Use the file given on the board.", file: { name: oneLine(name, 200) || "file", text } };
}
