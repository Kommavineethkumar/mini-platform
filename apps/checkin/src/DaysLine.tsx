// "Check-in days": one quiet line under Recent check-ins in a shared project. On a check-in day it says what is the person's own to
// do and who has checked in; on others, when the next one is. It opens to the names, who agreed on the days, and the change of
// them. See useCheckinDays.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Chip, ChipGroup, ErrorNote, Field, Icon, LinkButton, useFieldId, useMakesRoom } from "@mini/kit";
import { todayHere, untilWords, type Off } from "./away";
import { dayName, daysWords, isTime, nextWords, planIn, REMIND_BEFORE, samePlan, timeWords, zoneName, type Plan } from "./checkinDays";
import { dayLine } from "./dayStatus";
import { onDay } from "./days";
import { useFocusNext } from "./keepFocus";
import type { Person } from "./round";
import type { CheckinDays } from "./useCheckinDays";

const WEEK = [1, 2, 3, 4, 5, 6, 0];
const START = { days: [1], time: "11:00" };
/** What the person is choosing. `was`: how it began, `seen`: the agreement they saw then, `over`: the one they would change. */
interface Draft extends Plan { was: Plan | null; seen: number; over: number }

const upper = (s: string): string => s.charAt(0).toLocaleUpperCase() + s.slice(1);
/** The second click of a double click is no press of its own: it would take the first one back. */
const once = (go: () => void) => (e: MouseEvent) => { if (e.detail < 2) go(); };

