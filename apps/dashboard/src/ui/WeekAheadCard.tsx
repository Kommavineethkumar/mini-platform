// The week ahead (Labs, `labsWeekahead`): one sentence about the week and a row for each working day. App.tsx mounts it while the
// lab is on and the dashboard is the person's own; while the setup checklist or the wrap-up card stands above it, it waits behind
// one button. What it says is in core/weekahead.ts, what it reads in weekAheadState.ts. Every press here only opens something.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, Icon, IconButton, Spinner } from "@mini/kit";
import { TEAMBOARD_APP } from "../core/briefing";
import { SCHEDULE_APP, buildWeek, weekFor, type DueTask, type Fill, type WeekDay, type WeekInput } from "../core/weekahead";
import type { OpenTarget } from "../core/types";
import type { WrapSource } from "../core/wrapup";
import type { Store } from "../store";
import { WeekAhead } from "../weekAheadState";
import { audience, redact } from "./Redacted";
import { toBar, weekAhead } from "./ctx";

/** Titles shown on a day before "2 more". */
const TITLES = 3;
const FIT_TITLE = "Opens Fit my tasks in Schedule with these tasks. It proposes times, and nothing is saved until you add them there.";
const full = (privacy: string | undefined) => redact({ kind: "list", items: [] }, privacy).level === "full";
/** Each app's part passes the same check as that app's own widget, as in Today. */
const veiled = (i: WeekInput): WeekInput => {
  const veil = (s: WrapSource): WrapSource => (s.installed && !full(s.privacy) ? { ...s, hidden: true } : s);
  return { ...i, schedule: veil(i.schedule), board: veil(i.board) };
};
type Go = (t: OpenTarget) => void;

export function WeekAheadCard({ store, waits, onAsk }: { store: Store; waits: boolean; /** Asked for while something else stands above it. */ onAsk?: () => void }) {
  const week = useMemo(() => new WeekAhead(store), [store]);
  useEffect(() => () => week.dispose(), [week]);
  const [anyway, setAnyway] = useState(false); // opened by hand while something else stands above it
  useEffect(() => { setAnyway(false); }, [waits]);
  void audience.value; // subscribe: `redact` reads the current audience
  const now = store.minute.value, scope = store.boardScope(), away = store.hiddenSince.value !== null, working = week.working.value;
  const { monday, last } = weekFor(now, working), kept = week.hidden.value, hidden = kept === monday;
  useEffect(() => { weekAhead.value = { hidden, show: () => week.hide("") }; }, [hidden, week]);
  useEffect(() => () => { weekAhead.value = null; }, []);
  const here = kept !== null && !hidden && !store.editing.value && full("private"), open = here && (!waits || anyway);
  // Which of the two apps are here is known a moment after the dashboard: then they are asked, and again when one comes or goes.
  const apps = [SCHEDULE_APP, TEAMBOARD_APP].filter((a) => store.decls.value.some((d) => d.appId === a)).join();
  useEffect(() => { week.stale(); }, [apps, week]);
  useEffect(() => { if (open && !away) void week.read(); }, [open, away, scope, last, apps, week]);
  useEffect(() => {
    if (!open) return;
    const back = () => void week.read();
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [open, week]);
  const input = week.input.value;
  const w = useMemo(() => (input && open ? buildWeek(veiled(input), now) : null), [input, open, now, audience.value]);
  if (!here) return null;
  if (!open) return <div class="setup-wrap"><Button size="sm" kind="ghost" onClick={() => { setAnyway(true); onAsk?.(); }}>Show The week ahead</Button></div>;
  // What is opened from here may change what stands here, so it is read again on the way back.
  const go: Go = (t) => { week.stale(); store.open(t); };
  const hide = () => { week.hide(monday); store.say("Hidden until next week.", "check", undefined, () => week.hide("")); toBar(); };
  return (
    <section class="wk-card" aria-labelledby="wk-title" data-testid="weekahead" data-mini-region="weekahead" data-mini-region-label="The week ahead">
      <div class="wu-head">
        <div class="wu-names"><h2 class="wu-title" id="wk-title">The week ahead</h2>{w && <span class="wu-date">{w.when}</span>}</div>
        {week.busy.value && input && <span class="wu-busy" role="status"><Spinner size={10} /><span class="sr">Checking again</span></span>}
        <IconButton icon="x" label="Hide until next week" onClick={hide} />
      </div>
      {!w ? <p class="wu-none" role="status">Reading your week…</p> : !apps ? <p class="wu-none">Your week shows here once you have Schedule or Board.</p> : (
        <>
          {w.says && <p class="wk-says">{w.says}</p>}
          <ul class="wk-days" aria-label="Days">
            {w.before && <li class="wk-day" data-late=""><div class="wk-open"><span class="wk-name">{w.before.name}</span></div><Due due={w.before.due} words={w.before.dueWords} go={go} /></li>}
            {w.days.map((d) => <Day key={d.day} d={d} go={go} />)}
          </ul>
          {w.notes.map((n) => <p key={n} class="wu-none">{n}</p>)}
          {(w.find || w.basis) && (
            <div class="wk-foot">
              {w.find && <Button kind="primary" title={FIT_TITLE} onClick={() => { if (w.find) go(w.find.open); }}>{w.find.label}</Button>}
              {w.basis && <span class="wu-hint">{w.basis}</span>}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Day({ d, go }: { d: WeekDay; go: Go }) {
  const { open } = d;
  const inner = (
    <>
      <span class="wk-name">{d.name} <span class="wk-date">{d.date}</span></span>
      {d.words && <span class="wk-fill"><span class="wk-words" dir="auto">{d.words}</span>{d.fill && <Bar f={d.fill} />}</span>}
    </>
  );
  return (
    <li class="wk-day" data-testid={`week-${d.day}`}>
      {open ? <button type="button" class="wk-open" title="Open this day in Schedule" onClick={() => go(open)}>{inner}</button> : <div class="wk-open">{inner}</div>}
      {d.due.length > 0 && <Due due={d.due} words={d.dueWords} tight={d.tight?.words} go={go} />}
    </li>
  );
}

/** The words beside it say the same, so it is not read out. */
function Bar({ f }: { f: Fill }) {
  const part = (n: number) => ({ width: `${(100 * n) / Math.max(1, f.of)}%` });
  return <span class="wk-bar" aria-hidden="true"><i data-part="meetings" style={part(f.meetings)} /><i data-part="planned" style={part(f.planned)} /></span>;
}

function Due({ due, words, tight, go }: { due: DueTask[]; words: string; tight?: string | undefined; go: Go }) {
  const [all, setAll] = useState(false);
  const shown = all || due.length <= TITLES + 1 ? due : due.slice(0, TITLES), more = due.length - shown.length;
  return (
    <div class="wk-due">
      <span class="wk-n">{words}</span>
      <span class="wk-tasks">
        {shown.map((t) => <button type="button" key={t.id} class="wk-task" title={`Open on Board: ${t.title}`} onClick={() => go(t.open)}><span class="wk-task-t" dir="auto">{t.title}</span></button>)}
        {more > 0 && <button type="button" class="wk-task wk-more" onClick={() => setAll(true)}>{`${more} more`}</button>}
      </span>
      {tight && <span class="wk-tight"><Icon name="warn" size={13} />{tight}</span>}
    </div>
  );
}
