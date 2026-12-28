// The editor pane: a note in Trash (read only), the empty state with its starters, or the open note with its toolbar, the
// labs' strips, History, the text (write / split / preview), backlinks and the status bar. It holds no state of its own:
// App.tsx owns the note, the save queue and the refs, and hands them down as `NoteEditorProps` (the editor only remembers
// which note it last showed, so another note settles into place).
import { mini } from "@mini/sdk";
import type { SourceRef } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { api } from "../api";
import { RewindLookPanel } from "../RewindLookPanel";
import type { RewindLook } from "../rewindLook";
import { scrollToTopLine, topLine, type TopLine } from "../placeView";
import type { StainMark } from "../stainMarks";
import { Button, Chip, EmptyPanel, ErrorCard, ErrorNote, Icon, IconButton, Kbd, Segmented, Spinner, WentTo, ago, formatShortcut, mayWriteHere, RollingNumber, useSettle, useWentTo, SETTLE_SM } from "@mini/kit";
import { scopeName, type NotesRoom } from "../collab";
import { ConflictBanner } from "../ConflictBanner";
import type { Choice } from "../conflict";
import { agentsOnlyRead, kindOf, type AgentAccess, type NoteKind, type NoteView } from "../core";
import { BatonReviewSlot, BatonStripSlot } from "../labs/BatonSlots";
import { AlsoOnMenu, SurfaceStrip } from "../labs/SurfaceStrip";
import type { Baton } from "../labs/useBaton";
import type { Surface } from "../labs/useSurface";
import { FindBar } from "../find/FindBar";
import { FoundMarks } from "../find/FoundMarks";
import { useFind } from "../find/useFind";
import { CommentBubble, CommentMarks } from "../comments/CommentMarks";
import { CommentCount, CommentsPanel } from "../comments/CommentsPanel";
import { COMMENT_KEY, useTextComments } from "../comments/useTextComments";
import { FormatBar } from "../format/FormatBar";
import { WordsBar, type MoreButton } from "../format/WordsBar";
import { useReword } from "../reword/useReword";
import { MissedNotice } from "../notices/MissedNotice";
import { AskSheet, AskedLine, ReadCount, WhoRead } from "../reads/ReadsView";
import type { Reads } from "../reads/useReads";
import { ListKeys } from "../insert/ListKeys";
import { QuickInsert } from "../insert/QuickInsert";
import { RichPaste } from "../insert/RichPaste";
import { TickKeys } from "../insert/TickKeys";
import { checklistOf, madeSaid } from "../insert/tickRules";
import { useLabSwitch } from "../labSwitch";
import { LiveMarks } from "../livemarks/LiveMarks";
import { Markdown } from "../markdown";
import { useChangeLine } from "../rich/useChangeLine";
import { SharedVersion } from "../past/SharedVersion";
import { OutlineButton, OutlineColumn } from "../outline/NoteOutline";
import { useOutline } from "../outline/useOutline";
import type { GoWay } from "../gothrough/useGoThrough";
import type { LiveWindowState } from "../liveWindows";
import { liveWindowBlock, LiveWindowsContext } from "./LiveWindowBlock";
import { LiveParts, drawPart, startTrail, type PartsView } from "../liveparts/LivePart";
import type { LivePartsUse } from "../liveparts/useLiveParts";
import { drawRecord, RecordCardsContext } from "../teamrecords/RecordCard";
import { useTeamRecords } from "../teamrecords/useTeamRecords";
import { useMoveWords } from "../movewords/useMoveWords";
import { useFolds } from "../parts/useFolds";
import { useParts } from "../parts/useParts";
import { useNotePictures } from "../pictures/useNotePictures";
import { RelatedNotes } from "../related/RelatedNotes";
import { answerSelection, selectedMarkdown } from "@mini/sdk/sendTo";
import { noteBack, noteShare, sendNote } from "../sendTo";
import { useFollowUp } from "../followup/useFollowUp";
import { useForSomeone } from "../forsomeone/useForSomeone";
import { useBoardSend } from "../board/useBoardSend";
import { useTodosTyped } from "./todosTyped";
import { useNoteTasks } from "../board/useNoteTasks";
import type { Todos } from "../todos/useTodos";
import { useTableCard } from "../tablecard/useTableCard";
import { TABLES_LAB } from "../readtable/index";
import { useReadingTable } from "../readtable/useReadingTable";
import { startReadingTable } from "@mini/sdk/readingTable";
import { TickedMenu, type useListAgain } from "../todos/TickedMenu";
import { useAgainWeekly } from "../todos/againWeekly";
import { tickedCount } from "../todos/listAgain";
import { useCodeCards } from "../code/useCodeCards";
import { SourceBar } from "../sources/SourceBar";
import { hasBody, noteBoard, putNoteOnBoard } from "../sources/board";
import { askAbout, fromGathered, fromListed } from "../askset/ask";
import { useSourcesPanel } from "../sources/useSourcesPanel";
import { useOpenTogether } from "../openTogether";
import { useAloud } from "../aloud/useAloud";
import type { Shown } from "../show/model";
import { useShow } from "../show/useShow";
import { useCalm } from "../calm/useCalm";
import { usePresent } from "../present/usePresent";
import { useGatherPanel } from "../gather/useGatherPanel";
import { useSupportPanel } from "../support/useSupportPanel";
import { TableBar } from "../tables/TableBar";
import { GivingEar, YourTodos, facesIn } from "../who/TodoWho";
import { useTodoWho } from "../who/useTodoWho";
import { useTemplates } from "../templates/useTemplates";
import type { NoteSaveFailureCard } from "../saveFailure";
import type { NoteHistory } from "./NoteHistory";
import { HistoryPanel } from "./NoteHistory";
import { useBrought, useModeSettle } from "./motion";
import { BACK_KEY } from "./useLinkTrail";
import { useSplitScroll } from "./useSplitScroll";
import { useWhereYouWere } from "./whereYouWere";
import { WordsCount } from "./WordsCount";
import { EditorMore, StartFromMenu, focusMore } from "./EditorMenus";
import type { NoteFiles } from "./NoteFiles";
import { FirstNote } from "./FirstNote";
import { LineRoom } from "./LineRoom";
import { KindMenu } from "./KindMenu";
import { NoteTop } from "../look/NoteTop";
import type { Look } from "../look/useLook";
import { CameFrom } from "./CameFrom";
import { FactsButton } from "../facts/FactsButton";
import type { Place } from "../facts/footnotes";
import { layOutRow, OnBoardsChip, useOnBoards } from "./OnBoards";
import { RunBlock } from "../runs/RunBlock";
import { useRecipeThis } from "../runs/recipeThis";
import { useStepsThis } from "../runs/stepsThis";
import { useMakeAppTable, useMakeAppThis } from "../makeAppThis";
import { makeCardsThis } from "../makeCardsThis";
import { aboutNote, startSession, useCreativeHere } from "../sessionAbout";
import { runKindOf } from "../runs/starters";
import { MODES, type Announce, type Mode, type NoteConflict, type NoteJump, type NotesRefs, type PurgeChoice, type Ref, type SaveState, type Sel } from "./types";

