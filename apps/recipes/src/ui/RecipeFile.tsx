// "Share a recipe as a file" (Labs, `labsRecipeFile`): More in a recipe's sheet saves it as a file, and More in the header,
// or a drop on the gallery, opens one. A file is only shown (../recipeFile.ts) until the person presses Add recipe, which
// keeps it as a new recipe of theirs. Nothing here runs a recipe or puts one on a schedule.
import { Button, Checkbox, Dialog, ErrorNote, Icon, Sheet, Spinner } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { type Recipe, type RecipeInput, type Routine, BUILTIN, MODE_INFO, appInfo, describeSchedule, deviceTzOffset, stepName } from "../core";
import { type OpenedRecipe, type RecipeReview, type ReviewApp, type ReviewDoes, type ReviewUse, DOES_WORDS, FILE_ENDING, MAX_FILE_BYTES, fileDefaults, makeRecipeFile, readRecipeFile, recipeToAdd, reviewRecipe, routinesToAdd, routineValues, shareableRoutinesOf, stepRows } from "../recipeFile";
import { isLong } from "../readable";
import { api, explain } from "./api";
import { BotPicker } from "./BotPicker";
import { LongText } from "./Readable";
import { useLab } from "./useLab";

/** Hand the person a text file to save. False when this frame cannot. */
function download(name: string, text: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch { return false; }
}

const Text = ({ text }: { text: string }) => (text.trim() === "" ? <span class="rv-quiet">Nothing</span> : isLong(text) ? <LongText text={text} shown /> : <span class="rv-text">{text}</span>);

function Rows({ rows }: { rows: { label: string; value: string }[] }) {
  return <dl class="rv-rows">{rows.map((r, i) => <div key={i} class="rv-row"><dt>{r.label}</dt><dd><Text text={r.value} /></dd></div>)}</dl>;
}

/** A text shown whole, as tall as it is: with a scroll of its own, the end of it would be easy to miss. */
const Prompt = ({ text }: { text: string }) => <section class="rc-prompt rf-prompt" aria-label="What the agent is asked">{text}</section>;

const Uses = ({ list }: { list: ReviewUse[] }) => <ul class="rf-list">{list.map((u) => <li key={u.id}><span class="rv-text" title={u.id}>{u.title}</span> <span class={u.here ? "rc-sub" : "rf-away"}>{u.sub}</span></li>)}</ul>;

/** What an input of the recipe holds or takes, everything the file says of it. */
const inputSays = (i: RecipeInput): string => [
  i.default ? `Filled in with: ${i.default}` : i.type === "choice" ? "" : i.type === "note" || i.type === "folder" || i.type === "task" ? `You choose a ${i.type}` : i.type === "event" ? "You choose an event" : "You fill it in",
  i.type === "choice" ? `One of: ${(i.options ?? []).join(", ")}` : "",
  i.placeholder ? `Hint: ${i.placeholder}` : "",
].filter(Boolean).join("\n");

// ---------------------------------------------------------------- saving one

/** "Save as a file…" for the More menu of a recipe's sheet: `save` opens its dialog, which is drawn beside the sheet (inside it, the sheet would clip it). */
export function useRecipeFileMore(recipe: Recipe, routines?: readonly Routine[]): { on: boolean; save: () => void; dialog: ComponentChildren } {
  const on = useLab("labsRecipeFile");
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (!on) setSaving(false); }, [on]);
  return { on, save: () => setSaving(true), dialog: on && saving ? <SaveFile recipe={recipe} routines={routines} onClose={() => setSaving(false)} /> : null };
}

/** The values that would go along with a recipe, or those in `values`, and whether they do. Nothing when there are none. */
export function FilledIn({ recipe, values = fileDefaults(recipe), title = "Values already filled in", keep, onKeep, label, sub }: { recipe: Recipe; values?: { label: string; value: string }[]; title?: string; keep: boolean; onKeep: (v: boolean) => void; label: string; sub: string }) {
  return values.length === 0 ? null : (
    <div class="rc-group">
      <div class="lbl rf-lbl">{title}</div>
      <Rows rows={values} />
      <Checkbox checked={keep} onChange={onKeep} label={label} sub={sub} />
    </div>
  );
}

