// What the tables and charts of an answer need from the app around them: whether Tables is there, a way to make a table in it, and what the
// person chose for a piece while this window is open. An answer is drawn anew as it scrolls in and out, and keeps its order and its look.
import { createLabSwitch } from "@mini/kit";
import { csvOf, type Rows } from "../../core/pieces/table";
import { TABLES_APP } from "../../core/tableAsks";
import { fileBase } from "../../core/takeout/document";
import { toast, toastError } from "../common";
import type { Controller } from "../controller";
import { callApp, codeOf, type Taken } from "../keepFile";

type Host = Pick<Controller, "mini" | "state" | "subscribe" | "set">;
const MAKE = "files.create.v1", OPEN = "tables.open.v1", MOST_KEPT = 200;
const here = createLabSwitch("pieces.tables");
let host: Host | undefined;

/** Follow whether Tables can take a table from this view. Returns the function that stops. */
export function installPieces(c: Host): () => void {
  let seen: unknown;
  const look = () => { const { actions } = c.state; if (actions !== seen) { seen = actions; here.set([MAKE, OPEN].every((id) => !!actions?.some((a) => a.id === id))); } };
  host = c;
  look();
  const off = c.subscribe(look);
  return () => { off(); host = undefined; here.set(false); };
}
export const useTablesHere = (): boolean => here.use();
export const say = (text: string, bad = false): void => { if (host) (bad ? toastError : toast)(host, text); };

/** Keeps these rows as a new table in the workspace's files and opens it in Tables. Nothing that is there is changed: a taken name gets a number.
 * `done`: called before it opens. A window of this view that closes later would take the person back here. */
export async function openInTables(name: string, t: Rows, done?: () => void): Promise<boolean> {
  const c = host;
  if (!c) return false;
  try {
    const seen = new Map<string, number>(), head = t.head.map((h, i) => { const n = h || `Column ${i + 1}`, had = seen.get(n) ?? 0; seen.set(n, had + 1); return had ? `${n} ${had + 1}` : n; });
    const base = fileBase(name), content = csvOf({ head, rows: t.rows });
    let made: { path: string; undo?: Taken } | undefined;
    for (let n = 1; !made && n <= 60; n++) {
      try { made = await callApp(c, MAKE, { path: `${base}${n > 1 ? ` ${n}` : ""}.csv`, content }); } catch (e) { if (codeOf(e) !== "conflict") throw e; }
    }
    if (!made) { say("There are too many tables with this name. Save it as a CSV file instead.", true); return false; }
    const { path, undo } = made;
    done?.();
    if (undo) c.set({ undoNote: { id: Date.now(), text: `Saved in Files as ${path}`, undo: async () => { await callApp(c, undo.action, undo.input); return "Moved to Trash in Files"; } } });
    if (done) await new Promise((r) => setTimeout(r, 250));
    try { c.mini.ui.openView({ app: TABLES_APP, view: "main", params: { path } } as never); } catch { /* it is made, and the note above says where */ }
    return true;
  } catch (e) {
    if (codeOf(e) !== "request_denied") say(e instanceof Error && e.message ? e.message : "Could not make the table. Try again, or save it as a CSV file.", true);
    return false;
  }
}

/** What was chosen for one piece, by its own text. */
export interface Chosen { order?: { column: number; down: boolean } | null; chart?: boolean; type?: string; hidden?: readonly number[]; numbers?: boolean }
const kept = new Map<string, Chosen>();
export const chosenFor = (key: string): Chosen => kept.get(key) ?? {};
export function choose(key: string, change: Chosen): void {
  const next = { ...kept.get(key), ...change };
  kept.delete(key);
  kept.set(key, next);
  if (kept.size > MOST_KEPT) { const first = kept.keys().next().value; if (first !== undefined) kept.delete(first); }
}
