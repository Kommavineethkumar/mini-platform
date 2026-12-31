// The part of the model behind "Run once for each row" (Labs, `labsRows`): the table of each collection, the grid of a run, and
// opening one cell of it. A cell's request is then looked at, and can be sent again, with that row's values.
import { noteRun } from "./core/history";
import type { Outcome, State } from "./core/run";
import { type Cell, type RowsResult, overAll, runRows } from "./core/rows";
import { changeBook, dropTable, loadTables, saveTable } from "./core/store";
import { type Table, rowLook } from "./core/table";
import { type Collection, newId } from "./core/types";
import type { Lookup } from "./core/values";
import { explain } from "./host";
import type { Tests } from "./model";

/** The run on screen. `outcomes` by "row:request", only those that did not pass: a passing answer is let go. */
export interface Grid { set: string; live: boolean; at: number; requests: string[]; cells: Cell[][]; doing: number[]; outcomes: ReadonlyMap<string, Outcome>; /** What each row handed from one request to the next. */ kept: ReadonlyMap<number, Kepts>; result?: RowsResult }
type Kepts = Record<string, { value: string; from: string }>;
export interface InRow { set: string; row: number }
const KEEP_BYTES = 40_000_000;
const none = (): Cell => ({ s: "none" });

export class Rows {
  private turn = 0;
  constructor(private m: Tests) {}

  async load(ids: string[]): Promise<void> { this.m.put({ tables: await loadTables(this.m.host.cap, ids) }); }

  look(base: Lookup, kept: Readonly<Record<string, string>>): Lookup {
    const { inRow, tables, labs } = this.m.state, t = inRow && tables[inRow.set]?.table, row = inRow && t?.rows[inRow.row];
    return labs.rows && t && row ? rowLook(t, row, base, kept) : base;
  }

  use(set: string, table: Table): void {
    this.turn++;
    this.m.put({ tables: { ...this.m.state.tables, [set]: { table } }, inRow: undefined, ...(this.m.state.grid?.set === set ? { grid: undefined } : {}) });
    void this.m.keep(`table:${set}`, async () => { const now = this.m.state.tables[set]; if (now) await saveTable(this.m.host.cap, set, now); }, "The table is");
  }
  drop(set: string): void {
    const old = this.m.state.tables[set], { [set]: _gone, ...tables } = this.m.state.tables;
    if (!old) return;
    this.turn++;
    this.m.put({ tables, inRow: undefined, ...(this.m.state.grid?.set === set ? { grid: undefined } : {}) });
    void dropTable(this.m.host.cap, set).catch(() => {});
    this.m.say("Table taken away", () => this.use(set, old.table));
  }

  async run(c: Collection): Promise<void> {
    const { m } = this, had = m.state.tables[c.id];
    if (!had) return;
    const { table } = had, set = m.activeSet(), turn = ++this.turn, outcomes = new Map<string, Outcome>(), kept = new Map<number, Kepts>(), requests = c.requests.map((r) => r.id), cells = table.rows.map(() => c.requests.map(none)), on = () => turn === this.turn;
    let bytes = 0, drawn = 0, late: ReturnType<typeof setTimeout> | undefined;
    const draw = (doing?: number[]) => { if (!on() || !m.state.grid) return; drawn = Date.now(); m.put({ grid: { ...m.state.grid, cells: cells.map((r) => [...r]), ...(doing ? { doing } : {}) } }); };
    // Two hundred rows can answer in a second: the grid is drawn ten times in it, not a thousand.
    const soon = (doing?: number[]) => { if (doing && m.state.grid) m.state.grid.doing = doing; if (late) return; late = setTimeout(() => { late = undefined; draw(); }, Math.max(0, 100 - (Date.now() - drawn))); };
    m.put({ grid: { set: c.id, live: true, at: Date.now(), requests, cells, doing: [], outcomes, kept }, run: undefined, inRow: undefined, set: c.id, view: "run" });
    const res = await runRows(c, table, set, m.deps, {
      stopped: () => !on(),
      doing: soon,
      cell: (i, j, o) => {
        (cells[i] as Cell[])[j] = { s: o.state, ...(o.status !== undefined ? { status: o.status } : {}) };
        if (o.kept.length) kept.set(i, { ...kept.get(i), ...Object.fromEntries(o.kept.map((k) => [k.name, { value: k.value, from: o.id }])) });
        if (o.state !== "passed") {
          bytes += (o.answer?.text?.length ?? 0) + (o.answer?.base64?.length ?? 0);
          const { answer: _large, ...rest } = o;
          outcomes.set(`${i}:${j}`, bytes > KEEP_BYTES ? rest : o);
        }
        soon();
      },
    });
    clearTimeout(late);
    if (!on()) return;
    const result = { ...res, ...(m.state.values.sets.length > 1 && set ? { set: set.name } : { set: undefined }) };
    m.put({ grid: { set: c.id, live: false, at: res.at, requests, cells: res.cells, doing: [], outcomes, kept, result }, tables: { ...m.state.tables, [c.id]: { table, last: result } } });
    try {
      await saveTable(m.host.cap, c.id, { table, last: result });
      const all = overAll(outcomes, c, res.cells, res.at), book = await changeBook(m.host.cap, c, (b) => noteRun(b, c, { outcomes: all, ms: res.ms, at: res.at, stopped: false, kept: {} }, newId("u"), result.set));
      m.put({ books: { ...m.state.books, [c.id]: book } });
    } catch (e) { m.say(`The result of this run was not kept. ${explain(e)}`, undefined, true); }
  }
  /** What is on its way is not waited for. What came so far stays on screen and is not kept. */
  stop(): void {
    const { grid } = this.m.state;
    if (!grid?.live) return;
    this.turn++;
    this.m.put({ grid: { ...grid, live: false, doing: [], result: { at: grid.at, ms: Date.now() - grid.at, stopped: true, cells: grid.cells, requests: grid.requests } } });
  }

  /** Opens one cell: its request, what came for that row, and the row's values in every name. */
  open(set: string, row: number, req: string): void {
    const { m } = this, r = m.setOf(set)?.requests.find((x) => x.id === req), grid = m.state.grid?.set === set ? m.state.grid : undefined, o = grid?.outcomes.get(`${row}:${grid.requests.indexOf(req)}`);
    if (!r) return;
    // Only what this row itself handed on: nothing of another row may stand in for it.
    const { [r.id]: _old, ...outcomes } = m.state.outcomes;
    m.put({ inRow: { set, row }, kept: grid?.kept.get(row) ?? {}, outcomes: o ? { ...outcomes, [r.id]: o } : outcomes });
    m.show(r.id);
  }
  leave(): void { this.m.put({ inRow: undefined }); }
  back(): void { const { inRow } = this.m.state; if (inRow) { this.m.put({ inRow: undefined }); this.m.showRun(inRow.set); } }
}
/** Did this cell get anywhere? */
export const cellWord = (s: State | "none"): string => ({ passed: "Passed", failed: "Failed", error: "No answer", blocked: "Not sent", notrun: "Not run", none: "Waiting" })[s];
