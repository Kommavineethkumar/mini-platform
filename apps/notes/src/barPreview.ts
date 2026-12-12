// "The bar knows the pane", a dry run in Notes' pane (CONTRACT § 5, "A dry run in the pane"; hub command.html#bar). While the
// command bar is open over Notes and the person arrows onto one of Notes' own actions, the shell asks Notes to draw what
// it would do. Notes works it out here from the notes it already holds on screen and draws it along the bottom of its
// pane: nothing is read from storage, stored, sent or changed. Return in the bar runs the action as before.
//
// Next step (one undo, the look before the press): taking a note out of Trash and putting back an earlier version draw too,
// from the Trash list and the History versions the view already holds. Those are the two undos Notes answers with that
// change nothing outside Notes, so when the person arrows onto the bar's "Undo …" row the pane shows what it would put back
// before the press (an undo naming the note as the change left it says when the note changed since, and would be left
// alone). Every drawing that changes something also says whether Undo in the bar could take it back.
import { liveNotes, previewOf, searchNotes, titleOf, type NoteView, type RevisionView } from "./core";

/** The most search matches a dry run lists by name; the label counts them all. */
export const DRY_HITS = 4;
const TITLE_MAX = 48;

export interface DryRow { id: string; title: string; sub: string; pinned?: boolean }
export type NotesDryRun =
  | { kind: "create"; row: DryRow }
  | { kind: "search"; query: string; rows: DryRow[]; count: number }
  | { kind: "update"; row: DryRow; was: string; pin?: true }
  /** Out of Trash: `out` when the note is already among the live notes (nothing would change). */
  | { kind: "restore"; row: DryRow; state: "ok" | "out" }
  /**
   * An earlier version put back. `row` is the note as that version reads, or null when the view holds no History for it
   * (`unseen`); `same` when the note already reads like that; `changed` when the note changed after the undo was made.
   */
  | { kind: "revert"; was: string; row: DryRow | null; state: "ok" | "same" | "unseen" | "changed" };

/** What else the view holds that a dry run may read: the Trash list, and the History versions of the note open. */
export interface NotesDryMore {
  trash?: readonly NoteView[] | null;
  revisions?: { id: string; list: readonly RevisionView[] } | null;
}

/** A request as the SDK hands it over (`mini.bar.onPreview`). */
export interface DryAsk { action: string; input: Readonly<Record<string, string | number | boolean>> }

const short = (s: string): string => (s.length > TITLE_MAX ? `${s.slice(0, TITLE_MAX - 1).trimEnd()}…` : s);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const rowOf = (n: NoteView): DryRow => ({ id: n.id, title: n.title, sub: previewOf(n.text) || "No additional text", pinned: n.pinned });

/**
 * What Notes would show for `ask`, and one plain sentence for the bar, or null when there is nothing to draw: an action
 * Notes does not dry-run, nothing typed yet, a note that is not in the list, or no notes loaded.
 */
