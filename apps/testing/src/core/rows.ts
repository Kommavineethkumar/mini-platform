// Running a collection once for each row of a table, and saying what the failing rows have in common. A pattern is only named
// when the rows show it: one value, shared by every row that failed and by no row that passed.
import type { Outcome, Deps, State } from "./run";
import { runAll } from "./run";
import { labelOf } from "./address";
import { scrubText, secretName } from "./secrets";
import { type Table, rowLook, rowWords } from "./table";
import type { Collection, ValueSet } from "./types";
import { lookIn } from "./values";

/** How many rows go at once when nothing in one row depends on the order. */
export const AT_ONCE = 4;
const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);
/** Only requests that read, hand nothing to the next one, and need no Browser may go side by side. */
export const oneByOne = (c: Collection): boolean => c.requests.some((r) => !!r.page || r.keeps.length > 0 || !SAFE.has(r.method));

/** One cell of the grid, small enough to keep: how it went, and the status. "none": not reached. */
export interface Cell { s: State | "none"; status?: number }
export interface RowsResult { at: number; ms: number; stopped: boolean; set?: string; /** By row, then by request. */ cells: Cell[][]; requests: string[] }
/** What the grid draws while it runs: the cells so far, and the outcomes that can be opened. */
export interface RowsHooks { doing?: (rows: number[]) => void; cell: (row: number, req: number, o: Outcome) => void; stopped: () => boolean }

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Asked to slow down (429), every row waits for this long first and they go one at a time from there. */
const SLOW_MS = 1000;

export async function runRows(c: Collection, t: Table, set: ValueSet | undefined, deps: Deps, hooks: RowsHooks, pause: (ms: number) => Promise<unknown> = wait): Promise<RowsResult> {
  const at = deps.now(), out: Cell[][] = t.rows.map(() => c.requests.map(() => ({ s: "none" as const }))), place = new Map(c.requests.map((r, i) => [r.id, i])), going = new Set<number>();
  let next = 0, slow = false;
  const lane = async (n: number): Promise<void> => {
    while (next < t.rows.length && !hooks.stopped() && !(slow && n > 0)) {
      const i = next++, row = t.rows[i] ?? [];
      if (slow) { await pause(SLOW_MS); if (hooks.stopped()) return; }
      going.add(i); hooks.doing?.([...going]);
      await runAll(c, set, { ...deps, fillChecks: true }, {
        stopped: hooks.stopped,
        done: (o) => { const j = place.get(o.id); if (j === undefined) return; if (o.status === 429) slow = true; (out[i] as Cell[])[j] = { s: o.state, ...(o.status !== undefined ? { status: o.status } : {}) }; hooks.cell(i, j, o); },
      }, (kept) => rowLook(t, row, lookIn(set, kept), kept));
      going.delete(i); hooks.doing?.([...going]);
    }
  };
  await Promise.all(Array.from({ length: oneByOne(c) ? 1 : Math.min(AT_ONCE, t.rows.length) }, (_, n) => lane(n)));
  return { at, ms: Math.round(deps.now() - at), stopped: hooks.stopped(), ...(set?.name ? { set: set.name } : {}), cells: out, requests: c.requests.map((r) => r.id) };
}

// ---------------------------------------------------------------- reading the grid

export type RowState = "passed" | "failed" | "held" | "none";
const cellState = (c: Cell): RowState => (c.s === "passed" ? "passed" : c.s === "failed" || c.s === "error" ? "failed" : c.s === "none" ? "none" : "held");
/** A row passes when everything in it did. One that something was missing for is neither: it says nothing about the server. */
export function rowState(cells: readonly Cell[]): RowState {
  const all = cells.map(cellState);
  return all.includes("failed") ? "failed" : all.includes("held") ? "held" : all.every((s) => s === "passed") && all.length ? "passed" : "none";
}

export interface Pattern { name: string; value: string }
/** Every column whose value all failing rows share and no other row has. Two failures at least: one row shares everything with itself.
 *  A row that was not run in full may not have it either, or "every row" would say more than was seen. */
export function patterns(t: Table, states: readonly RowState[]): Pattern[] {
  const bad = t.rows.filter((_, i) => states[i] === "failed"), others = t.rows.filter((_, i) => states[i] !== "failed");
  if (bad.length < 2 || !states.includes("passed")) return [];
  return t.names.flatMap((name, i) => {
    const value = bad[0]?.[i] ?? "";
    return !secretName(name) && bad.every((r) => (r[i] ?? "") === value) && !others.some((r) => (r[i] ?? "") === value) ? [{ name, value }] : [];
  });
}
const sayValue = (p: Pattern): string => `${p.name} is ${p.value === "" ? "empty" : p.value.length > 60 ? `“${p.value.slice(0, 60)}…”` : p.value}`;
const both = (list: readonly Pattern[]): string => list.slice(0, 3).map(sayValue).join(" and ");

