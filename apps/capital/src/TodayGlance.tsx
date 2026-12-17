import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import type { Row } from "./core";
import { currentHour } from "./todayGlance";
import "./today-glance.css";

const minutes = (n: number) => `${n} ${n === 1 ? "minute" : "minutes"}`;

/** The hour in progress: what it is for, and how much of it is left, refreshed each minute. */
export function NowCard({ hours }: { hours: Row[] }) {
  const [now, setNow] = useState(Date.now());
  // No timer while the shell has this frame parked; showing it again reads the clock at once.
  useEffect(() => {
    const tick = () => setNow(Date.now());
    if (typeof mini.activeInterval === "function") return mini.activeInterval(tick, 60000, { immediate: true, resume: "always" });
    const id = setInterval(tick, 60000);
    return () => clearInterval(id);
  }, []);
  const live = currentHour(hours, now);
  if (!live) return null;
  const left = `${minutes(live.remaining)} left`;
  return <section class="now-card" aria-label="Current hour">
    <p class="now-head"><span class="now-label">Now</span><strong>{String(live.hour.intention)}</strong></p>
    <progress max={60} value={live.elapsed} aria-label="Time used this hour" aria-valuetext={`${minutes(live.elapsed)} in, ${left}`} />
    <p class="now-meta quiet"><span>{minutes(live.elapsed)} in</span><span>{left}</span></p>
  </section>;
}
