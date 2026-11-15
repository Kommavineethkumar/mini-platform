import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type MiniCollab } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { CollabStatusPill, PeerSelection, PresenceStack, useCollabRoom, Button, Dialog, Empty, ErrorNote, Field, Icon, IconButton, IconSwapButton, RewindScrubber, Skeleton, Spinner, Kbd, ago, inShell } from "@mini/kit";
import { api, explain } from "./api";
import { COPY_ROOM, NOTES_ROOM, NOTE_ENTRY_BYTES, arrangeNotes, askWhom, deniedSentence, modeSentence, roomStore, scopeName, validNote, type NotesArrangement, type NotesRoom, type NotesStore } from "./collab";
import { CURRENT_REVISION, Note, NoteView, RevisionView, SearchHit, buildAgentActionPrompt, extractActionItems, previewOf, revisionTimeline, sortNotes, titleOf, words } from "./core";

type Sel = { kind: "none" } | { kind: "new" } | { kind: "note"; id: string };
type SaveState = "idle" | "saving" | "saved" | "error";

const sortSetting = (): "recent" | "title" => (mini.settings.sort === "title" ? "title" : "recent");
/** `mini.collab`, when this Mini has it (an older shell, a headless test and a mock may not). */
const collabApi = (): MiniCollab | undefined => (mini as { collab?: MiniCollab }).collab;
const ROOM_OPTS = { validate: validNote, maxEntryBytes: NOTE_ENTRY_BYTES };
const wordCount = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0);
export const APP_NAME = "Notes";
/** Starters offered by the empty editor: each opens a new note already holding the template (saved like any typing). */
const STARTERS = [
  { label: "Meeting notes", icon: "users", text: "# Meeting notes\n\nAttendees: \n\n## Agenda\n- \n\n## Action items\n- [ ] " },
  { label: "To-do list", icon: "check", text: "# To-do\n\n- [ ] \n- [ ] \n- [ ] " },
  { label: "Daily journal", icon: "edit", text: `# Journal · ${new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" })}\n\n` },
] as const;