/** The result in one sentence, and the pattern in another when the rows show one. */
export function saysRows(t: Table, cells: readonly Cell[][], names: readonly string[]): { head: string; rest: string } {
  const states = cells.map(rowState), n = (s: RowState) => states.filter((x) => x === s).length, bad = n("failed"), good = n("passed"), held = n("held"), ran = bad + good, all = t.rows.length;
  const tail = held ? ` ${held} ${held === 1 ? "row was" : "rows were"} not run in full, because something was missing.` : "";
  if (!ran) return { head: held ? "Nothing could be run in full." : "Nothing was run.", rest: tail.trim() };
  if (!bad) return { head: good === 1 ? "The one row passed." : good === all ? `All ${good} rows passed.` : `${good} of ${all} rows passed.`, rest: tail.trim() };
  if (!good) return { head: bad === 1 ? "The one row failed." : bad === all ? `All ${bad} rows failed.` : `${bad} of ${all} rows failed.`, rest: tail.trim() };
  const head = `${good} of ${all} rows passed.`, shared = patterns(t, states);
  if (shared.length) return { head, rest: `Fails for every row where ${both(shared)} (${bad} of ${ran}).${tail}` };
  // Different requests may fail for different reasons: each is looked at alone.
  const each = names.flatMap((name, j) => {
    const s = cells.map((r): RowState => cellState(r[j] ?? { s: "none" })), p = patterns(t, s), k = s.filter((x) => x === "failed").length;
    return p.length ? [`${name} fails for every row where ${both(p)} (${k} of ${s.filter((x) => x === "failed" || x === "passed").length}).`] : [];
  });
  if (each.length) return { head, rest: `${each.slice(0, 2).join(" ")}${tail}` };
  return { head, rest: `${bad === 1 ? `Only row ${states.indexOf("failed") + 1} failed.` : `${bad} rows failed, and no one value sets them apart.`}${tail}` };
}

/** One outcome for each request over all rows, for the list of past runs: it passed when it passed in every row. */
export function overAll(outcomes: ReadonlyMap<string, Outcome>, c: Collection, cells: readonly Cell[][], at: number): Outcome[] {
  return c.requests.flatMap((r, j): Outcome[] => {
    const col = cells.map((x) => x[j]?.s ?? "none"), none = { id: r.id, at, checks: [], kept: [], unkept: [] }, i = col.findIndex((s) => s === "failed" || s === "error"), first = i >= 0 ? i : col.findIndex((s) => s !== "passed" && s !== "none");
    if (col.every((s) => s === "none")) return [];
    if (first < 0) return [{ ...none, state: "passed" }];
    const o = outcomes.get(`${first}:${j}`);
    return [{ ...(o ?? { ...none, state: col[first] as State }), at }];
  });
}

/** The run as text for a bug report: the sentence, then every row that did not pass and what went wrong in it. */
export function reportRows(c: Collection, t: Table, res: Pick<RowsResult, "cells" | "at" | "requests">, outcomes: ReadonlyMap<string, Outcome>, o: { set?: string; when: string }): string {
  const names = res.requests.map((id) => { const r = c.requests.find((x) => x.id === id); return r ? labelOf(r) : "Request"; }), { head, rest } = saysRows(t, res.cells, names);
  const lines = [`${c.name}: ${head}${rest ? ` ${rest}` : ""}`, `${o.when}${o.set ? `, ${o.set}` : ""}`, ""];
  for (const [i, row] of res.cells.entries()) if (!["passed", "none"].includes(rowState(row))) {
    lines.push(`Row ${i + 1}  ${rowWords(t, t.rows[i] ?? [], 4)}`);
    for (const [j, cell] of row.entries()) if (cell.s !== "passed" && cell.s !== "none") lines.push(`    ${names[j]}: ${outcomes.get(`${i}:${j}`)?.why ?? (cell.s === "blocked" || cell.s === "notrun" ? "not run" : `failed${cell.status ? `, ${cell.status}` : ""}`)}`);
  }
  return scrubText(`${lines.join("\n").trim()}\n`);
}
