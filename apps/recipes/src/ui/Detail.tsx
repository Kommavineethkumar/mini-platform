// "Use a recipe" (A6 card → M4 set-up): what it does, which apps it needs, its inputs, then Run or make it a routine.
import { Button, Checkbox, Field, Icon, IconButton, MenuItem, Popover, Select, SETTLE_SM, Sheet, TextArea, useMakesRoom, useSettle } from "@mini/kit";
import { mini } from "@mini/sdk";
import { type ComponentChildren, Fragment } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Mode, type Recipe, type RecipeInput, type RunOutput, type RunRecord, AGENT_APP, MODE_INFO, appInfo, askSteps, composePrompt, dateVars, deviceTzOffset, nameToGet, render, runFailed, stepName } from "../core";
import { isTeamWorkspace } from "@mini/types/workspace";
import { planSteps } from "../barPreview";
import { changesSomething } from "../previewWords";
import { needsModel } from "../needs";
import { MAX_EACH } from "../stepEach";
import { restOf } from "../eachRest";
import { doesWithout } from "../stepFail";
import { type WrongAnswer, wrongAnswer } from "../missingAnswer";
import { useSwitchesOff } from "./AskToRead";
import { BeforeRun, Leaves } from "./Before";
import { type ActionInfo, NOTES_APP, type RoutineRow, api, explain, handOff, openLibrary } from "./api";
import { isQuestion } from "../question";
import { KeepOne } from "./KeepOne";
import { RunQuestion, useWaitingRun, waitingCaption } from "./RunQuestion";
import { AppTiles, type CatalogueStatus, RunNext, RunResult, StepsPreview, copyText, stepsText } from "./parts";
import { asAsked, fromTeamIn, teamNote } from "../teamAsks";
import { useAsking } from "./Asks";
import { BoardUpdateDraft } from "./BoardUpdateDraft";
import { MayDo } from "./MayDo";
import { ThenLines, WhenLines } from "./After";
import { HistorySheet, RunsLine, useRuns } from "./RunHistory";
import { Retry } from "./Retry";
import { FixHere, type Fixing, FixingField } from "./FixIt";
import { useHeld } from "./drafts";
import { useLastAnswers, workspaceNow } from "./LastAnswers";
import { LastListLine, RunListEntry, RunListFooter, RunListPanel, useRunList } from "./RunList";
import { PickedList, useTicks } from "./PickedList";
import { type Picked, leftAfter, linesOf, wayFor, withMore } from "../forThings";
import { watchesPage } from "../watchPage";
import { bringIntoView, focusFell } from "./focus";
import { Question } from "./Question";
import { useLab } from "./useLab";
import { useRecipeFileMore } from "./RecipeFile";
import { PracticeButton, PracticePanel, usePractice } from "./Practice";
import { EventField, TaskField } from "./PlanField";
import { ShareResultButton } from "./Results";
import { useSharing } from "./Team";
import { FolderField, NoteField } from "./ThingField";
import type { Team } from "./useTeam";

const MENU_WIDTH = 220;
/** "Notes", "Notes and Agent", "Browser, Notes and Agent". */
const inWords = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
/** What a run may do, for somebody deciding whether to press Run. The mode's own name is in the line's title. */
const MODE_WORDS: Record<Mode, string> = {
  read: "Only reads. It changes nothing.",
  ask: "Can change things in Mini. Sending something out or deleting waits for your OK.",
  full: "Can do everything in its steps, also outside Mini, as far as your rules allow.",
};

export function initialValues(recipe: Recipe, given?: Record<string, string>): Record<string, string> {
  return Object.fromEntries(recipe.inputs.map((i) => [i.name, given?.[i.name] ?? i.default ?? ""]));
}

