// "Run history": every kept run of a recipe, by hand or by a routine (../runLog.ts). On the recipe's page it is one line that says
// how it goes; pressing it opens all of them, by day, each with its steps on a line of time. A run that did not finish can go on
// from the step it stopped at (Retry.tsx).
import { Button, Icon, Sheet, Tabs, useMakesRoom, useUnfold } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Recipe, type RunRecord, type StepResult, KEY, deviceTzOffset, localParts, runFailure, stepName } from "../core";
import { isQuestion } from "../question";
import { isLong, maskSecrets } from "../readable";
import { retryable } from "../retryRun";
import { keptOutput } from "../runDiff";
import { type Went, healthOfRuns, healthRuns, wentOf } from "../runHealth";
import { startedWords } from "../runHistory";
import { keptWords, logKey, runsOf } from "../runLog";
import { dayOfRun, tookWords, usually } from "../runWords";
import { saidAt } from "../saidClock";
import { plainWhy } from "../whyFailed";
import type { ActionInfo, RoutineRow } from "./api";
import { HealthWord, RunStrip, healthChanged } from "./Health";
import { copyText } from "./parts";
import { Retry } from "./Retry";
import { RunDid, changedOf } from "./RunDid";
import { LongText, ReadableValue } from "./Readable";
import { whenWords } from "./fresh";

export interface Runs { runs: RunRecord[]; /** The ones that can go on from where they stopped. */ again: ReadonlySet<string>; reload: () => Promise<void>; /** Read at least once. */ read: boolean }
/** `place`: another workspace, whose runs never show beside the first one's. `fresh`: read again when it changes. */
export function useRuns(recipeId: string, routines: readonly RoutineRow[], place: unknown, fresh?: unknown): Runs {
  const [kept, setKept] = useState<{ log: unknown; recent: unknown; again: unknown } | null>(null);
  /** Counts the places, so that a late answer from another one is dropped. */
  const at = useRef(0);
  useEffect(() => { setKept(null); return () => { at.current++; }; }, [recipeId, place]);
  const reload = useCallback(async () => {
    const mine = at.current;
    try {
      const [log, recent, again] = await Promise.all([mini.kv.get<unknown>(logKey(recipeId)), mini.kv.get<unknown>(KEY.recent), mini.kv.get<unknown>(KEY.retryRuns)]);
      if (mine === at.current) setKept({ log, recent, again });
      healthChanged();
    } catch { /* not readable: the page is as it was before a first run, and running still works */ }
  }, [recipeId]);
  useEffect(() => { void reload(); }, [reload, place, fresh]);
  const runs = useMemo(() => runsOf(recipeId, kept?.log, kept?.recent, routines.map((r) => r.history)), [recipeId, kept, routines]);
  const again = useMemo(() => retryable(kept?.again, Date.now()), [kept]);
  return { runs, again, reload, read: kept !== null };
}

/** On the recipe's page: how it goes, and the way to all of its runs. Nothing before the first run. */
export function RunsLine({ list, onOpen }: { list: Runs; onOpen: () => void }) {
  const h = healthOfRuns(healthRuns(list.runs)), last = list.runs[0];
  if (!last) return null;
  return (
    <button type="button" class="rh-line" aria-haspopup="dialog" aria-label={`Run history. ${h.word}. ${h.says} ${count(list.runs.length)}`} onClick={onOpen}>
      <span class="rh-line-t"><span class="rh-line-n">Run history</span><span class="rc-sub">{count(list.runs.length)}, last {whenWords(last.at, Date.now())}</span></span>
      <span class="rh-line-h"><HealthWord health={h} /><RunStrip runs={h.runs} /></span>
      <Icon name="right" size={12} />
    </button>
  );
}
const count = (n: number) => `${n} ${n === 1 ? "run" : "runs"}`;

const WENT: Record<Went, { word: string; icon: string }> = {
  ok: { word: "Worked", icon: "check" }, partial: { word: "Partly done", icon: "minus" }, error: { word: "Did not finish", icon: "warn" },
  waiting: { word: "Waiting for you", icon: "hand" }, stopped: { word: "Stopped by you", icon: "stop" },
};
type Show = "all" | "bad" | "hand" | "self";
const FIRST = 30;
/** Its time came or something happened, so nobody pressed anything. */
const isSelf = (r: RunRecord) => r.via === "schedule" || !!r.event;

