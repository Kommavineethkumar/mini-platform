// Beside the calendar: a whole day of one person with its replies, or that person's history. In a narrow pane it is a page over the
// calendar instead. See CalendarPage.tsx.
import type { ComponentChildren } from "preact";
import { useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Avatar, Button, Icon, IconButton, LinkButton, Pill, useTeamWords } from "@mini/kit";
import { dateOf, dayIn, fullDay, type Cell, type Row } from "./calendar";
import { stoodWords, storyOf, type Stood } from "./calendarStory";
import { healthLabel, type Update } from "./core";
import { dayString, plusDays } from "./days";
import { glance } from "./glance";
import { backWords } from "./handover";
import type { RoomEntry } from "./openBlockers";

/** What one check-in says, whole. */
function Words({ body }: { body: string }) {
  const parts = useMemo(() => glance(body), [body]), mark = useTeamWords(mini.words), seen = new Set<string>();
  if (!parts) return <p class="body" dir="auto">{mark(body, seen)}</p>;
  if (!parts.length) return <p class="muted">Nothing listed.</p>;
  return <div class="glance">{parts.map(p => <section key={p.id} class="glance-part" data-part={p.id}><h4 dir="auto">{p.id === "blockers" && <Icon name="warn" size={12} />}{p.title}</h4>
    <ul>{p.lines.map((l, i) => <li key={i} dir="auto" data-level={l.level || undefined}>{mark(l.text, seen)}</li>)}</ul></section>)}</div>;
}

export interface Steps { day(by: 1 | -1): (() => void) | null; person?(by: 1 | -1): (() => void) | null }
/** The four ways on from here: a day back or on, a person up or down. */
export function StepButtons({ steps }: { steps: Steps }) {
  const go = (icon: "left" | "right" | "up" | "down", label: string, to: (() => void) | null) => <IconButton icon={icon} label={label} disabled={!to} onClick={() => to?.()} />;
  return <span class="cal-steps">{go("left", "Previous day", steps.day(-1))}{go("right", "Next day", steps.day(1))}{steps.person && <>{go("up", "Previous person", steps.person(-1))}{go("down", "Next person", steps.person(1))}</>}</span>;
}

/** Why a day without a check-in has none, in one calm sentence. */
function why(cell: Cell, row: Row, today: string, shared: boolean, plan: boolean): string {
  const name = row.me ? "You" : row.name, are = row.me ? "are" : "is", were = row.me ? "were" : "was", have = row.me ? "have" : "has";
  switch (cell.kind) {
    case "away": return cell.day > today ? `${name} will be away${cell.back ? `, and back ${on(cell.back, today)}` : ""}.` : cell.day === today ? `${name} ${are} away${cell.back && cell.back > today ? ` until ${backWords(cell.back, today)}` : " today"}.` : `${name} ${were} away.`;
    case "open": return `${name} ${have} not checked in yet. The day is not over.`;
    case "ahead": return cell.agreed ? "This is a check-in day to come." : "This day is still to come.";
    case "older": return "This day is older than the check-ins that are here.";
    case "none": return "There is no check-in for this day.";
    default: return cell.day === today && row.me ? "You have not checked in today." : shared && plan && !cell.agreed ? "There is no check-in. No check-in was agreed for this day." : "There is no check-in on this day.";
  }
}
const on = (day: string, today: string): string => { const w = backWords(day, today); return w === "today" || w === "tomorrow" ? w : `on ${w}`; };

/** When it was written on the reader's own clock, with the date where that is another day than the calendar's. */
function hour(at: number, day: string, today: string): string {
  const time = new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }), here = dayString(at);
  return here === day ? time : `${time} on ${dateOf(here, today)} where you are`;
}

export function DayView({ row, cell, today, shared, plan, talk, onList, onWrite, onOpen }: {
  row: Row; cell: Cell; today: string; shared: boolean; plan: boolean;
  /** What a shared check-in has under it: its tasks and replies. */
  talk(u: Update): ComponentChildren; /** Leads to it in the list. Null when the list does not go back that far. */ onList(id: string): (() => void) | null;
  /** Goes to the form. Null for whoever cannot write here. */
  onWrite: (() => void) | null; onOpen(day: string): void;
}) {
  const { early } = cell, lead = (id: string) => { const go = onList(id); return go && <LinkButton tone="muted" class="cal-to-list" label="Show this check-in in the list" onClick={go}>Show in the list</LinkButton>; };
  if (cell.left) return <p class="cal-why">There is a check-in on this day that the filter leaves out.</p>;
  if (early) return <div class="cal-why"><p>{`${row.me ? "You" : row.name} checked in early for this day, the day before.`}</p><Button size="sm" onClick={() => onOpen(plusDays(cell.day, -1))}>Show that check-in</Button></div>;
  if (!cell.posts.length) return <div class="cal-why"><p>{why(cell, row, today, shared, plan)}</p>
    {row.me && cell.day === today && cell.kind !== "away" && onWrite && <Button kind="primary" size="sm" onClick={onWrite}>Write today’s check-in</Button>}</div>;
  return <div class="cal-posts">{cell.posts.map(u => <article key={u.id} class="cal-post">
    <div class="cal-post-head"><time class="muted" dateTime={new Date(u.createdAt).toISOString()}>{hour(u.createdAt, cell.day, today)}</time>
      <Pill kind={u.health === "on_track" ? "ok" : u.health === "at_risk" ? "warn" : "danger"} dot>{healthLabel(u.health)}</Pill>
      {lead(u.id)}</div>
    <Words body={u.body} />
    {talk(u)}
  </article>)}</div>;
}

