// Saved data: what the app on screen has saved, looked after inside Builder (docs/design/builder-saved-data.md). Two places, never
// mixed: what was put in while trying the app here, and the records of the app in the person's Mini, which are read and changed
// through the app's own actions (core/savedMini.ts). Each act can be taken back, and what came in meanwhile is never written over.
import { samplesIn } from "../core/app/sampleRecords";
import { Button, Dialog, EmptyPanel, Icon, IconButton, MenuItem, MenuSep, Popover, SearchField, Segmented, Select, Skeleton, Checkbox } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { COPY_KIND, recordWriter } from "../core/app/bring";
import { sheetWriter } from "../core/app/takeOut";
import { type AppRecord, type Move, RECORD_LIMITS, type TableField, tablesOf, type TableSpec } from "../core/app/records";
import {
  type Act, type Applied, applyToKv, bulkOf, count, isCut, keepsData, type Kv, label, makeRecord, nameOf, nothing, num, readRows, readValues, type Rows, sameRecord,
  savedAs, titled, tools, undoMoves, type ValueMove, withIds,
} from "../core/savedData";
import { type CopyPlan, planCopy } from "../core/savedCopy";
import { type Call, MiniData } from "../core/savedMini";
import { FieldBox, givenOf, type Named, type Typed, typedOf } from "./DataCell";
import { DataGrid } from "./DataGrid";
import { DataImport } from "./DataImport";
import { DataRecord } from "./DataRecord";
import { DataValues } from "./DataValues";
import type { TriedData } from "./usePreview";
import "./DataView.css";

/** What the stage lends Saved data besides the preview: the app as it is in the person's Mini. Absent: Builder is open on its own. */
export interface StageSaved {
  /** The app's id in Mini, and the page of the version people have. */
  id: string;
  live?: string;
  installed?: () => Promise<{ id: string }[]>;
  call?: Call;
  /** Opens the app in Mini. */
  onOpen?: () => void;
}
type Place = "try" | "mini";
/** Everything Builder is asked to take back in one app, until Builder is closed. `before`: all that was there (Start over). */
type Done = Act & { before?: Kv };
const memory = new Map<string, Done[]>();
const ACTS_MOST = 30;
/** Where the person was in each app, so that a look at the app and back is not a new start. */
const places = new Map<string, { place: Place; at: string }>();
const VALUES = "\0values";
const writer = recordWriter(tools, COPY_KIND);
const said = (e: unknown) => (e instanceof Error && e.message ? e.message : "That did not work. Try again.");
const are = (n: number, one: string, many: string) => (n === 1 ? one : many);
let turn = 0;

