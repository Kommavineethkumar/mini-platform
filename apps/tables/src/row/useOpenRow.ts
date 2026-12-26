// Which row stands open beside the table. It is known by the number it keeps (edits.ts), so rows that come, go or change places never
// swap it for another; when it is taken out of the table, or another file or sheet comes to the front, the panel closes by itself.
// Where the keyboard was when it opened is where it goes back to.
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { OpenFile } from "../desk";

export interface OpenRow { file: OpenFile; sheet: number; /** The number the row keeps. */ id: number; /** The column to begin at. */ col?: number; /** One more each time a row is opened from outside. */ turn: number }

export function useOpenRow(file: OpenFile | null, ready: boolean, area: RefObject<HTMLElement>, grid: { current: { focus(): void } | null }) {
  const [at, setAt] = useState<OpenRow | null>(null), from = useRef<HTMLElement | null>(null);
  const here = !!at && ready && file === at.file && file.sheet === at.sheet, row = here ? at.file.edits.placeOf(at.sheet, at.id) : -1;
  const last = useRef(row);
  if (row >= 0) last.current = row;
  const open = (place: number, col?: number) => {
    if (!file) return;
    const active = document.activeElement as HTMLElement | null, id = file.edits.rowAt(file.sheet, place);
    if (id < 0) return;
    if (!active?.closest(".rowp")) from.current = active && active !== document.body && area.current?.contains(active) ? active : null;
    setAt({ file, sheet: file.sheet, id, col, turn: (at?.turn ?? 0) + 1 });
  };
  /** The next row, or the one before: the panel stays, and so does where the keyboard goes back to. */
  const turnTo = (place: number) => setAt((a) => { const id = a?.file.edits.rowAt(a.sheet, place) ?? -1; return a && id >= 0 ? { ...a, id } : a; });
  const close = () => {
    setAt(null);
    requestAnimationFrame(() => {
      const active = document.activeElement, card = area.current?.querySelector<HTMLElement>(`[data-row="${last.current}"]:not(.rowp *)`);
      // Somebody who has gone on elsewhere meanwhile is left there.
      if (active && active !== document.body && !active.closest(".rowp")) return;
      if (grid.current) grid.current.focus(); else if (from.current?.isConnected && !card) from.current.focus(); else card?.focus();
    });
  };
  useEffect(() => { if (at && row < 0) close(); }, [at, row < 0]);
  return { at: row >= 0 ? at : null, row, open, turnTo, close };
}
