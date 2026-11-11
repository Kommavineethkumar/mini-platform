import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Dialog, Empty, ErrorNote, Field, Icon, IconButton, IconSwapButton, RewindScrubber, Skeleton, Spinner, Kbd, ago } from "@mini/kit";
import { api, explain } from "./api";
import { CURRENT_REVISION, NoteView, RevisionView, SearchHit, buildAgentActionPrompt, extractActionItems, previewOf, revisionTimeline, sortNotes, titleOf, words } from "./core";

type Sel = { kind: "none" } | { kind: "new" } | { kind: "note"; id: string };
type SaveState = "idle" | "saving" | "saved" | "error";

const sortSetting = (): "recent" | "title" => (mini.settings.sort === "title" ? "title" : "recent");
const wordCount = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0);

function copyText(text: string, ta: HTMLTextAreaElement | null): Promise<void> {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text).catch(() => legacyCopy(ta));
  return legacyCopy(ta);
}
function legacyCopy(ta: HTMLTextAreaElement | null): Promise<void> {
  if (!ta) return Promise.reject(new Error("nothing to copy"));
  ta.select();
  return document.execCommand("copy") ? Promise.resolve() : Promise.reject(new Error("copy blocked"));
}

function Highlight({ text, query }: { text: string; query: string }) {
  const ws = words(query);
  if (!ws.length) return <>{text}</>;
  const re = new RegExp(`(${ws.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return <>{text.split(re).map((p, i) => (i % 2 ? <mark>{p}</mark> : p))}</>;
}

export function App() {
  const [notes, setNotes] = useState<NoteView[] | null>(null);
  const [ctx, setCtx] = useState(mini.context);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<Sel>({ kind: "none" });
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [save, setSave] = useState<SaveState>("idle");
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [width, setWidth] = useState(9999);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [revisions, setRevisions] = useState<RevisionView[] | null>(null);
  const [revSel, setRevSel] = useState(CURRENT_REVISION);
  const [restoring, setRestoring] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const compact = width < 560 || mini.view.slot === "sidebar-panel";

  // Refs mirror state so the serialized save queue always sees the latest values.
  const selRef = useRef(sel); selRef.current = sel;
  const pending = useRef<string | null>(null);
  const timer = useRef<number>();
  const chain = useRef<Promise<boolean>>(Promise.resolve(true));
  const workspace = useRef(mini.context?.workspace);
  const saving = useRef(false);
  const navigation = useRef(0);
  const listVersion = useRef(0);
  const listRequest = useRef(0);
  const deletingRef = useRef<{ id: string; ws: string | undefined } | null>(null);

  const upsert = useCallback((n: NoteView) => { listVersion.current++; setNotes((cur) => sortNotes([...(cur ?? []).filter((x) => x.id !== n.id), n], sortSetting())); }, []);

  const load = useCallback(async function reload() {
    const ws = mini.context?.workspace;
    const request = ++listRequest.current, version = listVersion.current;
    try {
      const result = await api.list();
      if (request !== listRequest.current || ws !== mini.context?.workspace || ws !== workspace.current) return;
      if (version !== listVersion.current) { void reload(); return; }
      listVersion.current++; setNotes(sortNotes(result, sortSetting())); setError(null);
    } catch (e) { if (request === listRequest.current && ws === mini.context?.workspace && ws === workspace.current) { setError(explain(e)); setNotes((c) => c ?? []); } }
  }, []);

  // ---- saving: one serialized queue; the first keystroke of a new note creates it
  const runSave = useCallback(() => {
    chain.current = chain.current.then(async () => {
      if (workspace.current !== mini.context?.workspace) { setSave("error"); setSaveErr("Workspace changed; return to the original workspace to save."); return false; }
      const text = pending.current;
      if (text === null) { setSave("saved"); setSaveErr(null); return true; }
      pending.current = null;
      saving.current = true;
      setSave("saving");
      try {
        const s = selRef.current;
        if (s.kind === "note") upsert(await api.update(s.id, { text }, workspace.current));
        else if (s.kind === "new") {
          if (!text.trim()) { setSave("idle"); return true; }
          const r = await api.create(text, false, workspace.current);
          upsert(r.note);
          const next: Sel = { kind: "note", id: r.id };
          selRef.current = next; setSel(next);
        }
        if (workspace.current !== mini.context?.workspace) { setSave("error"); setSaveErr("Workspace changed; return to the original workspace to save."); return false; }
        setSave("saved"); setSaveErr(null); return true;
      } catch (e) { pending.current ??= text; setSave("error"); setSaveErr(explain(e)); return false; }
      finally { saving.current = false; }
    });
    return chain.current;
  }, [upsert]);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    do { if (!await runSave()) return false; } while (pending.current !== null);
    return true;
  }, [runSave]);
  const onInput = (text: string) => {
    navigation.current++;
    setDraft(text); pending.current = text; setSave("idle");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(runSave, 700);
  };

  // ---- boot + external changes
  useEffect(() => {
    void load();
    const id = (mini.view.params as { noteId?: string } | undefined)?.noteId;
    if (id) void openNote(id);
    const offCtx = mini.on("context", (context) => {
      setCtx(context);
      if (workspace.current === mini.context?.workspace) return;
      navigation.current++;
      window.clearTimeout(timer.current);
      if (pending.current !== null || saving.current) { setSave("error"); setSaveErr("Workspace changed; return to the original workspace to save."); return; }
      workspace.current = mini.context?.workspace;
      setNotes(null); setError(null);
      selRef.current = { kind: "none" }; setSel({ kind: "none" }); setDraft(""); setQuery(""); setHits(null); setConfirmDelete(false); void load();
    });
    const offVis = mini.on("visibility", (v) => { if (v) void load(); else void flush(); });
    const onFocus = () => { void load(); };
    const onHide = () => { void flush(); };
    window.addEventListener("focus", onFocus); window.addEventListener("pagehide", onHide);
    const offSet = mini.on("settings", () => setNotes((c) => (c ? sortNotes(c, sortSetting()) : c)));
    // A later hand-off (a Dashboard widget, the sidebar) to the open view: `command view.params {noteId}`.
    const offParams = mini.on("command", ({ name, args }) => {
      const id = name === "view.params" ? (args as { noteId?: unknown } | undefined)?.noteId : undefined;
      if (typeof id === "string") void openNote(id);
    });
    // Pinned notes in Mini's sidebar: clicking one opens it here; "Unpin" from its menu unpins it.
    const offSbOpen = mini.sidebar?.on("activate", async ({ id }) => ({ opened: await openNote(id) })) ?? (() => {});
    const offSbAct = mini.sidebar?.on("action", async ({ id, action }) => {
      if (action !== "unpin") return { done: false };
      try { upsert(await api.update(id, { pinned: false }, mini.context?.workspace)); } catch (e) { setError(explain(e)); return { done: false }; }
      return { done: true };
    }) ?? (() => {});
    const ro = new ResizeObserver(([e]) => setWidth(e!.contentRect.width));
    if (rootRef.current) ro.observe(rootRef.current);
    return () => { offCtx(); offVis(); offSet(); offParams(); offSbOpen(); offSbAct(); ro.disconnect(); window.removeEventListener("focus", onFocus); window.removeEventListener("pagehide", onHide); };
  }, []);

  useEffect(() => { mini.ui.setTitle("Notes", notes ? `${notes.length} ${notes.length === 1 ? "note" : "notes"}` : undefined); }, [notes?.length]);

  // ---- search (through notes.search.v1)
  useEffect(() => {
    if (!query.trim()) { setHits(null); return; }
    let live = true;
    setHits(null);
    const t = setTimeout(() => { api.search(query).then((h) => live && setHits(h)).catch((e) => { if (live) { setHits([]); setError(explain(e)); } }); }, 160);
    return () => { live = false; clearTimeout(t); };
  }, [query, notes]);

  // ---- navigation
  const openNote = useCallback(async (id: string) => {
    const ws = workspace.current;
    if (deletingRef.current?.id === id && deletingRef.current.ws === ws) return false;
    const nav = ++navigation.current;
    if (!await flush()) return false;
    if (nav !== navigation.current) return false;
    let n: NoteView | undefined;
    let version: number;
    do {
      version = listVersion.current;
      try { n = (await api.list()).find((x) => x.id === id); }
      catch (e) {
        if (nav === navigation.current && ws === workspace.current && ws === mini.context?.workspace) setError(explain(e));
        return false;
      }
      if (nav !== navigation.current || ws !== workspace.current || ws !== mini.context?.workspace) return false;
    } while (version !== listVersion.current);
    if (!n) { setError("That note no longer exists."); return false; }
    upsert(n);
    pending.current = null; setSave("idle"); setSaveErr(null);
    setDraft(n.text); const s: Sel = { kind: "note", id }; selRef.current = s; setSel(s); return true;
  }, [flush, upsert]);

  const renderedWorkspace = workspace.current;
  const select = async (n: NoteView) => {
    if (renderedWorkspace !== workspace.current || renderedWorkspace !== mini.context?.workspace) return;
    if (deletingRef.current?.id === n.id && deletingRef.current.ws === renderedWorkspace) return;
    if (sel.kind === "note" && sel.id === n.id) return;
    await openNote(n.id);
  };
  const startNew = async () => {
    const ws = workspace.current;
    const nav = ++navigation.current;
    if (!await flush()) return false;
    if (nav !== navigation.current || ws !== workspace.current || ws !== mini.context?.workspace) return false;
    pending.current = null; setSave("idle"); setSaveErr(null); setQuery(""); setHits(null);
    setDraft(""); const s: Sel = { kind: "new" }; selRef.current = s; setSel(s);
    setTimeout(() => taRef.current?.focus(), 0);
    return true;
  };
  const back = async () => { const ws = workspace.current; const nav = ++navigation.current; if (!await flush() || nav !== navigation.current || ws !== workspace.current || ws !== mini.context?.workspace) return false; setSel({ kind: "none" }); selRef.current = { kind: "none" }; return true; };

  // Top-bar actions (AK17): "New note" and "Search" in the strip run these through the UI-handled actions below.
  const acts = useRef({ startNew, back });
  acts.current = { startNew, back };
  useEffect(() => {
    const offNew = mini.handle("notes.new.v1", async () => ({ started: await acts.current.startNew() }));
    const offFind = mini.handle("notes.search.open.v1", async () => {
      if (selRef.current.kind !== "none" && !await acts.current.back()) return { focused: false };
      setTimeout(() => { const f = rootRef.current?.querySelector<HTMLInputElement>(".list-head input"); f?.focus(); f?.select(); }, 0);
      return { focused: true };
    });
    return () => { offNew(); offFind(); };
  }, []);

  const current = sel.kind === "note" ? notes?.find((n) => n.id === sel.id) : undefined;
  const togglePin = async () => {
    if (!current) return;
    const ws = workspace.current;
    if (!await flush()) return;
    if (ws !== workspace.current || ws !== mini.context?.workspace) return;
    try { const note = await api.update(current.id, { pinned: !current.pinned }, ws); if (ws === workspace.current && ws === mini.context?.workspace) upsert(note); } catch (e) { setError(explain(e)); }
  };
  const remove = async () => {
    if (sel.kind !== "note" || deletingRef.current) return;
    if (workspace.current !== mini.context?.workspace) { setSave("error"); setSaveErr("Workspace changed; return to the original workspace to save."); return; }
    const ws = workspace.current;
    const id = sel.id;
    deletingRef.current = { id, ws }; setDeleting(id);
    navigation.current++;
    setConfirmDelete(false);
    try {
      if (!await flush()) return;
      await api.remove(id, ws);
      if (ws !== workspace.current || ws !== mini.context?.workspace) return;
      listVersion.current++;
      setNotes((c) => (c ?? []).filter((n) => n.id !== id));
      if (selRef.current.kind === "note" && selRef.current.id === id) {
        pending.current = null;
        setSel({ kind: "none" }); selRef.current = { kind: "none" }; setDraft("");
      }
      mini.ui.toast("Note deleted");
    } catch (e) { setError(explain(e)); if (selRef.current.kind === "note" && selRef.current.id === id && pending.current !== null) { setSave("error"); setSaveErr(explain(e)); } }
    finally { deletingRef.current = null; setDeleting(null); }
  };
  const copy = async () => {
    try { await copyText(draft, taRef.current); return true; } catch { mini.ui.toast("Could not copy"); return false; }
  };

  // ---- history: earlier versions of the open note (kept by the worker on save), stepped through with the RewindScrubber
  const selId = sel.kind === "note" ? sel.id : null;
  const loadRevisions = useCallback(async (id: string) => {
    const ws = workspace.current;
    try {
      const list = await api.revisions(id);
      if (ws !== workspace.current || selRef.current.kind !== "note" || selRef.current.id !== id) return;
      setRevisions(list);
    } catch (e) { if (ws === workspace.current) { setRevisions((c) => c ?? []); setError(explain(e)); } }
  }, []);
  useEffect(() => { setHistoryOpen(false); setRevisions(null); setRevSel(CURRENT_REVISION); }, [selId, sel.kind]);
  // a save while the panel is open may have set a version aside: show it
  useEffect(() => { if (historyOpen && save === "saved" && selId) void loadRevisions(selId); }, [save, historyOpen, selId]);
  const toggleHistory = async () => {
    if (historyOpen) { setHistoryOpen(false); setRevSel(CURRENT_REVISION); return; }
    if (!selId) return;
    const ws = workspace.current;
    setHistoryOpen(true); setRevSel(CURRENT_REVISION);
    if (!await flush() || ws !== workspace.current) return;
    await loadRevisions(selId);
  };
  const restoreRevision = async (revisionId: string) => {
    if (!current || revisionId === CURRENT_REVISION || restoring) return;
    const ws = workspace.current;
    const id = current.id;
    setRestoring(true);
    try {
      // unsaved typing is saved first, so it becomes a version that can be brought back too
      if (!await flush()) return;
      if (ws !== workspace.current || ws !== mini.context?.workspace || selRef.current.kind !== "note" || selRef.current.id !== id) return;
      const note = await api.restoreRevision(id, revisionId, ws);
      if (ws !== workspace.current || ws !== mini.context?.workspace) return;
      upsert(note);
      if (selRef.current.kind === "note" && selRef.current.id === id && pending.current === null) {
        setDraft(note.text); setSave("saved"); setSaveErr(null);
      }
      setRevSel(CURRENT_REVISION);
      await loadRevisions(id);
      mini.ui.toast("Earlier version restored");
    } catch (e) { setError(explain(e)); }
    finally { setRestoring(false); }
  };
  const timeline = useMemo(() => revisionTimeline(revisions ?? [], { text: draft, updatedAt: current?.updatedAt ?? Date.now() }), [revisions, draft, current?.updatedAt]);
  const previewing = historyOpen ? revisions?.find((r) => r.id === revSel) : undefined;

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") { e.preventDefault(); void startNew(); }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void flush(); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  const shown: (NoteView & { snippet?: string })[] | null = query.trim() ? hits : notes;
  const sections = useMemo(() => {
    const list = shown ?? [];
    if (query.trim()) return [{ label: "", items: list }];
    const pinned = list.filter((n) => n.pinned);
    const rest = list.filter((n) => !n.pinned);
    return [{ label: pinned.length && rest.length ? "Pinned" : "", items: pinned }, { label: pinned.length ? "Notes" : "", items: rest }].filter((s) => s.items.length);
  }, [shown, query]);

  const actionItems = useMemo(() => extractActionItems(draft), [draft]);
  const handOff = () => {
    mini.ui.openView({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { prompt: buildAgentActionPrompt(titleOf(draft), actionItems, ctx), send: false, source: "notes" } });
    mini.ui.toast("Sent action items to the Agent. Review the prompt, then send it.");
  };

  const editing = sel.kind !== "none";
  const showList = !compact || !editing;
  const showEditor = !compact || editing;

  return (
    <div ref={rootRef} class={`notes mini-root${compact ? " compact" : ""}`}>
      {showList && (
        <section class="list" aria-label="Notes list">
          <div class="list-head">
            <div class="grow">
              <Field value={query} onInput={setQuery} placeholder="Search notes" icon="search" />
            </div>
            <IconButton icon="plus" label="New note" onClick={startNew} />
          </div>
          {error && <div class="pad"><ErrorNote error={error} /><div style={{ marginTop: 8 }}><Button size="sm" icon="refresh" onClick={() => { setError(null); void load(); }}>Try again</Button></div></div>}
          <div class="scroll">
            {shown === null || notes === null ? (
              <div class="skel" aria-busy="true" aria-label="Loading notes">{[0, 1, 2, 3].map((i) => <div key={i}><Skeleton width={i % 2 ? "70%" : "55%"} height={11} /><div style={{ height: 6 }} /><Skeleton height={9} /></div>)}</div>
            ) : notes.length === 0 && !error ? (
              <Empty icon="note" title="No notes yet" sub="Capture a thought, a link or a to-do. Notes stay on this device, and your agent can read them." action={<Button kind="primary" icon="plus" onClick={startNew}>New note</Button>} />
            ) : shown.length === 0 && query.trim() && !error ? (
              <Empty icon="search" title="No matches" sub={`Nothing in your notes has “${query.trim()}”.`} />
            ) : (
              sections.map((s) => (
                <div key={s.label || "all"}>
                  {s.label && <div class="sec">{s.label}</div>}
                  {s.items.map((n) => (
                    <button key={n.id} type="button" class="item" aria-current={sel.kind === "note" && sel.id === n.id} onClick={() => select(n)}>
                      <div class="top">
                        <span class="title"><Highlight text={n.title} query={query} /></span>
                        {n.pinned && <span aria-label="Pinned" style={{ color: "var(--agent)", display: "flex" }}><Icon name="pin" size={11} /></span>}
                        <span class="when">{ago(n.updatedAt)}</span>
                      </div>
                      <div class="sub"><Highlight text={("snippet" in n && n.snippet ? n.snippet : previewOf(n.text)) || "No additional text"} query={query} /></div>
                    </button>
                  ))}
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {showEditor && (
        <section class="editor" aria-label="Note editor">
          {!editing ? (
            <div class="center">{notes && notes.length > 0 ? <Empty icon="note" title="Select a note" sub="Pick a note on the left, or start a new one." action={<Button icon="plus" onClick={startNew}>New note <Kbd>⌘N</Kbd></Button>} /> : <span class="muted">Press <Kbd>⌘N</Kbd> to start a note</span>}</div>
          ) : (
            <>
              {compact && error && <div class="pad"><ErrorNote error={error} /><Button size="sm" onClick={() => setError(null)}>Dismiss</Button></div>}
              <div class="bar">
                {compact && <IconButton icon="left" label="Back to notes" onClick={back} />}
                <span class="grow">{titleOf(draft)}</span>
                <IconButton icon="pin" label={current?.pinned ? "Unpin note" : "Pin note"} active={!!current?.pinned} color={current?.pinned ? "var(--agent)" : undefined} onClick={togglePin} disabled={!current || (deleting === current.id && deletingRef.current?.ws === workspace.current)} />
                <button type="button" class={`btn sm ghost hist-toggle${historyOpen ? " on" : ""}`} aria-pressed={historyOpen} aria-controls="note-history" onClick={() => void toggleHistory()} disabled={!current}>
                  <Icon name="history" size={13} />History
                </button>
                <IconSwapButton icon="copy" activeIcon="check" label="Copy note Markdown" activeLabel="Copied note Markdown" onClick={copy} disabled={!draft} />
                <IconButton icon="trash" label="Delete note" onClick={() => setConfirmDelete(true)} disabled={!current || deleting !== null} />
              </div>
              {(actionItems.length > 0 || ctx?.account) && (
                <div class="collaboration">
                  {actionItems.length > 0 && <><span class="num">{actionItems.length} open {actionItems.length === 1 ? "item" : "items"}</span><Button size="sm" onClick={handOff} disabled={workspace.current !== ctx?.workspace}>Hand off items</Button></>}
                  <Button size="sm" onClick={() => mini.ui.openView({ app: "dev.mini.teamboard", view: "main" })}>Open board</Button>
                </div>
              )}
              {historyOpen && (
                <div class="history" id="note-history" aria-label="Note history">
                  {revisions === null ? <div class="history-load"><Spinner /> Loading earlier versions…</div>
                    : revisions.length === 0 ? <div class="history-empty"><Icon name="history" size={13} /> No earlier versions yet. Notes keeps one each time you come back and change this note, up to 10.</div>
                    : <RewindScrubber items={timeline} value={revSel} onChange={setRevSel} onRestore={(id) => void restoreRevision(id)} label="Note versions" restoreLabel={restoring ? "Restoring…" : "Restore"} />}
                </div>
              )}
              {previewing ? (
                <div class="body rev-preview" role="document" aria-label={`Earlier version: ${previewing.title}`} tabIndex={0}>{previewing.text}</div>
              ) : (
              <textarea ref={taRef} class="body" aria-label="Note text" value={draft} disabled={sel.kind === "note" && sel.id === deleting && deletingRef.current?.ws === workspace.current} placeholder="Start writing. The first line becomes the title." spellcheck onInput={(e) => onInput((e.target as HTMLTextAreaElement).value)} onBlur={() => void flush()} />
              )}
              <div class="foot" role="status">
                {save === "saving" && <><Spinner /> Saving…</>}
                {save === "saved" && <><Icon name="check" size={11} /> Saved</>}
                {save === "error" && <span class="err">Not saved: {saveErr} <button type="button" class="btn sm" onClick={() => void flush()}>Retry</button></span>}
                {previewing && <><Icon name="history" size={11} /> Previewing a version from {ago(previewing.at)} · read only</>}
                {!previewing && save === "idle" && current && <>Last edited · {ago(current.updatedAt)}</>}
                <span style={{ flex: 1 }} />
                <span class="num">{wordCount(draft)} words</span>
              </div>
            </>
          )}
        </section>
      )}

      {confirmDelete && current && (
        <Dialog title="Delete this note?" sub={current.title} width={380} onClose={() => setConfirmDelete(false)}
          footer={<><Button onClick={() => setConfirmDelete(false)}>Cancel</Button><Button kind="danger" icon="trash" onClick={remove}>Delete</Button></>}>
          <span class="muted">It will be removed from this device and cannot be recovered.</span>
        </Dialog>
      )}
    </div>
  );
}
