// "Web pages are using a lot of memory" (core/busyNote.ts): at the top of Diagnostics while it lasts, with what helps and the
// page where that is done. When it is over it says what it came down to, and stays until it is closed.
import { useEffect, useState } from "preact/hooks";
import { Banner, Button } from "@mini/kit";
import { type MiniPage, partAdvice } from "../core/advice";
import { type BusyNote, type BusyState, QUIET, busyFigure, busyTitle, closeBusy, nextBusy } from "../core/busyNote";
import { appName } from "../core/format";
import type { Point } from "../core/model";
import { pondOf } from "../core/pond";
import type { MetricsSnapshot } from "../core/types";

/** Follows the readings while `on`. */
export function useBusyNote(snap: MetricsSnapshot | null, hist: readonly Point[], on: boolean): { note: BusyNote | null; close: () => void } {
  const [state, setState] = useState<BusyState>(QUIET);
  useEffect(() => { if (on && snap) setState((s) => nextBusy(s, pondOf(snap, hist).creatures, snap.host.totalMemoryBytes)); }, [snap, on]);
  return { note: on ? state.note : null, close: () => setState(closeBusy) };
}

export function BusyBanner({ note, appId, openPage, onClose }: { note: BusyNote; appId: string | null; openPage?: (page: MiniPage) => void; onClose: () => void }) {
  const advice = partAdvice(note.kind, appId ? { id: appId, name: appName(appId) } : null);
  const go = note.over ? undefined : advice.go;
  const title = busyTitle(note);
  return (
    <>
      {/* The numbers change with every reading, so only the title is announced, and only when it changes. */}
      <span class="sr-only" role="status">{title}</span>
      <Banner tone={note.over ? "ok" : "info"} role="note" title={title} onDismiss={onClose} dismissLabel="Close this note" attrs={{ "data-testid": "busy-note" }}
        action={go && openPage ? <Button size="sm" onClick={() => openPage(go.page)}>{go.label}</Button> : undefined}>
        <span class="num">{busyFigure(note)}</span>{note.over ? "" : ` ${advice.help}`}
      </Banner>
    </>
  );
}
