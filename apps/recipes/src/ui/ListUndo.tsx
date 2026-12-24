// "Undo all" after a list of runs: every kept run of the list (../listRuns.ts) is taken back with "Undo this run" (../runUndo.ts),
// the last one first, so its rules hold for each: what changed since stays, and one that can't be undone doesn't hold up the
// others. One undone by itself, from its row, is left out. Ways back that delete something are asked about once, named, first.
import { Button } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { RunRecord } from "../core";
import { runsOfList } from "../listRuns";
import { type Listing, canUndo, didOf, undoDeleting } from "../runDid";
import { waysBack } from "../runHints";
import type { ListRow } from "../runList";
import { api, explain } from "./api";
import { focusFell } from "./focus";
import { useInnerRuns } from "./useInnerRuns";

/** "Undone", once a run was taken back; undefined while nothing of it was. */
export function undoneWord(run: RunRecord | undefined): string | undefined {
  const u = run?.undone;
  if (!run || (!u?.steps.length && !u?.left?.length)) return undefined;
  return !u.steps.length ? "Not undone" : u.left?.length || run.steps.some((s) => waysBack(s).length) ? "Partly undone" : "Undone";
}
/** ", 3 undone" after how the list went. */
export const undoneLine = (rows: readonly ListRow[]): string => { const n = rows.filter((r) => undoneWord(r.run) === "Undone").length; return n ? `, ${n} undone` : ""; };
/** Why some of a run stayed as it is. */
export const leftWhy = (run: RunRecord | undefined): string | undefined => run?.undone?.left?.[0]?.why;

export interface ListUndo { going: { at: number; of: number } | null; stopping: boolean; total: number; names: string[]; stay: number; some: boolean; error: string | null; start: (yes: boolean) => void; stop: () => void; read: () => Promise<void> }

/** `idle`: nothing of the list runs now. `onRead`: its runs as they are kept, after each undo. */
export function useListUndo(recipeId: string, listId: string | null, rows: readonly ListRow[] | null, idle: boolean, actions: readonly Listing[], onRead: (runs: RunRecord[]) => void): ListUndo {
  const [runs, setRuns] = useState<(RunRecord & { list: { name: string } })[]>([]);
  const [going, setGoing] = useState<ListUndo["going"]>(null);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const job = useRef<{ stop: boolean } | null>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; if (job.current) job.current.stop = true; }; }, []);
  const read = async () => {
    if (!listId) return;
    const kept = runsOfList(await Promise.resolve().then(() => api.listRuns(recipeId)).catch(() => null), listId);
    if (live.current) { setRuns(kept); if (kept.length) onRead(kept); }
  };
  useEffect(() => { setRuns([]); setError(null); if (idle && rows) void read(); }, [listId, idle, rows === null]);
  const now = Date.now(), inner = useInnerRuns(runs, runs);
  const work = !inner ? [] : runs.flatMap((run) => { const did = didOf(run, actions, now, inner); return did ? [{ run, back: canUndo(did), deleting: undoDeleting(did), changed: did.changed.length }] : []; });
  const todo = work.filter((w) => w.back.length);
  return {
    going, stopping, error, read, total: todo.length,
    names: todo.flatMap((w) => (w.deleting.length ? [w.run.list.name] : [])),
    stay: work.filter((w) => w.changed && !w.back.length && !w.run.undone).length, some: runs.some((r) => r.undone?.steps.length),
    stop: () => { if (job.current) { job.current.stop = true; setStopping(true); } },
    start(yes) {
      if (job.current || !idle || !todo.length) return;
      const mine = { stop: false };
      job.current = mine; setError(null); setStopping(false);
      void (async () => {
        try {
          for (const [i, w] of todo.entries()) {
            if (mine.stop || !live.current) break;
            setGoing({ at: i + 1, of: todo.length });
            try { await api.undoRun(w.run, w.back.map((c) => c.step), yes ? w.deleting.map((c) => c.step) : []); }
            catch (e) { if (live.current) setError((was) => was ?? `“${w.run.list.name}” could not be undone: ${explain(e)}`); }
          }
          await read();
        } finally { job.current = null; if (live.current) { setGoing(null); setStopping(false); } }
      })();
    },
  };
}

/** The button with what it does, and the question before anything is deleted. Nothing when no run left something to undo. */
export function ListUndoBar({ undo: u }: { undo: ListUndo }) {
  const [asking, setAsking] = useState(false);
  const question = useRef<HTMLFieldSetElement>(null), box = useRef<HTMLDivElement>(null), was = useRef(false);
  useLayoutEffect(() => {
    if (asking) question.current?.focus();
    else if (was.current && focusFell()) (box.current?.querySelector<HTMLElement>(".btn") ?? box.current)?.focus({ preventScroll: true });
    was.current = asking || u.going !== null;
  }, [asking, u.going]);
  const label = u.some ? "Undo the rest" : u.total === 1 ? "Undo it" : `Undo all ${u.total}`;
  const stays = u.stay ? `${u.stay === 1 ? "1 run has" : `${u.stay} runs have`} no way back.` : "";
  if (!u.total && !u.going && !u.error && !stays) return null;
  return (
    <div ref={box} tabIndex={-1} class="rdid">
      {asking ? (
        <fieldset ref={question} tabIndex={-1} class="rc-ask">
          <legend class="lbl">{label}?</legend>
          <div class="rc-sub">Undoing deletes something for {u.names.slice(0, 3).map((n) => `“${n}”`).join(", ")}{u.names.length > 3 ? ` and ${u.names.length - 3} more` : ""}.</div>
          <div class="rdid-acts"><Button kind="danger" onClick={() => { setAsking(false); u.start(true); }}>{label}</Button><Button onClick={() => setAsking(false)}>Cancel</Button></div>
        </fieldset>
      ) : (u.total > 0 || u.going) && (
        <div class="rdid-undo">
          <Button size="sm" icon={u.going ? "stop" : "history"} disabled={u.stopping} onClick={() => { if (u.going) u.stop(); else if (u.names.length) setAsking(true); else u.start(false); }}>{u.stopping ? "Stopping…" : u.going ? "Stop" : label}</Button>
          <span class="rc-sub rdid-plan" role="status">{u.going ? `Undoing ${u.going.at} of ${u.going.of}` : `Takes back what ${u.total === 1 ? "it" : "they"} changed, the last one first.${u.total > 1 ? " Open one to undo only that." : ""}`}</span>
        </div>
      )}
      {stays && !u.going && <div class="rc-sub">{stays}</div>}
      {u.error && <div class="rc-err" role="alert">{u.error}</div>}
    </div>
  );
}