export const LeftOut = ({ left }: { left: string[] }) => (left.length === 0 ? null : (
  <div>
    <div class="lbl">Left out</div>
    <ul class="rf-list">{left.map((s) => <li key={s}>{s}</li>)}</ul>
  </div>
));

function SaveFile({ recipe, routines, onClose }: { recipe: Recipe; routines?: readonly Routine[]; onClose: () => void }) {
  const recipeRoutines = shareableRoutinesOf(recipe, routines);
  const [keep, setKeep] = useState(true);
  const [keepRoutines, setKeepRoutines] = useState(true);
  const typed = keepRoutines ? routineValues(recipe, recipeRoutines) : [];
  const [keepTyped, setKeepTyped] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const file = makeRecipeFile(recipe, { defaults: keep, routines: keepRoutines ? recipeRoutines : [], routineValues: keepTyped });
  const stays = typed.length > 0 || fileDefaults(recipe).length > 0 ? "Past runs stay in Mini, and so does what you typed unless you tick it below." : "Past runs and what you typed stay in Mini.";
  const shared = JSON.parse(file.text).recipe as Recipe;
  const save = () => {
    if (!download(file.name, file.text)) { setError("This recipe could not be saved as a file here."); return; }
    mini.ui.toast(`Saved as “${file.name}”`);
    onClose();
  };
  return (
    <Dialog title={`Save “${recipe.title}” as a file`} label="Save as a file" width={460} onClose={onClose}
      sub={recipeRoutines.length > 0 ? `${stays} Included routines arrive paused.` : stays}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" icon="download" onClick={save}>Save file</Button></>}>
      <div class="rf">
        <FilledIn recipe={recipe} keep={keep} onKeep={setKeep} label="Put these values in the file" sub="Anyone who has the file can read them." />
        {recipeRoutines.length > 0 && (
          <div class="rc-group">
            <div class="lbl rf-lbl">Routines to include</div>
            <Rows rows={recipeRoutines.map((r) => ({ label: r.label, value: describeSchedule(r.schedule) }))} />
            <Checkbox checked={keepRoutines} onChange={setKeepRoutines} label="Include schedules and routines" sub="They arrive paused until the person turns them on." />
          </div>
        )}
        <FilledIn recipe={recipe} values={typed} title="Values typed into its routines" keep={keepTyped} onKeep={setKeepTyped} label="Put the values of its routines in the file" sub="Anyone who has the file can read them." />
        <LeftOut left={file.left} />
        <details class="rc-more">
          <summary>See what else goes in</summary>
          <div class="rc-more-body">
            {shared.suggested && <div class="rf-part"><div class="pr-cap">Suggested schedule</div><div class="rv-text">{describeSchedule(shared.suggested)}</div></div>}
            {shared.steps.map((s, i) => {
              const rows = stepRows(s.input);
              return <div key={i} class="rf-part"><div class="pr-cap">{i + 1}. {stepName(s)}</div>{rows.length ? <Rows rows={rows} /> : <span class="rc-sub">No details.</span>}</div>;
            })}
            {shared.prompt.trim() && <div class="rf-part"><div class="pr-cap">What the agent is asked</div><Prompt text={shared.prompt} /></div>}
          </div>
        </details>
        {error && <div class="rc-err" role="alert">{error}</div>}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- opening one

export interface RecipeFiles {
  on: boolean;
  /** A file is being looked over. */
  open: boolean;
  /** Ask for a file. */
  choose: () => void;
  /** For the area a file can be dropped on; nothing with the lab off. */
  drop: Pick<JSX.HTMLAttributes<HTMLDivElement>, "onDragOver" | "onDragLeave" | "onDrop">;
  view: ComponentChildren;
}

const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes("Files");

/** `ready`: the gallery is what is on screen, so a dropped file is meant for it. */
export function useRecipeFiles({ ready, recipes, onAdded }: { ready: boolean; recipes: readonly Recipe[]; onAdded: (r: Recipe) => void }): RecipeFiles {
  const on = useLab("labsRecipeFile");
  const input = useRef<HTMLInputElement>(null);
  const [opened, setOpened] = useState<{ file: OpenedRecipe; n: number } | null>(null);
  const [over, setOver] = useState(false);
  const turn = useRef(0);
  const live = useRef(on);
  live.current = on;
  useEffect(() => {
    if (on) return;
    turn.current++; // a file still being read belongs to nobody
    setOpened(null);
    setOver(false);
  }, [on]);

  const read = async (f: File) => {
    const n = ++turn.current;
    try {
      if (f.size > MAX_FILE_BYTES) throw new Error("This file is too big to be a recipe.");
      const text = await f.text().catch(() => { throw new Error("This file could not be read."); });
      if (n !== turn.current || !live.current) return;
      setOpened({ file: readRecipeFile(text), n });
    } catch (e) {
      if (n === turn.current && live.current) mini.ui.toastError((e as Error).message);
    }
  };
  const drop: RecipeFiles["drop"] = !on ? {} : {
    onDragOver: (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); // also when it is not ready: a file let go here must never replace the view
      if (e.dataTransfer) e.dataTransfer.dropEffect = ready ? "copy" : "none";
      if (ready && !over) setOver(true);
    },
    onDragLeave: (e) => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setOver(false); },
    onDrop: (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setOver(false);
      const files = e.dataTransfer?.files;
      if (!ready || !files?.length) return;
      if (files.length > 1) { mini.ui.toastError("Open one recipe file at a time."); return; }
      void read(files[0] as File);
    },
  };
  return {
    on, open: on && opened !== null, drop,
    choose: () => input.current?.click(),
    view: !on ? null : (
      <>
        <input ref={input} type="file" accept={`${FILE_ENDING},.json,application/json`} hidden aria-hidden="true" tabIndex={-1} onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = ""; // the same file can be chosen again
          if (f) void read(f);
        }} />
        {over && <div class="rf-drop" role="status"><Icon name="upload" size={16} />Let go to open this recipe file</div>}
        {opened && <ReviewSheet key={opened.n} opened={opened.file} recipes={recipes} onClose={() => setOpened(null)} onAdded={(r) => { setOpened(null); onAdded(r); }} />}
      </>
    ),
  };
}

