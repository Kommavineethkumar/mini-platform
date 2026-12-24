// The Reminders page's way to a timer or the stopwatch, for whoever does not know the island starts them too; and the stopwatch
// itself while there is one, with every lap (the island has room for the last few).
import { useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { ISLAND_TIMER } from "@mini/sdk/island";
import { startTimer } from "../../state/reminderTimers";
import { lapStopwatch, pauseStopwatch, startStopwatch, stopStopwatch, stopwatch } from "../../state/stopwatch";
import { lapTimes, said, total } from "../../state/stopwatchModel";
import { useNow } from "../common/hooks";

/** Laps shown before "Show all". */
const LAPS = 8;

export function TimerStarts() {
  return (
    <div class="rem-timers" role="group" aria-label="Start a timer">
      <span class="muted">Start a timer</span>
      {ISLAND_TIMER.minutes.map((m) => <Button key={m} size="sm" onClick={() => void startTimer(m)}>{m} min</Button>)}
      {!stopwatch.value && <Button size="sm" icon="clock" onClick={startStopwatch}>Stopwatch</Button>}
    </div>
  );
}

export function StopwatchCard() {
  const s = stopwatch.value, running = typeof s?.from === "number";
  const [every, setEvery] = useState(false);
  useNow(500, running);
  if (!s) return null;
  const laps = lapTimes(s.laps).map((t, i) => ({ n: i + 1, t })).reverse(), shown = every ? laps : laps.slice(0, LAPS);
  return (
    <section class="rem-watch" aria-label="Stopwatch">
      <div class="rem-watch-top">
        <span class="rem-text"><span class="rem-name">Stopwatch</span><span class="muted rem-when">{running ? "Running" : "Paused"}</span></span>
        <span class="rem-watch-time num" role="timer">{said(total(s, Date.now()))}</span>
        <span class="rem-watch-acts">
          <Button size="sm" onClick={running ? pauseStopwatch : startStopwatch}>{running ? "Pause" : "Resume"}</Button>
          {running && <Button size="sm" onClick={lapStopwatch}>Lap</Button>}
          <Button size="sm" onClick={stopStopwatch}>Stop</Button>
        </span>
      </div>
      {laps.length > 0 && (
        <ul class="rem-laps" aria-label="Laps, newest first">
          {shown.map((l) => <li key={l.n}><span class="muted">Lap {l.n}</span><span class="num">{said(l.t)}</span></li>)}
        </ul>
      )}
      {laps.length > shown.length && <Button size="sm" kind="ghost" onClick={() => setEvery(true)}>Show all {laps.length} laps</Button>}
    </section>
  );
}
