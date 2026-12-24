// Line review notes as a queue for the agent: what the person wrote on a diff, which notes were pinned to the chat
// ("sent"), and how a batch is split so the pinned text reaches the model whole. Pure: no Preact, no host.
import { commentsContext, type ChangeScope, type LineComment } from "./changes";

export const MAX_NOTE_TEXT = 1_200;      // characters of the person's note
export const MAX_NOTE_EXCERPT = 300;     // characters of the quoted line
export const MAX_QUEUE_NOTES = 200;      // per queue
export const NOTE_PIN_BUDGET = 3_600;    // under prompt.ts MAX_PINNED_ITEM_CHARS (4_000)
export const MAX_QUEUES = 50;

export interface ReviewNote extends LineComment {
  id: string;
  /** The scope the note was made in. */
  scope: ChangeScope;
  createdAt: number;
  /** Set when the text was edited. */
  updatedAt?: number;
  /** Set when the note was pinned for the agent. An edit clears it. */
  sentAt?: number;
}

/** What a send delivered, so a note edited during the send is not marked sent. */
export type SentSnapshot = Pick<ReviewNote, "id" | "text" | "updatedAt">;

/** `value` in at most `max` characters, ending in an ellipsis when it was cut. Never leaves half a surrogate pair. */
function clip(value: string, max: number): string {
  if (value.length <= max) return value;
  let end = Math.max(0, max - 1);
  const last = value.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end--;
  return `${value.slice(0, end)}…`;
}

export function addNote(notes: ReviewNote[], comment: LineComment, scope: ChangeScope, now: number, id: string): ReviewNote[] {
  const text = comment.text.trim();
  if (!text || notes.length >= MAX_QUEUE_NOTES) return notes;
  const { stale: _stale, ...fresh } = comment;
  return [...notes, { ...fresh, text: clip(text, MAX_NOTE_TEXT), excerpt: clip(comment.excerpt, MAX_NOTE_EXCERPT), id, scope, createdAt: now }];
}

/** New text for one note. A sent note is queued again: what the agent was given is no longer what the note says. */
export function editNote(notes: ReviewNote[], id: string, text: string, now: number): ReviewNote[] {
  const next = clip(text.trim(), MAX_NOTE_TEXT);
  const note = notes.find((n) => n.id === id);
  if (!note || !next || note.text === next) return notes;
  const { sentAt: _sentAt, ...rest } = note;
  return notes.map((n) => (n === note ? { ...rest, text: next, updatedAt: now } : n));
}

/** `notes` without the ones `drop` picks; the same array when it picks none. */
function without(notes: ReviewNote[], drop: (n: ReviewNote) => boolean): ReviewNote[] {
  return notes.some(drop) ? notes.filter((n) => !drop(n)) : notes;
}

export function removeNote(notes: ReviewNote[], id: string): ReviewNote[] {
  return without(notes, (n) => n.id === id);
}

export function unsentNotes(notes: readonly ReviewNote[], path?: string): ReviewNote[] {
  return notes.filter((n) => n.sentAt === undefined && (path === undefined || n.path === path));
}

export const noteVersion = ({ id, text, updatedAt }: ReviewNote): SentSnapshot => ({ id, text, updatedAt });

export function matchesNoteVersion(note: ReviewNote | undefined, version: SentSnapshot): boolean {
  return note?.id === version.id && note.text === version.text && note.updatedAt === version.updatedAt;
}

export function snapshotOf(notes: readonly ReviewNote[]): SentSnapshot[] {
  return notes.map(noteVersion);
}

/** Whether every note of `snapshot` is still in the queue, unsent and reading as it did when the snapshot was taken. */
export function stillPending(notes: readonly ReviewNote[], snapshot: readonly SentSnapshot[]): boolean {
  const now = new Map(notes.map((n) => [n.id, n]));
  return snapshot.every((d) => { const n = now.get(d.id); return !!n && n.sentAt === undefined && n.text === d.text && n.updatedAt === d.updatedAt; });
}

