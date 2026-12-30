// "Continue a chat" routine: each run sends a prompt into an existing agent chat on a schedule.
import { Button, Field, LinkButton, Select, Sheet, TextArea } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { type Mode, type Routine, type ScheduleForm, describeSchedule, defaultCatchUp, newId, parseSchedulePreset } from "../core";
import { perDayOf } from "../eventRest";
import { keepOnce, sheetProblem } from "../once";
import { type RoutineRow, api, explain } from "./api";
import { useHeld } from "./drafts";
import { BurstLine, type WhenKind, WhenSwitch } from "./EventWhen";
import { EventTrigger } from "./parts";
import { PausedNote, pausedToast } from "./PauseAll";
import { eventCooldown, eventWhen } from "../events";
import { ScheduleFields, ScheduleMoreControls, useActiveSheet, useScheduleFields } from "./scheduleFields";

/**
 * `initialSchedule` is a schedule in words (Bot Studio's suggestion, a Portal hint) and `initialMode` the bot's own mode,
 * so a bot that asks before acting keeps doing so. A heartbeat never runs in Full: it is clamped to Ask.
 */
export function HeartbeatSheet({ routine, presetChat, bot, initialLabel, initialPrompt, initialSchedule, initialMode, onClose, onSaved, onHeld }: { routine?: RoutineRow; presetChat?: string; bot?: boolean; initialLabel?: string; initialPrompt?: string; initialSchedule?: string; initialMode?: Mode; onClose: () => void; onSaved: (made?: string) => void; onHeld?: (held: boolean) => void }) {
  const [read] = useState(() => parseSchedulePreset(initialSchedule)); // once: where the weeks start does not move while this is open
  const sug: ScheduleForm = routine?.schedule ?? read ?? { kind: "weekdays", at: "09:00" };
  /** A time in words that cannot be set from here by itself: said above the choice, which would else pass for what was suggested. */
  const unread = !routine && !read && typeof initialSchedule === "string" ? initialSchedule.replace(/\s+/g, " ").trim().slice(0, 120) : "";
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
  const [perDay, setPerDay] = useState(routine?.perDay === undefined ? "" : String(routine.perDay));
  const [when, setWhen] = useState<WhenKind>(routine?.schedule.kind === "event" ? "event" : "schedule");
  const onEvent = when === "event";
  const other = useRef("");
  const pickWhen = (next: WhenKind) => {
    if (next === when) return;
    const back = other.current || (next === "event" ? trigger : "");
    other.current = trigger;
    setWhen(next); setTrigger(back); setError(null);
  };
  const pickEvent = (event: string) => { setTrigger(event); setCooldown(String(eventCooldown(event))); setError(null); };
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
  const sched = useScheduleFields(sug, routine, { every: 60, at: "09:00" });
  const { kind, every, unit, at, days, cron, form, tz } = sched;
  const startMode = routine?.mode ?? initialMode ?? (bot ? "read" : "ask");
  const [mode, setMode] = useState<Mode>(startMode === "full" ? "ask" : startMode);
  const [busy, setBusy] = useState(false);
  const words = JSON.stringify([label, chat, prompt, kind, every, unit, at, days, cron, sched.cal.words, mode, catchUp, respectFocus, trigger, cooldown, perDay, when, botTitle, botRole, botInstructions]);
  const [asOpened] = useState(words);
  useHeld(busy || botPending || words !== asOpened, onHeld);
  const saving = useRef(false);
  const { active, close } = useActiveSheet(onClose);
  const [error, setError] = useState<string | null>(null);
  // "More options" opens by itself when something inside it already differs from its default.
  const [moreOpen, setMoreOpen] = useState(() =>
    (catchUp !== undefined && catchUp !== defaultCatchUp(sug)) || respectFocus || (!!trigger && when !== "event") || mode !== (bot ? "read" : "ask"));
  // A save error about a field inside "More options" opens it, so the person can see what to fix.
  const showError = (message: string) => {
    setError(message);
    if (!onEvent && /\b(event|cooldown)\b/i.test(message)) setMoreOpen(true);
  };

  const save = async () => {
    if (!active.current || saving.current || postingBot.current) return;
    setError(null);
    const conversationId = currentChat.current.trim();
    if (!conversationId) { setError(unavailable ? "Enter the chat's ID. You can copy it from the chat's menu." : "Pick a Bot or chat to continue."); return; }
    if (!prompt.trim()) { setError("Write the message to send each time."); return; }
    if (onEvent && !trigger.trim()) { setError("Pick what the routine waits for."); return; }
    const now = Date.now();
    const schedule: ScheduleForm = onEvent ? { kind: "event" } : form;
    const bad = sheetProblem(routine, schedule, tz, now);
    if (bad) { setError(bad); return; }
    const previous = routine?.heartbeat;
    const chatTitle = previous && previous.conversationId !== conversationId
      ? conversations?.find(c => c.id === conversationId)?.title
      : previous?.chatTitle;
    const r: Routine = keepOnce(routine, {
      ...(routine ?? {}),
      id: routine?.id ?? newId("rt", now),
      kind: "heartbeat",
      recipeId: "",
      heartbeat: { conversationId, prompt: prompt.trim(), ...(chatTitle ? { chatTitle } : {}) },
      mode,
      createdBy: routine?.createdBy ?? "you",
      label: (label.trim() || prompt.trim()).slice(0, 80),
      inputs: {},
      schedule,
      catchUp: catchUp ?? defaultCatchUp(form),
      tzOffsetMinutes: tz,
      respectFocus: respectFocus || undefined,
      ...(routine?.nextSlot !== undefined ? { nextSlot: routine.nextSlot } : {}),
      ...(routine?.failures ? { failures: routine.failures } : {}),
      triggerOnEvent: trigger.trim() || undefined,
      cooldownSec: trigger ? Math.max(0, Number(cooldown) || 0) : undefined,
      perDay: trigger && Number(perDay) > 0 ? perDayOf({ perDay: Number(perDay) }) : undefined,
      notify: routine?.notify ?? ((mini.settings.notify as Routine["notify"]) || "toast"),
      allow: [],
      enabled: routine?.enabled ?? true,
      createdAt: routine?.createdAt ?? now,
      updatedAt: now,
    }, now);
    saving.current = true;
    setBusy(true);
    try {
      await api.saveRoutine(r);
      if (!active.current) return;
      mini.ui.toast(pausedToast() || (onEvent ? `Routine saved. It runs when ${eventWhen(trigger.trim())}` : `Routine saved · ${describeSchedule(form)}`));
      onSaved(routine ? undefined : r.id);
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
      <WhenSwitch value={when} onChange={pickWhen} />
      {onEvent ? <div class="rc-ev-in"><EventTrigger main value={trigger} onChange={pickEvent} /><BurstLine event={trigger} cooldown={cooldown} perDay={perDay} /></div> : <>
        {unread && <div class="rc-sub" role="note">Suggested: “{unread}”. Mini can’t set that by itself, so choose when it runs.</div>}
        <ScheduleFields s={sched} />
      </>}
      <PausedNote />
      <details class="rc-more" open={moreOpen} onToggle={(e) => setMoreOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>More options</summary>
        <div class="rc-more-body">
          <ScheduleMoreControls form={form} tz={tz} onEvent={onEvent} catchUp={catchUp} setCatchUp={setCatchUp} respectFocus={respectFocus} setRespectFocus={setRespectFocus} focusNoun="message" trigger={trigger} setTrigger={pickEvent} cooldown={cooldown} setCooldown={setCooldown} perDay={perDay} setPerDay={setPerDay} />
          <Select<Mode> label="The agent may" value={mode} onChange={setMode} options={[{ value: "read", label: "Read only (safe unattended)" }, { value: "ask", label: "Ask before acting" }]} />
          <div class="rc-sub">Ask before acting sends approvals to Needs You when the Bot allows it. Your Agent mode still applies and this can only lower it. After 5 failed runs in a row, or if the chat is deleted, the routine pauses.</div>
          {!onEvent && sched.kind !== "cron" && <LinkButton onClick={() => sched.setKind("cron")}>Use a custom schedule</LinkButton>}
        </div>
      </details>
      {error && <div class="rc-err" role="alert">{error}</div>}
    </Sheet>
  );
}
