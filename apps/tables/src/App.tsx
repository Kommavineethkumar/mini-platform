// Tables: open a CSV or Excel file, find, sort, type, save. The desk (desk.ts) holds the files; this file draws it, listens to Mini
// and to the keys, and shows one line at a time about what needs saying.
import { asksFirstStep, Banner, Button, Dialog, Field, formatShortcut, Icon, ProgressLine, Spinner, useDelayed, useKeepFocus, useMakeApp, useMakesRoom } from "@mini/kit";
import { makeAppRequest, mini } from "@mini/sdk";
import type { Column } from "@mini/tables";
import { useEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { libraryPage, takenWords } from "./access";
import { Ask, litRows, RowsLine } from "./Ask";
import { capBack, capLost, everyPlace, listenToasts, placeOf, workspaceNow, type Place } from "./api";
import { Bar, sheetName, SheetTabs } from "./Bar";
import { Bring, PasteDialog, AppsView, AppsViewSetup, RowPanel, OutDialog, TeamTable, TidyPanel, AddMenu, WorkDialog } from "./later";
import type { Bringing } from "./Bring";
import { useCells } from "./cells/useCells";
import type { OpenFile } from "./desk";
import { EXAMPLE_QUESTION, exampleTable } from "./example";
import { MAX_BYTES, Stopped, TooBig } from "./disk";
import { tableSeed } from "./makeAppFrom";
import { MadeDialog, madeLine, RefusedDialog } from "./Making";
import { readGiven } from "./made";
import { appsSource } from "./appsSource";
import { viewItem, viewOfItem } from "./AppsView";
import type { ListedView } from "./appsModel";
import { useAnswerRoom, useSwapped } from "./motion";
import { boardPath, useOnBoards } from "./onBoards";
import { FollowLine, MOMENT, useFollowed } from "./Followed";
import { layoutIn } from "./gridLook";
import { ColumnMenu, Grid, grouped, type GridRowsMore, pasted, RowMenu, usesOf } from "./parts";
import { readPasted } from "./paste";
import { copyName, folderOf, suggestCopy } from "./policy";
import { useSaveFolder } from "./SaveFolder";
import { stopIn, useOpenRow } from "./row/useOpenRow";
import { useRows } from "./rows";
import { openSource } from "./openSource";
import { rowSource } from "./sourceFile";
import { ShareTable } from "./ShareTable";
import { Start } from "./Start";
import type { copyOf, Listed } from "./teamTables";
import { told } from "./told";
import { roomWords, useTeam } from "./useTeamRoom";
import { useTeamTables } from "./useTeamTables";
import { useKinds } from "./useAppsRecords";
import { useTeamViews } from "./useTeamViews";
import { BackToCharts } from "./views/charts/back";
import { TABLE } from "./views/look";
import { viewOf } from "./views/registry";
import { count, type Way } from "./words";

/** The path a hand-off names: view params (`{path}`), or the standard `open.file` intent (`{intent, data: {path}}`). */
export function pathIn(raw: unknown): string {
  const o = (raw && typeof raw === "object" ? raw : {}) as { path?: unknown; data?: { path?: unknown } | null };
  const path = typeof o.path === "string" ? o.path : o.data && typeof o.data === "object" ? o.data.path : "";
  return typeof path === "string" ? path : "";
}
/** An answer the Agent gave, to be shown in the table: its sheet and its question (desk.ts, openAt). */
const answerIn = (raw: unknown): { sheet?: unknown; ask?: unknown } => { const { sheet, ask } = (raw && typeof raw === "object" ? raw : {}) as { sheet?: unknown; ask?: unknown }; return { sheet, ask }; };
/** A whole table another app hands over: the `open.table` intent (docs/CONTRACT.md § 3.8). */
const givenIn = (raw: unknown): unknown => { const o = (raw && typeof raw === "object" ? raw : {}) as { intent?: unknown; data?: unknown }; return o.intent === "open.table" ? o.data ?? null : undefined; };

/** A file of this computer, read in slices so a big one shows how far it is and can be stopped. */
const reading = (file: File) => async (signal: AbortSignal, onProgress: (done: number) => void): Promise<Uint8Array> => {
  if (file.size > MAX_BYTES) throw new TooBig(file.size);
  const out = new Uint8Array(file.size), part = 8 * 1024 * 1024;
  for (let at = 0; at < file.size; at += part) {
    if (signal.aborted) throw new Stopped();
    out.set(new Uint8Array(await file.slice(at, at + part).arrayBuffer()), at);
    onProgress(Math.min(1, (at + part) / file.size));
  }
  return out;
};
const MAX_DROP = 5;
/** Up to this width the answer and the rows behind it take turns (styles.css). */
const NARROW = 560;

/** A column that waits for its name has nothing to work with; one whose own columns are gone stays as it reads. */
const canWork = (c?: Column): boolean => !!c && !c.unnamed && (!c.work || usesOf(c.work).every((x) => x >= 0));

/** The cell the keyboard is on, from what the grid says of itself: it answers only while the cells, and nothing in them, have the keys. */
const cellOf = (el: EventTarget | null): { row: number; col: number } | null => {
  const at = el instanceof HTMLElement && el.getAttribute("role") === "grid" ? document.getElementById(el.getAttribute("aria-activedescendant") ?? "") : null, row = at?.closest("[data-row]")?.getAttribute("data-row"), col = at?.getAttribute("data-col");
  return row && col ? { row: Number(row), col: Number(col) } : null;
};

type Reveal = { reveal(row: number, col?: number): void; show(col: number): void; focus(): void; name(col: number): void };

export function App() {
  const [, paint] = useReducer((n: number) => n + 1, 0);
  const [workspace, setWorkspace] = useState(workspaceNow);
  const place = placeOf(workspace), { desk, gate, asker } = place;
  const [turn, comeBack] = useReducer((n: number) => n + 1, 0);
  const [finding, setFinding] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [copying, setCopying] = useState<OpenFile | null>(null);
  const [closing, setClosing] = useState<OpenFile | null>(null);
  /** The table that is being given a name and a place, and the box to paste one into. */
  const [naming, setNaming] = useState<OpenFile | null>(null);
  const [pasting, setPasting] = useState(false);
  const [rowMenu, setRowMenu] = useState<{ rows: number[]; row: number; at: { x: number; y: number }; more: GridRowsMore; key: number } | null>(null);
  /** "Tidy up" is open, and which column it begins with. */
  const [tidying, setTidying] = useState<{ at?: number } | null>(null);
  /** A second table is being chosen, or stands beside this one (Bring.tsx). */
  const [bringing, setBringing] = useState<Bringing | null>(null);
  /** "Export or print…" is open. */
  const [outing, setOuting] = useState(false);
  /** Sharing is being asked about. */
  const [sharing, setSharing] = useState(false);
  const scope = useTeam(workspace), team = useTeamTables(scope);
  /** The views over the apps the team made, and what those apps share. Neither is asked for while a file is in front. */
  const beside = desk.front ? undefined : scope, views = useTeamViews(beside), [asks, askAgain] = useReducer((n: number) => n + 1, 0), kinds = useKinds(beside ? appsSource : undefined, asks);
  const [makingView, setMakingView] = useState(false);
  /** The team's table that is open, and the workspace it is of. */
  const [joined, setJoined] = useState<{ id: string; ws: string | undefined } | null>(null);
  /** A copy of the team's table that waits for a name: without one it does not stay. */
  const copyOfTeam = useRef<OpenFile | null>(null);
  /** What still waited in the table of the team that was open last. */
  const waits = useRef({ id: "", rows: 0 });
  /** How often Mini asked for the first step (`startWith: "first"`): the start screen shows it while nothing is open. */
  const [first, setFirst] = useState(0);
  const [sourceSeen, setSourceSeen] = useState<string[]>([]);
  const [formulasSeen, setFormulasSeen] = useState<string[]>([]);
  const root = useRef<HTMLDivElement>(null), fileInput = useRef<HTMLInputElement>(null), findInput = useRef<HTMLInputElement>(null);
  const grid = useRef<Reveal | null>(null), askInput = useRef<HTMLInputElement>(null), answerBox = useRef<HTMLElement>(null);
  const [heading, setHeading] = useState<{ column: number; anchor: HTMLElement; at: number } | null>(null);
  /** The menu of the "+" after the headings, and the column that is being worked out. */
  const [adding, setAdding] = useState<HTMLElement | null>(null), [working, setWorking] = useState<{ at?: number; about?: number } | null>(null);
  useKeepFocus(root);

  const file = desk.front, view = desk.view(), ready = file?.status === "ready" && !!view;
  const unsaved = file ? desk.unsaved(file) : 0;
  const onBoards = useOnBoards(boardPath(file), workspace);
  const followed = useFollowed(boardPath(file), place, unsaved > 0);
  const shown = !!followed && !!view && view.words === followed.link.changedAt;
  // "Show them" looks for the moment of the last change. Once there is a later one, those words would only hide rows.
  // Never while the person is in a cell: the rows would move under their hands.
  useEffect(() => { if (followed && view && !document.activeElement?.matches("[data-cell]") && MOMENT.test(view.words) && view.words !== followed.link.changedAt) { setFinding(false); desk.setWords(""); } }, [file?.id, ready, followed?.link.changedAt]);
  /** How the table is laid out: which columns, groups, colours (gridLook.ts). */
  const layout = useMemo(() => (view ? layoutIn(view.shown, view.look.sets[TABLE]) : undefined), [view?.look.sets[TABLE], view?.shown.columns]);
  /** Another way to see it than the table, when one was chosen. */
  const seen = view ? viewOf(view.look.kind) : undefined;
  const lit = useMemo(() => (view ? litRows(view) : undefined), [view, view?.answer, view?.chosen]);
  /** One row by itself, beside whatever shows the table. One thing stands there at a time: a question or "Tidy up" takes its place. */
  const area = useRef<HTMLDivElement>(null), opened = useOpenRow(file, ready, area, grid);
  /** An open row goes on to the one that stands under it, also where the rows stand in groups. */
  const groups = opened.at && !seen && layout?.groups?.length ? layout.groups : undefined;
  const standing = useMemo(() => (groups && view ? grouped(view.shown, view.rows, groups).filter((g) => g.level === groups.length - 1).flatMap((g) => g.rows) : undefined), [view?.rows, groups?.join()]);
  /** The ways a column can be drawn: choices, ticks, stars, ... */
  const cells = useCells(desk, ready ? file : null, ready ? view : undefined, grid);
  const openRow = (row: number, col?: number) => { setTidying(null); opened.open(row, col); };
  const tidy = (at?: number) => { if (opened.at) opened.close(); setTidying({ at }); };
  const lastAsked = useRef(view?.asked);
  useEffect(() => { const other = lastAsked.current !== view?.asked; lastAsked.current = view?.asked; if (other && view?.asked && opened.at) opened.close(); }, [view?.asked]);
  useEffect(() => { setHeading(null); setRowMenu(null); setAdding(null); setWorking(null); setTidying(null); setBringing(null); setSharing(false); setOuting(false); }, [file?.id, file?.sheet]);
  // The rows behind a figure come with the column it was worked out from in sight. Where there is room for two or three columns
  // only, what the rows are matters more.
  const measured = view?.chosen && view.asked && view.asked.measure.of !== "rows" ? view.asked.measure.column : -1;
  useEffect(() => { if (measured < 0 || window.innerWidth <= NARROW) return; const frame = requestAnimationFrame(() => grid.current?.show(measured)); return () => cancelAnimationFrame(frame); }, [measured, view?.chosen]);

  useEffect(() => { const offs = [desk.subscribe(() => paint(0)), gate.subscribe(() => paint(0))];
    // A field keeps what was typed in it when it is left. The file it is of may leave first: Mini opens another, or one is dropped on the view.
    desk.leaving = () => { const at = document.activeElement; if (at instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(at.tagName) && at.closest(".table-area, .over-in")) at.blur(); };
    return () => { desk.leaving = undefined; for (const off of offs) off(); }; }, [desk, gate]);

  // ---- what the person asks for ----------------------------------------------------------------------------
  const problem = (e: unknown) => mini.ui.toastError(e instanceof Error ? e.message : String(e));
  const open = async (path: string, at: { sheet?: unknown; ask?: unknown } = {}) => {
    if (gate.closed) { void gate.lookAgain(() => place.disk.stat("")); if (!desk.find(path)) { mini.ui.toastError("Tables can't reach this workspace's folder right now, so the file was not opened."); return; } }
    setFinding(false);
    try { await desk.openAt(path, at.sheet, at.ask); } catch (e) { problem(e); }
  };
  const openFiles = async (files: Iterable<File>) => { setFinding(false); for (const f of [...files].slice(0, MAX_DROP)) await desk.openComputer(f.name, reading(f)); };
  const home = () => { setFinding(false); setJoined(null); desk.show(null); comeBack(0); };
  /** False when the person is asked first: the changes are too many to keep for later. */
  const close = (f: OpenFile): boolean => {
    if (desk.wouldLose(f)) { desk.show(f); setClosing(f); return false; }
    desk.close(f);
    if (!desk.front) comeBack(0);
    return true;
  };
  const go = (at: { row: number; col: number } | null) => { if (at) requestAnimationFrame(() => grid.current?.reveal(at.row, at.col)); };
  /** Back to the table from another view of it, before a row or a column is shown there. */
  const toTable = () => desk.setLook(TABLE);
  /** One row of an answer, in the table. A narrow view shows one at a time, so there the rows take the answer's place first. */
  const goRow = (row: number, col?: number) => {
    const narrow = window.innerWidth <= NARROW;
    toTable();
    if (narrow && desk.view()?.chosen === null) desk.choose("all");
    // With room for two or three columns, which row it is matters more than the figure that was in the list already.
    requestAnimationFrame(() => { grid.current?.reveal(row, narrow ? 0 : col); grid.current?.focus(); });
  };
  const startFind = () => { setFinding(true); requestAnimationFrame(() => { findInput.current?.focus(); findInput.current?.select(); }); };
  const offered = useMakeApp(), sheets = file?.table?.sheets ?? [];
  const makeApp = offered && ready && file && view && view.shown.columns.length > 0 ? () => {
    const seed = tableSeed({ name: file.name, path: file.path, sheets: sheets.map((_, i) => sheetName(sheets, i)), sheet: file.sheet, shown: view.shown, rows: view.rows });
    void mini.intents.send(makeAppRequest(seed)).catch(() => mini.ui.toastError("Tables could not hand this over. Try again."));
  } : undefined;
  /** A table that is no file yet is given a name first. */
  const saveNow = () => { const f = desk.front; if (f?.made) { if (desk.unsaved(f)) setNaming(f); } else void desk.save(); };
  const begin = async () => { setFinding(false); await desk.begin(); requestAnimationFrame(() => grid.current?.name(0)); };
  /** Cells from the clipboard as a new table. False when there was no table in them. */
  const paste = async (plain: string, html: string): Promise<boolean> => {
    const made = readPasted(plain, html, pasted);
    if (!made) return false;
    setPasting(false); setFinding(false);
    await desk.make({ name: made.title?.slice(0, 80) || "Pasted table", columns: made.columns, rows: made.rows });
    return true;
  };
  /** A browser that hands over what was copied does it on the press; where it asks or refuses, there is a box to paste into. */
  const startPaste = async () => {
    try {
      const clip = navigator.clipboard as Clipboard | undefined;
      if (clip?.read) {
        const [item] = await clip.read(), get = async (type: string) => (item?.types.includes(type) ? (await item.getType(type)).text() : "");
        if (await paste(await get("text/plain"), await get("text/html"))) return;
      } else if (clip?.readText && await paste(await clip.readText(), "")) return;
    } catch (e) { if (e instanceof Error && /too much to paste|too big/.test(e.message)) { problem(e); return; } }
    setPasting(true);
  };
  const given = async (data: unknown) => { setFinding(false); try { await desk.make(readGiven(data, Date.now())); } catch (e) { problem(e); } };
  /** The example with its first question asked, so there is an answer to look at right away. */
  const tryExample = async () => { setFinding(false); try { await desk.make(exampleTable(new Date())); if (!desk.view()?.asked) await asker.ask(EXAMPLE_QUESTION); } catch (e) { problem(e); } };
  const addColumn = async () => { toTable(); const c = await desk.addColumn(); if (c !== null) requestAnimationFrame(() => grid.current?.name(c)); };
  /** In a table that stands in groups, the new row belongs to the group it was asked for in. */
  const insertRow = async (row: number, below: boolean, by = layout?.groups) => { const r = await desk.insertRow(row, below, by); if (r !== null) requestAnimationFrame(() => { grid.current?.reveal(r, 0); grid.current?.focus(); }); };
  const duplicateRows = async (rows: number[]) => { const r = await desk.duplicateRows(rows); if (r !== null) requestAnimationFrame(() => { grid.current?.reveal(r, 0); grid.current?.focus(); }); };
  const join = (id: string) => { setFinding(false); placeOf(workspaceNow()).desk.show(null); setJoined({ id, ws: workspaceNow() }); };
  const copyTeam = async (from: ReturnType<typeof copyOf>) => {
    try { const f = await desk.make(from); copyOfTeam.current = f; setNaming(f); } catch (e) { problem(e); }
  };
  const takeOff = async (t: Listed) => {
    if (!team) return;
    home();
    try {
      const back = await team.takeOff(t);
      told("took it off", { key: t.id, title: t.name });
      place.undo(`Took ${t.name} off`, () => { back().then(() => comeBack(0), (e) => mini.ui.toastError(`${roomWords(e)} The table was not put back.`)); });
    } catch (e) { mini.ui.toastError(`${roomWords(e)} The table was not taken off.`); }
  };
  const takeViewOff = async (v: ListedView) => {
    if (!views) return;
    home();
    try {
      const back = await views.takeOff(v);
      told("took it off", { key: viewItem(v.id), title: v.name });
      place.undo(`Took ${v.name} off`, () => { back().catch((e) => mini.ui.toastError(`${roomWords(e)} The view was not put back.`)); });
    } catch (e) { mini.ui.toastError(`${roomWords(e)} The view was not taken off.`); }
  };
  /** Whether this file takes columns is asked before the person has chosen any. */
  const bring = async (what: Bringing) => { if (what === "compare" || await desk.takesColumns()) setBringing(what); };
  const startAsk = () => { askInput.current?.focus(); askInput.current?.select(); };
  /** The answer goes, and the table is as it was. The field keeps the keyboard, for the next question. */
  const away = () => { asker.drop(); desk.putAway(); askInput.current?.focus(); };
  /** Escape outside the answer: first every row of it again, then the table as it was. */
  const back = (): boolean => { const v = desk.view(); if (!v?.asked) return false; if (v.chosen !== null) desk.choose(null); else away(); return true; };

  /** The file a row was read from, in a table made from files. */
  const fileOf = (row: number) => {
    const all = file?.path && view ? rowSource(view.shown, row, file.path) : [], name = all[0]?.name;
    return name ? { label: `Open ${name.length > 32 ? `${name.slice(0, 31)}…` : name}`, onOpen: () => void openSource(all.map((s) => s.place), place.disk).catch(problem) } : undefined;
  };

  const now = useRef({ open, given, begin, startPaste, home, startFind, startAsk, back, saveNow, undo: () => void desk.undo().then(go), redo: () => void desk.redo().then(go), desk, ready, join });
  now.current = { ...now.current, open, given, begin, startPaste, home, startFind, startAsk, back, saveNow, undo: () => void desk.undo().then(go), redo: () => void desk.redo().then(go), desk, ready, join };
  useRows(desk, workspace, (path) => { const f = desk.find(path); return !f || close(f); });

  // ---- Mini ------------------------------------------------------------------------------------------------
  useEffect(() => {
    const offs = [
      listenToasts(),
      mini.onViewParams((params) => { if (asksFirstStep(params)) setFirst((n) => n + 1); const data = givenIn(params); if (data !== undefined) return now.current.given(data); const path = pathIn(params); if (path) return now.current.open(path, answerIn(params)); }),
      // A teammate's link to a table, from Mini. Whether there is such a table is seen when the list is there.
      mini.shared?.onOpen((key) => now.current.join(key)),
      mini.on("context", () => { for (const p of everyPlace()) { p.desk.leaving?.(); p.desk.flush(); } setWorkspace(workspaceNow()); }),
      mini.on("lifecycle", ({ state }) => {
        // A cell someone is still typing in is taken as it is when the view goes for good, and left alone when it is only out of sight.
        if (state !== "active") { for (const p of everyPlace()) { if (state === "discarding") p.desk.leaving?.(); p.desk.flush(); } return; }
        comeBack(0);
        void now.current.desk.look();
      }),
      mini.onResync?.(() => { for (const p of everyPlace()) p.desk.keepAgain(); }),
      mini.on("access", (change) => {
        const { gate: g, desk: d } = placeOf(workspaceNow());
        g.access(change);
        if (capBack(change, "host.fs") && !capLost(change, "host.fs")) { comeBack(0); void d.look(); }
      }),
      // Opening a view is all an action here does. What is in a table is never answered.
      mini.handle("tables.open.v1", async (input: { path?: unknown } | undefined) => {
        const path = pathIn(input);
        if (!path) { now.current.home(); return { opened: false }; }
        const { sheet, ask } = answerIn(input), f = await now.current.desk.openAt(path, sheet, ask);
        if (f.status === "failed") throw new Error(f.problem);
        return { opened: true, name: f.name };
      }),
      mini.handle("tables.choose.v1", () => { now.current.home(); return { shown: true }; }),
      mini.handle("tables.new.v1", async () => { await now.current.begin(); return { shown: true }; }),
      mini.handle("tables.ask.v1", () => { if (now.current.ready) now.current.startAsk(); return { shown: now.current.ready }; }),
      mini.handle("tables.find.v1", () => { if (now.current.ready) now.current.startFind(); return { shown: now.current.ready }; }),
    ];
    const gone = () => { for (const p of everyPlace()) { p.desk.leaving?.(); p.desk.flush(); } };
    window.addEventListener("pagehide", gone);
    return () => { for (const off of offs) off?.(); window.removeEventListener("pagehide", gone); };
  }, []);

  // The file on disk is followed while it is in front: another app may save it.
  const watched = file?.status === "ready" && file.path && !gate.closed ? file.path : "";
  useEffect(() => {
    if (!watched) return;
    let off: (() => void) | undefined, live = true;
    mini.fs.watch(`\${workspace}/${watched}`, () => { void desk.look(desk.find(watched) ?? null); }).then((stop) => { if (live) off = stop; else stop(); }, () => { /* coming back to the view looks too */ });
    return () => { live = false; off?.(); };
  }, [watched, desk]);

  // The team's table that is on screen: a file that comes to the front stands before it.
  const wantedTable = !file && joined && joined.ws === workspace ? joined : null, teamTable = wantedTable ? team?.tables?.find((t) => t.id === wantedTable.id) : undefined;
  const wantedView = wantedTable ? viewOfItem(wantedTable.id) : null, teamView = wantedView ? views?.views?.find((v) => v.id === wantedView) : undefined;
  useEffect(() => { mini.ui.setTitle(file ? `${file.name}${unsaved ? " •" : ""}` : teamTable?.name ?? teamView?.name ?? "Tables", file?.path ? folderOf(file.path) || undefined : teamTable || teamView ? team?.place : undefined); }, [file?.name, file?.path, unsaved > 0, teamTable?.name, teamView?.name, team?.place]);

  // ---- keys ------------------------------------------------------------------------------------------------
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || document.querySelector('[aria-modal="true"]')) return;
      const n = now.current, k = e.key.toLowerCase(), at = document.activeElement;
      // A key pressed on a cell that can be typed in goes to that cell: the table's own field has the keyboard by now.
      const typing = [e.target, at].some((el) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)));
      if (!(e.metaKey || e.ctrlKey)) {
        if (!n.ready || typing) return;
        if (k === "/") { e.preventDefault(); n.startAsk(); } else if (k === "escape" && n.back()) e.preventDefault();
        return;
      }
      if (k === "o" && !e.shiftKey) { e.preventDefault(); n.home(); return; }
      if (!n.ready) return;
      if (k === "f" && !e.shiftKey) { e.preventDefault(); n.startFind(); }
      else if (k === "s" && !e.shiftKey) {
        e.preventDefault();
        // A cell still being typed in is finished first, as Return would.
        if (typing) (e.target as HTMLElement).blur();
        n.saveNow();
      } else if (typing) { /* a box has its own Undo */ }
      else if (k === "z") { e.preventDefault(); if (e.shiftKey) n.redo(); else n.undo(); }
      else if (k === "y" && !e.shiftKey && !e.metaKey) { e.preventDefault(); n.redo(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  // ---- dropping a file ---------------------------------------------------------------------------------------
  const holdsFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
  // On Linux the window hears of a file and is not given it: a list of addresses that reads as empty. A link's can be read.
  const mayBeUngiven = (e: DragEvent) => { const types = Array.from(e.dataTransfer?.types ?? []); return !types.includes("Files") && types.includes("text/uri-list") && !types.includes("text/plain"); };
  const drop = {
    onDragOver: (e: DragEvent) => { if (holdsFiles(e)) { e.preventDefault(); setDropping(true); } else if (mayBeUngiven(e)) e.preventDefault(); },
    onDragLeave: (e: DragEvent) => { if (!root.current?.contains(e.relatedTarget as Node | null)) setDropping(false); },
    onDrop: (e: DragEvent) => {
      setDropping(false);
      if (holdsFiles(e)) { e.preventDefault(); void openFiles(e.dataTransfer?.files ?? []); return; }
      if (!mayBeUngiven(e) || e.dataTransfer?.getData("text/uri-list")) return;
      e.preventDefault();
      const first = file || teamTable || teamView ? `Press ${formatShortcut("Mod+O")}, then` : "Press";
      mini.ui.toastError(`Linux doesn't hand Tables a dropped file. ${first} the button to open a file from this computer.`);
    },
  };

  const way = (w: Way) => ({
    again: () => <Button size="sm" onClick={saveNow}>Try again</Button>,
    copy: () => <Button size="sm" onClick={() => setCopying(file)}>Save a copy…</Button>,
    look: () => <Button size="sm" onClick={() => void desk.reload()}>Open the new one</Button>,
    library: () => <Button size="sm" onClick={() => mini.ui.openView(libraryPage())}>Open in Library</Button>,
  })[w]();
  const formulas = !!file && !file.made && !formulasSeen.includes(file.id) && (file.edits.canUndo || unsaved > 0) && [...file.sheets.values()].some((v) => v.base.foreign ?? v.base.formulas);

  /** One line at a time, the most important first. */
  const line = () => {
    if (file?.checking) return <Checking key="checking" />;
    if (gate.taken) {
      const w = takenWords(gate.taken, ready, unsaved);
      return <Banner key="taken" layout="bleed" tone="warn" icon="lock" title={w.title} action={way("library")}>{w.body}</Banner>;
    }
    if (!file || !ready) return null;
    const n = file.notice;
    if (n?.kind === "failed") return <Banner key="failed" layout="bleed" tone="danger" title={n.failure.title} action={n.failure.ways.map((w) => <span key={w}>{way(w)}</span>)}>{n.failure.body}</Banner>;
    if (n?.kind === "changed") return <Banner key="changed" layout="bleed" tone="warn" title={`${file.name} changed on disk since you opened it.`} action={<>{way("copy")}{way("look")}</>}>Your {count(unsaved, "change")} {unsaved === 1 ? "is" : "are"} still here, and nothing was saved over it.</Banner>;
    if (n?.kind === "aside") return <Banner key="aside" layout="bleed" tone="info" title={`Your ${count(n.cells, "change")} ${n.cells === 1 ? "was" : "were"} made in an earlier version of this file.`}
      action={<><Button size="sm" onClick={() => void desk.putBack()}>Put {n.cells === 1 ? "it" : "them"} back</Button><Button size="sm" kind="ghost" onClick={() => desk.leaveOut()}>Leave {n.cells === 1 ? "it" : "them"} out</Button></>}>Rows may have moved, so look {n.cells === 1 ? "it" : "them"} over if you put {n.cells === 1 ? "it" : "them"} back.</Banner>;
    if (file.made?.example) return <Banner key="example" layout="bleed" tone="info" role="note" action={<Button size="sm" onClick={() => { desk.discard(file); comeBack(0); }}>Remove the example</Button>}>This is an example to try things on. Ask it something, or open a table of your own.</Banner>;
    if (file.made?.source && !sourceSeen.includes(file.id)) return <Banner key="source" layout="bleed" tone="info" role="note" onDismiss={() => setSourceSeen((s) => [...s, file.id])}>{madeLine(file.made.source, view?.base.rows ?? 0)}</Banner>;
    if (file.readOnly) return <Banner key="locked" layout="bleed" tone="info" role="note" icon={file.readOnly === "computer" ? "info" : "lock"} action={way("copy")}>{{
      computer: "This file is outside your workspace, so it opens to read. Save a copy to change it.",
      link: "This is a link to a file kept somewhere else, so it opens to read. Save a copy to change it.",
      locked: "This file is locked on your computer, so it opens to read. Save a copy to change it.",
    }[file.readOnly]}</Banner>;
    if (n?.kind === "back") return <Banner key="back" layout="bleed" tone="info" onDismiss={() => { file.notice = null; paint(0); }}>Your {count(n.cells, "change")} from last time {n.cells === 1 ? "is" : "are"} back. Save to put {n.cells === 1 ? "it" : "them"} in the file.</Banner>;
    if (followed && !followed.hidden) return <FollowLine key={followed.link.id} followed={followed} undo={place.undo} shown={shown} marked={!!view?.base.columns.some((c) => c.name === followed.link.mark)}
      onShow={(stamp) => { setFinding(!!stamp); if (stamp) desk.showEvery(); desk.setWords(stamp); }} />;
    if (formulas) return <Banner key="formulas" layout="bleed" tone="info" onDismiss={() => setFormulasSeen((s) => [...s, file.id])}>Totals worked out by formulas update when you open this file in Excel or another spreadsheet app.</Banner>;
    return null;
  };

  const news = line(), lineBox = useRef<HTMLDivElement>(null), work = useRef<HTMLElement>(null), side = useRef<HTMLDivElement>(null), gathered = useRef<HTMLDivElement>(null);
  const onScreen = !file ? "start" : ready ? `${file.id}\n${file.sheet}` : "", asked = ready && !!view?.asked && !opened.at;
  useMakesRoom(lineBox, news ? `${file?.id ?? ""} ${String(news.key)}` : "");
  useSwapped(work, onScreen);
  useAnswerRoom(side, answerBox, asked, onScreen);
  useMakesRoom(gathered, ready && view?.asked ? (view?.chosen != null ? "rows" : "") : ready && view?.only.length ? "only" : "");

  if (teamView && views && scope) return (
    <div ref={root} class="tables" {...drop}>
      <AppsView key={`${scope.key}\n${teamView.id}`} views={views} view={teamView} source={appsSource} kinds={kinds} keep={place.links} onHome={home} onTakeOff={(v) => void takeViewOff(v)} onAgain={() => askAgain(0)} say={{ undo: place.undo, error: (t) => mini.ui.toastError(t) }} />
      {dropping && <div class="drop" aria-hidden="true">Drop a CSV or Excel file to open it</div>}
    </div>
  );
  if (teamTable && team && scope) return (
    <div ref={root} class="tables" {...drop}>
      <TeamTable key={`${scope.key}\n${teamTable.id}`} scope={scope} team={team} table={teamTable} onHome={home} onCopy={(from) => void copyTeam(from)} onTakeOff={(t) => void takeOff(t)} onWaiting={(id, rows) => { waits.current = { id, rows }; }} say={{ toast: (t) => mini.ui.toast(t), undo: place.undo }} />
      {dropping && <div class="drop" aria-hidden="true">Drop a CSV or Excel file to open it</div>}
    </div>
  );

  return (
    <div ref={root} class="tables" {...drop}>
      <input ref={fileInput} type="file" multiple accept=".csv,.tsv,.xlsx,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" class="sr-only" tabIndex={-1} aria-hidden="true"
        onChange={(e) => { const i = e.currentTarget, files = [...(i.files ?? [])]; i.value = ""; void openFiles(files); }} />
      {file && <Bar desk={desk} file={file} onBoards={onBoards} unsaved={unsaved} canSave={!gate.closed} words={view?.words ?? ""} onWords={(w) => desk.setWords(w)} finding={finding} onFinding={(on) => { if (on) startFind(); else { setFinding(false); desk.setWords(""); } }} findRef={findInput}
        onLeaveFind={() => { if (!desk.view()?.words) setFinding(false); (grid.current ?? stopIn(area.current))?.focus(); }} onSave={saveNow} onCopy={() => setCopying(file)} onHome={home} onNew={() => void begin()} onTidy={() => tidy()} onClose={close} onPut={() => { asker.drop(); setFinding(false); }} onUndo={now.current.undo} onRedo={now.current.redo} onMakeApp={makeApp} shareWith={team?.mayWrite && !file.made?.example ? team.place : undefined} onShare={() => setSharing(true)} onBring={(what) => void bring(what)} onOut={() => setOuting(true)} />}
      {ready && file && <SheetTabs file={file} onSheet={(i) => void desk.setSheet(i)} />}
      <div ref={lineBox} class="line">{news}</div>
      {/* The work area: asking first, then the table, which gives way to an answer (beside it where there is room, below it where not). */}
      <main ref={work} class="work" data-answer={asked ? "" : undefined} data-rows={asked && view?.chosen !== null ? "" : undefined} data-row={opened.at ? "" : undefined} aria-label={file ? file.name : "Tables"}>
        {wantedTable ? <Gone what={wantedView ? "view" : "table"} waiting={wantedView ? !!views && !views.views && !views.unreachable : !!team && !team.tables && !team.unreachable} place={team?.place} kept={waits.current.id === wantedTable.id && waits.current.rows > 0} onHome={home} />
          : !file ? <Start key={workspace ?? ""} place={place} turn={turn} taken={gate.closed} onOpen={(p) => void open(p)} onPick={() => fileInput.current?.click()} onNew={() => void begin()} onPaste={() => void startPaste()} onMade={(m) => void desk.make(m)} first={first} onExample={() => void tryExample()} team={team} onTeam={(t) => join(t.id)} apps={views && { views, kinds, onView: (v) => join(viewItem(v.id)), onMake: () => setMakingView(true) }} />
          : file.status === "opening" ? <Opening file={file} onStop={() => { desk.stopOpening(file); comeBack(0); }} />
            : file.status === "failed" ? <div class="center" role="alert"><Icon name="warn" size={22} /><p>{file.problem}</p>
              <div class="center-ways">{file.path && <Button kind="primary" onClick={() => void open(file.path)}>Try again</Button>}<Button onClick={() => { desk.close(file); home(); }}>Choose another file</Button></div></div>
              : view && <>
                {view.shown.columns.length > 0 && view.shown.rows > 0 && (!file.made || unsaved > 0) && <Ask key={`${file.id}\n${file.sheet}`} desk={desk} asker={asker} file={file} view={view} canSave={!gate.closed} fieldRef={askInput} answerRef={answerBox} onAway={away} onRow={goRow} onTidy={desk.canType(file) ? (at) => tidy(at) : undefined} say={{ toast: (t) => mini.ui.toast(t), error: (t) => mini.ui.toastError(t), note: (data) => { mini.intents.send({ intent: "create.note", data }).catch(() => mini.ui.toastError("Mini could not hand the answer to Notes. Copy it as a table instead.")); } }} />}
                <div ref={side} class="table-side">
                  <div ref={gathered} class="rows-room"><BackToCharts desk={desk} file={file} view={view} /><RowsLine desk={desk} view={view} onAll={() => { desk.choose(null); }} /></div>
                  <div ref={area} class="table-area" key={`${file.id}\n${file.sheet}`} onClickCapture={cells.onPress} onKeyDownCapture={(e) => { const on = e.key === "Enter" && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey ? cellOf(e.target) : null; if (on) { e.preventDefault(); e.stopPropagation(); openRow(on.row, on.col); } }}>
                    {!view.rows.length && (view.words.trim() || view.only.length > 0) ? <NoRows words={view.words.trim()} only={view.only.length > 0} onAll={() => { desk.showEvery(); setFinding(false); }} />
                      : seen ? <seen.View key={seen.id} desk={desk} file={file} view={view} set={view.look.sets[seen.id] ?? {}} onSet={(change) => desk.setChoices(seen.id, change)} canType={desk.canType(file)} onRow={goRow} onOpen={openRow} />
                      : <Grid key={cells.remade} cell={cells.cell} onOpenCell={cells.onOpenCell} sheet={view.shown} rows={view.rows} sort={view.sort} onSort={(s) => desk.setSort(s)} name={file.name} which={JSON.stringify([view.words, view.only, view.chosen])} words={view.words.trim() || undefined} lit={lit} gridRef={grid} rowLink={fileOf} roomy={file.made && view.base.columns.some((c) => c.unnamed) ? 120 : undefined}
                        place={view.at} onPlace={(p) => desk.scrolled(p.top, p.left)} widths={view.widths} onWidths={(w) => desk.setWidths(w)} layout={layout} onLayout={(change, said) => desk.layOut(change, said)} onColumn={(column, anchor) => setHeading({ column, anchor, at: performance.now() })}
                        {...(desk.canType(file) ? { onEdit: (r: number, c: number, t: string) => desk.type(r, c, t), onEdits: (cells: { row: number; col: number; text: string }[]) => desk.typeAll(cells), onRename: (c: number, n: string) => void desk.renameColumn(c, n), onAddColumn: (anchor: HTMLElement) => setAdding(anchor), onRows: (rows: number[], row: number, at: { x: number; y: number }, more: GridRowsMore) => setRowMenu({ rows, row, at, more, key: performance.now() }), onAddUnder: ({ by, rows }: { by: number[]; rows: readonly number[] }) => { const r = rows.at(-1); if (r !== undefined) void insertRow(r, true, by); }, onAddRow: () => { const row = desk.addRow(); if (row !== null) go({ row, col: 0 }); } } : { onRows: (rows: number[], row: number, at: { x: number; y: number }, more: GridRowsMore) => setRowMenu({ rows, row, at, more, key: performance.now() }) })} />}
                    {opened.at && <RowPanel desk={desk} view={view} rows={standing} at={opened.at} row={opened.row} onRow={(r) => { opened.turnTo(r); if (grid.current) grid.current.reveal(r); else requestAnimationFrame(() => area.current?.querySelector(`[data-row="${r}"]:not(.rowp *)`)?.scrollIntoView?.({ block: "nearest", inline: "nearest" })); }} onTable={seen ? () => { opened.close(); goRow(opened.row); } : undefined} onClose={opened.close} kept={cells.kept} say={{ toast: (t) => mini.ui.toast(t), error: (t) => mini.ui.toastError(t) }} />}
                  </div>
                </div>
                {heading && view.shown.columns[heading.column] && <ColumnMenu key={heading.at} sheet={view.shown} column={heading.column} anchor={heading.anchor} sort={view.sort} onSort={(s) => desk.setSort(s)} only={view.only} onOnly={(only) => desk.setOnly(only)} onAsk={(q) => { asker.drop(); desk.start(q); }} rows={view.rows} layout={layout} onLayout={(change, said) => desk.layOut(change, said)} {...cells.menuFor(heading.column, heading.anchor)}
                  {...(desk.canType(file) ? { onRename: () => { const c = heading.column; requestAnimationFrame(() => grid.current?.name(c)); }, ...(view.shown.columns.length > 1 ? { onRemove: () => void desk.removeColumn(heading.column) } : {}), ...(canWork(view.shown.columns[heading.column]) ? { onWork: () => { const c = heading.column; setWorking(view.shown.columns[c]?.work ? { at: c } : { about: c }); } } : {}) } : {})} onClose={() => setHeading(null)} />}
                {cells.layer}
                {adding && <AddMenu anchor={adding} onEmpty={() => void addColumn()} onWork={() => setWorking({})} onClose={() => setAdding(null)} />}
                {working && <WorkDialog desk={desk} file={file} view={view} {...working} onDone={(c) => requestAnimationFrame(() => { grid.current?.reveal(desk.view()?.rows[0] ?? 0, c); grid.current?.focus(); })} onClose={() => setWorking(null)} />}
                {rowMenu && <RowMenu key={rowMenu.key} count={rowMenu.rows.length} at={rowMenu.at} onOpen={() => openRow(rowMenu.row)} {...(desk.canType(file) ? { onInsert: (below: boolean) => void insertRow(rowMenu.row, below), onDuplicate: () => void duplicateRows(rowMenu.rows), ...rowMenu.more, onRemove: () => void desk.removeRows(rowMenu.rows) } : {})} onClose={() => setRowMenu(null)} />}
              </>}
      </main>
      {ready && view && <span class="sr-only" role="status">{view.rows.length !== view.shown.rows ? `${view.rows.length.toLocaleString("en-US")} of ${count(view.shown.rows, "row")}` : count(view.shown.rows, "row")}</span>}
      {tidying && ready && view && file && <TidyPanel key={`${file.id}\n${file.sheet}\n${tidying.at}`} desk={desk} file={file} view={view} at={tidying.at} onRow={(row, col) => { desk.bring(row); toTable(); if (window.innerWidth <= NARROW) setTidying(null); go({ row, col }); }} onLeft={() => paint(0)} onClose={() => setTidying(null)} />}
      {ready && !!view?.base.notes.length && <footer class="foot">{view.base.notes.map((n) => <span key={n}>{n}</span>)}</footer>}
      {dropping && <div class="drop" aria-hidden="true">Drop a CSV or Excel file to open it</div>}
      {bringing && ready && file && view && <Bring key={bringing} kind={bringing} place={place} file={file} view={view} taken={gate.closed} onClose={() => setBringing(null)} onDone={(c) => { toTable(); requestAnimationFrame(() => grid.current?.show(c)); }} />}
      {outing && ready && file && view && <OutDialog desk={desk} file={file} view={view} disk={place.disk} taken={gate.closed} onClose={() => setOuting(false)} />}
      {copying && <CopyDialog file={copying} disk={place.disk} onClose={() => setCopying(null)} save={(name) => desk.saveCopy(folderOf(copying.path), name, copying)} />}
      {naming && <MadeDialog file={naming} disk={place.disk} onClose={() => { const f = copyOfTeam.current; copyOfTeam.current = null; setNaming(null); if (f && desk.files.includes(f)) { desk.close(f, { quiet: true, drop: true }); desk.show(null); } }} save={(name) => desk.saveMade(name, naming)} />}
      {sharing && ready && file && view && team && <ShareTable file={file} view={view} team={team} onClose={() => setSharing(false)} onDone={({ id, table }) => { told("shared it", { key: id, title: table.name }); mini.ui.toast(`Shared with ${team.place}`); join(id); }} />}
      {makingView && !file && views && kinds && <AppsViewSetup views={views} kinds={kinds} onClose={() => setMakingView(false)} onDone={(v) => { told("made it", { key: viewItem(v.id), title: v.name }); join(viewItem(v.id)); }} />}
      {pasting && <PasteDialog onClose={() => setPasting(false)} paste={paste} />}
      {file?.refused && <RefusedDialog file={file} canCopy={file.refused.copy && !gate.closed} onCopy={() => void desk.copyAsCsv(file)} onClose={() => desk.understood()} />}
      {closing && <Dialog alert title={`Close ${closing.name} without saving?`} sub={`Your ${count(desk.unsaved(closing), "change")} are too many to keep for later, so they would be lost.`} width={400} onClose={() => setClosing(null)}
        footer={<><Button onClick={() => setClosing(null)}>Keep editing</Button><Button kind="danger" onClick={() => { desk.close(closing); setClosing(null); comeBack(0); }}>Close without saving</Button></>} />}
    </div>
  );
}

/** A workbook is read through before a row may go. Only a long one takes long enough to say so. */
function Checking() { return useDelayed(true, 400) ? <Banner layout="bleed" tone="info" role="status">Looking through the workbook for formulas and charts that use these cells…</Banner> : null; }

/** A table of the team that was asked for and is not on screen: on its way, or not there. */
function Gone({ what, waiting, place, kept, onHome }: { what: "table" | "view"; waiting: boolean; place?: string; /** Changes of this person's did not get there before it went. */ kept: boolean; onHome: () => void }) {
  const slow = useDelayed(true, 250);
  if (waiting) return slow ? <div class="center" role="status"><Spinner size={18} label="" /><p>Opening the {what}…</p></div> : null;
  return <div class="center" role="status"><Icon name="grid" size={22} /><p>{place ? `This ${what} is not in ${place} any more. Somebody may have taken it off.` : `This ${what} belongs to a team, and it cannot be reached from here.`}</p>
    {kept && place && <p>What you changed while you were offline is kept, and is in the table if somebody brings it back from “Recently deleted tables”.</p>}
    <Button kind="primary" onClick={onHome}>All tables</Button></div>;
}

function Opening({ file, onStop }: { file: OpenFile; onStop: () => void }) {
  // A small file is there before the words could be read.
  const slow = useDelayed(true, 250), long = useDelayed(true, 1000);
  if (!slow) return null;
  return (
    <div class="center" role="status">
      {file.progress !== null && file.progress > 0 && file.progress < 1 ? <ProgressLine value={file.progress} color="var(--accent)" label={`Opening ${file.name}`} style={{ width: 200 }} /> : <Spinner size={18} label="" />}
      <p>Opening {file.name}…</p>
      {long && <Button onClick={onStop}>Stop</Button>}
    </div>
  );
}

function NoRows({ words, only, onAll }: { words: string; only: boolean; onAll: () => void }) {
  return <div class="center" role="status"><Icon name={words ? "search" : "filter"} size={22} /><p>{!words ? "No row fits these conditions." : only ? `No row that fits these conditions has “${words}”.` : `No row has “${words}”.`}</p><Button onClick={onAll}>Show every row</Button></div>;
}

function CopyDialog({ file, disk, save, onClose }: { file: OpenFile; disk: Place["disk"]; save: (name: string) => Promise<{ ok: true; path: string } | { ok: false; words: string }>; onClose: () => void }) {
  const [name, setName] = useState(file.path ? suggestCopy(file.name) : file.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const folder = folderOf(file.path);
  const go = async () => {
    if (busy) return;
    let full: string;
    try { full = copyName(name, file.name); } catch (e) { setError(e instanceof Error ? e.message : String(e)); return; }
    setBusy(true);
    const r = await save(full);
    setBusy(false);
    if (r.ok) onClose(); else setError(r.words);
  };
  const setUp = useSaveFolder(error, disk, () => void go());
  return (
    <Dialog title="Save a copy" width={400} typed={[name]} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button>{setUp ?? <Button kind="primary" disabled={busy} onClick={() => void go()}>Save copy</Button>}</>}>
      <Field label="Name" value={name} onInput={(v) => { setName(v); setError(""); }} onEnter={() => void go()} error={error || undefined} autoFocus />
      <p class="hint">{folder ? `It goes in the folder “${folder}”, next to the original.` : "It goes in your workspace folder."}</p>
    </Dialog>
  );
}
