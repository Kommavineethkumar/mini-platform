// The last changes, each with its own Undo. The promise about what was removed is written here, where a person looks for it.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ago, Button, ErrorNote, Sheet, Skeleton } from "@mini/kit";
import { call, explain } from "../client";
import { type Change, LIMITS } from "../types";
import { moveRows, useRowStops } from "@mini/kit/src/rowStops";

export function RecentChanges({ onUndo, onClose }: { onUndo: (change: Change) => Promise<void>; onClose: () => void }) {
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = async () => { try { setChanges((await call("people.changes.v1", undefined)).changes); setError(null); } catch (e) { setError(explain(e)); } };
  useEffect(() => { void load(); }, []);
  const list = useRef<HTMLDivElement>(null);
  useRowStops(list);
  /** Which Undo was pressed: they are all off while it runs, and its row goes with it. The keyboard goes on to the one in its place. */
  const pressed = useRef<number>();
  useLayoutEffect(() => {
    const at = pressed.current, now = document.activeElement;
    if (busy || at === undefined) return;
    pressed.current = undefined;
    if (now && now !== document.body && !now.matches(":disabled")) return;
    const left = list.current?.querySelectorAll<HTMLElement>("button") ?? [];
    (left[Math.min(at, left.length - 1)] ?? list.current?.closest('[role="dialog"]')?.querySelector<HTMLElement>("button"))?.focus();
  }, [busy, changes]);
  const undo = async (c: Change, at: number) => {
    if (busy) return;
    pressed.current = at;
    setBusy(c.id); setError(null);
    try { await onUndo(c); await load(); } catch (e) { setError(explain(e)); } finally { setBusy(null); }
  };
  return (
    <Sheet title="Recent changes" width={400} scrim onClose={onClose} footer={<span class="pp-quiet pp-sheet-note">Removed cards are gone for good after {LIMITS.changeDays} days.</span>}>
      {error && <ErrorNote error={error} />}
      {error && !changes && <div><Button size="sm" onClick={() => { pressed.current = 0; void load(); }}>Try again</Button></div>}
      {!changes && !error && <div class="pp-skel" role="status" aria-label="Loading changes"><Skeleton height={14} /><Skeleton height={14} width="70%" /></div>}
      {changes?.length === 0 && <p class="pp-quiet">Nothing has changed yet. What you add, edit, merge or remove shows here, so you can take it back.</p>}
      <div ref={list} hidden={!changes?.length}>{!!changes?.length && (
        <ul class="pp-changes" onKeyDown={moveRows}>
          {changes.map((c, i) => (
            <li key={c.id}>
              <span class="pp-change"><bdi>{c.label}</bdi><span class="pp-quiet">{ago(c.at)}</span></span>
              <span data-col="undo"><Button size="sm" label={`Undo: ${c.label}`} disabled={busy !== null} onClick={() => void undo(c, i)}>{busy === c.id ? "Undoing…" : "Undo"}</Button></span>
            </li>
          ))}
        </ul>
      )}</div>
    </Sheet>
  );
}
