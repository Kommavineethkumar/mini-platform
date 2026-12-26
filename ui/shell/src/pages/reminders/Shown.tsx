// Reminders that came while nobody answered them (state/reminderWent.ts), under the list: ask for one again, or mark it as done.
// The choices and what they say are the launcher's own (frame/palette/reminders.ts), so one reads the same in both places.
import { useState } from "preact/hooks";
import { Button, Icon, IconButton, MenuItem, Popover } from "@mini/kit";
import { timeSaid } from "../../frame/palette/quickAdd";
import { wentVerbs, type ReminderJob } from "../../frame/palette/reminders";
import { startOfDay } from "../../state/quickAdd";
import { timerName } from "../../state/reminderTimersModel";
import { stillWaits, wentOff, type Went } from "../../state/reminderWent";
import { failToast } from "../../state/store";

/** Rows before "Show all". */
const FEW = 3;
const run = (job: ReminderJob) => void import("../../frame/palette/reminderRun").then((m) => m.runReminder(job), failToast);

/** Those that came while Mini was closed stand first, under their own words, until each is answered; then those shown and not answered. */
export function ShownEarlier({ now }: { now: number }) {
  const all = wentOff.value.filter((w) => stillWaits(w, now)).reverse(), missed = all.filter((w) => w.missed), shown = all.filter((w) => !w.missed);
  return <>{missed.length > 0 && <Waiting title="Missed while Mini was closed" all={missed} now={now} />}{shown.length > 0 && <Waiting title="Shown earlier" all={shown} now={now} />}</>;
}

function Waiting({ title, all, now }: { title: string; all: Went[]; now: number }) {
  const [every, setEvery] = useState(false);
  const rows = every ? all : all.slice(0, FEW);
  return (
    <section aria-label={title} class="rem-shown">
      <h2 class="cap">{title}</h2>
      <ul class="rem-list">{rows.map((w) => <ShownRow key={`${w.at} ${w.text}`} w={w} now={now} />)}</ul>
      {all.length > rows.length && <Button size="sm" kind="ghost" onClick={() => setEvery(true)}>Show all {all.length}</Button>}
    </section>
  );
}

function ShownRow({ w, now }: { w: Went; now: number }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const name = timerName(w.text), width = 260;
  const again = wentVerbs(w, now).flatMap((v) => (v.does.do === "set" ? [{ id: v.id, title: v.title, job: v.does }] : []));
  return (
    <li class="rem-row">
      <span class="rem-icon"><Icon name="bell" size={15} /></span>
      <span class="rem-text"><span class="rem-name">{name}</span><span class="muted rem-when">{w.at < startOfDay(now) ? "Yesterday" : "Today"}, {timeSaid(w.at)}</span></span>
      <span class="rem-again">
        <Button size="sm" label={`Remind me again: ${name}`} haspopup="menu" expanded={!!at}
          onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt({ x: Math.max(8, b.right - width), y: b.bottom + 4 }); }}>Remind me again</Button>
        <IconButton icon="check" label={`Mark ${name} as done`} title="Mark as done" onClick={() => run({ do: "done", went: w })} />
      </span>
      {at && <Popover x={at.x} y={at.y} width={width} label={`Remind me again: ${name}`} onClose={() => setAt(null)}>
        {again.map((a) => <MenuItem key={a.id} onClick={() => { setAt(null); run(a.job); }}>{a.title}</MenuItem>)}
      </Popover>}
    </li>
  );
}