export function notesDryRun(ask: DryAsk, notes: readonly NoteView[] | null, more: NotesDryMore = {}): { run: NotesDryRun; label: string } | null {
  if (!notes) return null;
  const live = liveNotes([...notes]);
  switch (ask.action) {
    case "notes.create.v1": {
      const t = text(ask.input.text);
      if (!t) return null;
      const title = titleOf(t);
      const pinned = ask.input.pinned === true;
      return {
        run: { kind: "create", row: { id: "", title, sub: previewOf(t) || "No additional text", pinned } },
        label: `A new ${pinned ? "pinned " : ""}note, “${short(title)}”, at the top of the list`,
      };
    }
    case "notes.search.v1": {
      const q = text(ask.input.query);
      if (!q) return null;
      const hits = searchNotes(live, q, live.length || 1);
      const rows = hits.slice(0, DRY_HITS).map((h) => ({ id: h.id, title: h.title, sub: h.snippet || previewOf(h.text) || "No additional text", pinned: h.pinned }));
      const what = `“${short(q.trim())}”`;
      return { run: { kind: "search", query: q.trim(), rows, count: hits.length }, label: hits.length ? `${count(hits.length, "note matches", "notes match")} ${what}` : `No note matches ${what}` };
    }
    case "notes.update.v1": {
      const id = text(ask.input.id);
      const note = id ? live.find((n) => n.id === id) : undefined;
      if (!note) return null;
      // Unlike a blank search, explicitly empty text is an update: it clears the note.
      const t = typeof ask.input.text === "string" ? ask.input.text : null;
      const pin = typeof ask.input.pinned === "boolean" ? ask.input.pinned : undefined;
      if (t === null && (pin === undefined || pin === note.pinned)) return null;
      const next = t ?? note.text;
      const row = { id: note.id, title: titleOf(next), sub: previewOf(next) || "No additional text", pinned: pin ?? note.pinned };
      const was = note.title;
      const label = t !== null && !t.trim() && note.text.trim()
        ? `“${short(was)}” would lose all its text`
        : t !== null
        ? `“${short(was)}” would change${row.title !== was ? ` to “${short(row.title)}”` : ""}`
        : `“${short(was)}” would be ${pin ? "pinned" : "unpinned"}`;
      return { run: { kind: "update", row, was, ...(pin !== undefined && pin !== note.pinned ? { pin: true as const } : {}) }, label };
    }
    case "notes.restore.v1": {
      const id = text(ask.input.id);
      if (!id) return null;
      const out = live.find((n) => n.id === id);
      if (out) return { run: { kind: "restore", row: rowOf(out), state: "out" }, label: `“${short(out.title)}” is not in Trash, so nothing would change` };
      const gone = more.trash?.find((n) => n.id === id && n.trashedAt !== undefined);
      if (!gone) return null;
      return { run: { kind: "restore", row: rowOf(gone), state: "ok" }, label: `“${short(gone.title)}” would come back from Trash, as it was` };
    }
    case "notes.revisions.restore.v1": {
      const id = text(ask.input.id), revId = text(ask.input.revisionId);
      const note = id ? live.find((n) => n.id === id) : undefined;
      if (!note || !revId) return null;
      const was = note.title;
      // An undo names the note as the change left it: one the view already shows as edited later would be left alone.
      const expected = ask.input.expectedUpdatedAt;
      if (typeof expected === "number" && note.updatedAt > expected) {
        return { run: { kind: "revert", was, row: null, state: "changed" }, label: `“${short(was)}” changed since, so it would be left as it is` };
      }
      const rev = more.revisions?.id === note.id ? more.revisions.list.find((r) => r.id === revId) : undefined;
      if (!rev) return { run: { kind: "revert", was, row: null, state: "unseen" }, label: `“${short(was)}” would go back to an earlier version` };
      const row = { id: note.id, title: titleOf(rev.text), sub: previewOf(rev.text) || "No additional text", pinned: note.pinned };
      if (rev.text === note.text) return { run: { kind: "revert", was, row, state: "same" }, label: `“${short(was)}” already reads like that version, so nothing would change` };
      return { run: { kind: "revert", was, row, state: "ok" }, label: row.title !== was ? `“${short(was)}” would go back to “${short(row.title)}”` : `“${short(was)}” would go back to an earlier version` };
    }
    default:
      return null;
  }
}

/**
 * Whether Undo in the bar could take the change back (CONTRACT "Undo from the bar"; core.ts `undoCreate`, `undoText`,
 * `undoTrash`, `undoRestore`), or null when there is nothing to say (a search changes nothing, nothing would change, or
 * Notes would leave the note alone). The undo is kept only for a change run from the bar, the only place this shows.
 */
export function notesDryUndo(run: NotesDryRun): string | null {
  switch (run.kind) {
    case "create": return "For 10 minutes, Undo in the bar can move it to Trash, if it has not changed since.";
    case "update": return run.pin
      ? "Undo in the bar can't take back a change that pins or unpins a note."
      : "For 10 minutes, Undo in the bar can put the text back, if Notes keeps it as a version and the note has not changed since.";
    case "restore": return run.state === "ok" ? "For 10 minutes, Undo in the bar can move it back to Trash, if it has not changed since." : null;
    case "revert": return run.state === "ok" || run.state === "unseen"
      ? "The text it replaces is kept as a version, so for 10 minutes Undo in the bar can put it back, if the note has not changed since."
      : null;
    case "search": return null;
  }
}