/** `onWrite`: goes to the check-in form. `told`: what happened while they were away is said elsewhere, as their own handover does. */
export function DaysLine({ days, told, onWrite }: { days: CheckinDays; told?: boolean; onWrite(): void }) {
  const { plan, day, status, place, zone, now, canWrite } = days;
  const [open, setOpen] = useState(false), [draft, setDraft] = useState<Draft | null>(null), [undo, setUndo] = useState<Plan | null>(null);
  const [problem, setProblem] = useState<string | null>(null), [saving, setSaving] = useState(false);
  const root = useRef<HTMLDivElement>(null), busy = useRef(false), id = useFieldId("days");
  const { focus, focusOn } = useFocusNext(root);
  const latest = useRef(0);
  latest.current = plan?.seq ?? 0;
  useMakesRoom(root, draft ? "edit" : undo ? "undo" : open && plan ? "open" : "", ":scope > :is(.who-body, .days-edit, .days-undo)");
  // Whoever may only look by now has nothing to choose any more.
  useEffect(() => { if (days.ready && !canWrite) setDraft(null); }, [days.ready, canWrite]);
  if (!days.ready || (!plan && !canWrite)) return null;

  const run = async (go: () => Promise<string | null>): Promise<boolean> => {
    if (busy.current) return false;
    busy.current = true;
    setSaving(true); setProblem(null);
    const failed = await go().finally(() => { busy.current = false; setSaving(false); });
    if (failed) { focus.current = null; setProblem(failed); }
    return !failed;
  };
  const begin = () => {
    const was = plan && planIn(plan, zone, now);
    setProblem(null); setUndo(null); setOpen(true);
    setDraft({ ...(was ?? { ...START, zone }), was, seen: plan?.seq ?? 0, over: plan?.seq ?? 0 });
    focusOn('.days-edit [aria-pressed="true"]');
  };
  const close = () => { setDraft(null); setProblem(null); focusOn(".days-change", true); };
  const save = async () => {
    if (!draft || busy.current) return;
    if (!draft.days.length) { setProblem("Choose at least one day."); return; }
    if (!isTime(draft.time)) { setProblem("Choose a time."); return; }
    const { days: on, time } = draft, next = { days: on, time, zone };
    if (draft.was && samePlan(draft.was, next) && plan?.seq === draft.seen) { close(); return; }
    if (await run(() => days.save(next, draft.over))) close();
    // Whoever has read what somebody else chose meanwhile may still put their own in its place.
    else setDraft(d => d && { ...d, over: latest.current });
  };
  const stop = async () => {
    if (!plan) return;
    const { days: on, time, zone: at, seq } = plan;
    if (!await run(() => days.stop(seq))) return;
    setDraft(null); setUndo({ days: on, time, zone: at });
    focusOn(".days-undo button", true);
  };
  const putBack = async () => { if (undo && await run(() => days.save(undo, 0))) { setUndo(null); focusOn(".who-line", true); } };
  const editor = draft && <fieldset class="days-edit" aria-label="Choose check-in days" onKeyDown={e => { if (e.key === "Escape" && !e.isComposing) { e.stopPropagation(); close(); } }}>
    <p class="line-title">Check-in days</p>
    {plan && plan.seq !== draft.seen && <p role="status">{plan.by} changed this while you were choosing. It is {agreement(plan, zone, now)} now.</p>}
    <ChipGroup label="Days">{WEEK.map(d => {
      const on = draft.days.includes(d);
      return <Chip key={d} pressed={on} label={dayName(d)} onClick={() => setDraft({ ...draft, days: (on ? draft.days.filter(x => x !== d) : [...draft.days, d]).sort((a, b) => a - b) })}>{dayName(d, "short")}</Chip>;
    })}</ChipGroup>
    <Field label="By" type="time" value={draft.time} width="fit-content" onInput={time => setDraft({ ...draft, time })} onEnter={() => void save()} />
    <p class="muted">This is your time ({zoneName(zone)}). Everyone in {place} sees the days in their own time, and that you chose them.</p>
    <div class="days-acts"><Button size="sm" kind="primary" busy={saving} onClick={() => void save()}>{plan ? "Save for everyone" : "Set for everyone"}</Button><Button size="sm" kind="ghost" onClick={close}>Cancel</Button>
      {plan && <LinkButton tone="muted" busy={saving} onClick={once(() => void stop())}>Stop having check-in days</LinkButton>}</div>
  </fieldset>;

  if (!plan || !day) return <div class="who days" ref={root}>
    {editor ?? (undo ? <p class="days-undo"><span role="status">{place === "this project" ? "This project" : place} has no check-in days any more.</span> <LinkButton busy={saving} onClick={() => void putBack()}>Undo</LinkButton></p>
      : <LinkButton class="days-change" tone="muted" title={`Agree on which days ${place} checks in, and by when`} onClick={begin}>Set check-in days</LinkButton>)}
    <ErrorNote error={problem} />
  </div>;

  const own = planIn(plan, zone, now), mine = status?.me;
  const list = (title: string, who: readonly Person[] | null) => !!who?.length && <div><dt>{title}</dt><dd>{who.map((p, i) => <>{i > 0 && ", "}<bdi>{p.id === days.me ? "You" : p.name}</bdi></>)}</dd></div>;
  const off = (p: Person & Off) => { const said = [untilWords(p, todayHere()), p.cover ? `${p.cover.id === days.me ? "you cover" : `${p.cover.name} covers`}` : ""].filter(Boolean).join(", "); return <><bdi>{p.id === days.me ? "You" : p.name}</bdi>{said && ` (${said})`}</>; };
  return <div class="who days" ref={root}>
    <div class="days-row">
      <button type="button" class="who-line" aria-expanded={open} aria-controls={`${id}-body`} onClick={() => { setOpen(!open); if (open) { setDraft(null); setProblem(null); } }}>
        <span class="who-chev" aria-hidden="true"><Icon name="right" size={12} /></span><span>{status ? dayLine(status, day, days.me, zone, now) : `Next check-in day: ${nextWords(day.by, zone, now)}`}</span>
      </button>
      {mine === "off" && <LinkButton tone="muted" title="You are not waited for" onClick={onWrite}>Write one anyway</LinkButton>}
      {(mine === "open" || mine === "away") && <span class="days-acts">
        {mine === "open" && <Button key="write" size="sm" onClick={onWrite}>Write it</Button>}
        <LinkButton key="away" tone="muted" title={mine === "open" ? `Everyone in ${place} sees that you do not check in this time` : undefined} onClick={once(() => { setProblem(null); void days.away(mine === "open").then(setProblem); })}>{mine === "open" ? "Not today" : "Count me in"}</LinkButton>
      </span>}
    </div>
    {days.meanwhile && !told && <p class="days-undo">{days.meanwhile}</p>}
    <ErrorNote error={problem ?? days.lost} />
    <div id={`${id}-body`} class="who-body" hidden={!open}>
      {editor ?? <>
        {status && <dl class="who-lists">{list("Checked in", status.posted)}{list("Not yet", status.notYet)}{list("Not today", status.away)}{status.off.length > 0 && <div><dt>Away</dt><dd>{status.off.map((p, i) => <>{i > 0 && ", "}{off(p)}</>)}</dd></div>}</dl>}
        <p>{upper(daysWords(own.days))} by {timeWords(own.time)}. <span class="muted">{!samePlan({ ...own, zone: "" }, { ...plan, zone: "" }) && `In ${zoneName(plan.zone)} that is ${daysWords(plan.days)} by ${timeWords(plan.time)}. `}<bdi>{plan.by}</bdi> set this {onDay(plan.at, now)}.</span></p>
        {status && <p class="muted">{status.counts === "people" ? "The people counted are those who can add to this project." : "The people in this project could not be read, so whoever checked in during the last two weeks is counted."}{status.notYet ? "" : " It is not certain who has not checked in, so nobody is listed."}</p>}
        {days.reminder !== null && <Checkbox checked={days.reminder} onChange={yes => { setProblem(null); void days.remind(yes).then(setProblem); }} label={`Remind me ${REMIND_BEFORE} minutes before, unless I have checked in`} sub="Only for you, on this computer, while Mini is running." />}
        {days.offline && <p class="muted" role="status">You are offline. This is as it was last read here.</p>}
        {canWrite && <Button size="sm" kind="ghost" class="lab-fold days-change" onClick={begin}>Change days</Button>}
      </>}
    </div>
  </div>;
}

const agreement = (plan: Plan, zone: string, now: number): string => { const own = planIn(plan, zone, now); return `${daysWords(own.days)} by ${timeWords(own.time)}`; };
