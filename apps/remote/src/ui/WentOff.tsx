// The phone may be the one within reach when a timer or a reminder comes, so it says so as well as the computer: a word on whichever
// tab is open, and a card on the first one that stays until it is answered.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { REMINDER_DONE, REMINDER_LIST, REMINDER_MOVE, REMINDER_RESTORE, REMINDER_SET, actionProvided, againInput, cameThere, isObj, momentLabel, wentId, type WentOffOne } from "../model";
import type { RemoteCommandResult } from "../protocol";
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
  /** An older computer says less of what it can do: there a new one is set, and Done puts away the card. */
  const has = (...actions: string[]) => actions.every((a) => ctl.snapshot.apps.some((x) => x.actions?.some((y) => y.id === a)));
  const call = (action: string, input: Record<string, unknown>, key?: string) => ctl.send({ op: "invoke_action", action, input }, key);
  const landed = (r: RemoteCommandResult) => r.ok && r.status !== "pending";
  /** Put off where the computer keeps it, so it still opens what it is about, and nobody there waits for an answer to it as well. */
  const putOff = async (id: string, w: WentOffOne, input: { text: string; at: string }, minutes: number, key: string): Promise<RemoteCommandResult> => {
    const read = await call(REMINDER_LIST, {});
    if (!landed(read)) return read;
    const there = cameThere(read.output, id);
    // Marked as done on the computer or another phone meanwhile: this press came later, so it waits again first.
    if (!there.waits && there.done) {
      const back = await call(REMINDER_RESTORE, { id, came: { id, at: w.at, ...there.done } });
      if (!landed(back)) return back;
      there.waits = isObj(back.output) && back.output.restored === true;
    }
    if (there.waits) return call(REMINDER_MOVE, { id, to: minutes === 10 ? "soon" : "hour" }, key);
    return call(REMINDER_SET, there.about ? { ...input, about: there.about } : input, key);
  };
  const again = async (w: WentOffOne, minutes: number) => {
    const input = againInput(w, minutes);
    if (!input || busy) return;
    setBusy(true);
    ctl.haptic();
    const key = `again:${w.key}:${minutes}`, id = has(REMINDER_LIST, REMINDER_MOVE, REMINDER_RESTORE) ? wentId(w) : null;
    const r = await (id ? putOff(id, w, input, minutes, key) : call(REMINDER_SET, input, key));
    setBusy(false);
    if (!landed(r)) return;
    const next = isObj(r.output) && isObj(r.output.next) ? r.output.next.at : null;
    ctl.say(`It comes again ${momentLabel(typeof next === "number" ? next : Date.parse(input.at)).replace(/^To/, "to")}.`, "ok");
    went.done(w.key);
  };
  /** Done here is done on the computer too. One that was answered there already is left alone: done twice, one that repeats would miss its next time. */
  const finish = async (w: WentOffOne) => {
    ctl.haptic();
    went.done(w.key);
    const id = has(REMINDER_LIST, REMINDER_DONE) ? wentId(w) : null;
    if (!id) return;
    const read = await call(REMINDER_LIST, {});
    if (landed(read) && cameThere(read.output, id).waits) await call(REMINDER_DONE, { id });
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
            <button type="button" class="tb-btn sm" aria-label={`Done with ${w.title}`} onClick={() => void finish(w)}>Done</button>
          </span>
        </div>
      ))}
    </section>
  );
}
