// "Continue a chat" routine: each run sends a prompt into an existing agent chat on a schedule.
import { Button, Field, Segmented, Select, Sheet, TextArea } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useState } from "preact/hooks";
import { type Mode, type Routine, type ScheduleForm, describeSchedule, deviceTzOffset, newId, validateSchedule } from "../core";
import { type RoutineRow, api, explain } from "./api";

type Kind = "interval" | "daily" | "weekdays";

export function HeartbeatSheet({ routine, presetChat, bot, onClose, onSaved }: { routine?: RoutineRow; presetChat?: string; bot?: boolean; onClose: () => void; onSaved: () => void }) {
  const sug: ScheduleForm = routine?.schedule ?? { kind: "weekdays", at: "09:00" };
  const [label, setLabel] = useState(routine?.label ?? "");
  const [chat, setChat] = useState(routine?.heartbeat?.conversationId ?? presetChat ?? "");
  const [prompt, setPrompt] = useState(routine?.heartbeat?.prompt ?? "");
  const [kind, setKind] = useState<Kind>(sug.kind === "minutes" || sug.kind === "hours" ? "interval" : sug.kind === "daily" ? "daily" : "weekdays");
  const [every, setEvery] = useState(String(sug.every ?? 60));
  const [unit, setUnit] = useState<"minutes" | "hours">(sug.kind === "hours" ? "hours" : "minutes");
  const [at, setAt] = useState(sug.at ?? "09:00");
  const [mode, setMode] = useState<Mode>(routine?.mode ?? (bot ? "read" : "ask"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const form: ScheduleForm = kind === "interval" ? { kind: unit, every: Number(every) } : { kind, at };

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
      tzOffsetMinutes: deviceTzOffset(),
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
      <Field label="Chat id" value={chat} onInput={setChat} mono placeholder="conv_…" />
      <TextArea label="Message to send" value={prompt} onInput={setPrompt} rows={4} placeholder="Check what changed since yesterday and tell me." />
      <div>
        <div class="lbl">Runs</div>
        <Segmented<Kind> label="How often" value={kind} onChange={setKind} items={[{ value: "weekdays", label: "Weekdays" }, { value: "daily", label: "Daily" }, { value: "interval", label: "Every…" }]} />
      </div>
      {kind === "interval" ? (
        <div class="rc-two">
          <Field label="Every" value={every} onInput={setEvery} type="number" />
          <Select<"minutes" | "hours"> label="Unit" value={unit} onChange={setUnit} options={[{ value: "minutes", label: "Minutes" }, { value: "hours", label: "Hours" }]} />
        </div>
      ) : <Field label="At" value={at} onInput={setAt} type="time" />}
      {bot && <div class="rc-sub">Bot responsibilities run read-only, even if a less restrictive mode is selected here.</div>}
      <Select<Mode> label="The agent may" value={mode} onChange={setMode} options={[{ value: "read", label: "Read only" }, { value: "ask", label: "Ask before acting" }, { value: "full", label: "Act on its own" }]} />
      <div class="rc-sub">Your Agent mode setting still applies: this can only lower it. After 5 failed runs in a row the routine pauses itself. If the chat is deleted it pauses too.</div>
      {error && <div class="rc-err" role="alert">{error}</div>}
    </Sheet>
  );
}
