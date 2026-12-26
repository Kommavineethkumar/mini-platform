// Recipe editor: title, description, icon, category, mode, typed inputs, steps (actions with templated input),
// the agent prompt, and the actions it may use (the apps follow from them).
import { Button, Checkbox, Dialog, Field, Icon, Segmented, Select, Sheet, rovingNext, useListMotion } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Category, type Mode, type OnFail, type Recipe, type RecipeInput, type RecipeStep, type SideEffect, AGENT_APP, BOT_TRIGGER, MODE_INFO, OWN_ACTIONS, STEP_EVENT, allowed, stepAllowed, appInfo, mayRun, setAllowedAction, validateRecipe } from "../core";
import { followersOf, goneWords, renamedWords } from "../chain";
import { ActionPick } from "./ActionPick";
import { EarlierVersions } from "./EarlierVersions";
import { QUESTION, QuestionError, cleanQuestion } from "../question";
import { UNDO } from "../recentlyDeleted";
import { KEPT_DAYS } from "../undo";
import { type ActionInfo, type RoutineRow, api, explain } from "./api";
import { useHeld } from "./drafts";
import { MAX_STEPS, PromptRefs, StepCard, StepError, checkSteps, inputOf, stepAt, useSteps, useWords } from "./StepCard";
import { StepFail } from "./StepFail";
import { ShowFinds, StepFinds, canShow, foundWords, shownSteps, useFinds } from "./StepFinds";
import { madeTables, madeTitle } from "../made";
import { PickStep } from "./PickStep";
import { TokenField } from "./TokenField";
import { type Next, type NewStep, canBeStep, choicesOf, forEachOne, nextAfter, sayOf, startInput } from "../stepChoices";
import { offersFor, readInput } from "../stepFields";
import { type StepWhen, eachThing } from "../stepEach";
import { useLab } from "./useLab";
import { FILE_TEXT, TEXT_FIND } from "../readInside";
import type { IdeaNote } from "../ideas";
import { IdeaIntro } from "./IdeaIntro";
import type { RunNote } from "../fromRun";
import { RunIntro } from "./RunIntro";
import { useFocusBack } from "./focus";
import { runsWords } from "../routineWords";
import { ButtonLook } from "./ButtonLook";
import { AskInputs } from "./AskInputs";
import { nameFrom, usesInput } from "../inputNames";
import type { ButtonTone } from "../button";
import type { KeptWhen } from "./routineForm";
import { type EditorWhen, WhenRow, useEditorWhen } from "./WhenRow";

const ICONS = ["wand", "note", "globe", "term", "code", "reader", "bookmark", "kanban", "mail", "cal", "chart", "zap", "star", "search"];
/** A button is told from the others by its picture, so it has more to choose from. */
const BUTTON_ICONS = [...ICONS, "clock", "check", "sun", "moon", "flag", "users", "folder", "bag", "send", "play"];
/** The plain name each icon choice reads out, instead of its kit id. */
const ICON_NAMES: Record<string, string> = {
  wand: "Magic wand", note: "Note", globe: "Globe", term: "Terminal", code: "Code", reader: "Reader", bookmark: "Bookmark",
  kanban: "Board", mail: "Mail", cal: "Calendar", chart: "Chart", zap: "Lightning", star: "Star", search: "Search",
  clock: "Clock", check: "Tick", sun: "Sun", moon: "Moon", flag: "Flag", users: "People", folder: "Folder", bag: "Bag", send: "Paper plane", play: "Play",
};
/** What an action does, in words, for its checkbox. */
const SIDE_EFFECT_WORDS: Record<ActionInfo["sideEffect"], string> = { none: "Reads only", local: "Changes things", external: "Sends data out", destructive: "Deletes" };
// A save error about a field kept under "More options" (an input's name or options, an action) opens it. A step is in sight.
const HIDDEN_FIELD_ERROR = /\b(inputs?|questions?|actions?)\b|not an action id/i;
const BLANK: Recipe = { id: "", title: "", description: "", icon: "wand", category: "other", inputs: [], prompt: "", steps: [], apps: [], actions: [], mode: "ask" };

/** A Bot trigger step as it is edited: the Bot (by id; the title is only shown), the event, and which inputs go in the payload. */
export interface BotDraft { botId: string; botTitle: string; event: string; send: string[]; extra: Record<string, unknown> }
export interface StepDraft { action: string; label: string; input: string; ask?: boolean; onFail?: OnFail; each?: string; when?: StepWhen; bot?: BotDraft }

const TEMPLATE = /^\{\{\s*([a-zA-Z0-9_]+)\s*\}\}$/;
function botDraft(input: Record<string, unknown> | undefined): BotDraft {
  const payload = (input?.payload && typeof input.payload === "object" ? input.payload : {}) as Record<string, unknown>;
  const send: string[] = [];
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (typeof v === "string" && TEMPLATE.exec(v)?.[1] === k) send.push(k);
    else extra[k] = v;
  }
  return { botId: String(input?.botId ?? ""), botTitle: String(input?.botTitle ?? ""), event: String(input?.event ?? STEP_EVENT), send, extra };
}

