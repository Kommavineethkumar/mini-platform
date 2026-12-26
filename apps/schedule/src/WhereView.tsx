// Where an event is, and how long the person's own way there and back takes: the fields in the event form, the line under its times, the way
// to a map, and the lighter stretch before and after an event in the grid. What a place is stands in where.ts, what travel is in travel.ts.
import { Button, Icon, Select } from "@mini/kit";
import { MINUTE, clock, type Span } from "./model";
import { CHOICES, isWay, lengthSaid, waySaid, leaveAt, leaveSaid, backSaid, type Way } from "./travel";
import { mapLink, placesToOffer, type Used } from "./where";
import { shortLength } from "./lengths";

/** The place as a link: a press opens it in a map (or the page it names) as any link of an event opens. Only the words where no map knows it. */
export function WhereLink({ where, small = false }: { where: string; /** A button that says only what it does: the place stands beside it already. */ small?: boolean }) {
  const to = mapLink(where);
  if (!to) return small ? null : <bdi class="where-t">{where}</bdi>;
  const words = to.page ? "Open the page of the place" : "Open in a map";
  return small
    ? <a class="btn sm ghost where-map" href={to.href} target="_blank" rel="noopener noreferrer" aria-label={`${words}: ${where}`} title={words}><Icon name={to.page ? "link" : "map"} size={12} /> {to.page ? "Page" : "Map"}</a>
    : <a class="where-t" href={to.href} target="_blank" rel="noopener noreferrer" title={words}><bdi>{to.page ? to.href.replace(/^https:\/\//, "") : where}</bdi><span class="sr-only">, {words.toLowerCase()}</span></a>;
}

/** Under the times of an open event: where it is, and when to leave. */
export function WhereLine({ where, at, way, hour12 }: { where: string; /** The time that is looked at; null while the form has none, and for whole days. */ at: Span | null; way: Way | null; hour12: boolean }) {
  const goes = at && isWay(way) ? waySaid(at, way, hour12) : "";
  if (!where && !goes) return null;
  return (
    <div class="where-line">
      {where && <span class="where-at"><Icon name="map" size={13} /><WhereLink where={where} /></span>}
      {goes && <span class="where-leave" role="status"><Icon name="clock" size={13} /><span>{goes}</span></span>}
    </div>
  );
}

/** The places this person's events were at before, under the field, as the people of a place stand under People. */
export function PlacesBefore({ typed, used, onPick }: { typed: string; used: readonly Used<Way>[]; onPick: (u: Used<Way>) => void }) {
  const offered = placesToOffer(typed, used);
  if (!offered.length) return null;
  return (
    <fieldset class="places-before" aria-label="Places used before">
      {offered.map((u) => (
        <Button key={u.where} type="button" size="sm" kind="ghost" icon="history" label={`Use ${u.where}${u.way?.there ? `, ${shortLength(u.way.there * MINUTE)} to get there` : ""}`} onClick={() => onPick(u)}>
          <span class="places-t">{u.where}</span>{!!u.way?.there && <span class="places-way">{shortLength(u.way.there * MINUTE)}</span>}
        </Button>
      ))}
    </fieldset>
  );
}

/** A length that was kept and is none of the choices is one of them all the same. */
const options = (now: number) => [...new Set<number>([...CHOICES, now])].sort((a, b) => a - b).map((m) => ({ value: String(m), label: lengthSaid(m) }));

/** The way there and the way back. The way back follows the way there until it is given a length of its own. */
export function TravelFields({ way, at, shared, hour12, onChange }: { way: Way; at: Span | null; /** Others see the event, and not this. */ shared: boolean; hour12: boolean; onChange: (way: Way) => void }) {
  const said = at ? waySaid(at, way, hour12) : "";
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset brings a border and a legend that the form has no room for
    <div class="travel" role="group" aria-label="Your travel time">
      <div class="travel-row">
        <Select label="Time to get there" value={String(way.there)} options={options(way.there)} onChange={(v) => { const there = Number(v); onChange({ there, back: way.back === way.there ? there : way.back }); }} />
        <Select label="Time to get back" value={String(way.back)} options={options(way.back)} onChange={(v) => onChange({ ...way, back: Number(v) })} />
      </div>
      <p class="when-said" role="status">{said && `${said}. `}{shared ? "Only you see your travel time." : ""}</p>
    </div>
  );
}

/** Shorter than this, a stretch in the grid has no room for words. */
const WORDS_FROM = 14;
/** The way to an event and back, in the grid: lighter than the event, over and under it. Its words are in the event's own label. */
export function TravelStretch({ span, way, lead, tail, scale, hour12, onOpen }: { span: Span; way: Way; /** How tall each is drawn, in pixels. */ lead: number; tail: number; scale: number; hour12: boolean; onOpen: () => void }) {
  const part = (kind: "there" | "back", height: number, words: string | null, short: string) => height > 0 && (
    // biome-ignore lint/a11y/noStaticElementInteractions: a press is only a shortcut for the event beside it, which has the keyboard and the words.
    <div class={`ev-way ${kind}`} aria-hidden="true" title={words ?? undefined} style={{ height }} onPointerDown={(e) => e.stopPropagation()} onClick={onOpen}>
      {height >= WORDS_FROM * scale && <><span class="t">{words}</span><span class="t short">{short}</span></>}
    </div>
  );
  return <>{part("there", lead, leaveSaid(span, way, hour12), clock(leaveAt(span, way), hour12))}{part("back", tail, backSaid(span, way, hour12), clock(span.end + way.back * MINUTE, hour12))}</>;
}
