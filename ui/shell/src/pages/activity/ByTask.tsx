// The log by task: each job on one line with its strip of steps, opened in place to read what happened in order. The list view and
// this one show the same events, under the same search and filters; a step opens the same details sheet.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ActivityEvent } from "@mini/types";
import { Button, Icon, Pill, listStep, useAutoChunk } from "@mini/kit";
import { actorIcon, actorLabel, type AppNames } from "../common/actors";
import { appWords } from "../../state/askWords";
import { clock, dayHeading, fullTime, plural } from "../common/format";
import { AppIcon } from "../common/ui";
import { foldRepeats, isNews, resultView } from "./logic";
import { didWhat, isOpen, lengthOf, outcomeWords, standing, stripOf, toneOf, withOpen, type RunMark, type Story } from "./stories";
import "./stories.css";

/** A longer job shows its start, its end and every step that did not simply go through; the others come with a press. */
const STEPS_WHOLE = 12, STEPS_EACH_END = 3;
const APPS_SHOWN = 4;

export interface StoriesProps {
  stories: readonly Story[];
  names: AppNames;
  marks: ReadonlyMap<string, RunMark>;
  line: (e: ActivityEvent) => string;
  selected?: string;
  onStep: (id: string) => void;
  onOpenRun: (task: string) => void;
  hasMore: boolean;
  onEndReached: () => unknown;
  resetKey: string;
  empty: ComponentChildren;
  /** Events after this are new since the person last looked. */
  newFrom?: number;
  /** A job to open and bring into sight, by its run or one of its events; `n` changes with each ask. */
  reveal?: { key: string; n: number };
}

/** What is new since the person last looked (seen.ts), beside its time. */
export const NewDot = () => <span class="act-new"><span class="sr-only">New, </span></span>;

/** A job's name: what a run was asked, else who did it and where. */
export function storyTitle(s: Story, names: AppNames, marks: ReadonlyMap<string, RunMark>): string {
  if (s.task) return marks.get(s.task)?.title ?? (s.actor.kind === "agent" ? "A task for the agent" : `A task for ${actorLabel(s.actor, names)}`);
  const who = actorLabel(s.actor, names), app = s.appId ? names[s.appId] ?? appWords(s.appId) : undefined;
  return !app || app === who ? who : `${who} in ${app}`;
}

export function Stories({ stories, names, marks, line, selected, onStep, onOpenRun, hasMore, onEndReached, resetKey, empty, newFrom, reveal }: StoriesProps) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set());
  const list = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState(0);
  const at = reveal ? stories.findIndex((s) => s.task === reveal.key || s.events.some((e) => e.id === reveal.key)) : -1;
  const shownFor = useRef(0);
  useEffect(() => {
    const s = stories[at];
    if (!reveal || !s || shownFor.current === reveal.n) return;
    shownFor.current = reveal.n;
    if (s.events.length > 1) setOpen(withOpen(s, open, true));
    setCursor(at);
    requestAnimationFrame(() => { const head = heads()[at]; head?.scrollIntoView({ block: "center" }); head?.focus({ preventScroll: true }); });
  });
  const chunk = useAutoChunk(stories.length, { initial: 30, step: 30, minShown: Math.max(cursor, at) + 1, hasMoreRemote: hasMore, onEndReached, resetKey });
  if (!stories.length) return <>{empty}</>;
  const shown = stories.slice(0, chunk.shown), stop = Math.min(cursor, shown.length - 1);
  const heads = () => [...(list.current?.querySelectorAll<HTMLElement>("[data-story-head]") ?? [])];
  const onKey = (e: KeyboardEvent, s: Story, i: number) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const many = s.events.length > 1, on = isOpen(s, open);
    if (many && ((e.key === "ArrowRight" && !on) || (e.key === "ArrowLeft" && on))) { e.preventDefault(); setOpen(withOpen(s, open, !on)); return; }
    const to = listStep(e.key, i, shown.length);
    if (to === null) return;
    e.preventDefault();
    setCursor(to);
    heads()[to]?.focus();
  };
  const days: { day: string; from: number; of: Story[] }[] = [];
  shown.forEach((s, i) => { const day = dayHeading(s.to), last = days[days.length - 1]; if (last?.day === day) last.of.push(s); else days.push({ day, from: i, of: [s] }); });
  return (
    <div ref={list} class="act-stories">
      {days.map((d) => <section key={d.day} aria-label={d.day}>
        <h2 class="act-day">{d.day}</h2>
        <ul>
          {d.of.map((s, n) => {
            const i = d.from + n, first = s.events[0] as ActivityEvent;
            const key = s.task ?? (s.events[s.events.length - 1] as ActivityEvent).id;
            return <Job key={key} s={s} names={names} mark={s.task ? marks.get(s.task) : undefined} title={s.events.length > 1 || s.task ? storyTitle(s, names, marks) : line(first)} state={standing(s, marks)}
              line={line} on={isOpen(s, open)} whole={whole.has(key)} selected={selected} fresh={newFrom !== undefined && s.events.some((e) => isNews(e, newFrom))} tab={i === stop ? 0 : -1}
              onToggle={() => { if (s.events.length > 1) setOpen(withOpen(s, open, !isOpen(s, open))); else onStep(first.id); }}
              onFocus={() => setCursor(i)} onKey={(e) => onKey(e, s, i)} onWhole={() => setWhole(new Set(whole).add(key))} onStep={onStep} onOpenRun={onOpenRun} />;
          })}
        </ul>
      </section>)}
      {chunk.hasMore && <div ref={chunk.sentinelRef} aria-hidden="true" class="act-more" />}
    </div>
  );
}