/** Everything the person can change here, as it is edited. A draft is kept in this form (drafts.ts), so it is plain JSON. */
export interface RecipeForm {
  title: string; description: string; icon: string; category: Category; mode: Mode; prompt: string; picked: string[];
  inputs: (RecipeInput & { optionsText?: string })[]; steps: StepDraft[]; /** When it runs by itself, chosen here and not saved yet. */ runs?: KeptWhen; /** It is a button, of this colour (../button.ts). */ tone?: ButtonTone;
}
const formOf = (r: Recipe): RecipeForm => ({
  title: r.title, description: r.description, icon: r.icon, category: r.category, mode: r.mode, prompt: r.prompt, picked: r.actions,
  ...(r.button ? { tone: r.button.tone } : {}),
  inputs: r.inputs.map((i) => ({ ...i, optionsText: (i.options ?? []).join(", ") })),
  steps: r.steps.map((s) => ({ action: s.action, label: s.label ?? "", input: JSON.stringify(s.input ?? {}, null, 2), ...(s.ask ? { ask: true } : {}), ...(s.onFail ? { onFail: s.onFail } : {}), ...(s.each ? { each: s.each } : {}), ...(s.when ? { when: s.when } : {}), ...(s.action === BOT_TRIGGER ? { bot: botDraft(s.input) } : {}) })),
});

/** "Make changes in Mini", for the person choosing it. (`MODE_INFO` is also what the agent is told.) */
const ASK_HINT = "Changes inside Mini go ahead. The agent asks you before it sends something out or deletes it. A step that would do that is skipped.";
/** An input as it is edited, as the recipe keeps it. */
const asInput = ({ optionsText, ...i }: RecipeForm["inputs"][number]): RecipeInput => ({ ...i, options: i.type === "choice" ? (optionsText ?? "").split(",").map((o) => o.trim()).filter(Boolean) : undefined });
const TITLE_MAX = 80, MAX_INPUTS = 8;
/** "Make it my own": a recipe to start from, with a name of its own. It is a new one until it is saved. */
export function ownCopy(r: Recipe): Recipe {
  const { id: _id, builtin: _builtin, createdAt: _made, updatedAt: _changed, ...rest } = r, mark = " (my copy)";
  return { ...rest, id: "", title: `${r.title.slice(0, TITLE_MAX - mark.length).trimEnd()}${mark}` };
}
const asDraft = (s: NewStep): StepDraft => ({ ...s, input: JSON.stringify(s.input, null, 2) });

/** `failed`: the recipe is saved and its routine is not, and why. `back`: takes both back, and says what that did. */
export interface SavedMore { failed?: string; back?: () => Promise<string> }
const NO_ROUTINES: RoutineRow[] = [], NO_RECIPES: readonly Recipe[] = [], NONE_HERE: ReadonlySet<string> = new Set();

/**
 * `draft`: what the person had written before, over the recipe as saved. `onDraft` hears each change (null: as saved), and
 * `asking` shows the question whether to discard it.
 */
