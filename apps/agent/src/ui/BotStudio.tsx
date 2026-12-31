// Bot Studio: a bot's settings, the responsibilities that keep it busy, the quiet checks that
// found nothing, and the calm banner that shows only when something is stuck. Kit sheets, plain words, safe defaults.
// The Studio itself is a master-detail view: every bot on the left, the picked bot's Profile, Behaviour, Automation,
// Test and Activity on the right.
import { Banner, Button, Checkbox, Chip, EmptyPanel, Icon, IconButton, LinkButton, Radio, Segmented, Select, Sheet, Spinner, NumberField, Tabs, TimeField, Toggle, useFieldId, useListMotion, useSettle, SETTLE_SM } from "@mini/kit";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { BOT_BOUNDS, BOT_LIMITS, DEFAULT_CIRCUIT_THRESHOLD, type BotBound } from "../core/bot-limits";
import { personaPrompt } from "../core/prompt";
import { parseModelKey } from "../core/tools";
import { BotFace, BotLookFace } from "./BotFace";
import { deadLetterEvidence, heldKeyWitness, sameDeadLetterEvidence, type DeadLetterEvidence, type IdempotencyEntry, type IdempotencyRecovery } from "../core/bot-engine";
import type { ReconcileLogEntry } from "../core/store";
import type { BotWake } from "../core/bot-wakes";
import { nextRunAt } from "./bots/roster";
import type { BotHandoffRule, BotTrigger, BotTriggerKind, Conversation, DeadLetterEntry, Mode, RunSummary, Thinking } from "../core/types";
import { ALL_BLUEPRINTS, MODE_CHOICES, accessLine, botHealth, botExtras, botStanding, configOf, lockChecks, quietLine, reconcileLine, recoveryView, stampText, whenText, withConfig, type BotActivitySource, type BotActivityView, type BotConfig, type BotTone, hintSays } from "./bot";
import { dur, kTokens, openRun, openView } from "./common";
import type { Controller, UiState } from "./controller";
import type { RetryOutcome } from "./controllerBots";
import { RunBody, StatusPill } from "./parts";
import { failureLine } from "./runFailure";
import { RunAnnouncer } from "./RunAnnouncer";
import type { BotStudioTab } from "./uiState";
import { BotMailAddress } from "./MailView";
import { BotWorkSettings, WorkRulesEditor } from "./WorkView";
import "./bots/bot-studio.css";
import { Advanced } from "./bots/Advanced";
import { BotCreate } from "./bots/Create";
import { errText } from "./bots/actions";
import { useChangeCheck } from "./bots/useChangeCheck";
import { Confirm } from "./bots/Confirm";
import { firstControl, messageBox, useKeepFocus, useKeepFocusRef } from "./keyFocus";
import { LoadFailed } from "./bots/LoadFailed";
import { BLANK_TEMPLATE, templateSeed } from "./bots/draft";
import { FleetHome } from "./bots/Fleet";
import { RunLedger } from "./bots/Ledger";
import { MemoryInspector } from "./bots/Memory";
import { ProfileTab } from "./bots/ProfileTab";
import { SaveBar } from "./bots/SaveBar";
import { NEW_WHEN, ScheduleEditor, WhenFields, madeOf, schedulesToSave, whenMissing } from "./bots/ScheduleEditor";
import { ScopePicker } from "./bots/ScopePicker";
import { PERSONAS, TRIAGE_HINT, botModelOptions } from "./bots/options";
import { TestBench, type BenchSeed } from "./bots/TestBench";
import { TriggerPrecheck } from "./bots/TriggerPrecheck";
import { useBot } from "./bots/useBot";
import { useDraft, useUnsavedMark } from "./bots/useDraft";
import { SuggestedFixNote, useSuggestedFix } from "./bots/SuggestedFix";
import { type ListEdit, editList, listChanged, listToWrite, shownList } from "./bots/listDraft";
import { EMPTY_CONDITIONS, HandoffConditions, NextRuns, TimeZoneSelect, TriggerSnippet, conditionsOf, handoffConditionWords, type HandoffConditionDraft } from "./bots/Workflow";
import { type AskFirst, useAskFirst } from "./bots/useAskFirst";

/** A config edit. A v2 field set to `undefined` is cleared when the bot is saved. */
type BotPatch = { [K in keyof BotConfig]?: BotConfig[K] | undefined };
type FieldProps = { s: UiState; cfg: BotConfig; onChange: (patch: BotPatch) => void; idPrefix: string };

const merge = (x: BotConfig, p: BotPatch) => ({ ...x, ...p }) as BotConfig;
const newId = (prefix: string) => `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

function IdentityFields({ cfg, onChange, idPrefix, editing }: FieldProps & { editing?: boolean }) {
  const roleId = useFieldId(`${idPrefix}-role`);
  const instId = useFieldId(`${idPrefix}-inst`);
  return (
    <>
      <div>
        <label class="lbl" for={roleId}>Role</label>
        <input id={roleId} class="inp" aria-label={editing ? "Edit bot role" : "Bot role"} value={cfg.role} maxLength={BOT_LIMITS.role} placeholder="Assistant" onInput={(e) => onChange({ role: e.currentTarget.value })} />
        <div class="bs-count" aria-hidden="true">{cfg.role.length} / {BOT_LIMITS.role}</div>
      </div>
      <div>
        <label class="lbl" for={instId}>Instructions</label>
        <textarea id={instId} class="inp bs-instructions" aria-label={editing ? "Edit bot instructions" : "Bot instructions"} rows={5} value={cfg.instructions} maxLength={BOT_LIMITS.instructions}
          placeholder="What it should look at, what to report and when to stay quiet." onInput={(e) => onChange({ instructions: e.currentTarget.value })} />
        <div class="bs-count" aria-hidden="true">{cfg.instructions.length.toLocaleString()} / {BOT_LIMITS.instructions.toLocaleString()}</div>
      </div>
    </>
  );
}

/** How much the bot may do. Full access is offered under Behaviour (with a warning), and always shown on a bot that has it. */
function ModeField({ cfg, onChange, idPrefix, allowFull }: FieldProps & { allowFull?: boolean }) {
  const full = { value: "full" as Mode, label: "Make changes in Mini", sub: allowFull ? "Goes ahead inside Mini. Still asks before anything leaves Mini or is deleted." : "Set outside the Studio. Pick another to make it stricter." };
  const modes = cfg.mode === "full" || allowFull ? [...MODE_CHOICES, full] : MODE_CHOICES;
  return (
    <fieldset class="bs-group">
      <legend class="lbl">How much it may do</legend>
      {modes.map((m) => <Radio name={`${idPrefix}-mode`} checked={cfg.mode === m.value} onChange={() => onChange({ mode: m.value })} label={m.label} sub={m.sub} />)}
      {cfg.mode === "full" && <div class="bs-badge warn" role="status"><Icon name="warn" size={12} />This bot changes things in Mini without asking you first.</div>}
    </fieldset>
  );
}

/**
 * A model choice whose saved value may have left the list (the model was removed in Settings). The saved value stays
 * selected, labelled as no longer available, and the field says what happens until another is chosen. Nothing is saved
 * by showing it: choosing another or "None" replaces it.
 */
function ModelSelect({ label, saved, options, hint, onChange }: { label: string; saved: string | undefined; options: { value: string; label: string }[]; hint: string; onChange: (v: string) => void }) {
  const gone = !!saved && !options.some((o) => o.value === saved);
  const shown = gone ? [...options, { value: saved, label: `${parseModelKey(saved).model ?? saved} (no longer available)` }] : options;
  return (
    <Select label={label} value={saved ?? ""} options={shown} onChange={onChange} invalid={gone}
      hint={gone ? "No longer available: the bot will fall back to the default until you choose another." : hint} />
  );
}

function ModelField({ s, cfg, onChange }: FieldProps) {
  return (
    <ModelSelect label="Model" saved={cfg.model} options={botModelOptions(s)} onChange={(v) => onChange({ model: v })}
      hint={s.models.length ? "A model for this bot only; your chats keep theirs." : "No models yet: add one in Settings › Agent › Models."} />
  );
}

function TriageField({ s, cfg, onChange }: FieldProps) {
  return <ModelSelect label="Check-in model (optional)" saved={cfg.triageModel} options={botModelOptions(s, "Same as the bot's model")} onChange={(v) => onChange({ triageModel: v })} hint={TRIAGE_HINT} />;
}

function ScopeFields({ s, cfg, onChange }: FieldProps) {
  return <ScopePicker actions={s.actions} scopes={cfg.scopes} onChange={(scopes) => onChange({ scopes })} />;
}

const stateWords = (v: unknown) => {
  const t = typeof v === "string" ? v : JSON.stringify(v) ?? "";
  return t.length > 200 ? `${t.slice(0, 199)}…` : t;
};

/**
 * What the bot keeps between check-ins (`<bot_state>`: where it got to, what it already reported), so a person can see
 * why it skips something and clear it when it is stuck. Clearing waits for a run to finish.
 */
function BotState({ c, conv, running }: { c: Controller; conv: Conversation; running: boolean }) {
  const [state, setState] = useState<Record<string, unknown> | undefined | null>(null);
  const [failed, setFailed] = useState<string | undefined>();
  const [reads, setReads] = useState(0);
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState(false);
  const [raw, setRaw] = useState(true);
  useEffect(() => {
    let live = true;
    setState(null);
    setFailed(undefined);
    void c.getBotState(conv.id).then((v) => { if (live) setState(v); }, (e) => { if (live) setFailed(errText(e)); });
    return () => { live = false; };
  }, [conv.id, reads]);
  /** Runs inside the dialog: a failure throws so the dialog shows it and stays open. */
  const clear = async () => {
    setNote("");
    try {
      await c.clearBotState(conv.id);
    } catch (e) {
      const m = errText(e);
      throw new Error(/active or interrupted run|finish its run/i.test(m) ? `${conv.title} is busy right now. Clear its state when it is idle.` : m);
    }
    setAsking(false);
    setState(undefined);
    setNote(`Cleared. ${conv.title}'s next check-in starts fresh.`);
  };
  return (
    <section class="bs-state" aria-label="What it keeps between runs">
      <div class="lbl">What it keeps between runs</div>
      {failed !== undefined ? <LoadFailed what="what it keeps between runs" reason={failed} onRetry={() => setReads((n) => n + 1)} /> : state === null ? <div class="muted">Loading…</div> : state ? (
        <>
          <dl class="bs-kv">
            {Object.entries(state).map(([k, v]) => <div class="bs-kv-row" key={k}><dt>{k}</dt><dd>{stateWords(v)}</dd></div>)}
          </dl>
          {raw && <pre class="bs-state-json" tabIndex={0} aria-label="Saved check-in state">{JSON.stringify(state, null, 2)}</pre>}
          <div class="hint">What {conv.title} remembers between check-ins. Clear it if it is stuck or keeps skipping something it should report.</div>
          <div class="bs-row">
            <Button size="sm" kind="ghost" icon="code" pressed={raw} onClick={() => setRaw(!raw)}>{raw ? "Hide raw JSON" : "Show raw JSON"}</Button>
            <Button size="sm" kind="ghost" icon="trash" disabled={running} title={running ? "Wait for the current run to finish" : undefined} onClick={() => setAsking(true)}>Clear state</Button>
          </div>
        </>
      ) : <div class="muted">No saved check-in state yet.</div>}
      {asking && (
        <Confirm
          title={`Clear what ${conv.title} keeps between runs?`}
          body={`${conv.title} forgets where it got to and what it already reported. This cannot be undone.`}
          confirmLabel="Clear what it keeps"
          onCancel={() => setAsking(false)}
          onConfirm={clear}
        />
      )}
      {note && <div role="status" class="muted">{note}</div>}
    </section>
  );
}

// ---------------------------------------------------------------- the Studio: every bot, and the picked bot's tabs

/** A bot's health in the one set of words and colours every surface uses (the chat header, Fleet, the Inspector). */
export function botHealthTone(s: BotActivityView, b: BotActivitySource): { tone: BotTone; label: string } {
  return botHealth(botStanding(s, b));
}

const STUDIO_TABS: { value: BotStudioTab; label: string }[] = [
  { value: "overview", label: "Profile" },
  { value: "builder", label: "Behaviour" },
  { value: "triggers", label: "Automation" },
  { value: "playground", label: "Test" },
  { value: "runs", label: "Activity" },
  { value: "memory", label: "Memory" },
];

const CUSTOM_PERSONA_SNIPPET = "Tone: (describe how this bot should sound).";

const TRIGGER_KIND: Record<BotTriggerKind, string> = { schedule: "Schedule", event: "App event", webhook: "Webhook", heartbeat: "Regular check-in", mention: "@mention" };
const HANDOFF_ON: Record<BotHandoffRule["on"], string> = { always: "On finish", escalation: "On escalation", keyword: "On keyword", explicit: "When the bot decides" };

function NumField({ label, value, bound, hint, placeholder, onChange }: { label: string; value: number | undefined; bound: BotBound; hint?: string; placeholder?: string; onChange: (v: number | undefined) => void }) {
  const { min, max } = BOT_BOUNDS[bound];
  const off = value !== undefined && (!Number.isInteger(value) || value < min || value > max);
  return (
    <NumberField label={label} min={min} max={max} step={1} steppers={false} value={value ?? null} placeholder={placeholder}
      error={off ? `A whole number from ${min} to ${max.toLocaleString()}.` : undefined} hint={hint}
      onInput={(v) => onChange(v === null ? undefined : v)} />
  );
}

