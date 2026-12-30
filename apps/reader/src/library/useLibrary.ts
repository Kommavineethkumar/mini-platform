// The library and the reading log on the start screen, the view's half: which of the screens is showing, what is on the shelf, and every
// change with its Undo. What is kept is read when the start screen shows and again when the Reader comes back into sight, so a PDF just
// closed stands at its new page. The rules are in model.ts and log/model.ts.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { localDay } from "@mini/sdk/days";
import { activeContext, api } from "../api";
import type { DocRecord } from "../core";
import { loadHome, movedTo, type Home } from "../home/home";
import type { PlacesKv } from "../place";
import { keepPages } from "../shelf/keep";
import type { DocState, ReaderSession } from "../session";
import { Said } from "../stored";
import { offerAction } from "../toastActions";
import { finished, totals, withDone, withoutDone, type Done, type Log, type LogSettings, type Read, type Resolve } from "../log/model";
import { changeMonth, clearLog, loadLog, loadLogSettings, putLogBack, saveLogSettings } from "../log/store";
import { Covers } from "./covers";
import {
  EMPTY_LIBRARY, entriesOf, filed, newId, pdfs, restored, several, STATUS_WORD, withAdded, withCollection, without, withoutCollection, withStatus,
  type Collection, type CollectionHue, type Entry, type Filter, type Library, type Status,
} from "./model";
import { changeLibrary, kvNow, loadLibrary, loadRecords, readView, VIEW_KEY, workspaceNow, type LibraryView } from "./store";

export type Screen = "start" | "library" | "log";
/** What the start screen reads; null until storage has answered once. */
interface Read1 { workspace: string; library: Library; records: DocRecord[]; log: Log; set: LogSettings; home: Home | null }
const NO_LOG: Log = new Map();

export interface LibraryApi {
  screen: Screen;
  go(to: Screen): void;
  /** Read once: what is not there is not there. */
  ready: boolean;
  /** Storage did not answer. */
  failed: boolean;
  again(): void;
  entries: Entry[];
  collections: Collection[];
  library: Library;
  view: LibraryView;
  change(v: Partial<LibraryView>): void;
  /** Which shelf is being looked at; it is still there when a PDF opened from it is closed. */
  at: { filter: Filter; collection: string | null; rows: number; last: string };
  look(at: Partial<LibraryApi["at"]>): void;
  covers: Covers | null;
  mark(list: readonly Entry[], status: Status): void;
  file(list: readonly Entry[], collection: Collection, into: boolean): void;
  /** A new collection, or a new name and colour for one. */
  saveCollection(c: { id?: string; name: string; hue: CollectionHue }, list?: readonly Entry[]): void;
  removeCollection(c: Collection): void;
  add(list: readonly { path: string; title: string }[]): void;
  remove(list: readonly Entry[]): void;
  log: Log;
  resolve: Resolve;
  spent: Read[];
  done: Done[];
  settings: LogSettings;
  setSettings(s: LogSettings): void;
  forgetDone(d: Done): void;
  clear(): void;
}

export interface LibraryDeps {
  session: ReaderSession;
  s: Pick<DocState, "status" | "path" | "generation">;
  /** Continue reading, as the start screen has it: when it changes, so did the pages. */
  recent: readonly DocRecord[];
  /** Read Continue reading again. */
  reload(): void;
  problem(text: string): void;
}

