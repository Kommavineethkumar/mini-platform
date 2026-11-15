// Bot Studio: making a bot from a blueprint, its settings, the responsibilities that keep it busy, the quiet checks that
// found nothing, and the calm banner that shows only when something is stuck. Kit sheets, plain words, safe defaults.
import { Button, Checkbox, Icon, IconButton, Radio, Select, Sheet, Spinner, Tile, useFieldId } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { BOT_LIMITS } from "../core/bot-limits";
import type { Conversation, Mode } from "../core/types";
import { modelKey } from "../platform/common";
import { BLUEPRINTS, MODE_CHOICES, accessLine, availableBotScopes, blueprintById, botWorking, configOf, quietLine, recoveryView, whenText, type BotConfig } from "./bot";
import { openView } from "./common";
import type { Controller, UiState } from "./controller";

export function BotAvatar({ name, working = false }: { name: string; working?: boolean }) {
  const initial = Array.from(name.trim())[0]?.toLocaleUpperCase() ?? "✦";
  return <span class={`bot-avatar${working ? " bot-avatar-working" : ""}`} aria-hidden="true"><span>{initial}</span></span>;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error:\s*/, "");

/** What a busy bot's save says instead of the store's words. */
const saveError = (e: unknown, name: string) => {
  const m = errText(e);
  return /active or interrupted run/i.test(m) ? `${name} is busy right now. Save again when it is idle (or release its hold below).` : m;
};

function modelOptions(s: UiState, none = "Same as the composer") {
  return [{ value: "", label: none }, ...s.models.map((m) => ({ value: modelKey(m), label: m.name ?? m.id }))];
}

export const TRIAGE_HINT = "Fast model for scheduled check-ins; automatically escalates to the primary model when something needs attention.";

/** Role, instructions, mode, model, check-in model and scopes: the same fields when making a bot and when changing it. */
function BotFields({ s, cfg, onChange, idPrefix, editing }: { s: UiState; cfg: BotConfig; onChange: (patch: Partial<BotConfig>) => void; idPrefix: string; editing?: boolean }) {
  const roleId = useFieldId(`${idPrefix}-role`);
  const instId = useFieldId(`${idPrefix}-inst`);
  const toggleScope = (id: string, on: boolean) => onChange({ scopes: on ? [...cfg.scopes.filter((x) => x !== id), id] : cfg.scopes.filter((x) => x !== id) });
  const modes = cfg.mode === "full" ? [...MODE_CHOICES, { value: "full" as Mode, label: "Full access", sub: "Set outside the Studio. Pick another to make it stricter." }] : MODE_CHOICES;
  const models = modelOptions(s);
  const triage = modelOptions(s, "Same as the bot's model");
  const scopes = availableBotScopes(s.actions, cfg.scopes);
  return (
    <>
      <div>
        <label class="lbl" for={roleId}>Role</label>
        <input id={roleId} class="inp" aria-label={editing ? "Edit bot role" : "Bot role"} value={cfg.role} maxLength={BOT_LIMITS.role} placeholder="Assistant" onInput={(e) => onChange({ role: e.currentTarget.value })} />
      </div>
      <div>
        <label class="lbl" for={instId}>Instructions</label>
        <textarea id={instId} class="inp bs-instructions" aria-label={editing ? "Edit bot instructions" : "Bot instructions"} rows={5} value={cfg.instructions} maxLength={BOT_LIMITS.instructions}
          placeholder="What it should look at, what to report and when to stay quiet." onInput={(e) => onChange({ instructions: e.currentTarget.value })} />
      </div>
      <fieldset class="bs-group">
        <legend class="lbl">Default mode</legend>
        {modes.map((m) => <Radio name={`${idPrefix}-mode`} checked={cfg.mode === m.value} onChange={() => onChange({ mode: m.value })} label={m.label} sub={m.sub} />)}
      </fieldset>
      <Select label="Model" value={models.some((o) => o.value === cfg.model) ? cfg.model : ""} options={models} onChange={(v) => onChange({ model: v })}
        hint={s.models.length ? "A model for this bot only; chats keep the composer's." : "No models yet: add one in Settings › Models."} />
      <Select label="Check-in model (optional)" value={triage.some((o) => o.value === cfg.triageModel) ? cfg.triageModel ?? "" : ""} options={triage} onChange={(v) => onChange({ triageModel: v })}
        hint={TRIAGE_HINT} />
      <fieldset class="bs-group">
        <legend class="lbl">Allowed actions</legend>
        <div class="bs-scopes">
          {scopes.map((sc) => <Checkbox checked={cfg.scopes.includes(sc.id)} onChange={(on) => toggleScope(sc.id, on)} label={<span class="bs-scope"><Icon name={sc.icon} size={13} />{sc.label} <code>{sc.id}</code></span>} sub={sc.sub} />)}
        </div>
        <div class="hint">{cfg.scopes.length ? "Only these apps' actions. Mini still asks before anything external or destructive." : "None ticked: any app the Agent may use. Mini still asks before anything external or destructive."}</div>
      </fieldset>
    </>
  );
}

