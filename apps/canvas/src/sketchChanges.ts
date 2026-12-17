// Changes drawn on the sketch come home (Trail, Labs: Canvas `labsTrail`; docs/design/trail.md "Changes drawn on the sketch come
// home"). A Builder app put on a board as a sketch of its screen (screenSketch.ts) is something people draw on: they drag a
// button above a field, write a new label over a button, add a box for a "Search" field, or take a part off. Those edits are
// design feedback too, so `notes` on `work.feedback.canvas` (feedbackLink.ts) brings them home to Builder beside the comments,
// one note per change, in plain words:
//
//     Added a field to the screen: “Search”           a text or box with words in the frame that the app did not put there
//     Renamed “Save” to “Save draft”                   a part of the app's whose words people changed
//     Taken off the screen: “Delete”                   a part of the app's that is gone from the frame (deleted or moved out)
//     Moved “Save” above “Name”                        a part people moved, against the app's page order
//
// What they are measured from is the in-step record (boardInStep.ts, `sketch`): what Canvas drew and what Builder's Update last
// made it, in the app's words and page order. So a change the app has taken up stops being a difference after the next Update,
// and its note goes by itself. A part Update dimmed as not in the app now is never news. A move is news only where people made
// the board differ from the app's order (boardInStep.ts `peopleMoved`, `notTakenUp`), not where the board kept still while the
// app reordered. Moves are the fewest that explain the order on the board: the parts outside the longest run still in the app's order (when two runs are as long, the parts edited
// last are the ones that moved), each said against its new neighbour; more than a few read as one note.
//
// What leaves: the words of the shapes and what kind of change it was. Never who drew it, a cursor, a vote or a shape's id. Each
// note's id is an opaque hash of the arrival, the kind of change, the shapes involved and the words, so it stays the same across
// reads and Builder's Done holds; `at` is the shape's last edit as the room keeps it (else when the app left Builder), so it does
// not move between reads either. Done in Builder is remembered on this device (`mini.canvas.sketchdone.v1`); nothing on the
// board changes, since there is no thread to mark.
//
// Pure, but for the small store of notes marked done.
import { feedbackNoteId, fitFeedback, WORK_FEEDBACK_LIMITS, type FeedbackNote, type FeedbackPlace, type WorkFeedback } from "@mini/sdk";
import { INSTEP_LIMITS, notTakenUp, peopleMoved, type InStepRecord } from "./boardInStep";
import { isBox, type BoxShape, type Doc, type ShapeId } from "./model";
import { kindOfShape } from "./screenSketch";

/** Where this device keeps the sketch-change notes Builder marked done, newest last. */
export const SKETCH_DONE_KEY = "mini.canvas.sketchdone.v1";
/** At most this many notes marked done are kept; more moves than this on one sketch read as one note. */
export const SKETCH_CHANGE_LIMITS = { done: 200, moves: 4, words: 80 } as const;

export type SketchChangeKind = "added" | "renamed" | "removed" | "moved" | "order";

// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
/** A shape's words on one line, as the record keeps them. */
const wordsOf = (s: unknown): string => (typeof s === "string" ? line(s).slice(0, INSTEP_LIMITS.words) : "");
/** Words in quotes, cut so a note stays short. */
const q = (w: string): string => `“${cut(w, SKETCH_CHANGE_LIMITS.words)}”`;

export interface SketchChangesInput {
  /** The shared board's shapes. */
  doc: Doc;
  /** What this device kept of the arrival (the newest from that project); nothing without a sketch. */
  record: InStepRecord | null | undefined;
  /** The board's key, as Trail's book files arrivals under it. */
  board: string;
  /** When the app left Builder (the arrival's last stop): the time of a change no shape can date. */
  at: number;
  /** When a shape was last written, as the board's room keeps it. */
  editedAt?: (id: string) => number | undefined;
  /** Notes Builder marked done, by id. */
  done?: ReadonlySet<string>;
}

interface Placed { id: string; words: string; cur: string; i: number; s: BoxShape; at: number }

const KIND_WORDS: Record<string, string> = { button: "a button", field: "a field" };

/**
 * The changes people drew on the sketch since Canvas drew it or Update last brought it in step, as notes, newest first. Nothing
 * when the arrival drew no sketch or its frame is gone.
 */
