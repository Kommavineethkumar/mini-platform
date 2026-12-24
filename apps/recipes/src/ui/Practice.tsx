// "Preview" beside Run in a recipe's sheet: the steps gone through without changing anything (../practice.ts), started only by
// the person's press here. It came from Labs ("Practice run") and keeps that switch's key, `labsPractice`: on for everyone, off
// for whoever turned it off. This file holds the preview's state and draws it; its words are ../previewWords.ts.
import { Button, Icon, IconButton, Spinner } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type Recipe, deviceTzOffset, resolveInputs } from "../core";
import { type PracticeDeps, type PracticeFate, type PracticeResult, type PracticeStep, practise, sameInputs } from "../practice";
import { previewLine, whatFound, wouldWrite } from "../previewWords";
import { Mixed } from "../readable";
import { afterError } from "../stepFail";
import { type Answering, type Happened, eventAnswers } from "../whenFire";
import { type ActionInfo, api, explain } from "./api";
import { bringIntoView, focusFell } from "./focus";
import { ReadableValue } from "./Readable";
import { findOther } from "./useInnerRuns";
import { useLab } from "./useLab";

interface Practice {
  inputs: Record<string, string>;
  /** The recipe as previewed, to tell when it was edited since. */
  recipe: string;
  /** The host's list as it was read for this preview. */
  actions: ActionInfo[];
  steps: PracticeStep[];
  result: PracticeResult | null;
  error: string | null;
}

export interface PracticeApi {
  on: boolean;
  running: boolean;
  practice: Practice | null;
  /** The inputs or the recipe changed since it started. */
  stale: boolean;
  /** It ended and still says what a run would do now, so the person can go on to the run from it. */
  ready: boolean;
  start: () => void;
  stop: () => void;
  clear: () => void;
}

/**
 * `read` gives the inputs as typed right now; `blocked` says when a press must do nothing (a run going, a word being composed).
 * `started`: the routine it is for and what starts it (WhenTry.tsx). That is there with the Preview button turned off too.
 */
export function usePractice(recipe: Recipe, values: Record<string, string>, read: () => Record<string, string>, blocked: () => boolean, started?: { allow: string[]; routine: Answering; event: Happened }): PracticeApi {
  const on = useLab("labsPractice") || !!started;
  const failRules = useLab("labsStepRetry");
  const [practice, setPractice] = useState<Practice | null>(null);
  const [running, setRunning] = useState(false);
  const going = useRef<AbortController | null>(null);

  const stop = () => going.current?.abort();
  const clear = () => {
    const c = going.current;
    going.current = null; // what is still coming in belongs to nobody
    c?.abort();
    setPractice(null);
    setRunning(false);
  };
  const clearRef = useRef(clear);
  clearRef.current = clear;
  useEffect(() => {
    if (!on) { clearRef.current(); return; }
    return () => {
      const c = going.current;
      going.current = null;
      c?.abort();
    };
  }, [on]);
  // Another workspace: what was read here is not what a run there would see.
  const there = practice !== null;
  useEffect(() => {
    if (!there) return;
    try { return mini.on("context", () => clearRef.current()); } catch { return; /* not hosted */ }
  }, [there]);

  const start = () => {
    if (!on || going.current || blocked()) return;
    const inputs = { ...read() };
    const as = { inputs, recipe: JSON.stringify(recipe), actions: [] as ActionInfo[] };
    let given: Record<string, string>;
    let routine: PracticeDeps["routine"];
    try {
      if (started) {
        const answers = eventAnswers(recipe, { ...started.routine, inputs }, started.event);
        given = answers.values; routine = { allow: started.allow, event: started.event, answers };
      } else given = resolveInputs(recipe, inputs);
    } catch (e) { setPractice({ ...as, steps: [], result: null, error: (e as Error).message }); return; }
    const c = new AbortController();
    going.current = c;
    setRunning(true);
    setPractice({ ...as, steps: [], result: null, error: null });
    const mine = () => going.current === c;
    practise(recipe, given, {
      now: Date.now(), tz: deviceTzOffset(), signal: c.signal, explain, failRules: (onFail, e) => afterError(onFail, e, failRules), ...(routine ? { routine } : {}),
      list: async () => { as.actions = await api.actions(); return as.actions; },
      // As this app, through the host's own checks: the same call the worker makes for this step in a real run.
      call: (action, input, signal) => mini.call(action, input, { signal }),
      recipe: findOther(),
      onSteps: (steps) => { if (mine()) setPractice((p) => (p ? { ...p, steps } : p)); },
    }).then(
      (result) => { if (mine()) setPractice({ ...as, steps: result.steps, result, error: null }); },
      () => { if (mine()) setPractice({ ...as, steps: [], result: null, error: "Couldn’t check what this recipe’s steps do, so none of them ran. Try again." }); },
    ).finally(() => { if (mine()) { going.current = null; setRunning(false); } });
  };

  const stale = !!practice && !practice.error && (!sameInputs(practice.inputs, values) || practice.recipe !== JSON.stringify(recipe));
  const ready = !running && !stale && !!practice?.result && !practice.result.stopped;
  return { on, running, practice, stale, ready, start, stop, clear };
}

