// The line over a summary: "Rows by", "Across" and "Show", each a button that says what is chosen and opens its choices. Only what
// makes sense for the columns there are is offered (asked.ts).
import { Button, Icon, IconButton, Listbox, Popover } from "@mini/kit";
import type { Every, Sheet } from "@mini/tables";
import { type By, canPart, type CrossFigure, type PartOf } from "@mini/tables/ask";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { type Asked, byName, byOf, canCrossBy, canGroup, columnsThat, figureName, MOST_FIGURES, type Op, opName, opsOf, PARTS, STEPS } from "./asked";

type Change = (next: Partial<Pick<Asked, "rows" | "across" | "figures">>) => void;
const WIDTH = 288, NONE = "-1";

function Pill({ name, says, children }: { name: string; says: string; children: (close: () => void) => ComponentChildren }) {
  const [at, setAt] = useState<{ x: number; y: number }>(), close = () => setAt(undefined);
  return <>
    <button type="button" class="sum-pill" aria-haspopup="dialog" aria-expanded={!!at} aria-label={`${name} ${says}`} title={`${name} ${says}`}
      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? undefined : { x: Math.max(8, Math.min(r.left, window.innerWidth - WIDTH - 8)), y: r.bottom + 4 }); }}>
      <span class="sum-pill-k">{name}</span><span class="sum-pill-v">{says}</span><Icon name="down" size={12} />
    </button>
    {at && <Popover x={at.x} y={at.y} width={WIDTH} role="dialog" label={name} onClose={close}><div class="sum-pop">{children(close)}</div></Popover>}
  </>;
}

const option = (sheet: Sheet) => (c: number) => ({ value: String(c), label: sheet.columns[c].name });
const Step = ({ by, onEvery }: { by: By; onEvery: (every: Every) => void }) => (by.every ? <Listbox label="In steps of" value={by.every} options={STEPS} onChange={onEvery} /> : null);

export function RowsPill({ sheet, asked, onChange }: { sheet: Sheet; asked: Asked; onChange: Change }) {
  const { rows, across } = asked, [first, second] = rows, over = across ? [across.column] : [];
  /** A column that stands across already goes down instead, and nothing stays across twice. */
  const set = (next: By[]) => onChange({ rows: next, ...(across && next.some((b) => b.column === across.column) ? { across: undefined } : {}) });
  return (
    <Pill name="Rows by" says={rows.map((b) => byName(sheet, b)).join(", then ")}>{() => <>
      <Listbox label="Rows by" value={String(first.column)} options={columnsThat(sheet, canGroup, second ? [second.column] : [], first.column).map(option(sheet))} onChange={(v) => set([byOf(sheet, Number(v)), ...(second ? [second] : [])])} />
      <Step by={first} onEvery={(every) => set([{ ...first, every }, ...(second ? [second] : [])])} />
      <Listbox label="Then by" value={second ? String(second.column) : NONE} options={[{ value: NONE, label: "Nothing more" }, ...columnsThat(sheet, canGroup, [first.column, ...over], second?.column).map(option(sheet))]} onChange={(v) => set(v === NONE ? [first] : [first, byOf(sheet, Number(v))])} />
      {second && <Step by={second} onEvery={(every) => set([first, { ...second, every }])} />}
    </>}</Pill>
  );
}
export function AcrossPill({ sheet, asked, onChange }: { sheet: Sheet; asked: Asked; onChange: Change }) {
  const { rows, across } = asked;
  return (
    <Pill name="Across" says={across ? byName(sheet, across) : "Nothing"}>{() => <>
      <Listbox label="Across" value={across ? String(across.column) : NONE} options={[{ value: NONE, label: "Nothing" }, ...columnsThat(sheet, canCrossBy, rows.map((r) => r.column), across?.column).map(option(sheet))]} onChange={(v) => onChange({ across: v === NONE ? undefined : byOf(sheet, Number(v)) })} />
      {across && <Step by={across} onEvery={(every) => onChange({ across: { ...across, every } })} />}
    </>}</Pill>
  );
}

const ROWS = "rows";
function Figure({ sheet, figure, only, onChange, onRemove }: { sheet: Sheet; figure: CrossFigure; only: boolean; onChange: (f: CrossFigure) => void; onRemove: () => void }) {
  const m = figure.measure, column = m.of === "rows" ? -1 : m.column, part = (f: CrossFigure): CrossFigure => (figure.part && canPart(f.measure) ? { ...f, part: figure.part } : f);
  const from = [{ value: ROWS, label: "How many rows" }, ...sheet.columns.map((_, i) => i).filter((c) => opsOf(sheet, c).length).map(option(sheet))];
  return (
    <fieldset class="sum-fig">
      <legend class="sr-only">{figureName(sheet, figure)}</legend>
      <div class="sum-fig-top"><Listbox ariaLabel="Figure of" width="100%" value={m.of === "rows" ? ROWS : String(column)} options={from} onChange={(v) => { const c = Number(v); onChange(part(v === ROWS ? { measure: { of: "rows" } } : { measure: { of: opsOf(sheet, c).includes(m.of as Op) ? (m.of as Op) : opsOf(sheet, c)[0], column: c } })); }} />
        {!only && <IconButton icon="x" size={14} label={`Leave out ${figureName(sheet, figure)}`} onClick={onRemove} />}</div>
      {m.of !== "rows" && opsOf(sheet, column).length > 1 && <Listbox ariaLabel="How it is worked out" value={m.of as Op} options={opsOf(sheet, column).map((op) => ({ value: op, label: opName(sheet, column, op) }))} onChange={(of) => onChange(part({ measure: { of, column } }))} />}
      {canPart(m) && <Listbox ariaLabel="Shown as" value={figure.part ?? "none"} options={PARTS} onChange={(p) => onChange({ measure: m, ...(p === "none" ? {} : { part: p as PartOf }) })} />}
    </fieldset>
  );
}
export function ShowPill({ sheet, asked, onChange }: { sheet: Sheet; asked: Asked; onChange: Change }) {
  const { figures } = asked, names = figures.map((f) => figureName(sheet, f)), used = (f: CrossFigure): boolean => names.includes(figureName(sheet, f));
  /** One more that is not there yet: how many rows, then the first figure in another way. */
  const more = (): CrossFigure | undefined => [{ measure: { of: "rows" } } as CrossFigure, ...figures.filter((f) => canPart(f.measure) && !f.part).map((f): CrossFigure => ({ ...f, part: "all" })), ...sheet.columns.flatMap((_, column) => opsOf(sheet, column).map((of): CrossFigure => ({ measure: { of, column } })))].find((f) => !used(f));
  return (
    <Pill name="Show" says={names.length > 1 ? `${names[0]} and ${names.length - 1} more` : names[0]}>{() => <>
      {figures.map((f, i) => <Figure key={i} sheet={sheet} figure={f} only={figures.length < 2} onChange={(next) => onChange({ figures: figures.map((x, k) => (k === i ? next : x)) })} onRemove={() => onChange({ figures: figures.filter((_, k) => k !== i) })} />)}
      {figures.length < MOST_FIGURES ? <Button size="sm" icon="plus" onClick={() => { const f = more(); if (f) onChange({ figures: [...figures, f] }); }}>Add a figure</Button> : <p class="hint">Up to {MOST_FIGURES} figures side by side.</p>}
    </>}</Pill>
  );
}
