// Making a bot: one guided flow in four steps (Start, Identity, Behaviour, First words) with the bot's empty chat
// beside it as a live preview, drawn by the same component the real chat uses. Only the name is required. A template,
// the person's typing and a drafted description all write to one form state (`draft.ts`); nothing is saved until
// "Create bot". A description can draft the fields and the instructions can be written with one model call each; a
// call that fails says so in one sentence and leaves the form as it was.
import { BotAvatar, Button, Dialog, Radio, Segmented, Select, Sheet, Tabs, botLook, useFieldId } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { DESCRIPTION_MAX, type DraftedBot } from "../../core/bot-drafting";
import { BOT_LIMITS, BOT_NAME_MAX } from "../../core/bot-limits";
import type { BotPersonaPreset, Mode } from "../../core/types";
import { MODE_CHOICES, newBotSeed } from "../bot";
import { toast } from "../common";
import type { Controller, UiState } from "../controller";
import { readBotPicture } from "../images";
import { ScopePicker } from "./ScopePicker";
import { BotWelcome } from "./Thread";
import { BotNameTaken, createBotFromDraft, errText } from "./actions";
import { BLANK_TEMPLATE, BOT_TEMPLATES, type BotDraft, DRAFT_BOT_ID, type DraftField, type DraftPatch, draftBot, draftProblem, editDraft, fillDraft, newDraft, pickTemplate, templateSeed } from "./draft";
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
const FULL_ACCESS = { value: "full" as Mode, label: "Full access", sub: "Acts without asking first. Mini still asks before anything external or destructive." };
const STARTER_SLOTS = Array.from({ length: BOT_LIMITS.starters }, (_, i) => i);