/** "New bot": a blueprint to start from, then the bot's name, role, instructions and limits. */
export function NewBotSheet({ c, s, onClose }: { c: Controller; s: UiState; onClose: () => void }) {
  const [bp, setBp] = useState("custom");
  const [name, setName] = useState("");
  const [cfg, setCfg] = useState<BotConfig>({ role: "Assistant", instructions: "", mode: "ask", model: "", triageModel: "", scopes: [] });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const nameId = useFieldId("bs-name");
  const formId = useFieldId("bs-form");
  const grid = useRef<HTMLDivElement>(null);
  // Open on the name: the quickest path. The blueprints are one Shift+Tab away (a single tab stop, arrows inside).
  useEffect(() => { document.getElementById(nameId)?.focus({ preventScroll: true }); }, []);
  const pick = (id: string) => {
    const prev = blueprintById(bp);
    const next = blueprintById(id);
    setBp(id);
    // A name the person typed stays; a blueprint's own name follows the blueprint.
    if (!name.trim() || name === prev.name) setName(next.name);
    setCfg((x) => ({ ...x, role: next.role, instructions: next.instructions, mode: next.mode, scopes: [...next.scopes] }));
    setError("");
  };
  const onGridKey = (e: KeyboardEvent) => {
    const i = BLUEPRINTS.findIndex((b) => b.id === bp);
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const n = BLUEPRINTS[(i + step + BLUEPRINTS.length) % BLUEPRINTS.length]!;
    pick(n.id);
    requestAnimationFrame(() => grid.current?.querySelector<HTMLElement>(`[data-bp="${n.id}"]`)?.focus());
  };
  const create = async (e?: Event) => {
    e?.preventDefault();
    if (busy) return;
    if (!name.trim()) { setError("Give your bot a name."); return; }
    setBusy(true);
    setError("");
    try {
      const chosen = blueprintById(bp);
      await c.createBot(name, cfg.role || "Assistant", cfg.instructions, { mode: cfg.mode, model: cfg.model, triageModel: cfg.triageModel, scopes: cfg.scopes, suggest: chosen.checkIn });
      onClose();
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  };
  return (
    <Sheet title="New bot" sub="A teammate that keeps one job: start from a blueprint or from scratch." label="New bot" width={500} onClose={onClose} scrim
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={() => void create()} disabled={busy}>{busy ? "Creating…" : "Create bot"}</Button></>}>
      <form id={formId} class="bot-studio" onSubmit={(e) => void create(e)}>
        <div class="lbl" id={`${formId}-bp`}>Start from</div>
        <div ref={grid} class="bs-blueprints" role="radiogroup" aria-labelledby={`${formId}-bp`} onKeyDown={onGridKey}>
          {BLUEPRINTS.map((b) => (
            <button type="button" role="radio" aria-checked={bp === b.id} tabIndex={bp === b.id ? 0 : -1} data-bp={b.id} class="bs-bp" onClick={() => pick(b.id)}>
              <Tile icon={b.icon} size={28} radius={8} color={b.id === "custom" ? "var(--muted)" : "var(--agent)"} />
              <span class="bs-bp-text"><b>{b.title}</b><span>{b.blurb}</span></span>
            </button>
          ))}
        </div>
        <div class="bot-preview">
          <BotAvatar name={name} />
          <div class="bot-preview-info"><b>{name.trim() || "Your bot"}</b><div class="muted">{cfg.role.trim() || "Assistant"}</div><div class="muted bs-access">{accessLine(cfg)}</div></div>
        </div>
        <div>
          <label class="lbl" for={nameId}>Name</label>
          <input id={nameId} class="inp" aria-label="Bot name" value={name} maxLength={80} placeholder="Scout" onInput={(e) => { setName(e.currentTarget.value); setError(""); }} onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing) void create(e); }} />
        </div>
        <BotFields s={s} cfg={cfg} onChange={(p) => setCfg((x) => ({ ...x, ...p }))} idPrefix="new" />
        <div class="muted bs-note">Uses Agent permissions and workspace memory. Add responsibilities after creating it; they run while Mini is open.</div>
        {error && <div role="alert" class="bs-error">{error}</div>}
      </form>
    </Sheet>
  );
}

