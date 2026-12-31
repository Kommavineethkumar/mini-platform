// One countdown, large: its picture, the time to it or since it, how far along it is, and what is on the way.
import { Button, Checkbox, IconButton, MenuItem, MenuSep, Popover, RollingFigures } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { CoverArt } from "./Cover";
import { CoverDialog, StepDialog, type CoverPick } from "./PageDialogs";
import { TONES, type Fields, type Row, type Step } from "./core";
import { dateText, localDay } from "./days";
import { AgainDialog, RunsPart } from "./EachTime";
import { momentText, RemindDialog } from "./RemindDialog";
import { standingOf } from "./runs";
import { alongOf, clockParts, inOtherWords, marksOf, momentFor, type Mark } from "./way";

const MENU = 220;
const pad = (n: number): string => String(n).padStart(2, "0");
/** The time now, every second while this is in sight and there is something to count by it. */
function useSeconds(on: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!on) return; setNow(Date.now()); return mini.activeInterval(() => setNow(Date.now()), 1000, { resume: "always" }); }, [on]);
  return now;
}

/** Days, hours, minutes and seconds, each in a box of its own. A screen reader hears the line under the name instead.
 *  `until`: it counts down, and at zero what is given takes its place: it would count up again, and look like time that is left. */
function Clock({ to, until }: { to: number; until?: ComponentChildren }) {
  const now = useSeconds(true), { days, hours, minutes, seconds } = clockParts(to - now);
  const cell = (n: string, unit: string) => <span class="cd-cell"><b><RollingFigures text={n} /></b><span>{unit}</span></span>;
  if (until && now >= to) return <>{until}</>;
  return <div class="cd-clock" aria-hidden="true">{days > 0 && cell(String(days), days === 1 ? "day" : "days")}{cell(pad(hours), "hours")}{cell(pad(minutes), "minutes")}{cell(pad(seconds), "seconds")}</div>;
}