const DOES_ICON: Record<ReviewDoes, string> = { none: "eye", claims: "eye", local: "edit", external: "send", destructive: "trash", bot: "agent", question: "hand", unknown: "warn", missing: "warn" };

function AppRow({ app }: { app: ReviewApp }) {
  return (
    <div class="rc-app">
      <span class="rc-tile"><Icon name={appInfo(app.id).icon} size={14} /></span>
      <span class="grow rv-text" title={app.id}>{app.name}</span>
      <span class={app.here ? "rc-sub" : "rf-away"}>{app.here ? "Here" : "Not here"}</span>
    </div>
  );
}

type PickedBots = Record<number, { id: string; title: string }>;
export interface Reviewing {
  review: RecipeReview | "checking" | "failed";
  retry: () => void;
  bots: PickedBots;
  pick: (step: number, id: string, title: string) => void;
}

/** What each step can do is read fresh from the host for this recipe, and again in another workspace. `start`: Bots already picked. */
export function useReview(recipe: Recipe, start?: PickedBots): Reviewing {
  const [review, setReview] = useState<Reviewing["review"]>("checking");
  const [attempt, setAttempt] = useState(0);
  const [bots, setBots] = useState<PickedBots>({});
  useEffect(() => {
    let live = true;
    setReview("checking");
    setBots(start ?? {});
    api.actions({ verified: true }).then((list) => { if (live) setReview(list.length ? reviewRecipe(recipe, list) : "failed"); }, () => { if (live) setReview("failed"); });
    return () => { live = false; };
  }, [recipe, attempt]);
  useEffect(() => mini.on("context", () => setAttempt((n) => n + 1)), []);
  return { review, bots, retry: () => setAttempt((n) => n + 1), pick: (step, id, title) => setBots((b) => ({ ...b, [step]: { id, title } })) };
}

/** What a recipe came in, for the sentences about it. */
export interface CameIn { it: string; any: string; /** What waits until its steps are checked. */ waits?: string }
const FILE: CameIn = { it: "The file", any: "A file" };

