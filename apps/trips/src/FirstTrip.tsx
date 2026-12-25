// The first trip, typed as one line on the empty screen. Its days and a packing list for them are made in the same press, so there is
// something to look at right away; the list is made from the questions the packing tab asks, answered here by one choice.
import { sayDaysOf } from "@mini/sdk/days";
import { BusyButton, Checkbox, Chip, ChipGroup, Segmented, useFirstField } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { daysBetween } from "./days";
import { suggest, type Weather } from "./packs";
import { WEATHER } from "./PackingForms";
import { daysText, readTripLine, tripStarters } from "./readTrip";
import { explain } from "./shared";

export interface FirstTripValues { name: string; from?: string; to?: string; /** Absent: no packing list. */ pack?: { nights: number; weather: Weather } }

/** `asked` goes up each time Mini asks for the first step. */
export function FirstTrip({ today, asked, onMake }: { today: string; asked: number; onMake: (v: FirstTripValues) => Promise<void> }) {
  const form = useRef<HTMLFormElement>(null);
  const [text, setText] = useState(""), [wrong, setWrong] = useState(""), [busy, setBusy] = useState(false);
  const [packing, setPacking] = useState(true), [weather, setWeather] = useState<Weather>("mixed");
  useFirstField(form, asked);
  const put = (t: string) => { setWrong(""); setText(t); };
  const focus = () => form.current?.querySelector("input")?.focus();
  const read = text.trim() ? readTripLine(text, today) : null, nights = read?.ok && read.from && read.to ? daysBetween(read.from, read.to) : null;
  async function save() {
    if (busy) return;
    if (!read?.ok) { setWrong(read ? read.help : `Say where to and when, like Lisbon ${sayDaysOf(3, 7, "May")}.`); focus(); return; }
    setBusy(true);
    try { await onMake({ name: read.name, from: read.from, to: read.to, ...(packing && nights !== null ? { pack: { nights, weather } } : {}) }); } catch (e) { setWrong(explain(e)); setBusy(false); }
  }
  return (
    <form ref={form} class="tr-first" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div class="tr-first-row">
        <input class="inp" type="text" autocomplete="off" enterkeyhint="done" aria-label="Where to and when" placeholder={`Lisbon ${sayDaysOf(3, 7, "May")}`} value={text}
          aria-invalid={wrong ? true : undefined} aria-describedby="tr-first-says" onInput={(e) => put(e.currentTarget.value)} />
        <BusyButton kind="primary" type="submit" busy={busy} busyLabel="Making…">Make trip</BusyButton>
      </div>
      <p id="tr-first-says" class="tr-first-says" role={wrong ? "alert" : "status"} data-wrong={wrong ? "" : undefined}>
        {wrong || (read ? read.ok ? <><b>{read.name}</b>, {daysText(read, today)}</> : read.help : "Type where to and when, in one line.")}
      </p>
      {nights !== null && <div class="tr-first-pack">
        <Checkbox checked={packing} onChange={setPacking} label={`With a packing list, ${suggest({ nights, weather, plane: false, extras: [] }).length} things`} />
        {packing && <Segmented kind="choice" label="What the weather will be like" value={weather} onChange={setWeather} items={WEATHER} />}
      </div>}
      {!text && <ChipGroup label="Start with one of these" class="tr-starters">{tripStarters(today).map((s) => <Chip key={s.name} icon="plus" onClick={() => { put(s.line); focus(); }}>{s.name}</Chip>)}</ChipGroup>}
    </form>
  );
}
