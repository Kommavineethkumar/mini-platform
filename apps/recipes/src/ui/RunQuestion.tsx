// A run that stopped at a question (../waitingRuns.ts), in front of the person: what the steps before it found, the question,
// and the ways to answer it with the first useful one ready, so Enter goes on. In a recipe's sheet after Run, and in a sheet
// of its own from a routine's message, its row, or Mini's sidebar (AnswerSheet).
import { Button, Icon, Radio, Sheet, Skeleton, Spinner, TextArea, reducedMotion } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Answer } from "../asking";
import { type RunOutput, type RunRecord, type StepResult, KEY, deviceTzOffset, formatWhen, stepName } from "../core";
import { WAIT_MS, isQuestion, stillWaits } from "../question";
import { maskSecrets } from "../readable";
import { keptOutput } from "../runDiff";
import { type ActionInfo, type RoutineRow, api, explain, handOff } from "./api";
import { focusFell } from "./focus";
import { RunResult } from "./parts";
import { Found } from "./Practice";

/** More choices than this and there is a field to find one by typing. */
const FEW = 8;
/** An answer to begin with that is longer than this gets more than one line. */
const LONG = 90;

const DONE: Record<StepResult["status"], { word: string; icon: string; fate: string }> = {
  ok: { word: "Done", icon: "check", fate: "read" }, error: { word: "Failed", icon: "warn", fate: "failed" },
  denied: { word: "Not allowed", icon: "warn", fate: "failed" }, skipped: { word: "Skipped", icon: "minus", fate: "skipped" },
};