/** Everything a recipe from somewhere else would do. `pick`: the person can choose the Bots it starts. */
export function ReviewBody({ opened, reviewing, came, pick }: { opened: OpenedRecipe; reviewing: Reviewing; came: CameIn; pick?: (step: number, id: string, title: string) => void }) {
  const { recipe } = opened;
  const { review, retry, bots } = reviewing;
  return (
    <>
      {opened.hadHidden && <div class="rf-note"><Icon name="warn" size={14} /><span>{came.it} held characters that can’t be seen. They were taken out, so what you read here is all there is.</span></div>}
      {review === "checking" && <div class="rf-note quiet" role="status"><Spinner size={12} /><span>Checking what its steps can do…</span></div>}
      {review === "failed" && <><ErrorNote error={`Couldn’t check what this recipe’s steps can do, so it can’t be ${came.waits ?? "added"} yet.`} /><div><Button icon="refresh" onClick={retry}>Try again</Button></div></>}
      {typeof review !== "string" && <>
        {review.steps.length > 0 && (
          <section aria-label="What it does">
            <div class="lbl">What it does</div>
            <ol class="pr-steps">
              {review.steps.map((s, i) => (
                <li key={i} class="pr-step" data-does={s.does}>
                  <div class="pr-head"><Icon name={DOES_ICON[s.does]} size={12} /><span class="pr-name"><span class="rc-sub">{i + 1}.</span> <span title={s.action}>{s.title}</span></span></div>
                  <div class="rf-does">{[DOES_WORDS[s.does], ...s.notes].join(". ")}.</div>
                  {s.called && <div class="rc-sub rv-text">{came.it} calls it “{s.called}”.</div>}
                  {pick && opened.bots.includes(i) && <BotPicker label={`Step ${i + 1}: Bot to start`} value={bots[i]?.id ?? ""} savedTitle={bots[i]?.title} onChange={(id, title) => pick(i, id, title)} />}
                  {s.rows.length > 0 && <div class="pr-body"><div class="pr-cap">What it uses</div><Rows rows={s.rows} /></div>}
                </li>
              ))}
            </ol>
          </section>
        )}
        {review.agent && (
          <section class="rf-part" aria-label="The agent part">
            <div class="lbl rf-lbl">{review.steps.length ? "Then Mini’s agent is asked" : "Mini’s agent is asked"}</div>
            <Prompt text={recipe.prompt} />
            {review.agent.length === 0
              ? <div class="rf-away">{came.it} doesn’t limit what the agent may use. Your own rules still hold.</div>
              : <details class="rc-more" open><summary>What the agent may use ({review.agent.length})</summary><Uses list={review.agent} /></details>}
          </section>
        )}
        {review.spare.length > 0 && (
          <section class="rf-part" aria-label="Also on its list of actions">
            <div class="lbl rf-lbl">Also on its list of actions</div>
            <div class="rc-sub">No step uses these. The agent could, if you add something for it to do.</div>
            <Uses list={review.spare} />
          </section>
        )}
        {recipe.inputs.length > 0 && (
          <section aria-label="What it asks you for">
            <div class="lbl">What it asks you for</div>
            <Rows rows={recipe.inputs.map((i) => ({ label: `${i.label}${i.required ? "" : " (optional)"}`, value: inputSays(i) }))} />
          </section>
        )}
        {(recipe.suggested || opened.routines.length > 0) && (
          <section aria-label="Schedules">
            <div class="lbl">Schedules</div>
            {recipe.suggested && <div class="rc-sub">Suggested schedule: {describeSchedule(recipe.suggested)}</div>}
            {opened.routines.length > 0 && (
              <>
                <Rows rows={opened.routines.map((r) => ({ label: r.label, value: describeSchedule(r.schedule) }))} />
                <div class="rc-sub">Included routines arrive paused until you turn them on.</div>
              </>
            )}
          </section>
        )}
        {review.apps.length > 0 && (
          <section aria-label="Apps it needs">
            <div class="lbl">Apps it needs</div>
            <div class="rc-apps">{review.apps.map((a) => <AppRow key={a.id} app={a} />)}</div>
          </section>
        )}
        <section aria-label="Mode">
          <div class="lbl">{MODE_INFO[recipe.mode].label}</div>
          <div class="rc-sub">{MODE_INFO[recipe.mode].sub}</div>
          {opened.askedFull && <div class="rf-note"><Icon name="shield" size={14} /><span>{came.it} asked for “Run every step”. {came.any} never gets that, so it comes in as “Make changes in Mini”. You can change it in Edit once it is yours.</span></div>}
        </section>
      </>}
    </>
  );
}

