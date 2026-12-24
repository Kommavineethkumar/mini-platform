// A change "What went wrong?" suggested for a bot, on its way into Behaviour's unsaved draft (`UiState.studioFix`). It is
// checked against the instructions as they are in the box now, typed in, and selected so the person sees it; Save, and with
// it a version Restore can bring back, stays theirs.
import { useEffect, useRef, useState } from "preact/hooks";
import { fitPatch } from "../../core/diagnose";
import type { Controller, UiState } from "../controller";

export function useSuggestedFix(c: Controller, s: UiState, botId: string, instructions: string, put: (instructions: string) => void) {
  const area = useRef<HTMLElement>(null);
  const [placed, setPlaced] = useState<{ start: number; end: number } | "unfit">();
  const fix = s.studioFix?.botId === botId ? s.studioFix : undefined;
  useEffect(() => {
    if (!fix) return;
    c.set({ studioFix: undefined }); // taken once
    const fit = fitPatch(instructions, fix);
    if (fit) put(fit.text);
    setPlaced(fit ? { start: fit.start, end: fit.end } : "unfit");
  }, [fix]);
  useEffect(() => {
    if (!placed || placed === "unfit") return;
    const box = area.current?.querySelector<HTMLTextAreaElement>("textarea");
    box?.focus();
    box?.setSelectionRange(placed.start, placed.end);
  }, [placed]);
  return { area, placed };
}

export function SuggestedFixNote({ placed, waiting }: { placed: ReturnType<typeof useSuggestedFix>["placed"]; waiting: boolean }) {
  if (placed === "unfit") return <div class="bs-error" role="alert">The suggested change does not fit these instructions any more, so nothing was changed.</div>;
  return placed && waiting ? <div class="bs-ok" role="status">The suggested change is in the instructions, selected. Nothing is saved until you press Save.</div> : null;
}