/** The steps so far. The latest that found something is open, except the one whose list is the choices below. */
function SoFar({ run, from, fold }: { run: RunRecord; from?: number; /** Nothing open: another recipe asks, and what this one found says little about it. */ fold?: boolean }) {
  const says = (s: StepResult) => s.status === "ok" && !isQuestion(s) && s.output !== undefined && s.output !== null;
  const latest = run.steps.reduce((at, s, i) => (says(s) && i !== from ? i : at), -1);
  if (!run.steps.length) return null;
  return (
    <section aria-label="What the run found so far">
      <ol class="pr-steps">
        {run.steps.map((s, i) => {
          const d = DONE[s.status], kept = keptOutput(s.output);
          return (
            <li key={i} class="pr-step" data-fate={d.fate}>
              <div class="pr-head"><Icon name={d.icon} size={12} /><span class="pr-name"><span class="rc-sub">{i + 1}.</span> <span title={s.action}>{stepName(s)}</span></span><span class="pr-fate">{s.quiet ? "Not needed" : isQuestion(s) && s.status === "ok" ? "Answered" : d.word}</span></div>
              {(s.error || s.note) && <div class="rc-sub rv-text">{maskSecrets([s.error, s.note].filter(Boolean).join(". "))}</div>}
              {says(s) && <details class="rc-more" open={!fold && i === latest}><summary>What it found</summary><div class="pr-body"><Found output={kept.value} plain />{kept.cut && <div class="rc-sub">Only the start is shown.</div>}</div></details>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const FIRST = "[data-first] :is(input, textarea, button), input[data-first]";
export function RunQuestion({ run, caption, onRun, onTyped }: {
  run: RunRecord;
  /** Which run it is, when it was not started just now. */ caption?: ComponentChildren;
  /** The run as it went on: at its end, or waiting at another question. */ onRun: (run: RunOutput) => void;
  /** An answer was typed that would be lost with the sheet. */ onTyped?: (typed: boolean) => void;
}) {
  const asked = run.waiting;
  const choices = asked?.choices ?? [];
  const [text, setText] = useState(asked?.start ?? "");
  const [pick, setPick] = useState(0);
  const [find, setFind] = useState("");
  const [busy, setBusy] = useState<"answer" | "stop" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const going = useRef(false);
  const live = useRef(true);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => () => { live.current = false; }, []);
  // The question is what the person waits for, or came for: it is in sight, and its first answer takes the keys.
  const first = () => box.current?.querySelector<HTMLElement>(FIRST);
  useLayoutEffect(() => {
    const el = first();
    el?.focus({ preventScroll: true });
    if (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type === "text")) el.select();
    // As much of what was found stays above it as fits.
    box.current?.scrollIntoView?.({ block: "end", behavior: reducedMotion() ? "auto" : "smooth" });
  }, []);
  useLayoutEffect(() => { if (error && busy === null && focusFell()) first()?.focus({ preventScroll: true }); }, [error, busy]);
  const many = choices.length > FEW;
  const words = find.trim().toLowerCase();
  const found = choices.flatMap((c, i) => (!words || `${c.label} ${c.sub ?? ""}`.toLowerCase().includes(words) ? [i] : []));
  const typed = asked?.kind === "words" && text !== (asked.start ?? "");
  useEffect(() => { onTyped?.(typed); return () => onTyped?.(false); }, [typed]);
  useEffect(() => { if (many) list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [pick, find]);
  if (!asked) return null;

  const send = async (answer: Answer | "stop") => {
    if (going.current) return;
    if (answer !== "stop" && asked.kind === "words" && !answer.text?.trim()) { setError("Write an answer first."); return; }
    going.current = true;
    setBusy(answer === "stop" ? "stop" : "answer"); setError(null);
    try {
      const out = await api.answer(run, answer);
      if (out.handoff) { handOff(out); mini.ui.toast("Sent to the agent"); }
      if (live.current) onRun(out); else if (out.status === "waiting") api.tellWaiting(out);
    } catch (e) { if (live.current) setError(explain(e)); }
    finally { going.current = false; if (live.current) setBusy(null); }
  };
  const go = () => void send(asked.kind === "words" ? { text } : { choice: pick });
  /** Enter goes on. A key held down since the press before does not. */
  const enter = (e: KeyboardEvent, multi = false) => {
    if (e.key !== "Enter" || e.isComposing || e.keyCode === 229 || (multi && !e.metaKey && !e.ctrlKey)) return;
    e.preventDefault();
    if (!e.repeat) go();
  };
  const move = (e: KeyboardEvent) => {
    const to = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!to) return enter(e);
    e.preventDefault();
    const at = found.indexOf(pick);
    const next = found[Math.min(found.length - 1, Math.max(0, at + to))];
    if (next !== undefined) setPick(next);
  };
  const search = (v: string) => {
    setFind(v);
    const w = v.trim().toLowerCase();
    const hits = choices.flatMap((c, i) => (`${c.label} ${c.sub ?? ""}`.toLowerCase().includes(w) ? [i] : []));
    if (!hits.includes(pick) && hits[0] !== undefined) setPick(hits[0]);
  };
  const long = (asked.start ?? "").length > LONG || (asked.start ?? "").includes("\n");
  const held = (e: KeyboardEvent) => { if (e.key === "Enter" && e.repeat) e.preventDefault(); };
  const stop = <Button kind="ghost" disabled={busy !== null} title="The steps already done stay done. The rest don’t run." onClick={() => void send("stop")}>{busy === "stop" ? "Stopping…" : "Stop here"}</Button>;

  return (
    <div class="rq">
      {caption && <div class="rc-sub">{caption}</div>}
      <SoFar run={run} from={asked.from} fold={!!asked.inside} />
      {asked.inside && <div class="rc-sub">“{asked.inside.title}”, which this runs, asks you:</div>}
      <div ref={box} class="rq-ask">
      <fieldset class="rq-set" disabled={busy !== null} aria-describedby={error ? `${id}-e` : undefined}>
        <legend class="rq-q">{asked.question}</legend>
        {asked.kind === "words" && (long
          // biome-ignore lint/a11y/noStaticElementInteractions: hears the field in it, which is what is pressed
          ? <div data-first onKeyDown={(e) => enter(e, true)}><TextArea ariaLabel="Your answer" value={text} rows={Math.min(10, Math.max(3, text.split("\n").length + 1))} onInput={(v) => { setText(v); setError(null); }} /></div>
          : <input data-first type="text" class="inp" aria-label="Your answer" value={text} onInput={(e) => { setText(e.currentTarget.value); setError(null); }} onKeyDown={(e) => enter(e)} />)}
        {(asked.kind === "choice" || asked.kind === "list") && !many && (
          <div class="rq-list" role="radiogroup" aria-label={asked.question} onKeyDown={(e) => enter(e)}>
            {choices.map((c, i) => <div key={i} class="rq-opt" data-on={i === pick ? "" : undefined} data-first={i === pick ? "" : undefined}><Radio name={id} checked={i === pick} label={c.label} sub={c.sub} onChange={() => setPick(i)} /></div>)}
          </div>
        )}
        {many && <>
          <input data-first type="text" role="combobox" class="inp" aria-label="Find one" placeholder={`Find one of ${choices.length}`} aria-expanded="true" aria-controls={`${id}-l`} aria-autocomplete="list" aria-activedescendant={found.length ? `${id}-${pick}` : undefined} value={find} onInput={(e) => search(e.currentTarget.value)} onKeyDown={move} />
          <div ref={list} id={`${id}-l`} class="rq-list rq-many" role="listbox" aria-label={asked.question}>
            {found.map((i) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the field above moves through these with the arrow keys
              // biome-ignore lint/a11y/useFocusableInteractive: focus stays in the field, which names the chosen one
              <div key={i} id={`${id}-${i}`} class="rq-opt" role="option" aria-selected={i === pick} data-on={i === pick ? "" : undefined} onClick={() => setPick(i)} onDblClick={() => { setPick(i); void send({ choice: i }); }}>
                <span class="rq-t">{choices[i]?.label}</span>{choices[i]?.sub && <span class="rc-sub">{choices[i]?.sub}</span>}
              </div>
            ))}
            {!found.length && <div class="rc-sub rq-none">None of them has “{find.trim()}”.</div>}
          </div>
          {asked.more ? <div class="rc-sub">The first {choices.length} are here, and {asked.more.toLocaleString("en-US")} more were found.</div> : null}
        </>}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: hears the buttons in it, so an Enter still held from before presses none */}
        <div class="rq-acts" onKeyDown={held}>
          {asked.kind === "yesno" ? <>
            <span data-first><Button kind="primary" disabled={busy !== null} onClick={() => void send({ yes: true })}>Yes</Button></span>
            <Button disabled={busy !== null} onClick={() => void send({ yes: false })}>No</Button>
          </> : <Button kind="primary" disabled={busy !== null || (many && !found.length)} onClick={go}>Go on</Button>}
          {stop}
          {busy === "answer" && <span class="rc-sub rq-busy" role="status"><Spinner size={11} /> Going on…</span>}
        </div>
        {error ? <div id={`${id}-e`} class="rc-err" role="alert">{error}</div>
          : <div class="rc-sub">{long && asked.kind === "words" ? "Hold Ctrl or ⌘ and press Enter to go on. " : ""}You can close this. The run waits for your answer until {formatWhen(asked.at + WAIT_MS, deviceTzOffset(), Date.now()).replace(/^(Today|Tomorrow)\b/, (w) => w.toLowerCase())}.</div>}
      </fieldset>
      </div>
    </div>
  );
}

/** Drawn anew for each question: a recipe inside the run may ask more than one at the same step. */
export const questionKey = (run: RunRecord): string => `${run.id} ${run.waiting?.step} ${run.waiting?.inside ? run.waiting.at : ""}`;

/** When a run that waits was started, and by what: "From “Weekly invoices”, Today 09:00. Started by the agent." */
export function waitingCaption(run: RunRecord, routine?: string): string {
  const when = formatWhen(run.waiting?.at ?? run.at, deviceTzOffset(), Date.now());
  return `${routine ? `“${routine}” has been waiting since ${when.replace(/^(Today|Tomorrow)\b/, (w) => w.toLowerCase())}.` : `Waiting since ${when.replace(/^(Today|Tomorrow)\b/, (w) => w.toLowerCase())}.`}${run.via === "agent" ? " An agent started it." : ""}${run.inside ? ` “${run.inside.title}” runs it, and goes on after your answer.` : ""}`;
}

/** The latest run of a recipe that waits for an answer: one started by hand (or by an agent), else a routine's. `again` reads it afresh. */
export function useWaitingRun(recipeId: string, routines: readonly RoutineRow[], again: unknown): { run: RunRecord; routine?: string } | null {
  const [recent, setRecent] = useState<RunRecord[]>([]);
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => mini.kv.get<unknown>(KEY.recent)).then((v) => { if (live) setRecent(Array.isArray(v) ? v : []); }, () => undefined);
    return () => { live = false; };
  }, [recipeId, again]);
  const now = Date.now();
  const all = [...recent.map((run) => ({ run })), ...routines.flatMap((r) => r.history.map((run) => ({ run, routine: r.label })))];
  return all.filter(({ run }) => run?.recipeId === recipeId && stillWaits(run, now)).sort((a, b) => (b.run.waiting?.at ?? 0) - (a.run.waiting?.at ?? 0))[0] ?? null;
}