function saveFile(name: string, type: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
// biome-ignore lint/suspicious/noControlCharactersInRegex: they are what must not be in the name of a file
const fileName = (s: string) => s.replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Records";
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-"); };

interface MiniState { rows: Map<string, AppRecord[]>; loading: { table: string; of: number } | null; problem: string; shared: string }
interface Note { words: string; bad?: boolean; act?: Done; left?: Applied["left"] }

export function SavedData({ html, name, place: seat, tried, saved, sample, onTry }: {
  html: string; name: string;
  /** Which app and which data to start with this is about: each has its own list of what can be taken back. */
  place: string;
  tried: TriedData;
  saved?: StageSaved;
  /** Fills the app with sample data. Absent: it has it already. */
  sample?: { name: string; run: () => void };
  /** Back to the app itself. */
  onTry: () => void;
}) {
  const [place, setPlace] = useState<Place>(() => places.get(seat)?.place ?? "try");
  const [inMini, setInMini] = useState(false);
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const miniPage = saved?.live ?? html;
  const miniTables = useMemo(() => tablesOf(miniPage), [miniPage]);
  useEffect(() => {
    let live = true;
    const s = savedRef.current;
    if (!s?.installed || !s.call || miniTables.length === 0) { setInMini(false); return; }
    s.installed().then((apps) => { if (live) setInMini(apps.some((a) => a.id === s.id)); }, () => {});
    return () => { live = false; };
  }, [saved?.id, miniTables]);
  const here: Place = place === "mini" && inMini ? "mini" : "try";

  // ---- the records

  const tryTables = useMemo(() => tablesOf(html), [html]);
  const tables = here === "mini" ? miniTables : tryTables;
  const kv = useMemo(() => tried.get(), [tried.version, seat, html]);
  const own = useMemo(() => readRows(tryTables, kv), [tryTables, kv]);
  const samples = useMemo(() => (here === "try" ? samplesIn(kv) : 0), [kv, here]);
  const values = useMemo(() => (here === "try" ? readValues(kv) : []), [kv, here]);
  const source = useMemo(() => (inMini && saved?.call ? new MiniData((a, i) => { const call = savedRef.current?.call; return call ? call(a, i) : Promise.reject(new Error("Mini is not answering. Try again.")); }, saved.id, miniTables) : null), [inMini, saved?.id, miniTables]);
  const [mini, setMini] = useState<MiniState>({ rows: new Map(), loading: null, problem: "", shared: "" });
  const reading = useRef(0), underway = useRef(0);
  const readMini = useCallback(async (quiet = false) => {
    if (!source) return;
    const mine = ++reading.current, live = () => mine === reading.current;
    if (!quiet) setMini({ rows: new Map(), loading: { table: source.tables[0]?.name ?? "", of: 0 }, problem: "", shared: "" });
    const rows = new Map<string, AppRecord[]>();
    underway.current = mine;
    try {
      for (const t of source.tables) {
        rows.set(t.name, await source.load(t, quiet ? undefined : (part, of) => { if (live()) setMini((m) => ({ ...m, rows: new Map(rows).set(t.name, part), loading: { table: t.name, of } })); }, live));
        if (!live()) return;
      }
      setMini({ rows, loading: null, problem: "", shared: source.shared });
    } catch (e) {
      // Looking again by itself says nothing when it fails: what was read stays on screen, and the next act says what is wrong.
      if (live() && !quiet) setMini((m) => ({ ...m, loading: null, problem: said(e) }));
    } finally {
      if (underway.current === mine) underway.current = 0;
    }
  }, [source]);
  useEffect(() => { if (here === "mini") void readMini(); return () => { reading.current++; }; }, [here, readMini]);
  // Back from the app or another window: what was changed there shows.
  const busyRef = useRef(false), loadingRef = useRef(false);
  loadingRef.current = mini.loading !== null || mini.problem !== "";
  const few = [...mini.rows.values()].reduce((n, l) => n + l.length, 0) <= 400;
  useEffect(() => {
    if (here !== "mini") return;
    // One look after the other: a long list that takes longer than the time between two would never be read to its end.
    const look = () => { if (document.visibilityState !== "hidden" && !busyRef.current && !loadingRef.current && !underway.current) void readMini(true); };
    window.addEventListener("focus", look);
    // The app may be open beside Builder, or still saving what was typed in it a moment ago. A long list is read less often.
    const again = setInterval(look, few ? 20_000 : 60_000);
    return () => { window.removeEventListener("focus", look); clearInterval(again); };
  }, [here, readMini, few]);
  // Once more soon after it was read: the app may have been saving while Data opened.
  const opened = here === "mini" && mini.loading === null && mini.problem === "";
  useEffect(() => {
    if (!opened) return;
    const soon = setTimeout(() => { if (document.visibilityState !== "hidden" && !busyRef.current && !loadingRef.current && !underway.current) void readMini(true); }, 2500);
    return () => clearTimeout(soon);
  }, [opened, readMini]);
  const rows: Rows = here === "mini" ? mini.rows : own.rows;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const bulk = useMemo(() => bulkOf(tables, (n) => rowsRef.current.get(n) ?? []), [tables, here]);
  // The names of linked records may have changed with them.
  useMemo(() => { bulk.changed(); }, [bulk, rows]);
  const locked = here === "mini" && (mini.shared !== "" || mini.loading !== null);

  // ---- what is on screen

  const [at, setAt] = useState(() => places.get(seat)?.at ?? "");
  useEffect(() => { places.set(seat, { place, at }); }, [seat, place, at]);
  const loose = here === "try" && (values.length > 0 || tables.length === 0);
  const t = at === VALUES && loose ? undefined : (tables.find((x) => x.name === at) ?? tables[0]);
  const [find, setFind] = useState("");
  const [sort, setSort] = useState<{ field: string; down: boolean } | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState<{ id: string } | { add: true } | null>(null);
  const [whole, setWhole] = useState<AppRecord | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; what: "more" | "acts" } | null>(null);
  const [asking, setAsking] = useState<{ ids: string[] } | null>(null);
  const [changing, setChanging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [copy, setCopy] = useState<{ missing: Move[]; changed: Move[]; from: string; also: boolean } | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [busy, setBusy] = useState("");
  const [over, setOver] = useState<{ t: TableSpec; plan?: CopyPlan; wrong?: string } | null>(null);
  const copyInput = useRef<HTMLInputElement>(null);
  busyRef.current = busy !== "";
  const go = (table: string) => { setAt(table); setFind(""); setSort(null); setTicked(new Set()); setOpen(null); };
  const swap = (p: Place) => { setPlace(p); setTicked(new Set()); setOpen(null); setNote(null); };

  const mine = (t && rows.get(t.name)) || [];
  const shown = useMemo(() => {
    if (!t) return [];
    const list = bulk.search(t, mine.map((r) => (t.fields.some((f) => f.works) ? tools.work(t, r) : r)), find);
    const f = sort && t.fields.find((x) => x.name === sort.field);
    return f ? bulk.sort(list, f, sort.down) : list;
  }, [t, mine, find, sort, bulk]);
  // A record that went elsewhere is not ticked any more.
  const picked = useMemo(() => { if (ticked.size === 0) return ticked; const ids = new Set(mine.map((r) => r.id)); return new Set([...ticked].filter((id) => ids.has(id))); }, [ticked, mine]);
  const named: Named = useCallback((table) => {
    const o = tables.find((x) => x.name === table);
    return o ? (rows.get(table) ?? []).map((r) => ({ id: r.id, name: nameOf(o, r) })).sort((a, b) => a.name.localeCompare(b.name)) : [];
  }, [tables, rows]);

  const stays = tried.kept === "kept" ? "It stays until you start over." : tried.kept === "big" ? "The newest changes are too much to keep. They go when you close Builder." : "It goes when you close Builder.";

  // ---- acts

  const book = `${seat}|${here}`;
  const [, redraw] = useState(0);
  const acts = memory.get(book) ?? [];
  const setActs = (next: Done[]) => { memory.set(book, next.slice(0, ACTS_MOST)); redraw((n) => n + 1); };

  /** Makes the moves where they belong. What it answers is what was really done. */
  const make = async (moves: readonly Move[], vals: readonly ValueMove[], doing: string): Promise<Applied> => {
    if (here === "try") {
      const { kv: next, done } = applyToKv(tables, tried.get(), moves, vals);
      if (done.moves.length + done.values.length > 0) tried.put(next);
      return done;
    }
    if (!source || moves.length === 0) return nothing();
    setBusy(doing);
    busyRef.current = true;
    reading.current++;
    try {
      const done = await source.apply(moves, (n, of) => { if (of > 8) setBusy(`${doing} ${num(n)} of ${num(of)}`); });
      setMini((m) => {
        const next = new Map(m.rows);
        for (const x of source.tables) {
          const its = done.moves.filter((d) => d.table === x.name);
          if (its.length === 0) continue;
          const byId = new Map((next.get(x.name) ?? []).map((r) => [r.id, r]));
          for (const d of its) { if (d.to) byId.set(d.to.id, d.to); else if (d.from) byId.delete(d.from.id); }
          next.set(x.name, [...byId.values()].sort(tools.order));
        }
        return { ...m, rows: next, loading: null };
      });
      return done;
    } finally {
      setBusy("");
      busyRef.current = false;
      // What Mini has now, whatever became of the act.
      void readMini(true);
    }
  };

  /** Does something that can be taken back. `words` says what was done, for the note and for the list. Answers with what stopped it, or "". */
  const run = async (words: (done: Applied) => string, moves: readonly Move[], doing = "Saving", vals: readonly ValueMove[] = []): Promise<string> => {
    let done: Applied;
    try { done = await make(moves, vals, doing); } catch (e) { const why = said(e); setNote({ words: why, bad: true }); return why; }
    const any = done.moves.length + done.values.length > 0;
    const act: Done | undefined = any ? { id: ++turn, words: words(done), at: Date.now(), moves: done.moves, values: done.values } : undefined;
    if (act) setActs([act, ...withIds(memory.get(book) ?? [], tables, done.ids)]);
    const first = done.left[0];
    const why = done.broke ? `It stopped before the end: ${done.broke}` : first ? `${first.name} ${first.message}` : "";
    setNote(act || why ? { words: act?.words ?? (why || "Nothing changed."), ...(act ? { act } : {}), ...(done.broke ? { bad: true, words: `${act ? `${act.words} ` : ""}${why}` } : {}), ...(done.left.length && (act || done.left.length > 1) ? { left: done.left } : {}), ...(!act && why ? { bad: true } : {}) } : null);
    return any ? "" : why;
  };

  const undo = async (act: Done) => {
    setMenu(null);
    if (act.before) {
      tried.put({ ...act.before, ...tried.get(), ...act.before });
      setActs(acts.filter((a) => a !== act));
      setNote({ words: "Everything is back as it was before you started over." });
      return;
    }
    const { moves, kept } = undoMoves(tables, act.moves, rowsRef.current);
    let done: Applied;
    try { done = await make(moves, act.values.map((v) => ({ key: v.key, from: v.to, to: v.from })), "Taking it back"); } catch (e) { setNote({ words: said(e), bad: true }); return; }
    const rest = withIds(memory.get(book) ?? [], tables, done.ids) as Done[];
    if (done.broke) {
      const did = new Set(done.moves.map((m) => `${m.table}:${(m.from ?? m.to)?.id}`));
      setActs(rest.map((a) => (a.id === act.id ? { ...a, moves: a.moves.filter((m) => !did.has(`${m.table}:${(m.to ?? m.from)?.id}`)) } : a)));
      setNote({ words: `Not all of it could be taken back: ${done.broke}`, bad: true });
      return;
    }
    setActs(rest.filter((a) => a.id !== act.id));
    const stay = kept + done.left.length;
    setNote({ words: `Taken back: ${act.words}${stay > 0 ? ` ${num(stay)} ${are(stay, "record was changed since, or others need it, so it stays", "records were changed since, or others need them, so they stay")}.` : ""}` });
  };

  const keepCell = async (r: AppRecord, f: TableField, v: Typed): Promise<string> => {
    if (!t) return "";
    const from = mine.find((x) => x.id === r.id);
    if (!from) return `This ${t.one} is not there any more.`;
    try {
      const to = makeRecord(tables, t, { [f.name]: givenOf(f, v) }, from, rowsRef.current);
      if (sameRecord(t, from, to)) return "";
      return await run(() => `Changed the ${tools.say(f)} of ${nameOf(t, to)}.`, [{ table: t.name, from, to }]);
    } catch (e) { return said(e); }
  };
  const saveRecord = async (from: AppRecord | null, given: Record<string, unknown>): Promise<string> => {
    if (!t) return "";
    try {
      const to = makeRecord(tables, t, given, from, rowsRef.current);
      return await run(() => (from ? `Changed ${nameOf(t, to)}.` : `Added ${nameOf(t, to)}.`), [{ table: t.name, from, to }]);
    } catch (e) { return said(e); }
  };
  const openRecord = (id: string, table = t?.name) => {
    if (table && table !== t?.name) go(table);
    setOpen({ id });
    setWhole(null);
  };
  // The list shows the start of a long text: the page of a record asks for all of it.
  const openId = open && "id" in open ? open.id : undefined;
  const openRow = openId ? mine.find((r) => r.id === openId) : undefined;
  const cut = Boolean(here === "mini" && t && openRow && isCut(t, openRow));
  useEffect(() => {
    if (!cut || !source || !t || !openId) return;
    let live = true;
    source.one(t, openId).then((r) => { if (live) { if (r) setWhole(r); else setOpen(null); } }, (e) => { if (live) { setNote({ words: said(e), bad: true }); setOpen(null); } });
    return () => { live = false; };
  }, [cut, openId, source, openRow]);
  const openNow = openRow && (cut ? (whole?.id === openId ? whole : undefined) : openRow);
  const openAt = openId ? shown.findIndex((r) => r.id === openId) : -1;

  // ---- files

  /** The records with their long texts whole. */
  const wholeRows = async (list: AppRecord[], x: TableSpec): Promise<AppRecord[]> => {
    if (here !== "mini" || !source || !list.some((r) => isCut(x, r))) return list;
    setBusy("Getting the whole text");
    try {
      const out: AppRecord[] = [];
      for (const r of list) out.push(isCut(x, r) ? ((await source.one(x, r.id)) ?? r) : r);
      return out;
    } finally { setBusy(""); }
  };
  const sheets = sheetWriter(tools, tables, (n) => rowsRef.current.get(n) ?? []);
  const exportCsv = async (list: AppRecord[]) => {
    if (!t) return;
    try {
      const all = await wholeRows(list, t);
      const text = sheets.csv({ t, fields: t.fields, records: all });
      const file = `${fileName(`${name} ${t.many}`)} ${today()}.csv`;
      saveFile(file, "text/csv;charset=utf-8", text);
      setNote({ words: `Exported ${count(all.length, t)} to ${file}. Look in your downloads.${t.fields.some((f) => f.type === "long" && all.some((r) => tools.plain(r[f.name], true) !== String(r[f.name] ?? ""))) ? " Notes are plain words in it, without the marks of headings and links." : ""}` });
    } catch (e) { setNote({ words: said(e), bad: true }); }
  };
  const exportAll = async () => {
    try {
      const all = new Map<string, AppRecord[]>();
      let files = 0;
      for (const x of tables) {
        const list = await wholeRows(rowsRef.current.get(x.name) ?? [], x);
        all.set(x.name, list);
        for (const f of x.fields) if (f.type === "file") files += list.flatMap((r) => r[f.name] ?? []).length;
      }
      const n = [...all.values()].reduce((s, l) => s + l.length, 0);
      const file = `${fileName(name)} copy ${today()}.json`;
      saveFile(file, "application/json", writer.copy(name, tables, (x) => all.get(x) ?? [], {}));
      setNote({ words: `Saved ${file} with ${num(n)} ${are(n, "record", "records")}. Look in your downloads.${files > 0 ? ` ${num(files)} kept ${are(files, "file is", "files are")} not in it: the app's own Records window saves those too.` : ""}` });
    } catch (e) { setNote({ words: said(e), bad: true }); }
  };
  const readCopy = async (file: File) => {
    try {
      if (file.size > 150_000_000) throw new Error("This file is too large to be a copy of an app's records.");
      const got = writer.read(await file.text(), tables, RECORD_LIMITS.rows);
      const missing: Move[] = [], changed: Move[] = [];
      let held = 0;
      for (const { table: x, records } of got.tables) {
        const now = new Map((rowsRef.current.get(x.name) ?? []).map((r) => [r.id, r]));
        for (const to of records) {
          held++;
          const from = now.get(to.id);
          if (!from) missing.push({ table: x.name, from: null, to });
          else if (!sameRecord(x, from, to)) changed.push({ table: x.name, from, to: { ...from, ...to } });
        }
      }
      if (held === 0) throw new Error(got.strange > 0 ? "This copy belongs to another app." : "There are no records in this copy.");
      if (missing.length + changed.length === 0) { setNote({ words: `All ${num(held)} records of this copy are here already.` }); return; }
      setCopy({ missing, changed, from: file.name, also: false });
    } catch (e) { setNote({ words: said(e), bad: true }); }
  };
  // ---- from the trial into Mini

  const lookOver = async (ids: ReadonlySet<string>) => {
    const to = t && miniTables.find((x) => x.name === t.name);
    if (!t || !source) return;
    if (!to) { setNote({ words: `The app in your Mini has no list of ${t.many} yet. Update it there first.`, bad: true }); return; }
    setOver({ t: to });
    try {
      const there = new Map<string, AppRecord[]>();
      for (const x of source.tables) there.set(x.name, await source.load(x));
      if (source.shared) throw new Error(`The ${to.many} in your Mini are shared with your workspace. Add them in the app.`);
      const plan = planCopy(miniTables, to, ids, rowsRef.current, there);
      setOver((o) => (o ? { t: to, plan } : null));
    } catch (e) { setOver((o) => (o ? { t: to, wrong: said(e) } : null)); }
  };
  const copyOver = async (to: TableSpec, plan: CopyPlan) => {
    if (!source) return;
    setOver(null);
    setBusy("Copying to your Mini");
    let done: Applied;
    try { done = await source.apply(plan.moves, (n, of) => { if (of > 8) setBusy(`Copying to your Mini, ${num(n)} of ${num(of)}`); }); }
    catch (e) { setNote({ words: said(e), bad: true }); return; } finally { setBusy(""); }
    const n = done.moves.filter((m) => m.table === to.name).length;
    const why = done.broke ? ` It stopped before the end: ${done.broke}` : "";
    if (done.moves.length === 0) { setNote({ words: why.trim() || `Nothing was copied. ${done.left[0] ? `${done.left[0].name} ${done.left[0].message}` : ""}`, bad: true, ...(done.left.length ? { left: done.left } : {}) }); return; }
    const act: Done = { id: ++turn, words: `Copied ${count(n, to)} to your Mini.`, at: Date.now(), moves: done.moves, values: [] };
    const at = `${seat}|mini`;
    memory.set(at, [act, ...withIds(memory.get(at) ?? [], miniTables, done.ids)].slice(0, ACTS_MOST));
    setFind(""); setSort(null);
    swap("mini");
    setAt(to.name);
    setNote({ words: `${act.words}${why}`, act, ...(done.left.length ? { left: done.left } : {}), ...(why ? { bad: true } : {}) });
  };
  const startOver = () => {
    setMenu(null);
    const before = tried.get();
    tried.restart();
    const act: Done = { id: ++turn, words: "Started over with the app's own data.", at: Date.now(), moves: [], values: [], before };
    memory.set(book, [act]);
    setTicked(new Set());
    setOpen(null);
    setNote({ words: act.words, act });
  };

  // The chat box over the stage steps back, as it does for a press in the app: the last line of the table is under it.
  const inData = () => { window.dispatchEvent(new Event("bd:in-data")); };
  useEffect(inData, []);

  const total = tables.reduce((n, x) => n + (rows.get(x.name)?.length ?? 0), 0);
  const removal = asking && t ? bulk.remove(t, asking.ids) : null;
  const goes = removal ? removal.moves.filter((m) => !m.to) : [];
  const loading = here === "mini" && mini.loading !== null && (rows.get(t?.name ?? "")?.length ?? 0) === 0;
  const choices = [{ value: "try" as const, label: "Trying it here" }, { value: "mini" as const, label: "In your Mini" }];
  const menuAt = (what: "more" | "acts") => (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu(menu ? null : { x: Math.max(8, r.right - (what === "acts" ? 320 : 250)), y: what === "acts" ? r.top - 6 : r.bottom + 4, what });
  };
  const pick = (f: () => void) => () => { setMenu(null); f(); };

  // Taking something back needs the records it is about.
  const still = !!busy || (here === "mini" && mini.loading !== null);
  return (
    <section class="bd-dv" aria-label="Saved data" data-place={here} onPointerDown={inData}
      onKeyDown={(e) => {
        const typing = (e.target as HTMLElement).closest("input:not([type=checkbox]), textarea, select");
        if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && !typing) { e.preventDefault(); e.stopPropagation(); if (acts[0] && !still) void undo(acts[0]); }
      }}>
      <header class="bd-dv-from">
        {inMini
          ? <Segmented<Place> label="Whose data" value={here} items={choices} onChange={swap} />
          : <span class="bd-dv-from-name"><Icon name="eye" size={13} />Data from trying it here</span>}
        <p class="muted small" role="status">{here === "mini"
          ? <><span class="bd-dv-live" aria-hidden="true" />Your own data in {name}. A change here is a change in the app.</>
          : inMini ? `What was put in while trying it here. ${stays} The app in your Mini does not have it.` : `Only for trying the app. ${stays} In your Mini it starts with its own.`}</p>
      </header>
      {here === "mini" && mini.shared && <p class="bd-dv-shared"><Icon name="users" size={14} /><span>These records are shared with your workspace. You can look at them here and change them in the app. {mini.shared.replace(/^These .*? are shared with the workspace\. /, "")}</span>{saved?.onOpen && <Button size="sm" onClick={saved.onOpen}>Open {name}</Button>}</p>}
      {samples > 0 && <p class="bd-dv-shared"><Icon name="info" size={14} /><span>The app also shows {num(samples)} sample {samples === 1 ? "record" : "records"}. They are made up and kept apart, so they are not in these lists.</span></p>}
      <div class="bd-dv-body" data-record={open ? "" : undefined}>
        {tables.length + (loose ? 1 : 0) > 1 && (
          <nav class="bd-dv-lists" aria-label="Lists">
            {tables.map((x) => (
              <button key={x.name} type="button" class="bd-dv-list" aria-current={t === x ? "true" : undefined} onClick={() => go(x.name)}>
                <Icon name="list" size={14} /><span class="ell">{titled(x.many)}</span><span class="num muted">{num(rows.get(x.name)?.length ?? 0)}</span>
              </button>
            ))}
            {loose && tables.length > 0 && (
              <button type="button" class="bd-dv-list" aria-current={!t ? "true" : undefined} onClick={() => go(VALUES)}>
                <Icon name="sliders" size={14} /><span class="ell">Everything else</span><span class="num muted">{num(values.length)}</span>
              </button>
            )}
            {here === "mini" && keepsData(miniPage, 0) && <p class="muted small">What {name} keeps outside these lists shows only in the app.</p>}
          </nav>
        )}
        <div class="bd-dv-main">
          <div class="bd-dv-bar">
            <h2 class="ell">{t ? titled(t.many) : tables.length ? "Everything else" : "What it keeps"}</h2>
            {tables.length + (loose ? 1 : 0) > 1 && (
              <span class="bd-dv-pickone"><Select ariaLabel="List" value={t ? t.name : VALUES} onChange={go}
                options={[...tables.map((x) => ({ value: x.name, label: `${titled(x.many)} (${num(rows.get(x.name)?.length ?? 0)})` })), ...(loose ? [{ value: VALUES, label: `Everything else (${num(values.length)})` }] : [])]} /></span>
            )}
            <span class="grow" />
            {(t ? mine.length > 0 : values.length > 1) && <SearchField label={t ? `Search ${t.many}` : "Search"} value={find} onInput={setFind} width="220px" />}
            {t && !locked && mine.length > 0 && <Button size="sm" icon="upload" disabled={!!busy} onClick={() => setImporting(true)}>Import</Button>}
            {t && !locked && mine.length > 0 && <Button size="sm" kind="primary" icon="plus" disabled={!!busy} onClick={() => { setWhole(null); setOpen({ add: true }); }}>Add {t.one}</Button>}
            {(tables.length > 0 || values.length > 0) && <IconButton icon="more" label="More for this data" haspopup="menu" expanded={menu?.what === "more"} onClick={menuAt("more")} />}
          </div>
          {t && picked.size > 0 && (
            <div class="bd-dv-picked" role="toolbar" aria-label={`${count(picked.size, t)} ticked`}>
              <b class="num">{num(picked.size)} ticked</b>
              <Button size="sm" icon="edit" disabled={!!busy} onClick={() => setChanging(true)}>Change</Button>
              <Button size="sm" icon="download" disabled={!!busy} onClick={() => { void exportCsv(shown.filter((r) => picked.has(r.id)).concat(mine.filter((r) => picked.has(r.id) && !shown.some((s) => s.id === r.id)))); }}>Export</Button>
              {here === "try" && source && <Button size="sm" icon="popout" disabled={!!busy} onClick={() => { void lookOver(picked); }}>Copy to your Mini</Button>}
              <Button size="sm" kind="danger" icon="trash" disabled={!!busy} onClick={() => setAsking({ ids: [...picked] })}>Delete</Button>
              <span class="grow" />
              <IconButton icon="x" size={14} label="Untick all" onClick={() => setTicked(new Set())} />
            </div>
          )}
          {!t ? (
            <DataValues values={values} find={find}
              onChange={(v, to, what) => { const was = kv[v.key]; void run(() => `Changed ${what}.`, [], "Saving", [{ key: v.key, from: was, to: savedAs(v, to, was) }]); }}
              onDelete={(v) => { void run(() => `Deleted ${v.name.toLowerCase()}.`, [], "Deleting", [{ key: v.key, from: kv[v.key], to: undefined }]); }} />
          ) : here === "mini" && mini.problem ? (
            <EmptyPanel fill kind="error" title="The data could not be read" body={mini.problem} action={{ label: "Try again", onClick: () => { void readMini(); } }} {...(saved?.onOpen ? { secondary: { label: `Open ${name}`, onClick: saved.onOpen } } : {})} />
          ) : loading ? (
            <div class="bd-dv-wait" role="status" aria-label={`Reading ${t.many}`}>{Array.from({ length: 8 }, (_, i) => <div key={i}><Skeleton width={16} height={16} /><Skeleton width={`${28 - (i % 3) * 5}%`} /><Skeleton width="14%" /><Skeleton width={`${20 - (i % 4) * 3}%`} /></div>)}</div>
          ) : mine.length === 0 ? (
            <EmptyPanel fill icon="list" title={`No ${t.many} yet`}
              body={here === "try" ? `Add the first one, bring them in from a spreadsheet, or use the app and see them here. Examples the app shows by itself are not saved, so they are not here.` : `Add the first one here, or bring them in from a spreadsheet.`}
              {...(locked ? {} : { action: { label: `Add ${t.one}`, onClick: () => setOpen({ add: true }) }, secondary: { label: "Import a spreadsheet", onClick: () => setImporting(true) } })}
              actions={here === "try" && sample && total === 0 ? <Button kind="ghost" onClick={sample.run}>{sample.name}</Button> : undefined} />
          ) : shown.length === 0 ? (
            <EmptyPanel fill announce icon="search" title={`No ${t.many} match “${find.trim()}”`} action={{ label: "Clear search", onClick: () => setFind("") }} />
          ) : (
            <DataGrid key={`${here}|${t.name}`} t={t} rows={shown} bulk={bulk} named={named} ticked={picked} onTicked={setTicked} locked={locked || !!busy} sort={sort}
              onSort={(field) => setSort((s) => (s?.field !== field ? { field, down: false } : s.down ? null : { field, down: true }))}
              {...(openId ? { open: openId } : {})} onOpen={openRecord} onKeep={keepCell} onDelete={() => setAsking({ ids: [...picked] })} />
          )}
          <footer class="bd-dv-foot">
            <span class="muted small num" role="status">{busy || (t ? (here === "mini" && mini.loading ? `Reading ${tables.find((x) => x.name === mini.loading?.table)?.many ?? "it"}${mini.loading.of ? `, ${num(mini.loading.of)} in all` : ""}` : shown.length < mine.length ? `${num(shown.length)} of ${count(mine.length, t)}` : count(mine.length, t)) : `${num(values.length)} ${are(values.length, "thing", "things")} kept`)}{here === "try" && own.odd > 0 ? `. ${num(own.odd)} could not be read, and ${are(own.odd, "stays as it is", "stay as they are")}.` : ""}</span>
            <span class="grow" />
            {note && (
              <span class="bd-dv-note" key={note.words} data-bad={note.bad ? "" : undefined}>
                {note.bad && <Icon name="warn" size={13} />}
                <span role={note.bad ? "alert" : "status"} title={note.words}>{note.words}</span>
                {note.left && note.left.length > 0 && <LeftOut left={note.left} />}
                {note.act && acts.some((a) => a.id === note.act?.id) && <Button size="sm" disabled={still} onClick={() => { const a = acts.find((x) => x.id === note.act?.id); if (a) void undo(a); }}>Undo</Button>}
                <IconButton icon="x" size={12} label="Dismiss message" onClick={() => setNote(null)} />
              </span>
            )}
            {acts.length > 0 && <Button size="sm" kind="ghost" icon="history" haspopup="dialog" expanded={menu?.what === "acts"} title="What you changed here, to take back" onClick={menuAt("acts")}>Changes</Button>}
          </footer>
        </div>
        {t && open && ("add" in open || openRow) && (
          "add" in open || openNow
            ? <DataRecord key={"add" in open ? "new" : open.id} t={t} tables={tables} rows={rows} bulk={bulk} named={named} record={"add" in open ? null : (openNow as AppRecord)}
                onSave={saveRecord} onDelete={(id) => setAsking({ ids: [id] })} onOpen={(table, id) => openRecord(id, table)} onClose={() => setOpen(null)} locked={locked || !!busy}
                step={{ ...(openAt > 0 ? { back: () => openRecord(shown[openAt - 1]?.id ?? "") } : {}), ...(openAt >= 0 && openAt < shown.length - 1 ? { on: () => openRecord(shown[openAt + 1]?.id ?? "") } : {}) }} />
            : <aside class="bd-dv-record" aria-label="Opening it"><div class="bd-dv-form" role="status"><Skeleton width="60%" height={16} /><Skeleton /><Skeleton /><Skeleton width="80%" /></div></aside>
        )}
      </div>

      {menu?.what === "more" && (
        <Popover x={menu.x} y={menu.y} width={250} label="More for this data" onClose={() => setMenu(null)}>
          {t && mine.length > 0 && <MenuItem icon="download" onClick={pick(() => { void exportCsv(mine); })}>Export {t.many} as a spreadsheet</MenuItem>}
          {t && find.trim() && shown.length > 0 && shown.length < mine.length && <MenuItem icon="filter" onClick={pick(() => { void exportCsv(shown); })}>Export the {num(shown.length)} shown</MenuItem>}
          {here === "try" && source && t && mine.length > 0 && <MenuItem icon="popout" onClick={pick(() => { void lookOver(new Set(mine.map((r) => r.id))); })}>Copy {t.many} to your Mini</MenuItem>}
          {total > 0 && <MenuItem icon="copy" onClick={pick(() => { void exportAll(); })}>Save a full copy</MenuItem>}
          {tables.length > 0 && !locked && <MenuItem icon="upload" onClick={pick(() => copyInput.current?.click())}>Bring back from a copy</MenuItem>}
          {here === "mini" && <><MenuSep /><MenuItem icon="refresh" onClick={pick(() => { void readMini(true); })}>Read it again</MenuItem>{saved?.onOpen && <MenuItem icon="popout" onClick={pick(saved.onOpen)}>Open {name}</MenuItem>}</>}
          {here === "try" && <><MenuSep /><MenuItem icon="play" onClick={pick(onTry)}>See it in the app</MenuItem><MenuItem icon="undo" onClick={startOver}>Start over</MenuItem></>}
        </Popover>
      )}
      {menu?.what === "acts" && (
        <Popover x={menu.x} y={menu.y} up role="dialog" width={320} label="Changes" onClose={() => setMenu(null)}>
          <div class="bd-dv-acts">
            <h3>Changes</h3>
            <p class="muted small">Take back any of them. What changed since stays.</p>
            <ul>{acts.map((a) => <li key={a.id}><span><span>{a.words}</span><span class="muted small num">{new Date(a.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</span></span><Button size="sm" disabled={still} label={`Undo: ${a.words}`} onClick={() => { void undo(a); }}>Undo</Button></li>)}</ul>
          </div>
        </Popover>
      )}
      <input ref={copyInput} type="file" accept=".json,application/json" hidden aria-label="Copy of the records" onChange={(e) => { const el = e.target as HTMLInputElement, file = el.files?.[0]; el.value = ""; if (file) void readCopy(file); }} />
      {importing && t && (
        <DataImport tables={tables} t={t} rows={rows} where={here === "mini" ? `your data in ${name}` : "the data from trying it here"} onClose={() => setImporting(false)}
          onBring={async (job, plan) => {
            const x = job.t;
            const why = await run((done) => {
              const n = done.moves.filter((m) => m.table === x.name && !m.from).length, u = done.moves.filter((m) => m.table === x.name && m.from).length;
              return `Imported ${[...(n || !u ? [`${count(n, x)}`] : []), ...(u ? [`${n ? "" : ""}${num(u)} ${are(u, "update", "updates")}`] : [])].join(" and ")}.`;
            }, plan.moves, "Importing");
            if (why) throw new Error(why);
            if (x.name !== t.name) go(x.name);
          }} />
      )}
      {asking && t && removal && (
        <Dialog alert width={440} onClose={() => setAsking(null)}
          title={goes.length === 0 ? "Nothing can be deleted" : goes.length === 1 ? `Delete ${nameOf(t, goes[0]?.from as AppRecord)}?` : `Delete ${count(goes.length, t)}?`}
          footer={goes.length === 0 ? <Button onClick={() => setAsking(null)}>Close</Button> : <><Button onClick={() => setAsking(null)}>Cancel</Button><Button kind="danger" onClick={() => {
            const moves = removal.moves;
            setAsking(null);
            void run((done) => { const gone = done.moves.filter((m) => !m.to); return gone.length === 1 ? `Deleted ${nameOf(t, gone[0]?.from as AppRecord)}.` : `Deleted ${count(gone.length, t)}.`; }, moves, "Deleting").then(() => { setTicked(new Set()); setOpen(null); });
          }}>Delete {goes.length === 1 ? t.one : count(goes.length, t)}</Button></>}>
          <div class="bd-dv-gone">
            {goes.length > 1 && <p>{goes.slice(0, 4).map((m) => nameOf(t, m.from as AppRecord)).join(", ")}{goes.length > 4 ? ` and ${num(goes.length - 4)} more` : ""}.</p>}
            {removal.links > 0 && <p>{num(removal.links)} {are(removal.links, "link", "links")} from other records to {are(goes.length, "it", "them")} will be emptied. Those records stay.</p>}
            {removal.left.length > 0 && <p><b>{count(removal.left.length, t)} {are(removal.left.length, "stays", "stay")}</b>, because {[...new Set(removal.left.map((l) => l.message))].join(" and ")} need {are(removal.left.length, "it", "them")}. Delete those first.</p>}
            {goes.length > 0 && <p class="muted">{here === "mini" ? `This is your own data in ${name}. Undo adds ${are(goes.length, "it", "them")} again as new, at the end of the list.${t.hidden ? " What was kept in fields the app no longer shows does not come back." : ""}` : "You can undo this."}</p>}
          </div>
        </Dialog>
      )}
      {changing && t && <ChangeMany t={t} n={picked.size} named={named} onClose={() => setChanging(false)}
        plan={(f, v) => bulk.change(t, picked, f, givenOf(f, v))}
        onKeep={async (f, v, moves) => { const words = f.type === "yesno" ? (v ? "yes" : "no") : f.type === "link" ? bulk.show(f, v) : String(v); const why = await run((done) => `${words ? `Set the ${tools.say(f)} to ${words}` : `Emptied the ${tools.say(f)}`} in ${count(done.moves.length, t)}.`, moves, "Changing"); if (why) throw new Error(why); }} />}
      {over && (
        <Dialog width={460} title={over.plan ? (over.plan.added.length > 0 ? `Copy ${count(over.plan.added.length, over.t)} to your Mini?` : "Nothing to copy") : "Copy to your Mini"} sub={`Into your own data in ${name}`} onClose={() => setOver(null)}
          footer={<><Button onClick={() => setOver(null)}>{over.plan && over.plan.added.length === 0 ? "Close" : "Cancel"}</Button>{over.plan && over.plan.added.length > 0 && <Button kind="primary" onClick={() => { if (over.plan) void copyOver(over.t, over.plan); }}>Copy {count(over.plan.added.length, over.t)}</Button>}</>}>
          <div class="bd-dv-gone">
            {over.wrong ? <p class="bd-dv-bad" role="alert"><Icon name="warn" size={14} /><span>{over.wrong}</span></p> : !over.plan ? <p class="muted" role="status">Looking at what is there. One moment.</p> : (
              <>
                <ul class="bd-dv-tiles" aria-label="What will happen">
                  <li data-tone="ok"><b class="num">{num(over.plan.added.length)}</b><span>to add</span></li>
                  {over.plan.here.length > 0 && <li><b class="num">{num(over.plan.here.length)}</b><span>there already, skipped</span></li>}
                </ul>
                {over.plan.here.length > 0 && <p class="muted">There already by name: {over.plan.here.slice(0, 4).join(", ")}{over.plan.here.length > 4 ? ` and ${num(over.plan.here.length - 4)} more` : ""}.</p>}
                {over.plan.more.map((m) => <p key={m.table.name}>{count(m.names.length, m.table)} {are(m.names.length, "comes", "come")} too, because these link to {are(m.names.length, "it", "them")}: {m.names.slice(0, 4).join(", ")}{m.names.length > 4 ? ` and ${num(m.names.length - 4)} more` : ""}.</p>)}
                {over.plan.emptied > 0 && <p>{num(over.plan.emptied)} {are(over.plan.emptied, "link or file is", "links or files are")} left empty, because {are(over.plan.emptied, "it", "they")} cannot be copied.</p>}
                <p class="muted">Nothing in your Mini is replaced, and what is here stays. You can undo it.</p>
              </>
            )}
          </div>
        </Dialog>
      )}
      {copy && (
        <Dialog width={460} title="Bring back from a copy" sub={copy.from} onClose={() => setCopy(null)}
          footer={<><Button onClick={() => setCopy(null)}>Cancel</Button><Button kind="primary" disabled={copy.missing.length === 0 && !copy.also} onClick={() => {
            const moves = [...copy.missing, ...(copy.also ? copy.changed : [])];
            setCopy(null);
            void run((done) => `Brought back ${num(done.moves.length)} ${are(done.moves.length, "record", "records")} from a copy.`, moves, "Bringing back");
          }}>Bring back {num(copy.missing.length + (copy.also ? copy.changed.length : 0))}</Button></>}>
          <div class="bd-dv-gone">
            <p>{copy.missing.length > 0 ? `${num(copy.missing.length)} ${are(copy.missing.length, "record of the copy is not here any more. It is", "records of the copy are not here any more. They are")} added again.` : "Every record of the copy is still here."} Nothing is deleted.</p>
            {copy.changed.length > 0 && <Checkbox checked={copy.also} onChange={(also) => setCopy({ ...copy, also })} label={`Also put back ${num(copy.changed.length)} changed since`} sub="They get the values they have in the copy." />}
          </div>
        </Dialog>
      )}
    </section>
  );
}

/** What was left out of an act, and why, on a press. */
function LeftOut({ left }: { left: Applied["left"] }): ComponentChildren {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <Button size="sm" kind="ghost" haspopup="dialog" expanded={!!at} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : { x: Math.max(8, r.right - 340), y: r.top - 6 }); }}>{num(left.length)} left as {left.length === 1 ? "it was" : "they were"}</Button>
      {at && <Popover x={at.x} y={at.y} up role="dialog" width={340} label="Left as they were" onClose={() => setAt(null)}>
        <div class="bd-dv-acts"><h3>Left as {left.length === 1 ? "it was" : "they were"}</h3><ul>{left.slice(0, 100).map((l, i) => <li key={i}><span><b>{l.name}</b> <span class="muted">{l.message}</span></span></li>)}</ul></div>
      </Popover>}
    </>
  );
}

