// "Remind me in the morning": a switch and a time. What it may say and when is in remind.ts.
import { mini } from "@mini/sdk";
import { BusyButton, Button, Dialog, ErrorNote, SettingRow, TimeField, Toggle, textPx } from "@mini/kit";
import { useCallback, useEffect, useState } from "preact/hooks";
import { words } from "./api";
import { isClock, keepReminder, readReminder, type Reminder } from "./remind";
import { saveReminder } from "./reminderAction";

/** The reminder as it is set, here or in Settings, with its place in Mini's schedule kept right while this view is open. */
export function useReminder(): [Reminder, (next: Reminder) => Promise<void>] {
  const [reminder, setReminder] = useState(() => readReminder(mini.settings));
  useEffect(() => {
    // A refusal here is not worth a message: turning it on in the dialog says what is in the way.
    const keep = (r: Reminder) => { keepReminder(mini.cap, r).catch(() => {}); };
    const again = () => { const r = readReminder(mini.settings); if (r.on) keep(r); };
    again();
    const offs = [mini.on("settings", (s) => { const r = readReminder(s); setReminder(r); keep(r); }), mini.on("context", again)];
    return () => { for (const off of offs) off(); };
  }, []);
  const change = useCallback(async (next: Reminder) => {
    await saveReminder(next);
    setReminder(next);
  }, []);
  return [reminder, change];
}

export function RemindDialog({ was, team, onSave, onClose }: { was: Reminder; /** There is a shared week too, and it says when this person cooks there or brings something, and when nobody does. */ team: boolean; onSave: (next: Reminder) => Promise<void>; onClose: () => void }) {
  // They pressed "Remind me", so the switch is on already and Save is all that is left. One that is set opens as it is, to change or turn off.
  const [on, setOn] = useState(true);
  const [at, setAt] = useState(was.at);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    if (busy) return;
    if (on && !isClock(at)) { setError("Give a time, like 09:00."); return; }
    setBusy(true); setError("");
    try { await onSave({ on, at: isClock(at) ? at : was.at }); } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <Dialog title="Remind me in the morning" width={400} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save</BusyButton></>}>
      <form class="fields" onSubmit={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === "Enter" && e.target instanceof HTMLInputElement) { e.preventDefault(); void save(); } }}>
        <div>
          <SettingRow first title="Morning reminder" sub={`Says what you planned for tonight${team ? ", when you cook a shared dinner or bring something to it, and when nobody cooks it yet" : ""}. Nothing on other days, and only while Mini is open.`} control={<Toggle on={on} onChange={setOn} label="Morning reminder" />} />
          {on && <SettingRow title="Time" control={<TimeField ariaLabel="Time" invalid={!!error && !isClock(at)} describedBy="remind-says" value={at} onInput={setAt} width={textPx(130)} />} />}
        </div>
        <ErrorNote id="remind-says" error={error} />
      </form>
    </Dialog>
  );
}
