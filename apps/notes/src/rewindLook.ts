// Replay (Agent labs, app setting `labsReplay`): what taking one Agent step back would do to a note, drawn over the note.
// The hub (agent.html#replay) has the world panel "sit next to the real app and ghost the changes onto it"; the Editor
// does it for files (Show over the code). Note edits leave no kept copy in the Agent, so Replay takes them back through
// Notes' own way back (`notes.revisions.restore.v1`, or `notes.delete.v1` for a note it made). When the person presses
// Show over the note in Replay, the Agent opens Notes with view params `{ noteId, rewindLook }` naming only ids and
// times, never text. Notes reads the version it would put back from its own storage and draws, over the note as it is
// now, which lines would go and which would come back.
//
// It only shows. Nothing here writes, saves or restores; taking the step back stays on Replay's two-press buttons with
// Undo. Pure: the panel hands in the texts it read.

/** What Replay asks Notes to draw: the step's way back, as its kept answer named it. */
export interface RewindLook {
  noteId: string;
  /** `text`: a version put back (`notes.revisions.restore.v1`); `trash`: the note moved to Trash (`notes.delete.v1`). */
  kind: "text" | "trash";
  /** The version a `text` take-back puts back. */
  revisionId?: string;
  /** The note's edit time the way back was made for; Notes refuses the take-back once the note changed since. */
  expectedUpdatedAt: number;
  /** The step's title in Replay ("Edit note"). */
  step: string;
  /** Its turn in the chat, from 1. */
  turn: number;
}

const REVISION_ID = /^r_[a-z0-9]+$/;
const NOTE_ID = /^[a-z0-9_-]{1,80}$/i;
/** One plain line: control characters and bidi marks out, at most 80 characters. */
function lineOf(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  const t = v.replace(/[\u0000-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩]/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return undefined;
  const chars = [...t];
  return chars.length > 80 ? `${chars.slice(0, 79).join("").trimEnd()}…` : t;
}

/** The `rewindLook` of a view's params, checked; undefined for anything else, so a malformed ask only draws nothing. */
export function rewindLookOf(params: unknown): RewindLook | undefined {
  if (!params || typeof params !== "object") return undefined;
  const p = params as { noteId?: unknown; rewindLook?: unknown };
  const r = p.rewindLook;
  if (!r || typeof r !== "object" || typeof p.noteId !== "string" || !NOTE_ID.test(p.noteId)) return undefined;
  const l = r as { kind?: unknown; revisionId?: unknown; expectedUpdatedAt?: unknown; step?: unknown; turn?: unknown };
  if (l.kind !== "text" && l.kind !== "trash") return undefined;
  if (typeof l.expectedUpdatedAt !== "number" || !Number.isFinite(l.expectedUpdatedAt)) return undefined;
  if (l.kind === "text" && (typeof l.revisionId !== "string" || !REVISION_ID.test(l.revisionId))) return undefined;
  const turn = typeof l.turn === "number" && Number.isInteger(l.turn) && l.turn > 0 ? l.turn : 1;
  return {
    noteId: p.noteId, kind: l.kind, expectedUpdatedAt: l.expectedUpdatedAt, turn,
    step: lineOf(l.step) ?? "this step",
    ...(l.kind === "text" ? { revisionId: l.revisionId as string } : {}),
  };
}

/** One row of the drawing: a line that stays, one the take-back removes, or one it brings back. */
export interface LookRow { kind: "same" | "gone" | "back"; text: string }
/** Unchanged lines folded away between changes. */
export interface LookFold { kind: "fold"; count: number }

/** The most lines either side may have; past this nothing is drawn (the work grows with their product). */
export const LOOK_MAX_LINES = 2000;
/** Unchanged lines kept around each change. */
const CONTEXT = 2;

/** Lines from `now` to `then`, as rows: an LCS line diff. Undefined when either side is past `LOOK_MAX_LINES`. */
export function lookRows(now: string, then: string): LookRow[] | undefined {
  const a = now.split("\n");
  const b = then.split("\n");
  if (a.length > LOOK_MAX_LINES || b.length > LOOK_MAX_LINES) return undefined;
  // Trim the shared start and end first, so the table covers only the part that differs.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const n = midA.length;
  const m = midB.length;
  const table: Uint32Array[] = [];
  for (let i = 0; i <= n; i++) table.push(new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    const row = table[i] as Uint32Array;
    const below = table[i + 1] as Uint32Array;
    for (let j = m - 1; j >= 0; j--) {
      row[j] = midA[i] === midB[j] ? (below[j + 1] as number) + 1 : Math.max(below[j] as number, row[j + 1] as number);
    }
  }
  const rows: LookRow[] = a.slice(0, start).map((text) => ({ kind: "same", text }));
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && midA[i] === midB[j]) { rows.push({ kind: "same", text: midA[i] as string }); i++; j++; }
    else if (j < m && (i >= n || ((table[i] as Uint32Array)[j + 1] as number) >= ((table[i + 1] as Uint32Array)[j] as number))) { rows.push({ kind: "back", text: midB[j] as string }); j++; }
    else { rows.push({ kind: "gone", text: midA[i] as string }); i++; }
  }
  for (const text of a.slice(endA)) rows.push({ kind: "same", text });
  return rows;
}

