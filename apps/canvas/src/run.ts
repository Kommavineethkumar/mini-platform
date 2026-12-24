// How the agent's run stands, on its own chat's board (Live board, Labs): what the Agent says of it (`doc.now`), the paper notes that show
// what was said about a card and whether the run has taken it, and what can be given to a card. useRun.tsx shows it.
import type { Mood } from "@mini/boardkit";

export const RUN_STATES = ["working", "paused", "asking", "approval", "waiting", "done", "stopped"] as const;
/** Something that waits on the person: a question, or a step that only they may allow. */
export interface Asking {
  ask?: { request: string; prompt: string; choices: { id: string; label: string }[]; words?: boolean; elsewhere?: boolean };
  review?: { request: string; title: string };
  /** Who asks, when it is a helper and not the agent itself: its id in `helpers`, or a bot the work was handed to. */
  by?: { id: string; title: string; card?: string; bot?: boolean };
}
/** `doc.now`, as the Agent writes it (apps/agent core/liveboard/now.ts). */
export interface RunNow extends Asking {
  state: (typeof RUN_STATES)[number];
  /** What else waits on the person at the same time. */
  also?: Asking[];
  /** This agent cannot look at pictures. */
  noPictures?: boolean;
  /** Ids of the messages whose picture it did not get to see. */
  unseen?: string[];
  taken?: string[];
  /** Percent of the agent's memory in use, and at which it compacts. Absent: not known for this model. */
  memory?: { full: number; mark: number; /** The mark is Mini's own. */ usual?: boolean };
  /** What its last compaction kept, line by line. `of` names that compaction: a change is for its lines and no others. */
  kept?: { of: string; lines: string[] };
  /** How many helpers work at once. Absent: this run can have none. */
  atOnce?: number;
  helpers?: RunHelper[];
  /** Its stop points. Absent: this run cannot be held at one. */
  gates?: RunGate[];
  /** What this task has cost so far, and the amount at which it stops and asks. Absent: this model has no known price. */
  spend?: { usd: number; at?: number; about?: boolean };
  /** Ids of the changes (`agent.run.tune.v1`) it has taken, and of those that came too late. */
  heard?: string[];
  late?: string[];
  failed?: string[];
}
/** A stop point on the cable from one card to the next. */
export interface RunGate { from: string; to: string; /** The card it stands in front of. */ title: string; state: (typeof GATE_STATES)[number] }
export const GATE_STATES = ["shut", "asking", "open"] as const;
export const HELPER_STATES = ["waiting", "working", "asking", "done", "failed", "stopped"] as const;
/** Someone who helps the run: put on a card by the person, or the agent's own. */
export interface RunHelper { id: string; card?: string; title: string; /** The agent's own. */ own?: boolean; state: (typeof HELPER_STATES)[number]; line?: string }
/** The same as in the Agent (core/liveboard/tune.ts). */
export const MARK = { min: 30, max: 90, usual: 75 } as const;
export const AT_ONCE = { min: 1, max: 4 } as const;
export const SPEND = { min: 0.05, max: 1000 } as const;
export const MAX_GATES = 12;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const ids = (v: unknown): boolean => v === undefined || Array.isArray(v) && v.length <= 20 && v.every((t) => str(t, 100));