/** A run's question in a sheet of its own. `onChanged`: a run went on or ended, so what is listed has changed. */
export function AnswerSheet({ at, title, actions, share, onClose, onChanged, onHeld }: {
  at: { runId: string; routineId?: string }; /** What runs: the routine, else the recipe. */ title: (run: RunRecord | null) => string; actions: readonly ActionInfo[]; /** The button that shares what the run made. */ share?: (run: RunRecord) => ComponentChildren;
  onClose: () => void; onChanged: () => unknown; onHeld?: (held: boolean) => void;
}) {
  const [run, setRun] = useState<RunRecord | null | undefined>(undefined);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    setRun(undefined);
    api.keptRun(at).then((r) => { if (live) setRun(r); }, () => { if (live) setRun(null); });
    return () => { live = false; };
  }, [at.runId, at.routineId]);
  // Asked for once more while it is open (a second press on "Answer"): the keys go back to the question.
  const asked = useRef(at);
  useLayoutEffect(() => { if (asked.current !== at) { asked.current = at; body.current?.querySelector<HTMLElement>(FIRST)?.focus({ preventScroll: true }); } }, [at]);
  const waits = stillWaits(run, Date.now());
  const done = run !== undefined && !waits;
  useLayoutEffect(() => { if (done && focusFell()) body.current?.focus(); }, [done]);
  return (
    <Sheet title={title(run ?? null)} sub={waits && run ? waitingCaption(run) : undefined} width={460} onClose={onClose} label={`Question from ${title(run ?? null)}`}
      footer={done ? <><span style={{ flex: 1 }} /><Button kind="primary" onClick={onClose}>Close</Button></> : undefined}>
      <div ref={body} tabIndex={-1} class="rq">
        {run === undefined ? <div aria-busy="true"><Skeleton width="60%" height={12} /></div>
          : run && waits ? <RunQuestion key={questionKey(run)} run={run} onTyped={onHeld} onRun={(next) => { setRun(next); void onChanged(); }} />
          : run ? <RunResult run={run} actions={actions} onUndone={onChanged} share={share?.(run)} />
          : <div class="rc-sub" role="status">This run is not kept any more, so there is nothing to answer.</div>}
      </div>
    </Sheet>
  );
}
