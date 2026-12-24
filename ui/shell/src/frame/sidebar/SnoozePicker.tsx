// "Pick a time…" (flow TAB-08): the snooze menu's fifth choice opens this small panel in its place. A date field and a
// time field (the kit's, so the browser's own keyboard, picker and clock come with them), the chosen moment said back in
// the person's clock and time zone, a plain line when it has already passed, and Snooze, which goes through the same
// `sidebar.snooze {id, until}` command the four choices use. Escape or a press outside closes it without snoozing.
import { useState } from "preact/hooks";
import { Button, DateField, Popover, TimeField } from "@mini/kit";
import { now as clock } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { checkPick, dateValue, defaultPick, pickAhead, pickWords, zoneName } from "../../state/snoozePick";
import { snoozeRows } from "./pickedActs";
import "./snoozePick.css";

export function SnoozePicker({ e, many, x, y, onClose, onBack }: { e: SbEntry; /** Several picked tabs: they all get the time. */ many?: readonly SbEntry[]; x: number; y: number; onClose: () => void; /** Back to the four choices. */ onBack?: () => void }) {
  const [start] = useState(() => defaultPick(Date.now()));
  const [date, setDate] = useState(start.date);
  const [time, setTime] = useState(start.time);
  // The "already passed" line waits for a Snooze press, so typing a time digit by digit never flashes it.
  const [tried, setTried] = useState(false);
  void clock.value; // redraw as the sidebar's clock moves, so "in 5 min" and the passed check stay true
  const t = Date.now();
  const check = checkPick(date, time, t);
  const zone = zoneName();
  const submit = () => {
    const c = checkPick(date, time, Date.now());
    if (!c.ok) { setTried(true); return; }
    onClose();
    void snoozeRows(many ?? [e], c.until); // the Browser says "… snoozed until …" when it has it
  };
  const edit = (set: (v: string) => void) => (v: string) => { set(v); setTried(false); };
  const err = tried && !check.ok ? check.line : undefined;
  return (
    <Popover x={x} y={y} width={260} onClose={onClose} label={many ? `Snooze ${many.length} tabs until` : `Snooze ${e.title} until`} role="dialog" modal>
      <form class="sb-pick" noValidate onSubmit={(ev) => { ev.preventDefault(); submit(); }}>
        <div class="sb-mh">Snooze until</div>
        <div class="sb-pick-fields">
          <DateField label="Date" value={date} min={dateValue(t)} onInput={edit(setDate)} required invalid={!!err} />
          <TimeField label="Time" value={time} step={60} onInput={edit(setTime)} required invalid={!!err} />
        </div>
        {err
          ? <div class="sb-pick-line err" role="alert">{err}</div>
          : check.ok && <div class="sb-pick-line" aria-live="polite">{pickWords(check.until)}, {pickAhead(check.until, t)}</div>}
        {zone && <div class="sb-pick-zone">Your time zone: {zone}</div>}
        <div class="sb-pick-acts">
          {onBack && <Button size="sm" kind="ghost" onClick={onBack}>Back</Button>}
          <span class="grow" />
          <Button size="sm" onClick={onClose}>Cancel</Button>
          <Button size="sm" kind="primary" type="submit">Snooze</Button>
        </div>
      </form>
    </Popover>
  );
}