function validAsking({ ask, review, by }: Record<string, unknown>): boolean {
  if (by !== undefined && !(isObj(by) && str(by.id, 200) && str(by.title, 200) && (by.card === undefined || str(by.card, 100)))) return false;
  if (ask !== undefined && !(isObj(ask) && str(ask.request, 200) && str(ask.prompt, 600) && Array.isArray(ask.choices) && ask.choices.length <= 8 && ask.choices.every((c) => isObj(c) && str(c.id, 40) && str(c.label, 100)))) return false;
  if (review !== undefined && !(isObj(review) && str(review.request, 200) && str(review.title, 200))) return false;
  return true;
}
export function validNow(v: unknown): v is RunNow {
  if (!isObj(v) || !(RUN_STATES as readonly unknown[]).includes(v.state)) return false;
  const { taken, also } = v;
  if (!validAsking(v) || also !== undefined && !(Array.isArray(also) && also.length <= 6 && also.every((a) => isObj(a) && validAsking(a) && (a.ask !== undefined || a.review !== undefined)))) return false;
  if (!ids(taken) || !ids(v.heard) || !ids(v.late) || !ids(v.failed) || !ids(v.unseen)) return false;
  const { memory, kept, atOnce, helpers } = v, percent = (n: unknown) => typeof n === "number" && n >= 0 && n <= 100;
  if (memory !== undefined && !(isObj(memory) && percent(memory.full) && percent(memory.mark))) return false;
  if (kept !== undefined && !(isObj(kept) && str(kept.of, 100) && Array.isArray(kept.lines) && kept.lines.length <= 40 && kept.lines.every((l) => typeof l === "string" && l.length <= 300))) return false;
  if (atOnce !== undefined && !(typeof atOnce === "number" && atOnce >= AT_ONCE.min && atOnce <= AT_ONCE.max)) return false;
  if (helpers !== undefined && !(Array.isArray(helpers) && helpers.length <= 12 && helpers.every((h) => isObj(h) && str(h.id, 200) && str(h.title, 200) && (h.card === undefined || str(h.card, 100)) && (h.line === undefined || typeof h.line === "string" && h.line.length <= 300) && (HELPER_STATES as readonly unknown[]).includes(h.state)))) return false;
  const { gates, spend } = v, money = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0;
  if (gates !== undefined && !(Array.isArray(gates) && gates.length <= MAX_GATES && gates.every((g) => isObj(g) && str(g.from, 100) && str(g.to, 100) && str(g.title, 200) && (GATE_STATES as readonly unknown[]).includes(g.state)))) return false;
  if (spend !== undefined && !(isObj(spend) && money(spend.usd) && (spend.at === undefined || money(spend.at)))) return false;
  return (v.state !== "asking" || v.ask !== undefined) && (v.state !== "approval" || v.review !== undefined);
}
/** Everything that waits on the person, in the order to ask it. */
export const askingOf = (now: RunNow | undefined): Asking[] => (now?.state === "asking" || now?.state === "approval" ? [{ ask: now.ask, review: now.ask ? undefined : now.review, by: now.by }, ...(now.also ?? [])] : []);
export const requestOf = (a: Asking | undefined): string | undefined => a?.ask?.request ?? a?.review?.request;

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
export interface Note { id: string; task: string; card: string; text: string; file?: boolean; /** A picture that was given, to be shown on the paper. */ picture?: string; at: number; state: "waiting" | "taken" | "lost"; takenAt?: number }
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
export const noteFoot = (n: Pick<Note, "state" | "file" | "picture">, paused: boolean, unseen?: "blind" | "bad"): string =>
  n.state === "taken" ? (n.picture ? (unseen === "blind" ? "It can't look at pictures" : unseen ? "It couldn't open it" : "Seen") : n.file ? "Read" : "Taken") : n.state === "lost" ? "It ended before this" : paused ? "Waits until it goes on" : n.picture ? "Looks at it at the next step" : n.file ? "Reads it at the next step" : "Takes it at the next step";

// ---------------------------------------------------------------- what it keeps, as the person changes it

/** A kept line on its way to being changed. `line`: which one it was; absent on a line the person adds. */
export interface KeptRow { key: string; line?: number; was: string; text: string }
export const keptRows = (lines: readonly string[]): KeptRow[] => lines.map((l, i) => ({ key: `l${i}`, line: i, was: l, text: l }));
/** Only what the person touched: a line that is shown cut short or masked is never written back as it is shown. */
export function keptEdit(lines: readonly string[], rows: readonly KeptRow[]): { drop?: number[]; change?: { line: number; text: string }[]; add?: string[] } | null {
  const by = new Map(rows.flatMap((r) => (r.line === undefined ? [] : [[r.line, r] as const])));
  const drop = lines.flatMap((_, i) => (by.get(i)?.text.trim() ? [] : [i])), change = rows.flatMap((r) => (r.line !== undefined && r.text.trim() && r.text !== r.was ? [{ line: r.line, text: r.text.trim() }] : []));
  const add = rows.flatMap((r) => (r.line === undefined && r.text.trim() ? [r.text.trim()] : []));
  return drop.length || change.length || add.length ? { ...(drop.length ? { drop } : {}), ...(change.length ? { change } : {}), ...(add.length ? { add } : {}) } : null;
}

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
