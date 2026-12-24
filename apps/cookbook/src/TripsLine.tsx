// Above the shared list: who goes shopping and when, so that the others add what they need before then. And the way to say it.
import { Avatar, BusyButton, Button, Dialog, ErrorNote, Select } from "@mini/kit";
import { useState } from "preact/hooks";
import { type Desk, words } from "./api";
import { dayInWords, dayOf } from "./days";
import { Words } from "./parts";
import { clock, clockNow } from "./remind";
import { capital } from "./shopping";
import { tripDays, tripTimes } from "./trips";
import type { Trips } from "./useTrips";

export function TripsLine({ trips, desk, onChange }: { trips: Trips; desk: Desk; onChange: () => void }) {
  const [busy, setBusy] = useState(false), { all, mayWrite } = trips;
  if (!all.length) return null;
  const back = async (): Promise<void> => {
    setBusy(true);
    try { const r = await trips.takeOff(); desk.tell(r.message, r.undo); } catch (e) { desk.fail(e); }
    setBusy(false);
  };
  return (
    <div class="trips">
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" aria-label="Who goes shopping">
        {all.map((t) => (
          <li key={t.id} data-mine={t.mine || undefined}>
            <Avatar name={t.name} size={20} />
            <Words class="trip-text">{t.text}</Words>
            {t.mine && mayWrite && <span class="do"><Button size="sm" onClick={onChange}>Change</Button><BusyButton size="sm" busy={busy} onClick={() => void back()}>I’m back</BusyButton></span>}
          </li>
        ))}
      </ul>
      {mayWrite && all.some((t) => !t.mine && !t.over) && <p class="muted small">Add what you need before then.</p>}
    </div>
  );
}

export function TripDialog({ trips, desk, onClose }: { trips: Trips; desk: Desk; onClose: () => void }) {
  const today = dayOf(new Date()), days = tripDays(today), { own, place } = trips;
  const [date, setDate] = useState(own?.date ?? today), [time, setTime] = useState(() => (own?.time && tripTimes(own.date, today, clockNow(new Date()), own.time).includes(own.time) ? own.time : "")), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const times = tripTimes(date, today, clockNow(new Date()), own?.time);
  async function save(): Promise<void> {
    if (busy) return;
    setBusy(true); setError("");
    try { const r = await trips.say(date, time); onClose(); desk.tell(r.message, r.undo); } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title="Say when you go shopping" sub={`Everyone in ${place} sees it above the list, and can add what they need before then.`} width={400} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Select label="Day" value={date} options={days.map((d) => ({ value: d, label: capital(dayInWords(d, today)) }))} onChange={(d) => { setDate(d); if (!tripTimes(d, today, clockNow(new Date()), own?.time).includes(time)) setTime(""); setError(""); }} />
        <Select label="Time" value={time} options={[{ value: "", label: "Any time" }, ...times.map((t) => ({ value: t, label: clock(t) }))]} onChange={(t) => { setTime(t); setError(""); }} />
        <ErrorNote error={error} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}
