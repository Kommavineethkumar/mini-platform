// From a finding and what the person ticked to what is done, and to a few of its rows as they are and as they will be. Pure.
import { asNumber } from "../file/typed";
import type { Finding, Fix, Part } from "./types";

/** What is ticked, by the ids of parts, and the word the person chose for those written in several ways. */
export interface Chosen { parts: ReadonlySet<string>; to?: string }

/** What starts out ticked: all that is certain. */
export const atFirst = (f: Finding): Chosen => ({ parts: new Set(f.parts.filter((p) => p.sure).map((p) => p.id)) });

/** What a ticked part of a finding becomes. */
const partTo = (f: Finding, p: Part, to: string | undefined): string => (to !== undefined && f.ways ? to : p.to);
/** Of words written in several ways, the cells that read as the others will are no change. "300" kept as text is one, though it goes on reading "300". */
export const ticked = (f: Finding, chosen: Chosen): Part[] => f.parts.filter((p) => chosen.parts.has(p.id) && !(f.ways && partTo(f, p, chosen.to) === p.from));

export interface Example { row: number; column: number; from: string; to: string }
/** Some of the cells that change, one of each part first, in the order of the table. */
export function examples(f: Finding, chosen: Chosen, most: number): Example[] {
  const parts = ticked(f, chosen), out: Example[] = [];
  for (let turn = 0; out.length < most && turn < most; turn++) {
    let any = false;
    for (const p of parts) { const row = p.rows[turn]; if (row === undefined) continue; any = true; out.push({ row, column: p.column, from: p.from, to: partTo(f, p, chosen.to) }); if (out.length >= most) break; }
    if (!any) break;
  }
  return out.sort((a, b) => a.row - b.row || a.column - b.column);
}
/** How many cells, rows or columns a press would change. */
export const size = (f: Finding, chosen: Chosen): number => { const parts = ticked(f, chosen); return f.what === "empty-columns" ? parts.length : parts.reduce((n, p) => n + p.rows.length, 0); };

export function fixOf(f: Finding, chosen: Chosen): Fix {
  const parts = ticked(f, chosen);
  if (f.what === "empty-columns") return { is: "columns", columns: parts.map((p) => p.column) };
  if (f.what === "repeated" || f.what === "empty-rows") return { is: "rows", rows: parts.flatMap((p) => p.rows as number[]).sort((a, b) => a - b) };
  const cells: { row: number; col: number; text: string }[] = [];
  for (const p of parts) { const to = partTo(f, p, chosen.to), text = f.asNumbers ? asNumber(to) : to; for (const row of p.rows) cells.push({ row, col: p.column, text }); }
  return { is: "cells", cells };
}