export function InputsForm({ recipe, values, onChange, onComposition, names, own, after, wrong, onEnter }: {
  /** The answer that keeps it from running, said at its field. */ wrong?: WrongAnswer | null; /** Enter in a field of one line. */ onEnter?: () => void;
  /** Inputs drawn another way, by name. */ own?: Readonly<Record<string, ComponentChildren>>;
  recipe: Recipe; /** What a thing handed over by another app is called, by its value. */ names?: Readonly<Record<string, string>>; values: Record<string, string>; onChange: (v: Record<string, string>) => void;
  onComposition?: (name: string, composing: boolean) => void;
  /** What stands under an input that takes text. */
  after?: (i: RecipeInput) => ComponentChildren;
}) {
  /** Inputs of one line that hold several, as the team's answers are: they stay a box for as long as they are here. */
  const tall = useRef(new Set<string>());
  const draft = useRef(values);
  draft.current = values;
  if (!recipe.inputs.length) return <div class="rc-sub">This recipe needs no inputs.</div>;
  const fieldOf = (i: RecipeInput) => {
    if (own?.[i.name]) return <Fragment key={i.name}>{own[i.name]}</Fragment>;
    const set = (v: string) => { draft.current = { ...draft.current, [i.name]: v }; onChange(draft.current); };
    const label = `${i.label}${i.required ? "" : " (optional)"}`;
    const error = wrong?.name === i.name ? wrong.says : undefined;
    // The label says "(optional)" already.
    const example = i.placeholder === "Optional" ? undefined : i.placeholder;
    if (i.type === "choice") return <Select key={i.name} label={label} value={values[i.name] ?? ""} invalid={!!error} hint={error && <span class="rc-wrong" role="alert">{error}</span>} options={[...(i.required ? [] : [{ value: "", label: "—" }]), ...(i.options ?? []).map((o) => ({ value: o, label: DAY_LABEL[o] ?? o }))]} onChange={set} />;
    if (i.type === "note") return <NoteField key={i.name} error={error} label={label} value={values[i.name] ?? ""} required={i.required} onChange={set} names={names} />;
    if (i.type === "folder") return <FolderField key={i.name} error={error} label={label} value={values[i.name] ?? ""} required={i.required} onChange={set} />;
    if (i.type === "task" || i.type === "event") {
      const Pick = i.type === "task" ? TaskField : EventField;
      return <Pick key={i.name} error={error} label={label} value={values[i.name] ?? ""} required={i.required} onChange={set} names={names} />;
    }
    if (i.type === "text" && values[i.name]?.includes("\n")) tall.current.add(i.name);
    const field = i.multiline || tall.current.has(i.name) ? (
      <div class="rc-lines" onCompositionStart={onComposition && (() => onComposition(i.name, true))}
        onCompositionEnd={onComposition && ((e) => { if (e.target instanceof HTMLTextAreaElement) set(e.target.value); onComposition(i.name, false); })}>
        <TextArea label={label} value={values[i.name] ?? ""} onInput={set} rows={5} mono={i.type === "path"} placeholder={example ?? (i.type === "url" ? "https://example.com" : undefined)} required={i.required} error={error} hint={i.type === "text" ? undefined : "One on each line."} />
      </div>
    ) : (
      <Field label={label} value={values[i.name] ?? ""} onInput={set} error={error} onEnter={onEnter}
        onCompositionStart={onComposition && (() => onComposition(i.name, true))}
        onCompositionEnd={onComposition && (value => { set(value); onComposition(i.name, false); })}
        placeholder={example ?? (i.type === "url" ? "https://…" : "")}
        type={i.type === "url" ? "url" : i.type === "day" ? "date" : "text"} mono={i.type === "path"} icon={i.type === "url" ? "link" : i.type === "path" ? "file" : undefined}
        hint={i.type === "path" ? "A path inside the workspace; ${workspace} is its folder." : undefined} />
    );
    return after && i.type === "text" ? <div key={i.name} class="ta-in" data-input={i.name}>{field}{after(i)}</div> : <Fragment key={i.name}>{field}</Fragment>;
  };
  return (
    <>
      {recipe.inputs.map((i) => <FixHere key={i.name} input={i} value={values[i.name] ?? ""} onChange={(v) => { draft.current = { ...draft.current, [i.name]: v }; onChange(draft.current); }}>{fieldOf(i)}</FixHere>)}
    </>
  );
}

