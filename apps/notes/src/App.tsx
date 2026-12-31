import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mineKey } from "@mini/sdk/linked";
import { followMoved } from "./move/away";
import { CollabConflictError, mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { Banner, Button, inProjectFirst, inProjectLabel, mayShareHere, useCanMoveWork, useCollabRoom, useListMotion, useProjectHere, useUnsaved, inShell } from "@mini/kit";
import { ADD_WORK_WORDS, NOT_IN_COPY, addWork, canAddWork, openBoard } from "./addWork";
import { askedToShow, type Shown } from "./show/model";
import { api, explain } from "./api";
import { NOTES_ROOM, arrangeNotes, deniedSentence, roomStore, scopeName, type NotesArrangement, type NotesRoom, type NotesStore } from "./collab";
import { useBesidePort } from "./beside/port";
import { useBesideNote } from "./besideNote";
import { usePageDrop } from "./sources/usePageDrop";
import { useFileDrop } from "./files/useFileDrop";
import { withoutFilePlaces } from "./files/model";
import { folded, searchTerms } from "./accents";
import { APP_ID, KEY_PREFIX, LISTED, LISTED_MOST, type AgentAccess, type Note, type NoteKind, type NoteView, type SearchHit, backlinksFor, agentsOnlyRead, buildAgentActionPrompt, extractActionItems, findNoteByTitle, hasTag, kindOf, tagCounts, titleOf, toggleTaskLine, withAccents, wordCount } from "./core";
import type { ConflictView } from "./ConflictBanner";
import { conflictSentence, resolve, type Choice } from "./conflict";
import { createNoteSync, type NoteSync } from "./noteSync";
import { createOwnNote } from "./ownNote";
import { keepInView, swapText } from "./placeView";
import { isBack, useLinkTrail } from "./ui/useLinkTrail";
import { forgetPlaces } from "./ui/whereYouWere";
import { useRowMenu } from "./ui/useRowMenu";
import { findKey } from "./find/useFind";
import { labSwitchOn } from "./labSwitch";
import { BarDryRunView, useBarDryRun } from "./BarDryRun";
import { useBarFill } from "./barFill";
import { placeToWrite } from "./meeting/model";
import { caretAfter, changedElsewhere } from "./meeting/openNote";
import { KIN_OPEN_WORDS, KIN_THERE_ACTION, KinThereRefusal, kinOpenRefusal, kinStoredNote, kinThereAnswer } from "./kinOpen";
import { rewindLookOf, type RewindLook } from "./rewindLook";
import { stainLab, stainLine, stainsIn } from "./stainMarks";
import { kindFilters, kindParam } from "./kinds";
import { matchesQuick, quickCounts, quickParam, type QuickFilter } from "./quickFilters";
import { premendedOn, usePremended } from "./premended";
import { noteSaveFailureCard, wentMeanwhile, type NoteSaveFailureCard } from "./saveFailure";

import { copyText } from "./duplicate";
import { useDuplicate } from "./labs/useDuplicate";
import { noteBlocks } from "./ink";
import { copyWords, noteLinkAt, titleSpan } from "./noteLink";
import { useGravity } from "./labs/useGravity";
import { useKin } from "./labs/useKin";
import { doneOnce, onceOnly } from "./dealtWith";
import { startText, startTitle, startedAs } from "./startNamed";
import { useSourceLinks } from "./sources/useSourceLinks";
import { useLiveWindowLab, useLiveWindows } from "./liveWindows";
import { usePlace } from "./labs/usePlace";
import { useSurface } from "./labs/useSurface";
import { useBaton, useBatonState } from "./labs/useBaton";
import { BriefSlot, useBrief, useBriefPanel } from "./ui/Brief";
import { mayHoldFacts } from "./facts/footnotes";
import { collabApi } from "./ui/collabApi";
import { useNoteHistory, UNDO_RESTORE } from "./ui/NoteHistory";
import { ROOM_OPTS } from "./ui/collabApi";
import { useCopyActions, usePeersByNote, useRoomSync, type CollabRefs } from "./ui/useCollabSession";
import { useTrashActions } from "./ui/useTrashActions";
import { copyWhatIsRead } from "./ui/copyChosen";
import { useSharedUndo } from "./ui/useSharedUndo";
import { keepSame, useMoreNotes } from "./ui/moreNotes";
import { reachedNothing, useSaveWhenBack } from "./ui/useSaveWhenBack";
import { useSideRows, type SideRows } from "./ui/useSideRows";
import { WS_CHANGED } from "./ui/types";
import { CollabHeader } from "./ui/CollabHeader";
import { NoteDialogs } from "./ui/NoteDialogs";
import { useNoteFiles } from "./ui/NoteFiles";
import { FirstNote } from "./ui/FirstNote";
import { NoteEditor } from "./ui/NoteEditor";
import { TaskTitleCopy, type TaskTitleSource } from "./ui/TaskTitleCopy";
import { SinceRead } from "./since/SinceRead";
import { useSinceRead } from "./since/useSinceRead";
import { useReads } from "./reads/useReads";
import { SharedNoteChanges, PublishPage, ShelfDetail } from "./later";
import type { NoteReadingPair } from "./ui/SharedNoteChanges";
import { useKeepFocus } from "./keepFocus";
import { NoteListFoot, NoteListHead, NoteListItems, NoteListNotices, TrashListHead, type NoteListProps } from "./ui/NoteList";
import { useCables } from "./labs/useCables";
import { useInk } from "./labs/useInk";
import { useSeamLandings, useSeamSources } from "./labs/useSeams";
import { useTeamMeeting } from "./meeting/useTeamMeeting";
import { useTeamToday } from "./today/useTeamToday";
import { useToday } from "./today/useToday";
import { StartPage } from "./start/StartPage";
import { useNotePast } from "./past/useNotePast";
import { useBringBack } from "./bringback/useBringBack";
import { usePickNotes } from "./picknotes/usePickNotes";
import { useOwnNotes } from "./ui/useOwnNotes";
import { noteDid, useSharedNote } from "./ui/useSharedNote";
import type { DeleteReview, LinkReview, Mode, NoteJump, NotesRefs, PurgeChoice, SaveState, Sel } from "./ui/types";
import type { KeptItem } from "@mini/sdk/kept";
import { SHOW_NOTE, shownId } from "@mini/sdk/showItem";
import { focusMore } from "./ui/EditorMenus";
import type { PublishTarget } from "./ui/PublishPage";
import { useShelf } from "./shelf/useShelf";
import { usePutAnswer, type PutAnswer } from "./askset/usePutAnswer";
import { askBoard, boardAsked } from "./board/ask";
import { openParamOf } from "./todos/model";
import { showTodo } from "./todos/showTodo";
import { useTodos } from "./todos/useTodos";
import { useAsk } from "./ask/useAsk";
import { useConnections } from "./connections/useConnections";
import { openAtLine, useLiveParts } from "./liveparts/useLiveParts";
import { targetOf } from "./connections/peek";
import { useTags } from "./tags/useTags";
import { useCards } from "./cards/useCards";
import { lookOf, type NoteLook } from "./look/model";
import { useLook } from "./look/useLook";
import { useGoThrough } from "./gothrough/useGoThrough";
import { findKept, railGroups, shelfItemParam, shelfParam, type RailEntry } from "./shelf/model";
import { listIcon } from "./lists/model";
import { useLists } from "./lists/useLists";
import { useListAgain } from "./todos/TickedMenu";
import { ShelfPicker, ShelfRail } from "./shelf/ShelfRail";
import { ShelfItems, ShelfListHead } from "./shelf/ShelfList";
import { captureParams, noteOf } from "./gather/edit";
type NoteReading = {
  room: NotesRoom; id: string; scope: string; actor: string; epoch: number; navigation: number; seq: number; text: string;
};
const sameReadingVisit = (a: NoteReading, b: NoteReading) => a.room === b.room && a.id === b.id && a.scope === b.scope &&
  a.actor === b.actor && a.epoch === b.epoch && a.navigation === b.navigation;
const readingContextKey = () => {
  const c = mini.context;
  return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]);
};

/** A new note that holds nothing yet but the tags it was started with (lists/). */
const ONLY_TAGS = /^\n\n#[^\n]*$/;
const UNDO = "Undo";
/** How soon a note is saved once a teammate's edit was laid into it. */
const MERGED_SAVE_MS = 400;
/** A save waits for this pause in typing, and never longer than the second after a first letter that is not kept yet. */
const PAUSE_MS = 700, SAVE_WITHIN_MS = 2000;
/** No rows of ours are drawn (another app's shelf is), so there is nothing for list motion to follow. */
const NO_ROWS: readonly string[] = [];

/** A note longer than this is drawn beside the text once the typing rests, not between two letters. */
const LONG_DRAFT = 20_000;
/** The most notes a search answers with (api.ts). */
const SEARCHED = 100;

const sortSetting = (): "recent" | "title" => (mini.settings.sort === "title" ? "title" : "recent");
export const APP_NAME = "Notes";

/** The shell title band: the open note (the app name as its subtitle), or the app and its note count when nothing is open. */
export function notesTitle(sel: Sel["kind"], draft: string, count: number | undefined): [title: string, subtitle: string | undefined] {
  if (sel === "none") return [APP_NAME, count === undefined ? undefined : `${count.toLocaleString("en-US")} ${count === 1 ? "note" : "notes"}`];
  return [sel === "new" && !draft.trim() ? "New note" : titleOf(draft), APP_NAME];
}

function legacyCopy(ta: HTMLTextAreaElement | null): Promise<void> {
  if (!ta) return Promise.reject(new Error("nothing to copy"));
  ta.select();
  return document.execCommand("copy") ? Promise.resolve() : Promise.reject(new Error("copy blocked"));
}


/** Whether a key press lands in something that takes text, so a plain-letter shortcut must leave it alone. */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag !== "INPUT") return false;
  const type = (target as HTMLInputElement).type;
  return !["button", "checkbox", "radio", "submit", "reset", "range", "color", "file"].includes(type);
}

