// The run block of a note that runs (kinds `recipe` and `notebook`), above the note's text: what the note's text defines
// (a recipe's inputs and steps, a notebook's scripts and examples), how its last run went, Run / Stop, and for a recipe
// its schedule. The text IS the definition (@mini/sdk/runs); the engine app (Recipes, Moldable) runs it under its own
// rules and keeps its runs and schedule. This block keeps answers in memory only, and runs or schedules nothing unless the
// person presses Run or Schedule.
import { mini } from "@mini/sdk";
import { Button, Checkbox, Field, Icon, IconButton, Pill, Select, Spinner, TextArea, ago } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  RUN_ACTIONS, definitionDigest, parseNotebookNote, parseRecipeNote,
  type NoteScheduleForm, type NoteScheduleView, type NotebookRunCell, type NotebookRunView, type RecipeNoteDraft, type RecipeRunStep, type RecipeRunView, type RunKind, type RunProblem,
} from "@mini/sdk/runs";
import { newRunKey, type RunFailure, type RunsClient } from "./client";
import { runsClient } from "./host";
import { useKeepFocus } from "../keepFocus";
import { Clip, StepOutput } from "./Output";
import { ScheduleForm, ScheduleLine } from "./Schedule";
import "./runs.css";

export interface RunBlockProps {
  kind: RunKind;
  noteId: string;
  /** The note's text as it is in the editor now: what runs. */
  text: string;
  /** A note in a team space: someone else may have written the steps. */
  shared?: boolean;
  client?: RunsClient;
}

type Phase = "idle" | "running" | "stopping" | "review";
type AnyRun = RecipeRunView | NotebookRunView;

const KIND_WORDS: Record<RunKind, { label: string; sub: string; unit: string }> = {
  recipe: { label: "Recipe", sub: "A note with steps. Runs in Recipes, under your rules.", unit: "step" },
  notebook: { label: "Notebook", sub: "A note with scripts. Runs in Moldable, which can read your workspace folder.", unit: "script" },
};

/** The run's outcome in a word or two, and the pill kind that goes with it. */
export function runVerdict(run: AnyRun): { text: string; kind: "ok" | "warn" | "danger" | "agent" | "neutral" } {
  if ("cells" in run) {
    if (run.status === "stopped") return { text: "Stopped", kind: "warn" };
    return run.status === "ok" ? { text: "Finished", kind: "ok" } : { text: "Failed", kind: "danger" };
  }
  if (run.stopped) return { text: "Stopped", kind: "warn" };
  switch (run.status) {
    case "ok": return { text: "Finished", kind: "ok" };
    case "handoff": return { text: "Handed to the Agent", kind: "agent" };
    case "partial": return { text: "Finished, some steps skipped", kind: "warn" };
    case "skipped": return { text: "Skipped", kind: "neutral" };
    default: return { text: "Failed", kind: "danger" };
  }
}

/** One step's state line after a run. */
export function stepState(s: RecipeRunStep | undefined): { text: string; tone: "ok" | "warn" | "danger" | "muted" } {
  if (!s) return { text: "Not run yet", tone: "muted" };
  if (s.status === "ok") return { text: s.note ? `Finished · ${s.note}` : "Finished", tone: "ok" };
  if (s.status === "skipped") return { text: s.error === "you stopped the run" ? "Stopped before this step" : `Skipped: ${s.error ?? "not run"}`, tone: "warn" };
  if (s.status === "denied") return { text: `Not allowed: ${s.error ?? "a rule said no"}`, tone: "danger" };
  return { text: `Failed: ${s.error ?? "it stopped with an error"}`, tone: "danger" };
}

export function cellState(c: NotebookRunCell | undefined): { text: string; tone: "ok" | "warn" | "danger" | "muted" } {
  if (!c) return { text: "Not run yet", tone: "muted" };
  if (c.status === "stopped") return { text: "Stopped before this script", tone: "warn" };
  if (c.status === "skipped") return { text: "Skipped", tone: "warn" };
  if (c.status === "error") return { text: c.error ? `Failed: ${c.error}${c.line ? ` (line ${c.line})` : ""}` : "Failed", tone: "danger" };
  const pass = c.examples?.filter((e) => e.status === "pass").length ?? 0;
  if (!c.examples?.length) return { text: "Finished", tone: "ok" };
  return { text: `Finished · ${pass} of ${c.examples.length} ${c.examples.length === 1 ? "example passes" : "examples pass"}`, tone: pass === c.examples.length ? "ok" : "danger" };
}

