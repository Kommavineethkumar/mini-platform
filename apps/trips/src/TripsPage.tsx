// The trips: the one that is on, or the next one, large; the others under it; past ones folded away.
import { Button, Disclosure, EmptyPanel, IconButton, KindTile, LinkButton, ListRow, pictureOf, toneOf, useListMotion } from "@mini/kit";
import { luggageGlyph } from "@mini/kit/src/parts/homeGlyphs";
import type { RefObject } from "preact";
import { isAhead, isTheirs, plural, type TripRow } from "./core";
import { whenOf } from "./cards";
import { FirstTrip, type FirstTripValues } from "./FirstTrip";
import { moveRows, type Tab } from "./shared";
import { progressText } from "./packs";
import { whatOf } from "./plan";
import { dots } from "./parts";
import { goingText } from "./Together";
import { useRowStops } from "@mini/kit/src/rowStops";
import type { TripList } from "./worker";

function MainTrip({ row, list, onOpen }: { row: TripRow; list: TripList; onOpen: (id: string, tab?: Tab) => void }) {
  const next = list.next?.id === row.id ? list.next : undefined;
  return (
    <section class="tr-main mini-home-card" aria-label={row.name} data-id={row.id} data-flip-key={`first ${row.id}`}>
      <button type="button" class="tr-main-open" onClick={() => onOpen(row.id)}>
        <span class="tr-main-pic"><KindTile size="lg" {...pictureOf(row.name, { glyph: luggageGlyph, tone: "teal" })} /></span>
        <span class="tr-when">{row.when}</span>
        <span class="tr-name">{row.name}</span>
        <span class="muted">{dots(row.dates, row.places, row.shared && `Shared with ${row.shared.with}`)}</span>
      </button>
      {next && next.plan.length > 0 && (
        <dl class="tr-next">{next.plan.slice(0, 3).map((e) => <div key={`${e.id} ${e.day}`}><dt class="num">{whenOf(e, list.today)}</dt><dd>{e.text}{whatOf(e) && <span class="muted"><span aria-hidden="true">{"\u00a0· "}</span><span class="sr-only">, </span>{whatOf(e)}</span>}</dd></div>)}</dl>
      )}
      {!!next?.toBook && <button type="button" class="tr-main-pack" onClick={() => onOpen(row.id, "bookings")}><span class="tr-bar"><span class="tr-grow">Still to book</span><span class="muted num">{plural(next.toBook, "thing")}</span></span></button>}
      {!!next?.toDo && <button type="button" class="tr-main-pack" onClick={() => onOpen(row.id, "plan")}><span class="tr-bar"><span class="tr-grow">To do before you go</span><span class="muted num">{plural(next.toDo, "thing")}</span></span></button>}
      {next && next.packing.total > 0 && (
        <button type="button" class="tr-main-pack" onClick={() => onOpen(row.id, "packing")}>
          <span class="tr-bar"><span class="tr-grow">Packing</span><span class="muted num">{progressText(next.packing)}</span></span>
          <span class="tr-track" aria-hidden="true"><span style={{ width: `${(next.packing.packed / next.packing.total) * 100}%` }} /></span>
        </button>
      )}
    </section>
  );
}

export function TripsPage({ list, column, past: open, onPast, first: asked, onFirst, onOpen, onAdd, onImport, onAsk, onMore }: { list: TripList; /** Whether the past trips are unfolded, once the person said so. */ past: boolean | null; onPast: (open: boolean) => void; /** How often Mini asked for the first step. */ first: number; onFirst: (v: FirstTripValues) => Promise<void>; /** What holds this page, and stays. */ column: RefObject<HTMLElement>; onOpen: (id: string, tab?: Tab) => void; onAdd: () => void; onImport: () => void; /** The Agent, with the words to finish. */ onAsk: () => void; onMore: (e: MouseEvent) => void }) {
  const { trips } = list, first = trips[0], main = first && isAhead(first) ? first : undefined;
  const others = trips.filter((t) => t !== main && isAhead(t)), theirs = trips.filter((t) => isTheirs(t) && t.status !== "past"), past = trips.filter((t) => t.status === "past");
  // The first one is drawn large. The trip that takes its place there settles in: its small row does not grow into it.
  useListMotion(column, [...(main ? [`first ${main.id}`] : []), ...[...others, ...theirs, ...past].map((t) => t.id)]);
  useRowStops(column);
  const rows = (some: readonly TripRow[]) => (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
    <ul role="list" class="tr-card mini-home-list" onKeyDown={moveRows}>{some.map((t) => <li key={t.id} data-id={t.id} data-flip-key={t.id}><ListRow size="lg" wrap lead={<KindTile {...pictureOf(t.name, { glyph: luggageGlyph, tone: toneOf(t.name) })} />} data-col="open" title={t.name} onClick={() => onOpen(t.id)} sub={dots(t.status !== "past" && t.when, t.dates, t.places, t.shared && (isTheirs(t) ? !t.shared.unread && goingText(t.shared) : `Shared with ${t.shared.with}`))} /></li>)}</ul>
  );
  const more = (trips.length > 0 || list.deleted.length > 0) && <IconButton icon="more" label="More" haspopup="menu" onClick={onMore} />;
  if (!trips.length) return (
    <EmptyPanel fill level={1} icon="map" title="Where to next?" body="Say where and when. You get the days to plan and a packing list to go with them.">
      <FirstTrip today={list.today} asked={asked} onMake={onFirst} />
      <div class="tr-first-more"><p class="muted">{"Do you have a calendar file from an airline or a planner? "}<LinkButton size="inline" onClick={onImport}>Import it</LinkButton>{". Rather fill in a form? "}<LinkButton size="inline" haspopup="dialog" onClick={onAdd}>Add trip</LinkButton>{". More to arrange than that? "}<LinkButton size="inline" onClick={onAsk}>Ask the Agent to set it up</LinkButton></p>{more}</div>
    </EmptyPanel>
  );
  return <>
    <header class="tr-head"><h1 class="tr-grow mini-home-figure">Trips</h1><Button kind="primary" icon="plus" haspopup="dialog" onClick={() => onAdd()}>Add trip</Button>{more}</header>
    {main ? <MainTrip row={main} list={list} onOpen={onOpen} /> : <EmptyPanel size="compact" icon="map" title="No trip coming up" />}
    {others.length > 0 && <section aria-labelledby="tr-others"><h2 id="tr-others" class="tr-sec mini-home-label">Later</h2>{rows(others)}</section>}
    {theirs.length > 0 && <section aria-labelledby="tr-theirs"><h2 id="tr-theirs" class="tr-sec mini-home-label">{`Also in ${theirs[0]?.shared?.with}`}</h2>{rows(theirs)}</section>}
    {past.length > 0 && <Disclosure title={`Past trips (${past.length})`} open={open ?? (!main && !others.length && !theirs.length)} onToggle={onPast}>{rows(past)}</Disclosure>}
  </>;
}
