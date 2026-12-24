// Recipe editor: title, description, icon, category, mode, typed inputs, steps (actions with templated input),
// the agent prompt, and the actions it may use (the apps follow from them).
import { Button, Checkbox, Dialog, Field, Icon, IconButton, Segmented, Select, Sheet, TextArea, rovingNext, useKeepFocus, useListMotion } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Category, type InputType, type Mode, type OnFail, type Recipe, type RecipeInput, type RecipeStep, type SideEffect, AGENT_APP, BOT_TRIGGER, MODE_INFO, OWN_ACTIONS, STEP_EVENT, allowed, stepAllowed, appInfo, setAllowedAction, validateRecipe } from "../core";
import { followersOf, goneWords, renamedWords } from "../chain";
import { EarlierVersions } from "./EarlierVersions";
import { QUESTION, QuestionError, cleanQuestion } from "../question";
import { UNDO } from "../recentlyDeleted";
import { KEPT_DAYS } from "../undo";
import { type ActionInfo, type RoutineRow, api, explain } from "./api";
import { useHeld } from "./drafts";
import { PromptRefs, StepCard, StepError, checkSteps, inputOf, stepAt, useSteps, useWords, whenOf } from "./StepCard";
import { StepFail } from "./StepFail";
import { StepMore } from "./StepMore";
import type { StepWhen } from "../stepEach";
import { useLab } from "./useLab";
import type { IdeaNote } from "../ideas";
import { IdeaIntro } from "./IdeaIntro";
import { useEditedRows } from "./editedRows";
import { focusFell, useFocusBack } from "./focus";

const ICONS = ["wand", "note", "globe", "term", "code", "reader", "bookmark", "kanban", "mail", "cal", "chart", "zap", "star", "search"];
/** The plain name each icon choice reads out, instead of its kit id. */
const ICON_NAMES: Record<string, string> = {
  wand: "Magic wand", note: "Note", globe: "Globe", term: "Terminal", code: "Code", reader: "Reader", bookmark: "Bookmark",
  kanban: "Board", mail: "Mail", cal: "Calendar", chart: "Chart", zap: "Lightning", star: "Star", search: "Search",
};
/** What an action does, in words, for its checkbox. */
const SIDE_EFFECT_WORDS: Record<ActionInfo["sideEffect"], string> = { none: "Reads only", local: "Changes things", external: "Sends data out", destructive: "Deletes" };
// A save error about a field kept under "More options" (a step's field or action, an input's name or options) opens it.
const HIDDEN_FIELD_ERROR = /\b(steps?|inputs?|actions?)\b|not an action id/i;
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
  inputs: (RecipeInput & { optionsText?: string })[]; steps: StepDraft[];
}
const formOf = (r: Recipe): RecipeForm => ({
  title: r.title, description: r.description, icon: r.icon, category: r.category, mode: r.mode, prompt: r.prompt, picked: r.actions,
  inputs: r.inputs.map((i) => ({ ...i, optionsText: (i.options ?? []).join(", ") })),
  steps: r.steps.map((s) => ({ action: s.action, label: s.label ?? "", input: JSON.stringify(s.input ?? {}, null, 2), ...(s.ask ? { ask: true } : {}), ...(s.onFail ? { onFail: s.onFail } : {}), ...(s.each ? { each: s.each } : {}), ...(s.when ? { when: s.when } : {}), ...(s.action === BOT_TRIGGER ? { bot: botDraft(s.input) } : {}) })),
});

/** Ask, for the person choosing it. (`MODE_INFO` is also what the agent is told.) */
const ASK_HINT = "Changes inside Mini go ahead. The agent asks you before it sends something out or deletes it. A step that would do that is skipped.";
/** What can be written into the agent's text, with this recipe's own names. */
const puts = (inputs: readonly RecipeInput[], steps: number): string => {
  const first = inputs.find((i) => i.name.trim());
  return [...(first ? [`{{${first.name}}} puts in the answer to “${first.label.trim() || first.name}”`] : []), ...(steps ? ["{{steps.0.output.text}} puts in the text of step 1"] : []), "{{today}} puts in the date"].join(", ") + ".";
};

/**
 * `draft`: what the person had written before, over the recipe as saved. `onDraft` hears each change (null: as saved), and
 * `asking` shows the question whether to discard it.
 */
