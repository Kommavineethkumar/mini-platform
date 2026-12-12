// The run block of a note that runs (kinds `recipe` and `notebook`), above the note's text: what the note's text defines
// (a recipe's inputs and steps, a notebook's scripts and examples), how its last run went, and Run / Stop. The text IS the
// definition (@mini/sdk/runs); the engine app (Recipes, Moldable) runs it under its own rules and keeps its runs. This
// block keeps answers in memory only, and runs nothing unless the person presses Run.
import { mini } from "@mini/sdk";
import { Button, Checkbox, Field, Icon, IconButton, Pill, Select, Spinner, ago } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  RUN_ACTIONS, parseNotebookNote, parseRecipeNote,
  type NotebookRunCell, type NotebookRunView, type RecipeNoteDraft, type RecipeRunStep, type RecipeRunView, type RunKind, type RunProblem,
} from "@mini/sdk/runs";
import { newRunKey, type RunFailure, type RunsClient } from "./client";
import { runsClient } from "./host";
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

const SHOW_RUNS = 5;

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
  const live = useRef(true);
  const current = useRef<{ key: string; abort: AbortController } | null>(null);
  useEffect(() => () => { live.current = false; }, []);

  // Is the engine here, and how did this note's last runs go (the engine keeps them; Notes asks again each time).
  useEffect(() => {
    let gone = false;
    void client.available(kind).then((a) => {
      if (gone) return;
      setAvail(a);
      if (a !== "absent") void client.history(kind, noteId).then((runs) => { if (!gone) { setHistory(runs); setLast((l) => l ?? (runs[0] ? { run: runs[0], text: "" } : null)); } });
    });
    return () => { gone = true; };
  }, [client, kind, noteId]);

  const inputs = recipe?.recipe.inputs ?? [];
  const valueOf = (name: string) => values[name] ?? inputs.find((i) => i.name === name)?.default ?? "";
  const asking = recipe ? recipe.recipe.steps.flatMap((s, i) => (s.ask ? [i] : [])) : [];
  const busy = phase === "running" || phase === "stopping";
  const canRun = avail !== "absent" && avail !== "checking" && !problems.length && !busy;

  const run = async (confirmed?: number[]) => {
    if (!canRun && phase !== "review") return;
    if (kind === "recipe" && asking.length && !confirmed) { setPhase("review"); return; }
    const key = newRunKey();
    const abort = new AbortController();
    current.current = { key, abort };
    setFailure(null);
    setPhase("running");
    const ranText = text;
    const input: Record<string, unknown> = kind === "recipe"
      ? { text, noteId, runKey: key, inputs: Object.fromEntries(inputs.map((i) => [i.name, valueOf(i.name)])), headless: background && !!recipe?.recipe.prompt, tzOffsetMinutes: -new Date().getTimezoneOffset(), ...(confirmed?.length ? { confirmed } : {}) }
      : { text, noteId, runKey: key };
    const out = await client.run(kind, input, abort.signal);
    if (!live.current || current.current?.key !== key) return;
    current.current = null;
    setPhase("idle");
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

  const stop = async () => {
    const c = current.current;
    if (!c || phase !== "running") return;
    setPhase("stopping");
    c.abort.abort(); // a run still waiting for a decision stops waiting
    await client.stop(kind, c.key);
  };

  // A step's or a cell's state shows only while the note still has that step where the run had it.
  const ran = last?.run;
  const changed = !!last?.text && last.text !== text;
  const recipeRun = ran && !("cells" in ran) ? ran : undefined;
  const notebookRun = ran && "cells" in ran ? ran : undefined;
  const stepOf = (i: number, action: string) => (recipeRun?.steps[i]?.action === action ? recipeRun.steps[i] : undefined);
  const cellOf = (i: number, cellKind: string) => (notebookRun?.cells.find((c) => c.index === i && c.kind === cellKind));
  const verdict = ran ? runVerdict(ran) : null;
  const region = `${words.label}: run`;

  return (
    <section class={`run-block${open ? "" : " closed"}`} aria-label={region} data-mini-region="editor/run" data-mini-region-label="Run block">
      <div class="run-head">
        <Pill kind="agent" icon={kind === "recipe" ? "list" : "book"}>{words.label}</Pill>
        <span class="run-sub">{words.sub}</span>
        <span class="run-actions">
          {busy
            ? <Button size="sm" icon="stop" onClick={() => void stop()} disabled={phase === "stopping"}>{phase === "stopping" ? "Stopping…" : "Stop"}</Button>
            : <Button size="sm" kind="primary" icon="play" onClick={() => void run()} disabled={!canRun || phase === "review"} title={problems.length ? "Fix the lines below first" : avail === "absent" ? `${engine.appName} is not here` : undefined}>{ran ? "Run again" : "Run"}</Button>}
          <IconButton icon={open ? "up" : "down"} label={open ? `Hide the ${words.unit}s` : `Show the ${words.unit}s`} expanded={open} onClick={() => setOpen(!open)} />
        </span>
      </div>

      <div class="run-status" role="status">
        {busy ? <><Spinner /> {phase === "stopping" ? `Stopping after the ${words.unit} that is running…` : `Running in ${engine.appName}…`}</>
          : verdict && ran ? <><Pill kind={verdict.kind} dot>{verdict.text}</Pill> <span class="run-summary">{"cells" in ran ? notebookSummary(ran) : ran.summary}</span>{ran.at ? <span class="run-when"> · {ago(ran.at)}</span> : null}</>
          : avail === "checking" ? null
          : avail === "absent" ? null
          : <span class="muted">Not run yet</span>}
      </div>

      {open && <div class="run-body">
        {avail === "absent" && (
          <div class="run-note warn">
            <Icon name="warn" size={12} />
            <span>{engine.appName} is not installed or is switched off here, so this note cannot run. Its text stays as it is.</span>
            <Button size="sm" onClick={() => mini.ui.openView({ app: "core", view: "library", params: { q: engine.appName } })}>Find {engine.appName}</Button>
          </div>
        )}
        {failure && <div class="run-note danger" role="alert"><Icon name="warn" size={12} /><span>{failure.message}</span></div>}
        {shared && <div class="run-note"><Icon name="users" size={12} /><span>Someone in this space may have written these {words.unit}s. Read them before you run them: they run as you.</span></div>}
        {problems.length > 0 && (
          <div class="run-note warn">
            <Icon name="warn" size={12} />
            <div>
              <div>{problems.length === 1 ? "One line needs a fix before this can run:" : `${problems.length} lines need a fix before this can run:`}</div>
              <ul class="run-problems">{problems.slice(0, 6).map((p, i) => <li key={i}>{p.line ? `Line ${p.line}: ` : ""}{p.message}</li>)}</ul>
            </div>
          </div>
        )}
        {changed && !busy && <div class="run-note"><Icon name="edit" size={12} /><span>The note changed since this run. Run again to see the new {words.unit}s run.</span></div>}

        {recipe && <RecipeParts recipe={recipe.recipe} valueOf={valueOf} setValue={(n, v) => setValues((x) => ({ ...x, [n]: v }))} stepOf={stepOf} busy={busy} />}
        {recipe?.recipe.prompt && (
          <Checkbox checked={background} onChange={setBackground} disabled={busy} label="Run the Agent part in the background" sub="Without opening the Agent; its answer shows here when it is done." />
        )}
        {recipeRun?.text && <div class="run-answer" aria-label="The Agent's answer">{recipeRun.text}</div>}
        {notebook && <NotebookParts cells={notebook.cells} cellOf={cellOf} busy={busy} />}

        {phase === "review" && (
          <fieldset class="run-ask">
            <legend>{asking.length === 1 ? "This step asks you first" : "These steps ask you first"}</legend>
            <ul>{asking.map((i) => <li key={i}>Step {i + 1}: {recipe?.recipe.steps[i]?.label ?? recipe?.recipe.steps[i]?.action}</li>)}</ul>
            <div class="run-ask-actions">
              <Button size="sm" kind="primary" onClick={() => void run(asking)}>{asking.length === 1 ? "Run it too" : "Run them too"}</Button>
              <Button size="sm" onClick={() => void run([])}>{asking.length === 1 ? "Run without it" : "Run without them"}</Button>
              <Button size="sm" kind="ghost" onClick={() => setPhase("idle")}>Cancel</Button>
            </div>
          </fieldset>
        )}

        {history.length > 0 && (
          <div class="run-history">
            <div class="cap">Recent runs</div>
            <ul>
              {history.slice(0, SHOW_RUNS).map((r) => {
                const v = runVerdict(r);
                return <li key={r.id}><span class={`run-dot ${v.kind}`} aria-hidden="true" /><span class="run-h-when">{r.at ? ago(r.at) : "Earlier"}</span><span class="run-h-what">{v.text}{"cells" in r ? ` · ${notebookSummary(r)}` : r.summary && r.summary !== v.text ? ` · ${r.summary}` : ""}</span></li>;
              })}
            </ul>
          </div>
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

function RecipeParts({ recipe, valueOf, setValue, stepOf, busy }: {
  recipe: RecipeNoteDraft; valueOf: (n: string) => string; setValue: (n: string, v: string) => void;
  stepOf: (i: number, action: string) => RecipeRunStep | undefined; busy: boolean;
}) {
  return (
    <>
      {recipe.inputs.length > 0 && (
        <div class="run-inputs" role="group" aria-label="Inputs">
          {recipe.inputs.map((i) => {
            const label = `${i.label}${i.required ? "" : " (optional)"}`;
            return i.type === "choice"
              ? <Select key={i.name} label={label} value={valueOf(i.name)} disabled={busy} options={[...(i.required ? [] : [{ value: "", label: "—" }]), ...(i.options ?? []).map((o) => ({ value: o, label: o }))]} onChange={(v) => setValue(i.name, v)} />
              : <Field key={i.name} label={label} value={valueOf(i.name)} disabled={busy} type={i.type === "url" ? "url" : "text"} mono={i.type === "path"} placeholder={i.type === "url" ? "https://…" : ""} onInput={(v) => setValue(i.name, v)} />;
          })}
        </div>
      )}
      {recipe.steps.length > 0 && (
        <ol class="run-steps" aria-label="Steps">
          {recipe.steps.map((s, i) => {
            const st = busy ? { text: "Running…", tone: "muted" as const } : stepState(stepOf(i, s.action));
            const out = busy ? undefined : stepOf(i, s.action)?.output;
            return (
              <li key={`${i}-${s.action}`} class={`run-step tone-${st.tone}`}>
                <span class="run-num" aria-hidden="true">{i + 1}</span>
                <div class="run-step-body">
                  <div class="run-step-top"><strong>{s.label ?? s.action}</strong><span class="run-kind">{actionWords(s.action)}{s.ask ? " · asks first" : ""}</span></div>
                  <span class={`run-state tone-${st.tone}`}>{st.text}</span>
                  {out && <pre class="run-out" tabIndex={0} aria-label={`What step ${i + 1} gave`}>{out}</pre>}
                </div>
              </li>
            );
          })}
          {recipe.prompt && (
            <li class="run-step tone-muted">
              <span class="run-num" aria-hidden="true">{recipe.steps.length + 1}</span>
              <div class="run-step-body">
                <div class="run-step-top"><strong>Ask the Agent</strong><span class="run-kind">Agent · {recipe.mode === "read" ? "Read" : recipe.mode === "full" ? "Full" : "Ask"} mode</span></div>
                <span class="run-state">{recipe.prompt.split("\n")[0]}</span>
              </div>
            </li>
          )}
        </ol>
      )}
      {!recipe.steps.length && recipe.prompt && (
        <ol class="run-steps" aria-label="Steps">
          <li class="run-step tone-muted"><span class="run-num" aria-hidden="true">1</span><div class="run-step-body"><div class="run-step-top"><strong>Ask the Agent</strong><span class="run-kind">Agent · {recipe.mode} mode</span></div><span class="run-state">{recipe.prompt.split("\n")[0]}</span></div></li>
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
        const st = busy ? { text: "Running…", tone: "muted" as const } : cellState(got);
        const lines = c.source.split("\n");
        return (
          <li key={`${i}-${c.kind}`} class={`run-step tone-${st.tone}`}>
            <span class="run-num" aria-hidden="true">{i + 1}</span>
            <div class="run-step-body">
              <div class="run-step-top"><strong>{c.kind === "example" ? "Example" : "Script"}</strong><span class="run-kind">{lines.length} {lines.length === 1 ? "line" : "lines"}</span></div>
              <pre class="run-code" tabIndex={0} aria-label={`${c.kind === "example" ? "Example" : "Script"} ${i + 1}`}>{lines.slice(0, 6).join("\n")}{lines.length > 6 ? "\n…" : ""}</pre>
              <span class={`run-state tone-${st.tone}`}>{st.text}</span>
              {got?.status === "ok" && c.kind === "script" && got.value !== undefined && got.type !== "undefined" && <pre class="run-out" tabIndex={0} aria-label={`Result of ${i + 1}`}>{got.type ? `${got.type}: ` : ""}{got.value}</pre>}
              {got?.printed && <pre class="run-out" tabIndex={0} aria-label={`Printed by ${i + 1}`}>{got.printed.join("\n")}</pre>}
              {got?.examples && (
                <ul class="run-examples">
                  {got.examples.map((e) => <li key={e.name} class={e.status === "pass" ? "tone-ok" : "tone-danger"}><Icon name={e.status === "pass" ? "check" : "x"} size={11} /> {e.name}{e.error ? `: ${e.error}` : ""}</li>)}
                </ul>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
