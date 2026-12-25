// Under a run that made a note for the second time today: the older one of the same name, and a button to keep only this one
// (../twice.ts). Each older note goes through the run's own undo, so one that was edited since is left as it is.
import { saidAt } from "../saidClock";
import { Button } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type RunRecord, KEY, deviceTzOffset, localParts } from "../core";
import { earlierRuns } from "../earlierRuns";
import type { Listing } from "../runDid";
import { type Older, keptOneWords, olderOnes, olderWords } from "../twice";
import { type RoutineRow, api, explain } from "./api";
import { focusFell } from "./focus";

const day = (at: number) => new Date(at).toDateString();
/** As every other time in Recipes: "17:03", or "5:03 PM". */
const clock = (at: number) => { const p = localParts(at, deviceTzOffset()); return saidAt(`${String(p.h).padStart(2, "0")}:${String(p.min).padStart(2, "0")}`); };

/** Notes refuses to read one that is in Trash or gone. */
const stillThere = (id: string): Promise<boolean> => mini.call<{ note?: unknown }>("notes.get.v1", { id }).then((r) => !!r?.note, () => false);

/** `onKept`: the earlier runs are to be read again. Drawn anew (`key`) for each run. */
export function KeepOne({ run, routines, actions, onKept }: { run: RunRecord; routines: readonly RoutineRow[]; actions: readonly Listing[]; onKept?: () => unknown }) {
  const [recent, setRecent] = useState<unknown>(null);
  const [state, setState] = useState<"rest" | "busy" | "over">("rest");
  const [said, setSaid] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    // Not readable: nothing is offered.
    Promise.resolve().then(() => mini.kv.get<unknown>(KEY.recent)).then((v) => { if (live.current) setRecent(v); }, () => undefined);
    return () => { live.current = false; };
  }, []);
  const found = useMemo(() => olderOnes(run, earlierRuns(run.recipeId, recent, routines, run.id), actions, Date.now(), day), [run, recent, routines, actions]);
  // Only what is still in Notes: the person may have put one in Trash there themselves.
  const [older, setOlder] = useState<readonly Older[]>([]);
  useEffect(() => {
    let on = true;
    void Promise.all(found.map(async (o) => (o.noteId && await stillThere(o.noteId) ? [o] : []))).then((there) => { if (on) setOlder(there.flat()); });
    return () => { on = false; };
  }, [found]);
  // The button goes with the press: focus goes to what is said in its place.
  useEffect(() => { if (state === "over" && focusFell()) box.current?.focus({ preventScroll: true }); }, [state]);
  if (state === "over") return <div ref={box} tabIndex={-1} class="rc-sub keep1" role="status">{said}</div>;
  if (!older.length && state === "rest") return null;
  const keep = async () => {
    if (state !== "rest") return;
    setState("busy");
    // One after the other: each marks its run in the same kept list.
    const all: { undone: number[]; left: { why: string }[] }[] = [];
    for (const o of older) all.push(await api.undoRun(o.run, [o.step], [o.step]).catch((e: unknown) => ({ undone: [], left: [{ why: explain(e) }] })));
    if (!live.current) return;
    setSaid(keptOneWords(all.filter((r) => r.undone.length).length, all.flatMap((r) => r.left)));
    setState("over");
    await onKept?.();
  };
  return (
    <div class="keep1">
      <span class="rc-sub">{olderWords(older, clock)}</span>
      <Button size="sm" icon="trash" title="Moves the older one to Trash in Notes. One you edited since stays." busy={state === "busy"} disabled={state === "busy"} onClick={() => void keep()}>Keep only the new one</Button>
    </div>
  );
}
