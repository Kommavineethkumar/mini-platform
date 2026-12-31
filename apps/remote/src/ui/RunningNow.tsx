// What runs on the computer, on the phone's first screen: timers counting down, downloads, anything an app shows in the top bar, each
// with its own buttons. And a timer started from here: it rings on the computer and counts down in both places.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, useListMotion } from "@mini/kit";
import { REMINDER_LIST, REMINDER_REMOVE, REMINDER_SET, TIMER_MINUTES, actionProvided, HOW_OFTEN, fieldTime, moments, putBackInput, readReminders, reminderInput, reminderWhen, runningNow, timerInput, timerLength, type HowOften, type PhoneReminder } from "../model";
import { undoIn, type UndoCall } from "../keep";
import { FeedbackOver } from "./bits";
import { useCame } from "./motion";
import { useKept } from "./kept";
import { ActivityRow } from "./Topbar";
import type { RemoteCtl } from "./state";

/** Reminders listed on the phone; the rest are on the computer. */
const KEPT_ROWS = 6;

export function RunningNow({ ctl, runCards }: { ctl: RemoteCtl; runCards: boolean }) {
  // The computer shows a timer that ended for a moment more. Here it is not running: WentOff.tsx says that its time came.
  const list = ctl.settings.showTopbarActivities ? runningNow(ctl.snapshot, runCards).filter((a) => !(a.key.startsWith("core.timer/") && a.endsAt && a.endsAt <= Date.now())) : [];
  const box = useRef<HTMLElement>(null);
  const keys = list.map((a) => a.key);
  useListMotion(box, keys, { selector: ":scope > :not(h2)" });
  useCame(box, keys, ":scope > :not(h2)");
  if (!list.length) return null;
  return (
    <section ref={box} class="running" aria-labelledby="running-h">
      <h2 class="m-h" id="running-h">Running now</h2>
      {list.map((a) => <ActivityRow key={a.key} ctl={ctl} a={a} />)}
    </section>
  );
}

