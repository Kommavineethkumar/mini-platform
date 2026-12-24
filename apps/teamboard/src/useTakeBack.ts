// A message that says what was done to something the whole board shares, with an Undo beside it (SavedViewsControl.tsx, RequestForms.tsx).
import { useCallback, useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { TakeBack } from "./useSavedViews";

const UNDO_MS = 10_000;

/** Says what was done with an Undo beside it, for as long as the message stays. A second one takes its place. */
export function useTakeBack(): (text: string, back: TakeBack) => void {
  const last = useRef<(() => void) | null>(null);
  useEffect(() => () => last.current?.(), []);
  return useCallback((text, back) => {
    last.current?.();
    const off = mini.on("command", (c) => {
      if (c.name !== "toast.action" || (c.args as { action?: unknown } | undefined)?.action !== "Undo") return;
      over();
      void back();
    });
    const late = setTimeout(() => over(), UNDO_MS);
    const over = () => { off(); clearTimeout(late); if (last.current === over) last.current = null; };
    last.current = over;
    mini.ui.toast(text, "Undo");
  }, []);
}