export function PracticeButton({ p, disabled }: { p: PracticeApi; disabled: boolean }) {
  // Closing the preview takes its Close button away: the keyboard comes back here, where the preview was started.
  const box = useRef<HTMLSpanElement>(null);
  const shown = p.practice !== null, was = useRef(shown);
  useLayoutEffect(() => {
    if (was.current && !shown && focusFell()) box.current?.querySelector("button")?.focus({ preventScroll: true });
    was.current = shown;
  }, [shown]);
  // One button for both, so the keyboard stays where it is when the preview starts and ends.
  return (
    <span ref={box} style={{ display: "contents" }}><Button icon={p.running ? "stop" : "eye"} onClick={p.running ? p.stop : p.start} disabled={!p.running && disabled}
      title={p.running ? "Stop the preview" : "See what each step would do. It only reads, and changes nothing"}>
      {p.running ? "Stop" : "Preview"}
    </Button></span>
  );
}

const FATE: Record<PracticeFate, { word: string; icon: string }> = {
  read: { word: "Read", icon: "check" },
  failed: { word: "Would stop here", icon: "warn" },
  held: { word: "Not done yet", icon: "edit" },
  asks: { word: "Asks you first", icon: "hand" },
  question: { word: "Asks you", icon: "hand" },
  waits: { word: "Not known yet", icon: "clock" },
  screen: { word: "Not done yet", icon: "eye" },
  skipped: { word: "Would be skipped", icon: "minus" },
  missing: { word: "Would stop here", icon: "warn" },
  after: { word: "Not reached", icon: "minus" },
  stopped: { word: "Stopped", icon: "stop" },
  reading: { word: "Reading", icon: "clock" },
  todo: { word: "Next", icon: "clock" },
};
const SENDS: ReadonlySet<PracticeFate> = new Set(["held", "asks", "question", "waits", "screen"]);
/** These say nothing the row does not already: the reason is with the step's details. */
const PLAIN: ReadonlySet<PracticeFate> = new Set(["held", "reading", "todo"]);
const isEmpty = (v: unknown) => typeof v !== "object" || v === null || Object.keys(v).length === 0;

/** What a step would write, as it would read. */
export function Would({ input, names }: { input: unknown; names?: Readonly<Record<string, string>> }) {
  const w = wouldWrite(input, names);
  return <>
    {!isEmpty(w.facts) && <ReadableValue value={w.facts} options={{ exact: true }} />}
    {w.text !== undefined && <div class="pv-paper"><ReadableValue value={w.text} options={{ exact: true }} /></div>}
  </>;
}

/** What a step found, as it reads; the whole answer is with its details. `plain`: what is around it says how many already. */
export function Found({ output, asked, plain }: { output: unknown; asked?: unknown; plain?: boolean }) {
  const f = whatFound(output, asked);
  if (f.list) return f.list.length ? <>{!plain && <div class="pr-cap">Found {f.list.length.toLocaleString("en-US")}</div>}<ReadableValue value={f.list} /></> : <span class="rc-sub">Found nothing.</span>;
  if (f.text === undefined && isEmpty(f.facts)) return <>{!plain && <div class="pr-cap">What it found</div>}<ReadableValue value={output} /></>;
  return <>
    {!plain && <div class="pr-cap">What it found</div>}
    {!isEmpty(f.facts) && <ReadableValue value={f.facts} />}
    {f.text !== undefined && <div class="pv-paper"><ReadableValue value={f.text} /></div>}
  </>;
}

/** Why a step that would change something was left alone is plain from its row; what follows that says how often it would run. */
const howOften = (why: string) => why.split(/(?<=\.)\s+/).slice(1).join(" ");

