// "Use a recipe" (A6 card → M4 set-up): what it does, which apps it needs, its inputs, then Run or make it a routine.
import { Button, Checkbox, Field, Icon, Select, Sheet } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Recipe, type RunOutput, AGENT_APP, MODE_INFO, appInfo, askSteps, composePrompt, dateVars, deviceTzOffset, render, resolveInputs, runFailed } from "../core";
import { isTeamWorkspace } from "@mini/types/workspace";
import { planSteps } from "../barPreview";
import { type ActionInfo, NOTES_APP, type RoutineRow, api, explain, handOff, openLibrary } from "./api";
import { AppTiles, type CatalogueStatus, RunResult, StepsPreview, copyText, stepsText } from "./parts";
import { BoardUpdateDraft } from "./BoardUpdateDraft";
import { EarlierRuns } from "./EarlierRuns";
import { useHeld } from "./drafts";
import { useLastAnswers, workspaceNow } from "./LastAnswers";
import { RunListEntry, RunListFooter, RunListPanel, useRunList } from "./RunList";
import { focusFell } from "./focus";
import { useRecipeFileMore } from "./RecipeFile";
import { PracticeButton, PracticePanel, usePractice } from "./Practice";
import { useSharing } from "./Team";
import type { Team } from "./useTeam";

export function initialValues(recipe: Recipe, given?: Record<string, string>): Record<string, string> {
  return Object.fromEntries(recipe.inputs.map((i) => [i.name, given?.[i.name] ?? i.default ?? ""]));
}

export function InputsForm({ recipe, values, onChange, onComposition }: {
  recipe: Recipe; values: Record<string, string>; onChange: (v: Record<string, string>) => void;
  onComposition?: (name: string, composing: boolean) => void;
}) {
  const draft = useRef(values);
  draft.current = values;
  if (!recipe.inputs.length) return <div class="rc-sub">This recipe needs no inputs.</div>;
  return (
    <>
      {recipe.inputs.map((i) => {
        const set = (v: string) => { draft.current = { ...draft.current, [i.name]: v }; onChange(draft.current); };
        const label = `${i.label}${i.required ? "" : " (optional)"}`;
        if (i.type === "choice") return <Select key={i.name} label={label} value={values[i.name] ?? ""} options={[...(i.required ? [] : [{ value: "", label: "—" }]), ...(i.options ?? []).map((o) => ({ value: o, label: o }))]} onChange={set} />;
        return (
          <Field key={i.name} label={label} value={values[i.name] ?? ""} onInput={set}
            onCompositionStart={onComposition && (() => onComposition(i.name, true))}
            onCompositionEnd={onComposition && (value => { set(value); onComposition(i.name, false); })}
            placeholder={i.placeholder ?? (i.type === "url" ? "https://…" : "")}
            type={i.type === "url" ? "url" : "text"} mono={i.type === "path"} icon={i.type === "url" ? "link" : i.type === "path" ? "file" : undefined}
            hint={i.type === "path" ? "A path inside the workspace; ${workspace} is its folder." : undefined} />
        );
      })}
    </>
  );
}

function projectKey() {
  if (!mini.isReady) return null;
  const { account, org, workspace, project } = mini.context;
  return isTeamWorkspace({ account, workspace }) && org && project
    ? JSON.stringify([account, org, workspace, project]) : null;
}

function reportText(run: RunOutput, recipeId: string) {
  if (typeof run.id !== "string" || !run.id || run.recipeId !== recipeId || run.via !== "manual" ||
      run.stopped || run.handoff || !Number.isFinite(run.at)) return null;
  const outcome = run.status === "ok" ? "Completed"
    : run.status === "partial" ? "Partially completed" : run.status === "error" ? "Failed" : null;
  const started = new Date(run.at);
  return outcome && Number.isFinite(started.getTime())
    ? `Manual Recipe check: ${outcome} · Started: ${started.toISOString()}` : null;
}

type BoardUpdate = { scope: string; attempt: number; recipe: Recipe; text: string };