/** Marks sent only the notes that still read as they did when they were delivered. */
export function markSent(notes: ReviewNote[], delivered: readonly SentSnapshot[], now: number): ReviewNote[] {
  const was = new Map(delivered.map((d) => [d.id, d]));
  const matches = (n: ReviewNote) => { const d = was.get(n.id); return !!d && d.text === n.text && d.updatedAt === n.updatedAt; };
  return notes.some(matches) ? notes.map((n) => (matches(n) ? { ...n, sentAt: now } : n)) : notes;
}

export function clearSent(notes: ReviewNote[]): ReviewNote[] {
  return without(notes, (n) => n.sentAt !== undefined);
}

export function clearUnsent(notes: ReviewNote[]): ReviewNote[] {
  return without(notes, (n) => n.sentAt === undefined);
}

/** Puts back notes deleted together, each where it stood by the time it was written. One that is there already stays as it is. */
export function restoreNotes(notes: ReviewNote[], deleted: readonly ReviewNote[]): ReviewNote[] {
  const have = new Set(notes.map((n) => n.id));
  const back = deleted.filter((n) => !have.has(n.id));
  return back.length ? [...notes, ...back].sort((a, b) => a.createdAt - b.createdAt) : notes;
}

export function patchKey(n: Pick<ReviewNote, "scope" | "path">): string {
  return JSON.stringify([n.scope, n.path]);
}

/**
 * Staleness from the files' present patches: `current` maps `patchKey(note)` to the patch hash now, or `null` when the
 * patch could not be read. Notes whose key is absent are left alone.
 */
export function applyStale(notes: ReviewNote[], current: ReadonlyMap<string, string | null>): ReviewNote[] {
  let changed = false;
  const next = notes.map((n) => {
    const key = patchKey(n);
    if (!current.has(key)) return n;
    const stale = current.get(key) !== n.patchHash;
    if (stale === !!n.stale) return n;
    changed = true;
    const { stale: _stale, ...rest } = n;
    return stale ? { ...rest, stale: true } : rest;
  });
  return changed ? next : notes;
}

export function noteCounts(notes: readonly ReviewNote[]): { unsent: number; sent: number; stale: number; files: number } {
  const unsent = unsentNotes(notes);
  return {
    unsent: unsent.length,
    sent: notes.length - unsent.length,
    stale: unsent.filter((n) => n.stale).length,
    files: new Set(unsent.map((n) => n.path)).size,
  };
}

const MIN_PINNED_EXCERPT = 40;
const MIN_PINNED_PATH = 40;

/**
 * One note's pinned text, within `budget`. The caps on a note do not promise that on their own: the fence escaping and
 * JSON escaping can make one character six. Only the pinned copy is shortened, never the queued note.
 */
function pinnedAlone(note: ReviewNote, budget: number): string {
  let copy: LineComment = note;
  let content = commentsContext([copy]);
  while (content.length > budget) {
    if (copy.excerpt.length > MIN_PINNED_EXCERPT) copy = { ...copy, excerpt: clip(copy.excerpt, Math.max(MIN_PINNED_EXCERPT, copy.excerpt.length >> 1)) };
    // The path, when it is what fills the pin (a repository can hold one long enough, or full of backticks): its tail
    // names the file. Before the person's words then, and otherwise only once they are gone.
    else if (copy.path.length > MIN_PINNED_PATH && (copy.text.length <= 1 || commentsContext([{ ...copy, excerpt: "", text: "" }]).length > budget >> 1))
      copy = { ...copy, path: `…${copy.path.slice(1 - Math.max(MIN_PINNED_PATH, copy.path.length >> 1))}` };
    else if (copy.text.length > 1) copy = { ...copy, text: clip(copy.text, copy.text.length >> 1) };
    else break;
    content = commentsContext([copy]);
  }
  return content;
}