/** `fold`: what it found waits with its details, so that what would be written is not far down. */
function StepRow({ s, n, names, fold }: { s: PracticeStep; n: number; fold: boolean; names?: Readonly<Record<string, string>> }) {
  const fate = FATE[s.fate];
  const why = s.fate === "stopped" ? "" : s.why;
  const quiet = PLAIN.has(s.fate) || (s.fate === "read" && s.before === undefined);
  const details = s.fate !== "reading" && s.fate !== "todo" && s.fate !== "after";
  return (
    <li class="pr-step" data-fate={s.fate}>
      <div class="pr-head">
        {s.fate === "reading" ? <Spinner size={12} /> : <Icon name={fate.icon} size={12} />}
        <span class="pr-name"><span class="rc-sub">{n}.</span> <span title={s.action}>{s.name}</span></span>
        <span class="pr-fate">{s.carried ? "Would carry on" : fate.word}</span>
      </div>
      {(!quiet || s.inside) && why ? <div class="rc-sub">{why}</div> : s.fate === "held" && howOften(why) ? <div class="rc-sub">{howOften(why)}</div> : null}
      {s.inside && s.inside.length > 0 && <ol class="pr-steps pr-inside" aria-label={`What “${s.name}” would do`}>{s.inside.map((x, i) => <StepRow key={i} s={x} n={i + 1} names={names} fold />)}</ol>}
      {SENDS.has(s.fate) && !isEmpty(s.input) && <div class="pr-body"><Would input={s.input} names={names} /></div>}
      {s.fate === "read" && !fold && <div class="pr-body"><Found output={s.output} asked={s.input} /></div>}
      {details && (
        <details class="rc-more"><summary>{fold && s.fate === "read" ? "What it found" : "Details"}</summary>
          <div class="pr-body">
            {fold && s.fate === "read" && <Found output={s.output} asked={s.input} />}
            {quiet && why && <div class="rc-sub">{why}</div>}
            <div class="rc-sub rv-text">{s.action}</div>
            {s.fate === "read" && !isEmpty(s.output) && <><div class="pr-cap">Everything it found</div><ReadableValue value={s.output} /></>}
            {!isEmpty(s.input) && <><div class="pr-cap">{SENDS.has(s.fate) ? "Everything it would be given" : "What it asked for"}</div><ReadableValue value={s.input} options={{ exact: true }} /></>}
          </div>
        </details>
      )}
    </li>
  );
}

const list = (n: number[]) => (n.length === 1 ? `step ${n[0]}` : `steps ${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`);

/** The preview as it goes and as it ended. `names`: what a value that only a computer reads is called (a note's id). `stays`: it is all there is on its page, so it has no Close and leaves the scrolling alone. */
export function PracticePanel({ p, names, stays }: { p: PracticeApi; names?: Readonly<Record<string, string>>; stays?: boolean }) {
  const box = useRef<HTMLElement>(null);
  const started = p.practice !== null;
  const done = !!p.practice?.result;
  // Its first line says what a run would do, so that is what comes into view, at the start and again once the steps are there.
  useEffect(() => { if (started && !stays) bringIntoView(box.current); }, [started, done]);
  if (!p.on || !p.practice) return null;
  const { steps, result, error } = p.practice;
  if (error) return <div class="rc-err" role="alert">{error}</div>;
  const at = steps.findIndex((s) => s.fate === "reading");
  const agent = result?.agent;
  return (
    <section ref={box} class={`rc-group pr${p.stale ? " stale" : ""}`} aria-label="Preview">
      <div class="pv-top">
        <div class="pr-line" role="status">{result ? previewLine(steps, result.agent, result.stopped, p.practice.actions) : at >= 0 ? `Reading step ${at + 1} of ${steps.length}…` : "Checking the steps…"}</div>
        {!p.running && !stays && <IconButton icon="x" size={14} label="Close the preview" onClick={p.clear} />}
      </div>
      {p.stale && <div class="pr-stale" role="status">Something changed since this preview started, so it is out of date. {p.running ? "Stop it, then press Preview again." : "Press Preview to see how it goes now."}</div>}
      {steps.length > 0 && <ol class="pr-steps">{steps.map((s, i) => <StepRow key={i} s={s} n={i + 1} names={names} fold={steps.filter((x) => x.fate === "read").length > 2} />)}</ol>}
      {agent && (
        <div class="pr-step" data-fate="agent">
          <div class="pr-head"><Icon name="agent" size={12} /><span class="pr-name">Mini’s agent</span><span class="pr-fate">{agent.reached ? "Not asked yet" : "Not reached"}</span></div>
          {agent.reached && (
            <details class="rc-more"><summary>What it would be asked</summary>
              <div class="pr-body">
                {agent.later.length > 0 && <div class="rc-sub">What {list(agent.later)} {agent.later.length === 1 ? "gives" : "give"} is added when the recipe runs.</div>}
                <div class="rc-prompt"><ReadableValue value={new Mixed(agent.parts)} /></div>
              </div>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
