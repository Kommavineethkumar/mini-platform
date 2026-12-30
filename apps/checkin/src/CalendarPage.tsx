// "Calendar": the check-ins by person and day, beside the list. A team's project is a grid of people by day for a week or two, and a
// person's own workspace is a month. Pressing a square opens that day beside it, and pressing a name that person's history. It reads
// nothing of its own but the people and who was away: the check-ins are the ones the page already has. See calendar.ts for the days.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, Dialog, Empty, ErrorNote, Field, Icon, IconButton, Segmented, useSettle, SETTLE_SM } from "@mini/kit";
import { agreedDays, blockersIn, byPerson, cellsOf, dateOf, dayFrom, dayIn, isFiltering, isRealDay, NO_FILTER, pageLine, pageOf, pageTitle, rowsOf, shownDays, stepDay, weekday, type Cell, type Filter, type Look, type Row, } from "./calendar";
import { MonthGrid, TeamGrid, type Picked } from "./CalendarGrid";
import { CalendarSave } from "./CalendarSave";
import { DayView, HistoryView, SideHead, StepButtons, type Steps } from "./CalendarSide";
import { DecideButton } from "./DecideButton";
import { zoneName, type DaysEntry, type Plan } from "./checkinDays";
import { healthLabel, type Context, type Health, type Update } from "./core";
import { plusDays } from "./days";
import type { RoomEntry } from "./openBlockers";
import { FEED_FIRST, FEED_MOST, OWN_LISTED, type Client } from "./service";
import { useCalendarAway } from "./useCalendarAway";
import { myZone } from "./useCheckinDays";
import { useOlderCheckins, type Older } from "./useOlderCheckins";
import { usePeople } from "./usePeople";
import { zoneOffsetMinutes } from "./zone";
import "./calendar.css";

const HEALTHS: Health[] = ["off_track", "at_risk", "on_track"];
const SPANS = [{ value: "week", label: "1 week" }, { value: "fortnight", label: "2 weeks" }] as const;
/** How far ahead a team can look: who will be away is known for about this long. */
const AHEAD = 21, HOUR = 3_600_000, ALONE = "only-me";
/** Where the person was, kept while another view shows. */
export interface Place { span?: "week" | "fortnight"; day?: string; picked?: Picked | null; filter?: Filter; older?: Older }

const BESIDE = "(min-width: 900px)";
/** Whether there is room for the day beside the calendar. */
function useBeside(): boolean {
  const [wide, setWide] = useState(() => matchMedia(BESIDE).matches);
  useEffect(() => { const m = matchMedia(BESIDE), on = () => setWide(m.matches); on(); m.addEventListener("change", on); return () => m.removeEventListener("change", on); }, []);
  return wide;
}
/** Now, looked at again when the day is over and at least every hour. */
function useNow(zone: string): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setTimeout(() => setNow(Date.now()), Math.min(HOUR, Math.max(0, dayFrom(plusDays(dayIn(now, zone), 1), zone) - Date.now())) + 250); return () => clearTimeout(t); }, [now, zone]);
  return now;
}

interface Props {
  ctx: Context; client: Client; feed: Update[] | null; shared: boolean; me: string; canWrite: boolean; offline: boolean;
  plan: (Plan & { at: number }) | null; dayEntries: readonly DaysEntry[]; wayEntries: readonly RoomEntry[];
  /** How many were read when there may be more, else 0; and whether the earlier ones were asked for. */
  readTo: number; asked: boolean; onEarlier(): void;
  error: string | null; retrying: boolean; onRetry(): void;
  place: { current: Place };
  /** A check-in to go to, and whether it was there. */ sought: { id: string; at: number } | null; onSought(there: boolean): void; onNotice(text: string): void;
  /** `past`: it is older than the ones in the list, so what is under it can only be read. */ talk(u: Update, past: boolean): ComponentChildren; onList(id: string): void; onWrite: (() => void) | null;
}

