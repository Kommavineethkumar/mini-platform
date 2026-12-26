// Ties the ways a column is drawn (kinds.ts) to the table: how a cell is drawn, what opens over one in place of its editor, the menu that
// offers them, and the colours every other view then takes (hues.ts). Every change of a cell goes through the desk.
import { Popover } from "@mini/kit";
import { useMemo, useRef, useState } from "preact/hooks";
import type { Desk, OpenFile, SheetView } from "../desk";
import { giveHues } from "../hues";
import { turned } from "../ticks";
import { PickChoice } from "./Choices";
import { Rate, Slide } from "./Inputs";
import { type As, CELLS, changed, fitsAs, type Kept, keptBy, kindOf, progressOf, ratingOf, suggestAs, writeNumber, writeProgress } from "./kinds";
import { drawer } from "./Marks";
import { ShowAs } from "./ShowAs";

interface Over { is: "choice" | "rating" | "progress" | "long" | "show" | "all"; file: OpenFile; sheet: number; row: number; col: number; at: { x: number; y: number }; key?: string; turn: number }
type GridRef = { current: { focus(): void; show(col: number): void } | null };
/** Room for five stars, or for a bar with its figure, which the words of a cell say nothing of. */
const ROOM = 124;
const NONE: readonly (Kept | undefined)[] = [];
/** A double press is two presses of the tick, and not a third. */
const TWICE_MS = 600;

