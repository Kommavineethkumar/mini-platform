// "Set up my week" (../setUpWeek.ts): one sheet with a few ready-made routines that fit what is here. Each is a tick with a sentence and
// when it runs; one press more shows the time to change, what it reads and writes, when it tells, and a preview with what is there now.
// "Turn on 3" makes them one after the other with the action that makes any routine (`recipes.routine.create.v1`; one that something
// starts goes the way its own sheet keeps it), says which were made and which not, and why, with one Undo for all of them.
import { Button, Checkbox, Icon, LinkButton, Select, Sheet, Skeleton, Waiting } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Recipe, type Routine, type ScheduleForm, deviceTzOffset, deviceZone, newId, nextRuns, resolveInputs, validateSchedule, zoneOffsetAt } from "../core";
import { whenArgs } from "../offer";
import type { Start } from "../ready/starts";
import { inWords, scheduleWords, startWords } from "../routineWords";
import { type Line, SET_UP_SAYS, SET_UP_TITLE, already, candidates, chooseWeek, touches } from "../setUpWeek";
import { type TellHow, tellChoices } from "../tellWhen";
import type { When } from "../when";
import { type ActionInfo, type RoutineRow, api, explain } from "./api";
import { initialValues } from "./Detail";
import { focusFell, useFocusBack } from "./focus";
import { OnlyMe } from "./OnlyMe";
import { PausedNote, startsFrom } from "./PauseAll";
import { PracticePanel, usePractice } from "./Practice";
import { ScheduleFields, useScheduleFields } from "./scheduleFields";
import { useLab } from "./useLab";
import { useWhenTry } from "./WhenTry";

/** The way to it: above the recipes to start with, and among what a search finds. */
export function SetUpRow({ tabIndex, onOpen }: { /** In the gallery it is a cell of the grid. */ tabIndex?: number; onOpen: () => void }) {
  const cell = tabIndex === undefined ? {} : { "data-grid-cell": true, "data-grid-focus": true, tabIndex };
  return (
    <button type="button" class="pk-row sw-open" {...cell} onClick={onOpen}>
      <Icon name="cal" size={16} />
      <span class="pk-what"><span class="pk-t">{SET_UP_TITLE}</span><span class="pk-d">{SET_UP_SAYS}</span></span>
      <Icon name="right" size={14} />
    </button>
  );
}

interface Choice extends Line<RoutineRow> { form: ScheduleForm }
interface Outcome { id: string; title: string; /** When it runs first, in words. */ next?: string; /** Takes it back. */ back?: () => Promise<unknown>; why?: string }

const tzOf = (f: ScheduleForm): number => (f.timeZone ? zoneOffsetAt(f.timeZone, Date.now()) : deviceTzOffset());
const whenOf = (c: Choice): string => (c.start ? startWords({ schedule: { kind: "event" }, when: c.start.when as When }) : scheduleWords(c.form));
const plural = (n: number): string => `${n} ${n === 1 ? "routine" : "routines"}`;

/** Make one of them. Answers how to take it back, leaving nothing. */
async function make(c: Choice, recipes: readonly Recipe[]): Promise<Pick<Outcome, "next" | "back">> {
  const inputs = resolveInputs(c.recipe, initialValues(c.recipe));
  if (c.start) {
    const now = Date.now(), unkeep = recipes.some((r) => r.id === c.recipe.id) ? null : await api.keepNew(c.recipe);
    const r: Routine = { id: newId("rt", now), recipeId: c.recipe.id, label: c.title, inputs: {}, schedule: { kind: "event" }, when: c.start.when as When, eventInputs: c.start.eventInputs, tzOffsetMinutes: deviceTzOffset(), notify: c.tell, allow: [], enabled: true, createdAt: now, updatedAt: now };
    try { await api.saveRoutine(r); } catch (e) { await unkeep?.().catch(() => undefined); throw e; }
    return { next: startWords(r), back: async () => { await api.removeRoutine(r.id); await unkeep?.(); } };
  }
  const tz = tzOf(c.form);
  const { routine, undo } = await mini.call<{ routine: Routine; undo?: { action: string; input: unknown } }>("recipes.routine.create.v1", {
    recipeId: c.recipe.id, label: c.title, inputs, notify: c.tell, ...whenArgs(c.form), tzOffsetMinutes: tz, ...(c.form.timeZone ? { timeZone: c.form.timeZone } : {}),
  });
  const next = nextRuns(routine.schedule, routine.tzOffsetMinutes, startsFrom(), 1)[0];
  return { next: next === undefined ? scheduleWords(c.form) : `First run ${inWords(next, tz, Date.now(), c.form.timeZone)}`, back: () => (undo ? mini.call(undo.action, undo.input) : api.removeRoutine(routine.id)) };
}

