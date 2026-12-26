// Collections (Labs, `labsCollections`): App hands this the folder on screen; it answers with the rows of the menus, the pockets that show
// while a file is dragged, and the pages. Off, nothing is read and none of it exists. A collection holds places, never files, so nothing
// here moves or deletes one.
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { homeDates, homeWeek } from "@mini/types/region";
import { api } from "../api";
import type { Clock } from "../finder/dates";
import type { FileFact } from "../finder/model";
import { FLAGS_KEY, MARK_PREFIX, NAMES_KEY, readNames, type Mark, type Names } from "../flags/model";
import { loadMarks } from "../flags/store";
import { useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import type { Look as QuickLook } from "../look/useLook";
import type { Jobs } from "../pick/useJobs";
import type { AddToProps } from "./AddTo";
import { coverOf, type Shown } from "./Cover";
import { Dock } from "./Dock";
import type { EditProps } from "./EditSheet";
import { gather, type Known, type List } from "./gather";
import type { HomeHost } from "./Home";
import { foundIn } from "./look";
import { add, COLLECTIONS_KEY, COLOURS, countWords, edit, freeName, holds, inTrash, make, MAX_COLLECTIONS, MAX_ITEMS, newId, plural, PREFIX, short, sortCollections, takeOut, type Adding, type Collection, type Look, type Row, type Undo } from "./model";
import type { PageHeld, PageHost } from "./Page";
import { matching, type Rules } from "./rules";
import { change, load, type Outcome } from "./store";
import "./collections.css";

const Home = lazyPanel<{ host: HomeHost }>(() => import("./Home").then((m) => m.Home));
const Page = lazyPanel<{ host: PageHost }>(() => import("./Page").then((m) => m.Page));
const EditSheet = lazyPanel<EditProps>(() => import("./EditSheet").then((m) => m.EditSheet));
const AddTo = lazyPanel<AddToProps>(() => import("./AddTo").then((m) => m.AddTo));
/** On the line that says what was done. Its own words, so it is never taken for the Undo of a move. */
const UNDO = "Undo change";
const MARK = "application/x-mini-files-collect";
/** How old a look through the workspace may be before the next one, and how often it is taken again while a page stays open. */
const FRESH_MS = 1500, STALE_MS = 6000, AGAIN_MS = 60_000;

export interface CollectNeeds {
  folder: string;
  workspace: string | undefined;
  narrow: boolean;
  /** Narrow, and the file covers the list. */
  covered: boolean;
  selection: string | null;
  /** The open folder's own list: a new one each time it was read. */
  entries: readonly { path: string; kind: string; size: number }[];
  /** Another panel took the list's place. */
  taken: boolean;
  makeRoom: () => void;
  open: (path: string, kind: string) => void;
  /** Go to the folder it is in, with it chosen in the list. */
  show: (path: string) => void;
  openTrash: () => void;
}
/** What App only has further down. */
export interface Wired { jobs: Jobs; available: () => boolean; /** The rows the list has for a file. */ rows: (row: Row) => MoreRow[][]; picked: () => readonly Adding[]; /** Quick look and details, while they are on in Labs (look/). */ look?: Pick<QuickLook, "at" | "tell"> }
export interface Collections {
  on: boolean;
  /** “Add to a collection…” for a file or folder. */
  rows: (path: string, kind: string) => MoreRow[];
  /** “Collections”, in the folder's menu. */
  folderRows: MoreRow[];
  /** For several picked items; left out while the switch is off. `done` lets go of them. */
  many?: (items: readonly Adding[], done: () => void) => void;
  /** What a row that may be dragged needs; `base` is what it has for moving within Files. */
  drag: (item: Adding, base: JSX.HTMLAttributes<HTMLButtonElement> | undefined) => JSX.HTMLAttributes<HTMLButtonElement> | undefined;
  wire: (more: Wired) => void;
  panel: ComponentChildren;
  layer: ComponentChildren;
  /** Give the list its place back. True when a page was open. */
  leave: () => boolean;
  /** On the page of one: what the keys are on, or what is picked. */
  spots: readonly Row[];
  /** For the start page (start/): the ones there are, and the ways to them. Left out until they are read. */
  home?: { list: readonly Collection[]; faceOf: (c: Collection) => { count: number; shown: Shown[] }; open: (c?: Collection) => void; make: () => void };
}
const NO_ROWS: readonly Row[] = [];
/** What the pages may do. Each says what it did, with Undo where it can be taken back. */
export interface Acts {
  add: (id: string, items: readonly Adding[]) => Promise<boolean>;
  takeOut: (id: string, paths: readonly string[], found: ReadonlySet<string>) => Promise<boolean>;
  /** Any other change. `words` empty says nothing, and offers nothing to undo. */
  change: (id: string, to: (now: Collection) => Collection, words?: string, back?: Undo) => Promise<boolean>;
  remove: (c: Collection) => void;
  newOne: (items?: readonly Adding[], start?: Partial<Look>, done?: () => void) => void;
  edit: (c: Collection) => void;
  addTo: (items: readonly Adding[], done?: () => void) => void;
}

interface Editing { c?: Collection; items: readonly Adding[]; start?: Partial<Look>; done?: () => void }
const localeNow = () => homeDates() || undefined;
const NO_FILES: readonly FileFact[] = [];

export function useCollections(needs: CollectNeeds): Collections {
  const on = useLabSwitch(COLLECTIONS_KEY), flagsOn = useLabSwitch(FLAGS_KEY), { workspace, folder, taken } = needs;
  const [kept, setKept] = useState<{ workspace: string | undefined; all: ReadonlyMap<string, Collection>; failed?: true }>();
  const [shown, setShown] = useState<{ at: string; id?: string }>(), [editing, setEditing] = useState<Editing>(), [adding, setAdding] = useState<{ items: readonly Adding[]; done?: () => void }>(), [held, setHeld] = useState<readonly Adding[]>();
  const [known, setKnown] = useState<Known & { workspace: string | undefined }>(), [looking, setLooking] = useState(false), [marked, setMarked] = useState<{ marks: ReadonlyMap<string, Mark>; names: Names }>({ marks: new Map(), names: {} });
  const [spots, setSpots] = useState(NO_ROWS);
  const now = useRef(needs), wired = useRef<Wired>(), undoable = useRef<{ id: string; back: Undo | "restore"; was?: Collection; workspace: string | undefined }>(), pages = useRef(new Map<string, PageHeld>());
  now.current = needs;
  const own = on && kept?.workspace === workspace ? kept : undefined, all = own?.all, list = useMemo(() => all ? sortCollections(all.values()) : [], [all]);

  // ---- what is kept
  const reads = useRef(0);
  const read = async () => {
    const turn = ++reads.current, at = mini.context?.workspace;
    try { const rows = await load(mini.kv, at); if (turn === reads.current && at === mini.context?.workspace) setKept({ workspace: at, all: rows }); }
    catch { if (turn === reads.current && at === mini.context?.workspace) setKept((k) => k?.workspace === at ? k : { workspace: at, all: new Map(), failed: true }); }
  };
  const [markTurn, setMarkTurn] = useState(0);
  useEffect(() => {
    undoable.current = undefined; setEditing(undefined); setAdding(undefined); setHeld(undefined); setKnown(undefined);
    if (!on) { reads.current++; setKept(undefined); setShown(undefined); return; }
    void read();
    let timer = 0, marks = 0;
    // Another window, the agent, or the worker taking items along with a file that moved.
    const off = mini.on("storage.changed", (e) => {
      const { workspace: of, key } = (e ?? {}) as { workspace?: string; key?: string };
      if (typeof key !== "string" || (of && of !== mini.context?.workspace)) return;
      if (key.startsWith(PREFIX)) { window.clearTimeout(timer); timer = window.setTimeout(() => void read(), 80); }
      else if (key.startsWith(MARK_PREFIX) || key === NAMES_KEY) { window.clearTimeout(marks); marks = window.setTimeout(() => setMarkTurn((n) => n + 1), 80); }
    });
    return () => { off(); window.clearTimeout(timer); window.clearTimeout(marks); reads.current++; };
  }, [on, workspace]);

  const paint = (id: string, out: Outcome) => setKept((k) => {
    if (!k || k.workspace !== mini.context?.workspace) return k;
    const next = new Map(k.all);
    if (out.now) next.set(id, out.now); else next.delete(id);
    return { ...k, all: next };
  });
  /** Changes what is stored now, shows it, and says so. */
  const run = async (id: string, to: (now: Collection | undefined) => Collection | undefined | "leave", words?: string, back?: Undo | "restore"): Promise<Outcome> => {
    const at = mini.context?.workspace, out = await change(mini.kv, at, id, to);
    if (at !== mini.context?.workspace) return out;
    if (out.said === "failed") mini.ui.toastError("Files could not save the collection. Try again.");
    else if (out.said === "unread") mini.ui.toastError("Files cannot read this collection, so it was left as it is. An update of Mini may help.");
    else if (out.said === "gone") { mini.ui.toastError("That collection was deleted meanwhile."); paint(id, {} as Outcome); }
    else {
      paint(id, out);
      if (words) { if (back) { undoable.current = { id, back, was: out.was, workspace: at }; mini.ui.toast(words, UNDO); } else mini.ui.toast(words); }
    }
    return out;
  };
  useEffect(() => on ? mini.on("command", ({ name, args }) => {
    if (name !== "toast.action" || (args as { action?: unknown } | undefined)?.action !== UNDO) return;
    const last = undoable.current;
    undoable.current = undefined;
    if (!last || last.workspace !== mini.context?.workspace) { mini.ui.toast("There is no change to a collection left to undo here."); return; }
    const { back, was } = last;
    void run(last.id, back === "restore" ? (at) => at ?? was ?? "leave" : (at) => at ? back(at) : "leave").then((out) => { if (out.said === "done") mini.ui.toast(back === "restore" ? `“${out.now?.name ?? ""}” is back` : "Undone"); });
  }) : undefined, [on]);

  // ---- the page that is open
  const here = JSON.stringify([workspace, folder]), open = on && !taken && shown?.at === here && !!own, id = open ? shown?.id : undefined, current = id ? all?.get(id) : undefined;
  useEffect(() => { if (shown && (shown.at !== here || taken)) setShown(undefined); }, [here, shown, taken]);
  // Deleted here or in another window: the page of all of them stays.
  useEffect(() => { if (id && all && !current) setShown({ at: here }); }, [id, all, current]);
  const isOpen = useRef(false);
  isOpen.current = open;
  const [leave] = useState(() => () => { if (isOpen.current) setShown(undefined); return isOpen.current; });
  // Something else opened a file while the page of all of them covers it: the file is what is wanted.
  const was = useRef(needs.selection);
  useEffect(() => { if (was.current !== needs.selection) { was.current = needs.selection; if (open && !id && needs.selection) setShown(undefined); } }, [needs.selection]);
  const wasCovered = useRef(needs.covered);
  useLayoutEffect(() => {
    if (open && wasCovered.current && !needs.covered) (document.querySelector<HTMLElement>('.coll-page [aria-current="true"]') ?? document.querySelector<HTMLElement>(".coll-page .coll-open"))?.focus({ preventScroll: true });
    wasCovered.current = needs.covered;
  }, [needs.covered]);

  // ---- what the rules find: one look through the workspace, shared by every page
  const wants = on && ((open && (id ? !!current?.rules : list.length < 4 || list.some((c) => c.rules))) || !!editing || (open && !!pages.current.get(id ?? "")?.choosing)), [asked, setAsked] = useState(0);
  const looked = useRef(0), lookTurn = useRef(0), busy = useRef(false);
  const listNow: List = async (at) => { if (now.current.workspace !== mini.context?.workspace) throw new Error("The workspace changed."); return api.list(at, false); };
  const look = async () => {
    if (busy.current) return;
    const turn = ++lookTurn.current, at = mini.context?.workspace;
    busy.current = true; setLooking(true);
    try {
      const seen = await gather(listNow, () => turn !== lookTurn.current || at !== mini.context?.workspace);
      if (turn === lookTurn.current && at === mini.context?.workspace && seen.ended !== "stopped") { looked.current = Date.now(); setKnown({ ...seen, workspace: at }); }
    } catch { /* What was seen last stays. */ }
    finally { busy.current = false; if (turn === lookTurn.current) setLooking(false); }
  };
  useEffect(() => { if (wants && Date.now() - looked.current > (known ? STALE_MS : 0)) void look(); }, [wants, asked]);
  const firstEntries = useRef(needs.entries);
  useEffect(() => { if (firstEntries.current !== needs.entries) { firstEntries.current = needs.entries; if (wants && Date.now() - looked.current > FRESH_MS) void look(); else if (!wants) looked.current = 0; } }, [needs.entries]);
  useEffect(() => { lookTurn.current++; looked.current = 0; busy.current = false; setLooking(false); }, [workspace, on]);
  useEffect(() => {
    if (!wants) return;
    const again = () => { if (document.visibilityState !== "hidden" && Date.now() - looked.current > STALE_MS) void look(); };
    const timer = window.setInterval(again, AGAIN_MS);
    document.addEventListener("visibilitychange", again); window.addEventListener("focus", again);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", again); window.removeEventListener("focus", again); };
  }, [wants]);
  const wantMarks = on && flagsOn && (!!editing || list.some((c) => c.rules?.mark));
  useEffect(() => {
    if (!wantMarks) { setMarked({ marks: new Map(), names: {} }); return; }
    let live = true;
    void Promise.all([loadMarks(mini.kv, workspace), mini.kv.get(NAMES_KEY, workspace)]).then(([marks, names]) => { if (live) setMarked({ marks, names: readNames(names) }); }).catch(() => {});
    return () => { live = false; };
  }, [wantMarks, workspace, markTurn]);

  const files = known?.workspace === workspace ? known?.files : undefined;
  const clock = useMemo<Clock>(() => ({ now: Date.now(), firstDay: homeWeek().first, locale: localeNow() }), [known, asked, editing]);
  const fits = (rules: Rules | undefined): FileFact[] => rules && files ? matching(files, rules, clock, marked.marks) : [...NO_FILES];
  const found = useMemo(() => new Map(files ? list.flatMap((c) => c.rules ? [[c.id, foundIn(c, matching(files, c.rules, clock, marked.marks))] as const] : []) : []), [files, list, clock, marked]);
  const handOf = (c: Collection): Shown[] => c.items.filter((i) => !i.auto && !inTrash(i.path)).map((i) => ({ path: i.path, kind: i.kind, size: i.size ?? 0 }));
  const newest = (seen: readonly FileFact[]) => [...seen].sort((a, b) => b.mtime - a.mtime);
  /** How many are in it and which look out of its cover: from the last look, or as it was kept from one before. */
  const faceOf = (c: Collection): { count: number; shown: Shown[] } => {
    const hand = c.items.filter((i) => !i.auto).length, seen = found.get(c.id);
    if (!c.rules) return { count: hand, shown: handOf(c) };
    return seen ? { count: hand + seen.length, shown: [...handOf(c), ...coverOf(newest(seen).map((f) => ({ ...f, kind: "file" })))] } : { count: c.last?.count ?? hand, shown: [...handOf(c), ...(c.last?.show ?? []).map((s) => ({ ...s, kind: "file" }))] };
  };
  // Kept beside it, so its cover and its count show at once the next time. Written only when it says something else.
  useEffect(() => {
    if (!files || known?.ended !== "all") return;
    for (const c of list) {
      const seen = found.get(c.id);
      if (!seen) continue;
      const count = c.items.filter((i) => !i.auto).length + seen.length, show = coverOf(newest(seen).map((f) => ({ ...f, kind: "file" }))).map((f) => ({ path: f.path, size: f.size }));
      if (c.last?.count === count && JSON.stringify(c.last.show) === JSON.stringify(show)) continue;
      const rules = JSON.stringify(c.rules);
      void change(mini.kv, workspace, c.id, (at) => at && JSON.stringify(at.rules) === rules ? { ...at, last: { at: Date.now(), count, show } } : "leave").then((out) => { if (out.said === "done" && workspace === mini.context?.workspace) paint(c.id, out); }).catch(() => {});
    }
  }, [found]);

  // ---- what can be done
  const facts = (items: readonly Adding[]): Adding[] => items.map((i) => ({ ...i, ...(i.size === undefined ? { size: now.current.entries.find((e) => e.path === i.path)?.size } : {}) }));
  const what = (paths: readonly string[]) => paths.length === 1 ? `“${short(paths[0] ?? "")}”` : plural(paths.length, "item");
  const acts: Acts = {
    async add(to, items) {
      const at = Date.now(), giving = facts(items);
      let out = undefined as ReturnType<typeof add> | undefined;
      const done = await change(mini.kv, mini.context?.workspace, to, (c) => { if (!c) return "leave"; out = add(c, giving, at); return out.paths.length ? out.next : "leave"; });
      if (done.said !== "done" || !out || !done.now) { mini.ui.toastError(done.said === "gone" ? "That collection was deleted meanwhile." : "Files could not save the collection. Try again."); if (done.said === "gone") void read(); return false; }
      paint(to, done);
      const name = `“${done.now.name}”`, full = out.full ? ` ${plural(out.full, "item", "items")} did not fit: a collection holds up to ${MAX_ITEMS.toLocaleString("en-US")}.` : "";
      if (!out.paths.length) { mini.ui.toast(full ? `Nothing was added.${full}` : items.length === 1 ? `Already in ${name}` : `They are all in ${name} already`); return !full; }
      undoable.current = { id: to, back: out.back, workspace: mini.context?.workspace };
      mini.ui.toast(`Added ${what(out.paths)} to ${name}${full ? `.${full}` : ""}`, UNDO);
      return true;
    },
    async takeOut(from, paths, seen) {
      let back: Undo | undefined;
      const at = Date.now(), done = await change(mini.kv, mini.context?.workspace, from, (c) => { if (!c) return "leave"; const out = takeOut(c, paths, seen, at); back = out.back; return out.next; });
      if (done.said !== "done" || !done.now || !back) { mini.ui.toastError("Files could not save the collection. Try again."); return false; }
      paint(from, done);
      undoable.current = { id: from, back, workspace: mini.context?.workspace };
      mini.ui.toast(`Took ${what(paths)} out of “${done.now.name}”. ${paths.length === 1 ? "The file stays" : "The files stay"} where ${paths.length === 1 ? "it is" : "they are"}.`, UNDO);
      return true;
    },
    change: async (at, to, words, back) => (await run(at, (c) => c ? to(c) : "leave", words, back)).said === "done",
    remove(c) { void run(c.id, () => undefined, `Deleted “${c.name}”. Its files stay where they are.`, "restore"); if (id === c.id) setShown({ at: here }); },
    newOne: (items = [], start, done) => { setAdding(undefined); setEditing({ items: facts(items), start, done }); },
    edit: (c) => setEditing({ c, items: [] }),
    addTo: (items, done) => setAdding({ items: facts(items), done }),
  };
  const save = async (to: Look): Promise<boolean> => {
    const at = Date.now(), asking = editing;
    if (!asking) return false;
    if (asking.c) {
      // With the rules gone, what they found stays in it: that has to be known first.
      if (asking.c.rules && !to.rules && !files) { mini.ui.toast("Files is still looking for what is in it. Try again in a moment."); return false; }
      const kind = asking.c, stays = kind.rules && !to.rules ? foundIn(kind, fits(kind.rules)).slice(0, MAX_ITEMS).map((f) => ({ path: f.path, kind: "file", size: f.size })) : [];
      const out = await run(kind.id, (c) => c ? edit(c, to, stays, at) : "leave", `Saved “${to.name}”`, (c) => ({ ...c, name: kind.name, colour: kind.colour, icon: kind.icon, words: kind.words, ...(JSON.stringify(kind.rules) === JSON.stringify(c.rules) ? {} : { rules: kind.rules, items: kind.items, out: kind.out, sort: kind.sort, last: kind.last }), changed: at }));
      if (out.said !== "done") return false;
      setEditing(undefined); return true;
    }
    if (list.length >= MAX_COLLECTIONS) { mini.ui.toastError(`There are ${MAX_COLLECTIONS} collections already, the most Files keeps. Delete one you no longer use first.`); return false; }
    const next = add(make(to, newId(), at), asking.items, at).next, out = await run(next.id, () => next);
    if (out.said !== "done") return false;
    setEditing(undefined); asking.done?.();
    if (asking.items.length) mini.ui.toast(`Made “${next.name}” with ${countWords(asking.items)}`);
    else { needs.makeRoom(); setShown({ at: here, id: next.id }); }
    return true;
  };

  // ---- dragging a row to a pocket
  const letGo = useRef<() => void>();
  useEffect(() => () => letGo.current?.(), []);
  const lift = (items: readonly Adding[]) => {
    letGo.current?.();
    // After the drag has begun: a page that changes under it in the same moment ends the drag.
    const timer = setTimeout(() => setHeld(items), 60), moved = (e: PointerEvent) => { if (!e.buttons) end(); };
    const end = () => { clearTimeout(timer); document.removeEventListener("dragend", end, true); document.removeEventListener("pointermove", moved, true); letGo.current = undefined; setHeld(undefined); };
    document.addEventListener("dragend", end, true); document.addEventListener("pointermove", moved, true);
    letGo.current = end;
  };

  if (!on) return { on, rows: () => [], folderRows: [], drag: (_item, base) => base, wire: () => {}, panel: null, layer: null, leave, spots: NO_ROWS };
  const goHome = () => setShown({ at: here });
  const close = () => { setShown(undefined); setTimeout(() => document.querySelector<HTMLElement>('.files [aria-haspopup="menu"][aria-label="More"]')?.focus({ preventScroll: true }), 0); };
  const heldPage = (of: string): PageHeld => { const had = pages.current.get(of); if (had) return had; const fresh: PageHeld = { query: "" }; pages.current.set(of, fresh); return fresh; };
  const home: HomeHost | undefined = open && !id ? { list, faceOf, clock, names: marked.names, files, looking, failed: !!own?.failed, covered: needs.covered, acts, open: (c) => setShown({ at: here, id: c.id }), again: () => void read(), close } : undefined;
  const page: PageHost | undefined = open && current ? {
    c: current, held: heldPage(current.id), clock, names: marked.names, found: found.get(current.id), files, looking, partial: !!known && known.ended !== "all", listed: needs.entries, narrow: needs.narrow, covered: needs.covered, selection: needs.selection, folder, workspace, acts,
    list: listNow, wired: () => wired.current, want: (again) => { if (again) looked.current = 0; setAsked((n) => n + 1); }, lift,
    spot: setSpots, open: (r) => { if (r.kind === "dir") setShown(undefined); now.current.open(r.path, r.kind); },
    show: (path) => { setShown(undefined); now.current.show(path); }, openTrash: () => now.current.openTrash(), back: goHome,
  } : undefined;
  const row = (label: string, items: () => readonly Adding[]): MoreRow => ({ key: "collect", label, icon: "layers", onSelect: () => acts.addTo(items()) });
  return {
    on, leave, spots: id ? spots : NO_ROWS,
    home: own && { list, faceOf, open: (c) => { needs.makeRoom(); setShown({ at: here, ...(c ? { id: c.id } : {}) }); }, make: () => acts.newOne() },
    wire: (more) => { wired.current = more; },
    rows: (path, kind) => path && own && !inTrash(path) ? [row("Add to a collection…", () => [{ path, kind }])] : [],
    folderRows: own ? [{ key: "collections", label: "Collections", icon: "layers", onSelect: () => { needs.makeRoom(); setShown({ at: here }); } }] : [],
    many: own ? (items, done) => acts.addTo(items, done) : undefined,
    drag: (item, base) => !own ? base : {
      ...base, draggable: true,
      onDragStart: (e) => {
        base?.onDragStart?.call(e.currentTarget, e);
        if (!e.dataTransfer || e.defaultPrevented) return;
        const picked = wired.current?.picked() ?? [], items = picked.some((p) => p.path === item.path) ? picked : [{ path: item.path, kind: item.kind, size: item.size }];
        if (!base) { e.dataTransfer.setData(MARK, "1"); e.dataTransfer.effectAllowed = "copy"; }
        lift(facts(items));
      },
    },
    panel: page ? <Page key={`${workspace}:${page.c.id}`} host={page} /> : home ? <Home key={workspace} host={home} /> : null,
    layer: own && <>
      {held && <Dock list={list.filter((c) => c.id !== id)} faceOf={faceOf} count={held.length} narrow={needs.narrow} has={(c) => held.every((h) => holds(c, h.path))}
        onDrop={(to) => { const items = held; letGo.current?.(); if (to) void acts.add(to.id, items); else acts.newOne(items); }} />}
      {adding && <AddTo items={adding.items} list={list} faceOf={faceOf} onAdd={(c) => { setAdding(undefined); void acts.add(c.id, adding.items).then((ok) => { if (ok) adding.done?.(); }); }}
        onTakeOut={(c) => { setAdding(undefined); void acts.takeOut(c.id, adding.items.map((i) => i.path), new Set()); }} onNew={(name) => acts.newOne(adding.items, name ? { name } : {}, adding.done)} onClose={() => setAdding(undefined)} />}
      {editing && <EditSheet key={editing.c?.id ?? "new"} c={editing.c} items={editing.items} start={{ name: "", colour: COLOURS[list.length % (COLOURS.length - 1)]?.id ?? "blue", icon: "layers", words: "", ...editing.start }} files={files} looking={looking} fits={fits} folders={known?.folders ?? []}
        marks={flagsOn ? marked : undefined} clock={clock} face={editing.c ? faceOf(editing.c).shown : editing.items.map((i) => ({ path: i.path, kind: i.kind, size: i.size ?? 0 }))} nameTaken={(name) => freeName(name, list.filter((c) => c.id !== editing.c?.id).map((c) => c.name)) !== name}
        onSave={save} onClose={() => setEditing(undefined)} />}
    </>,
  };
}
