// Go through photos (Labs): one thin line for the whole folder: where you are, and what you said of each. Kept stands tall, not sure half
// way, left low, so it reads without its colours.
import { useMemo } from "preact/hooks";
import type { Choice } from "./choose";

const TALL: Record<Choice, number> = { keep: 10, unsure: 6, leave: 2.5 };
export function stripPaths(choices: readonly (Choice | undefined)[]): Record<Choice, string> {
  const out: Record<Choice, string> = { keep: "", leave: "", unsure: "" };
  for (let i = 0; i < choices.length;) {
    const choice = choices[i];
    let to = i + 1;
    while (to < choices.length && choices[to] === choice) to++;
    if (choice) out[choice] += `M${i} 10V${10 - TALL[choice]}H${to}V10Z`;
    i = to;
  }
  return out;
}
export function Strip({ choices, at, onGo }: { choices: readonly (Choice | undefined)[]; at: number; onGo: (index: number) => void }) {
  const paths = useMemo(() => stripPaths(choices), [choices]), count = Math.max(1, choices.length);
  // For the pointer only; the arrow keys go everywhere it leads, and the words beside it say the same
  return <div class="ph-strip" aria-hidden="true" onClick={(e) => { const box = e.currentTarget.getBoundingClientRect(); onGo(Math.min(count - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * count)))); }}>
    <svg aria-hidden="true" viewBox={`0 0 ${count} 10`} preserveAspectRatio="none">{(Object.keys(paths) as Choice[]).map((choice) => <path key={choice} data-mark={choice} d={paths[choice]} />)}</svg>
    <i class="ph-here" style={{ left: `${((at + 0.5) / count) * 100}%` }} />
  </div>;
}
