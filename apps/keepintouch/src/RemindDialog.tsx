// "Remind me in the morning": a switch, a time, and Mondays. What it may say and when is in remind.ts.
import { mini } from "@mini/sdk";
import { BusyButton, Button, Dialog, ErrorNote, SettingRow, TimeField, Toggle, textPx } from "@mini/kit";
import { useCallback, useEffect, useState } from "preact/hooks";
import { isClock, keepReminder, readReminder, type Reminder } from "./remind";
import { explain } from "./usePeople";

/** A time as the person's own clock writes it: "9:00 AM" or "09:00". */
export const clock = (at: string): string => new Date(2000, 0, 1, Number(at.slice(0, 2)), Number(at.slice(3))).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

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
    // On only once Mini has taken it; off whatever Mini says, since the setting alone keeps it silent.
    if (next.on) await keepReminder(mini.cap, next);
    await mini.updateSettings({ remind: next.on, remindAt: next.at, remindHello: next.hello });
    if (!next.on) await keepReminder(mini.cap, next).catch(() => {});
    setReminder(next);
  }, []);
  return [reminder, change];
}

export function RemindDialog({ was, onSave, onClose }: { was: Reminder; onSave: (next: Reminder) => Promise<void>; onClose: () => void }) {
  // They pressed "Remind me", so the switch is on already and Save is all that is left. One that is set opens as it is, to change or turn off.
  const [on, setOn] = useState(true);
  const [at, setAt] = useState(was.at);
  const [hello, setHello] = useState(was.hello);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    if (busy) return;
    if (on && !isClock(at)) { setError("Give a time, like 09:00."); return; }
    setBusy(true); setError("");
    try { await onSave({ on, at: isClock(at) ? at : was.at, hello }); } catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <Dialog title="Remind me in the morning" width={420} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>Save</BusyButton></>}>
      <form class="kt-form" onSubmit={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === "Enter" && e.target instanceof HTMLInputElement) { e.preventDefault(); void save(); } }}>
        <div>
          <SettingRow first title="Morning reminder" sub="Says when there is a birthday, another date or a promise for today or tomorrow, without the name. Only while Mini is open." control={<Toggle on={on} onChange={setOn} label="Morning reminder" />} />
          {on && <>
            <SettingRow title="Time" control={<TimeField ariaLabel="Time" invalid={!!error && !isClock(at)} describedBy="remind-says" value={at} onInput={setAt} width={textPx(130)} />} />
            <SettingRow title="Also tell me on Mondays who I have not talked to in a while" sub="Says how many people are under Say hello." control={<Toggle on={hello} onChange={setHello} label="Also tell me on Mondays who I have not talked to in a while" />} />
          </>}
        </div>
        <ErrorNote id="remind-says" error={error} />
      </form>
    </Dialog>
  );
}
