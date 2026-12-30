// Board timer (Labs, timer.ts): the small clock in the corner of the board. It counts down the timer that ends
// first, says whose it is, and gives its starter a minute more or a stop. A screen reader hears when it starts, when a
// minute is left and when the time is up, not every second.
import { useLeaving } from "@mini/kit";
import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { clock, MINUTE, peerClocks, shownTimer, spoken, type LiveTimer } from "./timer";

/** How often the clock reads the time. Under a second, so the seconds turn over on time. */
export const TIMER_TICK_MS = 250;

/** Same rounded-up time as the visual clock, in words for reading without a live announcement. */
function remaining(left: number): string {
  const seconds = Math.ceil(left / 1000);
  const words = [Math.floor(seconds / 60) * MINUTE, (seconds % 60) * 1000].filter(ms => ms > 0).map(spoken).join(", ");
  return `${words} remaining`;
}

export function TimerPill({ mine, peers, onAdd, onStop }: {
  mine: LiveTimer | null;
  peers: Parameters<typeof shownTimer>[1];
  onAdd: () => void;
  onStop: () => void;
}): JSX.Element | null {
  const [now, setNow] = useState(() => Date.now());
  const leaves = useLeaving<HTMLDivElement>();
  const [clocks] = useState(peerClocks);
  const t = shownTimer(mine, peers, now, clocks(peers, Date.now()));
  const running = t !== null;
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), TIMER_TICK_MS);
    return () => clearInterval(id);
  }, [running]);
  if (!t) return null;
  const left = t.end - now, up = left <= 0, frac = up ? 0 : Math.min(1, left / t.len);
  const whose = t.mine ? "Your timer" : `${t.who}'s timer`;
  const said = up ? `${whose}: time's up.` : left <= MINUTE ? `${whose}: under a minute left.` : `${whose}: ${spoken(t.len)}.`;
  // The ring is drawn by its dash: a full circle is 100 units long, and what is left of it is the time left.
  return (
    <div ref={leaves} class="timer-pill" role="timer" aria-label={whose} data-peer-hue={t.mine ? undefined : t.hue % 8} data-up={up ? "" : undefined}>
      <svg class="timer-ring" viewBox="0 0 20 20" aria-hidden="true">
        <circle class="timer-track" cx="10" cy="10" r="8" pathLength="100" />
        <circle class="timer-left" cx="10" cy="10" r="8" pathLength="100" stroke-dasharray={`${(frac * 100).toFixed(2)} 100`} />
      </svg>
      <span class="timer-time" aria-hidden="true">{up ? "Time's up" : clock(left)}</span>
      {!up && <span class="sr-only">{remaining(left)}</span>}
      {!t.mine && <span class="timer-who" aria-hidden="true">{t.who}</span>}
      {t.mine && <button type="button" class="timer-btn" aria-label="Add a minute" title="Add a minute" onClick={onAdd}>+1</button>}
      {t.mine && <button type="button" class="timer-btn" aria-label="Stop the timer" title="Stop the timer" onClick={onStop}>Stop</button>}
      <p class="sr-only" role="status">{said}</p>
    </div>
  );
}
