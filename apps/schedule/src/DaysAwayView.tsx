// "Days away" (Labs, daysAway.ts) as a person meets it: the tick in the window of a whole-day event, one quiet line above the week right
// after such an event was added, and the list both of them open. Drawing only: useDaysAway.ts reads and writes.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Disclosure, ErrorNote, Icon, IconButton, Spinner } from "@mini/kit";
import { NOTHING_FALLS, awaySaid, countOf, countsSaid, lineSaid, meetingsWord, timeSaid, timesOf, withSaid, type AwayMeeting } from "./daysAway";
import { dayLabel } from "./freeTime";
import type { Occurrence, Person } from "./model";
import { dueSaid } from "./taskBlocks";
import { short, type AwayView, type DaysAway } from "./useDaysAway";

/** Rows of one group before the rest are asked for. */
const ROWS = 6;

export interface AwayWords {
  me: Person;
  now: number;
  hour12: boolean;
  /** "Everyone in Studio": who sees an answer, and a date on the Board. Null where the person is alone. */
  everyone: string | null;
}
export interface AwayListProps extends AwayWords {
  away: DaysAway;
  view: AwayView;
  /** This person's role lets them answer here. */
  canAnswer: boolean;
  onOpenEvent: (o: Occurrence) => void;
  onOpenTask: (task: string) => void;
  /** Opens the form that tells the team these days. Null where they know, or there is nobody to tell. */
  onTell?: (() => void) | null;
  /** The window this list is in holds changes that opening another event would lose. */
  unsaved?: boolean;
}

function Group({ name, hint, act, children }: { name: string; hint?: string | null | undefined; act?: ComponentChildren; children: ComponentChildren[] }) {
  const id = useId(), [all, setAll] = useState(false), list = useRef<HTMLUListElement>(null), reveal = useRef(false);
  // The button that showed the rest is gone: focus goes to the first row it showed.
  useLayoutEffect(() => { if (reveal.current) { reveal.current = false; list.current?.children[ROWS]?.querySelector("button")?.focus(); } }, [all]);
  const shown = all || children.length <= ROWS + 1 ? children : children.slice(0, ROWS);
  return (
    <section class="away-group" aria-labelledby={id}>
      <div class="away-head"><h3 class="lbl" id={id}>{name}</h3>{act}</div>
      {hint && <p class="who-say">{hint}</p>}
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
      <ul role="list" ref={list} aria-labelledby={id}>{shown}</ul>
      {shown.length < children.length && <Button type="button" size="sm" kind="ghost" onClick={() => { reveal.current = true; setAll(true); }}>Show {children.length - shown.length} more</Button>}
    </section>
  );
}
const Row = ({ title, sub, children }: { title: string; sub: string; children: ComponentChildren }) => (
  <li class="away-row"><span class="away-words"><bdi class="away-title">{title}</bdi><span class="who-say">{sub}</span></span><span class="away-acts">{children}</span></li>
);