/** A bot that stopped running by itself, said as an alert with the way to let it run again. Nothing when it has not. */
function CircuitAlert({ c, s, conv }: { c: Controller; s: UiState; conv: Conversation }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const h = conv.botHealth;
  const running = !!s.sessions[conv.id]?.running;
  const fails = h?.consecutiveFailures ?? 0;
  const reset = async () => {
    setBusy(true);
    setNote("");
    try {
      await c.resetBotCircuitBreaker(conv.id);
      setNote(`${conv.title} runs by itself again.`);
    } catch (e) {
      setNote(errText(e));
    } finally {
      setBusy(false);
    }
  };
  if (!h?.circuitOpen) return note ? <div class="muted bs-wide" role="status">{note}</div> : null;
  return (
    <div class="bs-circuit bs-wide" role="alert">
      <div class="br-title"><Icon name="warn" size={14} />{conv.title} stopped running by itself</div>
      <div class="br-body">{(h.circuitReason && failureLine(h.circuitReason)) || `It failed ${fails} time${fails === 1 ? "" : "s"} in a row.`}{h.circuitOpenedAt ? ` Paused ${stampText(h.circuitOpenedAt)}.` : ""} Schedules and triggers are skipped until you reset it; you can still message it.</div>
      <div class="br-acts"><Button size="sm" kind="primary" icon="refresh" disabled={busy || running} title={running ? "Wait for the current run to finish" : undefined} onClick={() => void reset()}>{busy ? "Resetting…" : "Let it run again"}</Button></div>
      {note && <div class="muted" role="status">{note}</div>}
    </div>
  );
}

