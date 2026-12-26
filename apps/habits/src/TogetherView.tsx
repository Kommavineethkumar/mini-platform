// A habit kept with others in a team workspace or project (together.ts): the part on its own page, the list of the ones to keep too,
// and the dialog that says what others will see before anything is shared. Who has not done it is never said.
import { Button, BusyButton, Checkbox, DateField, Dialog, ErrorNote, Field, NumberField, ProgressLine, useBump, useFlip } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { type Change, changedWords } from "./changed";
import type { HabitView } from "./core";
import { dateText, longDate, parseDate, shortWeekday, weekdayName, weekdayOf } from "./days";
import { Counted } from "./motion";
import { capital, type Meet, whenWords } from "./meet";
import { awayNow, cheersFor, cleanWords, type DayCount, END_DAYS, endWords, GOAL_MAX, goalNow, goalWords, type Group, isAwayOn, isOver, lastDays, meetsNow, meetWords, mostInWeek, names, newsOf, oftenOf, others, type Person, rowWords, startedInWeek, startsOn, timesIn, untilWords, weekDays, wordsOf, WORDS_MAX } from "./together";
import type { Together } from "./useTogether";
import { explain } from "./useHabits";

/** More than this on one day are a number, not dots. */
const DOTS_MAX = 5;

function Behind({ together }: { together: Together }) {
  return together.behind ? <p class="muted">{together.place} cannot be reached right now, so this may be behind.</p> : null;
}

/** A dot for each one who did it on a day, and nothing at all for anyone who did not. */
function Dots({ days, today }: { days: readonly DayCount[]; today: number }) {
  return (
    // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
    <ol role="list" class="with-dots" aria-label="How many of you did it each day">
      {days.map(({ day, count }) => (
        <li key={day} data-today={day === today ? "" : undefined}>
          <span class="dots" aria-hidden="true">{count > DOTS_MAX ? <span class="num">{count}</span> : Array.from({ length: count }, (_, i) => <i key={i} />)}</span>
          <span aria-hidden="true">{shortWeekday(weekdayOf(day))}</span>
          <span class="sr-only">{day === today ? "Today" : weekdayName(weekdayOf(day))}: {count === 1 ? "1 person" : `${count} people`}</span>
        </li>
      ))}
    </ol>
  );
}

/** The last 7 days, or this week with how far they are together, once they set a goal for it. */
function Days({ group, today }: { group: Group; today: number }) {
  const goal = goalNow(group, today), days = goal ? weekDays(group, today) : lastDays(group, today), total = timesIn(days), row = rowWords(group, today);
  if (startsOn(group, today) !== undefined || (!goal && !total)) return null;
  return (
    <div class="with-days">
      <p class={goal ? "num" : "muted num"}>{goal ? <Counted text={goalWords(total, goal)} /> : `Done ${total === 1 ? "once" : `${total} times`} between you in the last 7 days`}{row && <span class="muted"> · {row}</span>}</p>
      {goal && <ProgressLine value={total / goal} color="var(--ok-fill)" label="This week, between you" />}
      {goal !== group.goal && <p class="muted">The goal is {goal} this week rather than {group.goal}, {startedInWeek(group, today) ? `as you started on ${longDate(group.start ?? today, today)}` : "for the days somebody is away"}.</p>}
      {total > 0 && <Dots days={days} today={today} />}
    </div>
  );
}

function CheerRow({ group, person, today, mayCheer, onCheer }: { group: Group; person: Person; today: number; mayCheer: boolean; onCheer: (p: Person) => void }) {
  const news = newsOf(person, today), words = wordsOf(group, person, today), mark = useRef<HTMLSpanElement>(null);
  const cheers = cheersFor(group, person, today), mine = cheers.some((c) => group.people.some((p) => p.me && p.id === c.from));
  useBump(mark, mine);
  if (!news) return null;
  return (
    <li>
      <span class="with-who"><bdi>{person.name}</bdi> did it {news.when}{cheers.length > (mine ? 1 : 0) && <span class="muted"> · {cheers.length === 1 ? "1 cheer" : `${cheers.length} cheers`}</span>}{words && <Said text={words} />}{isAwayOn(person, today) && <span class="with-said">Away, back on {longDate(person.away?.back ?? today, today)}</span>}</span>
      {mayCheer && <Button size="sm" pressed={mine} label={`Cheer ${person.name} on`} onClick={() => onCheer(person)}><span ref={mark}>{mine ? "Cheered" : "Cheer"}</span></Button>}
    </li>
  );
}

