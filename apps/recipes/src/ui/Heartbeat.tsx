// "Continue a chat" routine: each run sends a prompt into an existing agent chat on a schedule.
import { Button, Checkbox, Field, LinkButton, Segmented, Select, Sheet, TextArea, NumberField, TimeField } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type Mode, type Routine, type ScheduleForm, deviceZone, describeSchedule, deviceTzOffset, defaultCatchUp, newId, parseSchedulePreset, validateSchedule, validZone, zoneOffsetAt } from "../core";
import { tzName } from "./RoutineSheet";
import { type RoutineRow, api, explain } from "./api";
import { useHeld } from "./drafts";
import { DayPicker, EventTrigger } from "./parts";

type Kind = "interval" | "daily" | "weekdays" | "days" | "cron";

/**
 * `initialSchedule` is a schedule in words (Bot Studio's suggestion, a Portal hint) and `initialMode` the bot's own mode,
 * so a bot that asks before acting keeps doing so. A heartbeat never runs in Full: it is clamped to Ask.
 */
export function HeartbeatSheet({ routine, presetChat, bot, initialLabel, initialPrompt, initialSchedule, initialMode, onClose, onSaved, onHeld }: { routine?: RoutineRow; presetChat?: string; bot?: boolean; initialLabel?: string; initialPrompt?: string; initialSchedule?: string; initialMode?: Mode; onClose: () => void; onSaved: () => void; onHeld?: (held: boolean) => void }) {
  const sug: ScheduleForm = routine?.schedule ?? parseSchedulePreset(initialSchedule) ?? { kind: "weekdays", at: "09:00" };
  const [label, setLabel] = useState(routine?.label ?? initialLabel ?? "");
  const [chat, paintChat] = useState(routine?.heartbeat?.conversationId ?? presetChat ?? "");
  const currentChat = useRef(chat);
  const setChat = (id: string) => { currentChat.current = id; paintChat(id); };
  const [conversations, setConversations] = useState<{ id: string; title: string; bot?: boolean }[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [creating, setCreating] = useState(false);
  const [botPending, setBotPending] = useState(false);
  const postingBot = useRef(false);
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
    if (!active.current || postingBot.current || saving.current || !creating || !botTitle.trim()) return;
    postingBot.current = true;
    setBotPending(true);
    setError(null);
    try {
      const result = await mini.call("agent.bot.create.v1", { title: botTitle.trim(), botRole, botInstructions, botMode: mode });
      const response = result as { conversationId?: string; title?: string; conversation?: { id: string; title: string; bot?: boolean } };
      const createdId = response.conversationId ?? response.conversation?.id;
      if (!createdId) throw new Error("The Agent did not return a new Bot.");
      if (!active.current) return;
      setChat(createdId); setCreating(false); setError(null);
      try {
        const list = await mini.call("agent.conversations.list.v1", { limit: 100 }) as { conversations?: { id: string; title: string; bot?: boolean }[] };
        if (active.current) setConversations(list.conversations ?? []);
      } catch {
        if (active.current) setConversations((rows) => [...(rows ?? []), { id: createdId, title: response.conversation?.title ?? response.title ?? botTitle.trim(), bot: true }]);
      }
    } catch (e) { if (active.current) setError(explain(e)); }
    finally { postingBot.current = false; if (active.current) setBotPending(false); }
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
  const words = JSON.stringify([label, chat, prompt, kind, every, unit, at, days, cron, mode, catchUp, respectFocus, trigger, cooldown, botTitle, botRole, botInstructions]);
  const [asOpened] = useState(words);
  useHeld(busy || botPending || words !== asOpened, onHeld);
  const saving = useRef(false);
  const active = useRef(true);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const close = () => {
    if (!active.current) return;
    active.current = false;
    onClose();
  };
  const [error, setError] = useState<string | null>(null);
  // "More options" opens by itself when something inside it already differs from its default.
  const [moreOpen, setMoreOpen] = useState(() =>
    (catchUp !== undefined && catchUp !== defaultCatchUp(sug)) || respectFocus || !!trigger || mode !== (bot ? "read" : "ask"));
  // A save error about a field inside "More options" opens it, so the person can see what to fix.
  const showError = (message: string) => {
    setError(message);
    if (/\b(event|cooldown)\b/i.test(message)) setMoreOpen(true);
  };

  // A new routine reads its times in the device's IANA zone; one made before zones keeps its fixed offset.
  const zone = routine ? (validZone(routine.schedule.timeZone) ? routine.schedule.timeZone : undefined) : deviceZone();
  const form: ScheduleForm = kind === "interval" ? { kind: unit, every: Number(every) } : kind === "cron" ? { kind: "cron", cron } : { kind, at, ...(kind === "days" ? { days } : {}), ...(zone ? { timeZone: zone } : {}) };
  const tz = zone && form.timeZone ? zoneOffsetAt(zone, Date.now()) : routine?.tzOffsetMinutes ?? deviceTzOffset();

  const save = async () => {
    if (!active.current || saving.current || postingBot.current) return;
    setError(null);
    const conversationId = currentChat.current.trim();
    if (!conversationId) { setError(unavailable ? "Enter the chat's ID. You can copy it from the chat's menu." : "Pick a Bot or chat to continue."); return; }
    if (!prompt.trim()) { setError("Write the message to send each time."); return; }
    const bad = validateSchedule(form);
    if (bad) { setError(bad); return; }
    const now = Date.now();
    const previous = routine?.heartbeat;
    const chatTitle = previous && previous.conversationId !== conversationId
      ? conversations?.find(c => c.id === conversationId)?.title
      : previous?.chatTitle;
    const r: Routine = {
      ...(routine ?? {}),
      id: routine?.id ?? newId("rt", now),
      kind: "heartbeat",
      recipeId: "",
      heartbeat: { conversationId, prompt: prompt.trim(), ...(chatTitle ? { chatTitle } : {}) },
      mode,
      createdBy: routine?.createdBy ?? "you",
      label: (label.trim() || prompt.trim()).slice(0, 80),
      inputs: {},
      schedule: form,
      catchUp: catchUp ?? defaultCatchUp(form),
      tzOffsetMinutes: tz,
      respectFocus: respectFocus || undefined,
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
    saving.current = true;
    setBusy(true);
    try {
      await api.saveRoutine(r);
      if (!active.current) return;
      mini.ui.toast(`Routine saved · ${describeSchedule(form)}`);
      onSaved();
      close();
    } catch (e) { if (active.current) showError(explain(e)); }
    finally { saving.current = false; if (active.current) setBusy(false); }
  };

  return (
    <Sheet title={routine ? "Edit routine" : "Continue a chat on a schedule"} sub="Sends a message into an agent chat while Mini is open" width={440} onClose={() => { if (!saving.current) close(); }} label="Chat routine"
      footer={<>
        <span style={{ flex: 1 }} />
        <Button kind="primary" onClick={save} disabled={busy || botPending}>{busy ? "Saving…" : "Save"}</Button>
      </>}>
      <Field label="Name" value={label} onInput={setLabel} placeholder="Morning check-in" />
      {!unavailable && <Select<string> label="Bot or chat" value={chat} disabled={botPending}
        options={[
          { value: "", label: "Select a Bot or chat" },
          ...(conversations ?? []).filter((c) => c.bot).map((c) => ({ value: c.id, label: `${c.title} · Bot` })),
          ...(conversations ?? []).filter((c) => !c.bot).map((c) => ({ value: c.id, label: c.title })),
          ...(chat && !conversations?.some((c) => c.id === chat) ? [{ value: chat, label: (routine?.heartbeat?.conversationId === chat ? routine.heartbeat.chatTitle : undefined) ?? chat }] : []),
          { value: "+create", label: "+ Create a new Bot" },
        ]}
        onChange={(value) => { if (value === "+create") setCreating(true); else setChat(value); }} />}
      {creating && <div><Field label="Bot name" value={botTitle} onInput={setBotTitle} /><Field label="Bot role" value={botRole} onInput={setBotRole} /><TextArea label="Bot instructions" value={botInstructions} onInput={setBotInstructions} rows={3} /><Button disabled={botPending || busy || !botTitle.trim()} onClick={() => void createBot()}>{botPending ? "Creating…" : "Create Bot"}</Button></div>}
      {unavailable && <div><LinkButton tone="accent" size="sm" expanded={advanced} onClick={() => setAdvanced(!advanced)}>Advanced: enter chat ID</LinkButton>{advanced && <Field label="Chat ID" value={chat} onInput={setChat} mono placeholder="conv_…" />}</div>}
      <TextArea label="Message to send" value={prompt} onInput={setPrompt} rows={4} placeholder="Check what changed since yesterday and tell me." />
      <div>
        <div class="lbl">Runs</div>
        <Segmented<Kind> label="How often" value={kind} onChange={setKind} items={[{ value: "weekdays", label: "Weekdays" }, { value: "daily", label: "Daily" }, { value: "days", label: "On days" }, { value: "interval", label: "Every…" }, ...(kind === "cron" ? [{ value: "cron" as const, label: "Custom" }] : [])]} />
      </div>
      {kind === "days" && <DayPicker days={days} onChange={setDays} />}
      {kind === "interval" ? (
        <div class="rc-two">
          <NumberField label="Every" value={every === "" ? null : Number(every)} onInput={(v) => setEvery(v == null ? "" : String(v))} steppers />
          <Select<"minutes" | "hours"> label="Unit" value={unit} onChange={setUnit} options={[{ value: "minutes", label: "Minutes" }, { value: "hours", label: "Hours" }]} />
        </div>
      ) : kind === "cron" ? (
        <div>
          <Field label="Custom schedule" value={cron} onInput={setCron} mono />
          <div class="rc-sub">Cron format: minute hour day month weekday</div>
        </div>
      ) : <TimeField label="At" value={at} onInput={setAt} />}
      <details class="rc-more" open={moreOpen} onToggle={(e) => setMoreOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>More options</summary>
        <div class="rc-more-body">
          <div class="rc-sub" aria-label="Time zone">Time zone: {tzName(tz, form.timeZone)}</div>
          <Checkbox checked={catchUp ?? defaultCatchUp(form)} onChange={setCatchUp} label="Run missed check-in when Mini wakes" sub="Catches up once if Mini or your computer was asleep at the scheduled time" />
          <Checkbox checked={respectFocus} onChange={setRespectFocus} label="Wait for Focus to end" sub="If a Focus session is on when it is due, hold this message and try again after the session ends (never past the next scheduled run). Run now always runs." />
          <EventTrigger value={trigger} onChange={setTrigger} />
          {trigger && <NumberField label="Wait between event runs (seconds)" value={cooldown === "" ? null : Number(cooldown)} onInput={(v) => setCooldown(v == null ? "" : String(v))} steppers />}
          <Select<Mode> label="The agent may" value={mode} onChange={setMode} options={[{ value: "read", label: "Read only (safe unattended)" }, { value: "ask", label: "Ask before acting" }]} />
          <div class="rc-sub">Ask before acting sends approvals to Needs You when the Bot allows it. Your Agent mode still applies and this can only lower it. After 5 failed runs in a row, or if the chat is deleted, the routine pauses.</div>
          {kind !== "cron" && <LinkButton onClick={() => setKind("cron")}>Use a custom schedule</LinkButton>}
        </div>
      </details>
      {error && <div class="rc-err" role="alert">{error}</div>}
    </Sheet>
  );
}
