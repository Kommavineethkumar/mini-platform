// The list to go back from (ui/Checkpoints.tsx): the chat's turns, and the points the person saved by name. Pure: it reads
// the chat (its items, the copies its runs kept, the runs) and changes only the `marks` list it is handed.
//
// A turn is one of the person's messages and the replies up to their next one (core/replay.ts `replayTurns`). Going back on
// a turn goes to just before its message (ui/GoBack.tsx, ui/replayModel.ts). A saved point ("Save this point") marks the
// place right after the thread's last item; it holds no files of its own, and going back to it is going back to just before
// the first message sent after it.
import { findCheckpointForItem } from "./branch";
import { keepsCopy } from "./files";
import { changedFiles, isCommand } from "./going-back";
import { replayTurns } from "./replay";
import { appName } from "./replay-world";
import type { ChatMark, Conversation, FileSnapshot, Run } from "./types";

/** The most named checkpoints a chat keeps; adding one more drops the oldest. */
export const MAX_MARKS = 50;
/** The longest name a checkpoint keeps, in characters. */
export const MARK_LABEL_MAX = 60;

/** One turn of the picker. */
export interface PickerTurn {
  /** 1-based. */
  turn: number;
  /** The person's message that starts it. */
  itemId: string;
  text: string;
  at: number;
  /** The files and notes its runs wrote, as a person names them (a path, a note's title), from the copies still kept. */
  files: string[];
  /** The apps its runs changed something in some other way (a task added, a page clicked). */
  apps: string[];
  /** One of its runs ran a command. */
  ran: boolean;
  /** One of its runs wrote files whose copies are no longer kept: those stay as they are. */
  untracked: boolean;
  /**
   * The next turn's message: going back to a point saved in this turn goes to just before it. Absent for the newest
   * turn, which is where the chat is now.
   */
  rewindItemId?: string;
  /** Checkpoints the person added in or right after this turn, oldest first. */
  marks: ChatMark[];
}

export interface CheckpointPicker {
  turns: PickerTurn[];
  /** Checkpoints added before the person's first message (a bot's greeting, say): rewinding there sets every turn aside. */
  before: ChatMark[];
  /** The first message, which a rewind to one of `before` goes to just before. */
  firstItemId?: string;
}

const fileName = (f: FileSnapshot) => f.path ?? (f.title ? `“${f.title}”` : /^notes\./.test(f.action) ? "a note" : "an item");
const CHANGED = new Set(["write_local", "destructive", "write_external", "send_publish"]);

/** The chat's turns with the files each changed and the checkpoints added in them, oldest first. Reads only. */
export function checkpointPicker(conv: Conversation, runs: Readonly<Record<string, Run | undefined>>): CheckpointPicker {
  const turns = replayTurns(conv);
  const index = new Map(conv.items.map((it, i) => [it.id, i] as const));
  const marks = visibleMarks(conv).map((m) => ({ m, at: index.get(m.afterItemId) ?? -1 }));
  const before: ChatMark[] = [];
  const out: PickerTurn[] = turns.map((t, i) => {
    const files: string[] = [];
    const apps: string[] = [];
    let untracked = false, ran = false;
    for (const runId of t.runIds) {
      const cp = findCheckpointForItem(conv, runId);
      for (const f of [...(cp?.files ?? [])].sort((a, b) => a.at - b.at)) {
        if (!f.id && !f.path) continue;
        const label = fileName(f);
        if (!files.includes(label)) files.push(label);
      }
      const run = runs[runId];
      if (!cp && run && changedFiles(run)) untracked = true;
      if (run?.bgTasks?.length) ran = true;
      for (const s of run?.steps ?? []) {
        if (s.kind !== "tool" || s.status !== "ok" || s.simulated || !s.action || !s.risk || !CHANGED.has(s.risk) || keepsCopy(s.action)) continue;
        if (isCommand(s.action)) { ran = true; continue; }
        const app = appName(s.action.split(".")[0] ?? "");
        if (!apps.includes(app)) apps.push(app);
      }
    }
    const next = turns[i + 1];
    return { turn: i + 1, itemId: t.itemId, text: t.text, at: t.at, files, apps, ran, untracked, ...(next ? { rewindItemId: next.itemId } : {}), marks: [] };
  });
  for (const { m, at } of marks) {
    // The last turn that started at or before the mark's item holds it.
    let holder: PickerTurn | undefined;
    turns.forEach((t, i) => { if (t.index <= at) holder = out[i]; });
    if (holder) holder.marks.push(m);
    else before.push(m);
  }
  return { turns: out, before, ...(turns[0] ? { firstItemId: turns[0].itemId } : {}) };
}

/** The named checkpoints whose point is in the thread shown now (another branch's are kept but not shown), oldest first. */
export function visibleMarks(conv: Conversation): ChatMark[] {
  const ids = new Set(conv.items.map((it) => it.id));
  return (conv.marks ?? []).filter((m) => ids.has(m.afterItemId)).sort((a, b) => a.at - b.at);
}

/** A checkpoint name as kept: spaces folded, at most `MARK_LABEL_MAX` characters; empty when nothing is left. */
export function cleanMarkLabel(label: string | undefined): string {
  const t = (label ?? "").replace(/\s+/g, " ").trim();
  return t.length > MARK_LABEL_MAX ? `${t.slice(0, MARK_LABEL_MAX - 1).trimEnd()}…` : t;
}

/** The name a saved point gets when the person gives none: after their newest message, by its words, or the start of the chat. */
export function defaultMarkLabel(conv: Conversation): string {
  const last = replayTurns(conv).at(-1);
  if (!last) return "Start of the chat";
  const words = last.text.replace(/\s+/g, " ").trim();
  return words ? cleanMarkLabel(`After: ${words}`) : "After your last message";
}

export type AddMarkResult = { ok: true; mark: ChatMark; renamed: boolean } | { ok: false; reason: "empty" };

/**
 * Add a named checkpoint at the end of the thread to `conv` (in place). A point that already has one gets the new name
 * instead of a second checkpoint (`renamed`). Past `MAX_MARKS` the oldest is dropped. An empty chat has no point to mark.
 */
export function addMark(conv: Conversation, label: string | undefined, opts: { id: string; now: number }): AddMarkResult {
  const last = conv.items[conv.items.length - 1];
  if (!last) return { ok: false, reason: "empty" };
  const name = cleanMarkLabel(label) || defaultMarkLabel(conv);
  const list = conv.marks ?? [];
  conv.marks = list;
  const there = list.find((m) => m.afterItemId === last.id);
  if (there) {
    there.label = name;
    return { ok: true, mark: { ...there }, renamed: true };
  }
  const mark: ChatMark = { id: opts.id, label: name, afterItemId: last.id, at: opts.now };
  list.push(mark);
  while (list.length > MAX_MARKS) list.shift();
  return { ok: true, mark: { ...mark }, renamed: false };
}

/** Forget named checkpoint `id` (in place). False when the chat has no such checkpoint. Nothing else changes. */
export function removeMark(conv: Conversation, id: string): boolean {
  const list = conv.marks ?? [];
  const i = list.findIndex((m) => m.id === id);
  if (i < 0) return false;
  list.splice(i, 1);
  if (!list.length) delete conv.marks;
  return true;
}
