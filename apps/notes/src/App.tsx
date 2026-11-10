import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Badge, Button, Dialog, Empty, ErrorNote, Field, Icon, IconButton, IconSwapButton, RewindScrubber, Segmented, Skeleton, Spinner, Kbd, ago } from "@mini/kit";
import { api, explain } from "./api";
import { CURRENT_REVISION, NoteView, RevisionView, SearchHit, backlinksFor, buildAgentActionPrompt, extractActionItems, findNoteByTitle, hasTag, previewOf, revisionTimeline, sortNotes, tagCounts, titleOf, toggleTaskLine, words } from "./core";
import { Markdown } from "./markdown";

/** `trash` is a note in Trash, shown read-only until it is restored. */
type Sel = { kind: "none" } | { kind: "new" } | { kind: "note"; id: string } | { kind: "trash"; id: string };
type Mode = "write" | "split" | "preview";
const MODES: { value: Mode; label: string }[] = [{ value: "write", label: "Write" }, { value: "split", label: "Split" }, { value: "preview", label: "Preview" }];
const UNDO = "Undo";
const WS_CHANGED = "Workspace changed; return to the original workspace to save.";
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
  const [mode, setMode] = useState<Mode>("write");
  const [tag, setTag] = useState<string | null>(null);
  const [scope, setScope] = useState<"notes" | "trash">("notes");
  const [trash, setTrash] = useState<NoteView[] | null>(null);
  const [confirmPurge, setConfirmPurge] = useState<{ id: string; title: string } | "all" | null>(null);
  const [purging, setPurging] = useState(false);
  const [createLink, setCreateLink] = useState<string | null>(null);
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
  const draftRef = useRef(draft); draftRef.current = draft;
  /** The note the "Undo" in the last delete toast brings back. */
  const lastTrashed = useRef<{ id: string; ws: string | undefined } | null>(null);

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

  /** What is in Trash. Quiet in the background (the count is a nicety); `loud` when the person opened Trash and is waiting. */
  const loadTrash = useCallback(async (loud = false) => {
    const ws = workspace.current;
    try {
      const list = await api.trash();
      if (ws !== workspace.current || ws !== mini.context?.workspace) return;
      if (!Array.isArray(list)) throw new Error("Trash could not be read.");
      setTrash(list);
    } catch (e) { if (ws === workspace.current && ws === mini.context?.workspace) { if (loud) setError(explain(e)); setTrash((c) => c ?? (loud ? [] : c)); } }
  }, []);

  // ---- saving: one serialized queue; the first keystroke of a new note creates it
  const runSave = useCallback(() => {
    chain.current = chain.current.then(async () => {
      if (workspace.current !== mini.context?.workspace) { setSave("error"); setSaveErr(WS_CHANGED); return false; }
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
        if (workspace.current !== mini.context?.workspace) { setSave("error"); setSaveErr(WS_CHANGED); return false; }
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
    void load(); void loadTrash();
    applyParams(mini.view.params);
    const offCtx = mini.on("context", (context) => {
      setCtx(context);
      if (workspace.current === mini.context?.workspace) return;
      navigation.current++;
      window.clearTimeout(timer.current);
      if (pending.current !== null || saving.current) { setSave("error"); setSaveErr(WS_CHANGED); return; }
      workspace.current = mini.context?.workspace;
      setNotes(null); setError(null); setTrash(null); setScope("notes"); setTag(null); setConfirmPurge(null); setCreateLink(null); lastTrashed.current = null;
      selRef.current = { kind: "none" }; setSel({ kind: "none" }); setDraft(""); setQuery(""); setHits(null); setConfirmDelete(false); void load(); void loadTrash();
    });
    const offVis = mini.on("visibility", (v) => { if (v) { void load(); void loadTrash(); } else void flush(); });
    const onFocus = () => { void load(); void loadTrash(); };
    const onHide = () => { void flush(); };
    window.addEventListener("focus", onFocus); window.addEventListener("pagehide", onHide);
    const offSet = mini.on("settings", () => setNotes((c) => (c ? sortNotes(c, sortSetting()) : c)));
    // A later hand-off (a Dashboard widget, the sidebar) to the open view: `command view.params {noteId}`.
    // The "Undo" on the toast shown after a delete comes back the same way, as `command toast.action`.
    const offParams = mini.on("command", ({ name, args }) => {
      if (name === "view.params") applyParams(args);
      else if (name === "toast.action" && (args as { action?: unknown } | undefined)?.action === UNDO) void acts.current.undoDelete();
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

  /** View params (CONTRACT § 5): `{ noteId }` opens a note, `{ tag }` filters by a #tag, `{ query }` searches, `{ trash: true }` opens Trash, `{ mode }` picks Write / Split / Preview. */
  function applyParams(p: unknown) {
    if (!p || typeof p !== "object") return;
    const a = p as { noteId?: unknown; tag?: unknown; query?: unknown; trash?: unknown; mode?: unknown };
    if (a.mode === "write" || a.mode === "split" || a.mode === "preview") setMode(a.mode);
    if (typeof a.tag === "string") { setScope("notes"); setTag(a.tag.replace(/^#/, "").trim().toLowerCase().slice(0, 80) || null); }
    if (typeof a.query === "string") { setScope("notes"); setQuery(a.query.slice(0, 200)); }
    if (a.trash === true) void acts.current.openTrash();
    if (typeof a.noteId === "string") void openNote(a.noteId);
  }

  useEffect(() => { mini.ui.setTitle("Notes", notes ? `${notes.length} ${notes.length === 1 ? "note" : "notes"}` : undefined); }, [notes?.length]);

  // ---- search (through notes.search.v1)
  useEffect(() => {
    if (!query.trim()) { setHits(null); return; }
    setHits(null);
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
    setScope("notes"); setMode((m) => (m === "preview" ? "write" : m));
    setTimeout(() => taRef.current?.focus(), 0);
    return true;
  };
  const back = async () => { const ws = workspace.current; const nav = ++navigation.current; if (!await flush() || nav !== navigation.current || ws !== workspace.current || ws !== mini.context?.workspace) return false; setSel({ kind: "none" }); selRef.current = { kind: "none" }; return true; };

  // Top-bar actions (AK17): "New note" and "Search" in the strip run these through the UI-handled actions below.
  const acts = useRef({ startNew, back, openTrash: async () => {}, undoDelete: async () => {} });
  useEffect(() => {
    const offNew = mini.handle("notes.new.v1", async () => ({ started: await acts.current.startNew() }));
    const offFind = mini.handle("notes.search.open.v1", async () => {
      if (selRef.current.kind !== "none" && !await acts.current.back()) return { focused: false };
      setScope("notes");
      setTimeout(() => { const f = rootRef.current?.querySelector<HTMLInputElement>(".list-head input"); f?.focus(); f?.select(); }, 0);
      return { focused: true };
    });
    return () => { offNew(); offFind(); };
  }, []);

  const notesRef = useRef(notes); notesRef.current = notes;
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
    if (workspace.current !== mini.context?.workspace) { setSave("error"); setSaveErr(WS_CHANGED); return; }
    const ws = workspace.current;
    const id = sel.id;
    deletingRef.current = { id, ws }; setDeleting(id);
    navigation.current++;
    setConfirmDelete(false);
    if (!await flush()) return;
    try {
      if (!await flush()) return;
      const gone = notesRef.current?.find((n) => n.id === id);
      await api.remove(id, ws);
      if (ws !== workspace.current || ws !== mini.context?.workspace) return;
      listVersion.current++;
      setNotes((c) => (c ?? []).filter((n) => n.id !== id));
      // It is in Trash now, not gone: show it there and let the toast take the delete back.
      if (gone) setTrash((c) => [{ ...gone, trashedAt: Date.now() }, ...(c ?? []).filter((n) => n.id !== id)]);
      lastTrashed.current = { id, ws };
      if (selRef.current.kind === "note" && selRef.current.id === id) {
        pending.current = null;
        setSel({ kind: "none" }); selRef.current = { kind: "none" }; setDraft("");
      }
      mini.ui.toast("Note moved to Trash", UNDO);
    } catch (e) { setError(explain(e)); if (selRef.current.kind === "note" && selRef.current.id === id && pending.current !== null) { setSave("error"); setSaveErr(explain(e)); } }
    finally { deletingRef.current = null; setDeleting(null); }
  };

  // ---- trash: deleted notes wait here until they are restored or deleted for good
  const openTrash = useCallback(async () => { setScope("trash"); setTag(null); await loadTrash(true); }, [loadTrash]);
  const closeTrash = () => {
    setScope("notes");
    if (selRef.current.kind === "trash") { selRef.current = { kind: "none" }; setSel({ kind: "none" }); setDraft(""); }
  };
  const openTrashed = async (n: NoteView) => {
    const ws = workspace.current;
    const nav = ++navigation.current;
    if (!await flush() || nav !== navigation.current || ws !== workspace.current || ws !== mini.context?.workspace) return;
    pending.current = null; setSave("idle"); setSaveErr(null); setDraft("");
    const s: Sel = { kind: "trash", id: n.id }; selRef.current = s; setSel(s);
  };
  const restoreNote = async (id: string) => {
    const ws = workspace.current;
    if (ws !== mini.context?.workspace) { setError(WS_CHANGED); return; }
    try {
      const note = await api.restore(id, ws);
      if (ws !== workspace.current || ws !== mini.context?.workspace) return;
      upsert(note);
      setTrash((c) => (c ? c.filter((n) => n.id !== id) : c));
      if (lastTrashed.current?.id === id) lastTrashed.current = null;
      // Show it again when nothing else is open (or it was being looked at in Trash); never over a note being written.
      const s = selRef.current;
      if (s.kind === "none" || (s.kind === "trash" && s.id === id)) {
        navigation.current++;
        pending.current = null; setSave("idle"); setSaveErr(null); setDraft(note.text);
        const next: Sel = { kind: "note", id }; selRef.current = next; setSel(next); setScope("notes");
      }
      mini.ui.toast("Note restored");
    } catch (e) { setError(explain(e)); }
  };
  const undoDelete = async () => {
    const last = lastTrashed.current;
    if (!last || last.ws !== workspace.current || last.ws !== mini.context?.workspace) return;
    lastTrashed.current = null;
    await restoreNote(last.id);
  };
  const purge = async (target: { id: string } | "all") => {
    const ws = workspace.current;
    setConfirmPurge(null);
    if (purging) return;
    if (ws !== mini.context?.workspace) { setError(WS_CHANGED); return; }
    const ids = target === "all" ? (trash ?? []).map((n) => n.id) : [target.id];
    const gone: string[] = [];
    setPurging(true);
    try {
      for (const id of ids) { await api.remove(id, ws, true); gone.push(id); }
      if (ws === workspace.current) mini.ui.toast(target === "all" ? "Trash emptied" : "Note deleted permanently");
    } catch (e) { if (ws === workspace.current) setError(explain(e)); }
    finally {
      setPurging(false);
      if (ws === workspace.current) {
        setTrash((c) => (c ? c.filter((n) => !gone.includes(n.id)) : c));
        if (lastTrashed.current && gone.includes(lastTrashed.current.id)) lastTrashed.current = null;
        const s = selRef.current;
        if (s.kind === "trash" && gone.includes(s.id)) { selRef.current = { kind: "none" }; setSel({ kind: "none" }); }
      }
    }
  };
  acts.current = { startNew, back, openTrash, undoDelete };

  // ---- preview: ticking a box rewrites exactly that line and saves; [[links]] open (or offer to create) a note
  const toggleTask = (line: number, checked: boolean) => {
    const next = toggleTaskLine(draftRef.current, line, checked);
    if (next === draftRef.current) return;
    draftRef.current = next;
    onInput(next);
    void flush();
  };
  const hasNote = useCallback((title: string) => !!findNoteByTitle(notesRef.current ?? [], title), []);
  const followLink = (title: string) => {
    const target = findNoteByTitle(notesRef.current ?? [], title);
    if (target) void openNote(target.id); else setCreateLink(title);
  };
  const createLinked = async () => {
    const title = createLink;
    setCreateLink(null);
    if (!title) return;
    const ws = workspace.current;
    const nav = ++navigation.current;
    if (!await flush() || nav !== navigation.current || ws !== workspace.current || ws !== mini.context?.workspace) return;
    try {
      const r = await api.create(`${title}\n\n`, false, ws);
      if (ws !== workspace.current || ws !== mini.context?.workspace) return;
      upsert(r.note);
      if (nav !== navigation.current) return;
      pending.current = null; setSave("idle"); setSaveErr(null); setDraft(r.note.text);
      const s: Sel = { kind: "note", id: r.id }; selRef.current = s; setSel(s);
      setMode((m) => (m === "preview" ? "write" : m));
      setTimeout(() => { const ta = taRef.current; if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } }, 0);
    } catch (e) { setError(explain(e)); }
  };
  const pickTag = (t: string) => { setScope("notes"); setTag((cur) => (cur === t ? null : t)); if (compact && selRef.current.kind !== "none") void back(); };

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
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "e" && (sel.kind === "note" || sel.kind === "new")) { e.preventDefault(); setMode((m) => (m === "write" ? "preview" : "write")); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  const inTrash = scope === "trash";
  const tags = useMemo(() => {
    const all = tagCounts(notes ?? []);
    return tag && !all.some((t) => t.tag === tag) ? [{ tag, count: 0 }, ...all] : all;
  }, [notes, tag]);
  const shown: (NoteView & { snippet?: string })[] | null = useMemo(() => {
    const base: (NoteView & { snippet?: string })[] | null = inTrash ? trash : query.trim() ? hits : notes;
    return base && tag && !inTrash ? base.filter((n) => hasTag(n, tag)) : base;
  }, [inTrash, trash, query, hits, notes, tag]);
  const sections = useMemo(() => {
    const list = shown ?? [];
    if (query.trim() || inTrash) return [{ label: "", items: list }];
    const pinned = list.filter((n) => n.pinned);
    const rest = list.filter((n) => !n.pinned);
    return [{ label: pinned.length && rest.length ? "Pinned" : "", items: pinned }, { label: pinned.length ? "Notes" : "", items: rest }].filter((s) => s.items.length);
  }, [shown, query, inTrash]);

  const trashed = sel.kind === "trash" ? trash?.find((n) => n.id === sel.id) : undefined;
  const draftTitle = titleOf(draft);
  const backlinks = useMemo(() => (selId && notes ? backlinksFor({ id: selId, text: draftTitle }, notes) : []), [selId, notes, draftTitle]);
  const locked = sel.kind === "note" && sel.id === deleting && deletingRef.current?.ws === workspace.current;

  const actionItems = useMemo(() => extractActionItems(draft), [draft]);
  const handOff = () => {
    mini.ui.openView({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { prompt: buildAgentActionPrompt(titleOf(draft), actionItems, ctx), send: false, source: "notes" } });
    mini.ui.toast("Sent action items to the Agent. Review the prompt, then send it.");
  };

  const editing = sel.kind !== "none";
  const showList = !compact || !editing;
  const showEditor = !compact || editing;
  const writable = sel.kind === "note" || sel.kind === "new";
  const showWrite = mode !== "preview";
  const showPreview = mode !== "write";
  const trashCount = trash?.length ?? 0;

  return (
    <div ref={rootRef} class={`notes mini-root${compact ? " compact" : ""}`}>
      {showList && (
        <section class="list" aria-label="Notes list">
          {inTrash ? (
            <div class="list-head trash-head">
              <IconButton icon="left" label="Show all notes" onClick={closeTrash} />
              <span class="grow trash-title"><Icon name="trash" size={13} /> Trash</span>
              <Button size="sm" kind="danger" onClick={() => setConfirmPurge("all")} disabled={!trashCount || purging}>Empty Trash</Button>
            </div>
          ) : (
            <div class="list-head">
              <div class="grow">
                <Field value={query} onInput={setQuery} placeholder="Search notes" icon="search" />
              </div>
              <IconButton icon="plus" label="New note" onClick={startNew} />
            </div>
          )}
          {!inTrash && tags.length > 0 && (
            <div class="tags" role="group" aria-label="Filter by tag">
              {tags.map((t) => (
                <button key={t.tag} type="button" class={`chip tag-pill${tag === t.tag ? " on" : ""}`} aria-pressed={tag === t.tag} onClick={() => pickTag(t.tag)}>
                  #{t.tag}{t.count > 0 && <span class="num tag-n">{t.count}</span>}
                </button>
              ))}
              {tag && <button type="button" class="chip tag-clear" onClick={() => setTag(null)}><Icon name="x" size={10} /> Clear filter</button>}
            </div>
          )}
          {error && <div class="pad"><ErrorNote error={error} /><div style={{ marginTop: 8 }}><Button size="sm" icon="refresh" onClick={() => { setError(null); void load(); void loadTrash(inTrash); }}>Try again</Button></div></div>}
          <div class="scroll">
            {shown === null || notes === null ? (
              <div class="skel" aria-busy="true" aria-label="Loading notes">{[0, 1, 2, 3].map((i) => <div key={i}><Skeleton width={i % 2 ? "70%" : "55%"} height={11} /><div style={{ height: 6 }} /><Skeleton height={9} /></div>)}</div>
            ) : inTrash && shown.length === 0 ? (
              <Empty icon="trash" title="Trash is empty" sub="Deleted notes wait here until you restore them or delete them for good." />
            ) : !inTrash && notes.length === 0 && !error ? (
              <Empty icon="note" title="No notes yet" sub="Capture a thought, a link or a to-do. Notes stay on this device, and your agent can read them." action={<Button kind="primary" icon="plus" onClick={startNew}>New note</Button>} />
            ) : shown.length === 0 && query.trim() && !error ? (
              <Empty icon="search" title="No matches" sub={tag ? `Nothing tagged #${tag} has “${query.trim()}”.` : `Nothing in your notes has “${query.trim()}”.`} />
            ) : shown.length === 0 && tag && !error ? (
              <Empty icon="tag" title={`No notes tagged #${tag}`} sub="Write the tag anywhere in a note to file it here." action={<Button size="sm" onClick={() => setTag(null)}>Show all notes</Button>} />
            ) : (
              sections.map((s) => (
                <div key={s.label || "all"}>
                  {s.label && <div class="sec">{s.label}</div>}
                  {s.items.map((n) => (
                    <button key={n.id} type="button" class="item" aria-current={(sel.kind === "note" || sel.kind === "trash") && sel.id === n.id} onClick={() => (inTrash ? openTrashed(n) : select(n))}>
                      <div class="top">
                        <span class="title"><Highlight text={n.title} query={inTrash ? "" : query} /></span>
                        {n.pinned && <span aria-label="Pinned" style={{ color: "var(--agent)", display: "flex" }}><Icon name="pin" size={11} /></span>}
                        <span class="when">{inTrash ? `deleted ${ago(n.trashedAt ?? n.updatedAt)}` : ago(n.updatedAt)}</span>
                      </div>
                      <div class="sub"><Highlight text={("snippet" in n && n.snippet ? n.snippet : previewOf(n.text)) || "No additional text"} query={inTrash ? "" : query} /></div>
                    </button>
                  ))}
                </div>
              ))
            )}
          </div>
          {!inTrash && (
            <div class="list-foot">
              <button type="button" class="btn sm ghost trash-open" onClick={() => void openTrash()}>
                <Icon name="trash" size={13} />Trash{trashCount > 0 && <Badge>{trashCount}</Badge>}
              </button>
            </div>
          )}
        </section>
      )}

      {showEditor && (
        <section class="editor" aria-label={sel.kind === "trash" ? "Deleted note" : "Note editor"}>
          {sel.kind === "trash" ? (
            <>
              <div class="bar">
                {compact && <IconButton icon="left" label="Back to notes" onClick={back} />}
                <span class="grow">{trashed?.title ?? "Deleted note"}</span>
                <Button size="sm" icon="history" onClick={() => void restoreNote(sel.id)} disabled={!trashed || purging}>Restore</Button>
                <Button size="sm" kind="danger" icon="trash" onClick={() => trashed && setConfirmPurge({ id: trashed.id, title: trashed.title })} disabled={!trashed || purging}>Delete permanently</Button>
              </div>
              {trashed ? (
                <div class="preview solo" role="document" aria-label={`Deleted note: ${trashed.title}`} tabIndex={0}><Markdown text={trashed.text} readOnly /></div>
              ) : <div class="center"><span class="muted">This note is no longer in Trash.</span></div>}
              <div class="foot" role="status"><Icon name="trash" size={11} /> In Trash{trashed?.trashedAt ? ` · deleted ${ago(trashed.trashedAt)}` : ""} · read only</div>
            </>
          ) : !editing ? (
            <div class="center">{inTrash ? <span class="muted">Pick a deleted note to look at it, restore it, or delete it for good.</span> : notes && notes.length > 0 ? <Empty icon="note" title="Select a note" sub="Pick a note on the left, or start a new one." action={<Button icon="plus" onClick={startNew}>New note <Kbd>⌘N</Kbd></Button>} /> : <span class="muted">Press <Kbd>⌘N</Kbd> to start a note</span>}</div>
          ) : (
            <>
              {compact && error && <div class="pad"><ErrorNote error={error} /><Button size="sm" onClick={() => setError(null)}>Dismiss</Button></div>}
              <div class="bar">
                {compact && <IconButton icon="left" label="Back to notes" onClick={back} />}
                <span class="grow">{draftTitle}</span>
                <Segmented items={MODES} value={mode} onChange={setMode} label="Editor mode" />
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
                <div class={`panes mode-${mode}`}>
                  {showWrite && <textarea ref={taRef} class="body" aria-label="Note text" value={draft} disabled={locked} placeholder="Start writing. The first line becomes the title." spellcheck onInput={(e) => onInput((e.target as HTMLTextAreaElement).value)} onBlur={() => void flush()} />}
                  {showPreview && (
                    <div class={`preview${showWrite ? "" : " solo"}`} role="document" aria-label="Note preview" tabIndex={0}>
                      <Markdown text={draft} onToggleTask={writable && !locked ? toggleTask : undefined} onWikiLink={followLink} onTag={pickTag} hasNote={hasNote} readOnly={locked} />
                    </div>
                  )}
                </div>
              )}
              {!previewing && backlinks.length > 0 && (
                <nav class="backlinks" aria-label="Linked from">
                  <span class="backlinks-label"><Icon name="link" size={11} /> Linked from</span>
                  {backlinks.map((n) => <button key={n.id} type="button" class="chip backlink" title={`Open “${n.title}”`} onClick={() => void openNote(n.id)}>{n.title}</button>)}
                </nav>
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
          <span class="muted">It moves to Trash, where you can restore it or delete it for good.</span>
        </Dialog>
      )}
      {confirmPurge && (
        <Dialog title={confirmPurge === "all" ? "Empty Trash?" : "Delete permanently?"} sub={confirmPurge === "all" ? `${trashCount} ${trashCount === 1 ? "note" : "notes"}` : confirmPurge.title} width={380} onClose={() => setConfirmPurge(null)}
          footer={<><Button onClick={() => setConfirmPurge(null)}>Cancel</Button><Button kind="danger" icon="trash" onClick={() => void purge(confirmPurge)}>{confirmPurge === "all" ? "Empty Trash" : "Delete permanently"}</Button></>}>
          <span class="muted">{confirmPurge === "all" ? "Every note in Trash and its history" : "This note and its history"} will be removed from this device and cannot be recovered.</span>
        </Dialog>
      )}
      {createLink && (
        <Dialog title="Create this note?" sub={createLink} width={380} onClose={() => setCreateLink(null)}
          footer={<><Button onClick={() => setCreateLink(null)}>Cancel</Button><Button kind="primary" icon="plus" onClick={() => void createLinked()}>Create note</Button></>}>
          <span class="muted">No note is titled “{createLink}” yet.</span>
        </Dialog>
      )}
    </div>
  );
}