/**
 * What the bot keeps between check-ins (`<bot_state>`: where it got to, what it already reported), so a person can see
 * why it skips something and clear it when it is stuck. Clearing waits for a run to finish.
 */
function BotState({ c, conv, running }: { c: Controller; conv: Conversation; running: boolean }) {
  const [state, setState] = useState<Record<string, unknown> | undefined | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void c.getBotState(conv.id).then((v) => { if (live) setState(v); }, () => { if (live) setState(undefined); });
    return () => { live = false; };
  }, [conv.id]);
  const clear = async () => {
    setBusy(true);
    setNote("");
    try {
      await c.clearBotState(conv.id);
      setState(undefined);
      setNote(`Cleared. ${conv.title}'s next check-in starts fresh.`);
    } catch (e) {
      const m = errText(e);
      setNote(/active or interrupted run|finish its run/i.test(m) ? `${conv.title} is busy right now. Clear its state when it is idle.` : m);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section class="bs-state" aria-label="Working state">
      <div class="lbl">Working state (<code>&lt;bot_state&gt;</code>)</div>
      {state === null ? <div class="muted">Loading…</div> : state ? (
        <>
          <pre class="bs-state-json" tabIndex={0} aria-label="Saved check-in state">{JSON.stringify(state, null, 2)}</pre>
          <div class="hint">What {conv.title} remembers between check-ins. Clear it if it is stuck or keeps skipping something it should report.</div>
          <div><Button size="sm" kind="ghost" icon="trash" disabled={busy || running} title={running ? "Wait for the current run to finish" : undefined} onClick={() => void clear()}>{busy ? "Clearing…" : "Clear state"}</Button></div>
        </>
      ) : <div class="muted">No saved check-in state yet.</div>}
      {note && <div role="status" class="muted">{note}</div>}
    </section>
  );
}