export function HistorySheet({ recipe, routines, list, actions = [], start, share, onRan, onClose }: {
  recipe: Recipe; routines: readonly RoutineRow[]; list: Runs; actions?: readonly ActionInfo[]; /** The run to open first. */ start?: string;
  share?: (run: RunRecord) => ComponentChildren; /** A run was tried again or undone. */ onRan?: () => unknown; onClose: () => void;
}) {
  const { runs } = list, tz = deviceTzOffset(), now = Date.now();
  const [show, setShow] = useState<Show>("all"), [most, setMost] = useState(FIRST);
  const h = useMemo(() => healthOfRuns(healthRuns(runs)), [runs]);
  /** The run opened by hand; undefined for the latest, null when it was closed. */
  const [chosen, setPicked] = useState<string | null | undefined>(start), picked = chosen === undefined ? runs[0]?.id : chosen;
  const of: Record<Show, RunRecord[]> = useMemo(() => ({ all: runs, bad: runs.filter((r) => wentOf(r) === "error"), hand: runs.filter((r) => !isSelf(r)), self: runs.filter(isSelf) }), [runs]);
  // A choice that would show all of them, or none, is no choice.
  const tabs = ([["all", "All"], ["bad", "Did not finish"], ["hand", "By hand"], ["self", "By itself"]] as const).filter(([k]) => k === "all" || k === show || (of[k].length > 0 && of[k].length < runs.length));
  const shown = of[show].slice(0, most);
  const days: { day: string; runs: RunRecord[] }[] = [];
  for (const r of shown) { const day = dayOfRun(r.at, tz, now), last = days.at(-1); if (last?.day === day) last.runs.push(r); else days.push({ day, runs: [r] }); }
  const time = usually(runs.filter((r) => wentOf(r) === "ok" && !r.retryOf).map((r) => r.durationMs));
  const did = async (id?: string) => { await list.reload(); if (id) { setShow("all"); setPicked(id); } await onRan?.(); };
  const names = new Map(routines.map((r) => [r.id, r.label]));
  return (
    <Sheet title="Run history" sub={recipe.title} width={520} label={`Run history of ${recipe.title}`} onClose={onClose}>
      {runs.length === 0 ? <div class="rc-sub">{list.read ? "It has not run yet. Its runs show here, with what each step did." : "Reading its runs…"}</div> : <>
        <section class="rh-top" data-health={h.kind} aria-label="How it goes">
          <div class="rh-top-w"><HealthWord health={h} /><span class="rh-says">{h.says}</span></div>
          <RunStrip runs={h.runs} />
          <dl class="rh-facts">
            <div><dt>Runs</dt><dd>{runs.length}</dd></div>
            <div><dt>Did not finish</dt><dd>{runs.filter((r) => wentOf(r) === "error").length}</dd></div>
            {time !== undefined && <div><dt>Usually takes</dt><dd>{tookWords(time)}</dd></div>}
          </dl>
        </section>
        {tabs.length > 1 && <Tabs<Show> label="Which runs" value={show} onChange={(v) => { setShow(v); setMost(FIRST); }} items={tabs.map(([value, label]) => ({ value, label: <>{label}<span class="rc-sub"> {of[value].length}</span></> }))} />}
        {days.map((d) => (
          <section key={d.day} class="rh-day" aria-label={d.day}>
            <h3>{d.day}</h3>
            <ul class="rh-rows">
              {d.runs.map((r) => <RunLine key={r.id} run={r} tz={tz} of={recipe.steps.length} open={picked === r.id} still={chosen === undefined} onOpen={(on) => setPicked(on ? r.id : null)} routine={r.routineId ? names.get(r.routineId) : undefined}
                before={r.retryOf && runs.find((x) => x.id === r.retryOf?.id)} after={runs.find((x) => x.id === r.retriedBy)} onGo={(id) => { setShow("all"); setMost((n) => Math.max(n, runs.findIndex((x) => x.id === id) + 1)); setPicked(id); }} tzNow={now}
                retry={r.retry && !r.retriedBy && list.again.has(r.id) && <Retry run={r} recipe={recipe} onRan={(out) => did(out.id)} />}
                did={changedOf(r, actions) && <RunDid reads={false} run={r} actions={actions} onUndone={() => did()} />} share={share?.(r)} />)}
            </ul>
          </section>
        ))}
        {of[show].length > shown.length && <Button onClick={() => setMost(most + FIRST)}>Show {Math.min(FIRST, of[show].length - shown.length)} more</Button>}
        <div class="rc-sub">{keptWords(runs)}</div>
      </>}
    </Sheet>
  );
}

