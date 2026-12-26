// A reading table in Preview: each row opens its page or PDF, each answer's number opens the words it rests on, and an empty cell
// says so and opens the paper to fill it (model.ts). Under it: how much is filled in, one more question, and the table as CSV. What
// is drawn is the note's own text and nothing else; only "Add a column" writes, once, the way typing does.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Field, Icon } from "@mini/kit";
import { saveCsv } from "@mini/bring/save";
import { toCsv } from "@mini/bring/csv";
import { fileTitle } from "@mini/bring/text";
import { mini, parseSource, sourceOpenLabel, type SourceRef } from "@mini/sdk";
import type { MarkdownTable } from "../markdown";
import { titleOf } from "../core";
import { LIMITS, addColumn, columnsOf, countCells, partsOf, readingTableIn, rowSource, sheetRows, type Passage, type RowSource } from "./model";
import type { TableRow } from "./index";
import "./readtable.css";

export interface ReadingTableProps {
  table: MarkdownTable;
  /** The text the preview was drawn from. */
  text: string;
  /** What this device knows of rows whose place the note leaves out (a PDF in a shared note). */
  known: readonly TableRow[];
  onOpen(source: SourceRef): void;
  /** Change the note's text; answers false when it moved on meanwhile. Absent where it is not the person's to change. */
  onChange?(change: (text: string) => string | null): boolean;
}

export function ReadingTableCard({ table: t, text, known, onOpen, onChange }: ReadingTableProps) {
  const read = useMemo(() => readingTableIn(text), [text]);
  const [column, setColumn] = useState<string | null>(null), [said, setSaid] = useState("");
  const opener = useRef<HTMLDivElement>(null), back = useRef(false);
  useEffect(() => { if (back.current && column === null) { back.current = false; opener.current?.querySelector("button")?.focus({ preventScroll: true }); } }, [column]);
  if (!read) return t.plain;
  const passages = read.passages, columns = t.head.slice(1).map((h) => h.raw), count = countCells(read);

  const placeOf = (s: RowSource, cell: string): SourceRef | null => {
    if (s.place) return s.place;
    const key = known.find((r) => r.cell?.replace(/\\\|/g, "|") === cell)?.key;
    return key?.startsWith("document:") ? parseSource({ kind: "document", path: key.slice("document:".length), title: s.title }) : null;
  };
  /** The place of the words themselves: the source line says it, else the row's own place with the page the line names. */
  const openAt = (p: Passage, row: SourceRef | null): SourceRef | null => {
    const quote = p.text.split("\n").find((l) => l.trim())?.trim() ?? "", page = Number(/, page (\d{1,6})(?: ·|$)/.exec(p.line)?.[1]) || undefined;
    const at = p.place ?? (row?.kind === "document" ? { ...row, ...(page ? { page } : {}) } : null);
    return at && parseSource({ ...at, quote });
  };
  const addIt = () => {
    const name = columnsOf([column ?? ""])[0];
    if (!name || !onChange) return;
    if (columns.some((c) => c.toLowerCase() === name.toLowerCase())) { setSaid(`There is a column called “${name}” already.`); return; }
    if (!onChange((now) => addColumn(now, name))) { setSaid("The note changed meanwhile, so nothing was added. Try again."); return; }
    back.current = true; setColumn(null); setSaid(`Column added: ${name}`);
  };
  const save = () => { if (!saveCsv(`${fileTitle(titleOf(text), "Reading table")}.csv`, toCsv(sheetRows(read)))) mini.ui.toastError("The file could not be saved."); };

  return (
    <div class="rt" data-block-line={t.line}>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a wide table is scrolled with the arrow keys, as the plain one is */}
      <section class="md-table" aria-label="Reading table" tabIndex={0}>
        <table>
          <thead><tr>{t.head.map((h, i) => <th key={i} scope="col">{h.shown}</th>)}</tr></thead>
          <tbody>{t.rows.map((r, i) => {
            const cell = r[0]?.raw ?? "", s = rowSource(cell), place = placeOf(s, cell), title = s.title || "Untitled";
            return (
              <tr key={i}>
                <th scope="row">
                  {place ? <button type="button" class="rt-source" title={sourceOpenLabel(place)} onClick={() => onOpen(place)}>{title}</button> : s.pdf ? title : r[0]?.shown}
                  {s.by && (place || s.pdf) && <span class="rt-by">{s.by}</span>}
                </th>
                {r.slice(1).map((d, c) => {
                  if (!d.raw.trim()) {
                    return <td key={c} class="rt-empty">{place ? <button type="button" class="rt-fill" aria-label={`${columns[c]} of ${title} is empty. Open it to find the answer`} title="Open it to find the answer" onClick={() => onOpen(place)}>Empty</button> : <span class="muted">Empty</span>}</td>;
                  }
                  const parts = partsOf(d.raw, (n) => passages.has(n));
                  if (!parts.some((p) => p.passage)) return <td key={c}>{d.shown}</td>;
                  return <td key={c}>{parts.map((p, k) => {
                    const at = p.passage ? passages.get(p.passage) : undefined, to = at && openAt(at, place);
                    return <span key={k} class="rt-part">{p.text}{at && (to ? <button type="button" class="rt-n" aria-label={`Source ${at.n}: ${sourceOpenLabel(to)}`} title={`“${at.text}”\n${sourceOpenLabel(to)}`} onClick={() => onOpen(to)}>{at.n}</button> : <span class="rt-n" title={`“${at.text}”`}>{at.n}</span>)}</span>;
                  })}</td>;
                })}
              </tr>
            );
          })}</tbody>
        </table>
      </section>
      <div class="rt-under" data-not-note ref={opener}>
        <span class="rt-count">{count.filled === count.all ? <><Icon name="check" size={13} /> All {count.all} filled in</> : `${count.filled} of ${count.all} filled in`}</span>
        {onChange && column === null && columns.length < LIMITS.columns && <Button size="sm" kind="ghost" icon="plus" onClick={() => { setSaid(""); setColumn(""); }}>Add a column</Button>}
        <Button size="sm" kind="ghost" icon="download" onClick={save}>Save as CSV</Button>
        {onChange && column !== null && (
          // biome-ignore lint/a11y/noStaticElementInteractions: Escape puts the field away, from whatever in it has the keyboard
          <div class="rt-new" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); back.current = true; setColumn(null); } }}>
            <Field ariaLabel="Name of the new column" placeholder="What should it answer?" value={column} autoFocus onInput={setColumn} onEnter={addIt} trailing={<Button size="sm" kind="ghost" disabled={!column.trim()} onClick={addIt}>Add</Button>} />
          </div>
        )}
        <span class={said.startsWith("Column added") ? "sr-only" : "rt-said"} role="status">{said}</span>
      </div>
    </div>
  );
}