/** "Bot settings": everything about the open bot in one sheet (no raw details above the thread). */
export function BotSettingsSheet({ c, s, conv, onClose }: { c: Controller; s: UiState; conv: Conversation; onClose: () => void }) {
  const [cfg, setCfg] = useState<BotConfig>(() => configOf(conv));
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const running = !!s.sessions[conv.id]?.running;
  const save = async () => {
    setBusy(true);
    setStatus("");
    setError("");
    try {
      await c.updateBot(conv.id, cfg);
      setStatus("Saved. The next run uses these settings.");
    } catch (e) {
      setError(saveError(e, conv.title));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title="Bot settings" sub={conv.title} label="Bot settings" width={480} onClose={onClose} scrim
      footer={<><Button onClick={onClose}>Close</Button><Button kind="primary" onClick={() => void save()} disabled={busy || running} title={running ? "Wait for the current run to finish" : undefined}>{busy ? "Saving…" : "Save bot settings"}</Button></>}>
      <div class="bot-studio">
        <div class="bot-preview">
          <BotAvatar name={conv.title} />
          <div class="bot-preview-info"><b>{conv.title}</b><div class="muted">{cfg.role.trim() || "Assistant"}</div><div class="muted bs-access">{accessLine(cfg)}</div></div>
        </div>
        <BotFields s={s} cfg={cfg} onChange={(p) => { setCfg((x) => ({ ...x, ...p })); setStatus(""); }} idPrefix={`set-${conv.id}`} editing />
        <BotState c={c} conv={conv} running={running} />
        <div class="muted bs-note">Bots share Agent permissions and workspace memory. Responsibilities run only while Mini is open.</div>
        {running && <div class="muted bs-note" role="status">{conv.title} is working. Save when the run is done.</div>}
        {error && <div role="alert" class="bs-error">{error}</div>}
        {status && <div role="status" class="bs-ok">{status}</div>}
      </div>
    </Sheet>
  );
}

/**
 * Shown only when something is stuck: a message whose sending was interrupted, a hold an earlier run never released, or
 * an interrupted deletion. Each says what happened in plain words and keeps the explicit check before anything is cleared.
 */
export function RecoveryBanner({ c, s, conv }: { c: Controller; s: UiState; conv: Conversation }) {
  const runningHere = !!s.sessions[conv.id]?.running;
  const v = recoveryView({ status: s.botStatus, convId: conv.id, runningHere, pendingSend: !!s.failedSend });
  const [checked, setChecked] = useState(false);
  const [deleteChecked, setDeleteChecked] = useState(false);
  const [notSentChecked, setNotSentChecked] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setChecked(false); setDeleteChecked(false); }, [JSON.stringify(s.botStatus?.locked ?? null), JSON.stringify(s.botStatus?.deletion ?? null)]);
  useEffect(() => { setNotSentChecked(false); }, [s.failedSend?.id]);
  if (!v.lock && !v.send && v.deletion === "none") return note ? <div class="bot-recovery ok" role="status"><Icon name="check" size={13} />{note}</div> : null;
  const name = conv.title;
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); } catch (e) { setNote(errText(e)); } finally { setBusy(false); }
  };
  const release = () => act(async () => {
    const ok = await c.recoverBot(conv.id, s.botStatus?.locked);
    setNote(ok ? `Hold released. ${name} is ready.` : "The hold changed in the meantime. Check again before releasing it.");
  });
  const keep = () => act(async () => {
    const ok = await c.recoverBotDeletion(conv.id, s.botStatus?.deletion);
    setNote(ok ? `Deletion cancelled. ${name} stays.` : "The deletion changed in the meantime. Check again.");
  });
  const q = s.failedSend;
  const composerText = () => document.querySelector<HTMLTextAreaElement>("#ag-input")?.value ?? "";
  const quote = q && <blockquote class="br-quote">“{q.text}”{q.attachments?.length ? <span class="muted"> · {q.attachments.length} attachment{q.attachments.length === 1 ? "" : "s"}</span> : null}</blockquote>;
  return (
    <section class="bot-recovery" aria-label={`${name} needs a check`}>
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
          <div class="br-title"><Icon name="clock" size={14} />{name} is still marked as busy</div>
          <div class="br-body">An earlier run didn't finish cleanly. It may still be working in another window, or it stopped after doing something without recording it. Releasing the hold doesn't undo or repeat anything.</div>
          <label class="br-check"><input type="checkbox" checked={checked} onChange={(e) => setChecked(e.currentTarget.checked)} /> I checked what this bot already changed, and it isn't running anywhere else.</label>
          <div class="br-acts">
            <Button size="sm" kind="primary" disabled={!checked || busy} onClick={() => void release()}>Release hold</Button>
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
    </section>
  );
}

/**
 * The routines that keep the open bot busy, with Run now, Pause and Resume, and a way to add one in Recipes. A bot with
 * none yet gets its suggested schedule (its blueprint's, or the one it proposed) with "Turn on schedule": one click.
 */
