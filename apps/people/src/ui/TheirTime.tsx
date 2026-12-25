/** biome-ignore-all lint/a11y/useFocusableInteractive: the combobox pattern with aria-activedescendant: the field keeps the focus, the rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the field that has the focus */
// What time it is for someone: the line on their page, the times of several people, and the field where the person says where
// someone is. Worked out here from the zone on the card and this device's clock. Nothing is looked up, and a place that an
// address names is only offered.
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { Button, useFieldId } from "@mini/kit";
import { mini } from "@mini/sdk";
import { apartWords, findPlaces, type Place, placeInAddress, sharedHours, sharedWords, thereWords, timesNow, timeThere, timeWords, zoneName, zoneNamed } from "../core/zones";
import type { Contact, Detail } from "../types";
import { namesInSight } from "./several";
import { peopleSaid, shownName } from "./words";
import "./their-time.css";

/** The person's own zone, asked again each time: they travel too. */
const ownZone = (): string => { try { return new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; } };
/** Whether the person's clock has AM and PM, as their language and region say. */
const hour12 = (): boolean => { try { return new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ?? false; } catch { return false; } };

/** Now, again at the start of every minute while the view is on screen, and at once when it comes back. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer = 0;
    const tick = () => { const at = Date.now(); setNow(at); timer = window.setTimeout(tick, 60_000 - (at % 60_000)); };
    const off = mini.onActive((active) => { window.clearTimeout(timer); if (active) tick(); });
    return () => { off(); window.clearTimeout(timer); };
  }, []);
  return now;
}

// ---------------------------------------------------------------- on a person's page
/** "10:45 PM there, 3 h 30 min behind you. It is night there." */
export function TheirTime({ zone }: { zone: string }) {
  const there = timeThere(zone, ownZone(), useMinute());
  return there && <p class="pp-their-time num" title={zoneName(zone)}>{thereWords(there, hour12())}</p>;
}

// ---------------------------------------------------------------- several people
const TIMES = 5;
const NAMES = 2;

/** Their times now, and an hour that suits everyone. Not here while they all have the same time. `brief`: the hour alone. */
export function TheirTimes({ people, brief }: { people: Contact[]; brief: boolean }) {
  const now = useMinute(), here = ownZone(), twelve = hour12();
  const { groups, none } = useMemo(() => timesNow(people, here, now), [people, here, now]);
  if (groups.length < 2) return null;
  const shared = sharedHours(groups.flatMap((g) => g.people.map((p) => p.zone ?? here)), here, now);
  const suits = <p class={brief ? "pp-quiet num" : "num"}>{sharedWords(shared, here, twelve)}{none > 0 && ` ${peopleSaid(none)} without a time zone ${none === 1 ? "is" : "are"} not counted.`}</p>;
  if (brief) return suits;
  const rows = groups.length > TIMES + 1 ? groups.slice(0, TIMES) : groups, rest = groups.slice(rows.length).reduce((n, g) => n + g.people.length, 0);
  return (
    <section class="pp-times" aria-label="Their times now">
      <h2 class="pp-h2">Their times now</h2>
      <ul>
        {rows.map(({ there, people: some }) => {
          const { names, more } = namesInSight(some.map(shownName), NAMES);
          return (
            <li key={there.ahead} title={apartWords(there.ahead)}>
              <span class="num">{timeWords(there, twelve)}{there.night && <span class="pp-quiet">, night</span>}</span>
              <span class="pp-times-who">{names.map((name, i) => <span key={i}>{i > 0 && ", "}<bdi>{name}</bdi></span>)}{more > 0 && ` and ${more} more`}</span>
            </li>
          );
        })}
        {rest > 0 && <li class="pp-quiet">and {peopleSaid(rest)} at other times</li>}
      </ul>
      {suits}
    </section>
  );
}

