// Beside the list for a reminder, and for the one row before anything is typed: what Return does, as a button.
import { Button, textPx } from "@mini/kit";
import type { PaletteItem } from "../../state/rank";
import { nextEventOf, reminderOf, wentOf } from "./reminders";

export function NextDetail({ it, verb, onRun }: { it: PaletteItem; verb: string; onRun: () => void }) {
  const r = reminderOf(it), went = wentOf(it);
  if (!r && !went && !nextEventOf(it)) return null;
  const says = r ? "Mini shows it at its time, while it is open." : went ? "Mini showed this reminder. It stays here until you mark it as done." : verb === "Join" ? "Joins its call. You can also open it from Actions." : "Opens this event in Schedule.";
  return (
    <>
      <div class="muted" style={{ fontSize: textPx(12.5) }}>{says}</div>
      <div><Button kind="primary" size="sm" onClick={onRun}>{r ? "Open in Reminders" : verb}</Button></div>
    </>
  );
}