/** What a step does, in words: the app that answers it and its action, from its id. */
function actionWords(action: string): string {
  const app = action.split(".")[0] ?? action;
  const name = action.replace(/\.v\d+$/, "").split(".").slice(1).join(" ");
  return `${app.charAt(0).toUpperCase()}${app.slice(1)} · ${name || action}`;
}

const modeName = (mode: RecipeNoteDraft["mode"]): string => (mode === "read" ? "Look only" : mode === "full" ? "Run every step" : "Make changes in Mini");

/** A problem's words, with what the engine put between backticks drawn as code (still plain text, never markup). */
const withCode = (s: string) => s.split(/(?<!`)`(?!`)/).map((part, i, all) => (i % 2 && i < all.length - 1 ? <code key={i}>{part}</code> : i % 2 ? `\`${part}` : part));

const SHOW_RUNS = 5;

/** A run's line under Recent runs: when, how it went, and whether the schedule started it. */
export function historyLine(r: AnyRun): string {
  const v = runVerdict(r);
  const what = "cells" in r ? notebookSummary(r) : r.summary && r.summary !== v.text ? r.summary : "";
  const via = !("cells" in r) && r.via === "schedule" ? " · on schedule" : "";
  return `${v.text}${via}${what ? ` · ${what}` : ""}`;
}

export function RunBlock({ kind, noteId, text, shared, client: given }: RunBlockProps) {
  const client = useMemo(() => given ?? runsClient(), [given]);
  const engine = RUN_ACTIONS[kind];
  const words = KIND_WORDS[kind];
  const recipe = useMemo(() => (kind === "recipe" ? parseRecipeNote(text) : null), [kind, text]);
  const notebook = useMemo(() => (kind === "notebook" ? parseNotebookNote(text) : null), [kind, text]);
  const problems: RunProblem[] = recipe?.problems ?? notebook?.problems ?? [];

  const [avail, setAvail] = useState<"checking" | "ready" | "absent" | "unknown">("checking");
  const [phase, setPhase] = useState<Phase>("idle");
  const [last, setLast] = useState<{ run: AnyRun; text: string } | null>(null);
  const [history, setHistory] = useState<AnyRun[]>([]);
  const [failure, setFailure] = useState<{ reason: RunFailure; message: string } | null>(null);
  const [open, setOpen] = useState(true);
  const [values, setValues] = useState<Record<string, string>>({});
  const [background, setBackground] = useState(false);
  /** A rule asks the person before the run (or the Stop) goes ahead: it waits in Requests. */
  const [waiting, setWaiting] = useState<"run" | "stop" | null>(null);
  const [schedule, setSchedule] = useState<NoteScheduleView | null>(null);
  const [scheduling, setScheduling] = useState<"idle" | "form" | "saving">("idle");
  const [scheduleFailure, setScheduleFailure] = useState<string | null>(null);
  const live = useRef(true);
  const current = useRef<{ key: string; abort: AbortController; waiting: boolean } | null>(null);
  useEffect(() => () => { live.current = false; }, []);

  // Most presses here take their own button away or turn it off (Schedule…, Change, Cancel, "Run it too", Stop), which
  // dropped the keyboard on the page. It goes on to what the press led to, once the engine has answered.
  const root = useRef<HTMLElement>(null);
  const pressed = useRef<Element | null>(null);
  const notePress = () => { const at = document.activeElement; if (at && root.current?.contains(at)) pressed.current = at; };
  useKeepFocus(root, `${phase} ${scheduling}`, (_region, _moved, lost) => { pressed.current = lost; });
  useEffect(() => {
    const was = pressed.current, at = document.activeElement;
    if (!was || phase === "stopping" || scheduling === "saving") return;
    pressed.current = null;
    if (at && at !== document.body && !at.matches(":disabled")) return;
    const first = (css: string) => root.current?.querySelector<HTMLElement>(`${css}:not(:disabled)`);
    const next = phase === "review" ? first(".run-ask")
      : was.isConnected && !was.matches(":disabled") ? (was as HTMLElement)
      : scheduling === "form" ? first(".run-sched-form select")
      : (was.closest(".run-ask, .run-actions") ? null : first(".run-sched-acts button") ?? first(".run-actions button + button")) ?? first(".run-actions button");
    next?.focus();
  });

  // Is the engine here, how did this note's last runs go, and is it scheduled (the engine keeps them; Notes asks again).
  useEffect(() => {
    let gone = false;
    void client.available(kind).then((a) => {
      if (gone) return;
      setAvail(a);
      if (a !== "absent") {
        void client.history(kind, noteId).then(({ runs, schedule: s }) => {
          if (gone) return;
          setHistory(runs);
          setSchedule(s);
          setLast((l) => l ?? (runs[0] ? { run: runs[0], text: "" } : null));
        });
      }
    });
    return () => { gone = true; };
  }, [client, kind, noteId]);

  const inputs = recipe?.recipe.inputs ?? [];
  const inputValue = (name: string) => values[name] ?? inputs.find((i) => i.name === name)?.default ?? "";
  const asking = recipe ? recipe.recipe.steps.flatMap((s, i) => (s.ask ? [i] : [])) : [];
  const busy = phase === "running" || phase === "stopping";
  const canRun = avail !== "absent" && avail !== "checking" && !problems.length && !busy;

  const run = async (confirmed?: number[]) => {
    if (!canRun && phase !== "review") return;
    if (kind === "recipe" && asking.length && !confirmed) { notePress(); setOpen(true); setPhase("review"); return; }
    const key = newRunKey();
    const abort = new AbortController();
    const mine = { key, abort, waiting: false };
    current.current = mine;
    setFailure(null);
    setWaiting(null);
    setPhase("running");
    const ranText = text;
    const input: Record<string, unknown> = kind === "recipe"
      ? { text, noteId, runKey: key, inputs: Object.fromEntries(inputs.map((i) => [i.name, inputValue(i.name)])), headless: background && !!recipe?.recipe.prompt, tzOffsetMinutes: -new Date().getTimezoneOffset(), ...(confirmed?.length ? { confirmed } : {}) }
      : { text, noteId, runKey: key };
    const out = await client.run(kind, input, abort.signal, (now) => {
      mine.waiting = now;
      if (live.current && current.current === mine) setWaiting(now ? "run" : null);
    });
    if (!live.current || current.current?.key !== key) return;
    current.current = null;
    setPhase("idle");
    setWaiting(null);
    if (!out.ok) {
      setFailure({ reason: out.reason, message: out.message });
      if (out.reason === "absent") setAvail("absent");
      return;
    }
    setLast({ run: out.run, text: ranText });
    setHistory((h) => [out.run, ...h.filter((r) => r.id !== out.run.id)].slice(0, 10));
    const handoff = "handoff" in out.run ? out.run.handoff : undefined;
    if (handoff) {
      mini.ui.openView({ app: handoff.app, view: handoff.view, slot: "pane", params: handoff.params });
      mini.ui.toast("Sent to the Agent");
    }
  };

  /**
   * Stop. A run still waiting for the person's OK has not started: ending the wait is enough (the SDK ends it at once),
   * and nothing is sent to the engine. A run that is going gets the engine's stop for its key. Stop is not exempt from the
   * person's rules: a rule that asks before the engine's actions asks before Stop too, and the block says so.
   */
  const stop = async () => {
    const c = current.current;
    if (!c || phase !== "running") return;
    notePress();
    setPhase("stopping");
    c.abort.abort();
    if (c.waiting) return;
    await client.stop(kind, c.key, (now) => { if (live.current && current.current === c) setWaiting(now ? "stop" : null); });
  };

  const saveSchedule = async (form: NoteScheduleForm) => {
    notePress();
    setScheduling("saving");
    setScheduleFailure(null);
    const inputsNow = Object.fromEntries(inputs.map((i) => [i.name, inputValue(i.name)]));
    const zone = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } })();
    const out = await client.schedule({ noteId, text, schedule: form, inputs: inputsNow, tzOffsetMinutes: -new Date().getTimezoneOffset(), ...(zone ? { timeZone: zone } : {}) });
    if (!live.current) return;
    if (!out.ok) { setScheduling("form"); setScheduleFailure(out.message); return; }
    setSchedule(out.schedule);
    setScheduling("idle");
    mini.ui.toast(!out.schedule ? "Schedule stopped" : out.schedule.enabled ? "Scheduled in Recipes" : "Saved in Recipes. Turn it on there to let it run.");
  };

  const stopSchedule = async () => {
    notePress();
    setScheduling("saving");
    setScheduleFailure(null);
    const out = await client.schedule({ noteId, stop: true });
    if (!live.current) return;
    setScheduling("idle");
    if (!out.ok) { setScheduleFailure(out.message); return; }
    setSchedule(null);
    mini.ui.toast("Schedule stopped");
  };

  // A step's or a cell's state shows only while the note still has that step where the run had it.
  const ran = last?.run;
  const changed = !!last?.text && last.text !== text;
  const recipeRun = ran && !("cells" in ran) ? ran : undefined;
  const notebookRun = ran && "cells" in ran ? ran : undefined;
  const stepOf = (i: number, action: string) => (recipeRun?.steps[i]?.action === action ? recipeRun.steps[i] : undefined);
  const cellOf = (i: number, cellKind: string) => (notebookRun?.cells.find((c) => c.index === i && c.kind === cellKind));
  const verdict = ran ? runVerdict(ran) : null;
  // One run of text, so a narrow block wraps it like a sentence; the dot stays with the word before it.
  const ranWhat = !ran ? "" : "cells" in ran ? notebookSummary(ran) : ran.summary;
  const ranWhen = ran ? [!("cells" in ran) && ran.via === "schedule" ? "on schedule" : "", ran.at ? ago(ran.at) : ""].filter(Boolean).join("\u00a0· ") : "";
  const askTitle = asking.length === 1 ? "This step asks you first" : "These steps ask you first";
  const region = `${words.label}: run`;
  const digest = useMemo(() => definitionDigest(text), [text]);
  const scheduleChanged = !!schedule && schedule.digest !== digest;
  const canSchedule = kind === "recipe" && !!recipe && avail === "ready" && !problems.length && scheduling === "idle";
  // Recent runs: the runs before the one the status line shows (that one is not listed twice), so the heading only ever
  // stands over rows.
  const earlier = history.filter((r) => r.id !== ran?.id).slice(0, SHOW_RUNS);

  return (
    <section ref={root} class={`run-block${open ? "" : " closed"}`} aria-label={region} data-mini-region="editor/run" data-mini-region-label="Run block">
      <div class="run-head">
        <Pill icon={kind === "recipe" ? "wand" : "book"}>{words.label}</Pill>
        <span class="run-sub">{words.sub}</span>
        <span class="run-actions">
          {busy
            ? <Button size="sm" icon="stop" onClick={() => void stop()} disabled={phase === "stopping"}>{phase === "stopping" ? "Stopping…" : "Stop"}</Button>
            : <Button size="sm" kind={scheduling === "form" ? undefined : "primary"} icon="play" onClick={() => void run()} disabled={!canRun || phase === "review"} title={problems.length ? "Fix the lines below first" : avail === "absent" ? `${engine.appName} is not here` : undefined}>{ran ? "Run again" : "Run"}</Button>}
          {canSchedule && !schedule && !busy && <Button size="sm" icon="clock" onClick={() => { setOpen(true); setScheduling("form"); }}>Schedule…</Button>}
          <IconButton icon={open ? "up" : "down"} label={open ? `Hide the ${words.unit}s` : `Show the ${words.unit}s`} expanded={open} onClick={() => setOpen(!open)} />
        </span>
      </div>

      <div class="run-status" role="status">
        {busy ? <><Spinner /> {phase === "stopping" ? (waiting === "stop" ? "Stop waits for your OK in Requests: your rules ask before it too." : `Stopping after the ${words.unit} that is running…`) : waiting === "run" ? "Waiting for your OK in Requests…" : `Running in ${engine.appName}…`}</>
          : phase === "review" ? <span>{asking.length === 1 ? "One step asks you before it runs." : `${asking.length} steps ask you before they run.`}</span>
          : verdict && ran ? <><Pill kind={verdict.kind} dot>{verdict.text}</Pill> <span class="run-summary">{ranWhat}{ranWhen && <span class="run-when">{ranWhat ? `\u00a0· ${ranWhen}` : ranWhen}</span>}</span></>
          : avail === "checking" ? null
          : avail === "absent" ? null
          : <span class="muted">Not run yet</span>}
      </div>

      {open && <div class="run-body">
        {/* First in the block, under the Run button that was pressed: below the steps it was out of sight. */}
        {phase === "review" && (
          <fieldset class="run-ask" tabIndex={-1}>
            <legend class="sr-only">{askTitle}</legend>
            <div class="run-card-title" aria-hidden="true">{askTitle}</div>
            <ul>{asking.map((i) => <li key={i}>Step {i + 1}: {recipe?.recipe.steps[i]?.label ?? recipe?.recipe.steps[i]?.action}</li>)}</ul>
            <div class="run-ask-actions">
              <Button size="sm" kind="primary" onClick={() => void run(asking)}>{asking.length === 1 ? "Run it too" : "Run them too"}</Button>
              <Button size="sm" onClick={() => void run([])}>{asking.length === 1 ? "Run without it" : "Run without them"}</Button>
              <Button size="sm" kind="ghost" onClick={() => setPhase("idle")}>Cancel</Button>
            </div>
          </fieldset>
        )}
        {avail === "unknown" && phase === "idle" && !last?.text && !failure && (
          <div class="run-note warn" role="status">
            <Icon name="warn" size={12} />
            <span>Could not check whether {engine.appName} is available.</span>
          </div>
        )}
        {avail === "absent" && (
          <div class="run-note warn">
            <Icon name="warn" size={12} />
            <span>{engine.appName} is not installed or is switched off here, so this note cannot run. Its text stays as it is.</span>
            <Button size="sm" onClick={() => mini.ui.openView({ app: "core", view: "library", params: { q: engine.appName } })}>Find {engine.appName}</Button>
          </div>
        )}
        {failure && <div class="run-note danger" role="alert"><Icon name="warn" size={12} /><span>{failure.message}</span></div>}
        {shared && <div class="run-note"><Icon name="users" size={12} /><span>Someone in this space may have written these {words.unit}s. Read them before you run them: they run as you.</span></div>}
        {schedule && scheduling !== "form" && <ScheduleLine schedule={schedule} changed={scheduleChanged} busy={scheduling === "saving"} onChange={() => { setScheduleFailure(null); setScheduling("form"); }} onStop={() => void stopSchedule()}
          onOpen={() => mini.ui.openView({ app: engine.app, view: "main", slot: "pane", params: { tab: "routines", routineId: schedule.routineId } })} />}
        {scheduleFailure && <div class="run-note danger" role="alert"><Icon name="warn" size={12} /><span>{scheduleFailure}</span></div>}
        {recipe && (scheduling === "form" || (scheduling === "saving" && !schedule)) && (
          problems.length
            ? <div class="run-note warn"><Icon name="warn" size={12} /><span>Fix the lines below before you schedule this note.</span></div>
            : <ScheduleForm recipe={recipe.recipe} inputs={Object.fromEntries(inputs.map((i) => [i.name, inputValue(i.name)]))} current={schedule} shared={shared} busy={scheduling === "saving"}
                onSave={(f) => void saveSchedule(f)} onCancel={() => { setScheduling("idle"); setScheduleFailure(null); }} />
        )}
        {problems.length > 0 && (
          <div class="run-note warn">
            <Icon name="warn" size={12} />
            <div>
              <div>{problems.length === 1 ? "One line needs a fix before this can run:" : `${problems.length} lines need a fix before this can run:`}</div>
              <ul class="run-problems">{problems.slice(0, 6).map((p, i) => <li key={i}>{p.line ? `Line ${p.line}: ` : ""}{withCode(p.line ? p.message : p.message.charAt(0).toUpperCase() + p.message.slice(1))}</li>)}</ul>
            </div>
          </div>
        )}
        {changed && !busy && <div class="run-note"><Icon name="edit" size={12} /><span>The note changed since this run. Run again to see the new {words.unit}s run.</span></div>}

        {recipe && <RecipeParts recipe={recipe.recipe} inputValue={inputValue} setValue={(n, v) => setValues((x) => ({ ...x, [n]: v }))} stepOf={stepOf} busy={busy} />}
        {recipe?.recipe.prompt && (
          <Checkbox checked={background} onChange={setBackground} disabled={busy} label="Run the Agent part in the background" sub="Without opening the Agent; its answer shows here when it is done." />
        )}
        {recipeRun?.text && <section class="run-answer" aria-label="The Agent's answer"><div class="cap" aria-hidden="true">The Agent's answer</div><Clip text={recipeRun.text} label="the Agent's answer" /></section>}
        {notebook && <NotebookParts cells={notebook.cells} cellOf={cellOf} busy={busy} />}

        {earlier.length > 0 && (
          <section class="run-history" aria-label="Recent runs">
            <div class="cap" aria-hidden="true">Recent runs</div>
            <ul>
              {earlier.map((r) => <li key={r.id}><span class={`run-dot ${runVerdict(r).kind}`} aria-hidden="true" /><span class="run-h-when">{r.at ? ago(r.at) : "Earlier"}</span><span class="run-h-what">{historyLine(r)}</span></li>)}
            </ul>
          </section>
        )}
        <p class="run-foot">{kind === "recipe"
          ? "Every step runs under your rules and the recipe's mode. Anything that sends data out or deletes waits for your OK."
          : "Scripts run in Moldable's sandbox: they can read your workspace folder and its git history, and change nothing."}</p>
      </div>}
    </section>
  );
}