/** Timers and reminders from the phone: start one, or see and take off those already set on the computer. */
export function SetTimer({ ctl, onClose }: { ctl: RemoteCtl; onClose(): void }) {
  // Kept while another tab is on show, or this is closed by a slip; gone once it was used.
  const [name, setName] = useKept("timer:what", "");
  const [when, setWhen] = useKept("timer:when", "");
  const [often, setOften] = useKept<HowOften>("timer:often", "once");
  const used = () => { setName(""); setWhen(""); setOften("once"); onClose(); };
  const [busy, setBusy] = useState(false);
  const [kept, setKept] = useState<PhoneReminder[]>([]);
  const [off, setOff] = useState<readonly string[]>([]);
  const box = useRef<HTMLElement>(null), what = useRef<HTMLInputElement>(null);
  const canList = actionProvided(ctl.snapshot, REMINDER_LIST);
  const read = async () => { const r = await ctl.send({ op: "invoke_action", action: REMINDER_LIST, input: {} }); if (r.ok && r.status !== "pending") setKept(readReminders(r.output)); };
  useEffect(() => { box.current?.scrollIntoView?.({ block: "nearest" }); if (canList) void read(); }, []);
  const back = useRef(new Map<string, UndoCall>());
  const ask = async (action: string, input: Record<string, unknown>, key: string): Promise<{ output?: unknown } | null> => {
    if (busy) return null;
    setBusy(true);
    ctl.haptic();
    const r = await ctl.send({ op: "invoke_action", action, input }, key);
    setBusy(false);
    return r.ok && r.status !== "pending" ? { output: r.output } : null;
  };
  const start = async (minutes: number) => {
    if (!(await ask(REMINDER_SET, timerInput(minutes, name), `timer:${minutes}`))) return;
    ctl.say(`Timer set for ${timerLength(minutes)}. It rings on your computer.`, "ok");
    used();
  };
  const remind = async (at: number, key: string, how: HowOften = "once") => {
    const text = name.replace(/\s+/g, " ").trim();
    if (!text) { ctl.say("Say what to remind you of first.", "info"); what.current?.focus(); return; }
    if (at <= Date.now()) { ctl.say("That time has passed. Pick a later one.", "err"); return; }
    const { input, said } = reminderInput(text, at, how);
    if (!(await ask(REMINDER_SET, input, key))) return;
    ctl.say(`Reminder set for ${said}. It shows on your computer.`, "ok");
    used();
  };
  const takeOff = async (r: PhoneReminder) => {
    const done = await ask(REMINDER_REMOVE, { id: r.id }, `off:${r.id}`);
    if (!done) return;
    // The computer says how to bring it back exactly as it was: kept until done, moved this once, or with a time left out.
    const undo = undoIn(done.output, ctl.snapshot.apps.find((a) => a.actions?.some((x) => x.id === REMINDER_REMOVE)));
    if (undo) back.current.set(r.id, undo); else back.current.delete(r.id);
    setOff((x) => [...x, r.id]);
  };
  const backBy = (r: PhoneReminder): UndoCall | null => { const input = putBackInput(r); return back.current.get(r.id) ?? (input && { action: REMINDER_SET, input }); };
  const putBack = async (r: PhoneReminder) => { const by = backBy(r); if (by && await ask(by.action, by.input, `off:${r.id}`)) setOff((x) => x.filter((id) => id !== r.id)); };
  const picked = when ? new Date(when).getTime() : Number.NaN;
  // One that already counts down under Running now has its own buttons there.
  const running = new Set(ctl.settings.showTopbarActivities ? ctl.snapshot.shell.activities.map((a) => a.key) : []);
  const rows = kept.filter((r) => off.includes(r.id) || !running.has(`core.timer/${r.id}`));
  return (
    <section ref={box} class="deck-sec set-timer" aria-labelledby="timer-h" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <h2 class="m-h" id="timer-h">Timers and reminders</h2>
      <input ref={what} type="text" class="inp" aria-label="What it is for" placeholder="What it is for" maxLength={80} value={name} onInput={(e) => setName(e.currentTarget.value)} />
      <h3 class="timer-h">In a while</h3>
      <div class="timer-lengths" role="group" aria-label="In a while">
        {TIMER_MINUTES.map((m) => <button key={m} type="button" class="tb-btn" disabled={busy} onClick={() => void start(m)}><FeedbackOver state={ctl.feedback[`timer:${m}`]} />{timerLength(m)}</button>)}
      </div>
      <h3 class="timer-h">At a time</h3>
      <div class="timer-moments" role="group" aria-label="At a time">
        {moments().map((m) => <button key={m.label} type="button" class="tb-btn" disabled={busy} onClick={() => void remind(m.at, `at:${m.label}`)}><FeedbackOver state={ctl.feedback[`at:${m.label}`]} />{m.label}</button>)}
      </div>
      <div class="timer-pick">
        <input type="datetime-local" class="inp" aria-label="Another time" min={fieldTime(Date.now())} value={when} onInput={(e) => setWhen(e.currentTarget.value)} />
        <select class="inp" aria-label="How often" value={often} onChange={(e) => setOften(e.currentTarget.value as HowOften)}>{HOW_OFTEN.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select>
        <button type="button" class="tb-btn" disabled={busy || !Number.isFinite(picked)} onClick={() => void remind(picked, "at:picked", often)}><FeedbackOver state={ctl.feedback["at:picked"]} />Remind me</button>
      </div>
      {rows.length > 0 && <h3 class="timer-h" id="kept-h">Already set</h3>}
      {rows.length > 0 && (
        <ul class="kept" aria-labelledby="kept-h">
          {rows.slice(0, KEPT_ROWS).map((r) => {
            const gone = off.includes(r.id);
            return (
              <li key={r.id} class={gone ? "gone" : undefined}>
                <span class="kept-t"><strong>{r.text}</strong><span class="muted">{gone ? "Taken off" : reminderWhen(r)}</span></span>
                {gone
                  ? backBy(r) && <button type="button" class="tb-btn" disabled={busy} aria-label={`Put back ${r.text}`} onClick={() => void putBack(r)}>Put back</button>
                  : <button type="button" class="tb-btn" disabled={busy} aria-label={`Take off ${r.text}`} onClick={() => void takeOff(r)}>Take off</button>}
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > KEPT_ROWS && <p class="muted kept-more">And {rows.length - KEPT_ROWS} more, in Reminders on your computer.</p>}
      <Button kind="ghost" size="sm" onClick={onClose}>Close</Button>
    </section>
  );
}