/** What somebody wrote about a day, under who wrote it. */
const Said = ({ text }: { text: string }) => <span class="with-said"><bdi>{text}</bdi></span>;

/** While nobody else keeps it: opens Mini's discussion of the habit, where naming a teammate sends them the way to it. */
function AskSomeone() {
  const [can, setCan] = useState(false);
  useEffect(() => mini.shared?.onInfo?.((info) => setCan(info.available)), []);
  if (!can) return null;
  return <div><Button icon="chat" onClick={() => mini.shared?.discuss()}>Ask someone to keep it too</Button></div>;
}

/** A time to do it together: whose idea, where, and who is in. */
function MeetRow({ meet, now, mayKeep, added, onChange, onJoin, onAdd }: { meet: Meet; now: number; mayKeep: boolean; /** It is in the person's Schedule. */ added: boolean; onChange: () => void; onJoin: (on: boolean) => void;
  /** Puts it in the person's Schedule. The button goes once it is there. */ onAdd?: () => Promise<void> }) {
  const when = whenWords(meet.at, now), on = meet.ins.some((p) => p.me), going = meet.at > now && (meet.mine || on), [busy, setBusy] = useState(false);
  return (
    <li>
      <span class="with-who">
        <span class="with-at num">{meet.at <= now ? `Together ${when}` : capital(when)}</span>
        {meet.place && <span class="with-place"><bdi>{meet.place}</bdi></span>}
        <span class="with-said">{meetWords(meet)}{going && added && " It is in your Schedule."}</span>
      </span>
      <span class="with-acts">
        {going && !added && onAdd && <BusyButton size="sm" busy={busy} busyLabel="Adding…" label={`Add it to my Schedule, ${when}`} onClick={() => { setBusy(true); void onAdd().finally(() => setBusy(false)); }}>Add to my Schedule</BusyButton>}
        {mayKeep && (meet.mine ? <Button size="sm" label={`Change the time ${when}`} onClick={onChange}>Change</Button>
          : <Button size="sm" label={`${on ? "I cannot come" : "Count me in"}, ${when}`} onClick={() => onJoin(!on)}>{on ? "I cannot come" : "Count me in"}</Button>)}
      </span>
    </li>
  );
}

/** How far it is to the last day, and once it is over what it came to and how to go on. */
function Ending({ group, today, onEnd, onOn }: { group: Group; today: number; /** Once it is over: to set a new one. */ onEnd?: () => void; /** To go on with no last day. */ onOn?: () => void }) {
  const words = endWords(group, today), over = isOver(group, today);
  if (!words) return null;
  return (
    <div class="with-end">
      {over && words.came
        ? <p class="with-who"><span class="t-title num">{words.came}</span> <span class="with-said">{words.when}</span></p>
        : <p class="with-who">{words.when}{words.came && <> <span class="num muted">{words.came}</span></>}</p>}
      {onEnd && onOn && over && <span class="with-acts"><Button size="sm" kind="primary" onClick={onOn}>Keep it going</Button><Button size="sm" onClick={onEnd}>Set a new last day</Button></span>}
    </div>
  );
}

/** How long until they start, while others can still join. `own`: the day the person's starts, which their page says already; it may be
 *  another one, when who shared it moved the day. */
