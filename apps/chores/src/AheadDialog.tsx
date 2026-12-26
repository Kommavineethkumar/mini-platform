// Who does what in the next four weeks (ahead.ts). Nothing is kept or sent; "Copy as text" puts what is shown on the clipboard.
import { Button, Dialog, ListRow } from "@mini/kit";
import { Fragment } from "preact";
import { useMemo, useState } from "preact/hooks";
import { aheadText, myTurns, turnParts, weekTitle, weeksAhead } from "./ahead";
import { copyText } from "@mini/kit/src/copyText";
import { capital } from "./days";
import type { Shared } from "./useShared";

export function AheadDialog({ shared, today, onOpen, onClose }: { shared: Shared; today: string; onOpen: (id: string) => void; onClose: () => void }) {
  const { entries, me, place } = shared;
  const [copied, setCopied] = useState("");
  const weeks = useMemo(() => weeksAhead(entries, me.id, today), [entries, me.id, today]), mine = myTurns(weeks, me.id);
  const copy = async () => setCopied((await copyText(aheadText(weeks, me, place))) ? "Copied." : "Mini could not copy it here.");
  return (
    <Dialog title="Who does what" sub={`The next four weeks in ${place}, if each chore is done on its day.${mine ? ` ${mine === 1 ? "One turn is" : `${mine} turns are`} yours.` : ""}`} width={520} onClose={onClose}
      footer={<><span class="ch-foot-start muted" role="status">{copied}</span><Button icon="copy" disabled={!weeks.length} onClick={() => void copy()}>Copy as text</Button><Button kind="primary" onClick={onClose}>Close</Button></>}>
      <div class="ch-ahead">
        {weeks.length === 0 && <p class="muted">Nothing is due in the next four weeks.</p>}
        {weeks.map((w) => (
          <section key={w.from} aria-labelledby={`ch-week-${w.from}`}>
            <h3 id={`ch-week-${w.from}`} class="ch-group mini-home-label">{weekTitle(w, today)}</h3>
            {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
            <ul role="list">{w.chores.map((c) => { const parts = turnParts(c, me.id, today).map((p, i) => ({ ...p, text: i ? p.text : capital(p.text) })); return (
              <li key={c.id}><ListRow wrap title={c.name} aria-label={`${c.name}: ${parts.map((p) => p.text).join(", ")}`} onClick={() => onOpen(c.id)}
                sub={parts.map((p, i) => <Fragment key={i}><span class="ch-turn" data-yours={p.mine ? "" : undefined}>{p.text}</span>{i < parts.length - 1 && " · "}</Fragment>)} /></li>
            ); })}</ul>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