export interface NoteEditorProps {
  refs: NotesRefs;
  sel: Sel; compact: boolean; shell: boolean; inTrash: boolean; readOnly: boolean; team: boolean; personalCopy: boolean;
  notes: NoteView[] | null; room: NotesRoom | null; ctx: typeof mini.context;
  error: string | null; setError: (e: string | null) => void;
  /** What went wrong with Trash, and reading it again. */
  trashError: string | null; loadTrash: () => Promise<void>;
  /** The note in Trash being looked at, if it is still there. */
  trashed: NoteView | undefined; purging: boolean; restoreNote: (id: string) => Promise<void>; setConfirmPurge: (choice: PurgeChoice | null) => void;
  /** Who sees the notes of this library, for an empty one. */
  whereKept: string;
  /** The way the note was asked to be shown (show/). */
  showAs?: Shown | null;
  back: () => Promise<boolean>; startNew: () => Promise<boolean>; startFrom: (text: string, caret?: number) => Promise<boolean>;
  /** "New recipe" / "New notebook": a new note of that kind holding a starter (App.tsx `startKind`). Absent: not offered. */
  startKind?: (kind: NoteKind, text: string) => Promise<void>;
  /** The open note as the list has it (undefined for a new note not saved yet). */
  current: NoteView | undefined; draft: string; draftTitle: string; previewDraft: string;
  mode: Mode; setMode: (next: Mode) => void;
  peerEditing: { name: string } | undefined;
  /** Its icon and cover (look/). */
  look: Look;
  togglePin: () => Promise<void>; changeKind: (kind: NoteKind) => Promise<void>;
  /** Say whether agents may change the open note or only read it. Absent where agents cannot reach the notes (a team's). */
  setAgentAccess?: (access: AgentAccess) => Promise<void>;
  deleting: string | null; onDelete: () => void; onShareBrief: () => void; onPublish?: () => void; onAddToTask?: () => void; copy: () => Promise<boolean>;
  /** A new note with the same words (App.tsx `copyNote`). */
  onCopyNote: () => void;
  /** Export the open note or all of them; import notes (NoteFiles.tsx). */
  files: Pick<NoteFiles, "written" | "exportAs" | "exportWord" | "copyOut" | "exportSlides" | "exportAll" | "print" | "pick">;
  surface: Surface; baton: Baton; history: NoteHistory;
  /** The notes this one links with (labs): opens the Connections page around it. Absent while the switch is off. */
  onConnections?: (id: string) => void;
  /** Change the open note in one step the toast's Undo takes back: its ticked to-dos (todos/TickedMenu.tsx), code from its file (code/). */
  changeWithUndo: ReturnType<typeof useListAgain>["change"];
  actionItems: unknown[]; handOff: () => void; tickTodo: Todos["tick"]; taskTitleCopy?: ComponentChildren; sharedChanges?: ComponentChildren;
  /** Go through this note's list one step at a time (labs). Absent: no list, or the switch is off. */
  going?: GoWay | undefined;
  /** Bring this note back on another day (labs). Absent: not offered. */
  onBringBack?: () => void;
  /** A note for today (labs): the days either side and what the last one left open. */
  dayStrip?: ComponentChildren;
  /** What stands here while no note is open and there are some (start/); null for the plain words. `more`: the menu of templates. */
  start?: ((more: ComponentChildren) => ComponentChildren) | undefined;
  conflict: NoteConflict | null; conflictErr: string | null; settle: (choice: Choice, reviewed: NoteConflict) => Promise<void>;
  /** The open note is being deleted: its text is not to be changed meanwhile. */
  locked: boolean;
  composition: Ref<HTMLTextAreaElement | null>; quoteCaret: Ref<{ noteId: string; at: number; text: string } | null>;
  onInput: (text: string) => void; setDraft: (text: string) => void; setFocused: (focused: boolean) => void; flush: () => Promise<boolean>;
  toggleTask: (line: number, checked: boolean) => void; followLink: (title: string) => void; pickTag: (tag: string) => void; hasNote: (title: string) => boolean;
  openWebLink: (url: string) => boolean; openLinkInWrite: (e: MouseEvent) => void;
  /** Open where a quote came from (sources/): the Browser at the passage, the Reader at the page. */
  openCited: (source: SourceRef) => void;
  /** Open a file the note links to (files/, Labs). */
  openFile?: (path: string) => void;
  backlinks: { id: string; title: string }[]; openNote: (id: string) => Promise<boolean>;
  /** The same, by a link in this note: `leftBy` is then the note to go back to. */
  openLinked: (id: string) => Promise<boolean>; leftBy: { id: string; title: string } | null; goBack: () => void;
  /** Read the notes list again, after notes were made or removed from here. */
  refresh: () => void; upsert: (n: NoteView, keepNewer?: boolean) => void;
  failCard: NoteSaveFailureCard | null; announce: Announce; save: SaveState; saveErr: string | null; checkSavedNote?: () => void; wordsCount: number;
  /** The note was opened from a search: its words, and a count of the presses on a result. */
  found?: { query: string; times: number; /** From an answer (labs): that one line is marked instead. */ line?: { raw: string; shown: string; from: number } }; onFoundOver: () => void;
  /** The place in a note a teammate's link leads to, until it is shown. */
  jump: NoteJump | null; onJumped: () => void;
  /** Ask people to read this (labs): absent for the person's own notes and while the switch is off. */
  reads: Reads | null;
  /** Replay (Agent labs): a take-back drawn over the open note (rewindLook.ts), and how to put it away. */
  rewindLook?: RewindLook; onHideRewind: () => void;
  /** Stain (labs): the Agent's values from web pages in this note, as a line above the text and as marks in the preview. */
  stainHere?: string; stainMarks?: readonly StainMark[];
  /** Live windows (Labs): each Creative session linked on a line of its own, as last seen. Absent while the lab is off. */
  liveWindows?: ReadonlyMap<string, LiveWindowState>;
  /** Parts of other notes shown in this one (liveparts/). */
  liveParts: LivePartsUse;
}

/** `ago` inside a sentence: "just now" and "yesterday" lose their capital, a date ("Dec 3") keeps it. */
const agoLow = (ms: number): string => ago(ms).replace(/^(Just now|Yesterday)$/, (w) => w.toLowerCase());

/** When the note was made and last changed, in full: the bar has room for how long ago. */
const fullDate = (ms: number): string => new Date(ms).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" });
const datesOf = (n: NoteView): string => `Made ${fullDate(n.createdAt)}\nChanged ${fullDate(n.updatedAt)}`;

const NO_WINDOWS: ReadonlyMap<string, LiveWindowState> = new Map();

/** Which note the editor shows, as a key that stays the same while the same note is shown. */
function selKey(sel: Sel): string {
  return sel.kind === "note" || sel.kind === "trash" ? `${sel.kind}:${sel.id}` : sel.kind;
}

