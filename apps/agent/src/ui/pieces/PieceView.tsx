// A table or a chart of an answer in a window of its own: words to look for, rows to keep, columns to widen, and the chart of just the
// rows that are left. The grid, the conditions and the figures are those of Tables (@mini/tables). Nothing here changes the answer.
import { Button, Dialog, EmptyPanel, Icon, IconButton, IconSwapButton, Portal, SearchField, Segmented } from "@mini/kit";
import type { Column, FileSheet, Filter, Question, RowSort, Sheet } from "@mini/tables";
import { answer, find, keep, order as inOrder } from "@mini/tables/ask";
import { withCells } from "@mini/tables/file";
import { AnswerView, ColumnMenu, Conditions, Grid, type GridHandle } from "@mini/tables/view";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Chart, chartOf, type ChartType, TYPE_NAMES, typesFor } from "../../core/pieces/chart";
import type { Order, Rows } from "../../core/pieces/table";
import { copyText } from "../copy";
import { Legend } from "./ChartPiece";
import { ChartPlot } from "./ChartPlot";
import { openInTables, useTablesHere } from "./host";
import { copyPicture, saveCsv, savePicture, tsvOf } from "./out";

const SHORT_NAMES: Record<ChartType, string> = { bars: "Bars", stacked: "Stacked", lines: "Lines", area: "Area", shares: "Shares" };

/** The rows as a sheet of Tables. Every cell is laid over an empty one, which is all it takes to learn what the columns hold. */
export function sheetOf(t: Rows): Sheet {
  const empty: FileSheet = {
    columns: t.head.map((name, i): Column => ({ name: name || `Column ${i + 1}`, kind: "text", adds: false, look: { prefix: "", suffix: "", decimals: 0, percent: false } })),
    rows: 0, name: "", formulas: false, notes: [], whole: true, text: () => "", key: () => null, formula: () => null,
  };
  const cells = new Map<string, string>();
  t.rows.forEach((r, i) => { t.head.forEach((_, c) => { cells.set(`${i}:${c}`, r[c] ?? ""); }); });
  const typed = withCells(empty, cells);
  return { columns: typed.columns, rows: t.rows.length, text: (r, c) => t.rows[r]?.[c] ?? "", key: (r, c) => typed.key(r, c) };
}

export interface PieceViewProps {
  rows: Rows; chart?: Chart | null | undefined; name: string; start: "table" | "chart"; order?: Order | null; inert?: boolean | undefined;
  type?: ChartType; hidden?: ReadonlySet<number>; onType?: (t: ChartType) => void; onHidden?: (h: ReadonlySet<number>) => void; onClose: () => void;
}