function Starting({ group, day, own, today, onStart }: { group: Group; day: number; own?: number; today: number; /** The button goes with the answer. */ onStart: () => void }) {
  const alone = group.people.length < 2, moved = own !== undefined && own !== day && !group.people.some((p) => p.me && p.id === group.from), when = day - today === 1 ? "tomorrow" : `in ${day - today} days`;
  return (
    <div class="with-end">
      <p class="with-who">{own === day ? (alone ? `It starts ${when}, so others can still join.` : `You start together ${when}.`) : `You start together on ${longDate(day, today)}, ${when}.`}{moved && <> <span class="muted">Yours starts on {longDate(own, today)}.</span></>}</p>
      {moved && <span class="with-acts"><Button size="sm" onClick={onStart}>Start mine then too</Button></span>}
    </div>
  );
}

/** Who shared it does it another way now. Whether the person's own follows is theirs to say. */
const Changed = ({ change, onAnswer }: { change: Change; /** The two buttons go with the answer. */ onAnswer: (take: boolean) => void }) => (
  <div class="with-end">
    <p class="with-who">{changedWords(change).theirs} <span class="muted">{changedWords(change).yours}</span></p>
    <span class="with-acts"><Button size="sm" onClick={() => onAnswer(true)}>Change mine too</Button><Button size="sm" onClick={() => onAnswer(false)}>Keep mine</Button></span>
  </div>
);

/** On the page of a habit kept together. */
export function TogetherPart({ together, group, changed, ownStart, today, now, onStart, onChanged, onCheer, onMeet, onJoin, inSchedule, onSchedule, onEnd, onOn, onSay, onBack }: { together: Together; /** Whether a time is in the person's Schedule already. */ inSchedule: (group: Group, meet: Meet) => boolean; /** Answers whether it was added. Without it, Schedule is not here. */ onSchedule?: (group: Group, meet: Meet) => Promise<boolean>; group: Group; changed?: Change; /** The day the person's own starts, while that is still to come. */ ownStart?: number; today: number; now: number; onStart: (day: number) => void; /** `take`: the person's own becomes as the others have it. */ onChanged: (g: Group, change: Change, take: boolean) => void; onCheer: (g: Group, p: Person) => void; /** To suggest a time, or change the person's own. */ onMeet: (g: Group) => void; onJoin: (g: Group, m: Meet, on: boolean) => void; onEnd: (g: Group) => void; /** On with no last day. */ onOn: (g: Group) => void; onSay: (g: Group) => void; /** The person is not away any more. */ onBack: () => void }) {
  const id = useId(), list = useRef<HTMLUListElement>(null), title = useRef<HTMLHeadingElement>(null);
  const me = group.people.find((p) => p.me), rest = others(group), news = group.people.filter((p) => !p.me && newsOf(p, today));
  const cheered = me ? cheersFor(group, me, today) : [], mine = me && newsOf(me, today), said = me ? wordsOf(group, me, today) : "";
  const start = startsOn(group, today);
  /** What it came to is news and asks something, so it comes first. Until then it stands with how far they are. */
  const over = isOver(group, today), ending = <Ending group={group} today={today} {...(together.mayKeep ? { onEnd: () => onEnd(group), onOn: () => { title.current?.focus({ preventScroll: true }); onOn(group); } } : {})} />;
  const meets = meetsNow(group, now), times = useRef<HTMLUListElement>(null);
  useFlip(news.map((p) => p.id), list);
  useFlip(meets.map((m) => m.from), times);
  return (
    <section class="with card" aria-labelledby={id}>
      <div class="with-head">
        <div>
          <h2 ref={title} id={id} class="t-title" tabIndex={-1}>Kept together</h2>
          <p class="muted">{rest.length ? `With ${names(rest)}, in ${together.place}` : `Nobody else keeps it yet. People in ${together.place} find it in Habits, under Together.`}</p>
        </div>
        {together.mayKeep && rest.length > 0 && !meets.some((m) => m.mine) && <Button size="sm" onClick={() => onMeet(group)}>Suggest a time</Button>}
      </div>
      {changed && <Changed change={changed} onAnswer={(take) => { title.current?.focus({ preventScroll: true }); onChanged(group, changed, take); }} />}
      {start !== undefined && <Starting group={group} day={start} own={ownStart} today={today} onStart={() => { title.current?.focus({ preventScroll: true }); onStart(start); }} />}
      {meets.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
        <ul ref={times} role="list" class="with-news" aria-label="Times to do it together">{meets.map((m) => <MeetRow key={m.from} meet={m} now={now} mayKeep={together.mayKeep} onChange={() => onMeet(group)} onJoin={(on) => onJoin(group, m, on)}
          added={inSchedule(group, m)} {...(onSchedule ? { onAdd: async () => { if (await onSchedule(group, m)) title.current?.focus({ preventScroll: true }); } } : {})} />)}</ul>
      )}
      {over && ending}
      {awayNow(group, today).filter((p) => !news.includes(p)).map((p) => (
        <div key={p.id} class="with-mine">
          <p class="with-who">{p.me ? "You are" : <><bdi>{p.name}</bdi> is</>} away, back on {longDate(p.away?.back ?? today, today)}.</p>
          {p.me && together.mayKeep && <Button size="sm" onClick={onBack}>I am back</Button>}
        </div>
      ))}
      {!rest.length && together.mayKeep && <AskSomeone />}
      {mine && (cheered.length > 0 || (rest.length > 0 && (said || together.mayKeep))) && (
        <div class="with-mine">
          <span class="with-who">{said ? <>You wrote about {mine.when}<Said text={said} /></> : `You did it ${mine.when}`}{cheered.length > 0 && <span class="with-said">{names(cheered.map((c) => c.name))} cheered you on.</span>}</span>
          {together.mayKeep && rest.length > 0 && <Button size="sm" label={said ? "Change what you wrote" : undefined} onClick={() => onSay(group)}>{said ? "Change" : "Say how it went"}</Button>}
        </div>
      )}
      {news.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
        <ul ref={list} role="list" class="with-news">{news.map((p) => <CheerRow key={p.id} group={group} person={p} today={today} mayCheer={together.mayKeep} onCheer={(who) => onCheer(group, who)} />)}</ul>
      )}
      {!over && ending}
      <Days group={group} today={today} />
      <Behind together={together} />
    </section>
  );
}