export function useLibrary(d: LibraryDeps): LibraryApi | undefined {
  const deps = useRef(d);
  deps.current = d;
  const workspace = workspaceNow(), idle = d.s.status === "idle";
  const [read, setRead] = useState<Read1 | null>(null), [failed, setFailed] = useState(false), [tries, setTries] = useState(0);
  const [view, setView] = useState<LibraryView>(() => readView(null));
  const [log, setLogShown] = useState(false);
  const [at, setAt] = useState<LibraryApi["at"]>({ filter: "all", collection: null, rows: 0, last: "" });
  const viewRead = useRef(false);

  const covers = useMemo(() => { const kv = kvNow(); return kv && workspace ? new Covers(kv, workspace, deps.current.session) : null; }, [workspace]);
  useEffect(() => { setAt({ filter: "all", collection: null, rows: 0, last: "" }); setLogShown(false); return () => covers?.close(); }, [covers]);

  // How the start screen was left: once, and before anything else of it is drawn a second time.
  useEffect(() => {
    let live = true;
    const kv = kvNow();
    if (kv && !viewRead.current) void Promise.resolve(kv.get(VIEW_KEY)).then((raw) => { if (live && !viewRead.current) { viewRead.current = true; setView(readView(raw)); } }, () => { /* the short screen */ });
    return () => { live = false; };
  }, []);

  const load = useCallback(async (): Promise<void> => {
    const kv = kvNow(), ws = workspaceNow();
    if (!kv || !ws) return;
    try {
      const [library, records, months, set, home] = await Promise.all([loadLibrary(kv, ws), loadRecords(kv, ws), loadLog(kv, ws), loadLogSettings(kv, ws), loadHome(kv as unknown as PlacesKv, ws).catch(() => null)]);
      if (workspaceNow() !== ws) return;
      setRead({ workspace: ws, library, records, log: months, set, home });
      setFailed(false);
    } catch { if (workspaceNow() === ws) setFailed(true); }
  }, []);
  const pages = d.recent.map((r) => `${r.path} ${r.updatedAt}`).join("\n");
  useEffect(() => { if (idle && workspace) void load(); }, [idle, workspace, pages, tries, load]);
  useEffect(() => {
    if (!idle || !workspace) return;
    const again = () => { if (!document.hidden) void load(); };
    document.addEventListener("visibilitychange", again);
    // Another pane changed it.
    const off = mini.on("visibility", (v: unknown) => { if (v !== false) again(); });
    return () => { document.removeEventListener("visibilitychange", again); off?.(); };
  }, [idle, workspace, load]);

  // The PDF being read stays in the library, with its page, and has its cover drawn while it is open.
  const open = d.s.status === "ready" && d.session.inThisWorkspace() ? d.s.path : "";
  useEffect(() => {
    const kv = kvNow(), ws = workspaceNow(), { session } = deps.current, { doc } = session;
    if (!open || !kv || !ws) return;
    void keepPages(kv, ws, [open]).catch(() => {});
    // After the page itself has been drawn: the cover is in nobody's way.
    const wait = setTimeout(() => { if (doc && session.state.path === open && session.doc === doc) void covers?.fromOpen(open, doc, session.locked).catch(() => {}); }, 1500);
    return () => clearTimeout(wait);
  }, [open, d.s.generation, covers]);

  const known = read?.workspace === workspace ? read : null, shown = useRef(read);
  shown.current = read;
  const resolve = useCallback<Resolve>((p) => {
    if (!known?.home || known.records.some((r) => r.path === p)) return p;
    return movedTo(known.home, p) ?? p;
  }, [known]);
  // What was said of a PDF under a name it had before is said of it now.
  const library = useMemo(() => (known ? carried(known.library, resolve) : EMPTY_LIBRARY), [known, resolve]);
  const spent = useMemo(() => totals(known?.log ?? NO_LOG, resolve), [known, resolve]);
  const entries = useMemo(() => (known ? entriesOf(library, known.records, new Map(spent.map((x) => [x.path, x.ms]))) : []), [known, library, spent]);
  const done = useMemo(() => finished(known?.log ?? NO_LOG, resolve), [known, resolve]);

  const change = useCallback((v: Partial<LibraryView>) => {
    viewRead.current = true;
    setView((was) => { const next = { ...was, ...v }; void kvNow()?.set(VIEW_KEY, next).catch(() => { /* it holds until the Reader is closed */ }); return next; });
  }, []);

  /** Shown at once, then written on top of what is stored. When that fails the shelf is what is stored again. */
  const put = useCallback((fn: (l: Library) => Library, wrong: string): Promise<boolean> => {
    const kv = kvNow(), ws = workspaceNow();
    if (!kv || !ws) return Promise.resolve(false);
    const mine = (l: Library) => fn(carried(l, resolve));
    const failed = (e: unknown) => { deps.current.problem(e instanceof Said ? e.message : wrong); void load(); return false; };
    try { if (shown.current?.workspace === ws) fn(carried(shown.current.library, resolve)); } catch (e) { return Promise.resolve(failed(e)); } // no room for it
    setRead((r) => (r?.workspace === ws ? { ...r, library: mine(r.library) } : r));
    return changeLibrary(kv, ws, mine).then(() => true, failed);
  }, [resolve, load]);
  const undo = (text: string, before: Library, paths: readonly string[], ids: readonly string[], more?: () => Promise<unknown>) => offerAction(text, "Undo", () => {
    void Promise.resolve(more?.()).then(() => put((l) => restored(l, before, paths, ids), "That could not be undone.")).then(() => load(), () => { deps.current.problem("That could not be undone."); void load(); });
  });
  const month = (when: number) => localDay(when).slice(0, 7);

  const mark = (list: readonly Entry[], status: Status) => {
    const moving = list.filter((e) => e.status !== status), kv = kvNow(), ws = workspaceNow();
    if (!moving.length || !kv || !ws) return;
    const before = library, now = Date.now();
    void put((l) => withStatus(l, moving, status, now), "Couldn’t change that. Try again.").then((ok) => {
      if (!ok) return;
      // Finished on the person's word is in the log as well, on this day.
      const ends: Done[] = status === "done" && !known?.set.off ? moving.filter((e) => !done.some((x) => x.p === e.path && localDay(x.at) === localDay(now))).map((e) => ({ p: e.path, t: e.title, n: e.pages, at: now })) : [];
      const wrote = ends.length ? changeMonth(kv, ws, month(now), (m) => ends.reduce(withDone, m)).then(() => load(), () => {}) : null;
      undo(moving.length === 1 ? `${several(moving)}: ${STATUS_WORD[status].toLowerCase()}` : `${pdfs(moving.length)} marked ${STATUS_WORD[status].toLowerCase()}`, before, moving.map((e) => e.path), [],
        wrote ? () => wrote.then(() => changeMonth(kv, ws, month(now), (m) => ends.reduce((x, e) => withoutDone(x, e.p, e.at), m))) : undefined);
    });
  };
  const file = (list: readonly Entry[], c: Collection, into: boolean) => {
    const moving = list.filter((e) => e.collections.includes(c.id) !== into);
    if (!moving.length) return;
    const before = library, paths = moving.map((e) => e.path);
    void put((l) => filed(l, c.id, paths, into), "Couldn’t change that collection. Try again.").then((ok) => { if (ok) undo(`${into ? "Added" : "Removed"} ${several(moving)} ${into ? "to" : "from"} ${c.name}`, before, [], [c.id]); });
  };
  const saveCollection = (c: { id?: string; name: string; hue: CollectionHue }, list: readonly Entry[] = []) => {
    const before = library, was = before.collections.find((x) => x.id === c.id), id = was?.id ?? newId(), paths = list.map((e) => e.path);
    void put((l) => filed(withCollection(l, { id, name: c.name, hue: c.hue, paths: l.collections.find((x) => x.id === id)?.paths ?? [] }), id, paths, true), "Couldn’t save that collection. Try again.")
      .then((ok) => { if (ok) undo(was ? `${was.name} changed` : list.length ? `Added ${several(list)} to ${c.name}` : `Made ${c.name}`, before, [], [id]); });
  };
  const removeCollection = (c: Collection) => {
    const before = library;
    setAt((a) => (a.collection === c.id ? { ...a, collection: null } : a));
    void put((l) => withoutCollection(l, c.id), "Couldn’t remove that collection. Try again.").then((ok) => { if (ok) undo(`Removed ${c.name}. Its PDFs are still in your library.`, before, [], [c.id]); });
  };
  const add = (list: readonly { path: string; title: string }[]) => {
    if (!list.length) return;
    const before = library, now = Date.now();
    void put((l) => withAdded(l, list, now), "Couldn’t add that. Try again.").then((ok) => { if (ok) undo(`Added ${several(list)} to read`, before, list.map((x) => x.path), []); });
  };
  const remove = (list: readonly Entry[]) => {
    if (!list.length) return;
    const before = library, paths = list.map((e) => e.path), context = activeContext(), records = known?.records ?? [];
    // Where each stood in Continue reading, so Undo puts it back there.
    const were = deps.current.recent.flatMap((r, index) => (paths.includes(r.path) ? [{ r, index }] : []));
    const away = records.filter((r) => paths.includes(r.path)), old = away.filter((r) => !were.some((x) => x.r.path === r.path));
    setRead((r) => r && { ...r, records: r.records.filter((x) => !paths.includes(x.path)) });
    void (async () => {
      if (!(await put((l) => without(l, paths), "Couldn’t remove that. Try again."))) return;
      try { for (const r of away) await api.forget(r.path, context); }
      catch { deps.current.problem("Couldn’t remove all of them. Try again."); void load(); deps.current.reload(); return; }
      deps.current.reload();
      covers?.forget(paths);
      undo(`Removed ${several(list)} from your library`, before, paths, before.collections.filter((c) => c.paths.some((p) => paths.includes(p))).map((c) => c.id), async () => {
        // The older ones first, so that the recent ones end up where they stood.
        for (const r of old) await api.putBack(r, 29, context);
        for (const { r, index } of were) await api.putBack(records.find((x) => x.path === r.path) ?? r, index, context);
        const kv = kvNow();
        if (kv && context?.workspace) await keepPages(kv, context.workspace, away.map((r) => r.path));
        deps.current.reload();
      });
    })();
  };

  const settings = known?.set ?? {};
  const setSettings = (s: LogSettings) => {
    const kv = kvNow(), ws = workspaceNow();
    if (!kv || !ws) return;
    setRead((r) => r && { ...r, set: s });
    void saveLogSettings(kv, ws, s).catch(() => { deps.current.problem("Couldn’t save that. Try again."); void load(); });
  };
  const forgetDone = (x: Done) => {
    const kv = kvNow(), ws = workspaceNow();
    if (!kv || !ws) return;
    // It may be written under the name the PDF had then.
    const was = [...(known?.log.values() ?? [])].flatMap((m) => m.done).find((y) => y.at === x.at && resolve(y.p) === x.p) ?? x;
    void changeMonth(kv, ws, month(x.at), (m) => withoutDone(m, was.p, was.at)).then(() => {
      void load();
      offerAction(`Removed ${x.t || "it"} from what you finished`, "Undo", () => void changeMonth(kv, ws, month(x.at), (m) => withDone(m, was)).then(load, () => deps.current.problem("That could not be undone.")));
    }, () => deps.current.problem("Couldn’t change the log. Try again."));
  };
  const clear = () => {
    const kv = kvNow(), ws = workspaceNow();
    if (!kv || !ws) return;
    void clearLog(kv, ws).then((was) => {
      void load();
      offerAction("Cleared your reading log", "Undo", () => void putLogBack(kv, ws, was).then(load, () => deps.current.problem("That could not be undone.")));
    }, () => { deps.current.problem("Couldn’t clear the log. Try again."); void load(); });
  };

  const screen: Screen = log ? "log" : view.open ? "library" : "start";
  useEffect(() => { covers?.work(idle && screen !== "start"); return () => covers?.work(false); }, [covers, idle, screen]);
  if (!workspace || !kvNow()) return undefined;
  return {
    screen, ready: known !== null, failed: failed && !known, again: () => { setFailed(false); setTries((n) => n + 1); }, entries, collections: library.collections, library, view, change, at, covers,
    go: (to) => { setLogShown(to === "log"); if (to !== "log") change({ open: to === "library" }); },
    look: (v) => setAt((a) => ({ ...a, ...v })),
    mark, file, saveCollection, removeCollection, add, remove, log: known?.log ?? NO_LOG, resolve, spent, done, settings, setSettings, forgetDone, clear,
  };
}

/** The library with every path as it is now. The same one when no PDF was renamed. */
function carried(l: Library, resolve: Resolve): Library {
  if (l.items.every((i) => resolve(i.path) === i.path) && l.collections.every((c) => c.paths.every((p) => resolve(p) === p))) return l;
  const seen = new Set<string>();
  return {
    items: l.items.map((i) => ({ ...i, path: resolve(i.path) })).filter((i) => !seen.has(i.path) && seen.add(i.path)),
    collections: l.collections.map((c) => ({ ...c, paths: [...new Set(c.paths.map(resolve))] })),
  };
}