/** The two days a ready-made recipe asks for by the word its action takes. */
const DAY_LABEL: Record<string, string> = { today: "Today", yesterday: "Yesterday" };

/** The answers that are the person's own. */
const withoutTeam = (values: Record<string, string>, theirs: readonly string[]) => Object.fromEntries(Object.entries(values).filter(([name]) => !theirs.includes(name)));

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
const NO_THINGS: Picked["things"] = [];

export function Detail({ recipe, note, presetInputs, picked: handed, onOther, names, routines = NO_ROUTINES, allRoutines = NO_ROUTINES, onThen, onOpenRoutine, actions = NO_ACTIONS, model = null, onRunsChanged, installed, catalogue = "pending", team, startHistory, onShared, onShareResult, onClose, onEdit, onOwn, onRoutine, onHeld }: { recipe: Recipe; /** What did not work when it was saved. */ note?: string | undefined; presetInputs?: Record<string, string>; /** What another app handed over to run it on (../forThings.ts). */ picked?: Picked; /** Choose another recipe for them. */ onOther?: () => void; /** What a preset note or folder is called, by its value. */ names?: Readonly<Record<string, string>>; /** The routines that run this recipe, for what their runs gave. */ routines?: RoutineRow[]; /** Every routine, for what runs after this recipe. */ allRoutines?: RoutineRow[]; /** "Then do…": choose what runs after it. */ onThen?: () => void; onOpenRoutine?: (r: RoutineRow) => void; /** The host's list, for what a run changed. */ actions?: ActionInfo[]; /** Is there a model for the agent? Null: not known. */ model?: boolean | null; /** A kept run was undone. */ onRunsChanged?: () => unknown; installed: Set<string>; catalogue?: CatalogueStatus; /** The team's shared recipes, in a team's workspace. */ team?: Team | null; /** Opened for its run history. */ startHistory?: boolean; /** Look at the shared recipe that this one is, or came from. */ onShared?: (key: string, suggest?: boolean) => void; /** Look over what a run made before it goes to the team. */ onShareResult?: (recipe: Recipe, run: RunRecord) => void; onHeld?: (held: boolean) => void; onClose: () => void; onEdit: () => void; /** "Make it my own": a copy to change. */ onOwn?: () => void; onRoutine: (values: Record<string, string>) => void }) {
  // Several things handed over: a recipe with an input for several takes the ticked ones in one run, any other runs once for each.
  const picked = useMemo(() => handed && withMore(recipe, handed), [handed, recipe]);
  const way = picked ? wayFor(recipe, picked.things) : null, ticks = useTicks(picked?.things ?? NO_THINGS);
  const together = picked && way?.how === "together" ? way.input : undefined;
  const [values, setValues] = useState(() => initialValues(recipe, together ? { ...presetInputs, [together.name]: linesOf(ticks.ticked) } : presetInputs));
  const draft = useRef(values);
  // The answer that kept it from running: the person is taken to it, and the words go with the next change.
  const [wrong, setWrong] = useState<WrongAnswer | null>(null);
  const editValues = (next: Record<string, string>) => { draft.current = next; setValues(next); setWrong(null); };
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
  /** Counted when older notes went (KeepOne.tsx): the earlier runs are read again. */
  const [tidied, setTidied] = useState(0);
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
  /** Every kept run of it, and whether they are open (RunHistory.tsx). */
  const kept = useRuns(recipe.id, routines, place, `${tidied} ${result?.id} ${result?.status}`);
  const [history, setHistory] = useState(!!startHistory);
  /** The input the last run stopped at, once the person asked to change it (FixIt.tsx). */
  const [fixing, setFixing] = useState<Fixing | null>(null);
  // A run that stopped to ask (RunQuestion.tsx): the one just run, or, when the sheet opens, one that still waits.
  const waited = useWaitingRun(recipe.id, routines, `${place} ${result?.status}`);
  const [answering, setAnswering] = useState(false);
  const last = useLastAnswers(recipe, values, editValues, busy !== null || inputComposing, place);
  const asking = useAsking(recipe, values, team, (name, value) => editValues({ ...draft.current, [name]: value })); // "Ask the team…", under the text inputs
  // "Run for a list": the same recipe once for each pasted value, in place of the single run while it is open.
  const list = useRunList(recipe, () => draft.current, () => !visible.current || composing.current.size > 0 || running.current || activeReview.current !== null || practiceNow.current,
    () => asking.filled(draft.current), actions, picked && way?.how === "each" ? { ticks, ...leftAfter(picked, recipe), onOther } : undefined);
  // A run going on is lost with this panel as typed inputs are, and an answer being read should not be swapped for something else.
  useHeld(busy !== null || answering || list.held || asking.held || !!result?.text || recipe.inputs.some((i) => (values[i.name] ?? "") !== (given.current[i.name] ?? "")), onHeld);
  const [background, setBackground] = useState(false);
  const backgroundChoice = useRef(false);
  const missing = recipe.apps.filter((a) => installed.size > 0 && !installed.has(a) && !doesWithout(recipe, a));
  const noModel = needsModel(recipe, model), switches = useSwitchesOff(recipe);
  /** One whose app is not here has its own row. */
  const off = switches.filter((a) => !missing.includes(a.app));
  const agentMissing = !!recipe.prompt.trim() && installed.size > 0 && !installed.has(AGENT_APP);
  // Preserve the existing Get and run controls; the action list cannot establish installation status.
  const getApps = [...missing, ...(agentMissing && !missing.includes(AGENT_APP) ? [AGENT_APP] : [])];
  const needs = `It needs ${inWords(getApps.map(nameToGet))}, which ${getApps.length === 1 ? "is" : "are"} not ready here.`;
  // The agent's prompt and the background choice stay folded until the person opens them; a background run keeps them open.
  const [moreOpen, setMoreOpen] = useState(false);

  const preview = useMemo(() => {
    if (!recipe.prompt.trim()) return "";
    const vars = { ...values, inputs: values, ...dateVars(Date.now(), deviceTzOffset()), steps: recipe.steps.map(() => ({ output: "…" })) };
    const theirs = fromTeamIn(recipe, asking.filled(values), values);
    return composePrompt(asAsked(recipe, theirs), `${render(recipe.prompt, vars)}${teamNote(theirs)}`);
  }, [recipe, values]);

  // Steps that ask first (recorded from a press you confirmed): Run asks about them here, every time, before anything runs.
  const asksFirst = askSteps(recipe);
  const [review, setReview] = useState<symbol | null>(null);
  const activeReview = useRef<{ token: symbol; recipe: Recipe; inputs: Record<string, string>; background: boolean; context: number; next?: string } | null>(null);
  const closeReview = () => { activeReview.current = null; setReview(null); };
  // "Preview": go through the steps without changing anything. A run and a preview never overlap.
  const practice = usePractice(recipe, values, () => draft.current, () => !visible.current || composing.current.size > 0 || running.current || activeReview.current !== null);
  practiceNow.current = practice.running;
  const sharing = useSharing(recipe, team, routines, (key, suggest) => onShared?.(key, suggest)); // with a team: rows in More, and a line at the top
  const file = useRecipeFileMore(recipe, routines); // Share a recipe as a file: a row in More
  /** The inputs of the run on screen: "Run the next 10" is for the same ones. */
  const ranWith = useRef<Record<string, string> | null>(null);
  const rest = result && ranWith.current && recipe.inputs.every((i) => (ranWith.current?.[i.name] ?? "") === (values[i.name] ?? "")) ? restOf(result, MAX_EACH) : 0;
  const share = (r: RunRecord) => <ShareResultButton run={r} team={team} onShare={onShareResult && ((x) => onShareResult(recipe, x))} />;
  /** Can't it run yet for want of an answer? Then the person is at that field. */
  const stopsAt = (): boolean => { const w = wrongAnswer(recipe, draft.current); setWrong(w); return w !== null; };
  useLayoutEffect(() => {
    if (wrong) body.current?.closest('[role="dialog"]')?.querySelector<HTMLElement>('.db [aria-invalid="true"]')?.focus();
  }, [wrong]);
  /** Enter once more on the same words reads the result, it does not do it all twice. */
  const enter = () => {
    if (missing.length || busy !== null) return;
    if (result && !runFailed(result) && ranWith.current === draft.current) { outcome.current?.focus(); return; }
    void run();
  };
  const makeRoutine = () => {
    if (!visible.current || composing.current.size || running.current || activeReview.current) return;
    visible.current = false;
    // What the team answered is for this run: a routine would send it again each time, with nobody to look.
    const theirs = asking.filled(draft.current);
    if (theirs.length) mini.ui.toast("The team’s answers stay out of the routine. They were for this run");
    onRoutine(withoutTeam(draft.current, theirs));
  };
  /** `from`: the run on screen, to go on from (../eachRest.ts). */
  const run = async (confirmed?: number[], token?: symbol, from?: string) => {
    const pending = activeReview.current, next = from ?? pending?.next, before = result;
    if (!visible.current || currentRecipe.current !== recipe || composing.current.size > 0 || running.current || practice.running || (confirmed ? !pending || token !== pending.token : pending !== null)) return;
    setError(null); setResult(null); setFixing(null); retireBoardUpdate();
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
    if (stopsAt()) return;
    if (asksFirst.length && !confirmed) {
      const token = Symbol();
      activeReview.current = { token, recipe, inputs: reviewed, background, context, ...(next ? { next } : {}) };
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
        // Read again meanwhile (the window came back to the front) and the same: that is no change.
        const same = currentRecipe.current === recipe || JSON.stringify(currentRecipe.current) === JSON.stringify(recipe);
        if (!same || draft.current !== reviewed || backgroundChoice.current !== background || contextVersion.current !== context || composing.current.size > 0) {
          setError("The recipe or its run settings changed. Review the run again.");
          return;
        }
        if (!actions) { setError("Couldn’t check this recipe’s steps. Try again. No steps ran."); return; }
        const missing = planSteps(recipe, [], actions, true).find((step) => step.fate === "missing");
        if (missing) { setError(`“${missing.name}” isn’t available in this workspace. No steps ran.`); return; }
        setBusy("running");
      }
      const theirs = asking.filled(reviewed);
      const out = next ? await api.run(recipe.id, reviewed, background, confirmed ?? [], theirs, undefined, next) : theirs.length ? await api.run(recipe.id, reviewed, background, confirmed ?? [], theirs) : confirmed?.length ? await api.run(recipe.id, reviewed, background, confirmed) : await api.run(recipe.id, reviewed, background);
      if (!runFailed(out)) last.ran(recipe, withoutTeam(reviewed, theirs), workspace);
      if (!visible.current) { if (out.status === "waiting") api.tellWaiting(out, recipe.title); return; }
      ranWith.current = reviewed;
      setResult(out);
      // The same project view that started this foreground call must still own the exact result.
      if (scope && mini.visible && attempt === boardAttempt.current && scope === projectKey() && currentRecipe.current === recipe) {
        const text = reportText(out, recipe.id);
        if (text) paintBoardUpdate({ scope, attempt, recipe, text });
      }
      if (out.handoff) { handOff(out); mini.ui.toast("Sent to the agent"); }
      // Its result shows here: only someone who looks elsewhere meanwhile is told.
      else if (out.status === "ok" && !mini.visible) mini.ui.toast(`${recipe.title}: ${out.summary}`);
    } catch (e) { if (visible.current) { setError(explain(e)); if (next) setResult(before); } }
    finally { running.current = false; if (visible.current) setBusy(null); }
  };

  // Run turns off while it asks or runs, and a button that is off drops focus: the question takes it (the question itself, so a
  // held Enter answers nothing), and Run has it again when the question or the run is over.
  const ask = useRef<HTMLFieldSetElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const outcome = useRef<HTMLElement>(null);
  const idle = review === null && busy === null;
  const wasIdle = useRef(idle);
  useLayoutEffect(() => {
    if (review !== null) ask.current?.focus();
    else if (idle && !wasIdle.current && focusFell()) if (result) outcome.current?.focus({ preventScroll: true }); else body.current?.closest('[role="dialog"]')?.querySelector<HTMLElement>(".df .btn.primary")?.focus({ preventScroll: true });
    wasIdle.current = idle;
  }, [review, idle]);
  // What a run gave is what the person waits for: it comes into view, and the steps above it fold.
  const [stepsOpen, setStepsOpen] = useState(false);
  useMakesRoom(body, result || practice.practice?.result ? "folded" : "steps");
  useSettle(outcome, `${result?.id ?? ""}|${error ?? ""}`, { ...SETTLE_SM, after: true });
  useSettle(ask, review !== null, SETTLE_SM);
  useEffect(() => { if (result || error) { setStepsOpen(false); if (error || result?.status !== "waiting") bringIntoView(outcome.current); } }, [result, error]);

  // "Keep in Notes" (a copy the person makes, as a recipe note): offered when Notes is there, or when the list is unknown.
  const notesThere = !recipe.steps.some(isQuestion) && (installed.size === 0 || installed.has(NOTES_APP));
  const [keeping, setKeeping] = useState(false);
  const keep = async () => {
    setKeeping(true); setError(null);
    try { await api.keepInNotes(recipe); mini.ui.toast(`Kept “${recipe.title}” in Notes as a recipe note`); }
    catch (e) { setError(explain(e)); }
    finally { setKeeping(false); }
  };

  // The footer keeps to what most people came for; the rest of what can be done with a recipe is in More.
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const pick = (fn: () => void) => () => { setMenu(null); fn(); };
  const steps = stepsText(recipe);
  const before = !result && busy === null && !list.on && practice.practice === null ? waited : null;
  const asksNow = !!before || result?.status === "waiting";
  const pageWatch = useLab("labsPageWatch");
  const byHand = watchesPage(recipe) && !pageWatch;
  const footer = <div class="rc-foot">
    <IconButton icon="more" label="More for this recipe" haspopup="menu" expanded={menu !== null} onClick={(e) => {
      const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setMenu(menu ? null : { x: b.left, y: b.top - 4 });
    }} />
    <div>
      {practice.on && (practice.practice !== null || changesSomething(recipe, actions)) && <PracticeButton p={{ ...practice, start: () => { if (!stopsAt()) practice.start(); } }} disabled={inputComposing || busy !== null || review !== null} />}
      {!byHand && <Button icon="clock" onClick={makeRoutine} disabled={inputComposing || busy !== null || review !== null}>Make it a routine</Button>}
      <Button kind={review === null && !asksNow && !noModel && !off.length ? "primary" : ""} icon="play" onClick={() => void run()} disabled={busy !== null || review !== null || missing.length > 0 || practice.running}>{busy === "checking" ? "Checking steps…" : busy === "running" ? "Running…" : practice.ready ? "Run it now" : "Run"}</Button>
    </div>
    {menu && (
      <Popover x={menu.x} y={menu.y} up width={MENU_WIDTH} label="More for this recipe" onClose={() => setMenu(null)}>
        <MenuItem icon="edit" onClick={pick(() => { retireBoardUpdate(); onEdit(); })}>Edit</MenuItem>
        {onOwn && !recipe.builtin && <MenuItem icon="copy" onClick={pick(() => { retireBoardUpdate(); onOwn(); })}>Make a copy</MenuItem>}
        {picked && onOther && <MenuItem icon="left" onClick={pick(onOther)}>Other recipes for these</MenuItem>}
        {onThen && <MenuItem icon="plus" onClick={pick(onThen)}>Then do…</MenuItem>}
        {sharing.rows?.(() => setMenu(null))}
        {notesThere && <MenuItem icon="note" onClick={pick(() => void keep())} disabled={keeping}>Keep in Notes</MenuItem>}
        {steps && <MenuItem icon="copy" onClick={pick(() => copyText(steps, "Steps copied"))}>Copy steps</MenuItem>}
        {file.on && <MenuItem icon="download" onClick={pick(file.save)}>Save as a file…</MenuItem>}
      </Popover>
    )}
  </div>;
  const does = <>
    <StepsPreview recipe={recipe} />
    <Leaves recipe={recipe} actions={actions} />
    <div class="rc-sub rc-mode"><span title={MODE_INFO[recipe.mode].label}>{recipe.mode === "full" && <Icon name="shield" size={12} />}{MODE_WORDS[recipe.mode]}</span>{catalogue === "pending" ? " Checking the action list…" : catalogue === "unavailable" ? " Couldn’t check the action list." :
      installed.size === 0 ? " No actions are listed here." : ""}</div>
    <MayDo recipe={recipe} actions={actions} values={values} />
    {onOwn && recipe.builtin && <div class="rc-own"><Button size="sm" icon="edit" title="Opens a copy you can change. This one stays as it is" disabled={busy !== null || review !== null} onClick={() => { retireBoardUpdate(); onOwn(); }}>Make it my own</Button></div>}
    {byHand && <div class="rc-sub rc-mode">Press Run when you want to check the page. Checking it by itself, at set times, is still being tried out: turn on “Check a web page by itself” in Settings › Advanced › Labs.</div>}
  </>;
  const tiles = <AppTiles recipe={recipe} installed={installed} catalogue={catalogue} size={20} />;
  const close = () => { if (visible.current) { visible.current = false; closeReview(); onClose(); } };
  const compose = (name: string, active: boolean) => {
    if (active) composing.current.add(name);
    else composing.current.delete(name);
    setInputComposing(composing.current.size > 0);
  };
  return (<FixingField.Provider value={fixing}>
    <Sheet title={recipe.title} sub={recipe.description} width={460} start={!recipe.inputs.length && routines.length ? "footer" : undefined} onClose={() => { if (!list.keepOpen()) close(); }} label={`Recipe ${recipe.title}`}
      footer={list.on ? <RunListFooter list={list} disabled={inputComposing || missing.length > 0} /> : footer}>
      {note && !result && <div class="rc-step-refs" role="alert">{note}</div>}
      {!list.on && sharing.line}
      {getApps.length > 0 && (
        <div class="rc-apps" aria-label="Apps this recipe uses">
          {catalogue === "checked" && getApps.length > 1 && <div class="rc-sub">{needs}</div>}
          {getApps.map((a) => {
            const info = appInfo(a);
            return (
              <div class="rc-app" key={a}>
                <span class="rc-tile"><Icon name={info.icon} size={14} /></span>
                {/* One app: the row says it all, so its name is not on three lines. */}
                {catalogue === "checked" && getApps.length === 1 ? <span class="say">{needs}</span> : <span class="grow">{nameToGet(a)}</span>}
                {/* While Run is off for want of it, this is the next step. */}
                <Button size="sm" kind={a === missing[0] ? "primary" : ""} icon="download" onClick={() => openLibrary(a)}>Get {nameToGet(a)}</Button>
              </div>
            );
          })}
        </div>
      )}

      {before && <RunQuestion key={`${before.run.id} ${before.run.waiting?.step}`} run={before.run} caption={waitingCaption(before.run, before.routine)} onTyped={setAnswering} onRun={(out) => { setResult(out); void onRunsChanged?.(); }} />}
      {!list.on && !before && <BeforeRun recipe={recipe} noModel={noModel} off={off} actions={actions} installed={installed} />}

      {/* A list that runs needs the room. */}
      {!list.rows && <div ref={body}>
        {result || practice.practice?.result ? (
          <details class="rc-more" open={stepsOpen} onToggle={(e) => setStepsOpen((e.currentTarget as HTMLDetailsElement).open)}>
            <summary>What it does<span style={{ flex: 1 }} />{tiles}</summary>
            <div class="rc-more-body rc-does">{does}</div>
          </details>
        ) : <>
          <div class="rc-does-h"><div class="lbl">What it does</div>{tiles}</div>
          {does}
        </>}
      </div>}

      {!list.rows && onOpenRoutine && <WhenLines rows={routines} onOpen={onOpenRoutine} />}
      {!list.rows && onOpenRoutine && <ThenLines recipe={recipe} routines={allRoutines} onOpen={onOpenRoutine} />}
      {list.on ? <RunListPanel list={list} recipe={recipe} values={values} actions={actions} onChange={editValues} onComposition={compose} onClose={close} after={asking.after} share={share} /> : <>
        {!picked && last.row}
        {recipe.inputs.length > 0 && <InputsForm recipe={recipe} values={values} names={names} wrong={wrong} onEnter={enter} onChange={editValues} onComposition={compose} after={asking.after}
          own={together && picked && { [together.name]: <PickedList ticks={ticks} left={picked.left} disabled={busy !== null || practice.running} onChange={(on) => editValues({ ...draft.current, [together.name]: linesOf(on) })} /> }} />}
      </>}
      {!picked && <RunListEntry list={list} disabled={busy !== null || review !== null || practice.running || inputComposing} />}
      <LastListLine list={list} recipeId={recipe.id} place={place} disabled={busy !== null || review !== null || practice.running || missing.length > 0} />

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

      {review !== null && (
        <Question box={ask} title={asksFirst.length === 1 ? "This step asks you first" : "These steps ask you first"} onNo={closeReview}>
          <ul>{asksFirst.map((i) => <li key={i}>Step {i + 1}: {recipe.steps[i] ? stepName(recipe.steps[i]) : ""}</li>)}</ul>
          <div class="rc-sub">{recipe.builtin ? "Mini asks at every run." : `You confirmed ${asksFirst.length === 1 ? "it" : "them"} when you did ${asksFirst.length === 1 ? "it" : "them"}, so the recipe asks again each run.`} Run without {asksFirst.length === 1 ? "it" : "them"} and {asksFirst.length === 1 ? "it is" : "they are"} skipped.</div>
          <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
            <Button kind="primary" onClick={() => void run(asksFirst, review)}>{asksFirst.length === 1 ? "Run it too" : "Run them too"}</Button>
            <Button onClick={() => void run([], review)}>{asksFirst.length === 1 ? "Run without it" : "Run without them"}</Button>
            <Button kind="ghost" onClick={closeReview}>Cancel</Button>
          </div>
        </Question>
      )}
      {!list.on && <PracticePanel p={practice} names={names} />}
      {!list.on && (error || result) && (
        <section ref={outcome} class="rc-outcome" tabIndex={-1} aria-label={result ? "What the run gave" : "What went wrong"}>
          {error && <div class="rc-err" role="alert">{error}</div>}
          {result && (result.status === "waiting" ? <RunQuestion key={`${result.id} ${result.waiting?.step}`} run={result} onTyped={setAnswering} onRun={setResult} /> : <RunResult run={result} noModel={noModel} actions={actions} onUndone={onRunsChanged} share={share(result)} fix={{ recipe, inputs: values, installed, edit: (input, was) => setFixing({ input, was, at: Date.now() }) }} next={result.retry && kept.again.has(result.id) ? <Retry key={result.id} run={result} recipe={recipe} disabled={busy !== null || review !== null || inputComposing} onBusy={(on) => { running.current = on; }} onRan={(out) => { if (visible.current) setResult(out); return onRunsChanged?.(); }} /> : rest > 0 && <RunNext n={rest} disabled={busy !== null || review !== null || inputComposing} onRun={() => void run(undefined, undefined, result.id)} />}
            after={(r) => <KeepOne key={r.id} run={r} routines={routines} actions={actions} onKept={() => { setTidied((n) => n + 1); return onRunsChanged?.(); }} />} />)}
        </section>
      )}
      {!list.on && boardUpdate && currentUpdate(boardUpdate) &&
        <BoardUpdateDraft key={boardUpdate.attempt} text={boardUpdate.text} current={() => currentUpdate(boardUpdate)} />}
      {!list.on && <RunsLine list={kept} onOpen={() => setHistory(true)} />}
    </Sheet>
    {history && <HistorySheet recipe={recipe} routines={routines} list={kept} actions={actions} share={share} onRan={onRunsChanged} onClose={() => setHistory(false)} />}
    {file.dialog}
    {sharing.dialog}
    {asking.dialog}
  </FixingField.Provider>);
}