export function sketchChanges(input: SketchChangesInput): FeedbackNote[] {
  const sk = input.record?.sketch;
  if (!sk || !input.record) return [];
  const { doc } = input;
  const box = (id: string): BoxShape | undefined => { const s = doc.get(id as ShapeId); return isBox(s) ? s : undefined; };
  const frame = box(sk.frame);
  if (frame?.kind !== "frame") return [];
  const key = input.record.key;
  const dimmed = new Set(sk.gone ?? []);
  const when = (id: string) => { const t = input.editedAt?.(id); return typeof t === "number" && Number.isFinite(t) && t >= 0 ? Math.round(t) : input.at; };
  const notes: FeedbackNote[] = [];
  const note = (kind: SketchChangeKind, ids: readonly string[], text: string, at: number) => {
    const id = feedbackNoteId("canvas", input.board, "sketch", key, kind, ...ids, text);
    notes.push({ id, text: cut(text, WORK_FEEDBACK_LIMITS.text), at, ...(input.done?.has(id) ? { answered: true } : {}) });
  };

  // The app's parts: still in the frame (renamed, maybe), or taken off. A part Update dimmed is the app's own news, not people's.
  const recorded = new Set(sk.parts.map(([id]) => id));
  const here: Placed[] = [];
  sk.parts.forEach(([id, , words], i) => {
    const s = box(id);
    if (s?.notInApp) return;
    if (!s || s.parent.id !== sk.frame) {
      if (!dimmed.has(id)) note("removed", [id], `Taken off the screen: ${q(words)}`, s ? when(id) : input.at);
      return;
    }
    const cur = wordsOf(s.text);
    here.push({ id, words, cur, i, s, at: when(id) });
    if (cur !== words) note("renamed", [id], cur ? `Renamed ${q(words)} to ${q(cur)}` : `Took the words out of ${q(words)}`, when(id));
  });

  // What people drew in the frame: a text or a box with words that is not one of the app's parts.
  for (const [id, s] of doc) {
    if (!isBox(s) || s.parent.id !== sk.frame || recorded.has(id) || s.notInApp) continue;
    const k = kindOfShape(s), words = wordsOf(s.text);
    if (!k || !words) continue;
    note("added", [id], k === "heading" ? `Added to the screen: ${q(words)}` : `Added ${KIND_WORDS[k]} to the screen: ${q(words)}`, when(id));
  }

  // Moves: the board's order top to bottom (then left to right) against the app's page order, but only where people made the
  // difference (since the board was last left in step, or before and not taken up since): a part the board kept where it was
  // when the app moved others is not people's news.
  const cur = [...here].sort((a, b) => a.s.y - b.s.y || a.s.x - b.s.x || a.i - b.i);
  const app = sk.parts.map(([id]) => id);
  const shown = new Set(notTakenUp(cur, app, peopleMoved(cur, sk.board ?? app, sk.moved)));
  const moved = cur.filter((p) => shown.has(p.id));
  const name = (p: Placed) => q(p.cur || p.words);
  if (moved.length > SKETCH_CHANGE_LIMITS.moves) {
    note("order", cur.map((p) => p.id), `Changed the order of the screen: ${moved.length} parts moved, now ${cur.map(name).join(", ")}`, Math.max(...moved.map((p) => p.at)));
  } else {
    for (const p of moved) {
      const at = cur.indexOf(p), below = cur[at + 1], above = cur[at - 1];
      // Said against the part it now sits on top of, or, at the bottom, the one it now sits under.
      if (below) note("moved", [p.id, below.id], `Moved ${name(p)} above ${name(below)}`, p.at);
      else if (above) note("moved", [p.id, above.id], `Moved ${name(p)} below ${name(above)}`, p.at);
    }
  }
  return notes.sort((a, b) => b.at - a.at);
}

// ------------------------------------------------------------------ fitting them in beside the comments

const jsonLen = (v: unknown) => { try { return JSON.stringify(v)?.length ?? Infinity; } catch { return Infinity; } };

/**
 * The answer with people's comments first, as `fitFeedback` keeps them, then as many sketch changes as still fit (the newest
 * first) within the same limits: at most 50 notes, and the answer within the link's size.
 */
export function fitBoardNotes(comments: readonly FeedbackNote[], changes: readonly FeedbackNote[], place: FeedbackPlace): WorkFeedback {
  const first = fitFeedback(comments, place);
  const kept = [...first.notes];
  const ids = new Set(kept.map((n) => n.id));
  // Counted as fitFeedback counts, so the final fit keeps every note chosen here.
  let size = jsonLen({ notes: [], place }) + kept.reduce((n, x) => n + jsonLen(x) + 1, 0);
  for (const n of [...changes].sort((a, b) => b.at - a.at)) {
    if (kept.length >= WORK_FEEDBACK_LIMITS.notes) break;
    if (ids.has(n.id)) continue;
    const add = jsonLen(n) + 1;
    if (size + add > WORK_FEEDBACK_LIMITS.answerChars) continue;
    size += add;
    kept.push(n);
    ids.add(n.id);
  }
  return fitFeedback(kept, place);
}

// ------------------------------------------------------------------ Done, kept on this device

/** The ids marked done, as stored: well-formed ids only, each once, the newest last. */
export function readSketchDone(stored: unknown): string[] {
  const o = stored as { v?: unknown; ids?: unknown } | null;
  if (!o || typeof o !== "object" || o.v !== 1 || !Array.isArray(o.ids)) return [];
  const ids = o.ids.filter((id): id is string => typeof id === "string" && /^n[0-9a-f]{16}$/.test(id));
  return [...new Set(ids.reverse())].reverse().slice(-SKETCH_CHANGE_LIMITS.done);
}

/** What to store with `id` marked done (or not after all). */
export function keepSketchDone(list: readonly string[], id: string, done: boolean): { v: 1; ids: string[] } {
  const rest = list.filter((x) => x !== id);
  return { v: 1, ids: (done ? [...rest, id] : rest).slice(-SKETCH_CHANGE_LIMITS.done) };
}