/** How a bot's runs have gone: the counts, when it last ran, and the checks that found nothing to report. */
function HealthCard({ conv }: { conv: Conversation }) {
  const h = conv.botHealth;
  const rate = h && h.totalRuns > 0 ? `${Math.round((h.successRuns / h.totalRuns) * 100)}%` : "—";
  const fails = h?.consecutiveFailures ?? 0;
  const quiet = quietLine(conv.quietChecks);
  const stats: [string, string, BotTone?][] = [
    ["Total runs", String(h?.totalRuns ?? 0)],
    ["Success rate", rate],
    ["Total tokens", kTokens(h?.totalTokens ?? 0)],
    ["Consecutive failures", String(fails), fails > 0 ? (h?.circuitOpen ? "danger" : "warn") : undefined],
  ];
  return (
    <section class="bs-card" aria-label="Health and metrics">
      <div class="lbl">Health &amp; metrics</div>
      <dl class="bs-health-strip">
        {stats.map(([k, v, t]) => <div class={`bs-stat${t ? ` ${t}` : ""}`} key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      {h?.lastRunAt ? <div class="hint">Last run {stampText(h.lastRunAt)}{h.lastError && !h.circuitOpen ? ` · last error: ${failureLine(h.lastError).slice(0, 160)}` : ""}</div> : <div class="hint">No runs yet.</div>}
      {quiet && <div class="bs-quiet"><Icon name="check" size={12} />{quiet}</div>}
    </section>
  );
}

/** Who the bot is, and a way to take it elsewhere. */
/** Whether anything the Advanced fold holds on Behaviour is set to something other than its default. */
const advancedInUse = (cfg: BotConfig) =>
  !!(cfg.fallbackModel || cfg.triageModel || cfg.thinking || cfg.scopes?.length || cfg.maxSteps !== undefined || cfg.tokenBudget || cfg.maxRunsPerHour || cfg.circuitThreshold !== undefined);

const NO_EDITS: BotPatch = {};
/** What Behaviour edits: the bot's own settings. Its triggers, handoffs and identity have their own tabs and are never written back from here. */
const behaviourOf = (conv: Conversation): BotConfig => { const { triggers: _t, handoffs: _h, identity: _i, ...rest } = configOf(conv); return rest; };
/** Whether the edits hold anything that differs from the bot (a setting typed back to what it was is not a change). */
const editsChange = (cfg: BotConfig, edits: BotPatch) => (Object.keys(edits) as (keyof BotConfig)[]).some((k) => JSON.stringify(edits[k]) !== JSON.stringify(cfg[k]));

function BuilderTab({ c, s, conv, onSaved, onDirty }: { c: Controller; s: UiState; conv: Conversation; onSaved: () => void; onDirty: (unsaved: boolean) => void }) {
  // Nothing is written until Save. What is held is only what was changed here, laid over the bot as it is now; Save
  // reads the bot again, so a setting changed elsewhere meanwhile (the chat's settings, another window) is kept.
  const { draft: edits, waiting, change, discard, save: write, busy, error, saved } = useDraft<BotPatch>(conv, NO_EDITS);
  const stored = behaviourOf(conv);
  const cfg = merge(stored, edits);
  const dirty = waiting && editsChange(stored, edits);
  useUnsavedMark(dirty, onDirty);
  const running = !!s.sessions[conv.id]?.running;
  const idPrefix = `set-${conv.id}`;
  const onChange = (p: BotPatch) => change((x) => ({ ...x, ...p }));
  const fields = { s, cfg, onChange, idPrefix };
  const fix = useSuggestedFix(c, s, conv.id, cfg.instructions, (instructions) => onChange({ instructions }));
  const save = async () => {
    if (busy || !dirty || running) return;
    await write(async (changes) => {
      const fresh = await c.store.getConversation(conv.id);
      if (!fresh?.bot) throw new Error("This bot no longer exists.");
      await c.updateBot(conv.id, merge(behaviourOf(fresh), changes));
      onSaved();
    });
  };
  const check = useChangeCheck(c, conv, dirty, JSON.stringify(edits), (bot) => withConfig(bot, merge(behaviourOf(bot), edits)));
  const persona = cfg.persona ?? "custom";
  const snippet = cfg.persona === "custom" ? CUSTOM_PERSONA_SNIPPET : personaPrompt(cfg.persona);
  const hasSnippet = !!snippet && cfg.instructions.includes(snippet);
  const insert = () => onChange({ instructions: `${cfg.instructions.trimEnd()}${cfg.instructions.trim() ? "\n\n" : ""}${snippet}`.slice(0, BOT_LIMITS.instructions) });
  const fallback = botModelOptions(s, "The one in Settings");
  const thinking: { value: "" | Thinking; label: string }[] = [{ value: "", label: "Same as your chats" }, { value: "off", label: "Off" }, { value: "on", label: "On" }, { value: "hard", label: "Hard" }];
  const picked = cfg.skills ?? [];
  const skills = [...s.skills.filter((k) => !k.shadowed).map((k) => ({ name: k.name, sub: k.description })), ...picked.filter((n) => !s.skills.some((k) => k.name === n)).map((n) => ({ name: n, sub: "Not installed right now" }))];
  const toggleSkill = (name: string, on: boolean) => onChange({ skills: on ? [...picked.filter((x) => x !== name), name] : picked.filter((x) => x !== name) });
  return (
    <div class="bot-studio">
      <div class="bot-preview">
        <BotFace s={s} bot={conv} size="lg" />
        <div class="bot-preview-info"><b>{conv.title}</b><div class="muted">{cfg.role.trim() || "Assistant"}</div><div class="muted bs-access">{accessLine(cfg)}</div></div>
      </div>
      <div class="bs-grid">
        <section ref={fix.area} class="bs-card" aria-label="Role and instructions">
          <div class="bs-card-title">Role &amp; instructions</div>
          <SuggestedFixNote placed={fix.placed} waiting={dirty} />
          <IdentityFields {...fields} editing />
          <div>
            <div class="lbl">Tone preset</div>
            <div class="ag-seg-fit"><Segmented kind="choice" label="Tone preset" items={PERSONAS} value={persona} onChange={(v) => onChange({ persona: v })} /></div>
            <div class="hint">{cfg.persona === "custom" || !cfg.persona ? "Custom: the tone lives in the instructions above." : personaPrompt(cfg.persona)}</div>
            {cfg.persona && <div class="bs-row"><Button size="sm" kind="ghost" icon="plus" disabled={hasSnippet || !snippet} onClick={insert}>{hasSnippet ? "Tone is in the instructions" : "Insert tone snippet"}</Button></div>}
          </div>
        </section>
        <section class="bs-card" aria-label="Model and access">
          <div class="bs-card-title">Model &amp; access</div>
          <ModelField {...fields} />
          <ModeField {...fields} allowFull />
        </section>
        <section class="bs-card" aria-label="Skills">
          <fieldset class="bs-group">
            <legend class="lbl">Skills</legend>
            {skills.length ? <div class="bs-scopes">{skills.map((k) => <Checkbox key={k.name} checked={picked.includes(k.name)} onChange={(on) => toggleSkill(k.name, on)} label={<span class="bs-scope"><Icon name="puzzle" size={14} /><span>/{k.name}</span></span>} sub={k.sub} />)}</div>
              : <EmptyPanel size="inline" icon={null} title="No skills installed yet" />}
            <div class="hint">{picked.length ? "The bot loads only these skills." : "None ticked: every skill the Agent has."}</div>
          </fieldset>
        </section>
        <Advanced inUse={advancedInUse(cfg)} wide>
          <div class="bs-grid">
            <section class="bs-card" aria-label="Models and thinking">
              <div class="bs-card-title">Models &amp; thinking</div>
              <TriageField {...fields} />
              <ModelSelect label="Backup model (optional)" saved={cfg.fallbackModel} options={fallback} onChange={(v) => onChange({ fallbackModel: v })}
                hint="Goes on with a run when the bot's model is busy or down." />
              <Select label="Thinking" value={cfg.thinking ?? ""} options={thinking} onChange={(v) => onChange({ thinking: v || undefined })} hint="How much the bot reasons before it answers." />
            </section>
            <section class="bs-card" aria-label="Limits">
              <div class="bs-card-title">Limits</div>
              <div class="bs-fields">
                <NumField label="Max steps" bound="maxSteps" value={cfg.maxSteps} placeholder="Default" onChange={(v) => onChange({ maxSteps: v })} hint="Steps one run may take." />
                <NumField label="Usage limit per run (tokens)" bound="tokenBudget" value={cfg.tokenBudget} placeholder="No limit" onChange={(v) => onChange({ tokenBudget: v })} hint="0 or empty: no limit." />
                <NumField label="Max runs per hour" bound="maxRunsPerHour" value={cfg.maxRunsPerHour} placeholder="No limit" onChange={(v) => onChange({ maxRunsPerHour: v })} hint="0 or empty: no limit." />
                <NumField label="Failures in a row before it stops" bound="circuitThreshold" value={cfg.circuitThreshold} placeholder={String(DEFAULT_CIRCUIT_THRESHOLD)} onChange={(v) => onChange({ circuitThreshold: v })} hint="Stop the bot after this many failures in a row." />
              </div>
            </section>
            <section class="bs-card" aria-label="Apps it may use">
              <ScopeFields {...fields} />
            </section>
          </div>
        </Advanced>
      </div>
      <div class="muted bs-note">Bots share Agent permissions and workspace memory. Responsibilities run only while Mini is open.</div>
      <SaveBar title={conv.title} label="Save bot settings" waiting={dirty} busy={busy} running={running} saved={saved ? "Saved. The next run uses these settings." : undefined} error={error} onSave={() => void save()} onDiscard={discard} onCheck={check.open} />
      {check.sheet}
    </div>
  );
}

/** A schedule made right here: how often, when, what to say; the words it will read as; one button to turn it on. */
function ScheduleBuilder({ c, conv, onChanged }: { c: Controller; conv: Conversation; onChanged: () => void }) {
  const [form, setForm] = useState(NEW_WHEN);
  const [prompt, setPrompt] = useState("");
  const [tz, setTz] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | undefined>();
  const [tzError, setTzError] = useState<string | undefined>();
  const made = madeOf(form);
  const create = async () => {
    if (!made || busy) return;
    setBusy(true);
    setNote(undefined);
    setTzError(undefined);
    try {
      const r = tz ? await c.createCustomSchedule(conv.id, { ...made.args }, made.when, prompt, tz) : await c.createCustomSchedule(conv.id, { ...made.args }, made.when, prompt);
      if (r.status === "failed") {
        if (r.field === "timeZone") setTzError(r.message);
        else setNote({ ok: false, text: r.message });
      } else {
        setNote({ ok: true, text: r.status === "waiting" ? `Waiting for approval: ${made.when}. It turns on once you approve it in Requests.` : `Schedule created: ${made.when}.` });
        setPrompt("");
        onChanged();
      }
    } catch (e) {
      setNote({ ok: false, text: errText(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section class="bs-card bs-schedule" aria-label="Schedule builder">
      <div class="bs-card-title">Schedule</div>
      <WhenFields form={form} onChange={(f) => { if (f.kind !== form.kind) setNote(undefined); setForm(f); }} />
      <input class="inp" aria-label="Schedule prompt" value={prompt} maxLength={2000} placeholder="What to tell the bot each time (optional)" onInput={(e) => setPrompt(e.currentTarget.value)} />
      <div class={`bs-preview-card${made ? "" : " off"}`} role="status">
        <Icon name="clock" size={14} />
        <span>{made ? <><b>{made.when}</b>{prompt.trim() ? ` — “${prompt.trim()}”` : ""}</> : whenMissing(form)}</span>
      </div>
      <TimeZoneSelect value={tz} onChange={(v) => { setTz(v); setTzError(undefined); }} error={tzError} />
      {made && <NextRuns hint={made.when} timeZone={tz || undefined} />}
      <div class="bs-row"><Button size="sm" kind="primary" icon="clock" disabled={!made || busy} onClick={() => void create()}>{busy ? "Creating…" : "Create schedule"}</Button></div>
      {note && <div class={note.ok ? "bs-ok" : "bs-error"} role={note.ok ? "status" : "alert"}>{note.text}</div>}
    </section>
  );
}

/** `key=value` per line (or comma) to a payload filter. */
function parseFilter(text: string): { ok: true; value?: Record<string, string> } | { ok: false; error: string } {
  const parts = text.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return { ok: true };
  const out: Record<string, string> = {};
  for (const p of parts) {
    const i = p.indexOf("=");
    if (i < 1) return { ok: false, error: `“${p}” is not key=value.` };
    out[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  }
  return { ok: true, value: out };
}

type NewTriggerKind = Exclude<BotTriggerKind, "schedule">;
const NEW_TRIGGER_KINDS: { value: NewTriggerKind; label: string }[] = [{ value: "event", label: TRIGGER_KIND.event }, { value: "webhook", label: TRIGGER_KIND.webhook }, { value: "heartbeat", label: TRIGGER_KIND.heartbeat }, { value: "mention", label: TRIGGER_KIND.mention }];

/** Saving the bot's whole trigger list, with the busy flag and error a card shows while it does. */
/** How a card changes the triggers or the handoffs a person is editing: it is given the list as they see it and returns the list they want. */
type EditTriggers = (change: (list: BotTrigger[]) => BotTrigger[]) => void;
type EditHandoffs = (change: (list: BotHandoffRule[]) => BotHandoffRule[]) => void;

/** One trigger: what it is, when it fires, the switch, and the way to take it away; a schedule can be changed in place. */
function TriggerRow({ c, t, conv, busy, edit }: { c: Controller; t: BotTrigger; conv: Conversation; busy: boolean; edit: EditTriggers }) {
  const [editing, setEditing] = useState(false);
  return (
    <div class="bsx-trigger" data-flip-key={t.id}>
      <div class={`bs-trigger-card${t.enabled ? "" : " off"}`}>
        <Chip>{TRIGGER_KIND[t.kind]}</Chip>
        <span class="bd-text">
          <span class="bd-t">{/^\/schedule /.test(t.label) && t.prompt?.trim() ? t.prompt.trim() : t.label}</span>
          <span class="bd-s">{[
            t.eventTopic ? `topic ${t.eventTopic}` : "", hintSays(t.scheduleHint) ?? "", t.timeZone ?? "",
            t.filter ? `when ${Object.entries(t.filter).map(([k, v]) => `${k}=${v}`).join(", ")}` : "",
            t.stopCondition ? `stops when: ${t.stopCondition}` : "",
            `missed: ${t.missedPolicy === "skip" ? "skip" : t.missedPolicy === "each" ? `run each (up to ${t.missedCap ?? 10})` : "run once"}`, `over limit: ${t.limitPolicy === "skip" ? "skip" : "wait"}`,
            t.fireCount ? `fired ${t.fireCount}×` : "",
          ].filter(Boolean).join(" · ")}</span>
        </span>
        <Toggle on={t.enabled} label={`${t.enabled ? "Turn off" : "Turn on"} trigger: ${t.label}`} disabled={busy} onChange={(on) => edit((list) => list.map((x) => (x.id === t.id ? { ...x, enabled: on } : x)))} />
        {t.kind === "schedule" && <IconButton icon="edit" label={`Edit schedule: ${t.label}`} expanded={editing} disabled={busy} onClick={() => setEditing(!editing)} />}
        <IconButton icon="trash" label={`Delete trigger: ${t.label}`} disabled={busy} onClick={() => edit((list) => list.filter((x) => x.id !== t.id))} />
      </div>
      {editing && <ScheduleEditor t={t} busy={busy} onChange={(change) => edit((list) => list.map((x) => (x.id === t.id ? change(x) : x)))} />}
      {t.kind === "schedule" && <NextRuns hint={t.scheduleHint} timeZone={t.timeZone} />}
      {t.kind === "schedule" && <TriggerPrecheck c={c} botId={conv.id} triggerId={t.id} label={t.label} saved={(conv.botTriggers ?? []).some((x) => x.id === t.id)} />}
      <TriggerSnippet botId={conv.id} trigger={t} />
    </div>
  );
}

function TriggersCard({ c, conv, list, busy, edit }: { c: Controller; conv: Conversation; list: BotTrigger[]; busy: boolean; edit: EditTriggers }) {
  const others = list.filter((t) => t.kind !== "schedule");
  const card = useRef<HTMLElement>(null);
  useListMotion(card, [...others.map((t) => t.id), "add"]);
  const [kind, setKind] = useState<NewTriggerKind>("event");
  const [label, setLabel] = useState("");
  const [topic, setTopic] = useState("");
  const [filter, setFilter] = useState("");
  const [prompt, setPrompt] = useState("");
  const [stop, setStop] = useState("");
  const [missed, setMissed] = useState<"skip" | "run_once" | "each">("run_once");
  const [limit, setLimit] = useState<"wait" | "skip">("wait");
  const [error, setError] = useState<{ box: "topic" | "filter"; text: string }>();
  const errorId = useFieldId("bs-trigger");
  const wrong = (box: "topic" | "filter") => (error?.box === box ? { "aria-invalid": true, "aria-describedby": errorId } : {});
  const usesTopic = kind === "event" || kind === "webhook";
  const add = () => {
    setError(undefined);
    const f = parseFilter(filter);
    if (!f.ok) { setError({ box: "filter", text: f.error }); return; }
    if (kind === "event" && !topic.trim()) { setError({ box: "topic", text: "Enter the event topic this trigger listens for." }); return; }
    const t: BotTrigger = {
      id: newId("trg"), kind, label: label.trim() || `${TRIGGER_KIND[kind]} trigger`, enabled: true, missedPolicy: missed, limitPolicy: limit,
      ...(usesTopic && topic.trim() ? { eventTopic: topic.trim() } : {}),
      ...(usesTopic && f.value ? { filter: f.value } : {}),
      ...(prompt.trim() ? { prompt: prompt.trim() } : {}),
      ...(stop.trim() ? { stopCondition: stop.trim() } : {}),
    };
    edit((now) => [...now, t]);
    setLabel(""); setTopic(""); setFilter(""); setPrompt(""); setStop("");
  };
  return (
    <section ref={card} class="bs-card" aria-label="Triggers">
      <div class="bs-card-title">Event, webhook, check-in &amp; @mention triggers</div>
      {others.length ? others.map((t) => (
        <TriggerRow key={t.id} c={c} t={t} conv={conv} busy={busy} edit={edit} />
      )) : <EmptyPanel size="compact" icon={null} title="No triggers yet" body={<>Add one so {conv.title} reacts to events, webhooks, a regular check-in or an @mention.</>} />}
      <fieldset class="bs-group bs-add" data-flip-key="add">
        <legend class="lbl">Add a trigger</legend>
        <div class="bs-fields">
          <Select label="Trigger kind" value={kind} options={NEW_TRIGGER_KINDS} onChange={setKind} />
          <div><label class="lbl">Label<input class="inp" aria-label="Trigger label" value={label} maxLength={BOT_LIMITS.triggerLabel} placeholder={`${TRIGGER_KIND[kind]} trigger`} onInput={(e) => setLabel(e.currentTarget.value)} /></label></div>
          {usesTopic && <div><label class="lbl">Event topic<input class="inp" aria-label="Event topic" {...wrong("topic")} value={topic} maxLength={BOT_LIMITS.eventTopic} placeholder={kind === "webhook" ? "deploy.finished (optional)" : "teamboard.card.created"} onInput={(e) => setTopic(e.currentTarget.value)} /></label></div>}
          {usesTopic && <div><label class="lbl">Only when it contains<input class="inp" aria-label="Only when it contains" {...wrong("filter")} value={filter} placeholder="status=failed, branch=main" onInput={(e) => setFilter(e.currentTarget.value)} /></label></div>}
          <Select label="If a firing was missed" value={missed} options={[{ value: "skip", label: "Skip it" }, { value: "run_once", label: "Run the newest once" }, { value: "each", label: "Run each (up to 10)" }]} onChange={setMissed} />
          <Select label="If over the run limit" value={limit} options={[{ value: "wait", label: "Wait for a slot" }, { value: "skip", label: "Skip it" }]} onChange={setLimit} />
        </div>
        <input class="inp" aria-label="Trigger prompt" value={prompt} maxLength={2000} placeholder="What to tell the bot when it fires (optional)" onInput={(e) => setPrompt(e.currentTarget.value)} />
        <input class="inp" aria-label="Stop condition" value={stop} maxLength={BOT_LIMITS.stopCondition} placeholder="Stop firing when… (optional, in words)" onInput={(e) => setStop(e.currentTarget.value)} />
        <div class="bs-row"><Button size="sm" icon="plus" disabled={busy || list.length >= BOT_LIMITS.triggers} onClick={add}>Add trigger</Button>{list.length >= BOT_LIMITS.triggers && <span class="muted">A bot holds at most {BOT_LIMITS.triggers} triggers.</span>}</div>
      </fieldset>
      {error && <div id={errorId} role="alert" class="bs-error">{error.text}</div>}
    </section>
  );
}

/** The schedules a bot keeps (the builder above adds them): when each next runs, and the ways to change, stop and delete it. */
function SchedulesCard({ c, s, conv, list, busy, edit }: { c: Controller; s: UiState; conv: Conversation; list: BotTrigger[]; busy: boolean; edit: EditTriggers }) {
  const schedules = list.filter((t) => t.kind === "schedule");
  // The builder gives a new one to Recipes where it is installed: "none yet" would deny what was just created.
  const inRecipes = s.routines?.convId === conv.id ? s.routines.list.length : 0;
  const card = useRef<HTMLElement>(null);
  useListMotion(card, schedules.map((t) => t.id));
  return (
    <section ref={card} class="bs-card" aria-label="Schedules">
      <div class="bs-card-title">Schedules</div>
      {schedules.length
        ? schedules.map((t) => <TriggerRow key={t.id} c={c} t={t} conv={conv} busy={busy} edit={edit} />)
        : inRecipes
          ? <EmptyPanel size="compact" icon={null} title={inRecipes === 1 ? "1 schedule, kept in Recipes" : `${inRecipes} schedules, kept in Recipes`} body={<>Run, pause or resume {inRecipes === 1 ? "it" : "them"} under Responsibilities.</>} />
          : <EmptyPanel size="compact" icon={null} title="No schedules yet" body={<>Create one so {conv.title} checks in on its own.</>} />}
    </section>
  );
}

/** Labs (Wake me later): the wake-ups the bot set itself, when each fires and what it noted, and a way to cancel each. */
function WakeupsCard({ c, conv }: { c: Controller; conv: Conversation }) {
  const mini = c.mini;
  const [visit, setVisit] = useState(() => ({ on: mini ? mini.settings?.labsWakeLater === true : true, generation: 0 }));
  useEffect(() => {
    if (!mini) return;
    const sync = (settings: Record<string, unknown> | undefined) => {
      const on = settings?.labsWakeLater === true;
      setVisit((previous) => previous.on === on ? previous : { on, generation: previous.generation + 1 });
    };
    const stop = mini.on?.("settings", sync);
    sync(mini.settings);
    return stop;
  }, [mini]);
  // A new enabled visit never inherits the former list or an unfinished read.
  return visit.on ? <WakeupsList key={JSON.stringify([conv.id, visit.generation])} c={c} conv={conv} /> : null;
}

function WakeupsList({ c, conv }: { c: Controller; conv: Conversation }) {
  const [shown, setShown] = useState<{ on: boolean; list: BotWake[] } | undefined>();
  const [reads, setReads] = useState(0);
  const [error, setError] = useState("");
  const [readError, setReadError] = useState("");
  const pending = useRef(new Map<string, "cancelling" | "refreshing">());
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(() => new Set());
  const activeVisit = useRef(false);
  useLayoutEffect(() => {
    activeVisit.current = true;
    return () => { activeVisit.current = false; };
  }, []);
  useEffect(() => {
    let live = true;
    // a stand-in controller (tests, older builds) without wake-ups shows nothing
    if (typeof c.getBotWakes !== "function") return;
    // This read can only release rows whose cancel request already settled when it started.
    const refreshing = [...pending.current].filter(([, phase]) => phase === "refreshing");
    const release = () => {
      if (!refreshing.length) return;
      for (const [id] of refreshing) pending.current.delete(id);
      setPendingIds(new Set(pending.current.keys()));
    };
    void c.getBotWakes(conv.id).then(
      (v) => { if (live && activeVisit.current) { setShown(v); setReadError(""); release(); } },
      (e) => { if (live && activeVisit.current) { setReadError(errText(e) || "Wake-ups could not be read."); release(); } },
    );
    return () => { live = false; };
  }, [c, conv.id, reads]);
  const card = useRef<HTMLElement>(null);
  useListMotion(card, shown?.list.map((w) => w.id) ?? []);
  if (readError) return (
    <section class="bs-card" aria-label="Wake-ups it set">
      <div class="bs-card-title">Wake-ups it set</div>
      <div role="alert" class="bs-error">{readError}</div>
      <Button size="sm" onClick={() => { setReadError(""); setShown(undefined); setReads((n) => n + 1); }}>Retry wake-ups</Button>
    </section>
  );
  if (!shown?.on) return null;
  const cancel = async (id: string) => {
    if (!activeVisit.current || pending.current.has(id)) return;
    pending.current.set(id, "cancelling");
    setPendingIds(new Set(pending.current.keys()));
    setError("");
    try {
      await c.cancelBotWake(conv.id, id);
    } catch (e) {
      if (activeVisit.current) setError(errText(e));
    }
    if (!activeVisit.current) return;
    // A false result may mean the wake is already gone. Let the refreshed list decide.
    pending.current.set(id, "refreshing");
    setReads((n) => n + 1);
  };
  return (
    <section ref={card} class="bs-card" aria-label="Wake-ups it set">
      <div class="bs-card-title">Wake-ups it set</div>
      {shown.list.length ? shown.list.map((w) => (
        <div class="bs-handoff-row" key={w.id} data-flip-key={w.id}>
          <Icon name="clock" size={14} />
          <span class="bd-text">
            <span class="bd-t">{new Date(w.at).toLocaleString()}</span>
            <span class="bd-s">{w.note}</span>
          </span>
          <IconButton icon="trash" label={`Cancel the wake-up at ${new Date(w.at).toLocaleString()}`} disabled={pendingIds.has(w.id)} onClick={() => void cancel(w.id)} />
        </div>
      )) : <EmptyPanel size="compact" icon={null} title="No wake-ups waiting" body={<>{conv.title} can set its own next run while it works. It runs under the same rules and limits as its schedules.</>} />}
      {error && <div role="alert" class="bs-error">{error}</div>}
    </section>
  );
}

const HOPS = [1, 2, 3].filter((x) => x >= BOT_BOUNDS.maxHops.min && x <= BOT_BOUNDS.maxHops.max).map((x) => ({ value: String(x), label: `${x} handoff${x === 1 ? "" : "s"} in a row` }));

function HandoffsCard({ s, conv, list, busy, edit }: { s: UiState; conv: Conversation; list: BotHandoffRule[]; busy: boolean; edit: EditHandoffs }) {
  const others = s.convs.filter((x) => x.bot && x.id !== conv.id);
  const [on, setOn] = useState<BotHandoffRule["on"]>("always");
  const [target, setTarget] = useState("");
  const [keyword, setKeyword] = useState("");
  const [instruction, setInstruction] = useState("");
  const [hops, setHops] = useState("1");
  const [cond, setCond] = useState<HandoffConditionDraft>(EMPTY_CONDITIONS);
  const [error, setError] = useState("");
  const to = others.find((x) => x.id === target) ?? others[0];
  const add = () => {
    if (!to) return;
    setError("");
    if (on === "keyword" && !keyword.trim()) { setError("Enter the keyword that hands the work off."); return; }
    const extra = conditionsOf(cond, on);
    if (!extra.ok) { setError(extra.error); return; }
    const rule: BotHandoffRule = {
      id: newId("hof"), targetBotId: to.id, targetBotTitle: to.title, on, maxHops: Number(hops),
      ...(on === "keyword" ? { keyword: keyword.trim() } : {}),
      ...(instruction.trim() ? { instruction: instruction.trim() } : {}),
      ...extra.value,
    };
    edit((now) => [...now, rule]);
    setKeyword(""); setInstruction(""); setCond(EMPTY_CONDITIONS);
  };
  const card = useRef<HTMLElement>(null);
  useListMotion(card, [...list.map((r) => r.id), "add"]);
  const nameOf = (r: BotHandoffRule) => s.convs.find((x) => x.id === r.targetBotId)?.title ?? r.targetBotTitle ?? "a bot that is gone";
  return (
    <section ref={card} class="bs-card" aria-label="Handoffs">
      <div class="bs-card-title">Bot-to-bot handoff chains</div>
      {list.length ? list.map((r) => (
        <div class="bs-handoff-row" key={r.id} data-flip-key={r.id}>
          <Icon name="right" size={14} />
          <span class="bd-text">
            <span class="bd-t">{HANDOFF_ON[r.on]}{r.on === "keyword" && r.keyword ? ` “${r.keyword}”` : ""} → hand off to {nameOf(r)}</span>
            <span class="bd-s">{[r.instruction ?? "", ...handoffConditionWords(r), `at most ${r.maxHops ?? BOT_BOUNDS.maxHops.max} in a row`].filter(Boolean).join(" · ")}</span>
          </span>
          <IconButton icon="trash" label={`Delete handoff to ${nameOf(r)}`} disabled={busy} onClick={() => edit((now) => now.filter((x) => x.id !== r.id))} />
        </div>
      )) : <EmptyPanel size="compact" icon={null} title="No handoffs yet" body={<>{conv.title} keeps its work to itself.</>} />}
      {others.length ? (
        <fieldset class="bs-group bs-add" data-flip-key="add">
          <legend class="lbl">Add a handoff</legend>
          <div class="bs-fields">
            <Select label="When" value={on} options={(Object.keys(HANDOFF_ON) as BotHandoffRule["on"][]).map((k) => ({ value: k, label: HANDOFF_ON[k] }))} onChange={setOn} />
            <Select label="Hand off to" value={to?.id ?? ""} options={others.map((x) => ({ value: x.id, label: x.title }))} onChange={setTarget} />
            {on === "keyword" && <div><label class="lbl">Keyword<input class="inp" aria-label="Handoff keyword" value={keyword} maxLength={BOT_LIMITS.handoffKeyword} placeholder="needs-review" onInput={(e) => setKeyword(e.currentTarget.value)} /></label></div>}
            <Select label="Loop guard" value={hops} options={HOPS} onChange={setHops} hint="How many handoffs one chain may make." />
          </div>
          <input class="inp" aria-label="Handoff instruction" value={instruction} maxLength={BOT_LIMITS.handoffInstruction} placeholder="What to tell the next bot (optional)" onInput={(e) => setInstruction(e.currentTarget.value)} />
          <HandoffConditions draft={cond} on={on} limits={{ template: BOT_LIMITS.handoffTemplate }} onChange={setCond} />
          <div class="bs-row"><Button size="sm" icon="plus" disabled={busy || list.length >= BOT_LIMITS.handoffs} onClick={add}>Add handoff</Button></div>
        </fieldset>
      ) : <div class="hint">Make a second bot to hand work to.</div>}
      {error && <div role="alert" class="bs-error">{error}</div>}
    </section>
  );
}

/** What a person has changed on Automation and not saved: each list as they started it and as they have made it. */
type AutomationEdit = { triggers?: ListEdit<BotTrigger>; handoffs?: ListEdit<BotHandoffRule> };
const NO_AUTOMATION: AutomationEdit = {};

const AUTOMATION_ROW = ".bs-trigger-card, .bs-handoff-row";
function TriggersTab({ c, s, conv, onChanged, onDirty }: { c: Controller; s: UiState; conv: Conversation; onChanged: () => void; onDirty: (unsaved: boolean) => void }) {
  const open = s.conv?.id === conv.id;
  // Adding, removing or switching a trigger, a schedule or a handoff changes a draft; one Save writes the lists that
  // changed, each laid over the list as it is when Save is pressed. "Create schedule" and Run, Pause and Resume are
  // acts, not settings: they happen at once, and a schedule made while a draft waits is still there after its Save.
  const { draft, waiting, change, discard, save: write, busy, error, saved } = useDraft<AutomationEdit>(conv, NO_AUTOMATION);
  const nowTriggers = conv.botTriggers ?? [];
  const nowHandoffs = conv.botHandoffs ?? [];
  const dirty = waiting && (listChanged(draft.triggers, nowTriggers) || listChanged(draft.handoffs, nowHandoffs));
  useUnsavedMark(dirty, onDirty);
  const editTriggers: EditTriggers = (next) => change((d) => ({ ...d, triggers: editList(d.triggers, nowTriggers, next) }));
  const editHandoffs: EditHandoffs = (next) => change((d) => ({ ...d, handoffs: editList(d.handoffs, nowHandoffs, next) }));
  const save = () => {
    if (busy || !dirty) return;
    void write(async (edits) => {
      const fresh = await c.store.getConversation(conv.id);
      if (!fresh?.bot) throw new Error("This bot no longer exists.");
      const triggers = listToWrite(edits.triggers, fresh.botTriggers ?? [], BOT_LIMITS.triggers, "triggers");
      const handoffs = listToWrite(edits.handoffs, fresh.botHandoffs ?? [], BOT_LIMITS.handoffs, "handoffs");
      if (triggers) await c.saveBotTriggers(conv.id, schedulesToSave(triggers, fresh.botTriggers ?? []));
      if (handoffs) await c.saveBotHandoffs(conv.id, handoffs);
      onChanged();
    });
  };
  const triggers = shownList(draft.triggers, nowTriggers);
  const handoffs = shownList(draft.handoffs, nowHandoffs);
  // A handoff changes what follows a run, never its answer, so only a change to the triggers can be checked.
  const check = useChangeCheck(c, conv, dirty && listChanged(draft.triggers, nowTriggers), JSON.stringify(draft.triggers), (bot) => {
    const next = listToWrite(draft.triggers, bot.botTriggers ?? [], BOT_LIMITS.triggers, "triggers");
    return next ? { ...bot, ...botExtras({ triggers: schedulesToSave(next, bot.botTriggers ?? []) }, true, bot.botTriggers) } : bot;
  });
  // A trigger, schedule or handoff that is deleted hands the keyboard to the next one, or to the button that adds one.
  const root = useRef<HTMLDivElement>(null);
  useKeepFocus(root, ({ gone, at }) => {
    const rows = [...root.current?.querySelectorAll<HTMLElement>(AUTOMATION_ROW) ?? []];
    const next = rows[Math.min(at, rows.length - 1)]?.querySelector<HTMLElement>("button:not(:disabled), input:not(:disabled)");
    const adds = gone.closest(".bs-handoff-row") ? "Add handoff" : "Add trigger";
    return next ?? [...root.current?.querySelectorAll<HTMLElement>("button") ?? []].find((b) => b.textContent?.trim() === adds);
  }, { rows: AUTOMATION_ROW, only: AUTOMATION_ROW });
  return (
    <div ref={root} class="bot-studio">
      <div class="bs-grid">
        <ScheduleBuilder c={c} conv={conv} onChanged={onChanged} />
        <SchedulesCard c={c} s={s} conv={conv} list={triggers} busy={busy} edit={editTriggers} />
        <WakeupsCard c={c} conv={conv} />
        {open ? <Responsibilities c={c} s={s} conv={conv} /> : (
          <section class="bs-card" aria-label="Responsibilities">
            <div class="bs-card-title">Responsibilities</div>
            <div class="muted">Open {conv.title}'s chat to run, pause or resume its schedules.</div>
            <div class="bs-row"><Button size="sm" onClick={() => void c.open(conv.id)}>Open chat</Button></div>
          </section>
        )}
        <BotMailAddress c={c} botId={conv.id} title={conv.title} allow={conv.botMailAllow} />
        <BotWorkSettings c={c} conv={conv} />
        <WorkRulesEditor c={c} conv={conv} />
        <Advanced inUse={triggers.some((t) => t.kind !== "schedule") || !!handoffs.length} wide>
          <div class="bs-grid">
            <TriggersCard c={c} conv={conv} list={triggers} busy={busy} edit={editTriggers} />
            <HandoffsCard s={s} conv={conv} list={handoffs} busy={busy} edit={editHandoffs} />
          </div>
        </Advanced>
      </div>
      <SaveBar title={conv.title} label="Save automation" waiting={dirty} busy={busy} running={false} saved={saved ? "Saved." : undefined} error={error} onSave={save} onDiscard={discard} onCheck={check.open} />
      {check.sheet}
    </div>
  );
}

function PlaygroundTab({ c, s, conv, seed, onChanged }: { c: Controller; s: UiState; conv: Conversation; seed?: BenchSeed; onChanged: () => void }) {
  const [prompt, setPrompt] = useState("");
  const [payload, setPayload] = useState("");
  const [dry, setDry] = useState(true);
  const [error, setError] = useState("");
  const promptId = useFieldId("bs-play");
  const payloadId = useFieldId("bs-payload");
  const going = !!s.playgroundRunning;
  const run = s.playgroundRunId ? s.runs[s.playgroundRunId] : undefined;
  const mine = run?.conversationId === conv.id ? run : undefined;
  // A run outside the open chat is not streamed into the view's state: read its record when it starts and when it ends.
  useEffect(() => {
    if (s.playgroundRunId) void c.loadRun(s.playgroundRunId).catch(() => undefined);
  }, [s.playgroundRunId, going]);
  let payloadError = "";
  if (payload.trim()) {
    try {
      const v: unknown = JSON.parse(payload);
      if (!v || typeof v !== "object" || Array.isArray(v)) payloadError = "The sample must be a JSON object.";
    } catch {
      payloadError = "The sample is not valid JSON.";
    }
  }
  const start = async () => {
    setError("");
    const id = await c.runBotPlayground(conv.id, prompt, { ...(payload.trim() ? { payloadJson: payload } : {}), dryRun: dry });
    if (!id && c.state.error) setError(c.state.error);
  };
  return (
    <>
    <div class="bs-playground">
      <section class="bs-card" aria-label="Test run">
        <div class="bs-card-title">Test {conv.title}</div>
        <div>
          <label class="lbl" for={promptId}>Test prompt</label>
          <textarea id={promptId} class="inp" rows={3} value={prompt} placeholder="What would a schedule, an event or a teammate say to this bot?" onInput={(e) => { setPrompt(e.currentTarget.value); setError(""); }} />
        </div>
        <div>
          <label class="lbl" for={payloadId}>Sample event or webhook data (optional JSON)</label>
          <textarea id={payloadId} class="inp bs-payload" rows={4} spellcheck={false} value={payload} aria-invalid={!!payloadError || undefined} aria-describedby={payloadError ? `${payloadId}-wrong` : undefined} placeholder={'{ "status": "failed", "branch": "main" }'} onInput={(e) => { setPayload(e.currentTarget.value); setError(""); }} />
          {payloadError && <div id={`${payloadId}-wrong`} class="bs-error" role="alert">{payloadError}</div>}
        </div>
        <Checkbox checked={dry} onChange={setDry} label="Dry run (read-only, no writes)" sub="Writes and sends are simulated; what the bot keeps between runs and its memory stay as they were." />
        {!dry && <div class="bs-badge warn" role="status"><Icon name="warn" size={12} />Live test: the bot really acts, within its mode and scopes.</div>}
        <div class="bs-row">
          <Button kind="primary" icon="play" disabled={going || !prompt.trim() || !!payloadError} onClick={() => void start()}>{going ? "Running…" : "Run test"}</Button>
          {going && <Button icon="stop" onClick={() => c.stopBotPlayground()}>Stop</Button>}
          {going && <Spinner size={12} />}
        </div>
        {error && <div class="bs-error" role="alert">{error}</div>}
      </section>
      <section class="bs-card bs-play-out" aria-label="Test output">
        <RunAnnouncer s={s} conv={conv} run={mine} name={conv.title} />
        <div class="bs-card-title">Output &amp; step trace{mine?.dryRun ? <Chip>Dry run</Chip> : null}</div>
        {mine ? <RunBody run={mine} c={c} compact /> : <div class="muted">{going ? "Starting…" : "Run a test to watch every step, simulated write and answer here."}</div>}
      </section>
    </div>
    <TestBench c={c} s={s} conv={conv} seed={seed} onChanged={onChanged} />
    </>
  );
}

type RunFilter = "all" | "ok" | "failed" | "dry";
const RUN_FILTERS: { value: RunFilter; label: string }[] = [{ value: "all", label: "All" }, { value: "ok", label: "Succeeded" }, { value: "failed", label: "Failed" }, { value: "dry", label: "Dry runs" }];
const runSource = (r: RunSummary) => r.triggerSource ?? (r.origin === "worker" ? "automation" : "chat");

/** What a retry came to, in words: it went through, it failed again (and why), or what it did is not known. */
const retryWords = (r: RetryOutcome) =>
  r.status === "delivered" ? "Delivered: the run went through this time."
    : r.status === "failed" ? `Tried again and it failed again: ${r.reason}`
      : `Tried again, but what the run did is not known: ${r.reason} Check what it did before deciding.`;

function DeadLetters({ c, s, conv }: { c: Controller; s: UiState; conv: Conversation }) {
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState<DeadLetterEntry | undefined>();
  const [review, setReview] = useState<{ id: string; scope: string; evidence: DeadLetterEvidence; run?: { id: string; startedAt: number; status: string } }>();
  const [decision, setDecision] = useState<"resolved" | "pending">();
  const reviewScopeKey = () => {
    const { account, org, workspace, project } = c.mini.context ?? {};
    return JSON.stringify([account, org, workspace, project, conv.id]);
  };
  const reviewScope = reviewScopeKey();
  type PendingReview = { id: string; scope: string; evidence: DeadLetterEvidence };
  const reviewRead = useRef<PendingReview>();
  const [readingReview, setReadingReview] = useState<PendingReview>();
  const readingHere = readingReview?.scope === reviewScope ? readingReview : undefined;
  useLayoutEffect(() => {
    setReadingReview(undefined);
    return () => { reviewRead.current = undefined; };
  }, [c, reviewScope]);
  const scope = useRef(conv.id);
  scope.current = conv.id;
  useEffect(() => { setReview(undefined); setDecision(undefined); setNote(""); setBusy(""); }, [conv.id]);
  const list = s.deadLetters.filter((d) => d.conversationId === conv.id && (d.status === "pending" || d.status === "retrying"));
  /** Run one action on a run and say what came of it: `fn` answers with the words to show. */
  const act = async (d: DeadLetterEntry, fn: () => Promise<string>) => {
    setBusy(d.id);
    setNote("");
    try {
      const result = await fn();
      if (scope.current === d.conversationId) setNote(result);
    } catch (e) {
      if (scope.current === d.conversationId) setNote(errText(e));
    } finally {
      if (scope.current === d.conversationId) setBusy("");
    }
  };
  const reviewedRow = review?.scope === conv.id ? list.find(d => d.id === review.id && sameDeadLetterEvidence(d, review.evidence)) : undefined;
  const reviewRetry = async (entry: DeadLetterEntry) => {
    const evidence = deadLetterEvidence(entry);
    if (!evidence || busy || reviewRead.current || reviewScopeKey() !== reviewScope) return;
    const exact = () => c.state.deadLetters.some(row => !row.legacy && row.id === entry.id &&
      row.conversationId === entry.conversationId && sameDeadLetterEvidence(row, evidence));
    if (!exact()) return;
    const check = { id: entry.id, scope: reviewScope, evidence };
    reviewRead.current = check;
    setReadingReview(check);
    setReview(undefined); setDecision(undefined); setNote("");
    const current = () => reviewRead.current === check && reviewScopeKey() === check.scope;
    try {
      const run = await c.inspectDeadLetterRetry(entry.id, entry.conversationId, evidence);
      if (current() && exact()) setReview({
        id: entry.id, scope: entry.conversationId, evidence,
        ...(run ? { run: { id: run.id, startedAt: run.startedAt, status: run.status } } : {}),
      });
    } catch (e) {
      if (current()) await c.loadDeadLetters(entry.conversationId).catch(() => undefined);
      if (current()) setNote(errText(e));
    } finally {
      if (reviewRead.current === check) { reviewRead.current = undefined; setReadingReview(undefined); }
    }
  };
  // Nothing undelivered: the card is for a run that needs a decision, so it is not there until one does.
  if (!list.length && s.deadLettersError === undefined && !(s.legacyDeadLetters ?? 0) && !note && !busy && !asking) return null;
  return (
    <section class="bs-card" aria-label="Undelivered runs">
      <div class="bs-card-title">Undelivered runs{list.length ? <Chip tone="danger">{list.length}</Chip> : null}</div>
      {s.deadLettersError !== undefined ? <LoadFailed what="undelivered runs" reason={s.deadLettersError} onRetry={() => void c.loadDeadLetters(conv.id).catch(() => undefined)} /> : list.length ? list.map((d) => (
        <div class="bs-dlq-row" key={d.id} data-legacy={d.legacy ? "true" : undefined}>
          <span class="bd-text">
            <span class="bd-t">{d.prompt.replace(/\s+/g, " ").slice(0, 140)}{d.legacy && <Chip>Older version</Chip>}</span>
            <span class="bs-dlq-err">{d.error}</span>
            <span class="bd-s">{[d.source, `${d.attempts} attempt${d.attempts === 1 ? "" : "s"}`, `failed ${stampText(d.failedAt)}`, d.outcomeUnknown ? "retry outcome unknown" : d.status === "retrying" ? "retrying…" : ""].filter(Boolean).join(" · ")}</span>
            {d.outcomeUnknown && <span class="bs-dlq-err">{d.outcomeUnknown.error} Check what the run did before deciding.</span>}
            {d.legacy && <span class="bd-s">Read only: an older version of the agent still owns it and may retry or change it. Import it below once every older version has stopped.</span>}
          </span>
          {d.legacy ? null : d.outcomeUnknown ? (
            <>
              <Button size="sm" kind="ghost" label={`Review retry outcome: ${d.prompt.slice(0, 60)}`}
                disabled={!!busy || !!readingHere} onClick={() => void reviewRetry(d)}>Review retry outcome</Button>
              {readingHere?.id === d.id && sameDeadLetterEvidence(d, readingHere.evidence) && (
                <p role="status">Checking this retry’s saved trace…</p>
              )}
              {reviewedRow?.id === d.id && review && (review.run
                ? <div aria-label="Reviewed retry evidence">
                    <p>This retry started {stampText(review.run.startedAt)}. Run status: {review.run.status}. The trace alone may not prove the action completed.</p>
                    <Button size="sm" kind="ghost" disabled={!!busy || !!readingHere} onClick={() => void act(d, async () => {
                      const run = await c.inspectDeadLetterRetry(d.id, d.conversationId, review.evidence);
                      if (scope.current === d.conversationId && run && run.id === review.run?.id) openRun(c, run.id);
                      else return "The exact trace is unavailable. Review the retry again.";
                      return "";
                    })}>Inspect retry trace</Button>
                    <Button size="sm" kind="primary" disabled={!!busy || !!readingHere} onClick={() => setDecision("resolved")}>Mark work done…</Button>
                    <Button size="sm" kind="ghost" disabled={!!busy || !!readingHere} onClick={() => setDecision("pending")}>Allow retry later…</Button>
                  </div>
                : <p role="status">Mini can’t verify a trace for this exact retry. No outcome has been recorded, and Mini won’t retry it.</p>)}
            </>
          ) : d.status === "retrying" ? (
            <Button size="sm" kind="ghost" label={`Check retry: ${d.prompt.slice(0, 60)}`} disabled={!!busy || !!readingHere} onClick={() => void act(d, async () => {
              const how = await c.reconcileDeadLetter(d.id);
              if (how === "unknown") throw new Error("Its run ended without recording what it did. Check it, then choose.");
              return "Given back to retry.";
            })}>Check retry</Button>
          ) : (
            <Button size="sm" kind="primary" label={`Retry now: ${d.prompt.slice(0, 60)}`} disabled={!!busy || !!readingHere} onClick={() => void act(d, async () => retryWords(await c.retryDeadLetter(d.id)))}>{busy === d.id ? "Working…" : "Retry now"}</Button>
          )}
          {!d.legacy && !d.outcomeUnknown && <Button size="sm" kind="ghost" label={`Discard: ${d.prompt.slice(0, 60)}`} disabled={!!busy || !!readingHere} onClick={() => setAsking(d)}>Discard</Button>}
        </div>
      )) : <div class="muted">Nothing waiting. Automated runs that fail for good are kept here to retry or discard.</div>}
      {decision && review?.run && reviewedRow && (
        <Confirm title={decision === "resolved" ? "Mark this retry’s work done?" : "Allow this retry to be tried again later?"}
          body={`This applies only to the retry started ${stampText(review.run.startedAt)}. Nothing runs now.`}
          kind="primary" confirmLabel={decision === "resolved" ? "Mark work done" : "Allow retry later"}
          onCancel={() => setDecision(undefined)}
          onConfirm={async () => {
            const savedDecision = decision;
            setDecision(undefined); setReview(undefined);
            await act(reviewedRow, async () => {
              if (scope.current !== review.scope) return "The bot changed. Nothing was updated.";
              try {
                const run = await c.inspectDeadLetterRetry(reviewedRow.id, review.scope, review.evidence);
                if (!run || scope.current !== review.scope) return "The exact trace is unavailable. Nothing was updated.";
                await c.reconcileDeadLetter(reviewedRow.id, savedDecision, review.evidence);
                return savedDecision === "resolved" ? "Marked done." : "Waiting to retry.";
              } catch (e) {
                if (scope.current === review.scope) await c.loadDeadLetters(review.scope).catch(() => undefined);
                throw e;
              }
            });
          }} />
      )}
      {asking && (
        <Confirm
          title={`Discard the run "${asking.prompt.replace(/\s+/g, " ").slice(0, 60)}"?`}
          body="Mini drops this run and its saved details for good. It will not be retried. This cannot be undone."
          confirmLabel="Discard run"
          onCancel={() => setAsking(undefined)}
          onConfirm={async () => {
            await c.discardDeadLetter(asking.id);
            setAsking(undefined);
            setNote("Discarded.");
          }}
        />
      )}
      {note && <div class="muted" role="status">{note}</div>}
      {/* Workspace-wide and counted on its own: the list above is this bot's, capped, with older entries last. */}
      {(s.legacyDeadLetters ?? 0) > 0 && <LegacyImport c={c} count={s.legacyDeadLetters!} onDone={setNote} />}
    </section>
  );
}

/**
 * The explicit move of an older version's dead letters into this version's store. Mini cannot tell whether an older
 * version is still running, so the import waits for the person's word that every one has stopped. What it did is said
 * by the queue (`onDone`): this panel goes away once nothing older is left.
 */
function LegacyImport({ c, count, onDone }: { c: Controller; count: number; onDone: (note: string) => void }) {
  const [stopped, setStopped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const run = async () => {
    setBusy(true);
    setNote("");
    try {
      const r = await c.importLegacyDeadLetters(stopped);
      const parts = [`Imported ${r.imported.length}.`];
      if (r.skipped.length) parts.push(`Skipped ${r.skipped.length} (already here, already decided, or their bot was deleted).`);
      if (r.remaining.length) parts.push(`${r.remaining.length} left with the older version: the queue is full of runs still to handle. Retry, resolve or discard some, then import again.`);
      onDone(parts.join(" "));
      setStopped(false);
    } catch (e) {
      setNote(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="bs-dlq-legacy" role="group" aria-label="Import older undelivered runs">
      <div class="bd-t">Failed runs kept by an older version: {count}</div>
      <div class="muted">
        Until they are imported they cannot be retried or discarded here. Importing moves every older undelivered run in this workspace, for every bot.
        Only import once every older version of the agent has stopped (other windows, workers or devices still running an earlier release):
        one still running may retry or change its copy afterwards, and the event could run twice.
      </div>
      <label class="br-check"><input type="checkbox" checked={stopped} disabled={busy} onChange={(e) => setStopped(e.currentTarget.checked)} /> Every older version of the agent has stopped.</label>
      <Button size="sm" kind="primary" disabled={!stopped || busy} onClick={() => void run()}>{busy ? "Importing…" : "Import older undelivered runs"}</Button>
      {note && <div class="muted" role="status">{note}</div>}
    </div>
  );
}

const keyAge = (at: number) => dur(Math.max(0, Date.now() - at));
/** What a pending key is waiting on, in plain words. */
function keyState(k: IdempotencyEntry): string {
  if (k.unknownSince) return "what its firing did is unknown";
  if (k.heldAs) return `held as dead letter ${k.heldAs}`;
  if (k.runId) return `its run ${k.runId} has not settled it`;
  return "its firing has not started a run";
}
/** What a recovery did, for the person. `undefined`: it needs their decision. */
function recoveryNote(r: IdempotencyRecovery): string | undefined {
  switch (r.status) {
    case "absent": case "settled": return "Already settled; nothing to recover.";
    case "held":
      return r.reason === "grace"
        ? "Its firing may still be starting. Check again 15 minutes after it was claimed."
        : r.reason === "admission_in_progress"
          ? "Its firing holds the bot and may still start its run. Recover the bot first."
          : "Its run still holds the bot. Recover the bot first: that settles this key.";
    case "released": return "Given back: nothing ran, so a repeat of the event may run.";
    case "queued": return `Settled to dead letter ${r.deadLetterId}: repeats of the event get that answer.`;
    case "decided": return r.decision === "ran" ? "Kept as fired: repeats of the event are ignored for 24 hours." : "Given back: a repeat of the event may run.";
    case "unknown": return undefined;
  }
}

/**
 * A bot's trigger idempotency keys still pending, with their recovery: Mini settles what it can prove, and a key whose
 * firing's outcome is unknown waits for the person's decision (it ran, or it may run again), never decided for them.
 */
function HeldKeys({ c, conv }: { c: Controller; conv: Conversation }) {
  const [keys, setKeys] = useState<IdempotencyEntry[]>([]);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [deciding, setDeciding] = useState<Record<string, true>>({});
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState<string | undefined>();
  const load = async () => {
    try {
      setKeys(await c.listHeldKeys(conv.id));
      setFailed(undefined);
    } catch (e) {
      setFailed(errText(e));
    }
  };
  useEffect(() => { setDeciding({}); setChecked({}); setNote(""); void load(); }, [conv.id]);
  const recover = async (entry: IdempotencyEntry, decision?: "ran" | "rerun") => {
    const { key } = entry;
    const witness = heldKeyWitness(entry);
    if (decision && !checked[witness]) return;
    setBusy(key);
    setNote("");
    try {
      const r = decision ? await c.recoverHeldKey(conv.id, key, decision, witness) : await c.recoverHeldKey(conv.id, key, undefined);
      const said = recoveryNote(r);
      if (said === undefined) {
        setDeciding((d) => ({ ...d, [witness]: true }));
        setNote(r.status === "unknown" && r.legacy
          ? "An older version claimed this key without recording its firing, so whether its event ran is unknown. Check what it did, then choose."
          : r.status === "unknown" && r.deadLetterId
            ? `Its firing was being held as dead letter ${r.deadLetterId}, which is not there. Check whether the event was handled, then choose.`
            : "Its run ended without settling it, and what it did is unknown. Check what it did, then choose.");
      } else {
        setDeciding(({ [witness]: _d, ...rest }) => rest);
        setNote(said);
      }
    } catch (e) {
      setNote(errText(e));
    } finally {
      setBusy("");
      await load();
    }
  };
  if (!keys.length && failed === undefined && !note && !busy) return null;
  return (
    <section class="bs-card" aria-label="Held trigger keys">
      <div class="bs-card-title">Held trigger keys{keys.length ? <Chip>{keys.length}</Chip> : null}</div>
      {failed !== undefined ? <LoadFailed what="held trigger keys" reason={failed} onRetry={() => void load()} /> : keys.length ? keys.map((k) => {
        const witness = heldKeyWitness(k);
        const decide = !!(deciding[witness] || k.unknownSince);
        return (
          <div class="bs-dlq-row" key={k.key} data-key={k.key}>
            <span class="bd-text">
              <span class="bd-t">{k.key}</span>
              <span class="bd-s">{[k.source, `claimed ${keyAge(k.at)} ago`, keyState(k)].filter(Boolean).join(" · ")}</span>
              {decide && <label class="br-check"><input type="checkbox" checked={!!checked[witness]} disabled={!!busy} onChange={(e) => setChecked((x) => ({ ...x, [witness]: e.currentTarget.checked }))} /> I checked what this firing already did.</label>}
            </span>
            {decide ? (
              <>
                <Button size="sm" kind="primary" label={`It ran: ${k.key}`} disabled={!!busy || !checked[witness]} onClick={() => void recover(k, "ran")}>It ran</Button>
                <Button size="sm" kind="ghost" label={`Let it run again: ${k.key}`} disabled={!!busy || !checked[witness]} onClick={() => void recover(k, "rerun")}>Let it run again</Button>
              </>
            ) : (
              <Button size="sm" kind="ghost" label={`Recover key: ${k.key}`} disabled={!!busy} onClick={() => void recover(k)}>{busy === k.key ? "Checking…" : "Recover"}</Button>
            )}
          </div>
        );
      }) : <div class="muted">Nothing is stuck. A trigger that was cut off before its run was recorded shows here, so you can say whether to run it again.</div>}
      {note && <div class="muted" role="status">{note}</div>}
    </section>
  );
}

function RunsTab({ c, s, conv, onLoad }: { c: Controller; s: UiState; conv: Conversation; onLoad: (seed: Omit<BenchSeed, "n">) => void }) {
  const [filter, setFilter] = useState<RunFilter>("all");
  const all = s.tasks.runs.filter((r) => r.conversationId === conv.id);
  const runs = all.filter((r) => (filter === "ok" ? r.status === "done" : filter === "failed" ? r.status === "error" : filter === "dry" ? !!r.dryRun : true));
  return (
    <div class="bs-grid">
      <CircuitAlert c={c} s={s} conv={conv} />
      {s.conv?.id === conv.id && <RecoveryBanner c={c} s={s} conv={conv} />}
      <section class="bs-card bs-wide" aria-label="Runs">
        <div class="bs-card-title">Runs<span class="muted">{!s.tasks.readError && all.length ? `${runs.length} of ${all.length}` : ""}</span></div>
        <Segmented kind="choice" label="Filter runs" items={RUN_FILTERS} value={filter} onChange={setFilter} />
        {s.tasks.readError ? <LoadFailed what="runs" reason="" onRetry={() => void c.refreshTasks()} />
          : !s.tasks.loaded ? <div class="muted" role="status"><Spinner size={10} /> Loading runs…</div> : runs.length ? (
          <div class="bs-table-wrap" tabIndex={0} role="region" aria-label="Past runs">
            <table class="bs-runs">
              <thead><tr><th scope="col">Status</th><th scope="col">Trigger</th><th scope="col">Started</th><th scope="col">Duration</th><th scope="col">Steps</th><th scope="col">Tokens</th><th scope="col"><span class="visually-hidden">Trace</span></th></tr></thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td><StatusPill status={r.status} /></td>
                    <td>{runSource(r)}{r.dryRun && <Chip class="bs-run-chip">Dry run</Chip>}</td>
                    <td>{stampText(r.startedAt)}</td>
                    <td>{r.endedAt ? dur(r.endedAt - r.startedAt) : "—"}</td>
                    <td>{r.steps}</td>
                    <td>{kTokens(r.tokens.inputTokens + r.tokens.outputTokens)}</td>
                    <td><Button size="sm" kind="ghost" label={`Inspect trace: ${r.title}`} onClick={() => openRun(c, r.id)}>Inspect</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div class="muted">{all.length ? "No runs match this filter." : `${conv.title} has not run yet.`}</div>}
      </section>
      <RunLedger c={c} s={s} conv={conv} onLoad={onLoad} />
      <HealthCard conv={conv} />
      <DeadLetters c={c} s={s} conv={conv} />
      <HeldKeys c={c} conv={conv} />
      <div class="bs-card"><BotState c={c} conv={conv} running={!!s.sessions[conv.id]?.running} /></div>
    </div>
  );
}

/** AGT-47: the bot's working memory, key by key, on a tab of its own (it was a card on Behaviour). */
function MemoryTab({ c, s, conv }: { c: Controller; s: UiState; conv: Conversation }) {
  return <div class="bs-card"><MemoryInspector c={c} conv={conv} running={!!s.sessions[conv.id]?.running} /></div>;
}

function StudioPanels({ c, s, conv, tab, onTab, reload, hold }: { hold: AskFirst["hold"]; c: Controller; s: UiState; conv: Conversation; tab: BotStudioTab; onTab: (t: BotStudioTab) => void; reload: () => void }) {
  // Profile and Behaviour are always there; the heavier tabs mount when first opened and keep what was typed in them.
  const [seen, setSeen] = useState<BotStudioTab[]>([tab]);
  useEffect(() => { setSeen((v) => (v.includes(tab) ? v : [...v, tab])); }, [tab]);
  useEffect(() => { void c.loadDeadLetters(conv.id).catch(() => undefined); }, [conv.id]);
  useEffect(() => { if (tab === "runs") void c.loadTasks().catch(() => undefined); }, [tab, conv.id]);
  const has = (t: BotStudioTab) => t === tab || seen.includes(t);
  // A ledger run put on the Test Bench: the bench takes it, and its tab opens.
  const [seed, setSeed] = useState<BenchSeed | undefined>();
  const loadSeed = (x: Omit<BenchSeed, "n">) => { setSeed((p) => ({ ...x, n: (p?.n ?? 0) + 1 })); onTab("playground"); };
  // Which tabs hold changes that are not saved yet, so the strip can say so from any tab; the changes stay in their tabs.
  const [unsaved, setUnsaved] = useState<Partial<Record<BotStudioTab, boolean>>>({});
  const mark = (t: BotStudioTab) => (on: boolean) => setUnsaved((u) => (!!u[t] === on ? u : { ...u, [t]: on }));
  const waits = Object.values(unsaved).some(Boolean);
  useEffect(() => { hold(waits); return () => hold(false); }, [waits]);
  const items = STUDIO_TABS.map((t) => ({ value: t.value, label: unsaved[t.value] ? <>{t.label}<span class="bs-tab-mark" aria-hidden="true">•</span><span class="visually-hidden">, unsaved changes</span></> : t.label }));
  // The panels stay mounted (each keeps what was typed in it); the one picked settles into place.
  const panels = useRef<Partial<Record<BotStudioTab, HTMLDivElement | null>>>({});
  const shown = useRef<HTMLDivElement | null>(null);
  shown.current = panels.current[tab] ?? null;
  useSettle(shown, tab, SETTLE_SM);
  const panel = (t: BotStudioTab) => ({ role: "tabpanel" as const, class: "bs-panel", "aria-label": STUDIO_TABS.find((x) => x.value === t)!.label, hidden: tab !== t, "data-tab": t, ref: (el: HTMLDivElement | null) => { panels.current[t] = el; } });
  return (
    <>
      <div class="bs-tabs"><Tabs label={`${conv.title}: settings sections`} items={items} value={tab} onChange={onTab} /></div>
      <div {...panel("overview")}><ProfileTab c={c} s={s} conv={conv} onDirty={mark("overview")} /></div>
      <div {...panel("builder")}><BuilderTab c={c} s={s} conv={conv} onSaved={reload} onDirty={mark("builder")} /></div>
      <div {...panel("triggers")}>{has("triggers") && <TriggersTab c={c} s={s} conv={conv} onChanged={reload} onDirty={mark("triggers")} />}</div>
      <div {...panel("playground")}>{has("playground") && <PlaygroundTab c={c} s={s} conv={conv} seed={seed} onChanged={reload} />}</div>
      <div {...panel("runs")}>{has("runs") && <RunsTab c={c} s={s} conv={conv} onLoad={loadSeed} />}</div>
      <div {...panel("memory")}>{has("memory") && <MemoryTab s={s} c={c} conv={conv} />}</div>
    </>
  );
}

/** The master-detail Studio: every bot and the templates on the left, the picked bot (or a new one) on the right. */
function BotStudioShell({ c, s, botId, tab, given, onSelect, onTab, ask }: { /** Looks after what is not saved yet. */ ask: AskFirst; c: Controller; s: UiState; botId: string | undefined; tab: BotStudioTab; given?: Conversation; onSelect: (id: string | undefined) => void; onTab: (t: BotStudioTab) => void }) {
  const bots = s.convs.filter((x) => x.bot);
  const { conv, missing, unavailable, reload, retry } = useBot(c, s, botId, given);
  const [bp, setBp] = useState(BLANK_TEMPLATE);
  // Without a bot picked the Studio opens on the fleet; a template, a ready-made bot or "New bot" swaps it for the create flow.
  const [home, setHome] = useState(true);
  // A template picked while a new bot is being made only fills in its form.
  const startNew = (id: string) => (!botId && !home ? setBp(id) : ask.leave(() => { setBp(id); setHome(false); onSelect(undefined); }));
  const goHome = () => { setHome(true); onSelect(undefined); };
  // Another bot, the fleet or the create flow picked: the right side settles into place.
  const main = useRef<HTMLDivElement>(null);
  useSettle(main, botId ?? (home ? "" : "new"), SETTLE_SM);
  // The picked bot stands in sight in the list, which scrolls: down beside the panel, sideways above it on a phone.
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const ul = list.current, on = ul?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!ul || !on) return;
    const box = ul.getBoundingClientRect(), at = on.getBoundingClientRect();
    if (at.left < box.left || at.right > box.right) ul.scrollLeft += at.left - box.left;
    if (at.top < box.top || at.bottom > box.bottom) ul.scrollTop += at.top - box.top;
  }, [botId]);
  return (
    <div class="bs-studio">
      <nav class="bs-sidebar" aria-label="Bots and templates" data-bot={botId ? "" : undefined}>
        <button type="button" class="bsx-home" aria-pressed={!botId && home} onClick={() => ask.leave(goHome)}><Icon name="grid" size={14} /><span>All bots</span></button>
        <div class="bs-side-head"><span class="lbl">Bots</span><Button size="sm" icon="plus" onClick={() => startNew(BLANK_TEMPLATE)}>New bot</Button></div>
        {bots.length ? (
          <ul ref={list} class="bs-bots">
            {bots.map((b) => {
              const t = botHealthTone(s, b);
              return (
                <li key={b.id}>
                  <button type="button" class="bs-bot" aria-current={b.id === botId ? "true" : undefined} onClick={() => { if (b.id !== botId) ask.leave(() => onSelect(b.id)); }}>
                    <BotFace s={s} bot={b} size="md" />
                    <span class="bs-bot-text"><b title={b.title}>{b.title}</b><span>{b.botRole || "Assistant"}</span></span>
                    <span class={`bs-dot ${t.tone}`} role="img" aria-label={t.label} title={t.label} />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : <EmptyPanel size="compact" icon={null} title="No bots yet" body="Start from a template below." />}
        <div class="lbl bs-tpl-lbl" id="bs-tpl-lbl">Template gallery</div>
        <div class="bs-templates" role="group" aria-labelledby="bs-tpl-lbl">
          {ALL_BLUEPRINTS.map((b) => (
            <button type="button" class="bs-tpl" data-tpl={b.id} aria-pressed={!botId && !home && bp === b.id} title={b.blurb} onClick={() => startNew(b.id)}>
              <BotLookFace look={{ seed: templateSeed(b.id) }} size="sm" />
              <span>{b.title}</span>
            </button>
          ))}
        </div>
      </nav>
      <div ref={main} class="bs-main">
        {!botId ? (home ? <FleetHome c={c} s={s} onSelect={onSelect} onStart={startNew} /> : <div class="bs-panel"><BotCreate c={c} s={s} template={bp} onTemplate={setBp} hold={ask.hold} onCreated={onSelect} onCancel={goHome} /></div>)
          : conv ? <StudioPanels key={conv.id} c={c} s={s} conv={conv} tab={tab} onTab={onTab} reload={reload} hold={ask.hold} />
            : unavailable ? <div class="bs-panel"><LoadFailed what="this bot" reason="" onRetry={retry} /></div>
            : missing ? <div class="muted bs-panel" role="status">This bot no longer exists. Pick another, or start a new one.</div>
              : <div class="muted bs-panel" role="status"><Spinner size={12} /> Loading…</div>}
      </div>
    </div>
  );
}

const STUDIO_WIDTH = 1040;
const NOT_SAVED = "What you changed here will be lost.";

/** "Bot settings": the Studio, opened on the chat's bot and its Behaviour tab. */
export function BotSettingsSheet({ c, s, conv, onClose }: { c: Controller; s: UiState; conv: Conversation; onClose: () => void }) {
  const [botId, setBotId] = useState<string | undefined>(conv.id);
  const [tab, setTab] = useState<BotStudioTab>("builder");
  const ask = useAskFirst(NOT_SAVED), leave = () => ask.leave(onClose);
  return (
    <><Sheet title="Bot settings" sub={conv.title} label="Bot settings" width={STUDIO_WIDTH} onClose={leave} scrim footer={<Button onClick={leave}>Close</Button>}>
      <BotStudioShell ask={ask} c={c} s={s} botId={botId} tab={tab} given={conv} onSelect={(id) => { setBotId(id); if (id) setTab("overview"); }} onTab={setTab} />
    </Sheet>{ask.question}</>
  );
}

/** The mounted modal that shows the Studio, and the others waiting to take over when it goes. */
let studioOwner: object | undefined;
const studioWaiting = new Set<() => void>();

/** Bot Studio as the controller opens it (`openBotStudio`): on a bot, or on a new one. Only one shows at a time. */
export function BotStudioModal({ c, s }: { c: Controller; s: UiState }) {
  // Two places may mount it (the bot's header, the chat view): one owns it, and the next takes over when that one unmounts.
  const token = useRef({}).current;
  const [, bump] = useState(0);
  useEffect(() => {
    const claim = () => { if (!studioOwner) { studioOwner = token; bump((n) => n + 1); } };
    claim();
    studioWaiting.add(claim);
    return () => {
      studioWaiting.delete(claim);
      if (studioOwner === token) { studioOwner = undefined; [...studioWaiting].forEach((f) => f()); }
    };
  }, []);
  const ask = useAskFirst(NOT_SAVED);
  if (studioOwner !== token || !s.studioOpen) return null;
  const close = () => ask.leave(() => c.closeBotStudio());
  const title = s.convs.find((x) => x.id === s.studioBotId)?.title;
  return (
    <><Sheet title={s.studioBotId ? "Bot settings" : "Bots"} sub={title ?? "Your bots, and templates to start from"} label={s.studioBotId ? "Bot settings" : "Bots"} width={STUDIO_WIDTH} onClose={close} scrim footer={<Button onClick={close}>Close</Button>}>
      <BotStudioShell ask={ask} c={c} s={s} botId={s.studioBotId} tab={s.studioTab} onSelect={(id) => c.openBotStudio(id)} onTab={(t) => c.set({ studioTab: t })} />
    </Sheet>{ask.question}</>
  );
}

/** A panel in the bot's chat whose buttons go once pressed: the keyboard stays in it, or goes on to the message box when it goes too. */
function useOnToChat(): (el: HTMLElement | null) => void {
  const box = useRef<HTMLElement | null>(null);
  // In Bot settings the message box is behind the sheet, which looks after the keyboard itself.
  const keep = useKeepFocusRef<HTMLElement>(() => firstControl([box.current?.isConnected ? box.current : null]) ?? (document.querySelector(".mini-sheet") ? null : messageBox()));
  return useCallback((el: HTMLElement | null) => { if (el) box.current = el; keep(el); }, [keep]);
}

/**
 * Shown only when something is stuck: a message whose sending was interrupted, a hold an earlier run never released, or
 * an interrupted deletion. Each says what happened in plain words and keeps the explicit check before anything is cleared.
 * A hold lists, by id, every approval request its run left open on the host (each confirmed on its own) and the
 * follow-up writes it left undone. Follow-ups settled by earlier releases stay listed (collapsed) for the record.
 */
export function RecoveryBanner({ c, s, conv }: { c: Controller; s: UiState; conv: Conversation }) {
  const runningHere = !!s.sessions[conv.id]?.running;
  const last = conv.lastRunId ? s.runs[conv.lastRunId] : undefined;
  const open = last && (last.status === "running" || last.status === "waiting") ? { id: last.id, ...(last.resume ? { beat: last.resume.heartbeatAt } : {}) } : undefined;
  const v = recoveryView({ status: s.botStatus, convId: conv.id, runningHere, pendingSend: !!s.failedSend, ...(open ? { run: open } : {}) });
  const [checked, setChecked] = useState(false);
  const [deleteChecked, setDeleteChecked] = useState(false);
  const [notSentChecked, setNotSentChecked] = useState(false);
  const [resolved, setResolved] = useState<readonly string[]>([]);
  const [reconciled, setReconciled] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setChecked(false); setDeleteChecked(false); setResolved([]); setReconciled(false); }, [JSON.stringify(s.botStatus?.locked ?? null), JSON.stringify(s.botStatus?.deletion ?? null)]);
  useEffect(() => { setNotSentChecked(false); }, [s.failedSend?.id]);
  const keyboard = useOnToChat();
  const log = s.botStatus?.convId === conv.id ? s.botStatus.reconcileLog ?? [] : [];
  const logView = log.length ? <ReconcileLog log={log} /> : null;
  if (!v.lock && !v.send && v.deletion === "none") {
    if (!note && !logView) return null;
    return <>{note && <Banner class="bot-recovery-note" tone="ok" role="status">{note}</Banner>}{logView}</>;
  }
  const name = conv.title;
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); } catch (e) { setNote(errText(e)); } finally { setBusy(false); }
  };
  // Sealed: the holder itself recorded that it writes nothing more. Unsealed: nothing shows whether it is still working.
  // Requests left pending on the host and follow-ups left undone each need their own confirmation, whoever holds it.
  const { sealed, requests, reconcile } = lockChecks(s.botStatus?.locked);
  const needsHandRepair = !!reconcile && !reconcile.repair;
  const ready = checked && requests.every((r) => resolved.includes(r)) && (!needsHandRepair || reconciled);
  // What is still unticked, said beside the button: one box left points at it, several are named.
  const openRequests = requests.filter((r) => !resolved.includes(r)).length;
  const left = [
    ...(checked ? [] : ["what it already changed"]),
    ...(openRequests ? [`${openRequests} approval request${openRequests === 1 ? "" : "s"}`] : []),
    ...(needsHandRepair && !reconciled ? ["the follow-up records"] : []),
  ];
  const leftCount = (checked ? 0 : 1) + openRequests + (needsHandRepair && !reconciled ? 1 : 0);
  const missingId = `br-missing-${conv.id}`;
  const toggleRequest = (id: string, on: boolean) => setResolved((cur) => (on ? [...cur.filter((r) => r !== id), id] : cur.filter((r) => r !== id)));
  const release = () => act(async () => {
    const ok = await c.recoverBot(conv.id, s.botStatus?.locked, {
      ...(sealed ? {} : { holderStopped: true }),
      ...(requests.length ? { resolvedRequests: requests.filter((r) => resolved.includes(r)) } : {}),
      ...(needsHandRepair && reconciled ? { reconciled: true } : {}),
    });
    setNote(ok ? `Hold released. ${name} is ready.` : "The hold changed in the meantime. Check again before releasing it.");
  });
  const keep = () => act(async () => {
    const ok = await c.recoverBotDeletion(conv.id, s.botStatus?.deletion);
    setNote(ok ? `Deletion cancelled. ${name} stays.` : "The deletion changed in the meantime. Check again.");
  });
  const q = s.failedSend;
  const composerText = () => document.querySelector<HTMLTextAreaElement>("#ag-input")?.value ?? "";
  // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
  const quote = q && <blockquote class="br-quote" tabIndex={0} aria-label={`Your message to ${name}`}>“{q.text}”{q.attachments?.length ? <span class="muted"> · {q.attachments.length} attachment{q.attachments.length === 1 ? "" : "s"}</span> : null}</blockquote>;
  return (
    <section ref={keyboard} class="bot-recovery" aria-label={`${name} needs a check`}>
      {v.send && q?.admitted && (
        <div class="br-part" role="alert">
          <div class="br-title"><Icon name="info" size={14} />A message to {name} may already have been sent</div>
          <div class="br-body">A run had already started on it when it stopped, so it may have reached {name} and its actions may have run. Mini won't send it again. Check the chat and what {name} changed, then say what happened.</div>
          {quote}
          <label class="br-check"><input type="checkbox" checked={notSentChecked} disabled={v.lock} onChange={(e) => setNotSentChecked(e.currentTarget.checked)} /> I checked: it was not sent, and nothing it asked for was done.</label>
          <div class="br-acts">
            <Button size="sm" disabled={v.lock || busy} onClick={() => void act(() => c.discardFailedSend())}>It was sent: clear copy</Button>
            <Button size="sm" kind="ghost" disabled={v.lock || busy || !notSentChecked} onClick={() => void act(() => c.restoreFailedSend(composerText(), { notSent: true }))}>Not sent: restore to composer</Button>
          </div>
          {v.lock && <div class="br-hint">{name} may still be working on it. Release {name}'s hold below once you've checked; then say what happened.</div>}
        </div>
      )}
      {v.send && q && !q.admitted && (
        <div class="br-part" role="alert">
          <div class="br-title"><Icon name="info" size={14} />A message to {name} wasn't confirmed</div>
          <div class="br-body">Mini kept a copy and won't send it again by itself, so it may or may not have reached {name}. Look at the chat, then put the message back in the composer or clear it.</div>
          {quote}
          <div class="br-acts">
            <Button size="sm" onClick={() => void c.restoreFailedSend(composerText())}>Restore to composer</Button>
            <Button size="sm" kind="ghost" onClick={() => void c.discardFailedSend()} disabled={v.lock}>Clear saved copy</Button>
          </div>
          {v.lock && <div class="br-hint">Release {name}'s hold below first; then you can clear the copy.</div>}
        </div>
      )}
      {v.lock && (
        <div class="br-part">
          {sealed ? (
            <>
              <div class="br-title"><Icon name="clock" size={14} />{name} is waiting for a check</div>
              <div class="br-body">Its last run has stopped, but didn't end cleanly: it failed, was stopped, an action's result is unknown, or its run count wasn't confirmed saved. Check what it changed before it runs again. Releasing the hold doesn't undo or repeat anything.</div>
              <label class="br-check"><input type="checkbox" checked={checked} onChange={(e) => setChecked(e.currentTarget.checked)} /> I checked what this bot already changed.</label>
            </>
          ) : (
            <>
              <div class="br-title"><Icon name="clock" size={14} />{name} is still marked as busy</div>
              <div class="br-body">A run or a settings change took hold of {name} and never recorded that it finished. Mini can't tell whether it is still working in another window or worker, or stopped without recording it. If it is still working, releasing lets it write over newer changes. Release only if you know it has stopped, for example that window was closed or the app or worker restarted. Releasing doesn't undo or repeat anything.</div>
              <label class="br-check"><input type="checkbox" checked={checked} onChange={(e) => setChecked(e.currentTarget.checked)} /> I know what held {name} has stopped, and I checked what it already changed.</label>
            </>
          )}
          {requests.length > 0 && (
            <div class="br-requests" role="group" aria-label="Requests still open">
              <div class="br-body">
                It stopped while {requests.length === 1 ? "an action was" : `${requests.length} actions were`} waiting for approval, and Mini never confirmed {requests.length === 1 ? "that request" : "those requests"} withdrawn. Someone may still approve {requests.length === 1 ? "it" : "them"} and the action run, even after the hold is released. Answer or withdraw each one in Requests first.
              </div>
              {requests.map((r) => (
                <label class="br-check" key={r}>
                  <input type="checkbox" checked={resolved.includes(r)} onChange={(e) => toggleRequest(r, e.currentTarget.checked)} /> I answered or withdrew request <code>{r}</code>.
                </label>
              ))}
            </div>
          )}
          {reconcile && (
            <div class="br-reconcile" role="group" aria-label="Follow-up writes left undone">
              <div class="br-body">
                Its run left {reconcileLine(reconcile)}.{" "}
                {reconcile.repair ? "Releasing saves them first, once; if that fails, the hold stays." : "Mini can't save these by itself: settle them by hand (check the undelivered runs and the event's key) before releasing, or the event may run twice."}
              </div>
              {needsHandRepair && <label class="br-check"><input type="checkbox" checked={reconciled} onChange={(e) => setReconciled(e.currentTarget.checked)} /> I settled these follow-up records by hand.</label>}
            </div>
          )}
          <div class="br-acts">
            <Button size="sm" kind="primary" disabled={!ready || busy} describedBy={ready ? undefined : missingId} onClick={() => void release()}>Release hold</Button>
            {!ready && <span id={missingId} class="br-hint">{leftCount === 1 ? "Tick the box above first." : `Still to tick: ${left.join(", ")}.`}</span>}
            <Button size="sm" kind="ghost" disabled={busy} onClick={() => void act(async () => { await c.refreshBotStatus(conv.id); setNote(""); })}>Check again</Button>
          </div>
        </div>
      )}
      {v.deletion === "pending" && (
        <div class="br-part">
          <div class="br-title"><Icon name="trash" size={14} />Deleting {name} was interrupted</div>
          <div class="br-body">Nothing was removed yet. If no other window is deleting it, you can cancel the deletion and keep the bot. This does not replay any message.</div>
          <label class="br-check"><input type="checkbox" checked={deleteChecked} onChange={(e) => setDeleteChecked(e.currentTarget.checked)} /> I checked that no other window is deleting this bot.</label>
          <div class="br-acts"><Button size="sm" disabled={!deleteChecked || busy} onClick={() => void keep()}>Keep this bot</Button></div>
        </div>
      )}
      {v.deletion === "started" && (
        <div class="br-part" role="alert">
          <div class="br-title"><Icon name="trash" size={14} />Deleting {name} didn't finish</div>
          <div class="br-body">Some of its data may already be gone. Delete it again from the chat list to finish cleaning up.</div>
        </div>
      )}
      {note && <div class="br-note" role="status">{note}</div>}
      {logView}
    </section>
  );
}

/** Follow-up writes recovered runs left undone, and how each was settled when the hold was released. */
function ReconcileLog({ log }: { log: readonly ReconcileLogEntry[] }) {
  return (
    <details class="ag-fold br-log">
      <summary>Follow-ups settled on release ({log.length})</summary>
      <ul class="br-log-list">
        {log.map((r) => (
          <li key={`${r.at}:${r.runId ?? ""}`}>
            {r.resolution?.how === "repaired" ? "Saved on release" : r.resolution?.how === "acknowledged" ? "Settled by hand" : "Kept"}
            {r.resolution ? ` · ${new Date(r.resolution.at).toLocaleString()}` : ""}
            {r.runId ? <> · run <code>{r.runId}</code></> : null}
            <div class="muted">{reconcileLine(r)}</div>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** In place of the next time, for a schedule that is on and whose bot is put away. */
const AWAY = "goes on when the bot is back";

/**
 * One of the bot's own schedules, which Mini runs itself, with the ways its neighbours from Recipes have. Run now takes as long
 * as the run; what became of it stands under the row. `change`: with the way to its settings (not when it stands in them).
 */
function OwnDuty({ c, conv, t, change }: { c: Controller; conv: Conversation; t: BotTrigger; change: boolean }) {
  const [busy, setBusy] = useState<"run" | "pause">();
  const [note, setNote] = useState<{ ok: boolean; text: string } | undefined>();
  const act = async (what: "run" | "pause", fn: () => Promise<{ ok: boolean; text: string } | undefined>) => {
    if (busy) return;
    setBusy(what);
    setNote(undefined);
    try { setNote(await fn()); } catch (e) { setNote({ ok: false, text: errText(e) }); }
    setBusy(undefined);
  };
  const next = t.enabled && !conv.archived ? nextRunAt({ botTriggers: [t] }) : undefined;
  return (
    <>
      <div class={`bd-row${t.enabled && !conv.archived ? "" : " off"}`}>
        <span class={`bd-dot${t.enabled && !conv.archived ? " on" : ""}`} aria-hidden="true" />
        <span class="bd-text">
          <span class="bd-t">{t.prompt?.trim() || t.label}</span>
          <span class="bd-s">{t.enabled ? [hintSays(t.scheduleHint), next ? `next ${whenText(next)}` : conv.archived ? AWAY : t.scheduleHint ? "Mini can't keep this time, so it does not run. Change it" : ""].filter(Boolean).join(" · ") || "On" : "Paused"}</span>
        </span>
        <span class="bd-acts">
          {t.enabled && <Button size="sm" kind="ghost" label={`Run now: ${t.label}`} disabled={!!busy} onClick={() => void act("run", () => c.runBotSchedule(conv.id, t.id))}>{busy === "run" ? "Running…" : "Run now"}</Button>}
          <Button size="sm" kind="ghost" label={`${t.enabled ? "Pause" : "Resume"}: ${t.label}`} disabled={!!busy} onClick={() => void act("pause", async () => { await c.pauseBotSchedule(conv.id, t.id, !t.enabled); return undefined; })}>{t.enabled ? "Pause" : "Resume"}</Button>
          {change && <Button size="sm" kind="ghost" label={`Change: ${t.label}`} onClick={() => c.openBotStudio(conv.id, "triggers")}>Change</Button>}
        </span>
      </div>
      {note && <div class={`bd-note${note.ok ? "" : " err"}`} role={note.ok ? "status" : "alert"}>{note.text}</div>}
    </>
  );
}

/**
 * The routines that keep the open bot busy, with Run now, Pause and Resume, and a way to add one in Recipes. A bot with
 * none yet gets its suggested schedule (its blueprint's, or the one it proposed) with "Turn on schedule": one click.
 */
/** `quiet`: in the bot's own chat, nothing is drawn while there is nothing to say (its offer to look around says how to start it). */
export function Responsibilities({ c, s, conv, quiet }: { c: Controller; s: UiState; conv: Conversation; quiet?: boolean }) {
  const r = s.routines?.convId === conv.id ? s.routines : undefined;
  const list = r?.list ?? [];
  const suggestion = !list.length && r?.available !== false ? c.scheduleSuggestion(conv) : undefined;
  // The routine runs in the bot's own mode (an Ask bot is not quietly made Read only), and the sheet starts from the suggestion.
  const base = { tab: "routines", conversationId: conv.id, bot: true, ...(conv.botMode ? { mode: conv.botMode } : {}) };
  const add = () => openView(c, { app: "dev.mini.recipes", view: "main", slot: "full-page", params: { ...base, ...(suggestion ? { prompt: suggestion.prompt } : {}) } });
  const customize = () => suggestion && openView(c, { app: "dev.mini.recipes", view: "main", slot: "full-page", params: { ...base, label: conv.title, prompt: suggestion.prompt, schedule: suggestion.when } });
  const manage = () => openView(c, { app: "dev.mini.recipes", view: "main", slot: "full-page", params: { tab: "routines" } });
  const shown = list.slice(0, 3);
  const keyboard = useOnToChat();
  // The bot's own schedules, which Mini runs itself, beside the ones Recipes keeps: a bot with one is never "None yet".
  const own = (conv.botTriggers ?? []).filter((t) => t.kind === "schedule");
  const all = [...own, ...list], active = all.filter((x) => x.enabled).length;
  if (quiet && !list.length && !own.length && !suggestion && !r?.notice && !r?.error) return null;
  return (
    <section ref={keyboard} class="bot-duties" aria-label="Responsibilities">
      <div class="bd-head">
        <Icon name="clock" size={14} />
        <b>Responsibilities</b>
        {all.length > 0 && <span class="muted">{conv.archived ? "Stopped while the bot is archived" : `${active} of ${all.length} on`}</span>}
        {r?.loading && <Spinner size={10} />}
        <span style={{ flex: 1 }} />
        {list.length > 0 && <LinkButton onClick={manage}>Manage</LinkButton>}
        <Button size="sm" icon="plus" onClick={add}>Add responsibility</Button>
      </div>
      {own.map((t) => <OwnDuty key={`${conv.id} ${t.id}`} c={c} conv={conv} t={t} change={!!quiet} />)}
      {shown.map((x) => (
        <div class={`bd-row${x.enabled && !conv.archived ? "" : " off"}`} key={x.id}>
          <span class={`bd-dot${x.enabled && !conv.archived ? " on" : ""}`} aria-hidden="true" />
          <span class="bd-text">
            <span class="bd-t">{x.label}</span>
            <span class="bd-s">{x.enabled ? [x.describe, conv.archived ? AWAY : x.nextAt ? `next ${whenText(x.nextAt)}` : ""].filter(Boolean).join(" · ") || "On" : `Paused${x.pausedReason ? `: ${x.pausedReason}` : ""}`}</span>
          </span>
          <Button size="sm" kind="ghost" label={`Run now: ${x.label}`} disabled={!!r?.busy} onClick={() => void c.runRoutine(x.id)}>Run now</Button>
          <Button size="sm" kind="ghost" label={`${x.enabled ? "Pause" : "Resume"}: ${x.label}`} disabled={!!r?.busy} onClick={() => void c.setRoutineEnabled(x.id, !x.enabled)}>{x.enabled ? "Pause" : "Resume"}</Button>
        </div>
      ))}
      {list.length > shown.length && <LinkButton class="bd-more" onClick={manage}>{list.length - shown.length} more in Recipes</LinkButton>}
      {!list.length && !own.length && !r?.loading && (
        suggestion ? (
          <div class="bd-suggest" role="group" aria-label="Suggested schedule">
            <span class="bd-suggest-text">Suggested: <b>{suggestion.when}</b> — “{suggestion.prompt}”</span>
            <span class="bd-suggest-acts">
              {suggestion.args && <Button size="sm" kind="primary" icon="clock" disabled={!!r?.busy} onClick={() => void c.turnOnSchedule(conv.id)}>{r?.busy === "schedule" ? "Turning on…" : "Turn on schedule"}</Button>}
              <Button size="sm" kind={suggestion.args ? "ghost" : "primary"} disabled={!!r?.busy} onClick={customize}>Customize…</Button>
              <LinkButton onClick={() => c.dismissSuggestion(conv.id)}>Not now</LinkButton>
            </span>
          </div>
        ) : (
          <EmptyPanel size="inline" icon={null} title={r && !r.available ? `Install Recipes to give ${conv.title} a schedule.` : `None yet. Give ${conv.title} a schedule so it checks in on its own.`} />
        )
      )}
      {r?.notice && <div class="bd-note" role="status">{r.notice}</div>}
      {r?.error && <div class="bd-note err" role="alert">{r.error}</div>}
    </section>
  );
}

/** Routine checks that found nothing: one calm line, so silence reads as "checked", not "broken". */
export function QuietChecks({ conv }: { conv: Conversation }) {
  const [now, setNow] = useState(() => Date.now());
  const q = conv.quietChecks;
  // Refresh "5 min ago" when the person comes back, not on a timer.
  useEffect(() => {
    const on = () => setNow(Date.now());
    window.addEventListener("focus", on);
    document.addEventListener("visibilitychange", on);
    return () => { window.removeEventListener("focus", on); document.removeEventListener("visibilitychange", on); };
  }, []);
  const line = quietLine(q, now);
  if (!line) return null;
  return <div class="quiet-pill" role="status"><Icon name="check" size={12} />{line}</div>;
}

