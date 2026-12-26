// The dialog that suggests a time to do a shared habit together, and the clock its times are read against.
import { mini } from "@mini/sdk";
import { BusyButton, Button, DateField, Dialog, ErrorNote, Field, TimeField } from "@mini/kit";
import { useEffect, useReducer, useState } from "preact/hooks";
import { dateText, localDay, parseDate } from "./days";
import { firstTime, MEET_DAYS, type Meet, nextChange, PLACE_MAX, type Suggested } from "./meet";
import { cleanPlace, type Group, names } from "./together";

const WAIT_MAX = 86_400_000;
const AFTER = 50;
const two = (n: number) => String(n).padStart(2, "0");

/** The time now, read again when one of these moments comes or is over, and when Habits is looked at again. */
export function useNow(moments: readonly number[]): number {
  const [turn, again] = useReducer((n: number) => n + 1, 0);
  const now = Date.now(), next = nextChange(moments, now);
  useEffect(() => {
    if (next === undefined) return;
    const t = setTimeout(() => again(undefined), Math.min(WAIT_MAX, Math.max(0, next - Date.now()) + AFTER));
    return () => clearTimeout(t);
  }, [next, turn]);
  useEffect(() => mini.on("visibility", (visible: boolean) => { if (visible) again(undefined); }), []);
  return now;
}

/** `was`: what the person suggested before. `onSave` answers false when it could not be sent. */
export function MeetDialog({ group, place, was, onSave, onClose }: { group: Group; place: string; was?: Meet; onSave: (suggested: Suggested | null) => Promise<boolean>; onClose: () => void }) {
  const [start] = useState(() => new Date(was?.at ?? firstTime(Date.now())));
  const [day, setDay] = useState(dateText(localDay(start))), [time, setTime] = useState(`${two(start.getHours())}:${two(start.getMinutes())}`), [where, setWhere] = useState(was?.place ?? "");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), today = localDay(), coming = was?.ins.map((p) => p.name) ?? [];
  async function send(suggested: Suggested | null) {
    if (busy) return;
    setBusy(true); setError("");
    if (!(await onSave(suggested))) { setBusy(false); setError("It was not saved. Try again."); }
  }
  function save() {
    const date = parseDate(day), clock = /^(\d{2}):(\d{2})/.exec(time), words = cleanPlace(where);
    if (date === null) { setError("Choose a day."); return; }
    if (!clock) { setError("Choose a time."); return; }
    const [y = 0, m = 1, d = 1] = dateText(date).split("-").map(Number), at = new Date(y, m - 1, d, Number(clock[1]), Number(clock[2])).getTime();
    if (at === was?.at && words === was.place) { onClose(); return; }
    if (at !== was?.at && at <= Date.now()) { setError("Choose a time that is still to come."); return; }
    if (date > today + MEET_DAYS) { setError("Choose a day within a week."); return; }
    void send({ at, ...(words ? { place: words } : {}) });
  }
  return (
    <Dialog title={was ? `When you do ${group.habit.name} together` : `Do ${group.habit.name} together`} width={420} onClose={onClose}
      footer={<>{was && <Button kind="ghost" class="goal-none" disabled={busy} onClick={() => void send(null)}>Call it off</Button>}<Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>{was ? "Save" : "Suggest it"}</BusyButton></>}>
      <form class="form" onSubmit={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && !e.repeat && e.target instanceof HTMLInputElement) { e.preventDefault(); save(); } }}>
        <div class="pair"><DateField label="Day" value={day} min={dateText(today)} max={dateText(today + MEET_DAYS)} onInput={setDay} required /><TimeField label="Time" value={time} onInput={setTime} /></div>
        <Field label="Where, if it matters" value={where} placeholder="The river gate" onInput={(v) => setWhere([...v].slice(0, PLACE_MAX).join(""))} />
        <p class="muted">{coming.length ? `With another time, ${names(coming)} can say again whether they are in.` : `People in ${place} see it in Habits, on their own clock. Those who keep it can say they are in.`}</p>
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}
