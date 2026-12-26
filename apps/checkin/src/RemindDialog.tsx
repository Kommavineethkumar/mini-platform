// "Remind me to check in": one small dialog that says the choice back in words, and the quiet lines under the form.
import { useId, useState } from "preact/hooks";
import { Button, Chip, Dialog, ErrorNote, IconButton, LinkButton, Segmented, TimeField } from "@mini/kit";
import { explain } from "./core";
import { dayLong, dayShort, EVERY_DAY, readWhen, sameDays, WEEK, WEEKDAYS, whenWords, type Reminder } from "./remind";
import type { Remind } from "./useRemind";

type Days = "weekdays" | "every" | "pick";
const DAYS: { value: Days; label: string }[] = [{ value: "weekdays", label: "Weekdays" }, { value: "every", label: "Every day" }, { value: "pick", label: "Pick days" }];
const kindOf = (days: readonly number[]): Days => (sameDays(days, WEEKDAYS) ? "weekdays" : sameDays(days, EVERY_DAY) ? "every" : "pick");

/** `start`: what to begin with when none is set. `replaces`: the reminder before check-in days is on, and this one takes its place. */
export function RemindDialog({ remind, start, replaces, onClose }: { remind: Remind; start?: Pick<Reminder, "days" | "time">; replaces?: boolean; onClose(): void }) {
  const was = remind.reminder, from = was ?? start, label = useId();
  const [kind, setKind] = useState<Days>(from ? kindOf(from.days) : "weekdays"), [picked, setPicked] = useState<number[]>(from?.days ?? WEEKDAYS), [time, setTime] = useState(from?.time ?? "17:30");
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const when = readWhen(kind === "every" ? EVERY_DAY : kind === "weekdays" ? WEEKDAYS : picked, time);
  const run = async (go: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await go(); onClose(); } catch (e) { setError(explain(e)); setBusy(false); }
  };
  const save = () => { if (typeof when !== "string" && !busy) void run(() => remind.set(when)); };
  return <Dialog title="Remind me to check in" width={440} onClose={onClose} footer={<>
    {was && <Button kind="ghost" class="remind-off" disabled={busy} onClick={() => void run(() => remind.off())}>Turn off</Button>}
    <Button onClick={onClose}>Cancel</Button>
    <Button kind="primary" busy={busy} disabled={typeof when === "string"} onClick={save}>{was ? "Save reminder" : "Set reminder"}</Button>
  </>}>
    <div class="remind" onKeyDown={e => { if (e.key === "Enter" && e.target instanceof HTMLInputElement) { e.preventDefault(); save(); } }}>
      <div class="remind-part"><span class="lbl" id={label}>Days</span>
        <Segmented kind="choice" label="Days" value={kind} onChange={setKind} items={DAYS} />
        {kind === "pick" && <div class="remind-days" role="group" aria-labelledby={label}>{WEEK.map(d => <Chip key={d} pressed={picked.includes(d)}
          onClick={() => setPicked(all => (all.includes(d) ? all.filter(x => x !== d) : [...all, d]))}><span aria-hidden="true">{dayShort(d)}</span><span class="sr-only">{dayLong(d)}</span></Chip>)}</div>}</div>
      <TimeField label="Time" value={time} onInput={setTime} width={150} />
      <div class="remind-says" role="status">
        <strong>{typeof when === "string" ? when : whenWords(when)}</strong>
        <span class="muted">A card at the top of Mini asks, even when Check-ins is closed. It stays quiet when you have checked in that day or nothing is new, and waits while a focus block runs.{replaces && " It takes the place of your reminder before check-in days."}</span>
      </div>
      <ErrorNote error={error} />
    </div>
  </Dialog>;
}

/** Under the form: what was just set or turned off, else the one offer. */
export function RemindLine({ remind, onOpen }: { remind: Remind; onOpen(): void }) {
  const { said } = remind, back = said?.back;
  if (said) {
    return <p class="muted kept-draft"><span role="status">{said.text}</span> {back ? <LinkButton onClick={() => void remind.set(back).catch(() => {})}>Undo</LinkButton> : <LinkButton onClick={onOpen}>Change</LinkButton>}</p>;
  }
  if (!remind.offer) return null;
  return <section class="remind-offer" aria-label="Reminder">
    <span class="muted" role="status">Mini can remind you to check in, at a time you pick.</span>
    <Button size="sm" onClick={onOpen}>Pick a time</Button>
    <IconButton icon="x" label="No reminder" onClick={remind.decline} />
  </section>;
}
