// One row of the table as a card on its day: its name, what sorts it (in colour and in words) and a few more cells. Small ones stand in
// a month, full ones in a week, in the list of a day and in the tray, where no word is cut without a way to read it.
import { Icon } from "@mini/kit";
import type { FileSheet } from "@mini/tables";
import { DAY, keysOf, NUMBER } from "@mini/tables/ask";
import { useEffect, useState } from "preact/hooks";
import { Chip } from "../Chip";

/** What the cards are made of: columns by their places, and the hue of what is in the colour column. */
export interface Deck { sheet: FileSheet; date: number; title: number; /** -1: no colour. */ colour: number; show: readonly number[]; hue: (value: string) => number | null }
export interface CardActs { open(row: number): void; menu(row: number, at: { x: number; y: number }, from: HTMLElement): void }

const two = (n: number): string => String(n).padStart(2, "0");
/** What a card says. A row without a name goes by what else it has, or by its number. */
export function wordsOn(d: Deck, row: number): { title: string; bare: boolean; sort: string; more: { name: string; text: string }[]; time: string; odd: string } {
  const { sheet } = d, name = sheet.text(row, d.title).trim(), more = d.show.map((c) => ({ name: sheet.columns[c].name, text: sheet.text(row, c).trim() })).filter((x) => x.text);
  const { key, state } = keysOf(sheet, d.date), dated = state[row] === NUMBER, at = dated ? ((key[row] % DAY) + DAY) % DAY : 0, min = Math.floor(at / 60_000);
  return {
    title: name || (more[0]?.text ?? `Row ${row + 1}`), bare: !name, sort: d.colour < 0 ? "" : sheet.text(row, d.colour).trim(), more: name ? more : more.slice(1),
    time: at ? `${two(Math.floor(min / 60))}:${two(min % 60)}` : "", odd: dated || d.date === d.title ? "" : sheet.text(row, d.date).trim(),
  };
}
const hueStyle = (hue: number | null) => (hue === null ? undefined : { "--h": `var(--peer-${hue})` });

export function Card({ deck, row, acts, size, held, tab, movable }: { deck: Deck; row: number; acts: CardActs; /** `line`: one line; `two`: a second one under it. */ size: "line" | "two" | "full"; /** It has just been moved, or has the keyboard. */ held?: boolean; /** A Tab stop of its own, outside the days. */ tab?: boolean; movable: boolean }) {
  const w = wordsOn(deck, row), hue = w.sort ? deck.hue(w.sort) : null, meta = [w.sort, ...w.more.map((m) => m.text)].filter(Boolean).join(" · "), full = size === "full";
  return (
    <div class="cal-item" data-size={size} data-held={held || undefined} style={hueStyle(hue)}>
      <button type="button" class="cal-card" data-row={row} data-stop="" data-hue={hue === null ? undefined : ""} data-movable={movable || undefined} tabIndex={tab ? 0 : -1} aria-describedby={movable && !tab ? "cal-keys" : undefined}
        aria-label={[w.time, w.title.slice(0, 200), w.odd && `says ${w.odd}`, ...(w.sort ? [w.sort] : []), ...w.more.map((m) => `${m.name} ${m.text}`)].filter(Boolean).join(", ")}
        onClick={() => acts.open(row)} onContextMenu={(e) => { e.preventDefault(); acts.menu(row, { x: e.clientX, y: e.clientY }, e.currentTarget); }}>
        <span class="cal-l1">{w.time && <span class="cal-time">{w.time}</span>}<span class="cal-t" data-bare={w.bare || undefined} data-cut-tip="">{full ? w.title : w.title.slice(0, 160)}</span></span>
        {size === "two" && <span class="cal-meta">{meta || "\u00a0"}</span>}
        {full && (w.sort || w.more.length > 0 || w.odd) && <span class="cal-rest">
          {w.odd && <span class="cal-odd">Says “{w.odd.slice(0, 80)}”</span>}
          {w.sort && <Chip hue={hue}>{w.sort}</Chip>}
          {w.more.map((m) => <span key={m.name} class="cal-field" data-cut-tip=""><span class="cal-field-n">{m.name}</span> {m.text}</span>)}
        </span>}
      </button>
      <button type="button" class="cal-dots" tabIndex={-1} aria-label={`More for ${w.title.slice(0, 80)}`} aria-haspopup="menu" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); acts.menu(row, { x: r.left, y: r.bottom + 4 }, e.currentTarget); }}><Icon name="more" size={14} /></button>
    </div>
  );
}

const STEP = 60;
/** The cards of a long list, some at a time: a day may have thousands of rows. `first`: always there, wherever it stands in the list. */
export function Cards({ rows, first, ...card }: { rows: readonly number[]; first?: number } & Omit<Parameters<typeof Card>[0], "row" | "size" | "held">) {
  const [most, setMost] = useState(STEP), at = first === undefined ? -1 : rows.indexOf(first), shown = rows.slice(0, most), left = rows.length - most;
  useEffect(() => { if (rows.length <= STEP) setMost(STEP); }, [rows.length]);
  return <>
    {at >= most && <Card key={rows[at]} {...card} row={rows[at]} size="full" held />}
    {shown.map((r) => <Card key={r} {...card} row={r} size="full" held={r === first} />)}
    {left > 0 && <button type="button" class="cal-more" data-stop="" tabIndex={card.tab ? 0 : -1} onClick={() => setMost(most + STEP)}>Show {Math.min(STEP, left)} more of {rows.length.toLocaleString("en-US")}</button>}
  </>;
}
