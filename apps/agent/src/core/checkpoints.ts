// AGT-22 Checkpoint and rewind: the chat's turns as a picker, and the checkpoints the person adds by name. Pure: it reads
// the chat (its items, the run checkpoints kept for its runs, the runs) and changes only the `marks` list it is handed.
//
// A turn is one of the person's messages and the replies up to their next one (core/replay.ts `replayTurns`). "Rewind to
// here" on a turn keeps that turn and sets the later ones aside, putting back the files their runs wrote: the same path
// as Replay's rewind (ui/replayModel.ts), to just before the next turn's message. A named checkpoint ("Add a checkpoint")
// marks the point right after the thread's last item; it holds no files of its own, and rewinding to it is rewinding to
// just before the first message sent after it. Nothing here acts on anything but files the runs themselves wrote.
import { findCheckpointForItem } from "./branch";
import { replayTurns, snapshotLabel, wroteLocally } from "./replay";
import type { ChatMark, Conversation, Run } from "./types";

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
  /** The files and notes its runs wrote, as the rewind names them, from the run checkpoints still kept. */
  files: string[];
  /** One of its runs wrote files whose copies are no longer kept: those stay as they are on a rewind. */
  untracked: boolean;
  /**
   * The next turn's message: "Rewind to here" rewinds to just before it, so this turn is kept. Absent for the newest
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

/** The chat's turns with the files each changed and the checkpoints added in them, oldest first. Reads only. */
export function checkpointPicker(conv: Conversation, runs: Readonly<Record<string, Run | undefined>>): CheckpointPicker {
  const turns = replayTurns(conv);
  const index = new Map(conv.items.map((it, i) => [it.id, i] as const));
  const marks = visibleMarks(conv).map((m) => ({ m, at: index.get(m.afterItemId) ?? -1 }));
  const before: ChatMark[] = [];
  const out: PickerTurn[] = turns.map((t, i) => {
    const files: string[] = [];
    let untracked = false;
    for (const runId of t.runIds) {
      const cp = findCheckpointForItem(conv, runId);
      for (const f of [...(cp?.files ?? [])].sort((a, b) => a.at - b.at)) {
        if (!f.id && !f.path) continue;
        const label = snapshotLabel(f);
        if (!files.includes(label)) files.push(label);
      }
      const run = runs[runId];
      if (!cp && run && wroteLocally(run)) untracked = true;
    }
    const next = turns[i + 1];
    return { turn: i + 1, itemId: t.itemId, text: t.text, at: t.at, files, untracked, ...(next ? { rewindItemId: next.itemId } : {}), marks: [] };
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

/** The name a checkpoint gets when the person gives none: after the newest turn, or the start of the chat. */
export function defaultMarkLabel(conv: Conversation): string {
  const n = replayTurns(conv).length;
  return n ? `After turn ${n}` : "Start of the chat";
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
