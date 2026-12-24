// The thread of a repeating event, in its dialog under what to talk about (earlier.ts, Labs): one line that says what last time came to,
// and, opened, the earlier dates with what was decided and what was to happen next. One press talks about something again.
import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Icon } from "@mini/kit";
import { dueSaid, type NextStep } from "./cameOfIt";
import { EARLIER_SHOWN, againText, earlierSaid, isHere, type Earlier } from "./earlier";
import type { Person } from "./model";
import { cut, type TalkPoint } from "./talk";

export interface EarlierTimesProps {
  times: readonly Earlier[];
  me: Person;
  /** What is on the list of this time. */
  points: readonly TalkPoint[];
  /** Puts a line on that list, or brings a point there; undefined when nothing can be added any more. */
  onAgain?: ((what: { text: string } | { point: TalkPoint; start: number }) => Promise<void>) | undefined;
  openTask: (task: string) => void;
}

const dayOf = (at: number): string => new Date(at).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

export function EarlierTimes({ times, me, points, onAgain, openTask }: EarlierTimesProps) {
  const id = useId(), live = useRef(true), root = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false), [most, setMost] = useState(EARLIER_SHOWN);
  const [busy, setBusy] = useState<string | null>(null), [problem, setProblem] = useState<string | null>(null), [said, setSaid] = useState("");
  /** The first of the dates that "Show more" brought takes the focus, since the button may be gone. */
  const moreFrom = useRef<number | null>(null);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useLayoutEffect(() => {
    if (moreFrom.current === null) return;
    root.current?.querySelectorAll<HTMLElement>(".ear-day")[moreFrom.current]?.focus();
    moreFrom.current = null;
  }, [most]);
  const latest = times[0];
  if (!latest) return null;
  const again = async (key: string, words: string, what: { text: string } | { point: TalkPoint; start: number }) => {
    if (busy || !onAgain) return;
    setBusy(key);
    setProblem(null);
    setSaid("");
    try {
      await onAgain(what);
      if (live.current) { setSaid(`“${cut(words, 60)}” is on the list for this time.`); root.current?.querySelector<HTMLElement>(".ear-toggle")?.focus(); }
    } catch (e) { if (live.current) setProblem(`That was not added. ${e instanceof Error ? e.message : String(e)}`); }
    finally { if (live.current) setBusy(null); }
  };
  const againButton = (key: string, words: string, text: string, what: { text: string } | { point: TalkPoint; start: number }) =>
    !onAgain ? null : isHere(text, points) ? <span class="ear-here"><Icon name="check" size={11} /> On the list for this time</span>
      : <Button type="button" size="sm" kind="ghost" busy={busy === key} label={`Talk about “${cut(words, 60)}” again`} onClick={() => void again(key, words, what)}>Talk about it again</Button>;
  const stepWho = (s: NextStep) => `${s.who.id === me.id ? "You" : s.who.name}${s.done ? ", done" : s.due ? `, by ${dueSaid(s.due)}` : ""}`;
  return (
    <section ref={root} class="who earlier" aria-labelledby={id}>
      <button type="button" class="ear-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={open ? "down" : "right"} size={12} />
        <span id={id} class="ear-name">Earlier</span>
        {!open && <span class="ear-sum">{dayOf(latest.start)}: {earlierSaid(latest)}</span>}
      </button>
      {open && (
        <ol class="ear-list">
          {times.slice(0, most).map((e) => (
            <li key={`${e.event}@${e.day}`} class="ear-time">
              <h4 class="ear-day" tabIndex={-1}>{dayOf(e.start)}</h4>
              {e.decided.length > 0 && <ul class="ear-lines" aria-label="Decided">
                {e.decided.map((d) => <li key={d.id} class="ear-line"><span class="ear-mark"><Icon name="check" size={12} /></span><span class="ear-words"><bdi>{d.text}</bdi>{d.about && <span class="ear-of">On “{cut(d.about, 80)}”</span>}</span></li>)}
              </ul>}
              {e.steps.length > 0 && <ul class="ear-lines" aria-label="Next steps">
                {e.steps.map((s) => {
                  const task = s.task?.state === "made" ? s.task.id : null;
                  return <li key={s.id} class="ear-line"><span class="ear-mark"><Icon name={s.done ? "check" : "right"} size={12} /></span><span class="ear-words"><bdi>{s.text}</bdi><span class="ear-of"><bdi>{stepWho(s)}</bdi></span></span>
                    {task !== null ? <Button type="button" size="sm" kind="ghost" label={`Open the task “${cut(s.text, 60)}”`} onClick={() => openTask(task)}>Open task</Button> : !s.done && againButton(s.id, s.text, againText(s), { text: againText(s) })}</li>;
                })}
              </ul>}
              {e.open.length > 0 && <ul class="ear-lines" aria-label="Not talked about">
                {e.open.map((p) => <li key={p.id} class="ear-line"><span class="ear-mark"><Icon name="list" size={12} /></span><span class="ear-words"><bdi>{p.text}</bdi><span class="ear-of">Not talked about</span></span>{againButton(p.id, p.text, p.text, { point: p, start: e.start })}</li>)}
              </ul>}
            </li>
          ))}
        </ol>
      )}
      {open && times.length > most && <Button type="button" size="sm" kind="ghost" class="ear-more" onClick={() => { moreFrom.current = most; setMost(most + EARLIER_SHOWN); }}>Show {Math.min(EARLIER_SHOWN, times.length - most)} more</Button>}
      <p class={said ? "who-say" : "sr-only"} role="status">{said}</p>
      {problem && <ErrorNote error={problem} />}
    </section>
  );
}
