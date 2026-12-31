// While a trip is on, what matters this minute stands over its plan: what is on now or comes next, with its code and its address, where
// the person sleeps tonight, and how tomorrow starts.
import { Button, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { addDays, daysBetween, localTime } from "./days";
import { nightOf, type Nights } from "./nights";
import { CopyButton, dots, TypeIcon } from "./parts";
import { forText, whatOf, type Day, type Entry } from "./plan";
import { inText, isMine, lineOf, momentOf, type Ends } from "./today";
import type { TicketDesk } from "./useTickets";
import type { BookingOut } from "./worker";

const LOOK_MS = 20_000;
/** The person's own time of day, to the minute, while this is in sight. */
export function useClock(): string {
  const [now, setNow] = useState(() => localTime(Date.now()));
  useEffect(() => mini.activeInterval(() => setNow(localTime(Date.now())), LOOK_MS, { resume: "always" }), []);
  return now;
}

const nameOf = (e: Entry): string => e.text.replace(/, until [\d:]{5}$/, "");

export function TodayCard({ day, tomorrow, last, nights, bookings, tickets, ends, now, onOpen, onStay, onFail }: { day: Day; tomorrow?: Day; /** The trip ends today. */ last: boolean; nights: readonly Nights[]; bookings: readonly BookingOut[]; tickets: TicketDesk; ends: Ends; now: string; /** Opens a booking, or a plan item to edit. Nothing where it can only be read. */ onOpen: (e: Entry) => (() => void) | undefined; /** Adds a place to stay for these nights. */ onStay?: (n: Nights) => void; onFail: (e: unknown) => void }) {
  const { entries } = day, m = momentOf(entries, now, ends), lead = m.now ?? m.next ?? m.anytime[0], line = lineOf(entries, now);
  const says = m.now ? `Now, until ${m.until}` : m.next ? `Next, ${inText(m.inMinutes ?? 0)}` : lead ? "Any time today" : "Today";
  const night = nightOf(nights, day.day), bed = night?.booking ? bookings.find((b) => b.id === night.booking) : undefined;
  const early = tomorrow?.entries.filter(isMine).find((e) => e.time) ?? tomorrow?.entries.find(isMine);
  const rest = m.anytime.filter((e) => e !== lead), then = m.now ? m.next : undefined;
  const open = lead && onOpen(lead), has = lead?.kind === "booking" ? tickets.of(lead.id).length : 0;
  const row = (label: string, icon: ComponentChildren, words: ComponentChildren, side?: ComponentChildren) => <div><dt>{icon}<span>{label}</span></dt><dd>{words}</dd>{side}</div>;
  const leaving = !!bed?.to && bed.to === addDays(day.day, 1);
  const out = !night || !bed ? "" : leaving ? `Check out tomorrow${bed.toTime ? ` by ${bed.toTime}` : ""}` : night.nights > 1 ? `Night ${daysBetween(night.from, day.day) + 1} of ${night.nights}` : "";
  return (
    <section class="tr-today mini-home-card" aria-label="Today">
      <div class="tr-today-lead">
        <span class="tr-today-tile" data-on={m.now ? "" : undefined}>{lead?.kind === "booking" ? <TypeIcon type={lead.type} size={20} /> : <Icon name={lead ? "clock" : "sun"} size={20} />}</span>
        <div class="tr-grow">
          <p class="tr-today-says num">{says}</p>
          <h2 class="tr-today-name">{lead ? nameOf(lead) : !m.over ? "Nothing planned today" : last ? "Nothing more on this trip" : "Nothing more today"}</h2>
          {lead && <p class="muted num">{dots(lead.time, whatOf(lead), forText(lead))}</p>}
          {lead?.note && <p class="tr-note">{lead.note}</p>}
        </div>
        {open && <Button size="sm" label={lead.kind === "booking" ? `Open the booking ${lead.text}` : `Edit ${lead.text}`} onClick={open}>{lead.kind === "booking" ? "Open" : "Edit"}</Button>}
      </div>
      {lead?.code && <div class="tr-copy"><span class="tr-code tr-pick">{lead.code}</span><CopyButton text={lead.code} what={`the code of ${lead.text}`} onFail={onFail} /></div>}
      {lead && has > 0 && <div class="tr-ticket-do"><Button size="sm" icon="image" haspopup="dialog" label={`Show ${has === 1 ? "the ticket" : `${has} tickets`} of ${nameOf(lead)}`} onClick={() => tickets.show(lead.id)}>{has === 1 ? "Show ticket" : `Show ${has} tickets`}</Button></div>}
      {lead?.place && <div class="tr-copy"><span class="tr-pick">{lead.place}</span><CopyButton text={lead.place} what={`the address of ${lead.text}`} onFail={onFail} /></div>}
      {line && <div class="tr-line" aria-hidden="true"><span style={{ width: `${line.now}%` }} />{line.marks.map((x) => <i key={x.at} data-past={x.past ? "" : undefined} style={{ insetInlineStart: `${x.at}%` }} />)}<b style={{ insetInlineStart: `${line.now}%` }} /></div>}
      {(then || rest.length > 0 || night || early) && <dl class="tr-today-rest">
        {then && row(`Then, at ${then.time}`, <Icon name="clock" size={14} />, dots(nameOf(then), whatOf(then)))}
        {rest.length > 0 && row("Any time", <Icon name="sun" size={14} />, rest.map(nameOf).join(", "))}
        {night && row("Tonight", <Icon name="moon" size={14} />, night.kind === "none" ? "No place to stay yet" : dots(night.title, night.open && "Not booked yet", out, bed?.place), night.kind === "none" ? onStay && <Button size="sm" haspopup="dialog" onClick={() => onStay(night)}>Add a stay</Button> : bed?.place && <CopyButton text={bed.place} what={`the address of ${bed.title}`} onFail={onFail} />)}
        {early && row("Tomorrow", <Icon name="cal" size={14} />, dots(early.time ? `${early.time} ${nameOf(early)}` : nameOf(early), whatOf(early)))}
      </dl>}
    </section>
  );
}