function ChangeMany({ t, n, named, plan, onKeep, onClose }: {
  t: TableSpec; n: number; named: Named; plan: (f: TableField, v: Typed) => { moves: Move[]; left: { id: string; message: string }[]; already: number };
  onKeep: (f: TableField, v: Typed, moves: Move[]) => Promise<void>; onClose: () => void;
}) {
  const fields = t.fields.filter((f) => !f.works && f.type !== "file" && f.type !== "record" && !f.unique);
  const [field, setField] = useState((fields.find((f) => f.type === "choice") ?? fields.find((f) => f.name !== t.title) ?? fields[0])?.name ?? "");
  const f = fields.find((x) => x.name === field);
  const [value, setValue] = useState<Typed>(() => (f ? typedOf(f, tools.empty(f)) : ""));
  const [wrong, setWrong] = useState("");
  const [busy, setBusy] = useState(false);
  if (!f) return null;
  let will: ReturnType<typeof plan> | null = null, why = "";
  try { will = plan(f, value); } catch (e) { why = said(e); }
  const keep = async () => {
    if (!will) { setWrong(why); return; }
    setBusy(true);
    try { await onKeep(f, value, will.moves); onClose(); } catch (e) { setWrong(said(e)); setBusy(false); }
  };
  return (
    <Dialog width={420} title={`Change ${count(n, t)}`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={busy || will?.moves.length === 0} onClick={() => { void keep(); }}>{will ? `Change ${num(will.moves.length)}` : "Change them"}</Button></>}>
      <div class="bd-dv-many-form">
        <Select label="Field" value={field} options={fields.map((x) => ({ value: x.name, label: label(x) }))} onChange={(v) => { const next = fields.find((x) => x.name === v); setField(v); setValue(next ? typedOf(next, tools.empty(next)) : ""); setWrong(""); }} />
        <FieldBox key={f.name} f={f} value={value} named={named} onChange={(v) => { setValue(v); setWrong(""); }} {...(wrong ? { error: wrong } : {})} />
        <p class="muted small" role="status">{will ? [will.already ? `${num(will.already)} ${are(will.already, "has", "have")} this already.` : "", will.left.length ? `${num(will.left.length)} ${are(will.left.length, "stays as it is", "stay as they are")}: ${will.left[0]?.message}` : "", tools.blank(value) && f.type !== "yesno" ? `The ${tools.say(f)} will be emptied.` : ""].filter(Boolean).join(" ") : ""}</p>
      </div>
    </Dialog>
  );
}