/** The shell title band: the open note (the app name as its subtitle), or the app and its note count when nothing is open. */
export function notesTitle(sel: Sel["kind"], draft: string, count: number | undefined): [title: string, subtitle: string | undefined] {
  if (sel === "none") return [APP_NAME, count === undefined ? undefined : `${count} ${count === 1 ? "note" : "notes"}`];
  return [sel === "new" && !draft.trim() ? "New note" : titleOf(draft), APP_NAME];
}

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

  // ---- collaboration: in a team workspace or project the notes live in the room "notes"; a personal workspace keeps the worker actions
  const [scope, setScope] = useState<CollabScope | null>(null);
  const [room, setRoom] = useState<NotesRoom | null>(null);
  const [personalCopy, setPersonalCopy] = useState(false);
  const [noteHidden, setNoteHidden] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pillOpen, setPillOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [said, setSaid] = useState({ polite: "", assertive: "" });
  const store = useRef<NotesStore>(api);
  const roomRef = useRef<NotesRoom | null>(null);
  const teamRoom = useRef<NotesRoom | null>(null);
  const scopeRef = useRef<CollabScope | null>(null);
  const copyRef = useRef(false);
  const connecting = useRef(false);
  const connectGen = useRef(0);
  const deniedAt = useRef(0);
  const rs = useCollabRoom<Note, NotesArrangement, NotesRoom>(room);
  const team = !!scope && scope.kind !== "personal";
  const readOnly = team && !personalCopy && (room ? rs.readOnly : !scope!.capabilities.canWrite);
  const readOnlyRef = useRef(readOnly); readOnlyRef.current = readOnly;

  const announce = useCallback((text: string, assertive = false) => setSaid((c) => (assertive ? { ...c, assertive: text } : { ...c, polite: text })), []);
  /** A blocked write says why once, and nothing else; the same sentence is not repeated for 10 s (design § 7.2). */
  const denied = () => {
    const s = scopeRef.current;
    if (!s || Date.now() - deniedAt.current < 10_000) return;
    deniedAt.current = Date.now();
    announce(deniedSentence(s));
  };
  const sortBy = (): "recent" | "title" => { const s = roomRef.current?.view().arrangement.sort; return s === "title" || s === "recent" ? s : sortSetting(); };
  const order = <T extends Note>(list: T[]): T[] => arrangeNotes(list, roomRef.current?.view().arrangement.pinned, sortBy());
  const use = (r: NotesRoom | null) => { roomRef.current = r; store.current = r ? roomStore(r) : api; setRoom(r); };
  const resetView = () => {
    navigation.current++; listVersion.current++;
    window.clearTimeout(timer.current); pending.current = null;
    setNotes(null); setError(null); setSave("idle"); setSaveErr(null);
    selRef.current = { kind: "none" }; setSel({ kind: "none" }); setDraft(""); setQuery(""); setHits(null); setConfirmDelete(false);
  };

  const upsert = useCallback((n: NoteView) => { listVersion.current++; setNotes((cur) => order([...(cur ?? []).filter((x) => x.id !== n.id), n])); }, []);

  const load = useCallback(async function reload() {
    // A room that is still opening, or one that closed because the scope changed, has nothing to show yet.
    if (connecting.current || roomRef.current?.status === "closed") return;
    const ws = mini.context?.workspace;
    const request = ++listRequest.current, version = listVersion.current;
    try {
      const result = await store.current.list();
      if (request !== listRequest.current || ws !== mini.context?.workspace || ws !== workspace.current) return;
      if (version !== listVersion.current) { void reload(); return; }
      listVersion.current++; setNotes(order(result)); setError(null);
    } catch (e) { if (request === listRequest.current && ws === mini.context?.workspace && ws === workspace.current) { setError(explain(e)); setNotes((c) => c ?? []); } }
  }, []);

  /** Open the room for the current scope (or go back to the worker actions), then list. */
  const connect = useCallback(async () => {
    const c = collabApi();
    if (!c) return load();
    const gen = ++connectGen.current;
    teamRoom.current?.close(); teamRoom.current = null;
    if (copyRef.current) { roomRef.current?.close(); copyRef.current = false; setPersonalCopy(false); }
    use(null);
    let s: CollabScope;
    try { s = c.scope(); } catch { connecting.current = false; return load(); }
    scopeRef.current = s; setScope(s);
    if (s.kind === "personal") { connecting.current = false; return load(); }
    connecting.current = true;
    try {
      const r = await c.room<Note, NotesArrangement>(NOTES_ROOM, ROOM_OPTS);
      if (gen !== connectGen.current) { r.close(); return; }
      scopeRef.current = r.scope; setScope(r.scope);
      if (r.scope.kind === "personal") r.close();
      else { teamRoom.current = r; use(r); }
    } catch (e) {
      if (gen !== connectGen.current) return;
      setError(explain(e));
    }
    connecting.current = false;
    await load();
  }, [load]);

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
        if (s.kind === "note") upsert(await store.current.update(s.id, { text }, workspace.current));
        else if (s.kind === "new") {
          if (!text.trim()) { setSave("idle"); return true; }
          const r = await store.current.create(text, false, workspace.current);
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
    const id = (mini.view.params as { noteId?: string } | undefined)?.noteId;
    if (collabApi()) void connect().then(() => { if (id) void openNote(id); });
    else { void load(); if (id) void openNote(id); }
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
    const offSet = mini.on("settings", () => setNotes((c) => (c ? order(c) : c)));
    // A later hand-off (a Dashboard widget, the sidebar) to the open view: `command view.params {noteId}`.
    const offParams = mini.on("command", ({ name, args }) => {
      const id = name === "view.params" ? (args as { noteId?: unknown } | undefined)?.noteId : undefined;
      if (typeof id === "string") void openNote(id);
    });
    // Pinned notes in Mini's sidebar: clicking one opens it here; "Unpin" from its menu unpins it.
    const offSbOpen = mini.sidebar?.on("activate", async ({ id }) => ({ opened: await openNote(id) })) ?? (() => {});
    const offSbAct = mini.sidebar?.on("action", async ({ id, action }) => {
      if (action !== "unpin") return { done: false };
      if (readOnlyRef.current) { denied(); return { done: false }; }
      try { upsert(await store.current.update(id, { pinned: false }, mini.context?.workspace)); } catch (e) { setError(explain(e)); return { done: false }; }
      return { done: true };
    }) ?? (() => {});
    const ro = new ResizeObserver(([e]) => setWidth(e!.contentRect.width));
    if (rootRef.current) ro.observe(rootRef.current);
    return () => { offCtx(); offVis(); offSet(); offParams(); offSbOpen(); offSbAct(); ro.disconnect(); window.removeEventListener("focus", onFocus); window.removeEventListener("pagehide", onHide); };
  }, []);

  const [docTitle, docSubtitle] = notesTitle(sel.kind, draft, notes?.length);
  useEffect(() => { try { mini.ui?.setTitle?.(docTitle, docSubtitle); } catch { /* not hosted */ } }, [docTitle, docSubtitle]);

  // ---- search (through notes.search.v1)
  useEffect(() => {
    if (!query.trim()) { setHits(null); return; }
    let live = true;
    setHits(null);
    const t = setTimeout(() => { store.current.search(query).then((h) => live && setHits(h)).catch((e) => { if (live) { setHits([]); setError(explain(e)); } }); }, 160);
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
      try { n = (await store.current.list()).find((x) => x.id === id); }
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
    if (readOnlyRef.current) { denied(); return false; }
    const ws = workspace.current;
    const nav = ++navigation.current;
    if (!await flush()) return false;
    if (nav !== navigation.current || ws !== workspace.current || ws !== mini.context?.workspace) return false;
    pending.current = null; setSave("idle"); setSaveErr(null); setQuery(""); setHits(null);
    setDraft(""); const s: Sel = { kind: "new" }; selRef.current = s; setSel(s);
    setTimeout(() => taRef.current?.focus(), 0);
    return true;
  };
  const startFrom = async (text: string) => {
    if (!await startNew()) return;
    onInput(text);
    setTimeout(() => { const ta = taRef.current; if (ta) { ta.focus(); ta.setSelectionRange(text.length, text.length); } }, 0);
  };
  const focusSearch = () => { const f = rootRef.current?.querySelector<HTMLInputElement>(".list-head input"); f?.focus(); f?.select(); };
  const back = async () => { const ws = workspace.current; const nav = ++navigation.current; if (!await flush() || nav !== navigation.current || ws !== workspace.current || ws !== mini.context?.workspace) return false; setSel({ kind: "none" }); selRef.current = { kind: "none" }; return true; };

  // Top-bar actions (AK17): "New note" and "Search" in the strip run these through the UI-handled actions below.
  const acts = useRef({ startNew, back, focusSearch });
  acts.current = { startNew, back, focusSearch };
  useEffect(() => {
    const offNew = mini.handle("notes.new.v1", async () => ({ started: await acts.current.startNew() }));
    const offFind = mini.handle("notes.search.open.v1", async () => {
      if (selRef.current.kind !== "none" && !await acts.current.back()) return { focused: false };
      setTimeout(() => acts.current.focusSearch(), 0);
      return { focused: true };
    });
    return () => { offNew(); offFind(); };
  }, []);

  const current = sel.kind === "note" ? notes?.find((n) => n.id === sel.id) : undefined;
  const togglePin = async () => {
    if (!current) return;
    if (readOnlyRef.current) { denied(); return; }
    const ws = workspace.current;
    if (!await flush()) return;
    if (ws !== workspace.current || ws !== mini.context?.workspace) return;
    try { const note = await store.current.update(current.id, { pinned: !current.pinned }, ws); if (ws === workspace.current && ws === mini.context?.workspace) upsert(note); } catch (e) { setError(explain(e)); }
  };
  const remove = async () => {
    if (sel.kind !== "note" || deletingRef.current) return;
    if (readOnlyRef.current) { setConfirmDelete(false); denied(); return; }
    if (workspace.current !== mini.context?.workspace) { setSave("error"); setSaveErr("Workspace changed; return to the original workspace to save."); return; }
    const ws = workspace.current;
    const id = sel.id;
    deletingRef.current = { id, ws }; setDeleting(id);
    navigation.current++;
    setConfirmDelete(false);
    try {
      if (!await flush()) return;
      await store.current.remove(id, ws);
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

  // ---- collaboration: follow the scope, the room and the people in it
  useEffect(() => {
    const c = collabApi();
    if (!c) return;
    return c.onScope((s) => {
      const cur = scopeRef.current;
      // My personal copy stays open while the shell shows this workspace as personal; only the team's access may change under it.
      if (copyRef.current && cur && s.workspaceId === cur.workspaceId && (s.kind === "personal" || s.key === cur.key)) {
        if (s.kind !== "personal") { scopeRef.current = s; setScope(s); }
        return;
      }
      // Same scope: only the access changed, and the room says so itself.
      if (cur && s.key === cur.key) {
        scopeRef.current = s; setScope(s);
        // Back in the scope whose room closed while typing was held: open it again so the held text can be saved.
        if (s.kind !== "personal" && (!teamRoom.current || teamRoom.current.status === "closed")) void connect();
        return;
      }
      // Unsaved typing is being held for the workspace it belongs to (see the context listener).
      if (workspace.current !== mini.context?.workspace && (pending.current !== null || saving.current)) return;
      const go = () => {
        // The scope and the context change together; whichever arrives first, the list follows the new workspace.
        workspace.current = mini.context?.workspace;
        resetView();
        void connect().then(() => { if (scopeRef.current) announce(modeSentence(scopeRef.current)); });
      };
      // Another workspace with nothing unsaved: there is nothing to flush (a save there would be refused anyway).
      if (workspace.current !== mini.context?.workspace) go();
      else void flush().then((ok) => { if (ok) go(); });
    });
  }, [connect]);

  useEffect(() => {
    if (!room) return;
    let wasOffline = room.status === "offline";
    const offs = [
      room.subscribe("change", (e) => {
        if (e.origin === "local") return;
        void load();
        const s = selRef.current;
        const open = s.kind === "note" ? s.id : null;
        if (open && e.removed.includes(open)) {
          pending.current = null; window.clearTimeout(timer.current);
          selRef.current = { kind: "none" }; setSel({ kind: "none" }); setDraft(""); setSave("idle"); setSaveErr(null);
          announce(e.by ? `${e.by.name} deleted the note you had open.` : "The note you had open was deleted.");
          return;
        }
        const mine = open ? e.entries.find((x) => x.id === open) : undefined;
        // What a teammate typed replaces the text only while nothing of mine is waiting to be saved.
        if (mine) { if (pending.current === null && !saving.current) setDraft(mine.value.text); return; }
        const n = e.entries.length + e.removed.length;
        if (e.by && n) announce(`${e.by.name} changed ${n} ${n === 1 ? "note" : "notes"}.`);
      }),
      room.subscribe("arrange", () => { listVersion.current++; setNotes((c) => (c ? order(c) : c)); }),
      room.subscribe("access", (e) => {
        if (copyRef.current) return;
        scopeRef.current = room.scope; setScope(room.scope);
        if (e.readOnly) setNoteHidden(false);
        // Assertive only when edit access is lost while the editor has focus (design § 6.3).
        announce(e.readOnly ? "Your access changed to view only." : `Your access changed. You can edit as ${e.role}.`, e.readOnly && !!taRef.current && document.activeElement === taRef.current);
      }),
      room.subscribe("status", (e) => {
        if (e.status === "offline") { wasOffline = true; announce("Offline. Changes will sync when you reconnect."); }
        else if (e.status === "live" && wasOffline) { wasOffline = false; announce("Back online."); }
      }),
    ];
    return () => { for (const off of offs) off(); };
  }, [room, load]);

  // Which note I have open, and whether I am typing in it, for teammates to see.
  useEffect(() => {
    if (!room || room.status === "closed") return;
    room.setPresence({ selection: selId ? [selId] : [], editing: focused && selId && !readOnly ? selId : null });
  }, [room, selId, focused, readOnly]);

  useEffect(() => () => { connectGen.current++; teamRoom.current?.close(); if (roomRef.current !== teamRoom.current) roomRef.current?.close(); }, []);

  /** Work in my personal copy of the team's notes: the one kept from last time, or (`fresh`) a new copy of what the team has now. */
  const openCopy = async (fresh: boolean) => {
    const c = collabApi(), from = teamRoom.current, s = scopeRef.current;
    if (!c || !from || !s || switching) return;
    setSwitching(true);
    try {
      if (!await flush()) return;
      let copy: NotesRoom | null = null;
      if (!fresh) {
        const kept = await c.room<Note, NotesArrangement>(COPY_ROOM, { ...ROOM_OPTS, scope: "personal" });
        if (kept.origin?.scopeKey === s.key && kept.origin.room === NOTES_ROOM) copy = kept; else kept.close();
      }
      copy ??= await from.fork(COPY_ROOM);
      copyRef.current = true; setPersonalCopy(true);
      resetView(); use(copy);
      try { c.setMode("personal"); } catch { /* an older shell: the copy still works */ }
      await load();
      announce(modeSentence(s, true));
    } catch (e) { setError(explain(e)); }
    finally { setSwitching(false); }
  };
  const backToTeam = async () => {
    const c = collabApi();
    if (!c || !copyRef.current || switching) return;
    setSwitching(true);
    try {
      if (!await flush()) return;
      roomRef.current?.close();
      copyRef.current = false; setPersonalCopy(false);
      resetView();
      try { c.setMode("team"); } catch { /* an older shell */ }
      const t = teamRoom.current;
      if (t && t.status !== "closed") { use(t); await load(); } else await connect();
      if (scopeRef.current) announce(modeSentence(scopeRef.current));
    } finally { setSwitching(false); }
  };
  /** My own sort of the list: kept in `room.personal`, so it works for every role and is never shared. */
  const toggleSort = async () => {
    const r = roomRef.current;
    if (!r) return;
    const next = sortBy() === "title" ? "recent" : "title";
    try { await r.personal.arrange({ sort: next }); announce(next === "title" ? "Sorted by title, for you only." : "Sorted by most recent, for you only."); } catch (e) { setError(explain(e)); }
  };
  const peerOn = (id: string) => (team && !personalCopy ? rs.peers.find((p) => p.editing === id) ?? rs.peers.find((p) => p.selection?.includes(id)) : undefined);
  const peerEditing = selId && team && !personalCopy ? rs.peers.find((p) => p.editing === selId) : undefined;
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
  // Hosted, the shell's title band already names the open note, so the editor bar keeps only its actions.
  const shell = inShell();
  const showList = !compact || !editing;
  const showEditor = !compact || editing;

  return (
    <div ref={rootRef} class={`notes mini-root${compact ? " compact" : ""}${shell ? " in-shell" : ""}`} data-collab-readonly={readOnly ? "" : undefined}>
      {scope && (
        <header class="notes-head">
          <CollabStatusPill scope={scope} peers={rs.peers} status={room ? rs.status : undefined} compact={width < 360} personalCopy={personalCopy}
            onPersonalCopy={team && (personalCopy || teamRoom.current) ? (on) => void (on ? openCopy(false) : backToTeam()) : undefined}
            onFork={team && !personalCopy && teamRoom.current ? () => void openCopy(true) : undefined}
            askWhom={readOnly ? askWhom(scope) : undefined}
            editingLabel={(id) => notes?.find((n) => n.id === id)?.title}
            open={pillOpen} onOpenChange={setPillOpen} />
          {team && !personalCopy && rs.peers.length > 0 && <PresenceStack peers={rs.peers} onOverflow={() => setPillOpen(true)} />}
          <div class="sr-only" role="status" aria-live="polite">{said.polite}</div>
          <div class="sr-only" role="alert" aria-live="assertive">{said.assertive}</div>
        </header>
      )}
      {readOnly && !noteHidden && (
        <div class="view-only" role="note">
          <Icon name="lock" size={12} />
          <span class="grow">View only. You can still arrange your own view.</span>
          <button type="button" class="btn sm ghost" aria-label="Dismiss the view-only note" onClick={() => setNoteHidden(true)}>Dismiss</button>
        </div>
      )}
      <div class="notes-main">
      {showList && (
        <section class="list" aria-label="Notes list">
          <div class="list-head">
            <div class="grow">
              <Field value={query} onInput={setQuery} placeholder="Search notes" icon="search" />
            </div>
            {room && <IconButton icon="filter" label={sortBy() === "title" ? "Sort my view by most recent" : "Sort my view by title"} onClick={() => void toggleSort()} />}
            <IconButton icon={readOnly ? "lock" : "plus"} label="New note" title={readOnly ? "View only: you can't add notes here" : undefined} onClick={startNew} disabled={readOnly} />
          </div>
          {error && <div class="pad"><ErrorNote error={error} /><div style={{ marginTop: 8 }}><Button size="sm" icon="refresh" onClick={() => { setError(null); void load(); }}>Try again</Button></div></div>}
          <div class="scroll">
            {shown === null || notes === null ? (
              <div class="skel" aria-busy="true" aria-label="Loading notes">{[0, 1, 2, 3].map((i) => <div key={i}><Skeleton width={i % 2 ? "70%" : "55%"} height={11} /><div style={{ height: 6 }} /><Skeleton height={9} /></div>)}</div>
            ) : notes.length === 0 && !error ? (
              <Empty icon="note" title="No notes yet" sub={team && !personalCopy ? `Notes here are shared with everyone in ${scopeName(scope!)}.` : "Capture a thought, a link or a to-do. Notes stay on this device, and your agent can read them."} action={readOnly || !compact ? undefined : <Button kind="primary" icon="plus" onClick={startNew}>New note</Button>} />
            ) : shown.length === 0 && query.trim() && !error ? (
              <Empty icon="search" title="No matches" sub={`Nothing in your notes has “${query.trim()}”.`} />
            ) : (
              sections.map((s) => (
                <div key={s.label || "all"}>
                  {s.label && <div class="sec">{s.label}</div>}
                  {s.items.map((n) => {
                    const peer = peerOn(n.id);
                    const item = (
                    <button key={n.id} type="button" class="item" aria-current={sel.kind === "note" && sel.id === n.id} onClick={() => select(n)}>
                      <div class="top">
                        <span class="title"><Highlight text={n.title} query={query} /></span>
                        {n.pinned && <span class="pin" aria-label="Pinned"><Icon name="pin" size={11} /></span>}
                        <span class="when">{ago(n.updatedAt)}</span>
                      </div>
                      <div class="sub"><Highlight text={("snippet" in n && n.snippet ? n.snippet : previewOf(n.text)) || "No additional text"} query={query} /></div>
                    </button>
                    );
                    return peer ? <PeerSelection key={n.id} peer={peer} editing={peer.editing === n.id} block>{item}</PeerSelection> : item;
                  })}
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {showEditor && (
        <section class="editor" aria-label="Note editor">
          {!editing ? (
            <div class="center">
              <div class="studio-empty">
                <span class="se-icon" aria-hidden="true"><Icon name="note" size={20} /></span>
                <h2 class="se-title">{readOnly ? (notes?.length ? "Pick a note to read" : "No notes here yet") : "Capture a thought"}</h2>
                <p class="se-sub">{readOnly ? "Notes in this space are view only." : notes?.length ? "Open a note from the sidebar, or start from a template." : "Write in Markdown, or start from a template."}</p>
                {!readOnly && (
                  <div class="se-actions">
                    <button type="button" class="se-btn primary" onClick={() => void startNew()}><Icon name="plus" size={13} />New note<Kbd>⌘N</Kbd></button>
                    {STARTERS.map((t) => <button key={t.label} type="button" class="se-btn" onClick={() => void startFrom(t.text)}><Icon name={t.icon} size={13} />{t.label}</button>)}
                  </div>
                )}
                {!!notes?.length && <button type="button" class="se-link" onClick={focusSearch}><Icon name="search" size={12} />Search {notes.length} {notes.length === 1 ? "note" : "notes"}</button>}
              </div>
            </div>
          ) : (
            <>
              {compact && error && <div class="pad"><ErrorNote error={error} /><Button size="sm" onClick={() => setError(null)}>Dismiss</Button></div>}
              <div class="bar">
                {compact && <IconButton icon="left" label="Back to notes" onClick={back} />}
                <span class="grow">{!shell && titleOf(draft)}</span>
                {peerEditing && <span class="peer-editing">Editing: {peerEditing.name}</span>}
                <IconButton icon="pin" label={current?.pinned ? "Unpin note" : "Pin note"} title={readOnly ? "View only: you can't pin notes here" : undefined} active={!!current?.pinned} color={current?.pinned ? "var(--ink)" : undefined} onClick={togglePin} disabled={!current || readOnly || (deleting === current.id && deletingRef.current?.ws === workspace.current)} />
                <button type="button" class={`btn sm ghost hist-toggle${historyOpen ? " on" : ""}`} aria-pressed={historyOpen} aria-controls="note-history" onClick={() => void toggleHistory()} disabled={!current || !!room} title={room ? "History is kept for notes in a personal workspace" : undefined}>
                  <Icon name="history" size={13} />History
                </button>
                <IconSwapButton icon="copy" activeIcon="check" label="Copy note Markdown" activeLabel="Copied note Markdown" onClick={copy} disabled={!draft} />
                {!readOnly && <IconButton icon="trash" label="Delete note" onClick={() => setConfirmDelete(true)} disabled={!current || deleting !== null} />}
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
              <textarea ref={taRef} class="body" aria-label="Note text" value={draft} disabled={sel.kind === "note" && sel.id === deleting && deletingRef.current?.ws === workspace.current} readOnly={readOnly} aria-readonly={readOnly ? "true" : undefined} placeholder="Start writing. The first line becomes the title." spellcheck onInput={(e) => { if (!readOnlyRef.current) onInput((e.target as HTMLTextAreaElement).value); }} onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); void flush(); }} />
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

      </div>

      {confirmDelete && current && !readOnly && (
        <Dialog title="Delete this note?" sub={current.title} width={380} onClose={() => setConfirmDelete(false)}
          footer={<><Button onClick={() => setConfirmDelete(false)}>Cancel</Button><Button kind="danger" icon="trash" onClick={remove}>Delete</Button></>}>
          <span class="muted">{team && !personalCopy ? `It will be removed for everyone in ${scopeName(scope!)} and cannot be recovered.` : "It will be removed from this device and cannot be recovered."}</span>
        </Dialog>
      )}
    </div>
  );
}