export function CalendarPage(p: Props) {
  const { feed, error } = p;
  if (!feed) return error ? <div class="actions"><ErrorNote error={error} /><Button disabled={p.retrying} onClick={p.onRetry}>{p.retrying ? "Reading the check-ins…" : "Try again"}</Button></div>
    : <div class="cal"><p class="muted" role="status">Loading check-ins…</p><div class="cal-wait" aria-hidden="true">{Array.from({ length: 21 }, (_, i) => <span key={i} />)}</div></div>;
  if (!feed.length && !error) return <Empty icon="cal" title="No check-ins yet" sub={p.shared ? "Each day of your team shows here once somebody has checked in." : "Each day you check in shows here."} action={p.onWrite ? <Button kind="primary" onClick={p.onWrite}>Write a check-in</Button> : undefined} />;
  return <Calendar {...p} feed={feed} />;
}

function Calendar({ ctx, client, feed: newest, shared, me, canWrite, offline, plan, dayEntries, wayEntries, readTo, asked, onEarlier, error, retrying, onRetry, place, sought, onSought, onNotice, talk, onList, onWrite }: Props & { feed: Update[] }) {
  const here = myZone(), zone = shared && plan ? plan.zone : here, now = useNow(zone), today = dayIn(now, zone), beside = useBeside();
  const [span, setSpan] = useState(place.current.span ?? "fortnight"), [day, setDay] = useState(place.current.day ?? today);
  const [picked, setPicked] = useState<Picked | null>(place.current.picked ?? null), [filter, setFilter] = useState(place.current.filter ?? NO_FILTER), [saving, setSaving] = useState(false);
  useEffect(() => { place.current = { ...place.current, span, day, picked, filter }; }, [span, day, picked, filter]);
  const page = useMemo(() => pageOf(shared ? span : "month", day), [shared, span, day]), key = `${page.span}:${page.from}`;

  const older = useOlderCheckins({ client, ctx, feed: newest, cut: !shared || readTo >= FEED_MOST, kept: place }), feed = older.all;
  const posts = useMemo(() => byPerson(feed, !shared), [feed, shared]), oldest = useMemo(() => Math.min(...feed.map(u => u.createdAt)), [feed]);
  // One's own from before the newest ones are on this device too, so whether there are any is known at once.
  useEffect(() => { if (!shared) older.read(); }, [shared]);
  // A project sends its newest check-ins first. Of a person's own, versions before 0.42 let those before the newest go: with a full list nobody can tell.
  const more = shared ? readTo > 0 && !(readTo >= FEED_MOST && older.end) : older.more || newest.length >= OWN_LISTED, since = more ? oldest : -Infinity;
  const people = usePeople(ctx, client, feed, shared), out = useCalendarAway({ on: shared, ctx, client, feed, people, me, from: page.days[0] ?? page.from, to: page.days.at(-1) ?? page.to });
  const base: Look = { zone, now, today, since, plan: shared ? plan : null, entries: dayEntries, out, filter: NO_FILTER }, planKey = JSON.stringify(base.plan);
  const days = useMemo(() => shared ? shownDays(page.days, posts, base) : page.days, [shared, page, posts, zone, today, planKey]);
  const agreed = useMemo(() => agreedDays(page.days, base), [page, planKey, zone]);
  const rows = useMemo(() => {
    const list: Row[] = shared ? rowsOf({ posts, people, me, from: dayFrom(page.days[0] ?? page.from, zone), to: dayFrom(plusDays(page.days.at(-1) ?? page.to, 1), zone), canWrite }) : [{ id: ALONE, name: "You", me: true }];
    return list.map(r => ({ ...r, cells: cellsOf(r.id, posts.get(r.id) ?? [], days, { ...base, filter }, agreed) }));
  }, [shared, posts, people, me, page, days, zone, now, today, since, planKey, dayEntries, out, filter, canWrite, agreed]);
  const filtering = isFiltering(filter), seen = filtering && shared ? rows.filter(r => r.cells.some(c => c.posts.length)) : rows;
  const within = useMemo(() => { const has = new Set(days); return [...posts.values()].flat().filter(u => has.has(dayIn(u.createdAt, zone))); }, [posts, days, zone]);
  const kinds = HEALTHS.map(health => ({ health, count: within.filter(u => u.health === health).length })).filter(k => k.count || filter.health === k.health), blocked = within.filter(u => blockersIn(u) > 0).length;

  // Going back past what is loaded asks for the earlier ones by itself.
  const reading = older.reading || (shared && asked && readTo === FEED_FIRST && !error), behind = more && dayFrom(page.from, zone) < oldest;
  // The page that saves some days may ask for days before the ones that show.
  const [back, setBack] = useState<string | null>(null), wanted = behind || (more && !!back && dayFrom(back, zone) < oldest);
  // A history is told from all of them, so opening one does the same.
  const told = !!picked && !picked.day;
  useEffect(() => { if (shared && more && (wanted || told) && !asked && readTo < FEED_MOST) onEarlier(); }, [shared, more, wanted, told, asked, readTo]);
  // And before those a page at a time, until the days that show are there.
  useEffect(() => { if (wanted && older.more && !older.problem) older.read(); }, [wanted, older.more, older.problem, older.reading]);
  const canBack = page.from > dayIn(oldest, zone) || older.more || (shared && readTo === FEED_FIRST), canOn = page.to < (shared ? plusDays(today, AHEAD) : today);
  const turn = (by: 1 | -1): boolean => { if (by < 0 ? !canBack : !canOn) return false; setDay(stepDay(page, by)); return true; };

  // ---------------------------------------------------------------- the day or the history that is open
  const box = useRef<HTMLDivElement>(null), side = useRef<HTMLElement>(null), into = useRef(false), [heard, setHeard] = useState("");
  // Somebody comes from a discussion or a decision: to the day first, and to the check-in once that is read.
  useEffect(() => { if (sought) { setFilter(NO_FILTER); setPicked(null); setDay(dayIn(sought.at, zone)); } }, [sought, zone]);
  useEffect(() => {
    if (!sought) return;
    const found = feed.find(u => u.id === sought.id), who = found && [...posts].find(([, list]) => list.includes(found))?.[0];
    if (found && who) { setPicked({ who, day: dayIn(found.createdAt, zone) }); onSought(true); }
    else if (!(more && sought.at <= oldest) || ((!shared || readTo >= FEED_MOST) && !older.more && !older.reading)) onSought(false);
  }, [sought, feed, posts, zone, more, oldest, readTo, older.more, older.reading]);
  const inList = useMemo(() => new Set(newest.map(u => u.id)), [newest]);
  const row = picked ? rows.find(r => r.id === picked.who) ?? null : null;
  const cell: Cell | null = row && picked?.day ? row.cells.find(c => c.day === picked.day) ?? cellsOf(row.id, posts.get(row.id) ?? [], [picked.day], { ...base, filter })[0] ?? null : null;
  const show = (next: Picked, keys = false) => { into.current = keys && beside; setPicked(next); };
  /** Goes to a day that another page may hold. */
  const go = (to: string) => { if (row) { setPicked({ who: row.id, day: to }); if (!page.days.includes(to)) setDay(to); } };
  const close = () => {
    const at = picked;
    setPicked(null);
    if (at) box.current?.querySelector<HTMLElement>("[aria-pressed=true]")?.focus();
  };
  const heading = row ? `${shared ? `${row.name}, ` : ""}${picked?.day ? dateOf(picked.day, today) : "history"}` : "";
  useLayoutEffect(() => {
    if (!into.current || !row) return;
    into.current = false;
    side.current?.querySelector<HTMLElement>(".cal-side-title")?.focus();
  }, [picked]);
  // The day beside the calendar changes away from the keyboard, so it is said.
  useEffect(() => { setHeard(row && beside ? `${heading} is open beside the calendar` : ""); }, [heading, beside]);

  const at = row ? seen.findIndex(r => r.id === row.id) : -1, order = days.length ? days : page.days;
  const steps: Steps = {
    day: by => {
      if (!picked?.day) return null;
      const i = order.indexOf(picked.day), to = i < 0 ? undefined : order[i + by];
      if (to) return () => go(to);
      // Off the end of the page: on to the next one, past a weekend that is left out.
      if (by < 0 ? !canBack : !canOn) return null;
      let next = plusDays(picked.day, by);
      while (shared && (weekday(next) + 6) % 7 > 4 && !days.some(d => weekday(d) === weekday(next))) next = plusDays(next, by);
      return () => go(next);
    },
    ...(shared ? { person: (by: 1 | -1) => { const to = at < 0 ? undefined : seen[at + by]; return to && picked ? () => setPicked({ who: to.id, day: picked.day }) : null; } } : {}),
  };
  const body = row && (cell ? <DayView key={`${row.id}:${cell.day}`} row={row} cell={cell} today={today} shared={shared} plan={agreed.size > 0} talk={u => <>{talk(u, !inList.has(u.id))}{shared && canWrite && <DecideButton u={u} title={`${u.author?.name.trim() || "A"}${u.author?.name.trim() ? "’s" : ""} check-in, ${dateOf(dayIn(u.createdAt, zone), today)}`} onNotice={onNotice} />}</>} onList={id => inList.has(id) ? () => onList(id) : null} onWrite={onWrite} onOpen={go} />
    : <HistoryView key={row.id} row={row} posts={posts.get(row.id) ?? []} zone={zone} today={today} entries={wayEntries} all={!more} shared={shared} onOpen={go} earlier={older.more && (!shared || readTo >= FEED_MOST) ? { reading: older.reading, read: older.read } : null} />);
  const tools = row && <div class="cal-side-tools">{cell && <StepButtons steps={steps} />}{cell ? <Button size="sm" kind="ghost" onClick={() => setPicked({ who: row.id, day: null })}>{shared && !row.me ? "Their history" : "Your history"}</Button> : null}</div>;

  const settles = useRef<HTMLDivElement>(null);
  useSettle(settles, key, SETTLE_SM);
  const title = pageTitle(page), line = pageLine(seen, !shared), grid = { title: `${shared ? "Check-ins by person and day" : "Your check-ins"}, ${title}`, page: key, today, picked, onPage: turn, onPick: show, onMove: (n: Picked) => { if (picked && beside) setPicked(n); } };
  const away = zone !== here && zoneOffsetMinutes(zone, now) !== zoneOffsetMinutes(here, now), hidden = page.days.length - days.length, flags = seen.some(r => r.cells.some(c => c.blockers > 0));
  const none = filtering && !seen.some(r => r.cells.some(c => c.posts.length));
  return <div class="cal" ref={box} data-beside={beside && row ? "" : undefined}>
    <div class="cal-bar">
      <span class="cal-turn"><IconButton icon="left" label={shared ? "Earlier days" : "Previous month"} disabled={!canBack} onClick={() => turn(-1)} /><IconButton icon="right" label={shared ? "Later days" : "Next month"} disabled={!canOn} onClick={() => turn(1)} /></span>
      <h2 class="cal-title" aria-live="polite">{title}</h2>
      {!page.days.includes(today) || day.slice(0, 7) > today.slice(0, 7) ? <Button size="sm" onClick={() => setDay(today)}>Today</Button> : null}
      <span class="cal-end">
        {shared ? <Segmented kind="choice" label="Days shown" value={span as string} onChange={v => setSpan(v as typeof span)} items={[...SPANS]} /> : <Button size="sm" pressed={!!row && !picked?.day} onClick={() => row && !picked?.day ? close() : show({ who: ALONE, day: null })}>Your history</Button>}
        <span class="cal-date"><Field ariaLabel="Go to a date" type="date" value={day} onInput={v => { if (isRealDay(v)) setDay(v > plusDays(today, AHEAD) ? today : v); }} /></span>
        <Button size="sm" icon="download" haspopup="dialog" onClick={() => setSaving(true)}>Copy or save</Button>
      </span>
    </div>
    <div class="cal-find">
      <div class="feed-search"><Field ariaLabel={shared ? "Find a person or words" : "Find words"} placeholder={shared ? "Find a person or words" : "Find words"} icon="search" value={filter.words} onInput={words => setFilter(f => ({ ...f, words }))} /></div>
      {(kinds.length > 1 || blocked > 0 || filtering) && <ChipGroup label="Show only">
        {kinds.length > 1 || filter.health ? kinds.map(k => <Chip key={k.health} pressed={filter.health === k.health} count={k.count} onClick={() => setFilter(f => ({ ...f, health: f.health === k.health ? null : k.health }))}>{healthLabel(k.health)}</Chip>) : null}
        {(blocked > 0 || filter.blocked) && <Chip pressed={filter.blocked} count={blocked} onClick={() => setFilter(f => ({ ...f, blocked: !f.blocked }))}>Something in the way</Chip>}
        {filtering && <Button size="sm" kind="ghost" onClick={() => setFilter(NO_FILTER)}>Show everything</Button>}
      </ChipGroup>}
    </div>
    {error && <div class="actions"><ErrorNote error={`Showing what was read before. ${error}`} /><Button size="sm" disabled={retrying} onClick={onRetry}>{retrying ? "Reading the check-ins…" : "Try again"}</Button></div>}
    {older.problem && !error && <div class="actions"><ErrorNote error={`The earlier check-ins could not be read. ${older.problem}`} /><Button size="sm" disabled={older.reading} onClick={older.read}>Try again</Button></div>}
    {offline && !error && <p class="muted" role="status">You are offline. This is what Mini had read before.</p>}
    <p class="cal-line" role="status">{reading && behind ? "Reading earlier check-ins…" : none ? "" : line || (behind ? "" : "No check-ins on these days.")}</p>
    <div class="cal-main">
      <div class="cal-left" ref={settles}>
        {none ? <Empty icon="search" title="No check-ins match on these days" sub="Look at other days, or show everything again." action={<Button onClick={() => setFilter(NO_FILTER)}>Show everything</Button>} />
          : shared ? <TeamGrid {...grid} rows={seen} days={days} agreed={agreed.size ? new Set(agreed.keys()) : null} peek={span === "week" && beside} /> : <MonthGrid {...grid} cells={seen[0]?.cells ?? []} month={page.from.slice(0, 7)} peek={beside} />}
        <div class="cal-notes muted lab-small">
          {flags && !none && <p><Icon name="flag" size={11} /> <span>Something was in the way, and how many things.</span></p>}
          {hidden > 0 && <p>{hidden > 1 && !days.some(d => weekday(d) === 6 || weekday(d) === 0) ? "Saturday and Sunday are left out, as nobody checked in on them." : `${days.some(d => weekday(d) === 6) ? "Sunday" : "Saturday"} is left out, as nobody checked in on it.`}</p>}
          {away && <p>{`Days go by the clock in ${zoneName(zone)}, where the check-in days were agreed. Times are yours.`}</p>}
          {behind && !reading && !older.more && (!shared || readTo >= FEED_MOST) && <p>{`${shared ? `Only the newest ${feed.length} check-ins are here. The first is` : "The first check-in kept here is"} from ${dateOf(dayIn(oldest, zone), today)}.`}</p>}
        </div>
      </div>
      {row && beside && <section class="cal-side" ref={side} aria-labelledby="cal-side-title" onKeyDown={e => { if (e.key !== "Escape" || e.isComposing || e.defaultPrevented) return; e.preventDefault(); close(); }}>
        <div class="cal-side-head"><SideHead id="cal-side-title" row={row} day={picked?.day ?? null} today={today} shared={shared} /><IconButton icon="x" label="Close" onClick={close} /></div>
        {tools}{body}
      </section>}
    </div>
    <span class="sr-only" role="status">{heard}</span>
    {row && !beside && <Dialog title={<SideHead row={row} day={picked?.day ?? null} today={today} shared={shared} />} label={heading} width={520} onClose={close}><div class="cal-side-in">{tools}{body}</div></Dialog>}
    {saving && <CalendarSave first={{ from: page.from, to: page.to }} posts={posts} nameOf={id => rows.find(r => r.id === id)?.name ?? (posts.get(id)?.at(-1)?.author?.name || "Someone")} zone={zone} filter={filter} alone={!shared} since={since} today={today} reading={reading && wanted} onBack={setBack} onClose={() => { setSaving(false); setBack(null); }} />}
  </div>;
}