export function PieceView({ rows, chart, name, start, order, inert, type: first, hidden: away, onType, onHidden, onClose }: PieceViewProps) {
  const [view, setView] = useState<"table" | "chart">(chart ? start : "table"), [words, setWords] = useState(""), [only, setOnly] = useState<Filter[]>([]), [sort, setSort] = useState<RowSort | null>(order ?? null);
  const [asked, setAsked] = useState(first ?? chart?.type ?? "bars"), [hidden, setHidden] = useState<ReadonlySet<number>>(away ?? new Set());
  const [heading, setHeading] = useState<{ column: number; anchor: HTMLElement; at: number } | null>(null), [question, setQuestion] = useState<Question | null>(null), [chosen, setChosen] = useState<number | "all" | null>(null), [busy, setBusy] = useState(false);
  const area = useRef<HTMLDivElement>(null), grid = useRef<GridHandle | null>(null), tables = useTablesHere();
  const sheet = useMemo(() => sheetOf(rows), [rows]);
  const shown = useMemo(() => inOrder(sheet, find(sheet, words, keep(sheet, only)), sort), [sheet, words, only, sort]);
  const left = useMemo<Rows>(() => ({ head: rows.head, rows: shown.map((i) => rows.rows[i] ?? []) }), [rows, shown]);
  // In the order it was written while nobody asks for another: a chart over time read from its largest number would say nothing.
  const some = useMemo(() => (chart ? (shown.length === rows.rows.length && !sort ? chart : chartOf(left, { title: chart.title, note: chart.note, asked: true })) : null), [chart, left, shown, rows, sort]);
  const can = some ? typesFor(some) : [], type = can.includes(asked) ? asked : (some?.type ?? "bars");
  const a = useMemo(() => (question ? answer(sheet, { ...question, only: [...only, ...question.only] }) : null), [question, sheet, only]);
  const group = !a ? undefined : chosen === "all" ? a.all : typeof chosen === "number" ? a.groups[chosen] : undefined, lit = useMemo(() => (group ? new Set(group.rows) : undefined), [group]);
  useEffect(() => { if (view === "table") requestAnimationFrame(() => grid.current?.focus()); }, []);
  const every = () => { setWords(""); setOnly([]); }, less = shown.length !== rows.rows.length;
  const count = less ? `${shown.length.toLocaleString("en-US")} of ${rows.rows.length.toLocaleString("en-US")} rows` : `${rows.rows.length.toLocaleString("en-US")} ${rows.rows.length === 1 ? "row" : "rows"}`;
  const move = async () => { setBusy(true); if (!(await openInTables(name, left, onClose))) setBusy(false); };
  const here = (go: typeof copyPicture | typeof savePicture) => () => (area.current && some ? go(area.current, some, type, hidden) : false);
  return (
    <Portal>
      <Dialog title={name} class="pc-dialog" width={1080} onClose={onClose} first={view === "table" ? ".tb-grid [tabindex='0']" : ".pc-draw"} footer={<>
        <span class="pc-count" role="status">{count}</span>
        {view === "table" ? <>
          <IconSwapButton icon="copy" activeIcon="check" label="Copy these rows" activeLabel="Copied" size={14} onClick={() => copyText(tsvOf(left))}>Copy</IconSwapButton>
          <Button icon="download" disabled={!shown.length} onClick={() => saveCsv(name, left)}>Save CSV</Button>
          {tables && !inert && <Button kind="primary" disabled={!shown.length || busy} onClick={() => void move()}>{busy ? "Opening…" : "Open in Tables"}</Button>}
        </> : <>
          <IconSwapButton icon="copy" activeIcon="check" label="Copy as a picture" activeLabel="Copied" size={14} onClick={here(copyPicture)}>Copy picture</IconSwapButton>
          <Button kind="primary" icon="download" disabled={!some} onClick={here(savePicture)}>Save picture</Button>
        </>}
      </>}>
        <div class="pc-bar">
          {chart && <Segmented label="How to see it" value={view} onChange={setView} items={[{ value: "table", label: "Table" }, { value: "chart", label: "Chart" }]} />}
          {view === "chart" && can.length > 1 && <Segmented kind="choice" label="Kind of chart" value={type} onChange={(t) => { setAsked(t); onType?.(t); }} items={can.map((t) => ({ value: t, label: <span title={TYPE_NAMES[t]}>{SHORT_NAMES[t]}</span> }))} />}
          {(view === "table" || less) && <div class="pc-find"><SearchField label="Find in these rows" value={words} onInput={setWords} /></div>}
        </div>
        {only.length > 0 && <div class="pc-only"><Conditions sheet={sheet} only={only} onOnly={setOnly} /><Button size="sm" kind="ghost" onClick={every}>Show every row</Button></div>}
        {a && question && view === "table" && (
          <section class="pc-answer" aria-label="Answer"><IconButton icon="x" label="Close the answer" onClick={() => { setQuestion(null); setChosen(null); }} />
            <AnswerView sheet={sheet} answer={a} chosen={chosen} onChoose={setChosen} onRow={(r) => grid.current?.reveal(r)} />
          </section>
        )}
        <div ref={area} class="pc-area" data-view={view}>
          {!shown.length ? <EmptyPanel size="compact" icon="search" title="No rows fit" body="Try other words, or show every row again." actions={<Button onClick={every}>Show every row</Button>} />
            : view === "table" ? <Grid sheet={sheet} rows={shown} sort={sort} onSort={setSort} name={name} which={JSON.stringify([words, only])} words={words.trim() || undefined} lit={lit} gridRef={grid} onColumn={(column, anchor) => setHeading({ column, anchor, at: performance.now() })} />
              : some ? <><Legend chart={some} type={type} hidden={hidden} onHidden={(h) => { setHidden(h); onHidden?.(h); }} /><ChartPlot chart={some} type={type} hidden={hidden} fill />{some.note && <p class="pc-note" dir="auto">{some.note}</p>}</>
                : <p class="pc-none"><Icon name="info" size={14} /> There are no numbers to draw in these rows.</p>}
        </div>
      </Dialog>
      {heading && <ColumnMenu key={heading.at} sheet={sheet} column={heading.column} anchor={heading.anchor} sort={sort} onSort={setSort} only={only} onOnly={setOnly} onAsk={(q) => { setQuestion(q); setChosen(null); }} onClose={() => setHeading(null)} />}
    </Portal>
  );
}
