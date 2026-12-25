// Today on your phone (Labs: labs.phonetoday): what the day holds, on top of Remote's first tab. The event that is on or comes next
// with its call, what is due with a box to tick, and a way to what waits for a yes. Events and what is due come from the computer
// while the switch is on there (../today.ts checks them again as they arrive); the requests are what Remote reads anyway. A focus
// block that is running shows under "Running now" (RunningNow.tsx), with its time and Pause, whether the switch is on or not. A tick, a tick taken back and "On your computer" go to the
// computer by the thing's id; a call at a web address opens in this phone's own browser, and only when Join is pressed.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { Checkbox, Icon } from "@mini/kit";
import type { RemoteCommandResult } from "../protocol";
import { ahead, dayKeyOf, eventWhen, joinable, todayCommand, type TodayDue, type TodayEvent, type TodayWire } from "../today";
import { useNow } from "./bits";
import type { RemoteCtl } from "./state";

/** With no word from the computer for this long the box shows what it last said again. */
export const WISH_MS = 8000;
/** With nothing read for this long, the card says what may be wrong. */
export const SLOW_MS = 9000;
/** Things due shown before "Show N more" (never for one alone). */
export const DUE_FIRST = 4;

export function Today({ ctl, online, onNeeds }: { ctl: RemoteCtl; online: boolean; onNeeds: () => void }) {
  const d = ctl.snapshot.today ?? null;
  const now = useNow(ctl.visible && !!d, 20_000);
  const [mayPress, setMayPress] = useState(true);
  const [wishes, setWishes] = useState<Readonly<Record<string, boolean>>>({});
  const [all, setAll] = useState(false);
  const [slow, setSlow] = useState(false);
  const source = ctl.source, tell = ctl.say;
  const send = useCallback((w: TodayWire): Promise<RemoteCommandResult> => source.send(todayCommand(w), null).then((r) => {
    if (!r.ok && r.error?.code === "forbidden") setMayPress(false);
    return r;
  }), [source]);

  // The day is read when somebody looks at it: ask for a fresh one as the card comes on screen.
  const on = !!d;
  useEffect(() => {
    if (!on || !online) return;
    const look = () => { if (document.visibilityState !== "hidden") void send({ today: 1, kind: "look" }); };
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [on, online, send]);

  // Another day than this phone's is an old one, unless the computer is there and says so itself (it may be in another time zone).
  const fresh = !!d?.day && (d.day === dayKeyOf(now) || (online && Math.abs(Date.parse(d.day) - Date.parse(dayKeyOf(now))) <= 86_400_000));
  const waiting = on && !d?.locked && !fresh;
  useEffect(() => {
    setSlow(false);
    if (!waiting) return;
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(t);
  }, [waiting]);

  // A box shows what was pressed until the computer says how it is.
  const drop = useCallback((ids: readonly string[]) => setWishes((w) => (ids.some((id) => id in w) ? Object.fromEntries(Object.entries(w).filter(([id]) => !ids.includes(id))) : w)), []);
  useEffect(() => {
    if (!d) return;
    drop(d.due.filter((x) => wishes[x.id] === !!x.done).map((x) => x.id));
  }, [d, wishes, drop]);
  const heard = useRef("");
  useEffect(() => {
    const s = d?.say;
    if (!s || heard.current === `${s.id}:${s.text}`) return;
    heard.current = `${s.id}:${s.text}`;
    // Only for what was pressed here: another phone's trouble is not this one's.
    if (s.id in wishes) { drop([s.id]); tell(s.text, "err"); }
  }, [d?.say?.id, d?.say?.text]);

  const tick = (x: TodayDue, to: boolean) => {
    ctl.haptic();
    heard.current = "";
    setWishes((w) => ({ ...w, [x.id]: to }));
    setTimeout(() => drop([x.id]), WISH_MS);
    void send({ today: 1, kind: to ? "tick" : "untick", id: x.id }).then((r) => {
      if (r.ok) return;
      drop([x.id]);
      tell(r.error?.code === "forbidden" ? "This phone may only read. Connect it again with full access to tick things here." : (r.error?.message ?? "Your computer could not be reached."), "err");
    });
  };
  const open = (id: string) => {
    ctl.haptic();
    void send({ today: 1, kind: "open", id }).then((r) => tell(r.ok ? "Opened on your computer." : (r.error?.message ?? "Your computer could not be reached."), r.ok ? "ok" : "err"));
  };

  if (!d) return null;
  const events = fresh ? ahead(d.events, now) : [], next = events[0], later = events.slice(1);
  const due = fresh ? d.due : [], shown = all || due.length <= DUE_FIRST + 1 ? due : due.slice(0, DUE_FIRST);
  const done = (x: TodayDue) => wishes[x.id] ?? !!x.done;
  const needs = ctl.snapshot.requests.length;
  const laterMore = fresh ? d.more : 0;
  return (
    <section class="deck-sec td" aria-labelledby="td-h">
      <header class="td-head"><h2 id="td-h">Today</h2><span class="td-date">{new Date(now).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}</span></header>
      {d.locked && <p class="td-note">Mini is locked on your computer. Your day shows here once it is unlocked.</p>}
      {waiting && <p class="td-note" role="status">{!online ? "Your day shows here once your computer is reachable." : slow ? "Your computer has not answered yet. Check that Mini is open there." : "Reading your day…"}</p>}
      {next && <NextEvent e={next} now={now} press={mayPress && online} onOpen={() => open(next.id)} haptic={ctl.haptic} />}
      {(later.length > 0 || laterMore > 0) && (
        <ul class="td-later" aria-label="Later today">
          {later.map((e) => <li key={e.id}><span class="num td-at">{e.start === null ? "All day" : new Date(e.start).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span><span class="td-name">{e.title ?? "An event only you see"}</span></li>)}
          {laterMore > 0 && <li class="td-note">And {laterMore} more</li>}
        </ul>
      )}
      {due.length > 0 && (
        <section class="td-due" aria-label="Due">
          {shown.map((x) => (
            <div key={x.id} class={`td-row${done(x) ? " done" : ""}`}>
              {x.can && mayPress
                ? <Checkbox checked={done(x)} disabled={!online} onChange={(v) => tick(x, v)} label={<span class="td-name">{x.title}</span>} />
                : <span class="td-dot"><span class="td-name">{x.title}</span></span>}
              <span class={`td-where${x.late && !done(x) ? " late" : ""}`}>{done(x) ? "Done" : x.late ? "Overdue" : x.where}</span>
            </div>
          ))}
          {(due.length > shown.length || d.dueMore > 0) && (due.length === shown.length
            ? <p class="td-note">And {d.dueMore} more on your computer</p>
            : <button type="button" class="tb-btn sm td-more" onClick={() => setAll(true)}>Show {due.length - shown.length} more</button>)}
        </section>
      )}
      {fresh && !next && !due.length && <p class="td-note">{d.silent.length ? `${d.silent.join(" and ")} did not answer.` : "Nothing more today."}</p>}
      {fresh && (next || due.length > 0) && d.silent.length > 0 && <p class="td-note">{d.silent.join(" and ")} did not answer, so this may not be all.</p>}
      {needs > 0 && <button type="button" class="tb-btn td-needs" onClick={onNeeds}><Icon name="bell" size={14} /><span>{needs === 1 ? "1 request waits for your yes" : `${needs} requests wait for your yes`}</span><Icon name="right" size={13} /></button>}
    </section>
  );
}

function NextEvent({ e, now, press, onOpen, haptic }: { e: TodayEvent; now: number; press: boolean; onOpen: () => void; haptic(): void }) {
  const join = joinable(e, now) ? e.join : undefined;
  return (
    <div class={`td-next${e.start !== null && e.start <= now ? " now" : ""}`}>
      <span class="td-words"><strong class="td-name">{e.title ?? "An event only you see"}</strong><span class="td-when">{eventWhen(e, now)}{e.title ? "" : ". Its name stays on your computer"}</span></span>
      {join && "url" in join
        ? <a class="tb-btn on" href={join.url} target="_blank" rel="noopener noreferrer" aria-label={`Join ${e.title ?? "the call"}`} onClick={() => haptic()}><Icon name="phone" size={14} />Join</a>
        : press && <button type="button" class="tb-btn" aria-label={`Open ${e.title ?? "this event"} on your computer`} onClick={onOpen}>Open on computer</button>}
    </div>
  );
}
