// One hour being worked on: what it is for, what done looks like and the time that is left, with steps to tick off, notes as they come
// and a line for a thought that belongs to later. Focus keeps the time (useWork.ts); finishing leads to the close-out, filled in from here.
import { Button, IconButton, Segmented, useMakesRoom } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Row } from "../core";
import { categoryName } from "../core";
import type { DayEvent } from "../day/read";
import { focusSoon } from "../focusSoon";
import { MoreMenu, type MoreItem } from "../MoreMenu";
import { clockWord, dayWord } from "../planTimes";
import { ProjectTag } from "../projects/parts";
import { useProjects } from "../projects/useProjects";
import { isTyping } from "../shortcuts";
import { dayOf } from "../todayGlanceModel";
import { Dial } from "./Dial";
import { Steps } from "./Steps";
import { useJot } from "./useJot";
import { useSpent, type Work } from "./useWork";
import { clockLeft, FULL, isOn, LEAST, leftOf, lengthNow, minutesWord, MORE, MOST, type Next, nextAfter, NOTES_MAX, runsInto, shortTime } from "./workModel";
import "./work.css";

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const at = (ms: number) => { const d = new Date(ms); return clockWord(`${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`); };
/** The time, each second while the page is in view. */
function useSecond(on: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { setNow(Date.now()); if (!on) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [on]);
  return now;
}

