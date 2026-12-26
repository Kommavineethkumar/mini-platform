import { Disclosure, LinkButton } from "@mini/kit";
import { useState } from "preact/hooks";
import type { Row } from "./core";
import { totalTime } from "./backlogFind";

/** How many are drawn at once: the last ones completed are the ones looked for. */
const STEP = 30;

/** What was completed, the last one first, folded away under the backlog: one marked by mistake is found and opened again. */
export function DoneItems({ items, onOpenAgain }: { items: Row[]; onOpenAgain: (item: Row) => void }) {
  const [most, setMost] = useState(STEP);
  if (items.length === 0) return null;
  const last = [...items].sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")));
  return <div class="backlog-done"><Disclosure title={`Completed (${items.length.toLocaleString()})`}>
    <ul>{last.slice(0, most).map((b) => <li key={String(b.id)}>
      <span><span class="backlog-done-title">{String(b.title)}</span>{Number(b.minutes) > 0 && <span class="backlog-done-time"> · {totalTime([b])}</span>}</span>
      {/* One brought in from an old backup has no change stamp to change it by. */}
      {typeof b.updatedAt === "string" && <button type="button" class="row-extra" aria-label={`Open again: ${String(b.title)}`} onClick={() => onOpenAgain(b)}>Open again</button>}
    </li>)}</ul>
    {last.length > most && <LinkButton onClick={() => setMost(most + STEP)}>Show more</LinkButton>}
  </Disclosure></div>;
}
