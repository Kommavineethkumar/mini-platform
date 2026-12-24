// What a search found in what was written down in meetings (saidFound.ts), under the header: a few lines, each a press from its meeting.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, ListRow } from "@mini/kit";
import { saidWhere, type Said, type SaidKind } from "./saidFound";

const FEW = 3, MANY = 20;
const ICON: Record<SaidKind, string> = { decided: "check", step: "right", point: "list" };

export function SaidFound({ found, query, me, onOpen }: { found: readonly Said[]; query: string; /** The person's id. */ me: string; onOpen: (s: Said) => void }) {
  const [all, setAll] = useState(false), root = useRef<HTMLElement>(null), opened = useRef(false);
  useEffect(() => setAll(false), [query]);
  // "More" goes as it is pressed: the keyboard moves on to the first line it brought.
  useLayoutEffect(() => {
    if (!all || !opened.current) return;
    opened.current = false;
    root.current?.querySelectorAll<HTMLElement>("li button, li [role=button]")[FEW]?.focus();
  }, [all]);
  if (found.length === 0) return null;
  const shown = found.slice(0, all ? MANY : found.length === FEW + 1 ? FEW + 1 : FEW), rest = found.length - shown.length;
  return (
    <section ref={root} class="said-found" aria-label="Written down in your meetings">
      <p class="said-head" role="status">{found.length === 1 ? "1 line" : `${found.length} lines`} written down in your meetings</p>
      <ul class="said-list">
        {shown.map((s) => (
          <li key={s.id}><ListRow size="sm" title={<bdi>{s.text}</bdi>} tip={s.text} sub={saidWhere(s, me)} lead={<span class="bring-mark"><Icon name={ICON[s.kind]} size={13} /></span>} onClick={() => onOpen(s)} /></li>
        ))}
      </ul>
      {rest > 0 && (all ? <p class="said-head">and {rest} more. Type more letters to narrow it down.</p>
        : <Button size="sm" kind="ghost" class="gr-more" onClick={() => { opened.current = true; setAll(true); }}>{rest} more</Button>)}
    </section>
  );
}
