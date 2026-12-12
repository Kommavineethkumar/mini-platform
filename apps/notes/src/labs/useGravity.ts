// Gravity (labs): what the open note tells the shell, so related tabs that sank can be offered back and a pinned note's
// place opens in this pane. The lab's own modules: src/gravityFront.ts, src/placePane.ts.
import type { NoteView } from "../core";
import { gravityLab, useGravityFront } from "../gravityFront";
import { useGravityMarks } from "../placeMarks";
import { useGravityPlace } from "../placePane";

/** `personal`: the notes are those of a personal workspace (the ones whose pins are places in Mini's sidebar). */
export function useGravity(
  current: NoteView | undefined, draft: string, personal: boolean,
  marks: { notes: NoteView[] | null; workspace: string | undefined; read: (key: string) => Promise<unknown> },
): () => void {
  // Gravity (labs, gravityFront.ts): tell the shell what the open note links to, so tabs that sank and are related can be offered back.
  useGravityFront(current, draft, personal);
  // Gravity, Pins as places (placePane.ts): tell the shell which pinned note this pane shows, so going back to it opens here.
  useGravityPlace(current?.pinned && current.trashedAt === undefined && personal ? current.id : null, gravityLab);
  // Gravity, Pins as places (placeMarks.ts): tell the shell how far down each pinned note its kept spots are, while the lab is on.
  // Answers the function to call after a spot is written.
  return useGravityMarks({ notes: marks.notes, openId: current?.id ?? null, draft, personal, workspace: marks.workspace, read: marks.read, lab: gravityLab });
}
