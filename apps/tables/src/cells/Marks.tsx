// The small drawings a cell is shown as: a tick, stars, a bar, a link with the way to open it. The same ones in the table, in an open row
// and in the menu that offers them. Each also says in words what it shows.
import { canHold } from "../parts";
import { Icon } from "@mini/kit";
import type { FileSheet } from "@mini/tables";
import type { ComponentChildren } from "preact";
import { huesOf } from "../hues";
import { tickOf } from "../ticks";
import { Chip } from "../views/Chip";
import { type As, fitsAs, type Kept, opens, progressOf, ratingOf } from "./kinds";
import "./cells.css";

export const TickBox = ({ on, off }: { on: boolean; /** It can't be pressed. */ off?: boolean }) => <span class="tick" data-on={on || undefined} data-off={off || undefined}>{on && <Icon name="check" size={12} />}</span>;
/** Stars, a part of one too: 4.5. */
export const Stars = ({ n }: { n: number }) => <span class="stars" role="img" aria-label={`${n} of 5`}><i style={{ width: `${Math.round(n * 20)}%` }} /></span>;
export const Bar = ({ p, children }: { p: number; children: ComponentChildren }) => <span class="prog"><span class="prog-t" aria-hidden="true"><i data-full={p >= 100 || undefined} style={{ width: `${Math.min(100, p)}%` }} /></span><span class="prog-n">{children}</span></span>;

const OPEN = { link: "Open this page in your browser", email: "Write to this address", phone: "Call this number" } as const;
const ICON = { link: "popout", email: "mail", phone: "phone" } as const;
/** The way out of Mini: a plain link that is only followed when the person presses it (docs/dev/CONVENTIONS.md). */
export const OpenLink = ({ as, href, tab }: { as: "link" | "email" | "phone"; href: string; /** A stop for Tab. */ tab?: boolean }) => <a class="cell-open" href={href} target="_blank" rel="noopener noreferrer" tabIndex={tab ? 0 : -1} aria-label={OPEN[as]} title={`${OPEN[as]}\n${href.replace(/^(mailto|tel):/, "")}`}><Icon name={ICON[as]} size={13} /></a>;

export type DrawCell = (row: number, col: number, words: ComponentChildren) => ComponentChildren | undefined;
/** One cell as its column is drawn; undefined for one that does not fit, or has nothing to say. `press`: a tick in it can be pressed. */
export function drawAs(sheet: FileSheet, as: As, row: number, col: number, words: ComponentChildren, hue: (value: string) => number | null, press: boolean): ComponentChildren | undefined {
  const text = sheet.text(row, col).trim();
  if (as === "tick") {
    const on = tickOf(text);
    if (on === undefined) return undefined;
    const free = press && canHold(sheet, row, col);
    return <span class="cell-tick" data-tick={free ? `${row}:${col}` : undefined}><TickBox on={!!on} off={!free} /><span class="sr-only">{text || "Empty"}</span></span>;
  }
  if (!text || as === "long" || !fitsAs(sheet, row, col, as)) return undefined;
  if (as === "choice") return <Chip hue={hue(text)}>{words}</Chip>;
  if (as === "rating") return <Stars n={ratingOf(sheet, row, col) ?? 0} />;
  if (as === "progress") return <Bar p={progressOf(sheet, row, col) ?? 0}>{words}</Bar>;
  const href = opens(as, text);
  return href === null ? undefined : <><span class="cell-link">{words}</span><OpenLink as={as} href={href} /></>;
}
/** How the cells of a sheet are drawn, or undefined when every column is plain: then the table does nothing more for a cell than before. */
export function drawer(sheet: FileSheet, kept: readonly (Kept | undefined)[], press: boolean): DrawCell | undefined {
  if (!kept.some((k) => k?.as)) return undefined;
  const hues = kept.map((k, c) => (k?.as === "choice" ? huesOf(sheet, c) : () => null));
  return (row, col, words) => { const as = kept[col]?.as; return as && row < sheet.rows ? drawAs(sheet, as, row, col, words, hues[col], press) : undefined; };
}
