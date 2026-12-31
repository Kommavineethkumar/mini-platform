import { mini } from "@mini/sdk";
import { Button, EmptyPanel, MenuItem, Popover, Tabs } from "@mini/kit";
import type { JSX } from "preact";
import type { MutableRef } from "preact/hooks";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { findSpans, MAX_FOUND } from "../find/match";
import type { Counted, FindParts } from "../find/useFindInFile";
import { type Book, columnName, type Sheet, type SheetName, sheetText } from "./sheet";
import { wordsFor } from "./why";

/** Tabs in sight; the other sheets wait in the menu beside them. */
export const TABS = 5;
const count = (n: number): string => n.toLocaleString("en-US");
const label = (sheet: SheetName): string => sheet.hidden ? `${sheet.name} (hidden)` : sheet.name;

/** What the grid does not show as it is in Excel, in words. */
export function notesOf(sheet: Sheet, name: SheetName): string[] {
  const out: string[] = [], { rows, moreRows, moreColumns, hiddenRows, hiddenColumns } = sheet;
  if (name.hidden) out.push("This sheet is hidden in Excel.");
  if (moreRows) out.push(`Showing the first ${count(rows.length)} rows. ${moreRows === 1 ? "1 more row is" : `${count(moreRows)} more rows are`} in the file.`);
  if (moreColumns) out.push(`Showing the first ${count(sheet.columns)} columns. ${moreColumns === 1 ? "1 more is" : `${count(moreColumns)} more are`} in the file.`);
  const hidden = [hiddenRows && `${count(hiddenRows)} row${hiddenRows === 1 ? "" : "s"}`, hiddenColumns.size && `${hiddenColumns.size} column${hiddenColumns.size === 1 ? "" : "s"}`].filter(Boolean).join(" and ");
  if (hidden) out.push(`${hidden} ${hiddenRows + hiddenColumns.size === 1 ? "is" : "are"} hidden in Excel, and shown here in grey italics.`);
  if (sheet.formulas) out.push("Some formulas have no saved answer, so the formula itself is shown.");
  return out;
}

function Grid({ sheet, name }: { sheet: Sheet; name: string }) {
  const table = useMemo(() => {
    const columns = Array.from({ length: sheet.columns }, (_, i) => i);
    // The letters and numbers at the edges are drawn by the style, so neither Find nor a copy takes them for words of the file.
    return <table>
      <thead><tr><td class="kd-corner" />{columns.map((i) => <th key={i} scope="col" data-at={columnName(i)} aria-label={columnName(i)} />)}</tr></thead>
      <tbody>{sheet.rows.map((row) => <tr key={row.n} class={row.hidden ? "kd-hid" : undefined}><th scope="row" data-at={row.n} aria-label={String(row.n)} />{columns.map((i) => {
        const cell = row.cells[i];
        if (cell === null) return null;
        const look = [cell?.right && "kd-r", cell?.bold && "kd-b", cell?.formula && "kd-f", sheet.hiddenColumns.has(i) && "kd-hid"].filter(Boolean).join(" ");
        return <td key={i} class={look || undefined} colSpan={cell?.across} rowSpan={cell?.down} dir={cell && !cell.right ? "auto" : undefined}>{cell?.text}</td>;
      })}</tr>)}</tbody>
    </table>;
  }, [sheet]);
  // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
  return <section class="kd-grid" aria-label={`Sheet ${name}`} tabIndex={0}>{table}</section>;
}

type Shown = { sheet: SheetName; read?: Sheet; failed?: { message: string; retry: boolean } };

/** Unpacked for one search through the sheets that are not on the page, at most: what is left of the file's own limit is for looking at them. */
const FIND_BYTES = 30 * 1024 * 1024;
/** How often `words` stand in the cells of each sheet that are shown, the sheet at `at` first. */
export async function countIn(book: Book, sheets: readonly SheetName[], at: number, words: string, live: () => boolean, most = FIND_BYTES): Promise<Counted | undefined> {
  const each = sheets.map(() => 0);
  let unread = 0, cut = false, spent = 0, breathed = Date.now();
  for (let i = 0; i < sheets.length; i++) {
    const place = (at + i) % sheets.length, sheet = sheets[place];
    if (!sheet?.part) continue;
    const weight = book.weight(sheet);
    if (spent + weight > most) { unread++; continue; }
    spent += weight;
    try {
      const { rows, moreRows, moreColumns } = await book.read(sheet);
      if (!live()) return undefined;
      let n = 0;
      for (const row of rows) for (const cell of row.cells) if (cell && n < MAX_FOUND) n += findSpans(cell.text, words, MAX_FOUND - n).length;
      each[place] = n;
      if (moreRows || moreColumns) cut = true;
    } catch { unread++; }
    if (Date.now() - breathed > 16) { await new Promise((done) => setTimeout(done, 0)); breathed = Date.now(); if (!live()) return undefined; }
  }
  return { each, unread, cut };
}