/** The rows with long unchanged stretches folded, keeping `CONTEXT` lines around each change. */
export function foldRows(rows: readonly LookRow[]): (LookRow | LookFold)[] {
  const near = rows.map(() => false);
  for (const [i, r] of rows.entries()) {
    if (r.kind === "same") continue;
    for (let k = Math.max(0, i - CONTEXT); k <= Math.min(rows.length - 1, i + CONTEXT); k++) near[k] = true;
  }
  const out: (LookRow | LookFold)[] = [];
  let run = 0;
  for (const [i, r] of rows.entries()) {
    if (r.kind === "same" && !near[i]) { run++; continue; }
    if (run) { out.push({ kind: "fold", count: run }); run = 0; }
    out.push(r);
  }
  if (run) out.push({ kind: "fold", count: run });
  return out;
}

/** What the panel draws. */
export type LookState =
  | { at: "rows"; rows: (LookRow | LookFold)[]; gone: number; back: number }
  /** The whole note would go to Trash. */
  | { at: "trash" }
  /** Nothing is drawn, with the reason. */
  | { at: "none"; reason: string };

const lines = (n: number) => `${n} ${n === 1 ? "line" : "lines"}`;

/** The headline over the drawing. */
export const lookTitle = (l: Pick<RewindLook, "step" | "turn">) => `If Replay takes back “${l.step}” in turn ${l.turn}`;

/**
 * What to draw for `look` over the note as it is now. `note` is the open note as Notes has it (its saved edit time and
 * the text on screen, which counts unsaved typing); `version` is the text of the version a `text` take-back puts back,
 * or undefined when Notes keeps no such version any more.
 */
export function lookState(look: RewindLook, note: { text: string; updatedAt: number; saved: boolean } | undefined, version: string | undefined): LookState {
  if (!note) return { at: "none", reason: "That note is not open here, so nothing is drawn." };
  if (!note.saved) return { at: "none", reason: "This note has typing that is not saved yet, so nothing is drawn. It shows once the note is saved." };
  if (note.updatedAt !== look.expectedUpdatedAt) {
    return { at: "none", reason: "This note changed since that step, so taking it back would leave the note as it is. Nothing is drawn." };
  }
  if (look.kind === "trash") return { at: "trash" };
  if (version === undefined) return { at: "none", reason: "Notes no longer keeps the version that step would put back, so nothing is drawn." };
  if (version === note.text) return { at: "none", reason: "The note is already as that version, so taking the step back changes nothing here." };
  const rows = lookRows(note.text, version);
  if (!rows) return { at: "none", reason: `This note is too long to draw here (more than ${LOOK_MAX_LINES} lines).` };
  return { at: "rows", rows: foldRows(rows), gone: rows.filter((r) => r.kind === "gone").length, back: rows.filter((r) => r.kind === "back").length };
}

/** One sentence under the headline. */
export function lookSummary(s: LookState): string {
  if (s.at === "trash") return "Taking it back would move this whole note to Trash, where it can be taken out again.";
  if (s.at === "none") return s.reason;
  const parts = [s.gone ? `${lines(s.gone)} would go` : "", s.back ? `${lines(s.back)} would come back` : ""].filter(Boolean).join(", ");
  return `${parts ? `${parts[0]?.toUpperCase()}${parts.slice(1)}` : "Nothing would change"}. Nothing is changed here; taking it back stays in Replay.`;
}
