// Bring in your rows (core/bringRows.ts): the line under "Made from your table …" that offers the table's own rows to the app, and
// what is behind it: the look at the file and at the app as this Mini has it, the bringing in, and Undo.
//
// Offered only when the rows can stay: the app is in this Mini, one of its lists has a field by the name of a column, and its records
// are not shared with a workspace. Until it is published the line says that this is what publishing is for.
import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Button } from "@mini/kit";
import type { Brought, ListedAction, Match, SourceRows } from "../core/bringRows";
import type { TableSpec } from "../core/app/records";
import type { Origin } from "../core/seed";
import type { Draft } from "../core/types";

/** What Builder asks of Mini for this. Absent outside Mini. */
export interface BringHost {
  /** A file of the workspace folder, by its `${workspace}/…` path. */
  stat(path: string): Promise<{ size: number; mtime: number }>;
  read(path: string): Promise<Uint8Array>;
  /** The actions of the apps in this Mini. */
  actions(): Promise<ListedAction[]>;
  installed(): Promise<{ id: string }[]>;
  call(action: string, input: unknown): Promise<unknown>;
  /** What each app has had of its table (`Brought`), by the app's place in Builder. */
  kept: { get(project: string): Promise<unknown>; set(project: string, v: Brought | null): Promise<void> };
}

/** Builder's own storage, one key an app: what it had of its table (`Brought`). */
export const BROUGHT_KEY = "mini.builder.brought.v1:";
/** Larger files are left to Tables: this one is read whole, and again whenever it changed. */
export const MAX_FILE = 8 * 1024 * 1024;
/** What came in is noted this often, so that a closed window does not make them come in twice. */
const NOTE_EVERY = 20;
/** One odd row does not stop the rest. This many in a row means that the app takes none. */
const GIVE_UP = 3;

const ROOT = "${workspace}/";
/** The table file `o` was made from, or null: a table of a page, a board or a note has no rows to go back to. */
export function tableFile(o: Origin | null): string | null {
  const path = o?.back?.params.path;
  if (!o || (o.kind !== "table" && o.kind !== "file") || typeof path !== "string" || !/\.(?:csv|tsv|xlsx)$/i.test(path)) return null;
  const own = path.startsWith(ROOT) ? path.slice(ROOT.length) : path;
  return /^[/~$]|^[a-z]:/i.test(own) || own.split(/[\\/]/).includes("..") ? null : ROOT + own;
}

type Core = typeof import("../core/bringRows");
interface Found { project: string; app: string; name: string; core: Core; ids: { add: string; list: string; remove: string }; table: TableSpec; src: SourceRows; match: Match; before: Brought | null; has: number; count: number; open: boolean }
interface Batch { project: string; app: string; remove: string; ids: string[]; marks: string[] }
interface Note { project: string; text: string }
export interface Work { done: number; total: number }

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** The app's own answer for a record that is not there any more (core/app/records.ts `pick`): the person removed it, so it is out. */
const GONE = /There is no .+ called/;

