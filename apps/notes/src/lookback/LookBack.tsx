// The look back (labs): a week or a month of the days' notes on one page. What was written, how it felt, what came up, and what is
// still open, each leading to its own day. Drawn from the notes as they are now; only "Save as a note" writes anything.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Empty, Icon, IconButton, Segmented } from "@mini/kit";
import { useSwapped } from "../ui/motion";
import { count, wrote, type Day } from "../today/days";
import { dateOf, dayTitle } from "../today/model";
import { MoodFace } from "../today/MoodFace";
import { type BackTodo, type LookBack as Look, type Period, type Span, lookBack, periodBeside, periodName, periodOf, periodWord } from "./model";
import "./lookback.css";

export interface LookBackProps {
  days: ReadonlyMap<string, Day>; today: string;
  /** The first day of the week where the person is, 1 for Monday to 7 for Sunday. */
  first: number;
  at: Period; setAt: (p: Period) => void;
  /** Open a day's note, at a line of it when one was pressed. */
  openDay: (id: string, line?: number) => void;
  openTag: (tag: string) => void; openTitle: (title: string) => void;
  /** Tick one in its note (or open it again); answers why not in words. Absent where nothing can be written. */
  tick?: (todo: BackTodo, done: boolean) => Promise<string | null>;
  /** Keep it as a note, or open the one kept before. Absent where nothing can be written. */
  save?: (look: Look) => Promise<void>;
  /** There is a note of this time already. */
  saved: boolean;
}

/** Lines and open to-dos shown before "Show all". */
const LINES = 10, TODOS = 6;
const says = (l: Look) => (l.days ? `${count(l.days, "day")}, ${count(l.words, "word")}` : "nothing written");