export function Editor({ recipe, draft, actions, routines = [], onClose, onSaved, onDeleted, onDraft, onHeld, asking, onKeep, idea, starter }: {
  recipe?: Recipe; draft?: RecipeForm; actions: ActionInfo[]; routines?: RoutineRow[]; onClose: () => void; onSaved: (r: Recipe) => void; onDeleted?: () => void;
  onDraft?: (form: RecipeForm | null) => void; onHeld?: (held: boolean) => void; asking?: boolean; onKeep?: () => void;
  /** `draft` is only a start Recipes gives (../forThing.ts), not the person's words: as with an idea, it is not kept until they change it. */
  starter?: boolean;
  /** `draft` is Mini's own suggestion (../ideas.ts), not the person's words: it is not kept as a draft until they change it. */
  idea?: IdeaNote;
}) {
  const base = recipe ?? BLANK;
  const failLab = useLab("labsStepRetry");
  const [saved] = useState(() => formOf(base));
  const [asSaved] = useState(() => JSON.stringify(idea || starter ? { ...formOf(base), ...draft } : formOf(base)));
  const [start] = useState<RecipeForm>(() => ({ ...formOf(base), ...draft }));
  const [title, setTitle] = useState(start.title);
  const [description, setDescription] = useState(start.description);
  const [icon, setIcon] = useState(start.icon);
  const [category, setCategory] = useState<Category>(start.category);
  const [mode, setMode] = useState<Mode>(start.mode);
  const currentMode = useRef(mode);
  const [inputs, setInputs] = useState(start.inputs);
  const inputRows = useEditedRows(inputs);
  // A removed input takes its button with it: focus goes to the one now in its place, or to Add input after the last.
  const inputGone = useRef<number>();
  useLayoutEffect(() => {
    const at = inputGone.current;
    inputGone.current = undefined;
    if (at === undefined || !focusFell()) return;
    const left = inputRows.ref.current?.querySelectorAll<HTMLElement>('button[aria-label^="Remove input "]') ?? [];
    (left[Math.min(at, left.length - 1)] ?? inputRows.ref.current?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
  }, [inputs]);
  // A pattern goes from the list when it is unticked.
  const checks = useRef<HTMLDivElement>(null);
  useKeepFocus(checks);
  const [prompt, setPrompt] = useState(start.prompt);
  const currentText = useRef({ title, description, prompt });
  const composingText = useRef(new Set<keyof typeof currentText.current>());
  const [isComposing, setIsComposing] = useState(false);
  const [picked, setPicked] = useState(start.picked);
  const list = useSteps(start.steps, () => currentText.current.prompt, (text) => setText("prompt", text));
  // A step added, taken out, duplicated or moved: the others make room or close up, and one that changes place travels there.
  useListMotion(list.box, list.keys, { selector: "[data-step]" });
  const steps = list.steps;
  // Simple first: a new recipe is a title, a line and what the agent should do. Inputs, steps, actions,
  // category and icon wait under "More options", open from the start when this recipe already uses them.
  const [moreOpen, setMoreOpen] = useState(() => start.inputs.length > 0 || start.steps.length > 0 || start.picked.length > 0
    || start.category !== BLANK.category || start.icon !== BLANK.icon);
  const form: RecipeForm = { title, description, icon, category, mode, prompt, picked, inputs, steps };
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
    setInputs(f.inputs); list.replace(f.steps); setPicked(f.picked); setError(null);
  };
  const applyVersion = (r: Recipe, name: string) => {
    if (pending.current || retired.current || composingText.current.size) return;
    const next = formOf(r);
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
  const byApp = useMemo(() => {
    const m = new Map<string, ActionInfo[]>();
    for (const a of [...actions.filter((a) => a.appId !== "dev.mini.recipes" && a.appId !== AGENT_APP), ...own.filter((o) => o.id !== QUESTION)]) m.set(a.appId, [...(m.get(a.appId) ?? []), a]);
    return [...m.entries()];
  }, [actions]);
  const patterns = picked.filter((p) => p.endsWith(".*") || !actions.some((a) => a.id === p) && !own.some((o) => o.id === p));
  const actionTitle = (id: string) => known.find((a) => a.id === id)?.title ?? id;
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
    const hasBotStep = steps.some((s) => s.bot);
    const parsedSteps: RecipeStep[] = steps.map((s, i) => {
      const when = whenOf(s, i, stepWords);
      if (s.bot) {
        const payload = { ...s.bot.extra, ...Object.fromEntries(s.bot.send.filter((n) => inputs.some((x) => x.name === n)).map((n) => [n, `{{${n}}}`])) };
        return { action: BOT_TRIGGER, input: { botId: s.bot.botId, ...(s.bot.botTitle ? { botTitle: s.bot.botTitle } : {}), event: s.bot.event.trim() || STEP_EVENT, ...(Object.keys(payload).length ? { payload } : {}) }, ...(s.label.trim() ? { label: s.label.trim() } : {}), ...(s.onFail ? { onFail: s.onFail } : {}), ...when };
      }
      const input = inputOf(s, i, stepWords);
<<<<<<< HEAD
      if (!allowed(picked, s.action)) throw new StepError(i, undefined, `${stepAt(i, stepWords.steps[i])}: tick this action under “Actions it may use” first.`);
      return { action: s.action, input, ...(s.label.trim() ? { label: s.label.trim() } : {}), ...(s.ask ? { ask: true } : {}), ...(s.onFail ? { onFail: s.onFail } : {}), ...(s.each?.trim() ? { each: s.each } : {}), ...when };
=======
      if (s.action === QUESTION) {
        try { cleanQuestion(input, i); } catch (e) { throw e instanceof QuestionError ? new StepError(i, e.key, e.message, { key: e.key, text: e.message }) : e; }
        return { action: QUESTION, input, ...(s.when ? { when: s.when } : {}) };
      }
      if (!stepAllowed(picked, s.action)) throw new StepError(i, undefined, `${stepAt(i, stepWords.steps[i])}: tick this action under “Actions it may use” first.`);
      return { action: s.action, input, ...(s.label.trim() ? { label: s.label.trim() } : {}), ...(s.ask ? { ask: true } : {}), ...(s.onFail ? { onFail: s.onFail } : {}), ...(s.each?.trim() ? { each: s.each } : {}), ...(s.when ? { when: s.when } : {}) };
>>>>>>> origin/main
    });
    const made = validateRecipe({
      ...base,
      ...currentText.current, icon, category, mode: currentMode.current,
      inputs: inputs.map(({ optionsText, ...i }) => ({ ...i, ...(i.type === "choice" ? { options: (optionsText ?? "").split(",").map((o) => o.trim()).filter(Boolean) } : { options: undefined }) })),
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

  const save = async () => {
    if (retired.current || pending.current || review.current || composingText.current.size) return;
    setError(null);
    let r: Recipe;
    try { r = build(); } catch (e) { setError((e as Error).message, e instanceof StepError ? e : undefined); return; }
    begin();
    try { const saved = await api.save(r); mini.ui.toast(recipe ? "Recipe saved" : "Recipe created"); onSaved(saved); } catch (e) { setError(explain(e)); } finally { end(); }
  };

  const addInput = () => setInputs(current => {
    if (current.length >= 8) return current;
    let next = current.length + 1;
    while (current.some(input => input.name === `input${next}`)) next++;
    return [...current, { name: `input${next}`, label: "", type: "text" }];
  });
  const setInput = (i: number, patch: Partial<RecipeInput & { optionsText?: string }>) => setInputs((c) => c.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const stepActions = picked.filter((p) => !p.endsWith(".*") && p !== BOT_TRIGGER);
  const stepWords = useWords(inputs, steps, actionTitle);

  // The questions are beside the sheet, not in it: inside, WebKit cuts them off at the sheet's edge.
  return (<>
    <Sheet title={recipe ? `Edit “${recipe.title}”` : "New recipe"} sub={recipe?.builtin ? "Built-in recipe: your changes apply to this workspace." : "A reusable task for your agent and apps."} width={540} onClose={close} label="Recipe editor"
      footer={<><span style={{ flex: 1 }} /><Button onClick={close} disabled={busy}>Cancel</Button><Button kind="primary" onClick={save} disabled={busy || isComposing}>{busy ? "Saving…" : "Save"}</Button></>}>
      {idea && <IdeaIntro note={idea} />}
      {older && (
        <div ref={noteRef} class="rc-older" role="status" tabIndex={-1}>
          <span><b>Earlier version: {older.name.charAt(0).toLowerCase() + older.name.slice(1)}.</b> Save to use it from now on.</span>
          <Button size="sm" disabled={busy} onClick={() => { fill(older.before); setUsing(null); noteRef.current?.parentElement?.querySelector("input")?.focus(); }}>Go back to what you had</Button>
        </div>
      )}
      <Field label="Title" value={title} disabled={busy} onInput={(v) => setText("title", v)} onCompositionStart={() => startComposition("title")} onCompositionEnd={value => finishComposition("title", value)} placeholder="Summarise this page into a note" />
      {recipe && title.trim() && title.trim() !== recipe.title && followers.length > 0 && <div class="rc-sub" role="status">{renamedWords(followers)}</div>}
      <Field label="Description" value={description} disabled={busy} onInput={(v) => setText("description", v)} onCompositionStart={() => startComposition("description")} onCompositionEnd={value => finishComposition("description", value)} placeholder="One line on what it does" />
      <div onCompositionStart={() => startComposition("prompt")} onCompositionEnd={event => {
        if (event.target instanceof HTMLTextAreaElement) finishComposition("prompt", event.target.value);
      }}>
        <TextArea label="What should the agent do?" value={prompt} disabled={busy} onInput={(v) => setText("prompt", v)} rows={6} placeholder="Read the page that is open and save a short summary as a note." />
      </div>
      {/* Only once there is something to put in: before that it is a line of code to somebody who has not asked for one. */}
      {(inputs.length > 0 || steps.length > 0) && <div class="rc-sub rc-puts">{puts(inputs, steps.length)}</div>}
      <PromptRefs prompt={prompt} words={stepWords} />
      <div>
        <div class="lbl">Mode</div>
        <Segmented<Mode> kind="choice" label="Mode" value={mode} onChange={changeMode} items={(["read", "ask", "full"] as Mode[]).map((m) => ({ value: m, label: MODE_INFO[m].label }))} />
        <div class="hint">{mode === "ask" ? ASK_HINT : MODE_INFO[mode].sub}</div>
      </div>
      <details class="rc-more" open={moreOpen} onToggle={(e) => setMoreOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>More options · inputs, steps, actions it may use, category and icon</summary>
        <div class="rc-more-body">
        <div class="rc-two">
          <Select<Category> label="Category" value={category} onChange={setCategory} options={[{ value: "notes", label: "Notes" }, { value: "browser", label: "Browser" }, { value: "developer", label: "Developer" }, { value: "team", label: "Team" }, { value: "other", label: "Other" }]} />
          <div>
            <div class="lbl">Icon</div>
            <IconChoice value={icon} onChange={setIcon} />
          </div>
        </div>
        <div ref={inputRows.ref} class="rc-group">
          <div style={{ display: "flex", alignItems: "center" }}><span class="cap" style={{ flex: 1 }}>Inputs</span><Button size="sm" icon="plus" onClick={addInput} disabled={inputs.length >= 8}>Add input</Button></div>
          {inputs.length === 0 && <div class="rc-sub">No inputs: it runs as is.</div>}
          {inputs.map((i, n) => (
            <div key={n} data-flip-key={inputRows.ids[n]} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
              <div class="rc-edit-row">
                <Field label="Name" value={i.name} onInput={(v) => setInput(n, { name: v })} mono />
                <Field label="Label" value={i.label} onInput={(v) => setInput(n, { label: v })} />
                <Select<InputType> label="Type" value={i.type} onChange={(v) => setInput(n, { type: v })} options={[{ value: "text", label: "Text" }, { value: "url", label: "Web address" }, { value: "choice", label: "Choice" }, { value: "path", label: "File path" }, { value: "note", label: "Note" }, { value: "folder", label: "Folder" }, { value: "task", label: "Board task" }, { value: "event", label: "Event" }]} />
                <IconButton icon="trash" label={`Remove input ${i.name}`} onClick={() => { inputGone.current = n; setInputs((c) => c.filter(row => row !== i)); }} />
              </div>
              {i.type === "choice" && <Field label="Options (comma separated)" value={i.optionsText ?? ""} onInput={(v) => setInput(n, { optionsText: v })} />}
              <Checkbox checked={!!i.required} onChange={(v) => setInput(n, { required: v })} label="Required" />
              {i.type === "text" && <Checkbox checked={!!i.multiline} onChange={(v) => setInput(n, { multiline: v ? true : undefined })} label="Several lines" />}
            </div>
          ))}
        </div>

        <div class="rc-group">
          <span class="cap">Actions it may use</span>
          <div class="rc-sub">Tick what it may do. It can do nothing else.{patterns.some((p) => p.endsWith(".*")) ? " A line that says “All” also covers what the app learns later. Untick one action it covers, and only the ones ticked now stay." : ""}</div>
          <div ref={checks} class="rc-checks">
            {byApp.map(([app, list]) => (
              <div key={app} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
                <div class="rc-sub" style={{ display: "flex", gap: "var(--sp-15)", alignItems: "center" }}><Icon name={appInfo(app).icon} size={12} />{list[0]?.appName ?? appInfo(app).name}</div>
                {list.map((a) => <div key={a.id} title={a.id}><Checkbox checked={allowed(picked, a.id)} label={a.title} sub={SIDE_EFFECT_WORDS[a.sideEffect] ?? a.sideEffect} onChange={(v) => setPicked((c) => setAllowedAction(c, a.id, v, [...known.map((x) => x.id), ...steps.map((x) => x.action)]))} /></div>)}
              </div>
            ))}
            {patterns.map((p) => <div key={p} title={p}><Checkbox checked label={patternLabel(p)} sub={actions.some((a) => allowed([p], a.id)) ? undefined : "Not installed"} onChange={() => setPicked((c) => c.filter((x) => x !== p))} /></div>)}
          </div>
        </div>

        <div class="rc-group" ref={list.box}>
          <div class="rc-steps-head"><span class="cap">Steps (run first, in order)</span><span data-add><Button size="sm" icon="agent" onClick={() => list.add({ action: BOT_TRIGGER, label: "", input: "{}", bot: { botId: "", botTitle: "", event: STEP_EVENT, send: [], extra: {} } })} disabled={steps.length >= 10}>Add Bot trigger</Button><Button size="sm" icon="hand" onClick={() => list.add({ action: QUESTION, label: "", input: JSON.stringify({ question: "", kind: "words" }) })} disabled={steps.length >= 10}>Add question</Button><Button size="sm" icon="plus" onClick={() => list.add({ action: stepActions[0] ?? "", label: "", input: "{}" })} disabled={!stepActions.length || steps.length >= 10}>Add step</Button></span></div>
          {steps.length === 0 && <div class="rc-sub">{stepActions.length ? "No steps: the agent does everything." : "Pick actions above to add steps."}</div>}
          {steps.map((s, n) => (
            <StepCard key={list.keys[n]} list={list} at={n} words={stepWords} actions={known} choices={stepActions} title={actionTitle} inputs={inputs} error={stepError?.at === n ? stepError : undefined}>
<<<<<<< HEAD
              {failLab && <StepFail n={n + 1} action={s.action} actions={known} value={s.onFail} onChange={(onFail) => list.patch(list.keys[n] ?? "", { onFail })} />}
              <StepMore n={n + 1} steps={steps} words={stepWords} actions={known} bot={!!s.bot} problem={stepError?.at === n ? stepError.field : undefined} onChange={(patch) => list.patch(list.keys[n] ?? "", patch)} />
=======
              {failLab && s.action !== QUESTION && <StepFail n={n + 1} action={s.action} actions={known} value={s.onFail} onChange={(onFail) => list.patch(list.keys[n] ?? "", { onFail })} />}
              <StepMore n={n + 1} steps={steps} inputs={inputs} actions={known} bot={!!s.bot || s.action === QUESTION} onChange={(patch) => list.patch(list.keys[n] ?? "", patch)} />
>>>>>>> origin/main
            </StepCard>
          ))}
          <div class="sr-only" role="status">{list.said}</div>
        </div>

        </div>
      </details>

      {recipe && <EarlierVersions recipe={recipe} disabled={busy || isComposing} onUse={applyVersion} />}
      {error && <div class="rc-err" role="alert">{error}</div>}
      {deletable && <div><Button icon="trash" kind="danger" onClick={() => { if (!retired.current && !pending.current && !review.current) { const token = Symbol(); review.current = token; setConfirmDelete(token); } }} disabled={busy}>Delete recipe</Button></div>}
    </Sheet>
      {asking && changed && (
        <Dialog title={recipe ? `Discard your changes to “${recipe.title}”?` : "Discard this new recipe?"} width={420} onClose={() => onKeep?.()}
          sub="What you wrote has not been saved. If you discard it, it is gone."
          footer={<><Button onClick={() => onKeep?.()}>Keep writing</Button><Button kind="danger" icon="trash" onClick={close} disabled={busy}>{recipe ? "Discard changes" : "Discard recipe"}</Button></>} />
      )}
      {confirmDelete && deletable && (
        <Dialog title="Delete this recipe?" width={420} onClose={cancelDelete}
          sub={`"${deletable.title}" goes to Recently deleted, under More, where you can put it back for ${KEPT_DAYS} days.${dependants ? ` ${dependants === 1 ? "The routine that runs it is paused and keeps its history." : `The ${dependants} routines that run it are paused and keep their history.`}` : ""}${followers.length ? ` ${goneWords(followers)}` : ""}`}
          footer={<><Button onClick={cancelDelete} disabled={busy}>Cancel</Button><Button kind="danger" icon="trash" onClick={remove} disabled={busy}>Delete recipe</Button></>} />
      )}
  </>);
}

/** The icon of a recipe: one choice among a few, so one Tab stop whose arrow keys choose, as the kit's Segmented does. */
function IconChoice({ value, onChange }: { value: string; onChange: (icon: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const items = ICONS.map((n) => ({ value: n }));
  const stop = ICONS.includes(value) ? value : ICONS[0];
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