export function useCells(desk: Desk, file: OpenFile | null, view: SheetView | undefined, grid: GridRef) {
  const canType = !!file && desk.canType(file), set = view?.look.sets[CELLS], sheet = view?.shown;
  const kept = useMemo(() => (sheet && set ? keptBy(sheet, set) : NONE), [sheet, set]);
  const [over, setOver] = useState<Over | null>(null), [remade, setRemade] = useState(0), pressed = useRef({ cell: "", at: 0 }), [said, setSaid] = useState("");
  const cell = useMemo(() => {
    if (!sheet) return undefined;
    const hues = kept.map((k) => (k?.hues ? new Map(k.hues) : undefined));
    giveHues(sheet, (col, fold) => hues[col]?.get(fold));
    return drawer(sheet, kept, canType);
  }, [sheet, kept, canType]);
  // The words of a cell say how wide a column is to be. Stars and bars need their own room, until the person gives it a width.
  const narrow = (as: As | undefined): boolean => as === "rating" || as === "progress";
  const wide = (v: SheetView, c: number): void => { const w = [...v.widths]; w[c] = Math.max(ROOM, Math.min(220, (v.shown.columns[c]?.name.length ?? 0) * 8 + 48)); v.widths = w; };
  if (view) kept.forEach((k, c) => { if (narrow(k?.as) && view.widths[c] === undefined) wide(view, c); });

  const under = (el: HTMLElement | null): { x: number; y: number } => { const r = el?.getBoundingClientRect(); return r ? { x: Math.round(r.left), y: Math.round(r.bottom + 2) } : { x: 80, y: 120 }; };
  const show = (is: Over["is"], row: number, col: number, at: Over["at"], key?: string) => { if (file) setOver({ is, file, sheet: file.sheet, row, col, at, key, turn: performance.now() }); };
  const close = () => { setOver(null); requestAnimationFrame(() => { if (!document.activeElement || document.activeElement === document.body) grid.current?.focus(); }); };
  const turn = (row: number, col: number) => { const v = desk.view(); if (!v) return; const text = turned(v.shown, col, v.shown.text(row, col)); desk.type(row, col, text); setSaid(`${v.shown.columns[col].name}: ${text || "Empty"}`); };

  /** What the table asks before it opens its own editor. A letter typed on a tick, stars or a bar is typed as anywhere. */
  const onOpenCell = (row: number, col: number, el: HTMLElement | null, key?: string): boolean => {
    const v = desk.view(), as = kept[col]?.as;
    if (!v || !as || (as !== "choice" && !fitsAs(v.shown, row, col, as))) return false;
    if (as === "choice" || as === "long") { show(as, row, col, under(el), key); return true; }
    if (key !== undefined) return false;
    if (as === "tick") { if (pressed.current.cell !== `${row}:${col}` || performance.now() - pressed.current.at > TWICE_MS) turn(row, col); return true; }
    if (as === "rating" || as === "progress") { show(as, row, col, under(el)); return true; }
    return false;
  };
  /** A press on a tick turns it. Heard before the table hears it, which then only goes to the cell. */
  const onPress = (e: MouseEvent) => {
    const on = (e.target as Element).closest?.("[data-tick]")?.getAttribute("data-tick");
    if (!on || !canType || e.detail > 2) return;
    const [row, col] = on.split(":").map(Number);
    pressed.current = { cell: on, at: performance.now() };
    turn(row, col);
  };
  const setAs = (col: number, as: As | undefined) => {
    const v = desk.view();
    if (!v) return;
    if (narrow(as) && v.widths[col] === undefined) { wide(v, col); v.at = { top: v.top, left: v.left }; setRemade((n) => n + 1); }
    desk.setChoices(CELLS, changed(v.shown, v.look.sets[CELLS], col, { as }));
    setSaid(`${v.shown.columns[col].name} is shown ${as ? `as ${kindOf(as)?.name.toLowerCase()}` : "as it is written"}`);
    requestAnimationFrame(() => { grid.current?.show(col); if (!document.activeElement || document.activeElement === document.body) grid.current?.focus(); });
  };

  /** The row in the menu of a heading. */
  const menuFor = (col: number, anchor: HTMLElement): { onShow: () => void; showSays?: string } => {
    const as = kept[col]?.as, like = sheet && !as ? suggestAs(sheet, col) : undefined;
    return { onShow: () => { const r = anchor.getBoundingClientRect(); show("show", 0, col, { x: Math.round(r.left + 4), y: Math.round(r.bottom + 2) }); }, showSays: as ? kindOf(as)?.name : like ? `Looks like ${kindOf(like)?.like}` : undefined };
  };

  const o = over && file === over.file && file?.sheet === over.sheet && sheet?.columns[over.col] && (over.is === "show" || over.is === "all" || over.row < sheet.rows) ? over : null, name = o ? sheet?.columns[o.col].name ?? "" : "";
  const put = (text: string) => { if (o && desk.view()?.shown.text(o.row, o.col) !== text) desk.type(o.row, o.col, text); };
  const layer = <>
    {o && sheet && (o.is === "show" ? <ShowAs key={o.turn} sheet={sheet} col={o.col} now={kept[o.col]?.as} at={o.at} onAs={(as) => setAs(o.col, as)} onChoices={() => show("all", 0, o.col, o.at)} onClose={close} />
      : o.is === "choice" || o.is === "all" ? <PickChoice key={o.turn} desk={desk} sheet={sheet} col={o.col} at={o.at} canType={canType} {...(o.is === "choice" ? { value: sheet.text(o.row, o.col), onPick: put } : {})} query={o.key} onClose={close} />
        : o.is === "long" ? <LongText key={o.turn} name={name} at={o.at} text={o.key ?? sheet.text(o.row, o.col)} onKeep={put} onClose={close} />
          : <Popover key={o.turn} x={o.at.x} y={o.at.y} width={o.is === "rating" ? 172 : 260} role="dialog" label={name} onClose={close}>
            <div class="over-in">{o.is === "rating" ? <Rate auto n={ratingOf(sheet, o.row, o.col)} label={name} onRate={(n) => { put(n === null ? "" : writeNumber(sheet, o.col, n)); }} />
              : <Slide p={progressOf(sheet, o.row, o.col)} label={name} says={(n) => writeProgress(sheet, o.col, n)} onSlide={(n) => put(writeProgress(sheet, o.col, n))} />}</div>
          </Popover>)}
    <span class="sr-only" role="status">{said}</span>
  </>;
  return { kept, cell, onOpenCell: cell ? onOpenCell : undefined, onPress: cell ? onPress : undefined, remade, menuFor, layer };
}

/** Room to write in, over the cell. It is kept when it is left; Escape leaves the cell as it was. */
function LongText({ name, at, text, onKeep, onClose }: { name: string; at: { x: number; y: number }; text: string; onKeep: (text: string) => void; onClose: () => void }) {
  const [draft, setDraft] = useState(text.replace(/\r\n/g, "\n")), drop = useRef(false), keep = () => { if (!drop.current) onKeep(/\r\n/.test(text) ? draft.replace(/\n/g, "\r\n") : draft); }, done = () => { keep(); onClose(); };
  return (
    <Popover x={at.x} y={at.y} width={Math.min(400, window.innerWidth - 16)} role="dialog" label={name} onClose={done}>
      <div class="over-in"><textarea class="inp over-long" aria-label={name} value={draft} rows={8} ref={(el) => { if (el && !el.dataset.met) { el.dataset.met = ""; requestAnimationFrame(() => { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }); } }} onInput={(e) => setDraft(e.currentTarget.value)} onBlur={keep}
        onKeyDown={(e) => { if (e.key === "Escape") drop.current = true; else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); done(); } }} /></div>
    </Popover>
  );
}