/** The notes as pinned texts, in queue order, each within `budget` so the model's per-item cut never applies. */
export function notePins(notes: readonly ReviewNote[], budget = NOTE_PIN_BUDGET): { content: string; notes: ReviewNote[] }[] {
  const pins: { content: string; notes: ReviewNote[] }[] = [];
  let chunk: ReviewNote[] = [];
  let content = "";
  const close = () => { if (chunk.length) pins.push({ content, notes: chunk }); chunk = []; content = ""; };
  for (const note of notes) {
    const grown = commentsContext([...chunk, note]);
    if (grown.length <= budget) { chunk = [...chunk, note]; content = grown; continue; }
    close();
    chunk = [note];
    content = pinnedAlone(note, budget);
  }
  close();
  return pins;
}

const MAX_LABEL_PATH = 44;

/** A pin's label. Short: the controller clips labels at 120 characters and the prompt at 80. */
export function pinLabel(part: number, parts: number, path?: string): string {
  const where = path ? ` · ${path.length > MAX_LABEL_PATH ? `…${path.slice(1 - MAX_LABEL_PATH)}` : path}` : "";
  return `Diff review comments${where}${parts > 1 ? ` (${part} of ${parts})` : ""}`;
}

// The model-side bounds of pinned context (core/prompt.ts, not exported). review-notes.test.ts holds them to the real
// `pinnedContextBlock`, so a change there fails a test instead of cutting notes.
const PIN_MAX_ITEMS = 20;
const PIN_ITEM_CHARS = 4_000;
const PIN_TOTAL_CHARS = 16_000;
const PIN_CUT_MARK = 7;

/** How many leading `contents` the chat can still take whole, given the pins it already has. */
export function pinsThatFit(existing: readonly { content: string }[], contents: readonly string[]): number {
  let total = existing.reduce((sum, pin) => sum + Math.min(pin.content.trim().length, PIN_ITEM_CHARS) + PIN_CUT_MARK, 0);
  let taken = 0;
  for (const content of contents) {
    const size = content.trim().length;
    if (existing.length + taken >= PIN_MAX_ITEMS || total + size > PIN_TOTAL_CHARS) break;
    total += size;
    taken++;
  }
  return taken;
}

type QueueListener = (notes: ReviewNote[]) => void;
const queues = new Map<string, ReviewNote[]>();
const listeners = new Map<string, Set<QueueListener>>();
const sending = new Set<string>();
const tell = (key: string, notes: ReviewNote[]) => { for (const listener of [...(listeners.get(key) ?? [])]) listener(notes); };

/** Queues for this Agent session, by chat and repository. Not persisted: a reload starts empty. */
export const reviewNoteQueues = {
  key(convId: string, repo: string | undefined): string {
    return JSON.stringify([convId, repo ?? ""]);
  },
  get(key: string): ReviewNote[] {
    return queues.get(key) ?? [];
  },
  /** Applies fn, stores the result (deletes the entry when empty), tells subscribers if the array changed. */
  update(key: string, fn: (notes: ReviewNote[]) => ReviewNote[]): ReviewNote[] {
    const stored = queues.get(key);
    const current = stored ?? [];
    const next = fn(current);
    if (next === current || (!stored && !next.length)) return current;
    if (!next.length) queues.delete(key);
    else {
      if (!stored && queues.size >= MAX_QUEUES) {
        // Room for the new queue: forget the oldest one no pane is showing.
        for (const old of queues.keys()) if (!listeners.has(old) && !sending.has(old)) { queues.delete(old); break; }
      }
      queues.set(key, next);
    }
    tell(key, next);
    return next;
  },
  subscribe(key: string, listener: QueueListener): () => void {
    const set = listeners.get(key) ?? new Set<QueueListener>();
    listeners.set(key, set);
    set.add(listener);
    return () => { set.delete(listener); if (!set.size && listeners.get(key) === set) listeners.delete(key); };
  },
  /** Forget one queue. */
  drop(key: string): void {
    if (queues.delete(key)) tell(key, []);
  },
  /** Claims the queue for one send. False when a send of it is still going, from this pane or one since closed. */
  beginSend(key: string): boolean {
    if (sending.has(key)) return false;
    sending.add(key);
    return true;
  },
  endSend(key: string): void {
    sending.delete(key);
  },
  /** Tests: queues, listeners and sends. */
  reset(): void {
    queues.clear();
    listeners.clear();
    sending.clear();
  },
};