/** `line` goes under the way back (ui/origins.tsx), `sheet` is drawn once, beside the other dialogs. */
export function useBringRows({ host, origin, draft, on, onShown }: { host: BringHost | undefined; origin: Origin | null; draft: Draft; on: boolean; onShown?: (f: () => void) => () => void }): { line?: ComponentChildren; sheet?: ComponentChildren } {
  const [found, setFound] = useState<Found | null>(null);
  const [waits, setWaits] = useState<{ project: string; count: number } | null>(null);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [work, setWork] = useState<Work | null>(null);
  const [Sheet, setSheet] = useState<{ of: typeof import("./BringSheet").BringSheet } | null>(null);
  const file = on && draft.app ? tableFile(origin) : null;
  const project = draft.projectId ?? "";
  const read = useRef<{ key: string; src: SourceRows | null } | null>(null);
  const turn = useRef(0), busy = useRef(false), stop = useRef(false);

  const look = async () => {
    const mine = ++turn.current, app = draft.app, id = draft.id;
    const still = () => turn.current === mine;
    const none = () => { if (still()) { setFound(null); setWaits(null); } };
    if (!host || !file || !origin || !app || !project) { none(); return; }
    try {
      const [core, { tablesOf }, { surfaceActionIds }] = await Promise.all([import("../core/bringRows"), import("../core/app/records"), import("../core/app/surfaces")]);
      const tables = tablesOf(app.html);
      if (!tables.length) { none(); return; }
      const st = await host.stat(file), key = `${file}:${st.size}:${st.mtime}:${origin.title}`;
      if (st.size > MAX_FILE) { none(); return; }
      if (read.current?.key !== key) read.current = { key, src: await (await import("../core/readRows")).readRows(await host.read(file), file, origin.title) };
      const src = read.current.src;
      if (!src?.rows) { none(); return; }
      const ns = surfaceActionIds(id).add.replace(/\.add\.v1$/, "");
      const lists = core.openLists(tables, ns, await host.actions());
      if (!lists.length) {
        const pick = core.pickList(tables, src);
        const count = pick ? core.planRows(pick.table, src, pick.match, null, 0).ready.length : 0;
        // In this Mini but turned off, or in a version without the list: publishing it for the rows would be wrong advice.
        const here = !count || (await host.installed()).some((a) => a.id === id);
        if (still()) { setFound(null); setWaits(here ? null : { project, count }); }
        return;
      }
      let before = core.readBrought(await host.kept.get(project), id);
      const pick = before ? null : core.pickList(lists, src);
      const table = before ? lists.find((t) => t.name === before?.table) : pick?.table;
      if (!table) { none(); return; }
      const ids = core.idsOf(ns, table);
      const now = (await host.call(ids.list, { limit: 1 })) as { total?: unknown; note?: unknown } | null;
      const has = typeof now?.total === "number" ? now.total : 0;
      // Everything was removed in the app, or it was added anew: there is nothing of the last time left to keep apart from.
      const match = before ? core.matchAgain(before, table, src) : pick?.match ?? {};
      if (before && has === 0) before = null;
      const count = core.planRows(table, src, match, before, has).ready.length;
      if (!still()) return;
      setWaits(null);
      // `note`: the records are shared, so others would get the rows (records.ts `recordActions`).
      setFound({ project, app: id, name: draft.name, core, ids, table, src, match, before, has, count, open: typeof now?.note !== "string" });
    } catch {
      // The file was moved, Builder may not read the folder, or Mini did not answer: there is nothing to offer, and nothing is lost.
      none();
    }
  };
  const looks = useRef(look);
  looks.current = look;
  const again = () => { if (!busy.current) void looks.current(); };
  const sent = draft.sent?.map((s) => `${s.version}${s.out ?? ""}`).join();
  useEffect(() => { again(); }, [host, file, project, draft.id, draft.app?.html, sent]);
  useEffect(() => {
    if (!file) return;
    const off = onShown?.(again);
    addEventListener("focus", again);
    return () => { off?.(); removeEventListener("focus", again); };
  }, [file, onShown]);
  // Another app is opened: what was coming in for this one stops where it is, and is noted.
  useEffect(() => () => { stop.current = true; setSheet(null); setBatch(null); setNote(null); }, [project]);

  const here = found?.project === project ? found : null;
  const open = async () => {
    setNote(null);
    const { BringSheet } = await import("./BringSheet");
    busy.current = true;
    setSheet({ of: BringSheet });
  };
  const close = () => {
    stop.current = true;
    if (work) return;
    busy.current = false;
    setSheet(null);
  };

  const bring = async (match: Match) => {
    if (!host || !here || work) return;
    const f = here, plan = f.core.planRows(f.table, f.src, match, f.before, f.has), rows = plan.ready.slice(0, plan.now);
    const done: Batch = { project: f.project, app: f.app, remove: f.ids.remove, ids: [], marks: [] };
    const keep = () => host.kept.set(f.project, f.core.withRows(f.before, { app: f.app, table: f.table.name, at: Date.now(), src: f.src, match, marks: done.marks }));
    let missed = 0, bad = 0, why = "";
    stop.current = false;
    setWork({ done: 0, total: rows.length });
    for (const row of rows) {
      if (stop.current || bad >= GIVE_UP) break;
      try {
        const r = (await host.call(f.ids.add, row.input)) as { item?: { id?: unknown } } | null;
        done.marks.push(row.mark);
        done.ids.push(String(r?.item?.id ?? ""));
        bad = 0;
      } catch (e) { missed++; bad++; why ||= messageOf(e); continue; }
      if (done.marks.length % 5 === 0) setWork({ done: done.marks.length, total: rows.length });
      if (done.marks.length % NOTE_EVERY === 0) {
        try { await keep(); } catch { why ||= "Builder could not note which rows came in, so it stopped."; break; }
      }
    }
    if (done.marks.length) await keep().catch(() => {});
    busy.current = false;
    setWork(null);
    setSheet(null);
    if (done.marks.length) setBatch(done);
    if (why) setNote({ project: f.project, text: missed ? `${f.core.rowsWord(missed)} did not come in. ${why}` : why });
    await looks.current();
  };

  const undo = async () => {
    if (!host || !batch || undoing) return;
    busy.current = true;
    setUndoing(true);
    const left: string[] = [], out: string[] = [];
    let why = "";
    for (let i = batch.ids.length - 1; i >= 0; i--) {
      const id = batch.ids[i] as string, mark = batch.marks[i] as string;
      try { await host.call(batch.remove, { id }); out.push(mark); } catch (e) { if (GONE.test(messageOf(e))) out.push(mark); else { left.push(id); why ||= messageOf(e); } }
    }
    const { readBrought, withoutRows, rowsWord } = await import("../core/bringRows");
    try { const b = readBrought(await host.kept.get(batch.project), batch.app); if (b) await host.kept.set(batch.project, withoutRows(b, out)); } catch { /* the app's own list says what is in it */ }
    busy.current = false;
    setUndoing(false);
    setBatch(null);
    setNote({ project: batch.project, text: left.length ? `${rowsWord(left.length)} could not be taken out. ${why}` : `${rowsWord(out.length)} taken out again.` });
    await looks.current();
  };

  const wait = waits?.project === project ? waits : null;
  const said = note?.project === project ? note.text : "";
  const back = batch?.project === project ? batch : null;
  const show = file && (wait || said || back || (here && (here.before || (here.open && here.count > 0))));
  return {
    ...(show ? { line: <BringLine {...(wait ? { waits: wait.count } : {})} came={here?.before?.rows.length ?? 0} more={here?.open ? here.count : 0} said={said} undoing={undoing} {...(back ? { onUndo: () => { void undo(); } } : {})} onOpen={() => { void open(); }} /> } : {}),
    ...(Sheet && here ? { sheet: <Sheet.of name={here.name} from={origin?.title ?? ""} table={here.table} src={here.src} match={here.match} before={here.before} has={here.has} work={work} onBring={(m) => { void bring(m); }} onClose={close} /> } : {}),
  };
}