/** "a, b and c". */
const listed = (words: readonly string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`);

/** What a draft did, kept so the fields the person had typed can still be replaced if they ask. */
interface DraftNote { filled: string[]; left: string[]; kept: DraftField[]; value: DraftedBot }

/**
 * The form and its preview. `template` is where it starts, and a later change to it is the same as picking that template
 * in the form (what was typed stays); `onTemplate` hears which one the draft is on.
 */
export function BotCreate({ c, s, template, onTemplate, onCreated, onCancel }: { c: Controller; s: UiState; template?: string | undefined; onTemplate?: ((id: string) => void) | undefined; onCreated: (id: string) => void; onCancel: () => void }) {
  const [d, setD] = useState<BotDraft>(() => (template ? pickTemplate(newDraft(newBotSeed()), template) : newDraft(newBotSeed())));
  const [step, setStep] = useState<Step>("start");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [taken, setTaken] = useState<BotNameTaken | undefined>();
  const [picture, setPicture] = useState<{ file: Blob; src: string } | undefined>();
  // "Describe your bot"
  const [about, setAbout] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [note, setNote] = useState<DraftNote | undefined>();
  // "Write the instructions for me"
  const [goal, setGoal] = useState("");
  const [writing, setWriting] = useState(false);
  const [proposal, setProposal] = useState<string | undefined>();
  const call = useRef<AbortController | undefined>(undefined);
  const latest = useRef(d);
  latest.current = d;
  const alive = useRef(true);
  const templates = useRef<HTMLDivElement>(null);
  const id = useFieldId("bot-create");
  useEffect(() => () => { alive.current = false; call.current?.abort(); }, []);

  const edit = (patch: DraftPatch) => { setD((x) => editDraft(x, patch)); setError(""); };
  const pick = (tid: string) => { setD((x) => pickTemplate(x, tid)); setError(""); };
  useEffect(() => { if (template && template !== latest.current.template) pick(template); }, [template]);
  useEffect(() => { onTemplate?.(d.template); }, [d.template]);
  const at = STEPS.findIndex((x) => x.value === step);
  const focus = (field: string) => requestAnimationFrame(() => document.getElementById(`${id}-${field}`)?.focus());

  const onTemplateKey = (e: KeyboardEvent) => {
    const move = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!move) return;
    e.preventDefault();
    const i = Math.max(0, BOT_TEMPLATES.findIndex((t) => t.id === d.template));
    const next = BOT_TEMPLATES[(i + move + BOT_TEMPLATES.length) % BOT_TEMPLATES.length];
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

  const draftIt = () => ask(setDrafting, (signal) => c.draftBot(about, { ...(d.model ? { model: d.model } : {}), signal }), (value, left) => {
    const out = fillDraft(latest.current, value);
    setD(out.draft);
    setNote({ filled: DRAFTED.filter((k) => value[k] !== undefined && !out.kept.includes(k)).map((k) => FIELD_WORDS[k]), left, kept: out.kept, value });
  });
  const replaceTyped = () => {
    if (!note) return;
    setD((x) => fillDraft(x, note.value, true).draft);
    setNote({ ...note, filled: DRAFTED.filter((k) => note.value[k] !== undefined).map((k) => FIELD_WORDS[k]), kept: [] });
  };

  // A role nobody chose says nothing about what to write.
  const ownRole = d.template !== BLANK_TEMPLATE || d.edited.includes("role") ? d.role : "";
  const writeIt = () => ask(setWriting, (signal) => c.draftInstructions({ name: d.name, role: ownRole, goal, current: d.instructions }, { ...(d.model ? { model: d.model } : {}), signal }), (value) => setProposal(value));

  const choosePicture = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    setError("");
    try {
      const src = await readBotPicture(file);
      if (!alive.current) return;
      setPicture({ file, src });
      setD((x) => editDraft(x, { picture: true }));
    } catch (e) {
      if (alive.current) setError(errText(e));
    }
  };
  const removePicture = () => { setPicture(undefined); edit({ picture: false }); };

  const create = async (onTaken?: "replace" | "both") => {
    if (busy) return;
    const problem = draftProblem(d);
    if (problem) {
      setError(problem);
      if (!d.name.trim()) { setStep("identity"); focus("name"); }
      return;
    }
    setBusy(true);
    setError("");
    setTaken(undefined);
    try {
      const made = await createBotFromDraft(c, d, onTaken);
      // The bot exists; a picture that cannot be kept leaves it with the drawn face, and says so.
      if (picture) await c.setBotPicture(made, picture.file).catch((e) => toast(c, `The picture was not kept: ${errText(e)}`));
      onCreated(made);
    } catch (e) {
      if (!alive.current) return;
      if (e instanceof BotNameTaken) setTaken(e);
      else setError(errText(e));
      setBusy(false);
    }
  };
  const submit = (e: Event) => {
    e.preventDefault();
    if (step === "start") setStep("identity");
    else void create();
  };

  const view = picture ? { ...s, botPictures: { ...s.botPictures, [DRAFT_BOT_ID]: { src: picture.src } } } : s;
  const models = botModelOptions(s);
  const modes = d.mode === "full" ? [...MODE_CHOICES, FULL_ACCESS] : MODE_CHOICES;
  const hue = d.hue ?? botLook(d.seed).hue;
  const setStarter = (i: number, value: string) => {
    const next = STARTER_SLOTS.map((j) => (j === i ? value : d.starters[j] ?? ""));
    while (next.length && !next[next.length - 1]?.trim()) next.pop();
    edit({ starters: next });
  };

  return (
    <div class="bot-create">
      <form class="bot-create-form" onSubmit={submit}>
        <Tabs label="Steps" items={STEPS} value={step} onChange={setStep} />
        <div class="bot-create-step">
          {step === "start" && (
            <>
              <div class="bot-create-field">
                <label class="lbl" for={`${id}-about`}>Describe your bot</label>
                <textarea id={`${id}-about`} class="inp" aria-label="Describe your bot" rows={3} value={about} maxLength={DESCRIPTION_MAX} placeholder="A bot that reads the release notes every morning and tells me what changed."
                  onInput={(e) => { setAbout(e.currentTarget.value); setError(""); }} />
                <div class="bot-create-row">
                  <Button size="sm" onClick={() => void draftIt()} disabled={writing}>{drafting ? "Stop" : "Draft it"}</Button>
                  <span class="muted bot-create-hint">{drafting ? "Drafting…" : s.models.length ? "Fills in the name, role, instructions and first words. Nothing is saved until you create the bot." : "No model is set up yet, so there is nothing to draft with. You can still fill the fields in yourself."}</span>
                </div>
                {note && (
                  <div class="bot-create-note" role="status">
                    <span>
                      {note.filled.length ? `Drafted the ${listed(note.filled)}. Every field can still be changed.` : "Drafted, but nothing was filled in."}
                      {note.left.length > 0 && ` Left out because it did not fit: ${listed(note.left)}.`}
                      {note.kept.length > 0 && ` Kept what you typed for the ${listed(note.kept.map((k) => FIELD_WORDS[k]))}.`}
                    </span>
                    {note.kept.length > 0 && <Button size="sm" onClick={replaceTyped}>Replace what I typed too</Button>}
                  </div>
                )}
              </div>
              <div class="bot-create-field">
                <div class="lbl" id={`${id}-from`}>Or start from a template</div>
                <div ref={templates} class="bot-create-templates" role="radiogroup" aria-label="Start from" onKeyDown={onTemplateKey}>
                  {BOT_TEMPLATES.map((t) => (
                    <button key={t.id} type="button" role="radio" aria-checked={d.template === t.id} tabIndex={d.template === t.id ? 0 : -1} data-template={t.id} class="bot-create-template" onClick={() => pick(t.id)}>
                      <BotAvatar seed={templateSeed(t.id)} size="md" />
                      <span class="bot-create-template-text">
                        <b>{t.title}</b>
                        <span>{t.tagline}</span>
                        {t.brings && <span class="bot-create-brings">Comes with {t.brings}</span>}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {step === "identity" && (
            <>
              <div class="bot-create-field">
                <label class="lbl" for={`${id}-name`}>Name</label>
                <input id={`${id}-name`} class="inp" aria-label="Bot name" aria-required="true" value={d.name} maxLength={BOT_NAME_MAX} placeholder="Scout" onInput={(e) => edit({ name: e.currentTarget.value })} />
              </div>
              <div class="bot-create-field">
                <label class="lbl" for={`${id}-tagline`}>Tagline</label>
                <input id={`${id}-tagline`} class="inp" value={d.tagline} maxLength={BOT_LIMITS.tagline} placeholder="One line on what it does" onInput={(e) => edit({ tagline: e.currentTarget.value })} />
              </div>
              <fieldset class="bot-create-group">
                <legend class="lbl">Avatar</legend>
                <div class="bot-create-row">
                  <Button size="sm" icon="refresh" onClick={() => edit({ seed: newBotSeed(), hue: undefined })}>Shuffle</Button>
                  <label class="bot-create-inline" for={`${id}-hue`}>Colour</label>
                  <input id={`${id}-hue`} class="bot-create-hue" type="range" aria-label="Avatar colour" min={0} max={359} step={1} value={hue} onInput={(e) => edit({ hue: Number(e.currentTarget.value) })} />
                </div>
                <div class="bot-create-row">
                  <label class="bot-create-inline" for={`${id}-glyph`}>Mark</label>
                  <input id={`${id}-glyph`} class="inp bot-create-glyph" aria-label="Avatar mark" value={d.glyph} placeholder="A letter or emoji" onInput={(e) => edit({ glyph: e.currentTarget.value })} />
                </div>
                <div class="bot-create-row">
                  <label class="bot-create-inline" for={`${id}-picture`}>Picture</label>
                  <input id={`${id}-picture`} class="bot-create-file" type="file" accept="image/*" aria-label="Avatar picture" onChange={(e) => void choosePicture(e.currentTarget)} />
                  {picture && <Button size="sm" onClick={removePicture}>Remove picture</Button>}
                </div>
                <div class="muted bot-create-hint">{picture ? "The picture is shown in place of the drawn face." : "A picture of your own replaces the drawn face. It is cut square and kept small."}</div>
              </fieldset>
            </>
          )}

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
                    <div class="bot-create-proposal-text">{proposal}</div>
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
                <Segmented label="Persona" items={TONES} value={TONES.some((t) => t.value === d.persona) ? d.persona : ""} onChange={(persona) => edit({ persona })} />
              </div>
              <Select label="Model" value={models.some((o) => o.value === d.model) ? d.model : ""} options={models} onChange={(model) => edit({ model })}
                hint={s.models.length ? "A model for this bot only; chats keep the composer's." : "No models yet: add one in Settings › Models."} />
              <fieldset class="bot-create-group">
                <legend class="lbl">How much it may do</legend>
                {modes.map((m) => <Radio key={m.value} name={`${id}-mode`} checked={d.mode === m.value} onChange={() => edit({ mode: m.value })} label={m.label} sub={m.sub} />)}
              </fieldset>
              <details class="bot-create-advanced">
                <summary class="bot-create-summary">Advanced</summary>
                <div class="bot-create-step">
                  <Select label="Fallback model" value={models.some((o) => o.value === d.fallbackModel) ? d.fallbackModel : ""} options={botModelOptions(s, "The Agent's fallback (Settings)")} onChange={(fallbackModel) => edit({ fallbackModel })}
                    hint="Used when the bot's own model keeps failing." />
                  <Select label="Check-in model" value={models.some((o) => o.value === d.triageModel) ? d.triageModel : ""} options={botModelOptions(s, "Same as the bot's model")} onChange={(triageModel) => edit({ triageModel })}
                    hint={TRIAGE_HINT} />
                  <ScopePicker actions={s.actions} scopes={d.scopes} onChange={(scopes) => edit({ scopes })} />
                </div>
              </details>
            </>
          )}

          {step === "first" && (
            <>
              <div class="bot-create-field">
                <label class="lbl" for={`${id}-greeting`}>Greeting</label>
                <textarea id={`${id}-greeting`} class="inp" rows={3} value={d.greeting} maxLength={BOT_LIMITS.greeting} placeholder="What it says in an empty chat." onInput={(e) => edit({ greeting: e.currentTarget.value })} />
              </div>
              <fieldset class="bot-create-group">
                <legend class="lbl">Starters</legend>
                <div class="muted bot-create-hint">Things to ask it, offered as buttons in an empty chat.</div>
                {STARTER_SLOTS.map((i) => (
                  <input key={i} class="inp" aria-label={`Starter ${i + 1}`} value={d.starters[i] ?? ""} maxLength={BOT_LIMITS.starter} placeholder={i === 0 ? "Summarize what changed today" : ""} onInput={(e) => setStarter(i, e.currentTarget.value)} />
                ))}
              </fieldset>
            </>
          )}
        </div>

        {error && <div role="alert" class="bs-error">{error}</div>}
        <div class="bot-create-foot">
          {at === 0 ? <Button onClick={onCancel}>Cancel</Button> : <Button onClick={() => setStep(STEPS[at - 1]?.value ?? "start")}>Back</Button>}
          <span class="bot-create-foot-gap" />
          {at < STEPS.length - 1 && <Button kind={at === 0 ? "primary" : undefined} onClick={() => setStep(STEPS[at + 1]?.value ?? "first")}>Next</Button>}
          {at > 0 && <Button kind="primary" onClick={() => void create()} disabled={busy}>{busy ? "Creating…" : "Create bot"}</Button>}
        </div>
      </form>

      <aside class="bot-create-preview" aria-label="Preview">
        <div class="lbl">Its chat, before the first message</div>
        <BotWelcome s={view} conv={draftBot(d)} locked onSend={() => undefined} />
      </aside>

      {taken && (
        <Dialog alert title={`A bot named "${taken.title}" already exists`} width={440} onClose={() => setTaken(undefined)}
          footer={<><Button kind="primary" onClick={() => void create("replace")}>Replace it</Button><Button onClick={() => void create("both")}>Keep both</Button><Button onClick={() => setTaken(undefined)}>Cancel</Button></>}>
          <p class="bot-create-ask">Replace it gives that bot this template's settings, triggers and test cases. Keep both makes a new bot under a name of its own. Nothing has been changed yet.</p>
        </Dialog>
      )}
    </div>
  );
}

/** The create flow as a sheet over the chat. It closes once the bot exists, and its chat is the one left open. */
export function BotCreateSheet({ c, s, template, onClose, onCreated }: { c: Controller; s: UiState; template?: string | undefined; onClose: () => void; onCreated?: () => void }) {
  return (
    <Sheet title="New bot" sub="Describe it, start from a template, or fill it in yourself. Only the name is needed." label="New bot" width={880} onClose={onClose} scrim>
      <BotCreate c={c} s={s} template={template} onCreated={() => { onClose(); onCreated?.(); }} onCancel={onClose} />
    </Sheet>
  );
}
