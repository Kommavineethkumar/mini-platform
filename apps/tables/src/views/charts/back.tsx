// The way back from the rows of a chart: what Find and the conditions were before a part was pressed, for as long as the table still
// shows those rows. App.tsx draws the line over the table.
import { Icon } from "@mini/kit";
import type { Filter } from "@mini/tables";
import type { Desk, OpenFile, SheetView } from "../../desk";

interface Back { sheet: number; was: Filter[]; words: string; /** The conditions and the words as they were set here, and how many columns there were: what the person changed since is theirs. */ now: string; found: string; wide: number; from: string; chart: string }
const backs = new WeakMap<OpenFile, Back>();
let came = "";
/** The chart the person comes back to, once: the keyboard goes on there. */
export const cameBack = (): string => { const id = came; came = ""; return id; };
/** Narrows the table to the rows of a part and goes there. */
export function showRows(desk: Desk, file: OpenFile, view: SheetView, only: Filter[], chart: { id: string; name: string; all: boolean }): void {
  // An answer beside the charts goes: its question has conditions of its own, and the ones it had are in `only` already.
  const was = view.asked ? view.was : view.only, words = view.words;
  if (view.asked) desk.putAway();
  if (chart.all && words) desk.setWords("");
  desk.setOnly(only);
  backs.set(file, { sheet: file.sheet, was, words, now: JSON.stringify(only), found: chart.all ? "" : words, wide: view.shown.columns.length, from: chart.name, chart: chart.id });
  desk.setLook("table");
  requestAnimationFrame(() => document.querySelector<HTMLElement>(".ch-back button")?.focus({ preventScroll: true }));
}
export function BackToCharts({ desk, file, view }: { desk: Desk; file: OpenFile; view: SheetView }) {
  const b = backs.get(file);
  if (!b || b.sheet !== file.sheet || view.look.kind !== "table" || view.asked || JSON.stringify(view.only) !== b.now || view.shown.columns.length !== b.wide) return null;
  return (
    <div class="ch-back">
      <button type="button" class="btn sm" onClick={() => { backs.delete(file); came = b.chart; if (view.words === b.found) desk.setWords(b.words); desk.setOnly(b.was); desk.setLook("charts"); }}><Icon name="left" size={12} /><span>Back to the charts</span></button>
      <span>The rows of one part of <b>{b.from}</b></span>
    </div>
  );
}
