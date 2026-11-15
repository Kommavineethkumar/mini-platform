// "Continue a chat" routine: each run sends a prompt into an existing agent chat on a schedule.
import { Button, Checkbox, Field, Segmented, Select, Sheet, TextArea } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { type Mode, type Routine, type ScheduleForm, deviceZone, describeSchedule, deviceTzOffset, defaultCatchUp, newId, parseSchedulePreset, validateSchedule, validZone, zoneOffsetAt } from "../core";
import { tzName } from "./RoutineSheet";
import { type RoutineRow, api, explain } from "./api";
import { DayPicker } from "./parts";

type Kind = "interval" | "daily" | "weekdays" | "days" | "cron";

/**
 * `initialSchedule` is a schedule in words (Bot Studio's suggestion, a Portal hint) and `initialMode` the bot's own mode,
 * so a bot that asks before acting keeps doing so. A heartbeat never runs in Full: it is clamped to Ask.
 */
export function HeartbeatSheet({ routine, presetChat, bot, initialLabel, initialPrompt, initialSchedule, initialMode, onClose, onSaved }: { routine?: RoutineRow; presetChat?: string; bot?: boolean; initialLabel?: string; initialPrompt?: string; initialSchedule?: string; initialMode?: Mode; onClose: () => void; onSaved: () => void }) {
  const sug: ScheduleForm = routine?.schedule ?? parseSchedulePreset(initialSchedule) ?? { kind: "weekdays", at: "09:00" };
  const [label, setLabel] = useState(routine?.label ?? initialLabel ?? "");
  const [chat, setChat] = useState(routine?.heartbeat?.conversationId ?? presetChat ?? "");
  const [conversations, setConversations] = useState<{ id: string; title: string; bot?: boolean }[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [creating, setCreating] = useState(false);
  const [botTitle, setBotTitle] = useState("");
  const [botRole, setBotRole] = useState("");
  const [botInstructions, setBotInstructions] = useState("");
  const [catchUp, setCatchUp] = useState<boolean | undefined>(routine?.catchUp);
  const [respectFocus, setRespectFocus] = useState(routine?.respectFocus === true);
  const [trigger, setTrigger] = useState(routine?.triggerOnEvent ?? "");
  const [cooldown, setCooldown] = useState(String(routine?.cooldownSec ?? 30));
  useEffect(() => {
    void mini.call("agent.conversations.list.v1", { limit: 100 }).then((result) => {
      const rows = (result as { conversations?: { id: string; title: string; bot?: boolean }[] }).conversations ?? [];
      setConversations(rows.slice().sort((a, b) => Number(!!b.bot) - Number(!!a.bot) || a.title.localeCompare(b.title)));
    }).catch(() => setUnavailable(true));
  }, []);
  const createBot = async () => {
    try {
      const result = await mini.call("agent.bot.create.v1", { title: botTitle.trim(), botRole, botInstructions, botMode: mode });
      const response = result as { conversationId?: string; title?: string; conversation?: { id: string; title: string; bot?: boolean } };
      const createdId = response.conversationId ?? response.conversation?.id;
      if (!createdId) throw new Error("The Agent did not return a new Bot.");
      setChat(createdId); setCreating(false); setError(null);
      try {
        const list = await mini.call("agent.conversations.list.v1", { limit: 100 }) as { conversations?: { id: string; title: string; bot?: boolean }[] };
        setConversations(list.conversations ?? []);
      } catch {
        setConversations((rows) => [...(rows ?? []), { id: createdId, title: response.conversation?.title ?? response.title ?? botTitle.trim(), bot: true }]);
      }
    } catch (e) { setError(explain(e)); }
  };
  const [prompt, setPrompt] = useState(routine?.heartbeat?.prompt ?? initialPrompt ?? "");
  const [kind, setKind] = useState<Kind>(sug.kind === "minutes" || sug.kind === "hours" ? "interval" : sug.kind);
  const [every, setEvery] = useState(String(sug.every ?? 60));
  const [unit, setUnit] = useState<"minutes" | "hours">(sug.kind === "hours" ? "hours" : "minutes");
  const [at, setAt] = useState(sug.at ?? "09:00");
  const [days, setDays] = useState<number[]>(sug.days ?? [1, 2, 3, 4, 5]);
  const [cron, setCron] = useState(sug.cron ?? "0 9 * * 1-5");
  const startMode = routine?.mode ?? initialMode ?? (bot ? "read" : "ask");
  const [mode, setMode] = useState<Mode>(startMode === "full" ? "ask" : startMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A new routine reads its times in the device's IANA zone; one made before zones keeps its fixed offset.
  const zone = routine ? (validZone(routine.schedule.timeZone) ? routine.schedule.timeZone : undefined) : deviceZone();
  const form: ScheduleForm = kind === "interval" ? { kind: unit, every: Number(every) } : kind === "cron" ? { kind: "cron", cron } : { kind, at, ...(kind === "days" ? { days } : {}), ...(zone ? { timeZone: zone } : {}) };
  const tz = zone && form.timeZone ? zoneOffsetAt(zone, Date.now()) : routine?.tzOffsetMinutes ?? deviceTzOffset();

  const save = async () => {
    setError(null);
    if (!chat.trim()) { setError("Say which chat to continue. Its id is in the chat's menu."); return; }
    if (!prompt.trim()) { setError("Write the message to send each time."); return; }
    const bad = validateSchedule(form);
    if (bad) { setError(bad); return; }
    const now = Date.now();
    const r: Routine = {
      ...(routine ?? {}),
      id: routine?.id ?? newId("rt", now),
      kind: "heartbeat",
      recipeId: "",
      heartbeat: { conversationId: chat.trim(), prompt: prompt.trim(), ...(routine?.heartbeat?.chatTitle ? { chatTitle: routine.heartbeat.chatTitle } : {}) },
      mode,
      createdBy: routine?.createdBy ?? "you",
      label: (label.trim() || prompt.trim()).slice(0, 80),
      inputs: {},
      schedule: form,
      catchUp: catchUp ?? defaultCatchUp(form),
      tzOffsetMinutes: tz,
      ...(respectFocus ? { respectFocus: true } : {}),
      ...(routine?.nextSlot !== undefined ? { nextSlot: routine.nextSlot } : {}),
      ...(routine?.failures ? { failures: routine.failures } : {}),
      triggerOnEvent: trigger || undefined,
      cooldownSec: trigger ? Math.max(0, Number(cooldown) || 0) : undefined,
      notify: routine?.notify ?? ((mini.settings.notify as Routine["notify"]) || "toast"),
      allow: [],
      enabled: routine?.enabled ?? true,
      createdAt: routine?.createdAt ?? now,
      updatedAt: now,
    };
    setBusy(true);
    try {
      await api.saveRoutine(r);
      mini.ui.toast(`Routine saved · ${describeSchedule(form)}`);
      onSaved();
      onClose();
    } catch (e) { setError(explain(e)); } finally { setBusy(false); }
  };

  return (
    <Sheet title={routine ? "Edit routine" : "Continue a chat on a schedule"} sub="Sends a message into an agent chat while Mini is open" width={440} onClose={onClose} label="Heartbeat routine"
      footer={<>
        <span style={{ flex: 1 }} />
        <Button kind="primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
      </>}>
      <Field label="Name" value={label} onInput={setLabel} placeholder="Morning check-in" />
      {!unavailable && <label>Bot / Chat selector
        <select aria-label="Bot / Chat selector" value={chat} onChange={(e) => { const value = (e.target as HTMLSelectElement).value; if (value === "+create") setCreating(true); else setChat(value); }}>
          <option value="">Select a Bot or chat</option>
          <optgroup label="Bots">{conversations?.filter((c) => c.bot).map((c) => <option value={c.id}>{c.title} · Bot</option>)}</optgroup>
          <optgroup label="Chats">{conversations?.filter((c) => !c.bot).map((c) => <option value={c.id}>{c.title}</option>)}</optgroup>
          {chat && !conversations?.some((c) => c.id === chat) && <option value={chat}>{routine?.heartbeat?.chatTitle ?? chat}</option>}
          <option value="+create">+ Create a new Bot</option>
        </select>
      </label>}
      {creating && <div><Field label="Bot name" value={botTitle} onInput={setBotTitle} /><Field label="Bot role" value={botRole} onInput={setBotRole} /><TextArea label="Bot instructions" value={botInstructions} onInput={setBotInstructions} rows={3} /><Button disabled={!botTitle.trim()} onClick={() => void createBot()}>Create Bot</Button></div>}
      {unavailable && <div><button type="button" onClick={() => setAdvanced(!advanced)}>Advanced: enter chat ID</button>{advanced && <Field label="Chat ID" value={chat} onInput={setChat} mono placeholder="conv_…" />}</div>}
      <TextArea label="Message to send" value={prompt} onInput={setPrompt} rows={4} placeholder="Check what changed since yesterday and tell me." />
      <div>
        <div class="lbl">Runs</div>
        <Segmented<Kind> label="How often" value={kind} onChange={setKind} items={[{ value: "weekdays", label: "Weekdays" }, { value: "daily", label: "Daily" }, { value: "days", label: "On days" }, { value: "interval", label: "Every…" }, ...(sug.kind === "cron" ? [{ value: "cron" as const, label: "Cron" }] : [])]} />
      </div>
      {kind === "days" && <DayPicker days={days} onChange={setDays} />}
      {kind === "interval" ? (
        <div class="rc-two">
          <Field label="Every" value={every} onInput={setEvery} type="number" />
          <Select<"minutes" | "hours"> label="Unit" value={unit} onChange={setUnit} options={[{ value: "minutes", label: "Minutes" }, { value: "hours", label: "Hours" }]} />
        </div>
      ) : kind === "cron" ? <Field label="Cron (minute hour day month weekday)" value={cron} onInput={setCron} mono /> : <Field label="At" value={at} onInput={setAt} type="time" />}
      <div class="rc-sub" aria-label="Time zone">Time zone: {tzName(tz, form.timeZone)}</div>
      <Checkbox checked={catchUp ?? defaultCatchUp(form)} onChange={setCatchUp} label="Run missed check-in when Mini wakes" sub="Catches up once if Mini or your Mac was asleep at the scheduled time" />
      <Checkbox checked={respectFocus} onChange={setRespectFocus} label="Wait for Focus to end" sub="If a Focus session is on when it is due, hold this message and try again after the session ends (never past the next scheduled run). Run now always runs." />
      <label>Event trigger (optional)
        <input class="inp" list="routine-events" value={trigger} onInput={(e) => setTrigger((e.target as HTMLInputElement).value)} placeholder="Choose or enter an event" />
        <datalist id="routine-events"><option value="teamboard.task.assigned" /><option value="teamboard.task.moved" /><option value="notes.updated" /><option value="portal.bot.published" /></datalist>
      </label>
      {trigger && <Field label="Cooldown (seconds)" type="number" value={cooldown} onInput={setCooldown} />}
      <Select<Mode> label="The agent may" value={mode} onChange={setMode} options={[{ value: "read", label: "Read only (safe unattended)" }, { value: "ask", label: "Ask before acting" }]} />
      <div class="rc-sub">Ask before acting queues approvals in Needs You when allowed on the Bot.</div>
      <div class="rc-sub">Your Agent mode setting still applies: this can only lower it. After 5 failed runs in a row the routine pauses itself. If the chat is deleted it pauses too.</div>
      {error && <div class="rc-err" role="alert">{error}</div>}
    </Sheet>
  );
}
