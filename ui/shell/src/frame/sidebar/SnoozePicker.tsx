// "Pick a time…" (flow TAB-08): the snooze menu's last choice opens this small panel in its place. A date and a time, and for a page
// of the Browser whether it comes back again and again (the kit's SnoozeForm says the rest). It snoozes through the same
// `sidebar.snooze {id, until}` command the other choices use, with `repeat` beside it. Escape or a press outside closes it.
import { Popover, SNOOZE_FORM_WIDTH, SnoozeForm } from "@mini/kit";
import { now as clock } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { mayRepeat, mayWait, snoozeRows, snoozeRowsUntilChange } from "./pickedActs";

export function SnoozePicker({ e, many, x, y, onClose, onBack }: { e: SbEntry; /** Several picked tabs: they all get the time. */ many?: readonly SbEntry[]; x: number; y: number; onClose: () => void; /** Back to the four choices. */ onBack?: () => void }) {
  const rows = many ?? [e];
  return (
    <Popover x={x} y={y} width={SNOOZE_FORM_WIDTH} onClose={onClose} label={many ? `Snooze ${many.length} tabs until` : `Snooze ${e.title} until`} role="dialog" modal>
      {/* The sidebar's clock redraws it, so "in 5 min" and what has passed stay true. */}
      <SnoozeForm from={many ? undefined : { until: e.snoozedUntil, repeat: e.snoozeRepeat, change: e.snoozeChange }} canRepeat={rows.every(mayRepeat)} now={clock.value} onClose={onClose} onBack={onBack}
        onSnooze={(until, repeat) => { onClose(); void snoozeRows(rows, until, repeat); }}
        {...(rows.every(mayWait) || (!many && e.snoozeChange) ? { onChange: (latest: number | null) => { onClose(); void snoozeRowsUntilChange(rows, latest); } } : {})} />
    </Popover>
  );
}