const num = (n: number) => n.toLocaleString("en-US");
const rows = (n: number) => `${num(n)} ${n === 1 ? "row" : "rows"}`;

/** One calm line: what publishing would allow, the offer, or what came in with Undo right after. */
export function BringLine({ waits, came, more, said, undoing, onUndo, onOpen }: { waits?: number; came: number; more: number; said: string; undoing: boolean; onUndo?: () => void; onOpen: () => void }) {
  const at = useRef<HTMLSpanElement>(null), was = useRef(onUndo);
  // The button that was pressed is gone with the press: the keyboard goes on from what took its place.
  useEffect(() => {
    if (Boolean(was.current) === Boolean(onUndo)) return;
    was.current = onUndo;
    const timer = setTimeout(() => { const now = document.activeElement; if (!now || now === document.body) at.current?.querySelector("button")?.focus(); }, 0);
    return () => clearTimeout(timer);
  }, [onUndo]);
  const text = [waits ? `Publish it to your Mini, then you can bring in your ${rows(waits)}.` : came ? `${rows(came)} brought in.` : "", said].filter(Boolean).join(" ");
  return (
    <span class="bd-origin-rows" ref={at}>
      <span role="status" class="bd-origin-words">{text}</span>
      {onUndo && <Button kind="ghost" size="sm" label="Undo bringing in the rows" busy={undoing} disabled={undoing} onClick={onUndo}>{undoing ? "Taking them out…" : "Undo"}</Button>}
      {!waits && more > 0 && !undoing && <Button size="sm" haspopup="dialog" onClick={onOpen}>{came ? `Bring in ${num(more)} more` : `Bring in your ${rows(more)}`}</Button>}
    </span>
  );
}
