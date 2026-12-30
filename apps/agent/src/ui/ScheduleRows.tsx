// The open chat's schedules (`/schedule`), over the message box: what each asks, how often, when it runs next, and the ways
// to change it, pause it or take it away. The id the command takes and the exact timing are in the row's tooltip.
import { Button, Icon, SETTLE_SM, useFieldId, useMakesRoom } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { nextRun, scheduleSays } from "../core/scheduler";
import type { ChatSchedule } from "../core/types";
import { expressionOf, stampText, whenWords } from "./bot";
import type { Controller } from "./controller";
import { messageBox, useKeepFocus } from "./keyFocus";
import { useActedSettle } from "./motion";

/** How much of what it asks a row quotes; the tooltip has all of it. */
const QUOTE = 80;

/** "Every day at 08:30 · next Nov 23, 08:30", or that it is paused. */
export function scheduleLine(x: ChatSchedule): string {
  const often = scheduleSays(x.expression) + (x.timeZone && x.timeZone !== Intl.DateTimeFormat().resolvedOptions().timeZone ? ` (${x.timeZone})` : "");
  if (!x.enabled) return `${often} · paused`;
  // a bot's is fired by the host, which keeps its times: the row only says when it was first due
  const next = !x.bot ? x.nextRunAt : /^every\b/i.test(x.expression) ? undefined : nextRun(x.expression, Date.now(), x.timeZone);
  return `${often}${next !== undefined ? ` · next ${stampText(next)}` : ""}${x.lastStatus === "skipped" ? " · skipped last time, the chat was busy" : ""}`;
}

/** One schedule's time and words, to change in its row. The line under the time says how Mini reads it and when it would run next. */
function ScheduleForm({ c, x, onDone }: { c: Controller; x: ChatSchedule; onDone: () => void }) {
  const [when, setWhen] = useState(() => whenWords(x.expression));
  const [prompt, setPrompt] = useState(x.prompt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const id = useFieldId("ag-sched");
  const expression = expressionOf(when);
  const save = async () => {
    if (busy || !expression || !prompt.trim()) return;
    setBusy(true);
    setError("");
    try {
      await c.editSchedule(x.id, { when, prompt });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <form class="ag-sched-form" aria-label="Edit schedule" aria-busy={busy || undefined} onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={(e) => {
      if (e.key !== "Escape" || busy) return;
      e.preventDefault();
      e.stopPropagation();
      onDone();
    }}>
      <label class="lbl" for={`${id}-when`}>When</label>
      <input id={`${id}-when`} class="inp" value={when} maxLength={120} placeholder="Weekdays at 9:00" aria-invalid={!expression || undefined} aria-describedby={`${id}-says`} onInput={(e) => setWhen(e.currentTarget.value)} />
      <div id={`${id}-says`} class="hint" role="status">{expression ? scheduleLine({ ...x, expression, enabled: true, lastStatus: undefined, nextRunAt: expression === x.expression && x.enabled ? x.nextRunAt : nextRun(expression, Date.now(), x.timeZone) }) : "Try “weekdays at 9:00”, “every 2 hours” or “Mon and Fri at 17:00”."}</div>
      <label class="lbl" for={`${id}-prompt`}>What to run</label>
      <textarea id={`${id}-prompt`} class="inp" rows={2} value={prompt} onInput={(e) => setPrompt(e.currentTarget.value)} />
      {error && <div class="bs-error" role="alert">{error}</div>}
      <div class="bs-row">
        <Button size="sm" kind="primary" type="submit" disabled={busy || !expression || !prompt.trim()}>{busy ? "Saving…" : "Save schedule"}</Button>
        <Button size="sm" disabled={busy} onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}

function ScheduleRow({ c, x }: { c: Controller; x: ChatSchedule }) {
  const [asking, setAsking] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  useMakesRoom(row, asking ? "ask" : editing ? "edit" : "", ":scope > :is([role=alertdialog], form)");
  // Delete asks first, in its own place (keyed buttons, so a second Enter never lands on the one that deletes): the keyboard goes to Keep it, back to Delete, and on to the message box once the row is gone.
  // Edit goes to the time, and comes back to Edit.
  useKeepFocus(row, ({ gone }) => {
    const buttons = [...row.current?.querySelectorAll("button") ?? []];
    if (editing) return row.current?.querySelector("input");
    if (!asking && gone.closest("form")) return buttons[0];
    return (asking ? buttons[0] : buttons.at(-1)) ?? messageBox();
  });
  const prompt = x.prompt.replace(/\s+/g, " ").trim();
  const quote = prompt.length > QUOTE ? `${prompt.slice(0, QUOTE - 1).trimEnd()}…` : prompt;
  const change = async (enabled?: boolean) => {
    if (busy) return;
    setBusy(true);
    try { await c.changeSchedule(x.id, enabled); }
    catch (e) { c.set({ error: `Could not change the schedule: ${e instanceof Error ? e.message : String(e)}` }); }
    setBusy(false);
  };
  return (
    <div ref={row} class="ag-sched-row" aria-busy={busy || undefined}>
      <span title={`${x.prompt}\n${x.expression} · ${x.id}`}>
        <Icon name="clock" size={14} color="var(--muted)" /> <span class="queue-quote">{quote}</span>
        <span class="muted"> · {scheduleLine(x)}</span>
      </span>
      {editing ? <ScheduleForm c={c} x={x} onDone={() => setEditing(false)} /> : asking ? <div role="alertdialog" aria-label={`Delete schedule: ${quote}`} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-2)" }} onKeyDown={(e) => {
        if (e.key !== "Escape" || busy) return;
        e.preventDefault();
        e.stopPropagation();
        setAsking(false);
      }}>
        <span>Delete this schedule?</span>
        <Button key="keep" size="sm" disabled={busy} onClick={() => setAsking(false)}>Keep it</Button>
        <Button key="delete" size="sm" kind="danger" disabled={busy} onClick={() => void change()}>{busy ? "Deleting…" : "Delete schedule"}</Button>
      </div> : <>
        <Button key="edit" size="sm" kind="ghost" disabled={busy} label={`Edit schedule: ${quote}`} onClick={() => setEditing(true)}>Edit</Button>
        <Button key="switch" size="sm" kind="ghost" disabled={busy} label={`${x.enabled ? "Pause" : "Resume"} schedule: ${quote}`} onClick={() => void change(!x.enabled)}>{x.enabled ? "Pause" : "Resume"}</Button>
        <Button key="ask" size="sm" kind="ghost" disabled={busy} label={`Delete schedule: ${quote}`} onClick={() => setAsking(true)}>Delete…</Button>
      </>}
    </div>
  );
}

export function ScheduleRows({ c, schedules, chatId }: { c: Controller; schedules: readonly ChatSchedule[] | undefined; chatId: string | undefined }) {
  // A bot's schedules stand under its Responsibilities. Only one typed here, with `/schedule`, has a row here too, to pause or delete.
  const here = (schedules ?? []).filter((x) => x.chatId === chatId && (!x.bot || x.id.startsWith("schedule_")));
  // The card stands on the message box, so one that goes brings everything above it down: the card settles as a whole, and no row passes over another.
  const card = useRef<HTMLElement>(null);
  useActedSettle(card, here.map((x) => x.id).join(), { ...SETTLE_SM, opacity: 0.4 });
  if (!here.length) return null;
  return (
    <section ref={card} class="ag-sched" aria-label="Schedules">
      <small>Schedules</small>
      {here.map((x) => <ScheduleRow key={x.id} c={c} x={x} />)}
    </section>
  );
}
