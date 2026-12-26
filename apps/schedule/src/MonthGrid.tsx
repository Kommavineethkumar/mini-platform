// The month: one cell per day with the first few things on it. A press on a day's number opens that day, one on an event
// opens the event, and one on the open room of a day starts a new event there (from the keyboard: open the day, then New event). Nothing is dragged here: the week and the day are where times are changed.
// From the keyboard the month is one Tab stop: the arrows go from day to day, and Tab goes on to what that day holds.
import type { ComponentChildren, Ref } from "preact";
import { useRef, useState } from "preact/hooks";
import { Icon, gridStep, useListMotion, useSettle } from "@mini/kit";
import { BY_KEY } from "@mini/kit/src/rowStops";
import { iconFor, kindSaid } from "./about";
import { addDays, clock, dayKey, rangeLabel, repeatSaid, startOfDay, startOfMonth, statusOf, type Occurrence } from "./model";
import { folded } from "./appDates";
import { isoWeek } from "./lengths";
import { overlayApp, overlayIcon, overlaysOnDay, type OverlayItem } from "./overlays";
import { REPLACED, countedKeys, placeSig } from "./gridMotion";
import type { TimeMark } from "./whichTime";
import { AwayMonthRow, ClashMark, type OpenAway } from "./AwayEvents";
import { awayOnDay, type AwayItem } from "./otherPlaces";
import { CANT, askSaid, askWords, type Turnout } from "./replies";
import { YOU_LEAD } from "./turns";
import { isWholeDays, wholeSaid } from "./wholeDays";
import { labelSaid, paint, type Label } from "./labels";

/** How many things a day shows before "N more". */
export const MONTH_ROWS = 3;

export interface MonthGridProps {
  /** Whole weeks of midnights, from `monthWeeks`. */
  weeks: number[][];
  /** Says which week of the year each row is. */
  weekNumbers?: boolean;
  /** Any moment in the month shown: days outside it are drawn quieter. */
  month: number;
  entries: Occurrence[];
  overlays: OverlayItem[];
  /** Times someone asks about, which are no events yet (whichTime.ts). */
  marks?: readonly TimeMark[];
  onOpenMark?(question: string): void;
  /** The person's own events in their other workspaces (Labs, otherPlaces.ts), and what clashes, in words. */
  away?: readonly AwayItem[];
  onOpenAway?: OpenAway;
  clash?: ReadonlyMap<string, string>;
  now: number;
  /** Who is coming to an event of a shared schedule. */
  turnout?: ((o: Occurrence) => Turnout | undefined) | undefined;
  /** What an event with reminders of its own says (ownRemind.ts); null for any other. */
  remindSaid?: ((o: Occurrence) => string | null) | undefined;
  /** This person leads it (turns.ts). */
  leads?: ((o: Occurrence) => boolean) | undefined;
  /** The person's own label for it (labels.ts). */
  labelOf?: ((o: Occurrence) => Label | undefined) | undefined;
  hour12: boolean;
  onOpen(o: Occurrence): void;
  onOpenItem(it: OverlayItem, at: HTMLElement): void;
  onOpenDay(day: number): void;
  /** Starts a new event on a day. Left out where nothing can be added. */
  onCreate?: ((day: number) => void) | undefined;
  /** What is said of the whole day, beside its number: who is away, and times to take. */
  beside?: ((day: number, tabIndex: number) => ComponentChildren) | undefined;
  /** The whole month, for the settle when another view takes its place. */
  rootRef?: Ref<HTMLElement>;
  /** The search in the header: what it leaves is another set of events, not a changed one. */
  search?: string;
}

/** The week of the year that has the row's Thursday, with or without its weekend. */
const weekOf = (week: readonly number[]): number => isoWeek(week.find((d) => new Date(d).getDay() === 4) ?? week[0] ?? 0);
const LONG_DAY: Intl.DateTimeFormatOptions = { weekday: "long", month: "long", day: "numeric" };