const clock = (at: number, tz: number) => { const p = localParts(at, tz), pad = (n: number) => String(n).padStart(2, "0"); return saidAt(`${pad(p.h)}:${pad(p.min)}`); };
/** A run's one line: why it stopped, or what it did. */
function lineOf(run: RunRecord): string {
  const bad = run.status === "ok" ? null : runFailure(run);
  if (!bad) return maskSecrets(run.summary).replace(/^(\d+)\/(\d+) steps? done$/, (_, n: string, m: string) => (n === m ? (n === "1" ? "Its one step is done" : `All ${n} steps done`) : `${n} of ${m} steps done`));
  return bad.say ?? `${bad.step && bad.label ? `Step ${bad.step}, ${bad.label}: ` : ""}${plainWhy(maskSecrets(bad.reason))}`;
}

function RunLine({ run, tz, tzNow, of, open, still, onOpen, routine, before, after, onGo, retry, did, share }: {
  run: RunRecord; tz: number; tzNow: number; /** How many steps the recipe has. */ of: number; open: boolean; /** It is open without a press. */ still: boolean; onOpen: (on: boolean) => void; routine?: string;
  /** The run it went on from, and the one that went on from it. */ before?: RunRecord; after?: RunRecord; onGo: (id: string) => void; retry?: ComponentChildren; did?: ComponentChildren; share?: ComponentChildren;
}) {
  const went = wentOf(run), w = WENT[went], row = useRef<HTMLLIElement>(null);
  const pressed = useUnfold(row, open);
  // The latest is open from the start, and how the recipe goes stays in view above it.
  const first = useRef(still);
  useEffect(() => { if (open && !first.current) row.current?.scrollIntoView({ block: "nearest" }); first.current = false; }, [open]);
  const by = run.retryOf ? `Went on from step ${Math.min(run.retryOf.step + 1, Math.max(1, of))}` : routine ? `${startedWords(run)}, ${routine}` : startedWords(run);
  return (
    <li ref={row} class="rh-run" data-went={went}>
      <button type="button" class="rh-open" aria-expanded={open} onClick={() => { pressed(); onOpen(!open); }}>
        <span class="rh-mark"><Icon name={w.icon} size={12} /></span>
        <span class="rh-main">
          <span class="rh-word">{w.word}{after && <span class="rc-sub"> · tried again</span>}</span>
          {(!open || !run.steps.some((s) => s.error)) && <span class="rh-sum">{lineOf(run)}</span>}
          <span class="rc-sub">{by}</span>
        </span>
        <span class="rh-when"><time dateTime={new Date(run.at).toISOString()}>{clock(run.at, tz)}</time>{run.status !== "waiting" && <span class="rc-sub">{tookWords(run.durationMs)}</span>}</span>
        <Icon name={open ? "up" : "down"} size={12} />
      </button>
      {open && (
        <div class="rh-body">
          {retry}
          <StepLine run={run} />
          {(before || after) && <div class="rh-links">
            {before && <Button size="sm" kind="ghost" icon="history" onClick={() => onGo(before.id)}>The run before, {whenWords(before.at, tzNow)}</Button>}
            {after && <Button size="sm" kind="ghost" icon="right" onClick={() => onGo(after.id)}>The run that went on</Button>}
          </div>}
          {did}
          {share && <div class="rs-acts">{share}</div>}
        </div>
      )}
    </li>
  );
}

type Fate = "ok" | "reused" | "error" | "denied" | "skipped" | "quiet";
const STEP: Record<Fate, { word: string; icon: string }> = {
  ok: { word: "Done", icon: "check" }, reused: { word: "Done before", icon: "history" }, error: { word: "Failed", icon: "warn" }, denied: { word: "Not allowed", icon: "warn" },
  skipped: { word: "Skipped", icon: "minus" }, quiet: { word: "Not needed", icon: "minus" },
};
const fateOf = (s: StepResult): Fate => (s.reused && s.status === "ok" ? "reused" : s.quiet ? "quiet" : s.status);