export function WorkPage({ hour, work, hours, events, place, onBack, backTo, onClose, onStart, onGoal, onThought, saved }: {
  hour: Row; work: Work; hours: Row[]; /** What is on the day's schedule. */ events: readonly DayEvent[]; place: string | undefined; backTo: string; onBack: () => void;
  /** On to the close-out. */ onClose: () => void;
  /** Starts the time for this hour, over a block that is on for something else once the person said so. */ onStart: (minutes: number, over: boolean) => void;
  onGoal: (words: string) => Promise<boolean>; /** To the backlog. */ onThought: (words: string) => Promise<boolean>; saved: () => void;
}) {
  const { timer, here } = work, mine = timer?.hourId === hour.id ? timer : null, state = mine?.state, on = state === "running" || state === "paused", other = !mine && isOn(timer) ? timer : null;
  const now = useSecond(on || !!other), left = mine ? leftOf(mine, now) : 0, running = state === "running", name = text(hour.intention) || "This hour";
  const jot = useJot(hour, place, saved), { of } = useProjects(), project = of(hour), spent = useSpent(hour.id, `${mine?.state} ${mine?.as.endsAt}`);
  const next = nextAfter(hour.id, hours, events, now), fits = lengthNow(next, now), [length, setLength] = useState<number | null>(null), minutes = length ?? fits;
  const [thought, setThought] = useState(""), [adding, setAdding] = useState(false), [goal, setGoal] = useState(text(hour.expectedOutput)), [closing, setClosing] = useState(false);
  const page = useRef<HTMLDivElement>(null), main = useRef<HTMLElement>(null), stage = on ? "on" : state === "over" || state === "finished" ? "over" : "ready";
  useMakesRoom(main, stage);
  // The keyboard starts on the main button of what is on show, and stays with the page when that button goes.
  useEffect(() => { focusSoon(() => page.current?.querySelector<HTMLElement>("[data-main] button, button[data-main]")); }, [stage]);
  useEffect(() => { document.activeElement instanceof HTMLElement && !page.current?.contains(document.activeElement) && document.activeElement.blur(); focusSoon(() => page.current?.querySelector<HTMLElement>("[data-main] button")); }, []);

  /** What was written is kept before the close-out reads it. */
  const finish = async () => {
    if (closing) return;
    setClosing(true);
    const kept = await jot.flush();
    if (kept && (!on || await work.change("finish"))) onClose(); else setClosing(false);
  };
  const pause = () => void work.change(running ? "pause" : "resume");
  const more = (n: number) => void (on ? work.change("more", { minutes: n }) : onStart(Math.max(LEAST, n), false));
  const canMore = !!mine && mine.minutes + MORE <= MOST;
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = e => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || isTyping(e.target) || document.querySelector("dialog[open], [role=dialog], [role=menu]")) return;
    const press: Record<string, (() => void) | undefined> = {
      p: on ? pause : undefined, f: stage === "ready" ? undefined : () => void finish(), "+": on && canMore ? () => more(MORE) : undefined, escape: onBack,
      s: () => document.getElementById("wk-step")?.focus(), n: () => document.getElementById("wk-notes")?.focus(), t: () => document.getElementById("wk-thought")?.focus(),
    };
    const run = press[e.key.toLowerCase()];
    if (run) { e.preventDefault(); run(); }
  };
  useEffect(() => { const h = (e: KeyboardEvent) => keys.current(e); window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, []);

  const into = running && mine ? runsInto(next, mine.endsAt) : stage === "ready" ? runsInto(next, now + minutes * 60_000) : null;
  const starts = (n: Next) => { const m = Math.round((n.at - now) / 60_000); return m <= 90 ? `in ${minutesWord(Math.max(1, m))}` : `at ${at(n.at)}`; };
  const menu: MoreItem[] = on && mine ? [
    ...([15, 30].filter(n => mine.minutes + n <= MOST).map(n => ({ label: `${n} more minutes`, onSelect: () => more(n) }))),
    ...(running && next && next.at - now > 60_000 && Math.abs(next.at - mine.endsAt) > 60_000 && mine.minutes + (next.at - mine.endsAt) / 60_000 <= MOST ? [{ label: `End at ${at(next.at)}`, sub: `When “${next.name}” starts`, onSelect: () => void work.change("more", { endsAt: new Date(next.at).toISOString() }) }] : []),
    { label: "Stop without counting", sub: "Your steps and notes stay", danger: true, onSelect: () => void work.change("stop") },
  ] : [];
  const lengths = [...new Set([25, 45, FULL, ...(fits < FULL ? [fits] : [])])].filter(n => n >= LEAST).sort((a, b) => a - b);
  const sofar = spent && spent.minutes > 0 ? `You have worked on this for ${shortTime(spent.minutes)}${spent.times > 1 ? `, in ${spent.times} parts` : ""}.` : "";
  const setAside = async () => {
    const words = thought.trim();
    if (!words || adding) return;
    setAdding(true);
    // What was typed meanwhile is the next thought.
    if (await onThought(words)) setThought(now => (now === thought ? "" : now));
    setAdding(false);
    document.getElementById("wk-thought")?.focus();
  };

  return <div ref={page} class={`wk mini-tone is-${stage}`} data-tone={project?.color}>
    <div class="rv-top"><Button size="sm" kind="ghost" icon="left" onClick={onBack}>Back to {backTo}</Button></div>
    <section ref={main} class="wk-hero" aria-labelledby="wk-name">
      <div class="wk-what">
        <p class="wk-when">{stage === "on" ? (running ? "Working on it now" : "Paused") : stage === "over" ? (mine?.state === "over" ? "Time is up" : "Finished") : `${dayWord(text(hour.date), dayOf(new Date(now)))} ${clockWord(hour.startTime)}`}</p>
        <h2 id="wk-name" dir="auto">{name}</h2>
        <p class="wk-of quiet">{categoryName(hour.category)}<ProjectTag row={hour}/></p>
        <label class="wk-goal"><span>What done looks like</span>
          <input value={goal} dir="auto" placeholder="Say it in a few words" onInput={e => setGoal(e.currentTarget.value)} onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setGoal(text(hour.expectedOutput)); e.currentTarget.blur(); } }}
            onBlur={() => { if (goal.trim() !== text(hour.expectedOutput)) void onGoal(goal.trim()); }}/></label>
      </div>
      <div class="wk-time">
        {stage === "on" && mine && <Dial left={left} total={mine.minutes * 60_000} paused={!running} words={clockLeft(left)} under={running ? `until ${at(mine.endsAt)}` : "paused"}/>}
        {stage === "over" && <Dial left={0} total={1} paused={false} words={spent ? shortTime(spent.minutes) : "Done"} under={mine?.state === "over" ? "time is up" : "worked on it"}/>}
        {stage === "ready" && here !== false && <div class="wk-length"><Segmented<string> kind="choice" label="How long" items={lengths.map(n => ({ value: String(n), label: n === fits && next && fits < FULL ? `Until ${at(next.at)}` : `${n} min` }))} value={String(minutes)} onChange={v => setLength(Number(v))}/></div>}
        <div class="wk-acts" data-main="">
          {stage === "on" && <><Button kind="primary" disabled={closing || work.busy} onClick={() => void finish()}>Finish</Button><Button icon={running ? "pause" : "play"} disabled={work.busy} onClick={pause}>{running ? "Pause" : "Go on"}</Button>{canMore && <Button disabled={work.busy} onClick={() => more(MORE)}>{MORE} more minutes</Button>}<MoreMenu label="More about the time" items={menu}/></>}
          {stage === "over" && <><Button kind="primary" disabled={closing} onClick={() => void finish()}>Close out</Button><Button disabled={work.busy} onClick={() => more(LEAST)}>{LEAST} more minutes</Button></>}
          {stage === "ready" && here !== false && <Button kind="primary" icon="play" disabled={work.busy} onClick={() => onStart(minutes, !!other)}>{other ? "Finish that and start this" : "Start"}</Button>}
          {stage === "ready" && here === false && <Button kind="primary" disabled={closing} onClick={() => void finish()}>Close out</Button>}
        </div>
        <p class="wk-note quiet" role="status">{[
          work.problem || (here === false ? "Focus keeps the time, and it is not here. Your steps and notes work without it." : ""),
          other ? `Focus is on “${other.title || "another block"}”, with ${minutesWord(Math.max(1, Math.ceil(leftOf(other, now) / 60_000)))} left.` : "",
          into ? `“${into.name}” starts ${starts(into)}${stage === "on" ? ", before this ends" : ""}.` : "",
          stage === "ready" ? sofar : "",
        ].filter(Boolean).join(" ")}</p>
      </div>
    </section>
    <div class="wk-cols">
      <Steps steps={jot.steps} onChange={(steps, soon) => jot.write({ steps }, soon)}/>
      <section class="wk-notes"><div class="card-head"><h2><label for="wk-notes">Notes</label></h2><span class="quiet" role="status">{jot.state === "saving" ? "Saving…" : jot.state === "saved" ? "Saved" : ""}</span></div>
        <textarea id="wk-notes" value={jot.notes} maxLength={NOTES_MAX} dir="auto" placeholder="What you find out, decide or want to remember" onInput={e => jot.write({ notes: e.currentTarget.value })} onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); e.currentTarget.blur(); } }}/>
        {jot.problem && <p class="error" role="alert">This could not be saved. {jot.problem} Your words are still here. <button type="button" onClick={() => void jot.flush()}>Try again</button></p>}
      </section>
    </div>
    <section class="wk-later"><form onSubmit={e => { e.preventDefault(); void setAside(); }}>
      <label for="wk-thought">A thought for later</label>
      <div><input id="wk-thought" value={thought} maxLength={200} dir="auto" placeholder="It goes to the backlog, and you go on" onInput={e => setThought(e.currentTarget.value)} onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); e.currentTarget.blur(); } }}/>
        <IconButton icon="plus" label="Put it in the backlog" disabled={!thought.trim() || adding} onClick={() => void setAside()}/></div>
    </form></section>
  </div>;
}
