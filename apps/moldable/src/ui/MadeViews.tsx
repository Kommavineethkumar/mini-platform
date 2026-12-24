import { useEffect, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import type { Session, Tool } from "../core/session";

/** Views that the scripts of a shared page defined. They stay on the page until the person adds one to their own Tools. */
export function MadeViews({ from, mine }: { from: Session; mine: Session }) {
  const [, redraw] = useState(0);
  useEffect(() => {
    const offs = [from, mine].map((s) => s.onToolsChange(() => redraw((n) => n + 1)));
    return () => { for (const off of offs) off(); };
  }, [from, mine]);
  const made = from.listTools();
  if (!made.length) return null;
  const has = (t: Tool) => mine.listTools().some((x) => x.source === t.source);
  const add = (t: Tool) => {
    const taken = new Set(mine.listTools().map((x) => x.id));
    let id = t.id;
    for (let n = 2; taken.has(id); n++) id = `${t.id}-${n}`;
    void mine.saveTool({ id, title: t.title, source: t.source, enabled: true });
  };
  return (
    <ul class="sf-made" aria-label="Views this page makes">
      {made.map((t) => (
        <li key={t.id}>
          <span>{t.error ? `The view “${t.title}” does not work: ${t.error}.` : `This page makes a view: “${t.title}”.`}</span>
          {!t.error && (has(t) ? <span class="sf-muted">In your Tools</span> : <Button size="sm" onClick={() => add(t)}>Add to my Tools</Button>)}
        </li>
      ))}
    </ul>
  );
}
