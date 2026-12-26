// Text side by side in the preview, one under the other where there is no room for it. Its widths and one more column are picked
// from its menu by whoever may write; each is one change to one line of the note (model.ts).
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import type { BoxHead } from "../rich/box";
import type { ChangeLine } from "../rich/RichViews";
import { MOST, widthsOf, withOneMore, withWidths } from "./model";
import "./columns.css";

export interface ColumnsProps {
  head: BoxHead;
  title: ComponentChildren;
  columns: { filled: boolean; drawn: ComponentChildren }[];
  /** Its first and last line in the note, with what each says. */
  first: { n: number | undefined; text: string };
  last: { n: number | undefined; text: string };
  /** Absent where the note can't be changed. */
  onChange?: ChangeLine;
}

const LOOKS: Record<number, readonly { label: string; widths: readonly number[] }[]> = {
  2: [{ label: "Same width", widths: [1, 1] }, { label: "First one wider", widths: [2, 1] }, { label: "Last one wider", widths: [1, 2] }],
  3: [{ label: "Same width", widths: [1, 1, 1] }, { label: "First one wider", widths: [2, 1, 1] }, { label: "Middle one wider", widths: [1, 2, 1] }, { label: "Last one wider", widths: [1, 1, 2] }],
};

export function ColumnsView({ head, title, columns, first, last, onChange }: ColumnsProps) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null), more = useRef<HTMLSpanElement>(null);
  const n = columns.length, widths = widthsOf(head, n), looks = LOOKS[n] ?? [], can = onChange && first.n !== undefined && last.n !== undefined && (looks.length > 0 || n < MOST);
  const close = () => { setMenu(null); more.current?.querySelector("button")?.focus({ preventScroll: true }); };
  const write = (at: ColumnsProps["first"], now: string | null, said: string) => { close(); if (now !== null && now !== at.text && at.n !== undefined) onChange?.(at.n, at.text, now, said); };
  return (
    <div class="md-columns" data-block-line={first.n}>
      {title && <p class="columns-title" dir="auto">{title}</p>}
      <div class="columns-room">
        <div class="columns-row" data-n={n} style={{ "--columns": widths.map((w) => `minmax(0, ${w}fr)`).join(" ") }}>
          {columns.map((c, i) => <div key={i} class="column">{c.filled ? c.drawn : <p class="md-faint">Nothing in here yet.</p>}</div>)}
        </div>
      </div>
      {can && <span ref={more} class="columns-tool"><IconButton size={14} icon="more" label="Change these columns" haspopup="menu" expanded={!!menu} onClick={(e: MouseEvent) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? null : { x: b.right - 200, y: b.bottom + 4 }); }} /></span>}
      {menu && (
        <Popover x={menu.x} y={menu.y} width={200} label="These columns" onClose={close}>
          {looks.map((l) => <MenuItem key={l.label} check={l.widths.join() === widths.join()} onClick={() => write(first, withWidths(first.text, l.widths), l.label === "Same width" ? "The columns are the same width" : `${l.label} now`)}>{l.label}</MenuItem>)}
          {looks.length > 0 && n < MOST && <MenuSep />}
          {n < MOST && <MenuItem icon="plus" onClick={() => write(last, withOneMore(first.text, last.text), "Column added")}>Add a column</MenuItem>}
        </Popover>
      )}
    </div>
  );
}
