import { type ComponentChildren, Fragment } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { changedParts, type DiffRow, type LineRow } from "./diff";

/** More rows than this are not drawn (a rewrite of a very long file); the note says so. */
const MAX_ROWS = 4000;
/** A longer stretch opens this many lines at a time. */
export const OPEN_LINES = 400;

const gapKey = (lines: readonly LineRow[]): string => `${lines[0]?.a}:${lines[0]?.b}`;

/** `signs`: what + and − are called, "Added" and "Removed" unless said. `before`: what stands above the row at `i`, when something does. */
export function DiffView({ rows, note, label, signs = { add: "Added", del: "Removed" }, before }: { rows: DiffRow[]; note?: string; label: string; signs?: { add: string; del: string }; before?(i: number): ComponentChildren }) {
  // How many of the unchanged lines behind a row are shown, by the line they begin at. A press on the row shows them, where the view has them.
  const [open, setOpen] = useState<ReadonlyMap<string, number>>(new Map()), box = useRef<HTMLElement>(null);
  const cut = rows.length > MAX_ROWS;
  const shown = useMemo((): DiffRow[] => {
    const first = cut ? rows.slice(0, MAX_ROWS) : rows;
    if (!open.size) return first;
    return first.flatMap((r): DiffRow[] => {
      const n = r.kind === "gap" && r.lines ? open.get(gapKey(r.lines)) ?? 0 : 0;
      if (r.kind !== "gap" || !r.lines || !n) return [r];
      const rest = r.lines.slice(n);
      return [...r.lines.slice(0, n), ...(rest.length ? [{ kind: "gap" as const, count: rest.length, lines: rest }] : [])];
    });
  }, [rows, open]);
  const more = (lines: readonly LineRow[]) => {
    // A row that stands after lines already shown belongs to the stretch they came from.
    const whole = rows.find((r) => r.kind === "gap" && r.lines?.includes(lines[0] as LineRow)), all = whole?.kind === "gap" ? whole.lines : undefined;
    if (!all) return;
    setOpen(new Map(open).set(gapKey(all), all.length - lines.length + OPEN_LINES));
    box.current?.focus({ preventScroll: true }); // the row that was pressed goes
  };
  const parts = useMemo(() => changedParts(shown), [shown]);
  // The number columns are as wide as the longest number here, so a short file does not lose a third of a narrow window to them.
  const digits = useMemo(() => String(shown.reduce((most, r) => (r.kind === "gap" ? most : Math.max(most, r.a ?? 0, r.b ?? 0)), 0)).length, [shown]);
  return (
    <section ref={box} class="diff" aria-label={label} tabIndex={0} style={{ "--digits": Math.max(2, digits) }}>
      {shown.map((r, i) => {
        if (r.kind === "gap" && r.lines) {
          const { lines, count } = r, words = `${count.toLocaleString()} unchanged ${count === 1 ? "line" : "lines"}`;
          return <div key={i} class="dr gap"><button type="button" class="gap-open" aria-label={`Show ${count > OPEN_LINES ? `the next ${OPEN_LINES} of ` : ""}${words}`} onClick={() => more(lines)}><Icon name="down" size={11} />{words}</button></div>;
        }
        if (r.kind === "gap") return <div key={i} class="dr gap"><span>{r.count.toLocaleString()} unchanged {r.count === 1 ? "line" : "lines"}</span></div>;
        const part = parts.get(i);
        const line = (
          <div key={i} class={`dr ${r.kind}`}>
            <span class="gut">
              <span class="ln" aria-hidden="true">{r.a ?? ""}</span><span class="ln" aria-hidden="true">{r.b ?? ""}</span>
              {r.kind === "ctx" ? <span class="sg" aria-hidden="true"> </span> : <span class="sg" role="img" aria-label={signs[r.kind]}>{r.kind === "add" ? "+" : "−"}</span>}
            </span>
            <span class="tx">{part ? <>{r.text.slice(0, part[0])}<span class="ch">{r.text.slice(...part)}</span>{r.text.slice(part[1])}</> : r.text}</span>
          </div>
        ), above = before?.(i);
        return above ? <Fragment key={i}>{above}{line}</Fragment> : line;
      })}
      {cut && <div class="dr gap"><span>Only the first {MAX_ROWS.toLocaleString()} rows are shown.</span></div>}
      {note && <div class="dr gap"><span>{note}</span></div>}
    </section>
  );
}
