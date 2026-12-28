// The tour for new people, from the working screen: its window (TourEditor.tsx) is loaded when it is first opened.
import { ToastStack } from "@mini/kit";
import type { ComponentType } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { Tour } from "../core/app/tour";
import type { Draft } from "../core/types";
import type { TourEditorProps } from "./TourEditor";

export function useTourEditor({ draft, now, keep, theme, sample }: {
  draft: Draft;
  /** The draft as it is this moment. */
  now: () => Draft | null;
  /** Puts a draft on screen and saves it. */
  keep: (d: Draft) => void;
  theme: "light" | "dark";
  sample?: Record<string, string>;
}) {
  const [open, setOpen] = useState(false);
  const [Window, setWindow] = useState<ComponentType<TourEditorProps> | null>(null);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!open || Window) return;
    let gone = false;
    import("./TourEditor").then((m) => { if (!gone) setWindow(() => m.TourEditor); }, () => { if (!gone) { setOpen(false); setFailed(true); } });
    return () => { gone = true; };
  }, [open, Window]);
  useEffect(() => { setOpen(false); }, [draft.projectId]);
  const save = (tour: Tour | undefined) => {
    const d = now();
    setOpen(false);
    if (!d || JSON.stringify(d.tour) === JSON.stringify(tour)) return;
    const { tour: _was, ...rest } = d;
    keep(tour ? { ...rest, tour } : rest);
    setSaved(true);
  };
  return {
    show: () => { if (now()?.app) setOpen(true); },
    view: (
      <>
        {open && Window && draft.app && <Window draft={draft} theme={theme} {...(sample ? { sample } : {})} onSave={save} onClose={() => setOpen(false)} />}
        {saved && <ToastStack label="Tour" center onDismiss={() => setSaved(false)} items={[{ id: "tour-saved", icon: "check", text: "Tour saved. People get it with the next version you share.", duration: 6000 }]} />}
        {failed && <ToastStack label="Tour" center onDismiss={() => setFailed(false)} items={[{ id: "tour-failed", icon: "warn", kind: "warn", text: "The tour could not be opened. Try again.", duration: 8000 }]} />}
      </>
    ),
  };
}
