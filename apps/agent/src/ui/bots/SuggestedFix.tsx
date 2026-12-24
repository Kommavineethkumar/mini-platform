// A change "What went wrong?" suggested for a bot, on its way into Behaviour's unsaved draft (`UiState.studioFix`). It is
// checked against the instructions as they are in the box now and typed in, with the cursor right after it and its words in a note
// above (selected text would open Mini's text menu over it). Save, and with it a version Restore can bring back, stays theirs.
import { useEffect, useRef, useState } from "preact/hooks";
import { fitPatch } from "../../core/diagnose";
import type { Controller, UiState } from "../controller";

export function useSuggestedFix(c: Controller, s: UiState, botId: string, instructions: string, put: (instructions: string) => void) {
  const area = useRef<HTMLElement>(null);
  const [placed, setPlaced] = useState<{ end: number; words: string } | "unfit">();
  const fix = s.studioFix?.botId === botId ? s.studioFix : undefined;
  useEffect(() => {
    if (!fix) return;
    c.set({ studioFix: undefined }); // taken once
    const fit = fitPatch(instructions, fix);
    if (fit) put(fit.text);
    setPlaced(fit ? { end: fit.end, words: fit.text.slice(fit.start, fit.end).trim() } : "unfit");
  }, [fix]);
  useEffect(() => {
    if (!placed || placed === "unfit") return;
    const box = area.current?.querySelector<HTMLTextAreaElement>("textarea");
    box?.focus();
    box?.setSelectionRange(placed.end, placed.end);
  }, [placed]);
  return { area, placed };
}

export function SuggestedFixNote({ placed, waiting }: { placed: ReturnType<typeof useSuggestedFix>["placed"]; waiting: boolean }) {
  if (placed === "unfit") return <div class="bs-error" role="alert">The suggested change does not fit these instructions any more, so nothing was changed.</div>;
  return placed && waiting ? <div class="bs-ok" role="status">{placed.words ? `Changed in the instructions: “${placed.words}”` : "A passage was taken out of the instructions."} Nothing is saved until you press Save.</div> : null;
}
