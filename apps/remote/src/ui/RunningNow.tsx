// What runs on the computer, on the phone's first screen: timers counting down, downloads, anything an app shows in the top bar, each
// with its own buttons. And a timer started from here: it rings on the computer and counts down in both places.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { REMINDER_LIST, REMINDER_REMOVE, REMINDER_SET, TIMER_MINUTES, actionProvided, HOW_OFTEN, fieldTime, moments, putBackInput, readReminders, reminderInput, reminderWhen, runningNow, timerInput, timerLength, type HowOften, type PhoneReminder } from "../model";
import { FeedbackIcon } from "./bits";
import { ActivityRow } from "./Topbar";
import type { RemoteCtl } from "./state";

/** Reminders listed on the phone; the rest are on the computer. */
const KEPT_ROWS = 6;

export function RunningNow({ ctl, runCards }: { ctl: RemoteCtl; runCards: boolean }) {
  const list = ctl.settings.showTopbarActivities ? runningNow(ctl.snapshot, runCards) : [];
  // The phone may be the one within reach when a timer ends, so it says so as well as the computer.
  const due = JSON.stringify(list.filter((a) => a.kind === "timer" && a.endsAt).map((a) => [a.endsAt, a.title]));
  useEffect(() => {
    const now = Date.now();
    const waits = (JSON.parse(due) as [number, string][]).filter(([at]) => at > now && at - now < 2 ** 31).map(([at, title]) => setTimeout(() => {
      if (ctl.settings.hapticFeedback) { try { globalThis.navigator?.vibrate?.([200, 120, 200]); } catch { /* unsupported */ } }
      ctl.say(title === "Timer" ? "Time is up" : `Time is up: ${title}`, "ok");
    }, at - now));
    return () => { for (const w of waits) clearTimeout(w); };
  }, [due, ctl.say, ctl.settings.hapticFeedback]);
  if (!list.length) return null;
  return (
    <section class="running" aria-labelledby="running-h">
      <h2 class="m-h" id="running-h">Running now</h2>
      {list.map((a) => <ActivityRow key={a.key} ctl={ctl} a={a} />)}
    </section>
  );
}

/** Timers and reminders from the phone: start one, or see and take off those already set on the computer. */
export function SetTimer({ ctl, onClose }: { ctl: RemoteCtl; onClose(): void }) {
  const [name, setName] = useState("");
  const [when, setWhen] = useState("");
  const [often, setOften] = useState<HowOften>("once");
  const [busy, setBusy] = useState(false);
  const [kept, setKept] = useState<PhoneReminder[]>([]);
  const [off, setOff] = useState<readonly string[]>([]);
  const box = useRef<HTMLElement>(null), what = useRef<HTMLInputElement>(null);
  const canList = actionProvided(ctl.snapshot, REMINDER_LIST);
  const read = async () => { const r = await ctl.send({ op: "invoke_action", action: REMINDER_LIST, input: {} }); if (r.ok && r.status !== "pending") setKept(readReminders(r.output)); };
  useEffect(() => { box.current?.scrollIntoView?.({ block: "nearest" }); if (canList) void read(); }, []);
  const ask = async (action: string, input: Record<string, unknown>, key: string): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    ctl.haptic();
    const r = await ctl.send({ op: "invoke_action", action, input }, key);
    setBusy(false);
    return r.ok && r.status !== "pending";
  };
  const start = async (minutes: number) => {
    if (!(await ask(REMINDER_SET, timerInput(minutes, name), `timer:${minutes}`))) return;
    ctl.say(`Timer set for ${timerLength(minutes)}. It rings on your computer.`, "ok");
    onClose();
  };
  const remind = async (at: number, key: string, how: HowOften = "once") => {
    const text = name.replace(/\s+/g, " ").trim();
    if (!text) { ctl.say("Say what to remind you of first.", "info"); what.current?.focus(); return; }
    if (at <= Date.now()) { ctl.say("That time has passed. Pick a later one.", "err"); return; }
    const { input, said } = reminderInput(text, at, how);
    if (!(await ask(REMINDER_SET, input, key))) return;
    ctl.say(`Reminder set for ${said}. It shows on your computer.`, "ok");
    onClose();
  };
  const takeOff = async (r: PhoneReminder) => { if (await ask(REMINDER_REMOVE, { id: r.id }, `off:${r.id}`)) setOff((x) => [...x, r.id]); };
  const putBack = async (r: PhoneReminder) => { const input = putBackInput(r); if (input && await ask(REMINDER_SET, input, `off:${r.id}`)) setOff((x) => x.filter((id) => id !== r.id)); };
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
        {TIMER_MINUTES.map((m) => <button key={m} type="button" class="tb-btn" disabled={busy} onClick={() => void start(m)}><FeedbackIcon state={ctl.feedback[`timer:${m}`]} />{timerLength(m)}</button>)}
      </div>
      <h3 class="timer-h">At a time</h3>
      <div class="timer-moments" role="group" aria-label="At a time">
        {moments().map((m) => <button key={m.label} type="button" class="tb-btn" disabled={busy} onClick={() => void remind(m.at, `at:${m.label}`)}><FeedbackIcon state={ctl.feedback[`at:${m.label}`]} />{m.label}</button>)}
      </div>
      <div class="timer-pick">
        <input type="datetime-local" class="inp" aria-label="Another time" min={fieldTime(Date.now())} value={when} onInput={(e) => setWhen(e.currentTarget.value)} />
        <select class="inp" aria-label="How often" value={often} onChange={(e) => setOften(e.currentTarget.value as HowOften)}>{HOW_OFTEN.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select>
        <button type="button" class="tb-btn" disabled={busy || !Number.isFinite(picked)} onClick={() => void remind(picked, "at:picked", often)}><FeedbackIcon state={ctl.feedback["at:picked"]} />Remind me</button>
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
                  ? putBackInput(r) && <button type="button" class="tb-btn" disabled={busy} aria-label={`Put back ${r.text}`} onClick={() => void putBack(r)}>Put back</button>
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
