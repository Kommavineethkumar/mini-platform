// The two small drawings of the app. Both only repeat what words beside them say.
//  - Sun: the edition's own light. It stands high while everything is unread, sinks as posts are read, and rests on the horizon at the end.
//  - Rhythm: eight weekly ticks that show how often a site posts.
import { useFieldId } from "@mini/kit";
import { hasRhythm, rhythmWords, tickHeight, weeksOf } from "./rhythm";
import type { Post } from "../core/types";

export function Sun({ done, size = 40 }: { /** 0 to 1 */ done: number; size?: number }) {
  const clip = useFieldId("sky");
  return (
    <svg class="sun" width={size} height={size * 0.6} viewBox="0 0 40 24" fill="none" aria-hidden="true">
      <clipPath id={clip}><rect x="0" y="0" width="40" height="19" /></clipPath>
      <g clip-path={`url(#${clip})`}><circle class="disc" cx="20" cy="8.5" r="6.5" fill="currentColor" transform={`translate(0 ${(Math.min(1, Math.max(0, done)) * 12).toFixed(2)})`} /></g>
      <path d="M3 20h34" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
    </svg>
  );
}

const HIGH = 14;
export function Rhythm({ posts }: { posts: Post[] | undefined }) {
  const weeks = posts ? weeksOf(posts) : [];
  if (!hasRhythm(weeks)) return null;
  const words = rhythmWords(weeks);
  return (
    <svg class="rhythm" width="37" height={HIGH} viewBox={`0 0 37 ${HIGH}`} role="img" aria-label={words}>
      <title>{words}</title>
      {weeks.map((n, i) => n !== null && <rect key={i} data-now={i === weeks.length - 1 ? "" : undefined} x={i * 5} y={HIGH - HIGH * tickHeight(n)} width="2" height={HIGH * tickHeight(n)} rx="1" />)}
    </svg>
  );
}
