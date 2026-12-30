// Which moments of a countdown to be reminded of: several can be ticked, and all come at one time of the day.
import { BusyButton, Button, Checkbox, DateField, Dialog, ErrorNote, TimeField, useFieldId } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useState } from "preact/hooks";
import type { Row } from "./core";
import { addDays, dateText, isTime, localDay, timeText } from "./days";
import { chancesOf, ownChance, REACH_DAYS, setReminders, type Reminded } from "./remind";
import { explain } from "./useCountdowns";

const MORNING = "09:00";
const clockOf = (at: number): string => { const d = new Date(at); return timeText(`${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`); };
/** "tomorrow at 9:00 AM", "13 March at 9:00 AM". */
export const momentText = (at: number, today: string): string => { const day = localDay(at); return `${day === today ? "today" : day === addDays(today, 1) ? "tomorrow" : dateText(day, today)} at ${clockOf(at)}`; };

export function RemindDialog({ row, onSet, onClose }: { row: Row; onSet: (r: Reminded) => void; onClose: () => void }) {
  const now = Date.now(), today = localDay(now), errorId = useFieldId("cd-error");
  const [time, setTime] = useState(MORNING), [own, setOwn] = useState(""), [again, setAgain] = useState(true), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const at = isTime(time) ? time : MORNING, all = chancesOf(row, today, at, now);
  // The day before is what most people want; for what counts up, the next round number.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set([(all.find((c) => c.key === "eve") ?? all[0])?.key ?? ""]));
  const mine = own ? ownChance(row, today, own, at, now) : null, chosen = [...all.filter((c) => ticked.has(c.key)), ...(mine ? [mine] : [])], round = row.yearly ? "year" : row.every;
  const tick = (key: string, on: boolean) => { setError(""); setTicked((t) => { const next = new Set(t); if (on) next.add(key); else next.delete(key); return next; }); };
  async function save() {
    if (busy) return;
    if (time && !isTime(time)) { setError("Give the time, like 9:00."); return; }
    if (own && !mine) { setError(`Choose another day that is still ahead, within a year.`); return; }
    if (!chosen.length) { setError("Choose when to be reminded."); return; }
    setBusy(true); setError("");
    try { onSet(await setReminders(mini.invoke, row, mini.app.id, mini.context?.workspace, chosen, again, (key) => { tick(key, false); if (key === mine?.key) setOwn(""); })); }
    catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title="Remind me" sub={row.name} width={420} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Setting…" onClick={() => void save()}>{chosen.length > 1 ? `Set ${chosen.length} reminders` : "Set reminder"}</BusyButton></>}>
      <form class="cd-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset draws its own box and cannot be laid out as a list everywhere */}
        {all.length > 0 ? <div role="group" aria-label="When" class="cd-when">{all.map((c) => <Checkbox key={c.key} checked={ticked.has(c.key)} onChange={(on) => tick(c.key, on)} label={c.label} sub={c.key === "hour" ? momentText(c.at, today) : dateText(c.day, today)} />)}</div>
          : <p class="muted">{row.group === "coming" && row.days >= REACH_DAYS ? "Reminders reach a year ahead. Choose a day before then." : "Choose a day to be reminded on."}</p>}
        <div class="cd-two"><TimeField label="At" value={time} onInput={setTime} /><DateField label={all.length ? "Another day (optional)" : "Day"} value={own} onInput={(v) => { setOwn(v); setError(""); }} min={today} max={addDays(today, REACH_DAYS - 1)} /></div>
        {round && all.some((c) => c.again && ticked.has(c.key)) && <Checkbox checked={again} onChange={setAgain} label={`Again every ${round}`} sub={round === "month" ? "For the day itself. The others come once." : all.some((c) => ticked.has(c.key) && !c.again) ? "The others come once." : "The steps and a day of your own come once."} />}
        <p class="muted">They stand on Mini's Reminders page. When you change the day, set them again.</p>
        <ErrorNote id={errorId} error={error} />
      </form>
    </Dialog>
  );
}