function Bars({ look, today, lit, openDay }: Pick<LookBackProps, "today" | "openDay"> & { look: Look; lit: ReadonlySet<string> | null }) {
  const box = useRef<HTMLUListElement>(null);
  const most = Math.max(1, ...look.bars.map((b) => b.words)), week = look.period.span === "week";
  const open = look.bars.flatMap((b, i) => (b.id ? [i] : []));
  // One Tab stop: the arrows go from one written day to the next.
  const [stop, setStop] = useState(-1);
  const here = open.includes(stop) ? stop : open[open.length - 1] ?? -1;
  const keys = (e: KeyboardEvent) => {
    const at = open.indexOf(here), on = getComputedStyle(box.current ?? document.body).direction === "rtl" ? -1 : 1, to = e.key === "ArrowRight" ? at + on : e.key === "ArrowLeft" ? at - on : e.key === "Home" ? 0 : e.key === "End" ? open.length - 1 : -1;
    const next = open[to];
    if (next === undefined || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault(); setStop(next);
    box.current?.querySelector<HTMLElement>(`[data-bar="${next}"]`)?.focus();
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrows only move between the buttons inside
    <ul ref={box} class={`look-bars ${look.period.span}`} aria-label="Words written each day" onKeyDown={keys}>
      {look.bars.map((b, i) => {
        const d = dateOf(b.day), name = dayTitle(b.day), said = `${name}: ${b.id ? count(b.words, "word") : "no note"}${b.mood ? `, ${b.mood}` : ""}`;
        const body = <>
          <span class="look-face" aria-hidden="true">{week && b.mood ? <MoodFace mood={b.mood} size={18} /> : null}</span>
          <span class="look-track" aria-hidden="true"><span class="look-bar" style={{ blockSize: b.words ? `${Math.max(6, Math.round((b.words / most) * 100))}%` : undefined }} data-none={b.words ? undefined : ""} /></span>
          <span class="look-day" aria-hidden="true">{week ? <>{d.toLocaleDateString(undefined, { weekday: "short" })}<b>{d.getDate()}</b></> : i === 0 || (i + 1) % 5 === 0 ? d.getDate() : ""}</span>
        </>;
        const cls = `look-col${b.day === today ? " now" : ""}${lit && !lit.has(b.day) ? " dim" : ""}`;
        return (
          <li key={b.day}>
            {b.id ? <button type="button" class={cls} data-bar={i} tabIndex={i === here ? 0 : -1} aria-label={said} title={said} onFocus={() => setStop(i)} onClick={() => b.id && openDay(b.id)}>{body}</button>
              : <span class={cls} title={said}>{body}</span>}
          </li>
        );
      })}
    </ul>
  );
}

function DateMark({ day }: { day: string }) {
  const d = dateOf(day);
  return <span class="look-date" aria-hidden="true"><span>{d.toLocaleDateString(undefined, { weekday: "short" })}</span><b>{d.getDate()}</b></span>;
}

export function LookBack({ days, today, first, at, setAt, openDay, openTag, openTitle, tick, save, saved }: LookBackProps) {
  const look = useMemo(() => lookBack(days.values(), at), [days, at]);
  const before = useMemo(() => lookBack(days.values(), periodBeside(at, -1, first)), [days, at, first]);
  const [topic, setTopic] = useState<string | null>(null);
  const [all, setAll] = useState({ lines: false, todos: false });
  const [busy, setBusy] = useState(false);
  // A to-do ticked here stays in its place, struck through, until the person looks at another time.
  const [ticked, setTicked] = useState<readonly BackTodo[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useSwapped(root, `${at.span}${at.from}`, ":scope > .look-page");
  useEffect(() => { setTopic(null); setAll({ lines: false, todos: false }); setTicked([]); setProblem(null); }, [at.span, at.from]);
  const chosen = look.cameUp.find((c) => c.name === topic);
  const lit = useMemo(() => (chosen ? new Set(chosen.days) : null), [chosen]);
  const written = useMemo(() => [...days.values()].filter(wrote).map((d) => d.day).sort(), [days]);
  const oldest = written[0], ahead = periodBeside(at, 1, first).from <= today, earlier = !!oldest && oldest < at.from;
  const lines = lit ? look.lines.filter((l) => lit.has(l.day)) : look.lines;
  const shownLines = all.lines ? lines : lines.slice(0, LINES), todos = [...look.open.filter((t) => !ticked.some((d) => d.key === t.key)), ...ticked].sort((a, b) => a.day.localeCompare(b.day) || a.line - b.line), shownTodos = all.todos ? todos : todos.slice(0, TODOS);
  const word = periodWord(at, today, first), past = at.span === "week" ? "The week before" : "The month before";
  const moodDays = look.moods.reduce((sum, m) => sum + m.days, 0);
  const lastWritten = [...written].reverse().find((d) => d < at.from);
  const onTick = async (t: BackTodo, done: boolean) => {
    if (!tick) return;
    setProblem(null);
    setTicked((all) => (done ? [...all, t] : all.filter((x) => x.key !== t.key)));
    const why = await tick(t, done);
    if (why) { setProblem(why); setTicked((all) => (done ? all.filter((x) => x.key !== t.key) : [...all, t])); }
  };
  const keep = async () => { if (!save || busy) return; setBusy(true); try { await save(look); } finally { setBusy(false); } };
  return (
    <div ref={root} class="look">
      <div class="look-top" data-mini-region="journal/look-back" data-mini-region-label="Look back">
        <span class="look-walk">
          <IconButton icon="left" label={`Previous ${at.span}`} disabled={!earlier} onClick={() => setAt(periodBeside(at, -1, first))} />
          <IconButton icon="right" label={`Next ${at.span}`} disabled={!ahead} onClick={() => setAt(periodBeside(at, 1, first))} />
        </span>
        <h3 class="look-name" aria-live="polite">{word ?? periodName(at)}{word && <span>{periodName(at)}</span>}</h3>
        <Segmented<Span> kind="choice" label="How much to look back over" value={at.span} items={[{ value: "week", label: "Week" }, { value: "month", label: "Month" }]}
          onChange={(span) => {
            // A month opens at its last day that has come, and this month at this week, so the days on screen stay in it.
            const day = at.to > today ? today : at.to;
            setAt(periodOf(span, day, first));
          }} />
      </div>
      {!look.days ? (
        <div class="look-page look-none"><Empty icon="cal" title={at.from > today ? "These days are still to come" : "Nothing written in these days"} sub="What you write on a day shows here."
          action={lastWritten ? <Button size="sm" onClick={() => setAt(periodOf(at.span, lastWritten, first))}>Go to {periodName(periodOf(at.span, lastWritten, first))}</Button> : undefined} /></div>
      ) : (
        <div class="look-page">
          <section class="look-card look-sum" aria-label="What you wrote">
            <div class="look-figures">
              <p><b>{look.days.toLocaleString()}</b><span>{look.days === 1 ? "day written" : "days written"}</span></p>
              <p><b>{look.words.toLocaleString()}</b><span>{look.words === 1 ? "word" : "words"}</span></p>
              {look.done > 0 && <p><b>{look.done.toLocaleString()}</b><span>{look.done === 1 ? "to-do done" : "to-dos done"}</span></p>}
            </div>
            <Bars look={look} today={today} lit={lit} openDay={openDay} />
            {before.days > 0 && <p class="look-before">{past}: {says(before)}.</p>}
          </section>

          {moodDays > 0 && (
            <section class="look-card" aria-labelledby="look-felt">
              <h4 id="look-felt">How it felt</h4>
              <ul class="look-moods">
                {look.moods.map((m) => (
                  <li key={m.mood} data-mood={m.mood} style={{ flexGrow: m.days }}>
                    <span aria-hidden="true"><MoodFace mood={m.mood} size={24} /></span><span class="look-mood-name">{m.mood}</span><span class="look-mood-n">{count(m.days, "day")}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {look.cameUp.length > 0 && (
            <section class="look-card" aria-labelledby="look-came">
              <h4 id="look-came">What came up</h4>
              <ul class="look-topics">
                {look.cameUp.map((c) => (
                  <li key={`${c.kind}:${c.name}`}>
                    <button type="button" class="look-topic" aria-pressed={topic === c.name} title={`On ${count(c.days.length, "day")}`} onClick={() => setTopic(topic === c.name ? null : c.name)}>
                      {c.kind !== "word" && <Icon name={c.kind === "tag" ? "tag" : "note"} size={12} />}<span dir="auto">{c.kind === "tag" ? c.name.slice(1) : c.name}</span><span class="look-topic-n">{c.days.length}<span class="sr-only"> {c.days.length === 1 ? "day" : "days"}</span></span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {lines.length > 0 && (
            <section class="look-card" aria-labelledby="look-words">
              <div class="look-h"><h4 id="look-words">{chosen ? <>Days with “<span dir="auto">{chosen.kind === "tag" ? chosen.name.slice(1) : chosen.name}</span>”</> : "In your words"}</h4>
                {chosen && chosen.kind !== "word" && <Button size="sm" kind="ghost" onClick={() => (chosen.kind === "tag" ? openTag(chosen.name.slice(1)) : openTitle(chosen.name))}>{chosen.kind === "tag" ? "All notes with it" : "Open that note"}</Button>}
                {chosen && <Button size="sm" kind="ghost" onClick={() => setTopic(null)}>Show every day</Button>}
              </div>
              <ol class="look-lines">
                {shownLines.map((l) => (
                  <li key={l.day}>
                    <button type="button" class="look-line" aria-label={`${dayTitle(l.day)}${l.mood && l.text ? `, ${l.mood}` : ""}: ${l.text || (l.mood ?? "")}`} onClick={() => openDay(l.id, l.line)}>
                      <DateMark day={l.day} /><span class="look-said" dir="auto">{l.text || l.mood}</span>{l.mood && <span class="look-line-mood" aria-hidden="true"><MoodFace mood={l.mood} size={20} /></span>}
                    </button>
                  </li>
                ))}
              </ol>
              {lines.length > shownLines.length && <Button size="sm" kind="ghost" onClick={() => setAll((a) => ({ ...a, lines: true }))}>Show all {lines.length} days</Button>}
            </section>
          )}

          {todos.length > 0 && !chosen && (
            <section class="look-card" aria-labelledby="look-open">
              <h4 id="look-open">Still open</h4>
              {problem && <p class="look-problem" role="alert">{problem}</p>}
              <ul class="look-lines">
                {shownTodos.map((t) => {
                  const done = ticked.some((x) => x.key === t.key);
                  return (
                    <li key={t.key} class={`look-todo${done ? " done" : ""}`}>
                      {tick && <Checkbox checked={done} onChange={(v) => void onTick(t, v)} label={<span class="sr-only">{t.shown}</span>} />}
                      <button type="button" class="look-line" title={`Open ${dayTitle(t.day)}`} onClick={() => openDay(t.noteId, t.line)}><span class="look-said" dir="auto">{t.shown}</span>
                        <span class="look-when">{dateOf(t.day).toLocaleDateString(undefined, at.span === "week" ? { weekday: "long" } : { day: "numeric", month: "short" })}</span></button>
                    </li>
                  );
                })}
              </ul>
              {todos.length > shownTodos.length && <Button size="sm" kind="ghost" onClick={() => setAll((a) => ({ ...a, todos: true }))}>Show all {todos.length}</Button>}
            </section>
          )}

          {save && look.days > 0 && (
            <div class="look-keep">
              <Button kind={saved ? undefined : "primary"} icon="note" busy={busy} disabled={busy} onClick={() => void keep()}>{saved ? "Open the note you kept" : "Save as a note"}</Button>
              <p>{saved ? "You kept this one before." : "Makes a note of this, with a place to add what you want to remember."}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
