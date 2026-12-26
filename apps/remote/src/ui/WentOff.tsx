// The phone may be the one within reach when a timer or a reminder comes, so it says so as well as the computer: a word on whichever
// tab is open, and a card on the first one that stays until it is answered.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { REMINDER_SET, actionProvided, againInput, momentLabel, type WentOffOne } from "../model";
import { FeedbackIcon } from "./bits";
import type { RemoteCtl } from "./state";

/** Cards kept at once, the newest first. */
const MOST = 3;
const WAITS = [[10, "Again in 10 min"], [60, "In 1 hour"]] as const;

export interface WentOffNow { list: WentOffOne[]; done(key: string): void }
export function useWentOff(ctl: RemoteCtl, on: boolean): WentOffNow {
  const [kept, setKept] = useState<WentOffOne[]>([]);
  const timers = on && ctl.settings.showTopbarActivities ? ctl.snapshot.shell.activities.filter((a) => a.kind === "timer" && a.endsAt) : [];
  const due = JSON.stringify(timers.map((a) => [a.key, a.endsAt, a.title]));
  useEffect(() => {
    const now = Date.now();
    const ahead = (JSON.parse(due) as [string, number, string][]).filter(([, at]) => at > now);
    // Counting down again, from the computer or from here: its card has been answered.
    setKept((x) => (x.some((w) => ahead.some(([key, , title]) => key === w.key || title === w.title)) ? x.filter((w) => !ahead.some(([key, , title]) => key === w.key || title === w.title)) : x));
    const waits = ahead.filter(([, at]) => at - now < 2 ** 31).map(([key, at, title]) => setTimeout(() => {
      if (ctl.settings.hapticFeedback) { try { globalThis.navigator?.vibrate?.([200, 120, 200]); } catch { /* unsupported */ } }
      ctl.say(title === "Timer" ? "Time is up" : `Time is up: ${title}`, "ok");
      setKept((x) => [{ key, title, at }, ...x.filter((w) => w.key !== key)].slice(0, MOST));
    }, at - now));
    return () => { for (const w of waits) clearTimeout(w); };
  }, [due, ctl.say, ctl.settings.hapticFeedback]);
  return useMemo(() => ({ list: kept, done: (key: string) => setKept((x) => x.filter((w) => w.key !== key)) }), [kept]);
}

export function WentOff({ ctl, went }: { ctl: RemoteCtl; went: WentOffNow }) {
  const [busy, setBusy] = useState(false);
  const canSet = actionProvided(ctl.snapshot, REMINDER_SET);
  const again = async (w: WentOffOne, minutes: number) => {
    const input = againInput(w, minutes);
    if (!input || busy) return;
    setBusy(true);
    ctl.haptic();
    const r = await ctl.send({ op: "invoke_action", action: REMINDER_SET, input }, `again:${w.key}:${minutes}`);
    setBusy(false);
    if (!r.ok || r.status === "pending") return;
    ctl.say(`It comes again ${momentLabel(Date.parse(input.at)).replace(/^To/, "to")}.`, "ok");
    went.done(w.key);
  };
  if (!went.list.length) return null;
  return (
    <section class="running" aria-labelledby="went-h">
      <h2 class="m-h" id="went-h">Time is up</h2>
      {went.list.map((w) => (
        <div key={w.key} class="actv card" role="group" aria-label={w.title}>
          <span class="actv-main">
            <span class="actv-ic"><Icon name="bell" size={14} /></span>
            <span class="actv-text"><span class="actv-title went-t">{w.title}</span><span class="muted">{momentLabel(w.at)}</span></span>
          </span>
          <span class="actv-btns">
            {canSet && againInput(w, 10) && WAITS.map(([minutes, label]) => <button key={minutes} type="button" class="tb-btn sm" disabled={busy} onClick={() => void again(w, minutes)}><FeedbackIcon state={ctl.feedback[`again:${w.key}:${minutes}`]} />{label}</button>)}
            <button type="button" class="tb-btn sm" aria-label={`Done with ${w.title}`} onClick={() => { ctl.haptic(); went.done(w.key); }}>Done</button>
          </span>
        </div>
      ))}
    </section>
  );
}
