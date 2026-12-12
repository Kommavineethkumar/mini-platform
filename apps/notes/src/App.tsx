import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type MiniCollab } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { Badge, Banner, Chip, CollabStatusPill, ErrorCard, PresenceStack, Segmented, useCollabRoom, Button, Dialog, Empty, EmptyPanel, ErrorNote, Field, Icon, IconButton, IconSwapButton, MenuItem, Popover, RewindScrubber, Skeleton, Spinner, Kbd, ago, inShell } from "@mini/kit";
import { api, explain } from "./api";
import { COPY_ROOM, NOTES_ROOM, NOTE_ENTRY_BYTES, arrangeNotes, askWhom, deniedSentence, modeSentence, roomStore, scopeName, validNote, type NotesArrangement, type NotesRoom, type NotesStore } from "./collab";
import { CURRENT_REVISION, KEY_PREFIX, type Note, type NoteView, type PlaceState, type RevisionView, type SearchHit, backlinksFor, sidebarEntries, buildAgentActionPrompt, extractActionItems, findNoteByTitle, hasTag, revisionTimeline, sortNotes, tagCounts, titleOf, toggleTaskLine } from "./core";
import { ConflictBanner, type ConflictView } from "./ConflictBanner";
import { RewindLookPanel } from "./RewindLookPanel";
import { rewindLookOf, type RewindLook } from "./rewindLook";
import { conflictSentence, detect, resolve, type Base, type Choice, type Remote } from "./conflict";
import { Markdown } from "./markdown";
import { stainLab, stainLine, stainsIn } from "./stainMarks";
import { addMorePlace, forgetMorePlace, isSpot, placeStateOf, MAX_MORE_PLACES, morePlacesIn, morePlaceStates, placesKey, resolveSpot, restoreMorePlace, sameSpot, spotAt, spotKey, spotNote, type NoteSpot } from "./place";
import { caretTop, readSpotPosition, showSpot } from "./placeView";
import { lightPlace, placeLights } from "./placeLight";
import { NoteRow } from "./NoteRow";
import { BarDryRunView, useBarDryRun } from "./BarDryRun";
import { useBarFill } from "./barFill";
import { CABLE_IN, CABLE_UNDO, appendLine, cableRefusal, cableText, removeLine, type CableState } from "./cables";
import { INK_AT, INK_CUT, INK_FOLLOW, INK_FOLLOW_READ, INK_PICK, INK_UNCUT } from "./ink";
import { makeInkActs } from "./inkView";
import { makeNotesDuplicate, type DuplicateDeps } from "./duplicate";
import { afterSteps, alsoOnLine, surfaceOf, surfaceSteps, surfaceTargets, type SurfaceState, type SurfaceStep, type SurfaceTakeAnswer } from "@mini/types/oneSurface";
import { BOARD_APP, CANVAS_APP, NOTES_APP, NOTES_WHERE, TOO_LONG, deleteWords, separateWords, surfaceRefusal, takeRefusal, takenWords, tooLongForSticky } from "./surface";
import { createLandings, createSources, insertQuote, landedEdit, landSeams, notesCite, parseSeamQuote, placeSeams, quoteAt, quoteBlock, SEAM_CITE, SEAM_QUOTE, SEAM_SOURCE, SEAM_UNDO, SEAM_UPDATE, seamQuoteRefusal, seamUndoRefusal, sourceChangedSeam, sourceSeams, swapLanding, undoLanding } from "./seams";
import { SEAM_TAKE_MAX } from "@mini/types/seam";
import type { BriefArrangement, BriefRoom, Section } from "./brief";
import type { BriefEdit } from "./BriefPanel";
import { BATON_PAUSE_MS, createBaton, heldFrom, heldKey, heldTexts, holdMore, likelyBase, markerWords, packHeld, rebase as batonRebase, setAsideWords, takeAllClean, takeItem, unpackHeld, withoutIds, type HeldEdit, type Holder, type Rebased } from "./baton";
import { batonLab } from "./batonLab";
import { isWebLink, kinLab, kinRowOf, openFromNote, webLinkAt } from "./kinLinks";
import { KIN_OPEN_WORDS, kinOpenRefusal, kinStoredNote } from "./kinOpen";
import { gravityLab, useGravityFront } from "./gravityFront";
import { useGravityPlace } from "./placePane";
import { useGravityMarks } from "./placeMarks";
import { BatonReview, BatonStrip } from "./BatonPanel";
import { premendedOn, usePremended } from "./premended";
import { noteSaveFailureCard, type NoteSaveFailureCard } from "./saveFailure";

const loadBriefPanel = () => import("./BriefPanel");
let cachedBriefMod: Awaited<ReturnType<typeof loadBriefPanel>> | null = null;
let inflightBriefMod: ReturnType<typeof loadBriefPanel> | null = null;

function useBriefPanel(open: boolean) {
  const [mod, setMod] = useState(() => cachedBriefMod);
  useEffect(() => {
    if (!open || mod) return;
    if (cachedBriefMod) { setMod(() => cachedBriefMod); return; }
    let cancelled = false;
    inflightBriefMod ??= loadBriefPanel().then((m) => { cachedBriefMod = m; inflightBriefMod = null; return m; });
    const p = inflightBriefMod;
    void p.then((m) => { if (!cancelled) setMod(() => m); });
    return () => { cancelled = true; };
  }, [open, mod]);
  return cachedBriefMod ?? mod;
}

/** `trash` is a note in Trash, shown read-only until it is restored. */
type PurgeChoice = { kind: "all"; reviewed: Pick<NoteView, "id" | "trashedAt">[] } | ({ kind: "one"; title: string } & Pick<NoteView, "id" | "trashedAt">);
type Sel = { kind: "none" } | { kind: "new" } | { kind: "note"; id: string } | { kind: "trash"; id: string };
type Mode = "write" | "split" | "preview";
const MODES: { value: Mode; label: string }[] = [{ value: "write", label: "Write" }, { value: "split", label: "Split" }, { value: "preview", label: "Preview" }];
const UNDO = "Undo";
const WS_CHANGED = "Workspace changed; return to the original workspace to save.";
type SaveState = "idle" | "saving" | "saved" | "error";

const sortSetting = (): "recent" | "title" => (mini.settings.sort === "title" ? "title" : "recent");
/** `mini.collab`, when this Mini has it (an older shell, a headless test and a mock may not). */
const collabApi = (): MiniCollab | undefined => (mini as { collab?: MiniCollab }).collab;
const ROOM_OPTS = { validate: validNote, maxEntryBytes: NOTE_ENTRY_BYTES };
const UNICODE_WS = /\s/;
function wordCount(t: string): number {
  let count = 0;
  let inWord = false;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    const ws = c === 32 || (c >= 9 && c <= 13) || (c >= 160 && UNICODE_WS.test(t[i]!));
    if (ws) inWord = false;
    else if (!inWord) { inWord = true; count++; }
  }
  return count;
}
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

