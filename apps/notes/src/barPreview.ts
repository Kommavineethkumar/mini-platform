// "The bar knows the pane", a dry run in Notes' pane (CONTRACT § 5, "A dry run in the pane"; hub command.html#bar). While the
// command bar is open over Notes and the person arrows onto one of Notes' own actions, the shell asks Notes to draw what
// it would do. Notes works it out here from the notes it already holds on screen and draws it along the bottom of its
// pane: nothing is read from storage, stored, sent or changed. Return in the bar runs the action as before.
import { liveNotes, previewOf, searchNotes, titleOf, type NoteView } from "./core";

/** The most search matches a dry run lists by name; the label counts them all. */
export const DRY_HITS = 4;
const TITLE_MAX = 48;

export interface DryRow { id: string; title: string; sub: string; pinned?: boolean }
export type NotesDryRun =
  | { kind: "create"; row: DryRow }
  | { kind: "search"; query: string; rows: DryRow[]; count: number }
  | { kind: "update"; row: DryRow; was: string };

/** A request as the SDK hands it over (`mini.bar.onPreview`). */
export interface DryAsk { action: string; input: Readonly<Record<string, string | number | boolean>> }

const short = (s: string): string => (s.length > TITLE_MAX ? `${s.slice(0, TITLE_MAX - 1).trimEnd()}…` : s);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * What Notes would show for `ask`, and one plain sentence for the bar, or null when there is nothing to draw: an action
 * Notes does not dry-run, nothing typed yet, a note that is not in the list, or no notes loaded.
 */
export function notesDryRun(ask: DryAsk, notes: readonly NoteView[] | null): { run: NotesDryRun; label: string } | null {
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
      const t = text(ask.input.text);
      const pin = typeof ask.input.pinned === "boolean" ? ask.input.pinned : undefined;
      if (t === null && (pin === undefined || pin === note.pinned)) return null;
      const next = t ?? note.text;
      const row = { id: note.id, title: titleOf(next), sub: previewOf(next) || "No additional text", pinned: pin ?? note.pinned };
      const was = note.title;
      const label = t !== null
        ? `“${short(was)}” would change${row.title !== was ? ` to “${short(row.title)}”` : ""}`
        : `“${short(was)}” would be ${pin ? "pinned" : "unpinned"}`;
      return { run: { kind: "update", row, was }, label };
    }
    default:
      return null;
  }
}
