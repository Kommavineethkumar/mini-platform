// A run in a routine's history that opens (Labs, `labsRunDetail`): what is different from the last good run before it, then
// each step with what it returned, from what the history already keeps (../runDiff.ts).
import { Icon, LinkButton, useMakesRoom, useUnfold } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type RunRecord, type StepResult, formatWhen, stepName } from "../core";
import { type RunDiff, changeWords, diffRun, keptOutput } from "../runDiff";
import { LongText, ReadableValue } from "./Readable";
import { isLong, maskSecrets } from "../readable";
import { plainWhy } from "../whyFailed";

const STEP: Record<StepResult["status"], { word: string; icon: string }> = {
  ok: { word: "Done", icon: "check" },
  error: { word: "Failed", icon: "warn" },
  denied: { word: "Not allowed", icon: "warn" },
  skipped: { word: "Skipped", icon: "minus" },
};
const FATE: Record<StepResult["status"], string> = { ok: "read", error: "failed", denied: "failed", skipped: "skipped" };
const MARK = { added: "plus", gone: "minus", changed: "edit" } as const;
const FIRST = 6;

function Different({ d, tz, many }: { d: RunDiff | null; tz: number; many: boolean }) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  useMakesRoom(list, all ? "all" : "", `:scope > :nth-child(n + ${FIRST + 1})`);
  if (!d) return <div class="rc-sub">No earlier run in this list finished, so there is nothing to compare it with.</div>;
  if (!d.compared && !d.tooLong.length) return <div class="rc-sub">None of its steps can be compared with the last good run.</div>;
  const since = formatWhen(d.since, tz, Date.now());
  const shown = all ? d.changes : d.changes.slice(0, FIRST);
  return (
    <section class="rd-diff" aria-label="What is different">
      <div class="pr-cap">{d.changes.length ? `Different from the last good run (${since})` : d.compared ? `Nothing is different from the last good run (${since})` : "Not compared with the last good run"}</div>
      {shown.length > 0 && (
        <ul ref={list} class="rd-changes">
          {shown.map(({ step, change }, i) => (
            <li key={i} data-change={change.kind}><Icon name={MARK[change.kind]} size={12} /><span class="rv-text">{many ? <span class="rv-quiet">{step}. </span> : null}{changeWords(change)}</span></li>
          ))}
        </ul>
      )}
      {d.changes.length > FIRST && <LinkButton expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${d.changes.length}`}</LinkButton>}
      {d.tooLong.length > 0 && <div class="rc-sub">{d.tooLong.join(", ")}: too long to compare, as the history keeps only the start.</div>}
      {d.short && <div class="rc-sub">The history may keep a long list without its end, so an item said to be new or gone may only have been cut off.</div>}
    </section>
  );
}

export function RunBody({ run, history, tz, did, share }: { run: RunRecord; history: RunRecord[]; tz: number; did?: ComponentChildren; share?: ComponentChildren }) {
  const d = useMemo(() => diffRun(history, run), [history, run]);
  const text = maskSecrets(run.text?.trim() ?? "");
  return (
    <div class="rd-body">
      {did}
      {run.steps.length > 0 && <Different d={d} tz={tz} many={run.steps.length > 1} />}
      {run.steps.length > 0 && (
        <ol class="pr-steps">
          {run.steps.map((s, i) => {
            const kept = keptOutput(s.output);
            return (
              <li key={i} class="pr-step" data-fate={FATE[s.status]}>
                <div class="pr-head"><Icon name={STEP[s.status].icon} size={12} /><span class="pr-name"><span class="rc-sub">{i + 1}.</span> <span title={s.action}>{stepName(s)}</span></span><span class="pr-fate">{s.quiet ? "Not needed" : STEP[s.status].word}</span></div>
                {(s.error || s.note) && <div class="rc-sub rv-text">{plainWhy(maskSecrets([s.error?.replace(/\.$/, ""), s.note].filter(Boolean).join(". ")))}</div>}
                {(s.status === "ok" || s.times) && s.output !== undefined && <ReadableValue value={kept.value} />}
                {kept.cut && <div class="rc-sub">Only the start was kept.</div>}
              </li>
            );
          })}
        </ol>
      )}
      {text && <div class="pr-body"><div class="pr-cap">The agent's answer</div>{isLong(text) ? <LongText text={text} /> : <span class="rv-text">{text}</span>}</div>}
      {share && <div class="rs-acts">{share}</div>}
    </div>
  );
}

/** One run's line in the history, as a button that opens it. `children` is the line as it always was. */
export function RunRow({ run, history, tz, did, share, start, children }: { run: RunRecord; history: RunRecord[]; tz: number; /** What it did (RunDid.tsx). */ did?: ComponentChildren; /** The button that shares what it made (Results.tsx). */ share?: ComponentChildren; start?: boolean; children: ComponentChildren }) {
  const [open, setOpen] = useState(!!start);
  useEffect(() => { if (start) setOpen(true); }, [start]);
  const row = useRef<HTMLDivElement>(null);
  const pressed = useUnfold(row, open);
  return (
    <div ref={row} class="rd">
      <button type="button" class="h rd-open" aria-expanded={open} onClick={() => { pressed(); setOpen(!open); }}>
        <span class="chev"><Icon name={open ? "down" : "right"} size={12} /></span>{children}
      </button>
      {open && <RunBody run={run} history={history} tz={tz} did={did} share={share} />}
    </div>
  );
}
