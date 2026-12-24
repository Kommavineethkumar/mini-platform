// "Practice" beside Run in a recipe's sheet (Labs, `labsPractice`): the steps gone through without changing anything
// (../practice.ts), started only by the person's press here. This file holds the run's state and draws it.
import { Button, Icon, Spinner } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { type Recipe, deviceTzOffset, resolveInputs } from "../core";
import { type PracticeFate, type PracticeResult, type PracticeStep, practise, sameInputs } from "../practice";
import { Mixed } from "../readable";
import { afterError } from "../stepFail";
import { api, explain } from "./api";
import { ReadableValue } from "./Readable";
import { useLab } from "./useLab";

interface Practice {
  inputs: Record<string, string>;
  /** The recipe as practised, to tell when it was edited since. */
  recipe: string;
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
  start: () => void;
  stop: () => void;
  clear: () => void;
}

/** `read` gives the inputs as typed right now; `blocked` says when a press must do nothing (a run going, a word being composed). */
export function usePractice(recipe: Recipe, values: Record<string, string>, read: () => Record<string, string>, blocked: () => boolean): PracticeApi {
  const on = useLab("labsPractice");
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
    // Another workspace: what was read here is not what a run there would see.
    let off: unknown;
    try { off = mini.on("context", () => clearRef.current()); } catch { /* not hosted */ }
    return () => {
      if (typeof off === "function") (off as () => void)();
      const c = going.current;
      going.current = null;
      c?.abort();
    };
  }, [on]);

  const start = () => {
    if (!on || going.current || blocked()) return;
    const inputs = { ...read() };
    const as = { inputs, recipe: JSON.stringify(recipe) };
    let given: Record<string, string>;
    try { given = resolveInputs(recipe, inputs); } catch (e) { setPractice({ ...as, steps: [], result: null, error: (e as Error).message }); return; }
    const c = new AbortController();
    going.current = c;
    setRunning(true);
    setPractice({ ...as, steps: [], result: null, error: null });
    const mine = () => going.current === c;
    practise(recipe, given, {
      now: Date.now(), tz: deviceTzOffset(), signal: c.signal, explain, ...(failRules ? { failRules: afterError } : {}),
      list: () => api.actions(),
      // As this app, through the host's own checks: the same call the worker makes for this step in a real run.
      call: (action, input, signal) => mini.call(action, input, { signal }),
      onSteps: (steps) => { if (mine()) setPractice((p) => (p ? { ...p, steps } : p)); },
    }).then(
      (result) => { if (mine()) setPractice({ ...as, steps: result.steps, result, error: null }); },
      () => { if (mine()) setPractice({ ...as, steps: [], result: null, error: "Couldn’t check what this recipe’s steps do, so none of them ran. Try again." }); },
    ).finally(() => { if (mine()) { going.current = null; setRunning(false); } });
  };

  const stale = !!practice && !practice.error && (!sameInputs(practice.inputs, values) || practice.recipe !== JSON.stringify(recipe));
  return { on, running, practice, stale, start, stop, clear };
}

export function PracticeButton({ p, disabled }: { p: PracticeApi; disabled: boolean }) {
  // One button for both, so the keyboard stays where it is when the practice starts and ends.
  return (
    <Button icon={p.running ? "stop" : "eye"} onClick={p.running ? p.stop : p.start} disabled={!p.running && disabled}
      title={p.running ? "Stop the practice" : "See what each step would do. It only reads, and changes nothing"}>
      {p.running ? "Stop" : "Practice"}
    </Button>
  );
}

