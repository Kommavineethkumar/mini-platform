// The time left as a ring that empties, with the time in it. The words beside it say the same, so the ring is only a picture.
const SIZE = 200, STROKE = 10, R = (SIZE - STROKE) / 2, ROUND = 2 * Math.PI * R;

export function Dial({ left, total, paused, words, under }: { left: number; total: number; paused: boolean; words: string; under: string }) {
  const part = Math.max(0, Math.min(1, left / Math.max(1, total)));
  return <div class={`wk-dial${paused ? " is-paused" : ""}`} role="timer" aria-label={`${words} ${under}`}>
    <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true"><circle class="wk-track" cx={SIZE / 2} cy={SIZE / 2} r={R} fill="none" stroke-width={STROKE}/>
      {part > 0 && <circle class="wk-arc" cx={SIZE / 2} cy={SIZE / 2} r={R} fill="none" stroke-width={STROKE} stroke-linecap="round" stroke-dasharray={`${ROUND} ${ROUND}`} stroke-dashoffset={ROUND * (1 - part)} transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}/>}</svg>
    <p aria-hidden="true"><strong>{words}</strong><span>{under}</span></p>
  </div>;
}