function notebookSummary(r: NotebookRunView): string {
  const scripts = r.cells.length;
  const failed = r.cells.filter((c) => c.status === "error").length;
  const parts = [`${scripts} ${scripts === 1 ? "script" : "scripts"}${failed ? `, ${failed} failed` : ""}`];
  if (r.pass + r.fail) parts.push(`${r.pass} of ${r.pass + r.fail} ${r.pass + r.fail === 1 ? "example passes" : "examples pass"}`);
  return parts.join(" · ");
}

function RecipeParts({ recipe, inputValue, setValue, stepOf, busy }: {
  recipe: RecipeNoteDraft; inputValue: (n: string) => string; setValue: (n: string, v: string) => void;
  stepOf: (i: number, action: string) => RecipeRunStep | undefined; busy: boolean;
}) {
  return (
    <>
      {recipe.inputs.length > 0 && (
        <fieldset class="run-inputs" aria-label="Inputs">
          {recipe.inputs.map((i) => {
            const label = `${i.label}${i.required ? "" : " (optional)"}`;
            return i.type === "choice"
              ? <Select key={i.name} label={label} value={inputValue(i.name)} disabled={busy} options={[...(i.required ? [] : [{ value: "", label: "—" }]), ...(i.options ?? []).map((o) => ({ value: o, label: o }))]} onChange={(v) => setValue(i.name, v)} />
              : i.multiline ? <TextArea key={i.name} label={label} value={inputValue(i.name)} disabled={busy} rows={4} onInput={(v) => setValue(i.name, v)} />
              : <Field key={i.name} label={label} value={inputValue(i.name)} disabled={busy} type={i.type === "url" ? "url" : "text"} mono={i.type === "path"} placeholder={i.type === "url" ? "https://…" : ""} onInput={(v) => setValue(i.name, v)} />;
          })}
        </fieldset>
      )}
      {recipe.steps.length > 0 && (
        <ol class="run-steps" aria-label="Steps">
          {recipe.steps.map((s, i) => {
            // The engine answers once, at the end: which step is going is not known here, so no step claims to be running
            const st = busy ? { text: "In this run", tone: "muted" as const } : stepState(stepOf(i, s.action));
            const got = busy ? undefined : stepOf(i, s.action);
            return (
              <li key={`${i}-${s.action}`} class={`run-step tone-${st.tone}`}>
                <span class="run-num" aria-hidden="true">{i + 1}</span>
                <div class="run-step-body">
                  <div class="run-step-top"><strong>{s.label ?? s.action}</strong><span class="run-kind">{actionWords(s.action)}{s.ask ? " · asks first" : ""}</span></div>
                  <span class={`run-state tone-${st.tone}`}>{st.text}</span>
                  {got?.view ? <StepOutput view={got.view} label={`step ${i + 1}`} /> : got?.output ? <Clip text={got.output} label={`step ${i + 1}`} /> : null}
                </div>
              </li>
            );
          })}
          {recipe.prompt && (
            <li class="run-step tone-muted">
              <span class="run-num" aria-hidden="true">{recipe.steps.length + 1}</span>
              <div class="run-step-body">
                <div class="run-step-top"><strong>Ask the Agent</strong><span class="run-kind">Agent · {modeName(recipe.mode)}</span></div>
                <span class="run-state">{recipe.prompt.split("\n")[0]}</span>
              </div>
            </li>
          )}
        </ol>
      )}
      {!recipe.steps.length && recipe.prompt && (
        <ol class="run-steps" aria-label="Steps">
          <li class="run-step tone-muted"><span class="run-num" aria-hidden="true">1</span><div class="run-step-body"><div class="run-step-top"><strong>Ask the Agent</strong><span class="run-kind">Agent · {modeName(recipe.mode)}</span></div><span class="run-state">{recipe.prompt.split("\n")[0]}</span></div></li>
        </ol>
      )}
    </>
  );
}