export function SheetView({ name, book, forCopy, onParts }: { name: string; book: Book; forCopy: MutableRef<() => { text: string; said: string } | undefined>; onParts: (parts: FindParts | undefined) => void }): JSX.Element {
  // Sheets a person sees in Excel come first, in Excel's order.
  const sheets = useMemo(() => [...book.sheets.filter((s) => !s.hidden), ...book.sheets.filter((s) => s.hidden)], [book]);
  const [at, setAt] = useState(0), [turn, setTurn] = useState(0), [menu, setMenu] = useState<{ x: number; y: number }>(), opener = useRef<HTMLElement>();
  const sheet = sheets[at] as SheetName, [shown, setShown] = useState<Shown>({ sheet });
  const now = shown.sheet === sheet ? shown : { sheet };
  useEffect(() => {
    let live = true;
    if (!sheet.part) return;
    book.read(sheet).then((read) => { if (live) setShown({ sheet, read }); }, (e) => { if (live) setShown({ sheet, failed: wordsFor(e, "sheet") }); });
    return () => { live = false; };
  }, [sheet, turn]);
  useEffect(() => {
    if (sheets.length < 2) return;
    onParts({ at, on: ".kd-grid", count: (words, live) => countIn(book, sheets, at, words, live), go: setAt });
  }, [book, sheets, at]);
  useEffect(() => () => onParts(undefined), [book]);
  forCopy.current = () => {
    if (!now.read?.columns) { mini.ui.toast("There is nothing on this sheet to copy."); return undefined; }
    const n = now.read.rows.length;
    return { text: sheetText(now.read, true), said: `Copied ${now.read.moreRows ? "the first " : ""}${n === 1 ? "1 row" : `${count(n)} rows`} of ${sheet.name}.` };
  };
  // One picked from the menu takes the last place in sight.
  const inSight = sheets.slice(0, TABS).map((_, i) => i);
  if (at >= TABS) inSight[TABS - 1] = at;
  const rest = sheets.length - inSight.length;
  const close = () => { setMenu(undefined); opener.current?.focus({ preventScroll: true }); };
  const notes = now.read ? notesOf(now.read, sheet) : [];
  return <>
    {sheets.length > 1 && <div class="kd-tabs"><Tabs label={`Sheets of ${name}`} value={String(at)} onChange={(v) => setAt(Number(v))} items={inSight.map((i) => ({ value: String(i), label: label(sheets[i] as SheetName) }))} />
      {rest > 0 && <Button size="sm" kind="ghost" haspopup="menu" expanded={!!menu} onClick={(e) => {
        const button = e.currentTarget as HTMLElement, box = button.getBoundingClientRect();
        opener.current = button;
        setMenu({ x: Math.max(0, box.right - 260), y: box.bottom + 4 });
      }}>{count(rest)} more</Button>}
      {menu && <Popover x={menu.x} y={menu.y} width={260} label="All sheets" onClose={close}>{sheets.map((one, i) => <MenuItem key={i} check={i === at} onClick={() => { setAt(i); close(); }}>{label(one)}</MenuItem>)}</Popover>}
    </div>}
    {notes.length > 0 && <p class="kd-note">{notes.join(" ")}</p>}
    {!sheet.part ? <EmptyPanel fill icon="image" title="This sheet is a chart" body="Files shows the cells of a workbook, not its charts." announce />
      : now.failed ? <EmptyPanel fill icon="file" title="Files can't show this sheet" body={now.failed.message} announce action={now.failed.retry ? { label: "Try again", icon: "refresh", onClick: () => setTurn(turn + 1) } : undefined} />
      : !now.read ? <EmptyPanel fill kind="loading" title={`Reading ${sheet.name}`} />
      : !now.read.columns ? <EmptyPanel fill icon="grid" title="This sheet is empty" announce />
      : <Grid key={at} sheet={now.read} name={sheet.name} />}
  </>;
}
