// Making a bot: one guided flow in four steps (Start, Identity, Behaviour, First words) with the bot's empty chat
// beside it as a live preview, drawn by the same component the real chat uses. Only the name is required. A template,
// the person's typing and a drafted description all write to one form state (`draft.ts`); nothing is saved until
// "Create bot". A description can draft the fields and the instructions can be written with one model call each; a
// call that fails says so in one sentence and leaves the form as it was.
import { Button, Dialog, Radio, Segmented, Select, Sheet, Tabs, useFieldId, useSettle, SETTLE_SM } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { DESCRIPTION_MAX, type DraftedBot } from "../../core/bot-drafting";
import { BOT_LIMITS } from "../../core/bot-limits";
import type { BotPersonaPreset, Mode } from "../../core/types";
import { MODE_CHOICES, newBotSeed } from "../bot";
import { BotLookFace } from "../BotFace";
import { toastError } from "../common";
import type { Controller, UiState } from "../controller";
import { readBotPicture } from "../images";
import { Advanced } from "./Advanced";
import { BotFirstWordsFields, BotWhoFields } from "./IdentityFields";
import { ScopePicker } from "./ScopePicker";
import { BotWelcome } from "./Thread";
import { BotNameTaken, createBotFromDraft, errText } from "./actions";
import { BLANK_TEMPLATE, type BotDraft, DRAFT_BOT_ID, type DraftField, type DraftPatch, draftBot, draftProblem, editDraft, fillDraft, newDraft, pickTemplate, takenHues, templateChoices, templateSeed, wantsDrawing } from "./draft";
import { type AskFirst, useAskFirst } from "./useAskFirst";
import { PERSONAS, TRIAGE_HINT, botModelOptions } from "./options";

type Step = "start" | "identity" | "behaviour" | "first";
const STEPS: { value: Step; label: string }[] = [
  { value: "start", label: "Start" },
  { value: "identity", label: "Identity" },
  { value: "behaviour", label: "Behaviour" },
  { value: "first", label: "First words" },
];

/** What a drafted field is called in a sentence. */
const FIELD_WORDS: Record<DraftField, string> = { name: "name", tagline: "tagline", role: "role", instructions: "instructions", persona: "tone", mode: "mode", scopes: "access", greeting: "greeting", starters: "starters" };
const DRAFTED: readonly (keyof DraftedBot)[] = ["name", "tagline", "role", "instructions", "greeting", "starters"];
const TONES: { value: BotPersonaPreset | ""; label: string }[] = [{ value: "", label: "Default" }, ...PERSONAS.filter((p) => p.value !== "custom")];
const FULL_ACCESS = { value: "full" as Mode, label: "Make changes in Mini", sub: "Goes ahead inside Mini. Still asks before anything leaves Mini or is deleted." };

