import { RollingFigures } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import type { Row } from "./core";
import { currentHour, daySoFar, daySummary, dayOf, type QuickIntention, topIntentions } from "./todayGlanceModel";
import "./today-glance.css";

const minutes = (n: number) => `${n} ${n === 1 ? "minute" : "minutes"}`;

/** The time now, read again each minute. */
export function useMinute(): number {
  const [now, setNow] = useState(Date.now());
  // No timer while the shell has this frame parked; showing it again reads the clock at once.
  useEffect(() => {
    const tick = () => setNow(Date.now());
    if (typeof mini.activeInterval === "function") return mini.activeInterval(tick, 60000, { immediate: true, resume: "always" });
    const id = setInterval(tick, 60000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** The hour in progress: what it is for, and how much of it is left, refreshed each minute. */
export function NowCard({ hours, onClose, onStart }: { hours: Row[]; onClose?: (hour: Row) => void; /** To its page, with its time running. */ onStart?: (hour: Row) => void }) {
  const now = useMinute();
  const live = currentHour(hours, now);
  if (!live) return null;
  const left = `${minutes(live.remaining)} left`;
  return <section class="now-card" data-flip-key="now" aria-label="Current hour">
    <p class="now-head"><span class="now-label">Now</span><strong>{String(live.hour.intention)}</strong>
      <span class="now-acts">{onClose && <button type="button" class="now-close" aria-label={`Close out ${String(live.hour.intention)} now`} onClick={() => onClose(live.hour)}>Close out</button>}{onStart && <button type="button" aria-label={`Start ${String(live.hour.intention)} now`} onClick={() => onStart(live.hour)}>Start</button>}</span></p>
    <progress max={60} value={live.elapsed} aria-label="Time used this hour" aria-valuetext={`${minutes(live.elapsed)} in, ${left}`} />
    <p class="now-meta quiet"><span>{minutes(live.elapsed)} in</span><span>{left}</span></p>
  </section>;
}

/** Up to four of the person's most-used intentions; a tap fills the intention and its category. `first`: what gets the week to the hours wanted, with its reason (Labs). */
export function IntentionChips({ hours, intention, onPick, first }: { hours: Row[]; intention: string; onPick: (pick: QuickIntention) => void; first?: { title: string; category: string; note: string } | null }) {
  const picks = topIntentions(hours).filter(p => p.intention.toLowerCase() !== first?.title.toLowerCase());
  if (picks.length === 0 && !first) return null;
  return <fieldset class="intent-chips" aria-label="Recent intentions">
    {first && <button key="first" type="button" class="intent-chip" aria-pressed={intention.trim() === first.title} title={`${first.title}. ${first.note}`} onClick={() => onPick({ intention: first.title, category: first.category })}>{first.title}<span class="quiet"> · {first.note}</span></button>}
    {picks.map(p => <button key={p.intention} type="button" class="intent-chip" aria-pressed={intention.trim() === p.intention} onClick={() => onPick(p)}>{p.intention}</button>)}
  </fieldset>;
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One quiet line over today's timeline: hours planned and closed, with a small badge on the first hour of the day. */
export function TodaySoFar({ hours }: { hours: Row[] }) {
  const day = dayOf(new Date());
  const { planned, closed } = daySoFar(hours, day);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(id);
  }, [copied]);
  if (planned === 0) return null;
  const copy = () => {
    if (!navigator.clipboard?.writeText) return;
    navigator.clipboard.writeText(daySummary(hours, day)).then(() => setCopied(true), () => {});
  };
  return <p class="so-far quiet"><span><RollingFigures text={`Today so far: ${count(planned, "hour")} planned · ${closed} closed`}/></span>{planned === 1 && <span class="badge-new">First hour</span>}
    <button type="button" class="so-far-copy" onClick={copy}>{copied ? "Copied" : "Copy today's summary"}</button><span class="sr-only" role="status">{copied ? "Today's summary copied." : ""}</span></p>;
}