const WEEKS_FIRST = 2, STOOD_FIRST = 5;
export function HistoryView({ row, posts, zone, today, entries, all, shared, onOpen, earlier }: { /** More of them can be asked for. */ earlier: { reading: boolean; read(): void } | null; row: Row; posts: readonly Update[]; zone: string; today: string; entries: readonly RoomEntry[]; /** Everything this person wrote is loaded. */ all: boolean; shared: boolean; onOpen(day: string): void }) {
  const story = useMemo(() => storyOf(row.id, posts, zone, entries), [row.id, posts, zone, entries]);
  const [weeks, setWeeks] = useState(WEEKS_FIRST), [every, setEvery] = useState(false);
  const mark = useTeamWords(mini.words), seen = new Set<string>(), date = (at: number) => dateOf(dayIn(at, zone), today);
  const day = new Map(posts.map(u => [u.id, dayIn(u.createdAt, zone)])), open = (id: string) => { const d = day.get(id); if (d) onOpen(d); };
  if (!story.count) return <p class="cal-why">{posts.length ? "These check-ins are in a form of their own, so there is nothing to list here. Open a day to read one." : `${row.me ? "You have" : `${row.name} has`} no check-ins here yet.`}</p>;
  const stood = [...story.stood, ...(every ? story.once : [])], first = every ? stood : stood.slice(0, STOOD_FIRST), rest = story.stood.length + story.once.length - first.length;
  const one = (s: Stood) => <li key={s.words}><button type="button" class="standing-row cal-stood" title="Go to the last check-in with it" onClick={() => open(s.update)}>
    <span class="cal-state" data-state={s.cleared ? "cleared" : "there"} aria-hidden="true"><Icon name={s.cleared ? "check" : "flag"} size={12} /></span>
    <span class="lab-text"><span dir="auto">{mark(s.text, seen)}</span><span class="muted lab-small">{stoodWords(s, date)}</span></span></button></li>;
  return <div class="cal-history">
    <p class="muted lab-small">{`From ${story.count} ${story.count === 1 ? "check-in" : "check-ins"} since ${date(story.since)}.${all ? "" : " Older ones are not loaded."}`}</p>
    <section><h4>What was in the way</h4>
      {first.length ? <ul class="lab-list">{first.map(one)}</ul> : !rest && <p class="muted">{shared && !row.me ? "They wrote" : "You wrote"} down no blockers.</p>}
      {!first.length && rest > 0 && <p class="muted">Nothing stayed for more than one check-in.</p>}
      {(rest > 0 || every) && <Button size="sm" kind="ghost" class="lab-fold" expanded={every} onClick={() => setEvery(v => !v)}>{every ? "Show fewer" : `Show ${rest} more`}</Button>}
    </section>
    <section><h4>What {row.me ? "you" : "they"} finished</h4>
      {story.weeks.length ? story.weeks.slice(0, weeks).map(w => <div key={w.monday} class="cal-week"><h5>{`Week of ${dateOf(w.monday, today)}`}</h5>
        <ul class="cal-done">{w.lines.map((l, i) => <li key={i} dir="auto">{mark(l.text, seen)}</li>)}</ul></div>) : <p class="muted">Nothing is listed as completed yet.</p>}
      {story.weeks.length > weeks && <Button size="sm" kind="ghost" class="lab-fold" onClick={() => setWeeks(n => n + 4)}>Show earlier weeks</Button>}
    </section>
    {earlier && <Button size="sm" disabled={earlier.reading} onClick={earlier.read}>{earlier.reading ? "Reading earlier check-ins…" : "Look further back"}</Button>}
  </div>;
}

/** Who and when, over what is shown. */
export function SideHead({ row, day, today, shared, id }: { row: Row; day: string | null; today: string; shared: boolean; id?: string }) {
  const when = day ? fullDay(day, today) : "History";
  if (!shared) return <h3 id={id} tabIndex={-1} class="cal-side-title"><span>{when}</span></h3>;
  return <h3 id={id} tabIndex={-1} class="cal-side-title"><Avatar name={row.name} size={28} /><span><span dir="auto">{row.name}</span><span class="muted cal-side-day">{when}</span></span></h3>;
}
