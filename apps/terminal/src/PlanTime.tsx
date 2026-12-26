// When a runbook is going to be done: the lines on it that say who planned it for when (RunbookPanel.tsx), and the dialog that says
// so to the team. The dialog shows all that goes, to the team and to Schedule; nothing has gone anywhere before its button is pressed.
import { Button, Dialog, ErrorNote, Field, LinkButton } from "@mini/kit";
import { useState } from "preact/hooks";
import { dayField, momentOf, nextHour, timeField, whenWords, type PlannedEvent } from "./plan";
import type { TeamPlan, TeamRunbook } from "./runbookRoom";
import { useSend } from "./ShareDialog";
import "./teamShare.css";

/** How many teammates' plans are read out; the rest are counted. */
const SHOWN = 3;

export interface PlanActs {
  /** The workspace or project. */
  team: string;
  /** What my Schedule has for my plan: null for nothing, undefined while that is not known. */
  event: PlannedEvent | null | undefined;
  onPlan(): void;
  onTakeOff(): void;
  /** Tell the team the time that my Schedule has. */
  onTell(when: number): void;
  onSchedule(): void;
}

export function Plans({ book, now, acts }: { book: TeamRunbook; now: number; /** Absent for someone who may only read. */ acts?: PlanActs | undefined }) {
  const mine = book.plans.find((p) => p.mine), others = book.plans.filter((p) => !p.mine), shown = book.plans.filter((p) => p.mine || others.indexOf(p) < SHOWN), more = book.plans.length - shown.length;
  if (!acts && !book.plans.length) return null;
  const ahead = !!mine && mine.when > now, event = ahead ? acts?.event : undefined;
  const line = (p: TeamPlan) => (
    <div key={p.who} class="bookfacts">
      <span>{p.when > now ? "Planned for" : "Was planned for"} {whenWords(p.when, now)}{!p.mine && " your time"}, by <bdi>{p.mine ? "you" : p.by}</bdi>{p.waiting && ", not sent yet"}</span>
      {p.mine && acts && <>
        <LinkButton label="Change when you planned it" onClick={acts.onPlan}>Change</LinkButton>
        <LinkButton tone="danger" label="Take your plan off" onClick={acts.onTakeOff}>Take it off</LinkButton>
      </>}
    </div>
  );
  return (
    <section class="bookplans" aria-label="When it is planned">
      {shown.map(line)}
      {more > 0 && <p class="bookfacts">And {more} more {more === 1 ? "teammate" : "teammates"} planned it.</p>}
      {acts && event && mine && event.start !== mine.when && <div class="bookfacts">
        <span>Your Schedule has it for {whenWords(event.start, now)}.</span>
        <LinkButton label={`Tell ${acts.team} that it is planned for ${whenWords(event.start, now)}`} onClick={() => acts.onTell(event.start)}>Tell {acts.team}</LinkButton>
      </div>}
      {/* Said as an offer: an event made on another computer may not be known here. */}
      {acts && event !== undefined && <LinkButton tone="muted" onClick={acts.onSchedule}>{event ? "Open it in Schedule" : "Add it to your Schedule…"}</LinkButton>}
      {acts && !mine && <LinkButton tone="muted" onClick={acts.onPlan}>Plan a time…</LinkButton>}
    </section>
  );
}

export interface Planning {
  key: string;
  title: string;
  /** My plan as the team has it now. */
  was?: number | undefined;
  /** The event I have for it already. */
  event?: PlannedEvent | undefined;
  /** Schedule is here, to open next. */
  schedule: boolean;
}

export function PlanDialog(p: { plan: Planning; team: string; offline: boolean; /** Rejects with words for the screen. */ onPlan(when: number): Promise<void>; onClose(): void }) {
  const [start] = useState(() => Math.max(p.plan.was ?? 0, nextHour(Date.now())));
  const [day, setDay] = useState(() => dayField(start)), [time, setTime] = useState(() => timeField(start));
  const [wrong, setWrong] = useState<string | null>(null);
  const { busy, error, send } = useSend();
  const { title, was, event, schedule } = p.plan;
  const plan = () => {
    const m = momentOf(day, time, Date.now());
    if ("problem" in m) setWrong(m.problem);
    else void send(() => p.onPlan(m.when));
  };
  const change = (set: (v: string) => void) => (v: string) => { set(v); setWrong(null); };
  return (
    <Dialog title={was ? "Change the plan" : "Plan a time"} sub={title} width={420} onClose={() => { if (!busy) p.onClose(); }}
      footer={<>
        <Button onClick={p.onClose} disabled={busy}>Cancel</Button>
        <Button kind="primary" icon={was ? undefined : "users"} busy={busy} disabled={busy} onClick={plan}>{was ? "Change it for" : "Plan it for"} {p.team}</Button>
      </>}>
      <div class="planwhen">
        <Field label="Day" type="date" value={day} onInput={change(setDay)} onEnter={plan} invalid={!!wrong} autoFocus />
        <Field label="Time" type="time" value={time} onInput={change(setTime)} onEnter={plan} invalid={!!wrong} />
      </div>
      <ErrorNote error={wrong ?? error} />
      <div class="sharefacts">
        <p data-tells>Everyone in {p.team} sees on the runbook that you planned it and when, in their own time.</p>
        {event ? <p>The event on your Schedule stays on {whenWords(event.start, Date.now())}. You can move it there.</p>
          : schedule ? <p>Then Schedule opens with a new event: this runbook’s name, this time and a link back to it. It is on your Schedule once you create it there.</p>
          : <p>Schedule can’t be reached here, so only your team is told.</p>}
        {p.offline && <p>You are offline. {p.team} sees it when you are back online.</p>}
      </div>
    </Dialog>
  );
}