/**
 * What a screen reader hears about saving. Notes saves at every pause in typing, so "Saved" is said for the first save of a
 * note and for the one that follows a failure; a failure is always said (`err` empty: a card on screen already says it).
 */
function useSaveWords(note: string, save: SaveState, err: string): string {
  const [words, setWords] = useState("");
  const heard = useRef({ note, saved: false });
  useEffect(() => {
    const was = heard.current;
    // A new note gets its id on its first save: it is the same note.
    if (was.note !== note) {
      heard.current = { note, saved: was.note === "new" && was.saved };
      if (was.note !== "new") setWords("");
    }
    if (save === "saved" && !heard.current.saved) { heard.current.saved = true; setWords("Saved"); }
    else if (save === "stored") setWords("Stored text matches your draft");
    else if (save === "error") { heard.current.saved = false; setWords(err); }
  }, [note, save, err]);
  return words;
}

/** A line that Preview draws as something of its own: a record of an app the team made, or a part of another note. */
const drawLine = (line: string, n: number) => drawRecord(line) ?? drawPart(line, n);
/** The app a fact is from, or the very thing in it. One that is in another workspace says so and opens nothing. */
const openApp = ({ app, item }: Place) => {
  if (item) {
    const here = mini.context, bare = (id: string | undefined) => (id ?? "").slice((id ?? "").lastIndexOf("/") + 1);
    if (item.workspace && bare(here?.workspace) !== item.workspace) { void mini.ui.toastError("That item is in another workspace. Switch to it, then open the link again."); return; }
    const { project: _, ...place } = here ?? { workspace: "" };
    if (mini.shared?.openItem({ app, key: item.key, ...(item.workspace ? { context: { ...place, ...(item.project ? { project: item.project } : {}) } } : {}) })) return;
  }
  try { mini.ui.openView({ app, view: "main" }); } catch { void mini.ui.toastError("That app could not be opened. Try again."); }
};