/** "a, b and c". */
const listed = (words: readonly string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`);

/** What a draft did, kept so the fields the person had typed can still be replaced if they ask. */
interface DraftNote { filled: string[]; left: string[]; kept: DraftField[]; value: DraftedBot }

/**
 * The form and its preview. `template` is where it starts, and a later change to it is the same as picking that template
 * in the form (what was typed stays); `onTemplate` hears which one the draft is on.
 */
export function BotCreate({ c, s, template, onTemplate, onCreated, onCancel, hold }: { /** Told whether something was written that would be lost. */ hold?: AskFirst["hold"]; c: Controller; s: UiState; template?: string | undefined; onTemplate?: ((id: string) => void) | undefined; onCreated: (id: string) => void; onCancel: () => void }) {
  // The hues the bots that exist wear: a new bot's face (its own, a template's, a shuffle) is kept apart from them.
  const hues = takenHues(s.convs.filter((x) => x.bot));
  const [d, setD] = useState<BotDraft>(() => (template ? pickTemplate(newDraft(newBotSeed(), hues), template, hues) : newDraft(newBotSeed(), hues)));
  const [step, setStep] = useState<Step>("start");
  // Another step picked: its fields settle into place (the step body stays, so the Tabs and preview do not move).
  const stepBody = useRef<HTMLDivElement>(null);
  useSettle(stepBody, step, SETTLE_SM);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const creating = useRef(false);
  const [taken, setTaken] = useState<BotNameTaken | undefined>();
  const reviewedConflict = useRef<BotNameTaken>();
  const dismissConflict = () => { reviewedConflict.current = undefined; setTaken(undefined); };
  const [picture, setPicture] = useState<{ file?: Blob; src: string } | undefined>();
  // "Describe your bot"
  const [about, setAbout] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [note, setNote] = useState<DraftNote | undefined>();
  /** The description that was last tried, whether or not a draft came of it. */
  const [tried, setTried] = useState("");
  // "Write the instructions for me"
  const [goal, setGoal] = useState("");
  const [writing, setWriting] = useState(false);
  const [proposal, setProposal] = useState<string | undefined>();
  const call = useRef<AbortController | undefined>(undefined);
  const begun = !!(d.edited.length || about.trim() || goal.trim() || picture);
  useEffect(() => { hold?.(begun); return () => hold?.(false); }, [begun]);
  const latest = useRef(d);
  latest.current = d;
  const alive = useRef(true);
  const templates = useRef<HTMLDivElement>(null);
  const id = useFieldId("bot-create");
  useEffect(() => () => { alive.current = false; call.current?.abort(); }, []);

  const edit = (patch: DraftPatch) => { setD((x) => editDraft(x, patch, hues)); setError(""); };
  const pick = (tid: string) => { setD((x) => pickTemplate(x, tid, hues)); setError(""); };
  useEffect(() => { if (template && template !== latest.current.template) pick(template); }, [template]);
  useEffect(() => { onTemplate?.(d.template); }, [d.template]);
  const at = STEPS.findIndex((x) => x.value === step);
  // Each template name once; the one the draft is on is the one listed under its name.
  const choices = templateChoices(d.template);
  const focus = (field: string) => requestAnimationFrame(() => document.getElementById(`${id}-${field}`)?.focus());

  const onTemplateKey = (e: KeyboardEvent) => {
    const move = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!move) return;
    e.preventDefault();
    const i = Math.max(0, choices.findIndex((t) => t.id === d.template));
    const next = choices[(i + move + choices.length) % choices.length];
    if (!next) return;
    pick(next.id);
    requestAnimationFrame(() => templates.current?.querySelector<HTMLElement>(`[data-template="${next.id}"]`)?.focus());
  };

  /** One model call at a time; a second press of the same button stops it. */
  const ask = async <T,>(setGoing: (on: boolean) => void, run: (signal: AbortSignal) => Promise<{ ok: true; value: T; left: string[] } | { ok: false; message: string }>, done: (value: T, left: string[]) => void) => {
    if (call.current) { call.current.abort(); return; }
    const ac = new AbortController();
    call.current = ac;
    setGoing(true);
    setError("");
    try {
      const out = await run(ac.signal);
      if (!alive.current) return;
      if (out.ok) done(out.value, out.left);
      else setError(out.message);
    } catch (e) {
      if (alive.current) setError(`The draft did not arrive: ${errText(e)}. Nothing was changed.`);
    } finally {
      call.current = undefined;
      if (alive.current) setGoing(false);
    }
  };

  // What was written here is no use to the bot until it is drafted from. Next drafts from it first, or the words were left behind.
  const undrafted = step === "start" && s.models.length > 0 && !!about.trim() && about.trim() !== tried && !drafting;
  // Everything a bot needs is here already (a template was picked, or a draft filled it in): it can be made from the first step.
  const ready = !undrafted && !drafting && (d.template !== BLANK_TEMPLATE || !!note) && !draftProblem(d);
  const draftIt = (then?: () => void) => {
    setTried(about.trim());
    return ask(setDrafting, (signal) => c.draftBot(about, { ...(d.model ? { model: d.model } : {}), signal }), (value, left) => {
      const out = fillDraft(latest.current, value);
      setD(out.draft);
      setNote({ filled: DRAFTED.filter((k) => value[k] !== undefined && !out.kept.includes(k)).map((k) => FIELD_WORDS[k]), left, kept: out.kept, value });
      then?.();
    });
  };
  const replaceTyped = () => {
    if (!note) return;
    setD((x) => fillDraft(x, note.value, true).draft);
    setNote({ ...note, filled: DRAFTED.filter((k) => note.value[k] !== undefined).map((k) => FIELD_WORDS[k]), kept: [] });
  };

  // A role nobody chose says nothing about what to write.
  const ownRole = d.template !== BLANK_TEMPLATE || d.edited.includes("role") ? d.role : "";
  const writeIt = () => ask(setWriting, (signal) => c.draftInstructions({ name: d.name, role: ownRole, goal, current: d.instructions }, { ...(d.model ? { model: d.model } : {}), signal }), (value) => setProposal(value));

  const choosePicture = async (file: Blob) => {
    setError("");
    try {
      const src = await readBotPicture(file);
      if (!alive.current) return;
      setPicture({ file, src });
      setD((x) => editDraft(x, { picture: true, drawn: false }));
    } catch (e) {
      if (alive.current) setError(errText(e));
    }
  };
  const removePicture = () => { setPicture(undefined); edit({ picture: false, drawn: false }); };
  const chooseDrawing = (src: string) => { setPicture({ src }); edit({ picture: true, drawn: true, glyph: "" }); };
  const draw = (wish: string, signal: AbortSignal) => c.drawBotIcon({ name: d.name || "New bot", role: d.role, tagline: d.tagline, instructions: d.instructions, wish, hue: d.hue }, { model: d.model, signal });

  const create = async (onTaken?: "replace" | "both") => {
    if (creating.current) return;
    const problem = draftProblem(d);
    if (problem) {
      setError(problem);
      if (!d.name.trim()) { setStep("identity"); focus("name"); }
      return;
    }
    creating.current = true;
    setBusy(true);
    setError("");
    dismissConflict();
    try {
      const made = await createBotFromDraft(c, d, onTaken);
      // The bot exists; a picture that cannot be kept leaves it with its icon, and says so.
      if (picture) await (picture.file ? c.setBotPicture(made, picture.file) : c.setDrawnBotIcon(made, picture.src)).catch((e) => toastError(c, `The picture was not kept: ${errText(e)}`));
      // An icon of its own is drawn behind it; until then, and if none comes out, it wears the one that goes with its job.
      else if (wantsDrawing(d)) void c.drawNewBotIcon(made).catch(() => undefined);
      onCreated(made);
    } catch (e) {
      if (!alive.current) return;
      if (e instanceof BotNameTaken) { reviewedConflict.current = e; setTaken(e); }
      else setError(errText(e));
      creating.current = false;
      setBusy(false);
    }
  };
  const resolveConflict = (review: BotNameTaken, choice: "replace" | "both") => {
    if (reviewedConflict.current !== review) return;
    void create(choice);
  };
  const next = () => { if (undrafted) void draftIt(() => setStep("identity")); else setStep(STEPS[at + 1]?.value ?? "first"); };
  const submit = (e: Event) => {
    e.preventDefault();
    if (step === "start" && !ready) next();
    else void create();
  };

  const view = picture ? { ...s, botPictures: { ...s.botPictures, [DRAFT_BOT_ID]: { src: picture.src } } } : s;
  const models = botModelOptions(s);
  const drafted = note && (
    <div class="bot-create-note" role="status">
      <span>
        {note.filled.length ? `Drafted the ${listed(note.filled)}. Every field can still be changed.` : "Drafted, but nothing was filled in."}
        {note.left.length > 0 && ` Left out because it did not fit: ${listed(note.left)}.`}
        {note.kept.length > 0 && ` Kept what you typed for the ${listed(note.kept.map((k) => FIELD_WORDS[k]))}.`}
      </span>
      {note.kept.length > 0 && <Button size="sm" onClick={replaceTyped}>Replace what I typed too</Button>}
    </div>
  );
  const modes = d.mode === "full" ? [...MODE_CHOICES, FULL_ACCESS] : MODE_CHOICES;

  return (
    <div class="bot-create">
      <form class="bot-create-form" onSubmit={submit}>
        <Tabs label="Steps" items={STEPS} value={step} onChange={setStep} />
        <div ref={stepBody} class="bot-create-step">
          {step === "start" && (
            <>
              <div class="bot-create-field">
                <label class="lbl" for={`${id}-about`}>Describe your bot</label>
                <textarea id={`${id}-about`} class="inp" aria-label="Describe your bot" rows={3} value={about} maxLength={DESCRIPTION_MAX} placeholder="A bot that reads the release notes every morning and tells me what changed."
                  onInput={(e) => { setAbout(e.currentTarget.value); setError(""); }}
                  onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); e.stopPropagation(); if (about.trim() && !drafting) void draftIt(); } }} />
                <div class="bot-create-row">
                  <Button size="sm" onClick={() => void draftIt()} disabled={writing || (!drafting && !about.trim())}>{drafting ? "Stop" : "Draft it"}</Button>
                  <span class="muted bot-create-hint">{drafting ? "Drafting…" : s.models.length ? "Fills in the name, role, instructions and first words. Nothing is saved until you create the bot." : "No model is set up yet, so there is nothing to draft with. You can still fill the fields in yourself."}</span>
                </div>
                {drafted}
              </div>
              <div class="bot-create-field">
                <div class="lbl" id={`${id}-from`}>Or start from a template</div>
                <div ref={templates} class="bot-create-templates" role="radiogroup" aria-label="Start from" onKeyDown={onTemplateKey}>
                  {choices.map((t) => (
                    <button key={t.id} type="button" role="radio" aria-checked={d.template === t.id} tabIndex={d.template === t.id ? 0 : -1} data-template={t.id} class="bot-create-template" onClick={() => pick(t.id)}>
                      <BotLookFace look={{ seed: templateSeed(t.id) }} size="md" />
                      <span class="bot-create-template-text">
                        <b>{t.title}</b>
                        <span>{t.tagline}</span>
                        {t.brings && <span class="bot-create-brings" title={t.bringsDetail}>{t.brings}</span>}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {step === "identity" && drafted}
          {step === "identity" && <BotWhoFields id={id} d={d} role={ownRole} draw={s.models.length ? draw : undefined} onDrawn={chooseDrawing} later={wantsDrawing(d) && document.documentElement.dataset.iconPack !== "classic"} onEdit={edit} onPicture={(file) => void choosePicture(file)} onRemovePicture={removePicture} />}

          {step === "behaviour" && (
            <>
              <div class="bot-create-field">
                <label class="lbl" for={`${id}-role`}>Role</label>
                <input id={`${id}-role`} class="inp" value={d.role} maxLength={BOT_LIMITS.role} placeholder="Assistant" onInput={(e) => edit({ role: e.currentTarget.value })} />
              </div>
              <div class="bot-create-field">
                <label class="lbl" for={`${id}-instructions`}>Instructions</label>
                <textarea id={`${id}-instructions`} class="inp bs-instructions" rows={6} value={d.instructions} maxLength={BOT_LIMITS.instructions} placeholder="What it should look at, what to report and when to stay quiet."
                  onInput={(e) => edit({ instructions: e.currentTarget.value })} />
                <div class="bot-create-row">
                  <input class="inp bot-create-goal" aria-label="What it is for" value={goal} maxLength={DESCRIPTION_MAX} placeholder="What it is for, in a line (optional)" onInput={(e) => { setGoal(e.currentTarget.value); setError(""); }} />
                  <Button size="sm" onClick={() => void writeIt()} disabled={drafting}>{writing ? "Stop" : "Write the instructions for me"}</Button>
                </div>
                {writing && <div class="muted bot-create-hint" role="status">Writing…</div>}
                {proposal !== undefined && (
                  <section class="bot-create-proposal" aria-label="Proposed instructions">
                    <div class="lbl">Proposed instructions</div>
                    {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
                    {/* biome-ignore lint/a11y/useSemanticElements: a named box to scroll, not a section of the page */}
                    <div class="bot-create-proposal-text" role="group" aria-label="The proposed text" tabIndex={0}>{proposal}</div>
                    <div class="bot-create-row">
                      <Button size="sm" kind="primary" onClick={() => { edit({ instructions: proposal }); setProposal(undefined); }}>Keep</Button>
                      <Button size="sm" onClick={() => setProposal(undefined)}>Discard</Button>
                      <span class="muted bot-create-hint">{d.instructions.trim() ? "Keep replaces what is in the field now." : "Keep puts this in the field."}</span>
                    </div>
                  </section>
                )}
              </div>
              <div class="bot-create-field">
                <div class="lbl">Tone</div>
                <Segmented kind="choice" label="Tone" items={TONES} value={TONES.some((t) => t.value === d.persona) ? d.persona : ""} onChange={(persona) => edit({ persona })} />
              </div>
              <Select label="Model" value={models.some((o) => o.value === d.model) ? d.model : ""} options={models} onChange={(model) => edit({ model })}
                hint={s.models.length ? "A model for this bot only; your chats keep theirs." : "No models yet: add one in Settings › Agent › Models."} />
              <fieldset class="bot-create-group">
                <legend class="lbl">How much it may do</legend>
                {modes.map((m) => <Radio key={m.value} name={`${id}-mode`} checked={d.mode === m.value} onChange={() => edit({ mode: m.value })} label={m.label} sub={m.sub} />)}
              </fieldset>
              <Advanced>
                <div class="bot-create-step">
                  <Select label="Backup model" value={models.some((o) => o.value === d.fallbackModel) ? d.fallbackModel : ""} options={botModelOptions(s, "The one in Settings")} onChange={(fallbackModel) => edit({ fallbackModel })}
                    hint="Goes on when the bot's own model is busy or down." />
                  <Select label="Check-in model" value={models.some((o) => o.value === d.triageModel) ? d.triageModel : ""} options={botModelOptions(s, "Same as the bot's model")} onChange={(triageModel) => edit({ triageModel })}
                    hint={TRIAGE_HINT} />
                  <ScopePicker actions={s.actions} scopes={d.scopes} onChange={(scopes) => edit({ scopes })} />
                </div>
              </Advanced>
            </>
          )}

          {step === "first" && <BotFirstWordsFields id={id} d={d} onEdit={edit} />}
        </div>

        {error && <div role="alert" class="bs-error">{error}</div>}
        <div class="bot-create-foot">
          {at === 0 ? <Button onClick={onCancel}>Cancel</Button> : <Button onClick={() => setStep(STEPS[at - 1]?.value ?? "start")}>Back</Button>}
          <span class="bot-create-foot-gap" />
          {at < STEPS.length - 1 && <Button kind={at === 0 && !ready ? "primary" : undefined} disabled={drafting} onClick={next}>{undrafted ? "Draft and go on" : "Next"}</Button>}
          {(at > 0 || ready) && <Button kind="primary" onClick={() => void create()} disabled={busy}>{busy ? "Creating…" : "Create bot"}</Button>}
        </div>
      </form>

      <aside class="bot-create-preview" aria-label="Preview">
        <div class="lbl">Its chat, before the first message</div>
        <BotWelcome s={view} conv={draftBot(d)} locked onSend={() => undefined} />
      </aside>

      {taken && (
        <Dialog alert title={`A bot named "${taken.title}" already exists`} width={440} onClose={dismissConflict}
          footer={<><Button onClick={dismissConflict}>Cancel</Button><Button onClick={() => resolveConflict(taken, "both")}>Keep both</Button><Button kind="primary" onClick={() => resolveConflict(taken, "replace")}>Replace it</Button></>}>
          <p class="bot-create-ask">Replace it gives that bot this template's settings, triggers and test cases. Keep both makes a new bot under a name of its own. Nothing has been changed yet.</p>
        </Dialog>
      )}
    </div>
  );
}

/** The create flow as a sheet over the chat. It closes once the bot exists, and its chat is the one left open. */
export function BotCreateSheet({ c, s, template, onClose, onCreated }: { c: Controller; s: UiState; template?: string | undefined; onClose: () => void; onCreated?: () => void }) {
  const ask = useAskFirst("What you wrote for this bot will be lost.");
  return (
    <><Sheet title="New bot" sub="Describe it, start from a template, or fill it in yourself. Only the name is needed." label="New bot" width={880} onClose={() => ask.leave(onClose)} scrim>
      <BotCreate c={c} s={s} template={template} hold={ask.hold} onCreated={() => { onClose(); onCreated?.(); }} onCancel={onClose} />
    </Sheet>{ask.question}</>
  );
}