export function Editor({ recipe, draft, actions, routines = NO_ROUTINES, recipes = NO_RECIPES, installed = NONE_HERE, onClose, onSaved, onDeleted, onDraft, onHeld, asking, onKeep, idea, did, starter, copyOf }: {
  /** "Make it my own": the recipe this new one starts as. */ copyOf?: Recipe | undefined;
  recipe?: Recipe; draft?: RecipeForm; actions: ActionInfo[]; routines?: RoutineRow[]; /** Every recipe there is, and the apps that are here: what a routine made here can wait for. */ recipes?: readonly Recipe[]; installed?: ReadonlySet<string>; onClose: () => void; /** `more`: what became of the routine made with it. */ onSaved: (r: Recipe, more?: SavedMore) => void; onDeleted?: () => void;
  onDraft?: (form: RecipeForm | null) => void; onHeld?: (held: boolean) => void; asking?: boolean; onKeep?: () => void;
  /** `draft` is only a start Recipes gives (../forThing.ts), not the person's words: as with an idea, it is not kept until they change it. */
  starter?: boolean;
  /** `draft` is Mini's own suggestion (../ideas.ts), not the person's words: it is not kept as a draft until they change it. */
  idea?: IdeaNote;
  /** `draft` is what the Agent did (../fromRun.ts). It is kept only once they change it, too. */
  did?: RunNote;
}) {
  const [base] = useState(() => recipe ?? (copyOf ? ownCopy(copyOf) : BLANK));
  const failLab = useLab("labsStepRetry");
  const readsInside = useLab("labsReadInside");
  const [saved] = useState(() => formOf(base));
  const [asSaved] = useState(() => JSON.stringify(idea || did || starter ? { ...formOf(base), ...draft } : formOf(base)));
  const [start] = useState<RecipeForm>(() => ({ ...formOf(base), ...draft }));
  const [title, setTitle] = useState(start.title);
  const [description, setDescription] = useState(start.description);
  const [icon, setIcon] = useState(start.icon);
  // A button is edited here too: what it looks like is on top, and what few buttons need waits under "More options".
  const [tone, setTone] = useState(start.tone);
  const [category, setCategory] = useState<Category>(start.category);
  const [mode, setMode] = useState<Mode>(start.mode);
  const currentMode = useRef(mode);
  const [inputs, setInputs] = useState(start.inputs);
  const [prompt, setPrompt] = useState(start.prompt);
  const currentText = useRef({ title, description, prompt });
  const composingText = useRef(new Set<keyof typeof currentText.current>());
  const [isComposing, setIsComposing] = useState(false);
  const [picked, setPicked] = useState(start.picked);
  const list = useSteps(start.steps, () => currentText.current.prompt, (text) => setText("prompt", text));
  // A step added, taken out, duplicated or moved: the others make room or close up, and one that changes place travels there.
  useListMotion(list.box, list.keys, { selector: "[data-step]" });
  const steps = list.steps;
  // Simple first: a new recipe is a title, its steps and what the agent should do. Inputs, actions,
  // category and icon wait under "More options", open from the start when this recipe already uses them.
  const [moreOpen, setMoreOpen] = useState(() => (start.inputs.length > 0 && !start.tone) || start.picked.some((p) => !start.steps.some((s) => s.action === p))
    || (!copyOf && !start.tone && (start.category !== BLANK.category || start.icon !== BLANK.icon)));
  // The recipe as it is written now, as far as when it runs depends on it.
  const actionsNamed = (id: string) => { const a = actions.find((x) => x.id === id); return a ? sayOf(a) : ""; };
  const nowWritten = JSON.stringify([title, icon, inputs, picked, steps.map((s) => [s.action, s.label, s.ask])]);
  const written = useMemo((): Recipe => ({ ...BLANK, id: base.id, title, icon, mode, actions: picked, inputs: inputs.map(asInput), steps: steps.map((s) => ({ action: s.action, label: s.label || actionsNamed(s.action), ...(s.ask ? { ask: true } : {}) })), ...(base.suggested ? { suggested: base.suggested } : {}) }), [nowWritten]);
  const itsRoutines = useMemo(() => (recipe ? routines.filter((r) => r.recipeId === recipe.id && !r.note) : []), [recipe, routines]);
  const runs = useEditorWhen({ recipe: written, kept: start.runs, rows: itsRoutines, recipes, routines, installed, actions });
  const form: RecipeForm = { title, description, icon, category, mode, prompt, picked, inputs, steps, ...(runs.kept ? { runs: runs.kept } : {}), ...(tone ? { tone } : {}) };
  const words = JSON.stringify(form);
  const changed = words !== asSaved;
  useHeld(changed, onHeld);
  useEffect(() => { onDraft?.(changed ? form : null); }, [words]);
  useEffect(() => { setStepError(undefined); }, [words]);
  const [error, paintError] = useState<string | null>(null);
  const [stepError, setStepError] = useState<StepError>();
  const setError = (message: string | null, at?: StepError) => {
    paintError(message);
    setStepError(at);
    if (message && HIDDEN_FIELD_ERROR.test(message)) setMoreOpen(true);
    if (at) list.show(at);
  };
  const [confirmDelete, setConfirmDelete] = useState<symbol>();
  const review = useRef<symbol>();
  const pending = useRef(false);
  const retired = useRef(false);
  const [busy, setBusy] = useState(false);
  useFocusBack(busy);
  const setText = (key: keyof typeof currentText.current, value: string) => {
    if (pending.current || retired.current) return;
    currentText.current[key] = value;
    ({ title: setTitle, description: setDescription, prompt: setPrompt })[key](value);
  };
  const startComposition = (key: keyof typeof currentText.current) => {
    composingText.current.add(key);
    setIsComposing(true);
  };
  const finishComposition = (key: keyof typeof currentText.current, value: string) => {
    setText(key, value);
    composingText.current.delete(key);
    setIsComposing(composingText.current.size > 0);
  };
  const changeMode = (next: Mode) => {
    if (pending.current || retired.current) return;
    currentMode.current = next;
    setMode(next);
  };
  // "Use this version" (EarlierVersions.tsx): its words in the form, unsaved, and what was there before for the way back. The
  // note goes once the person changes a word of it, since the form is theirs again then.
  const [using, setUsing] = useState<{ name: string; words: string; before: RecipeForm } | null>(null);
  const older = using?.words === words ? using : null;
  const noteRef = useRef<HTMLDivElement>(null);
  // Pressed far down the sheet: the words it changed, and the note over them, are brought into view.
  useEffect(() => {
    if (!older || !noteRef.current) return;
    noteRef.current.focus({ preventScroll: true });
    noteRef.current.scrollIntoView?.({ block: "center" });
  }, [older]);
  const fill = (f: RecipeForm) => {
    currentText.current = { title: f.title, description: f.description, prompt: f.prompt };
    currentMode.current = f.mode;
    setTitle(f.title); setDescription(f.description); setPrompt(f.prompt); setIcon(f.icon); setCategory(f.category); setMode(f.mode);
    setInputs(f.inputs); list.replace(f.steps); setPicked(f.picked); setTone(f.tone ?? tone); setError(null);
  };
  const applyVersion = (r: Recipe, name: string) => {
    if (pending.current || retired.current || composingText.current.size) return;
    const next: RecipeForm = { ...formOf(r), ...(runs.kept ? { runs: runs.kept } : {}) };
    setUsing({ name, words: JSON.stringify(next), before: older?.before ?? form });
    fill(next);
  };
  const begin = () => { pending.current = true; setBusy(true); };
  const end = () => { pending.current = false; setBusy(false); };
  const clearReview = () => { review.current = undefined; setConfirmDelete(undefined); };
  const cancelDelete = () => { if (!pending.current) clearReview(); };
  const close = () => { if (!pending.current && !retired.current) { retired.current = true; clearReview(); onClose(); } };

  // The host's own entry of one of these, where it lists it, also says what the action takes.
  const own: readonly ActionInfo[] = useMemo(() => OWN_ACTIONS.map((o) => ({ ...o, ...actions.find((a) => a.id === o.id) })), [actions]);
  const known = useMemo(() => [...actions.filter((a) => !own.some((o) => o.id === a.id)), ...own], [actions, own]);
  // The steps that read a document are offered with their switch in Labs on, and where a recipe has one already.
  // So is what only Mini calls of an app the person made (../made.ts).
  const made = useMemo(() => madeTables(actions), [actions]);
  const offered = (a: ActionInfo) => (madeTitle(a, made) !== null && (readsInside || (a.id !== FILE_TEXT && a.id !== TEXT_FIND))) || start.picked.includes(a.id);
  const byApp = useMemo(() => {
    const m = new Map<string, ActionInfo[]>();
    for (const a of [...actions.filter((a) => a.appId !== "dev.mini.recipes" && a.appId !== AGENT_APP), ...own.filter((o) => o.id !== QUESTION)].filter(offered)) m.set(a.appId, [...(m.get(a.appId) ?? []), a]);
    return [...m.entries()];
  }, [actions, own, readsInside]);
  const actionSays = (id: string) => { const a = known.find((x) => x.id === id); return a ? sayOf(a) : id; };
  const outputOf = (id: string) => known.find((a) => a.id === id)?.output;
  // What the person puts in as a step, the recipe may do. One allowed only for that stops being so when its last step goes, so
  // that the agent does not keep it.
  const forSteps = useRef(new Set<string>());
  const allow = (...ids: string[]) => setPicked((c) => {
    const missing = ids.filter((id) => id !== BOT_TRIGGER && !stepAllowed(c, id));
    for (const id of missing) forSteps.current.add(id);
    return missing.length ? [...new Set([...c, ...missing])] : c;
  });
  const used = steps.map((s) => s.action).join(" ");
  useEffect(() => {
    const now = new Set(used.split(" ")), gone = [...forSteps.current].filter((id) => !now.has(id));
    if (!gone.length) return;
    for (const id of gone) forSteps.current.delete(id);
    setPicked((c) => c.filter((p) => !gone.includes(p)));
  }, [used]);
  const choices = useMemo(() => choicesOf([...known.filter((a) => canBeStep(a, own) && offered(a) && a.id !== BOT_TRIGGER), { ...known.find((a) => a.id === BOT_TRIGGER), id: BOT_TRIGGER, appId: AGENT_APP, appName: "Mini’s agent", title: "Start a Bot", sideEffect: "external" as const }]), [known, readsInside]);
  const [picking, setPicking] = useState<{ each?: string; change?: (action: string) => void } | null>(null);
  /** The person added a step here: from now on the steps show what they find (StepFinds.tsx). */
  const [live, setLive] = useState(false);
  const addSteps = (...more: NewStep[]) => { setPicking(null); setLive(true); allow(...more.map((s) => s.action)); list.add(...more.map(asDraft)); };
  const choose = (id: string) => {
    const { each, change } = picking ?? {};
    if (change) { setPicking(null); if (id !== BOT_TRIGGER) change(id); return; }
    if (id === BOT_TRIGGER) { setPicking(null); list.add({ action: BOT_TRIGGER, label: "", input: "{}", bot: { botId: "", botTitle: "", event: STEP_EVENT, send: [], extra: {} } }); return; }
    const a = known.find((x) => x.id === id);
    if (!a) return;
    addSteps({ action: id, label: id === QUESTION ? "" : sayOf(a), input: startInput(a, steps, outputOf, each), ...(each ? { each } : {}), ...(each && a.sideEffect === "external" ? { ask: true } : {}) });
  };
  const follow = (n: Next) => { if (n.each) setPicking({ each: n.each }); else if (n.steps) addSteps(...n.steps); };
  const next = steps.length < MAX_STEPS ? nextAfter(steps, known).filter((n) => steps.length + (n.steps?.length ?? 1) <= MAX_STEPS) : [];
  /** Why a run would leave a step out as the recipe is now. */
  const standsOut = (s: StepDraft): { why: string; allow?: boolean } | undefined => {
    if (s.bot) return undefined;
    if (!stepAllowed(picked, s.action)) return { why: "This recipe is not allowed to do this step yet, so it can’t be saved.", allow: true };
    const a = known.find((x) => x.id === s.action);
    if (!a || mayRun(mode, a.sideEffect)) return undefined;
    return { why: mode === "read" ? "A run leaves this step out: with “Look only” it changes nothing. Choose “Make changes in Mini” or “Run every step” to let it run."
      : `A run leaves this step out, because it ${a.sideEffect === "destructive" ? "deletes or replaces something" : "sends something outside Mini"}. Choose “Run every step” to let it run.` };
  };
  const tried: Recipe | null = useMemo(() => {
    const read = steps.map((s) => (s.bot ? {} : readInput(s.input)));
    if (read.some((r) => !r)) return null;
    return { ...BLANK, mode, actions: [...picked, BOT_TRIGGER], steps: steps.map((s, i): RecipeStep => ({ action: s.action, input: read[i] ?? {}, ...(s.label ? { label: s.label } : {}), ...(s.ask ? { ask: true } : {}), ...(s.onFail ? { onFail: s.onFail } : {}), ...(s.each ? { each: s.each } : {}), ...(s.when?.value ? { when: s.when } : {}) })),
      inputs: inputs.map(({ optionsText: _o, ...i }) => i) };
  }, [words]);
  const previews = useLab("labsPractice");
  const finds = useFinds(tried, known, previews, live);
  const shown = tried ? shownSteps(tried).length : 0;
  const patterns = picked.filter((p) => p.endsWith(".*") || !actions.some((a) => a.id === p) && !own.some((o) => o.id === p));
  const patternLabel = (p: string) => {
    if (!p.endsWith(".*")) return p;
    const prefix = p.slice(0, -2);
    return `All ${actions.find((a) => a.id.startsWith(`${prefix}.`))?.appName ?? appInfo(`dev.mini.${prefix}`).name} actions`;
  };

  const build = (): Recipe => {
    const apps = new Set<string>();
    for (const p of picked) {
      const a = known.find((x) => x.id === p);
      if (a && a.appId !== "dev.mini.recipes") apps.add(a.appId);
    }
    for (const a of base.apps) if (picked.some((p) => p.startsWith(`${a.split(".").pop()}.`))) apps.add(a);
    for (const i of inputs) {
      if (!i.label.trim() && !saved.inputs.some((x) => x.name === i.name)) throw new Error("Write what the new question should ask you, or remove it.");
      if (i.type === "choice" && !(i.optionsText ?? "").replace(/,/g, "").trim()) throw new Error(`Write the choices for the question “${i.label.trim() || i.name}”.`);
    }
    const hasBotStep = steps.some((s) => s.bot);
    const parsedSteps: RecipeStep[] = steps.map((s, i) => {
      if (s.bot) {
        const payload = { ...s.bot.extra, ...Object.fromEntries(s.bot.send.filter((n) => inputs.some((x) => x.name === n)).map((n) => [n, `{{${n}}}`])) };
        return { action: BOT_TRIGGER, input: { botId: s.bot.botId, ...(s.bot.botTitle ? { botTitle: s.bot.botTitle } : {}), event: s.bot.event.trim() || STEP_EVENT, ...(Object.keys(payload).length ? { payload } : {}) }, ...(s.label.trim() ? { label: s.label.trim() } : {}), ...(s.onFail ? { onFail: s.onFail } : {}), ...(s.when ? { when: s.when } : {}) };
      }
      const input = inputOf(s, i, stepWords);
      if (s.action === QUESTION) {
        try { cleanQuestion(input, i); } catch (e) { throw e instanceof QuestionError ? new StepError(i, e.key, e.message, { key: e.key, text: e.message }) : e; }
        return { action: QUESTION, input, ...(s.when ? { when: s.when } : {}) };
      }
      if (!stepAllowed(picked, s.action)) throw new StepError(i, undefined, `${stepAt(i, stepWords.steps[i])}: this recipe is not allowed to do this step. Press “Allow it”.`);
      return { action: s.action, input, ...(s.label.trim() ? { label: s.label.trim() } : {}), ...(s.ask ? { ask: true } : {}), ...(s.onFail ? { onFail: s.onFail } : {}), ...(s.each?.trim() ? { each: s.each } : {}), ...(s.when ? { when: s.when } : {}) };
    });
    const made = validateRecipe({
      ...base,
      ...currentText.current, icon, category, mode: currentMode.current, button: tone ? { tone, at: base.button?.at ?? Date.now() } : undefined,
      inputs: inputs.map(asInput),
      steps: parsedSteps,
      // The Bot trigger is allowed because a step uses it (the person does not pick it as an action).
      actions: [...new Set([...picked.filter((p) => p !== BOT_TRIGGER || base.actions.includes(BOT_TRIGGER)), ...(hasBotStep ? [BOT_TRIGGER] : [])])],
      apps: [...apps],
    }, (id): SideEffect | undefined => known.find((a) => a.id === id)?.sideEffect);
    checkSteps(steps, saved.steps, known, stepWords);
    return made;
  };

  const followers = recipe ? followersOf(routines, { recipeId: recipe.id }) : [];
  const deletable = recipe && !recipe.builtin ? recipe : undefined;
  const dependants = deletable ? routines.filter((r) => r.recipeId === deletable.id && r.enabled).length : 0;
  const remove = async () => {
    if (retired.current || !deletable || !confirmDelete || confirmDelete !== review.current || pending.current) return;
    begin();
    try {
      const paused = await api.deleteRecipe(deletable, routines);
      mini.ui.toast(paused ? `Recipe deleted. ${paused === 1 ? "1 routine is" : `${paused} routines are`} paused.` : "Recipe deleted", UNDO);
      clearReview();
      onDeleted?.();
    } catch (e) {
      clearReview();
      setError(explain(e));
    } finally { end(); }
  };

  const top = useRef<HTMLDivElement>(null);
  const [missing, setMissing] = useState<"title" | "steps" | null>(null);
  useEffect(() => { setMissing(null); }, [!title.trim(), !steps.length && !prompt.trim()]);
  // The name is there to be changed first.
  useEffect(() => { if (copyOf && !draft) setTimeout(() => top.current?.querySelector("input")?.select(), 0); }, []);
  const save = async () => {
    if (retired.current || pending.current || review.current || composingText.current.size) return;
    setError(null);
    // Said where it is missing, one at a time.
    const lacks = !currentText.current.title.trim() ? "title" : !steps.length && !currentText.current.prompt.trim() ? "steps" : null;
    setMissing(lacks);
    if (lacks) { (lacks === "title" ? top.current?.querySelector("input") : list.box.current?.querySelector<HTMLElement>("[data-add] button"))?.focus(); return; }
    let r: Recipe;
    try { r = build(); } catch (e) { setError((e as Error).message, e instanceof StepError ? e : undefined); return; }
    // A new one never takes the place of another that has the same title.
    if (!recipe) { const { id } = r; for (let n = 2; recipes.some((x) => x.id === r.id); n++) r = { ...r, id: `${id.slice(0, 44)}-${n}` }; }
    // What is still missing for its routine is asked for before anything is saved.
    if (runs.on) { const wrong = runs.busy() ? "" : runs.routine(r); if (typeof wrong === "string") { if (wrong) runs.f.setError(wrong); return; } }
    runs.f.setError(null);
    begin();
    try {
      if (!runs.on) { const saved = await api.save(r); mini.ui.toast(tone ? (recipe ? "Button saved" : `“${saved.title}” is ready. It is in the command bar too`) : recipe ? "Recipe saved" : "Recipe created"); onSaved(saved); return; }
      const { made, more, said } = await saveBoth(r, recipe, runs);
      if (said) mini.ui.toast(`${recipe ? "Recipe saved" : "Recipe created"}. It runs ${said}`, UNDO);
      onSaved(made, more);
    } catch (e) { setError(explain(e)); } finally { end(); }
  };

  /** "Ask me each time" in a step's field: a question to the person, named as the field is, whose answer goes there. */
  const askMe = (question: string, type: "text" | "day" | "url"): string => {
    const name = nameFrom(question, inputs.map((i) => i.name));
    setInputs((now) => (now.length >= MAX_INPUTS || now.some((i) => i.name === name) ? now : [...now, { name, label: question, type, required: true }]));
    return name;
  };
  const stepActions = picked.filter((p) => !p.endsWith(".*") && p !== BOT_TRIGGER);
  const stepWords = useWords(inputs, steps, actionSays);
  const noun = tone ? "button" : "recipe";
  const mayDo = (
      <div>
        <div class="lbl">What it may do</div>
        <Segmented<Mode> kind="choice" label="What it may do" value={mode} onChange={changeMode} items={(["read", "ask", "full"] as Mode[]).map((m) => ({ value: m, label: MODE_INFO[m].label }))} />
        <div class="hint">{mode === "ask" ? ASK_HINT : MODE_INFO[mode].sub}</div>
      </div>
  );
  const asks = <AskInputs inputs={inputs} setInputs={setInputs} keeps={(name) => saved.inputs.some((i) => i.name === name && !!recipe) || usesInput(name, [prompt, ...steps.map((s) => [s.input, s.each, s.when?.value, s.bot?.extra, s.bot?.send.map((x) => `{{${x}}}`)])])} />;
  const agentPart = <>
      <div onCompositionStart={() => startComposition("prompt")} onCompositionEnd={() => finishComposition("prompt", currentText.current.prompt)}>
        <TokenField label="What should the agent do?" name="the text for the agent" long value={prompt} disabled={busy} onInput={(v) => setText("prompt", v)} place={{ at: steps.length, words: stepWords }}
          offers={inputs.length > 0 || steps.length > 0 ? () => offersFor("text", steps.length, stepWords, steps.map((s) => outputOf(s.action))) : undefined} placeholder="Read the page that is open and save a short summary as a note."
          hint={steps.length ? "Optional. The agent gets what the steps found, and starts after them." : "For what no step does: say it in your own words, and Mini’s agent does it at each run."} />
      </div>
      <PromptRefs prompt={prompt} words={stepWords} />
  </>;
  // The questions are beside the sheet, not in it: inside, WebKit cuts them off at the sheet's edge.
  return (<>
    <Sheet title={recipe ? `Edit “${recipe.title}”` : copyOf ? "Make it your own" : tone ? "New button" : "New recipe"} sub={tone && !recipe?.builtin && !copyOf ? "One press does all of its steps, one after the other. Each step can use what the ones before it made." : recipe?.builtin ? "Built-in recipe: your changes apply to this workspace." : copyOf ? `A copy of “${copyOf.title}”, which stays as it is. Change what you like.` : "Something Mini does for you, step by step, whenever you want it."} width={540} onClose={close} label={tone ? "Button editor" : "Recipe editor"}
      footer={<><span style={{ flex: 1 }} /><Button onClick={close} disabled={busy}>Cancel</Button><Button kind="primary" onClick={save} disabled={busy || isComposing}>{busy ? "Saving…" : "Save"}</Button></>}>
      {idea && <IdeaIntro note={idea} />}
      {did && <RunIntro note={did} />}
      {older && (
        <div ref={noteRef} class="rc-older" role="status" tabIndex={-1}>
          <span><b>Earlier version: {older.name.charAt(0).toLowerCase() + older.name.slice(1)}.</b> Save to use it from now on.</span>
          <Button size="sm" disabled={busy} onClick={() => { fill(older.before); setUsing(null); noteRef.current?.parentElement?.querySelector("input")?.focus(); }}>Go back to what you had</Button>
        </div>
      )}
      {tone && <ButtonLook title={title} icon={icon} tone={tone} disabled={busy} onTone={setTone} icons={<IconChoice icons={BUTTON_ICONS} value={icon} onChange={setIcon} />} />}
      <div ref={top}><Field label={tone ? "Name" : "Title"} value={title} error={missing === "title" ? `Give the ${tone ? "button a name" : "recipe a title"}.` : undefined} disabled={busy} onInput={(v) => setText("title", v)} onCompositionStart={() => startComposition("title")} onCompositionEnd={value => finishComposition("title", value)} placeholder={tone ? "Start my day" : "My finished to-dos, every Friday"} /></div>
      {recipe && title.trim() && title.trim() !== recipe.title && followers.length > 0 && <div class="rc-sub" role="status">{renamedWords(followers)}</div>}
      <Field label="Description" value={description} disabled={busy} onInput={(v) => setText("description", v)} onCompositionStart={() => startComposition("description")} onCompositionEnd={value => finishComposition("description", value)} placeholder="One line on what it does (optional)" />
      <div class="rc-group" ref={list.box}>
        <div class="rc-steps-head"><span class="cap">Steps, in order</span>{!live && steps.length > 0 && previews && canShow(steps, known) && <ShowFinds finds={finds} />}</div>
        {steps.length === 0 && <div class="rc-sub">Choose what it should do, one step at a time. Each step can use what the ones before it found.</div>}
        {steps.length > 0 && <div class="rc-steps-list">{steps.map((s, n) => (
          <StepCard key={list.keys[n]} list={list} at={n} words={stepWords} actions={known} choices={stepActions} title={actionSays} inputs={inputs} ask={inputs.length < MAX_INPUTS ? askMe : undefined} error={stepError?.at === n ? stepError : undefined}
            stands={standsOut(s)} found={foundWords(finds, n)} onElse={(change) => setPicking({ change })} onAllow={allow} finds={<StepFinds n={n + 1} at={n} finds={finds} needsAnswer={!!tried && n >= shown} />}>
            {failLab && <StepFail n={n + 1} action={s.action} actions={known} value={s.onFail} onChange={(onFail) => list.patch(list.keys[n] ?? "", { onFail })} />}
          </StepCard>
        ))}</div>}
        {missing === "steps" && <div class="rc-err" role="alert">Add a step, or write below what the agent should do.</div>}
        <fieldset class="rc-next" aria-label={steps.length ? "What happens next" : "The first step"} data-add>
          {next.map((x) => <Button key={x.key} size="sm" icon={x.each ? "right" : "plus"} disabled={busy} onClick={() => follow(x)}>{x.say}</Button>)}
          <Button size={next.length ? "sm" : undefined} kind={next.length ? "ghost" : ""} icon="plus" onClick={() => setPicking({})} disabled={busy || steps.length >= MAX_STEPS}>{next.length ? "Another step…" : "Add a step"}</Button>
        </fieldset>
        {steps.length >= MAX_STEPS && <div class="rc-sub">A recipe can have at most {MAX_STEPS} steps.</div>}
        <div class="sr-only" role="status">{list.said}</div>
      </div>
      {tone ? asks : agentPart}
      {!tone && mayDo}
      <details class="rc-more" open={moreOpen} onToggle={(e) => setMoreOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>{tone ? "More options · the agent, actions, category" : "More options · what it asks you, actions, category and icon"}</summary>
        <div class="rc-more-body">
        {tone && mayDo}
        <div class="rc-two">
          <Select<Category> label="Category" value={category} onChange={setCategory} options={[{ value: "notes", label: "Notes" }, { value: "browser", label: "Browser" }, { value: "developer", label: "Developer" }, { value: "team", label: "Team" }, { value: "other", label: "Other" }]} />
          <div hidden={!!tone}>
            <div class="lbl">Icon</div>
            <IconChoice icons={ICONS} value={icon} onChange={setIcon} />
          </div>
        </div>
        {tone ? agentPart : asks}

        <div class="rc-group">
          <span class="cap">Actions it may use</span>
          <div class="rc-sub">Tick what it may do. It can do nothing else.{patterns.some((p) => p.endsWith(".*")) ? " A line that says “All” also covers what the app learns later. Untick one action it covers, and only the ones ticked now stay." : ""}</div>
          <ActionPick byApp={byApp} picked={picked} on={(id) => allowed(picked, id)} effect={(a) => SIDE_EFFECT_WORDS[a.sideEffect] ?? a.sideEffect}
            onToggle={(id, v) => { forSteps.current.delete(id); setPicked((c) => setAllowedAction(c, id, v, [...known.map((x) => x.id), ...steps.map((x) => x.action)])); }}
            patterns={patterns.map((p) => <div key={p} title={p}><Checkbox checked label={patternLabel(p)} sub={actions.some((a) => allowed([p], a.id)) ? undefined : "Not installed"} onChange={() => setPicked((c) => c.filter((x) => x !== p))} /></div>)} />
        </div>
        </div>
      </details>

      {(!tone || recipe) && <WhenRow w={runs} recipe={written} />}
      {recipe && <EarlierVersions recipe={recipe} disabled={busy || isComposing} onUse={applyVersion} />}
      {error && <div class="rc-err" role="alert">{error}</div>}
      {deletable && <div><Button icon="trash" kind="danger" onClick={() => { if (!retired.current && !pending.current && !review.current) { const token = Symbol(); review.current = token; setConfirmDelete(token); } }} disabled={busy}>Delete {noun}</Button></div>}
    </Sheet>
      {picking && <PickStep title={picking.each ? `For each ${eachThing(picking.each)}…` : picking.change ? "Do something else" : steps.length ? "What should happen next?" : "What should it do first?"} sub={picking.each ? "Choose what to do with every one it finds." : undefined}
        choices={picking.change ? choices.filter((c) => c.id !== BOT_TRIGGER && c.id !== QUESTION) : picking.each ? forEachOne(choices, known).filter((c) => c.id !== BOT_TRIGGER && c.id !== QUESTION) : choices} onPick={choose} onClose={() => setPicking(null)} />}
      {asking && changed && (
        <Dialog title={recipe ? `Discard your changes to “${recipe.title}”?` : `Discard this new ${noun}?`} width={420} onClose={() => onKeep?.()}
          sub="What you wrote has not been saved. If you discard it, it is gone."
          footer={<><Button onClick={() => onKeep?.()}>Keep writing</Button><Button kind="danger" icon="trash" onClick={close} disabled={busy}>{recipe ? "Discard changes" : `Discard ${noun}`}</Button></>} />
      )}
      {confirmDelete && deletable && (
        <Dialog title={`Delete this ${noun}?`} width={420} onClose={cancelDelete}
          sub={`"${deletable.title}" goes to Recently deleted, under More, where you can put it back for ${KEPT_DAYS} days.${dependants ? ` ${dependants === 1 ? "The routine that runs it is paused and keeps its history." : `The ${dependants} routines that run it are paused and keep their history.`}` : ""}${followers.length ? ` ${goneWords(followers)}` : ""}`}
          footer={<><Button onClick={cancelDelete} disabled={busy}>Cancel</Button><Button kind="danger" icon="trash" onClick={remove} disabled={busy}>Delete {noun}</Button></>} />
      )}
  </>);
}

/** Save the recipe, then the routine that runs it. A routine that can't be made leaves the recipe saved, with the reason. */
async function saveBoth(r: Recipe, was: Recipe | undefined, runs: EditorWhen): Promise<{ made: Recipe; more: SavedMore; said?: string }> {
  const { recipe: made, back } = await api.replace(r);
  try {
    const routine = runs.routine(made);
    if (typeof routine === "string") throw new Error(routine);
    await api.saveRoutine(routine);
    return { made, said: runsWords(routine), more: { back: async () => {
      await api.removeRoutine(routine.id);
      await (back ?? (() => (was ? api.save(was) : api.deleteRecipe(made, []))))();
      if (!was) return `“${made.title}” and its routine are taken back. Both are in Recently deleted, under More.`;
      return `“${was.title}” is as it was, and its new routine is gone.`;
    } } };
  } catch (e) { return { made, more: { failed: explain(e) } }; }
}

/** The icon of a recipe: one choice among a few, so one Tab stop whose arrow keys choose, as the kit's Segmented does. */
function IconChoice({ icons: ICONS, value, onChange }: { icons: readonly string[]; value: string; onChange: (icon: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const items = ICONS.map((n) => ({ value: n }));
  const stop = ICONS.includes(value) ? value : ICONS[0] ?? "";
  const key = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
    const flat = ({ ArrowDown: "ArrowRight", ArrowUp: "ArrowLeft" } as Record<string, string>)[e.key];
    const at = ICONS[[...box.current?.children ?? []].indexOf(e.target as Element)] ?? value;
    const next = rovingNext(items, at, flat ?? e.key, !flat && !!box.current && getComputedStyle(box.current).direction === "rtl");
    if (!next) return;
    e.preventDefault();
    onChange(next.value);
    (box.current?.children[ICONS.indexOf(next.value)] as HTMLElement | undefined)?.focus();
  };
  return (
    <div ref={box} style={{ display: "flex", gap: "var(--sp-05)", flexWrap: "wrap" }} role="radiogroup" aria-label="Icon" onKeyDown={key}>
      {ICONS.map((n) => (
        // biome-ignore lint/a11y/useSemanticElements: drawn as the kit's icon button; a native radio would look different
        <button key={n} type="button" role="radio" class="ib mini-ib" aria-label={ICON_NAMES[n] ?? n} title={ICON_NAMES[n] ?? n} aria-checked={value === n}
          data-active={value === n ? "1" : undefined} tabIndex={n === stop ? 0 : -1} onClick={() => onChange(n)}><Icon name={n} size={16} /></button>
      ))}
    </div>
  );
}