export function SetUpWeek({ recipes, routines, actions, starts, onChanged, onClose, onOther, onDone, onHeld }: {
  recipes: readonly Recipe[]; routines: readonly RoutineRow[]; actions: ActionInfo[]; /** None with the lab off. */ starts: readonly Start[];
  /** Routines were made or taken back. */ onChanged: () => void; onClose: () => void; /** "Choose another recipe". */ onOther: () => void; /** To where they are now. */ onDone: () => void; onHeld?: (held: boolean) => void;
}) {
  const [list, setList] = useState<Choice[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<"on" | "undo" | null>(null);
  const [at, setAt] = useState("");
  const [did, setDid] = useState<Outcome[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [seen, setSeen] = useState<Choice | null>(null);
  const trying = useWhenTry();
  const working = useRef(false), gone = useRef(false);
  useEffect(() => () => { gone.current = true; onHeld?.(false); }, []);
  useEffect(() => { onHeld?.(busy !== null); }, [busy]);
  useFocusBack(busy !== null);

  // What is there is looked at once, when the sheet opens: the lines do not move under the person.
  useEffect(() => {
    let live = true;
    const setting = mini.isReady ? mini.settings.notify : undefined, zone = deviceZone();
    chooseWeek(candidates({ recipes, actions, starts, setting }), { routines, actions, now: Date.now(), tz: deviceTzOffset(), call: (action, input) => mini.call(action, input) })
      .then((lines) => { if (live) setList(lines.map((l) => ({ ...l, form: { ...(l.recipe.suggested ?? { kind: "event" as const }), ...(zone ? { timeZone: zone } : {}) } }))); });
    return () => { live = false; };
  }, []);
  // The sheet opened before its lines were there, so the keyboard is on Close: it goes on at the first tick.
  const ready = list !== null;
  useLayoutEffect(() => {
    const held = document.activeElement, sheet = held?.closest(".mini-sheet");
    if (ready && sheet && (held === sheet || held?.closest(".dh"))) sheet.querySelector<HTMLElement>(".sw input")?.focus({ preventScroll: true });
  }, [ready]);
  const change = (id: string, to: Partial<Choice>) => { setError(null); setList((was) => was?.map((c) => (c.id === id ? { ...c, ...to } : c)) ?? null); };
  const chosen = list?.filter((c) => c.ticked && !c.on) ?? [];

  const turnOn = async () => {
    if (working.current || !chosen.length) return;
    const wrong = chosen.find((c) => !c.start && validateSchedule(c.form));
    if (wrong) { setOpen(wrong.id); setError(`${wrong.title}: ${validateSchedule(wrong.form)}`); return; }
    working.current = true;
    setBusy("on"); setError(null);
    const out: Outcome[] = [];
    for (const [i, c] of chosen.entries()) {
      setAt(chosen.length > 1 ? `Turning on ${i + 1} of ${chosen.length}…` : "Turning it on…");
      const one = { id: c.id, title: c.title };
      try {
        // Another window, or the Agent, may have made it since the sheet opened.
        if (already(c, await api.routines())?.enabled) out.push({ ...one, why: "It is on already." });
        else out.push({ ...one, ...(await make(c, recipes)) });
      } catch (e) { out.push({ ...one, why: explain(e) }); }
    }
    working.current = false;
    onChanged();
    if (gone.current) return;
    setDid(out); setBusy(null);
  };
  const undo = async () => {
    if (working.current || !did) return;
    working.current = true;
    setBusy("undo"); setError(null);
    const left: Outcome[] = [];
    for (const o of [...did].reverse()) {
      if (!o.back) { left.unshift(o); continue; }
      try { await o.back(); } catch (e) { left.unshift({ ...o, why: `Could not take it back: ${explain(e)}` }); }
    }
    working.current = false;
    onChanged();
    if (gone.current) return;
    setBusy(null);
    if (left.some((o) => o.back)) { setDid(left); return; }
    mini.ui.toast(`Took back ${plural(did.filter((o) => o.back).length)}`);
    setDid(null);
  };

  // Escape, and the Close of the sheet, go back from what it would do to the list. The sheet keeps the first handler it was given.
  const back = useRef<() => void>(() => undefined);
  const leaveSeen = () => { setSeen(null); };
  back.current = () => { if (trying.left()) return; if (seen) leaveSeen(); else if (!working.current) onClose(); };
  const wasSeen = useRef(false), scrolled = useRef(0);
  const bodyOf = () => document.querySelector<HTMLElement>(".mini-sheet > .db");
  useLayoutEffect(() => {
    if (wasSeen.current && !seen) { document.querySelector<HTMLElement>(".mini-sheet .wt-open")?.focus({ preventScroll: true }); const b = bodyOf(); if (b) b.scrollTop = scrolled.current; }
    wasSeen.current = !!seen;
  }, [seen]);
  // Undo and Back go away with their press: the list goes on from its own button.
  const wasDone = useRef(false);
  useLayoutEffect(() => {
    if (wasDone.current && !did && focusFell()) document.querySelector<HTMLElement>(".mini-sheet > .df .btn.primary")?.focus({ preventScroll: true });
    wasDone.current = !!did;
  }, [did]);
  const see = (c: Choice) => {
    if (c.start) { trying.start({ recipe: c.recipe, routine: { when: c.start.when as When, inputs: initialValues(c.recipe), eventInputs: c.start.eventInputs }, allow: [], tz: deviceTzOffset() }); return; }
    scrolled.current = bodyOf()?.scrollTop ?? 0;
    setSeen(c);
  };

  const made = did?.filter((o) => o.back) ?? [], not = did?.filter((o) => !o.back) ?? [];
  const sheet = trying.open ? { title: trying.title, sub: trying.sub, body: trying.body, footer: <Button icon="left" onClick={trying.back}>Back</Button> }
    : seen ? { title: "What it would do", sub: `${seen.title}, if it ran now`, body: <Seen key={seen.id} recipe={seen.recipe} />, footer: <Button icon="left" onClick={leaveSeen}>Back</Button> }
    : did ? {
        title: made.length ? `Turned on ${plural(made.length)}` : "Nothing was turned on",
        sub: made.length ? "They run while Mini is open. Change or pause them under Routines." : undefined,
        body: <Outcomes made={made} not={not} />,
        footer: made.length ? <><Button icon="undo" disabled={busy !== null} onClick={() => void undo()}>{busy ? "Undoing…" : made.length > 1 ? "Undo all" : "Undo"}</Button><span style={{ flex: 1 }} /><Button kind="primary" disabled={busy !== null} onClick={onDone}>Show routines</Button></>
          : <Button icon="left" onClick={() => setDid(null)}>Back</Button>,
      }
    : {
        title: SET_UP_TITLE,
        sub: "Mini can do these by itself while it is open. Nothing runs until you turn it on.",
        body: list === null ? <Waiting class="sw" aria-busy="true" aria-label="Looking at what is in your apps">{[0, 1, 2, 3, 4].map((i) => <div key={i} class="sw-wait"><Skeleton width="55%" height={13} /><Skeleton width="80%" height={10} /></div>)}</Waiting>
          : <>
              <PausedNote who="what you turn on here starts" />
              <ul class="sw" aria-label="Routines to choose from">
                {list.map((c) => <Row key={c.id} c={c} open={open === c.id} busy={busy !== null} actions={actions} onOpen={() => setOpen(open === c.id ? null : c.id)} onChange={(to) => change(c.id, to)} onSee={() => see(c)} />)}
              </ul>
              {!list.length && <p class="rc-sub">There is nothing to offer yet. Install Notes from the Library, then look here again.</p>}
              <div><LinkButton disabled={busy !== null} onClick={onOther}>Choose another recipe</LinkButton></div>
            </>,
        footer: <><span class="sw-say rc-sub" role="status">{busy ? at : ""}</span><Button kind="primary" disabled={busy !== null || !chosen.length} onClick={() => void turnOn()}>{chosen.length ? `Turn on ${chosen.length}` : "Turn on"}</Button></>,
      };
  return (
    <Sheet title={sheet.title} sub={sheet.sub} label={SET_UP_TITLE} width={480} onClose={() => back.current()} footer={sheet.footer}>
      {sheet.body}
      {error && !seen && !trying.open && <div class="rc-err" role="alert">{error}</div>}
    </Sheet>
  );
}

function Row({ c, open, busy, actions, onOpen, onChange, onSee }: { c: Choice; open: boolean; busy: boolean; actions: ActionInfo[]; onOpen: () => void; onChange: (to: Partial<Choice>) => void; onSee: () => void }) {
  if (c.on) return (
    <li class="sw-row" data-on="">
      <span class="sw-on"><Icon name={c.on.enabled ? "check" : "pause"} size={13} /></span>
      <span class="sw-what"><span class="pk-t">{c.title}</span><span class="rc-sub">{c.on.enabled ? "On already" : "Paused. Turn it on again under Routines"}. {startWords(c.on)}</span></span>
    </li>
  );
  const id = `sw-${c.id}`;
  return (
    <li class="sw-row">
      <Checkbox checked={c.ticked} disabled={busy} onChange={(ticked) => onChange({ ticked })} label={<span class="pk-t">{c.title}</span>} sub={c.says} />
      <button type="button" class="sw-when" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={`${whenOf(c)}. Time and details of ${c.title}`} onClick={onOpen}>
        <Icon name="clock" size={12} /><span>{whenOf(c)}</span><Icon name={open ? "up" : "down"} size={12} />
      </button>
      {open && <Details id={id} c={c} actions={actions} busy={busy} onChange={onChange} onSee={onSee} />}
    </li>
  );
}

function Details({ id, c, actions, busy, onChange, onSee }: { id: string; c: Choice; actions: ActionInfo[]; busy: boolean; onChange: (to: Partial<Choice>) => void; onSee: () => void }) {
  const preview = useLab("labsPractice") || !!c.start;
  const does = useMemo(() => touches(c.recipe, actions), [c.recipe, actions]);
  const setting = mini.isReady ? mini.settings.notify : undefined;
  return (
    <div id={id} class="sw-more mini-settle-sm">
      {!c.start && <Times form={c.form} onChange={(form) => onChange({ form })} />}
      <dl class="sw-does">
        <div><dt>Reads</dt><dd>{does.reads.join(", ") || "Nothing"}</dd></div>
        <div><dt>Writes</dt><dd>{does.writes.join(". ") || "Nothing"}</dd></div>
      </dl>
      <OnlyMe recipe={c.recipe} />
      <Select<TellHow> label="When done" value={c.tell} onChange={(tell) => onChange({ tell })} options={tellChoices(c.tell, setting)} />
      {preview && <div><Button size="sm" icon="eye" class="wt-open" disabled={busy} onClick={onSee}>See what it would do</Button></div>}
    </div>
  );
}

/** The time control of a routine's own sheet. */
function Times({ form, onChange }: { form: ScheduleForm; onChange: (f: ScheduleForm) => void }) {
  const s = useScheduleFields(form, undefined, { every: 30, at: "08:30" });
  const now = JSON.stringify(s.form), was = useRef(now);
  useLayoutEffect(() => { if (was.current !== now) { was.current = now; onChange(s.form); } }, [now]);
  const wrong = validateSchedule(s.form);
  return <><ScheduleFields s={s} /><div role="status" class={wrong ? "rc-err" : "sr-only"}>{wrong}</div></>;
}

/** A recipe gone through with what is there now. It only reads. */
function Seen({ recipe }: { recipe: Recipe }) {
  const box = useRef<HTMLElement>(null);
  const values = useMemo(() => initialValues(recipe), [recipe]);
  const p = usePractice(recipe, values, () => values, () => false);
  const start = useRef(p.start);
  useLayoutEffect(() => { const b = box.current?.closest<HTMLElement>(".db"); if (b) b.scrollTop = 0; box.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => start.current(), []);
  return (
    <section ref={box} tabIndex={-1} class="wt" aria-label="What it would do">
      <PracticePanel p={p} stays />
      {p.running ? <div><Button size="sm" icon="stop" onClick={p.stop}>Stop</Button></div>
        : p.practice?.error || p.practice?.result?.stopped ? <div><Button size="sm" icon="refresh" onClick={p.start}>Try again</Button></div> : null}
    </section>
  );
}

function Outcomes({ made, not }: { made: readonly Outcome[]; not: readonly Outcome[] }) {
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => { box.current?.focus({ preventScroll: true }); }, []);
  const list = (all: readonly Outcome[], icon: string, name: string) => all.length > 0 && (
    <ul class="sw" aria-label={name}>{all.map((o) => (
      <li key={o.id} class="sw-row" data-on={icon === "check" ? "" : undefined} data-not={icon === "check" ? undefined : ""}>
        <span class="sw-on"><Icon name={icon} size={13} /></span>
        <span class="sw-what"><span class="pk-t">{o.title}</span><span class="rc-sub">{[o.back ? o.next : "Not turned on", o.why].filter(Boolean).join(". ")}</span></span>
      </li>
    ))}</ul>
  );
  return <section ref={box} tabIndex={-1} class="wt" aria-label="What was turned on">{list(made, "check", "Turned on")}{list(not, "warn", "Not turned on")}</section>;
}