interface JobProps { s: Story; names: AppNames; mark?: RunMark; title: string; state?: RunMark["state"]; line: (e: ActivityEvent) => string; on: boolean; whole: boolean; selected?: string; fresh: boolean; tab: number; onToggle: () => void; onFocus: () => void; onKey: (e: KeyboardEvent) => void; onWhole: () => void; onStep: (id: string) => void; onOpenRun: (task: string) => void }

function Job({ s, names, title, state, line, on, whole, selected, fresh, tab, onToggle, onFocus, onKey, onWhole, onStep, onOpenRun }: JobProps) {
  const many = s.events.length > 1, id = `act-job-${(s.task ?? s.events[s.events.length - 1]?.id ?? "").replace(/[^\w-]/g, "_")}`;
  const nameOf = (app: string) => names[app] ?? appWords(app);
  const did = didWhat(s.events, line), took = many ? lengthOf(s.to - s.from) : undefined;
  const who = many && !s.task ? undefined : [actorLabel(s.actor, names), !s.task && s.appId && nameOf(s.appId) !== actorLabel(s.actor, names) ? nameOf(s.appId) : undefined].filter(Boolean).join(" in ");
  const facts = [who, many ? plural(s.events.length, "step") : undefined, took].filter(Boolean).join(" · ");
  const agent = s.actor.kind === "agent" || s.actor.kind === "external", picture = !agent && s.appId;
  const outcome = many ? outcomeWords(s.counts) : [];
  const one = !many && s.events[0] ? resultView(s.events[0]) : undefined;
  const reached = s.task ? s.apps : [];
  return (
    <li class="act-job" data-open={on && many ? "" : undefined}>
      <button type="button" class="act-job-h" data-story-head="" data-ev={s.events[0]?.id} aria-expanded={many ? on : undefined} aria-controls={many && on ? id : undefined} aria-current={!many && s.events[0]?.id === selected ? "true" : undefined} tabIndex={tab} onClick={onToggle} onFocus={onFocus} onKeyDown={onKey}>
        <span class="act-job-ic" data-agent={agent ? "" : undefined}>{picture ? <AppIcon appId={s.appId} name={nameOf(s.appId as string)} size={32} /> : <Icon name={actorIcon(s.actor)} size={16} />}</span>
        <span class="act-job-t">
          <span class="act-job-name" title={title}>{title}</span>
          {facts && <span class="act-job-sub num">{facts}</span>}
        </span>
        <span class="act-job-end">
          {state === "going" ? <Pill kind="progress" dot>Working</Pill> : state === "waits" ? <Pill kind="warn">Waiting for you</Pill> : state === "stopped" ? <Pill>Stopped early</Pill> : null}
          {outcome.map((o) => <Pill key={o.tone} kind={o.tone === "failed" ? "danger" : o.tone === "denied" ? "warn" : "neutral"}>{o.text}</Pill>)}
          {one && one.kind !== "ok" && <Pill kind={one.kind}>{one.text}</Pill>}
          {reached.length > 0 && <span class="act-job-apps" title={reached.map(nameOf).join(", ")}><span class="sr-only">In {reached.map(nameOf).join(", ")}</span>{reached.slice(0, APPS_SHOWN).map((a) => <AppIcon key={a} appId={a} name={nameOf(a)} size={18} />)}{reached.length > APPS_SHOWN && <span class="num" aria-hidden="true">+{reached.length - APPS_SHOWN}</span>}</span>}
          <span class="act-job-when num" title={fullTime(s.to)}>{fresh && <NewDot />}{clock(s.to)}</span>
          <span class="act-job-go" data-off={many ? undefined : ""}><Icon name="right" size={14} /></span>
        </span>
        {many && <span class="act-strip" aria-hidden="true">{stripOf(s.events).map((t, i) => <i key={i} data-tone={t} />)}</span>}
        {many && !on && <span class="act-job-did">{did.shown.map((x, i) => <span key={x.line}>{i > 0 && <span class="sep" aria-hidden="true">·</span>}{x.line}{x.times > 1 && <span class="num muted"> {x.times} times</span>}</span>)}{did.more > 0 && <span class="muted"><span class="sep" aria-hidden="true">·</span>{did.more} more</span>}</span>}
      </button>
      {many && on && <Steps id={id} s={s} title={title} names={names} line={line} whole={whole} selected={selected} onWhole={onWhole} onStep={onStep} onOpenRun={onOpenRun} />}
    </li>
  );
}

