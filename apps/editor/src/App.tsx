import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { EditorSelection, EditorState, Text, Transaction } from "@codemirror/state";
import { gotoLine } from "@codemirror/search";
import { EditorView } from "@codemirror/view";
import { mini } from "@mini/sdk";
import { Button, Dialog, Empty, ErrorNote, Field, Icon, IconButton, Kbd, Spinner } from "@mini/kit";
import { baseExtensions, langCompartment } from "./cm";
import { explain, fsx, indexFiles, isNoWorkspace } from "./files";
import { loadLang } from "./lang";
import { LANG_LABEL, Lang, MAX_OPEN_BYTES, WORKSPACE, basename, dirname, fileUrlPath, join, langOf, looksBinary, relCandidates, relPath, toHostPath } from "./paths";
import { QuickOpen } from "./QuickOpen";
import { DirState, Tree } from "./Tree";

interface Tab { path: string; name: string; lang: Lang; dirty: boolean; mtime: number; kind: "text" | "binary" | "large"; note?: string; external?: boolean; draft?: boolean; sourceUrl?: string }
type Pos = { line?: number; column?: number };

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
  const [index, setIndex] = useState<{ files: string[]; truncated: boolean; loading: boolean }>({ files: [], truncated: false, loading: false });
  const [newFile, setNewFile] = useState<string | null>(null);
  const [saveAs, setSaveAs] = useState<{ path: string; name: string; closeAfter: boolean } | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirmClose, setConfirmClose] = useState<string | null>(null);
  const [pos, setPos] = useState({ line: 1, col: 1 });
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [width, setWidth] = useState(9999);
  const [showTree, setShowTree] = useState(true);
  const compact = width < 640;

  const host = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const states = useRef(new Map<string, EditorState>());
  const saved = useRef(new Map<string, Text>());
  const tabsRef = useRef<Tab[]>([]); tabsRef.current = tabs;
  const activeRef = useRef<string | null>(null);
  const indexed = useRef(false);
  const saves = useRef(new Map<string, Promise<boolean>>());

  const patchTab = useCallback((path: string, patch: Partial<Tab>) => setTabs((ts) => ts.map((t) => (t.path === path ? { ...t, ...patch } : t))), []);

  // ------------------------------------------------------------------ editor view
  const cbs = useRef({
    onChange: (v: EditorView) => {
      const p = activeRef.current; if (!p) return;
      const dirty = !saved.current.has(p) || !v.state.doc.eq(saved.current.get(p)!);
      const t = tabsRef.current.find((x) => x.path === p);
      if (t && t.dirty !== dirty) patchTab(p, { dirty });
    },
    onSelection: (v: EditorView) => { const h = v.state.selection.main.head; const l = v.state.doc.lineAt(h); setPos({ line: l.number, col: h - l.from + 1 }); },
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
    activeRef.current = path; setActive(path);
    const v = view.current;
    if (!path || !v) return;
    const st = states.current.get(path);
    if (st) {
      v.setState(st);
      if (at?.line) {
        const ln = v.state.doc.line(Math.min(Math.max(1, at.line), v.state.doc.lines));
        const head = Math.min(ln.to, ln.from + Math.max(0, (at.column ?? 1) - 1));
        v.dispatch({ selection: EditorSelection.cursor(head), effects: EditorView.scrollIntoView(head, { y: "center" }) });
      }
      requestAnimationFrame(() => v.focus());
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
  const loadDir = useCallback(async (rel: string) => {
    setDirs((d) => ({ ...d, [rel]: { ...d[rel], loading: true } }));
    try {
      const entries = await fsx.list(rel);
      setDirs((d) => ({ ...d, [rel]: { entries } }));
      if (rel === "") { setNoWorkspace(false); setFatal(null); }
    } catch (e) {
      if (rel === "") { if (isNoWorkspace(e)) setNoWorkspace(true); else setFatal(explain(e)); }
      setDirs((d) => ({ ...d, [rel]: { error: explain(e) } }));
    }
  }, []);

  const toggle = useCallback((path: string) => {
    setExpanded((s) => { const n = new Set(s); n.has(path) ? n.delete(path) : n.add(path); return n; });
    setDirs((d) => { if (!d[path]?.entries) void loadDir(path); return d; });
  }, [loadDir]);

  const refreshTree = useCallback(() => { void loadDir(""); expandedRef.current.forEach((p) => void loadDir(p)); indexed.current = false; }, [loadDir]);
  const expandedRef = useRef(expanded); expandedRef.current = expanded;

  // ------------------------------------------------------------------ files
  const openFile = useCallback(async (input: string, at?: Pos): Promise<string> => {
    let path: string;
    try { path = relPath(input); if (!path) throw new Error("That is the workspace folder, not a file."); } catch (e) { setError((e as Error).message); throw e; }
    setQuick(false);
    if (tabsRef.current.some((t) => t.path === path)) { activate(path, at); return path; }
    try {
      const name = basename(path), lang = langOf(name);
      const st = await fsx.stat(path);
      if (st.kind === "dir") throw new Error(`${path} is a folder.`);
      let tab: Tab;
      if (st.size > MAX_OPEN_BYTES) tab = { path, name, lang, dirty: false, mtime: st.mtime, kind: "large", note: `${(st.size / 1048576).toFixed(1)} MB is too large to edit here (limit ${MAX_OPEN_BYTES / 1048576} MB).` };
      else {
        const text = await fsx.read(path);
        if (looksBinary(text)) tab = { path, name, lang, dirty: false, mtime: st.mtime, kind: "binary", note: "This looks like a binary file, so it is not shown." };
        else {
          tab = { path, name, lang, dirty: false, mtime: st.mtime, kind: "text" };
          const s = newState(text, lang, path);
          states.current.set(path, s); saved.current.set(path, s.doc);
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
    } catch (e) { setError(explain(e)); throw e; }
  }, [activate, loadDir]);

  const save = useCallback(async (closeAfter = false) => {
    const p = activeRef.current, v = view.current;
    const t = tabsRef.current.find((x) => x.path === p);
    if (!p || !v || !t || t.kind !== "text") return false;
    if (t.draft) { setSaveAs({ path: p, name: "", closeAfter }); return false; }
    const doc = v.state.doc;
    const previous = saves.current.get(p);
    setError(null);
    let pending!: Promise<boolean>;
    pending = (async () => {
      if (previous) await previous;
      try {
        await fsx.write(p, doc.toString());
        if (!tabsRef.current.some((tab) => tab.path === p)) return false;
        saved.current.set(p, doc);
        const st = await fsx.stat(p).catch(() => null);
        const current = activeRef.current === p ? view.current?.state : states.current.get(p);
        const clean = (current?.doc.eq(doc) ?? false) && saves.current.get(p) === pending;
        patchTab(p, { dirty: !clean, mtime: st?.mtime ?? t.mtime, external: false });
        mini.ui.toast(`Saved ${t.name}`);
        return clean;
      } catch (e) { setError(`Could not save ${t.name}: ${explain(e)}`); return false; }
    })();
    saves.current.set(p, pending);
    setSaving(new Set(saves.current.keys()));
    try { return await pending; } finally {
      if (saves.current.get(p) === pending) saves.current.delete(p);
      setSaving(new Set(saves.current.keys()));
    }
  }, [patchTab]);

  const doClose = useCallback((path: string) => {
    const list = tabsRef.current; const i = list.findIndex((t) => t.path === path);
    if (i < 0) return;
    const next = list.filter((t) => t.path !== path);
    states.current.delete(path); saved.current.delete(path);
    if (activeRef.current === path) { activeRef.current = null; stash(); }
    setTabs(next); tabsRef.current = next;
    if (activeRef.current === null && next.length) activate((next[i] ?? next[i - 1])!.path); else if (!next.length) { activeRef.current = null; setActive(null); }
  }, [activate]);

  const closeTab = (path: string) => { const t = tabsRef.current.find((x) => x.path === path); if (t?.dirty) setConfirmClose(path); else doClose(path); };

  const reload = useCallback(async (path: string) => {
    try {
      const [text, st] = await Promise.all([fsx.read(path), fsx.stat(path)]);
      const cur = states.current.get(path); if (!cur) return;
      const isActive = activeRef.current === path && view.current;
      const base = isActive ? view.current!.state : cur;
      const tr = base.update({ changes: { from: 0, to: base.doc.length, insert: text }, annotations: Transaction.addToHistory.of(false) });
      if (isActive) view.current!.dispatch(tr); else states.current.set(path, tr.state);
      saved.current.set(path, tr.state.doc);
      patchTab(path, { dirty: false, mtime: st.mtime, external: false });
    } catch (e) { setError(explain(e)); }
  }, [patchTab]);

  /** Pick up edits made outside the editor (agent, terminal): reload clean tabs, flag dirty ones. */
  const checkExternal = useCallback(async () => {
    for (const t of tabsRef.current) {
      if (t.kind !== "text" || t.draft) continue;
      try {
        const st = await fsx.stat(t.path);
        if (st.mtime === t.mtime) continue;
        if (t.dirty) patchTab(t.path, { external: true, mtime: st.mtime }); else await reload(t.path);
      } catch { /* deleted or unreadable: leave the tab as is */ }
    }
  }, [patchTab, reload]);

  const openQuick = useCallback(async () => {
    setQuick(true);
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

  // ------------------------------------------------------------------ lifecycle
  useEffect(() => {
    const receiveParams = (params: unknown) => {
      if (!params || typeof params !== "object") return;
      const p = params as { draft?: unknown; path?: string; line?: number };
      if (p.draft) openDraft(p.draft);
      else if (p.path) void openFile(p.path, { line: p.line }).catch(() => {});
    };
    void loadDir("");
    receiveParams(mini.view.params);
    const offParams = mini.on("command", (c) => {
      if (c.name === "view.params") receiveParams((c.args as { params?: unknown } | undefined)?.params ?? c.args);
    });
    const offVis = mini.on("visibility", (v) => { if (v) { void checkExternal(); refreshTree(); } });
    const onFocus = () => { void checkExternal(); };
    window.addEventListener("focus", onFocus);
    const offCtx = mini.on("context", () => { tabsRef.current.forEach((t) => { states.current.delete(t.path); }); saved.current.clear(); setTabs([]); tabsRef.current = []; activeRef.current = null; setActive(null); setDirs({}); setExpanded(new Set()); indexed.current = false; void loadDir(""); });
    // open.url with a file: URL (CONTRACT § 3.8): open it here when it is inside the workspace folder.
    const offIntent = mini.on("intent", (i) => {
      if (i.intent === "open.url") void openFileUrl((i.data as { url?: unknown }).url);
      else if (i.intent === "share.text") openDraft(i.data);
    });
    const offOpen = mini.handle("editor.open.v1", async (input: { path: string; line?: number; column?: number }) => {
      const path = await openFile(input.path, { line: input.line, column: input.column });
      return { opened: true, path };
    });
    const ro = new ResizeObserver(([e]) => setWidth(e!.contentRect.width));
    if (rootRef.current) ro.observe(rootRef.current);
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return; // the editor's own keymap already handled it (avoids a double save)
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.shiftKey && e.key.toLowerCase() === "p") { e.preventDefault(); void openQuick(); }
      else if (mod && !e.shiftKey && e.key.toLowerCase() === "s") { e.preventDefault(); void save(); }
      else if (mod && !e.shiftKey && e.key.toLowerCase() === "g" && view.current) { e.preventDefault(); view.current.focus(); gotoLine(view.current); }
    };
    window.addEventListener("keydown", key);
    return () => { offVis(); offCtx(); offOpen(); offIntent(); offParams(); ro.disconnect(); window.removeEventListener("focus", onFocus); window.removeEventListener("keydown", key); };
  }, []);

  useEffect(() => { if (compact) setShowTree(false); else setShowTree(true); }, [compact]);

  const tab = tabs.find((t) => t.path === active);
  useEffect(() => {
    mini.ui.setTitle(tab ? `${tab.name}${tab.dirty ? " •" : ""}` : "Editor", tab ? `Editor · ${tab.draft ? tab.name : tab.path}` : undefined);
  }, [tab?.path, tab?.name, tab?.dirty]);
  useEffect(() => { const v = view.current; if (v) requestAnimationFrame(() => v.requestMeasure()); }, [showTree, compact, active]);

  const dirtyPaths = useMemo(() => new Set(tabs.filter((t) => t.dirty).map((t) => t.path)), [tabs]);
  const dirtyTab = tab?.dirty;
  const showEditor = !!tab && tab.kind === "text";
  const closingName = tabs.find((t) => t.path === confirmClose)?.name ?? "file";
  const crumbs = tab ? (tab.draft ? [tab.name] : tab.path.split("/")) : [];

  return (
    <div ref={rootRef} class={`ed mini-root${compact ? " compact" : ""}`}>
      {(noWorkspace || fatal) && !tab?.draft && <div class="center ed-blocker">{noWorkspace ?
        <Empty icon="folder" title="No workspace folder yet" sub="Editor works on the folder of your current workspace. Set one in Settings › Workspaces, then come back."
          action={<Button kind="primary" onClick={() => mini.ui.openView({ app: "core", view: "settings", params: { section: "workspaces" } })}>Open Workspace settings</Button>} /> :
        <Empty icon="warn" title="Editor can't open your files" sub={fatal!} action={<Button icon="refresh" onClick={() => { setFatal(null); void loadDir(""); }}>Try again</Button>} />}</div>}
      {showTree && (
        <aside class="tree-col" aria-label="File explorer">
          <div class="tree-head"><span class="grow">Files</span>
            <IconButton icon="plus" label="New file" onClick={() => setNewFile("")} size={14} />
            <IconButton icon="refresh" label="Refresh files" onClick={refreshTree} size={14} />
          </div>
          {dirs[""]?.entries ? <Tree dirs={dirs} expanded={expanded} active={active} dirty={dirtyPaths} selectedDir={selectedDir} onToggle={toggle} onOpen={(p) => { void openFile(p); if (compact) setShowTree(false); }} onSelectDir={setSelectedDir} /> : <div class="tree-note" style={{ padding: 12 }}><Spinner /> Loading files…</div>}
        </aside>
      )}

      <div class="col">
        <div class="phead">
          {compact && <IconButton icon="sidebar" label={showTree ? "Hide files" : "Show files"} onClick={() => setShowTree((s) => !s)} />}
          <Icon name="code" size={14} />
          <span class="crumb">Editor</span>
          {tab && <><span class="crumb">/</span><span class="path" title={tab.draft ? tab.name : tab.path}><bdi>{crumbs.join(" › ")}</bdi></span></>}
          {!tab && <span style={{ flex: 1 }} />}
          {dirtyTab && <Button size="sm" kind="primary" onClick={() => void save()} disabled={saving.has(tab!.path)}>{saving.has(tab!.path) ? "Saving…" : "Save"}</Button>}
          <IconButton icon="search" label="Quick open (⌘P)" onClick={() => void openQuick()} />
        </div>

        {tabs.length > 0 && (
          <div class="tabs" role="tablist" aria-label="Open files">
            {tabs.map((t) => (
              <div key={t.path} class="tab" role="tab" aria-selected={t.path === active} title={t.draft ? t.name : t.path}>
                <button type="button" class="name" onClick={() => activate(t.path)}>{t.name}{t.dirty && <span class="dirty" aria-label="Unsaved changes" />}</button>
                <button type="button" class="x" aria-label={`Close ${t.name}`} onClick={() => closeTab(t.path)}><Icon name="x" size={10} /></button>
              </div>
            ))}
          </div>
        )}

        {error && <div style={{ padding: "8px 12px 0" }}><ErrorNote error={error} /></div>}
        {tab?.sourceUrl && <div class="ext"><Icon name="link" size={14} /><span style={{ minWidth: 0, overflowWrap: "anywhere" }}>Source: <bdi>{tab.sourceUrl}</bdi></span></div>}
        {tab?.external && (
          <div class="ext" role="alert"><Icon name="warn" size={14} /><span style={{ flex: 1 }}>{tab.name} changed on disk while you have unsaved edits.</span>
            <Button size="sm" onClick={() => void reload(tab.path)}>Load disk version</Button><Button size="sm" kind="ghost" onClick={() => patchTab(tab.path, { external: false })}>Keep mine</Button></div>
        )}

        <div class="body">
          <div ref={host} class={`cm-host${showEditor ? "" : " off"}`} />
          {tab && tab.kind !== "text" && <div class="center"><Empty icon="file" title={tab.name} sub={tab.note} /></div>}
          {!tab && (
            <div class="center"><Empty icon="code" title={tabs.length ? "Pick a tab" : "Open a file"} sub="Choose a file in the tree, or press ⌘P to jump to one by name." action={<Button icon="search" onClick={() => void openQuick()}>Quick open <Kbd>⌘P</Kbd></Button>} /></div>
          )}
          {quick && <QuickOpen files={index.files} open={tabs.map((t) => t.path)} truncated={index.truncated} loading={index.loading} onPick={(p) => void openFile(p)} onClose={() => { setQuick(false); view.current?.focus(); }} />}
        </div>

        <div class="status" role="status">
          {showEditor ? <><span class="num">Ln {pos.line}, Col {pos.col}</span><span>{tab.lang ? LANG_LABEL[tab.lang] : "Plain text"}</span></> : <span>{tabs.length} open</span>}
          <span class="grow" />
          {tab && showEditor && (dirtyTab ? <span style={{ color: "var(--agent-ink)" }}>Unsaved · <Kbd>⌘S</Kbd></span> : <span>Saved</span>)}
        </div>
      </div>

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