const NO_ROUTINES: RoutineRow[] = [];
const NO_ACTIONS: ActionInfo[] = [];

export function Detail({ recipe, presetInputs, routines = NO_ROUTINES, actions = NO_ACTIONS, onRunsChanged, installed, catalogue = "pending", team, onShared, onClose, onEdit, onRoutine, onHeld }: { recipe: Recipe; presetInputs?: Record<string, string>; /** The routines that run this recipe, for what their runs gave. */ routines?: RoutineRow[]; /** The host's list, for what a run changed. */ actions?: ActionInfo[]; /** A kept run was undone. */ onRunsChanged?: () => unknown; installed: Set<string>; catalogue?: CatalogueStatus; /** The team's shared recipes, in a team's workspace. */ team?: Team | null; /** Look at the shared recipe that this one is, or came from. */ onShared?: (key: string) => void; onHeld?: (held: boolean) => void; onClose: () => void; onEdit: () => void; onRoutine: (values: Record<string, string>) => void }) {
  const [values, setValues] = useState(() => initialValues(recipe, presetInputs));
  const draft = useRef(values);
  const editValues = (next: Record<string, string>) => { draft.current = next; setValues(next); };
  // The inputs as they were given, to tell what the person typed.
  const given = useRef(values);
  useEffect(() => {
    if (presetInputs) given.current = initialValues(recipe, { ...given.current, ...presetInputs });
    if (presetInputs) editValues(initialValues(recipe, { ...draft.current, ...presetInputs }));
  }, [presetInputs]);
  const [busy, setBusy] = useState<"checking" | "running" | null>(null);
  const running = useRef(false);
  const practiceNow = useRef(false);
  const composing = useRef(new Set<string>());
  const [inputComposing, setInputComposing] = useState(false);
  const visible = useRef(false);
  const contextVersion = useRef(0);
  /** The same count, drawn: another workspace's earlier runs and last answers are read afresh. */
  const [place, setPlace] = useState(0);
  const currentRecipe = useRef(recipe);
  currentRecipe.current = recipe;
  const [boardUpdate, paintBoardUpdate] = useState<BoardUpdate | null>(null);
  const boardAttempt = useRef(0);
  const retireBoardUpdate = () => { boardAttempt.current++; paintBoardUpdate(null); };
  const currentUpdate = (candidate: BoardUpdate) => visible.current && mini.visible &&
    candidate.attempt === boardAttempt.current && candidate.recipe === currentRecipe.current && candidate.scope === projectKey();
  useLayoutEffect(() => {
    visible.current = true;
    const off = mini.on("context", () => { setPlace(++contextVersion.current); retireBoardUpdate(); });
    const offVisibility = mini.onActive((shown) => { if (!shown) retireBoardUpdate(); });
    return () => { visible.current = false; off(); offVisibility(); };
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RunOutput | null>(null);
  const last = useLastAnswers(recipe, values, editValues, busy !== null || inputComposing, place);
  // "Run for a list": the same recipe once for each pasted value, in place of the single run while it is open.
  const list = useRunList(recipe, () => draft.current, () => !visible.current || composing.current.size > 0 || running.current || activeReview.current !== null || practiceNow.current);
  // A run going on is lost with this panel as typed inputs are, and an answer being read should not be swapped for something else.
  useHeld(busy !== null || list.held || !!result?.text || recipe.inputs.some((i) => (values[i.name] ?? "") !== (given.current[i.name] ?? "")), onHeld);
  const [background, setBackground] = useState(false);
  const backgroundChoice = useRef(false);
  const missing = recipe.apps.filter((a) => installed.size > 0 && !installed.has(a));
  const agentMissing = !!recipe.prompt.trim() && installed.size > 0 && !installed.has(AGENT_APP);
  // Preserve the existing Get and run controls; the action list cannot establish installation status.
  const getApps = [...missing, ...(agentMissing && !missing.includes(AGENT_APP) ? [AGENT_APP] : [])];
  // The agent's prompt and the background choice stay folded until the person opens them; a background run keeps them open.
  const [moreOpen, setMoreOpen] = useState(false);

  const preview = useMemo(() => {
    if (!recipe.prompt.trim()) return "";
    const vars = { ...values, inputs: values, ...dateVars(Date.now(), deviceTzOffset()), steps: recipe.steps.map(() => ({ output: "…" })) };
    return composePrompt(recipe, render(recipe.prompt, vars));
  }, [recipe, values]);

  // Steps that ask first (recorded from a press you confirmed): Run asks about them here, every time, before anything runs.
  const asking = askSteps(recipe);
  const [review, setReview] = useState<symbol | null>(null);
  const activeReview = useRef<{ token: symbol; recipe: Recipe; inputs: Record<string, string>; background: boolean; context: number } | null>(null);
  const closeReview = () => { activeReview.current = null; setReview(null); };
  // Labs, "Practice run": go through the steps without changing anything. A run and a practice never overlap.
  const practice = usePractice(recipe, values, () => draft.current, () => !visible.current || composing.current.size > 0 || running.current || activeReview.current !== null);
  practiceNow.current = practice.running;
  const sharing = useSharing(recipe, team, (key) => onShared?.(key));
  const file = useRecipeFileMore(recipe, sharing.rows); // a More menu beside Edit: sharing with a team, and in Labs, "Share a recipe as a file"
  const makeRoutine = () => {
    if (!visible.current || composing.current.size || running.current || activeReview.current) return;
    visible.current = false;
    onRoutine(draft.current);
  };
  const run = async (confirmed?: number[], token?: symbol) => {
    const pending = activeReview.current;
    if (!visible.current || currentRecipe.current !== recipe || composing.current.size > 0 || running.current || practice.running || (confirmed ? !pending || token !== pending.token : pending !== null)) return;
    setError(null); setResult(null); retireBoardUpdate();
    const attempt = boardAttempt.current;
    const reviewed = draft.current;
    const background = backgroundChoice.current;
    const context = contextVersion.current;
    const workspace = workspaceNow();
    const scope = !background && mini.visible ? projectKey() : null;
    if (pending && (pending.recipe !== recipe || pending.inputs !== reviewed || pending.background !== background || pending.context !== context)) {
      closeReview();
      setError("The recipe or its run settings changed. Review the run again.");
      return;
    }
    try { resolveInputs(recipe, reviewed); } catch (e) { setError((e as Error).message); return; }
    if (asking.length && !confirmed) {
      const token = Symbol();
      activeReview.current = { token, recipe, inputs: reviewed, background, context };
      setReview(token);
      return;
    }
    closeReview();
    practice.clear();
    running.current = true;
    const needsInventory = planSteps(recipe, [], []).some((step) => step.fate === "unknown");
    setBusy(needsInventory ? "checking" : "running");
    try {
      if (needsInventory) {
        const actions = await api.actions({ verified: true }).catch(() => null);
        if (!visible.current) return;
        if (currentRecipe.current !== recipe || draft.current !== reviewed || backgroundChoice.current !== background || contextVersion.current !== context || composing.current.size > 0) {
          setError("The recipe or its run settings changed. Review the run again.");
          return;
        }
        if (!actions) { setError("Couldn’t check this recipe’s steps. Try again. No steps ran."); return; }
        const missing = planSteps(recipe, [], actions, true).find((step) => step.fate === "missing");
        if (missing) { setError(`“${missing.name}” isn’t available in this workspace. No steps ran.`); return; }
        setBusy("running");
      }
      const out = confirmed?.length ? await api.run(recipe.id, reviewed, background, confirmed) : await api.run(recipe.id, reviewed, background);
      if (!runFailed(out)) last.ran(recipe, reviewed, workspace);
      if (!visible.current) return;
      setResult(out);
      // The same project view that started this foreground call must still own the exact result.
      if (scope && mini.visible && attempt === boardAttempt.current && scope === projectKey() && currentRecipe.current === recipe) {
        const text = reportText(out, recipe.id);
        if (text) paintBoardUpdate({ scope, attempt, recipe, text });
      }
      if (out.handoff) { handOff(out); mini.ui.toast("Sent to the agent"); }
      else if (out.status === "ok") mini.ui.toast(`${recipe.title}: ${out.summary}`);
    } catch (e) { if (visible.current) setError(explain(e)); }
    finally { running.current = false; if (visible.current) setBusy(null); }
  };

  // Run turns off while it asks or runs, and a button that is off drops focus: the question takes it (the question itself, so a
  // held Enter answers nothing), and Run has it again when the question or the run is over.
  const ask = useRef<HTMLFieldSetElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const idle = review === null && busy === null;
  const wasIdle = useRef(idle);
  useLayoutEffect(() => {
    if (review !== null) ask.current?.focus();
    else if (idle && !wasIdle.current && focusFell()) body.current?.closest('[role="dialog"]')?.querySelector<HTMLElement>(".df .btn.primary")?.focus({ preventScroll: true });
    wasIdle.current = idle;
  }, [review, idle]);

  // "Keep in Notes" (a copy the person makes, as a recipe note): offered when Notes is there, or when the list is unknown.
  const notesThere = installed.size === 0 || installed.has(NOTES_APP);
  const [keeping, setKeeping] = useState(false);
  const keep = async () => {
    setKeeping(true); setError(null);
    try { await api.keepInNotes(recipe); mini.ui.toast(`Kept “${recipe.title}” in Notes as a recipe note`); }
    catch (e) { setError(explain(e)); }
    finally { setKeeping(false); }
  };

  const aside = <>
    <Button icon="edit" kind="ghost" onClick={() => { retireBoardUpdate(); onEdit(); }}>Edit</Button>
    {notesThere && <Button icon="note" kind="ghost" onClick={() => void keep()} disabled={keeping} title="Make a copy of this recipe as a note in Notes, and run it from there">Keep in Notes</Button>}
    {file.more}
  </>;
  const main = <>
    <Button icon="clock" onClick={makeRoutine} disabled={inputComposing || busy !== null || review !== null}>Make it a routine</Button>
    <Button kind="primary" icon="play" onClick={() => void run()} disabled={busy !== null || review !== null || missing.length > 0 || practice.running}>{busy === "checking" ? "Checking steps…" : busy === "running" ? "Running…" : "Run"}</Button>
  </>;
  const close = () => { if (visible.current) { visible.current = false; closeReview(); onClose(); } };
  const compose = (name: string, active: boolean) => {
    if (active) composing.current.add(name);
    else composing.current.delete(name);
    setInputComposing(composing.current.size > 0);
  };
  return (<>
    <Sheet title={recipe.title} sub={recipe.description} width={460} onClose={() => { if (!list.keepOpen()) close(); }} label={`Recipe ${recipe.title}`}
      footer={list.on ? <RunListFooter list={list} disabled={inputComposing || missing.length > 0} /> : practice.on || file.on
        ? <div class="rc-foot"><div>{aside}</div><div>{practice.on && <PracticeButton p={practice} disabled={inputComposing || busy !== null || review !== null} />}{main}</div></div>
        : <>{aside}<span style={{ flex: 1 }} />{main}</>}>
      {!list.on && sharing.line}
      {getApps.length > 0 && (
        <div class="rc-apps" aria-label="Apps this recipe uses">
          {getApps.map((a) => {
            const info = appInfo(a);
            return (
              <div class="rc-app" key={a}>
                <span class="rc-tile"><Icon name={info.icon} size={13} /></span>
                <span class="grow">{info.name}</span>
                <Button size="sm" icon="download" onClick={() => openLibrary(info.name)}>Get {info.name}</Button>
              </div>
            );
          })}
          {catalogue === "checked" && missing.length > 0 && <div class="rc-sub">No actions from {missing.map((m) => appInfo(m).name).join(" or ")} are listed here.</div>}
        </div>
      )}

      {/* A list that runs needs the room. */}
      {!list.rows && <div ref={body}>
        <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
          <div class="lbl" style={{ flex: 1 }}>What it does</div>
          {stepsText(recipe) && <Button size="sm" kind="ghost" icon="copy" title="Copy the steps as a numbered list" onClick={() => copyText(stepsText(recipe), "Steps copied")}>Copy steps</Button>}
          <AppTiles recipe={recipe} installed={installed} catalogue={catalogue} size={20} />
        </div>
        <StepsPreview recipe={recipe} />
        <div class="rc-sub rc-mode">{recipe.mode === "full" && <Icon name="shield" size={11} />}{MODE_INFO[recipe.mode].label} mode: {MODE_INFO[recipe.mode].sub}{catalogue === "pending" ? " Checking the action list…" : catalogue === "unavailable" ? " Couldn’t check the action list." :
          installed.size === 0 ? " No actions are listed here." : agentMissing ? " No Agent actions are listed here." : ""}</div>
      </div>}

      {list.on ? <RunListPanel list={list} recipe={recipe} values={values} onChange={editValues} onComposition={compose} onClose={close} /> : <>
        {last.row}
        <InputsForm recipe={recipe} values={values} onChange={editValues} onComposition={compose} />
      </>}
      <RunListEntry list={list} disabled={busy !== null || review !== null || practice.running || inputComposing} />

      {preview && (
        <details class="rc-more" open={moreOpen} onToggle={(e) => setMoreOpen((e.currentTarget as HTMLDetailsElement).open)}>
          <summary>More options</summary>
          <div class="rc-more-body">
            <div>
              <div class="lbl">Prompt for the agent</div>
              <div class="rc-prompt" aria-label="Prompt preview">{preview}</div>
            </div>
            {!agentMissing && (
              <Checkbox checked={background} onChange={(next) => { backgroundChoice.current = next; setBackground(next); if (next) setMoreOpen(true); }} label="Run the agent part in the background" sub="Without opening the Agent; the answer shows here when it is done." />
            )}
          </div>
        </details>
      )}

      <EarlierRuns key={place} recipeId={recipe.id} routines={routines} ran={result?.id} actions={actions} onUndone={onRunsChanged} />

      {review !== null && (
        <fieldset ref={ask} tabIndex={-1} class="rc-ask">
          <legend class="lbl">{asking.length === 1 ? "This step asks you first" : "These steps ask you first"}</legend>
          <ul>{asking.map((i) => <li key={i}>Step {i + 1}: {recipe.steps[i]?.label ?? recipe.steps[i]?.action}</li>)}</ul>
          <div class="rc-sub">You confirmed {asking.length === 1 ? "it" : "them"} when you did {asking.length === 1 ? "it" : "them"}, so the recipe asks again each run. Run without {asking.length === 1 ? "it" : "them"} and {asking.length === 1 ? "it is" : "they are"} skipped.</div>
          <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
            <Button kind="primary" onClick={() => void run(asking, review)}>{asking.length === 1 ? "Run it too" : "Run them too"}</Button>
            <Button onClick={() => void run([], review)}>{asking.length === 1 ? "Run without it" : "Run without them"}</Button>
            <Button kind="ghost" onClick={closeReview}>Cancel</Button>
          </div>
        </fieldset>
      )}
      {!list.on && <PracticePanel p={practice} />}
      {!list.on && error && <div class="rc-err" role="alert">{error}</div>}
      {!list.on && result && <RunResult run={result} actions={actions} onUndone={onRunsChanged} />}
      {!list.on && boardUpdate && currentUpdate(boardUpdate) &&
        <BoardUpdateDraft key={boardUpdate.attempt} text={boardUpdate.text} current={() => currentUpdate(boardUpdate)} />}
    </Sheet>
    {file.dialog}
    {sharing.dialog}
  </>);
}