/** Under the person's own habits: the ones others keep here that they do not. */
export function TogetherList({ together, today, onKeep }: { together: Together; today: number; onKeep: (g: Group) => void }) {
  const id = useId(), list = useRef<HTMLUListElement>(null);
  const open = together.groups.filter((g) => !together.habitOf(g.id));
  useFlip(open.map((g) => g.id), list);
  if (!open.length) return null;
  return (
    <section class="others" aria-labelledby={id}>
      <h2 id={id} class="t-title">Together in {together.place}</h2>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul ref={list} class="rows mini-home-list" role="list">
        {open.map((g) => {
          const rest = others(g), elsewhere = rest.length < g.people.length, start = startsOn(g, today);
          return (
            <li key={g.id} class="habit" data-together={g.id} tabIndex={-1}>
              <div class="others-text">
                <span class="habit-name">{g.habit.name}</span><span class="sr-only">, </span>
                <span class="habit-note">{oftenOf(g.habit)} · {elsewhere ? "you keep it on another computer" : start ? `${names(rest)} ${rest.length === 1 ? "starts" : "start"} on ${longDate(start, today)}` : `${names(rest)} ${rest.length === 1 ? "keeps" : "keep"} it`}{untilWords(g, today) && `, ${untilWords(g, today)}`}</span>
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
export function KeepDialog({ place, habit, group, today, onKeep, onClose }: { place: string; today: number; habit?: HabitView; group?: Group; onKeep: () => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const name = habit?.name ?? group?.habit.name ?? "", rest = group ? others(group) : [];
  /** The day they start, or for a habit shared now the day it does. */
  const start = group ? startsOn(group, today) : habit?.status === "later" ? parseDate(habit.from) ?? undefined : undefined, from = start ? longDate(start, today) : "";
  async function keep() {
    if (busy) return;
    setBusy(true); setError("");
    try { await onKeep(); } catch (e) { setBusy(false); setError(explain(e)); }
  }
  return (
    <Dialog title={rest.length ? `Keep ${name} with ${names(rest)}?` : `Keep ${name} together?`} width={420} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void keep()}>{group ? "Keep it too" : "Keep it together"}</BusyButton></>}>
      <div class="form">
        {group && !habit && <p>It is added to your habits, {oftenOf(group.habit).replace(/^Every/, "every")}{start ? `, from ${from}, when ${rest.length === 1 ? `${names(rest)} starts` : "the others start"} too` : ""}.</p>}
        {group && habit && start && <p>You start together on {from}. Yours goes on as it is until then.</p>}
        {!group && start && <p>It starts on {from}. Until then others can join, and you all start on the same day.</p>}
        {group && untilWords(group, today) && <p>{names(rest)} {rest.length === 1 ? "keeps" : "keep"} it {untilWords(group, today)}. You can go on after that.</p>}
        <p data-tells>People in {place} will see {group ? "that you keep it" : "its name, how often it is, and that you keep it"}, and the days you do it from {start ? "then" : "today"} on.</p>
        <p class="muted">They do not see your earlier days, the days you skip, or your other habits.</p>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

/** A line about the newest day the person did it, for the others who keep it. `onSave` answers false when it could not be sent. */
export function SayDialog({ group, place, today, onSave, onClose }: { group: Group; place: string; today: number; onSave: (text: string) => Promise<boolean>; onClose: () => void }) {
  const me = group.people.find((p) => p.me), was = me ? wordsOf(group, me, today) : "", when = me ? newsOf(me, today)?.when : undefined;
  const [first] = useState(was), [text, setText] = useState(was), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const words = cleanWords(text), removes = !!first && !words;
  async function save() {
    if (busy) return;
    if (!words && !first) { setError("Write a line first."); return; }
    if (words === first) { onClose(); return; }
    setBusy(true); setError("");
    if (!(await onSave(words))) { setBusy(false); setError("Your line was not saved. Try again."); }
  }
  return (
    <Dialog title={`How did ${group.habit.name} go ${when ?? "today"}?`} width={420} typed={[text]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{removes ? "Remove" : "Save"}</BusyButton></>}>
      <div class="form">
        <Field label="In a line" value={text} placeholder="Two chapters, the good part" onInput={(v) => setText([...v].slice(0, WORDS_MAX).join(""))} onEnter={() => void save()} autoFocus />
        <p class="muted" data-tells>People in {place} see it beside your name until the day after.</p>
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

const WEEK = 7, MONTH = 30;
const AHEAD_DAYS = 366;

/** When the person is back. `kept`: the names of what they keep here that can be paused; `paused`: whether it is, up to the day they gave before. `onSave` answers false when it could not be sent. */
export function AwayDialog({ place, was, kept, paused, today, onSave, onClose }: { place: string; was?: number; kept: readonly string[]; paused: boolean; today: number; onSave: (back: number, pause: boolean) => Promise<boolean>; onClose: () => void }) {
  const [text, setText] = useState(dateText(was ?? today + WEEK)), [pause, setPause] = useState(!was || paused), [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function save() {
    if (busy) return;
    const back = parseDate(text);
    if (back === null) { setError("Choose the day you are back."); return; }
    if (back <= today) { setError("Choose a day that is still to come."); return; }
    if (back > today + AHEAD_DAYS) { setError("Choose a day within a year."); return; }
    setBusy(true); setError("");
    try { if (await onSave(back, pause)) return; setError("It was not saved. Try again."); } catch (e) { setError(explain(e)); }
    setBusy(false);
  }
  return (
    <Dialog title={was ? "When are you back?" : "Say you are away"} width={420} typed={[text, pause]} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{was ? "Save" : "Say I am away"}</BusyButton></>}>
      <form class="form" onSubmit={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && !e.repeat && e.target instanceof HTMLInputElement) { e.preventDefault(); void save(); } }}>
        <DateField label="Back on" value={text} min={dateText(today + 1)} onInput={setText} required />
        {kept.length > 0 && <Checkbox checked={pause} onChange={setPause} label={`Pause ${names(kept)} until then`} sub={kept.length === 1 ? "Its run stays as it is." : "Their runs stay as they are."} />}
        <p class="muted" data-tells>People who keep a habit with you in {place} see when you are back. A goal for the week asks less of you all while you are away.</p>
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}

/** The last day they keep it together. `onSave` answers false when it could not be sent. */
export function EndDialog({ group, today, onSave, onClose }: { group: Group; today: number; onSave: (until: number | null) => Promise<boolean>; onClose: () => void }) {
  const was = group.end && !isOver(group, today) ? group.end.until : undefined, first = startsOn(group, today) ?? today;
  const [text, setText] = useState(dateText(was ?? first + MONTH)), [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function save(to: number | null) {
    if (busy) return;
    if (to === was) { onClose(); return; }
    setBusy(true); setError("");
    if (!(await onSave(to))) { setBusy(false); setError("It was not saved. Try again."); }
  }
  function choose() {
    const day = parseDate(text);
    if (day === null) setError("Choose a last day.");
    else if (day < today || (day === today && was !== today)) setError("Choose a day that is still to come.");
    else if (day < first) setError(`Choose a day after it starts, on ${longDate(first, today)}.`);
    else if (day > today + END_DAYS) setError("Choose a day within a year.");
    else void save(day);
  }
  return (
    <Dialog title={`Keep ${group.habit.name} until a day`} width={420} onClose={onClose}
      footer={<>{was !== undefined && <Button kind="ghost" class="goal-none" disabled={busy} onClick={() => void save(null)}>Remove last day</Button>}<Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={choose}>Save last day</BusyButton></>}>
      <form class="form" onSubmit={(e) => e.preventDefault()} onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && !e.repeat && e.target instanceof HTMLInputElement) { e.preventDefault(); choose(); } }}>
        <DateField label="Last day" value={text} min={dateText(first + 1)} onInput={setText} required />
        <p class="muted" data-tells>Everyone who keeps it sees the day, and how often you did it by then, added up. After that you choose whether to go on.</p>
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}

/** How often they want to do it in a week, everyone added up. `onSave` answers false when it could not be sent. */
export function GoalDialog({ group, onSave, onClose }: { group: Group; onSave: (times: number | null) => Promise<boolean>; onClose: () => void }) {
  const most = mostInWeek(group), [times, setTimes] = useState<number | null>(group.goal ?? Math.max(1, Math.round(most * 0.8)));
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), good = times !== null && Number.isInteger(times) && times >= 1 && times <= GOAL_MAX;
  async function save(to: number | null) {
    if (busy) return;
    if (to !== null && !good) { setError(`Choose a whole number from 1 to ${GOAL_MAX}.`); return; }
    setBusy(true); setError("");
    if (!(await onSave(to))) { setBusy(false); setError("Your goal was not saved. Try again."); }
  }
  return (
    <Dialog title={`A goal for ${group.habit.name}`} width={420} typed={[times]} onClose={onClose}
      footer={<>{group.goal && <Button kind="ghost" class="goal-none" disabled={busy} onClick={() => void save(null)}>Remove goal</Button>}<Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save(times)}>Save goal</BusyButton></>}>
      <form class="form" onSubmit={(e) => { e.preventDefault(); void save(times); }}>
        <NumberField label="Times a week, between you" value={times} min={1} max={GOAL_MAX} steppers onInput={setTimes} />
        <p class="muted">If {group.people.length === 2 ? "both" : `all ${group.people.length}`} of you do it every time, that is {most}. It starts again each Monday.</p>
        <ErrorNote error={error} />
      </form>
    </Dialog>
  );
}
