// What runs on the computer, on the phone's first screen: timers counting down, downloads, anything an app shows in the top bar, each
// with its own buttons. And a timer started from here: it rings on the computer and counts down in both places.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { REMINDER_SET, TIMER_MINUTES, runningNow, timerInput, timerLength } from "../model";
import { FeedbackIcon } from "./bits";
import { ActivityRow } from "./Topbar";
import type { RemoteCtl } from "./state";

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

export function SetTimer({ ctl, onClose }: { ctl: RemoteCtl; onClose(): void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLElement>(null);
  useEffect(() => { box.current?.scrollIntoView?.({ block: "nearest" }); }, []);
  const start = async (minutes: number) => {
    if (busy) return;
    setBusy(true);
    ctl.haptic();
    const r = await ctl.send({ op: "invoke_action", action: REMINDER_SET, input: timerInput(minutes, name) }, `timer:${minutes}`);
    setBusy(false);
    if (!r.ok || r.status === "pending") return;
    ctl.say(`Timer set for ${timerLength(minutes)}. It rings on your computer.`, "ok");
    onClose();
  };
  return (
    <section ref={box} class="deck-sec set-timer" aria-labelledby="timer-h" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <h2 class="m-h" id="timer-h">Set a timer</h2>
      <input type="text" class="inp" aria-label="What it is for" placeholder="What it is for, if you like" maxLength={80} value={name} onInput={(e) => setName(e.currentTarget.value)} />
      <div class="timer-lengths" role="group" aria-label="How long">
        {TIMER_MINUTES.map((m) => <button key={m} type="button" class="tb-btn" disabled={busy} onClick={() => void start(m)}><FeedbackIcon state={ctl.feedback[`timer:${m}`]} />{timerLength(m)}</button>)}
      </div>
      <Button kind="ghost" size="sm" onClick={onClose}>Close</Button>
    </section>
  );
}
