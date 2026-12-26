// "Remind me to check in", under Recent check-ins in a workspace of one's own: a quiet line that sets a reminder on the days and at
// the time the person chooses, says when it comes, and changes or stops it. See remindMe.ts. In a shared project the check-in
// days stand here instead (DaysLine.tsx).
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Chip, ChipGroup, ErrorNote, Field, LinkButton } from "@mini/kit";
import { dayName, daysWords, isTime, samePlan, timeWords, type Plan } from "./checkinDays";
import { explain, type Context } from "./core";
import { canRemind, dropReminder, type Cap } from "./dayReminder";
import { useFocusNext } from "./keepFocus";
import { ME, readOwn, setOwn } from "./remindMe";
import "./remindMe.css";

const WEEK = [1, 2, 3, 4, 5, 6, 0];
const START = { days: [1, 2, 3, 4, 5], time: "17:00" };
const cap: Cap = (name, op, args) => mini.cap(name, op, args);
const zoneHere = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** Drawn with a key for its workspace, so nothing of another one is left in it. */
export function OwnReminder({ ctx }: { ctx: Context }) {
  /** Undefined until it is known whether there is one, and whether anything here can show it. */
  const [plan, setPlan] = useState<Plan | null>(), [draft, setDraft] = useState<Plan | null>(null), [undo, setUndo] = useState<Plan | null>(null);
  const [problem, setProblem] = useState<string | null>(null), [saving, setSaving] = useState(false);
  const root = useRef<HTMLDivElement>(null), busy = useRef(false), live = useRef(true);
  const { focusOn } = useFocusNext(root);
  useEffect(() => {
    live.current = true;
    void (async () => {
      if (!await canRemind(cap)) return;
      const had = await readOwn(cap, ctx), zone = zoneHere(), now = Date.now();
      if (had?.stale(zone, now)) await setOwn(cap, ctx, { ...had.plan, zone }, now);
      if (live.current) setPlan(had && { ...had.plan, zone });
    })().catch(() => { /* not to be had here just now: the line stays away */ });
    return () => { live.current = false; };
  }, [ctx]);
  if (plan === undefined) return null;

  const run = async (what: string, go: () => Promise<unknown>, done: () => void) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true); setProblem(null);
    try { await go(); if (live.current) done(); }
    catch (e) { if (live.current) setProblem(`${what} ${explain(e)}`); }
    finally { busy.current = false; if (live.current) setSaving(false); }
  };
  const close = () => { setDraft(null); setProblem(null); focusOn(".days-change", true); };
  const keep = (next: Plan) => run("Your reminder was not set.", () => setOwn(cap, ctx, next, Date.now()), () => { setPlan(next); setUndo(null); close(); });
  const save = () => {
    if (!draft) return;
    if (!draft.days.length) { setProblem("Choose at least one day."); return; }
    if (!isTime(draft.time)) { setProblem("Choose a time."); return; }
    if (plan && samePlan(plan, draft)) { close(); return; }
    void keep(draft);
  };
  const stop = () => run("Your reminder is still on.", () => dropReminder(cap, ctx, ME), () => { setUndo(plan); setPlan(null); setDraft(null); focusOn(".days-undo button", true); });

  if (draft) return <div class="who own-remind" ref={root}>
    <fieldset class="days-edit" aria-label="Choose when to be reminded" onKeyDown={e => { if (e.key === "Escape" && !e.isComposing) { e.stopPropagation(); close(); } }}>
      <ChipGroup label="Days">{WEEK.map(d => {
        const on = draft.days.includes(d);
        return <Chip key={d} pressed={on} label={dayName(d)} onClick={() => setDraft({ ...draft, days: (on ? draft.days.filter(x => x !== d) : [...draft.days, d]).sort((a, b) => a - b) })}>{dayName(d, "short")}</Chip>;
      })}</ChipGroup>
      <Field label="At" type="time" value={draft.time} width="fit-content" onInput={time => setDraft({ ...draft, time })} onEnter={save} />
      <p class="muted">Only on this computer, while Mini is running. It stays quiet on a day you have already checked in.</p>
      <div class="days-acts"><Button size="sm" kind="primary" busy={saving} onClick={save}>{plan ? "Save reminder" : "Remind me"}</Button><Button size="sm" kind="ghost" onClick={close}>Cancel</Button>
        {plan && <LinkButton tone="muted" busy={saving} onClick={() => void stop()}>Stop reminding me</LinkButton>}</div>
    </fieldset>
    <ErrorNote error={problem} />
  </div>;
  const begin = () => { setProblem(null); setUndo(null); setDraft(plan ?? { ...START, zone: zoneHere() }); focusOn('.days-edit [aria-pressed="true"]'); };
  return <div class="who own-remind" ref={root}>
    {undo ? <p class="days-undo"><span role="status">You will not be reminded any more.</span> <LinkButton busy={saving} onClick={() => void keep(undo)}>Undo</LinkButton></p>
      : plan ? <p class="days-row"><span>Reminder {daysWords(plan.days)} at {timeWords(plan.time)}</span> <LinkButton class="days-change" tone="muted" onClick={begin}>Change</LinkButton></p>
      : <LinkButton class="days-change" tone="muted" onClick={begin}>Remind me to check in</LinkButton>}
    <ErrorNote error={problem} />
  </div>;
}
