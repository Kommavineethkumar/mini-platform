// "Second clock" (Labs, secondClock.ts): a second time zone beside the hours of Week and Day, chosen in a small dialog and
// remembered on this device, and the same times in words under the start and end in the event dialog.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Dialog, Field, IconButton, Radio } from "@mini/kit";
import {
  CLOCK_KEY, NAME_MAX, allZones, browserZones, clockIn, findZones, oftenChosen, ownZone, parseClock, zoneOf,
  type ClockChoice, type HourLabel, type Zone,
} from "./secondClock";

/** Rows of the list at once; typing more of the name narrows it. */
const LISTED = 8;

export interface SecondClock { choice: ClockChoice | null; choose: () => void }

/** The choice on this device, read only while the lab is on, and the dialog that changes it (drawn by the app, not in the grid). */
export function useSecondClock(on: boolean, now: number, hour12: boolean): { clock: SecondClock | undefined; dialog: ComponentChildren } {
  const [choice, setChoice] = useState<ClockChoice | null>(null);
  const [choosing, setChoosing] = useState(false);
  // A saved value that arrives late must not replace a choice made meanwhile.
  const chosen = useRef(false);
  useEffect(() => {
    if (!on) { setChoosing(false); return; }
    let alive = true;
    mini.cap<{ value?: unknown }>("storage.kv", "get", { key: CLOCK_KEY })
      .then((r) => { if (alive && !chosen.current) setChoice(parseClock(r?.value)); })
      .catch(() => { /* nothing remembered, or no storage: no second clock until one is chosen */ });
    return () => { alive = false; };
  }, [on]);
  // The button that opened the dialog is another one once there is a clock, or none any more: focus goes to the one in its place.
  const refocus = useRef(false);
  useEffect(() => {
    if (!refocus.current || choosing) return;
    refocus.current = false;
    if (!document.activeElement || document.activeElement === document.body) document.querySelector<HTMLElement>(".schedule-app .clock-head button")?.focus();
  });
  const keep = (next: ClockChoice | null) => {
    chosen.current = true;
    refocus.current = true;
    setChoice(next);
    setChoosing(false);
    const saved = next ? mini.cap("storage.kv", "set", { key: CLOCK_KEY, value: next }) : mini.cap("storage.kv", "delete", { key: CLOCK_KEY });
    saved.catch(() => { /* kept for this session only */ });
  };
  return {
    clock: on ? { choice, choose: () => setChoosing(true) } : undefined,
    dialog: on && choosing && <ClockDialog choice={choice} now={now} hour12={hour12} onKeep={keep} onClose={() => setChoosing(false)} />,
  };
}

/** The top of the hours: the other place's name, which opens the choice again, or a way to make one. */
export function ClockHead({ clock }: { clock: SecondClock }) {
  if (!clock.choice) return <span class="clock-head"><IconButton icon="clock" label="Add a second clock" haspopup="dialog" onClick={clock.choose} /></span>;
  const { name } = clock.choice;
  return (
    <span class="clock-head">
      <button type="button" class="clock-name" aria-haspopup="dialog" aria-label={`${name}, change the second clock`} title={`${name}. Change the second clock.`} onClick={clock.choose}><span class="t">{name}</span></button>
      <span class="clock-here">Here</span>
    </span>
  );
}

/** The other place's times at the hour lines, in the hours' column or (in a week when clocks change) in a day of its own. */
export function ZoneHours({ labels, hourPx, own }: { labels: HourLabel[]; hourPx: number; own?: boolean }) {
  return <>{labels.map((l) => (
    <span key={l.hour} class={`zone-hour${own ? " own" : ""}`} style={{ top: l.hour * hourPx }} aria-hidden="true">{l.text}{l.day && <span class="zone-day">{l.day}</span>}</span>
  ))}</>;
}

function ClockDialog({ choice, now, hour12, onKeep, onClose }: { choice: ClockChoice | null; now: number; hour12: boolean; onKeep: (c: ClockChoice | null) => void; onClose: () => void }) {
  const zones = useMemo(() => allZones(browserZones()), []);
  const own = useMemo(ownZone, []);
  const [text, setText] = useState("");
  const [zone, setZone] = useState<string | null>(choice?.zone ?? null);
  const [name, setName] = useState(choice?.name ?? "");
  // A name the person typed stays when they look at another zone; one that was filled in for them follows the zone.
  const typedName = useRef(!!choice && choice.name !== zoneOf(choice.zone).city.slice(0, NAME_MAX));
  const found = useMemo(() => findZones(zones, text), [zones, text]);
  const offered = text.trim() ? found : oftenChosen(zones, own);
  // The one chosen is always in sight, whatever is typed after it.
  const picked = zone ? zoneOf(zone) : null;
  const rows = [...(picked && !offered.slice(0, LISTED).some((z) => z.id === picked.id) ? [picked] : []), ...offered.slice(0, LISTED)];
  const more = offered.length - LISTED;
  const pick = (z: Zone) => {
    setZone(z.id);
    if (!typedName.current) setName(z.city.slice(0, NAME_MAX));
  };
  const long = name.trim().length > NAME_MAX;
  const save = () => { if (picked && !long) onKeep({ zone: picked.id, name: name.trim() || picked.city.slice(0, NAME_MAX) }); };
  const timeThere = (z: Zone) => `${z.region ? `${z.region} · ` : ""}${clockIn(now, z.id, hour12)} now${z.id === own ? " · this device" : ""}`;

  return (
    <Dialog
      title="Second clock"
      sub="Another place’s time beside the hours in Week and Day, and in each event. Kept on this device."
      width={440}
      onClose={onClose}
      footer={<>
        {choice && <Button kind="ghost" onClick={() => onKeep(null)}>Remove clock</Button>}
        <span class="grow" />
        <Button onClick={onClose}>Cancel</Button>
        <Button kind="primary" disabled={!picked || long} onClick={save}>Show this clock</Button>
      </>}
    >
      <div class="clock-form">
        <Field label="City, country or time zone" value={text} onInput={setText} icon="search" placeholder="New York" onEnter={() => { if (found[0]) pick(found[0]); }} />
        <div class="clock-zones" role="radiogroup" aria-label="Time zone">
          {rows.map((z) => <Radio key={z.id} name="schedule-second-clock" checked={z.id === zone} onChange={() => pick(z)} label={z.city} sub={timeThere(z)} />)}
        </div>
        <p class="clock-more" role="status">
          {text.trim() && found.length === 0 ? "No time zone matches. Try the largest city nearby." : more > 0 ? `${more} more ${more === 1 ? "match" : "matches"}. Type more of the name to narrow the list.` : ""}
        </p>
        {picked && <Field label="Short name" value={name} onInput={(v) => { typedName.current = !!v.trim(); setName(v); }} placeholder={picked.city}
          hint="Shown at the top of its hours." error={long ? `Use at most ${NAME_MAX} characters.` : undefined} onEnter={save} />}
      </div>
    </Dialog>
  );
}