export function App() {
  const [notes, setNotes] = useState<NoteView[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [ctx, setCtx] = useState(mini.context);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<Sel>({ kind: "none" });
  const [draft, setDraft] = useState("");
  // Replay (Agent labs): a take-back drawn over the open note, asked for by view params (rewindLook.ts). Only shows.
  const [rewindLook, setRewindLook] = useState<RewindLook | undefined>(undefined);
  const [query, setQuery] = useState("");
  /** The answer to a search, with the exact query it answers: it is shown only while the box still holds that query. */
  const [hits, setHits] = useState<{ query: string; list: SearchHit[]; error?: string } | null>(null);
  const [searchAttempt, setSearchAttempt] = useState(0);
  const retryableSearch = useRef<NonNullable<typeof hits>>();
  const [save, setSave] = useState<SaveState>("idle");
  const [saveErr, setSaveErr] = useState<string | null>(null);
  /** Pre-mended (labs, STA-17): the three-part card for the failed save whose words `saveErr` holds right now. Drawn only while
   *  `saveErr` is still exactly `err` and the lab is on, so any later state of the save (saved, another error) hides it. */
  const [saveFail, setSaveFail] = useState<{ err: string; card: NoteSaveFailureCard } | null>(null);
  const premended = usePremended();
  type DeleteReview = { id: string; workspace: string | undefined; room: NotesRoom | null; navigation: number };
  const [confirmDelete, paintDeleteReview] = useState<DeleteReview | null>(null);
  const deleteReview = useRef<DeleteReview | null>(null);
  const setConfirmDelete = (next: DeleteReview | null) => { deleteReview.current = next; paintDeleteReview(next); };
  const [deleting, setDeleting] = useState<string | null>(null);
  const [width, setWidth] = useState(9999);
  const [historyOpen, paintHistoryOpen] = useState(false);
  const historyView = useRef<{ open: boolean }>({ open: false });
  const setHistoryOpen = (open: boolean) => {
    historyView.current = { open };
    paintHistoryOpen(open);
  };
  const historyRequest = useRef(0);
  const [revisions, setRevisions] = useState<RevisionView[] | null>(null);
  const [historyError, setHistoryError] = useState<{ message: string; request: number; id: string; workspace?: string }>();
  const [revSel, paintRevSel] = useState(CURRENT_REVISION);
  const currentRevision = useRef(revSel);
  const setRevSel = (id: string) => { currentRevision.current = id; paintRevSel(id); };
  const [restoring, setRestoring] = useState(false);
  const restoringRevision = useRef(false);
  const [mode, paintMode] = useState<Mode>("write");
  const [tag, setTag] = useState<string | null>(null);
  const [viewScope, setViewScope] = useState<"notes" | "trash">("notes");
  const [trash, setTrash] = useState<NoteView[] | null>(null);
  const [trashError, setTrashError] = useState<string | null>(null);
  const [confirmPurge, paintConfirmPurge] = useState<PurgeChoice | null>(null);
  const purgeReview = useRef<PurgeChoice | null>(null);
  const setConfirmPurge = (choice: PurgeChoice | null) => {
    purgeReview.current = choice;
    paintConfirmPurge(choice);
  };
  const [purging, setPurging] = useState(false);
  const purgeFlight = useRef(false);
  type LinkReview = { title: string; workspace: string | undefined; navigation: number };
  const [createLink, paintCreateLink] = useState<LinkReview | null>(null);
  const activeLink = useRef<LinkReview | null>(null);
  const setCreateLink = (review: LinkReview | null) => {
    activeLink.current = review;
    paintCreateLink(review);
  };
  const rootRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const composition = useRef<HTMLTextAreaElement | null>(null);
  const composingNote = (): boolean => !!composition.current && composition.current === taRef.current;
  const setMode: typeof paintMode = next => { if (!composingNote()) paintMode(next); };
  const previewRef = useRef<HTMLDivElement>(null);
  /** Pins as places: the sidebar's place actions for a pinned note (`place`, `spot`, `forgetSpot`), set each render below. */
  const placeActs = useRef<(id: string, action: string) => Promise<unknown>>(async () => ({ done: false }));
  const compact = width < 560 || mini.view.slot === "sidebar-panel";

  // Refs mirror state so the serialized save queue always sees the latest values.
  const selRef = useRef(sel); selRef.current = sel;
  /** The note the last render drew (selRef runs ahead of it while a note opens). */
  const shownSel = useRef(sel); shownSel.current = sel;
  // Living seams (labs): a copy or drag from here names the note it came from (its id only), so the seam can bring you back.
  useEffect(() => placeSeams(() => (shownSel.current.kind === "note" ? shownSel.current.id : null)), []);
  // Living seams, a living source (labs; src/seams.ts): a passage copied or dragged out of the note being written is
  // followed through this pane's edits, in memory only; the first time it reads differently, Notes says so by its token,
  // and the seam's "Take the change" asks for it as it reads now. A cut leaves nothing to follow.
  const sources = useRef(createSources((token) => sourceChangedSeam(token)));
  useEffect(() => sourceSeams((how) => {
    const ta = taRef.current;
    const open = shownSel.current;
    if (how === "cut" || !ta || open.kind !== "note" || ta.ownerDocument.activeElement !== ta) return null;
    return sources.current.add(open.id, ta.value, ta.selectionStart, ta.selectionEnd);
  }), []);
  const pending = useRef<string | null>(null);
  /** Baton (labs; src/baton.ts): the open note as this pane last saved or read it, and the Agent's last write to it seen here. */
  const batonBase = useRef<{ id: string; saved: string; agentLast: string | null } | null>(null);
  const batonSaved = (id: string, text: string) => { if (batonBase.current?.id === id) batonBase.current.saved = text; else batonBase.current = { id, saved: text, agentLast: null }; };
  const timer = useRef<number>();
  const chain = useRef<Promise<boolean>>(Promise.resolve(true));
  const workspace = useRef(mini.context?.workspace);
  const saving = useRef(false);
  const navigation = useRef(0);
  const listVersion = useRef(0);
  const listRequest = useRef(0);
  const trashRequest = useRef(0);
  const restoringTrash = useRef(new Set<string>());
  /** A return to the app (focus, visibility) is already reading the list; its twin signal joins it instead of reading again. */
  const returning = useRef<symbol | null>(null);
  const deletingRef = useRef<{ id: string; ws: string | undefined } | null>(null);
  const draftRef = useRef(draft); draftRef.current = draft;
  /** The note the "Undo" in the last delete toast brings back. */
  const lastTrashed = useRef<{ id: string; ws: string | undefined } | null>(null);

  // ---- collaboration: in a team workspace or project the notes live in the room "notes"; a personal workspace keeps the worker actions
  const [scope, setScope] = useState<CollabScope | null>(null);
  const [room, setRoom] = useState<NotesRoom | null>(null);
  const [personalCopy, setPersonalCopy] = useState(false);
  const [noteHidden, setNoteHidden] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pillOpen, setPillOpen] = useState(false);
  /** The project brief replaces the notes view while open; `briefShare` is a personal note waiting for the share confirmation. */
  const briefIdentity = JSON.stringify([ctx?.account, ctx?.org, ctx?.workspace, ctx?.project, scope?.key, scope?.self?.id]);
  const [briefOwner, setBriefOwner] = useState<string | null>(null);
  const briefOpen = briefOwner === briefIdentity;
  const briefEdits = useRef(new Map<string, BriefEdit>());
  const rememberBriefEdit = (previous: BriefEdit, next: BriefEdit | null) => {
    if (next && (next.heading !== next.base?.heading || next.body !== next.base?.body)) {
      briefEdits.current.set(briefIdentity, next);
    } else if (briefEdits.current.get(briefIdentity) === previous) {
      briefEdits.current.delete(briefIdentity);
    }
  };
  const [briefShare, setBriefShare] = useState<{ title: string; text: string } | null>(null);
  const closeBrief = () => { setBriefOwner(null); setBriefShare(null); };
  useEffect(() => {
    if (briefOwner !== null && !briefOpen) closeBrief();
  }, [briefOwner, briefOpen]);
  const openBrief = useCallback(async () => {
    const c = collabApi();
    if (!c) throw new Error("The project brief needs a team workspace or project.");
    const { BRIEF_ENTRY_BYTES, BRIEF_ROOM, validSection } = await import("./brief");
    return c.room<Section, BriefArrangement>(BRIEF_ROOM, { scope: "team", validate: validSection, maxEntryBytes: BRIEF_ENTRY_BYTES }) as Promise<BriefRoom>;
  }, []);
  const [switching, setSwitching] = useState(false);
  const [said, setSaid] = useState({ polite: "", assertive: "" });
  /** Two versions of the open note disagree: both texts are held here until a button settles it. */
  const [conflict, setConflict] = useState<(ConflictView & { mine: string; theirsSeq?: number }) | null>(null);
  const [conflictErr, setConflictErr] = useState<string | null>(null);
  const conflictRef = useRef(conflict);
  /** What the open note looked like when this person last saw it in sync (see conflict.ts). */
  const baseRef = useRef<(Base & { id: string }) | null>(null);
  const lastBy = useRef<string | undefined>(undefined);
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
  const remoteOf = (id: string): Remote | null => {
    const e = roomRef.current?.get(id);
    return e ? { seq: e.seq, text: e.value.text, ...(e.pending ? { pending: true } : {}), ...(e.by ? { by: lastBy.current } : {}) } : null;
  };
  const baseFor = (id: string): Base | undefined => (baseRef.current?.id === id ? baseRef.current : undefined);
  /** The open note now matches the room: later teammate edits are measured from here. */
  const rebase = (id: string, text: string, saved?: string) => {
    const e = roomRef.current?.get(id);
    const prev = baseFor(id);
    // A write still queued offline keeps the version it was made on; only an accepted one moves it forward.
    baseRef.current = { id, text: e?.pending && prev ? prev.text : text, ...(e && !e.pending ? { seq: e.seq } : prev?.seq !== undefined ? { seq: prev.seq } : {}), ...(saved !== undefined ? { saved } : {}) };
  };
  /** The version an edit of `id` is made on: the room refuses it if a newer one has landed meanwhile. */
  const ifSeqFor = (id: string): number | undefined => { const e = roomRef.current?.get(id); return !e ? undefined : e.pending ? baseFor(id)?.seq : e.seq; };
  const use = (r: NotesRoom | null) => { roomRef.current = r; store.current = r ? roomStore(r, ifSeqFor) : api; setRoom(r); };
  const unsynced = (id: string) => pending.current !== null || saving.current || !!roomRef.current?.get(id)?.pending;
  const showConflict = (c: ConflictView & { mine: string; theirsSeq?: number }) => {
    const current = conflictRef.current;
    if (current?.id === c.id && current.deleted === c.deleted && current.theirsSeq === c.theirsSeq && current.theirs === c.theirs) return;
    conflictRef.current = c; setConflict(c); setConflictErr(null);
    window.clearTimeout(timer.current);
    announce(c.sentence);
  };
  const clearConflict = () => { conflictRef.current = null; setConflict(null); setConflictErr(null); };
  const resetView = () => {
    navigation.current++; listVersion.current++;
    window.clearTimeout(timer.current); pending.current = null;
    setNotes(null); setListError(null); setError(null); setSave("idle"); setSaveErr(null); clearConflict(); baseRef.current = null;
    setTrash(null); setTrashError(null); setViewScope("notes"); setTag(null); setConfirmPurge(null); setCreateLink(null); lastTrashed.current = null;
    selRef.current = { kind: "none" }; setSel({ kind: "none" }); setDraft(""); setQuery(""); setHits(null); setConfirmDelete(null);
  };

  const upsert = useCallback((n: NoteView, keepNewer = false) => {
    listVersion.current++;
    setNotes(cur => {
      if (keepNewer && cur?.some(note => note.id === n.id && note.updatedAt > n.updatedAt)) return cur;
      return order([...(cur ?? []).filter(x => x.id !== n.id), n]);
    });
  }, []);

  const load = useCallback(async function reload() {
    // A room that is still opening, or one that closed because the scope changed, has nothing to show yet.
    if (connecting.current || roomRef.current?.status === "closed") return;
    const ws = mini.context?.workspace;
    const request = ++listRequest.current, version = listVersion.current;
    try {
      const result = await store.current.list();
      if (request !== listRequest.current || ws !== mini.context?.workspace || ws !== workspace.current) return;
      if (version !== listVersion.current) { void reload(); return; }
      listVersion.current++; setNotes(order(result)); setListError(null); setError(null);
    } catch (e) {
      if (request === listRequest.current && ws === mini.context?.workspace && ws === workspace.current) setListError(explain(e));
    }
  }, []);

  /** Read Trash separately from notes; a failed read is not an empty list. */
  const loadTrash = useCallback(async () => {
    if (roomRef.current || connecting.current || typeof api.trash !== "function") return;
    const request = ++trashRequest.current;
    const ws = workspace.current;
    try {
      const list = await api.trash();
      if (request !== trashRequest.current || ws !== workspace.current || ws !== mini.context?.workspace || roomRef.current) return;
      if (!Array.isArray(list)) throw new Error("Trash could not be read.");
      setTrash(list); setTrashError(null);
    } catch (e) {
      if (request === trashRequest.current && ws === workspace.current && ws === mini.context?.workspace && !roomRef.current) setTrashError(explain(e));
    }
  }, []);

  /** The app is back in front: read the list and Trash, once however many signals announce it. A later return reads again (nothing is cached). */
  const refreshOnReturn = useCallback(() => {
    if (returning.current) return;
    const request = Symbol();
    returning.current = request;
    void Promise.allSettled([load(), loadTrash()]).then(() => { if (returning.current === request) returning.current = null; });
  }, [load, loadTrash]);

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
    if (s.kind === "personal") { connecting.current = false; void loadTrash(); return load(); }
    connecting.current = true;
    try {
      const r = await c.room<Note, NotesArrangement>(NOTES_ROOM, ROOM_OPTS);
      if (gen !== connectGen.current) { r.close(); return; }
      scopeRef.current = r.scope; setScope(r.scope);
      if (r.scope.kind === "personal") { r.close(); void loadTrash(); }
      else { teamRoom.current = r; use(r); }
    } catch (e) {
      if (gen !== connectGen.current) return;
      setError(explain(e));
    }
    connecting.current = false;
    await load();
  }, [load, loadTrash]);

  // ---- saving: one serialized queue; the first keystroke of a new note creates it
  const runSave = useCallback(() => {
    chain.current = chain.current.then(async () => {
      if (workspace.current !== mini.context?.workspace) { setSave("error"); setSaveErr(WS_CHANGED); return false; }
      if (composingNote()) return false;
      // While two versions disagree nothing is sent: the person's text stays in the editor until they choose.
      if (conflictRef.current) { setSave("error"); setSaveErr("Choose which version to keep first (see the notice above the note)."); return false; }
      const text = pending.current;
      if (text === null) { setSave("saved"); setSaveErr(null); return true; }
      pending.current = null;
      saving.current = true;
      setSave("saving");
      const s0 = selRef.current.kind;
      try {
        const s = selRef.current;
        if (s.kind === "note" && roomRef.current) {
          // A teammate's newer version (or a delete) must not be overwritten by a save that never saw it.
          const v = detect({ base: baseFor(s.id), remote: remoteOf(s.id), mine: text, unsynced: true });
          if (v.kind === "conflict") {
            pending.current ??= text;
            showConflict({ id: s.id, mine: v.mine, theirs: v.theirs, deleted: v.deleted, sentence: conflictSentence(v.by, v.deleted, roomRef.current.status !== "live"), theirsSeq: roomRef.current.get(s.id)?.seq });
            setSave("error"); setSaveErr("Choose which version to keep first (see the notice above the note)."); return false;
          }
        }
        if (s.kind === "note") {
          upsert(await store.current.update(s.id, { text }, workspace.current));
          if (roomRef.current) rebase(s.id, text, text);
          batonSaved(s.id, text);
        }
        else if (s.kind === "new") {
          if (!text.trim()) { setSave("idle"); return true; }
          const r = await store.current.create(text, false, workspace.current);
          upsert(r.note);
          batonSaved(r.id, text);
          const next: Sel = { kind: "note", id: r.id };
          selRef.current = next; setSel(next);
        }
        if (workspace.current !== mini.context?.workspace) { setSave("error"); setSaveErr(WS_CHANGED); return false; }
        setSave("saved"); setSaveErr(null); return true;
      } catch (e) {
        pending.current ??= text;
        const err = conflictRef.current ? "Choose which version to keep first (see the notice above the note)." : explain(e);
        setSave("error"); setSaveErr(err);
        // Pre-mended: only a save of a note on this device, whose store the card's words are true of (saveFailure.ts). A
        // shared note's save and a conflict keep their own words.
        setSaveFail(premendedOn() && !conflictRef.current && store.current === api ? { err, card: noteSaveFailureCard({ error: e, isNew: s0 === "new" }) } : null);
        return false;
      }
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
    // A passage lifted from this note is followed through the edit (a living source, above).
    const drawn = shownSel.current;
    if (drawn.kind === "note") sources.current.seen(drawn.id, text);
    navigation.current++;
    setDraft(text); pending.current = text; setSave("idle");
    window.clearTimeout(timer.current);
    if (!composingNote()) timer.current = window.setTimeout(runSave, 700);
  };

  /** Settle an edit conflict: the chosen text becomes the note and is saved on top of the version that was refused. */
  const settle = async (choice: Choice, reviewed: NonNullable<typeof conflict>) => {
    const c = conflictRef.current;
    const open = selRef.current;
    if (!c || c !== reviewed || composingNote() || open.kind !== "note" || open.id !== c.id || workspace.current !== mini.context?.workspace) return;
    const mine = pending.current ?? c.mine;
    if (choice !== "theirs" && (readOnlyRef.current || roomRef.current?.capabilities.canWrite === false)) {
      setConflictErr("You no longer have edit access. Your unsaved text is still here to copy.");
      return;
    }
    const remote = remoteOf(c.id);
    if (roomRef.current?.status === "live" && !remote?.pending &&
        (c.deleted !== !remote || (remote && (remote.seq !== c.theirsSeq || remote.text !== c.theirs)))) {
      showConflict({ ...c, mine, theirs: remote?.text ?? "", deleted: !remote, theirsSeq: remote?.seq,
        sentence: conflictSentence(remote?.by ?? lastBy.current, !remote, false) });
      setConflictErr("The note changed again. Review the current version before choosing.");
      return;
    }
    if (c.deleted) {
      // Their delete: "Keep mine" brings the text back as a new note; accepting the deletion closes this one.
      clearConflict();
      if (choice === "mine") {
        setDraft(mine); pending.current = mine; baseRef.current = null;
        const next: Sel = { kind: "new" }; selRef.current = next; setSel(next);
        if (await flush()) announce("Your version was kept as a new note.");
      } else {
        pending.current = null; window.clearTimeout(timer.current);
        selRef.current = { kind: "none" }; setSel({ kind: "none" }); setDraft(""); setSave("idle"); setSaveErr(null); baseRef.current = null;
        announce("The deletion was accepted.");
      }
      return;
    }
    const r = resolve(choice, mine, c.theirs);
    if (!r.ok) { setConflictErr(r.reason); return; }
    clearConflict();
    // From here the note is measured against their version, so the chosen text is saved on top of it.
    baseRef.current = { id: open.id, text: c.theirs, ...(c.theirsSeq !== undefined ? { seq: c.theirsSeq } : {}) };
    setDraft(r.text);
    pending.current = r.text === c.theirs ? null : r.text;
    if (pending.current === null) { setSave("saved"); setSaveErr(null); } else if (!await flush()) return;
    announce(choice === "mine" ? "Kept your version." : choice === "theirs" ? "Kept their version." : "Kept both versions.");
  };

  // ---- boot + external changes
  useEffect(() => {
    if (collabApi()) {
      void connect().then(() => { void loadTrash(); applyParams(mini.view.params); });
    } else {
      void load(); void loadTrash();
      applyParams(mini.view.params);
    }
    const offCtx = mini.on("context", (context) => {
      setCtx(context);
      if (workspace.current === mini.context?.workspace) return;
      navigation.current++;
      window.clearTimeout(timer.current);
      if (pending.current !== null || saving.current) { setSave("error"); setSaveErr(WS_CHANGED); return; }
      workspace.current = mini.context?.workspace;
      setNotes(null); setListError(null); setError(null); setTrash(null); setTrashError(null); setViewScope("notes"); setTag(null); setConfirmPurge(null); setCreateLink(null); lastTrashed.current = null;
      selRef.current = { kind: "none" }; setSel({ kind: "none" }); setDraft(""); setQuery(""); setHits(null); setConfirmDelete(null); void load(); void loadTrash();
    });
    const offVis = mini.on("visibility", (v) => { if (v) refreshOnReturn(); else { returning.current = null; void flush(); } });
    const onFocus = refreshOnReturn;
    const onBlur = () => { returning.current = null; };
    const onHide = () => { void flush(); };
    window.addEventListener("focus", onFocus); window.addEventListener("pagehide", onHide);
    window.addEventListener("blur", onBlur);
    const offSet = mini.on("settings", () => setNotes((c) => (c ? order(c) : c)));
    // A later hand-off (a Dashboard widget, the sidebar) to the open view: `command view.params {noteId}`.
    // The "Undo" on the toast shown after a delete comes back the same way, as `command toast.action`.
    const offParams = mini.on("command", ({ name, args }) => {
      if (name === "view.params") applyParams(args);
      else if (name === "toast.action" && (args as { action?: unknown } | undefined)?.action === UNDO) void acts.current.undoDelete();
    });
    // Pinned and recent notes in Mini's sidebar: clicking one opens it here; "Unpin" from a pinned one's menu unpins it.
    // Kin (kinOpen.ts): `kin` is a closed note on a pulled thread, which may have no row now. It opens only from a personal
    // workspace and by a note id, and then only as a row's press would: from the live notes here (or, older than the newest
    // listed, by its id from this workspace's storage), as it is, not pinned again.
    const offSbOpen = mini.sidebar?.on("activate", async ({ id, kin }) => {
      if (kin !== true) return { opened: await openNote(id) };
      const s = scopeRef.current;
      const no = kinOpenRefusal({ id, personal: store.current === api && !connecting.current && (!s || s.kind === "personal") });
      if (no) { setError(KIN_OPEN_WORDS[no]); return { opened: false }; }
      return { opened: await openNote(id, true) };
    }) ?? (() => {});
    const offSbAct = mini.sidebar?.on("action", async ({ id, action }) => {
      if (action === "place" || action === "spot" || action === "forgetSpot" || action === "addPlace" || /^(place|movedPlace|forgetPlace|restorePlace):[a-z0-9]{1,40}$/i.test(action)) return placeActs.current(id, action);
      if (action !== "unpin") return { done: false };
      if (readOnlyRef.current) { denied(); return { done: false }; }
      const source = store.current, ws = workspace.current, account = mini.context?.account, generation = connectGen.current;
      const current = () => !connecting.current && source === store.current && generation === connectGen.current &&
        ws === workspace.current && ws === mini.context?.workspace && account === mini.context?.account;
      if (!current()) return { done: false };
      try {
        const saved = await source.update(id, { pinned: false }, ws);
        if (current()) upsert(saved);
      } catch (e) {
        if (current()) setError(explain(e));
        return { done: false };
      }
      return { done: true };
    }) ?? (() => {});
    const ro = new ResizeObserver(([e]) => {
      if (!e) return;
      const w = e.contentRect.width;
      setWidth(w < 360 ? 300 : w < 560 ? 480 : 9999);
    });
    if (rootRef.current) ro.observe(rootRef.current);
    return () => { offCtx(); offVis(); offSet(); offParams(); offSbOpen(); offSbAct(); ro.disconnect(); window.removeEventListener("focus", onFocus); window.removeEventListener("pagehide", onHide); window.removeEventListener("blur", onBlur); };
  }, []);

  /** View params (CONTRACT § 5): `{ noteId }` opens a note, `{ tag }` filters by a #tag, `{ query }` searches, `{ trash: true }` opens Trash, `{ mode }` picks Write / Split / Preview. */
  function applyParams(p: unknown) {
    if (!p || typeof p !== "object") return;
    const a = p as { noteId?: unknown; tag?: unknown; query?: unknown; trash?: unknown; mode?: unknown };
    if (a.mode === "write" || a.mode === "split" || a.mode === "preview") setMode(a.mode);
    if (typeof a.tag === "string") { setViewScope("notes"); setTag(a.tag.replace(/^#/, "").trim().toLowerCase().slice(0, 80) || null); }
    if (typeof a.query === "string") { setViewScope("notes"); setQuery(a.query.slice(0, 200)); }
    if (a.trash === true) void acts.current.openTrash();
    if (typeof a.noteId === "string") { setRewindLook(rewindLookOf(p)); void openNote(a.noteId); }
  }

  const trashedForTitle = sel.kind === "trash" ? trash?.find((n) => n.id === sel.id) : undefined;
  const [docTitle, docSubtitle] = notesTitle(sel.kind, sel.kind === "trash" ? (trashedForTitle?.text ?? "Deleted note") : draft, notes?.length);
  useEffect(() => { try { mini.ui?.setTitle?.(docTitle, docSubtitle); } catch { /* not hosted */ } }, [docTitle, docSubtitle]);

  // ---- search (through notes.search.v1)
  useEffect(() => {
    if (!query.trim()) { setHits(null); return; }
    // This query's own earlier answer stays up while a save re-runs it; any other query's answer goes.
    setHits((cur) => (cur?.query === query && !cur.error ? cur : null));
    let live = true;
    const from = store.current, ws = workspace.current;
    const stillHere = () => live && from === store.current && ws === workspace.current && ws === mini.context?.workspace;
    const t = setTimeout(() => {
      from.search(query).then((list) => { if (stillHere()) setHits({ query, list }); })
        .catch((e) => {
          if (!stillHere()) return;
          const failure = { query, list: [], error: explain(e) };
          retryableSearch.current = failure;
          setHits(failure);
        });
    }, 160);
    return () => { live = false; retryableSearch.current = undefined; clearTimeout(t); };
  }, [query, notes, searchAttempt]);

  // ---- navigation
  /** Open note `id` from the live notes here. `kin`: asked for from a thread (kinOpen.ts), so an older note than the listed ones is read by its id, and a miss says so in its words. */
  const openNote = useCallback(async (id: string, kin = false) => {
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
    if (!n && kin && store.current === api) {
      // Kin (kinOpen.ts): a thread's note older than the newest Notes lists is read by its id from this workspace's storage,
      // the key the worker keeps it under, guarded by the workspace. Reading only: it opens as it is, or says Trash.
      let stored: unknown = null;
      try { stored = await mini.kv.get(`${KEY_PREFIX}${id}`, ws); } catch { stored = null; }
      if (nav !== navigation.current || ws !== workspace.current || ws !== mini.context?.workspace || store.current !== api) return false;
      const found = kinStoredNote(stored, id);
      if (found === "trash") { setError(KIN_OPEN_WORDS.trash); return false; }
      if (found) n = found;
    }
    if (!n) {
      // Not among the live notes: say whether it is in Trash (a personal workspace keeps one), reading only.
      const trashed = store.current === api && typeof api.trash === "function"
        && await api.trash().then((l) => Array.isArray(l) && l.some((x) => x.id === id), () => false);
      if (nav !== navigation.current || ws !== workspace.current || ws !== mini.context?.workspace) return false;
      setError(trashed ? KIN_OPEN_WORDS.trash : kin ? KIN_OPEN_WORDS.gone : "That note no longer exists.");
      return false;
    }
    upsert(n);
    pending.current = null; setSave("idle"); setSaveErr(null);
    setViewScope("notes");
    clearConflict();
    if (roomRef.current) rebase(id, n.text);
    batonBase.current = { id, saved: n.text, agentLast: null }; batonClear();
    setDraft(n.text); const s: Sel = { kind: "note", id }; selRef.current = s; setSel(s);
    void batonActs.current.load();
    return true;
  }, [flush, upsert]);

  const renderedWorkspace = workspace.current;
  const select = async (n: NoteView) => {
    if (renderedWorkspace !== workspace.current || renderedWorkspace !== mini.context?.workspace) return;
    if (deletingRef.current?.id === n.id && deletingRef.current.ws === renderedWorkspace) return;
    if (sel.kind === "note" && sel.id === n.id) return;
    await openNote(n.id);
  };
  /** `takeFocus: false` for a note something else starts (a patch cable): the keyboard stays where the person is working. */
  const beginNew = async (takeFocus: boolean) => {
    if (readOnlyRef.current) { denied(); return false; }
    const ws = workspace.current;
    const nav = ++navigation.current;
    if (!await flush()) return false;
    if (nav !== navigation.current || ws !== workspace.current || ws !== mini.context?.workspace) return false;
    pending.current = null; setSave("idle"); setSaveErr(null); setQuery(""); setHits(null);
    setDraft(""); const s: Sel = { kind: "new" }; selRef.current = s; setSel(s);
    setViewScope("notes"); setMode((m) => (m === "preview" ? "write" : m));
    if (takeFocus) setTimeout(() => taRef.current?.focus(), 0);
    return true;
  };
  const startNew = () => beginNew(true);
  const startFrom = async (text: string) => {
    if (!await startNew()) return;
    onInput(text);
    setTimeout(() => { const ta = taRef.current; if (ta) { ta.focus(); ta.setSelectionRange(text.length, text.length); } }, 0);
  };
  const focusSearch = () => { const f = rootRef.current?.querySelector<HTMLInputElement>(".list-head input"); f?.focus(); f?.select(); };
  const back = async () => { const ws = workspace.current; const nav = ++navigation.current; if (!await flush() || nav !== navigation.current || ws !== workspace.current || ws !== mini.context?.workspace) return false; setSel({ kind: "none" }); selRef.current = { kind: "none" }; return true; };

  // Top-bar actions (AK17): "New note" and "Search" in the strip run these through the UI-handled actions below.
  const acts = useRef({ startNew, back, focusSearch, select, openTrashed: async (_n: NoteView) => {}, openTrash: async () => {}, undoDelete: async () => {} });
  useEffect(() => {
    const offNew = mini.handle("notes.new.v1", async () => ({ started: await acts.current.startNew() }));
    const offFind = mini.handle("notes.search.open.v1", async () => {
      if (selRef.current.kind !== "none" && !await acts.current.back()) return { focused: false };
      setViewScope("notes");
      setTimeout(() => acts.current.focusSearch(), 0);
      return { focused: true };
    });
    return () => { offNew(); offFind(); };
  }, []);

  const notesRef = useRef(notes); notesRef.current = notes;
  const current = sel.kind === "note" ? notes?.find((n) => n.id === sel.id) : undefined;
  const pinChanges = useRef(new Set<string>());
  const togglePin = async () => {
    if (!current) return;
    if (readOnlyRef.current) { denied(); return; }
    const ws = workspace.current, source = store.current, nav = navigation.current;
    const sameStore = () => ws === workspace.current && ws === mini.context?.workspace && source === store.current;
    const currentView = () => sameStore() && nav === navigation.current &&
      selRef.current.kind === "note" && selRef.current.id === current.id;
    if (!currentView()) return;
    const key = JSON.stringify([ws, current.id]);
    if (pinChanges.current.has(key)) return;
    pinChanges.current.add(key);
    try {
      if (!await flush() || !currentView()) return;
      // A pin is a place: pinning keeps where the person is in the note, quietly, before the sidebar entry is published.
      if (!current.pinned) await keepSpot(current.id);
      if (!currentView()) return;
      const note = await source.update(current.id, { pinned: !current.pinned }, ws);
      if (sameStore()) upsert(note);
    } catch (e) { if (currentView()) setError(explain(e)); }
    finally { pinChanges.current.delete(key); }
  };

  // ---- Pins as places (place.ts): spots are kept for the notes of a personal workspace, whose pinned notes are in Mini's sidebar.
  const keepsSpots = () => store.current === api;
  // Gravity (labs, gravityFront.ts): tell the shell what the open note links to, so tabs that sank and are related can be offered back.
  useGravityFront(current, draft, keepsSpots());
  // Gravity, Pins as places (placePane.ts): tell the shell which pinned note this pane shows, so going back to it opens here.
  useGravityPlace(current?.pinned && current.trashedAt === undefined && keepsSpots() ? current.id : null, gravityLab);
  // Gravity, Pins as places (placeMarks.ts): tell the shell how far down each pinned note its kept spots are, while the lab is on.
  const remarkPlaces = useGravityMarks({
    notes, openId: current?.id ?? null, draft, personal: keepsSpots(), workspace: workspace.current,
    read: (key) => mini.kv.get(key, workspace.current), lab: gravityLab,
  });
  /** Keep where the person is in the open note `id` as its place's spot. Answers the spot, or null when none was kept. */
  async function keepSpot(id: string): Promise<NoteSpot | null> {
    if (!keepsSpots() || selRef.current.kind !== "note" || selRef.current.id !== id) return null;
    const text = draftRef.current;
    const at = readSpotPosition(text, taRef.current, previewRef.current);
    const spot = spotAt(text, at.pos, at.end, Date.now(), at.view === true);
    try { await mini.kv.set(spotKey(id), spot, workspace.current); return spot; } catch { return null; }
  }
  /** Show the sidebar entry's new place state without waiting for the next save (the worker republishes on every change). */
  async function republishPlace(id: string, state?: PlaceState, places?: unknown) {
    remarkPlaces();
    try {
      const n = notesRef.current?.find((x) => x.id === id);
      const cur = n && (await mini.sidebar.list()).find((e) => e.id === id);
      if (!n || !cur) return;
      const text = selRef.current.kind === "note" && selRef.current.id === id ? draftRef.current : n.text;
      // The first spot's state when the caller did not say it (a change to another place in the note), and the more places
      // (place.ts) unless the caller just wrote them.
      let first: PlaceState = state ?? null;
      if (state === undefined) { try { first = keepsSpots() ? placeStateOf(text, await mini.kv.get(spotKey(id), workspace.current)) : null; } catch { first = null; } }
      const more = places !== undefined ? places : await readPlaces(id, workspace.current);
      const fresh = sidebarEntries([{ ...n, text }], () => first, () => morePlaceStates(titleOf(text), text, more))[0];
      if (!fresh) return;
      const { subtitle: _old, ...rest } = cur;
      await mini.sidebar.upsert([{ ...rest, ...(fresh.subtitle ? { subtitle: fresh.subtitle } : {}), actions: fresh.actions }]);
    } catch { /* the sidebar is a view: the next save republishes it */ }
  }
  /** The more places kept in note `id` (place.ts), as storage holds them; null when none could be read. */
  const readPlaces = async (id: string, ws: string | undefined): Promise<unknown> => {
    try { return keepsSpots() ? await mini.kv.get(placesKey(id), ws) : null; } catch { return null; }
  };
  placeActs.current = async (id, action) => {
    const ws = workspace.current;
    const moreId = /^place:/.test(action) ? action.slice("place:".length) : null;
    if (action === "place" || moreId) {
      if (!(selRef.current.kind === "note" && selRef.current.id === id) && !await openNote(id)) return { done: false };
      let spot: unknown = null;
      try { spot = keepsSpots() ? await mini.kv.get(spotKey(id), ws) : null; } catch { spot = null; }
      // Another place in the note: its own spot, from the more places kept beside the first.
      const places = moreId ? await readPlaces(id, ws) : undefined;
      if (moreId) spot = morePlacesIn(places).find((p) => p.id === moreId)?.spot ?? null;
      // Let the opened note's text reach the text box and the preview first (a render, usually the next task).
      const drawn = () => shownSel.current.kind === "note" && shownSel.current.id === id;
      for (let i = 0; i < 40 && !drawn(); i++) await new Promise((r) => setTimeout(r, 25));
      if (ws !== workspace.current || selRef.current.kind !== "note" || selRef.current.id !== id || !drawn()) return { done: false };
      if (!isSpot(spot)) {
        if (moreId) { const gone = "This place is no longer kept in this note."; mini.ui.toast(gone); announce(gone); }
        return { done: true, found: "none" };
      }
      const text = draftRef.current;
      const r = resolveSpot(text, spot);
      showSpot(text, r.pos, r.end, taRef.current, previewRef.current);
      // Gravity (labs): "you land exactly there, with the paragraph lit" (placeLight.ts). Only shows, and only for a spot found by its words.
      const lit = gravityLab.on && placeLights(r, spot) && lightPlace(text, r.pos, r.end, taRef.current, previewRef.current, caretTop);
      const note = spotNote(r, spot);
      if (note) { mini.ui.toast(note); announce(note); }
      if (r.found === "moved") void republishPlace(id, moreId ? undefined : "moved", places);
      return lit ? { done: true, found: r.found, lit: true } : { done: true, found: r.found };
    }
    if (!keepsSpots()) throw new Error("Notes keeps places only for notes in your own workspace.");
    if (action === "addPlace") {
      if (selRef.current.kind !== "note" || selRef.current.id !== id) throw new Error("Open this note first, then keep another place in it.");
      if (!notesRef.current?.find((x) => x.id === id)?.pinned) throw new Error("Pin this note first: a pin is a place.");
      let first: unknown = null;
      try { first = await mini.kv.get(spotKey(id), ws); } catch { first = null; }
      if (!isSpot(first)) throw new Error("Remember a spot in this note first, then keep another place.");
      const had = await readPlaces(id, ws);
      const more = morePlacesIn(had);
      if (more.length >= MAX_MORE_PLACES) throw new Error(`This note already keeps ${MAX_MORE_PLACES + 1} places. Forget one to keep another.`);
      const text = draftRef.current;
      const at = readSpotPosition(text, taRef.current, previewRef.current);
      const spot = spotAt(text, at.pos, at.end, Date.now(), at.view === true);
      if (sameSpot(spot, first) || more.some((p) => sameSpot(spot, p.spot))) {
        const same = "This note already keeps a place here.";
        mini.ui.toast(same); announce(same);
        return { done: false };
      }
      const placeId = Math.random().toString(36).slice(2, 10) || "p";
      const next = addMorePlace(had, placeId, spot);
      if (morePlacesIn(next).length === more.length) throw new Error("Couldn't keep another place in this note. Try again.");
      try { await mini.kv.set(placesKey(id), next, ws); } catch (e) { throw new Error(explain(e)); }
      const name = morePlaceStates(titleOf(text), text, next).find((p) => p.id === placeId)?.name ?? titleOf(text);
      const kept = `Mini will bring you back here too, as ${name}`;
      mini.ui.toast(kept); announce(kept);
      void republishPlace(id, undefined, next);
      return { done: true, placeId };
    }
    const forget = /^(movedPlace|forgetPlace):/.exec(action);
    if (forget) {
      const placeId = action.slice(forget[0].length);
      const next = forgetMorePlace(await readPlaces(id, ws), placeId, Date.now());
      if (!next) throw new Error("This place is no longer kept in this note.");
      try { await mini.kv.set(placesKey(id), next, ws); } catch (e) { throw new Error(explain(e)); }
      void republishPlace(id, undefined, next);
      return { done: true };
    }
    if (action.startsWith("restorePlace:")) {
      const next = restoreMorePlace(await readPlaces(id, ws), action.slice("restorePlace:".length), Date.now());
      if (!next) throw new Error("That place can't be brought back now.");
      try { await mini.kv.set(placesKey(id), next, ws); } catch (e) { throw new Error(explain(e)); }
      void republishPlace(id, undefined, next);
      return { done: true };
    }
    if (action === "spot") {
      if (selRef.current.kind !== "note" || selRef.current.id !== id) throw new Error("Open this note first, then remember a spot in it.");
      if (!notesRef.current?.find((x) => x.id === id)?.pinned) throw new Error("Pin this note first: a pin is a place.");
      const spot = await keepSpot(id);
      if (!spot) throw new Error("Couldn't keep a spot in this note. Try again.");
      const title = titleOf(draftRef.current);
      mini.ui.toast(spot.sel ? `Mini will bring you back to this passage in ${title}` : `Mini will bring you back here in ${title}`);
      void republishPlace(id, "kept");
      return { done: true };
    }
    if (action !== "forgetSpot") return { done: false };
    try { await mini.kv.delete(spotKey(id), ws); } catch (e) { throw new Error(explain(e)); }
    void republishPlace(id, null);
    return { done: true };
  };
  const isDeleteReviewCurrent = (review: DeleteReview) =>
    deleteReview.current === review && selRef.current.kind === "note" && selRef.current.id === review.id &&
    workspace.current === review.workspace && mini.context?.workspace === review.workspace &&
    roomRef.current === review.room && navigation.current === review.navigation;
  const remove = async () => {
    if (sel.kind !== "note" || deletingRef.current || !confirmDelete || !isDeleteReviewCurrent(confirmDelete)) return;
    if (readOnlyRef.current) { setConfirmDelete(null); denied(); return; }
    if (workspace.current !== mini.context?.workspace) { setSave("error"); setSaveErr(WS_CHANGED); return; }
    const ws = workspace.current;
    const id = sel.id;
    const originalRoom = roomRef.current;
    const originalStore = store.current;
    const inRoom = !!originalRoom;
    const inScope = () => ws === workspace.current && ws === mini.context?.workspace
      && roomRef.current === originalRoom && store.current === originalStore;
    deletingRef.current = { id, ws }; setDeleting(id);
    const nav = ++navigation.current;
    setConfirmDelete(null);
    try {
      if (!await flush() || !inScope() || navigation.current !== nav || readOnlyRef.current) return;
      const gone = !inRoom ? notesRef.current?.find((n) => n.id === id) : undefined;
      await originalStore.remove(id, ws);
      if (!inScope()) return;
      listVersion.current++;
      setNotes((c) => (c ?? []).filter((n) => n.id !== id));
      if (!inRoom) {
        trashRequest.current++;
        // It is in Trash now, not gone: show it there and let the toast take the delete back.
        if (gone) setTrash((c) => [{ ...gone, trashedAt: Date.now() }, ...(c ?? []).filter((n) => n.id !== id)]);
        lastTrashed.current = { id, ws };
      }
      if (selRef.current.kind === "note" && selRef.current.id === id) {
        pending.current = null;
        setSel({ kind: "none" }); selRef.current = { kind: "none" }; setDraft("");
      }
      // One surface (labs): the delete is this note's only; a sticky with the same words stays on its canvas and stops following.
      mini.ui.toast(stillOn(unlinkTrashed(ws ?? "", id) ?? [], inRoom ? "Note deleted" : "Note moved to Trash"), inRoom ? undefined : UNDO);
    } catch (e) {
      if (!inScope() || navigation.current !== nav) return;
      setError(explain(e));
      if (selRef.current.kind === "note" && selRef.current.id === id && pending.current !== null) { setSave("error"); setSaveErr(explain(e)); }
    }
    finally { deletingRef.current = null; setDeleting(null); }
  };

  // ---- trash: deleted notes wait here until they are restored or deleted for good
  const openTrash = useCallback(async () => { if (roomRef.current) return; setViewScope("trash"); setTag(null); await loadTrash(); }, [loadTrash]);
  const closeTrash = () => {
    navigation.current++;
    setViewScope("notes");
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
    const account = mini.context?.account;
    const generation = connectGen.current;
    const stillPersonal = () => generation === connectGen.current && !connecting.current && !roomRef.current
      && ws === workspace.current && ws === mini.context?.workspace && account === mini.context?.account;
    if (ws !== mini.context?.workspace) { setError(WS_CHANGED); return; }
    if (!stillPersonal()) return;
    const key = JSON.stringify([account, ws, id]);
    if (restoringTrash.current.has(key)) return;
    restoringTrash.current.add(key);
    const nav = navigation.current;
    try {
      const note = await api.restore(id, ws);
      if (!stillPersonal()) return;
      upsert(note);
      trashRequest.current++;
      setTrash((c) => (c ? c.filter((n) => n.id !== id) : c));
      if (lastTrashed.current?.id === id) lastTrashed.current = null;
      // Restore the list even after navigation, but open the note only if the user is still in the original view.
      const s = selRef.current;
      if (nav === navigation.current && (s.kind === "none" || (s.kind === "trash" && s.id === id))) {
        navigation.current++;
        pending.current = null; setSave("idle"); setSaveErr(null); setDraft(note.text);
        const next: Sel = { kind: "note", id }; selRef.current = next; setSel(next); setViewScope("notes");
      }
      mini.ui.toast("Note restored");
    } catch (e) {
      if (stillPersonal()) setError(explain(e));
    } finally { restoringTrash.current.delete(key); }
  };
  const undoDelete = async () => {
    const last = lastTrashed.current;
    if (!last || last.ws !== workspace.current || last.ws !== mini.context?.workspace) return;
    lastTrashed.current = null;
    await restoreNote(last.id);
  };
  const purge = async (target: PurgeChoice) => {
    if (purgeFlight.current || purgeReview.current !== target) return;
    const ws = workspace.current;
    setConfirmPurge(null);
    if (ws !== mini.context?.workspace) { setError(WS_CHANGED); return; }
    if (target.kind === "all") {
      const current = new Map((trash ?? []).map(note => [note.id, note.trashedAt]));
      if (trashError !== null || !target.reviewed.length || current.size !== target.reviewed.length ||
          target.reviewed.some(note => !current.has(note.id) || current.get(note.id) !== note.trashedAt)) {
        setError("Trash changed. Review the updated list before emptying it.");
        return;
      }
    }
    const reviewed = target.kind === "all" ? target.reviewed : [target];
    const gone: string[] = [];
    purgeFlight.current = true;
    setError(null);
    setPurging(true);
    try {
      for (const { id, trashedAt } of reviewed) {
        if (ws !== workspace.current || ws !== mini.context?.workspace) return;
        if (typeof trashedAt !== "number" || !Number.isSafeInteger(trashedAt) || trashedAt < 0) {
          throw new Error("Retry Trash to reload the reviewed timestamp.");
        }
        const deleted = await api.remove(id, ws, true, trashedAt);
        if (deleted !== true) throw new Error("Check Trash before trying again.");
        gone.push(id);
      }
      if (ws === workspace.current && ws === mini.context?.workspace) {
        mini.ui.toast(target.kind === "all"
          ? `${gone.length} reviewed ${gone.length === 1 ? "note" : "notes"} deleted permanently`
          : "Note deleted permanently");
      }
    } catch (e) {
      if (ws === workspace.current && ws === mini.context?.workspace) {
        trashRequest.current++;
        setTrashError(`Confirmed ${gone.length} of ${reviewed.length} permanent deletions. ${explain(e)}`);
      }
    }
    finally {
      purgeFlight.current = false;
      setPurging(false);
      if (gone.length && ws === workspace.current && ws === mini.context?.workspace) {
        trashRequest.current++;
        setTrash((c) => (c ? c.filter((n) => !gone.includes(n.id)) : c));
        if (lastTrashed.current && gone.includes(lastTrashed.current.id)) lastTrashed.current = null;
        const s = selRef.current;
        if (s.kind === "trash" && gone.includes(s.id)) { selRef.current = { kind: "none" }; setSel({ kind: "none" }); }
      }
    }
  };
  acts.current = { startNew, back, focusSearch, select, openTrashed, openTrash, undoDelete };

  // Patch cables (labs; src/cables.ts): a cable the person plugged into this pane adds a line to the open note, through the
  // same path as typing; Undo takes that line back out while it is still there. Only the shell sends these commands.
  const cableState = (): CableState => {
    const open = selRef.current;
    return {
      team: team && !personalCopy, readOnly: readOnlyRef.current, conflict: !!conflictRef.current,
      trash: open.kind === "trash" || (open.kind === "none" && viewScope === "trash"),
      locked: open.kind === "note" && deletingRef.current?.id === open.id,
    };
  };
  const cableStateRef = useRef(cableState); cableStateRef.current = cableState;
  const cableNow = (): string | null => cableRefusal(cableState());
  const cableActs = useRef({ in: async (_i: unknown): Promise<{ ok: boolean; reason?: string }> => ({ ok: false }), undo: async (_i: unknown): Promise<{ ok: boolean; reason?: string }> => ({ ok: false }) });
  cableActs.current = {
    in: async (input) => {
      const line = cableText(input);
      if (!line) return { ok: false, reason: "Nothing to add." };
      const no = cableNow();
      if (no) return { ok: false, reason: no };
      if (selRef.current.kind === "none") {
        if (!await beginNew(false)) return { ok: false, reason: "Notes could not open a new note for it." };
        onInput(line);
      } else onInput(appendLine(draftRef.current, line));
      const from = (input as { from?: unknown } | null)?.from;
      announce(`Added a line${typeof from === "string" && from ? ` from ${from.slice(0, 40)}` : ""}.`);
      return { ok: true };
    },
    undo: async (input) => {
      const no = cableNow();
      if (no) return { ok: false, reason: no };
      const next = removeLine(draftRef.current, cableText(input));
      if (next === null) return { ok: false, reason: "That line is no longer in the note open in Notes." };
      onInput(next);
      announce("Took the line back out.");
      return { ok: true };
    },
  };
  useEffect(() => {
    const offIn = mini.handle(CABLE_IN, (input: unknown) => cableActs.current.in(input));
    const offUndo = mini.handle(CABLE_UNDO, (input: unknown) => cableActs.current.undo(input));
    return () => { offIn(); offUndo(); };
  }, []);

  // Circle it (labs; src/ink.ts, src/inkView.ts): the shell reads a pen stroke over this pane and asks which block of the open
  // note is under it (`ink.at`, read only). Only after the person pressed Do it does it pick (select) a block or cut one, which
  // goes through the same path as typing; a cut can be put back (`ink.uncut`). Only the shell sends these commands.
  const onInputRef = useRef(onInput); onInputRef.current = onInput;
  const inkActs = useRef<ReturnType<typeof makeInkActs> | null>(null);
  inkActs.current ??= makeInkActs({
    text: () => draftRef.current,
    noteId: () => (selRef.current.kind === "note" ? selRef.current.id : null),
    ta: () => taRef.current,
    preview: () => previewRef.current,
    // A cut is the person's own edit, like typing, so a team note takes it; the rest of the cable's reasons hold.
    refusal: () => cableRefusal({ ...cableStateRef.current(), team: false }),
    edit: (next) => onInputRef.current(next),
    announce: (t) => announce(t),
  });
  // Each edit of the open note moves the paragraphs an arrow's cable follows (one edited stretch at a time).
  useEffect(() => { inkActs.current?.track(); }, [draft]);
  useEffect(() => {
    const ink = () => inkActs.current;
    const offs = [
      mini.handle(INK_AT, (input: unknown) => ink()?.at(input) ?? { block: null }),
      mini.handle(INK_PICK, (input: unknown) => ink()?.pick(input) ?? { ok: false, reason: "Notes is not ready." }),
      mini.handle(INK_CUT, (input: unknown) => ink()?.cut(input) ?? { ok: false, reason: "Notes is not ready." }),
      mini.handle(INK_UNCUT, (input: unknown) => ink()?.uncut(input) ?? { ok: false, reason: "Notes is not ready." }),
      // An arrow's cable follows its paragraph as it changes (Patch cables): the shell asks for it now and then. Reads only.
      mini.handle(INK_FOLLOW, (input: unknown) => ink()?.follow(input) ?? { ok: false, reason: "Notes is not ready." }),
      mini.handle(INK_FOLLOW_READ, (input: unknown) => ink()?.read(input) ?? { ok: false, reason: "Notes is not ready." }),
    ];
    return () => { for (const off of offs) off(); };
  }, []);

  // One surface (labs; src/surface.ts, CONTRACT § 5): a note can be the same object as a sticky on a Canvas board. The shell keeps
  // the link on this device and sends `surface.state`; Notes follows the object's text into the note and sends its own edits back.
  // With the lab off the shell sends nothing (or `{ on: false }`) and none of this shows.
  const surfaceApi = (): typeof mini.surface | undefined => { try { return (mini as { surface?: typeof mini.surface }).surface; } catch { return undefined; } };
  const [surf, setSurf] = useState<SurfaceState>({ on: false, objects: [] });
  const surfRef = useRef(surf); surfRef.current = surf;
  const placementEpoch = useRef(0);
  /** Per object, the text Notes and the object last agreed on; per note, text being written into it now. */
  const surfSync = useRef({ base: new Map<string, string>(), applying: new Map<string, string>() });
  /** A note went to Trash by any path: its link ends, so a canvas does not keep saying "Also in Notes". Where it still is, or null if it was not linked. */
  const unlinkTrashed = (ws: string, id: string): string[] | null => {
    const link = surfaceOf(surfRef.current, ws, id);
    if (!link) return null;
    surfaceApi()?.unlink(link.id, "deleted");
    setSurf((cur) => ({ ...cur, objects: cur.objects.filter((o) => o.id !== link.id) }));
    return link.elsewhere.map((e) => e.where);
  };
  const stillOn = (stays: string[], done: string) => (stays.length ? `${done}. Still on ${stays.join(", ")}.` : done);
  /**
   * A sticky or a card the person put in Notes from its side (`surface.take`): a new note on this device with its words, the
   * same object, not a copy. Only notes on this device take one, as for "Put on …" from here; anything else is said in words.
   */
  const surfaceTake = useRef(async (_t: { id: string; text: string }): Promise<SurfaceTakeAnswer> => ({ refused: "Notes is not open yet." }));
  surfaceTake.current = async ({ id, text }) => {
    const no = takeRefusal({ onDevice: store.current === api && !team, readOnly: readOnlyRef.current, loaded: notesRef.current !== null });
    const ws = workspace.current;
    if (no || !ws || ws !== mini.context?.workspace) return { refused: no ?? "Notes is not open yet." };
    const r = await store.current.create(text, false, ws);
    if (ws === workspace.current) upsert(r.note);
    surfSync.current.base.set(id, r.note.text);
    announce(takenWords(titleOf(r.note.text)));
    if (selRef.current.kind === "none" && ws === workspace.current) void openNote(r.id);
    return { place: { scope: ws, item: r.id, where: NOTES_WHERE, params: { noteId: r.id } } };
  };
  useEffect(() => {
    const sf = surfaceApi();
    if (!sf) return;
    const off = sf.onState((st) => {
      if (!st.on) placementEpoch.current++;
      setSurf(st);
    });
    const offTake = sf.onTake(async (t) => {
      // Notes that are still loading get a moment; anything else that stands in the way is said, never worked around.
      for (let i = 0; i < 20 && notesRef.current === null; i++) await new Promise((res) => setTimeout(res, 250));
      return surfaceTake.current(t);
    });
    sf.hello();
    return () => { off(); offTake(); };
  }, []);
  const surfaceWs = ctx?.workspace ?? "";
  const surfaceNow = (): string | null => {
    const open = selRef.current;
    return surfaceRefusal({
      onDevice: store.current === api && !team, readOnly: readOnlyRef.current, conflict: !!conflictRef.current,
      trash: open.kind === "trash", locked: open.kind === "note" && deletingRef.current?.id === open.id,
    });
  };
  // Follow the object: a newer text from the canvas goes into the note (through the same update as typing would); a change made
  // here goes back. The note being typed in is left alone until it is saved.
  useEffect(() => {
    const sf = surfaceApi();
    if (!sf || !surf.on || !notes || store.current !== api || team) return;
    const ws = surfaceWs;
    const open = selRef.current;
    // In step now: that text is what both sides last agreed on.
    for (const o of surf.objects) for (const h of o.here) if (h.scope === ws && notes.find((n) => n.id === h.item)?.text === o.text) surfSync.current.base.set(o.id, o.text);
    const steps = surfaceSteps(surf.objects, ws, (id) => notes.find((n) => n.id === id)?.text, {
      ...surfSync.current,
      hold: (id) => open.kind === "note" && open.id === id && (pending.current !== null || saving.current),
    });
    if (!steps.length) return;
    const { base, applying } = surfSync.current;
    for (const st of steps) {
      if (st.kind === "push") { base.set(st.id, st.text); sf.edit(st.id, st.text); continue; }
      if (st.kind === "seen") { base.set(st.id, notes.find((n) => n.id === st.item)?.text ?? ""); sf.seen(st.id, st.rev); continue; }
      base.set(st.id, st.text); applying.set(st.item, st.text);
      void follow(st, ws);
    }
    setSurf((cur) => afterSteps(cur, steps));
  }, [surf, notes, surfaceWs, team]);
  async function follow(st: Extract<SurfaceStep, { kind: "apply" }>, ws: string) {
    const { applying } = surfSync.current;
    try {
      const n = await store.current.update(st.item, { text: st.text }, ws);
      if (ws !== workspace.current || ws !== mini.context?.workspace) return;
      upsert(n);
      const open = selRef.current;
      if (open.kind === "note" && open.id === st.item && pending.current === null) setDraft(n.text);
      surfaceApi()?.seen(st.id, st.rev);
      announce(`${titleOf(n.text) || "The note"} changed elsewhere, and here too.`);
    } catch (e) { setError(explain(e)); }
    finally { if (applying.get(st.item) === st.text) applying.delete(st.item); }
  }
  const openLink = sel.kind === "note" ? surfaceOf(surf, surfaceWs, sel.id) : undefined;
  // "Put on a canvas" places it as a sticky on the canvas open beside; "Put on a board" as a card on the Team board's personal
  // board, in the column the person picks there. Either way it stays one note.
  const putOnOther = async (to: typeof CANVAS_APP | typeof BOARD_APP) => {
    const sf = surfaceApi(), open = selRef.current;
    if (!sf || open.kind !== "note") return;
    const no = surfaceNow();
    if (no) { announce(no); return; }
    const epoch = placementEpoch.current, nav = navigation.current;
    if (!await flush() || epoch !== placementEpoch.current || !surfRef.current.on ||
        nav !== navigation.current || surfaceWs !== workspace.current || surfaceWs !== mini.context?.workspace) return;
    const text = draftRef.current;
    if (tooLongForSticky(text)) { announce(TOO_LONG); mini.ui.toast(TOO_LONG); return; }
    // a note that is already linked keeps what it last agreed on with the object; only a new link starts over
    if (!surfaceOf(surfRef.current, surfaceWs, open.id)) surfSync.current.base.delete(open.id);
    if (sf.put({ scope: surfaceWs, item: open.id, where: NOTES_WHERE, params: { noteId: open.id } }, text, to)) {
      announce(to === CANVAS_APP ? "Putting this note on a canvas. It stays one note: edit it in either place." : "Putting this note on a board. Pick its column on the Team board. It stays one note: edit it in any place.");
    }
  };
  /** "Also on…": the places this note can be put, as the shell offers them, at the button that opened it. */
  const [alsoMenu, setAlsoMenu] = useState<{ x: number; y: number } | null>(null);
  const separateCopy = () => {
    const link = openLink;
    if (!link || !surfaceApi()?.unlink(link.id, "copy")) return;
    const said = separateWords(link.elsewhere.map((e) => e.where));
    setSurf((cur) => ({ ...cur, objects: cur.objects.filter((o) => o.id !== link.id) }));
    mini.ui.toast(said); announce(said);
  };
  // Living seams, Undo one item (labs; src/seams.ts): a paste or drop that lands in the note being written is kept here,
  // in memory, with a token the shell gets in its place; the person's Undo in the seam's ledger sends the token back and
  // Notes takes it back out, through the same path as typing, while the note is open and the text is as it landed.
  const landings = useRef(createLandings());
  const seamUndoActs = useRef(async (_i: unknown): Promise<{ ok: boolean; reason?: string }> => ({ ok: false }));
  seamUndoActs.current = async (input) => {
    const token = (input as { landing?: unknown } | null | undefined)?.landing;
    const l = landings.current.get(token);
    if (!l || typeof token !== "string") return { ok: false, reason: "Notes no longer knows where that went." };
    const open = selRef.current;
    const no = seamUndoRefusal({
      readOnly: readOnlyRef.current, conflict: !!conflictRef.current,
      trash: open.kind === "trash" || (open.kind === "none" && viewScope === "trash"),
      locked: open.kind === "note" && deletingRef.current?.id === open.id,
      openNote: open.kind === "note" ? open.id : null,
    }, l.noteId);
    if (no) return { ok: false, reason: no };
    const next = undoLanding(draftRef.current, l);
    if (next === null) return { ok: false, reason: "It was changed since, so Notes left it as it is." };
    landings.current.drop(token);
    draftRef.current = next;
    onInput(next);
    announce("Took it back out of the note.");
    return { ok: true };
  };
  // Take the change into what landed here: swap it for the passage as it reads where it came from, through the same path
  // as typing, only while the note is open in this pane and what landed is still as it landed. Undo afterwards puts back
  // what the first paste replaced.
  const seamUpdateActs = useRef(async (_i: unknown): Promise<{ ok: boolean; reason?: string }> => ({ ok: false }));
  seamUpdateActs.current = async (input) => {
    const { landing: token, text } = (input ?? {}) as { landing?: unknown; text?: unknown };
    const l = landings.current.get(token);
    if (!l || typeof token !== "string") return { ok: false, reason: "Notes no longer knows where that went." };
    if (typeof text !== "string" || !text.trim() || text.length > SEAM_TAKE_MAX) return { ok: false, reason: "Notes could not take that change." };
    const open = selRef.current;
    const no = seamUndoRefusal({
      readOnly: readOnlyRef.current, conflict: !!conflictRef.current,
      trash: open.kind === "trash" || (open.kind === "none" && viewScope === "trash"),
      locked: open.kind === "note" && deletingRef.current?.id === open.id,
      openNote: open.kind === "note" ? open.id : null,
    }, l.noteId);
    if (no) return { ok: false, reason: no };
    const next = swapLanding(draftRef.current, l, text);
    if (next === null) return { ok: false, reason: "It was changed since, so Notes left it as it is." };
    l.at = next.at; l.inserted = text;
    draftRef.current = next.draft;
    onInput(next.draft);
    announce("Took the change into the note.");
    return { ok: true };
  };
  // Quote the selection (labs; src/seams.ts): the person pressed "Quote into Notes" on the Lasso card beside text selected
  // in the pane next to this one. The quote goes where they were writing in the note open here (or at its end), with its
  // source under it, through the same path as typing, and the landing token lets the seam's ledger take it back out.
  const quoteCaret = useRef<{ noteId: string; at: number; text: string } | null>(null);
  const seamQuoteActs = useRef(async (_i: unknown): Promise<{ ok: boolean; reason?: string; landing?: string }> => ({ ok: false }));
  seamQuoteActs.current = async (input) => {
    const q = parseSeamQuote(input);
    if (!q) return { ok: false, reason: "Notes could not read that quote." };
    const open = selRef.current;
    const no = seamQuoteRefusal({
      readOnly: readOnlyRef.current, conflict: !!conflictRef.current,
      trash: open.kind === "trash" || (open.kind === "none" && viewScope === "trash"),
      locked: open.kind === "note" && deletingRef.current?.id === open.id,
      openNote: open.kind === "note" ? open.id : null,
    });
    if (no || open.kind !== "note") return { ok: false, reason: no ?? "Open a note in that pane, then quote into it." };
    const draft = draftRef.current;
    const ta = taRef.current;
    const at = ta && document.activeElement === ta ? ta.selectionEnd : quoteAt(quoteCaret.current, open.id, draft);
    const put = insertQuote(draft, at, quoteBlock(q));
    draftRef.current = put.draft;
    onInput(put.draft);
    const landing = landings.current.add({ noteId: open.id, at: put.at, inserted: put.inserted, replaced: "" });
    return { ok: true, landing };
  };
  useEffect(() => {
    const offQuote = mini.handle(SEAM_QUOTE, (input: unknown) => seamQuoteActs.current(input));
    const offLand = landSeams((e) => {
      const ta = taRef.current;
      const open = selRef.current;
      if (!ta || e.target !== ta || open.kind !== "note" || readOnlyRef.current) return null;
      const noteId = open.id, before = ta.value;
      return () => {
        const now = selRef.current;
        if (taRef.current !== ta || now.kind !== "note" || now.id !== noteId) return null;
        const edit = landedEdit(before, ta.value);
        return edit ? landings.current.add({ noteId, ...edit }) : null;
      };
    });
    const offUndo = mini.handle(SEAM_UNDO, (input: unknown) => seamUndoActs.current(input));
    // A living source: the passage as it reads now, only on the person's "Take the change" in the seam's ledger.
    const offSource = mini.handle(SEAM_SOURCE, (input: unknown) => {
      const open = shownSel.current;
      if (open.kind === "note") sources.current.seen(open.id, draftRef.current);
      return sources.current.take((input as { source?: unknown } | null | undefined)?.source);
    });
    const offUpdate = mini.handle(SEAM_UPDATE, (input: unknown) => seamUpdateActs.current(input));
    // A quote's source (round seventy-four): the shell asks only on the person's press of "Quote into ...", for the note a
    // selection here named; Notes answers that note's title (the open note as it reads now) and opens nothing.
    const offCite = mini.handle(SEAM_CITE, (input: unknown) => notesCite(input, (id) => {
      const open = shownSel.current;
      if (open.kind === "note" && open.id === id) return titleOf(draftRef.current);
      return notesRef.current?.find((n) => n.id === id)?.title ?? null;
    }));
    return () => { offQuote(); offLand(); offUndo(); offSource(); offUpdate(); offCite(); };
  }, []);
  // Baton (labs, core setting `labs.baton`; src/baton.ts): the person holds the pen while they type. An edit the Agent
  // makes to the note open here (stamped by the worker as an agent's) is held instead of landing under their cursor: the
  // person's text goes back into the note (the Agent's version stays in History), and once they stop typing for a moment,
  // or press the marker, the held edits are rebased onto what they wrote and listed to take or drop. Only notes on this
  // device: a team note settles a second writer through the room's conflict notice instead.
  const [batonOn, setBatonOn] = useState(batonLab.on);
  // The shell's switch arrives right after `init`, which can be between the first render and this effect: read it again
  // on subscribing, or a note opened (or reloaded) with the lab on would never hold anything.
  useEffect(() => { setBatonOn(batonLab.on); return batonLab.subscribe(setBatonOn); }, []);
  const batonOnRef = useRef(batonOn); batonOnRef.current = batonOn;
  const baton = useRef(createBaton());
  const [holder, setHolder] = useState<Holder>("you");
  const [held, paintHeld] = useState<HeldEdit[]>([]);
  const heldRef = useRef(held);
  /** The note whose kept list this pane has read back (or tried to): until then it writes none, so it cannot overwrite it. */
  const batonLoaded = useRef<string | null>(null);
  const batonKeeping = useRef<Promise<void>>(Promise.resolve());
  /** Keep the held list beside the open note on this device, or remove it once nothing waits. Writes go one after another. */
  const batonKeep = (next: readonly HeldEdit[]) => {
    const id = batonBase.current?.id;
    if (!id || batonLoaded.current !== id || store.current !== api || team) return;
    const ws = workspace.current;
    const kept = packHeld(next, batonBase.current?.agentLast ?? null);
    batonKeeping.current = batonKeeping.current.then(async () => {
      try { if (kept) await mini.kv.set(heldKey(id), kept, ws); else await mini.kv.delete(heldKey(id), ws); }
      catch { /* not kept for a reload; the Agent's text is still in History */ }
    });
  };
  const setHeld = (next: HeldEdit[]) => { heldRef.current = next; paintHeld(next); batonKeep(next); };
  const [batonReview, setBatonReview] = useState(false);
  /** The last take, for one Undo while the note still reads as it left it. */
  const [batonUndo, setBatonUndo] = useState<{ before: string; after: string; edits: HeldEdit[] } | null>(null);
  const batonPause = useRef<number>();
  const batonIds = useRef(0);
  /** Ids stay unique across reloads: a kept list's ids came from an earlier pane. */
  const batonTag = useRef(Date.now().toString(36));
  function batonClear() {
    // Edits that were waiting are not taken and not lost (History has the Agent's text), and the person hears so.
    if (heldRef.current.length) { const said = setAsideWords(heldRef.current.length); mini.ui.toast(said); announce(said); }
    heldRef.current = []; paintHeld([]); setBatonReview(false); setBatonUndo(null); batonLoaded.current = null;
    baton.current.reset(); setHolder("you");
    window.clearTimeout(batonPause.current);
  }
  const batonHere = (): boolean => {
    const open = selRef.current;
    return batonOnRef.current && store.current === api && !team && open.kind === "note" && !readOnlyRef.current && !conflictRef.current && deletingRef.current?.id !== open.id;
  };
  /** The person typed: they hold the pen, and the review folds back into the marker until they stop for a moment. */
  const batonTyped = () => {
    if (!batonOnRef.current) return;
    if (baton.current.holder !== "you") { baton.current.typed(); setHolder("you"); announce("You have the pen again."); }
    else baton.current.typed();
    if (heldRef.current.length) setBatonReview(false);
    batonAfterPause();
  };
  /** Once the person has stopped typing for a moment, show what is held. */
  const batonAfterPause = () => {
    window.clearTimeout(batonPause.current);
    batonPause.current = window.setTimeout(() => { if (heldRef.current.length && !baton.current.typing()) setBatonReview(true); }, BATON_PAUSE_MS);
  };
  const batonActs = useRef({ check: async () => {}, load: async () => {} });
  /** Read back what this pane held for the open note before a reload (or before the note was left), and show it. */
  batonActs.current.load = async () => {
    const open = selRef.current;
    if (!batonHere() || open.kind !== "note" || batonLoaded.current === open.id) return;
    const ws = workspace.current, id = open.id;
    let v: unknown = null;
    try { v = await mini.kv.get(heldKey(id), ws); } catch { v = null; }
    const now = selRef.current;
    if (ws !== workspace.current || now.kind !== "note" || now.id !== id || !batonHere() || batonLoaded.current === id) return;
    if (batonBase.current?.id !== id) batonBase.current = { id, saved: draftRef.current, agentLast: null };
    batonLoaded.current = id;
    const got = unpackHeld(v);
    if (!got?.held.length) { if (heldRef.current.length) batonKeep(heldRef.current); return; }
    if (batonBase.current.agentLast === null) batonBase.current.agentLast = got.agentLast;
    // An Agent write held while this was being read joins the kept ones, newest last.
    const fresh = heldRef.current.filter((h) => !got.held.some((k) => k.id === h.id));
    setHeld(holdMore(got.held, fresh));
    announce(`${markerWords(heldRef.current.length)}.`);
    if (!baton.current.typing()) setBatonReview(true); else batonAfterPause();
  };
  batonActs.current.check = async () => {
    if (!batonHere()) return;
    const open = selRef.current;
    if (open.kind !== "note") return;
    // The kept list first (once per note), so an edit held now is written alongside it, never over it.
    if (batonLoaded.current !== open.id) await batonActs.current.load();
    const ws = workspace.current, id = open.id;
    let n: Note | undefined;
    try { n = await mini.kv.get<Note>(KEY_PREFIX + id, ws); } catch { return; }
    const now = selRef.current;
    if (!n || typeof n.text !== "string" || n.trashedAt !== undefined || ws !== workspace.current || now.kind !== "note" || now.id !== id || !batonHere()) return;
    if (batonBase.current?.id !== id) batonBase.current = { id, saved: draftRef.current, agentLast: null };
    const base = batonBase.current;
    const text = n.text;
    // Only an agent's write that this pane has not seen yet; the pane's own saves come back here too.
    if (n.editedBy !== "agent" || text === base.saved || text === draftRef.current) return;
    if (text === base.agentLast) {
      // The same write again (a retry): nothing new to hold, but the note goes back to the person's text while they hold the pen.
      if (baton.current.holder === "you") { pending.current = draftRef.current; window.clearTimeout(timer.current); void runSave(); }
      return;
    }
    const before = likelyBase(base.agentLast === null ? [base.saved] : [base.saved, base.agentLast], text);
    base.agentLast = text;
    if (baton.current.straightIn(draftRef.current === base.saved && pending.current === null && !saving.current)) {
      // The Agent has the pen and the note shows what was saved: its edit goes straight in, as it is already stored.
      base.saved = text; draftRef.current = text; setDraft(text);
      upsert({ ...n, title: titleOf(text) });
      announce("The Agent changed this note.");
      return;
    }
    setHeld(holdMore(heldRef.current, heldFrom(before, text, () => `b${batonTag.current}_${++batonIds.current}`)));
    // Held, not applied: the person's text goes back into the note now. The Agent's version is kept in History by the worker.
    pending.current = draftRef.current; window.clearTimeout(timer.current); void runSave();
    announce(`${markerWords(heldRef.current.length)}.`);
    if (!baton.current.typing()) setBatonReview(true); else batonAfterPause();
  };
  useEffect(() => {
    if (!batonOn) { batonClear(); return; }
    const off = mini.on("storage.changed", (e) => {
      const open = selRef.current;
      if ((e.appId !== undefined && e.appId !== "dev.mini.notes") || e.workspace !== workspace.current || open.kind !== "note" || e.key !== KEY_PREFIX + open.id) return;
      void batonActs.current.check();
    });
    const onFocus = () => { void batonActs.current.check(); };
    window.addEventListener("focus", onFocus);
    void batonActs.current.check();
    return () => { off(); window.removeEventListener("focus", onFocus); window.clearTimeout(batonPause.current); };
  }, [batonOn]);
  const batonNote = sel.kind === "note" ? sel.id : null;
  useEffect(() => { if (batonOn && batonNote) void batonActs.current.load(); }, [batonOn, batonNote]);
  const batonItems = useMemo<Rebased[]>(() => {
    if (!batonOn || !held.length || !batonReview) return [];
    return batonRebase(held, draft).items;
  }, [batonOn, held, draft, batonReview]);
  // An edit the note already says (the person wrote the same) is no longer waiting.
  useEffect(() => {
    if (!batonOn || !held.length || !batonReview) return;
    const { already } = batonRebase(held, draft);
    if (already.length) setHeld(withoutIds(heldRef.current, already));
  }, [batonOn, held, draft, batonReview]);
  useEffect(() => { if (batonReview && !held.length) { setBatonReview(false); announce("Nothing from the Agent is waiting."); } }, [held, batonReview]);
  /** Put `next` into the note through the same path as typing, and keep the take for Undo. */
  const batonWrite = (next: string, edits: HeldEdit[], said: string) => {
    const before = draftRef.current;
    setHeld(withoutIds(heldRef.current, edits.map((e) => e.id)));
    draftRef.current = next; onInput(next);
    setBatonUndo({ before, after: next, edits });
    announce(said);
  };
  const batonTake = (item: Rebased, said: string) => {
    if (!batonHere()) return;
    const next = takeItem(draftRef.current, item);
    const edit = heldRef.current.find((h) => h.id === item.id);
    if (next === null || !edit) { announce("The note changed since. Look at the list again."); return; }
    batonWrite(next, [edit], said);
  };
  const currentBatonBatch = () => {
    if (!batonHere()) return false;
    if (heldRef.current === held && draftRef.current === draft) return true;
    announce("The note or waiting edits changed. Review the list again.");
    return false;
  };
  const batonTakeAll = () => {
    if (!currentBatonBatch()) return;
    const { text, taken } = takeAllClean(held, draft);
    if (!taken.length) return;
    batonWrite(text, heldRef.current.filter((h) => taken.includes(h.id)), `Took ${taken.length} of the Agent's edits.`);
  };
  const batonDrop = (ids: string[], said: string) => { setHeld(withoutIds(heldRef.current, ids)); setBatonUndo(null); announce(said); };
  const batonUndoTake = () => {
    const u = batonUndo;
    if (!u || !batonHere() || draftRef.current !== u.after) { setBatonUndo(null); return; }
    setBatonUndo(null);
    setHeld(holdMore(u.edits, heldRef.current));
    draftRef.current = u.before; onInput(u.before);
    announce("Put the note back as it was.");
  };
  const batonHand = async () => {
    if (!batonHere()) return;
    // What the person typed is saved first, so the Agent's next edit lands on the note as they left it.
    if (!await flush()) return;
    baton.current.handToAgent(); setHolder("agent");
    announce("The Agent has the pen. Its edits go straight into this note until you type.");
  };
  const batonTakeBack = () => { baton.current.takeBack(); setHolder("you"); announce("You have the pen again."); };
  const batonShown = batonOn && sel.kind === "note" && store.current === api && !team && !readOnly;
  // Passing paper's Copy (src/duplicate.ts): only on the person's press of Copy in Mini does the shell ask for a duplicate of the
  // note open here; only on their second press after Undo does it ask to delete that copy (to Trash, and only while unchanged).
  // Only notes on this device: a team note would reach the team, so a Copy there opens the same note.
  const dupDeps = useRef<DuplicateDeps | null>(null);
  dupDeps.current = {
    refusal: () => (store.current !== api ? "Copies are made only for notes on this device." : readOnlyRef.current ? "This note is view only." : conflictRef.current ? "Choose which version to keep first." : null),
    open: async () => {
      const s = selRef.current;
      if (s.kind !== "note" || !await flush()) return null;
      const now = selRef.current;
      return now.kind === "note" && now.id === s.id ? { id: s.id, text: draftRef.current } : null;
    },
    create: async (text, forkOf) => {
      const ws = workspace.current;
      const r = await store.current.create(text, false, ws, forkOf);
      if (ws === workspace.current) upsert(r.note);
      return { id: r.id };
    },
    read: async (id) => (await store.current.list()).find((n) => n.id === id)?.text ?? null,
    trash: async (id) => {
      const ws = workspace.current;
      await store.current.remove(id, ws);
      listVersion.current++;
      setNotes((c) => (c ?? []).filter((n) => n.id !== id));
      void loadTrash();
      const stays = unlinkTrashed(ws ?? "", id);
      if (stays) mini.ui.toast(stillOn(stays, "Note moved to Trash"));
    },
  };
  const dupActs = useMemo(() => makeNotesDuplicate(() => dupDeps.current as DuplicateDeps), []);
  useEffect(() => {
    // Optional: a test double of the SDK may have no `duplicate`.
    const offDup = mini.duplicate?.handle((req) => dupActs.duplicate(req)) ?? (() => {});
    const offDiscard = mini.duplicate?.onDiscard((req) => dupActs.discard(req)) ?? (() => {});
    return () => { offDup(); offDiscard(); };
  }, [dupActs]);
  /** The rows' one click handler: stable, so memoised rows are not re-rendered by it, and always the latest `select` / `openTrashed`. */
  const pickRow = useCallback((n: NoteView, trash: boolean) => void (trash ? acts.current.openTrashed(n) : acts.current.select(n)), []);

  // ---- preview: ticking a box rewrites exactly that line and saves; [[links]] open (or offer to create) a note
  const mdActs = useRef({ toggleTask: (_line: number, _checked: boolean) => {}, followLink: (_title: string) => {}, pickTag: (_t: string) => {} });
  mdActs.current = {
    toggleTask: (line: number, checked: boolean) => {
      if (readOnlyRef.current) { denied(); return; }
      const next = toggleTaskLine(draftRef.current, line, checked);
      if (next === draftRef.current) return;
      draftRef.current = next;
      onInput(next);
      void flush();
    },
    followLink: (title: string) => {
      const target = findNoteByTitle(notesRef.current ?? [], title);
      if (target) void openNote(target.id);
      else if (!readOnlyRef.current) setCreateLink({ title, workspace: workspace.current, navigation: navigation.current });
      else denied();
    },
    pickTag: (t: string) => { setViewScope("notes"); setTag((cur) => (cur === t ? null : t)); if (compact && selRef.current.kind !== "none") void back(); },
  };
  const toggleTask = useCallback((line: number, checked: boolean) => mdActs.current.toggleTask(line, checked), []);
  const hasNote = useCallback((title: string) => !!findNoteByTitle(notesRef.current ?? [], title), []);
  const followLink = useCallback((title: string) => mdActs.current.followLink(title), []);
  const cancelLinked = (review: LinkReview) => {
    if (activeLink.current === review) setCreateLink(null);
  };
  const createLinked = async (review: LinkReview) => {
    if (activeLink.current !== review) return;
    setCreateLink(null);
    const { title, workspace: ws } = review;
    if (review.navigation !== navigation.current || ws !== workspace.current || ws !== mini.context?.workspace) return;
    if (readOnlyRef.current) { denied(); return; }
    const nav = ++navigation.current;
    if (!await flush() || nav !== navigation.current || ws !== workspace.current || ws !== mini.context?.workspace) return;
    try {
      const text = `${title}\n\n`;
      const r = await store.current.create(text, false, ws);
      if (ws !== workspace.current || ws !== mini.context?.workspace) return;
      // Recipes by doing (labs): the person pressed Create note here, so a recipe being recorded may keep it as a step, with the
      // same input the action takes (never the workspace guard). The shell keeps it only while recording; it runs nothing.
      mini.actions?.did?.("notes.create.v1", { text });
      upsert(r.note);
      if (nav !== navigation.current) return;
      pending.current = null; setSave("idle"); setSaveErr(null); setDraft(r.note.text);
      const s: Sel = { kind: "note", id: r.id }; selRef.current = s; setSel(s);
      setMode((m) => (m === "preview" ? "write" : m));
      setTimeout(() => { const ta = taRef.current; if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } }, 0);
    } catch (e) {
      if (nav === navigation.current && ws === workspace.current && ws === mini.context?.workspace) setError(explain(e));
    }
  };
  const pickTag = useCallback((t: string) => mdActs.current.pickTag(t), []);
  // Kin (labs.kin, kinLinks.ts): with the lab on, a web link in a note that has a sidebar row opens in Mini's Browser naming
  // that row, so the tab reads "Opened from" the note. Any other link, or the lab off, opens as a plain link, as before.
  const openWebLink = useCallback((url: string): boolean => {
    if (!kinLab.on || !isWebLink(url) || !keepsSpots()) return false;
    const s = selRef.current;
    const row = s.kind === "note" ? kinRowOf(s.id, notesRef.current ?? []) : undefined;
    if (!row) return false;
    void openFromNote(url, row);
    return true;
  }, []);
  // The same in the write view, on the person's own Cmd- or Ctrl-click: the web link under the caret opens as the preview's
  // would. No link there, the lab off or a note without a row, and the click only places the caret, as before.
  const openLinkInWrite = useCallback((e: MouseEvent) => {
    if (!(e.metaKey || e.ctrlKey)) return;
    const ta = e.currentTarget as HTMLTextAreaElement | null;
    if (!ta || ta.selectionStart !== ta.selectionEnd) return;
    const url = webLinkAt(ta.value, ta.selectionStart);
    if (url && openWebLink(url)) e.preventDefault();
  }, [openWebLink]);

  const copy = async () => {
    try { await copyText(draft, taRef.current); return true; } catch { mini.ui.toastError("Could not copy"); return false; }
  };
  /** Pre-mended: the failed save's card while it still describes the save state shown. */
  const failCard = premended && save === "error" && saveFail && saveFail.err === saveErr ? saveFail.card : null;

  // ---- history: earlier versions of the open note (kept by the worker on save), stepped through with the RewindScrubber
  const selId = sel.kind === "note" ? sel.id : null;
  // Replay's drawing belongs to one note: opening another one takes it away.
  useEffect(() => { if (selId && rewindLook && selId !== rewindLook.noteId) setRewindLook(undefined); }, [selId, rewindLook]);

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
        if (e.by?.name) lastBy.current = e.by.name;
        if (open && e.removed.includes(open) && unsynced(open)) {
          showConflict({ id: open, mine: draftRef.current, theirs: "", deleted: true, sentence: conflictSentence(lastBy.current, true, false) });
          return;
        }
        if (open && e.removed.includes(open)) {
          pending.current = null; window.clearTimeout(timer.current);
          selRef.current = { kind: "none" }; setSel({ kind: "none" }); setDraft(""); setSave("idle"); setSaveErr(null);
          announce(e.by ? `${e.by.name} deleted the note you had open.` : "The note you had open was deleted.");
          return;
        }
        const mine = open ? e.entries.find((x) => x.id === open) : undefined;
        // What a teammate typed replaces the text only while nothing of mine is waiting to be saved.
        if (mine) {
          const remote: Remote = { seq: mine.seq, text: mine.value.text, ...(mine.pending ? { pending: true } : {}), ...(lastBy.current ? { by: lastBy.current } : {}) };
          if (conflictRef.current?.id === mine.id && !remote.pending) {
            showConflict({ id: mine.id, mine: pending.current ?? draftRef.current, theirs: remote.text, deleted: false,
              sentence: conflictSentence(remote.by, false, wasOffline), theirsSeq: remote.seq });
            return;
          }
          const v = detect({ base: baseFor(mine.id), remote, mine: draftRef.current, unsynced: unsynced(mine.id) });
          if (v.kind === "adopt") { setDraft(v.text); rebase(mine.id, v.text); }
          else if (v.kind === "conflict") showConflict({ id: mine.id, mine: v.mine, theirs: v.theirs, deleted: false, sentence: conflictSentence(v.by, false, wasOffline), theirsSeq: mine.seq });
          else if (!unsynced(mine.id) && !conflictRef.current) rebase(mine.id, mine.value.text);
          return;
        }
        const n = e.entries.length + e.removed.length;
        if (e.by && n) announce(`${e.by.name} changed ${n} ${n === 1 ? "note" : "notes"}.`);
      }),
      // The room refused a write made on an older version (a queued offline edit that reconnect found outdated).
      room.subscribe("conflict", (c) => {
        const theirs = c.theirs.value?.text;
        if (selRef.current.kind !== "note" || selRef.current.id !== c.id || conflictRef.current) return;
        if (theirs === undefined) { if (unsynced(c.id) || draftRef.current === c.mine.text) showConflict({ id: c.id, mine: draftRef.current, theirs: "", deleted: true, sentence: conflictSentence(lastBy.current, true, false) }); return; }
        const v = detect({ base: baseFor(c.id), remote: { seq: c.theirs.seq, text: theirs }, mine: draftRef.current, unsynced: true });
        if (v.kind === "conflict") showConflict({ id: c.id, mine: v.mine, theirs: v.theirs, deleted: false, sentence: conflictSentence(lastBy.current, false, true), theirsSeq: c.theirs.seq });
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
    const gen = connectGen.current, ws = workspace.current, account = mini.context?.account;
    const sameWorkspace = () => connectGen.current === gen && workspace.current === ws &&
      mini.context?.workspace === ws && mini.context?.account === account && teamRoom.current === from;
    setSwitching(true);
    try {
      if (!await flush() || !sameWorkspace() || scopeRef.current?.key !== s.key) return;
      let copy: NotesRoom | null = null;
      if (!fresh) {
        const kept = await c.room<Note, NotesArrangement>(COPY_ROOM, { ...ROOM_OPTS, scope: "personal" });
        if (!sameWorkspace() || scopeRef.current?.key !== s.key) { kept.close(); return; }
        if (kept.origin?.scopeKey === s.key && kept.origin.room === NOTES_ROOM) copy = kept; else kept.close();
      }
      copy ??= await from.fork(COPY_ROOM);
      if (!sameWorkspace() || scopeRef.current?.key !== s.key) { copy.close(); return; }
      copyRef.current = true; setPersonalCopy(true);
      resetView(); use(copy);
      try { c.setMode("personal"); } catch { /* an older shell: the copy still works */ }
      await load();
      if (sameWorkspace()) announce(modeSentence(s, true));
    } catch (e) { if (sameWorkspace()) setError(explain(e)); }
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
  const { peerByNote, editingByNote } = useMemo(() => {
    const byNote = new Map<string, (typeof rs.peers)[number]>();
    const editing = new Map<string, (typeof rs.peers)[number]>();
    if (team && !personalCopy) {
      for (const p of rs.peers) {
        if (p.selection) {
          for (const id of p.selection) if (!byNote.has(id)) byNote.set(id, p);
        }
      }
      for (const p of rs.peers) {
        if (p.editing) {
          if (!editing.has(p.editing)) editing.set(p.editing, p);
          // Editing peer takes priority over mere selection, matching the earlier scan order.
          if (editing.get(p.editing) === p) byNote.set(p.editing, p);
        }
      }
    }
    return { peerByNote: byNote, editingByNote: editing };
  }, [team, personalCopy, rs.peers]);
  const peerEditing = selId ? editingByNote.get(selId) : undefined;
  const loadRevisions = useCallback(async (id: string) => {
    const ws = workspace.current;
    if (ws !== mini.context?.workspace || selRef.current.kind !== "note" || selRef.current.id !== id) return;
    const request = ++historyRequest.current;
    setHistoryError(undefined);
    const currentRequest = () => request === historyRequest.current && ws === workspace.current &&
      ws === mini.context?.workspace && selRef.current.kind === "note" && selRef.current.id === id;
    try {
      const list = await api.revisions(id);
      if (currentRequest()) setRevisions(list);
    } catch (e) { if (currentRequest()) setHistoryError({ message: explain(e), request, id, workspace: ws }); }
  }, []);
  useEffect(() => {
    setHistoryOpen(false); setRevisions(null); setHistoryError(undefined); setRevSel(CURRENT_REVISION);
    return () => { historyRequest.current++; };
  }, [selId, sel.kind]);
  // a save while the panel is open may have set a version aside: show it
  useEffect(() => { if (historyOpen && save === "saved" && selId) void loadRevisions(selId); }, [save, historyOpen, selId]);
  const toggleHistory = async () => {
    const request = ++historyRequest.current;
    if (historyView.current.open) { setHistoryOpen(false); setRevSel(CURRENT_REVISION); return; }
    if (!selId) return;
    const ws = workspace.current;
    setHistoryOpen(true); setRevSel(CURRENT_REVISION);
    if (!await flush() || request !== historyRequest.current || ws !== workspace.current) return;
    await loadRevisions(selId);
  };
  const restoreRevision = async (revisionId: string) => {
    const view = historyView.current;
    const currentOffer = () => historyView.current === view && view.open && currentRevision.current === revisionId;
    if (!current || revisionId === CURRENT_REVISION || restoringRevision.current || !currentOffer()) return;
    const ws = workspace.current;
    const nav = navigation.current;
    const id = current.id;
    const sameWorkspace = () => ws === workspace.current && ws === mini.context?.workspace;
    const sameNote = () => sameWorkspace() && nav === navigation.current && selRef.current.kind === "note" && selRef.current.id === id;
    restoringRevision.current = true;
    setRestoring(true);
    setError(null);
    try {
      // unsaved typing is saved first, so it becomes a version that can be brought back too
      if (!sameNote() || !await flush() || !sameNote() || !currentOffer()) return;
      const note = await api.restoreRevision(id, revisionId, ws);
      if (!sameWorkspace()) return;
      upsert(note, true); // a more recent save may have finished while the restore reply was pending
      if (!sameNote()) return;
      batonSaved(id, note.text);
      if (pending.current === null) {
        setDraft(note.text); setSave("saved"); setSaveErr(null);
      }
      if (currentOffer()) setRevSel(CURRENT_REVISION);
      await loadRevisions(id);
      if (sameNote()) mini.ui.toast("Earlier version restored");
    } catch (e) { if (sameNote()) setError(explain(e)); }
    finally { restoringRevision.current = false; setRestoring(false); }
  };
  // Baton (labs): a version that is an Agent's write still held here says so ("held, from the Agent").
  const heldNamed = useMemo(() => (historyOpen && batonOn ? heldTexts(held) : undefined), [historyOpen, batonOn, held]);
  const timeline = useMemo(
    () => (historyOpen ? revisionTimeline(revisions ?? [], { text: draft, updatedAt: current?.updatedAt ?? Date.now() }, heldNamed) : []),
    [historyOpen, revisions, draft, current?.updatedAt, heldNamed],
  );
  const previewing = historyOpen ? revisions?.find((r) => r.id === revSel) : undefined;

  const keyActs = useRef({ startNew, flush, setMode });
  keyActs.current = { startNew, flush, setMode };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") { e.preventDefault(); void keyActs.current.startNew(); }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void keyActs.current.flush(); }
      const k = selRef.current.kind;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "e" && (k === "note" || k === "new")) { e.preventDefault(); keyActs.current.setMode((m) => (m === "write" ? "preview" : "write")); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const inTrash = !room && viewScope === "trash";
  const tags = useMemo(() => {
    const all = tagCounts(notes ?? []);
    return tag && !all.some((t) => t.tag === tag) ? [{ tag, count: 0 }, ...all] : all;
  }, [notes, tag]);
  const shown: (NoteView & { snippet?: string })[] | null = useMemo(() => {
    const base: (NoteView & { snippet?: string })[] | null = inTrash ? trash : query.trim() ? (hits?.query === query ? hits.list : null) : notes;
    return base && tag && !inTrash ? base.filter((n) => hasTag(n, tag)) : base;
  }, [inTrash, trash, query, hits, notes, tag]);
  // The bar knows the pane: what one of Notes' actions would do, drawn here while the command bar is open over Notes.
  // Taking a note out of Trash and putting back a version draw from the Trash list and the open note's History, as held.
  const dryRun = useBarDryRun(notes, undefined, { trash, revisions: sel.kind === "note" && revisions ? { id: sel.id, list: revisions } : null });
  // The bar knows the pane: the bar's form takes the open note for "Update a note" and its History actions.
  useBarFill(current);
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

  const [deferredDraft, setDeferredDraft] = useState(draft);
  const lastSelKey = useRef(`${sel.kind}:${selId ?? ""}`);
  useEffect(() => {
    const selKey = `${sel.kind}:${selId ?? ""}`;
    if (selKey !== lastSelKey.current || mode === "preview") {
      lastSelKey.current = selKey;
      setDeferredDraft(draft);
      return;
    }
    const t = setTimeout(() => setDeferredDraft(draft), 120);
    return () => clearTimeout(t);
  }, [draft, sel.kind, selId, mode]);
  const previewDraft = mode === "preview" ? draft : deferredDraft;
  // Stain (labs): the values the Agent wrote into Notes from web pages, as the shell said (stainMarks.ts). Marks only show.
  const [stainMarks, setStainMarks] = useState(stainLab.marks);
  useEffect(() => stainLab.subscribe(setStainMarks), []);
  const stainHere = useMemo(() => (mode === "write" && stainMarks.length ? stainLine(stainsIn(deferredDraft, stainMarks)) : undefined), [mode, stainMarks, deferredDraft]);
  const actionItems = useMemo(() => extractActionItems(deferredDraft), [deferredDraft]);
  const wordsCount = useMemo(() => wordCount(deferredDraft), [deferredDraft]);
  const handOff = () => {
    const latestItems = extractActionItems(draft);
    mini.ui.openView({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { prompt: buildAgentActionPrompt(titleOf(draft), latestItems, ctx), send: false, source: "notes" } });
    mini.ui.toast("Sent action items to the Agent. Review the prompt, then send it.");
  };
  const briefMod = useBriefPanel(team && briefOpen);

  const editing = sel.kind !== "none";
  // Hosted, the shell's title band already names the open note, so the editor bar keeps only its actions.
  const shell = inShell();
  const showList = !compact || !editing;
  const showEditor = !compact || editing;
  const writable = sel.kind === "note" || sel.kind === "new";
  const showWrite = mode !== "preview";
  const showPreview = mode !== "write";
  const trashCount = trash?.length ?? 0;

  return (
    <div ref={rootRef} class={`notes mini-root${compact ? " compact" : ""}${shell ? " in-shell" : ""}`} data-collab-readonly={readOnly ? "" : undefined}>
      {scope && (
        <header class="notes-head" data-mini-region="collab-bar" data-mini-region-label="Collaboration bar">
          <CollabStatusPill scope={scope} peers={rs.peers} status={room ? rs.status : undefined} compact={width < 360} personalCopy={personalCopy}
            readOnly={readOnly} workspaceLabel={shell ? "icon" : undefined}
            onPersonalCopy={team && (personalCopy || teamRoom.current) ? (on) => void (on ? openCopy(false) : backToTeam()) : undefined}
            onFork={team && !personalCopy && teamRoom.current ? () => void openCopy(true) : undefined}
            askWhom={readOnly ? askWhom(scope) : undefined}
            editingLabel={(id) => notes?.find((n) => n.id === id)?.title}
            open={pillOpen} onOpenChange={setPillOpen} />
          {team && !personalCopy && rs.peers.length > 0 && <PresenceStack peers={rs.peers} onOverflow={() => setPillOpen(true)} />}
          {team && <Button size="sm" kind="ghost" icon="note" pressed={briefOpen} onClick={() => { setBriefShare(null); setBriefOwner(briefOpen ? null : briefIdentity); }}>Project brief</Button>}
          <div class="sr-only" role="status" aria-live="polite">{said.polite}</div>
          <div class="sr-only" role="alert" aria-live="assertive">{said.assertive}</div>
        </header>
      )}
      {readOnly && !noteHidden && (
        <Banner class="view-only" layout="bleed" role="note" dismissLabel="Dismiss the view-only note" onDismiss={() => setNoteHidden(true)}>View only. You can still arrange your own view.</Banner>
      )}
      {team && briefOpen && briefMod && (
        <briefMod.BriefPanel open={openBrief} kv={mini.kv} share={briefShare}
          publishShare={(room, text) => briefMod.initializeSharedBrief(room, text, () => collabApi()?.teamScope?.(), mini.request)}
          initialEdit={briefEdits.current.get(briefIdentity)} onEditChange={rememberBriefEdit}
          onShareDone={(outcome) => {
            setBriefShare(current => current === briefShare ? null : current);
            if (outcome === "cancelled") announce("Not shared. The note is still personal.");
          }}
          onClose={closeBrief} />
      )}
      <div class="notes-main" style={team && briefOpen ? { display: "none" } : undefined}>
      {showList && (
        <section class="list" aria-label="Notes list" data-mini-region="note-list" data-mini-region-label="Notes list">
          {inTrash ? (
            <div class="list-head trash-head" data-mini-region="note-list/header" data-mini-region-label="Notes list header">
              <IconButton icon="left" label="Show all notes" onClick={closeTrash} />
              <span class="grow trash-title"><Icon name="trash" size={13} /> Trash</span>
              <Button size="sm" kind="danger" onClick={() => setConfirmPurge({ kind: "all", reviewed: (trash ?? []).map(({ id, trashedAt }) => ({ id, trashedAt })) })} disabled={!trashCount || purging || !!trashError}>Empty Trash</Button>
            </div>
          ) : (
            <div class="list-head" data-mini-region="note-list/header" data-mini-region-label="Notes list header">
              <div class="grow">
                <Field value={query} onInput={setQuery} placeholder="Search notes" icon="search" />
              </div>
              {room && <IconButton icon="filter" label={sortBy() === "title" ? "Sort my view by most recent" : "Sort my view by title"} onClick={() => void toggleSort()} />}
              <IconButton icon={readOnly ? "lock" : "plus"} label="New note" title={readOnly ? "View only: you can't add notes here" : undefined} onClick={startNew} disabled={readOnly} />
            </div>
          )}
          {!inTrash && tags.length > 0 && (
            <div class="tags" role="group" aria-label="Filter by tag" data-mini-region="note-list/tags" data-mini-region-label="Tag filters">
              {tags.map((t) => (
                <Chip key={t.tag} pressed={tag === t.tag} count={t.count > 0 ? t.count : undefined} onClick={() => pickTag(t.tag)}>#{t.tag}</Chip>
              ))}
              {tag && <Chip icon="x" onClick={() => setTag(null)}>Clear filter</Chip>}
            </div>
          )}
          {error && <div class="pad"><ErrorNote error={error} /><div style={{ marginTop: "var(--sp-2)" }}><Button size="sm" icon="refresh" onClick={() => { setError(null); void load(); void loadTrash(); }}>Try again</Button></div></div>}
          {!inTrash && listError && <div class="pad">
            <ErrorNote error={notes === null ? listError : `${listError} Showing your last confirmed notes.`} />
            <Button size="sm" icon="refresh" onClick={() => { setListError(null); void load(); }}>Retry notes</Button>
          </div>}
          {!inTrash && hits?.query === query && hits.error && <div class="pad">
            <ErrorNote error={hits.error} />
            <Button size="sm" icon="refresh" onClick={() => {
              if (retryableSearch.current !== hits || workspace.current !== mini.context?.workspace) return;
              retryableSearch.current = undefined;
              setHits(null);
              setSearchAttempt(n => n + 1);
            }}>Retry search</Button>
          </div>}
          {inTrash && trashError !== null && <div class="pad">
            <ErrorNote error={`Could not verify Trash: ${trashError}`} />
            <Button size="sm" icon="refresh" onClick={() => void loadTrash()}>Retry Trash</Button>
          </div>}
          <div class="scroll" data-mini-region="note-list/items" data-mini-region-label="Notes">
            {(inTrash && trashError !== null && !shown?.length) || (!inTrash && ((hits?.query === query && hits.error) || (notes === null && listError))) ? null : shown === null || (!inTrash && notes === null) ? (
              <div class="skel" aria-busy="true" aria-label="Loading notes">{[0, 1, 2, 3].map((i) => <div key={i}><Skeleton width={i % 2 ? "70%" : "55%"} height={11} /><div style={{ height: 6 }} /><Skeleton height={9} /></div>)}</div>
            ) : inTrash && shown.length === 0 ? (
              <Empty icon="trash" title="Trash is empty" sub="Deleted notes wait here until you restore them or delete them for good." />
            ) : !inTrash && notes?.length === 0 && !error && !listError ? (
              <Empty icon="note" title="No notes yet" sub={team && !personalCopy ? `Notes here are shared with everyone in ${scopeName(scope!)}.` : "Capture a thought, a link or a to-do. Notes stay on this device, and your agent can read them."} action={readOnly || !compact ? undefined : <Button kind="primary" icon="plus" onClick={startNew}>New note</Button>} />
            ) : shown.length === 0 && query.trim() && !error && !listError ? (
              <Empty icon="search" title="No matches" sub={tag ? `Nothing tagged #${tag} has “${query.trim()}”.` : `Nothing in your notes has “${query.trim()}”.`} />
            ) : shown.length === 0 && tag && !error && !listError ? (
              <Empty icon="tag" title={`No notes tagged #${tag}`} sub="Write the tag anywhere in a note to file it here." action={<Button size="sm" onClick={() => setTag(null)}>Show all notes</Button>} />
            ) : (
              sections.map((s) => (
                <div key={s.label || "all"}>
                  {s.label && <div class="sec">{s.label}</div>}
                  {s.items.map((n) => (
                    <NoteRow key={n.id} note={n} query={query} selected={(sel.kind === "note" || sel.kind === "trash") && sel.id === n.id} inTrash={inTrash} peer={!inTrash ? peerByNote.get(n.id) : undefined} onPick={pickRow} />
                  ))}
                </div>
              ))
            )}
          </div>
          {!inTrash && !room && (
            <div class="list-foot" data-mini-region="note-list/footer" data-mini-region-label="Notes list footer">
              <button type="button" class="btn sm ghost trash-open" onClick={() => void openTrash()}>
                <Icon name="trash" size={13} />Trash{trashCount > 0 && <Badge>{trashCount}</Badge>}
              </button>
            </div>
          )}
        </section>
      )}

      {showEditor && (
        <section class="editor" aria-label={sel.kind === "trash" ? "Deleted note" : "Note editor"} data-mini-region="editor" data-mini-region-label="Note editor">
          {sel.kind === "trash" ? (
            <>
              <div class="bar" data-mini-region="editor/toolbar" data-mini-region-label="Editor toolbar">
                {compact && <IconButton icon="left" label="Back to notes" onClick={back} />}
                <span class="grow">{trashed?.title ?? "Deleted note"}</span>
                <Button size="sm" icon="history" onClick={() => void restoreNote(sel.id)} disabled={!trashed || purging}>Restore</Button>
                <Button size="sm" kind="danger" icon="trash" onClick={() => trashed && setConfirmPurge({ kind: "one", id: trashed.id, title: trashed.title, trashedAt: trashed.trashedAt })} disabled={!trashed || purging}>Delete permanently</Button>
              </div>
              {trashed ? (
                <div class="preview solo" role="document" aria-label={`Deleted note: ${trashed.title}`} tabIndex={0}><Markdown text={trashed.text} readOnly /></div>
              ) : <div class="center"><span class="muted">This note is no longer in Trash.</span></div>}
              <div class="foot" role="status" data-mini-region="editor/status-bar" data-mini-region-label="Status bar"><Icon name="trash" size={11} /> In Trash{trashed?.trashedAt ? ` · deleted ${ago(trashed.trashedAt)}` : ""} · read only</div>
            </>
          ) : !editing ? (
            <div class="center">
              {inTrash ? (
                <span class="muted">Pick a deleted note to look at it, restore it, or delete it for good.</span>
              ) : (
                <EmptyPanel fill icon="note" level={2}
                  title={readOnly ? (notes?.length ? "Pick a note to read" : "No notes here yet") : "Capture a thought"}
                  body={readOnly ? "Notes in this space are view only." : notes?.length ? "Open a note from the sidebar, or start from a template." : "Write in Markdown, or start from a template."}
                  actions={!readOnly && (<>
                    <Button kind="primary" icon="plus" onClick={() => void startNew()}>New note<Kbd>⌘N</Kbd></Button>
                    {STARTERS.map((t) => <Button key={t.label} icon={t.icon} onClick={() => void startFrom(t.text)}>{t.label}</Button>)}
                  </>)}>
                  {!!notes?.length && <Button kind="ghost" size="sm" icon="search" onClick={focusSearch}>Search {notes.length} {notes.length === 1 ? "note" : "notes"}</Button>}
                </EmptyPanel>
              )}
            </div>
          ) : (
            <>
              {compact && error && <div class="pad"><ErrorNote error={error} /><Button size="sm" onClick={() => setError(null)}>Dismiss</Button></div>}
              <div class="bar" data-mini-region="editor/toolbar" data-mini-region-label="Editor toolbar">
                {compact && <IconButton icon="left" label="Back to notes" onClick={back} />}
                <span class="grow">{!shell && draftTitle}</span>
                {peerEditing && <span class="peer-editing">Editing: {peerEditing.name}</span>}
                <Segmented items={MODES} value={mode} onChange={setMode} label="Editor mode" />
                <div class="editor-actions">
                  <IconButton icon="pin" label={current?.pinned ? "Unpin note" : "Pin note"} title={readOnly ? "View only: you can't pin notes here" : undefined} active={!!current?.pinned} color={current?.pinned ? "var(--ink)" : undefined} onClick={togglePin} disabled={!current || readOnly || (deleting === current.id && deletingRef.current?.ws === workspace.current)} />
                  <button type="button" class={`btn sm ghost hist-toggle${historyOpen ? " on" : ""}`} aria-label="History" aria-pressed={historyOpen} aria-controls="note-history" onClick={() => void toggleHistory()} disabled={!current || !!room} title={room ? "History is kept for notes in a personal workspace" : "History"}>
                    <Icon name="history" size={13} /><span class="hist-label">History</span>
                  </button>
                  <IconSwapButton icon="copy" activeIcon="check" label="Copy note Markdown" activeLabel="Copied note Markdown" onClick={copy} disabled={!draft} />
                  {surf.on && sel.kind === "note" && (
                    <Button size="sm" kind="ghost" icon="link" haspopup="menu" expanded={!!alsoMenu} disabled={!current}
                      title="Show this note on a canvas or your personal board too, as the same note"
                      onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAlsoMenu(alsoMenu ? null : { x: b.left, y: b.bottom + 4 }); }}>Also on…</Button>
                  )}
                  {team && personalCopy && current && (
                    <Button size="sm" kind="ghost" haspopup="dialog" disabled={!draft.trim()} onClick={() => { setBriefShare({ title: draftTitle || "Untitled", text: draft }); setBriefOwner(briefIdentity); }}>Share as project brief…</Button>
                  )}
                  {!readOnly && <IconButton icon="trash" label="Delete note" onClick={() => { if (current) setConfirmDelete({ id: current.id, workspace: workspace.current, room: roomRef.current, navigation: navigation.current }); }} disabled={!current || deleting !== null} />}
                </div>
              </div>
              {surf.on && sel.kind === "note" && (() => {
                const no = surfaceNow();
                const putCanvasButton = <Button size="sm" kind="ghost" icon="link" onClick={() => void putOnOther(CANVAS_APP)} disabled={!current} title="The same note as a sticky on a canvas, not a copy: edit it in either place">Put on a canvas</Button>;
                const putBoardButton = <Button size="sm" kind="ghost" icon="kanban" onClick={() => void putOnOther(BOARD_APP)} disabled={!current} title="The same note as a card on your personal Team board, not a copy: edit it in any place. Team boards are not offered: a linked card stays on this device.">Put on a board</Button>;
                // linked and shown somewhere else (or on its way): a link whose other place was deleted there and may come back
                // by that app's Undo shows nothing linked here
                if (openLink && (openLink.elsewhere.length > 0 || openLink.pending)) {
                  const long = tooLongForSticky(draft);
                  return (
                    <fieldset class="surface-strip" aria-label="Where else this note lives" data-mini-region="editor/surface" data-mini-region-label="Also on">
                      <Icon name="link" size={11} />
                      {openLink.elsewhere.length > 0 ? (
                        <>
                          <span class="surface-also">{alsoOnLine(openLink)}</span>
                          {openLink.elsewhere.map((e) => <Button key={e.app} size="sm" kind="ghost" onClick={() => surfaceApi()?.open(openLink.id, e.app)}>Open on {e.where}</Button>)}
                        </>
                      ) : openLink.pending ? <span class="surface-also">On its way to {openLink.pending.appName}…</span> : null}
                      {long && <span class="surface-warn">{TOO_LONG}</span>}
                      <span class="grow" />
                      {!no && !openLink.pending && !openLink.elsewhere.some((e) => e.app === CANVAS_APP) && putCanvasButton}
                      {!no && !openLink.pending && !openLink.elsewhere.some((e) => e.app === BOARD_APP) && putBoardButton}
                      {openLink.elsewhere.length > 0 && <Button size="sm" kind="ghost" onClick={separateCopy} title="This note and the other places keep their words and stop following each other">Make a separate copy</Button>}
                    </fieldset>
                  );
                }
                return no ? null : (
                  <fieldset class="surface-strip" aria-label="Show this note elsewhere" data-mini-region="editor/surface" data-mini-region-label="Show elsewhere">
                    <span class="grow" />
                    {putCanvasButton}
                    {putBoardButton}
                  </fieldset>
                );
              })()}
              {alsoMenu && surf.on && sel.kind === "note" && (() => {
                const no = surfaceNow();
                const shown = openLink && (openLink.elsewhere.length > 0 || openLink.pending) ? openLink : undefined;
                const close = () => setAlsoMenu(null);
                return (
                  <Popover x={alsoMenu.x} y={alsoMenu.y} width={280} label="Also on" onClose={close}>
                    {surfaceTargets(NOTES_APP, shown).map((t) => t.where
                      ? <MenuItem key={t.app} icon="link" check onClick={() => { close(); if (shown) surfaceApi()?.open(shown.id, t.app); }}>{`Open on ${t.where}`}</MenuItem>
                      : <MenuItem key={t.app} icon={t.app === BOARD_APP ? "kanban" : "link"} disabled={!!no || !!t.pending || !!shown?.pending}
                          sub={no ?? (t.pending ? "On its way…" : shown?.pending ? `Still on its way to ${shown.pending.appName}` : t.app === BOARD_APP ? "A card on your personal board, on this device" : "A sticky on a canvas on this device")}
                          onClick={() => { close(); void putOnOther(t.app as typeof CANVAS_APP | typeof BOARD_APP); }}>{t.put}</MenuItem>)}
                  </Popover>
                );
              })()}
              {batonShown && <BatonStrip holder={holder} waiting={held.length} open={batonReview} onHand={() => void batonHand()} onTakeBack={batonTakeBack} onReview={() => setBatonReview((o) => !o)} />}
              {(actionItems.length > 0 || ctx?.account) && (
                <div class="collaboration" data-mini-region="editor/collaboration" data-mini-region-label="Hand-off bar">
                  {actionItems.length > 0 && <><span class="num">{actionItems.length} open {actionItems.length === 1 ? "item" : "items"}</span><Button size="sm" onClick={handOff} disabled={workspace.current !== ctx?.workspace}>Hand off items</Button></>}
                  <Button size="sm" onClick={() => mini.ui.openView({ app: "dev.mini.teamboard", view: "main" })}>Open board</Button>
                </div>
              )}
              {historyOpen && (
                <div class="history" id="note-history" aria-label="Note history" data-mini-region="editor/history" data-mini-region-label="Note history">
                  {historyError ? <EmptyPanel size="compact" kind="error" title="Could not read earlier versions" body={historyError.message}
                    action={{ label: "Retry history", icon: "refresh", onClick: () => {
                      const { request, id, workspace: ws } = historyError;
                      if (historyView.current.open && request === historyRequest.current && ws === workspace.current &&
                          ws === mini.context?.workspace) void loadRevisions(id);
                    } }} />
                    : revisions === null ? <div class="history-load"><Spinner /> Loading earlier versions…</div>
                    : revisions.length === 0 ? <EmptyPanel size="compact" icon="history" title="No earlier versions yet." body="Notes keeps one each time you come back and change this note, up to 10." />
                    : <RewindScrubber items={timeline} value={revSel} onChange={setRevSel} onRestore={(id) => void restoreRevision(id)} label="Note versions" restoreLabel={restoring ? "Restoring…" : "Restore"} />}
                </div>
              )}
              {previewing ? (
                <div class="body rev-preview" role="document" aria-label={`Earlier version: ${previewing.title}`} tabIndex={0}>{previewing.text}</div>
              ) : (
                <>
                {batonShown && batonReview && batonItems.length > 0 && (
                  <BatonReview items={batonItems} canUndo={!!batonUndo && batonUndo.after === draft}
                    onTake={(item) => batonTake(item, "Took the Agent's edit.")} onUseTheirs={(item) => batonTake(item, "Used the Agent's lines there.")}
                    onDrop={(id) => batonDrop([id], "Dropped the Agent's edit. It is still in History.")}
                    onTakeAll={batonTakeAll} onDropAll={() => {
                      if (currentBatonBatch()) batonDrop(batonItems.map((item) => item.id), "Dropped the Agent's edits. They are still in History.");
                    }}
                    onUndo={batonUndoTake} onClose={() => setBatonReview(false)} />
                )}
                {rewindLook && sel.kind === "note" && sel.id === rewindLook.noteId && (
                  <RewindLookPanel look={rewindLook} note={current ? { text: draft, updatedAt: current.updatedAt, saved: draft === current.text } : undefined}
                    loadVersions={(id) => api.revisions(id)} onHide={() => setRewindLook(undefined)} />
                )}
                {conflict && sel.kind === "note" && conflict.id === sel.id && <ConflictBanner conflict={conflict} onChoose={(c) => void settle(c, conflict)} error={conflictErr} readOnly={readOnly} />}
                {stainHere && !conflict && !(batonShown && batonReview) && <p class="stain-here" title="The Agent wrote these here from web pages. Switch to Preview to see each one.">{stainHere}</p>}
                <div class={`panes mode-${mode}`} data-mini-region="editor/body" data-mini-region-label="Note text">
                  {showWrite && <textarea ref={taRef} class="body" aria-label="Note text" value={draft} disabled={locked} readOnly={readOnly} aria-readonly={readOnly ? "true" : undefined} placeholder="Start writing. The first line becomes the title." spellcheck onClick={openLinkInWrite}
                    onCompositionStart={e => {
                      if (readOnlyRef.current) return;
                      composition.current = e.currentTarget;
                      window.clearTimeout(timer.current);
                    }}
                    onCompositionEnd={e => {
                      if (composition.current !== e.currentTarget) return;
                      composition.current = null;
                      if (!readOnlyRef.current) { batonTyped(); onInput(e.currentTarget.value); }
                      else { pending.current = e.currentTarget.value; setDraft(e.currentTarget.value); }
                    }}
                    onInput={e => { if (!readOnlyRef.current) { batonTyped(); onInput(e.currentTarget.value); } }} onFocus={() => setFocused(true)} onBlur={(e) => { const t = e.target as HTMLTextAreaElement; const o = selRef.current; quoteCaret.current = o.kind === "note" ? { noteId: o.id, at: t.selectionEnd, text: t.value } : null; setFocused(false); void flush(); }} />}
                  {showPreview && (
                    <div ref={previewRef} class={`preview${showWrite ? "" : " solo"}`} role="document" aria-label="Note preview" tabIndex={0}>
                      <Markdown text={previewDraft} onToggleTask={writable && !locked && !readOnly ? toggleTask : undefined} onWikiLink={followLink} onTag={pickTag} hasNote={hasNote} onLink={openWebLink} readOnly={locked || readOnly} stain={stainMarks.length ? stainMarks : undefined} />
                    </div>
                  )}
                </div>
                </>
              )}
              {!previewing && backlinks.length > 0 && (
                <nav class="backlinks" aria-label="Linked from" data-mini-region="editor/backlinks" data-mini-region-label="Backlinks">
                  <span class="backlinks-label"><Icon name="link" size={11} /> Linked from</span>
                  {backlinks.map((n) => <Chip key={n.id} class="backlink" title={`Open “${n.title}”`} onClick={() => void openNote(n.id)}>{n.title}</Chip>)}
                </nav>
              )}
              {failCard && (
                <div class="notes-save-fail" data-failure={failCard.kind}>
                  <ErrorCard title={failCard.title} happened={failCard.happened} safe={failCard.safe} todo={failCard.todo}
                    details={failCard.details} level={2} focusAction
                    action={failCard.action === "retry" ? { label: "Try again", icon: "refresh", onClick: () => void flush() }
                      : failCard.action === "copy" ? { label: "Copy the text", icon: "copy", onClick: () => void copy().then((ok) => { if (ok) announce("Copied the text."); }) }
                      : undefined} />
                </div>
              )}
              <div class="foot" role="status" data-mini-region="editor/status-bar" data-mini-region-label="Status bar">
                {save === "saving" && <><Spinner /> Saving…</>}
                {save === "saved" && <><Icon name="check" size={11} /> Saved</>}
                {save === "error" && (failCard ? <span class="err">Not saved</span>
                  : <span class="err">Not saved: {saveErr} <button type="button" class="btn sm" onClick={() => void flush()}>Retry</button></span>)}
                {previewing && <><Icon name="history" size={11} /> Previewing a version from {ago(previewing.at)} · read only</>}
                {!previewing && save === "idle" && current && <>Last edited · {ago(current.updatedAt)}</>}
                <span style={{ flex: 1 }} />
                <span class="num">{wordsCount} words</span>
              </div>
            </>
          )}
        </section>
      )}

      </div>

      {confirmDelete && isDeleteReviewCurrent(confirmDelete) && current && !readOnly && (
        <Dialog title="Delete this note?" sub={current.title} width={380} onClose={() => setConfirmDelete(null)}
          footer={<><Button onClick={() => setConfirmDelete(null)}>Cancel</Button><Button kind="danger" icon="trash" onClick={remove}>Delete</Button></>}>
          <span class="muted">{room ? (team && !personalCopy ? `It will be removed for everyone in ${scopeName(scope!)} and cannot be recovered.` : "It will be removed from this device and cannot be recovered.") : "It moves to Trash, where you can restore it or delete it for good."}</span>
          {openLink && openLink.elsewhere.length > 0 && <p class="muted surface-delete">{deleteWords(openLink.elsewhere.map((e) => e.where))}</p>}
        </Dialog>
      )}
      {confirmPurge && (
        <Dialog title={confirmPurge.kind === "all" ? "Empty Trash?" : "Delete permanently?"} sub={confirmPurge.kind === "all" ? `${confirmPurge.reviewed.length} ${confirmPurge.reviewed.length === 1 ? "note" : "notes"}` : confirmPurge.title} width={380} onClose={() => setConfirmPurge(null)}
          footer={<><Button onClick={() => setConfirmPurge(null)}>Cancel</Button><Button kind="danger" icon="trash" onClick={() => void purge(confirmPurge)}>{confirmPurge.kind === "all" ? "Empty Trash" : "Delete permanently"}</Button></>}>
          <span class="muted">{confirmPurge.kind === "all" ? "The reviewed notes and their history" : "This note and its history"} will be removed from this device and cannot be recovered.</span>
        </Dialog>
      )}
      {createLink && (
        <Dialog title="Create this note?" sub={createLink.title} width={380} onClose={() => cancelLinked(createLink)}
          footer={<><Button onClick={() => cancelLinked(createLink)}>Cancel</Button><Button kind="primary" icon="plus" onClick={() => void createLinked(createLink)}>Create note</Button></>}>
          <span class="muted">No note is titled “{createLink.title}” yet.</span>
        </Dialog>
      )}
      {dryRun && <BarDryRunView run={dryRun} />}
    </div>
  );
}
