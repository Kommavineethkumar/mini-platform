// "Earlier runs" in a recipe's sheet (../earlierRuns.ts): an answer stays readable after the sheet is closed. Folded, and there
// only once the recipe has run. It reads what Recipes already keeps in this workspace and stores nothing.
import { Button, Icon, useMakesRoom } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type RunRecord, KEY, deviceTzOffset, formatWhen, runFailure, stepName } from "../core";
import { type EarlierRun, earlierRuns } from "../earlierRuns";
import { isLong, maskSecrets } from "../readable";
import { plainWhy } from "../whyFailed";
import { howItWent } from "../whyStopped";
import { keptOutput } from "../runDiff";
import type { ActionInfo, RoutineRow } from "./api";
import { StatusPill, copyText } from "./parts";
import { RunDid, changedOf } from "./RunDid";
import { LongText, ReadableValue } from "./Readable";

/** Drawn anew (`key`) for another workspace, so one's runs never show in the other. `ran`: the id of the run whose result the sheet shows now, so it is not here twice, and is read again after each run. */
export function EarlierRuns({ recipeId, routines, ran, actions = [], onUndone, share }: { recipeId: string; routines: readonly RoutineRow[]; ran?: string; actions?: readonly ActionInfo[]; onUndone?: () => unknown; share?: (run: RunRecord) => ComponentChildren }) {
  const [recent, setRecent] = useState<unknown>(null);
  useEffect(() => {
    let live = true;
    // Not readable: the sheet is as it was before a first run, and running still works.
    Promise.resolve().then(() => mini.kv.get<unknown>(KEY.recent)).then((v) => { if (live) setRecent(v); }, () => undefined);
    return () => { live = false; };
  }, [recipeId, ran]);
  const runs = useMemo(() => earlierRuns(recipeId, recent, routines, ran), [recipeId, recent, routines, ran]);
  const [open, setOpen] = useState(false);
  /** The run opened by hand; null for the latest, "" when it was closed. */
  const [picked, setPicked] = useState<string | null>(null);
  const latest = runs[0];
  const shown = picked ?? latest?.run.id ?? "";
  // The run that opens drops in under its line, and the lines under it make room.
  const list = useRef<HTMLUListElement>(null);
  useMakesRoom(list, shown, ":scope > li > .er-body");
  if (!latest) return null;
  const now = Date.now(), tz = deviceTzOffset();
  return (
    <details class="rc-more" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>Earlier runs<span class="rc-sub">{formatWhen(latest.run.at, tz, now)}</span></summary>
      {open && (
        <ul ref={list} class="er">
          {runs.map((r) => (
            <li key={r.run.id}>
              <button type="button" class="er-open" aria-expanded={shown === r.run.id} onClick={() => setPicked(shown === r.run.id ? "" : r.run.id)}>
                <Icon name={shown === r.run.id ? "down" : "right"} size={12} />
                <span class="er-when">{formatWhen(r.run.at, tz, now)}{r.routine ? <span class="rc-sub"> {r.routine}</span> : null}</span>
                <StatusPill status={howItWent(r.run)} />
              </button>
              {shown === r.run.id && <><RunBody r={r} share={share?.(r.run)} />{changedOf(r.run, actions) && <div class="er-body"><RunDid reads={false} run={r.run} actions={actions} onUndone={async () => { if (r.run.routineId) return onUndone?.(); setRecent(await mini.kv.get<unknown>(KEY.recent)); }} /></div>}</>}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

function RunBody({ r: { run }, share }: { r: EarlierRun; share?: ComponentChildren }) {
  const text = maskSecrets(run.text?.trim() ?? "");
  const failed = run.status === "ok" ? null : runFailure(run);
  const gave = text ? [] : run.steps.filter((s) => s.status === "ok" && s.output !== undefined && s.output !== null);
  return (
    <div class="er-body">
      {failed && <div class="rc-err">{failed.say ?? `${failed.label ? `${failed.label}: ` : ""}${plainWhy(maskSecrets(failed.reason))}`}</div>}
      {text && (isLong(text) ? <LongText text={text} /> : <span class="rv-text">{text}</span>)}
      {gave.map((s, i) => {
        const kept = keptOutput(s.output);
        return <div key={i} class="er-step"><div class="pr-cap">{stepName(s)}</div><ReadableValue value={kept.value} />{kept.cut && <div class="rc-sub">Only the start was kept.</div>}</div>;
      })}
      {(text || share) && <div class="rs-acts">{text && <Button size="sm" icon="copy" onClick={() => copyText(text, "Answer copied")}>Copy answer</Button>}{share}</div>}
    </div>
  );
}
