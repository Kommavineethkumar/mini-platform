// What got done lately, by all of you (lately.ts), with a quiet way to say thank you.
import { Button, Dialog, ListRow, useKeepFocus } from "@mini/kit";
import { useMemo, useRef } from "preact/hooks";
import { lately, type LatelyDone, latelyTitle } from "./lately";
import { mayThank, namesText } from "./shared";
import type { Shared } from "./useShared";

export function LatelyDialog({ shared, today, onOpen, onThank, onClose }: { shared: Shared; today: string; onOpen: (id: string) => void; onThank: (d: LatelyDone) => void; onClose: () => void }) {
  const { list, me, mayWrite, place } = shared, box = useRef<HTMLDivElement>(null);
  const days = useMemo(() => lately(list ?? [], today), [list, today]);
  // "Say thanks" goes once it is said.
  useKeepFocus(box);
  return (
    <Dialog title="What got done" sub={`The last two weeks in ${place}.`} width={520} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>Close</Button>}>
      <div class="ch-ahead ch-lately" ref={box}>
        {days.length === 0 && <p class="muted">Nothing yet. What anyone marks done shows here.</p>}
        {days.map(({ day, done }) => (
          <section key={day} aria-labelledby={`ch-did-${day}`}>
            <h3 id={`ch-did-${day}`} class="ch-group mini-home-label">{latelyTitle(day, today)}</h3>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            <ul role="list">{done.map((d) => { const { chore: c, done: h } = d, name = c.row.name, who = h.mine ? "You" : (h.by?.name ?? ""); const sub = [`${who}${h.with ? `, with ${namesText(h.with, me.id)}` : ""}`, h.note, h.thanks.length > 0 && `Thanks from ${namesText(h.thanks, me.id)}`].filter(Boolean).join(" · "); return (
              <li key={`${c.chore.id}:${h.by?.id}`}><ListRow wrap title={name} sub={sub} aria-label={`${name}: ${sub.replaceAll(" · ", ", ")}`} onClick={() => onOpen(c.chore.id)}
                actions={mayWrite && mayThank(h, c, me.id, today) && <Button size="sm" label={`Say thanks to ${h.by?.name} for ${name}`} onClick={() => onThank(d)}>Say thanks</Button>} /></li>
            ); })}</ul>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
