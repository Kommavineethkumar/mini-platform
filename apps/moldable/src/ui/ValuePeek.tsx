// A result as the reader wants it: the first rows of its table, or its chart, with the way to all of it beside.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, useMakesRoom } from "@mini/kit";
import { buildPeek, PEEK_BARS, PEEK_ROWS, peekNote, peekView, type PeekSpec } from "../core/peek";
import type { Session } from "../core/session";
import { preview } from "../core/views";
import { ListView, TableView, type Inspect } from "./BasicViews";
import { ChartView } from "./ChartViews";

export function ValuePeek({ value, session, onInspect, again = false }: { value: unknown; session: Session; onInspect: Inspect; again?: boolean }) {
  const view = useMemo(() => peekView(session.views.viewsFor(value)), [session, value]);
  const [spec, setSpec] = useState<PeekSpec>();
  useEffect(() => {
    let live = true;
    setSpec(undefined);
    if (view) void buildPeek(view, value).then((s) => { if (live) setSpec(s); });
    return () => { live = false; };
  }, [view, value]);
  // The table or chart is ready a moment after the run: it drops in over its own line, which makes room for it. Not on one more run of the same script.
  const box = useRef<HTMLDivElement>(null);
  useMakesRoom(box, spec && !again ? "view" : "", ":scope > .mo-peek-view");
  const label = preview(value, 100);
  const note = spec && peekNote(spec);
  return (
    <div ref={box} class="mo-peek">
      {spec && (
        <div class="mo-peek-view">
          {spec.kind === "table" ? <TableView {...spec} max={PEEK_ROWS} onInspect={onInspect} />
            : spec.kind === "list" ? <ListView rows={spec.rows.slice(0, PEEK_ROWS)} onInspect={onInspect} />
            : <ChartView small spec={spec.kind === "bars" ? { ...spec, items: spec.items.slice(0, PEEK_BARS) } : spec} onInspect={onInspect} />}
        </div>
      )}
      <p class="mo-peek-foot">{spec ? note && <span>{note}</span> : <code>{label}</code>}<Button size="sm" onClick={() => onInspect(value, label)}>Inspect</Button></p>
    </div>
  );
}
