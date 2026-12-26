// "When to start": they say when they want to eat, and each dish of the day says when to begin. Mini can remind them, with its own timers.
import { BusyButton, Button, Checkbox, Dialog, ErrorNote, LinkButton, NumberField, TimeField } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { call, type Desk, words } from "./api";
import { dayInWords, dayOf } from "./days";
import { LIMITS, minutesText } from "./dish";
import { startTimer, useTimers } from "./neighbours";
import { Words } from "./parts";
import { clock } from "./remind";
import { listed } from "./sentences";
import { clockOf, firstOffer, minutesUntil, nextAt, startsFor, type Timed } from "./startTimes";
import { useSeconds } from "./TimerBar";

/** How long a dish takes when it does not say. */
const USUAL_MINUTES = 30;

export function StartDialog({ dish, desk, onClose }: { dish: { id: string; name: string; minutes: number | null }; desk: Desk; onClose: () => void }) {
  const [minutes, setMinutes] = useState<number | null>(dish.minutes ?? USUAL_MINUTES), [eat, setEat] = useState(() => firstOffer(dish.minutes ?? USUAL_MINUTES, Date.now()));
  /** What else is planned for today, and which of it is left out here. */
  const [others, setOthers] = useState<Timed[]>([]), [out, setOut] = useState<ReadonlySet<string>>(new Set()), [busy, setBusy] = useState(false), [error, setError] = useState(""), [asks, setAsks] = useState(false);
  /** Those a timer was set for before another one failed: trying again leaves them alone. */
  const [set, setSet] = useState<ReadonlySet<string>>(new Set());
  const canRemind = useTimers(), now = useSeconds(true);
  useEffect(() => {
    let live = true;
    call("cookbook.week.get.v1", { from: desk.today, days: 1 }).then((w) => {
      const seen = new Set([dish.id]), all = (w.days[0]?.meals ?? []).flatMap((m) => { if (!m.dish || !m.minutes || seen.has(m.dish)) return []; seen.add(m.dish); return [{ id: m.dish, name: m.name, minutes: m.minutes }]; });
      if (live) setOthers(all);
    }, () => { /* Without the plan it is about this dish alone. */ });
    return () => { live = false; };
  }, []);
  const valid = minutes !== null && Number.isInteger(minutes) && minutes >= 1 && minutes <= LIMITS.minutes, at = nextAt(eat, now);
  const { rows, soonest } = at && valid ? startsFor([{ id: dish.id, name: dish.name, minutes }, ...others.filter((d) => !out.has(d.id))], at, now) : { rows: [], soonest: null };
  const say = (t: number): string => { const day = dayOf(new Date(t)); return `${day === desk.today ? "" : `${dayInWords(day, desk.today)} `}${clock(clockOf(t))}`; };
  const ahead = rows.filter((r) => r.at > now + 60_000 && !set.has(r.id));
  async function remind(): Promise<void> {
    if (busy || !ahead.length) return;
    setBusy(true); setError("");
    const done: string[] = [], ids = new Set(set);
    try {
      for (const r of ahead) { await startTimer(`Start cooking ${r.name}`, minutesUntil(r.at, Date.now()), () => setAsks(true)); setAsks(false); ids.add(r.id); done.push(`${r.name} at ${say(r.at)}`); }
      desk.tell(`Mini tells you when to start ${listed(done)}.`); onClose();
    } catch (e) { setError(`${done.length ? `Set for ${listed(done)}. ` : ""}${words(e)}`); setSet(ids); setAsks(false); setBusy(false); }
  }
  return (
    <Dialog title="When to start" sub="Say when you want to eat, and see when to begin." width={420} onClose={onClose}
      footer={canRemind && ahead.length > 0 ? <><Button onClick={onClose}>Close</Button><BusyButton kind="primary" busy={busy} busyLabel="Setting…" onClick={() => void remind()}>Remind me</BusyButton></> : <Button kind="primary" onClick={onClose}>Done</Button>}>
      <div class="fields">
        <TimeField label="Eat at" value={eat} onInput={setEat} />
        {!dish.minutes && <NumberField label={`Minutes for ${dish.name}`} value={minutes} min={1} max={LIMITS.minutes} steppers onInput={setMinutes} />}
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        {rows.length > 0 && <ul role="list" class="starts" aria-label="When to start">{rows.map((r) => <li key={r.id} class="start-row"><strong class="num start-at">{r.at <= now + 60_000 ? "Now" : say(r.at)}</strong><span><Words>{r.name}</Words> <span class="muted small">{minutesText(r.minutes)}</span></span></li>)}</ul>}
        {soonest && <p role="status">{`That is too soon for ${rows[0]?.name}. If you start now, you can eat at ${say(soonest)}.`} <LinkButton size="inline" onClick={() => setEat(clockOf(Math.ceil(soonest / 300_000) * 300_000))}>Use that</LinkButton></p>}
        {others.length > 0 && <fieldset class="with"><legend class="muted small">Also planned for today</legend>{others.map((d) => <Checkbox key={d.id} checked={!out.has(d.id)} onChange={(on) => { const next = new Set(out); if (on) next.delete(d.id); else next.add(d.id); setOut(next); }} label={<Words>{d.name}</Words>} />)}</fieldset>}
        {asks && <p role="status" class="muted small">Mini asks you first.</p>}
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}