function NotebookParts({ cells, cellOf, busy }: { cells: { kind: "script" | "example"; source: string }[]; cellOf: (i: number, kind: string) => NotebookRunCell | undefined; busy: boolean }) {
  if (!cells.length) return null;
  return (
    <ol class="run-steps" aria-label="Scripts">
      {cells.map((c, i) => {
        const got = busy ? undefined : cellOf(i, c.kind);
        const st = busy ? { text: "In this run", tone: "muted" as const } : cellState(got);
        const lines = c.source.split("\n");
        return (
          <li key={`${i}-${c.kind}`} class={`run-step tone-${st.tone}`}>
            <span class="run-num" aria-hidden="true">{i + 1}</span>
            <div class="run-step-body">
              <div class="run-step-top"><strong>{c.kind === "example" ? "Example" : "Script"}</strong><span class="run-kind">{lines.length} {lines.length === 1 ? "line" : "lines"}</span></div>
              <pre class="run-code">{lines.slice(0, 6).map((l) => (l.length > 160 ? `${l.slice(0, 159)}…` : l)).join("\n")}{lines.length > 6 ? "\n…" : ""}</pre>
              <span class={`run-state tone-${st.tone}`}>{st.text}</span>
              {got?.status === "ok" && c.kind === "script" && got.value !== undefined && got.type !== "undefined" && <Clip mono cls="run-value" text={`${got.type ? `${got.type}: ` : ""}${got.value}`} label={`the value of script ${i + 1}`} />}
              {got?.printed && <Clip mono text={got.printed.join("\n")} label={`what script ${i + 1} printed`} />}
              {got?.examples && (
                <ul class="run-examples">
                  {got.examples.map((e) => <li key={e.name} class={e.status === "pass" ? "tone-ok" : "tone-danger"}><Icon name={e.status === "pass" ? "check" : "x"} size={11} /> <span>{e.name}{e.error ? `: ${e.error}` : ""}</span></li>)}
                </ul>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
