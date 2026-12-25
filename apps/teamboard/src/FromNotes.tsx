// "From your notes: Design review" on a decision that was added to Board from a note of the person's own (Notes' "Add to
// Board"). Notes answers from its own record on this device, so only this person sees the line, also on a team's board, and
// nothing about the note is on the task. Read once when the task opens. No Notes here, an older one, one that refuses or
// has nothing to say: no line, and nothing said about it.
import { useEffect, useState } from "preact/hooks";
import { actionsHere } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { Task } from "./core";
import { isDecision } from "./decisions";
import { ask, place } from "./PlanTime";
import "./fromNotes.css";

const NOTES_APP = "dev.mini.notes", SOURCE = "notes.board.source.v1";
export interface FromNote { noteId: string; title: string }

/** What Notes answered, made safe. */
export function readFromNote(out: unknown): FromNote | null {
  const n = (out as { note?: { noteId?: unknown; title?: unknown } | null } | null | undefined)?.note;
  const title = typeof n?.title === "string" ? n.title.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  return n && title && typeof n.noteId === "string" && /^n_[a-z0-9]{1,40}$/.test(n.noteId) ? { noteId: n.noteId, title } : null;
}

export function FromNotes({ task }: { task: Pick<Task, "id" | "labels"> }) {
  const [found, setFound] = useState<{ task: string; note: FromNote } | null>(null);
  const decision = isDecision(task);
  useEffect(() => {
    if (!decision) return;
    let live = true;
    const was = place(), workspace = mini.context?.workspace;
    void (async () => {
      const list = await Promise.resolve().then(() => actionsHere<{ actions?: { id?: unknown }[] }>(mini)).catch(() => null);
      if (!live || !Array.isArray(list?.actions) || !list.actions.some((a) => a?.id === SOURCE)) return;
      const note = readFromNote(await ask(SOURCE, { task: task.id, ...(workspace ? { expectedWorkspace: workspace } : {}) }));
      if (live && note && was === place()) setFound({ task: task.id, note });
    })();
    return () => { live = false; };
  }, [task.id, decision]);
  if (!decision || found?.task !== task.id) return null;
  const { note } = found;
  return <p class="from-notes">From your notes: <button type="button" title="Only you see this line" onClick={() => mini.ui.openView({ app: NOTES_APP, view: "main", params: { noteId: note.noteId } })}>{note.title}</button></p>;
}
