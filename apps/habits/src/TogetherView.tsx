// A habit kept with others in a team workspace or project (together.ts): the part on its own page, the list of the ones to keep too,
// and the dialog that says what others will see before anything is shared. Who has not done it is never said.
import { Button, BusyButton, Dialog, ErrorNote, useBump, useFlip } from "@mini/kit";
import { useId, useRef, useState } from "preact/hooks";
import type { HabitView } from "./core";
import { shortWeekday, weekdayName, weekdayOf } from "./days";
import { cheersFor, type Group, lastDays, names, newsOf, oftenOf, others, type Person } from "./together";
import type { Together } from "./useTogether";
import { explain } from "./useHabits";

/** More than this on one day are a number, not dots. */
const DOTS_MAX = 5;

function Behind({ together }: { together: Together }) {
  return together.behind ? <p class="muted">{together.place} cannot be reached right now, so this may be behind.</p> : null;
}

/** The last 7 days: a dot for each one who did it, and nothing at all for anyone who did not. */
function Days({ group, today }: { group: Group; today: number }) {
  const days = lastDays(group, today), total = days.reduce((n, d) => n + d.count, 0);
  if (!total) return null;
  return (
    <div class="with-days">
      <p class="muted num">Done {total === 1 ? "once" : `${total} times`} between you in the last 7 days</p>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ol role="list" aria-label="How many of you did it each day">
        {days.map(({ day, count }) => (
          <li key={day} data-today={day === today ? "" : undefined}>
            <span class="dots" aria-hidden="true">{count > DOTS_MAX ? <span class="num">{count}</span> : Array.from({ length: count }, (_, i) => <i key={i} />)}</span>
            <span aria-hidden="true">{shortWeekday(weekdayOf(day))}</span>
            <span class="sr-only">{day === today ? "Today" : weekdayName(weekdayOf(day))}: {count === 1 ? "1 person" : `${count} people`}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function CheerRow({ group, person, today, mayCheer, onCheer }: { group: Group; person: Person; today: number; mayCheer: boolean; onCheer: (p: Person) => void }) {
  const news = newsOf(person, today), mark = useRef<HTMLSpanElement>(null);
  const cheers = cheersFor(group, person, today), mine = cheers.some((c) => group.people.some((p) => p.me && p.id === c.from));
  useBump(mark, mine);
  if (!news) return null;
  return (
    <li>
      <span class="with-who"><bdi>{person.name}</bdi> did it {news.when}{cheers.length > (mine ? 1 : 0) && <span class="muted"> · {cheers.length === 1 ? "1 cheer" : `${cheers.length} cheers`}</span>}</span>
      {mayCheer && <Button size="sm" kind={mine ? undefined : "ghost"} pressed={mine} label={`Cheer ${person.name} on`} onClick={() => onCheer(person)}><span ref={mark}>{mine ? "Cheered" : "Cheer"}</span></Button>}
    </li>
  );
}

/** On the page of a habit kept together. */
export function TogetherPart({ together, group, today, onCheer }: { together: Together; group: Group; today: number; onCheer: (g: Group, p: Person) => void }) {
  const id = useId(), list = useRef<HTMLUListElement>(null);
  const me = group.people.find((p) => p.me), rest = others(group), news = group.people.filter((p) => !p.me && newsOf(p, today));
  const cheered = me ? cheersFor(group, me, today) : [], mine = me && newsOf(me, today);
  useFlip(news.map((p) => p.id), list);
  return (
    <section class="with card" aria-labelledby={id}>
      <div>
        <h2 id={id} class="t-title">Kept together</h2>
        <p class="muted">{rest.length ? `With ${names(rest)}, in ${together.place}` : `Nobody else keeps it yet. People in ${together.place} find it in Habits, under Together.`}</p>
      </div>
      {cheered.length > 0 && mine && <p>{names(cheered.map((c) => c.name))} cheered you on for {mine.when}.</p>}
      {news.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
        <ul ref={list} role="list" class="with-news">{news.map((p) => <CheerRow key={p.id} group={group} person={p} today={today} mayCheer={together.mayKeep} onCheer={(who) => onCheer(group, who)} />)}</ul>
      )}
      <Days group={group} today={today} />
      <Behind together={together} />
    </section>
  );
}

/** Under the person's own habits: the ones others keep here that they do not. */
export function TogetherList({ together, onKeep }: { together: Together; onKeep: (g: Group) => void }) {
  const id = useId(), list = useRef<HTMLUListElement>(null);
  const open = together.groups.filter((g) => !together.habitOf(g.id));
  useFlip(open.map((g) => g.id), list);
  if (!open.length) return null;
  return (
    <section class="others" aria-labelledby={id}>
      <h2 id={id} class="t-title">Together in {together.place}</h2>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul ref={list} class="rows" role="list">
        {open.map((g) => {
          const rest = others(g), elsewhere = rest.length < g.people.length;
          return (
            <li key={g.id} class="habit" data-together={g.id} tabIndex={-1}>
              <div class="others-text">
                <span class="habit-name">{g.habit.name}</span><span class="sr-only">, </span>
                <span class="habit-note">{oftenOf(g.habit)} · {elsewhere ? "you keep it on another computer" : `${names(rest)} ${rest.length === 1 ? "keeps" : "keep"} it`}</span>
              </div>
              {together.mayKeep && <Button label={`Keep ${g.habit.name} ${elsewhere ? "here too" : "too"}`} onClick={() => onKeep(g)}>{elsewhere ? "Keep it here too" : "Keep it too"}</Button>}
            </li>
          );
        })}
      </ul>
      <Behind together={together} />
    </section>
  );
}

/** Says what others will see. `habit` is the person's own, when there is one already; `group` what it joins. */
export function KeepDialog({ place, habit, group, onKeep, onClose }: { place: string; habit?: HabitView; group?: Group; onKeep: () => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const name = habit?.name ?? group?.habit.name ?? "", rest = group ? others(group) : [];
  async function keep() {
    if (busy) return;
    setBusy(true); setError("");
    try { await onKeep(); } catch (e) { setBusy(false); setError(explain(e)); }
  }
  return (
    <Dialog title={rest.length ? `Keep ${name} with ${names(rest)}?` : `Keep ${name} together?`} width={420} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void keep()}>{group ? "Keep it too" : "Keep it together"}</BusyButton></>}>
      <div class="form">
        {group && !habit && <p>It is added to your habits: {oftenOf(group.habit)}.</p>}
        <p>People in {place} will see {group ? "that you keep it" : "its name, how often it is, and that you keep it"}, and the days you do it from today on.</p>
        <p class="muted">They do not see your earlier days, the days you skip, or your other habits.</p>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
