// "A note in the morning" (datesMorning.ts), under the apps in "Dates from your apps": a switch and a time, kept as they are changed.
import { mini } from "@mini/sdk";
import { ErrorNote, SettingRow, TimeField, Toggle, textPx } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { MORNING_KEY, isTime, keepMorning, readMorning, type Morning } from "./datesMorning";

export function MorningNote() {
  const [note, setNote] = useState<Morning | null>(null), [error, setError] = useState(""), [typed, setTyped] = useState("");
  const turn = useRef(0);
  useEffect(() => {
    let alive = true;
    mini.cap<{ value?: unknown }>("storage.kv", "get", { key: MORNING_KEY }).then((r) => readMorning(r?.value), () => readMorning(null))
      .then((was) => { if (alive) { setNote(was); setTyped(was.at); } });
    return () => { alive = false; };
  }, []);
  if (!note) return null;
  const change = (next: Morning) => {
    const was = note, mine = ++turn.current;
    setNote(next); setError("");
    void (async () => {
      try {
        // On only once Mini has taken it; off whatever Mini says, since the choice alone keeps it silent.
        if (next.on) await keepMorning(mini.cap, next);
        await mini.cap("storage.kv", "set", { key: MORNING_KEY, value: next });
        if (!next.on) await keepMorning(mini.cap, next).catch(() => {});
      } catch (e) {
        if (mine === turn.current) { setNote(was); setTyped(was.at); setError(`The note could not be changed: ${e instanceof Error && e.message ? e.message : "Mini did not answer. Try again."}`); }
      }
    })();
  };
  return (
    <div class="ad-note">
      <SettingRow first title="A note in the morning" sub="One note with what these apps have on that day, while Mini is open. You can then switch off their own reminders."
        control={<Toggle on={note.on} label="A note in the morning" onChange={(on) => change({ ...note, on })} />} />
      {note.on && <SettingRow title="Time" control={<TimeField ariaLabel="Time of the note" value={typed} width={textPx(130)}
        onInput={(at) => { setTyped(at); if (isTime(at) && at !== note.at) change({ ...note, at }); }} />} />}
      <ErrorNote error={error} />
    </div>
  );
}