const FATE: Record<PracticeFate, { word: string; icon: string }> = {
  read: { word: "Read", icon: "check" },
  failed: { word: "Stops here", icon: "warn" },
  held: { word: "Not run", icon: "minus" },
  asks: { word: "Asks first", icon: "hand" },
  waits: { word: "Waits", icon: "clock" },
  screen: { word: "Not run", icon: "minus" },
  skipped: { word: "Skipped", icon: "minus" },
  missing: { word: "Stops here", icon: "warn" },
  after: { word: "Not reached", icon: "minus" },
  stopped: { word: "Stopped", icon: "stop" },
  reading: { word: "Reading", icon: "clock" },
  todo: { word: "Next", icon: "clock" },
};
const SENDS: ReadonlySet<PracticeFate> = new Set(["held", "asks", "waits", "screen"]);
const isEmpty = (v: unknown) => typeof v !== "object" || v === null || Object.keys(v).length === 0;

function StepRow({ s, n }: { s: PracticeStep; n: number }) {
  const fate = FATE[s.fate];
  return (
    <li class="pr-step" data-fate={s.fate}>
      <div class="pr-head">
        {s.fate === "reading" ? <Spinner size={12} /> : <Icon name={fate.icon} size={12} />}
        <span class="pr-name"><span class="rc-sub">{n}.</span> <span title={s.action}>{s.name}</span></span>
        <span class="pr-fate">{s.carried ? "Carries on" : fate.word}</span>
      </div>
      {s.why && s.fate !== "reading" && <div class="rc-sub">{s.why}</div>}
      {SENDS.has(s.fate) && (
        <div class="pr-body">
          <div class="pr-cap">What it would send</div>
          {isEmpty(s.input) ? <span class="rc-sub">No details.</span> : <ReadableValue value={s.input} options={{ exact: true }} />}
        </div>
      )}
      {s.fate === "read" && <div class="pr-body"><div class="pr-cap">What it found</div><ReadableValue value={s.output} /></div>}
      {(s.fate === "read" || s.fate === "failed") && !isEmpty(s.input) && (
        <details class="rc-more"><summary>What it asked for</summary><ReadableValue value={s.input} options={{ exact: true }} /></details>
      )}
    </li>
  );
}

const list = (n: number[]) => (n.length === 1 ? `step ${n[0]}` : `steps ${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`);

/** The practice as it goes and as it ended. */
export function PracticePanel({ p }: { p: PracticeApi }) {
  const box = useRef<HTMLElement>(null);
  const started = p.practice !== null;
  useEffect(() => { if (started) box.current?.scrollIntoView?.({ block: "nearest" }); }, [started]);
  if (!p.on || !p.practice) return null;
  const { steps, result, error } = p.practice;
  if (error) return <div class="rc-err" role="alert">{error}</div>;
  const at = steps.findIndex((s) => s.fate === "reading");
  const agent = result?.agent;
  return (
    <section ref={box} class={`rc-group pr${p.stale ? " stale" : ""}`} aria-label="Practice">
      <div class="lbl pr-title">Practice</div>
      {p.stale && <div class="pr-stale" role="status">Something changed since this practice started, so it is out of date. {p.running ? "Stop it, then practice again." : "Practice again to see how it goes now."}</div>}
      {steps.length > 0 && <ol class="pr-steps">{steps.map((s, i) => <StepRow key={i} s={s} n={i + 1} />)}</ol>}
      {agent && (
        <div class="pr-step" data-fate="agent">
          <div class="pr-head"><Icon name="agent" size={12} /><span class="pr-name">Mini's agent</span><span class="pr-fate">{agent.reached ? "Not sent" : "Not reached"}</span></div>
          {agent.reached && <>
            <div class="rc-sub">{agent.later.length ? `This is what it would be asked. What ${list(agent.later)} ${agent.later.length === 1 ? "gives" : "give"} is added when the recipe runs.` : "This is what it would be asked."}</div>
            <div class="rc-prompt"><ReadableValue value={new Mixed(agent.parts)} /></div>
          </>}
        </div>
      )}
      <div class="pr-line" role="status">{result ? result.line : at >= 0 ? `Reading step ${at + 1} of ${steps.length}…` : "Checking the steps…"}</div>
    </section>
  );
}
