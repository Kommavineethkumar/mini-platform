// "Display" in the board's toolbar: the rows across the board (rows.ts), and how the cards look (cardLook.ts). Everything in it shows
// on the board behind it at once, and is this person's own for this board until it is saved as a view.
import { useState } from "preact/hooks";
import { Button, Checkbox, Popover, Segmented, Select } from "@mini/kit";
import { CARD_SIZES, isPlainLook, partsFor, PLAIN_LOOK, togglePart, type CardLook, type CardSize } from "./cardLook";
import type { CardColor } from "./cardColor";
import type { RowBy } from "./rows";
import "./displayMenu.css";

const WIDTH = 316, KEY_ROWS = 8;

export interface DisplayMenuProps {
  rows: readonly RowBy[]; row: string; onRow: (id: string) => void;
  empties: boolean; onEmpties: (on: boolean) => void;
  look: CardLook; onLook: (look: CardLook) => void;
  colors: readonly RowBy[]; colorKey: readonly (CardColor & { count: number })[];
  /** Saves what is shown as a view, or null when that cannot be done now. */ onSave: (() => void) | null;
}

/** A small drawing of a card at each size, so that the choice is seen before it is made. */
function SizeMark({ size }: { size: CardSize }) {
  const lines = size === "compact" ? [10] : size === "normal" ? [9, 14] : [8, 12.5, 17];
  return <svg class="dm-size" width="16" height="22" viewBox="0 0 16 22" aria-hidden="true">
    <rect x="1" y={size === "compact" ? 6 : size === "normal" ? 4 : 2} width="14" height={size === "compact" ? 8 : size === "normal" ? 14 : 19} rx="2.5" fill="none" stroke="currentColor" stroke-width="1.3" />
    {lines.map((y, i) => <path key={y} d={`M4 ${y}h${i ? 5 : 8}`} stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />)}
  </svg>;
}

export function DisplayMenu(p: DisplayMenuProps) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const row = p.rows.find((r) => r.id === p.row), color = p.colors.find((r) => r.id === p.look.color), plain = isPlainLook(p.look) && !row;
  const close = () => setAt(null);
  return (
    <span class="dm">
      <Button size="sm" icon="sliders" haspopup="dialog" expanded={!!at} label={row ? `Display, rows by ${row.name.toLowerCase()}` : "Display"} title="Rows, and how the cards look"
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt((m) => (m ? null : { x: Math.max(8, Math.min(r.left, innerWidth - WIDTH - 8)), y: r.bottom + 4 })); }}>
        <span class="dm-word">Display</span>{row && <span class="dm-on"> · {row.name}</span>}
      </Button>
      {at && (
        <Popover x={at.x} y={at.y} width={WIDTH} label="Display" role="dialog" onClose={close}>
          <div class="dm-body">
            <Select<string> label="Rows" value={row?.id ?? ""} width="100%" onChange={p.onRow} options={[{ value: "", label: "No rows" }, ...p.rows.map((r) => ({ value: r.id, label: r.name }))]} />
            {row && <Checkbox size="sm" checked={p.empties} onChange={p.onEmpties} label="Show rows with no tasks" />}
            <div class="dm-part">
              <span class="lbl">Card size</span>
              <Segmented<CardSize> kind="choice" label="Card size" value={p.look.size} onChange={(size) => p.onLook({ ...p.look, size })} items={CARD_SIZES.map((s) => ({ value: s.value, label: <><SizeMark size={s.value} /> {s.label}</> }))} />
            </div>
            <fieldset class="dm-part">
              <legend class="lbl">On each card</legend>
              <div class="dm-parts">
                {partsFor(p.look.size).map((c) => <Checkbox key={c.id} size="sm" checked={!p.look.hide.includes(c.id)} onChange={() => p.onLook(togglePart(p.look, c.id))} label={c.label} />)}
              </div>
            </fieldset>
            <Select<string> label="Colour cards by" value={color?.id ?? ""} width="100%" onChange={(id) => p.onLook({ ...p.look, color: id })} options={[{ value: "", label: "No colour" }, ...p.colors.map((r) => ({ value: r.id, label: r.name }))]} />
            {color && (p.colorKey.length > 0
              ? <ul class="dm-key" aria-label="What the colours mean">
                {p.colorKey.slice(0, KEY_ROWS).map((c) => <li key={c.words}><i style={{ background: c.hue }} aria-hidden="true" /><span class="ell">{c.words}</span></li>)}
                {p.colorKey.length > KEY_ROWS && <li class="muted">and {p.colorKey.length - KEY_ROWS} more</li>}
              </ul>
              : <p class="hint">No task shown has a {color.name.toLowerCase()} yet.</p>)}
          </div>
          {(!plain || p.onSave) && <div class="dm-foot">
            {!plain && <Button size="sm" kind="ghost" onClick={() => { p.onLook(PLAIN_LOOK); p.onRow(""); }}>Reset</Button>}
            <span class="grow" />
            {p.onSave && <Button size="sm" icon="bookmark" onClick={() => { close(); p.onSave?.(); }}>Save as a view…</Button>}
          </div>}
        </Popover>
      )}
    </span>
  );
}
