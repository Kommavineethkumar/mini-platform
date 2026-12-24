// The last changes, each with its own Undo. The promise about what was removed is written here, where a person looks for it.
import { useEffect, useState } from "preact/hooks";
import { ago, Button, ErrorNote, Sheet, Skeleton } from "@mini/kit";
import { call, explain } from "../client";
import { type Change, LIMITS } from "../types";

export function RecentChanges({ onUndo, onClose }: { onUndo: (change: Change) => Promise<void>; onClose: () => void }) {
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = async () => { try { setChanges((await call("people.changes.v1", undefined)).changes); setError(null); } catch (e) { setError(explain(e)); } };
  useEffect(() => { void load(); }, []);
  const undo = async (c: Change) => {
    if (busy) return;
    setBusy(c.id); setError(null);
    try { await onUndo(c); await load(); } catch (e) { setError(explain(e)); } finally { setBusy(null); }
  };
  return (
    <Sheet title="Recent changes" width={400} scrim onClose={onClose} footer={<span class="pp-quiet pp-sheet-note">Removed cards are gone for good after {LIMITS.changeDays} days.</span>}>
      {error && <ErrorNote error={error} />}
      {!changes && !error && <div class="pp-skel" role="status" aria-label="Loading changes"><Skeleton height={14} /><Skeleton height={14} width="70%" /></div>}
      {changes?.length === 0 && <p class="pp-quiet">Nothing has changed yet. What you add, edit, merge or remove shows here, so you can take it back.</p>}
      {!!changes?.length && (
        <ul class="pp-changes">
          {changes.map((c) => (
            <li key={c.id}>
              <span class="pp-change"><bdi>{c.label}</bdi><span class="pp-quiet">{ago(c.at)}</span></span>
              <Button size="sm" label={`Undo: ${c.label}`} disabled={busy !== null} onClick={() => void undo(c)}>{busy === c.id ? "Undoing…" : "Undo"}</Button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}