export function MonthGrid({ remindSaid, weeks, weekNumbers, month, entries, overlays, marks = [], onOpenMark, away = [], onOpenAway, clash, now, hour12, turnout, leads, labelOf, onOpen, onOpenItem, onOpenDay, onCreate, beside, rootRef, search = "" }: MonthGridProps) {
  const today = startOfDay(now);
  const shownMonth = startOfMonth(month);
  const days = weeks.flat();
  const [stop, setStop] = useState<number | null>(null);
  // The day last focused, else today, else the first of the month.
  const tabDay = [stop, today].find((d) => d !== null && days.includes(d)) ?? days.find((d) => startOfMonth(d) === shownMonth);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.altKey || e.shiftKey) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key !== "Home" && e.key !== "End") return;
    const box = e.currentTarget as HTMLElement;
    const cells = [...box.querySelectorAll<HTMLElement>("[data-day]")];
    const to = gridStep(e.key, cells.findIndex((c) => c.contains(e.target as Node)), cells.length, { columns: weeks[0]?.length ?? 7, ctrl, rtl: getComputedStyle(box).direction === "rtl" });
    if (to === null) return;
    e.preventDefault();
    cells[to]?.querySelector<HTMLElement>(".month-open")?.focus(BY_KEY);
  };
  const onClick = (e: MouseEvent) => {
    const at = e.target as HTMLElement;
    // A press that ends a text selection is not one on the day.
    if (!onCreate || at.closest("button, input") || getSelection()?.isCollapsed === false) return;
    const cell = at.closest<HTMLElement>("[data-day]");
    const day = days.find((d) => dayKey(d) === cell?.dataset.day);
    if (day !== undefined) onCreate(day);
  };
  // An event that is added, moved or deleted goes to its day, and the ones under it close up; another month settles in place.
  const body = useRef<HTMLDivElement>(null);
  useListMotion(body, [...[...entries, ...marks, ...overlays].map((x) => x.id), ...away.map((a) => a.key)], { view: `${shownMonth}/${search}`, layout: placeSig(entries) });
  // After the list's own settle, so it takes its place: the frame of the month stays, so it dims and never goes blank.
  useSettle(body, shownMonth, REPLACED);
  const flipKey = countedKeys();
  return (
    <section class={`month${onCreate ? " adds" : ""}`} aria-label="Month" ref={rootRef} style={{ "--month-days": weeks[0]?.length ?? 7 }} onKeyDown={onKeyDown} onClick={onClick}>
      <div class="month-head" aria-hidden="true">
        {(weeks[0] ?? []).map((d) => <span key={d}>{new Date(d).toLocaleDateString(undefined, { weekday: "short" })}</span>)}
      </div>
      <div class="month-weeks" ref={body} style={{ gridTemplateRows: `repeat(${weeks.length}, minmax(96px, 1fr))` }}>
        {weeks.map((week) => (
          <div key={week[0]} class="month-week">
            {week.map((day) => {
              const next = addDays(day, 1);
              const events = entries.filter((o) => o.value.start < next && o.value.end > day)
                .sort((a, b) => Number(isWholeDays(b.value)) - Number(isWholeDays(a.value)) || a.value.start - b.value.start || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
              const on = overlaysOnDay(overlays, day);
              const others = [...folded(on.allDay), ...on.timed];
              const asked = marks.filter((m) => m.start < next && m.end > day).sort((a, b) => a.start - b.start);
              const elsewhere = awayOnDay(away, day);
              const total = events.length + elsewhere.length + asked.length + others.length;
              const eventCount = events.length === 1 ? "1 event" : `${events.length} events`;
              const otherCount = others.length === 1 ? "1 item from another app" : `${others.length} items from other apps`;
              const counts = [events.length ? eventCount : "", elsewhere.length ? `${elsewhere.length} in your other workspaces` : "", asked.length ? `${asked.length} possible ${asked.length === 1 ? "time" : "times"}` : "", others.length ? otherCount : ""].filter(Boolean).join(" and ");
              const rows = [...[...events.map((o) => ({ at: o.value.start, o })), ...elsewhere.map((a) => ({ at: a.start, a }))].sort((x, y) => x.at - y.at), ...asked.map((m) => ({ m })), ...others.map((it) => ({ it }))].slice(0, MONTH_ROWS);
              const said = new Date(day).toLocaleDateString(undefined, LONG_DAY);
              const tabIndex = day === tabDay ? 0 : -1;
              return (
                <div key={day} data-day={dayKey(day)} onFocusIn={() => setStop(day)} class={`month-day${startOfMonth(day) === shownMonth ? "" : " out"}${day === today ? " today" : ""}`}>
                  <div class="month-top">
                    <button type="button" class="month-open" aria-current={day === today ? "date" : undefined} tabIndex={tabIndex} aria-label={`Open ${said}${day === today ? ", today" : ""}, ${counts || "nothing planned"}`} title={`Open ${said}`} onClick={() => onOpenDay(day)}>
                      <span class="dom">{new Date(day).getDate()}</span>
                    </button>
                    {weekNumbers && day === week[0] && <span class="wk" title={`Week ${weekOf(week)}`}><span aria-hidden="true">{weekOf(week)}</span><span class="sr-only">Week {weekOf(week)}</span></span>}
                  {beside?.(day, tabIndex)}
                  </div>
                  {/* A real list in every engine (WebKit drops the role with the bullets), named by its day: Tab goes from one day's events to the next. */}
                  {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
                  {rows.length > 0 && <ul role="list" aria-label={said}>
                    {rows.map((row) => {
                      if ("a" in row) return <li key={row.a.key} data-flip-key={flipKey(row.a.key)}><AwayMonthRow item={row.a} day={day} now={now} hour12={hour12} clash={clash?.get(row.a.key)} tabIndex={tabIndex} onOpen={onOpenAway} /></li>;
                      if ("m" in row) {
                        const m = row.m;
                        return (
                          <li key={m.id} data-flip-key={flipKey(m.id)}>
                            <button type="button" class="month-ev ov possible" data-event={m.question} tabIndex={tabIndex} title={`${rangeLabel(m.start, m.end, hour12)} · ${m.title} · ${m.said}`} onClick={() => onOpenMark?.(m.question)}>
                              <Icon name="cal" size={12} /><span class="when">{clock(m.start, hour12)}</span><span class="t">{m.title}?</span><span class="sr-only">, {m.spoken}</span>
                            </button>
                          </li>
                        );
                      }
                      if ("it" in row) {
                        const it = row.it;
                        return (
                          <li key={it.id} data-flip-key={flipKey(it.id)}>
                            <button type="button" class={`month-ev ov ${it.source}`} data-event={it.id} tabIndex={tabIndex} title={`${it.title} · Open in ${overlayApp(it)}`} onClick={(e) => onOpenItem(it, e.currentTarget)}>
                              <Icon name={overlayIcon(it)} size={12} /><span class="t">{it.title}</span>
                            </button>
                          </li>
                        );
                      }
                      const o = row.o, v = o.value;
                      const whole = isWholeDays(v), time = v.start >= day && !whole ? clock(v.start, hour12) : "";
                      const who = turnout?.(o);
                      const cant = who?.mine?.answer === "no";
                      const asks = !!who?.asks && v.end > now, clashes = clash?.get(o.id);
                      const leading = v.end > now && !!leads?.(o), label = labelOf?.(o);
                      const bell = v.end > now ? remindSaid?.(o) ?? null : null;
                      return (
                        <li key={o.id} data-flip-key={flipKey(o.id)}>
                          <button type="button" class={`month-ev ${v.kind} ${statusOf(v, now)}${cant ? " cant" : ""}${label ? " labelled" : ""}`} style={paint(label)} data-event={o.eventId} data-occ={o.id} tabIndex={tabIndex} title={`${time || whole ? `${whole ? wholeSaid(v) : time} · ` : ""}${v.title}${label ? ` · ${label.name}` : ""}${leading ? ` · ${YOU_LEAD}` : ""}${cant ? ` · ${CANT}` : ""}${asks && who ? ` · ${askWords(who)}` : ""}${clashes ? ` · ${clashes}` : ""}`} onClick={() => onOpen(o)}>
                            {/* Most events are meetings: only the other kinds spend some of the title's room on their icon. */}
                            {v.kind !== "meeting" && <Icon name={iconFor(v)} size={12} />}<span class="sr-only">{kindSaid(v)}, </span>
                            {time && <span class="when">{time}</span>}<span class="t">{v.title}</span>
                            {o.repeating && <><span class="again" aria-hidden="true"><Icon name="sync" size={12} /></span><span class="sr-only">, {repeatSaid(v)?.toLowerCase()}</span></>}
                            {label && <span class="sr-only">, {labelSaid(label)}</span>}
                            {bell && <><span class="again" aria-hidden="true"><Icon name="bell" size={12} /></span><span class="sr-only">, {bell.toLowerCase()}</span></>}
                            {leading && <span class="sr-only">, you lead this one</span>}
                            {cant && <span class="sr-only">, {CANT.toLowerCase()}</span>}
                            {asks && who && <><Icon name="mail" size={12} /><span class="sr-only">, {askSaid(who)}</span></>}
                            {clashes && <><ClashMark words={clashes} /><span class="sr-only">, {clashes}</span></>}
                          </button>
                        </li>
                      );
                    })}
                  </ul>}
                  {total > rows.length && <button type="button" class="month-more" tabIndex={tabIndex} aria-label={`${total - rows.length} more on ${said}`} title={`See all ${total} ${others.length || asked.length || elsewhere.length ? "items" : "events"} on ${said}`} onClick={() => onOpenDay(day)}>{total - rows.length} more</button>}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}