/** What falls in the days, in three short groups, and what was looked after here. */
export function AwayList({ away, view, me, now, hour12, everyone, canAnswer, onOpenEvent, onOpenTask, unsaved }: AwayListProps) {
  const { list, back, before, done } = view, { id } = view.event, { busy, said, board } = away;
  const news = useRef<HTMLDivElement>(null), pressed = useRef(false);
  // The row that was pressed is gone, and its buttons with it: the keyboard goes to what came of it, never to the next row's button.
  useEffect(() => {
    if (!said || !pressed.current) return;
    pressed.current = false;
    news.current?.focus({ preventScroll: true });
    news.current?.scrollIntoView?.({ block: "nearest" });
  }, [said]);
  const press = (run: () => void) => () => { pressed.current = true; run(); };
  const off = busy || undefined;
  const meeting = (m: AwayMeeting) => {
    const [first] = m.times, title = first?.value.title ?? "";
    return first && (
      <Row key={m.key} title={title} sub={[timesOf(m, hour12), withSaid(m, me)].filter(Boolean).join(" · ")}>
        {m.asked && canAnswer ? <Button type="button" size="sm" disabled={off} label={`I can’t come: ${short(title)}`} onClick={press(() => away.decline(id, [m]))}>I can’t come</Button>
          : <Button type="button" size="sm" disabled={off || unsaved} title={unsaved ? "Save or close this event first" : undefined} label={`${m.asked || first.readOnly ? "Open it" : "Move it…"} ${short(title)}`} onClick={() => onOpenEvent(first)}>{m.asked || first.readOnly ? "Open it" : "Move it…"}</Button>}
      </Row>
    );
  };
  const word = meetingsWord(list) === "meeting" ? "Meetings" : "Events", asked = canAnswer ? list.asked : [];
  const quiet = board === "failed" ? "The Board did not answer, so tasks due then are not listed." : board === "denied" ? "Schedule isn’t allowed to read your Board tasks, so tasks due then are not listed." : null;
  return (
    <div class="away-list">
      <div ref={news} class="away-news" tabIndex={-1} role="status">
        {said && !said.wrong && <><span class="away-said">{said.text}{said.done?.sent && everyone ? ` ${everyone} sees it there.` : ""}</span>
          {said.done && done.includes(said.done) && <Button type="button" size="sm" kind="ghost" disabled={off} label={`Undo: ${said.done.said}`} onClick={press(() => said.done && away.undo(id, said.done))}>Undo</Button>}</>}
        {said?.wrong && <ErrorNote error={said.text} />}
      </div>
      {list.asked.length + list.hosted.length > 0 && (
        <Group name={word} hint={asked.length > 0 && everyone ? `${everyone} sees your answer on the ${asked.length === 1 ? "meeting" : "meetings"}. Nothing else is sent.` : null}
          act={asked.length > 1 && <Button type="button" size="sm" disabled={off} onClick={press(() => away.decline(id, asked))}>I can’t come to {asked.length === 2 ? "both" : `all ${asked.length}`}</Button>}>
          {[...list.asked, ...list.hosted].map(meeting)}
        </Group>
      )}
      {list.tasks.length > 0 && (
        <Group name="Tasks due" hint={!away.canChangeTasks ? null : `You are back on ${dayLabel(back)}.${before === null ? "" : ` Your last working day before is ${dayLabel(before)}.`}${everyone ? " Everyone on the Board sees a new date." : ""}`}>
          {list.tasks.map((t) => (
            <Row key={t.id} title={t.title} sub={dueSaid(t, now)}>
              {away.canChangeTasks ? <>
                {before !== null && <Button type="button" size="sm" disabled={off} title={`Due ${dayLabel(before)}`} label={`Before I go: ${short(t.title)}`} onClick={press(() => away.setDue(id, t, before))}>Before I go</Button>}
                <Button type="button" size="sm" disabled={off} title={`Due ${dayLabel(back)}`} label={`Due when I’m back: ${short(t.title)}`} onClick={press(() => away.setDue(id, t, back))}>Due when I’m back</Button>
              </> : <Button type="button" size="sm" label={`Open it on the Board: ${short(t.title)}`} onClick={() => onOpenTask(t.id)}>Open it</Button>}
            </Row>
          ))}
        </Group>
      )}
      {list.blocks.length > 0 && (
        <Group name="Your own time">
          {list.blocks.map((o) => (
            <Row key={o.id} title={o.value.title} sub={timeSaid(o.value, hour12)}>
              {o.readOnly ? <Button type="button" size="sm" disabled={unsaved} onClick={() => onOpenEvent(o)}>Open it</Button> : <>
                <Button type="button" size="sm" disabled={off} label={`Free this time: ${short(o.value.title)}`} onClick={press(() => away.free(id, o))}>Free this time</Button>
                <Button type="button" size="sm" disabled={off} label={`Move to when I’m back: ${short(o.value.title)}`} onClick={press(() => away.moveOn(id, o))}>Move to when I’m back</Button>
              </>}
            </Row>
          ))}
        </Group>
      )}
      {board === "loading" ? <p class="who-say"><Spinner /> Looking for tasks due then…</p>
        : quiet ? <p class="who-say">{quiet} {board === "failed" && <Button type="button" size="sm" kind="ghost" onClick={away.retryBoard}>Try again</Button>}</p>
        : countOf(list) === 0 && <p class="who-say">{done.length > 0 ? "Nothing is left in those days." : NOTHING_FALLS}</p>}
      {done.length > 0 && (
        <Disclosure class="away-done" title={`Done, ${done.length}`}>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
          <ul role="list" aria-label="Done">
            {done.map((d) => <li key={d.key} class="away-row"><span class="away-words who-say">{d.said}</span><Button type="button" size="sm" kind="ghost" disabled={off} label={`Undo: ${d.said}`} onClick={press(() => away.undo(id, d))}>Undo</Button></li>)}
          </ul>
        </Disclosure>
      )}
    </div>
  );
}

export interface AwayTickProps { on: boolean; onTick: (on: boolean) => void; /** What others see of these days. */ seen: string; problem: string | null; /** It was put here a moment ago from the menu, and may be out of sight. */ show?: boolean; list?: AwayListProps | null }
/** In the window of a whole-day event: the tick, what others see of it, and once it is ticked what falls in those days. */
export function AwayTick({ on, onTick, seen, problem, show, list }: AwayTickProps) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { if (show) root.current?.scrollIntoView?.({ block: "nearest" }); }, [show]);
  const counts = list && (countOf(list.view.list) > 0 ? countsSaid(list.view.list) : list.away.board === "loading" ? "" : list.view.done.length > 0 ? "nothing left" : "nothing");
  return (
    <div ref={root} class="away-tick">
      <Checkbox checked={on} onChange={onTick} label="I’m away then" sub={seen} />
      {problem && <ErrorNote error={problem} />}
      {list && <Disclosure class="known-fold" title={<>While you are away{counts && <span class="known-said"><span class="sr-only">, </span>{counts}</span>}</>}><AwayList {...list} /></Disclosure>}
    </div>
  );
}

/** Above the week, right after the event was added, until it is put away. */
export function AwayLine({ view, onOpen, onTell, onClose }: { view: AwayView; onOpen: () => void; onTell?: AwayListProps["onTell"]; onClose: () => void }) {
  return (
    <section class="hold-line away-line" aria-label="Days away">
      <Icon name="cal" size={14} />
      <span class="hold-said" role="status">{lineSaid(view.list, view.done.length > 0)}</span>
      {countOf(view.list) + view.done.length > 0 && <Button size="sm" haspopup="dialog" onClick={onOpen}>See them</Button>}
      {onTell && <Button size="sm" kind="ghost" haspopup="dialog" title="Everyone here can see which days, once you share them" onClick={onTell}>Say you are away…</Button>}
      <span class="grow" />
      <IconButton icon="x" size={14} label="Hide this line" onClick={onClose} />
    </section>
  );
}

export function AwayDialog({ onClose, onTell, ...list }: AwayListProps & { onClose: () => void }) {
  const { value } = list.view.event;
  return (
    <Dialog title="While you are away" sub={<><bdi>{short(value.title)}</bdi>, {awaySaid(value)}</>} width={560} onClose={onClose} footer={<>{onTell && <Button kind="ghost" onClick={onTell}>Say you are away…</Button>}<span class="grow" /><Button kind="primary" onClick={onClose}>Close</Button></>}>
      <AwayList {...list} />
    </Dialog>
  );
}
