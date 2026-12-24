// The meeting beside another app (view `meeting`, in the side panel; Labs, `labsDuring`): the card of the meeting that is on, what was
// written down so far and what was kept ready, next to the call, the board or the page the meeting is about. With none on, the next one.
import type { ComponentChildren } from "preact";
import { Button, EmptyPanel, ErrorNote, Icon, Pill, Spinner } from "@mini/kit";
import { dueSaid, isEmpty, type Left } from "./cameOfIt";
import type { Occurrence, Person } from "./model";

/** The view's id in the manifest. */
export const BESIDE_VIEW = "meeting";
/** Whether this window is that panel. */
export const isBeside = (view: { id?: string } | null | undefined): boolean => view?.id === BESIDE_VIEW;

/** The meeting the panel is about: the one that is on, else the next one of the person's own today. */
export const besideOf = (running: Occurrence | null, next: readonly Occurrence[], mine: (o: Occurrence) => boolean, now: number, tomorrow: number): Occurrence | null =>
  running ?? next.find((o) => o.value.start > now && o.value.start < tomorrow && mine(o)) ?? null;

export interface BesideProps {
  /** The switch is on, and the schedule and its agendas were read. */
  on: boolean; ready: boolean;
  about: Occurrence | null;
  /** "38 min left", "in 12 min", "at 3:00 PM"; `live`: it is on. */
  when: string; live: boolean;
  /** The card's own parts (App.tsx): Join and the notes, the point it is at, what to have ready. */
  acts: ComponentChildren; card: ComponentChildren; prep: ComponentChildren;
  left: Left; me: Person;
  /** The next one, while one is on: "Then Planning, 11:00 AM". */
  after: string | null;
  /** What went wrong with a press, in words. */ problem: string | null;
  onOpenEvent: (o: Occurrence) => void; onOpenSchedule: () => void;
}

export function MeetingBeside({ on, ready, about, when, live, acts, card, prep, left, me, after, problem, onOpenEvent, onOpenSchedule }: BesideProps) {
  if (!on) return <main class="schedule-app beside"><EmptyPanel size="compact" title="The meeting beside you is off." body="Turn on “While a meeting is on” in Settings, under Labs." /></main>;
  if (!ready) return <main class="schedule-app beside"><p class="who-say" role="status"><Spinner /> Reading your schedule…</p></main>;
  if (!about) return <main class="schedule-app beside"><EmptyPanel size="compact" title="No more meetings today." action={{ label: "Open Schedule", onClick: onOpenSchedule }} /></main>;
  return (
    <main class="schedule-app beside">
      <header class="bs-head">
        <h1 class="bs-title"><bdi>{about.value.title}</bdi></h1>
        <div class="bs-when">{live ? <Pill kind="ok" dot>Live now · {when}</Pill> : <Pill>Next, {when}</Pill>}{acts}</div>
      </header>
      {card}
      {!isEmpty(left) && (
        <section aria-labelledby="bs-left">
          <h2 class="gr-title" id="bs-left">Written down so far</h2>
          <ul class="ear-lines">
            {left.outcomes.map((d) => <li key={d.id} class="ear-line"><span class="ear-mark"><Icon name="check" size={12} /></span><span class="ear-words"><span class="sr-only">Decided: </span><bdi>{d.text}</bdi>{d.about && <span class="ear-of">On “<bdi>{d.about}</bdi>”</span>}</span></li>)}
            {left.steps.map((s) => <li key={s.id} class="ear-line"><span class="ear-mark"><Icon name={s.done ? "check" : "right"} size={12} /></span><span class="ear-words"><span class="sr-only">Next step: </span><bdi>{s.text}</bdi><span class="ear-of"><bdi>{s.who.id === me.id ? "You" : s.who.name}</bdi>{s.done ? ", done" : s.due ? `, by ${dueSaid(s.due)}` : ""}</span></span></li>)}
          </ul>
        </section>
      )}
      {prep}
      {problem && <ErrorNote error={problem} />}
      <footer class="bs-foot">
        {after && <p class="who-say">{after}</p>}
        <Button size="sm" kind="ghost" onClick={() => onOpenEvent(about)}>Open the event</Button>
      </footer>
    </main>
  );
}
