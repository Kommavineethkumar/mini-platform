// The line at the foot of the grid: all of the cell the person is on, however narrow its column, and what the chosen cells
// add up to. One line at rest, so the table never jumps while someone walks through it; opened, it is a calm place to read a long cell.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { VNode } from "preact";
import { total as figure } from "../ask";
import type { Column, Sheet } from "../types";
import { many } from "./words";

/** More of one cell than this is not put on the page. */
const READ_MAX = 20_000;
/** More chosen cells than this are counted, not added up. */
const SUM_MAX = 300_000;

/**
 * How many of the chosen cells hold something, their sum and their average. Across several columns only those that may be added and
 * that write their numbers alike are taken together: rupees and kilos have no sum. Added as an answer is, so 0.1 and 0.2 make 0.3.
 */
function chosenSums(sheet: Sheet, rows: readonly number[], r: { v1: number; v2: number; c1: number; c2: number }): { label: string; shown: string }[] {
  if ((r.v2 - r.v1 + 1) * (r.c2 - r.c1 + 1) > SUM_MAX) return [];
  const cols = Array.from({ length: r.c2 - r.c1 + 1 }, (_, i) => r.c1 + i), some = rows.slice(r.v1, r.v2 + 1).filter((row) => row >= 0), numbers: number[] = [];
  const able = cols.filter((c) => sheet.columns[c]?.kind === "number"), first = sheet.columns[able[0] ?? -1];
  let filled = 0;
  for (const row of some) for (const c of cols) if (sheet.text(row, c).trim()) filled++;
  // How many cells there are is said before this; how many hold something only where that is another number.
  const out = filled < some.length * cols.length ? [{ label: "Filled", shown: filled.toLocaleString("en-US") }] : [];
  if (!first || (!first.adds && !first.look.percent && able.length > 1)) return out;
  const alike = able.every((c) => { const l = sheet.columns[c]?.look; return l?.prefix === first.look.prefix && l.suffix === first.look.suffix && sheet.columns[c]?.adds === first.adds; });
  if (!alike) return out;
  let decimals = 0, usual = 0;
  for (const c of able) { const l = sheet.columns[c]?.look; decimals = Math.max(decimals, l?.decimals ?? 0); usual = Math.max(usual, l?.usual ?? 0); for (const row of some) { const k = sheet.key(row, c); if (k !== null) numbers.push(k); } }
  if (!numbers.length) return out;
  // A small sheet of just these numbers, so the adding is the one everything else is added with.
  const col: Column = { ...first, look: { ...first.look, decimals, ...(usual ? { usual } : {}) } }, few: Sheet = { columns: [col], rows: numbers.length, text: (i) => String(numbers[i] ?? ""), key: (i) => numbers[i] ?? null }, every = numbers.map((_, i) => i);
  if (col.adds && !col.look.percent) out.push({ label: "Added up", shown: figure(few, "sum", 0, every).shown });
  if (col.adds || col.look.percent) out.push({ label: "Average", shown: figure(few, "average", 0, every).shown });
  return out;
}

export function CellReader({ sheet, rows, total, no, at, range, open, link, formula, onOpen, shown, end }: {
  /** How many of `rows` are rows of the sheet: the others are headings of groups. */ shown: number; /** What stands at the end of the line. */ end: VNode | null; sheet: Sheet; rows: readonly number[]; /** How many rows there are, shown or not. */ total: number; /** The number of the row the person is on, as it is drawn. */ no: number; at: { v: number; c: number } | null; range: { v1: number; v2: number; c1: number; c2: number } | null; open: boolean; link?: { label: string; onOpen: () => void } | undefined; formula: string | null; onOpen: (open: boolean) => void;
}) {
  const line = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  const row = at ? rows[at.v] ?? 0 : 0, col = at ? sheet.columns[at.c] : undefined, text = at && !range ? sheet.text(row, at.c) : "";
  const sums = useMemo(() => (range ? chosenSums(sheet, rows, range) : []), [sheet, rows, range?.v1, range?.v2, range?.c1, range?.c2]);
  const high = useMemo(() => (!range ? 0 : shown === rows.length ? range.v2 - range.v1 + 1 : rows.slice(range.v1, range.v2 + 1).filter((r) => r >= 0).length), [rows, shown, range?.v1, range?.v2]);
  useLayoutEffect(() => { const el = line.current; setCut(!!el && (el.scrollWidth > el.clientWidth + 1 || /[\r\n]/.test(text))); }, [text, open]);
  if (!at) return <div class="tb-foot"><span class="tb-foot-in"><span class="tb-foot-dim">{shown < total ? `${shown.toLocaleString("en-US")} of ` : ""}{many(total, "row")}</span>{end}</span></div>;
  if (range) return (
    <div class="tb-foot"><span class="tb-foot-in">
      <span class="tb-foot-dim">{range.c1 === range.c2 ? many(high, "cell") : `${many(high, "row")} by ${many(range.c2 - range.c1 + 1, "column")}`}</span>
      {sums.map((s) => <span key={s.label} class="tb-foot-sum"><span class="tb-foot-dim">{s.label}</span> {s.shown}</span>)}
      {end}
    </span></div>
  );
  const long = open && !!text;
  return (
    <div class={`tb-foot${long ? " open" : ""}`}>
      <span class="tb-foot-in">
        <span class="tb-foot-dim tb-foot-name">{col?.name}</span>
        {!long && <span ref={line} class="tb-foot-tx">{text ? text.slice(0, 2_000).replace(/\s+/g, " ") : <span class="tb-foot-dim">{formula === null ? "Empty" : "Blank: the file holds no result for this formula"}</span>}</span>}
        {formula !== null && <span class="tb-foot-dim tb-foot-fx" title={formula}>{col?.work ? "Worked out:" : "Worked out by"} {formula.replace(/^=/, "")}</span>}
        {(cut || long) && <button type="button" class="tb-foot-more" aria-expanded={long} onClick={() => onOpen(!long)}>{long ? "Close" : "Read all"}<Icon name={long ? "down" : "up"} size={12} /></button>}
        {end}
        {link && <button type="button" class="tb-foot-more" onClick={link.onOpen}>{link.label}</button>}
      </span>
      {/* biome-ignore lint/a11y/useSemanticElements: a stretch of text that scrolls, not a set of form fields */}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls has to be reachable, or the keyboard cannot read to its end */}
      {long && <div class="tb-foot-all" tabIndex={0} role="group" aria-label={`${col?.name ?? "Cell"}, row ${no}`}>{text.slice(0, READ_MAX)}{text.length > READ_MAX ? "…" : ""}</div>}
    </div>
  );
}