export function CountdownPage({ row, onBack, onEdit, onDelete, onHistory, steps: undoRedo, onSchedule, onCopy, onTick, onSave, onAgain, onSay }: { /** What changed in it, and the way back. */ onHistory: () => void; /** Undo and redo, beside Edit. */ steps: ComponentChildren; row: Row; onBack: () => void; onEdit: () => void; onDelete: () => void; /** Left out for a day that is over. */ onSchedule?: () => void; onCopy: () => void; /** Says that something is done. */ onSay: (text: string) => void; /** Ticks one step, or opens it again. */ onTick: (step: string, done: boolean) => Promise<void>; /** Changes some of it; `told` says what was done, or nothing where the press shows it. */ onSave: (f: Fields, told?: string) => Promise<void>; /** Starts what counts up again from a day. */ onAgain: (on: string, note: string) => Promise<void> }) {
  const today = localDay(Date.now()), moment = momentFor(row), along = alongOf(row, today, Date.now()), marks = marksOf(row, today), words = inOtherWords(row, today), here = row.day === today && row.group !== "passed";
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), [open, setOpen] = useState<"cover" | "again" | "remind" | { step?: Step } | null>(null);
  /** Steps that were ticked and are still on their way to the store. */
  const [ticked, setTicked] = useState<ReadonlyMap<string, boolean>>(new Map());
  const presses = useRef(0), last = useRef(new Map<string, number>()), queue = useRef(Promise.resolve());
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus({ preventScroll: true }), [row.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !e.repeat && !(e.target as HTMLElement | null)?.closest?.("input:not([type=checkbox]), textarea, [role=dialog]")) { e.preventDefault(); onBack(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack]);
  const steps = row.steps ?? [], pick = (run: () => void) => () => { setMenu(null); run(); };
  /** Shown at once, and until it is kept: a second press on the same step is then the one that counts. */
  const tick = (s: Step, done: boolean) => {
    const press = ++presses.current;
    last.current.set(s.id, press);
    setTicked((t) => new Map(t).set(s.id, done));
    // One after another, so that they are kept in the order they were pressed.
    queue.current = queue.current.then(() => onTick(s.id, done)).then(() => { if (last.current.get(s.id) === press) setTicked((t) => new Map([...t].filter(([id]) => id !== s.id))); });
  };
  const isDone = (s: Step) => ticked.get(s.id) ?? !!s.done, did = steps.filter(isDone).length;
  const says = row.group === "since" ? `Since ${dateText(row.date, today)}` : row.when, counts = here && !moment ? "Today" : row.count;
  // On its first day there is nothing to keep yet.
  const again = row.group === "since" && row.date < today, standing = row.group === "since" ? standingOf(row, today) : null;
  const mark = (m: Mark) => (
    <li key={m.key} class="cd-mark" data-past={(m.step ? isDone(m.step) : m.past) ? "" : undefined} data-goal={m.goal ? "" : undefined} data-step={m.step ? "" : undefined} data-late={m.step && !isDone(m.step) && m.day && m.day < today ? "" : undefined}>
      {m.step ? <>
        <Checkbox checked={isDone(m.step)} onChange={(on) => tick(m.step as Step, on)} label={m.text} sub={m.day ? `${dateText(m.day, today)}${m.day < today && !isDone(m.step) ? " · that day has been" : ""}` : undefined} />
        <IconButton icon="edit" label={`Change step: ${m.text}`} haspopup="dialog" onClick={() => setOpen({ step: m.step })} />
      </> : <><span class="cd-node" aria-hidden="true" /><span class="cd-mark-text">{m.text}{m.past && !m.goal && <span class="sr-only">, reached</span>}</span>{m.day && <span class="cd-mark-day">{dateText(m.day, today)}</span>}</>}
    </li>
  );
  return (
    <article class="cd-page" data-peer-hue={TONES.find((t) => t.id === row.tone)?.hue}>
      <header class="cd-bar"><IconButton icon="left" label="All countdowns" onClick={onBack} /><span class="cd-gap" />{undoRedo}<Button icon="edit" haspopup="dialog" onClick={onEdit}>Edit</Button><IconButton icon="more" label="More" haspopup="menu" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - MENU, y: r.bottom + 4 }); }} /></header>
      <div class="cd-cover"><CoverArt row={row} today={here} /><Button size="sm" icon="image" haspopup="dialog" onClick={() => setOpen("cover")}>Change cover</Button></div>
      <section class="cd-hero mini-home-card" aria-labelledby="cd-title">
        <h2 ref={title} id="cd-title" class="cd-title" tabIndex={-1}>{row.name}</h2>
        <p class="cd-says">{says}</p>
        <p class="sr-only">{row.text}</p>
        {moment ? <Clock to={moment} {...(row.group === "coming" ? { until: <p class="cd-figure" aria-hidden="true"><b>{row.day > today ? "Now" : "Today"}</b></p> } : {})} /> : <p class="cd-figure" aria-hidden="true"><b><RollingFigures text={counts} /></b>{counts !== "Today" && row.unit && <span>{row.unit}{row.group === "coming" ? " to go" : ""}</span>}</p>}
        {along && <div class="cd-along">
          <div class="cd-track" aria-hidden="true"><span style={{ width: `${Math.round(along.part * 1000) / 10}%` }} /></div>
          <p><span>{row.group === "since" ? `${Math.round(along.part * 100)}% of the way to ${along.next}` : `${Math.round(along.part * 100)}% of the way`}</span><span>{row.group === "since" ? dateText(along.to, today) : `Since ${dateText(along.from, today)}`}</span></p>
        </div>}
        {words.length > 0 && <ul class="cd-words" aria-label="In other words">{words.map((w) => <li key={w}>{w}</li>)}</ul>}
        {row.group !== "passed" && <div class="cd-again"><Button icon="bell" haspopup="dialog" onClick={() => setOpen("remind")}>Remind me</Button>{again && <Button icon="refresh" haspopup="dialog" onClick={() => setOpen("again")}>Start again</Button>}{standing && <span class="muted">{standing.line}</span>}</div>}
        {row.note && <p class="cd-full-note">{row.note}</p>}
      </section>
      <section aria-labelledby="cd-way">
        <header class="cd-way-head"><h2 id="cd-way" class="mini-home-label">{row.group === "since" ? "Milestones" : "On the way"}</h2>{steps.length > 0 && <span class="muted num">{`${did} of ${steps.length} done`}</span>}<span class="cd-gap" /><Button size="sm" kind="ghost" icon="plus" haspopup="dialog" onClick={() => setOpen({})}>Add step</Button></header>
        <ul class="cd-way mini-home-list">{marks.map(mark)}</ul>
      </section>
      {row.group === "since" && <RunsPart row={row} onRemove={(r, runs) => void onSave({ runs }, `Taken away: ${dateText(r.from, today)}`)} />}
      {menu && <Popover x={menu.x} y={menu.y} width={MENU} label="More" onClose={() => setMenu(null)}>
        {onSchedule && <MenuItem icon="cal" onClick={pick(onSchedule)}>Add to Schedule…</MenuItem>}
        <MenuItem icon="copy" onClick={pick(onCopy)}>Copy as text</MenuItem>
        <MenuItem icon="history" onClick={pick(onHistory)}>History…</MenuItem>
        <MenuSep />
        <MenuItem icon="trash" danger onClick={pick(onDelete)}>Delete</MenuItem>
      </Popover>}
      {open === "cover" && <CoverDialog row={row} onClose={() => setOpen(null)} onPick={async (p: CoverPick) => { await onSave(p, "Changed the cover"); setOpen(null); }} />}
      {open === "again" && <AgainDialog row={row} onClose={() => setOpen(null)} onAgain={async (on, note) => { await onAgain(on, note); setOpen(null); }} />}
      {open === "remind" && <RemindDialog row={row} onClose={() => setOpen(null)} onSet={({ at, count }) => { setOpen(null); onSay(count === 1 ? `Reminder set for ${momentText(at, today)}` : `${count} reminders set, the first for ${momentText(at, today)}`); }} />}
      {open && open !== "cover" && open !== "again" && open !== "remind" && <StepDialog step={open.step} last={row.group === "coming" ? row.day : undefined} onClose={() => setOpen(null)}
        onSave={async (s) => { const was = open.step; await onSave({ steps: was ? steps.map((x) => (x.id === was.id ? { ...x, ...s } : x)) : [...steps, { id: `s${Date.now().toString(36)}`, ...s }] }, `${was ? "Saved" : "Added"}: ${s.text}`); setOpen(null); }}
        {...(open.step ? { onDelete: async () => { const was = open.step as Step; await onSave({ steps: steps.filter((x) => x.id !== was.id) }, `Deleted: ${was.text}`); setOpen(null); } } : {})} />}
    </article>
  );
}
