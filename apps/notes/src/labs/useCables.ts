// Patch cables (labs; src/cables.ts): a cable the person plugged into this pane adds a line to the open note, through the
// same path as typing; Undo takes that line back out while it is still there. Only the shell sends these commands.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { CABLE_IN, CABLE_UNDO, appendLine, cableRefusal, cableText, removeLine, type CableState } from "../cables";
import type { Announce, NotesRefs } from "../ui/types";

export function useCables(
  { selRef, draftRef, readOnlyRef, conflictRef, deletingRef }: NotesRefs,
  { team, personalCopy, viewScope, beginNew, onInput, announce }: {
    team: boolean; personalCopy: boolean; viewScope: "notes" | "trash";
    beginNew: (takeFocus: boolean) => Promise<boolean>; onInput: (text: string) => void; announce: Announce;
  },
) {
  const cableState = (): CableState => {
    const open = selRef.current;
    return {
      team: team && !personalCopy, readOnly: readOnlyRef.current, conflict: !!conflictRef.current,
      trash: open.kind === "trash" || (open.kind === "none" && viewScope === "trash"),
      locked: open.kind === "note" && deletingRef.current?.id === open.id,
    };
  };
  const cableStateRef = useRef(cableState); cableStateRef.current = cableState;
  const cableNow = (): string | null => cableRefusal(cableState());
  const cableActs = useRef({ in: async (_i: unknown): Promise<{ ok: boolean; reason?: string }> => ({ ok: false }), undo: async (_i: unknown): Promise<{ ok: boolean; reason?: string }> => ({ ok: false }) });
  cableActs.current = {
    in: async (input) => {
      const line = cableText(input);
      if (!line) return { ok: false, reason: "Nothing to add." };
      const no = cableNow();
      if (no) return { ok: false, reason: no };
      if (selRef.current.kind === "none") {
        if (!await beginNew(false)) return { ok: false, reason: "Notes could not open a new note for it." };
        onInput(line);
      } else onInput(appendLine(draftRef.current, line));
      const from = (input as { from?: unknown } | null)?.from;
      announce(`Added a line${typeof from === "string" && from ? ` from ${from.slice(0, 40)}` : ""}.`);
      return { ok: true };
    },
    undo: async (input) => {
      const no = cableNow();
      if (no) return { ok: false, reason: no };
      const next = removeLine(draftRef.current, cableText(input));
      if (next === null) return { ok: false, reason: "That line is no longer in the note open in Notes." };
      onInput(next);
      announce("Took the line back out.");
      return { ok: true };
    },
  };
  useEffect(() => {
    const offIn = mini.handle(CABLE_IN, (input: unknown) => cableActs.current.in(input));
    const offUndo = mini.handle(CABLE_UNDO, (input: unknown) => cableActs.current.undo(input));
    return () => { offIn(); offUndo(); };
  }, []);
  /** What stands in a cable's way right now, as the latest render knows it (Circle it reads it too). */
  return { cableStateRef };
}
