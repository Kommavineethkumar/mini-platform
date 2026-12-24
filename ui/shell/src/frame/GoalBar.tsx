// How far a goal is, as a bar. The words beside it say the same, so it is hidden from a screen reader.
import "./goals.css";

export function GoalBar({ done, total }: { done: number; total: number }) {
  if (!total) return null;
  return <span class="goal-bar" data-all={done === total ? "" : undefined} aria-hidden="true"><span style={{ inlineSize: `${(done / total) * 100}%` }} /></span>;
}