export function Responsibilities({ c, s, conv }: { c: Controller; s: UiState; conv: Conversation }) {
  const r = s.routines?.convId === conv.id ? s.routines : undefined;
  const list = r?.list ?? [];
  const suggestion = !list.length && r?.available !== false ? c.scheduleSuggestion(conv) : undefined;
  // The routine runs in the bot's own mode (an Ask bot is not quietly made Read only), and the sheet starts from the suggestion.
  const base = { tab: "routines", conversationId: conv.id, bot: true, ...(conv.botMode ? { mode: conv.botMode } : {}) };
  const add = () => openView(c, { app: "dev.mini.recipes", view: "main", slot: "full-page", params: { ...base, ...(suggestion ? { prompt: suggestion.prompt } : {}) } });
  const customize = () => suggestion && openView(c, { app: "dev.mini.recipes", view: "main", slot: "full-page", params: { ...base, label: conv.title, prompt: suggestion.prompt, schedule: suggestion.when } });
  const manage = () => openView(c, { app: "dev.mini.recipes", view: "main", slot: "full-page", params: { tab: "routines" } });
  const shown = list.slice(0, 3);
  const active = list.filter((x) => x.enabled).length;
  return (
    <section class="bot-duties" aria-label="Responsibilities">
      <div class="bd-head">
        <Icon name="clock" size={13} />
        <b>Responsibilities</b>
        {list.length > 0 && <span class="muted">{active} of {list.length} on</span>}
        {r?.loading && <Spinner size={10} />}
        <span style={{ flex: 1 }} />
        {list.length > 0 && <button type="button" class="lnk" onClick={manage}>Manage</button>}
        <Button size="sm" icon="plus" onClick={add}>Add responsibility</Button>
      </div>
      {shown.map((x) => (
        <div class={`bd-row${x.enabled ? "" : " off"}`} key={x.id}>
          <span class={`bd-dot${x.enabled ? " on" : ""}`} aria-hidden="true" />
          <span class="bd-text">
            <span class="bd-t">{x.label}</span>
            <span class="bd-s">{x.enabled ? [x.describe, x.nextAt ? `next ${whenText(x.nextAt)}` : ""].filter(Boolean).join(" · ") || "On" : `Paused${x.pausedReason ? `: ${x.pausedReason}` : ""}`}</span>
          </span>
          <Button size="sm" kind="ghost" label={`Run now: ${x.label}`} disabled={!!r?.busy} onClick={() => void c.runRoutine(x.id)}>Run now</Button>
          <Button size="sm" kind="ghost" label={`${x.enabled ? "Pause" : "Resume"}: ${x.label}`} disabled={!!r?.busy} onClick={() => void c.setRoutineEnabled(x.id, !x.enabled)}>{x.enabled ? "Pause" : "Resume"}</Button>
        </div>
      ))}
      {list.length > shown.length && <button type="button" class="lnk bd-more" onClick={manage}>{list.length - shown.length} more in Recipes</button>}
      {!list.length && !r?.loading && (
        suggestion ? (
          <div class="bd-suggest" role="group" aria-label="Suggested schedule">
            <span class="bd-suggest-text">Suggested: <b>{suggestion.when}</b> — “{suggestion.prompt}”</span>
            <span class="bd-suggest-acts">
              {suggestion.args && <Button size="sm" kind="primary" icon="clock" disabled={!!r?.busy} onClick={() => void c.turnOnSchedule(conv.id)}>{r?.busy === "schedule" ? "Turning on…" : "Turn on schedule"}</Button>}
              <Button size="sm" kind={suggestion.args ? "ghost" : "primary"} disabled={!!r?.busy} onClick={customize}>Customize…</Button>
              <button type="button" class="lnk" onClick={() => c.dismissSuggestion(conv.id)}>Not now</button>
            </span>
          </div>
        ) : (
          <div class="bd-empty muted">{r && !r.available ? `Install Recipes to give ${conv.title} a schedule.` : `None yet. Give ${conv.title} a schedule so it checks in on its own.`}</div>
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

/** The bot's header: who it is, what it is doing, and its settings. */
export function BotPresence({ s, conv, onTasks, onSettings }: { s: UiState; conv: Conversation; onTasks: () => void; onSettings: () => void }) {
  const sess = s.sessions[conv.id];
  const liveRun = sess?.running ? s.runs[sess.runId ?? ""] : undefined;
  const working = botWorking(s, conv);
  const LAST: Record<string, string> = { waiting: "Needs you", running: "Working", done: "Done", stopped: "Stopped", error: "Failed" };
  const state = sess?.waiting ? "Queued" : sess?.running ? (liveRun?.paused ? "Paused" : liveRun?.status === "waiting" ? "Needs you" : "Working") : conv.lastStatus ? `Last reported: ${LAST[conv.lastStatus] ?? conv.lastStatus}` : "No runs yet";
  const cfg = configOf(conv);
  return (
    <div class="bot-presence">
      <BotAvatar name={conv.title} working={working} />
      <div class="bot-presence-info"><b>{conv.title}</b><span class="muted">{conv.botRole || "Assistant"} · {state}</span><span class="muted bs-access">{accessLine(cfg)}</span></div>
      <Button size="sm" onClick={onTasks}>Task controls</Button>
      <IconButton icon="gear" label="Bot settings" haspopup="dialog" onClick={onSettings} />
    </div>
  );
}
