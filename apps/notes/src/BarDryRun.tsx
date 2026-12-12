// "The bar knows the pane", a dry run in Notes' pane (CONTRACT § 5, "A dry run in the pane"): while the command bar is open
// over Notes and the person arrows onto one of Notes' own actions, the result is drawn along the bottom of the pane (the bar
// covers its top), in a dashed frame, before anything runs. Only drawn: no row here can be pressed, nothing is stored, and
// the drawing goes when the shell says so (the row moved, the bar closed, or the action is about to run).
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Icon } from "@mini/kit";
import type { NoteView } from "./core";
import { notesDryRun, notesDryUndo, type DryAsk, type DryRow, type NotesDryMore, type NotesDryRun } from "./barPreview";

/** The part of `mini.bar` Notes uses; absent with an older SDK, and then nothing is drawn. */
export interface BarLike { onPreview?: (h: (req: DryAsk) => { label?: string; end: () => void } | null) => () => void }

/**
 * The dry run to draw now, worked out from the notes on screen when the shell asks, and from `more`: the Trash list and the
 * History versions the view holds, for taking a note out of Trash and putting back an earlier version.
 */
export function useBarDryRun(notes: NoteView[] | null, bar: BarLike | undefined = (mini as { bar?: BarLike }).bar, more: NotesDryMore = {}): NotesDryRun | null {
  const [run, setRun] = useState<NotesDryRun | null>(null);
  const held = useRef(notes);
  held.current = notes;
  const heldMore = useRef(more);
  heldMore.current = more;
  useEffect(() => {
    if (!bar?.onPreview) return;
    const off = bar.onPreview((req) => {
      const r = notesDryRun(req, held.current, heldMore.current);
      if (!r) return null;
      setRun(r.run);
      return { label: r.label, end: () => setRun((cur) => (cur === r.run ? null : cur)) };
    });
    return () => { off(); setRun(null); };
  }, [bar]);
  return run;
}

function Row({ row, tag }: { row: DryRow; tag?: string }) {
  return (
    <div class="item bar-dry-row">
      <div class="top">
        <span class="title">{row.title}</span>
        {row.pinned && <span class="pin" role="img" aria-label="Pinned"><Icon name="pin" size={11} /></span>}
        {tag && <span class="when">{tag}</span>}
      </div>
      <div class="sub">{row.sub}</div>
    </div>
  );
}

function caption(run: NotesDryRun): string {
  if (run.kind === "create") return "A new note would be added";
  if (run.kind === "update") return `“${run.was}” would change`;
  if (run.kind === "restore") return run.state === "out" ? `“${run.row.title}” is not in Trash` : `“${run.row.title}” would come back from Trash`;
  if (run.kind === "revert") {
    if (run.state === "changed") return `“${run.was}” changed since, so it would be left as it is`;
    if (run.state === "same") return `“${run.was}” already reads like that version`;
    return `“${run.was}” would go back to an earlier version`;
  }
  if (!run.count) return `No note matches “${run.query}”`;
  return `${run.count} ${run.count === 1 ? "note matches" : "notes match"} “${run.query}”`;
}

/** One more line for a drawing that can't show it all: why, and where to look. */
function asideOf(run: NotesDryRun): string | null {
  if (run.kind === "revert" && run.state === "unseen") return "Open History on this note to see that version.";
  if (run.kind === "revert" && run.state === "changed") return "Notes leaves a note alone when it was edited after the change this would take back.";
  return null;
}

/** The drawing itself: the rows the action would add, change or find, under one line that says nothing has changed yet. */
export function BarDryRunView({ run }: { run: NotesDryRun }) {
  const more = run.kind === "search" ? run.count - run.rows.length : 0;
  const why = asideOf(run);
  const undo = notesDryUndo(run);
  return (
    <div class="bar-dry" data-dry={run.kind}>
      <div class="bar-dry-cap"><span class="bar-dry-tag">Preview</span><span class="bar-dry-what">{caption(run)}. Nothing has changed yet.</span></div>
      {run.kind === "create" && <Row row={run.row} tag="new" />}
      {run.kind === "update" && <Row row={run.row} tag="changed" />}
      {run.kind === "restore" && <Row row={run.row} tag={run.state === "ok" ? "from Trash" : undefined} />}
      {run.kind === "revert" && run.row && run.state === "ok" && <Row row={run.row} tag="put back" />}
      {run.kind === "search" && run.rows.map((r) => <Row key={r.id} row={r} />)}
      {more > 0 && <div class="bar-dry-more">and {more} more</div>}
      {why && <div class="bar-dry-sub">{why}</div>}
      {undo && <div class="bar-dry-sub bar-dry-undo">{undo}</div>}
    </div>
  );
}