export function NoteEditor({
  refs,
  sel, compact, shell, inTrash, readOnly, team, personalCopy, notes, room, ctx, error, setError, trashError, loadTrash, trashed, purging, restoreNote, setConfirmPurge,
  showAs, whereKept, back, startNew, startFrom, startKind, current, draft, draftTitle, previewDraft, mode, setMode, peerEditing, look, togglePin, changeKind, setAgentAccess, deleting, onDelete, onShareBrief, onPublish, onAddToTask, copy, onCopyNote, files,
  surface, baton, history, actionItems, handOff, changeWithUndo, tickTodo, onConnections, taskTitleCopy, sharedChanges, dayStrip, start, onBringBack, going, conflict, conflictErr, settle, locked, composition, quoteCaret, onInput, setDraft, setFocused, flush,
  toggleTask, followLink, pickTag, hasNote, openWebLink, openLinkInWrite, openCited, openFile, found, onFoundOver, jump, onJumped, reads, rewindLook, onHideRewind, stainHere, stainMarks, liveWindows, liveParts, backlinks, openNote, openLinked, leftBy, goBack, refresh, upsert, failCard, announce, save, saveErr, checkSavedNote, wordsCount,
}: NoteEditorProps) {
  const { selRef, taRef, previewRef, readOnlyRef, deletingRef, workspace, pending, timer } = refs;
  const { historyOpen, previewing, toggleHistory } = history;
  const editing = sel.kind !== "none";
  const writable = sel.kind === "note" || sel.kind === "new";
  /** A new note with nothing in it yet: there is nothing to have saved, so the status bar does not say so. */
  const blank = sel.kind === "new" && !draft && (save === "idle" || save === "saved");
  const showWrite = mode !== "preview";
  const showPreview = mode !== "write";
  const runKind = current ? runKindOf(kindOf(current)) : null;
  // Another note (or a new one) opened in place of the one shown: the editor settles into place. Not when the empty
  // editor fills or empties, and not when a new note gets its id on its first save (it is the same note, being typed in).
  const editor = useRef<HTMLElement>(null);
  const shown = useRef({ key: selKey(sel), visit: 0 });
  const key = selKey(sel);
  if (shown.current.key !== key) {
    const was = shown.current.key;
    const moved = was !== "none" && key !== "none" && !(was === "new" && sel.kind === "note");
    shown.current = { key, visit: shown.current.visit + (moved ? 1 : 0) };
  }
  useSettle(editor, shown.current.visit, SETTLE_SM);
  // The panes are kept between notes, and with them how far down they were: another note is read from its start, or from where it was left.
  const visit = shown.current.visit;
  useWhereYouWere({ key, elsewhere: !!found || !!jump, drawn: previewDraft === draft, taRef, previewRef });
  // Write, Split and Preview show the same text: changing between them keeps the line at the top. It is read here, while
  // the pane being left is still drawn, and put back once the new ones are.
  // So do the caret and the keyboard: a pane that goes with either hands them to the one that comes.
  const drawn = useRef<{ mode: Mode; visit: number; top: TopLine; keys?: boolean }>({ mode, visit, top: 0 });
  const caret = useRef<{ visit: number; from: number; to: number }>();
  if (drawn.current.mode !== mode) {
    const ta = taRef.current, at = document.activeElement, same = drawn.current.visit === visit;
    if (ta) caret.current = { visit, from: ta.selectionStart, to: ta.selectionEnd };
    drawn.current = { mode, visit, top: same ? topLine(ta, previewRef.current) : 0, keys: !!at && (at === ta || at === previewRef.current) };
  } else drawn.current.visit = visit;
  useLayoutEffect(() => {
    const ta = taRef.current, was = caret.current;
    // The box is a new one after Preview, with its caret at the end.
    if (ta && was?.visit === visit && document.activeElement !== ta) ta.setSelectionRange(was.from, was.to);
    if (drawn.current.keys && (!document.activeElement || document.activeElement === document.body)) (ta ?? previewRef.current)?.focus({ preventScroll: true });
    if (drawn.current.top) scrollToTopLine(drawn.current.top, ta, previewRef.current);
  }, [mode]);
  useModeSettle(mode, taRef, previewRef);
  useSplitScroll({ on: mode === "split" && (sel.kind === "note" || sel.kind === "new") && !previewing, note: key, text: previewDraft, taRef, previewRef });
  /** Saves again. The button goes while it saves, so a keyboard on it goes back to the note. */
  const saveAgain = () => {
    if (document.activeElement instanceof HTMLButtonElement) (taRef.current ?? previewRef.current)?.focus({ preventScroll: true });
    void flush();
  };
  const saveWords = useSaveWords(key, save, failCard ? "" : checkSavedNote ? saveErr ?? "" : `Not saved: ${saveErr}`);
  const quickInsert = useLabSwitch("labsQuickInsert");
  const related = useLabSwitch("labsRelated");
  const noteTables = useLabSwitch("labsNoteTables");
  const format = useLabSwitch("labsFormat");
  const reword = useReword({ taRef, text: draft, writing: writable && showWrite && !previewing, blocked: locked || readOnly || !!conflict, visit: shown.current.visit, announce });
  const tableCard = useTableCard({ on: useLabSwitch("labsTableAsk") && writable, visit, text: previewDraft, draft, taRef, composition, fixed: locked || readOnly || !!conflict || !!room || (team && !personalCopy), onInput });
  const compares = useLabSwitch(TABLES_LAB), shareScope = team && !personalCopy ? room?.scope : undefined;
  const readingTable = useReadingTable({ on: compares && writable && !previewing, noteId: sel.kind === "note" ? sel.id : null, text: previewDraft, draft, fixed: locked || readOnly || !!conflict, onInput, onOpen: openCited, plain: tableCard,
    home: { ...(room || team ? { room: true as const } : {}), ...(shareScope ? { team: scopeName(shareScope) } : {}), ...(room?.scope.kind === "project" && room.scope.projectId ? { project: room.scope.projectId } : {}) } });
  const liveMarks = useLabSwitch("labsLiveMarks");
  const outline = useOutline({ on: useLabSwitch("labsOutline") && writable && !previewing, text: previewDraft, draft, mode, visit: key, editor, taRef, previewRef });
  const find = useFind({ on: useLabSwitch("labsFindInNote") && writable && !previewing, visit: shown.current.visit, taRef, previewRef });
  // The note's id while some of its to-dos are ticked and it can be changed here.
  const ticked = writable && !locked && !readOnly && !conflict && !previewing && sel.kind === "note" && tickedCount(draft) > 0 ? sel.id : null;
  useBrought(editor, ".ticked", !!ticked, shown.current.visit);
  const toList = writable && !locked && !readOnly && !conflict && !previewing && sel.kind === "note" ? checklistOf(draft) : null;
  const checklist = toList && sel.kind === "note" ? () => changeWithUndo(sel.id, draft, toList.text, madeSaid(toList.made)) : undefined;
  const comments = useTextComments({ notes: team && !personalCopy ? room : null, noteId: sel.kind === "note" ? sel.id : null, draft, text: previewDraft, mode, blocked: !!previewing || !!conflict, fixed: locked || readOnly || !!conflict, draftRef: refs.draftRef, composition, onInput, flush, taRef, previewRef, announce, jump, onJumped });
  const who = useTodoWho({ notes: team && !personalCopy ? room : null, noteId: sel.kind === "note" ? sel.id : null, text: previewDraft, save, refs, jump, onJumped });
  const named = who?.named, faces = useCallback((words: string) => (named ? facesIn(words, named) : words), [named]);
  // One bar at chosen words, whichever of these are on. With Reword, a team note's Comment and Suggest are first in it.
  const canComment = !!comments?.canWrite && sel.kind === "note", onWords = useRef({ comment: () => {}, suggest: () => {} });
  onWords.current = { comment: () => comments?.start(), suggest: () => comments?.suggest() };
  const forWords = useMemo((): MoreButton[] => {
    if (!reword.button) return [];
    return [...(canComment ? [{ label: "Comment", icon: "chat", key: COMMENT_KEY, onPress: () => onWords.current.comment() }, { label: "Suggest a change", icon: "edit", onPress: () => onWords.current.suggest() }] : []), reword.button];
  }, [reword.button, canComment]);
  // Asking to read, and who has: about the note they were opened on.
  const [readsOpen, setReadsOpen] = useState<"ask" | "who" | null>(null);
  useEffect(() => { setReadsOpen(null); }, [key]);
  const boardSend = useBoardSend({ sel, note: current, draft, text: previewDraft, count: actionItems.length, readOnly, workspace, flush, tick: tickTodo });
  useTodosTyped({ sel, todos: actionItems.length, settled: previewDraft === draft, fixed: !writable || locked || readOnly || !!conflict || !!previewing });
  const noteTasks = useNoteTasks({ noteId: onAddToTask && sel.kind === "note" ? sel.id : null, createdAt: current?.createdAt, text: previewDraft, draft, mode, taRef, fixed: !writable || locked || readOnly || !!conflict, flush, tick: tickTodo, sheet: boardSend.start });
  const pictures = useNotePictures({ on: useLabSwitch("labsPictures"), editor, taRef, previewRef, composition, draft, text: previewDraft, visit: shown.current.visit, mode, fixed: !writable || !!previewing || locked || readOnly || !!conflict, shared: team, noteId: sel.kind === "note" ? sel.id : null, flush, onInput, announce });
  const noteParts = useLabSwitch("labsNoteParts") && writable && !previewing;
  const parts = useParts({ on: noteParts, sel, draft, text: previewDraft, mode, notes, fixed: locked || readOnly || !!conflict, refs, composition, onInput, flush, openNote, refresh, announce });
  const records = useTeamRecords({ text: previewDraft, shown: showPreview && !previewing, workspace: ctx?.workspace, taRef, blocked: locked || readOnly || !!conflict, visit, project: !personalCopy && room?.scope.kind === "project" });
  const moveWords = useMoveWords({ on: useLabSwitch("labsMoveWords") && !previewing, sel, draft, text: previewDraft, mode, notes, room, shared: team && !personalCopy && room ? `Everyone in ${scopeName(room.scope)} can read these notes.` : null, fixed: locked || readOnly || !!conflict, refs, composition, onInput, flush, openNote, upsert, refresh, announce });
  const folds = useFolds({ on: noteParts, noteId: sel.kind === "note" ? sel.id : null, workspace: workspace.current, text: previewDraft, mode, looking: find?.open ? { key: `find ${find.open}`, words: () => [find.last.query] } : found ? { key: `${found.times} ${found.query}`, words: () => found.query.split(/\s+/) } : null, previewRef });
  const followUp = useFollowUp({ sel, draft, createdAt: current?.createdAt, readOnly, startFrom });
  const forSomeone = useForSomeone({ sel, draft, notes, readOnly, startFrom, pictures: pictures.draw });
  const code = useCodeCards({ noteId: sel.kind === "note" ? sel.id : null, text: previewDraft, draft, shown: writable && showPreview && !previewing, shared: team, fixed: locked || readOnly || !!conflict, taRef, change: changeWithUndo, openCited });
  const openId = sel.kind === "note" ? sel.id : null;
  const partsView = useMemo((): PartsView => ({ notes: liveParts.notes, openId, acts: liveParts.acts, trail: startTrail(openId),
    words: { onWikiLink: followLink, onTag: pickTag, hasNote, onLink: openWebLink, onSource: code.open, onApp: openApp, onFile: openFile, pictures: pictures.draw } }),
  [liveParts, openId, followLink, pickTag, hasNote, openWebLink, code.open, openFile, pictures.draw]);
  /** Ask about these: a note still being written is saved first, so the answer can come back to it. */
  const askFrom = async () => {
    const title = draftTitle, ws = workspace.current;
    await flush();
    const now = selRef.current;
    return ws !== workspace.current ? null : { title, ...(now.kind === "note" && (sel.kind === "new" || (sel.kind === "note" && sel.id === now.id)) ? { id: now.id } : {}) };
  };
  const cited = useSourcesPanel({ sel, draft, text: previewDraft, taRef, previewRef, composition, fixed: locked || readOnly || !!conflict, shared: !!room || (team && !personalCopy), previewing: !!previewing, onInput, onOpen: code.open, onAsk: (list) => askAbout(askFrom, fromListed(list)), onTable: compares ? (list) => startReadingTable(mini, list.map((x) => x.open)) : undefined });
  const changeLine = useChangeLine({ noteId: sel.kind === "note" ? sel.id : null, draft, taRef, change: changeWithUndo });
  const gather = useGatherPanel({ sel, notes, draft, text: previewDraft, mode, setMode, editor, taRef, previewRef, composition, fixed: locked || readOnly || !!conflict || !!previewing, shared: !!room || (team && !personalCopy), onOpen: openCited, onAsk: (rows) => askAbout(askFrom, fromGathered(rows)), onStart: () => support.stop() });
  const support = useSupportPanel({ sel, notes, draft, text: previewDraft, mode, editor, taRef, previewRef, composition, fixed: locked || readOnly || !!conflict || !!previewing, shared: !!room || (team && !personalCopy), onOpen: openCited, openNote, onStart: gather.stop });
  // With other buttons for the chosen words it is the last of them. It brings up no bar of its own, and takes no place from the format bar's letters: More has it, and a key.
  const atWords = useMemo(() => (support.button && forWords.length ? [...forWords, support.button] : forWords), [forWords, support.button]);
  // The two do not both fit beside the text: the outline is behind its button meanwhile.
  const outlineShown = (gather.column || support.column) && outline.shown ? { ...outline, shown: "button" as const } : outline;
  const templates = useTemplates({ refs: { selRef, taRef, workspace }, sel, current, draft, text: previewDraft, notes, personal: !room && !team, readOnly, blocked: locked || readOnly || !!conflict || !!previewing, writing: writable && showWrite && !previewing, visit: shown.current.visit, startFrom, onInput, menu: { startKind, onImport: files.pick } });
  const openTogether = useOpenTogether(previewing ? undefined : current, draftTitle, previewDraft);
  // Before the writing mode: an Escape ends the reading first.
  const aloud = useAloud({ can: writable && !previewing && !!draft.trim(), note: sel.kind === "note" ? sel.id : key, text: draft, drawn: previewDraft, title: draftTitle, mode, taRef, previewRef });
  const calm = useCalm({ can: writable && !readOnly && !locked && !conflict && !previewing, note: sel.kind === "note" ? sel.id : key, mode, setMode, words: wordsCount, failed: save === "error", editor, taRef, announce });
  const present = usePresent({ can: writable && !previewing && !calm.on && !!previewDraft.trim(), note: sel.kind === "note" ? sel.id : key, text: previewDraft.includes("![[") ? files.written() : previewDraft, pictures: !!pictures.draw, hasNote, onLink: openWebLink });
  useShow({ asked: showAs ?? null, noteId: sel.kind === "note" ? sel.id : null, calm, present, aloud });
  const again = useAgainWeekly({ noteId: sel.kind === "note" && current && writable && !conflict && !previewing ? sel.id : null, draft, shared: !!room || (team && !personalCopy), taRef });
  const runRecipe = useRecipeThis(current, draftTitle, !!room || (team && !personalCopy));
  const workThrough = useStepsThis(current, !!room || (team && !personalCopy));
  const makeApp = useMakeAppThis(current, draft, { inRoom: !!room, team, personalCopy });
  const makeAppTable = useMakeAppTable(current, { inRoom: !!room, team, personalCopy });
  const makeCards = makeCardsThis(current, draft, { inRoom: !!room, team, personalCopy });
  const wentId = sel.kind === "note" ? sel.id : null;
  const wentTo = useWentTo(wentId, () => mini.links.of(noteBack(wentId ?? "")));
  const selected = () => { const ta = taRef.current; return showWrite && ta && ta.value === draft ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : ""; };
  // "Send to…" on the shell's card beside words selected in the note: as the note has them, a picked checklist with its boxes in Preview
  // too, and with the way back to it.
  const selectedShare = useRef<() => ReturnType<typeof noteShare>>(() => null);
  selectedShare.current = () => {
    if (sel.kind !== "note" && sel.kind !== "new") return null;
    const s = document.getSelection(), at = s?.rangeCount && !s.isCollapsed ? s.getRangeAt(0).commonAncestorContainer : null;
    const picked = at && previewRef.current?.contains(at) ? selectedMarkdown(previewDraft, s?.toString() ?? "") : selected();
    return picked.trim() ? noteShare({ id: sel.kind === "note" ? sel.id : undefined, title: draftTitle, text: draft }, picked) : null;
  };
  useEffect(() => answerSelection(mini, () => selectedShare.current()), []);
  /** Send to…: the note is saved first, so that a new one can be opened again from where it was sent. */
  const sendTo = async (words: string) => {
    const text = draft, title = draftTitle, ws = workspace.current;
    await flush();
    if (ws !== mini.context?.workspace) { void mini.ui.toastError("This note belongs to another workspace, so it was not sent."); return; }
    const now = selRef.current;
    await sendNote({ id: now.kind === "note" && (sel.kind === "new" || (sel.kind === "note" && sel.id === now.id)) ? now.id : undefined, title, text }, words);
    wentTo.look();
  };
  const canSession = useCreativeHere(!!current, workspace.current);
  // The person's own notes: Canvas cannot read a team's (OnBoards.tsx). A notebook's cells are not laid out.
  const ownNote = sel.kind === "note" && current && kindOf(current) !== "notebook" && !room && !(team && !personalCopy) ? sel.id : null;
  const onBoards = useOnBoards(ownNote);
  // Where the list is not beside the note, what went wrong is said here.
  const failed = compact && error && <div class="pad"><ErrorNote error={error} /><Button size="sm" onClick={() => setError(null)}>Dismiss</Button></div>;
  return (
    <section ref={editor} class={`editor${calm.class}`} style={calm.style} aria-label={sel.kind === "trash" ? "Deleted note" : "Note editor"} data-mini-region="editor" data-mini-region-label="Note editor">
      {sel.kind === "trash" ? (
        <>
          <div class="bar" data-mini-region="editor/toolbar" data-mini-region-label="Editor toolbar">
            {compact && <IconButton icon="left" label="Back to notes" onClick={back} />}
            <span class="grow">{trashed?.title ?? "Deleted note"}</span>
            <Button size="sm" icon="history" onClick={() => void restoreNote(sel.id)} disabled={!trashed || purging}>Restore</Button>
            <Button size="sm" kind="danger" icon="trash" onClick={() => trashed && setConfirmPurge({ kind: "one", id: trashed.id, title: trashed.title, trashedAt: trashed.trashedAt })} disabled={!trashed || purging}>Delete permanently</Button>
          </div>
          {failed}
          {compact && trashError !== null && <div class="pad"><ErrorNote error={trashError} /><Button size="sm" icon="refresh" onClick={() => void loadTrash()}>Open Trash again</Button></div>}
          {trashed && <NoteTop note={trashed} />}
          {trashed ? (
            <div key={trashed.id} class="preview solo" role="document" aria-label={`Deleted note: ${trashed.title}`} tabIndex={0}><Markdown note text={trashed.text} readOnly pictures={pictures.draw} /></div>
          ) : <div class="center"><span class="muted">This note is no longer in Trash.</span></div>}
          <div class="foot" role="status" data-mini-region="editor/status-bar" data-mini-region-label="Status bar"><Icon name="trash" size={11} /> In Trash{trashed?.trashedAt ? ` · deleted ${agoLow(trashed.trashedAt)}` : ""} · read only</div>
        </>
      ) : !editing ? (
        <div class="center">
          {inTrash ? (
            <span class="muted">Pick a deleted note to look at it, restore it, or delete it for good.</span>
          ) : !readOnly && notes?.length === 0 ? (
            <FirstNote where={whereKept} startNew={startNew} startFrom={startFrom} startKind={startKind} onImport={files.pick} templates={templates.menu} />
          ) : !readOnly && notes?.length && start ? start(<StartFromMenu startFrom={startFrom} startKind={startKind} onImport={files.pick} templates={templates.menu} />) : (
            <EmptyPanel fill icon="note" level={2}
              title={readOnly ? (notes?.length ? "Pick a note to read" : room?.status === "offline" ? "No cached notes to show" : "No notes here yet") : "Capture a thought"}
              body={readOnly ? (notes?.length ? "Or find one with Search." : "What your team writes shows up here.") : "Open a note from the list, or start from a template."}
              actions={!readOnly && (<>
                <Button kind="primary" icon="plus" onClick={() => void startNew()}>New note<Kbd>{formatShortcut("Mod+N")}</Kbd></Button>
                <StartFromMenu startFrom={startFrom} startKind={startKind} onImport={notes?.length ? files.pick : undefined} templates={templates.menu} />
                {/* Someone with no notes here yet may have them in another app: that way in is not left in a menu. */}
                {!notes?.length && files.pick && <Button kind="ghost" icon="upload" onClick={files.pick}>Import notes…</Button>}
              </>)} />
          )}
        </div>
      ) : (
        <>
          {failed}
          <div class="bar" data-mini-region="editor/toolbar" data-mini-region-label="Editor toolbar">
            {compact && <IconButton icon="left" label="Back to notes" onClick={back} />}
            <div class="bar-start">
              {leftBy && !previewing && <button type="button" class="btn sm ghost way-back" title={`Back to “${leftBy.title}” (${formatShortcut(BACK_KEY())})`} aria-label={`Back to ${leftBy.title}`} onClick={goBack}>
                <Icon name="left" size={12} /><span class="way-back-title">{leftBy.title}</span>
              </button>}
              <span class="grow">{!shell && draftTitle}</span>
            </div>
            {peerEditing && <span class="peer-editing">Editing: {peerEditing.name}</span>}
            <Segmented items={MODES} value={mode} onChange={setMode} label="Editor mode" />
            <div class="editor-actions">
              <OutlineButton outline={outlineShown} />
              {current && <IconButton icon="pin" label={current.pinned ? "Unpin note" : "Pin note"} title={readOnly ? "View only: you can't pin notes here" : undefined} active={!!current.pinned} color={current.pinned ? "var(--ink)" : undefined} onClick={togglePin} disabled={readOnly || (deleting === current.id && deletingRef.current?.ws === workspace.current)} />}
              <KindMenu current={current} disabled={deleting !== null} fixed={readOnly ? "View only: you can't change kinds here" : undefined} onChange={(k) => void changeKind(k)} />
              {/* History is kept for saved notes and the team's own ones, not for your copy: no greyed-out button there. */}
              {current && (!room || history.shared) && <button type="button" class={`btn sm ghost hist-toggle${historyOpen ? " on" : ""}`} aria-label="History" aria-pressed={historyOpen} aria-controls="note-history" onClick={() => void toggleHistory()} title="History">
                <Icon name="history" size={14} /><span class="hist-label">History</span>
              </button>}
              <EditorMore sel={sel} current={current} draft={draft} readOnly={readOnly} team={team} personalCopy={personalCopy} deleting={deleting} board={actionItems.length > 0 || !!ctx?.account}
                surface={surface} copy={copy} onCopyNote={readOnly ? undefined : onCopyNote} onChecklist={checklist} files={files} find={find?.start} comments={comments ? () => comments.show(null, "panel") : undefined} onAskRead={reads?.canAsk && sel.kind === "note" ? () => setReadsOpen("ask") : undefined} onShareBrief={onShareBrief} onPublish={onPublish} onAddToTask={mayWriteHere(mini) ? onAddToTask : undefined} onDelete={onDelete} changeKind={changeKind} onLook={current && look.start ? () => look.start?.(current, document.querySelector<HTMLElement>('.editor .editor-actions button[aria-label="More"]')) : undefined} setAgentAccess={setAgentAccess} onFollowUp={followUp.start} onForSomeone={forSomeone.start} onBoard={boardSend.start} boardWords={boardSend.words} onRunRecipe={runRecipe} onSteps={workThrough} onMakeApp={makeApp} onMakeCards={makeCards} onSources={cited.start} openTogether={openTogether} onGather={gather.start} onDraw={pictures.startDrawing} onRecord={pictures.startRecording} support={support} onTemplate={previewing ? undefined : templates.make} onConnections={onConnections && current ? () => onConnections(current.id) : undefined} layOut={layOutRow(ownNote, onBoards, hasBody(draft), flush, () => selRef.current.kind === "note" && selRef.current.id === ownNote)} onStickies={hasBody(draft) ? () => void putNoteOnBoard(noteBoard(draft, draftTitle, !room && !(team && !personalCopy) && sel.kind === "note" ? sel.id : undefined)) : undefined}
                onSession={canSession && current ? () => void startSession(aboutNote({ id: current.id, text: draft })) : undefined} onArrange={parts.start} onBringBack={onBringBack} onMoveWords={moveWords.start} going={previewing ? undefined : going} onCalm={calm.start} onPresent={present.start} onAloud={aloud.start} selected={selected} sendTo={(words) => void sendTo(words)} />
              {followUp.sheet}
              {forSomeone.sheet}
              {boardSend.sheet}
              {cited.sheet}
              {gather.sheet}{support.sheet}
              {parts.sheet}
              {moveWords.sheet}
            </div>
          </div>
          {dayStrip}
          <SurfaceStrip surface={surface} sel={sel} current={current} draft={draft} />
          <AlsoOnMenu surface={surface} sel={sel} />
          <BatonStripSlot baton={baton} />
          {(actionItems.length > 0 || ticked || going?.begun) && (
            <div class="collaboration" data-mini-region="editor/collaboration" data-mini-region-label="Hand-off bar">
              {actionItems.length > 0 && <><span><RollingNumber value={actionItems.length} /> open {actionItems.length === 1 ? "to-do" : "to-dos"}</span><Button size="sm" onClick={handOff} disabled={workspace.current !== ctx?.workspace} title="Opens the Agent with these to-dos written in its box. Nothing is sent until you send it.">Give to the Agent</Button></>}
              {boardSend.start && noteTasks.unsent > 0 && <Button size="sm" onClick={(e: MouseEvent) => boardSend.start?.(e.currentTarget as HTMLElement)} title="Choose which to-dos become tasks, for whom and by when">Add to Board…</Button>}
              {ticked && <TickedMenu key={ticked} noteId={ticked} text={draft} onChange={(id, before, after, said, words) => { const done = changeWithUndo(id, before, after, said, words); again.changed(id, before, after); return done; }} onGo={going?.begun ? undefined : going?.go} />}
              {going?.begun && !previewing && <Button size="sm" class="go-on" icon="play" onClick={going.go}>{going.label}</Button>}
            </div>
          )}
          {again.line}
          {/* Copying a title to paste on Board is for where Board cannot be added to from here. */}
          {boardSend.here === false && taskTitleCopy}
          {sharedChanges}
          <MissedNotice missed={comments?.missed ?? null} />
          <MissedNotice missed={reads?.missed ?? null} />
          {reads && sel.kind === "note" && <AskedLine key={sel.id} reads={reads} announce={announce} toText={() => (taRef.current ?? previewRef.current)?.focus({ preventScroll: true })} />}
          <MissedNotice missed={who?.missed ?? null} />
          {who && sel.kind === "note" && !previewing && <YourTodos key={sel.id} mine={who.mine} show={who.show} taRef={taRef} />}
          <HistoryPanel history={history} workspace={workspace} />
          {!previewing && current && runKind && (
            <RunBlock key={`${workspace.current}:${current.id}`} kind={runKind} noteId={current.id} text={draft} shared={team} />
          )}
          {previewing ? (
            history.shared ? <SharedVersion key={previewing.id} version={previewing} draft={draft} drawn={mode === "preview"} fixed={locked || readOnly || !!conflict} onInput={onInput} announce={announce} /> :
            // In Preview an earlier version is drawn like the note it is compared with, not as its Markdown.
            <div class={`body rev-preview${mode === "preview" ? " drawn" : ""}`} role="document" aria-label={`Earlier version: ${previewing.title}`} tabIndex={0}>{mode === "preview" ? <Markdown note text={previewing.text} readOnly pictures={pictures.draw} /> : previewing.text}</div>
          ) : (
            <>
            <BatonReviewSlot baton={baton} draft={draft} />
            {rewindLook && sel.kind === "note" && sel.id === rewindLook.noteId && (
              <RewindLookPanel look={rewindLook} note={current ? { text: draft, updatedAt: current.updatedAt, saved: draft === current.text } : undefined}
                loadVersions={(id) => api.revisions(id)} onHide={onHideRewind} />
            )}
            {conflict && sel.kind === "note" && conflict.id === sel.id && <ConflictBanner conflict={conflict} onChoose={(c) => void settle(c, conflict)} error={conflictErr} readOnly={readOnly} />}
            {stainHere && !conflict && !(baton.batonShown && baton.batonReview) && <p class="stain-here" title="The Agent wrote these here from web pages. Switch to Preview to see each one.">{stainHere}</p>}
            {found && writable && <FoundMarks key={found.times} query={found.query} line={found.line} draft={draft} mode={mode} off={!!find && find.open > 0} onOver={onFoundOver} taRef={taRef} previewRef={previewRef} />}
            {find && find.open > 0 && <FindBar find={find} taRef={taRef} previewRef={previewRef} mode={mode} draft={draft} text={previewDraft} fixed={locked || readOnly || !!conflict} composition={composition} />}
            {current && <NoteTop note={current} look={look} />}
            <div class={`note-and-comments${comments?.shown ? " open" : ""}`}>
            <div class={`panes mode-${mode}`} data-mini-region="editor/body" data-mini-region-label="Note text">
              {showWrite && <textarea ref={taRef} class="body" aria-label="Note text" aria-keyshortcuts="Alt+Shift+ArrowUp Alt+Shift+ArrowDown" value={draft} disabled={locked} readOnly={readOnly} aria-readonly={readOnly ? "true" : undefined} placeholder="Start writing. The first line becomes the title, and [] starts a to-do." spellcheck onClick={openLinkInWrite}
                onCompositionStart={e => {
                  if (readOnlyRef.current) return;
                  composition.current = e.currentTarget;
                  window.clearTimeout(timer.current);
                }}
                onCompositionEnd={e => {
                  if (composition.current !== e.currentTarget) return;
                  composition.current = null;
                  if (!readOnlyRef.current) { baton.batonTyped(); onInput(e.currentTarget.value); }
                  else { pending.current = e.currentTarget.value; setDraft(e.currentTarget.value); }
                }}
                onInput={e => { if (!readOnlyRef.current) { baton.batonTyped(); onInput(e.currentTarget.value); } }} onFocus={() => setFocused(true)} onBlur={(e) => { const t = e.target as HTMLTextAreaElement; const o = selRef.current; quoteCaret.current = o.kind === "note" ? { noteId: o.id, at: t.selectionEnd, text: t.value } : null; setFocused(false); void flush(); }} />}
              {showWrite && <LineRoom taRef={taRef} blocked={locked || readOnly || !!conflict} />}
              {showWrite && liveMarks && <LiveMarks key={`${shown.current.visit} ${calm.type}`} taRef={taRef} notes={notes} hasNote={hasNote} />}
              {showWrite && <QuickInsert adds={quickInsert} mates={who?.mates} taRef={taRef} notes={notes} noteId={sel.kind === "note" ? sel.id : null} blocked={locked || readOnly || !!conflict} onSource={gather.start} onDraw={pictures.startDrawing} onRecord={pictures.startRecording} onTeamRecord={records.start} />}
              {showWrite && who?.given && <GivingEar taRef={taRef} given={who.given} mates={who.mates} noteId={sel.kind === "note" ? sel.id : null} draft={draft} />}
              {showWrite && <ListKeys taRef={taRef} blocked={locked || readOnly || !!conflict} />}
              {showWrite && <TickKeys taRef={taRef} blocked={locked || readOnly || !!conflict} />}
              {showWrite && <RichPaste taRef={taRef} blocked={locked || readOnly || !!conflict} />}
              {showWrite && noteTables && <TableBar taRef={taRef} text={draft} noteId={sel.kind === "note" ? sel.id : null} blocked={locked || readOnly || !!conflict} onMakeApp={makeAppTable} />}
              {showWrite && format && <FormatBar taRef={taRef} text={draft} notes={notes} noteId={sel.kind === "note" ? sel.id : null} blocked={locked || readOnly || !!conflict} more={atWords} away={reword.busy} onComment={canComment && !forWords.length ? () => comments?.start() : undefined} onSuggest={canComment && !forWords.length ? () => comments?.suggest() : undefined} />}
              {showWrite && !format && forWords.length > 0 && <WordsBar key={shown.current.visit} taRef={taRef} text={draft} blocked={locked || readOnly || !!conflict} away={reword.busy} more={atWords} />}
              {reword.view}
              {showWrite && <SourceBar taRef={taRef} text={draft} noteId={sel.kind === "note" ? sel.id : null} onOpen={code.open} />}
              {showPreview && (
                <div ref={previewRef} class={`preview${showWrite ? "" : " solo"}`} role="document" aria-label="Note preview" tabIndex={0}>
                  <LiveWindowsContext.Provider value={liveWindows ?? NO_WINDOWS}>
                  <RecordCardsContext.Provider value={records.cards}>
                  <LiveParts.Provider value={partsView}>
                    <Markdown note text={previewDraft} onToggleTask={writable && !locked && !readOnly && previewDraft === draft ? toggleTask : undefined} onWikiLink={followLink} onTag={pickTag} hasNote={hasNote} onLink={openWebLink} onSource={code.open} code={code.cards} onFile={openFile} onApp={openApp} readOnly={locked || readOnly} lineEnd={noteTasks.lineEnd} stain={stainMarks?.length ? stainMarks : undefined} table={readingTable} pictures={pictures.draw} folds={folds.view} part={drawLine} block={liveWindows ? liveWindowBlock : undefined} names={who?.mates.length ? faces : undefined} onChangeLine={writable && !locked && !readOnly && !conflict ? changeLine : undefined} />
                  </LiveParts.Provider>
                  </RecordCardsContext.Provider>
                  </LiveWindowsContext.Provider>
                </div>
              )}
              {calm.view}
              {aloud.view}
              {templates.line}
              <OutlineColumn outline={outlineShown} />
              {gather.column}
              {support.column}
              {pictures.drop}
              {pictures.recording}
              {comments && <CommentMarks comments={comments} draft={draft} text={previewDraft} mode={mode} taRef={taRef} previewRef={previewRef} />}
              {comments && sel.kind === "note" && !conflict && <CommentBubble comments={comments} taRef={taRef} noteId={sel.id} mode={mode} inBar={showWrite && (format || forWords.length > 0) && !locked && !readOnly} />}
            </div>
            {comments?.shown && <CommentsPanel comments={comments} taRef={taRef} previewRef={previewRef} />}
            </div>
            {templates.blanks}
            {pictures.strip}
            {parts.strip}
            {moveWords.strip}
            {records.picker}
            </>
          )}
          {!previewing && backlinks.length > 0 && (
            <nav class="backlinks" aria-label="Linked from" data-mini-region="editor/backlinks" data-mini-region-label="Backlinks">
              <span class="backlinks-label"><Icon name="link" size={11} /> Linked from</span>
              {backlinks.map((n) => <Chip key={n.id} class="backlink" title={`Open “${n.title}”`} onClick={() => void openLinked(n.id)}>{n.title}</Chip>)}
            </nav>
          )}
          {related && !previewing && sel.kind === "note" && <RelatedNotes id={sel.id} text={previewDraft} draft={draft} notes={notes} taRef={taRef} composition={composition} fixed={locked || readOnly || !!conflict} onInput={onInput} openNote={openNote} />}
          {!previewing && templates.offer}
          {failCard && (
            <div class="notes-save-fail" data-failure={failCard.kind}>
              <ErrorCard title={failCard.title} happened={failCard.happened} safe={failCard.safe} todo={failCard.todo}
                details={failCard.details} level={2} focusAction
                action={failCard.action === "retry" ? { label: "Try again", icon: "refresh", onClick: saveAgain }
                  : failCard.action === "copy" ? { label: "Copy the text", icon: "copy", onClick: () => void copy().then((ok) => { if (ok) announce("Copied the text."); }) }
                  : undefined} />
            </div>
          )}
          {/* The words and the save state change with every pause in typing, so the bar is read when asked for and the line under it speaks. */}
          <span class="sr-only" role="status">{saveWords}</span>
          <div class="foot" data-mini-region="editor/status-bar" data-mini-region-label="Status bar">
            {save === "saving" && <><Spinner color="currentColor" /> Saving…</>}
            {(blank || (sel.kind === "new" && save === "idle" && pending.current === null)) && <>Saves as you type</>}
            {save === "saved" && !previewing && !blank && <span class="saved" title={current && datesOf(current)}><Icon name="check" size={11} /> Saved</span>}
            {save === "error" && (failCard ? <span class="err">Not saved</span>
              : <span class="err">{checkSavedNote ? saveErr : `Not saved: ${saveErr}`} <button type="button" class="btn sm" onClick={checkSavedNote ?? saveAgain}>{checkSavedNote ? "Check saved note" : "Retry"}</button></span>)}
            {previewing && <><Icon name="history" size={11} /> Previewing a version from {agoLow(previewing.at)} · read only</>}
            {save === "unsaved" && <>Unsaved changes</>}
            {save === "stored" && <>Stored text matches your draft</>}
            {!previewing && save === "idle" && current && <span class="edited" title={datesOf(current)}>Edited {agoLow(current.updatedAt)}</span>}
            {!previewing && !room && !team && sel.kind === "note" && <CameFrom noteId={sel.id} />}
            {!previewing && !room && !team && writable && sel.kind === "note" && <FactsButton noteId={sel.id} text={draft} fixed={locked || readOnly || !!conflict} onChange={(id, before, after, said, back) => { changeWithUndo(id, before, after, said, { back }); }} />}
            {!previewing && <OnBoardsChip on={onBoards} />}
            {!previewing && <WentTo went={wentTo.went} />}
            {!previewing && noteTasks.foot}
            <span style={{ flex: 1 }} />
            {folds.count > 0 && <button type="button" class="btn sm ghost" onClick={() => { folds.openAll(); previewRef.current?.focus({ preventScroll: true }); }}>{folds.count === 1 ? "1 folded part" : `${folds.count} folded parts`}: unfold all</button>}
            {agentsOnlyRead(current) && <span class="agents-read" title="Agents can only read. Only you can change this note. Change this under More."><Icon name="lock" size={11} /><span class="agents-words">Agents can only read</span></span>}
            {reads && !previewing && <ReadCount reads={reads} onOpen={() => setReadsOpen("who")} />}
            {comments && !previewing && <CommentCount comments={comments} />}
            <WordsCount note={key} words={previewing?.words ?? wordsCount} taRef={taRef} previewRef={previewRef} still={!!previewing} />
          </div>
        </>
      )}
      {reads && readsOpen === "who" && <WhoRead reads={reads} announce={announce} onAsk={() => setReadsOpen("ask")} onClose={() => setReadsOpen(null)} />}
      {reads && readsOpen === "ask" && <AskSheet reads={reads} title={draftTitle || "Untitled"} announce={announce} onClose={() => { setReadsOpen(null); setTimeout(focusMore, 0); }} />}
      {templates.sheets}
      {present.view}
      {pictures.large}
    </section>
  );
}
