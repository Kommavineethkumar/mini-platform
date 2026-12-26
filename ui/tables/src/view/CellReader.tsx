// The line at the foot of the grid: all of the cell the person is on, however narrow its column, and what a few chosen cells
// add up to. One line at rest, so the table never jumps while someone walks through it; opened, it is a calm place to read a long cell.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { showNumber } from "../ask";
import type { Sheet } from "../types";
import { many } from "./words";

/** More of one cell than this is not put on the page. */
const READ_MAX = 20_000;
/** More chosen cells than this are counted, not added up. */
const SUM_MAX = 300_000;

function chosenSums(sheet: Sheet, rows: readonly number[], r: { v1: number; v2: number; c1: number; c2: number }): { label: string; shown: string }[] {
  const col = sheet.columns[r.c1];
  if (r.c1 !== r.c2 || col?.kind !== "number" || r.v2 - r.v1 >= SUM_MAX) return [];
  let sum = 0, n = 0;
  for (let v = r.v1; v <= r.v2; v++) { const k = sheet.key(rows[v] ?? 0, r.c1); if (k !== null) { sum += k; n++; } }
  if (!n) return [];
  return [...(col.adds ? [{ label: "Added up", shown: showNumber(col, sum) }] : []), { label: "Average", shown: showNumber(col, sum / n, true) }];
}

async function putText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* a frame may not use the newer way everywhere */ }
  let set = false;
  const on = (e: ClipboardEvent) => { if (!e.clipboardData) return; e.preventDefault(); e.stopImmediatePropagation(); e.clipboardData.setData("text/plain", text); set = true; };
  window.addEventListener("copy", on, true);
  try { document.execCommand?.("copy"); } catch { /* not allowed */ } finally { window.removeEventListener("copy", on, true); }
  return set;
}

/** What the chosen cells come to: pressed, it is copied. */
function Figure({ label, shown }: { label: string; shown: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (!copied) return; const t = setTimeout(() => setCopied(false), 1_600); return () => clearTimeout(t); }, [copied]);
  return (
    <button type="button" class="tb-foot-sum" title={`Copy ${shown}`} onClick={() => { void putText(shown).then(setCopied); }}>
      <span class="tb-foot-dim" role="status">{copied ? "Copied" : label}</span> {shown}
    </button>
  );
}

export function CellReader({ sheet, rows, total, no, at, range, open, link, formula, onOpen }: {
  sheet: Sheet; rows: readonly number[]; /** How many rows there are, shown or not. */ total: number; /** The number of the row the person is on, as it is drawn. */ no: number; at: { v: number; c: number } | null; range: { v1: number; v2: number; c1: number; c2: number } | null; open: boolean; link?: { label: string; onOpen: () => void } | undefined; formula: string | null; onOpen: (open: boolean) => void;
}) {
  const line = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  const row = at ? rows[at.v] ?? 0 : 0, col = at ? sheet.columns[at.c] : undefined, text = at && !range ? sheet.text(row, at.c) : "";
  const sums = useMemo(() => (range ? chosenSums(sheet, rows, range) : []), [sheet, rows, range?.v1, range?.v2, range?.c1, range?.c2]);
  useLayoutEffect(() => { const el = line.current; setCut(!!el && (el.scrollWidth > el.clientWidth + 1 || /[\r\n]/.test(text))); }, [text, open]);
  if (!at) return <div class="tb-foot"><span class="tb-foot-in"><span class="tb-foot-dim">{rows.length < total ? `${rows.length.toLocaleString("en-US")} of ` : ""}{many(total, "row")}</span></span></div>;
  if (range) return (
    <div class="tb-foot"><span class="tb-foot-in">
      <span class="tb-foot-dim">{range.c1 === range.c2 ? many(range.v2 - range.v1 + 1, "cell") : `${many(range.v2 - range.v1 + 1, "row")} by ${many(range.c2 - range.c1 + 1, "column")}`}</span>
      {sums.map((s) => <Figure key={`${s.label} ${s.shown}`} {...s} />)}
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
        {link && <button type="button" class="tb-foot-more" onClick={link.onOpen}>{link.label}</button>}
      </span>
      {/* biome-ignore lint/a11y/useSemanticElements: a stretch of text that scrolls, not a set of form fields */}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls has to be reachable, or the keyboard cannot read to its end */}
      {long && <div class="tb-foot-all" tabIndex={0} role="group" aria-label={`${col?.name ?? "Cell"}, row ${no}`}>{text.slice(0, READ_MAX)}{text.length > READ_MAX ? "…" : ""}</div>}
    </div>
  );
}
