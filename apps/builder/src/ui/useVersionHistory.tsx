// History in the working screen: the window (VersionHistory.tsx, loaded when it is first opened), and the notice with Undo once a
// version is restored.
import { ToastStack } from "@mini/kit";
import type { ComponentType } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { Draft } from "../core/types";
import { nameVersion, restoreVersion, type TimelineVersion, versionName } from "../core/versionHistory";
import { undo, withApp } from "../core/app/history";
import { movedTo } from "../core/naming";
import type { VersionHistoryProps } from "./VersionHistory";

export function useVersionHistory({ draft, now, keep, busy, theme, sample }: {
  draft: Draft;
  /** The draft as it is this moment. */
  now: () => Draft | null;
  /** Puts a draft on screen and saves it. */
  keep: (d: Draft) => void;
  busy: boolean;
  theme: "light" | "dark";
  sample?: Record<string, string>;
}) {
  const [open, setOpen] = useState(false);
  const [Window, setWindow] = useState<ComponentType<VersionHistoryProps> | null>(null);
  const [failed, setFailed] = useState(false);
  const [back, setBack] = useState<{ project?: string; before: Draft; after: Draft; said: string } | null>(null);
  useEffect(() => {
    if (!open || Window) return;
    let gone = false;
    import("./VersionHistory").then((m) => { if (!gone) setWindow(() => m.VersionHistory); }, () => { if (!gone) { setOpen(false); setFailed(true); } });
    return () => { gone = true; };
  }, [open, Window]);
  // Another app, or a change after it: the notice's Undo would be about something else.
  useEffect(() => { setOpen(false); setBack(null); }, [draft.projectId]);
  const stale = back && draft.app?.turns[draft.app.head]?.id !== back.after.app?.turns.at(-1)?.id;
  useEffect(() => { if (stale) setBack(null); }, [stale]);

  const restore = async (v: TimelineVersion) => {
    const d = now();
    if (!d?.app || busy) return;
    const next = await restoreVersion(d, v);
    if (now() !== d) throw new Error("The app changed just now, so nothing was restored. Try again.");
    if (next === d) return;
    keep(next);
    setOpen(false);
    setBack({ before: d, after: next, said: `${versionName(v)}${v.called ? ` (“${v.called}”)` : ""} is on screen again` });
  };
  const undoRestore = () => {
    const d = now();
    setBack(null);
    if (!d?.app || !back || d.app.turns[d.app.head]?.id !== back.after.app?.turns.at(-1)?.id) return;
    // As it was, to the letter; when something else was kept since, one step back.
    keep(d.app === back.after.app && back.before.app ? { ...withApp(movedTo(d, undo(d.app)), back.before.app) } : movedTo(d, undo(d.app)));
  };
  const name = (v: TimelineVersion, to: string) => {
    const d = now();
    if (!d?.app) return;
    const app = nameVersion(d.app, v, to);
    if (app !== d.app) keep(withApp(d, app));
  };
  return {
    show: () => { if (now()?.app) setOpen(true); },
    view: (
      <>
        {open && Window && draft.app && <Window draft={draft} theme={theme} {...(sample ? { sample } : {})} busy={busy} onRestore={restore} onName={name} onClose={() => setOpen(false)} />}
        {back && !stale && !open && (
          <div class="bd-vh-back"><ToastStack label="Restored version" center pauseOnHover onDismiss={() => setBack(null)}
            items={[{ id: `restored-${back.after.app?.turns.at(-1)?.id}`, icon: "history", text: back.said, sub: "Every other version is still in History.", duration: 12000, actions: [{ label: "Undo", run: undoRestore }] }]} /></div>
        )}
        {failed && (
          <ToastStack label="History" center onDismiss={() => setFailed(false)}
            items={[{ id: "history-failed", icon: "warn", kind: "warn", text: "History could not be opened. Try again.", duration: 8000 }]} />
        )}
      </>
    ),
  };
}