/** A recipe as teammates will read it. It can go to them once this has been shown (`onReady`). */
export function WhatGoes({ opened, came, onReady }: { opened: OpenedRecipe; came: CameIn; onReady: (ready: boolean) => void }) {
  // Drawn anew when the recipe changes; the values going along or not changes nothing that a step can do.
  const [first] = useState(opened.recipe);
  const reviewing = useReview(first);
  const ready = typeof reviewing.review !== "string";
  useEffect(() => { onReady(ready); return () => onReady(false); }, [ready]);
  return (
    <section class="rf rt-goes" aria-label="What teammates see">
      <h3 class="rt-goes-t">What teammates see</h3>
      {opened.recipe.description && <div class="rv-text" dir="auto">{opened.recipe.description}</div>}
      <ReviewBody opened={opened} reviewing={reviewing} came={came} />
    </section>
  );
}

/** Everything the file would do, before anything is kept. */
function ReviewSheet({ opened, recipes, onClose, onAdded }: { opened: OpenedRecipe; recipes: readonly Recipe[]; onClose: () => void; onAdded: (r: Recipe) => void }) {
  const { recipe } = opened;
  const reviewing = useReview(recipe);
  const { review, bots } = reviewing;
  const [addRoutines, setAddRoutines] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const adding = useRef(false);
  const gone = useRef(false);
  useEffect(() => () => { gone.current = true; }, []);

  const close = () => { if (!adding.current) onClose(); };
  const add = async () => {
    if (adding.current || typeof review === "string") return;
    setError(null);
    let mine: Recipe;
    try { mine = recipeToAdd(opened, new Set([...recipes, ...BUILTIN].map((r) => r.id)), bots, review.apps); } catch (e) { setError((e as Error).message); return; }
    adding.current = true;
    setBusy(true);
    try {
      const saved = await api.save(mine);
      let addedRoutines = 0;
      if (addRoutines && opened.routines.length > 0) {
        const tz = deviceTzOffset();
        for (const rt of routinesToAdd(opened, saved, tz)) {
          await api.saveRoutine(rt).then(() => { addedRoutines++; }, () => {});
        }
      }
      if (gone.current) return;
      mini.ui.toast(addedRoutines > 0
        ? `Added “${saved.title}” with ${addedRoutines === 1 ? "1 paused routine" : `${addedRoutines} paused routines`}`
        : `Added “${saved.title}” to your recipes`);
      onAdded(saved);
    } catch (e) { if (!gone.current) setError(explain(e)); } finally { adding.current = false; if (!gone.current) setBusy(false); }
  };

  const ready = typeof review !== "string";
  const twin = recipes.some((r) => r.title.trim().toLowerCase() === recipe.title.toLowerCase());
  return (
    <Sheet title={recipe.title} sub="From a file. Nothing is kept or run until you add it." width={540} onClose={close} label="Look over a recipe from a file"
      footer={<><span style={{ flex: 1 }} /><Button onClick={close} disabled={busy}>Cancel</Button><Button kind="primary" icon="plus" onClick={() => void add()} disabled={busy || !ready}>{busy ? "Adding…" : "Add recipe"}</Button></>}>
      <div class="rf">
        {recipe.description && <div class="rv-text">{recipe.description}</div>}
        {twin && <div class="rc-sub">You already have a recipe with this name. This one is added beside it.</div>}
        <ReviewBody opened={opened} reviewing={reviewing} came={FILE} pick={(...bot) => { setError(null); reviewing.pick(...bot); }} />
        {ready && opened.routines.length > 0 && (
          <Checkbox checked={addRoutines} onChange={setAddRoutines}
            label={opened.routines.length === 1 ? "Add this routine (paused)" : `Add these ${opened.routines.length} routines (paused)`}
            sub="Nothing runs until you turn it on in Routines." />
        )}
        {error && <div class="rc-err" role="alert">{error}</div>}
      </div>
    </Sheet>
  );
}
