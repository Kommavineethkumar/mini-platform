// "Keep a note and 3 tasks": the end of a debrief that is only for the person who gave it (core/debriefKeep.ts).
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { Draft } from "../core/debrief";
import { isAllKept, keepAll, keepLabel, keepPlan, keptSaid, nothingKept, type KeepApps, type Kept } from "../core/debriefKeep";
import { openOnBoard } from "../session/handoffBoard";

export const WAITS = "It waits for your approval in Mini.";
const openNote = (noteId: string) => { try { mini.ui.openView({ app: "dev.mini.notes", view: "main", params: { noteId } }); } catch { /* not hosted */ } };

export function KeepDebrief({ d, was, onStep, apps, ready, onKept, onBusy }: { d: Draft; /** What was made of a draft before, which outlives this row: one that is closed and had back is not made again. */ was: Kept | null; onStep: (k: Kept) => void; apps: KeepApps; /** The draft may leave: says why on the draft when it may not. */ ready: () => boolean; onKept: () => void; onBusy: (on: boolean) => void }) {
  const kept = was?.draft === d.id ? was : nothingKept(d.id), [busy, setBusy] = useState(false), [why, setWhy] = useState(""), [waits, setWaits] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const plan = keepPlan(d, Date.now()), done = !!plan && isAllKept(plan, kept), first = [...kept.tasks.values()][0];
  // The button went once all was made: the keyboard goes to the first way on.
  useEffect(() => { if (done && !busy && (!document.activeElement || document.activeElement === document.body)) root.current?.querySelector("button")?.focus(); }, [done, busy]);
  if (!plan && kept.note === null) return null;
  const go = async () => {
    if (busy || !plan || !ready()) return;
    setBusy(true); onBusy(true); setWhy("");
    const r = await keepAll(plan, kept, apps, (k) => { setWaits(false); onStep(k); }, () => setWaits(true));
    setBusy(false); setWaits(false); onBusy(false); setWhy(r.why);
    if (r.kept.note !== null) onKept();
  };
  const said = [keptSaid(kept), why && (kept.note === null ? `${why} Your draft is still here.` : `${why} The rest is still here.`)].filter(Boolean).join(" ");
  return (
    <div ref={root} class="deb-keep">
      {!done && plan && <Button kind="primary" icon="check" busy={busy} disabled={busy} onClick={() => void go()}>{busy ? "Keeping…" : keepLabel(plan, kept)}</Button>}
      {waits && <p class="sub" role="status">{WAITS}</p>}
      {said && !busy && <p class="sub" role="status">{said}</p>}
      {kept.note !== null && !busy && <div class="btns">
        <Button size="sm" icon="note" onClick={() => openNote(kept.note ?? "")}>Open the note</Button>
        {first !== undefined && <Button size="sm" icon="check" onClick={() => openOnBoard(mini, first)}>Open the {kept.tasks.size === 1 ? "task" : "first task"}</Button>}
      </div>}
    </div>
  );
}
