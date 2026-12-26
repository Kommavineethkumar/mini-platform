// The choices of one chart, each a plain word, and only those that make sense for this table and for the rest of what is chosen
// (model.ts, `mend`). Every change shows at once in the chart beside them.
import type { Every, Measure, Question, Sheet } from "@mini/tables";
import { Checkbox, Listbox, Popover, Segmented } from "@mini/kit";
import type { VNode } from "preact";
import { type Chart, dated, groupable, type Kind, KINDS, kindsFor, measuresFor, MOST_PARTS, numbers, ordersFor, splittable, stacks, type Tall } from "./model";

const WIDTH = 304;
const EVERY: readonly { value: Every; label: string }[] = [{ value: "day", label: "Day" }, { value: "week", label: "Week" }, { value: "month", label: "Month" }, { value: "quarter", label: "Quarter" }, { value: "year", label: "Year" }, { value: "weekday", label: "Day of the week" }];
const WORK: Readonly<Record<Measure["of"], string>> = { rows: "Count the rows", sum: "Add up", average: "Average", middle: "Middle value", lowest: "Lowest", highest: "Highest", different: "Count different" };

export function KindSketch({ kind }: { kind: Kind }): VNode {
  const bar = (x: number, y: number, w: number, h: number, o = 1) => <rect key={`${x}${y}`} x={x} y={y} width={w} height={h} rx="1.2" opacity={o} />;
  return <svg viewBox="0 0 28 20" class="ch-sketch" aria-hidden="true" fill="currentColor">{
    kind === "bars" ? [bar(3, 10, 5, 8, 0.55), bar(11.5, 3, 5, 15), bar(20, 7, 5, 11, 0.55)]
      : kind === "lying" ? [bar(3, 2.5, 21, 4), bar(3, 8.5, 14, 4, 0.55), bar(3, 14.5, 9, 4, 0.55)]
        : kind === "line" ? <path d="M3 15L10 9L16 12L25 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
          : kind === "area" ? <><path d="M3 15L10 9L16 12L25 4V18H3Z" opacity=".3" /><path d="M3 15L10 9L16 12L25 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></>
            : kind === "donut" ? <><path d="M14 2A8 8 0 0 1 20.9 14L17.5 12A4 4 0 0 0 14 6Z" /><path d="M20 15.3A8 8 0 1 1 12.6 2.1V6.2A4 4 0 1 0 16.7 13Z" opacity=".5" /></>
              : kind === "dots" ? [[6, 14], [11, 11], [14, 14], [18, 7], [23, 4]].map(([x, y], i) => <circle key={x} cx={x} cy={y} r="2" opacity={i % 2 ? 1 : 0.55} />)
                : <><path d="M6 6L9 3.5V16.5M5 16.5H13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /><path d="M21 14V6M17.8 9L21 5.6L24.2 9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" opacity=".6" /></>
  }</svg>;
}