// ---------------------------------------------------------------- the field
/** A place being filled in: what is typed, and the zone it stands for once it is one. */
export interface PlaceForm { text: string; zone?: string }
export const placeForm = (zone?: string): PlaceForm => (zone ? { text: zoneName(zone), zone } : { text: "" });
/** Why the place cannot be kept as typed; null when it can. */
export const placeProblem = (p: PlaceForm): string | null => (p.text.trim() && !p.zone ? "Choose a place from the list under “Their time”, or clear it." : null);

export function TheirTimeField({ value, addresses, onValue, onEnter, wrong }: { value: PlaceForm; /** The id of the words that say why the place cannot be kept. */ wrong?: string | undefined; addresses: Detail[]; onValue: (p: PlaceForm) => void; onEnter: () => void }) {
  const id = useFieldId("their-time"), listId = useId(), now = useMinute();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => (open ? findPlaces(value.text) : []), [open, value.text]);
  const offer = useMemo(() => addresses.map((a) => placeInAddress(a.value)).find(Boolean), [addresses]);
  const listed = rows.length > 0, row = rows[at];
  // Near the end of the page the list would open out of sight, under the bar with Save.
  useEffect(() => { if (listed) list.current?.scrollIntoView?.({ block: "nearest" }); }, [listed, rows.length]);
  const pick = (p: Place) => { onValue({ text: p.name, zone: p.zone }); setOpen(false); input.current?.focus(); };
  const key = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    if (e.key === "Escape" && listed) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && listed) { e.preventDefault(); setAt((at + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length); }
    else if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); if (row) pick(row); else onEnter(); }
  };
  const there = value.zone ? timeThere(value.zone, ownZone(), now) : null;
  const typed = value.text.trim() !== "";
  // What the zone is called is said when it is not what was typed: "Pune" is kept as the time of India.
  const hint = there ? `${zoneName(value.zone ?? "") === value.text ? "" : `${zoneName(value.zone ?? "")} time. `}${timeWords(there, hour12())} there now.`
    : !typed || listed ? "" : open ? "No place of that name here. Try a bigger city nearby, or the country." : "Choose a place from the list.";
  return (
    <div class="pp-place" data-group="place">
      <label class="lbl" for={id}>Their time</label>
      <input ref={input} id={id} class="inp" role="combobox" aria-autocomplete="list" aria-expanded={listed} aria-controls={listed ? listId : undefined} aria-activedescendant={row ? `${listId}-${at}` : undefined} aria-invalid={!!wrong || undefined} aria-describedby={[wrong, hint && `${id}-d`].filter(Boolean).join(" ") || undefined}
        placeholder="City or country" autocomplete="off" spellcheck={false} maxLength={80} value={value.text}
        onInput={(e) => { const text = e.currentTarget.value, zone = zoneNamed(text); onValue({ text, ...(zone ? { zone } : {}) }); setOpen(true); setAt(0); }}
        onBlur={() => setOpen(false)} onKeyDown={key} />
      {listed && (
        // The press must not take focus from the field, which closes the list.
        <div class="pp-place-list" ref={list} id={listId} role="listbox" aria-label="Places" onMouseDown={(e) => e.preventDefault()}>
          {rows.map((p, i) => (
            <div key={`${p.name} ${p.zone}`} id={`${listId}-${i}`} class="pp-place-row" role="option" aria-selected={i === at} onMouseMove={() => { if (i !== at) setAt(i); }} onClick={() => pick(p)}>
              <span>{p.name}</span>{p.sub && <span class="pp-quiet">{p.sub}</span>}
            </div>
          ))}
        </div>
      )}
      {hint && <div id={`${id}-d`} class="hint num">{hint}</div>}
      {/* That no place has this name came while typing and was not read out. The time itself moves on every minute, so it is left out. */}
      <span class="sr-only" role="status">{there ? "" : hint}</span>
      {!typed && offer && <Button size="sm" kind="ghost" class="pp-set-add" onClick={() => pick(offer)}>{`${offer.name} time?`}</Button>}
    </div>
  );
}