/** The steps of a long job, with each stretch of three or more that simply went through, away from both ends, as one gap. */
function withGaps(steps: readonly ActivityEvent[]): (ActivityEvent | ActivityEvent[])[] {
  const out: (ActivityEvent | ActivityEvent[])[] = [];
  let gap: ActivityEvent[] = [];
  const close = () => { if (gap.length > 2) out.push(gap); else out.push(...gap); gap = []; };
  steps.forEach((e, i) => {
    if (i >= STEPS_EACH_END && i < steps.length - STEPS_EACH_END && toneOf(e) === "ok") { gap.push(e); return; }
    close();
    out.push(e);
  });
  close();
  return out;
}

function Steps({ id, s, title, names, line, whole, selected, onWhole, onStep, onOpenRun }: { id: string; s: Story; title: string; names: AppNames; line: (e: ActivityEvent) => string; whole: boolean; selected?: string; onWhole: () => void; onStep: (id: string) => void; onOpenRun: (task: string) => void }) {
  const { rows, repeats } = foldRepeats(s.events, line);
  const steps = [...rows].reverse(), cut = !whole && steps.length > STEPS_WHOLE;
  const several = s.apps.length > 1;
  const step = (e: ActivityEvent) => {
    const tone = toneOf(e), again = repeats.get(e.id), r = resultView(e);
    return (
      <li key={e.id} data-tone={tone}>
        <button type="button" class="act-step" data-ev={e.id} aria-current={e.id === selected ? "true" : undefined} onClick={() => onStep(e.id)}>
          <span class="act-step-dot" aria-hidden="true">{tone === "ok" ? null : <Icon name={tone === "asked" ? "user" : tone === "denied" ? "lock" : "warn"} size={10} />}</span>
          <span class="act-step-t">{line(e)}{again && <span class="num muted"> {again.times} times</span>}</span>
          {several && e.appId && <span class="act-step-app">{names[e.appId] ?? appWords(e.appId)}</span>}
          {(tone !== "ok" || e.detail?.decision !== undefined) && <span class="act-step-r" data-tone={tone}>{r.text}</span>}
          <span class="num muted act-step-when" title={fullTime(e.at)}>{clock(again ? again.since : e.at)}</span>
        </button>
      </li>
    );
  };
  return (
    <div id={id} class="act-steps">
      <ol aria-label={`Steps of ${title}`}>
        {cut ? withGaps(steps).map((x) => (Array.isArray(x)
          ? <li key={`gap ${x[0]?.id}`} class="act-between"><Button size="sm" kind="ghost" icon="more" onClick={onWhole}>Show {x.length} more steps</Button></li>
          : step(x))) : steps.map(step)}
      </ol>
      {s.task && <div class="act-steps-end"><Button size="sm" icon="agent" onClick={() => onOpenRun(s.task as string)}>Open run</Button></div>}
    </div>
  );
}