export function Settings({ sheet, c, at, onChange, onClose, narrow, wide }: { /** There is room for two charts beside each other. */ wide: boolean; sheet: Sheet; c: Chart; at: { x: number; y: number }; onChange: (c: Chart) => void; onClose: () => void; /** Find or conditions leave some rows out just now. */ narrow: boolean }) {
  const q = c.q, m = q.measure, name = (i: number) => sheet.columns[i].name, option = (i: number) => ({ value: String(i), label: name(i) }), figure = c.kind === "figure", dots = c.kind === "dots", nums = numbers(sheet), days = dated(sheet);
  const put = (change: Partial<Chart>) => onChange({ ...c, ...change }), ask = (change: Partial<Question>) => put({ q: { ...q, ...change } });
  const works: Measure["of"][] = ["rows", ...(["sum", "average", "lowest", "highest"] as const).filter((of) => nums.some((i) => measuresFor(sheet, i).includes(of))), ...(m.of === "middle" || m.of === "different" ? [m.of] : [])];
  const of = (work: Measure["of"], col?: number): Measure => { if (work === "rows") return { of: "rows" }; const now = col ?? (m.of !== "rows" ? m.column : undefined), fit = work === "different" ? now : now !== undefined && measuresFor(sheet, now).includes(work) ? now : nums.find((i) => measuresFor(sheet, i).includes(work)); return fit === undefined ? { of: "rows" } : { of: work, column: fit }; };
  const kinds = kindsFor(sheet, c), kind = KINDS.filter((k) => kinds.includes(k.id)), by = q.by, date = !!by && sheet.columns[by.column].kind === "date", splits = splittable(sheet, dots ? undefined : by?.column), orders = ordersFor(sheet, c), runsOn = c.kind === "line" || c.kind === "area";
  const go = (k: Kind) => {
    // From a figure or dots back to something with steps: what was not chosen yet is found.
    put({ kind: k, ...(k === "figure" ? { half: true, q: { ...q, by: days.length ? { column: date && by ? by.column : days[0] } : undefined } as Question } : {}) });
  };
  const keys = (e: KeyboardEvent) => { const by2 = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!by2) return; e.preventDefault(); const i = (kind.findIndex((k) => k.id === c.kind) + by2 + kind.length) % kind.length; go(kind[i].id); (e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("button")[i]?.focus(); };
  return (
    <Popover x={at.x} y={at.y} width={WIDTH} role="dialog" label="What this chart shows" onClose={onClose}>
      <div class="ch-choices">
        <div class="ch-kinds" role="radiogroup" aria-label="Kind of chart" onKeyDown={keys}>
          {kind.map((k) => (
            // biome-ignore lint/a11y/useSemanticElements: a picture and a name that is pressed, as the tiles of the views are
            <button key={k.id} type="button" role="radio" aria-checked={k.id === c.kind} tabIndex={k.id === c.kind ? 0 : -1} class="ch-kind" onClick={() => go(k.id)}><KindSketch kind={k.id} /><span>{k.name}</span></button>
          ))}
        </div>
        {dots && c.dots ? <>
          <Listbox label="Along the bottom" value={String(c.dots.x)} options={[...nums, ...days].filter((i) => i !== c.dots?.y).map(option)} onChange={(v) => put({ dots: { x: Number(v), y: c.dots?.y ?? 0 } })} />
          <Listbox label="Up the side" value={String(c.dots.y)} options={nums.filter((i) => i !== c.dots?.x || nums.length > 1).map(option)} onChange={(v) => put({ dots: { x: c.dots?.x === Number(v) ? c.dots.y : c.dots?.x ?? 0, y: Number(v) } })} />
        </> : <div class="ch-two">
          <Listbox label="Show" value={m.of} options={works.map((w) => ({ value: w, label: WORK[w] }))} onChange={(w) => ask({ measure: of(w) })} />
          {m.of !== "rows" && <Listbox label="Of" value={String(m.column)} options={(m.of === "different" ? sheet.columns.map((_, i) => i) : nums.filter((i) => measuresFor(sheet, i).includes(m.of as "sum"))).map(option)} onChange={(v) => ask({ measure: of(m.of, Number(v)) })} />}
        </div>}
        {!dots && !q.compare && (figure ? days.length > 0 : true) && <div class="ch-two">
          <Listbox label={figure ? "Against the one before" : "For each"} value={by ? String(by.column) : "-1"} options={figure ? [{ value: "-1", label: "Do not compare" }, ...days.map((i) => ({ value: String(i), label: `By ${name(i)}` }))] : groupable(sheet).map(option)}
            onChange={(v) => { const { by: _by, top: _top, order: _order, groupsWhere: _g, ...bare } = q, column = Number(v); put({ q: column < 0 ? bare : { ...bare, by: { column }, ...(sheet.columns[column].kind === "text" && !runsOn ? { top: q.top ?? 10 } : {}) } }); }} />
          {date && by && <Listbox label="In steps of" value={by.every ?? "month"} options={figure || runsOn ? EVERY.filter((e) => e.value !== "weekday") : [...EVERY]} onChange={(every) => ask({ by: { column: by.column, every } })} />}
        </div>}
        {!figure && c.kind !== "donut" && splits.length > 0 && (dots || !by || sheet.columns[by.column].kind !== "number") && <Listbox label={dots ? "Colour by" : "Split by"} value={String(c.split ?? -1)} options={[{ value: "-1", label: dots ? "Nothing" : "Do not split" }, ...splits.map(option)]} onChange={(v) => put({ split: v === "-1" ? undefined : Number(v) })} />}
        {c.split !== undefined && !dots && !runsOn && stacks(m) && <Checkbox size="sm" checked={!!c.beside} label="Side by side" sub="So that the parts can be compared" onChange={(on) => put({ beside: on || undefined })} />}
        {orders.length > 0 && by && <div class="ch-two">
          <Listbox label="Order" value={q.order ?? "own"} options={orders} onChange={(order) => ask({ order })} />
          <Listbox label="How many" value={String(q.top ?? 0)} options={[...new Set([...(c.kind === "donut" ? [3, 4, MOST_PARTS - 1] : [5, 10, 20, 50]), ...(q.top ? [q.top] : [])])].sort((a, b) => a - b).map((n) => ({ value: String(n), label: `First ${n}` })).concat(c.kind === "donut" ? [] : [{ value: "0", label: "All of them" }])} onChange={(v) => { const { top: _top, ...open } = q; put({ q: v === "0" ? open : { ...open, top: Number(v) } }); }} />
        </div>}
        <div class="ch-sizes">
          <Segmented<string> kind="choice" label="Height" items={[{ value: "0", label: "Low" }, { value: "1", label: "Medium" }, { value: "2", label: "Tall" }]} value={String(c.tall ?? 1)} onChange={(v) => put({ tall: v === "1" ? undefined : Number(v) as Tall })} />
          {wide && <Segmented<string> kind="choice" label="Width" items={[{ value: "half", label: "Half" }, { value: "full", label: "Full" }]} value={c.half ? "half" : "full"} onChange={(v) => put({ half: v === "half" || undefined })} />}
        </div>
        <Checkbox size="sm" checked={!!c.all} label="All rows" sub={narrow || c.all ? "Also those that Find and the conditions leave out" : "Whatever Find and the conditions leave out later"} onChange={(on) => put({ all: on || undefined })} />
      </div>
    </Popover>
  );
}
