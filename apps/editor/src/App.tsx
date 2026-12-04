import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { EditorSelection, EditorState, Text, Transaction } from "@codemirror/state";
import { gotoLine } from "@codemirror/search";
import { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { Button, Dialog, Empty, ErrorNote, Field, Icon, IconButton, inShell, Kbd, MenuItem, Popover, Segmented, Spinner } from "@mini/kit";
import { ASK_KINDS, askIntent, askPrompt, lineRange, selectionOf, type AskKind, type CodeSelection } from "./ask";
import { baseExtensions, langCompartment } from "./cm";
import { collapse, diffLines, diffStats, parseUnified, type DiffRow } from "./diff";
import { DiffView } from "./DiffView";
import { DraftSaver, DraftStore, browserStorage, shouldRestore } from "./drafts";
import { explain, fsx, indexFiles, isNoWorkspace, isNotText, walkFiles } from "./files";
import { FindInFiles } from "./FindInFiles";
import { Flights } from "./flights";
import { loadLang } from "./lang";
import { isMarkdownPath, renderMarkdown } from "./markdown";
import { LANG_LABEL, Lang, MAX_OPEN_BYTES, WORKSPACE, basename, dirname, extname, fileUrlPath, join, langOf, looksBinary, relCandidates, relPath, toHostPath } from "./paths";
import { QuickOpen } from "./QuickOpen";
import { Reviews, parseReview, wrongProject, type Review } from "./review";
import { ReviewPanel } from "./ReviewPanel";
import { searchWorkspace, type ResultTarget, type SearchOptions } from "./search";
import { SessionStore, toSession } from "./session";
import { DirState, Tree } from "./Tree";

interface Tab { path: string; name: string; lang: Lang; dirty: boolean; mtime: number; kind: "text" | "binary" | "large"; note?: string; external?: boolean; /** When the restored draft was written (ms), while its banner shows. */ restored?: number; draft?: boolean; sourceUrl?: string }
type Pos = { line?: number; column?: number };
type Mode = "edit" | "preview" | "diff";
type CheckpointDiff = { path: string } & ({ loading: true } | { error: string } | { none: true } | { rows: DiffRow[]; note?: string; label: string });

/** host.fs times as milliseconds, whichever unit the host reports. */
const toMs = (t: number): number => (t > 0 && t < 1e11 ? t * 1000 : t);
const clock = (at: number): string => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const wholeNumber = (v: unknown): number | undefined => { const n = typeof v === "string" ? Number(v) : v; return typeof n === "number" && Number.isFinite(n) && n >= 1 ? Math.floor(n) : undefined; };
const WALK_TTL_MS = 30_000;

export function App() {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [dirs, setDirs] = useState<Record<string, DirState>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selectedDir, setSelectedDir] = useState("");
  const [noWorkspace, setNoWorkspace] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [quick, setQuick] = useState(false);
  const [find, setFind] = useState<string | null>(null);
  const [index, setIndex] = useState<{ files: string[]; truncated: boolean; loading: boolean }>({ files: [], truncated: false, loading: false });
  const [newFile, setNewFile] = useState<string | null>(null);
  const [saveAs, setSaveAs] = useState<{ path: string; name: string; closeAfter: boolean } | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirmClose, setConfirmClose] = useState<string | null>(null);
  const [pos, setPos] = useState({ line: 1, col: 1 });
  const [sel, setSel] = useState<{ from: number; to: number } | null>(null);
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [width, setWidth] = useState(9999);
  const [showTree, setShowTree] = useState(true);
  const [mode, setMode] = useState<Mode>("edit");
  const [diffBase, setDiffBase] = useState<"saved" | "checkpoint">("saved");
  const [checkpoint, setCheckpoint] = useState<CheckpointDiff | null>(null);
  const [rev, setRev] = useState(0);
  const [askMenu, setAskMenu] = useState<{ x: number; y: number } | null>(null);
  const [answer, setAnswer] = useState<{ title: string; text?: string } | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const reviews = useRef(new Reviews());
  const compact = width < 640;

  const host = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const states = useRef(new Map<string, EditorState>());
  const saved = useRef(new Map<string, Text>());
  const tabsRef = useRef<Tab[]>([]); tabsRef.current = tabs;
  const activeRef = useRef<string | null>(null);
  const modeRef = useRef<Mode>("edit"); modeRef.current = mode;
  const indexed = useRef(false);
  const saves = useRef(new Map<string, Promise<boolean>>());
  const wsRef = useRef(mini.context.workspace);
  const contextSeq = useRef(0);
  const lastQuery = useRef("");
  const walked = useRef<{ at: number; ws: string; data: Awaited<ReturnType<typeof walkFiles>> } | null>(null);
  const askSeq = useRef(0);

  const store = useMemo(() => new DraftStore(browserStorage()), []);
  const saver = useMemo(() => new DraftSaver(store), [store]);
  const flights = useMemo(() => new Flights(), []);
  const openTabs = useMemo(() => new SessionStore(mini.kv, browserStorage()), []);
  const [restored, setRestored] = useState(0);
  /** True until this workspace's remembered tabs are back: the empty tab list in between must not overwrite them. */
  const restoring = useRef(true);

  const patchTab = useCallback((path: string, patch: Partial<Tab>) => setTabs((ts) => ts.map((t) => (t.path === path ? { ...t, ...patch } : t))), []);
  const stateOf = (path: string): EditorState | undefined => (activeRef.current === path && view.current ? view.current.state : states.current.get(path));

  /** What to keep as the draft of `path` right now, or null when it is clean, closed, or belongs to another workspace. */
  const draftSource = (ws: string, path: string) => {
    const st = stateOf(path), base = saved.current.get(path), t = tabsRef.current.find((x) => x.path === path);
    if (!st || !base || !t || wsRef.current !== ws || st.doc.eq(base)) return null;
    return { text: st.doc.toString(), mtime: t.mtime };
  };

  // ------------------------------------------------------------------ editor view
  const cbs = useRef({
    onChange: (v: EditorView) => {
      const p = activeRef.current; if (!p) return;
      const dirty = !saved.current.has(p) || !v.state.doc.eq(saved.current.get(p)!);
      const t = tabsRef.current.find((x) => x.path === p);
      if (t && t.dirty !== dirty) patchTab(p, { dirty });
      const ws = wsRef.current;
      saver.schedule(ws, p, () => draftSource(ws, p));
    },
    onSelection: (v: EditorView) => {
      const m = v.state.selection.main, l = v.state.doc.lineAt(m.head);
      setPos({ line: l.number, col: m.head - l.from + 1 });
      const s = m.empty || !activeRef.current ? null : selectionOf(v.state, activeRef.current);
      setSel((old) => (s ? (old && old.from === s.startLine && old.to === s.endLine ? old : { from: s.startLine, to: s.endLine }) : null));
    },
    onSave: () => { void save(); },
    onQuickOpen: () => { void openQuick(); },
  });

  const newState = (doc: string | Text, lang: Lang, path: string): EditorState => {
    const st = EditorState.create({ doc, extensions: baseExtensions({ ...cbs.current, onSave: () => void save(), onQuickOpen: () => void openQuick() }) });
    void loadLang(lang).then((ext) => {
      if (!ext) return;
      const eff = langCompartment.reconfigure(ext);
      if (activeRef.current === path && view.current) view.current.dispatch({ effects: eff });
      else { const s = states.current.get(path); if (s) states.current.set(path, s.update({ effects: eff }).state); }
    });
    return st;
  };

  useEffect(() => {
    view.current = new EditorView({ parent: host.current!, state: EditorState.create({ doc: "" }) });
    return () => view.current?.destroy();
  }, []);

  const stash = () => { const p = activeRef.current; if (p && view.current && states.current.has(p)) states.current.set(p, view.current.state); };

  const activate = useCallback((path: string | null, at?: Pos) => {
    stash();
    activeRef.current = path; setActive(path); setSel(null);
    const v = view.current;
    if (!path || !v) return;
    const st = states.current.get(path);
    if (st) {
      v.setState(st);
      cbs.current.onSelection(v);
      if (at?.line) {
        const line = at.line, column = at.column;
        const jump = () => {
          if (activeRef.current !== path) return;
          const ln = v.state.doc.line(Math.min(Math.max(1, line), v.state.doc.lines));
          const head = Math.min(ln.to, ln.from + Math.max(0, (column ?? 1) - 1));
          v.dispatch({ selection: EditorSelection.cursor(head), effects: EditorView.scrollIntoView(head, { y: "center" }) });
          v.focus();
        };
        // A jump to a line always lands in the editor; when another mode was showing, wait until the editor is laid out again.
        if (modeRef.current === "edit") jump(); else { setMode("edit"); requestAnimationFrame(jump); }
      }
      requestAnimationFrame(() => { if (modeRef.current === "edit") v.focus(); });
    }
  }, []);

  const openDraft = (input: unknown) => {
    if (!input || typeof input !== "object") return;
    const d = input as { text?: unknown; title?: unknown; sourceUrl?: unknown; language?: unknown };
    if (typeof d.text !== "string") return;
    const path = `draft:${crypto.randomUUID()}`;
    const name = typeof d.title === "string" && d.title.trim() ? d.title.trim() : "Untitled snippet";
    const lang = typeof d.language === "string" && Object.hasOwn(LANG_LABEL, d.language) ? d.language as Lang : langOf(name);
    const tab: Tab = { path, name, lang, dirty: true, mtime: 0, kind: "text", draft: true, sourceUrl: typeof d.sourceUrl === "string" ? d.sourceUrl : undefined };
    states.current.set(path, newState(d.text, lang, path));
    tabsRef.current = [...tabsRef.current, tab]; setTabs(tabsRef.current);
    activate(path); setQuick(false); setError(null);
  };

  // ------------------------------------------------------------------ tree
  /** One listing per folder at a time, so a slow one can never land after a newer one. `fresh`: the folder just changed, so a listing already running is not enough. */
  const loadDir = useCallback((rel: string, fresh = false): Promise<void> => {
    const seq = contextSeq.current;
    return flights.run(`dir:${rel}`, async () => {
      setDirs((d) => ({ ...d, [rel]: { ...d[rel], loading: true } }));
      try {
        const entries = await fsx.list(rel);
        if (seq !== contextSeq.current) return;
        setDirs((d) => ({ ...d, [rel]: { entries } }));
        if (rel === "") { setNoWorkspace(false); setFatal(null); }
      } catch (e) {
        if (seq !== contextSeq.current) return;
        if (rel === "") { if (isNoWorkspace(e)) setNoWorkspace(true); else setFatal(explain(e)); }
        setDirs((d) => ({ ...d, [rel]: { error: explain(e) } }));
      }
    }, { fresh, stale: () => seq !== contextSeq.current });
  }, [flights]);

  const toggle = useCallback((path: string) => {
    setExpanded((s) => { const n = new Set(s); n.has(path) ? n.delete(path) : n.add(path); return n; });
    setDirs((d) => { if (!d[path]?.entries) void loadDir(path); return d; });
  }, [loadDir]);

  /** List the folder and every expanded one again. `fresh`: a change just happened here, so a listing already running is not enough. */
  const reloadTree = useCallback((fresh: boolean) => { void loadDir("", fresh); expandedRef.current.forEach((p) => void loadDir(p, fresh)); indexed.current = false; walked.current = null; }, [loadDir]);
  const refreshTree = useCallback(() => reloadTree(true), [reloadTree]);
  const expandedRef = useRef(expanded); expandedRef.current = expanded;

  // ------------------------------------------------------------------ files
  const openFile = useCallback(async (input: string, at?: Pos): Promise<string> => {
    const seq = contextSeq.current;
    const checkContext = () => { if (seq !== contextSeq.current) throw new Error("Workspace changed while opening the file."); };
    let path: string;
    try { path = relPath(input); if (!path) throw new Error("That is the workspace folder, not a file."); } catch (e) { setError((e as Error).message); throw e; }
    setQuick(false); setFind(null);
    if (tabsRef.current.some((t) => t.path === path)) { activate(path, at); return path; }
    try {
      const name = basename(path), lang = langOf(name);
      const st = await fsx.stat(path);
      checkContext();
      if (st.kind === "dir") throw new Error(`${path} is a folder.`);
      let tab: Tab;
      if (st.size > MAX_OPEN_BYTES) tab = { path, name, lang, dirty: false, mtime: st.mtime, kind: "large", note: `${(st.size / 1048576).toFixed(1)} MB is too large to edit here (limit ${MAX_OPEN_BYTES / 1048576} MB).` };
      else {
        // null: the host would not return the bytes as text (not UTF-8), which is a binary file to show as such, not an error.
        const text = await fsx.read(path).catch((e: unknown) => { if (isNotText(e)) return null; throw e; });
        checkContext();
        if (tabsRef.current.some((t) => t.path === path)) { activate(path, at); return path; } // opened twice at once
        if (text === null || looksBinary(text)) tab = { path, name, lang, dirty: false, mtime: st.mtime, kind: "binary", note: "This looks like a binary file, so it is not shown." };
        else {
          // An unsaved draft from an earlier session comes back when it is newer than the file; an older one is dropped.
          const ws = wsRef.current, draft = store.load(ws, path);
          const restore = shouldRestore(draft, { text, mtime: toMs(st.mtime) }) ? draft : null;
          if (draft && !restore) store.clear(ws, path);
          const s = newState(restore ? restore.text : text, lang, path);
          const disk = restore ? Text.of(text.split(/\r\n?|\n/)) : s.doc;
          const dirty = !s.doc.eq(disk);
          tab = { path, name, lang, dirty, mtime: st.mtime, kind: "text", ...(dirty && restore ? { restored: restore.at } : {}) };
          states.current.set(path, s); saved.current.set(path, disk);
        }
      }
      setTabs((ts) => [...ts, tab]);
      tabsRef.current = [...tabsRef.current, tab];
      activate(path, at);
      setError(null);
      // reveal in tree
      const parts = dirname(path).split("/").filter(Boolean); let acc = "";
      for (const p of parts) { acc = join(acc, p); setExpanded((s) => new Set(s).add(acc)); const a = acc; setDirs((d) => { if (!d[a]?.entries) void loadDir(a); return d; }); }
      return path;
    } catch (e) { if (seq === contextSeq.current) setError(explain(e)); throw e; }
  }, [activate, loadDir, store]);

  /**
   * Reopen the tabs remembered for the current workspace through the normal open path (a newer unsaved draft still comes
   * back as a draft). A file deleted or turned into a folder since is skipped quietly. With `keepFront`, whatever is in
   * front now (a draft handed over at launch) stays there; otherwise the remembered file comes forward at its cursor.
   */
  const restoreTabs = useCallback(async (keepFront: boolean) => {
    const seq = contextSeq.current;
    const before = tabsRef.current.length;
    try {
      const s = await openTabs.load(wsRef.current, mini.settings?.["general.reopenWindowsAndTabs"] !== false); // host kv: async, may fail (then nothing is restored)
      if (!s || seq !== contextSeq.current) return;
      // Tabs the user opened while the read was out stay as they are, and in front.
      if (tabsRef.current.length > before) keepFront = true;
      const front = activeRef.current;
      for (const p of s.paths) {
        if (seq !== contextSeq.current) return;
        let st: Awaited<ReturnType<typeof fsx.stat>> | undefined;
        try { st = await fsx.stat(p); } catch { continue; }
        if (!st || st.exists === false || st.kind === "dir") continue;
        await openFile(p).catch(() => {});
      }
      if (seq !== contextSeq.current) return;
      if (keepFront && front) activate(front);
      else if (s.active && tabsRef.current.some((t) => t.path === s.active)) await openFile(s.active, { line: s.line, column: s.column }).catch(() => {});
    } finally { if (seq === contextSeq.current) { restoring.current = false; setRestored((n) => n + 1); } }
  }, [activate, openFile, openTabs]);

  // Remember the open files, the one in front and its cursor, per workspace (session.ts: debounced, written to host kv).
  // `restored` re-runs this once the restore is over, so tabs opened while the read was out are remembered too.
  const openPaths = tabs.map((t) => t.path).join("\n");
  useEffect(() => {
    if (restoring.current) return;
    openTabs.save(wsRef.current, toSession(openPaths ? openPaths.split("\n") : [], active, { line: pos.line, column: pos.col }));
  }, [openPaths, active, pos, openTabs, restored]);

  const save = useCallback(async (closeAfter = false) => {
    const p = activeRef.current, v = view.current;
    const t = tabsRef.current.find((x) => x.path === p);
    if (!p || !v || !t || t.kind !== "text") return false;
    if (t.draft) { setSaveAs({ path: p, name: "", closeAfter }); return false; }
    const doc = v.state.doc, ws = wsRef.current, seq = contextSeq.current;
    const previous = saves.current.get(p);
    setError(null);
    let pending!: Promise<boolean>;
    pending = (async () => {
      if (previous) await previous;
      if (seq !== contextSeq.current) return false;
      try {
        await fsx.write(p, doc.toString());
        if (seq !== contextSeq.current || !tabsRef.current.some((tab) => tab.path === p)) return false;
        saved.current.set(p, doc);
        const st = await fsx.stat(p).catch(() => null);
        if (seq !== contextSeq.current || !tabsRef.current.some((tab) => tab.path === p)) return false;
        const current = stateOf(p);
        const clean = (current?.doc.eq(doc) ?? false) && saves.current.get(p) === pending;
        if (clean) saver.discard(ws, p);
        patchTab(p, { dirty: !clean, mtime: st?.mtime ?? t.mtime, external: false, restored: undefined });
        setRev((r) => r + 1);
        mini.ui.toast(`Saved ${t.name}`);
        return clean;
      } catch (e) { if (seq === contextSeq.current) setError(`Could not save ${t.name}: ${explain(e)}`); return false; }
    })();
    saves.current.set(p, pending);
    setSaving(new Set(saves.current.keys()));
    try { return await pending; } finally {
      if (saves.current.get(p) === pending) saves.current.delete(p);
      setSaving(new Set(saves.current.keys()));
    }
  }, [patchTab, saver]);

  const doClose = useCallback((path: string) => {
    const list = tabsRef.current; const i = list.findIndex((t) => t.path === path);
    if (i < 0) return;
    const next = list.filter((t) => t.path !== path);
    states.current.delete(path); saved.current.delete(path);
    saver.discard(wsRef.current, path); // closed without saving: the edits were given up
    if (activeRef.current === path) { activeRef.current = null; stash(); }
    setTabs(next); tabsRef.current = next;
    if (activeRef.current === null && next.length) activate((next[i] ?? next[i - 1])!.path); else if (!next.length) { activeRef.current = null; setActive(null); setSel(null); }
  }, [activate, saver]);

  const closeTab = (path: string) => { if (saves.current.size > 0) return; const t = tabsRef.current.find((x) => x.path === path); if (t?.dirty) setConfirmClose(path); else doClose(path); };

  /** Whether the buffer of `path` differs from what was last saved or loaded, as of this instant (the tab's flag can lag a keystroke behind). */
  const isEdited = (path: string): boolean => { const st = stateOf(path), base = saved.current.get(path); return !!st && !!base && !st.doc.eq(base); };

  /** Replace the buffer with the file on disk (also how a restored draft is discarded). `unlessEdited`: an automatic reload gives way to a keystroke that landed while the file was being read. */
  const reload = useCallback(async (path: string, unlessEdited = false) => {
    const seq = contextSeq.current;
    try {
      const [text, st] = await Promise.all([fsx.read(path), fsx.stat(path)]);
      if (seq !== contextSeq.current) return;
      const cur = states.current.get(path); if (!cur) return;
      if (unlessEdited && isEdited(path)) { patchTab(path, { external: true, mtime: st.mtime }); return; }
      const isActive = activeRef.current === path && view.current;
      const base = isActive ? view.current!.state : cur;
      const tr = base.update({ changes: { from: 0, to: base.doc.length, insert: text }, annotations: Transaction.addToHistory.of(false) });
      saved.current.set(path, tr.state.doc);
      if (isActive) view.current!.dispatch(tr); else states.current.set(path, tr.state);
      saver.discard(wsRef.current, path);
      patchTab(path, { dirty: false, mtime: st.mtime, external: false, restored: undefined });
      setRev((r) => r + 1);
    } catch (e) { if (seq === contextSeq.current) setError(explain(e)); }
  }, [patchTab, saver]);

  /** Pick up edits made outside the editor (agent, terminal): reload clean tabs, flag dirty ones. Asking while a pass is running shares it: one return to the app can raise several events. */
  const checkExternal = useCallback((): Promise<void> => {
    const seq = contextSeq.current;
    return flights.run("external", async () => {
      for (const t of tabsRef.current) {
        if (t.kind !== "text" || t.draft) continue;
        try {
          const st = await fsx.stat(t.path);
          if (seq !== contextSeq.current) return;
          const now = tabsRef.current.find((x) => x.path === t.path); // as it is after the wait: saved, edited or closed meanwhile
          if (!now || st.mtime === now.mtime) continue;
          if (now.dirty || isEdited(now.path)) patchTab(now.path, { external: true, mtime: st.mtime }); else await reload(now.path, true);
        } catch { /* deleted or unreadable: leave the tab as is */ }
      }
    });
  }, [flights, patchTab, reload]);

  const openQuick = useCallback(async () => {
    setFind(null); setQuick(true);
    if (indexed.current) return;
    indexed.current = true;
    setIndex((i) => ({ ...i, loading: true }));
    const r = await indexFiles();
    setIndex({ ...r, loading: false });
  }, []);

  const createFile = async () => {
    const name = newFile; setNewFile(null);
    if (!name?.trim()) return;
    try {
      const rel = relPath(join(selectedDir, name.trim()));
      if (!rel) throw new Error("Give the file a name.");
      await fsx.create(rel);
      refreshTree();
      await openFile(rel);
    } catch (e) { setError(`Could not create the file: ${explain(e)}`); }
  };

  const saveDraft = async () => {
    if (!saveAs || creating) return;
    const { path: draftPath, name, closeAfter } = saveAs;
    const state = activeRef.current === draftPath ? view.current?.state : states.current.get(draftPath);
    if (!state) { setSaveAs(null); return; }
    setCreating(true); setError(null);
    try {
      const path = relPath(name);
      if (!path) throw new Error("Give the file a name.");
      // create refuses existing files, so a snippet never silently overwrites workspace content.
      await mini.cap("host.fs", "create", { path: toHostPath(path), content: state.doc.toString(), createDirs: true });
      const current = activeRef.current === draftPath ? view.current?.state : states.current.get(draftPath);
      if (current && tabsRef.current.some((t) => t.path === draftPath)) {
        const clean = current.doc.eq(state.doc);
        states.current.delete(draftPath); states.current.set(path, current); saved.current.set(path, state.doc);
        tabsRef.current = tabsRef.current.map((t) => t.path === draftPath ? { ...t, path, name: basename(path), draft: false, dirty: !clean } : t);
        setTabs(tabsRef.current);
        if (activeRef.current === draftPath) { activeRef.current = path; setActive(path); }
        if (closeAfter && clean) doClose(path);
      }
      setSaveAs(null); refreshTree(); mini.ui.toast(`Saved ${basename(path)}`);
    } catch (e) { setError(`Could not save the draft: ${explain(e)}`); }
    finally { setCreating(false); }
  };

  /** A file: URL → the workspace-relative path of the same file (same size and time), then open it. */
  const openFileUrl = async (url: unknown) => {
    const abs = fileUrlPath(url);
    if (!abs) { setError("Editor opens files on this computer (file: links) only."); return; }
    try {
      const [root, target] = await Promise.all([mini.fs.stat(WORKSPACE), mini.fs.stat(abs)]);
      if (!target.exists) { setError(`${abs} does not exist.`); return; }
      for (const rel of relCandidates(abs, typeof root.name === "string" ? root.name : "")) {
        const st = await fsx.stat(rel).catch(() => null);
        if (st?.exists && st.size === target.size && st.mtime === target.mtime) { await openFile(rel); return; }
      }
      setError(`${abs} is not inside your workspace folder.`);
    } catch (e) { setError(explain(e)); }
  };

  /** `{ path, line, column }` as view params (at open and on later hand-offs): open the file there. */
  const openParams = (params: unknown) => {
    const p = params as { path?: unknown; line?: unknown; column?: unknown; draft?: unknown; review?: unknown } | null | undefined;
    if (p?.draft) { openDraft(p.draft); return; }
    if (p?.review !== undefined) { void showReview(p.review).catch((e) => setError(`Review not shown: ${e instanceof Error ? e.message : String(e)}`)); return; }
    if (typeof p?.path === "string" && p.path) void openFile(p.path, { line: wholeNumber(p.line), column: wholeNumber(p.column) }).catch(() => {});
  };

  /** A change the Agent proposed (review.ts): shown read-only, once per id; refused for another workspace or project. */
  const showReview = async (input: unknown): Promise<{ opened: true; path: string; review: "shown" | "duplicate" }> => {
    const parsed = parseReview(input);
    if ("error" in parsed) throw new Error(parsed.error);
    const r = parsed.review;
    const wrong = wrongProject(r, { workspace: wsRef.current, project: mini.context?.project });
    if (wrong) throw new Error(wrong);
    const { duplicate } = reviews.current.add(r);
    setReview(r); // a duplicate shows the same single panel again (it may have been closed)
    void openFile(r.path).catch(() => {}); // a new file has nothing to open; the diff still shows
    return { opened: true, path: r.path, review: duplicate ? "duplicate" : "shown" };
  };

  // ------------------------------------------------------------------ find in files
  const openFind = () => {
    const v = view.current, m = v?.state.selection.main;
    const picked = v && m && !m.empty && activeRef.current && modeRef.current === "edit" ? v.state.sliceDoc(m.from, m.to) : "";
    setQuick(false);
    setFind(picked && picked.length <= 100 && !picked.includes("\n") ? picked : lastQuery.current);
  };

  const runSearch = (query: string, opts: SearchOptions, cancelled: () => boolean) => searchWorkspace(query, opts, {
    // The Files app narrows the search to the files that contain the text; anything but a plain answer falls back to scanning here.
    remote: async (q) => {
      const r = await mini.invoke("files.search.v1", { query: q, maxDepth: 8, byteBudget: 5_000_000 });
      if (r.status !== "ok") return null;
      const out = r.output as { results?: { path?: unknown; kind?: unknown }[]; truncated?: unknown } | null;
      if (!Array.isArray(out?.results)) return null;
      return { paths: out.results.filter((x) => x.kind === "file" && typeof x.path === "string").map((x) => x.path as string), truncated: !!out.truncated };
    },
    walk: async () => {
      const w = walked.current, ws = wsRef.current;
      if (w && w.ws === ws && Date.now() - w.at < WALK_TTL_MS) return w.data;
      const data = await walkFiles();
      walked.current = { at: Date.now(), ws, data };
      return data;
    },
    read: (path) => fsx.read(path),
    buffers: new Map(tabsRef.current.filter((t) => t.kind === "text").flatMap((t) => { const st = stateOf(t.path); return st ? [[t.path, st.doc.toString()] as [string, string]] : []; })),
  }, cancelled);

  const pickResult = (t: ResultTarget) => { void openFile(t.path, { line: t.line, column: t.column }).catch(() => {}); };

  // ------------------------------------------------------------------ ask agent
  const openLink = (url: string) => { void mini.intents.send({ intent: "open.url", data: { url } }).then((r) => { if (!r.ok && r.status === "error" && r.error) mini.ui.toast(r.error.message); }).catch(() => {}); };

  /** Without an app that takes `ask.agent`: run the agent directly and show its answer here. */
  const askDirect = async (kind: AskKind, s: CodeSelection, why: string) => {
    const mine = ++askSeq.current;
    const title = `${ASK_KINDS.find((k) => k.kind === kind)!.label} ${lineRange(s.startLine, s.endLine)} of ${basename(s.path)}`;
    setAnswer({ title });
    try {
      const out = await mini.call<{ text?: string }>("agent.ask.v1", { prompt: askPrompt(kind, s) });
      if (askSeq.current === mine) setAnswer({ title, text: out?.text?.trim() || "The agent finished without an answer." });
    } catch {
      if (askSeq.current !== mine) return;
      setAnswer(null);
      setError(`Could not ask the agent: ${why}`);
    }
  };

  const ask = async (kind: AskKind) => {
    setAskMenu(null);
    const v = view.current, t = tabsRef.current.find((x) => x.path === activeRef.current);
    if (!v || !t || t.kind !== "text") return;
    const s = selectionOf(v.state, t.path, extname(t.name) || undefined);
    if (!s) { mini.ui.toast("Select the code to ask about first."); return; }
    try {
      const r = await mini.intents.send(askIntent(kind, s));
      if (r.ok || r.status !== "error") { if (r.status === "denied" && r.error) mini.ui.toast(r.error.message); return; }
      await askDirect(kind, s, r.error?.message ?? "No app took the request.");
    } catch (e) { await askDirect(kind, s, explain(e)); }
  };

  /** What the window-level handlers call: always the functions of the latest render. */
  const act = useRef({ openFind, ask, openParams, openFileUrl, openDraft, showReview, restoreTabs });
  act.current = { openFind, ask, openParams, openFileUrl, openDraft, showReview, restoreTabs };

  // ------------------------------------------------------------------ lifecycle
  useEffect(() => {
    // A draft (a selection handed over from another app) needs no folder, so it opens at once; a path opens after the tree loads.
    const launch = mini.view.params;
    // The remembered tabs come back first; a file asked for at launch then lands in front of them.
    if ((launch as { draft?: unknown } | null | undefined)?.draft) { act.current.openParams(launch); void loadDir("").then(() => act.current.restoreTabs(true)); }
    else void loadDir("").then(() => act.current.restoreTabs(false)).then(() => act.current.openParams(launch));
    // Nothing is looked at while hidden; showing the app again catches up on everything missed.
    let hidden = false;
    const offVis = mini.on("visibility", (v) => { hidden = !v; if (v) { void checkExternal(); reloadTree(false); } else { saver.flush(); openTabs.flush(); } });
    const onFocus = () => { if (!hidden) void checkExternal(); };
    const onHide = () => { saver.flush(); openTabs.flush(); };
    window.addEventListener("focus", onFocus);
    window.addEventListener("pagehide", onHide);
    const offCtx = mini.on("context", (ctx) => {
      saver.flush(); // drafts of the workspace being left, under its own key
      openTabs.flush(); // its open tabs too, still addressed to it (expectedWorkspace) before wsRef moves on
      restoring.current = true; // the cleared tab list below belongs to no workspace: keep it from overwriting either one
      contextSeq.current++;
      wsRef.current = ctx?.workspace ?? mini.context.workspace;
      askSeq.current++;
      tabsRef.current.forEach((t) => { states.current.delete(t.path); }); saved.current.clear(); setTabs([]); tabsRef.current = []; activeRef.current = null; setActive(null); setSel(null);
      flights.clear(); // work of the workspace being left must not be shared with the new one
      setDirs({}); setExpanded(new Set()); indexed.current = false; walked.current = null; lastQuery.current = "";
      setFind(null); setQuick(false); setAskMenu(null); setAnswer(null); setCheckpoint(null); setMode("edit");
      setReview(null); reviews.current.clear(); // a review belongs to the workspace it was proposed for
      void loadDir("").then(() => act.current.restoreTabs(false));
    });
    // open.url with a file: URL (CONTRACT § 3.8): open it here when it is inside the workspace folder.
    const offIntent = mini.on("intent", (i) => {
      if (i.intent === "open.url") void act.current.openFileUrl((i.data as { url?: unknown }).url);
      else if (i.intent === "share.text") act.current.openDraft(i.data);
    });
    // New params for a view that is already open (the shell's search, another app's "open at line").
    const offCmd = mini.on("command", (c) => { if (c.name === "view.params") act.current.openParams((c.args as { params?: unknown } | undefined)?.params ?? c.args); });
    const offOpen = mini.handle("editor.open.v1", async (input: { path: string; line?: number; column?: number; review?: unknown }) => {
      if (input.review !== undefined) return act.current.showReview(input.review);
      const path = await openFile(input.path, { line: wholeNumber(input.line), column: wholeNumber(input.column) });
      return { opened: true, path };
    });
    const ro = new ResizeObserver(([e]) => setWidth(e!.contentRect.width));
    if (rootRef.current) ro.observe(rootRef.current);
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return; // the editor's own keymap already handled it (avoids a double save)
      const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
      if (!mod || e.altKey) return;
      if (!e.shiftKey && k === "p") { e.preventDefault(); void openQuick(); }
      else if (!e.shiftKey && k === "s") { e.preventDefault(); void save(); }
      else if (!e.shiftKey && k === "g" && view.current && modeRef.current === "edit") { e.preventDefault(); view.current.focus(); gotoLine(view.current); }
      else if (e.shiftKey && k === "f") { e.preventDefault(); act.current.openFind(); }
      else if (e.shiftKey && (k === "e" || k === "r" || k === "x") && modeRef.current === "edit" && view.current?.hasFocus) { e.preventDefault(); void act.current.ask(k === "e" ? "explain" : k === "r" ? "review" : "fix"); }
    };
    window.addEventListener("keydown", key);
    return () => { saver.flush(); openTabs.flush(); offVis(); offCtx(); offOpen(); offIntent(); offCmd(); ro.disconnect(); window.removeEventListener("focus", onFocus); window.removeEventListener("pagehide", onHide); window.removeEventListener("keydown", key); };
  }, []);

  useEffect(() => { if (compact) setShowTree(false); else setShowTree(true); }, [compact]);

  const tab = tabs.find((t) => t.path === active);
  const isText = !!tab && tab.kind === "text";
  const isMd = isText && isMarkdownPath(tab.name);
  const shown: Mode = !isText ? "edit" : mode === "preview" && !isMd ? "edit" : mode;
  const showEditor = isText && shown === "edit";

  useEffect(() => {
    try { mini.ui?.setTitle?.(tab ? `${tab.name}${tab.dirty ? " •" : ""}` : "Editor", tab ? `Editor · ${tab.draft ? tab.name : tab.path}` : undefined); } catch { /* not hosted */ }
  }, [tab?.path, tab?.name, tab?.dirty]);
  useEffect(() => { const v = view.current; if (v) requestAnimationFrame(() => v.requestMeasure()); }, [showTree, compact, active, shown]);

  // The editor is hidden in the other modes, so the buffer cannot change while they show: read it when they open.
  const bufferText = useMemo(() => (isText && shown !== "edit" ? stateOf(tab.path)?.doc.toString() ?? "" : ""), [shown, active, rev, isText]);
  const preview = useMemo(() => (shown === "preview" ? renderMarkdown(bufferText, { onLink: openLink }) : []), [shown, bufferText]);
  const unsaved = useMemo(() => (shown === "diff" && tab ? collapse(diffLines(saved.current.get(tab.path)?.toString() ?? "", bufferText)) : []), [shown, bufferText, active]);

  // "Last checkpoint": the Files app keeps a copy of a file before it is overwritten there; its diff is against the file on disk.
  useEffect(() => {
    if (shown !== "diff" || diffBase !== "checkpoint" || !tab) return;
    const path = tab.path;
    let live = true;
    setCheckpoint({ path, loading: true });
    void (async () => {
      try {
        const list = await mini.call<{ checkpoints?: { id: string; label?: string; createdAt?: number }[] }>("files.checkpoint.list.v1", { path, limit: 1 });
        const cp = list?.checkpoints?.[0];
        if (!cp) { if (live) setCheckpoint({ path, none: true }); return; }
        const d = await mini.call<{ diff?: string }>("files.checkpoint.diff.v1", { id: cp.id });
        const parsed = parseUnified(d?.diff ?? "");
        if (live) setCheckpoint({ path, rows: collapse(parsed.rows), ...(parsed.note ? { note: parsed.note } : {}), label: `${cp.label || "Checkpoint"}${cp.createdAt ? `, ${clock(cp.createdAt)}` : ""}` });
      } catch (e) { if (live) setCheckpoint({ path, error: explain(e) }); }
    })();
    return () => { live = false; };
  }, [shown, diffBase, active, tab?.mtime]);

  const dirtyPaths = useMemo(() => new Set(tabs.filter((t) => t.dirty).map((t) => t.path)), [tabs]);
  const dirtyTab = tab?.dirty;
  const closingName = tabs.find((t) => t.path === confirmClose)?.name ?? "file";
  const crumbs = tab ? (tab.draft ? [tab.name] : tab.path.split("/")) : [];
  const cp = checkpoint && tab && checkpoint.path === tab.path ? checkpoint : null;
  const diffRows = diffBase === "saved" ? unsaved : cp && "rows" in cp ? cp.rows : [];
  const stats = diffStats(diffRows);
  const modes: { value: Mode; label: string }[] = [{ value: "edit", label: "Edit" }, ...(isMd ? [{ value: "preview" as Mode, label: "Preview" }] : []), { value: "diff", label: "Diff" }];
  // Hosted, the shell already shows the Editor's icon and name, so the path bar keeps only the file path and actions.
  const shell = inShell();

  return (
    <div ref={rootRef} class={`ed mini-root${compact ? " compact" : ""}${shell ? " in-shell" : ""}`}>
      {(noWorkspace || fatal) && !tab?.draft && <div class="center ed-blocker">{noWorkspace ?
        <Empty icon="folder" title="No workspace folder yet" sub="Editor works on the folder of your current workspace. Set one in Settings › Workspaces, then come back."
          action={<Button kind="primary" onClick={() => mini.ui.openView({ app: "core", view: "settings", params: { section: "workspaces" } })}>Open Workspace settings</Button>} /> :
        <Empty icon="warn" title="Editor can't open your files" sub={fatal!} action={<Button icon="refresh" onClick={() => { setFatal(null); void loadDir(""); }}>Try again</Button>} />}</div>}
      {showTree && (
        <aside class="tree-col" aria-label="File explorer" data-mini-region="file-tree" data-mini-region-label="File explorer">
          <div class="tree-head" data-mini-region="file-tree/header" data-mini-region-label="Explorer header"><span class="grow">Files</span>
            <IconButton icon="plus" label="New file" onClick={() => setNewFile("")} size={14} />
            <IconButton icon="refresh" label="Refresh files" onClick={refreshTree} size={14} />
          </div>
          {dirs[""]?.entries ? <Tree dirs={dirs} expanded={expanded} active={active} dirty={dirtyPaths} selectedDir={selectedDir} onToggle={toggle} onOpen={(p) => { void openFile(p).catch(() => {}); if (compact) setShowTree(false); }} onSelectDir={setSelectedDir} /> : <div class="tree-note" style={{ padding: 12 }}><Spinner /> Loading files…</div>}
        </aside>
      )}

      <div class="col">
        <div class="phead" data-mini-region="toolbar" data-mini-region-label="Toolbar">
          {compact && <IconButton icon="sidebar" label={showTree ? "Hide files" : "Show files"} onClick={() => setShowTree((s) => !s)} />}
          {!shell && <><Icon name="code" size={14} /><span class="crumb">Editor</span></>}
          {tab && <>{!shell && <span class="crumb">/</span>}<span class="path" title={tab.draft ? tab.name : tab.path}><bdi>{crumbs.join(" › ")}</bdi></span></>}
          {!tab && <span style={{ flex: 1 }} />}
          {dirtyTab && <Button size="sm" kind="primary" onClick={() => void save()} disabled={saving.has(tab!.path)}>{saving.has(tab!.path) ? "Saving…" : "Save"}</Button>}
          {isText && <Segmented label="View" items={modes} value={shown} onChange={setMode} />}
          {showEditor && <IconButton icon="agent" label="Ask Agent about the selection" haspopup="menu" expanded={!!askMenu} color="var(--agent-ink)"
            onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAskMenu((m) => (m ? null : { x: Math.max(8, r.right - 250), y: r.bottom + 6 })); }} />}
          <IconButton icon="filter" label="Find in files (⇧⌘F)" onClick={openFind} />
          <IconButton icon="search" label="Quick open (⌘P)" onClick={() => void openQuick()} />
        </div>

        {tabs.length > 0 && (
          <div class="tabs" role="tablist" aria-label="Open files" data-mini-region="tabs" data-mini-region-label="Open files">
            {tabs.map((t) => (
              <div key={t.path} class="tab" role="tab" aria-selected={t.path === active} title={t.draft ? t.name : t.path}>
                <button type="button" class="name" onClick={() => activate(t.path)}><Icon name="file" size={12} />{t.name}{t.dirty && <span class="dirty" aria-label="Unsaved changes" />}</button>
                <button type="button" class="x" aria-label={`Close ${t.name}`} onClick={() => closeTab(t.path)}><Icon name="x" size={10} /></button>
              </div>
            ))}
          </div>
        )}

        {error && <div style={{ padding: "8px 12px 0" }}><ErrorNote error={error} /></div>}
        {review && <div style={{ maxHeight: "50%", overflow: "auto", flexShrink: 0 }}><ReviewPanel review={review} onOpenFile={() => void openFile(review.path).catch((e) => setError(String(e)))} onClose={() => setReview(null)} /></div>}
        {tab?.sourceUrl && <div class="ext"><Icon name="link" size={14} /><span style={{ minWidth: 0, overflowWrap: "anywhere" }}>Source: <bdi>{tab.sourceUrl}</bdi></span></div>}
        {tab?.external && (
          <div class="ext" role="alert"><Icon name="warn" size={14} /><span style={{ flex: 1 }}>{tab.name} changed on disk while you have unsaved edits.</span>
            <Button size="sm" onClick={() => void reload(tab.path)}>Load disk version</Button><Button size="sm" kind="ghost" onClick={() => patchTab(tab.path, { external: false })}>Keep mine</Button></div>
        )}
        {tab?.restored !== undefined && tab.dirty && !tab.external && (
          <div class="ext draft" role="status"><Icon name="history" size={14} /><span style={{ flex: 1 }}>Restored unsaved draft from {clock(tab.restored)}. The file on disk is unchanged until you save.</span>
            <Button size="sm" onClick={() => { setDiffBase("saved"); setMode("diff"); }}>See changes</Button>
            <Button size="sm" onClick={() => void reload(tab.path)}>Discard draft</Button>
            <Button size="sm" kind="ghost" onClick={() => patchTab(tab.path, { restored: undefined })}>Keep</Button></div>
        )}

        <div class="body" data-mini-region="editor-area" data-mini-region-label="Editor area">
          <div ref={host} class={`cm-host${showEditor ? "" : " off"}`} data-mini-region="off" />
          {tab && tab.kind !== "text" && <div class="center"><Empty icon="file" title={tab.name} sub={tab.note} /></div>}
          {!tab && (
            <div class="center"><div class="welcome">
              <span class="welcome-icon" aria-hidden="true"><Icon name="code" size={20} /></span>
              <h2 class="welcome-t">{tabs.length ? "Select a tab" : "Open a file"}</h2>
              <p class="welcome-s">Pick a file from the sidebar, press ⌘P to jump by name, or ⇧⌘F to find in files.</p>
              <div class="welcome-a">
                <button type="button" class="ed-btn" onClick={() => void openQuick()}><Icon name="search" size={13} />Quick open <Kbd>⌘P</Kbd></button>
                <button type="button" class="ed-btn" onClick={() => setNewFile("")}><Icon name="plus" size={13} />New file</button>
              </div>
            </div></div>
          )}

          {tab && shown === "preview" && (
            <div class="pane">
              <div class="pane-body" role="region" aria-label={`Preview of ${tab.name}`} tabIndex={0}>
                {bufferText.trim() ? <div class="md">{preview}</div> : <div class="center"><Empty icon="doc" title="Nothing to preview" sub="This file is empty." /></div>}
              </div>
            </div>
          )}

          {tab && shown === "diff" && (
            <div class="pane">
              <div class="pane-bar">
                <Segmented label="Compare with" items={[{ value: "saved", label: "Unsaved changes" }, { value: "checkpoint", label: "Last checkpoint" }]} value={diffBase} onChange={setDiffBase} />
                <span class="what">{diffBase === "saved" ? "Saved file → your edits" : cp && "rows" in cp ? `${cp.label} → file on disk` : ""}</span>
                <span class="grow" />
                {diffRows.length > 0 && <span class="num"><span class="add">+{stats.added}</span> <span class="del">−{stats.removed}</span></span>}
              </div>
              <div class="pane-body">
                {diffBase === "saved" ? (
                  unsaved.length ? <DiffView rows={unsaved} label={`Unsaved changes in ${tab.name}`} /> : <div class="center"><Empty icon="check" title="No unsaved changes" sub={`${tab.name} matches the saved file.`} /></div>
                ) : !cp || "loading" in cp ? <div class="center"><Spinner /></div>
                  : "error" in cp ? <div class="center"><Empty icon="warn" title="Can't compare with a checkpoint" sub={`Checkpoints are kept by the Files app. ${cp.error}`} /></div>
                  : "none" in cp ? <div class="center"><Empty icon="history" title="No checkpoint yet" sub={`Files keeps a checkpoint of ${tab.name} before it is overwritten there.`} /></div>
                  : cp.rows.length ? <DiffView rows={cp.rows} note={cp.note} label={`Changes to ${tab.name} since the last checkpoint`} />
                  : <div class="center"><Empty icon="check" title="No changes since the checkpoint" sub={cp.note ?? `${tab.name} on disk matches ${cp.label}.`} /></div>}
              </div>
            </div>
          )}

          {showEditor && sel && !quick && find === null && (
            <div class="sel-actions" role="toolbar" aria-label="Ask Agent about the selection" data-mini-region="selection-actions" data-mini-region-label="Selection actions">
              <Icon name="agent" size={13} /><span class="what">{sel.from === sel.to ? `Line ${sel.from}` : `Lines ${sel.from}–${sel.to}`}</span>
              {ASK_KINDS.map((k) => <Button key={k.kind} size="sm" kind="ghost" title={k.hint} onClick={() => void ask(k.kind)}>{k.label}</Button>)}
            </div>
          )}

          {quick && <QuickOpen files={index.files} open={tabs.map((t) => t.path)} truncated={index.truncated} loading={index.loading} onPick={(p) => void openFile(p).catch(() => {})} onClose={() => { setQuick(false); view.current?.focus(); }} />}
          {find !== null && <FindInFiles initial={find} run={runSearch} onQuery={(q) => { lastQuery.current = q; }} onPick={pickResult} onClose={() => { setFind(null); view.current?.focus(); }} />}
        </div>

        <div class="status" role="status" data-mini-region="status-bar" data-mini-region-label="Status bar">
          {showEditor ? <><span class="sb num">Ln {pos.line}, Col {pos.col}</span><span class="sb">{tab.lang ? LANG_LABEL[tab.lang] : "Plain text"}</span><span class="sb">UTF-8</span></> : isText ? <span class="sb">{shown === "diff" ? "Diff" : "Preview"} · read-only</span> : <span class="sb">{tabs.length} open</span>}
          <span class="grow" />
          {tab && isText && (dirtyTab ? <span class="sb unsaved">Unsaved · draft kept · <Kbd>⌘S</Kbd></span> : <span class="sb saved"><Icon name="check" size={11} />Saved</span>)}
        </div>
      </div>

      {askMenu && (
        <Popover x={askMenu.x} y={askMenu.y} width={250} label="Ask Agent" onClose={() => setAskMenu(null)}>
          <MenuItem icon="info" agent shortcut="⇧⌘E" sub="What this code does" onClick={() => void ask("explain")}>Explain</MenuItem>
          <MenuItem icon="eye" agent shortcut="⇧⌘R" sub="Bugs, risks and improvements" onClick={() => void ask("review")}>Review</MenuItem>
          <MenuItem icon="wand" agent shortcut="⇧⌘X" sub="Find what is wrong and correct it" onClick={() => void ask("fix")}>Fix</MenuItem>
        </Popover>
      )}
      {answer && (
        <Dialog title={answer.title} sub="Answered by Mini's agent" width={620} onClose={() => { askSeq.current++; setAnswer(null); }}
          footer={<Button kind="primary" onClick={() => { askSeq.current++; setAnswer(null); }}>{answer.text === undefined ? "Stop waiting" : "Done"}</Button>}>
          {answer.text === undefined ? <div class="asking" role="status"><Spinner /> Asking the agent…</div> : <div class="md answer">{renderMarkdown(answer.text, { onLink: openLink })}</div>}
        </Dialog>
      )}
      {newFile !== null && (
        <Dialog title="New file" sub={selectedDir ? `in ${selectedDir}/` : "in the workspace folder"} width={400} onClose={() => setNewFile(null)}
          footer={<><Button onClick={() => setNewFile(null)}>Cancel</Button><Button kind="primary" onClick={() => void createFile()} disabled={!newFile.trim()}>Create</Button></>}>
          <Field label="File name" value={newFile} onInput={setNewFile} placeholder="notes.md or src/lib.rs" onEnter={() => void createFile()} />
        </Dialog>
      )}
      {saveAs && (
        <Dialog title="Save draft to workspace" sub="Choose a new file name. Existing files will not be replaced." width={420} onClose={() => { if (!creating) setSaveAs(null); }}
          footer={<><Button disabled={creating} onClick={() => setSaveAs(null)}>Cancel</Button><Button kind="primary" disabled={creating || !saveAs.name.trim()} onClick={() => void saveDraft()}>{creating ? "Saving…" : "Save draft"}</Button></>}>
          <Field label="File name" value={saveAs.name} onInput={(name) => setSaveAs({ ...saveAs, name })} placeholder="notes.md or src/snippet.ts" onEnter={() => void saveDraft()} />
          {error && <ErrorNote error={error} />}
        </Dialog>
      )}
      {confirmClose && (
        <Dialog title={`Save changes to ${closingName}?`} sub="Your edits will be lost if you don't save them." width={420} onClose={() => setConfirmClose(null)}
          footer={<><Button kind="danger" onClick={() => { const p = confirmClose; setConfirmClose(null); doClose(p); }}>Don't save</Button><Button onClick={() => setConfirmClose(null)}>Cancel</Button>
            <Button kind="primary" onClick={() => { const p = confirmClose; setConfirmClose(null); void (async () => { if (activeRef.current !== p) activate(p); if (await save(true)) doClose(p); })(); }}>Save</Button></>}>
          <span class="muted">{closingName}</span>
        </Dialog>
      )}
    </div>
  );
}