export function App() {
  useState(forgetPlaces);
  const [notes, setNotes] = useState<NoteView[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [ctx, setCtx] = useState(mini.context);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<Sel>({ kind: "none" });
  const [draft, setDraft] = useState("");
  // Replay (Agent labs): a take-back drawn over the open note, asked for by view params (rewindLook.ts). Only shows.
  const [rewindLook, setRewindLook] = useState<RewindLook | undefined>(undefined);
  const [query, setQuery] = useState("");
  /** The answer to a search, with the exact query and kind filter it answers: it is shown only while the box and the filter still hold them. */
  const [hits, setHits] = useState<{ query: string; kind: NoteKind | null; list: SearchHit[]; error?: string } | null>(null);
  const [searchAttempt, setSearchAttempt] = useState(0);
  /** The search the open note was opened from, while the box still holds it. */
  const [openedFrom, setOpenedFrom] = useState<{ id: string; query: string; times: number } | null>(null);
  const retryableSearch = useRef<NonNullable<typeof hits>>();
  const [save, setSave] = useState<SaveState>("idle");
  const [saveErr, setSaveErr] = useState<string | null>(null);
  /** Pre-mended (labs, STA-17): the three-part card for the failed save whose words `saveErr` holds right now. Drawn only while
   *  `saveErr` is still exactly `err` and the lab is on, so any later state of the save (saved, another error) hides it. */
  const [saveFail, setSaveFail] = useState<{ err: string; card: NoteSaveFailureCard } | null>(null);
  /** The words of a save that did not reach Mini, made again once it can be (ui/useSaveWhenBack.ts); over once `saveErr` says anything else. */
  const [unreached, setUnreached] = useState<string | null>(null);
  const premended = usePremended();
  const [confirmDelete, paintDeleteReview] = useState<DeleteReview | null>(null);
  const deleteReview = useRef<DeleteReview | null>(null);
  const setConfirmDelete = (next: DeleteReview | null) => { deleteReview.current = next; paintDeleteReview(next); };
  const [deleting, setDeleting] = useState<string | null>(null);
  const [width, setWidth] = useState(9999);
  const [ownMode, paintMode] = useState<Mode>("write");
  /** The note opened from the notice of the app that just made it (`{ made: "app" }`), until another is opened or a mode is picked. */
  const [handed, setHanded] = useState<string | null>(null);
  /** The #tags the list is filtered by: a note has all of them. One, until a kept list (labs) or "Also tagged…" asks for more. */
  const [tagsOn, setTagsOn] = useState<readonly string[]>([]);
  const tag = tagsOn[0] ?? null;
  const setTag = useCallback((next: string | null) => setTagsOn(next ? [next] : []), []);
  /** The kind filter of the list: only notes of this kind, or every kind. It applies with the #tag filter and the search. */
  const [kind, setKind] = useState<NoteKind | null>(null);
  /** A quick filter of the list: only pinned notes, or only notes with a task still to do. */
  const [quick, setQuick] = useState<QuickFilter | null>(null);
  const [viewScope, setViewScope] = useState<"notes" | "trash">("notes");
  const [trash, setTrash] = useState<NoteView[] | null>(null);
  const [trashError, setTrashError] = useState<string | null>(null);
  const [confirmPurge, paintConfirmPurge] = useState<PurgeChoice | null>(null);
  const purgeReview = useRef<PurgeChoice | null>(null);
  const setConfirmPurge = (choice: PurgeChoice | null) => {
    purgeReview.current = choice;
    paintConfirmPurge(choice);
  };
  const [createLink, paintCreateLink] = useState<LinkReview | null>(null);
  const activeLink = useRef<LinkReview | null>(null);
  const setCreateLink = (review: LinkReview | null) => {
    activeLink.current = review;
    paintCreateLink(review);
  };
  const rootRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const composition = useRef<HTMLTextAreaElement | null>(null);
  const composingNote = (): boolean => !!composition.current && composition.current === taRef.current;
  /** The page is about to go (Mini quits, a new version of Notes, the view closes). */
  const leaving = useRef(false);
  /** A word is being put together, so a save waits for it, unless there is no later. */
  const midWord = (): boolean => composingNote() && !leaving.current;
  // A table another app wrote, or a report whose figures say where they are from, is made to be read, so such a note opens laid out, this once: the mode picked for the other notes stays.
  const openId = sel.kind === "note" ? sel.id : null;
  const laidOut = useMemo(() => handed !== null && handed === openId && (mayHoldFacts(draft) || noteBlocks(draft).some((b) => b.kind === "table")), [handed, openId]);
  useEffect(() => { if (handed !== null && handed !== openId) setHanded(null); }, [openId]);
  const previewRef = useRef<HTMLDivElement>(null);
  /** Pins as places: the sidebar's place actions for a pinned note (`place`, `spot`, `forgetSpot`), set each render below. */
  const placeActs = useRef<(id: string, action: string) => Promise<unknown>>(async () => ({ done: false }));
  /** The rows of Mini's sidebar: a press and Rename… (ui/useSideRows.ts), and keeping the spot of a note pinned from its row. */
  const sideRows = useRef<SideRows & { keepSpot: (id: string) => Promise<unknown> }>({ press: async () => ({ opened: false }), rename: async () => {}, keepSpot: async () => null });
  const compact = width < 560 || mini.view.slot === "sidebar-panel";
  /** The sources rail beside the list where there is room; a menu button above the list where there is not. */
  const railFits = !compact && width >= 760;
  // Other apps' things (kept.items): shown here, held in this view's memory only, never handed to Notes' worker.
  const shelf = useShelf();

  // Refs mirror state so the serialized save queue always sees the latest values.
  const selRef = useRef(sel); selRef.current = sel;
  /** The note the last render drew (selRef runs ahead of it while a note opens). */
  const shownSel = useRef(sel); shownSel.current = sel;
  const sources = useSeamSources({ shownSel, taRef });
  const pending = useRef<string | null>(null);
  const editorGeneration = useRef(0);
  const uncheckedSave = useRef<{ id: string; text: string; ws: string | undefined; account: string | undefined }>();
  /** A new note whose save got no answer in time: it may be there after all, so it is looked for before it is made once more. */
  const unsureNew = useRef<{ text: string; at: number; ws: string | undefined }>();
  const unconfirmedSave = "Notes could not confirm this save. Your draft is still open.";
  const timer = useRef<number>();
  /** When the typing that waits for a save began. */
  const typingSince = useRef(0);
  const chain = useRef<Promise<boolean>>(Promise.resolve(true));
  const workspace = useRef(mini.context?.workspace);
  const saving = useRef(false);
  const navigation = useRef(0);
  const listVersion = useRef(0);
  const listRequest = useRef(0);
  const trashRequest = useRef(0);
  /** A return to the app (focus, visibility) is already reading the list; its twin signal joins it instead of reading again. */
  const returning = useRef<symbol | null>(null);
  const deletingRef = useRef<{ id: string; ws: string | undefined } | null>(null);
  const draftRef = useRef(draft); draftRef.current = draft;
  /** "Undo" on the toast after a page was added (sources/usePageDrop.ts); false when there is none to take back. */
  const pageDropRef = useRef<ReturnType<typeof usePageDrop>>({ undo: () => false, forget: () => {} });
  const putAnswerRef = useRef<PutAnswer>({ put: async () => {}, undo: () => false, forget: () => {} });
  /** The note the "Undo" in the last delete toast brings back. */
  /** What the Undo of each delete's message brings back, the last one first. */
  const lastTrashed = useRef<{ id: string; ws: string | undefined }[]>([]);

  // ---- collaboration: in a team workspace or project the notes live in the room "notes"; a personal workspace keeps the worker actions
  const [scope, setScope] = useState<CollabScope | null>(null);
  const [room, setRoom] = useState<NotesRoom | null>(null);
  const [personalCopy, setPersonalCopy] = useState(false);
  /** In a team scope, the person's own notes on this device are shown instead of the team's (ui/useOwnNotes.tsx). */
  const [own, setOwn] = useState(false);
  const reach = useRef<(id: string) => Promise<void>>(async () => {});
  const mine = useRef<() => Promise<boolean>>(async () => false);
  const hearMeeting = useRef<(params: unknown) => boolean>(() => false);
  const [noteHidden, setNoteHidden] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pillOpen, setPillOpen] = useState(false);
  /** The project brief replaces the notes view while open; `briefShare` is a personal note waiting for the share confirmation. */
  const brief = useBrief(ctx, scope);
  const { briefOpen, briefIdentity, setBriefShare, setBriefOwner } = brief;
  const [said, setSaid] = useState({ polite: "", assertive: "" });
  /** Two versions of the open note disagree: both texts are held here until a button settles it. */
  const [conflict, setConflict] = useState<(ConflictView & { mine: string; theirsSeq?: number }) | null>(null);
  const [conflictErr, setConflictErr] = useState<string | null>(null);
  const conflictRef = useRef(conflict);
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
  const team = !!scope && scope.kind !== "personal" && !own;
  /** The organisation a note here can be published to (orgPage.ts): a team workspace's own. A personal workspace has none, and the Portal takes none from a guest. */
  const publishOrg = (team || personalCopy) && mayShareHere(mini) ? ctx?.org : undefined;
  const [publishing, setPublishing] = useState<PublishTarget | null>(null);
  const readOnly = team && !personalCopy && (room ? rs.readOnly : !scope.capabilities.canWrite);
  const readOnlyRef = useRef(readOnly); readOnlyRef.current = readOnly;
  // Someone who may only read opens a note laid out, not as its Markdown. A note they were writing in when that changed stays as it
  // is, with their words in it, and a mode they pick is kept.
  const [picked, setPicked] = useState(false);
  const toRead = useMemo(() => readOnly, [openId]) && readOnly && !picked;
  const mode: Mode = (laidOut || toRead) && ownMode === "write" ? "preview" : ownMode;
  const setMode: typeof paintMode = next => {
    if (composingNote()) return;
    // What comes next follows from what is on screen.
    const shown = (laidOut && selRef.current.kind === "note" && selRef.current.id === handed) || toRead;
    setHanded(null);
    if (readOnlyRef.current) setPicked(true);
    paintMode((own) => (typeof next === "function" ? next(shown && own === "write" ? "preview" : own) : next));
  };

  const openingRead = useRef<NoteReading>();
  const drawnOpeningRead = useRef<NoteReading>();
  const readingEpoch = useRef(0);
  const readingContext = useRef(readingContextKey());
  const [, paintReading] = useState(0);
  const retireReading = () => {
    readingEpoch.current++;
    if (!openingRead.current) return;
    openingRead.current = undefined;
    drawnOpeningRead.current = undefined;
    paintReading(n => n + 1);
  };
  useLayoutEffect(() => {
    if (!room) return;
    const { key, self } = room.scope;
    const invalidate = () => { if (roomRef.current === room) retireReading(); };
    const off = [
      room.subscribe("replaced", invalidate),
      room.subscribe("access", invalidate),
      room.subscribe("status", ({ status }) => { if (status !== "live") invalidate(); }),
      room.subscribe("change", ({ removed }) => {
        const opened = openingRead.current;
        if (opened?.room === room && removed.includes(opened.id)) invalidate();
      }),
      collabApi()?.onScope(next => { if (next.key !== key || next.self?.id !== self?.id) invalidate(); }),
    ];
    return () => {
      for (const stop of off) stop?.();
      if (openingRead.current?.room === room) openingRead.current = undefined;
      if (drawnOpeningRead.current?.room === room) drawnOpeningRead.current = undefined;
    };
  }, [room]);

  // A viewer's comparison uses only the numbered shared entry already in this exact room.
  const readSharedNote = (id: string): NoteReading | undefined => {
    const r = roomRef.current, c = mini.context;
    if (!r || r !== teamRoom.current || r.origin || r.name !== NOTES_ROOM || r.status !== "live" ||
        !r.capabilities.canRead || r.capabilities.canWrite || copyRef.current || connecting.current ||
        !c?.account || !c.org || !c.project || !c.workspace || workspace.current !== c.workspace ||
        deletingRef.current || conflictRef.current || pending.current !== null || saving.current) return;
    let scope: CollabScope | undefined;
    try { scope = collabApi()?.scope(); } catch { return; }
    if (scope?.kind !== "project" || !scope.self?.id || !scope.capabilities.canRead || scope.capabilities.canWrite ||
        r.scope.key !== scope.key || r.scope.self?.id !== scope.self.id || scope.account !== c.account ||
        scope.orgId !== c.org || scope.workspaceId !== c.workspace || scope.projectId !== c.project) return;
    const row = r.get(id);
    if (!row || row.pending || !Number.isSafeInteger(row.seq) || row.seq < 1 || row.value.id !== id) return;
    return { room: r, id, scope: scope.key, actor: scope.self.id, epoch: readingEpoch.current, navigation: navigation.current,
      seq: row.seq, text: row.value.text };
  };
  const readChanges = (): NoteReadingPair | undefined => {
    const before = openingRead.current, selected = selRef.current;
    if (!before || selected.kind !== "note" || selected.id !== before.id) return;
    const after = readSharedNote(selected.id);
    if (!after || !sameReadingVisit(before, after) || after.seq < before.seq ||
        (after.seq === before.seq && after.text !== before.text)) return;
    return { before, after };
  };

  const announce = useCallback((text: string, assertive = false) => setSaid((c) => (assertive ? { ...c, assertive: text } : { ...c, polite: text })), []);
  const batonS = useBatonState(announce);
  const { batonBase, batonSaved, batonClear, batonActs } = batonS;
  /** A blocked write says why once, and nothing else; the same sentence is not repeated for 10 s (design § 7.2). */
  const denied = () => {
    const s = scopeRef.current;
    if (!s || Date.now() - deniedAt.current < 10_000) return;
    deniedAt.current = Date.now();
    announce(deniedSentence(s));
  };
  const sortBy = (): "recent" | "title" => { const s = roomRef.current?.view().arrangement.sort; return s === "title" || s === "recent" ? s : sortSetting(); };
  const order = <T extends Note>(list: T[]): T[] => arrangeNotes(list, roomRef.current?.view().arrangement.pinned, sortBy());
  /** The version an edit of `id` is made on: the room refuses it if a newer one has landed meanwhile. */
  const ifSeqFor = (id: string): number | undefined => { const e = roomRef.current?.get(id); return !e ? undefined : e.pending ? sync.baseFor(id)?.seq : e.seq; };
  const undoRestore = useRef(async () => {});
  const keepsPast = useRef<ReturnType<typeof useNotePast>>();
  const use = (r: NotesRoom | null) => { roomRef.current = r; sync.attach(r); store.current = r ? keepsPast.current?.keeping(roomStore(r, ifSeqFor), r) ?? roomStore(r, ifSeqFor) : api; setRoom(r); };
  const unsynced = (id: string) => pending.current !== null || saving.current || !!roomRef.current?.get(id)?.pending;
  const showConflict = (c: ConflictView & { mine: string; theirsSeq?: number }) => {
    const current = conflictRef.current;
    if (current?.id === c.id && current.deleted === c.deleted && current.theirsSeq === c.theirsSeq && current.theirs === c.theirs) return;
    conflictRef.current = c; setConflict(c); setConflictErr(null);
    window.clearTimeout(timer.current);
    announce(c.sentence);
  };
  /** The open note and the room's version of it, kept together while others write in it too (noteSync.ts). */
  const undo = useRef<ReturnType<typeof useSharedUndo>>();
  const syncRef = useRef<NoteSync>();
  syncRef.current ??= createNoteSync({
    open: () => (selRef.current.kind === "note" ? selRef.current.id : null),
    mine: () => pending.current ?? draftRef.current,
    unsynced, composing: midWord, conflict: () => conflictRef.current, showConflict, by: () => lastBy.current, notice: setError,
    show: (text) => { undo.current?.joined(); swapText(taRef.current, text); draftRef.current = text; setDraft(text); },
    queue: (text, soon) => {
      window.clearTimeout(timer.current);
      pending.current = text;
      if (text === null) { setSave("saved"); setSaveErr(null); return; }
      setSave(soon ? "idle" : "unsaved");
      if (soon && !readOnlyRef.current) timer.current = window.setTimeout(() => void saveNow.current(), MERGED_SAVE_MS);
    },
  });
  const sync = syncRef.current;
  /** The open note of this device, and the version its text was made on (ownNote.ts). */
  const ownNoteRef = useRef<ReturnType<typeof createOwnNote>>();
  ownNoteRef.current ??= createOwnNote({
    get: api.get, update: api.update, composing: midWord,
    typed: () => { const text = pending.current; if (text !== null) { window.clearTimeout(timer.current); pending.current = null; } return text; },
    show: (text) => { undo.current?.joined(); swapText(taRef.current, text); draftRef.current = text; setDraft(text); },
    heldBack: (now) => batonS.batonOnRef.current && now.editedBy === "agent",
    keptBoth: () => { mini.ui.toast("This note was also changed somewhere else. That version is in History."); },
  });
  const ownNote = ownNoteRef.current;
  const clearConflict = () => { conflictRef.current = null; setConflict(null); setConflictErr(null); };
  const resetView = () => {
    editorGeneration.current++; uncheckedSave.current = undefined;
    navigation.current++; listVersion.current++;
    window.clearTimeout(timer.current); pending.current = null;
    setNotes(null); setListError(null); setError(null); setSave("idle"); setSaveErr(null); clearConflict(); sync.forget(); undo.current?.forget();
    setTrash(null); setTrashError(null); setViewScope("notes"); setTag(null); setKind(null); setConfirmPurge(null); setCreateLink(null); lastTrashed.current = [];
    selRef.current = { kind: "none" }; setSel({ kind: "none" }); setDraft(""); setQuery(""); setHits(null); setConfirmDelete(null);
  };

  /** The icon and cover of the note that was copied, for the copy that is not saved yet. */
  const copyLook = useRef<{ nav: number; look: NoteLook }>();
  const upsert = useCallback((n: NoteView, keepNewer = false) => {
    listVersion.current++;
    setNotes(cur => {
      if (keepNewer && cur?.some(note => note.id === n.id && note.updatedAt > n.updatedAt)) return cur;
      const next = order([...(cur ?? []).filter(x => x.id !== n.id), n]);
      notesRef.current = next; // read by what runs right after a save (a question asked of the notes), before the list is drawn again
      return next;
    });
  }, []);

  /** The open note of this device, changed elsewhere while nothing is typed or being saved here (meeting/openNote.ts). */
  const followOpenNote = (rows: NoteView[]): boolean => {
    const s = selRef.current, was = draftRef.current, ta = taRef.current;
    if (s.kind !== "note" || pending.current !== null || saving.current || uncheckedSave.current || conflictRef.current || composingNote()) return false;
    const now = changedElsewhere(rows, s.id, was);
    // Baton (labs) holds what an agent wrote for the person to look at first.
    if (now === null || (batonS.batonOnRef.current && rows.find((n) => n.id === s.id)?.editedBy === "agent")) return false;
    const caret = ta && document.activeElement === ta ? [ta.selectionStart, ta.selectionEnd].map((at) => caretAfter(was, now, at)) : null;
    setDraft(now); batonSaved(s.id, now);
    const row = rows.find((n) => n.id === s.id);
    if (row) ownNote.stand(row);
    if (caret) requestAnimationFrame(() => { if (taRef.current === ta && ta?.value === now) ta.setSelectionRange(caret[0] ?? 0, caret[1] ?? 0); });
    return true;
  };

  const loadNow = useRef(async () => {});
  /** The note "Move or copy to another workspace…" was last asked for. */
  const movedAway = useRef<string | null>(null);
  const moreNotes = useMoreNotes({ store, workspace, notes, load: loadNow, announce });
  const load = useCallback(async function reload() {
    // A room that is still opening, or one that closed because the scope changed, has nothing to show yet.
    if (connecting.current || roomRef.current?.status === "closed") return;
    const ws = mini.context?.workspace;
    const request = ++listRequest.current, version = listVersion.current;
    try {
      let result = await moreNotes.read();
      // The list stops at the newest LISTED notes. An older one that is open is read by its id, so it stays open with its words.
      const s = selRef.current;
      if (store.current === api && s.kind === "note" && result.length >= LISTED && !result.some((n) => n.id === s.id)) {
        const open = await api.get(s.id, ws).catch(() => undefined);
        if (open && open.id === s.id) result = [...result, open];
      }
      if (request !== listRequest.current || ws !== mini.context?.workspace || ws !== workspace.current) return;
      if (version !== listVersion.current) { void reload(); return; }
      listVersion.current++; setNotes((cur) => keepSame(cur, order(result))); setListError(null); setError(null);
      if (store.current === api) followOpenNote(result);
    } catch (e) {
      if (request === listRequest.current && ws === mini.context?.workspace && ws === workspace.current) setListError(explain(e));
    }
  }, []);

  loadNow.current = load;

  /** How many of the deleted notes Trash holds here, the ones deleted last. Fewer than there are when it is as long as this. */
  const [trashMost, paintTrashMost] = useState(LISTED), trashLimit = useRef(LISTED);
  /** Read Trash separately from notes; a failed read is not an empty list. */
  const loadTrash = useCallback(async () => {
    if (roomRef.current || connecting.current || typeof api.trash !== "function") return;
    const request = ++trashRequest.current;
    const ws = workspace.current;
    try {
      const list = await (trashLimit.current === LISTED ? api.trash() : api.trash(undefined, trashLimit.current));
      if (request !== trashRequest.current || ws !== workspace.current || ws !== mini.context?.workspace || roomRef.current) return;
      if (!Array.isArray(list)) throw new Error("Trash could not be read.");
      setTrash(list); setTrashError(null);
    } catch (e) {
      // Too much text for one answer, most often: the next try asks for the usual number.
      trashLimit.current = LISTED; paintTrashMost(LISTED);
      if (request === trashRequest.current && ws === workspace.current && ws === mini.context?.workspace && !roomRef.current) setTrashError(explain(e));
    }
  }, []);

  /** Undefined when all that was deleted is in the list, or no more fit in it. */
  const olderTrash = trash && trash.length >= trashMost && trashMost < LISTED_MOST ? () => { trashLimit.current = LISTED_MOST; paintTrashMost(LISTED_MOST); return loadTrash(); } : undefined;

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
    use(null); setOwn(false);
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
  const saveNow = useRef<() => Promise<boolean>>(async () => true);
  const runSave = useCallback(() => {
    if (store.current === api && uncheckedSave.current) return Promise.resolve(false);
    chain.current = chain.current.then(async () => {
      if (store.current === api && uncheckedSave.current) return false;
      if (workspace.current !== mini.context?.workspace) { setSave("error"); setSaveErr(WS_CHANGED); return false; }
      if (midWord()) return false;
      // While two versions disagree nothing is sent: the person's text stays in the editor until they choose.
      if (conflictRef.current) { setSave("error"); setSaveErr("Choose which version to keep first (see the notice above the note)."); return false; }
      let text = pending.current;
      if (text === null) { setSave("saved"); setSaveErr(null); return true; }
      pending.current = null;
      saving.current = true;
      setSave("saving");
      const s = selRef.current, s0 = s.kind;
      let tried = 0;
      const personalEdit = s.kind === "note" && store.current === api;
      const gen = editorGeneration.current, ws = workspace.current, account = mini.context?.account;
      const samePersonalEditor = () => gen === editorGeneration.current && ws === workspace.current &&
        account === mini.context?.account && store.current === api && s.kind === "note" &&
        selRef.current.kind === "note" && selRef.current.id === s.id;
      try {
        if (s.kind === "note" && roomRef.current) {
          // A teammate's newer version (or a delete) must not be overwritten by a save that never saw it: it is laid in first.
          const now = sync.follow(s.id, { mine: text, by: lastBy.current, offline: roomRef.current.status !== "live" });
          if (now === "conflict") {
            pending.current ??= text;
            setSave("error"); setSaveErr("Choose which version to keep first (see the notice above the note)."); return false;
          }
          if (now === "merge") {
            if (pending.current === null) return true;
            text = pending.current; pending.current = null;
            window.clearTimeout(timer.current);
            setSave("saving");
          }
          sync.sending(s.id, text);
        }
        if (s.kind === "note") {
          let saved: NoteView;
          if (personalEdit) {
            const done = await ownNote.save(s.id, text, ws, samePersonalEditor, (now) => { text = now; });
            if (done === "wait") { pending.current ??= text; setSave("unsaved"); return false; }
            ({ saved, text } = done);
          } else saved = await store.current.update(s.id, { text }, workspace.current);
          if (personalEdit) {
            if (!samePersonalEditor()) return false;
            if (ws !== mini.context?.workspace || saved?.id !== s.id || saved.text !== text) {
              pending.current ??= text;
              uncheckedSave.current = { id:s.id, text, ws, account };
              setSaveFail(null);
              setSave("error"); setSaveErr(ws === mini.context?.workspace ? unconfirmedSave : WS_CHANGED);
              return false;
            }
          }
          upsert(saved);
          if (roomRef.current) { sync.sent(s.id, text); noteDid(s.id, "edited the text"); }
          batonSaved(s.id, text);
        }
        else if (s.kind === "new") {
          if (!text.trim()) { setSave("idle"); return true; }
          // A copy looks like the note it is made of, until another note is begun.
          const as = copyLook.current?.nav === navigation.current ? copyLook.current.look : undefined;
          copyLook.current = undefined;
          const unsure = store.current === api && unsureNew.current?.ws === ws ? unsureNew.current : undefined;
          const there = unsure && (await store.current.list()).find((n) => n.text === unsure.text && n.createdAt >= unsure.at);
          if (there) {
            unsureNew.current = undefined;
            upsert(there); ownNote.stand(there); batonSaved(there.id, there.text);
            const its: Sel = { kind: "note", id: there.id };
            selRef.current = its; setSel(its);
            // What was typed since then is saved over it, as in any note.
            if (text !== there.text) { pending.current ??= text; window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void saveNow.current(), 0); setSave("saving"); return true; }
            setSave("saved"); setSaveErr(null); return true;
          }
          tried = Date.now();
          const r = await (as ? store.current.create(text, false, workspace.current, undefined, undefined, as) : store.current.create(text, false, workspace.current));
          unsureNew.current = undefined;
          upsert(r.note);
          if (store.current === api) ownNote.stand(r.note);
          batonSaved(r.id, text);
          const next: Sel = { kind: "note", id: r.id };
          selRef.current = next; setSel(next);
          if (roomRef.current) { sync.sending(r.id, text); sync.sent(r.id, text); noteDid(r.id, "started the note"); }
        }
        if (workspace.current !== mini.context?.workspace) { setSave("error"); setSaveErr(WS_CHANGED); return false; }
        setSave("saved"); setSaveErr(null); return true;
      } catch (e) {
        if (personalEdit && !samePersonalEditor()) return false;
        // The room had a newer version, and it is laid into the note now: what is left to save goes again, nothing failed.
        if (tried && store.current === api && (e as { code?: unknown }).code === "timeout") unsureNew.current = { text, at: tried, ws };
        const answered = s.kind === "note" && !!roomRef.current && sync.failed(s.id, text);
        if (answered && e instanceof CollabConflictError && !conflictRef.current) return true;
        pending.current ??= text;
        // Trying again can't help, and no other note opens while these words wait: the person says where they go.
        const went = personalEdit ? wentMeanwhile(e) : null;
        if (went && s.kind === "note") showConflict({ id: s.id, mine: pending.current, theirs: "", deleted: true, sentence: `This note was ${went === "trashed" ? "moved to Trash" : "deleted for good"} somewhere else while you had unsaved changes.` });
        const err = conflictRef.current ? "Choose which version to keep first (see the notice above the note)." : explain(e);
        setSave("error"); setSaveErr(err);
        setUnreached(!conflictRef.current && store.current === api && reachedNothing(e, s0 === "new") ? err : null);
        // Pre-mended: only a save of a note on this device, whose store the card's words are true of (saveFailure.ts). A
        // shared note's save and a conflict keep their own words.
        setSaveFail(premendedOn() && !conflictRef.current && store.current === api ? { err, card: noteSaveFailureCard({ error: e, isNew: s0 === "new" }) } : null);
        return false;
      }
      finally { saving.current = false; }
    });
    return chain.current;
  }, [upsert]);
  saveNow.current = runSave;

  useSaveWhenBack(save === "error" && unreached !== null && unreached === saveErr, workspace.current, () => { if (pending.current !== null) void runSave(); });

  const checkingSaveRead = useRef(false);
  const checkSavedNote = () => {
    const held = uncheckedSave.current, gen = editorGeneration.current;
    const current = () => held && uncheckedSave.current === held && gen === editorGeneration.current &&
      held.ws === workspace.current && held.ws === mini.context?.workspace && held.account === mini.context?.account && store.current === api &&
      selRef.current.kind === "note" && selRef.current.id === held.id;
    if (!held || checkingSaveRead.current || !current()) return;
    checkingSaveRead.current = true;
    // This action examines one receipt. A newer draft stays unsent until a separate save.
    chain.current = chain.current.then(async () => {
      try {
        if (!current()) return false;
        const rows = await api.list().catch(() => null);
        if (!current()) return false;
        const saved = Array.isArray(rows) ? rows.find(note => note?.id === held.id && note.text === held.text) : undefined;
        if (!saved) return false;
        uncheckedSave.current = undefined;
        if (pending.current === held.text) pending.current = null;
        upsert(saved);
        batonSaved(held.id, held.text);
        setSave(pending.current === null ? "stored" : "unsaved");
        setSaveErr(null);
        return true;
      } finally { checkingSaveRead.current = false; }
    });
  };

  // region autosave
  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    do { if (!await runSave()) return false; } while (pending.current !== null);
    return true;
  }, [runSave]);
  // endregion
  /** Typing puts away what changed since the note was read (since/). */
  const sinceTyped = useRef(() => {});
  /** The open note's text is `text` now. `draftRef` still holds the one before it here, so a caller leaves that alone: the save names the version it was made on by it, and Undo the step. */
  const onInput = (text: string) => {
    sinceTyped.current();
    // A passage lifted from this note is followed through the edit (a living source, above).
    const drawn = shownSel.current;
    if (drawn.kind === "note") sources.current.seen(drawn.id, text);
    navigation.current++;
    undo.current?.typed(pending.current ?? draftRef.current, text);
    if (!roomRef.current && pending.current === null && !saving.current && selRef.current.kind === "note") ownNote.typing(selRef.current.id, draftRef.current, notesRef.current);
    draftRef.current = text; setDraft(text); pending.current = text;
    window.clearTimeout(timer.current);
    if (store.current === api && uncheckedSave.current) return;
    setSave("idle");
    if (composingNote()) return;
    // Someone who writes without a pause has it kept too, so Mini closing on them costs a few words and not the page.
    const now = Date.now();
    if (now - typingSince.current > SAVE_WITHIN_MS + PAUSE_MS || now < typingSince.current) typingSince.current = now;
    timer.current = window.setTimeout(() => { typingSince.current = 0; void runSave(); }, Math.max(0, Math.min(PAUSE_MS, typingSince.current + SAVE_WITHIN_MS - now)));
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
    const remote = sync.remoteOf(c.id);
    if (roomRef.current?.status === "live" && !remote?.pending &&
        (c.deleted !== !remote || (remote && (remote.seq !== c.theirsSeq || remote.text !== c.theirs)))) {
      showConflict({ ...c, mine, theirs: remote?.text ?? "", deleted: !remote, theirsSeq: remote?.seq,
        sentence: conflictSentence(lastBy.current, !remote, false) });
      setConflictErr("The note changed again. Review the current version before choosing.");
      return;
    }
    if (c.deleted) {
      // Their delete: "Keep mine" brings the text back as a new note; accepting the deletion closes this one.
      clearConflict();
      if (choice === "mine") {
        setDraft(mine); pending.current = mine; sync.forget();
        const next: Sel = { kind: "new" }; selRef.current = next; setSel(next);
        if (await flush()) announce("Your version was kept as a new note.");
      } else {
        pending.current = null; window.clearTimeout(timer.current);
        selRef.current = { kind: "none" }; setSel({ kind: "none" }); setDraft(""); setSave("idle"); setSaveErr(null); sync.forget();
        announce("The deletion was accepted.");
      }
      // One of the person's own is not in the list any more, and may be in Trash.
      if (store.current === api) { void load(); void loadTrash(); }
      return;
    }
    const r = resolve(choice, mine, c.theirs);
    if (!r.ok) { setConflictErr(r.reason); return; }
    clearConflict();
    // From here the note is measured against their version, so the chosen text is saved on top of it.
    sync.settled(open.id, c.theirs, c.theirsSeq);
    setDraft(r.text);
    pending.current = r.text === c.theirs ? null : r.text;
    if (pending.current === null) { setSave("saved"); setSaveErr(null); } else if (!await flush()) return;
    announce(choice === "mine" ? "Kept your version." : choice === "theirs" ? "Kept their version." : "Kept both versions.");
  };

  // ---- boot + external changes
  useEffect(() => {
    // What the pane was opened with may be handed over again after a restart: a new note, a question or a title to type is not repeated.
    const opened = (params: unknown) => { if (doneOnce(params)) void onceOnly(params, true).then(applyParams); else applyParams(params); };
    if (collabApi()) {
      void connect().then(() => { void loadTrash(); opened(mini.view.params); });
    } else {
      void load(); void loadTrash();
      opened(mini.view.params);
    }
    const offCtx = mini.on("context", (context) => {
      const key = readingContextKey();
      if (key !== readingContext.current) { readingContext.current = key; retireReading(); }
      setCtx(context);
      if (workspace.current === mini.context?.workspace) return;
      navigation.current++;
      window.clearTimeout(timer.current);
      if (pending.current !== null || saving.current) { setSave("error"); setSaveErr(WS_CHANGED); return; }
      workspace.current = mini.context?.workspace;
      setNotes(null); setListError(null); setError(null); setTrash(null); setTrashError(null); setViewScope("notes"); setTag(null); setKind(null); setConfirmPurge(null); setCreateLink(null); lastTrashed.current = [];
      selRef.current = { kind: "none" }; setSel({ kind: "none" }); setDraft(""); setQuery(""); setHits(null); setConfirmDelete(null); void load(); void loadTrash();
    });
    // region visibility
    const offVis = mini.on("visibility", (v) => { if (v) refreshOnReturn(); else { returning.current = null; void flush(); } });
    // endregion
    // Mini is quitting, or a new version of Notes comes in: the frame goes in a moment, however long the typing has gone on.
    const lastSave = () => { leaving.current = true; void flush().finally(() => { leaving.current = false; }); };
    const offLast = mini.on("lifecycle", ({ state }) => { if (state === "discarding") lastSave(); });
    // A note made or changed elsewhere (by the Agent, or in another Notes view) joins the list while it is on screen too. The one
    // open here is read by itself: most of its changes are this view's own saves, and then it reads as it does on screen.
    let follow = 0, followOpen = 0;
    const readOpenNote = async (id: string) => {
      const version = listVersion.current, ws = workspace.current;
      let now: NoteView | undefined;
      try { now = await api.get(id, ws); } catch {
        // Gone, or in Trash: read again when the person is back. One they just moved to another workspace closes, so nothing more is written in it here.
        if (movedAway.current === id && ws === workspace.current && selRef.current.kind === "note" && selRef.current.id === id && pending.current === null && await acts.current.back()) refreshOnReturn();
        return;
      }
      if (!now || now.id !== id || version !== listVersion.current || ws !== workspace.current || ws !== mini.context?.workspace || store.current !== api) return;
      if (followOpenNote([now])) upsert(now, true);
    };
    const offStored = mini.on("storage.changed", (e) => {
      const { workspace: ws, key } = (e ?? {}) as { workspace?: string; key?: string }, s = selRef.current;
      if (roomRef.current || typeof key !== "string" || !key.startsWith(KEY_PREFIX) || (ws && ws !== workspace.current)) return;
      if (movedAway.current && key === KEY_PREFIX + movedAway.current) void loadTrash();
      if ("id" in s && key === KEY_PREFIX + s.id) {
        window.clearTimeout(followOpen);
        followOpen = window.setTimeout(() => {
          // Deleting the open note is such a change too: a note no longer open here is not read again.
          const open = selRef.current;
          if ("id" in open && open.id === s.id) void readOpenNote(s.id);
        }, 300);
        return;
      }
      window.clearTimeout(follow);
      follow = window.setTimeout(() => { void load(); }, 300);
    });
    const onFocus = refreshOnReturn;
    const onBlur = () => { returning.current = null; };
    const onHide = lastSave;
    window.addEventListener("focus", onFocus); window.addEventListener("pagehide", onHide);
    window.addEventListener("blur", onBlur);
    const offSet = mini.on("settings", () => setNotes((c) => (c ? order(c) : c)));
    // A later hand-off (a Dashboard widget, the sidebar) to the open view: `command view.params {noteId}`.
    // The "Undo" on the toast shown after a delete comes back the same way, as `command toast.action`.
    const offParams = mini.on("command", ({ name, args }) => {
      if (name === "view.params") { applyParams(args); void onceOnly(args, false); }
      else if (name === "toast.action" && (args as { action?: unknown } | undefined)?.action === UNDO && !putAnswerRef.current.undo() && !cardsRef.current.undo() && !pageDropRef.current.undo() && !listAgainRef.current.undo() && !keepsPast.current?.undo(roomRef.current)) void acts.current.undoDelete();
      else if (name === "toast.action" && (args as { action?: unknown } | undefined)?.action === UNDO_RESTORE) void undoRestore.current();
    });
    // Notes' rows in Mini's sidebar: clicking one opens it here (ui/useSideRows.ts); its menu pins, unpins or renames it.
    // Kin (kinOpen.ts): `kin` is a closed note on a pulled thread, which may have no row now. It opens only from a personal
    // workspace and by a note id, and then only as a row's press would: from the live notes here (or, older than the newest
    // listed, by its id from this workspace's storage), as it is, not pinned again.
    const offSbOpen = mini.sidebar?.on("activate", async ({ id, kin }) => {
      if (kin !== true) return sideRows.current.press(id);
      const s = scopeRef.current;
      const no = kinOpenRefusal({ id, personal: store.current === api && !connecting.current && (!s || s.kind === "personal") });
      if (no) { setError(KIN_OPEN_WORDS[no]); return { opened: false }; }
      return { opened: await openNote(id, true) };
    }) ?? (() => {});
    const offSbAct = mini.sidebar?.on("action", async (args) => {
      const { id, action } = args;
      // Kin (kinOpen.ts `kinThere`, round two hundred and eighty-two): the shell asks, as its palette opens, which of a thread's
      // closed notes a press of Open would still find. Ids in, ids out; reads only. Asked only of a personal workspace's notes.
      if (action === KIN_THERE_ACTION) {
        const s = scopeRef.current;
        const source = store.current, ws = workspace.current;
        if (source !== api || connecting.current || (s && s.kind !== "personal")) throw new KinThereRefusal("team");
        const current = () => !connecting.current && source === store.current && ws === workspace.current && ws === mini.context?.workspace;
        // Round two hundred and eighty-eight: and which of the rest are in Trash, so the shell can say so (ids only).
        const { there, trash } = await kinThereAnswer((args as { ids?: unknown }).ids, { live: () => source.list(), stored: (key) => mini.kv.get(`${KEY_PREFIX}${key}`, ws), current });
        return { done: true, there, trash };
      }
      if (action === "place" || action === "spot" || action === "forgetSpot" || action === "addPlace" || /^(place|movedPlace|forgetPlace|restorePlace):[a-z0-9]{1,40}$/i.test(action)) return placeActs.current(id, action);
      // Asked of the shell, not done here: this view may be hidden, or mounted for this one call with Notes closed.
      if (action === "rename") { mini.ui.openView({ app: APP_ID, view: "main", params: { noteId: id, rename: true } }); return { done: true }; }
      if (action !== "unpin" && action !== "pin") return { done: false };
      const pinned = action === "pin";
      if (readOnlyRef.current) { denied(); return { done: false }; }
      const source = store.current, ws = workspace.current, account = mini.context?.account, generation = connectGen.current;
      const current = () => !connecting.current && source === store.current && generation === connectGen.current &&
        ws === workspace.current && ws === mini.context?.workspace && account === mini.context?.account;
      if (!current()) return { done: false };
      try {
        // A pin is a place: pinning the note open here keeps where the person is in it, as the editor's Pin does.
        if (pinned) { await sideRows.current.keepSpot(id); if (!current()) return { done: false }; }
        const saved = await source.update(id, { pinned }, ws);
        if (source === api) {
          if (!current()) return { done: false };
          if (saved?.id !== id || saved.pinned !== pinned) {
            setError(`Notes could not confirm the ${action}. Check the note before trying again.`);
            return { done: false };
          }
        }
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
      // One value per layout step (a new width within a step draws nothing again); 760 is where the sources rail appears.
      setWidth(w < 360 ? 300 : w < 560 ? 480 : w < 760 ? 700 : 9999);
    });
    if (rootRef.current) ro.observe(rootRef.current);
    return () => { offCtx(); offVis(); offLast(); offStored(); window.clearTimeout(follow); window.clearTimeout(followOpen); offSet(); offParams(); offSbOpen(); offSbAct(); ro.disconnect(); window.removeEventListener("focus", onFocus); window.removeEventListener("pagehide", onHide); window.removeEventListener("blur", onBlur); };
  }, []);

  /** The keyboard goes to where a meeting's notes are written, once the note just opened is drawn. */
  const writeAt = (id: string, tries = 20) => setTimeout(() => {
    if (selRef.current.kind !== "note" || selRef.current.id !== id) return;
    const ta = taRef.current;
    if (!ta || ta.value !== draftRef.current) { if (tries) writeAt(id, tries - 1); return; }
    const at = placeToWrite(ta.value);
    ta.focus(); ta.setSelectionRange(at, at);
  }, tries === 20 ? 0 : 16);
  const openAtTodo = async (id: string, todo: ReturnType<typeof openParamOf>, board = false, params?: unknown, made = false, write = false) => {
    if (teamRoom.current) await reach.current(id);
    const here = selRef.current.kind === "note" && selRef.current.id === id;
    if (!await openNote(id)) return;
    if (made && !here) setHanded(id);
    if (todo) showTodo(refs, id, todo);
    if (board) askBoard(id);
    if (write && !readOnlyRef.current) { setMode((m) => (m === "preview" ? "write" : m)); writeAt(id); }
    void putAnswerRef.current.put(id, params);
  };

  /** View params (CONTRACT § 5): `{ startWith: "note" }` starts one (with `title`, one of that name, beside something else); `{ noteId }` opens a note (with `rename: true`, ready for a new title; with `todo`, at that to-do's line; with `line` ("<line>:<words>"), at any line; with `board: true, at`, with "Add to-dos to Board" open; with `made: "app"`, laid out this once if it holds a table; with `write: true`, the keyboard in it, under its Notes heading), `{ tag }` filters by a #tag, `{ kind }` by a kind (anything that is not a kind shows every kind), `{ query }` searches, `{ filter: "pinned" | "tasks" }` turns on a quick filter (anything else turns it off), `{ trash: true }` opens Trash, `{ journal: true }` opens the Journal (labs), `{ mode }` picks Write / Split / Preview, `{ ask }` puts a question in the box of Ask your notes (labs) without asking it, `{ teamMeeting }` opens the note a team shares for a meeting, `{ source: "<app id>/<source id>", item? }` shows another app's source from the rail (one that is not here shows every note). */
  // As slides, in the writing mode or read aloud (show/, `notes.show.v1`), once the note it names is open.
  const [showAs, setShowAs] = useState<Shown | null>(null);
  function applyParams(p: unknown) {
    if (!p || typeof p !== "object") return;
    if (hearMeeting.current(p)) return;
    // Another app asks for one note (`show.note`): the same as opening it by its id, and nothing else it sent is read.
    const shown = shownId(p, SHOW_NOTE);
    if (shown) p = { noteId: shown };
    const a = p as { noteId?: unknown; tag?: unknown; kind?: unknown; query?: unknown; filter?: unknown; trash?: unknown; fresh?: unknown; startWith?: unknown; title?: unknown; mode?: unknown; source?: unknown; item?: unknown; rename?: unknown; line?: unknown; todo?: unknown; ask?: unknown; made?: unknown; write?: unknown; journal?: unknown };
    // `{ source: "dev.mini.agent/memory", item? }`: another app's source in the rail; one not here shows every note.
    if (a.source !== undefined && typeof a.noteId !== "string") {
      const want = shelfParam(a.source), item = shelfItemParam(a.item);
      // An open note is saved and closed first, as picking the source in the rail does.
      if (selRef.current.kind === "none") shelf.want(want, item);
      else void acts.current.back().then((ok) => { if (ok) shelf.want(want, item); });
    }
    else if (a.noteId !== undefined || a.fresh === true || a.startWith === "note" || a.ask !== undefined || a.tag !== undefined || a.kind !== undefined || a.query !== undefined || a.filter !== undefined || a.trash === true || a.journal === true) { shelf.leave(); lists.forget(); }
    if (a.mode === "write" || a.mode === "split" || a.mode === "preview") setMode(a.mode);
    if (typeof a.tag === "string") { setViewScope("notes"); setTag(a.tag.replace(/^#/, "").trim().toLowerCase().slice(0, 80) || null); }
    if (typeof a.kind === "string") { setViewScope("notes"); setKind(kindParam(a.kind)); }
    if (typeof a.query === "string") { setViewScope("notes"); setQuery(a.query.slice(0, 200)); }
    if (a.filter !== undefined) { setViewScope("notes"); setQuick(quickParam(a.filter)); }
    if (a.trash === true) void acts.current.openTrash();
    if (a.journal === true) showJournal.current();
    if (typeof a.ask === "string" && typeof a.noteId !== "string") { setViewScope("notes"); askFill.current(a.ask); }
    // `{ fresh: true }` (the palette's "Add a note beside"): a new, empty note, ready to type in.
    if (a.fresh === true && typeof a.noteId !== "string") void acts.current.startHere();
    // `{ startWith: "note" }` (the shell's list of things to start): the same, once. A new note still empty is the one asked for.
    else if (a.startWith === "note" && typeof a.noteId !== "string") {
      const title = startTitle(a);
      if (title) void acts.current.startHere(title);
      else if (selRef.current.kind === "new" && !pending.current && !draftRef.current) setTimeout(() => taRef.current?.focus(), 0);
      else void acts.current.startHere();
    }
    if (typeof a.noteId === "string") { setShowAs(askedToShow(p, Date.now())); setRewindLook(rewindLookOf(p)); void (a.rename === true ? sideRows.current.rename(a.noteId) : openAtTodo(a.noteId, openParamOf(a.todo) ?? openParamOf(a.line), boardAsked(p, Date.now()), p, a.made === "app", a.write === true)); }
  }

  const trashedForTitle = sel.kind === "trash" ? trash?.find((n) => n.id === sel.id) : undefined;
  const notesTitles = notesTitle(sel.kind, sel.kind === "trash" ? (trashedForTitle?.text ?? "Deleted note") : sel.kind === "new" && ONLY_TAGS.test(draft) ? "" : draft, moreNotes.total ?? notes?.length);
  const shelfProvider = shelf.key ? shelf.provider(shelf.key.appId) : undefined;
  const shelfSource = shelf.key ? shelf.rail?.find((r) => r.provider.appId === shelf.key!.appId)?.sources?.find((x) => x.id === shelf.key!.source) : undefined;
  // Looking at another app's source: the title band names it and the app that keeps it.
  const [docTitle, docSubtitle] = sel.kind === "none" && shelfProvider && shelfSource ? [shelfSource.label, `${shelfProvider.appName}, shown in ${APP_NAME}`] : notesTitles;
  useEffect(() => { try { mini.ui?.setTitle?.(docTitle, docSubtitle); } catch { /* not hosted */ } }, [docTitle, docSubtitle]);
  // Beside a chat, the Agent can offer the open note: the shell is told its id and title, never its words.
  useBesideNote(sel.kind === "note" ? { id: sel.id, title: titleOf(draft) } : null);

  // ---- search (through notes.search.v1)
  useEffect(() => {
    if (!query.trim()) { setHits(null); return; }
    // This query's own earlier answer stays up while a save re-runs it; any other query's answer goes, and so does one
    // asked for another kind: the best 100 of every kind need not hold the best 100 of this one.
    setHits((cur) => (cur?.query === query && cur.kind === kind && !cur.error ? cur : null));
    let live = true;
    const from = store.current, ws = workspace.current;
    const stillHere = () => live && from === store.current && ws === workspace.current && ws === mini.context?.workspace;
    const t = setTimeout(() => {
      // The kind filter goes with the query, so the store takes its best 100 among notes of that kind.
      (kind ? from.search(query, kind) : from.search(query)).then((list) => {
          if (!stillHere()) return;
          if (!Array.isArray(list)) throw new Error("Notes could not read these search results.");
          setHits({ query, kind, list: from === api ? withAccents(list, notes ?? [], query, kind, SEARCHED) : list });
        })
        .catch((e) => {
          if (!stillHere()) return;
          const failure = { query, kind, list: [], error: explain(e) };
          retryableSearch.current = failure;
          setHits(failure);
        });
    }, 160);
    return () => { live = false; retryableSearch.current = undefined; clearTimeout(t); };
  }, [query, kind, notes, searchAttempt]);

  // ---- navigation
  /** Open note `id` from the live notes here; one older than the listed ones is read by its id. `kin`: asked for from a thread (kinOpen.ts), so a miss says so in its words. */
  const openNote = useCallback(async (id: string, kin = false) => {
    const ws = workspace.current;
    if (deletingRef.current?.id === id && deletingRef.current.ws === ws) return false;
    const nav = ++navigation.current;
    const opening = readSharedNote(id);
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
    if (!n && store.current === api) {
      // A note older than the newest Notes lists (from a link, a search, a thread: kinOpen.ts) is read by its id from this workspace's storage,
      // the key the worker keeps it under, guarded by the workspace. Reading only: it opens as it is, or says Trash.
      let stored: unknown = null;
      try { stored = await mini.kv.get(`${KEY_PREFIX}${id}`, ws); }
      catch {
        if (nav === navigation.current && ws === workspace.current && ws === mini.context?.workspace && store.current === api) {
          setError("Notes could not check this saved note. Try opening the link again.");
        }
        return false;
      }
      if (nav !== navigation.current || ws !== workspace.current || ws !== mini.context?.workspace || store.current !== api) return false;
      const found = kinStoredNote(stored, id);
      // One moved to another workspace is in Trash here: Mini opens it where it is now.
      if (found === "trash") { if (!await followMoved({ key: mineKey(id) }) && nav === navigation.current && ws === workspace.current) setError(KIN_OPEN_WORDS.trash); return false; }
      if (found) n = found;
    }
    if (!n) {
      // Not among the live notes: say whether it is in Trash (a personal workspace keeps one), reading only.
      const trashed = store.current === api && typeof api.trash === "function"
        && await api.trash().then((l) => Array.isArray(l) && l.some((x) => x.id === id), () => false);
      if (nav !== navigation.current || ws !== workspace.current || ws !== mini.context?.workspace) return false;
      if (await followMoved({ key: store.current === api ? mineKey(id) : id }) || nav !== navigation.current || ws !== workspace.current) return false;
      setError(trashed ? KIN_OPEN_WORDS.trash : kin ? KIN_OPEN_WORDS.gone : copyRef.current && teamRoom.current?.get(id) ? NOT_IN_COPY : "That note no longer exists.");
      return false;
    }
    upsert(n);
    pending.current = null; setSave("idle"); setSaveErr(null);
    setViewScope("notes");
    clearConflict();
    const aside = roomRef.current ? sync.opened(id, n.text) : undefined;
    const opened = opening && readSharedNote(id);
    openingRead.current = opening && opened && opened.text === n.text && sameReadingVisit(opening, opened) ? opened : undefined;
    batonBase.current = { id, saved: n.text, agentLast: null }; batonClear();
    if (store.current === api) ownNote.stand(n);
    setDraft(n.text); const s: Sel = { kind: "note", id }; selRef.current = s; setSel(s);
    // My own version, which could not be laid together with theirs while the note was closed: choose now.
    if (aside !== undefined) {
      draftRef.current = aside; setDraft(aside); pending.current = aside;
      const e = roomRef.current?.get(id);
      showConflict({ id, mine: aside, theirs: n.text, deleted: false, sentence: conflictSentence(undefined, false, true), ...(e ? { theirsSeq: e.seq } : {}) });
    }
    void batonActs.current.load();
    return true;
  }, [flush, upsert]);

  const foundOver = useCallback(() => setOpenedFrom(null), []);
  const renderedWorkspace = workspace.current;
  const select = async (n: NoteView) => {
    if (renderedWorkspace !== workspace.current || renderedWorkspace !== mini.context?.workspace) return;
    if (deletingRef.current?.id === n.id && deletingRef.current.ws === renderedWorkspace) return;
    // From a search, a note opens where its words are (find/FoundMarks.tsx); a second press on the row goes back there.
    const looked = query.trim();
    if (!(sel.kind === "note" && sel.id === n.id) && !await openNote(n.id)) return;
    if (looked) setOpenedFrom((f) => ({ id: n.id, query: looked, times: (f?.times ?? 0) + 1 }));
  };
  /** `takeFocus: false` for a note something else starts (a patch cable): the keyboard stays where the person is working.
   *  `text` stands ready under the caret, and is saved only once something is typed. */
  const beginNew = async (takeFocus: boolean, text = "") => {
    if (readOnlyRef.current) { denied(); return false; }
    const ws = workspace.current;
    const nav = ++navigation.current;
    if (!await flush()) return false;
    if (nav !== navigation.current || ws !== workspace.current || ws !== mini.context?.workspace) return false;
    pending.current = null; setSave("idle"); setSaveErr(null); setQuery(""); setHits(null);
    setDraft(text); const s: Sel = { kind: "new" }; selRef.current = s; setSel(s);
    setViewScope("notes"); setMode((m) => (m === "preview" ? "write" : m));
    if (takeFocus) setTimeout(() => { const ta = taRef.current; ta?.focus(); if (text) ta?.setSelectionRange(0, 0); }, 0);
    return true;
  };
  /** A new note opens at the top of all notes: under a filter it does not fit, it would be saved and not be in the list. A kept list
   *  (labs) that is on goes by filters of its own. */
  const startNew = async () => {
    if (!await beginNew(true)) return false;
    if (!lists.on) { setTag(null); setKind(null); setQuick(null); }
    return true;
  };
  /** A new note already named (startNamed.ts), beside what the person is doing: the keyboard stays there, and nothing is kept until they type. */
  const startNamed = async (title: string) => {
    const text = startText(title);
    if (readOnlyRef.current || (selRef.current.kind === "new" && draftRef.current === text)) return;
    const nav = navigation.current, ws = workspace.current;
    const there = startedAs(title, await store.current.list().catch(() => []));
    if (nav !== navigation.current || ws !== workspace.current) return;
    if (there) { if (selRef.current.kind !== "note" || selRef.current.id !== there.id) await openNote(there.id); return; }
    if (!await beginNew(false)) return;
    draftRef.current = text; setDraft(text);
    setTimeout(() => taRef.current?.setSelectionRange(text.length, text.length), 0);
  };
  /** Asked for from outside this view ("Write something down"), or by its view-only line. Where the team's notes are view only the note is the person's own, and is started among those. */
  const startHere = async (title?: string | null) => {
    if (readOnlyRef.current) { if (!await mine.current()) return; readOnlyRef.current = false; }
    await (title ? startNamed(title) : startNew());
  };
  const startFrom = async (text: string, caret = text.length) => {
    if (!await startNew()) return false;
    onInput(text);
    setTimeout(() => { const ta = taRef.current; if (ta) { ta.focus(); ta.setSelectionRange(caret, caret); } }, 0);
    return true;
  };
  const pendingStarters = useRef(new Set<{ source: NotesStore; ws?: string; kind: NoteKind }>());
  /** "New recipe" / "New notebook" (runs/starters.ts): a new note of that kind holding a starter, saved at once and opened. */
  const startKind = async (kind: NoteKind, text: string, look?: NoteLook) => {
    if (readOnlyRef.current) { denied(); return; }
    const ws = workspace.current, source = store.current, nav = navigation.current;
    const sameSource = () => ws === workspace.current && ws === mini.context?.workspace && source === store.current;
    const currentView = () => sameSource() && nav === navigation.current;
    const starters = pendingStarters.current;
    if ([...starters].some(pending => pending.source === source && pending.ws === ws && pending.kind === kind)) return;
    const request = { source, ws, kind };
    starters.add(request);
    try {
      if (!await flush() || !currentView()) return;
      const r = await (look ? source.create(text, false, ws, undefined, kind, look) : source.create(text, false, ws, undefined, kind));
      if (!sameSource()) return;
      upsert(r.note);
      if (currentView()) await openNote(r.id);
    } catch (e) { if (currentView()) setError(explain(e)); }
    finally { starters.delete(request); }
  };
  const focusSearch = () => { const f = rootRef.current?.querySelector<HTMLInputElement>(".list-head input, .trash-find input"); f?.focus(); f?.select(); return !!f; };
  const backIf = async (stillRequested?: () => boolean) => { const ws = workspace.current; const nav = ++navigation.current; if (!await flush() || stillRequested?.() === false || nav !== navigation.current || ws !== workspace.current || ws !== mini.context?.workspace) return false; setSel({ kind: "none" }); selRef.current = { kind: "none" }; return true; };

  // Top-bar actions (AK17): "New note" and "Search" in the strip run these through the UI-handled actions below.
  const back = () => backIf();
  const listAgainRef = useRef<Pick<ReturnType<typeof useListAgain>, "undo" | "forget">>({ undo: () => false, forget: () => {} });
  const cardsRef = useRef<Pick<ReturnType<typeof useCards>, "undo" | "forget">>({ undo: () => false, forget: () => {} });
  const acts = useRef({ startNew, startNamed, startHere, back, focusSearch, select, openTrashed: async (_n: NoteView) => {}, openTrash: async () => {}, undoDelete: async () => {} });
  /** Ask your notes (labs): puts a question handed over in view params in its box; only the person's press asks it. */
  useEffect(copyWhatIsRead, []);
  const askFill = useRef((_question: unknown) => {});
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
  const refs: NotesRefs = { selRef, shownSel, draftRef, notesRef, taRef, previewRef, workspace, store, readOnlyRef, conflictRef, deletingRef, pending, saving, timer, navigation, listVersion };
  undo.current = useSharedUndo(refs, { draft, rootRef, composing: composingNote, onInput, announce });
  const current = sel.kind === "note" ? notes?.find((n) => n.id === sel.id) : undefined;
  const notePast = useNotePast(room, { noteId: sel.kind === "note" ? sel.id : null, asked: confirmDelete && room ? room.get(confirmDelete.id)?.value : null, announce, setError, reload: load });
  keepsPast.current = notePast;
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
      if (!current.pinned) await place.keepSpot(current.id);
      if (!currentView()) return;
      const note = await source.update(current.id, { pinned: !current.pinned }, ws);
      if (sameStore()) upsert(note, true);
    } catch (e) { if (currentView()) setError(explain(e)); }
    finally { pinChanges.current.delete(key); }
  };

  /** The editor's "Change kind": saved like a pin, after the text that is still on its way. */
  const changeKind = async (next: NoteKind) => {
    if (!current || kindOf(current) === next) return;
    if (readOnlyRef.current) { denied(); return; }
    const ws = workspace.current, source = store.current, nav = navigation.current, id = current.id;
    const sameStore = () => ws === workspace.current && ws === mini.context?.workspace && source === store.current;
    const currentView = () => sameStore() && nav === navigation.current && selRef.current.kind === "note" && selRef.current.id === id;
    if (!currentView()) return;
    try {
      if (!await flush() || !currentView()) return;
      const note = await source.update(id, { kind: next }, ws);
      if (sameStore()) upsert(note, true);
    } catch (e) { if (currentView()) setError(explain(e)); }
  };

  /** The More menu's "Agents can only read": the mark is on the note, saved like a pin. A team's notes are out of an agent's reach already. */
  const setAgentAccess = room ? undefined : async (next: AgentAccess) => {
    if (!current || agentsOnlyRead(current) === (next === "read")) return;
    const ws = workspace.current, source = store.current, id = current.id;
    const sameStore = () => ws === workspace.current && ws === mini.context?.workspace && source === store.current;
    const currentView = () => sameStore() && selRef.current.kind === "note" && selRef.current.id === id;
    try {
      if (!await flush() || !sameStore()) return;
      const note = await source.update(id, { agentAccess: next }, ws);
      if (!sameStore()) return;
      upsert(note, true);
      announce(next === "read" ? "Agents can only read this note now." : "Agents can change this note again, as your rules allow.");
    } catch (e) { if (currentView()) setError(explain(e)); }
  };

  // ---- Pins as places (place.ts): spots are kept for the notes of a personal workspace, whose pinned notes are in Mini's sidebar.
  const keepsSpots = () => store.current === api;
  const remarkPlaces = useGravity(current, draft, keepsSpots(), { notes, workspace: workspace.current, read: (key) => mini.kv.get(key, workspace.current) });
  const place = usePlace(refs, { placeActs, keepsSpots, openNote, announce, remarkPlaces });
  const showAll = async () => {
    if (!await back()) return false;
    shelf.leave(); setViewScope("notes"); setTag(null); setKind(null); setQuick(null); setQuery("");
    return true;
  };
  // A team space's notes have no rows, so an open one has none either.
  const personal = !room && !team;
  const side = useSideRows(refs, {
    shown: personal && sel.kind === "note" ? { id: sel.id, title: current?.title ?? titleOf(draft), pinned: current?.pinned === true } : null, workspace: ctx?.workspace,
    composing: composingNote, flush, startNew,
    openNote: async (id, byId) => { if (teamRoom.current) await reach.current(id); return openNote(id, byId); }, showAll, back, denied, write: () => setMode((m) => (m === "preview" ? "write" : m)),
  });
  sideRows.current = { ...side, keepSpot: place.keepSpot };
  const isDeleteReviewCurrent = (review: DeleteReview) =>
    deleteReview.current === review && selRef.current.kind === "note" && selRef.current.id === review.id &&
    workspace.current === review.workspace && mini.context?.workspace === review.workspace &&
    roomRef.current === review.room && navigation.current === review.navigation;
  /** Note `id` has gone from the list, to Trash or out of the room: what the list, Trash and the message say then. */
  const wentAway = (id: string, ws: string | undefined, inRoom: boolean, gone: NoteView | undefined) => {
    listVersion.current++;
    setNotes((c) => (c ?? []).filter((n) => n.id !== id));
    setHits((c) => (c?.list.some((n) => n.id === id) ? { ...c, list: c.list.filter((n) => n.id !== id) } : c));
    if (!inRoom) {
      trashRequest.current++;
      // It is in Trash now, not gone: show it there and let the toast take the delete back.
      if (gone) setTrash((c) => [{ ...gone, trashedAt: Date.now() }, ...(c ?? []).filter((n) => n.id !== id)]);
      lastTrashed.current = [...lastTrashed.current.filter((x) => x.id !== id), { id, ws }];
    }
    if (selRef.current.kind === "note" && selRef.current.id === id) {
      pending.current = null;
      setSel({ kind: "none" }); selRef.current = { kind: "none" }; setDraft("");
    }
    // One surface (labs): the delete is this note's only; a sticky with the same words stays on its canvas and stops following.
    listAgainRef.current.forget(); pageDropRef.current.forget(); cardsRef.current.forget(); putAnswerRef.current.forget();
    mini.ui.toast(surface.stillOn(surface.unlinkTrashed(ws ?? "", id) ?? [], inRoom ? "Note deleted" : "Note moved to Trash"), inRoom && !keepsPast.current?.canUndo(id) ? undefined : UNDO);
  };
  const NOT_CONFIRMED = "Notes could not confirm the move to Trash. Check Notes and Trash before trying again.";
  const remove = async (review = confirmDelete) => {
    if (sel.kind !== "note" || deletingRef.current || !review || !isDeleteReviewCurrent(review)) return;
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
      const deleted = await originalStore.remove(id, ws);
      if (!inScope()) return;
      if (originalStore === api && deleted !== true) {
        if (navigation.current === nav && selRef.current.kind === "note" && selRef.current.id === id) {
          setError(NOT_CONFIRMED);
        }
        return;
      }
      wentAway(id, ws, inRoom, gone);
      if (originalRoom) keepsPast.current?.deleted(id, originalRoom);
    } catch (e) {
      if (!inScope() || navigation.current !== nav) return;
      setError(explain(e));
      if (selRef.current.kind === "note" && selRef.current.id === id && pending.current !== null) { setSave("error"); setSaveErr(explain(e)); }
    }
    finally { deletingRef.current = null; setDeleting(null); }
  };

  /** Delete the open note. One of the person's own goes to Trash at once, with Undo: it asks first only where that is not all it does. */
  const askDelete = () => {
    if (!current) return;
    const review: DeleteReview = { id: current.id, workspace: workspace.current, room: roomRef.current, navigation: navigation.current };
    if (roomRef.current || openLink?.elsewhere.length) { setConfirmDelete(review); return; }
    deleteReview.current = review;
    void remove(review);
  };
  // A shared note is deleted from its row by opening it first: what is asked is about the note in view.
  const deleteOnceOpen = useRef<string | null>(null);
  useEffect(() => { if (sel.kind === "note" && deleteOnceOpen.current === sel.id) askDelete(); deleteOnceOpen.current = null; }, [sel]);
  const trashingRows = useRef(new Set<string>());
  const removeRow = async (n: NoteView) => {
    if (readOnlyRef.current) { denied(); return; }
    if (sel.kind === "note" && sel.id === n.id) { askDelete(); return; }
    if (roomRef.current) { deleteOnceOpen.current = n.id; if (!await openNote(n.id)) deleteOnceOpen.current = null; return; }
    const ws = workspace.current;
    if (trashingRows.current.has(n.id) || ws !== mini.context?.workspace) return;
    trashingRows.current.add(n.id);
    const here = () => ws === workspace.current && ws === mini.context?.workspace && store.current === api && !roomRef.current;
    try {
      const deleted = await api.remove(n.id, ws);
      if (!here()) return;
      if (deleted !== true) { setError(NOT_CONFIRMED); return; }
      wentAway(n.id, ws, false, notesRef.current?.find((x) => x.id === n.id) ?? n);
    } catch (e) { if (here()) setError(explain(e)); }
    finally { trashingRows.current.delete(n.id); }
  };
  const pinRow = async (n: NoteView) => {
    if (sel.kind === "note" && sel.id === n.id) { await togglePin(); return; }
    if (readOnlyRef.current) { denied(); return; }
    const ws = workspace.current, source = store.current;
    const here = () => ws === workspace.current && ws === mini.context?.workspace && source === store.current;
    try { const note = await source.update(n.id, { pinned: !n.pinned }, ws); if (here()) upsert(note, true); }
    catch (e) { if (here()) setError(explain(e)); }
  };

  const { purging, openTrash, closeTrash, openTrashed, restoreNote, undoDelete, purge } = useTrashActions(refs, { roomRef, connectGen, connecting, trashRequest, lastTrashed, purgeReview, trash, trashError, loadTrash, flush, upsert, setViewScope, setTag, setSel, setDraft, setSave, setSaveErr, setError, setTrash, setTrashError, setConfirmPurge });
  acts.current = { startNew, startNamed, startHere, back, focusSearch, select, openTrashed, openTrash, undoDelete };

  const { cableStateRef } = useCables(refs, { team, personalCopy, viewScope, beginNew, onInput, announce });

  useInk(refs, { draft, cableStateRef, onInput, announce });

  const surface = useSurface(refs, { sel, notes, team, surfaceWs: ctx?.workspace ?? "", upsert, announce, openNote, flush, setDraft, setError });
  const { openLink } = surface;
  const { quoteCaret } = useSeamLandings(refs, { viewScope, onInput, announce, sources });
  const besideTeam = team && !personalCopy && scope ? scopeName(scope) : undefined;
  useBesidePort(refs, { ready: notes !== null, openId: sel.kind === "note" ? sel.id : null, openNote, onInput, home: { room: !!room || team, readOnly, ...(scope?.kind === "project" && scope.projectId ? { project: scope.projectId } : {}), ...(besideTeam ? { team: besideTeam } : {}) } });
  const forgetOthers = () => { listAgainRef.current.forget(); cardsRef.current.forget(); putAnswerRef.current.forget(); };
  const pageDrop = usePageDrop(refs, sel.kind, { onInput, announce, quoteCaret, undoLabel: UNDO, onAdd: () => { forgetOthers(); fileDrop.forget(); } });
  /** Others read the open note on their own computers: where a file is on this one stays out of it (files/). */
  const othersRead = () => (team && !personalCopy) || (!!roomRef.current && roomRef.current.scope.kind !== "personal");
  const fileDrop = useFileDrop(refs, sel.kind, { onInput, announce, quoteCaret, undoLabel: UNDO, shared: othersRead, onAdd: () => { forgetOthers(); pageDrop.forget(); } });
  pageDropRef.current = { undo: () => pageDrop.undo() || fileDrop.undo(), forget: () => { pageDrop.forget(); fileDrop.forget(); } };
  putAnswerRef.current = usePutAnswer(refs, { onInput, announce, quoteCaret, undoLabel: UNDO, shared: () => !!roomRef.current, onAdd: () => { listAgainRef.current.forget(); pageDropRef.current.forget(); cardsRef.current.forget(); } });
  const baton = useBaton(batonS, refs, { sel, draft, team, readOnly, runSave, flush, onInput, upsert, setDraft, announce });
  useDuplicate(refs, { flush, upsert, removeFromList: (id) => setNotes((c) => (c ?? []).filter((n) => n.id !== id)), loadTrash, unlinkTrashed: surface.unlinkTrashed, stillOn: surface.stillOn });
  /** The rows' one click handler: stable, so memoised rows are not re-rendered by it, and always the latest `select` / `openTrashed`. */
  const pickRow = useCallback((n: NoteView, trash: boolean) => void (trash ? acts.current.openTrashed(n) : acts.current.select(n)), []);

  // ---- preview: ticking a box rewrites exactly that line and saves; [[links]] open (or offer to create) a note
  const showJournal = useRef(() => {});
  const mdActs = useRef({ toggleTask: (_line: number, _checked: boolean) => {}, followLink: (_title: string, _older?: boolean, _moved?: boolean) => {}, pickTag: (_t: string) => {} });
  mdActs.current = {
    toggleTask: (line: number, checked: boolean) => {
      if (readOnlyRef.current) { denied(); return; }
      const next = toggleTaskLine(draftRef.current, line, checked);
      if (next === draftRef.current) return;
      onInput(next);
      void flush();
    },
    followLink: (title: string, older = false, moved = false) => {
      const target = targetOf(notesRef.current ?? [], title);
      if (target) void (target.line === undefined ? openLinked(target.note.id) : openAtLine(refs, openLinked, target.note, target.line));
      else if (!older && store.current === api && (notesRef.current?.length ?? 0) >= LISTED) {
        // The note may be older than the listed ones: look through the whole library before offering to make it.
        const ws = workspace.current, nav = navigation.current;
        void api.search(title).then((l) => findNoteByTitle(l, title), () => undefined).then((found) => {
          if (ws !== workspace.current || ws !== mini.context?.workspace || nav !== navigation.current || store.current !== api) return;
          if (found) void openLinked(found.id); else mdActs.current.followLink(title, true);
        });
      }
      else if (!moved) {
        // Not here: it may have been moved to another workspace. Mini opens it there then.
        const ws = workspace.current, nav = navigation.current;
        void followMoved({ title }).then((gone) => { if (!gone && ws === workspace.current && nav === navigation.current) mdActs.current.followLink(title, true, true); });
      }
      else if (!readOnlyRef.current) {
        const r = roomRef.current;
        const shared = r && r === teamRoom.current && !copyRef.current && r.scope.kind !== "personal"
          ? { room: r, scope: r.scope.key, actor: r.scope.self?.id, context: readingContextKey() } : undefined;
        setCreateLink({ title, workspace: workspace.current, navigation: navigation.current, shared });
      } else denied();
    },
    pickTag: (t: string) => { setViewScope("notes"); setTagsOn((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [t])); if (compact && selRef.current.kind !== "none") void back(); },
  };
  // ---- the way back from a link
  const trail = useLinkTrail(sel.kind === "note" ? sel.id : null);
  const trailNow = useRef(trail);
  trailNow.current = trail;
  const openLinked = useCallback(async (id: string) => {
    if (selRef.current.kind === "note" && selRef.current.id === id) return false;
    trailNow.current.by(id, titleOf(draftRef.current));
    const ok = await openNote(id);
    if (!ok) trailNow.current.by(null);
    return ok;
  }, [openNote]);
  const goBack = useCallback(async () => {
    const to = trailNow.current.last;
    // The button goes or changes under the keyboard: it is handed to the note.
    if (to && await openNote(to.id)) setTimeout(() => { if (!isTyping(document.activeElement)) (taRef.current ?? previewRef.current)?.focus({ preventScroll: true }); }, 0);
  }, [openNote]);
  const leftBy = trail.last && { id: trail.last.id, title: notes?.find((n) => n.id === trail.last?.id)?.title ?? trail.last.title };
  const hasNote = useCallback((title: string) => !!targetOf(notesRef.current ?? [], title), []);
  const followLink = useCallback((title: string) => mdActs.current.followLink(title), []);
  const cancelLinked = (review: LinkReview) => {
    if (activeLink.current === review) setCreateLink(null);
  };
  const createLinked = async (review: LinkReview) => {
    if (activeLink.current !== review) return;
    setCreateLink(null);
    const { title, workspace: ws, shared } = review;
    const sameSharedScope = () => {
      if (!shared) return true;
      const r = shared.room, s = r.scope, c = mini.context;
      return r === roomRef.current && r === teamRoom.current && !copyRef.current && !connecting.current &&
        r.status !== "closed" && s.kind !== "personal" && s.key === shared.scope && s.self?.id === shared.actor &&
        readingContextKey() === shared.context && s.account === c?.account && s.orgId === c?.org &&
        s.workspaceId === c?.workspace && s.projectId === c?.project;
    };
    const stillHere = () => ws === workspace.current && ws === mini.context?.workspace && sameSharedScope();
    const alreadyAvailable = () => {
      const r = shared?.room;
      if (!r || !shared?.actor || r.status !== "live" || !r.capabilities.canRead) return false;
      // Only refuse on a numbered note already received in this room. No read, auto-open or title uniqueness claim.
      const received = r.entries().filter(row => !row.pending && Number.isSafeInteger(row.seq) && row.seq > 0 && row.id === row.value.id);
      if (!findNoteByTitle(received.map(row => row.value), title)) return false;
      const message = "A note with that title is now available. Open the link again.";
      mini.ui.toast(message);
      announce(message);
      return true;
    };
    if (review.navigation !== navigation.current || !stillHere()) return;
    if (readOnlyRef.current || (shared && !shared.room.capabilities.canWrite)) { denied(); return; }
    if (alreadyAvailable()) return;
    const nav = ++navigation.current;
    if (!await flush() || nav !== navigation.current || !stillHere()) return;
    if (shared && (!shared.room.capabilities.canWrite || alreadyAvailable())) return;
    try {
      const text = `${title}\n\n`;
      const r = await store.current.create(text, false, ws);
      if (!stillHere()) return;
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
      if (nav === navigation.current && stillHere()) setError(explain(e));
    }
  };
  const pickTag = useCallback((t: string) => mdActs.current.pickTag(t), []);
  const { openWebLink, openLinkInWrite } = useKin(refs, keepsSpots);
  const { openCited, clickInWrite: clickSource } = useSourceLinks(refs, keepsSpots, openLinkInWrite);
  /** Cmd- or Ctrl-click where the note is written: a [[link]] opens its note, as it does in Preview. */
  const clickInWrite = useCallback((e: MouseEvent) => {
    const ta = e.currentTarget as HTMLTextAreaElement | null;
    const title = ta && (e.metaKey || e.ctrlKey) && ta.selectionStart === ta.selectionEnd ? noteLinkAt(ta.value, ta.selectionStart) : undefined;
    if (!title) { clickSource(e); return; }
    e.preventDefault();
    followLink(title);
  }, [clickSource, followLink]);
  /** "Make a copy": a new note with the same words and kind, its title chosen so typing gives it another. */
  const copyNote = async (row?: NoteView) => {
    if (composingNote()) { announce("Finish typing before copying the note."); return; }
    const from = row && !(sel.kind === "note" && sel.id === row.id) ? row : undefined;
    const text = copyText(from ? from.text : draftRef.current), of = from ?? current, as = of ? kindOf(of) : "note";
    const look = lookOf(of), looks = look.icon || look.cover ? look : undefined;
    if (as === "note") { if (!await startFrom(text)) return; if (looks) copyLook.current = { nav: navigation.current, look: looks }; } else await startKind(as, text, looks);
    setTimeout(() => {
      const ta = taRef.current;
      if (!ta || draftRef.current !== text) return;
      // The box may not have been drawn with the new words yet.
      if (ta.value !== text) ta.value = text;
      ta.focus(); ta.setSelectionRange(...titleSpan(text)); ta.scrollTop = 0;
      announce("Made a copy. Type to rename it.");
    }, 0);
  };

  const canMoveAway = useCanMoveWork(mini, `${mini.context?.workspace}|${mini.context?.project ?? ""}`);
  /** "Move or copy to another workspace…": Mini's window takes it from here, and Notes hears of it as of any note that comes or goes. */
  const moveAway = async (row?: NoteView) => {
    if (composingNote()) { announce("Finish typing first."); return; }
    const n = row ?? current;
    if (!n) return;
    // What is still being written goes with it.
    if (selRef.current.kind === "note" && selRef.current.id === n.id) await flush();
    const own = store.current === api;
    movedAway.current = n.id;
    if (!await mini.places?.move({ key: own ? mineKey(n.id) : n.id, title: n.title })) void mini.ui.toastError("Mini could not open that now. Try again.");
  };

  const copy = async () => {
    if (composingNote()) {
      announce("Finish typing before copying the note.");
      return false;
    }
    const ta = taRef.current, nav = navigation.current, ws = workspace.current;
    const account = mini.context?.account, source = store.current;
    const stillCopying = () => nav === navigation.current && taRef.current === ta && draftRef.current === draft &&
      (!ta || (ta.isConnected && ta.value === draft)) &&
      ws === workspace.current && ws === mini.context?.workspace && account === mini.context?.account && source === store.current;
    try {
      if (navigator.clipboard?.writeText) {
        try { await navigator.clipboard.writeText(draft); return true; }
        catch { if (!stillCopying()) return false; }
      }
      await legacyCopy(ta);
      return true;
    } catch { mini.ui.toastError("Could not copy"); return false; }
  };
  /** Add to a task… (addWork.ts): saved first, then Board opens with its title and the way back; the task is picked there. */
  const addToTask = async () => {
    if (composingNote()) { announce(ADD_WORK_WORDS.typing); return; }
    const open = selRef.current, r = roomRef.current, ws = workspace.current, account = mini.context?.account;
    if (open.kind !== "note") return;
    const here = () => selRef.current.kind === "note" && selRef.current.id === open.id && roomRef.current === r &&
      ws === workspace.current && ws === mini.context?.workspace && account === mini.context?.account;
    const saved = await flush();
    if (!here()) return;
    const work = addWork(open.id, draftRef.current, Date.now());
    const no = !saved ? ADD_WORK_WORDS.unsaved : team && r?.get(open.id)?.pending ? ADD_WORK_WORDS.onItsWay : !work ? ADD_WORK_WORDS.badId
      : await openBoard(work, { request: (m, path) => mini.request(m, path), openView: (o) => mini.ui.openView(o) }, here);
    if (no && here()) mini.ui.toastError(no);
  };
  // Words that could not be saved are in this page alone: Mini keeps it, and asks before it closes the window or quits. From the save
  // that failed until one lands, also while the person goes on typing, or until the note is let go.
  const unkept = useRef<string | null>(null), writing = sel.kind === "note" ? sel.id : sel.kind;
  if (save === "error" || conflict) unkept.current = writing;
  else if (save === "saved" || save === "stored" || unkept.current !== writing) unkept.current = null;
  useUnsaved(unkept.current !== null);
  /** Pre-mended: the failed save's card while it still describes the save state shown. */
  const failCard = premended && save === "error" && saveFail && saveFail.err === saveErr ? saveFail.card : null;

  // ---- history: earlier versions of the open note (kept by the worker on save), stepped through with the RewindScrubber
  const selId = sel.kind === "note" ? sel.id : null;
  // Replay's drawing belongs to one note: opening another one takes it away.
  useEffect(() => { if (selId && rewindLook && selId !== rewindLook.noteId) setRewindLook(undefined); }, [selId, rewindLook]);

  // ---- collaboration: follow the scope, the room and the people in it
  const [jump, setJump] = useState<NoteJump | null>(null);
  const onJumped = useCallback(() => setJump(null), []);
  const collabRefs: CollabRefs = { roomRef, teamRoom, scopeRef, copyRef, connectGen, lastBy };
  useRoomSync(refs, collabRefs, { room, selId, focused, readOnly, connect, load, flush, resetView, announce, unsynced, conflict: () => conflictRef.current, showConflict, sync, order, setScope, setNoteHidden, setNotes, setSel, setDraft, setSave, setSaveErr });

  const { openCopy, backToTeam, toggleSort: toggleRoomSort, askFork, setAskFork } = useCopyActions(collabRefs, { flush, load, connect, resetView, use, sortBy, announce, setPersonalCopy, setError, workspace });
  const ownNotes = useOwnNotes(refs, collabRefs, { own, setOwn, connecting, flush, load, connect, resetView, use, backToTeam, announce });
  reach.current = ownNotes.reach; mine.current = ownNotes.mine;
  // "Shared notes" on an event of the team's schedule: the one note the team has for that meeting (meeting/useTeamMeeting.ts).
  const teamMeeting = useTeamMeeting({
    team: () => (connecting.current || (notes === null && listError === null) ? null : teamRoom.current), personal: scope?.kind === "personal" && !connecting.current,
    status: `${rs.status} ${scope?.key ?? ""} ${own} ${notes !== null || listError !== null}`, flush, announce, setError,
    open: async (id, made) => { shelf.leave(); lists.forget(); setViewScope("notes"); await openAtTodo(id, null, false, undefined, false, made); },
  });
  hearMeeting.current = teamMeeting.hear;
  // The team note open here, for Mini's own discussion, faces and hand-over; and the one a teammate sent (ui/useSharedNote.ts).
  useSharedNote(collabRefs, {
    id: selId, room, own, mine: !room && current && store.current === api ? current.text : null, blocked: team && briefOpen, ready: notes !== null || listError !== null, connecting, backToTeam, openNote, reach: ownNotes.reach,
    before: () => { shelf.leave(); setBriefShare(null); setBriefOwner(null); }, setError, setJump,
  });
  // Followed until it is on screen, or the person has gone to another note.
  useEffect(() => { if (jump && jump.note !== selId) setJump(null); }, [jump, selId]);
  /** Sort the list by title or by most recent: in a room, my own view of it; on this device, the app's "Sort notes by" setting. */
  const toggleSort = async () => {
    if (roomRef.current) return toggleRoomSort();
    const next = sortBy() === "title" ? "recent" : "title";
    try {
      await mini.updateSettings({ sort: next });
      setNotes((c) => (c ? order(c) : c));
      announce(next === "title" ? "Sorted by title." : "Sorted by most recent.");
    } catch (e) { setError(explain(e)); }
  };
  const { peerByNote, editingByNote } = usePeersByNote(rs.peers, team, personalCopy);
  const peerEditing = selId ? editingByNote.get(selId) : undefined;
  const history = useNoteHistory(refs, {
    shared: notePast.past && notePast.versions && room ? { past: notePast.past, versions: notePast.versions, place: scopeName(room.scope), fixed: readOnly || !!conflict, write: onInput } : undefined,
    sel, selId, current, draft, save, heldNamed: baton.heldNamed, flush, upsert, batonSaved, setDraft, setSave, setSaveErr, setError });
  const { revisions } = history;
  undoRestore.current = history.undoRestore;

  const keyActs = useRef({ startNew, flush, setMode });
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") { e.preventDefault(); void keyActs.current.startNew(); }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void keyActs.current.flush(); }
      if (trailNow.current.last && isBack(e)) { e.preventDefault(); void goBack(); }
      // "/" jumps to search, unless the person is typing somewhere.
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.defaultPrevented && !isTyping(e.target)) { e.preventDefault(); acts.current.focusSearch(); }
      // The platform's own find keys look through the notes, unless the open note has a find bar of its own (labs, find/useFind.ts).
      const k = selRef.current.kind;
      if (findKey(e, "f") && !e.defaultPrevented && !((k === "note" || k === "new") && labSwitchOn("labsFindInNote")) && acts.current.focusSearch()) e.preventDefault();
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "e" && (k === "note" || k === "new")) { e.preventDefault(); keyActs.current.setMode((m) => (m === "write" ? "preview" : "write")); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const inTrash = !room && viewScope === "trash";
  // Looking through Trash has words of its own, over once the person leaves it.
  const [trashQuery, setTrashQuery] = useState("");
  useEffect(() => { if (!inTrash) setTrashQuery(""); }, [inTrash]);
  const lists = useLists(refs, { notes, every: moreNotes.every, roomRef, inTrash, query, tagsOn, kind, quick, alone: !!shelf.key, beginNew, announce, setError,
    setLook: (l) => { shelf.leave(); setViewScope("notes"); setQuery(l.query); setTagsOn(l.tags); setKind(l.kind); setQuick(l.quick); } });
  // The button and its shortcut: in a list for a tag, the new note has that tag.
  keyActs.current = { startNew: lists.startNew ?? startNew, flush, setMode };
  const tags = useMemo(() => {
    const all = tagCounts(notes ?? []);
    return [...tagsOn.filter((on) => !all.some((t) => t.tag === on)).map((on) => ({ tag: on, count: 0 })), ...all];
  }, [notes, tagsOn]);
  const shown: (NoteView & { snippet?: string })[] | null = useMemo(() => {
    const base: (NoteView & { snippet?: string })[] | null = inTrash ? trash : query.trim() ? (hits?.query === query && hits.kind === kind ? hits.list : null) : notes && (lists.notes ?? notes);
    // Trash is not filtered. In the notes, the #tag and the kind apply together, to the search's answer as to the list.
    if (inTrash) { const ws = searchTerms(trashQuery); return base && ws.length ? base.filter((n) => { const text = folded(n.text); return ws.every((w) => text.includes(w)); }) : base; }
    if (!base || (!tag && !kind && !quick)) return base;
    return base.filter((n) => tagsOn.every((t) => hasTag(n, t)) && (!kind || kindOf(n) === kind) && matchesQuick(n, quick));
  }, [inTrash, trash, trashQuery, query, hits, notes, lists.notes, tagsOn, kind, quick]);
  // How the search went, said once the results have held still: someone still typing hears one answer, not one per letter.
  const enterAsks = useRef(false);
  const found = hits && hits.query === query && !hits.error && shown ? shown.length : null;
  useEffect(() => {
    if (found === null || !query.trim()) return;
    const t = setTimeout(() => announce(found === 0 ? `No matching notes${enterAsks.current ? ". Press Enter to ask your notes" : ""}` : found === 1 ? "1 matching note" : `${found} matching notes`), 700);
    return () => clearTimeout(t);
  }, [found, query, announce]);
  const quickCount = useMemo(() => quickCounts(notes ?? []), [notes]);
  const kinds = useMemo(() => kindFilters(notes ?? [], kind), [notes, kind]);
  // The bar knows the pane: what one of Notes' actions would do, drawn here while the command bar is open over Notes.
  // Taking a note out of Trash and putting back a version draw from the Trash list and the open note's History, as held.
  const dryRun = useBarDryRun(notes, undefined, { trash, revisions: sel.kind === "note" && revisions ? { id: sel.id, list: revisions } : null });
  // The bar knows the pane: the bar's form takes the open note for "Update a note" and its History actions.
  useBarFill(current);
  const project = useProjectHere();
  const listed = useMemo(() => {
    const list = shown ?? [];
    if (inTrash) return [{ label: "", items: list }];
    if (query.trim()) return [{ label: list.length >= SEARCHED ? `The best ${SEARCHED} matches` : list.length === 1 ? "1 match" : `${list.length} matches`, items: list }];
    // In a project (labs): its notes first, under its name, and not again below.
    const { inside, rest: others } = inProjectFirst(list, project, (n) => n.id);
    const pinned = others.filter((n) => n.pinned);
    const rest = others.filter((n) => !n.pinned);
    const first = inside.length > 0 && project ? [{ label: inProjectLabel(project), items: inside, color: project.color }] : [];
    return [...first, { label: pinned.length && (rest.length || inside.length) ? "Pinned" : "", items: pinned }, { label: pinned.length || inside.length ? (inside.length && !pinned.length ? "Other notes" : "Notes") : "", items: rest }].filter((s) => s.items.length);
  }, [shown, query, inTrash, project]);

  // Bring a note back later (labs): those whose day has come stand over the list, and not again in it (bringback/).
  const bringBack = useBringBack(refs, { sel, notes, room, personal: !room && (!scope || scope.kind === "personal" || own), team: !!room && room === teamRoom.current && !room.origin, inTrash, compact, query, tag, kind, quick, announce,
    showAll: () => { setQuery(""); setTag(null); setKind(null); setQuick(null); } });
  const sections = bringBack.sections(listed);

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
    // Drawing a long note again takes longer than a letter: beside it, the preview waits for the typing to rest.
    const t = setTimeout(() => setDeferredDraft(draft), draft.length > LONG_DRAFT ? 400 : 120);
    return () => clearTimeout(t);
  }, [draft, sel.kind, selId, mode]);
  const previewDraft = mode === "preview" ? draft : deferredDraft;
  const previewVisit = navigation.current, previewContext = readingContextKey();
  const previewScope = room?.scope.key, previewActor = room?.scope.self?.id;
  const listAgain = useListAgain({
    untouched: (noteId, text) => selRef.current.kind === "note" && selRef.current.id === noteId && draftRef.current === text &&
      workspace.current === mini.context?.workspace && !readOnlyRef.current && !composingNote() && !conflictRef.current && !deletingRef.current,
    write: (text) => { pageDropRef.current.forget(); putAnswerRef.current.forget(); onInput(text); void flush(); },
  });
  listAgainRef.current = listAgain;
  const toggleTask = useCallback((line: number, checked: boolean) => {
    const context = mini.context, scope = room?.scope;
    if (selRef.current !== sel || navigation.current !== previewVisit || workspace.current !== context?.workspace ||
        readingContextKey() !== previewContext || roomRef.current !== room ||
        (room && (room.status === "closed" || !room.capabilities.canWrite || scope?.key !== previewScope || scope?.self?.id !== previewActor))) return;
    if (scope && scope.kind !== "personal" && (scope.account !== context?.account || scope.orgId !== context?.org ||
        scope.workspaceId !== context?.workspace || scope.projectId !== context?.project)) return;
    // A Split checkbox is a line number in the text that drew it, not in whatever text won a moment later.
    const row = room && sel.kind === "note" ? room.get(sel.id) : undefined;
    if (previewDraft !== draftRef.current || (pending.current !== null && previewDraft !== pending.current) ||
        (room && sel.kind === "note" && (!row || (pending.current === null && !saving.current && row.value.text !== previewDraft)))) {
      announce("The checklist changed. Use the updated preview.");
      return;
    }
    mdActs.current.toggleTask(line, checked);
  }, [announce, previewActor, previewContext, previewDraft, previewScope, previewVisit, room, sel]);
  // Live windows (labs): Creative sessions linked on a line of their own, followed while the preview shows them.
  const liveWindowOn = useLiveWindowLab();
  const liveWindows = useLiveWindows(deferredDraft, liveWindowOn && mode !== "write");

  // Stain (labs): the values the Agent wrote into Notes from web pages, as the shell said (stainMarks.ts). Marks only show.
  const [stainMarks, setStainMarks] = useState(stainLab.marks);
  useEffect(() => stainLab.subscribe(setStainMarks), []);
  const stainHere = useMemo(() => (mode === "write" && stainMarks.length ? stainLine(stainsIn(deferredDraft, stainMarks)) : undefined), [mode, stainMarks, deferredDraft]);
  const actionItems = useMemo(() => extractActionItems(deferredDraft), [deferredDraft]);
  const wordsCount = useMemo(() => wordCount(deferredDraft), [deferredDraft]);
  const handoffVisit = navigation.current;
  const handOff = () => {
    if (composingNote()) {
      announce("Finish typing before giving these to-dos to the Agent.");
      return;
    }
    if (handoffVisit !== navigation.current) {
      announce("The checklist changed. Use the updated note.");
      return;
    }
    const latestItems = extractActionItems(draft);
    if (!latestItems.length) {
      announce("There are no open to-dos to give to the Agent.");
      return;
    }
    mini.ui.openView({ app: "dev.mini.agent", view: "panel", slot: "sidebar-panel", params: { prompt: buildAgentActionPrompt(titleOf(draft), latestItems, ctx), send: false, source: "notes" } });
    mini.ui.toast("Your to-dos are in the Agent’s box. Read them over, then send.");
  };
  // Read the already observed saved revision, never an optimistic row, private draft or fresh room.
  const taskTitleSource = (): TaskTitleSource | undefined => {
    const r = roomRef.current, c = mini.context, selected = selRef.current;
    if (!r || r !== teamRoom.current || r.origin || r.status !== "live" || !r.capabilities.canWrite ||
        copyRef.current || connecting.current || readOnlyRef.current || !c?.account || !c.org || !c.project ||
        workspace.current !== c.workspace || selected.kind !== "note" || composingNote() ||
        conflictRef.current || deletingRef.current || unsynced(selected.id)) return;
    let s: CollabScope | undefined;
    try { s = collabApi()?.scope(); } catch { return; }
    if (s?.kind !== "project" || !s.self?.id || !s.capabilities.canWrite ||
        r.scope.key !== s.key || r.scope.self?.id !== s.self.id || s.account !== c.account ||
        s.orgId !== c.org || s.workspaceId !== c.workspace || s.projectId !== c.project) return;
    const row = r.get(selected.id);
    if (!row || row.pending || !Number.isSafeInteger(row.seq) || row.seq <= 0 || row.value.text !== draftRef.current) return;
    return { room: r, id: selected.id, seq: row.seq, text: row.value.text, actor: s.self.id, scope: s.key,
      generation: connectGen.current, navigation: navigation.current };
  };
  const briefMod = useBriefPanel(team && briefOpen);

  const editing = sel.kind !== "none";
  // Hosted, the shell's title band already names the open note, so the editor bar keeps only its actions.
  const shell = inShell();
  // ---- the sources rail: Notes' own groupings, then each app's sources (shelf/). A note opened leaves another app's source.
  useEffect(() => { if (sel.kind !== "none") shelf.leave(); }, [sel.kind, selId]);
  const groups = useMemo(() => railGroups(notes, kind, shelf.rail ?? [], shelf.key, moreNotes.total), [notes, kind, shelf.rail, shelf.key, moreNotes.total]);
  const keptEntry = findKept(groups, shelf.key);
  // The rail is for a library with kinds of its own (clips, bookmarks) or lists the person keeps. A plain notebook keeps its two
  // columns: what other apps keep is one press away, on the button above the list.
  const railOn = railFits && (groups.some((g) => g.id === "written" || g.id === "captured") || !!lists.rows);
  const railCurrent = keptEntry ? keptEntry.id : lists.on ? "" : kind ? `kind:${kind}` : "all";
  const offersApps = groups.some((g) => g.id.startsWith("app:"));
  const railChoice = useRef(0);
  const pickEntry = async (e: RailEntry) => {
    const choice = ++railChoice.current;
    const current = () => choice === railChoice.current;
    if (e.kind === "notes") { shelf.leave(); lists.leave(); bringBack.leave(); setViewScope("notes"); setKind(e.filter); return; }
    if (selRef.current.kind !== "none" && (!await backIf(current) || !current())) return;
    setViewScope("notes");
    shelf.open(e.key);
  };
  // Another app's row opens in that app's own view: the app Notes asked, never one named in its answer.
  const openKept = (item: KeptItem) => {
    if (!keptEntry) return;
    shelf.opened(keptEntry.provider.appId);
    mini.ui.openView({ app: keptEntry.provider.appId, view: item.open.view, ...(item.open.params ? { params: item.open.params } : {}) });
  };
  const shelfOpen = !!keptEntry && !!shelf.selected;
  // Whether no note has the words: not while a filter, a kept list or another view may be what hides them, or something went wrong.
  const inAll = !!query.trim() && !!notes?.length && !inTrash && !keptEntry && !tag && !kind && !quick && !bringBack.open && !lists.nothing && !error && !listError && !(hits?.query === query && hits.error);
  const has = !inAll || shown?.length ? "some" : shown ? "nothing" : "looking";
  const ask = useAsk(refs, { sel, notes, query, setQuery, found: has, blocked: inTrash || !!keptEntry, compact, readOnly, roomRef, openNote, leaveNote: back, startFrom, setError, announce, focusSearch });
  askFill.current = ask.fill;
  enterAsks.current = has === "nothing" && !!ask.search;
  const todos = useTodos(refs, { onOpen: ask.hide, sel, notes, blocked: inTrash || !!keptEntry || ask.shown, compact, readOnly, roomRef, upsert, setDraft, openNote, leaveNote: back });
  /** The note went to Trash (or out of the room) from a page or a line of ours: off the list. */
  const dropped = (id: string) => { listVersion.current++; setNotes((c) => (c ?? []).filter((n) => n.id !== id)); void loadTrash(); };
  const connections = useConnections(refs, { sel, notes, blocked: inTrash || !!keptEntry, others: todos.shown || ask.shown, closeOthers: () => { todos.close(); ask.hide(); }, compact, readOnly, roomRef, composing: composingNote, upsert, onInput, flush, openNote, leaveNote: back, dropped, followLink });
  // Parts of other notes shown in this one (liveparts/).
  const liveParts = useLiveParts(refs, { sel, draft: deferredDraft, notes, readOnly, fixed: !!conflict || locked || !!history.previewing, roomRef, composing: composingNote, upsert, onInput, flush, leaveNote: back, dropped, openLinked, make: followLink,
    change: (...change) => { cards.forget(); return listAgain.change(...change); }, announce, fail: (words) => { void mini.ui.toastError(words); } });
  const tidy = useTags(refs, { sel, notes, blocked: inTrash || !!keptEntry, compact, shared: !!room || (!!scope && scope.kind !== "personal"),
    other: { shown: todos.shown || ask.shown || connections.shown, close: () => { todos.close(); ask.hide(); connections.hide(); } }, upsert, over: ownNote.stand, setDraft, openNote, leaveNote: back, showInList: lists.enabled ? lists.show : setTag, renamed: lists.enabled ? lists.retag : undefined });
  // A note for today and the Journal of those days (labs): its page takes the editor's place as the others' do (today/).
  const today = useToday(refs, { sel, notes, draft, personal: !room && (!scope || scope.kind === "personal"), compact, blocked: inTrash || !!keptEntry, others: todos.shown || ask.shown || connections.shown || tidy.shown,
    closeOthers: () => { todos.close(); ask.hide(); connections.hide(); tidy.close(); }, leaveNote: back, links: { onWikiLink: followLink, onLink: openWebLink, hasNote }, tick: todos.tick, openTag: pickTag, composing: composingNote, announce, upsert, onInput, flush, openNote, setError });
  showJournal.current = today.show;
  const pageShown = todos.shown || ask.shown || connections.shown || tidy.shown || today.shown;
  // The notes as cards (labs): they take the pane, and a note opened from one takes their place until Back.
  // What came back today stands over them, and not again among them (bringback/).
  const forCards = useMemo(() => (shown === null || notes === null ? null : bringBack.open || !bringBack.above.length ? shown : shown.filter((n) => !bringBack.above.some((b) => b.id === n.id))), [shown, notes === null, bringBack.above, bringBack.open]);
  const cards = useCards(refs, { sel, notes, shown: forCards, trash, query, kind, tag, quick, blocked: inTrash || !!keptEntry, aside: pageShown, own: personal, readOnly, compact,
    closeAside: () => { todos.close(); ask.hide(); connections.hide(); tidy.close(); today.close(); }, loading: notes === null && listError === null, searching: !!query.trim() && shown === null && !(hits?.query === query && hits.error),
    sort: sortBy(), toggleSort, first: sections[0] && "color" in sections[0] ? sections[0] : undefined, rootRef, scroller: rowsRef, back, composing: composingNote, tick: todos.tick, rewrite: todos.rewrite, upsert, only: (t) => { if (lists.enabled) lists.show(t); else setTag(t); }, undoing: () => { listAgain.forget(); pageDropRef.current.forget(); putAnswerRef.current.forget(); }, announce });
  cardsRef.current = cards;
  // Go through a checklist (labs): the note stays open, and its list takes the editor's place one step at a time (gothrough/).
  const goThrough = useGoThrough(refs, { sel, draft, text: deferredDraft, notes, room, personal: !room && (!scope || scope.kind === "personal" || own), readOnly, readers: room && team && !personalCopy && scope ? `Everyone in ${scopeName(scope)} can read it.` : null,
    blocked: !!conflict || locked || pageShown || !!history.previewing || (team && briefOpen), compact, composing: composingNote, onInput, flush, openAnywhere: (id) => openAtTodo(id, null), upsert, announce, links: { onWikiLink: followLink, onLink: openWebLink, hasNote } });
  const alone = compact || cards.on;
  const showList = !alone || (!editing && !shelfOpen && !pageShown);
  const showEditor = !alone || editing || shelfOpen;
  const noteChanges = showEditor && !keptEntry && !briefOpen ? readChanges() : undefined;
  const shownChanges = noteChanges && noteChanges.before === drawnOpeningRead.current ? noteChanges : undefined;
  useLayoutEffect(() => {
    const opened = openingRead.current;
    if (!noteChanges || noteChanges.before !== opened) {
      openingRead.current = undefined;
      drawnOpeningRead.current = undefined;
    } else if (drawnOpeningRead.current !== opened) {
      // Only the confirmed version actually drawn at opening can be the before text.
      if (opened.text === draft && opened.seq === noteChanges.after.seq) drawnOpeningRead.current = opened;
      else openingRead.current = undefined;
    }
  });
  const sharedRoom = team && !personalCopy && room === teamRoom.current ? room : null;
  const since = useSinceRead({ room: sharedRoom, entries: rs.entries, peers: rs.peers, status: rs.status, selId, draft,
    onScreen: showEditor && !keptEntry && !briefOpen && !todos.shown, told: !!shownChanges && shownChanges.before.text !== shownChanges.after.text, announce });
  sinceTyped.current = since.typed;
  const reads = useReads({ notes: team && !personalCopy && room === teamRoom.current ? room : null, noteId: selId, text: previewDraft, announce, jump, onJumped });
  const closeSince = (hadFocus: boolean) => {
    if (hadFocus) (taRef.current ?? previewRef.current)?.focus({ preventScroll: true });
    since.close();
  };
  // One "Today" at most: the first is for a personal workspace's notes, this one for a team's.
  const teamToday = useTeamToday(refs, { sel, notes, room: sharedRoom, draft, flush, openNote, toWrite: () => setMode((m) => (m === "preview" ? "write" : m)), announce, setError });
  // Notes as files: importing writes to this device's own notes, so it is not offered in a shared space or a view-only one.
  const lastRow = useRef({ id: "", at: 0, trash: false });
  const noneShown = useRef(false);
  const files = useNoteFiles({ current, draft, open: sel.kind === "note" || sel.kind === "new", canImport: !room && !readOnly, shared: room ? notes ?? [] : undefined, load, workspace, announce, written: liveParts.written });
  // Pinning, deleting, restoring or adding a note: its row leaves, arrives or moves where the eye can follow (kit listMotion.ts).
  const rowKeys = useMemo(() => [...bringBack.above.map((n) => n.id), ...(bringBack.open ? [] : sections.flatMap((s) => [...(s.label ? [`sec:${s.label}`] : []), ...s.items.map((n) => n.id)]))], [sections, bringBack.above, bringBack.open]);
  useListMotion(rowsRef, keptEntry || cards.shown ? NO_ROWS : rowKeys, { view: [keptEntry?.id, inTrash ? "trash" : bringBack.open ? "back" : "", query, kind, tagsOn.join(), quick, workspace.current, room?.scope.key].join("\u0003") });
  // Pick several notes (labs): rows are picked in the list, and one job at a time runs over them (picknotes/).
  const pickRows = useMemo(() => (shown ? [...bringBack.above, ...(bringBack.open ? [] : sections.flatMap((s) => s.items))] : null), [shown, sections, bringBack.above, bringBack.open]);
  const pick = usePickNotes(refs, {
    rows: cards.on && !bringBack.open ? cards.rows && [...bringBack.above, ...cards.rows] : pickRows, whole: cards.on && !bringBack.open && cards.whole, blocked: inTrash || !!keptEntry, view: JSON.stringify([query.trim(), kind, tagsOn, quick, room?.scope.key, ...(bringBack.open ? ["back"] : [])]), query, through: lists.through, sel, tags, own: !room && !team, compact, composing: composingNote,
    flush, back, openNote, setNotes, order, setDraft, load, loadTrash, announce, keepSpot: place.keepSpot, trashed: (id) => { surface.unlinkTrashed(workspace.current ?? "", id); },
  });
  const whereKept = team && !personalCopy && scope ? `Notes here are shared with everyone in ${scopeName(scope)}.` : "Your notes stay on this device, and your agent can read them.";
  // Between two letters the list is being read again: until then it is as empty as it was.
  if (shown) noneShown.current = !shown.length;
  /** From the note's row into its text: where the caret was left, or the end of a note not written in since it was opened. */
  const toNote = () => {
    const ta = taRef.current, to = ta ?? previewRef.current;
    if (!to || !showList || !showEditor) return false;
    to.focus({ preventScroll: !ta });
    if (ta && ta.selectionStart === 0 && ta.selectionEnd === 0) { ta.setSelectionRange(ta.value.length, ta.value.length); keepInView(ta, ta.value.length); }
    return true;
  };
  const looks = useLook(refs, { noteOf: (id) => [...(notes ?? []), ...(shown ?? []), ...(cards.rows ?? [])].find((n) => n.id === id), readOnly, flush, upsert, setError, announce });
  // What a note's own row offers: a right-click, the menu key, Delete (ui/useRowMenu.tsx).
  const rowMenu = useRowMenu({
    inTrash, readOnly, picking: !!pick.list?.listen["data-picking"] || pick.list?.listen["data-picking"] === "",
    noteOf: (id) => (inTrash ? trash : [...(notes ?? []), ...(shown ?? []), ...(cards.rows ?? [])])?.find((n) => n.id === id),
    open: (n) => void acts.current.select(n), pin: (n) => void pinRow(n), copy: (n) => void copyNote(n), look: looks.start, moveAway: canMoveAway ? (n) => void moveAway(n) : undefined, remove: (n) => void removeRow(n), restore: (n) => void restoreNote(n.id),
    copyLink: (link) => void copyWords(link).then((ok) => { if (ok) void mini.ui.toast("Copied. Paste it in another note to link to this one."); else void mini.ui.toastError("Could not copy"); }),
    purge: (n) => setConfirmPurge({ kind: "one", id: n.id, title: n.title, trashedAt: n.trashedAt }),
  });
  const list: NoteListProps = {
    firstNote: <FirstNote where={whereKept} startNew={startNew} startFrom={startFrom} startKind={startKind} onImport={files.pick} />,
    moreNotes, through: lists.through,
    inTrash, notes, trash, shown, sections, sel, query, setQuery, hits, setHits, retryableSearch, setSearchAttempt, tags, tag, tagsOn, setTag, pickTag, kinds, kind, setKind, quick, setQuick, quickCount,
    error, setError, listError, setListError, trashError, load, loadTrash, showDeleted: notePast.showDeleted, room, scope, team, personalCopy, readOnly, compact, workspace,
    sortBy, toggleSort, startNew: lists.startNew ?? startNew, startNamed: (title) => startFrom(`${title}\n`), importNotes: files.pick, closeTrash, openTrash, olderTrash, trashFull: trash !== null && trash.length >= trashMost, purging, setConfirmPurge, peerByNote, changedSince: since.changed, askedToRead: reads?.marks, pickRow, toNote, trashQuery, setTrashQuery, railOn: railOn || offersApps, lastRow, todayRow: today.row ?? teamToday.row, ask: ask.search, pick: pick.list, backChip: bringBack.chip, backDays: bringBack.marks, cards: cards.head,
    listName: lists.head(shown?.length, !railOn), looks: lists.looks(shown, noneShown.current), nothing: lists.nothing, newLabel: lists.newLabel,
  };

  // The control with the keyboard went away with the view it was in: on to what took its place. While the same note stays
  // open, its own panels (History, View changes since opening) say where the keyboard goes, and so does the strip of days.
  useKeepFocus(rootRef, `${sel.kind}:${selId}:${viewScope}`, (region, moved, lost) => {
    // An answered notice over the text, or Retry beside "Not saved", hands on to the text it was about.
    if (region === "editor/day" || (!moved && !region.startsWith("note-list") && region !== "editor/status-bar" && !lost.closest(".conflict, .notes-save-fail"))) return;
    const near = (sel: string) => rootRef.current?.querySelector<HTMLElement>(sel);
    const text = region.startsWith("editor") ? taRef.current ?? previewRef.current : null;
    (text ?? (showList ? near('.list .item[tabindex="0"]:not([data-exit])') ?? near(".list-head button:not(:disabled)") : near('.editor .bar [aria-label="Back to notes"]')))?.focus();
  });

  return (
    <div ref={rootRef} class={`notes mini-root${compact ? " compact" : ""}${shell ? " in-shell" : ""}`} data-collab-readonly={readOnly ? "" : undefined}>
      {/* Every announcement in Notes is said through these two. */}
      <div class="sr-only" role="status" aria-live="polite">{said.polite}</div>
      <div class="sr-only" role="alert" aria-live="assertive">{said.assertive}</div>
      {ownNotes.bar}
      {scope && !own && (
        <CollabHeader scope={scope} rs={rs} room={room} width={width} shell={shell} team={team} personalCopy={personalCopy} readOnly={readOnly} teamRoom={teamRoom}
          openCopy={openCopy} backToTeam={backToTeam} askFork={askFork} setAskFork={setAskFork} notes={notes} pillOpen={pillOpen} setPillOpen={setPillOpen}
          briefOpen={briefOpen} onBrief={() => { setBriefShare(null); setBriefOwner(briefOpen ? null : briefIdentity); }} />
      )}
      {readOnly && !noteHidden && (
        <Banner class="view-only" layout="bleed" role="note" dismissLabel="Dismiss the view-only note" onDismiss={() => setNoteHidden(true)}
          action={<><Button size="sm" kind="ghost" icon="plus" title="Kept on this device. Only you see it." onClick={() => void startHere()}>Note of my own</Button><Button size="sm" onClick={() => mini.collab.who?.({ ask: true })}>Ask for access…</Button></>}>View only. You can still arrange your own view.</Banner>
      )}
      <BriefSlot shown={team && briefOpen} briefMod={briefMod} brief={brief} announce={announce} />
      <main class="notes-main" style={team && briefOpen ? { display: "none" } : undefined}>
      <h1 class="sr-only">{inTrash ? "Trash" : "Notes"}</h1>
      {railOn && <ShelfRail groups={groups} current={inTrash && !keptEntry ? "" : railCurrent} loading={shelf.railLoading && !shelf.rail} onPick={(e) => void pickEntry(e)} onRefresh={shelf.refresh} lists={lists.rows?.("rail")} />}
      {showList && (
        <section class={keptEntry?.private ? "list shelf-wide" : cards.shown ? "list cards-wide" : "list"} aria-label={keptEntry ? `${keptEntry.label} from ${keptEntry.provider.appName}` : "Notes list"} data-mini-region="note-list" data-mini-region-label="Notes list">
          {!railOn && (keptEntry || offersApps || (lists.rows && !inTrash)) && <ShelfPicker groups={groups} current={railCurrent} loading={false} onPick={(e) => void pickEntry(e)} list={lists.on && { name: lists.on.name, icon: listIcon(lists.on) }} lists={lists.rows ? (close) => lists.rows?.("menu", close) : undefined} beside={!keptEntry && lists.beside(shown?.length)} />}
          {keptEntry ? (
            <div class="list-head shelf-list-head" data-mini-region="note-list/header" data-mini-region-label="Notes list header"><ShelfListHead shelf={shelf} entry={keptEntry} /></div>
          ) : inTrash ? (
            <div class="list-head trash-head" data-mini-region="note-list/header" data-mini-region-label="Notes list header">{TrashListHead(list)}</div>
          ) : (
            <div class="list-head" data-mini-region="note-list/header" data-mini-region-label="Notes list header">{NoteListHead(list)}</div>
          )}
          {cards.strip(<>
          {!keptEntry && !inTrash && ask.row}
          {!keptEntry && !inTrash && todos.row}
          {!keptEntry && !inTrash && connections.row}
          {!keptEntry && !inTrash && tidy.row}
          {!keptEntry && <NoteListNotices {...list} />}
          </>)}
          <div ref={rowsRef} class="scroll" data-mini-region="note-list/items" data-mini-region-label="Notes" {...pick.list?.listen} {...(keptEntry ? {} : { onContextMenu: rowMenu.onContextMenu, onKeyDown: rowMenu.onKeyDown })}>{keptEntry ? <ShelfItems shelf={shelf} entry={keptEntry} /> : bringBack.rows(cards.body(<NoteListItems {...list} />, { pick: pick.list, onPick: pickRow, peers: peerByNote, changed: since.changed }), pick.list, pickRow)}</div>
          {!keptEntry && pick.foot(<NoteListFoot {...list} />)}
          {!keptEntry && rowMenu.layer}
        </section>
      )}

      {showEditor && keptEntry && <ShelfDetail shelf={shelf} entry={keptEntry} compact={compact} onOpen={openKept} onNewNote={readOnly ? undefined : (g) => void startFrom(noteOf(g, !!room || (team && !personalCopy)))} onInsert={(g) => mini.ui.openView({ view: "capture", slot: "pane", params: captureParams(g) })} />}
      {ask.page}
      {todos.page}
      {connections.page}
      {tidy.page}
      {today.page}
      {goThrough.page}
      {showEditor && !keptEntry && !pageShown && !goThrough.shown && (
        <NoteEditor showAs={showAs} refs={refs} sel={sel} compact={alone} shell={shell} inTrash={inTrash} readOnly={readOnly} team={team} personalCopy={personalCopy}
          notes={notes} room={room} ctx={ctx} error={error} setError={setError}
          trashError={trashError} loadTrash={loadTrash} trashed={trashed} purging={purging} restoreNote={restoreNote} setConfirmPurge={setConfirmPurge}
          whereKept={whereKept} back={back} startNew={startNew} startFrom={startFrom}
          startKind={startKind}
          current={current} draft={draft} draftTitle={draftTitle} previewDraft={previewDraft} mode={mode} setMode={setMode} peerEditing={peerEditing}
          togglePin={togglePin} look={looks} changeKind={changeKind} setAgentAccess={setAgentAccess} deleting={deleting} copy={copy} onCopyNote={() => void copyNote()} onMoveAway={canMoveAway ? () => void moveAway() : undefined} files={files}
          onDelete={askDelete}
          onPublish={publishOrg ? () => { if (current && publishOrg) setPublishing({ id: current.id, title: (draftTitle || "Untitled").slice(0, 200), text: withoutFilePlaces(liveParts.written(draft).text), also: liveParts.written(draft).from, org: publishOrg, workspace: mini.context?.workspace }); } : undefined}
          onAddToTask={canAddWork({ at: ctx, saved: !!current && sel.kind === "note", teamNote: team && !personalCopy && !!room }) ? () => void addToTask() : undefined}
          onShareBrief={() => { const { text, from } = liveParts.written(draft); setBriefShare({ title: draftTitle || "Untitled", text: withoutFilePlaces(text), also: from }); setBriefOwner(briefIdentity); }}
          surface={surface} baton={baton} history={history} actionItems={actionItems} handOff={handOff} changeWithUndo={(...change) => { cards.forget(); return listAgain.change(...change); }} tickTodo={todos.tick} onConnections={connections.show}
          taskTitleCopy={<TaskTitleCopy source={taskTitleSource()} readSource={taskTitleSource} />}
          start={(more) => notes && <StartPage key={workspace.current} notes={notes} shared={team && !personalCopy} startNew={startNew} more={more} open={(id) => void openNote(id, true)} openTodo={(t) => void openNote(t.noteId, true).then((ok) => { if (ok) showTodo(refs, t.noteId, t); })}
            tick={todos.tick} allTodos={todos.show} journal={today.start} announce={announce} />}
          dayStrip={<>{today.strip ?? teamToday.strip}{bringBack.strip}</>} onBringBack={bringBack.start} going={goThrough.way}
          sharedChanges={since.line && !conflict ? <SinceRead key={since.line.id} line={since.line} draft={draft} onClose={closeSince} /> : shownChanges && <SharedNoteChanges key={navigation.current} pair={shownChanges} readPair={readChanges} />}
          conflict={conflict} conflictErr={conflictErr} settle={settle} locked={locked} composition={composition} quoteCaret={quoteCaret}
          onInput={onInput} setDraft={setDraft} setFocused={setFocused} flush={flush}
          toggleTask={toggleTask} followLink={followLink} pickTag={pickTag} hasNote={hasNote} openWebLink={openWebLink} openLinkInWrite={clickInWrite} openCited={openCited} openFile={othersRead() ? undefined : fileDrop.openFile}
          backlinks={backlinks} openNote={openNote} openLinked={openLinked} leftBy={leftBy} goBack={goBack} refresh={() => void load()} upsert={upsert} failCard={failCard} announce={announce} save={save} saveErr={saveErr} checkSavedNote={save === "error" && store.current === api && uncheckedSave.current ? checkSavedNote : undefined} wordsCount={wordsCount}
          found={ask.mark && sel.kind === "note" && sel.id === ask.mark.id ? ask.mark : openedFrom && sel.kind === "note" && sel.id === openedFrom.id && query.trim() === openedFrom.query ? openedFrom : undefined} onFoundOver={() => { foundOver(); ask.unmark(); }}
          jump={jump} onJumped={onJumped} reads={reads}
          rewindLook={rewindLook} onHideRewind={() => setRewindLook(undefined)} stainHere={stainHere} stainMarks={stainMarks} liveWindows={liveWindowOn ? liveWindows : undefined} liveParts={liveParts} />
      )}

      </main>
      {lists.notice || connections.notice}
      {connections.peek}

      <NoteDialogs deleteShown={!!confirmDelete && isDeleteReviewCurrent(confirmDelete) && !readOnly} current={current} setConfirmDelete={setConfirmDelete} remove={() => remove()}
        room={room} team={team} personalCopy={personalCopy} scope={scope} openLink={openLink} keeps={notePast.keeps}
        confirmPurge={confirmPurge} setConfirmPurge={setConfirmPurge} purge={purge} createLink={createLink} cancelLinked={cancelLinked} createLinked={createLinked} />
      {looks.layer}
      {bringBack.sheet}
      {notePast.dialog}
      {publishing && publishing.org === publishOrg && publishing.workspace === mini.context?.workspace && <PublishPage key={publishing.id} note={publishing} announce={announce} onClose={() => { setPublishing(null); focusMore(); }} />}
      {files.view}
      {pick.layers}
      {dryRun && <BarDryRunView run={dryRun} />}
    </div>
  );
}