/** Under this no step took long, and a bar for each would say nothing. */
const SHOWS_TIME = 500;

/** The steps of a run on a line of time: how each went, how long it took beside the others, why it stopped and what it gave. */
export function StepLine({ run }: { run: RunRecord }) {
  const box = useRef<HTMLOListElement>(null), text = maskSecrets(run.text?.trim() ?? "");
  const longest = Math.max(1, ...run.steps.filter((s) => !s.reused).map((s) => s.ms));
  const bad = run.status === "ok" ? null : runFailure(run);
  /** One step gave something, and that is all there is to read: it is there without another press. */
  const alone = !text && !bad && run.steps.filter((s) => s.output !== undefined && s.output !== null).length === 1;
  useMakesRoom(box, run.id, ":scope > li");
  return (<>
    {run.steps.length > 0 && (
      <ol ref={box} class="rh-steps">
        {run.steps.map((s, i) => {
          const fate = fateOf(s), timed = !s.reused && !isQuestion(s) && s.status !== "skipped";
          const why = bad?.step === i + 1 && bad.say ? bad.say : s.error ? plainWhy(maskSecrets(s.error)) : "", own = bad?.step === i + 1 && bad.say && s.error ? maskSecrets(s.error) : "";
          return (
            <li key={i} data-fate={fate}>
              <span class="rh-dot"><Icon name={STEP[fate].icon} size={12} /></span>
              <div class="rh-step">
                <div class="rh-step-h"><span class="rh-step-n" title={s.action}>{maskSecrets(stepName(s))}</span><span class="rh-fate">{s.passedOver ? "Failed, went on" : STEP[fate].word}</span>{timed && <span class="rh-ms">{tookWords(s.ms)}</span>}</div>
                {timed && run.steps.length > 1 && longest >= SHOWS_TIME && <span class="rh-bar" aria-hidden="true"><i style={{ width: `${Math.max(2, Math.round((s.ms / longest) * 100))}%` }} /></span>}
                {why && <div class="rh-why">{why}</div>}
                {own && own !== why && <details class="rc-more"><summary>What it said</summary><div class="rc-sub rv-text">{own}</div></details>}
                {s.note && <div class="rc-sub">{maskSecrets(s.note)}</div>}
                <Gave s={s} open={alone} />
              </div>
            </li>
          );
        })}
        {(text || run.error) && !bad?.step && (
          <li data-fate={text && !run.error ? "ok" : "error"}>
            <span class="rh-dot"><Icon name="agent" size={12} /></span>
            <div class="rh-step">
              <div class="rh-step-h"><span class="rh-step-n">Mini’s agent</span><span class="rh-fate">{run.error ? "Failed" : "Done"}</span></div>
              {run.error && <div class="rh-why">{bad?.say ?? plainWhy(maskSecrets(run.error))}</div>}
              {text && text !== run.error && <><Answer text={text} /><div class="rs-acts"><Button size="sm" icon="copy" onClick={() => copyText(text, "Answer copied")}>Copy answer</Button></div></>}
            </div>
          </li>
        )}
      </ol>
    )}
    {!run.steps.length && (text ? <><Answer text={text} /><div class="rs-acts"><Button size="sm" icon="copy" onClick={() => copyText(text, "Answer copied")}>Copy answer</Button></div></> : <div class="rh-why">{lineOf(run)}</div>)}
    {run.short && <div class="rc-sub">What its steps gave is no longer kept.</div>}
  </>);
}
const Answer = ({ text }: { text: string }) => (isLong(text) ? <LongText text={text} /> : <span class="rv-text">{text}</span>);

/** What a step gave, folded: how it went is what the line is for. */
function Gave({ s, open }: { s: StepResult; open: boolean }) {
  if ((s.status !== "ok" && !s.times?.done) || s.output === undefined || s.output === null || (typeof s.output === "object" && !Object.keys(s.output).length)) return null;
  const kept = keptOutput(s.output);
  return <details class="rc-more" open={open}><summary>What it gave</summary><div class="rh-gave"><ReadableValue value={kept.value} />{kept.cut && <div class="rc-sub">Only the start was kept.</div>}</div></details>;
}
