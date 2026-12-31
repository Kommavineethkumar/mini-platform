import { Fragment, type JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { EditorState, Text, TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { accessHeard, accessSays } from "@mini/sdk/access";
import { type FsEntry, mini } from "@mini/sdk";
import { kinSourceOf } from "@mini/types";
import { Banner, Button, Dialog, Empty, ErrorCard, ErrorNote, Field, focusOrFirstKey, Icon, IconButton, fileNameProblem, formatShortcut, usesCrlf, useUnsaved, platformKind, inShell, Kbd, MenuItem, MenuSep, Popover, Segmented, Spinner, Toolbar, ToolbarButton, useKeepClear, useLeaving, useListMotion, useScrollEdges, Tile } from "@mini/kit";
import { answerSelection, SEND_TO, selectedMarkdown, sendTo } from "@mini/sdk/sendTo";
import { TASK_LINK_ICON, TASK_LINK_LABEL } from "@mini/sdk/taskLink";
import { fileRequest, fileToTask } from "./sendTo";
import { ASK_KINDS, askIntent, askPrompt, lineRange, selectionOf, type AskKind, type CodeSelection } from "./ask";
import { checkpointShown, collapse, diffLines, diffStats, diskShown, lineChanges, parseUnified, type DiffRow } from "./diff";
import { DraftSaver, DraftStore, browserStorage } from "./drafts";
import { premendedOn, usePremended } from "./premended";
import { noteSaved } from "./saved";
import { saveFailureCard, saveFailureKind, type SaveFailureCard } from "./saveFailure";
import { savedWords, toSave } from "./saveAll";
import { diskUnread } from "./diskUnread";
import { baseRevision, HostDraftStore } from "./hostDrafts";
import { CORE_FAILED, EditorCoreError, loadEditorCore, loadedEditorCore, type EditorCore } from "./editorCoreLazy";
import { fileIcon } from "./fileIcon";
import { FileName } from "./fileName";
import { tickIn, usePreviewLinks } from "./usePreviewLinks";
import { usePreviewPlace } from "./previewPlace";
import { explain, fsx, indexFiles, isNoWorkspace, isNotText, isTemporaryFolderRead, sortEntries, walkFiles } from "./files";
import { Flights } from "./flights";
import { loadLang } from "./lang";
import { useLabSwitch } from "./labSwitch";
import { LazyLinesPanel, useLines } from "./lines/useLines";
import { LazyParts } from "./parts/LazyParts";
import { followSet, watchFolders } from "./liveWatch";
import { lazyModule } from "./lazy";
import { isFullPath } from "@mini/kit/src/workspacePath";
import { askForFolder, lookForFolder } from "@mini/sdk/workspaceFolder";
import { fileToOpen, openPath } from "./openPath";
import { inside, moveToTrash, PUT_BACK, putBack, rowBeside, type Trashed, type TrashView } from "./trash/trash";
import { type Lang, MAX_OPEN_BYTES, basename, dirname, extname, fileUrlPath, folderHints, isMarkdownPath, join, kindLabel, langOf, looksBinary, relPath, toHostPath, wrapsLines, langNamed } from "./paths";
import { Reviews, parseReview, wrongProject, type Review } from "./review";
import { GHOST_REDRAW_MS, ghostDraw, ghostDrawnText } from "./rewindGhost";
import type { ResultTarget, SearchOptions } from "./search";
import { SessionStore, toSession } from "./session";
import { useFileList, useListSlides } from "./fileList";
import { Leaves, useFileShown, useSavedTick } from "./motion";
import { lastFirst, type RecentFile, RecentStore } from "./recent";
import { type LeftAt, LeftStore } from "./leftAt";
import { askMark, LastWorkStore } from "./lastWork";
import { spotNow, spotOf } from "./sameLine";
import { WelcomeFiles } from "./WelcomeFiles";
import { DeskRow, nothingOpenIn, TabTile, TabWords, withProject } from "./desk/DeskViews";
import { useDesks } from "./desk/useDesks";
import { useFinding } from "./desk/useFinding";
import { TwinActs, twinChoices, TwinMenuView, TwinPlace, TwinRow, TwinSides } from "./desk/TwinViews";
import { type TwinBase, twinBase, useTwins } from "./desk/useTwins";
import { useSetup } from "./desk/useSetup";
import { newFileIn } from "./desk/treeHome";
import { TreeHomeGone, TreeHomeHead } from "./desk/TreeHomeViews";
import { useTreeHome } from "./desk/useTreeHome";
import { useCodeHelp } from "./code/useCodeHelp";
import { CodingOffer } from "./coding/CodingOffer";
import { COMMENT_KEY, useComments } from "./comments/useComments";
import type { Base, Change } from "./looks/model";
import { useTogether } from "./together/useTogether";
import type { FindMemory } from "./findMemory";
import { pathWithLine, useNeighbours } from "./handOff";
import { PathRows } from "./PathRows";
import { ChangeCount, ChangesCard } from "./changes/ChangesCard";
import { useChanges } from "./changes/useChanges";
import { useGitChanges } from "./gitchanges/useGitChanges";
import { type ChangedFile, lineNow, nextFile } from "./gitchanges/files";
import { askedPaths, changesToShow } from "./gitchanges/showChanges";
import { useSince } from "./since/useSince";
import { SelectionToTerminal, commandIn, putSelected, usePageCommands } from "./commandsout/CommandsOut";
import { findAsked } from "./commandsout/findAsked";
import type { RenderOptions } from "./markdown";
import { FoldedRows, Rare } from "@mini/kit/src/foldedRows";
import { TextMarkButtons } from "./TextMarkButtons";
import { countSelection, countWords, linesLabel, selectionLabel, type SelectionCount, wordsLabel } from "./counts";
import { autosaveOn, wrapLinesOn } from "./settings";
import { AUTOSAVE_PAUSE_MS, Autosaver, autosaveHold } from "./autosave";
import { FORMAT_JSON_ONLY, canFormat, formatText } from "./format";
import { gravityLab, lightPlace, placeLights } from "./placeLight";
import { stainLab, stainLineOf, type StainMark } from "./stainMarks";
import { numbersMasked } from "./stainNumber";
import { useGravityPlace } from "./placePane";
import { useGravityFront } from "./gravityFront";
import { frontNow, useFrontLink } from "./frontLink";
import { CameInPane, MissingSettings, useCameIn } from "./camein/useCameIn";
import { openSiteBeside, useLocalSite } from "./localSite";
import { kinMoves, madeMoved, movedPath, placesMoved, type KinMove } from "./kinMoves";
import { foldersOf, moveKeys, renameProblem } from "./rename";
import { MoveDialog } from "./MoveDialog";
import { RenameDialog } from "./RenameDialog";
import { type ClosedFile, ClosedFiles, putAt } from "./closed";
import { CLOSE_FILE, fileRows } from "./openRows";
import { type FileEntry, type FileSpot, type MadeFile, type MorePlaceState, OpenedFrom, type Places, type PinStatus, MAX_MORE_PLACES, UNDO_PLACE, addMorePlace, forgetMorePlace, loadPlaces, madeKey, morePlaceStates, pinnable, placeStateOf, readMade, resolveSpot, restoreMorePlace, sameSpot, sidebarEntries, spotAt, spotNote, undoPin, updatePlaces, withFork, withPin, withoutFork, withoutMade, withoutPin, withoutSpot } from "./place";
import { type DirState, Tree } from "./Tree";
import { useKeepFocus, useTabRow } from "./keyboard";
import { movedTo, useTabMoves } from "./tabMoves";
import { copyPath, draftPath as nameFor, makeEditorDuplicate, type DuplicateDeps } from "./duplicate";
import { notReached, whenBack } from "@mini/kit/src/whenBack";
import { bytesOf, isOldText, LOOK_BYTES, oldText } from "./oldText";
import { createSeamFollow, editorCite, editorQuoteRefusal, editorSeamRefusal, FileRefs, landSeams, parseSeamQuote, placeQuote, placeSeams, quoteStyleOf, SEAM_CITE, SEAM_QUOTE, SEAM_SOURCE, SEAM_UNDO, SEAM_UPDATE, seamTarget, sourceChangedSeam, sourceSeams, swapChange, undoChange } from "./seams";
import { SEAM_TAKE_MAX } from "@mini/types/seam";
import type { AddOnMenuItem } from "@mini/types/extensionPoints";
import type { SincePass } from "@mini/sdk/since-pass";
import { answerOf, COMMAND_POINT, inputFor, placed, ROWS_INLINE, rowsNow } from "./addOns";
import { INK_AT, INK_CUT, INK_PICK, INK_UNCUT, makeEditorInk } from "./ink";
import { BarDryRunView, useBarDryRun, type KeptSource } from "./BarDryRun";
import { dryTabMark } from "./barPreview";
import { useBarFill } from "./barFill";
import { readKept, sweepKept, undoKey } from "./undo";
import { useGridMode } from "./grid/link";
import { LazyGrid } from "./grid/LazyGrid";
import { GridStatus } from "./grid/GridStatus";
import { endingsForSave, isGridPath, keepLineEndings } from "./grid/eol";
import { useOutline } from "./outline/useOutline";
import { useLogs } from "./logs/useLogs";
import { useDatabase } from "./database/useDatabase";
import { labSwitchOn } from "./labSwitch";
import { fileMarks, marksTeller, type MarksTeller } from "./placeMarks";
import { useBeside } from "./beside/useBeside";
import { useCodeMap } from "./codemap/useCodeMap";
import { FileMenu, useFileMenu } from "./twofiles/FileMenu";
import { useTwoFiles } from "./twofiles/useTwoFiles";
import { ProblemCount } from "./problems/ProblemCount";
import { useProblems } from "./problems/useProblems";
import { useScripts } from "./scripts/useScripts";
import { LastRunStatus } from "./runerrors/LastRunStatus";
import { useRunErrors } from "./runerrors/useRunErrors";
import { LINES_BACK, SEE_KEY } from "./seevalue/key";
import { useSeeValue } from "./seevalue/useSeeValue";
import { SiteStatus } from "./site/SiteStatus";
import { useSite } from "./site/useSite";
import { PlacesStatus } from "./pasted/PlacesStatus";
import { useCheckDone } from "./pasted/useCheckDone";
import { placesToOpen, usePlaces } from "./pasted/usePlaces";
import { useReplaceFiles } from "./replace/useReplaceFiles";
import { backKey, forwardKey, useTrail } from "./trail/useTrail";
import { useFromPage } from "./frompage/useFromPage";
import { useLeftOff } from "./leftoff/useLeftOff";
import { BranchLine } from "./branchfiles/BranchLine";
import { BranchMenu } from "./branchfiles/BranchMenu";
import { useBranchFiles } from "./branchfiles/useBranchFiles";
import type { Indent } from "./indent/detect";
import { useSetAside } from "./setaside/useSetAside";
import { ConflictStatus } from "./conflicts/ConflictStatus";
import { useClash, useConflicts } from "./conflicts/useConflicts";
import { useGuides } from "./guides/useGuides";
import { useWriting } from "./writing/useWriting";
import { isPicture, isSvg } from "./pictures/model";
import { usePictures } from "./pictures/usePictures";
import { READING_KEY, useCodeLook } from "./codelook/useCodeLook";
import { COLOUR_KEY, useColours } from "./colours/useColours";
import { useIndent } from "./indent/useIndent";
import { useSayEdit } from "./sayedit/useSayEdit";
import { BranchCount } from "./commit/BranchCount";
import { useRepoHere } from "./repos/useRepoHere";
import { type CommitView, useCommit } from "./commit/useCommit";
import { RunStatus } from "./run/RunStatus";
import { type Run, useRun } from "./run/useRun";
import { TASK_KEY, useTask } from "./tasks/useTask";
import { TODOS_KEY, useTodos } from "./todos/useTodos";
import { NameActions, NamesBack, NamesPanel } from "./names/NamesViews";
import { type Names, useNames } from "./names/useNames";
import { NEAR_KEY, nearWords, useNearTests } from "./neartests/useNearTests";
import { STORY_KEY, useStory } from "./linestory/useStory";
import { PathBar } from "./wayfinding/PathBar";
import { BOOKMARK_KEY, BOOKMARKS_KEY, useWayfinding } from "./wayfinding/useWayfinding";
import { lightLines, useCodeNotes } from "./codenotes/useCodeNotes";
import { afterComeBack, cameBack, FOLDER_CAP, folderTakenBanner, folderTakenLine, type AccessWord, type Held, libraryTarget, nextTaken, STORAGE_CAP, storageTakenLine } from "./accessTaken";

const LazyLookSheet = lazyModule(() => import("./codelook/LookSheet").then((m) => m.LookSheet));
const LazyFilePicture = lazyModule(() => import("./pictures/PictureView").then((m) => m.FilePicture));
const LazySvgPicture = lazyModule(() => import("./pictures/PictureView").then((m) => m.SvgPicture));
const LazyDiskCompare = lazyModule(() => import("./DiskCompare").then((m) => m.DiskCompare));
const LazyDiffView = lazyModule(() => import("./DiffView").then((m) => m.DiffView));
/** The same file in another project (Labs, ./desk): loads the first time the two are compared. */
const LazyTwinDiff = lazyModule(() => import("./desk/TwinDiff").then((m) => m.TwinDiff));
/** How the projects are set up, side by side (Labs, ./desk). */
const LazySetupGrid = lazyModule(() => import("./desk/SetupGrid").then((m) => m.SetupGrid));
const LazyFindInFiles = lazyModule(() => import("./FindInFiles").then((m) => m.FindInFiles));
const LazyQuickOpen = lazyModule(() => import("./QuickOpen").then((m) => m.QuickOpen));
const LazyPlacesPanel = lazyModule(() => import("./pasted/PlacesPanel").then((m) => m.PlacesPanel));
const LazyReviewPanel = lazyModule(() => import("./ReviewPanel").then((m) => m.ReviewPanel));
/** Changes since your last commit (Labs, ./gitchanges): the panel, and the file against that commit under Diff. */
const LazyChangedFiles = lazyModule(() => import("./gitchanges/ChangedFiles").then((m) => m.ChangedFiles));
const LazyCommitDiff = lazyModule(() => import("./gitchanges/CommitDiff").then((m) => m.CommitDiff));
const LazyReviewPane = lazyModule(() => import("./gitchanges/ReviewPane").then((m) => m.ReviewPane));
/** The files that changed since a command last passed (./since), handed over by Terminal. */
const LazySincePane = lazyModule(() => import("./since/SincePane").then((m) => m.SincePane));
const LazyEarlierVersions = lazyModule(() => import("./gitchanges/EarlierVersions").then((m) => m.EarlierVersions));
/** Write beside the preview (Labs, ./beside): loads the first time Both shows. */
const LazyBesidePane = lazyModule(() => import("./beside/BesidePane").then((m) => m.BesidePane));
/** Comments on a line (Labs, ./comments): loads with its switch, in a team workspace or project. */
const LazyCommentsPanel = lazyModule(() => import("./comments/Comments").then((m) => m.CommentsPanel));
const LazyCommentCount = lazyModule(() => import("./comments/Comments").then((m) => m.CommentCount));
/** Changes teammates should look at (the same switch, ./looks): one over the text, and the question before one is shared. */
const LazyChangePane = lazyModule(() => import("./looks/ChangePane").then((m) => m.ChangePane));
const LazyAskToLook = lazyModule(() => import("./looks/AskDialog").then((m) => m.AskDialog));
const LazyCommentPeople = lazyModule(() => import("./comments/Comments").then((m) => m.CommentPeople));
const LazyTogetherBar = lazyModule(() => import("./together/Together").then((m) => m.TogetherBar));
const LazyTogetherDialog = lazyModule(() => import("./together/Together").then((m) => m.TogetherDialog));
const LazyTogetherWelcome = lazyModule(() => import("./together/Together").then((m) => m.TogetherWelcome));
/** Keep a second file in view (Labs, ./twofiles): loads the first time a file is kept beside. */
const LazySecondFile = lazyModule(() => import("./twofiles/SecondFile").then((m) => m.SecondFile));
/** Read JSON as an outline (Labs, ./outline): loads the first time Outline shows. */
const LazyOutlinePane = lazyModule(() => import("./outline/OutlinePane").then((m) => m.OutlinePane));
/** Read a log file (Labs, ./logs): loads the first time a log shows. */
const LazyLogPane = lazyModule(() => import("./logs/LogPane").then((m) => m.LogPane));
/** Look inside a database file (Labs, ./database): loads the first time one shows. */
const LazyDatabasePane = lazyModule(() => import("./database/DatabasePane").then((m) => m.DatabasePane));
/** The Editor's keys (./keys), listed from More. */
const LazyMapSheet = lazyModule(() => import("./codemap/MapSheet").then((m) => m.MapSheet));
const LazyShortcuts = lazyModule(() => import("./keys/ShortcutsDialog").then((m) => m.ShortcutsDialog));
/** Review and commit (Labs, ./commit): loads the first time Changes opens. */
const LazySetAsideDialogs = lazyModule(() => import("./setaside/SetAsideDialogs").then((m) => m.SetAsideDialogs));
const LazyChangesView = lazyModule(() => import("./commit/ChangesView").then((m) => m.ChangesView));
/** Run and fix (Labs, ./run): the list to pick from and the results load with the first press. */
const LazyRunPicker = lazyModule(() => import("./run/RunPicker").then((m) => m.RunPicker));
/** From a file to its tests (./neartests): the short list when several fit, loaded with the first one. */
const LazyNearPanel = lazyModule(() => import("./neartests/NearPanel").then((m) => m.NearPanel));
const LazyRunResults = lazyModule(() => import("./run/RunViews").then((m) => m.RunResults));
/** From a part of a page to its code (./frompage): loads when a part arrives from the Browser. */
const LazySaved = lazyModule(() => import("./site/SavedCard").then((m) => m.SavedCard));
const LazyFromPage = lazyModule(() => import("./frompage/FromPageCard").then((m) => m.FromPageCard));
/** The code of a task (Labs, ./tasks): loads with its switch. */
const LazyTaskChip = lazyModule(() => import("./tasks/TaskChip").then((m) => m.TaskChip));
const LazyStoryCard = lazyModule(() => import("./linestory/StoryCard").then((m) => m.StoryCard));
const LazyTodosViews = lazyModule(() => import("./todos/TodosViews").then((m) => m.TodosViews));
const LazyTaskViews = lazyModule(() => import("./tasks/TaskViews").then((m) => m.TaskViews));
/** Every bookmark, by file (./wayfinding): loads the first time the list opens. */
const LazyBookmarks = lazyModule(() => import("./wayfinding/BookmarksPanel").then((m) => m.BookmarksPanel));
/** Where you left off in the code (Labs, ./leftoff): loads when there is something to say. */
const LazyLeftOff = lazyModule(() => import("./leftoff/LeftOffCard").then((m) => m.LeftOffCard));
/** The Markdown renderer serves only Preview and agent answers, so it loads with the first Markdown tab or question, not with the editor. */
const LazyMarkdown = lazyModule<{ text: string; onLink: (href: string) => void; /** The page of a file: its links to other files work, and its tasks can be ticked. */ page?: { file: (href: string) => void; tick: (line: number, checked: boolean, box: HTMLInputElement) => void; /** What stands beside its code. */ block?: RenderOptions["block"] }; stain?: readonly StainMark[] }>(() => import("./markdown").then((m) => function Markdown({ text, onLink, page, stain }) {
  const link = useRef(onLink);
  link.current = onLink;
  const acts = useRef(page), used = !!page, block = page?.block;
  acts.current = page;
  return <>{useMemo(() => m.renderMarkdown(text, {
    onLink: (href) => link.current(href), ...(stain ? { stain } : {}),
    ...(used ? { lines: true, onFile: (href: string) => acts.current?.file(href), onTick: (line: number, checked: boolean, box: HTMLInputElement) => acts.current?.tick(line, checked, box), ...(block ? { block } : {}) } : {}),
  }), [text, stain, used, block])}</>;
}));
interface CursorPosition { line: number; col: number; sel?: SelectionCount | null; lines?: number; /** Only of a file that is prose. */ words?: number }
interface CursorTracker {
  current: CursorPosition;
  set(line: number, col: number): boolean;
  /** What is selected, for the status bar; null when nothing is. Does not count as a cursor move. */
  select(sel: SelectionCount | null): void;
  /** How many lines the open file has, for the status bar. */
  total(lines: number): void;
  /** How many words a file of prose has; undefined for code. */
  words(words: number | undefined): void;
  subscribe(fn: (pos: CursorPosition) => void): () => void;
}

function createCursorTracker(): CursorTracker {
  let current: CursorPosition = { line: 1, col: 1 };
  const listeners = new Set<(pos: CursorPosition) => void>();
  return {
    get current() { return current; },
    set(line: number, col: number) {
      if (current.line === line && current.col === col) return false;
      current = { ...current, line, col };
      for (const fn of listeners) fn(current);
      return true;
    },
    select(sel) {
      const was = current.sel ?? null;
      if (was === sel || (was && sel && was.words === sel.words && was.chars === sel.chars)) return;
      current = { ...current, sel };
      for (const fn of listeners) fn(current);
    },
    total(lines) {
      if (current.lines === lines) return;
      current = { ...current, lines };
      for (const fn of listeners) fn(current);
    },
    words(words) {
      if (current.words === words) return;
      current = { ...current, words };
      for (const fn of listeners) fn(current);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}

/** Why this computer would refuse a new file at this path (a `:` or a name such as `aux` on Windows), or undefined. */
const nameRefused = (rel: string): string | undefined => rel.split("/").map((part) => fileNameProblem(part, platformKind())).find((x) => x !== null) ?? undefined;

/** Leaf status-bar indicator: updates on cursor movement without re-rendering App or Tree. */
function CursorPos({ tracker }: { tracker: CursorTracker }) {
  const [pos, setPos] = useState<CursorPosition>(() => tracker.current);
  useEffect(() => {
    setPos(tracker.current);
    return tracker.subscribe(setPos);
  }, [tracker]);
  return <>
    <span class="sb num">Ln {pos.line}, Col {pos.col}</span>
    {pos.lines !== undefined && <span class="sb num lines">{linesLabel(pos.lines)}</span>}
    {pos.words !== undefined && <span class="sb num lines">{wordsLabel(pos.words)}</span>}
    {pos.sel && <span class="sb sel">{selectionLabel(pos.sel)}</span>}
  </>;
}

/** Mini did not answer at all: that says nothing of the file. */
const noAnswer = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === "network_error";
interface Tab { path: string; name: string; lang: Lang; dirty: boolean; mtime: number; kind: "text" | "binary" | "large"; note?: string; /** Text, but not UTF-8 (oldText.ts): a copy of it can be opened. */ old?: boolean; external?: boolean; /** With `external`: the edits began from another text than the one last read from the disk, so that one being there still is no answer. */ apart?: boolean; /** Recovered without a readable disk version. */ unavailable?: boolean; /** Moved or deleted outside the Editor while its edits were not saved, or found so by a Save. */ missing?: boolean; /** The same for a file with no edits, seen in passing: only the status bar says it. */ gone?: boolean; /** When the restored draft was written (ms), while its banner shows. */ restored?: number; draft?: boolean; sourceUrl?: string; /** A teammate's text this person joined (Labs, ./together): a draft that is never saved by itself. */ live?: boolean; /** The name to offer when a draft is saved. */ saveAs?: string }
/** `top`: the first line on screen, for going back to how the file was left; without it the line lands in the middle. */
type Pos = { line?: number; column?: number; top?: number; /** Back or forward (./trail): not a jump of its own. */ quiet?: boolean };
type Mode = "edit" | "preview" | "diff";
/** What the file's place shows: a mode, or in place of Edit the grid of a .csv or .tsv (Labs, grid/link.ts) the outline of a JSON file (Labs, ./outline) the lines of a log (Labs, ./logs) or the tables of a database (Labs, ./database). */
type Shown = Mode | "table" | "outline" | "log" | "database";
class ReviewLeft extends Error {}
type CheckpointDiff = { path: string } & ({ loading: true } | { error: string } | { none: true } | { rows: DiffRow[]; note?: string; label: string });

/** host.fs times as milliseconds, whichever unit the host reports. */
const toMs = (t: number): number => (t > 0 && t < 1e11 ? t * 1000 : t);
const clock = (at: number): string => new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const wholeNumber = (v: unknown): number | undefined => { const n = typeof v === "string" ? Number(v) : v; return typeof n === "number" && Number.isFinite(n) && n >= 1 ? Math.floor(n) : undefined; };
const WALK_TTL_MS = 30_000;
/** The button on the line that says a file was closed without saving; the shell sends it back as `toast.action`. */
const BRING_BACK = "Bring back";
/** The same, on the line that says a file was renamed. */
const UNDO_RENAME = "Undo";
/** The same, on the line that says the edits not saved were taken out. */
/** Files with unsaved edits brought back at the start beside the remembered tabs. */
const MOST_LEFT = 20, /** and how many are looked at for them */ MOST_READ = 200, LEFT_MS = 30 * 86_400_000;
const EDITS_BACK = "Bring edits back";
/** How many recent files the welcome screen lists. */
const WELCOME_RECENT = 5;
/** Selections longer than this (in UTF-16 units) show their length only. */
const SELECTION_COUNT_MAX = 500_000;
/** Shown again after less than this, the folder listings are left as they are; the open files are checked either way. */
const RELIST_AFTER_PARKED_MS = 8_000;
/** Quiet time after the last watched change before the open files are looked at. */
const WATCH_SETTLE_MS = 300;
/** What stands in the place of a file whose text can't be edited here. */
const tooLarge = (size: number): Partial<Tab> => ({ kind: "large", note: `${(size / 1048576).toFixed(1)} MB is too large to edit here (limit ${MAX_OPEN_BYTES / 1048576} MB).` });
const notText = (text: string | null): Partial<Tab> => ({ kind: "binary", note: text?.startsWith("%PDF-") ? "This is a PDF, and the Editor shows only text." : "This looks like a binary file, so it is not shown." });
const OLD_TEXT: Partial<Tab> = { kind: "binary", old: true, note: "This text is in an older form, so it can’t be edited here. A copy of it can." };
/** Whether a file that is not UTF-8 is a text from before that all the same. */
const isOlder = (path: string): Promise<boolean> => (isPicture(basename(path)) ? Promise.resolve(false) : fsx.readStart(path, LOOK_BYTES).then((b) => isOldText(bytesOf(b))).catch(() => false));
/** The same entries, field for field: a listing that equals the one on screen must not give the tree new props. */
const sameEntries = (a: FsEntry[] | undefined, b: FsEntry[]): boolean => !!a && a.length === b.length && a.every((x, i) => {
  const y = b[i] as unknown as Record<string, unknown>, xr = x as unknown as Record<string, unknown>, keys = Object.keys(xr);
  return keys.length === Object.keys(y).length && keys.every((k) => xr[k] === y[k]);
});

export function App() {
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [dirs, setDirs] = useState<Record<string, DirState>>({});
  const dirsRef = useRef(dirs); dirsRef.current = dirs;
  const [noWorkspace, setNoWorkspace] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const [savedSaid, setSavedSaid] = useState({ name: "", n: 0 });
  const [error, setError] = useState<string | null>(null);
  /** Pre-mended (STA-17): the last failed save as the three-part card, drawn in place of `error` while that line is the one
   *  showing, the lab is on and the file's tab is the one in front (saveFailure.ts). */
  const [saveFail, setSaveFail] = useState<{ path: string; text: string; card: SaveFailureCard } | null>(null);
  const premended = usePremended();
  /** The file that could not be saved because it is read-only, and what was said: the line then offers to save a copy. */
  const [readOnly, setReadOnly] = useState<{ path: string; text: string } | null>(null);
  const [quick, setQuick] = useState(false);
  /** The files that were in front, the latest first, for Quick open: open it and press Enter to go back to the last one. */
  const visits = useRef<string[]>([]);
  useEffect(() => { if (active !== null) visits.current = [active, ...visits.current.filter((p) => p !== active)].slice(0, 50); }, [active]);
  const [find, setFind] = useState<string | null>(null);
  /** Another app's search takes the place of one that is open. */
  const [findTurn, setFindTurn] = useState(0);
  /** The folder it looks in, when it was asked of one in the file list. */
  const [findIn, setFindIn] = useState<string | null>(null);
  /** Go to a part of the file (Labs): the file whose list is open (parts/PartsList.tsx). */
  const partsLab = useLabSwitch("labsParts"), partsOn = useRef(partsLab); partsOn.current = partsLab;
  const [parts, setParts] = useState<string | null>(null);
  /** Lines you can work with (Labs, ./lines): its panel over the text, and what it did, for the status bar. */
  const lines = useLines(active, quick || find !== null || parts !== null);
  const [index, setIndex] = useState<{ files: string[]; truncated: boolean; loading: boolean; error?: string }>({ files: [], truncated: false, loading: false });
  const [newFile, setNewFile] = useState<{ name: string; dir: string } | null>(null);
  const newFileJob = useRef<symbol | null>(null);
  const [creatingFile, setCreatingFile] = useState(false);
  const [newFileError, setNewFileError] = useState<string | null>(null);
  /** The file that is here already under the name typed for a new one. */
  const [newFileThere, setNewFileThere] = useState<string | null>(null);
  type SaveAsDraft = { token: symbol; path: string; name: string; closeAfter: boolean; copy?: boolean };
  const [saveAs, paintSaveAs] = useState<SaveAsDraft | null>(null);
  const activeSaveAs = useRef<SaveAsDraft | null>(null);
  const setSaveAs = (next: SaveAsDraft | null) => {
    activeSaveAs.current = next;
    paintSaveAs(next);
  };
  /** Save a copy starts with a name that is free, beside the file: a bare name typed there would go to the top of the workspace. */
  const askCopy = (path: string) => setSaveAs({ token: Symbol(), path, name: freeName(path, 1), closeAfter: false, copy: true });
  /** `path` itself (`from` 0) or its first copy whose name is not in the list of its folder. */
  const freeName = (path: string, from: 0 | 1): string => {
    const taken = new Set((dirsRef.current[dirname(path)]?.entries ?? []).map((e) => e.name.toLowerCase())), named = (n: number) => (n ? copyPath(path, n) : path);
    let n: number = from;
    while (taken.has(basename(named(n)).toLowerCase())) n++;
    return named(n);
  };
  const savingCopy = useRef(false);
  const diskReviewRequest = useRef(0);
  /** `own`: the text the Editor last loaded or saved for the file (the draft where it holds none), read with the disk version. */
  const [diskReview, setDiskReview] = useState<{ path: string; disk: string; draft: string; own: string } | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirmClose, paintConfirmClose] = useState<{ path: string } | null>(null);
  const closeReview = useRef<typeof confirmClose>(null);
  const setConfirmClose = useCallback((review: typeof confirmClose) => {
    closeReview.current = review;
    paintConfirmClose(review);
  }, []);
  const cursor = useMemo(() => createCursorTracker(), []);
  const [sel, setSel] = useState<{ from: number; to: number } | null>(null);
  const [saving, setSaving] = useState<Set<string>>(new Set());
  // Only which side of 640 px the Editor is on matters: a boolean, so a drag re-renders once per crossing, not every frame.
  const [compact, setCompact] = useState(false);
  const { shown: showTree, show: setShowTree, toggle: toggleTree } = useFileList(compact, mini.kv);
  const treeEl = useRef<HTMLElement | null>(null), treeCol = useLeaving<HTMLElement>(treeEl), fileCol = useRef<HTMLElement>(null), selBar = useRef<HTMLDivElement>(null);
  useListSlides(treeEl, fileCol, showTree, compact);
  const [mode, setMode] = useState<Mode>("edit");
  const [diffAgainst, setDiffBase] = useState<"saved" | "checkpoint" | "commit" | TwinBase>("saved");
  const [commitRows, setCommitRows] = useState<DiffRow[]>([]), [commitHere, setCommitHere] = useState(false);
  const [checkpoint, setCheckpoint] = useState<CheckpointDiff | null>(null);
  const [checkpointAttempt, setCheckpointAttempt] = useState(0);
  const retriedCheckpoint = useRef<CheckpointDiff>();
  const [rev, setRev] = useState(0);
  const [askMenu, setAskMenu] = useState<{ x: number; y: number } | null>(null);
  /** The path bar's More menu (the last control): Find in files, Go to line, New file, Pin. */
  const [moreMenu, setMoreMenu] = useState<{ x: number; y: number } | null>(null);
  // Commands add-ons put in More (addOns.ts): read again each time the menu opens, and the last ones shown at once meanwhile.
  const [addOnRows, setAddOnRows] = useState<AddOnMenuItem[]>([]);
  const [addOnMenu, setAddOnMenu] = useState<{ x: number; y: number } | null>(null);
  const addOnBusy = useRef(false);
  /** The file (its path, or null with none open) whose waiting notices were opened with "N more notices". */
  const [allNoticesFor, setAllNoticesFor] = useState<string | null | undefined>(undefined);
  const [answer, setAnswer] = useState<{ title: string; text?: string } | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const shownReview = useRef<{ review: Review; workspace?: string; project?: string } | null>(null);
  const reviews = useRef(new Reviews());
  const reviewChoice = useRef(0);
  // Replay (rewindGhost.ts): a rewind review drawn over the code of its file, only on the person's press, never written.
  const [ghost, setGhostState] = useState<{ reviewId: string; path: string; drawn: boolean; note?: string } | null>(null);
  const ghostRef = useRef<typeof ghost>(null);
  /** The pause after an edit before a drawn rewind is worked out again (`redrawGhost`). */
  const ghostTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const setGhost = (g: typeof ghost) => { ghostRef.current = g; setGhostState(g); };
  /** Pins as places (place.ts): the files pinned in this workspace, for the toolbar's Pin button. */
  const [pins, setPins] = useState<ReadonlySet<string>>(new Set());
  const pinsRef = useRef(pins); pinsRef.current = pins;
  /** Place changes run one at a time, so two presses never read and write the kept places over each other. */
  const placeTurn = useRef<Promise<unknown>>(Promise.resolve());
  /** Only the newest sidebar publish is sent: an older one that finishes late is dropped. */
  const publishSeq = useRef(0);
  /** The places last handed to a publish in this workspace, so the word about the folder can publish them again at once. Not stored. */
  const publishedPlaces = useRef<Places | null>(null);
  /** Gravity (placeMarks.ts): tells the shell how far down each pinned file its kept spots are, while the lab is on. */
  const spotMarks = useRef<MarksTeller | null>(null);
  useEffect(() => {
    const teller = marksTeller(gravityLab);
    spotMarks.current = teller;
    return () => { teller.stop(); if (spotMarks.current === teller) spotMarks.current = null; };
  }, []);
  const compactRef = useRef(compact); compactRef.current = compact;

  const host = useRef<HTMLDivElement>(null);
  const tabStrip = useRef<HTMLUListElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // Mini's own notices rest above the status bar, not on it.
  useKeepClear(mini.ui, () => rootRef.current?.querySelector<HTMLElement>(".status") ?? null);
  const bodyRef = useRef<HTMLDivElement>(null);
  /** Both (Labs, ./beside): the text as in Edit, so `mode` stays "edit", with the laid-out page next to it. */
  const beside = useBeside(bodyRef);
  const view = useRef<EditorView | null>(null);
  const states = useRef(new Map<string, EditorState>());
  const saved = useRef(new Map<string, Text>());
  /** The text of a Save whose answer never came: it may be in the file all the same. */
  const unsure = useRef(new Map<string, Text>());
  /** Files whose lines end the Windows way (CRLF): a save keeps that, and the status bar's language says it on Windows. */
  const crlf = useRef(new Set<string>());
  const noteEnding = (path: string, disk: string) => { if (usesCrlf(disk)) crlf.current.add(path); else crlf.current.delete(path); };
  const tabsRef = useRef<Tab[]>([]); tabsRef.current = tabs;
  /** The file or folder being renamed (RenameDialog.tsx), whether Files is still at it, and the last rename, for Undo. */
  const [renaming, setRenaming] = useState<{ path: string; folder: boolean; fromList: boolean; /** Another folder, and not another name. */ move?: true } | null>(null);
  const renameBusy = useRef(false), lastRename = useRef<{ from: string; to: string } | null>(null), rowAfter = useRef<string | null>(null);
  /** Files closed here, to bring back (closed.ts), and the one whose edits the last "closed without saving" line offers. */
  const closed = useRef(new ClosedFiles()), dropped = useRef<number | null>(null);
  const activeRef = useRef<string | null>(null);
  const modeRef = useRef<Shown>("edit"); modeRef.current = mode; // "table" once it is known below that the grid shows
  /** Tables as a grid (Labs): the grid edits the same document, so what is being typed in it goes in before the document is read. */
  const grid = useGridMode();
  const gridLink = grid.link;
  /** Read JSON as an outline (Labs): read only, so it holds nothing to put into the document. */
  const outline = useOutline(() => wsRef.current);
  /** Read a log file (Labs): it reads the file itself, in pieces, so one too large for a buffer opens too. */
  const logs = useLogs();
  const database = useDatabase();
  useEffect(() => { const t = tabsRef.current.find((x) => x.path === active); if (database.lab && t) database.look(t); }, [database.lab, active, tabs.length]);
  useEffect(() => { const t = tabsRef.current.find((x) => x.path === active); if (logs.lab && t) logs.look(t, () => (t.kind === "text" ? saved.current.get(t.path)?.sliceString(0, 40_001) ?? "" : null)); }, [logs.lab, active, tabs.length]);
  const conflictsRef = useRef<{ edited(): void }>();
  /** See how code is nested (Labs, ./guides): lines down each step, the names around, stray white space. */
  useGuides(view, activeRef, active);
  /** Living seams (labs): this frame's session ids for files, so a copy's place names its file without its path (seams.ts). */
  const fileRefs = useRef(new FileRefs());
  /** Living seams (labs): what landed here from another pane and what was lifted out of here, followed through this pane's edits (seams.ts). */
  const seamFollow = useRef(createSeamFollow((token) => sourceChangedSeam(token)));
  /** Kin: the other apps' rows files were opened from this session (a hand-off that named its source). */
  const openedFrom = useRef(new OpenedFrom());
  const indexed = useRef<boolean | "failed">(false);
  const saves = useRef(new Map<string, Promise<boolean>>());
  const wsRef = useRef(mini.context.workspace);
  const contextSeq = useRef(0);
  const lastQuery = useRef("");
  const findPlace = useRef<FindMemory | null>(null);
  const walked = useRef<{ at: number; ws: string; within?: string; data: Awaited<ReturnType<typeof walkFiles>> } | null>(null);
  const askSeq = useRef(0);
  const [askSays, setAskSays] = useState("");
  const mounted = useRef(true);
  /** Counts the times a tab was asked for (a click, an open, a hand-off), so a result that lands late can tell whether it is still the newest wish. */
  const picks = useRef(0);
  /** Mini gave no answer, or the editor chunk failed, while the remembered tabs were coming back: they are still owed, and the stored list is left alone until then. */
  const restoreOwed = useRef(false);
  /** While tabs are owed: stops the quiet asking whether Mini answers again. */
  const owedWait = useRef<(() => void) | undefined>(undefined);
  /** Hand-offs that arrived while the editor chunk could not be loaded. Their text exists nowhere else, so they wait here for the next load that works. */
  const owedDrafts = useRef<unknown[]>([]);
  /** Whether work begun under workspace sequence `seq` may still change what is shown: not after a workspace switch, nor once the app is gone. */
  const live = (seq: number): boolean => mounted.current && seq === contextSeq.current;
  /** What the person took back on Mini's map (accessTaken.ts): the folder, the Editor's own storage, or both. Only followed, never asked for. */
  const [taken, paintTaken] = useState<string[]>([]);
  const takenRef = useRef<string[]>([]);
  const setTaken = useCallback((next: string[]) => { takenRef.current = next; paintTaken(next); }, []);
  const folderGone = taken.includes(FOLDER_CAP);
  /** Code help (Labs, ./code): a language program for the file in front, once the person said yes for this folder. */
  const codeTab = mode === "diff" ? undefined : tabs.find((t) => t.path === active && t.kind === "text" && !t.draft && !t.unavailable);
  const code = useCodeHelp({
    view, active: activeRef, front: codeTab?.path ?? null, tabs, taken: folderGone, workspace: () => wsRef.current,
    docOf: (p) => stateOf(p)?.doc, savedOf: (p) => saved.current.get(p), onLink: (url) => openLink(url),
    onAsk: (_kind, intent, prompt, title) => { void sendAsk(intent, prompt, title); },
    onGo: (path, line, column) => { void openFile(path, { line, column }).catch(() => {}); }, onNothing: () => problems.nothing(),
  });
  /** Say what is wrong in this file (Labs, ./problems): for the kinds of file it can be sure of, the one in front; and what Code help found in it. */
  const problems = useProblems(view, activeRef, active, tabs.find((t) => t.path === active && t.kind === "text")?.name, code.problems);
  /** How each open file is indented, and what the project's .editorconfig says (./indent). */
  const indents = useIndent({ view, active: activeRef, states, tabs, dirs, taken: folderGone });
  const [keysOpen, setKeysOpen] = useState(false);
  const folderTaken = (): boolean => takenRef.current.includes(FOLDER_CAP);
  /** See what you changed (Labs, ./changes): the text each open file started from, and the marks where it differs now. */
  const textShows = useRef(false);
  /** Changes since your last commit (Labs, ./gitchanges): what git says of the folder, only read, and the texts the marks count from. */
  const frontFile = tabs.find((t) => t.path === active && t.kind === "text" && !t.draft && !t.unavailable)?.path ?? null;
  /** The file whose earlier versions are listed. */
  const [versions, setVersions] = useState<string | null>(null);
  /** Review and commit, once it is made below: with both switches on it asks git for the two of them, and its list is the one that shows. */
  const commitSide = useRef<CommitView>(null);
  useRepoHere(frontFile);
  const since = useSince(quick || find !== null || parts !== null || versions !== null || lines.open);
  /** What came in after a pull (./camein): Terminal's line sends the person here for it. */
  const cameIn = useCameIn();
  useEffect(() => { if (quick || find !== null || parts !== null || versions !== null || lines.open) cameIn.close(); }, [quick, find, parts, versions, lines.open]);
  const git = useGitChanges({ commit: commitSide, front: frontFile, files: tabs, taken: folderGone, other: quick || find !== null || parts !== null || versions !== null || lines.open, onShow: () => { setQuick(false); setFind(null); setParts(null); setVersions(null); setAskMenu(null); setMoreMenu(null); lines.close(); cameIn.close(); leaveChanges.current(); since.aside(); } });
  const leaveLook = useRef(() => {});
  const leaveReview = () => { git.look.leave(); leaveLook.current(); cameIn.now.current.close(); since.aside(); };
  useEffect(() => setVersions((v) => (v === active ? v : null)), [active]);
  const changes = useChanges(view, activeRef, active, textShows, git.bases);
  /**
   * Counts each time the folder was taken back or put back. A read begun under one count (Quick Open's index, Find in Files, a
   * pinned file's check) is dropped when it lands under another, so an answer sent before the word never shows after it.
   */
  const folderTurns = useRef(0);
  /** What each pinned file was last found to be, read while the folder was there: kept for the rows while it is taken. Not stored. */
  const pinKnown = useRef(new Map<string, { missing: boolean; text: string | null }>());
  /** The last Save or open held back while the folder is taken, so the banner can say why nothing happened. */
  const [held, setHeld] = useState<Held | null>(null);

  const [draftProblems, setDraftProblems] = useState(new Map<string, string>());
  const store = useMemo(() => new HostDraftStore(mini.kv, new DraftStore(browserStorage()), (ws, path, problem) => {
    if (!mounted.current || wsRef.current !== ws) return;
    setDraftProblems((current) => {
      if (current.get(path) === (problem ?? undefined)) return current;
      const next = new Map(current);
      if (problem) next.set(path, problem); else next.delete(path);
      return next;
    });
  }, (cb) => mini.onResync?.(cb)), []);
  useEffect(() => () => store.stop(), [store]);
  // Text that is nowhere but here: Mini asks before it quits, closes the window or drops this view.
  useUnsaved(tabs.some((t) => t.dirty && draftProblems.has(t.path)));
  const saver = useMemo(() => new DraftSaver(store), [store]);
  const flights = useMemo(() => new Flights(), []);
  const openTabs = useMemo(() => new SessionStore(mini.kv, browserStorage()), []);
  /** The files the person opens, per workspace, for the "Recent files" widget (recent.ts). Best effort: never fails an open. */
  const recentFiles = useMemo(() => new RecentStore(mini.kv), []);
  /** Where each file was left (leftAt.ts), and until when a file just shown is still being scrolled to its place. */
  const left = useMemo(() => new LeftStore(mini.kv), []), settling = useRef(0);
  /** Files that changed since they were left: the line the person was at then, and where that line is now. */
  const shifted = useRef(new Map<string, { was: number; now: number }>());
  /** The line edited last and when the Editor was last used here (lastWork.ts), for the project widget and "Where you left off". */
  const lastWork = useMemo(() => new LastWorkStore(mini.kv, () => !takenRef.current.includes(STORAGE_CAP)), []);
  /** The newest few recent files, for the welcome screen while no tab is open; tagged with the workspace they were read for. */
  const [recentShown, setRecentShown] = useState<{ ws: string; files: RecentFile[] } | null>(null);
  const [restored, setRestored] = useState(0);
  /** True until this workspace's remembered tabs are back: the empty tab list in between must not overwrite them. */
  const restoring = useRef(true);
  /** A project keeps its files (Labs, ./desk): the tabs on screen are those of the project the person is in, the others are aside with their texts still here. */
  const desks = useDesks<Tab>({
    workspace: wsRef, tabs: tabsRef, front: activeRef, restoring, store: openTabs, reopen: () => mini.settings?.["general.reopenWindowsAndTabs"] !== false,
    cursor: () => ({ line: cursor.current.line, column: cursor.current.col }), edited: (p) => isEdited(p), saving: (p) => saves.current.has(p),
    leave: () => { keepPlace(); stash(); }, put: (next) => { tabsRef.current = next; setTabs(next); },
    show: (path) => {
      restoreOwed.current = false; activeRef.current = null;
      setConfirmClose(null); if (!savingCopy.current) setSaveAs(null);
      if (path === null) { setActive(null); setSel(null); setParts(null); } else activate(path, undefined, true);
    },
    restore: (keepFront) => act.current.restoreTabs(keepFront), look: () => { void checkExternal(true); }, drop: (p) => forget(p),
  });
  useListMotion(tabStrip, tabs.map((t) => t.path), { view: desks.id ?? "", still: desks.coming });

  /** `tabsRef` has it at once: what goes on in the same turn (a Save after a choice in the comparison) must not read the tab as it was. */
  const patchTab = useCallback((path: string, patch: Partial<Tab>) => {
    const to = (ts: Tab[]) => ts.map((t) => (t.path === path ? { ...t, ...patch } : t));
    desks.patch(path, patch); tabsRef.current = to(tabsRef.current); setTabs(to);
  }, []);
  const stateOf = (path: string): EditorState | undefined => (activeRef.current === path && view.current && states.current.has(path) ? view.current.state : states.current.get(path)); // with a picture in front the view still holds the text shown before it

  /** What to keep as the draft of `path` right now, or null when it is clean, closed, or belongs to another workspace. */
  const draftSource = (ws: string, path: string) => {
    const st = stateOf(path), base = saved.current.get(path), t = desks.tab(path);
    if (!st || !t || wsRef.current !== ws) return null;
    if (t.draft) return t.live || !st.doc.length ? null : { text: st.doc.toString(), mtime: 0, about: { name: t.name, lang: t.lang ?? undefined, sourceUrl: t.sourceUrl, saveAs: t.saveAs }, crlf: crlf.current.has(path) };
    if (t.unavailable) return { text: st.doc.toString(), mtime: t.mtime, external: true, crlf: crlf.current.has(path) };
    // Undo during a pending save can match the old baseline while a different
    // document is on its way to disk. Keep that undo until the write settles.
    if (!base || (st.doc.eq(base) && !saves.current.has(path))) return null;
    return { text: st.doc.toString(), mtime: t.mtime, external: t.external, base: baseRevision(base.toString()), crlf: crlf.current.has(path) };
  };

  // Autosave (the `autosave` setting): the ordinary Save, run for the file a moment after its last edit (autosave.ts).
  /** Files whose last autosave failed: not tried again until a Save works, so one failure is said once. */
  const autoFailed = useRef(new Set<string>());
  /** Those that failed because Mini could not be reached: tried again by themselves once it answers. */
  const autoWaits = useRef<{ paths: Set<string>; stop?: () => void }>({ paths: new Set() });
  const autoAgain = (path: string) => {
    const w = autoWaits.current;
    w.paths.add(path);
    w.stop ??= whenBack(() => mini.kv?.get("mini.editor.reach"), () => {
      const paths = [...w.paths];
      w.stop?.(); w.stop = undefined; w.paths.clear();
      for (const p of paths) if (autoFailed.current.delete(p) && autosaveOn()) autosaver.touch(p);
    }, (cb) => mini.onResync?.(cb));
  };
  useEffect(() => () => autoWaits.current.stop?.(), []);
  /** What the last failed autosave of a file said, to take back once the file is saved. */
  const autoSaid = useRef(new Map<string, string>());
  const autosaver = useMemo(() => new Autosaver((path) => { void save(false, path); }, AUTOSAVE_PAUSE_MS), []);

  /** Back and forward (./trail): the places the person was before each jump. */
  const trail = useTrail({
    view, front: activeRef, shows: (p) => states.current.has(p), usable: (p) => !p.startsWith("draft:") || tabsRef.current.some((t) => t.path === p),
    open: (p, at) => openFile(p, at), moved: () => namesRef.current?.moved(),
  });

  /** Finding your way in a long file (./wayfinding): the path over the text, the lines that stay at the top, the overview and the bookmarks. */
  const way = useWayfinding({
    view, active: activeRef, front: tabs.find((t) => t.path === active && t.kind === "text")?.path ?? null, name: tabs.find((t) => t.path === active)?.name, workspace: () => wsRef.current,
    held: () => takenRef.current.includes(STORAGE_CAP), stateOf: (p) => stateOf(p), savedOf: (p) => saved.current.get(p), shows: textShows, open: (p, at) => openFile(p, at),
    clearWay: () => { setQuick(false); setFind(null); setParts(null); setVersions(null); setAskMenu(null); setMoreMenu(null); lines.close(); leaveChanges.current(); },
  }, quick || find !== null || parts !== null || versions !== null || lines.open);
  /** Colours in code (./colours): a swatch before each one, and its picker. */
  const colours = useColours({
    view, active: activeRef, front: tabs.find((t) => t.path === active && t.kind === "text")?.path ?? null, lang: tabs.find((t) => t.path === active)?.lang ?? null, shows: textShows, workspace: () => wsRef.current,
    held: () => takenRef.current.includes(STORAGE_CAP), folderHeld: folderTaken, index, loadIndex: () => loadIndex(),
  });

  // ------------------------------------------------------------------ editor view
  const cbs = useRef({
    onJump: (from: { line: number; column: number; text: string }) => { if (modeRef.current === "edit") trail.jumped(from); },
    onEdits: (_v: EditorView, edits: { at: number; removed: number; inserted: number }[], from: Text, to: Text) => {
      const p = activeRef.current; if (p) { seamFollow.current.edited(p, edits, from, to); trail.edited(p, edits, from, to); }
      // A drawn rewind follows edits to its file: the field carries the marks along with their lines at once, and a moment
      // after the last edit they are worked out again from the new text (`redrawGhost`).
      const g = ghostRef.current;
      if (p && g?.drawn && g.path === p) {
        clearTimeout(ghostTimer.current);
        ghostTimer.current = setTimeout(() => redrawGhost(), GHOST_REDRAW_MS);
      }
    },
    onChange: (v: EditorView) => {
      const p = activeRef.current; if (!p) return;
      const t = tabsRef.current.find((x) => x.path === p);
      const dirty = !t?.live && (!saved.current.has(p) || !v.state.doc.eq(saved.current.get(p)!));
      if (t && t.dirty !== dirty) patchTab(p, { dirty });
      const ws = wsRef.current;
      if (dirty) lastWork.edited(p, spotOf(p, v.state.doc, v.state.selection.main.head));
      saver.schedule(ws, p, () => draftSource(ws, p));
      if (autosaveOn()) autosaver.touch(p);
      cursor.total(v.state.doc.lines);
      countProse(v);
      gridLink.changed();
      beside.edited();
      two.edited();
      code.edited();
      problems.edited();
      conflictsRef.current?.edited();
    },
    onSelection: (v: EditorView) => {
      const m = v.state.selection.main, l = v.state.doc.lineAt(m.head);
      cursor.total(v.state.doc.lines);
      countProse(v);
      moved();
      const changed = cursor.set(l.number, m.head - l.from + 1);
      // A very large selection is only measured, not read word by word, so the status bar never slows typing.
      cursor.select(m.empty ? null : m.to - m.from > SELECTION_COUNT_MAX ? { words: 0, chars: m.to - m.from } : countSelection(v.state.sliceDoc(m.from, m.to)));
      if (changed && !restoring.current) {
        openTabs.save(wsRef.current, toSession(tabsRef.current.map((t) => t.path), activeRef.current, { line: cursor.current.line, column: cursor.current.col }), desks.idNow());
      }
      const s = m.empty || !activeRef.current ? null : selectionOf(v.state, activeRef.current);
      setSel((old) => (s ? (old && old.from === s.startLine && old.to === s.endLine ? old : { from: s.startLine, to: s.endLine }) : (old === null ? old : null)));
      gridLink.changed();
    },
    label: () => { const p = activeRef.current; return p ? `Contents of ${tabsRef.current.find((t) => t.path === p)?.name ?? p}` : ""; },
    onSave: () => { void save(); },
    onQuickOpen: () => { void openQuick(); },
    onFormat: () => { formatDocument(); },
    marks: () => isMarkdownPath(activeRef.current ?? ""),
    onFindAll: (text: string, pattern?: { caseSensitive: boolean }) => act.current.openFind(text, undefined, pattern),
    onNoComment: () => { const t = tabsRef.current.find((x) => x.path === activeRef.current); mini.ui.toast(`${t ? kindLabel(t.name, t.lang) : "This kind of file"} has no comments`); },
    onTurned: (_v: EditorView, to: Indent) => { if (activeRef.current) indents.now()?.choose(activeRef.current, to); },
    onFilled: (v: EditorView) => { const t = tabsRef.current.find((x) => x.path === activeRef.current); if (t) indents.now()?.again(t.path, v.state.doc.toString(), t.lang); },
    onTabOut: (leaves: boolean) => { mini.ui.toast(leaves ? "Tab now leaves the code" : "Tab now indents"); },
  });

  /** Keep a second file in view (Labs, ./twofiles): a file beside the one being edited, read only. */
  const two = useTwoFiles({ area: bodyRef, tabs: desks.every(), taken: folderGone, view, active: activeRef, docOf: (p) => stateOf(p)?.doc });
  const neighbours = useNeighbours();
  const codeNotes = useCodeNotes(view);
  /** A map of your code, and lines on a canvas (Labs, ./codemap). */
  const codeMap = useCodeMap({ view, docOf: (p) => stateOf(p)?.doc });
  /** The scripts a package.json, a Makefile or a file like them names, and a test file's tests, each one press from running (./scripts). */
  const runCommand = useRef<Run | null>(null);
  const scripts = useScripts(view, activeRef, frontFile, neighbours, !folderGone, runCommand);
  const fileMenu = useFileMenu(neighbours.look);

  const newState = (core: EditorCore, doc: string | Text, lang: Lang, path: string): EditorState => {
    const st = core.EditorState.create({ doc, extensions: core.baseExtensions({ ...cbs.current, onSave: () => void save(), onQuickOpen: () => void openQuick() }, { wrap: wrapLinesOn() || wrapsLines(path), indent: indents.keep(core).start(path, typeof doc === "string" ? doc.replace(/\r\n?/g, "\n") : doc.toString(), lang) }) });
    colour(core, lang, path);
    return st;
  };
  /** The language each open file was last given: one that loads after another was chosen is left out. */
  const coloured = useRef(new Map<string, Lang>());
  const colour = (core: EditorCore, lang: Lang, path: string) => {
    const seq = contextSeq.current;
    coloured.current.set(path, lang);
    void loadLang(lang).then((ext) => {
      if (!live(seq) || coloured.current.get(path) !== lang) return;
      const eff = core.langCompartment.reconfigure(ext ?? []);
      if (activeRef.current === path && view.current) view.current.dispatch({ effects: eff });
      else { const s = states.current.get(path); if (s) states.current.set(path, s.update({ effects: eff }).state); }
    }, () => { /* its colours did not load: the text is there, and the next open asks again */ });
  };
  /** Another language for an open file: chosen in the status bar, or the one its new name says. */
  const speak = (path: string, lang: Lang) => {
    const core = loadedEditorCore(), t = desks.tab(path);
    if (!core || !t || t.lang === lang) return;
    patchTab(path, { lang });
    indents.now()?.again(path, stateOf(path)?.doc.toString() ?? "", lang);
    colour(core, lang, path);
  };

  /** The words of a file of prose, for the status bar: counted once typing rests, and at once for a file just shown. */
  const prose = useRef<{ path: string | null; doc: unknown; timer?: ReturnType<typeof setTimeout> }>({ path: null, doc: null }).current;
  const countProse = (v: EditorView) => {
    const path = activeRef.current, { doc } = v.state;
    if (prose.path === path && prose.doc === doc) return;
    const other = prose.path !== path;
    prose.path = path; prose.doc = doc;
    clearTimeout(prose.timer);
    if (!path || !wrapsLines(path)) { cursor.words(undefined); return; }
    const count = () => cursor.words(countWords(doc));
    if (other) count(); else prose.timer = setTimeout(count, 300);
  };

  /** Note where the file in front is: its cursor, and the first line on screen unless something else is in the text's place. */
  const keepPlace = () => {
    const path = activeRef.current, v = view.current;
    if (!path || !v || !states.current.has(path)) return;
    const { head } = v.state.selection.main, box = v.scrollDOM;
    const top = box.clientHeight > 0 && Date.now() > settling.current ? v.state.doc.lineAt(v.lineBlockAtHeight(box.getBoundingClientRect().top - v.documentTop).from).number : undefined;
    left.keep(wsRef.current, path, { ...spotOf(path, v.state.doc, head), top }, !takenRef.current.includes(STORAGE_CAP));
    lastWork.use();
  };
  const placeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The cursor or the scroll moved: noted once it rests, so a window that goes away without a word loses little. */
  const moved = () => { clearTimeout(placeTimer.current); placeTimer.current = setTimeout(() => { if (mounted.current) keepPlace(); }, 400); };
  /** A buffer just made, with its cursor where the file was left. */
  const cursorAt = (st: EditorState, at: LeftAt | undefined): EditorState => {
    if (!at) return st;
    const line = st.doc.line(Math.min(at.line, st.doc.lines));
    return st.update({ selection: { anchor: Math.min(line.to, line.from + at.column - 1) } }).state;
  };

  const stash = () => { gridLink.commit(); const p = activeRef.current; if (p && view.current && states.current.has(p)) states.current.set(p, view.current.state); };

  // "Wrap long lines" changed in the Editor's settings: every open buffer follows at once, the one on screen in place.
  useEffect(() => mini.on("settings", (next) => {
    const core = loadedEditorCore();
    if (!core) return;
    const on = wrapLinesOn(next);
    for (const [path, st] of states.current) {
      // Prose files wrap whatever the setting says; it only adds wrapping to the rest.
      const eff = core.wrapCompartment.reconfigure(core.wrapExtension(on || wrapsLines(path)));
      if (activeRef.current === path && view.current) view.current.dispatch({ effects: eff });
      else states.current.set(path, st.update({ effects: eff }).state);
    }
  }), []);

  // "Save automatically" changed: turned on, files with unsaved edits are saved after the usual pause; turned off, nothing waits.
  useEffect(() => mini.on("settings", (next) => {
    if (!autosaveOn(next)) { autosaver.clear(); return; }
    for (const t of desks.every()) if (!autosaveHold(true, { ...t, dirty: t.dirty || isEdited(t.path) }, autoFailed.current.has(t.path))) autosaver.touch(t.path);
  }), []);

  // The view is made with the first buffer (activate), not at mount: an Editor with no file open never loads CodeMirror.
  // On the way out the front buffer goes back to `states` first, so the draft flush that follows still reads the latest text.
  // A tab opened or picked from outside the strip (Quick Open, the tree) must not hide off its edge.
  useEffect(() => {
    const el = document.querySelector<HTMLElement>(".ed .tabs .tab[data-on=\"true\"]");
    el?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
    // Nor when the window or the pane gets narrower under it.
    const strip = el?.closest(".tabs");
    if (!el || !strip || typeof ResizeObserver === "undefined") return;
    const keep = new ResizeObserver(() => el.scrollIntoView({ inline: "nearest", block: "nearest" }));
    keep.observe(strip);
    return () => keep.disconnect();
  }, [active, tabs.length]);
  useScrollEdges(tabStrip, `${tabs.length}${desks.word?.projects.length ? " with projects" : ""}`, "x");
  useEffect(() => () => { mounted.current = false; clearTimeout(ghostTimer.current); clearTimeout(placeTimer.current); keepPlace(); void left.flush(); lastWork.flush(); stash(); view.current?.destroy(); view.current = null; }, []);

  /** Review and commit (Labs, ./commit): asking for a file puts the Changes view away. Set where the feature is, below. */
  const leaveChanges = useRef<() => void>(() => {});
  /** `late`: the result of something begun earlier (a restore, an open that was overtaken) rather than what was asked for just now, so it does not count as a newer wish. */
  const activate = useCallback((path: string | null, at?: Pos, late = false) => {
    if (!mounted.current) return;
    keepPlace();
    if (!late) { picks.current++; leaveChanges.current(); trail.leaving(path, at); }
    if (view.current) { loadedEditorCore()?.putCardsAway(view.current); loadedEditorCore()?.siteMarks.close(view.current); }
    stash();
    activeRef.current = path; setActive(path); setSel(null); setParts(null);
    const st = path ? states.current.get(path) : undefined, core = loadedEditorCore();
    if (!path || !st || !core) return;
    const shown = view.current;
    if (shown) shown.setState(st);
    else if (host.current) {
      view.current = new core.EditorView({ parent: host.current, state: st });
      view.current.scrollDOM.addEventListener("scroll", moved, { passive: true });
    }
    const v = view.current, focus = !late || desks.mayFocus();
    if (v) {
      settling.current = Date.now() + 150;
      // The lines that were on screen when it was left; a file not opened before starts at its top.
      const top = v.state.doc.line(Math.min(left.of(path)?.top ?? 1, v.state.doc.lines));
      v.scrollDOM.scrollLeft = 0; // one scroller for every file: the long lines of the last one left the start of these ones out of sight
      v.dispatch({ effects: core.EditorView.scrollIntoView(top.from, { y: "start", yMargin: top.number === 1 ? 24 : 0 }) });
      cbs.current.onSelection(v);
      if (at?.line) {
        const line = at.line, column = at.column;
        const jump = () => {
          if (activeRef.current !== path) return;
          const ln = v.state.doc.line(Math.min(Math.max(1, line), v.state.doc.lines));
          const head = Math.min(ln.to, ln.from + Math.max(0, (column ?? 1) - 1));
          const first = at.top ? v.state.doc.line(Math.min(at.top, v.state.doc.lines)).from : null;
          trail.quietly(() => v.dispatch({ selection: core.EditorSelection.cursor(head), effects: first === null ? core.EditorView.scrollIntoView(head, { y: "center" }) : core.EditorView.scrollIntoView(first, { y: "start", yMargin: 0 }) }));
          if (focus) v.focus();
        };
        // A jump to a line always lands in the editor; when another mode was showing, wait until the editor is laid out again.
        if (modeRef.current === "edit") jump(); else { outline.leave(path); logs.leave(path); setMode("edit"); requestAnimationFrame(jump); }
      }
      requestAnimationFrame(() => { if (!focus) return; if (modeRef.current === "edit") focusOrFirstKey(v.contentDOM, () => v.focus()); else if (modeRef.current === "table") gridLink.focus(true); });
    }
  }, []);

  /** Called once the editor chunk is in: brings back what an earlier failed load left waiting, the hand-offs first and then the remembered tabs, behind whatever is being opened now. */
  const owed = useCallback(() => {
    for (const d of owedDrafts.current.splice(0)) act.current.openDraft(d);
    if (restoreOwed.current) { restoreOwed.current = false; void act.current.restoreTabs(true).then(() => act.current.workBack()).catch(() => {}); }
  }, []);

  /** A copy of a text that is not UTF-8 opens as one with no file yet; the file stays as it is. */
  const openOldText = async (t: Tab) => {
    const seq = contextSeq.current;
    try {
      const text = oldText(bytesOf(await fsx.readBytes(t.path)));
      if (live(seq)) openDraft({ text, title: t.name, saveAs: copyPath(t.path, 1) });
    } catch (e) { if (live(seq)) setError(`Could not open a copy of ${t.name}: ${explain(e)}`); }
  };
  /** `mark`: Mini hands the same text to this view again after a restart. Once it is kept here, that one is not wanted (lastWork.ts). */
  const openDraft = (input: unknown, mark?: string) => {
    if (!input || typeof input !== "object") return;
    const d = input as { text?: unknown; title?: unknown; sourceUrl?: unknown; language?: unknown; saveAs?: unknown };
    if (typeof d.text !== "string") return;
    const path = `draft:${crypto.randomUUID()}`;
    const name = typeof d.title === "string" && d.title.trim() ? d.title.trim() : "Untitled snippet";
    const lang = (typeof d.language === "string" ? langNamed(d.language) : null) ?? langOf(name, d.text);
    const tab: Tab = { path, name, lang, dirty: true, mtime: 0, kind: "text", draft: true, sourceUrl: typeof d.sourceUrl === "string" ? d.sourceUrl : undefined, ...(typeof d.saveAs === "string" ? { saveAs: d.saveAs } : {}) };
    const text = d.text, seq = contextSeq.current;
    const add = (core: EditorCore) => {
      if (!live(seq)) return; // sent to a workspace that has been left, or to an Editor that has closed
      owed();
      states.current.set(path, newState(core, text, lang, path));
      if (tab.saveAs) noteEnding(path, text); // a copy of a file ends its lines as that one does
      desks.asked(path);
      tabsRef.current = [...tabsRef.current, tab]; setTabs(tabsRef.current);
      activate(path); setQuick(false); setError(null);
      const ws = wsRef.current, src = draftSource(ws, path);
      store.created(ws, path);
      if (src) store.save(ws, path, src.text, src.mtime, false, undefined, src.about, src.crlf);
      if (mark && src) void store.confirmed(ws, path, src.text).then(async (kept) => { await launched.current; if (kept && live(seq)) lastWork.asksFor(mark); }); // once what it adds to is read
    };
    const core = loadedEditorCore();
    if (core) { add(core); return; }
    // The first buffer of this run: the tab appears with its text, never before it. A failed load keeps the text and asks again with the next thing opened.
    void loadEditorCore().then(add, (e: unknown) => {
      if (!live(seq)) return;
      owedDrafts.current.push(input);
      setError(explain(e));
    });
  };

  /**
   * Unsaved work the remembered tabs do not lead to comes back behind them: files whose edits were neither saved nor given up (two
   * panes share one list of tabs, and it holds only so many), then the texts with no file yet, as they were.
   */
  const workBack = async () => {
    const ws = wsRef.current, seq = contextSeq.current;
    // With projects each has a list of its own, and brings its files back when it is gone to.
    const left = desks.word || desks.idNow() !== null || folderTaken() || takenRef.current.includes(STORAGE_CAP) ? [] : (await store.files(ws).catch(() => [])).filter((p) => !desks.tab(p)).slice(0, MOST_READ);
    let back = 0; // only what comes back counts: many texts from long ago must not stand in the way of a newer one
    for (const path of left) {
      if (back === MOST_LEFT) break;
      const t = await loadTabRecord(path, seq, true).catch(() => null);
      if (!live(seq)) return;
      if (!t || tabsRef.current.some((x) => x.path === path)) continue;
      if (!t.dirty || Date.now() - (t.restored ?? 0) > LEFT_MS) { states.current.delete(path); saved.current.delete(path); changes.end(path); indents.now()?.end(path); continue; } // it reads as the file does, or is from long ago: that one shows when its file is opened
      back++;
      tabsRef.current = [...tabsRef.current, t]; setTabs(tabsRef.current);
      if (activeRef.current === null) activate(path, undefined, true);
    }
    const kept = takenRef.current.includes(STORAGE_CAP) ? [] : (await store.snippets(ws)).filter((s) => !desks.tab(s.path));
    const core = kept.length ? loadedEditorCore() ?? await loadEditorCore() : undefined;
    if (!core || !live(seq)) return;
    for (const s of kept) {
      const lang = (s.lang ? langNamed(s.lang) ?? (s.lang as Lang) : null) ?? langOf(s.name, s.text);
      states.current.set(s.path, newState(core, s.text, lang, s.path));
      if (s.crlf) crlf.current.add(s.path);
      tabsRef.current = [...tabsRef.current, { path: s.path, name: s.name, lang, dirty: true, mtime: 0, kind: "text", draft: true, sourceUrl: s.sourceUrl, ...(s.saveAs ? { saveAs: s.saveAs } : {}) }];
    }
    setTabs(tabsRef.current);
    if (activeRef.current === null && kept[0]) activate(kept[0].path, undefined, true);
  };

  // ------------------------------------------------------------------ tree
  /** One listing per folder at a time, so a slow one can never land after a newer one. `fresh`: the folder just changed, so a listing already running is not enough. */
  const loadDir = useCallback((rel: string, fresh = false): Promise<void> => {
    // A folder taken back on the map is not read: the tree keeps what it showed until access comes back (accessTaken.ts).
    if (takenRef.current.includes(FOLDER_CAP)) return Promise.resolve();
    const seq = contextSeq.current;
    return flights.run(`dir:${rel}`, async () => {
      // A folder already on screen keeps showing while it is listed again (the spinner is only for one with nothing yet), so this is no render.
      setDirs((d) => d[rel]?.entries ? d : { ...d, [rel]: { ...d[rel], loading: true } });
      try {
        const entries = sortEntries(await fsx.list(rel));
        if (seq !== contextSeq.current) return;
        setDirs((d) => sameEntries(d[rel]?.entries, entries) && !d[rel]?.error ? d : { ...d, [rel]: { entries } });
        if (rel === "") { setNoWorkspace(false); setFatal(null); }
      } catch (e) {
        if (seq !== contextSeq.current) return;
        if (rel === "") { if (isNoWorkspace(e)) setNoWorkspace(true); else setFatal(explain(e)); }
        setDirs((d) => ({ ...d, [rel]: { ...(rel && isTemporaryFolderRead(e) && d[rel]?.entries ? { entries:d[rel].entries } : {}), error: explain(e) } }));
      }
    }, { fresh, stale: () => seq !== contextSeq.current });
  }, [flights]);

  /** The file list on the left: the workspace's, or the one of the project shown (Labs, ./desk), each with what is open in it. */
  const fileList = useTreeHome({ desks, workspace: wsRef, front: activeRef, dirs, read: loadDir });
  const { expanded } = fileList;
  const toggle = useCallback((path: string) => {
    fileList.toggle(path);
    setDirs((d) => { if (!d[path]?.entries) void loadDir(path); return d; });
  }, [loadDir]);

  /** List the folder and every expanded one again. `fresh`: a change just happened here, so a listing already running is not enough. */
  const reloadTree = useCallback((fresh: boolean) => { void loadDir("", fresh); for (const p of fileList.open()) void loadDir(p, fresh); indexed.current = false; setIndex({ files: [], truncated: false, loading: false }); walked.current = null; }, [loadDir]);
  const refreshTree = useCallback(() => reloadTree(true), [reloadTree]);
  // No folder yet: the tree comes as soon as there is one, without a reload.
  useEffect(() => (noWorkspace ? lookForFolder(mini, () => void loadDir("")) : undefined), [noWorkspace, loadDir]);

  /** Read a tab from disk, preserving a recovery draft even when the disk version is no longer readable. */
  const loadTabRecord = useCallback(async (path: string, seq: number, silent = false): Promise<Tab | null> => {
    const checkContext = () => { if (!live(seq)) throw new Error("Workspace changed while opening the file."); };
    /** Open already: null on screen, and its tab when it is open in a project that is aside, where the text to go on with is. */
    const already = (): Tab | null | undefined => (tabsRef.current.some((t) => t.path === path) ? null : desks.copy(path));
    const held = desks.copy(path);
    if (held) return held;
    let twice: Tab | null | undefined;
    const name = basename(path);
    let lang = langOf(name);
    const places = left.ready(wsRef.current);
    // The editor chunk travels while the file is looked at and read. Whether it arrived only matters once there is text to show,
    // so a failure is left for that await below (and a folder, a binary or an oversized file never asks about it).
    const coreLoad = loadEditorCore();
    coreLoad.catch(() => {});
    // Dropping a missing file from the session would also drop the only route back
    // to its draft. Keep the real path for future checkpoints, with no invented
    // disk baseline (even an empty document can be an intentional edit).
    const unavailable = async (fallback: Tab | null, error?: unknown, missing = false): Promise<Tab | null> => {
      checkContext();
      twice = already();
      if (twice !== undefined) return twice;
      const draft = await store.load(wsRef.current, path);
      checkContext();
      if (!draft) {
        if (error && (!silent || noAnswer(error))) throw error;
        return fallback;
      }
      const core = loadedEditorCore() ?? await coreLoad;
      checkContext();
      twice = already();
      if (twice !== undefined) return twice;
      lang = langOf(name, draft.text);
      states.current.set(path, newState(core, draft.text, lang, path));
      saved.current.delete(path);
      if (draft.crlf) crlf.current.add(path); else crlf.current.delete(path); // no file to read it from: the draft says how its lines ended
      return { path, name, lang, dirty: true, mtime: draft.mtime, kind: "text", restored: draft.at, external: true, apart: true, unavailable: true, ...(missing ? { missing } : {}) };
    };
    let st: Awaited<ReturnType<typeof fsx.stat>>;
    try { st = await fsx.stat(path); } catch (e) { return unavailable(null, e); }
    checkContext();
    if (st.exists === false) return unavailable(null, new Error(`${path} does not exist.`), true);
    if (st.kind === "dir") return unavailable(null, new Error(`${path} is a folder.`));
    if (st.size > MAX_OPEN_BYTES) return unavailable({ path, name, lang, dirty: false, mtime: st.mtime, kind: "large", ...tooLarge(st.size) });
    // null: the host would not return the bytes as text (not UTF-8), which is a binary file to show as such, not an error.
    let text: string | null;
    try { text = await fsx.read(path); } catch (e) { if (!isNotText(e)) return unavailable(null, e); text = null; }
    checkContext();
    twice = already();
    if (twice !== undefined) return twice; // opened twice at once
    const old = text === null && await isOlder(path);
    checkContext();
    twice = already();
    if (twice !== undefined) return twice;
    if (old) return unavailable({ path, name, lang, dirty: false, mtime: st.mtime, kind: "binary", ...OLD_TEXT });
    if (text === null || looksBinary(text)) return unavailable({ path, name, lang, dirty: false, mtime: st.mtime, kind: "binary", ...notText(text) });
    const core = loadedEditorCore() ?? await coreLoad;
    // The wait may have outlasted the workspace, the Editor, or another open of this same file: nothing below may run for a stale one.
    checkContext();
    twice = already();
    if (twice !== undefined) return twice;
    // Preserve both versions after a disk change. The existing compare/copy UI blocks
    // an ordinary save until the user decides what to do with the conflicting draft.
    const ws = wsRef.current, draft = await store.load(ws, path);
    checkContext();
    twice = already();
    if (twice !== undefined) return twice;
    const restore = draft && draft.text !== text.replace(/\r\n?/g, "\n") ? draft : null;
    // The text the edits began from says it, where the draft has it: a file written again with the same text, or a branch switched there and back, is no change.
    const changed = restore && (restore.external || (restore.base === undefined ? toMs(restore.mtime) !== toMs(st.mtime) : restore.base !== baseRevision(text)));
    if (draft && !restore) store.clear(ws, path);
    lang = langOf(name, text);
    await places;
    checkContext();
    twice = already();
    if (twice !== undefined) return twice;
    const made = newState(core, restore ? restore.text : text, lang, path), was = left.of(path), at = was && spotNow(was, made.doc);
    // The file changed since: its place goes with the line it was at (sameLine.ts).
    if (was && at && at.line !== was.line) { shifted.current.set(path, { was: was.line, now: at.line }); left.keep(ws, path, at, !takenRef.current.includes(STORAGE_CAP)); } else shifted.current.delete(path);
    const s = cursorAt(made, at);
    const disk = restore ? core.Text.of(text.split(/\r\n?|\n/)) : s.doc;
    const dirty = !s.doc.eq(disk);
    states.current.set(path, s); saved.current.set(path, disk); noteEnding(path, text); changes.begin(path, disk);
    return { path, name, lang, dirty, mtime: st.mtime, kind: "text", ...(dirty && restore ? { restored: restore.at, external: !!changed, apart: !!changed } : {}) };
  }, [store]);

  const revealInTree = useCallback((path: string) => {
    for (const a of fileList.reveal(path)) setDirs((d) => { if (!d[a]?.entries) void loadDir(a); return d; });
  }, [loadDir]);

  // The welcome screen offers the last files opened here, read again whenever it comes back (no tab open, folder listed).
  const storageTaken = taken.includes(STORAGE_CAP), rootEntries = dirs[""]?.entries;
  useEffect(() => {
    if (tabs.length || storageTaken || !rootEntries) return;
    const ws = wsRef.current;
    let live = true;
    void recentFiles.list(ws).then((files) => { if (live && wsRef.current === ws) setRecentShown({ ws, files: files.slice(0, WELCOME_RECENT) }); });
    return () => { live = false; };
  }, [tabs.length, storageTaken, rootEntries, recentFiles]);

  // ------------------------------------------------------------------ files
  const openFile = useCallback(async (input: string, at?: Pos, fromOutside = false): Promise<string> => {
    const seq = contextSeq.current;
    let path: string;
    try { path = isFullPath(input) || fromOutside ? await openPath(input, (p) => mini.fs.stat(p)) : relPath(input, true); if (!live(seq)) throw new Error("Workspace changed while opening the file."); if (!path) throw new Error("That is the workspace folder, not a file."); } catch (e) { setError((e as Error).message); throw e; }
    setQuick(false); setFind(null); setVersions(null); leaveReview();
    // Recent files (recent.ts): only the path, and not while the person has taken the Editor's storage back on Mini's map.
    const noteOpened = () => { if (!takenRef.current.includes(STORAGE_CAP)) void recentFiles.opened(wsRef.current, path); };
    if (fromOutside) desks.asked(path);
    if (desks.bring(path) || tabsRef.current.some((t) => t.path === path)) { activate(path, at); noteOpened(); return path; }
    if (folderTaken()) { setHeld({ kind: "open", name: basename(path) }); throw new Error(`${basename(path)} can't be opened until access comes back.`); }
    const pick = ++picks.current;
    try {
      const tab = await loadTabRecord(path, seq, false);
      if (!live(seq)) throw new Error("Workspace changed while opening the file.");
      const newest = pick === picks.current;
      if (loadedEditorCore()) owed();
      // Two opens of one file can finish back to back, each with a record: the tab goes in once.
      if (tab && !tabsRef.current.some((t) => t.path === path)) {
        tabsRef.current = [...tabsRef.current, tab];
        setTabs(tabsRef.current);
      }
      // It comes to the front unless something else was picked while it loaded; then it waits in the strip, and shows only if nothing does.
      if (newest) activate(path, at);
      else if (activeRef.current === null) activate(path, at, true);
      setError(null);
      revealInTree(path);
      if (tab) noteOpened();
      return path;
    } catch (e) { if (live(seq)) setError(explain(e)); throw e; }
  }, [activate, loadTabRecord, owed, recentFiles, revealInTree]);

  /** What the panels that find things know of the workspace's projects (Labs, ./desk). */
  const finding = useFinding(desks, openFile);

  /** The remembered tabs could not all be read: the stored list stays as it is, and they come back by themselves once Mini answers. */
  const oweTabs = () => {
    const pick = picks.current;
    restoreOwed.current = true;
    owedWait.current ??= whenBack(() => mini.kv?.get("mini.editor.reach"), () => {
      if (!restoreOwed.current) return; // another try is under way
      restoreOwed.current = false;
      void loadDir("");
      void act.current.restoreTabs(picks.current !== pick).then(() => {
        if (restoreOwed.current) return;
        setError((said) => (said === CORE_FAILED ? null : said));
        return act.current.workBack();
      }).catch(() => {});
    }, (cb) => mini.onResync?.(cb));
  };
  const oweNoTabs = () => { restoreOwed.current = false; owedWait.current?.(); owedWait.current = undefined; };
  useEffect(() => () => owedWait.current?.(), []);
  /**
   * Reopen the tabs remembered for the current workspace (a newer unsaved draft still comes back as a draft). A file
   * deleted or turned into a folder since is skipped quietly if it has no draft. Loads the active tab immediately and the
   * remaining tabs concurrently without intermediate activate() calls.
   */
  const restoreTabs = useCallback(async (keepFront: boolean) => {
    const seq = contextSeq.current;
    let away = false; // Mini gave no answer for one of the files
    const pick = picks.current, turn = desks.turn();
    /** Not after another project was gone to: that one's files come instead, and these when it is gone back to. */
    const still = () => live(seq) && turn === desks.turn();
    const canActivate = () => !activeRef.current || picks.current === pick;
    // A file that cannot be read is skipped; an editor that cannot be loaded is not a reason to forget the file.
    /** The front file's cursor as the tabs remember it, with the lines that were on screen when they were kept for that same line. */
    const frontAt = (path: string, s: Pos): Pos => { const kept = left.of(path), moved = shifted.current.get(path), line = moved && moved.was === s.line ? moved.now : s.line; return { line, column: s.column, top: kept?.line === line ? kept?.top : undefined }; };
    const skip = (e: unknown): null => { if (e instanceof EditorCoreError) throw e; if (noAnswer(e)) away = true; return null; };
    try {
      const kept = desks.remembered();
      void lastWork.open(wsRef.current, kept);
      const s = await kept; // host kv: async, may fail (then nothing is restored)
      if (!still()) return;
      if (!s) { away = notReached(openTabs.failure(wsRef.current, desks.idNow())); return; }
      const seen = new Set<string>();
      const orderedPaths = s.paths.map((p) => { try { return relPath(p, true); } catch { return ""; } }).filter((p) => { if (!p || seen.has(p)) return false; seen.add(p); return true; });
      const activeTarget = !keepFront && s.active ? (() => { try { return relPath(s.active, true); } catch { return ""; } })() : "";
      const wantActive = activeTarget && orderedPaths.includes(activeTarget) ? activeTarget : null;
      const loadedByPath = new Map<string, Tab>();

      // Load the active tab first so it becomes interactive immediately without waiting on background tabs.
      if (wantActive && !tabsRef.current.some((t) => t.path === wantActive)) {
        const activeTab = await loadTabRecord(wantActive, seq, true).catch(skip);
        if (!still()) return;
        if (activeTab && !tabsRef.current.some((t) => t.path === wantActive)) {
          loadedByPath.set(wantActive, activeTab);
          tabsRef.current = [...tabsRef.current, activeTab];
          setTabs(tabsRef.current);
          if (canActivate()) activate(wantActive, frontAt(wantActive, s), true);
          revealInTree(wantActive);
        }
      }

      // Load remaining tabs concurrently without intermediate activate() calls.
      const remaining = orderedPaths.filter((p) => p !== wantActive && !tabsRef.current.some((t) => t.path === p));
      if (remaining.length) {
        const results = await Promise.all(remaining.map(async (p) => [p, await loadTabRecord(p, seq, true).catch(skip)] as const));
        if (!still()) return;
        for (const [p, t] of results) if (t) loadedByPath.set(p, t);
        if (loadedByPath.size > 0) {
          const order = new Map(orderedPaths.map((p, i) => [p, i]));
          const existing = tabsRef.current;
          const existingPaths = new Set(existing.map((t) => t.path));
          const additions = orderedPaths.map((p) => loadedByPath.get(p)).filter((t): t is Tab => !!t && !existingPaths.has(t.path));
          if (additions.length) {
            // Preserve remembered tab order for restored tabs while keeping any user-opened tabs intact.
            const merged = [...existing, ...additions];
            const restoredSet = new Set(orderedPaths);
            const restoredOrdered = merged.filter((t) => restoredSet.has(t.path)).sort((a, b) => (order.get(a.path) ?? 0) - (order.get(b.path) ?? 0));
            const others = merged.filter((t) => !restoredSet.has(t.path));
            // In a project a file opened meanwhile is most often the one its press asked for: it goes last, as any newly opened one.
            tabsRef.current = desks.idNow() === null ? [...others, ...restoredOrdered] : [...restoredOrdered, ...others];
            setTabs(tabsRef.current);
            for (const t of additions) revealInTree(t.path);
          }
        }
      }

      if (!still() || !canActivate()) return;
      if (wantActive && tabsRef.current.some((t) => t.path === wantActive) && activeRef.current !== wantActive) {
        activate(wantActive, frontAt(wantActive, s), true);
      } else if (!activeRef.current && tabsRef.current.length) {
        activate(tabsRef.current[0].path, undefined, true);
      }
    } catch (e) {
      if (!(e instanceof EditorCoreError)) throw e;
      // The remembered files are all still there; only the editor is missing. They stay owed, and the stored list is not
      // written over with the empty strip (`restoring` stays set) until a later load brings them back.
      if (still()) { oweTabs(); setError(explain(e)); }
    } finally { if (still()) { if (away) oweTabs(); if (!restoreOwed.current) { oweNoTabs(); restoring.current = false; setRestored((n) => n + 1); } desks.arrived(); } }
  }, [activate, loadTabRecord, openTabs, revealInTree]);

  /** Where you left off in the code (Labs, ./leftoff): after a break, where the person stopped, once. */
  const launched = useRef<Promise<boolean>>(Promise.resolve(false));
  const leftOff = useLeftOff({
    work: lastWork, launched: () => launched.current, workspace: () => wsRef.current, restored, taken: folderGone || storageTaken, docOf: (p) => stateOf(p)?.doc,
    go: async (path, line) => {
      await openFile(path);
      const doc = stateOf(path)?.doc;
      if (line && doc && activeRef.current === path) activate(path, line(doc));
    },
  });

  // Remember the open files, the one in front and its cursor, per workspace (session.ts: debounced, written to host kv).
  // `restored` re-runs this once the restore is over, so tabs opened while the read was out are remembered too.
  const openPaths = tabs.map((t) => t.path).join("\n");
  useEffect(() => {
    if (restoring.current || desks.id !== desks.idNow()) return; // drawn before a switch to another project: that one's tabs are kept already
    openTabs.save(wsRef.current, toSession(openPaths ? openPaths.split("\n") : [], active, { line: cursor.current.line, column: cursor.current.col }), desks.id);
  }, [openPaths, active, openTabs, restored, cursor, desks.id]);

  // The open files' rows in Mini's sidebar follow the tabs: which are open, which is in front, and which has edits not saved yet.
  const tabRows = tabs.map((t) => `${t.dirty ? "*" : ""}${t.path}`).join("\n");
  useEffect(() => {
    if (restoring.current) return;
    const t = setTimeout(() => { void act.current.sendRows().catch(() => { /* the next change publishes again */ }); }, 150);
    return () => clearTimeout(t);
  }, [tabRows, active, restored]);

  /**
   * Format document (More, Alt+Shift+F): lay the file in front out again (format.ts; JSON only), as one undo step. Text
   * that does not parse is not touched: the notice says why, with the line. Nothing is written to disk; the person saves.
   */
  const formatDocument = () => {
    const p = activeRef.current, v = view.current, core = loadedEditorCore();
    const t = tabsRef.current.find((x) => x.path === p);
    if (!p || !v || !core || !t || t.kind !== "text" || modeRef.current !== "edit") return;
    if (!canFormat(t.lang)) { mini.ui.toast(FORMAT_JSON_ONLY); return; }
    const r = formatText(v.state.doc.toString(), t.lang);
    if (!r.ok) { setError(`Could not format ${t.name}. ${r.reason} Nothing was changed.`); return; }
    setError(null);
    if (!r.changed) { mini.ui.toast(`${t.name} is already formatted`); return; }
    core.replaceDocOnce(v, r.text);
    mini.ui.toast(`Formatted ${t.name}`);
  };

  const openMore = (at: { x: number; y: number }) => {
    setMoreMenu(at);
    neighbours.look();
    void Promise.resolve(mini.addOns?.menu(COMMAND_POINT)).then((rows) => { if (rows) setAddOnRows(rows); }, () => {});
  };

  /**
   * Run an add-on's command on the selection, or on the whole file with nothing selected (addOns.ts). The answer goes in as one
   * undo step and nothing is written to disk. If the person typed or moved to another file meanwhile, the answer is for text that is
   * no longer there, so it is left out and that is said.
   */
  const runAddOn = async (row: AddOnMenuItem) => {
    const p = activeRef.current, v = view.current, core = loadedEditorCore();
    const t = tabsRef.current.find((x) => x.path === p);
    if (!p || !v || !core || !t || t.kind !== "text" || modeRef.current !== "edit") return;
    if (addOnBusy.current) { mini.ui.toast("Another command is still running"); return; }
    addOnBusy.current = true;
    const doc = v.state.doc, { from, to } = v.state.selection.main, before = doc.toString();
    const slow = setTimeout(() => mini.ui.toast(`${row.from} is working on ${t.name}…`), 1_000);
    setError(null);
    try {
      const r = await mini.addOns.run(COMMAND_POINT, row.id, inputFor(before, { from, to }, t.name, t.lang));
      if (!r.ok) { setError(`${row.title} did not run. ${r.error.message}`); return; }
      const answer = answerOf(r.output);
      if (!answer.ok) { setError(`${row.title} did not run. ${row.from}: ${answer.reason}`); return; }
      const say = (own: string) => mini.ui.toast(answer.message ? `${row.from}: ${answer.message}` : own);
      const next = answer.text === undefined ? before : placed(before, { from, to }, answer.text);
      if (next === before) { say(`${row.title} changed nothing in ${t.name}`); return; }
      if (activeRef.current !== p || view.current !== v || !v.state.doc.eq(doc)) { mini.ui.toast(`${t.name} changed while ${row.from} was working, so its answer was left out`); return; }
      core.replaceDocOnce(v, next);
      say(`${row.title}: changed ${t.name}`);
    } catch (e) { setError(`${row.title} did not run. ${(e as Error).message}`); }
    finally { clearTimeout(slow); addOnBusy.current = false; }
  };

  /** Run and fix (Labs, ./run): a save may run the command again. */
  const runSaved = useRef<() => void>(() => {}), pageSaved = useRef<(path: string) => boolean>(() => false);
  /**
   * Save the file in front, or with `autoPath` autosave that file (in front or not). An autosave asks nothing and says
   * nothing when it works: it is held back wherever Save would need the person (autosave.ts `autosaveHold`), and a file
   * found changed on disk gets the changed-on-disk banner instead of being written. `asked`: the person asked for that file
   * to be saved, from somewhere else than its tab, so the setting does not matter.
   */
  /** Whether the file is gone from the folder. Its tab then says so, with the ways to keep the text. */
  const noteMissing = useCallback(async (path: string): Promise<boolean> => {
    const st = await fsx.stat(path).catch(() => null);
    if (st?.exists !== false || !desks.tab(path)) return false;
    autoFailed.current.delete(path);
    patchTab(path, { missing: true });
    return true;
  }, [patchTab]);
  /** The file is there again: what it says now is compared with the text here like any file that changed on disk. */
  const noteFound = useCallback((path: string, disk: string, mtime?: number) => {
    const core = loadedEditorCore();
    const ours = oursOn(path, disk);
    if (ours) { patchTab(path, { missing: false, unavailable: false }); heldAs(path, ours, disk, mtime); return; }
    const same = !desks.tab(path)?.external && saved.current.get(path)?.toString() === disk.replace(/\r\n?/g, "\n");
    if (!saved.current.has(path) && core) saved.current.set(path, core.Text.of(disk.split(/\r\n?|\n/)));
    noteEnding(path, disk);
    if (!same && saved.current.has(path) && !isEdited(path)) { patchTab(path, { missing: false, unavailable: false }); void reload(path, true); return; } // no text of the person's to compare it with
    patchTab(path, { missing: false, unavailable: false, external: !same, ...(mtime === undefined ? {} : { mtime }) });
  }, [patchTab]);

  const save = useCallback(async (closeAfter = false, autoPath?: string, asked = false) => {
    const auto = autoPath !== undefined;
    if (!auto) gridLink.commit();
    const p = auto ? autoPath : activeRef.current, v = view.current;
    // An edited file is first made what its project asks for (./indent): spaces at line ends, a last line that ends.
    if (p && isEdited(p) && !folderTaken() && !desks.tab(p)?.external) indents.now()?.tidy(p, auto);
    const t = desks.tab(p);
    // What is saved: the text in front as the view holds it, or for an autosave the file's own buffer, in front or not.
    const doc = auto ? (p ? stateOf(p) : undefined)?.doc : v?.state.doc;
    if (!p || !t || t.kind !== "text" || !doc) return false;
    // A write under the old name while Files renames the file would make a second one.
    if (renameBusy.current) { if (!auto) mini.ui.toast("Wait for the rename to finish, then save"); return false; }
    if (auto) {
      const base = saved.current.get(p);
      const edited = t.dirty || !base || !doc.eq(base);
      if (folderTaken() || autosaveHold(asked || autosaveOn(), { ...t, dirty: edited }, !asked && autoFailed.current.has(p))) return false;
    }
    // The folder was taken back on the map: nothing is written or read, the text stays in its buffer, and the banner says why.
    if (folderTaken()) { setHeld({ kind: "save", name: t.name }); return false; }
    if (t.unavailable && !t.missing) { askCopy(p); return false; }
    if (t.live) { setSaveAs({ token: Symbol(), path: p, name: t.name, closeAfter: false, copy: true }); return false; }
    if (t.draft) { setSaveAs({ token: Symbol(), path: p, name: t.saveAs ?? freeName(nameFor(t.name, t.lang), 0), closeAfter }); return false; }
    const ws = wsRef.current, seq = contextSeq.current;
    const previous = saves.current.get(p);
    if (!auto) setError(null);
    let pending!: Promise<boolean>;
    pending = (async () => {
      if (previous) await previous;
      if (seq !== contextSeq.current) return false;
      const currentTab = () => desks.tab(p);
      const keepDraft = () => {
        patchTab(p, { external: true });
        // An autosave the person did not ask for: the changed-on-disk banner alone says it, with the ways out.
        if (!auto) setError("The file changed on disk. Your draft is still open and has not overwritten it.");
        return false;
      };
      if (!currentTab()) return false;
      // A Save that was under way when the pause ended has already written this text.
      if (auto && saved.current.get(p)?.eq(doc)) return true;
      const missing = !!currentTab()?.missing;
      const now = currentTab();
      if (now && undone(now)) { await reload(p, true); return !desks.tab(p)?.external; }
      if (now?.external && !missing) {
        // Unless what the disk holds is what is here, or what these edits began from.
        const disk = await fsx.read(p).catch(() => undefined);
        if (disk === undefined || seq !== contextSeq.current) return keepDraft();
        if (!now.apart && saved.current.get(p)?.toString() === disk.replace(/\r\n?/g, "\n")) patchTab(p, { external: false }); // that change was taken back
        else if (!oursOn(p, disk)) return keepDraft();
      }
      let wrote = false, before: string | undefined;
      try {
        // Gone, and the person asked for it back: there is no text on disk to compare with.
        const gone = missing && (await fsx.stat(p)).exists === false;
        let base = saved.current.get(p) ?? (gone ? doc : undefined);
        if (!base && !missing) throw new Error("Could not verify the last loaded version.");
        const disk = gone ? "" : await fsx.read(p);
        before = disk;
        if (seq !== contextSeq.current || !currentTab()) return false;
        let same = gone || disk.replace(/\r\n?/g, "\n") === base?.toString();
        const ours = same || !base ? undefined : oursOn(p, disk);
        if (ours) {
          patchTab(p, { missing: false, unavailable: false });
          heldAs(p, ours, disk, undefined);
          if (!isEdited(p)) { if (!auto) setSavedSaid((s) => ({ name: t.name, n: s.n + 1 })); return true; }
          base = ours; same = true;
        }
        if (!base || (missing && !same)) { noteFound(p, disk); return desks.tab(p)?.external ? keepDraft() : !isEdited(p); }
        // Nothing was typed here, so there is no draft to keep: the new text goes in, as it does when the change is noticed by itself.
        if (!same && doc.eq(base) && !isEdited(p)) { await reload(p, true); return !desks.tab(p)?.external; }
        if (!same || (currentTab()?.external && !missing)) return keepDraft();
        wrote = true;
        // Every file keeps the line endings it had on disk, which the document does not hold; in a table (Labs, grid/) a break inside a cell is its own kind.
        const out = gone ? doc.toString().replaceAll("\n", crlf.current.has(p) ? "\r\n" : "\n") : labSwitchOn("labsGrid") && isGridPath(t.name) ? keepLineEndings(disk, doc.toString()) : endingsForSave(disk, doc.toString(), indents.now()?.eol(p));
        await fsx.write(p, out, gone);
        noteEnding(p, out);
        if (gone) refreshTree();
        if (t.name === ".editorconfig") indents.now()?.check();
        if (seq !== contextSeq.current || !currentTab()) return false;
        taskCode.saved(p, base, doc); codeTodos.saved(p, base, doc);
        saved.current.set(p, doc);
        const st = await fsx.stat(p).catch(() => null);
        if (seq !== contextSeq.current || !currentTab()) return false;
        const current = stateOf(p);
        const clean = (current?.doc.eq(doc) ?? false) && saves.current.get(p) === pending;
        if (clean) saver.discard(ws, p);
        else if (current) saver.schedule(ws, p, () => draftSource(ws, p)); // bind edits during the write to the new disk baseline
        patchTab(p, { dirty: !clean, mtime: st?.mtime ?? t.mtime, external: false, restored: undefined, gone: false, ...(missing ? { missing: false, unavailable: false } : {}) });
        setRev((r) => r + 1);
        autoFailed.current.delete(p); unsure.current.delete(p);
        const said = autoSaid.current.get(p);
        if (said && autoSaid.current.delete(p)) setError((now) => (now === said ? null : now));
        // Where the bar goes on to say what the page being built makes of it, a note over that would say it twice.
        const told = pageSaved.current(p);
        // For the file in front the status bar goes from Unsaved to Saved; a notice as well lay over the buttons above it (Commit, a run's errors).
        if (!auto) { if (clean && activeRef.current === p) setSavedSaid((s) => ({ name: t.name, n: s.n + 1 })); else if (!told) mini.ui.toast(`Saved ${t.name}`); }
        if (!asked) runSaved.current();
        if (pinsRef.current.has(p)) void act.current.refreshPlaces(); // a saved edit may have taken the kept spot with it
        return clean;
      } catch (e) {
        if (seq !== contextSeq.current) return false;
        if (!wrote && !missing && await noteMissing(p)) return false;
        const text = `Could not save ${t.name}: ${explain(e)}`;
        if (wrote) unsure.current.set(p, doc);
        if (auto) { autoFailed.current.add(p); autoSaid.current.set(p, text); if (notReached(e)) autoAgain(p); }
        setError(text);
        if (saveFailureKind(e) === "readonly") setReadOnly({ path: p, text });
        if (premendedOn()) {
          // Keep the edits as a draft now, stamped after the failure: a write that stopped part way leaves the file newer than
          // a draft kept before it, and such a draft would not come back (drafts.ts shouldRestore). The card says "keeps a
          // copy" only when this worked.
          const src = draftSource(ws, p);
          if (src) store.save(ws, p, src.text, src.mtime, src.external, src.base, undefined, src.crlf);
          const kept = !!src && await store.confirmed(ws, p, src.text);
          const still = wrote && saveFailureKind(e) === "full" && before !== undefined && await fsx.read(p).then((now) => now === before, () => false);
          if (ws !== wsRef.current || draftSource(ws, p)?.text !== src?.text) return false;
          setSaveFail({ path: p, text, card: saveFailureCard({ name: t.name, error: e, wrote, kept, still }) });
        }
        return false;
      }
    })();
    saves.current.set(p, pending);
    setSaving(new Set(saves.current.keys()));
    try { return await pending; } finally {
      if (saves.current.get(p) === pending) saves.current.delete(p);
      setSaving(new Set(saves.current.keys()));
    }
  }, [patchTab, saver]);

  /** Every file with unsaved edits, one after another. The one in front goes first, as Save does it: that takes away an older error, and must not take one of the others. */
  const saveAll = async () => {
    const seq = contextSeq.current, front = (p: string) => Number(p === activeRef.current), paths = toSave(tabsRef.current).sort((a, b) => front(b) - front(a));
    let done = 0, failed = 0;
    for (const p of paths) {
      const ok = p === activeRef.current ? await save() : await save(false, p, true);
      if (seq !== contextSeq.current || folderTaken()) return;
      if (ok || !isEdited(p)) done++; else if (!desks.tab(p)?.external && !desks.tab(p)?.missing) failed++;
    }
    mini.ui.toast(savedWords(done, tabsRef.current, failed));
  };

  /** Let go of the text of a file that is open nowhere any more, with the draft of it. */
  const forget = (path: string) => {
    states.current.delete(path); saved.current.delete(path); unsure.current.delete(path); changes.end(path); indents.now()?.end(path);
    saver.discard(wsRef.current, path); // closed without saving: the edits were given up
    autosaver.cancel(path); autoFailed.current.delete(path); grid.forget(path); outline.forget(path); logs.forget(path); database.forget(path);
  };

  const doClose = useCallback((path: string): ClosedFile | undefined => {
    const list = tabsRef.current; const i = list.findIndex((t) => t.path === path), t = list[i];
    if (!t) return undefined;
    // Still open in another project (./desk): only this tab goes, and its text stays there with any edits.
    const elsewhere = desks.holds(path);
    if (activeRef.current === path) { keepPlace(); if (elsewhere) stash(); }
    const st = stateOf(path), base = saved.current.get(path), head = st?.doc.lineAt(st.selection.main.head);
    if (!elsewhere) together.now.current?.tabClosed(path);
    const file = t.live ? undefined : closed.current.add({
      path, name: t.name, lang: t.lang, index: i, sourceUrl: t.sourceUrl,
      ...(st && head ? { line: head.number, column: st.selection.main.head - head.from + 1 } : {}),
      ...(st && !elsewhere && !base?.eq(st.doc) ? { edits: { text: st.doc.toString(), base: base?.toString() } } : {}),
    });
    const next = list.filter((t) => t.path !== path);
    if (!elsewhere) forget(path);
    if (activeRef.current === path) { activeRef.current = null; stash(); }
    setTabs(next); tabsRef.current = next;
    if (activeRef.current === null && next.length) activate((next[i] ?? next[i - 1]).path); else if (!next.length) { activeRef.current = null; setActive(null); setSel(null); }
    return file;
  }, [activate, saver]);

  /** Once every save under way is over, in this workspace: nothing is closed under a write, and a press meanwhile still counts. */
  const afterSaves = (then: () => void) => {
    if (!saves.current.size) { then(); return; }
    const seq = contextSeq.current;
    void Promise.allSettled([...saves.current.values()]).then(() => new Promise((r) => setTimeout(r))).then(() => { if (live(seq)) afterSaves(then); });
  };
  /** With "Save automatically" on, a file closed before its pause is over is saved then, not asked about: only where Save would need an answer. */
  const savesItself = (t: Tab): boolean => !t.live && !folderTaken() && isEdited(t.path) && !autosaveHold(autosaveOn(), { ...t, dirty: true }, autoFailed.current.has(t.path));
  const closeTab = (path: string) => {
    if (saves.current.size > 0) { afterSaves(() => closeTab(path)); return; }
    const t = tabsRef.current.find(x => x.path === path);
    if (!t) return;
    const buffer = stateOf(path), baseline = saved.current.get(path);
    const dirty = buffer && baseline ? !buffer.doc.eq(baseline) : t.dirty;
    if (dirty && !desks.holds(path) && savesItself(t)) {
      const seq = contextSeq.current;
      void save(false, path).then((clean) => { if (live(seq) && tabsRef.current.some((x) => x.path === path)) { if (clean) closeTab(path); else setConfirmClose({ path }); } });
    } else if (!desks.holds(path) && (dirty || together.now.current?.losing(path))) setConfirmClose({ path });
    else doClose(path);
  };

  /** Changes › Unsaved changes: the file as it was last saved, as one step that Undo or the line's own button takes back. */
  const givenUp = useRef<{ path: string; text: string } | null>(null);
  const backToSaved = () => {
    const path = activeRef.current, v = view.current, core = loadedEditorCore(), base = path === null ? undefined : saved.current.get(path);
    if (path === null || !v || !core || !base || !isEdited(path) || saves.current.has(path)) return;
    givenUp.current = { path, text: v.state.doc.toString() };
    core.replaceDocOnce(v, base.toString());
    setRev((r) => r + 1); // Changes reads the text again
    mini.ui.toast(`${basename(path)} is back as you last saved it`, EDITS_BACK);
  };
  const editsBack = async () => {
    const was = givenUp.current;
    givenUp.current = null;
    if (!was) return;
    try { await openFile(was.path); } catch { givenUp.current = was; return; } // it says itself what went wrong
    const v = view.current, core = loadedEditorCore();
    if (!v || !core || activeRef.current !== was.path) return;
    if (isEdited(was.path)) { mini.ui.toast(`${basename(was.path)} has newer edits, so the earlier ones were not put back`); return; }
    core.replaceDocOnce(v, was.text);
    setRev((r) => r + 1);
  };

  /** Close every file but one. A file with edits not saved stays open, and the line says so. */
  const closeOthers = (keep: string, saved = false) => {
    if (saves.current.size > 0) { afterSaves(() => closeOthers(keep, saved)); return; }
    const own = saved ? [] : tabsRef.current.filter((t) => t.path !== keep && savesItself(t));
    if (own.length) { const seq = contextSeq.current; void Promise.all(own.map((t) => save(false, t.path))).then(() => { if (live(seq)) closeOthers(keep, true); }); return; }
    const others = tabsRef.current.filter((t) => t.path !== keep), stay = others.filter((t) => t.draft || t.live || t.unavailable || isEdited(t.path));
    if (activeRef.current !== keep) activate(keep);
    for (const t of others) if (!stay.includes(t)) doClose(t.path);
    if (stay.length) mini.ui.toast(stay.length === 1 ? `${stay[0]?.name} has unsaved edits, so it stays open` : `${stay.length} files have unsaved edits, so they stay open`);
  };

  const resolveClose = (review: NonNullable<typeof confirmClose>, choice: "cancel" | "discard" | "save") => {
    if (closeReview.current !== review) return;
    setConfirmClose(null);
    if (choice !== "cancel") afterSaves(() => endClose(review, choice));
  };
  const endClose = (review: NonNullable<typeof confirmClose>, choice: "discard" | "save") => {
    if (!tabsRef.current.some(tab => tab.path === review.path)) return;
    if (choice === "discard") {
      const file = doClose(review.path);
      dropped.current = file?.edits ? file.id : null;
      if (file?.edits) mini.ui.toast(`Closed ${file.name} without saving`, BRING_BACK);
      return;
    }
    if (activeRef.current !== review.path) activate(review.path);
    const shared = tabsRef.current.find((t) => t.path === review.path && t.live);
    if (shared) { setSaveAs({ token: Symbol(), path: review.path, name: shared.name, closeAfter: true, copy: true }); return; }
    if (activeRef.current === review.path) void save(true).then(clean => { if (clean) doClose(review.path); });
  };

  /**
   * Bring back a file that was closed: the one named, or the last. It goes where it was, at its line, with the edits given up
   * when it was closed; one Undo takes those out again. Edits that no longer fit are never lost: when the file changed on disk
   * meanwhile the changed-on-disk notice offers both versions, and when it is gone or has newer edits they come back as a draft.
   */
  const reopenClosed = async (id = closed.current.last(tabsRef.current.map((t) => t.path))?.id): Promise<void> => {
    const file = id === undefined ? undefined : closed.current.get(id), seq = contextSeq.current;
    if (!file) { mini.ui.toast("That file was already reopened"); return; }
    if (folderTaken()) { setHeld({ kind: "open", name: file.name }); return; }
    closed.current.take(file.id);
    const { path, name, edits } = file;
    const place = (at: string) => {
      const list = tabsRef.current, from = list.findIndex((t) => t.path === at);
      if (from < 0) return;
      tabsRef.current = putAt(list, from, file.index);
      setTabs(tabsRef.current);
    };
    const asDraft = (why: string) => {
      openDraft({ text: edits?.text, title: name, language: file.lang, sourceUrl: file.sourceUrl });
      if (why) mini.ui.toast(why);
    };
    if (path.startsWith("draft:")) { asDraft(""); const at = activeRef.current; if (at?.startsWith("draft:")) place(at); return; }
    const wasOpen = tabsRef.current.some((t) => t.path === path);
    try { await openFile(path, { line: file.line, column: file.column }); }
    catch { if (edits && live(seq)) asDraft(`${name} could not be opened, so your edits are back as a draft`); return; }
    if (!live(seq)) return;
    if (!wasOpen) place(path);
    const st = stateOf(path), core = loadedEditorCore();
    if (!edits || st?.doc.toString() === edits.text) return;
    if (!st || !core || isEdited(path)) { asDraft(`${name} has other edits now, so the earlier ones are back as a draft`); return; }
    const moved = saved.current.get(path)?.toString() !== edits.base;
    if (activeRef.current === path && view.current) {
      const v = view.current;
      core.replaceDocOnce(v, edits.text);
      const line = v.state.doc.line(Math.min(file.line ?? 1, v.state.doc.lines)), head = Math.min(line.to, line.from + (file.column ?? 1) - 1);
      v.dispatch({ selection: core.EditorSelection.cursor(head), effects: core.EditorView.scrollIntoView(head, { y: "center" }) });
    } else {
      states.current.set(path, st.update({ changes: { from: 0, to: st.doc.length, insert: edits.text } }).state);
      const ws = wsRef.current;
      saver.schedule(ws, path, () => draftSource(ws, path));
    }
    patchTab(path, { dirty: true, ...(moved ? { external: true, apart: true } : {}) });
    mini.ui.toast(`Your edits to ${name} are back`);
  };

  /** Whether the buffer of `path` differs from what was last saved or loaded, as of this instant (the tab's flag can lag a keystroke behind). */
  const isEdited = (path: string): boolean => { const st = stateOf(path), base = saved.current.get(path); return !!st && (!base || !st.doc.eq(base)); };

  /** The same file in the workspace's other projects (Labs, ./desk): which have it, and the one it is compared with. */
  const twins = useTwins({
    word: desks.word, workspace: wsRef, front: frontFile, against: mode === "diff" ? diffAgainst : null, taken: folderGone,
    docOf: (p) => stateOf(p)?.doc, takeIn: () => gridLink.commit(), edited: isEdited, crlf: (p) => crlf.current.has(p),
    change: (p, spec) => changeBuffer(p, spec), undo: () => { const v = view.current; if (v && loadedEditorCore()?.undo(v)) setRev((r) => r + 1); },
    compare: (base) => { gridLink.commit(); setDiffBase(base); setMode("diff"); }, openThere: (project, p) => { setMode("edit"); finding?.openThere(project, p); },
    made: (p) => { void forgetMakers(new Set([p])); refreshTree(); },
  });
  /** How the workspace's projects are set up, side by side (Labs, ./desk). */
  const setup = useSetup({
    word: desks.word, here: desks.here, taken: folderGone, empty: !tabs.length && !desks.coming,
    docOf: (p) => stateOf(p)?.doc, takeIn: () => gridLink.commit(), edited: isEdited, crlf: (p) => crlf.current.has(p),
    compare: (p, project, there) => { void openFile(p).then(() => { twins.seen(there); setDiffBase(twinBase(project.id)); setMode("diff"); }, () => {}); },
    made: (list) => { void forgetMakers(new Set(list)); list.forEach(twins.seen); refreshTree(); },
  });

  /** Replace the buffer with the file on disk (also how a restored draft is discarded). `unlessEdited`: an automatic reload gives way to a keystroke that landed while the file was being read. */
  const reload = useCallback(async (path: string, unlessEdited = false) => {
    const seq = contextSeq.current;
    const reviewedDraft = unlessEdited ? undefined : stateOf(path)?.doc;
    const reviewedBase = saved.current.get(path);
    if (!unlessEdited && (!reviewedDraft || saves.current.has(path))) return;
    try {
      const st = await fsx.stat(path), text = await fsx.read(path); // in this order: a write in between is found by the next look
      if (!live(seq)) return;
      const cur = states.current.get(path), core = loadedEditorCore(); if (!cur || !core) return;
      const unread = unlessEdited ? null : diskUnread(basename(path), { text });
      if (unread) { setError(unread); return; }
      if (unlessEdited && isEdited(path)) { patchTab(path, { external: true, mtime: st.mtime }); return; }
      const isActive = activeRef.current === path && view.current;
      const base = isActive ? view.current!.state : cur;
      if (!unlessEdited && (!reviewedDraft?.eq(base.doc) || reviewedBase !== saved.current.get(path) || saves.current.has(path))) {
        if (isActive) mini.ui.toast("Kept your newer edits. Review your draft before discarding it again.");
        return;
      }
      // Only the lines that differ are replaced, so the cursor and what Undo still holds stay with the text they belong to.
      // Edits given up on a press are a step of their own, which Undo and the line's button take back.
      const was = base.doc.toString(), given = !unlessEdited && isEdited(path);
      const tr = base.update({ changes: lineChanges(was, text), annotations: given ? core.isolateHistory.of("full") : core.Transaction.addToHistory.of(false) });
      saved.current.set(path, tr.state.doc); noteEnding(path, text);
      if (isActive) view.current!.dispatch(tr); else states.current.set(path, tr.state);
      changes.begin(path, tr.state.doc); // what came from the disk is the new starting point
      indents.now()?.again(path, tr.state.doc.toString(), desks.tab(path)?.lang ?? null);
      saver.discard(wsRef.current, path);
      patchTab(path, { dirty: false, mtime: st.mtime, external: false, apart: false, restored: undefined });
      if (given && isActive) { givenUp.current = { path, text: was }; mini.ui.toast(`${basename(path)} is as it is on the disk`, EDITS_BACK); }
      setRev((r) => r + 1);
      if (pinsRef.current.has(path)) void act.current.refreshPlaces();
    } catch (e) { if (live(seq) && (unlessEdited || !(await noteMissing(path)))) setError((unlessEdited ? null : diskUnread(basename(path), { error: e })) ?? explain(e)); }
  }, [patchTab, saver, noteMissing]);

  /** The edits that kept the disk version out are undone, so nothing stands in its way any more. */
  const undone = (t: Tab): boolean => !!t.external && !t.unavailable && !t.missing && saved.current.has(t.path) && !isEdited(t.path);
  /** Which text of ours the disk holds, when it is not the one last known to be there: what is in the tab now, or that of such a Save. */
  const oursOn = (path: string, disk: string): Text | undefined => { const plain = disk.replace(/\r\n?/g, "\n"); return [stateOf(path)?.doc, unsure.current.get(path)].find((doc) => doc?.toString() === plain); };
  /** The file holds `doc`, so that is what was saved last; only what was typed after it is unsaved. */
  const heldAs = (path: string, doc: Text, disk: string, mtime: number | undefined) => {
    const ws = wsRef.current, clean = !!stateOf(path)?.doc.eq(doc);
    saved.current.set(path, doc); noteEnding(path, disk); unsure.current.delete(path);
    if (clean) saver.discard(ws, path); else saver.schedule(ws, path, () => draftSource(ws, path));
    patchTab(path, { dirty: !clean, external: false, apart: false, restored: undefined, ...(mtime === undefined ? {} : { mtime }) });
    setRev((r) => r + 1);
  };
  /** What an open file reads on the disk now: the same text (written again, or by our own Save) is no change, a new one goes in unless there are edits here. */
  const follow = useCallback(async (path: string, text: string, mtime: number, seq: number): Promise<void> => {
    const now = desks.tab(path); // as it is after the wait: saved, edited or closed meanwhile
    if (seq !== contextSeq.current || !now) return;
    const what = afterComeBack(text, saved.current.get(path)?.toString(), now.dirty || isEdited(path));
    if (what === "same") { const free = now.external && (!now.apart || undone(now)); if (mtime !== now.mtime || free) patchTab(path, { mtime, ...(free ? { external: false, apart: false } : {}) });
      if (free) { const ws = wsRef.current; saver.schedule(ws, path, () => draftSource(ws, path)); } } // its draft no longer says that there is a conflict
    else if (what === "changed") { const ours = saves.current.has(path) ? undefined : oursOn(path, text); if (ours) heldAs(path, ours, text, mtime);
      // Another pane that saved it had its own draft under this name until now: this one's is kept again.
      else { patchTab(path, { external: true, mtime }); const ws = wsRef.current; saver.schedule(ws, path, () => draftSource(ws, path)); } }
    else await reload(path, true);
  }, [patchTab, reload]);

  /** An open file became one that can't be edited here: a log that grew, a text that a program wrote as something else. With edits here it is a conflict; without, the tab shows what opening the file would. */
  const noLongerText = (path: string, instead: Partial<Tab>, mtime: number) => {
    if (saves.current.has(path)) return;
    if (isEdited(path)) { patchTab(path, { external: true, mtime }); return; }
    if (activeRef.current === path) { keepPlace(); setSel(null); }
    states.current.delete(path); saved.current.delete(path); changes.end(path); indents.now()?.end(path); saver.discard(wsRef.current, path);
    patchTab(path, { ...instead, dirty: false, external: false, apart: false, restored: undefined, mtime });
  };

  /** Pick up edits made outside the editor (agent, terminal): reload clean tabs, flag dirty ones. Asking while a pass is running shares it: one return to the app can raise several events. `fresh`: other tabs are on screen now, so it runs once more. */
  const checkExternal = useCallback((fresh = false): Promise<void> => {
    if (takenRef.current.includes(FOLDER_CAP)) return Promise.resolve(); // nothing is read from a folder taken back on the map
    const seq = contextSeq.current;
    two.check(); twins.check(); setup.check();
    indents.now()?.check();
    return flights.run("external", async () => {
      const targets = tabsRef.current.filter((t) => t.kind === "text" && !t.draft);
      await Promise.all(targets.map(async (t) => {
        try {
          const st = await fsx.stat(t.path);
          if (seq !== contextSeq.current) return;
          const now = desks.tab(t.path); // as it is after the wait: saved, edited or closed meanwhile
          if (!now) return;
          // Moved or deleted: one with edits says so over the text, one with nothing to lose in the status bar.
          if (st.exists === false) { if (now.dirty || isEdited(now.path)) { if (!now.missing) patchTab(now.path, { missing: true }); } else if (!now.gone) patchTab(now.path, { gone: true }); return; }
          if (now.gone) patchTab(now.path, { gone: false });
          if (now.missing) { const text = await fsx.read(now.path); if (seq === contextSeq.current && desks.tab(now.path)?.missing) noteFound(now.path, text, st.mtime); return; }
          if (st.mtime === now.mtime && !undone(now)) return;
          const text = st.size > MAX_OPEN_BYTES ? null : await fsx.read(now.path).catch((e: unknown) => { if (isNotText(e)) return null; throw e; });
          if (text !== null && !looksBinary(text)) { await follow(now.path, text, st.mtime, seq); return; }
          const instead = st.size > MAX_OPEN_BYTES ? tooLarge(st.size) : text === null && await isOlder(now.path) ? OLD_TEXT : notText(text);
          if (seq === contextSeq.current) noLongerText(now.path, instead, st.mtime);
        } catch (e) {
          // The host would not read what is there now: a file with edits says that it changed. Any other tab stays as it is.
          const now = seq === contextSeq.current ? desks.tab(t.path) : undefined;
          if (now && isEdited(now.path) && !now.external && diskUnread(now.name, { error: e })) patchTab(now.path, { external: true });
        }
      }));
    }, { fresh, stale: () => seq !== contextSeq.current });
  }, [flights, patchTab, follow, noteFound]);

  useEffect(() => {
    diskReviewRequest.current++;
    setDiskReview(null);
    return () => { diskReviewRequest.current++; };
  }, [active]);

  const compareDisk = async (path: string) => {
    if (activeRef.current !== path || !view.current) return;
    const draft = view.current.state.doc.toString(), seq = contextSeq.current;
    const request = ++diskReviewRequest.current;
    const stillHere = () => seq === contextSeq.current && request === diskReviewRequest.current && activeRef.current === path;
    try {
      const disk = await fsx.read(path), unread = diskUnread(basename(path), { text: disk });
      if (unread) { if (stillHere()) setError(unread); return; }
      if (stillHere()) setDiskReview({ path, disk, draft, own: saved.current.get(path)?.toString() ?? draft });
    } catch (e) {
      if (stillHere() && !(await noteMissing(path))) setError(diskUnread(basename(path), { error: e }) ?? `Could not compare the disk version: ${explain(e)}`);
    }
  };

  /** Both versions were seen, and the draft is the one to keep. It goes over the disk version only while that is the one compared; Undo has it as a step. */
  const saveOver = () => {
    const r = diskReview, v = view.current, core = loadedEditorCore();
    setDiskReview(null);
    if (!r || !v || !core || activeRef.current !== r.path || v.state.doc.toString() !== r.draft) return;
    const theirs = r.disk.replace(/\r\n?/g, "\n");
    core.replaceDocOnce(v, theirs); core.replaceDocOnce(v, r.draft);
    saved.current.set(r.path, core.Text.of(theirs.split("\n")));
    patchTab(r.path, { dirty: true, external: false, apart: false, restored: undefined });
    void save();
  };

  const loadIndex = useCallback(async (retry = false) => {
    // A folder taken back on the map is not read: the list says so (accessTaken.ts), and the next open after it is put back reads it.
    if (folderTaken() || (retry ? indexed.current !== "failed" : indexed.current)) return;
    indexed.current = true;
    const seq = contextSeq.current, turn = folderTurns.current;
    const current = () => live(seq) && turn === folderTurns.current;
    setIndex((i) => ({ ...i, loading: true, error: undefined }));
    try {
      const r = await indexFiles(current);
      if (current()) setIndex({ ...r, loading: false });
    } catch (e) {
      if (!current()) return;
      indexed.current = "failed";
      setIndex((i) => ({ ...i, loading: false, error: explain(e) }));
    }
  }, []);
  const openQuick = useCallback((retry = false) => { setFind(null); setParts(null); setQuick(true); return loadIndex(retry); }, [loadIndex]);
  // Quick Open left open while the folder was taken reads it once it is put back.
  useEffect(() => { if (quick && !folderGone && !indexed.current) void openQuick(); }, [quick, folderGone, openQuick]);

  const openNewFile = (dir = fileList.into, name = "") => {
    if (newFileJob.current) return;
    setNewFileError(null); setNewFileThere(null);
    setNewFile({ name, dir });
  };
  const closeNewFile = () => { if (!newFileJob.current) setNewFile(null); };

  const createFile = async () => {
    if (!newFile?.name.trim() || newFileJob.current) return;
    const { name, dir } = newFile;
    const seq = contextSeq.current, pick = picks.current;
    const ticket = Symbol();
    newFileJob.current = ticket;
    setCreatingFile(true);
    setNewFileError(null); setNewFileThere(null);
    let rel = "";
    try {
      rel = relPath(join(dir, relPath(name)), true);
      if (!rel) throw new Error("Give the file a name.");
      const refused = nameRefused(rel);
      if (refused) { setNewFileError(refused); return; }
      await fsx.create(rel);
      if (!live(seq)) return;
      setNewFile(null);
      refreshTree();
      // The new file is on disk, but a newer choice of tab stays in front.
      if (picks.current === pick) void openFile(rel).catch(() => {});
    } catch (e) {
      if (!live(seq)) return;
      const there = (e as { code?: string } | null)?.code === "conflict" ? await fsx.stat(rel).catch(() => null) : null;
      if (!live(seq)) return;
      if (there && there.exists !== false) {
        setNewFileError(`${basename(rel)} is already here${there.kind === "dir" ? ", as a folder" : ""}. Nothing was changed.`);
        if (there.kind !== "dir") setNewFileThere(rel);
      } else setNewFileError(`Could not create the file: ${explain(e)}`);
    } finally {
      if (newFileJob.current === ticket) {
        newFileJob.current = null;
        setCreatingFile(false);
      }
    }
  };

  /** Start renaming a file (open or not) or a folder, or moving it (`move`). A snippet with no file yet is named by saving it. */
  const openRename = (path: string, folder = false, fromList = false, move = false) => {
    if (renameBusy.current || path.startsWith("draft:") || desks.tab(path)?.unavailable) return;
    if (folderTaken()) { mini.ui.toast(`${basename(path)} can't be ${move ? "moved" : "renamed"} until access comes back`); return; }
    if (move) void loadIndex(); // its folders are the ones to choose from
    setRenaming({ path, folder, fromList, ...(move ? { move } : {}) });
  };

  /** Everything the Editor holds for `from`, or for the files in it, goes to the same place under `to`: tabs, edits not saved, Undo, the tree. */
  const moveOpen = (from: string, to: string) => {
    stash();
    const ws = wsRef.current, core = loadedEditorCore();
    const here = tabsRef.current.length, before = desks.every(); // those of other projects too, after the ones on screen
    const move = (t: Tab): Tab => { const path = t.draft ? null : movedPath(t.path, from, to); return path === null ? t : { ...t, path, name: basename(path), lang: langOf(basename(path)) }; };
    const next = before.map(move);
    before.forEach((t, i) => {
      const now = next[i];
      if (!now || now === t) return;
      store.created(ws, now.path);
      changes.renamed(t.path, now.path); grid.renamed(t.path, now.path); two.renamed(t.path, now.path);
      seamFollow.current.rename(t.path, now.path); fileRefs.current.rename(t.path, now.path);
      if (crlf.current.delete(t.path)) crlf.current.add(now.path);
      if (autoFailed.current.delete(t.path)) autoFailed.current.add(now.path);
    });
    moveKeys(states.current, from, to); moveKeys(saved.current, from, to); moveKeys(unsure.current, from, to);
    closed.current.moved(from, to);
    trail.renamed((p) => movedPath(p, from, to) ?? p); way.renamed(from, to);
    together.now.current?.renamed((p) => movedPath(p, from, to));
    tabsRef.current = next.slice(0, here); setTabs(tabsRef.current);
    desks.moved(move); desks.movedStored(from, to);
    const front = activeRef.current === null ? null : movedPath(activeRef.current, from, to);
    if (front !== null) {
      activeRef.current = front; setActive(front); setParts(null); setError(null); setSaveFail(null);
      if (ghostRef.current) setGhost({ ...ghostRef.current, path: movedPath(ghostRef.current.path, from, to) ?? ghostRef.current.path });
    }
    const seq = contextSeq.current;
    before.forEach((t, i) => {
      const now = next[i];
      if (!now || now === t) return;
      // The draft under the old name goes once there is one under the new.
      const src = isEdited(now.path) ? draftSource(ws, now.path) : null;
      if (src) { store.save(ws, now.path, src.text, src.mtime, src.external, src.base, undefined, src.crlf); void store.confirmed(ws, now.path, src.text).then((kept) => { if (kept) saver.discard(ws, t.path); }); }
      else saver.discard(ws, t.path);
      if (!core || now.kind !== "text") return;
      indents.now()?.renamed(t.path, now.path);
      if (now.lang !== t.lang) indents.now()?.again(now.path, stateOf(now.path)?.doc.toString() ?? "", now.lang);
      // Another ending can be another language, and prose wraps where code does not.
      void loadLang(now.lang).then((ext) => {
        const st = live(seq) ? stateOf(now.path) : undefined;
        if (!st) return;
        const effects = [core.langCompartment.reconfigure(ext ?? []), core.wrapCompartment.reconfigure(core.wrapExtension(wrapLinesOn() || wrapsLines(now.path)))];
        if (activeRef.current === now.path && view.current) view.current.dispatch({ effects });
        else states.current.set(now.path, st.update({ effects }).state);
      });
      if (isEdited(now.path)) { saver.schedule(ws, now.path, () => draftSource(ws, now.path)); if (autosaveOn()) autosaver.touch(now.path); }
    });
    fileList.moved(from, to);
    setDirs((all) => Object.fromEntries(Object.entries(all).filter(([dir]) => movedPath(dir, from, to) === null)));
    refreshTree();
    void recentFiles.moved(ws, from, to);
    left.moved(from, to);
    lastWork.moved(from, to);
    void followMove({ workspace: ws, from, to }).then(() => act.current.refreshPlaces()).catch(() => {});
  };

  /** Rename through Files, then follow. Answers why it did not work, or null. */
  const renameTo = async (from: string, typed: string): Promise<string | null> => {
    const name = typed.trim(), to = join(dirname(from), name);
    const refused = name === basename(from) ? null : renameProblem(typed) ?? nameRefused(to);
    if (refused) return refused;
    return to === from ? null : carry(from, to, "files.rename.v1", { path: from, name });
  };
  /** Move through Files into `folder`, then follow. `make`: the folder may have to be made. */
  const moveTo = async (from: string, folder: string, make: boolean): Promise<string | null> => {
    const name = basename(from), to = join(folder, name), seq = contextSeq.current, refused = nameRefused(to);
    if (refused) return refused;
    // Files gives a taken name a number. Here the person is told, as the name is what they know the file by.
    const taken = await fsx.stat(to).then((s) => s.exists !== false, () => false);
    if (!live(seq)) return null;
    if (taken) return `There is already ${name} in ${folder || "the workspace folder"}. Rename one of them first.`;
    return carry(from, to, "files.move.v1", { path: from, to: folder, ...(make ? { makeFolder: true } : {}) });
  };
  /** Have Files bring `from` to `to`, and everything open there with it. */
  const carry = async (from: string, to: string, action: "files.rename.v1" | "files.move.v1", input: Record<string, unknown>): Promise<string | null> => {
    const seq = contextSeq.current, name = basename(to), moving = action === "files.move.v1";
    gridLink.commit();
    const within = desks.every().filter((t) => movedPath(t.path, from, to) !== null);
    if (renameBusy.current || savingCopy.current || within.some((t) => saves.current.has(t.path))) return "The Editor is still saving. Try again in a moment.";
    if (tabsRef.current.some((t) => movedPath(t.path, to, "") !== null)) return `${name} is open in another tab. Close that one first.`;
    if (desks.every().some((t) => movedPath(t.path, to, "") !== null)) return `${name} is open in another project. Close it there first.`;
    renameBusy.current = true;
    for (const t of within) autosaver.cancel(t.path);
    try {
      const out = await mini.call<{ path?: unknown; from?: unknown }>(action, input);
      if (!live(seq)) return null;
      if (out?.from !== from || out.path !== to) return `The ${moving ? "move" : "rename"} could not be confirmed. Refresh the files before you try again.`;
    } catch (e) {
      if (!live(seq)) return null;
      // Files does the renaming (its bookmarks and history follow the name), and somebody can take it out of Mini.
      if (/^No installed app provides files\./.test((e as { message?: string } | null)?.message ?? "")) return `${moving ? "Moving" : "Renaming"} needs the Files app, and it isn't in Mini here. You can add it from the Library.`;
      return `Could not ${moving ? "move" : "rename"} ${basename(from)}: ${explain(e)}`;
    } finally {
      renameBusy.current = false;
      if (live(seq) && autosaveOn()) for (const t of within) if (isEdited(t.path)) autosaver.touch(t.path);
    }
    // The row it was asked from goes away with the old name: the keyboard goes to the new one.
    if (renaming?.fromList) rowAfter.current = to;
    moveOpen(from, to);
    return null;
  };
  const finishRename = async (from: string, typed: string): Promise<string | null> => {
    const seq = contextSeq.current, to = join(dirname(from), typed.trim());
    const why = await renameTo(from, typed);
    if (why || !live(seq)) return why;
    setRenaming(null);
    if (to === from) return null;
    lastRename.current = { from, to };
    mini.ui.toast(`Renamed to ${basename(to)}`, UNDO_RENAME);
    return null;
  };
  const finishMove = async (from: string, typed: string, make: boolean): Promise<string | null> => {
    const seq = contextSeq.current;
    let folder: string;
    try { folder = relPath(typed); } catch { return "This folder is outside your workspace folder."; }
    const why = await moveTo(from, folder, make);
    if (why || !live(seq)) return why;
    const to = join(folder, basename(from));
    setRenaming(null);
    lastRename.current = { from, to };
    mini.ui.toast(`Moved to ${folder || "the workspace folder"}`, UNDO_RENAME);
    return null;
  };
  const undoRename = async (): Promise<void> => {
    const last = lastRename.current;
    lastRename.current = null;
    if (!last) return;
    const moved = dirname(last.from) !== dirname(last.to);
    const why = moved ? await moveTo(last.to, dirname(last.from), false) : await renameTo(last.to, basename(last.from));
    if (why) setError(why); else mini.ui.toast(moved ? `${basename(last.from)} is back in ${dirname(last.from) || "the workspace folder"}` : `Renamed back to ${basename(last.from)}`);
  };
  useEffect(() => {
    if (renaming) return; // once its dialog is closed
    const row = rowAfter.current && rootRef.current?.querySelector<HTMLElement>(`.trow[data-path="${CSS.escape(rowAfter.current)}"]`);
    if (!row) return;
    rowAfter.current = null;
    // Closing the dialog may have left the keyboard on the page or on a row next to the old one; anywhere else it stays.
    const at = document.activeElement;
    if (!at || at === document.body || at.closest(".tree")) row.focus();
  }, [dirs, renaming]);

  /** Move to Trash, from a row's menu, and back again (./trash). */
  const lastTrashed = useRef<Trashed | null>(null);
  const trashView = (seq: number): TrashView => ({
    call: (action, input) => mini.call(action, input), live: () => live(seq), explain, problem: setError, say: (text, action) => mini.ui.toast(text, action),
    open: (at) => desks.every().filter((t) => !t.draft && inside(t.path, at)).map((t) => t.path), // those of other projects too: their edits count
    unsaved: (p) => isEdited(p) || !!desks.tab(p)?.unavailable || !!together.now.current?.losing(p),
    busy: () => saves.current.size > 0 || savingCopy.current || renameBusy.current,
    close: (p) => { const file = doClose(p); if (file) closed.current.take(file.id); return file; },
    reopen: (file) => reopenClosed(closed.current.add(file).id),
    front: () => activeRef.current, show: (p) => { if (tabsRef.current.some((t) => t.path === p)) activate(p); },
    changed: (at, gone) => {
      if (gone) {
        rowAfter.current = rowBeside(at, dirs[dirname(at)]?.entries?.map((e) => e.name) ?? []);
        fileList.deleted(at);
        setDirs((all) => Object.fromEntries(Object.entries(all).filter(([dir]) => !inside(dir, at))));
      }
      refreshTree();
    },
  });
  const trashRow = (path: string) => {
    if (folderTaken()) { mini.ui.toast(`${basename(path)} can't be moved until access comes back`); return; }
    gridLink.commit();
    void moveToTrash(path, trashView(contextSeq.current)).then((t) => { if (t) lastTrashed.current = t; });
  };
  const trashFromList = useCallback((path: string) => act.current.trashRow(path), []);
  const untrash = async (): Promise<void> => {
    const t = lastTrashed.current;
    lastTrashed.current = null;
    if (t) await putBack(t, trashView(contextSeq.current));
  };

  const closeSaveAs = (token: symbol) => {
    if (!savingCopy.current && activeSaveAs.current?.token === token) setSaveAs(null);
  };
  const nameSaveAs = (token: symbol, name: string) => {
    const current = activeSaveAs.current;
    if (!savingCopy.current && current?.token === token) setSaveAs({ ...current, name });
  };
  /** The text of an open file for a copy of it: its lines end as the file's do. */
  const asFile = (path: string, doc: Text): string => doc.toString().replaceAll("\n", indents.now()?.eol(path) ?? (crlf.current.has(path) ? "\r\n" : "\n"));
  const saveDraft = async (token: symbol) => {
    const reviewed = activeSaveAs.current;
    if (!reviewed || reviewed.token !== token || !reviewed.name.trim() || savingCopy.current) return;
    const { path: draftPath, name, closeAfter, copy } = reviewed;
    const seq = contextSeq.current;
    const state = activeRef.current === draftPath ? view.current?.state : states.current.get(draftPath);
    if (!state) { setSaveAs(null); return; }
    savingCopy.current = true;
    setCreating(true); setError(null);
    try {
      const path = relPath(name);
      if (!path) throw new Error("Give the file a name.");
      const refused = nameRefused(path);
      if (refused) throw new Error(refused);
      // Its file may be gone while its text is still here.
      if (!copy && desks.tab(path)) throw new Error(`${basename(path)} is open in another tab. Choose another name.`);
      // create refuses existing files, so a snippet never silently overwrites workspace content.
      const content = asFile(draftPath, state.doc);
      await mini.cap("host.fs", "create", { path: toHostPath(path), content, createDirs: true });
      noteSaved(path);
      if (seq !== contextSeq.current || activeSaveAs.current?.token !== token) return;
      void forgetMakers(new Set([path])); // the person made this file: a maker kept for a file once at this path is not its own
      if (copy) {
        setSaveAs(null); refreshTree(); mini.ui.toast(`Saved a copy as ${basename(path)}`);
        if (closeAfter) doClose(draftPath);
        return;
      }
      const current = activeRef.current === draftPath ? view.current?.state : states.current.get(draftPath);
      if (current && desks.tab(draftPath)) {
        const clean = current.doc.eq(state.doc);
        noteEnding(path, content);
        store.created(wsRef.current, path); saver.discard(wsRef.current, draftPath);
        states.current.delete(draftPath); states.current.set(path, current); saved.current.set(path, state.doc); changes.begin(path, state.doc); taskCode.saved(path, null, state.doc);
        seamFollow.current.rename(draftPath, path); two.renamed(draftPath, path); trail.renamed((p) => (p === draftPath ? path : p)); way.renamed(draftPath, path);
        const named = (t: Tab): Tab => t.path === draftPath ? { ...t, path, name: basename(path), draft: false, dirty: !clean } : t;
        tabsRef.current = tabsRef.current.map(named);
        setTabs(tabsRef.current); desks.moved(named);
        if (activeRef.current === draftPath) { activeRef.current = path; setActive(path); }
        indents.now()?.renamed(draftPath, path); speak(path, langOf(basename(path), current.doc.toString()) ?? desks.tab(path)?.lang ?? null);
        if (!clean) { const ws = wsRef.current; saver.schedule(ws, path, () => draftSource(ws, path)); }
        if (closeAfter && clean) doClose(path);
      }
      setSaveAs(null); refreshTree(); mini.ui.toast(`Saved ${basename(path)}`);
    } catch (e) {
      if (seq === contextSeq.current) setError(`Could not save the ${copy ? "copy" : "draft"}: ${explain(e)}`);
    } finally { savingCopy.current = false; setCreating(false); }
  };

  /** A file: URL of a file in the workspace folder. */
  const openFileUrl = async (url: unknown) => {
    const abs = fileUrlPath(url);
    if (!abs) { setError("Editor opens files on this computer (file: links) only."); return; }
    await openFile(abs, undefined, true).catch(() => {}); // it says itself what went wrong
  };

  /** Which view of Mini's this is; it keeps that over a restart. */
  const viewId = () => { try { return mini.view.instance; } catch { return undefined; } };
  const isTextOpen = (path: string) => tabsRef.current.some((t) => t.path === path && t.kind === "text");
  /** `{ path, line, column, to }` as view params (at open and on later hand-offs): open the file there. */
  const openParams = (params: unknown) => {
    taskCode.asked(params);
    // Living seams (labs): "Go to where it came from" hands back the place a copy here was lifted from, `{ fileRef, line? }`.
    const back = seamTarget(params, fileRefs.current);
    if (back === "gone") { mini.ui.toast("The Editor no longer knows which file that came from. Open it from the files."); return; }
    if (back) { void openFile(back.path, { line: back.line, column: back.column }, true).catch(() => {}); return; }
    const p = params as { path?: unknown; line?: unknown; column?: unknown; to?: unknown; draft?: unknown; review?: unknown } | null | undefined;
    if (p?.draft) { openDraft(p.draft, askMark(viewId(), params)); return; }
    if ((p as { changes?: unknown } | null | undefined)?.changes === true) { commits.show(); return; }
    if ((p as { part?: unknown } | null | undefined)?.part) { void fromPage.show((p as { part?: unknown }).part); return; }
    if (p?.review !== undefined) {
      const seq = contextSeq.current;
      void showReview(p.review).catch((e) => {
        if (live(seq) && !(e instanceof ReviewLeft)) setError(`Review not shown: ${explain(e)}`);
      });
      return;
    }
    if (typeof p?.path !== "string" || !p.path) return;
    // Kin: a hand-off that names the row it came from (stamped with its sender by Mini) is remembered for the file it opened.
    const source = kinSourceOf(params), seq = contextSeq.current, line = wholeNumber(p.line), to = wholeNumber(p.to);
    void openFile(p.path, { line, column: wholeNumber(p.column) }, true)
      .then((path) => {
        if (live(seq)) cameIn.now.current.offer(path, (params as { data?: unknown }).data);
        // `{ path, line, to }`: the lines a note kept (./codenotes), lit for a moment.
        const v = view.current;
        if (line && to && live(seq)) lightLines(v, line, to, () => activeRef.current === path && view.current === v && isTextOpen(path));
        if (source && live(seq) && openedFrom.current.note(path, source) && pinsRef.current.has(path)) void act.current.refreshPlaces();
      })
      .catch(() => {});
  };

  /** What changed since a command last passed, over the text, as the review is (./since). */
  const showSince = (pass: SincePass) => { setQuick(false); setFind(null); setParts(null); setVersions(null); setAskMenu(null); setMoreMenu(null); lines.close(); leaveChanges.current(); git.close(); leaveReview(); since.show(pass); };
  /** `show.changes`: the changes since the last commit, these files first (./gitchanges). */
  const showChanges = async (data: unknown) => {
    if (cameIn.now.current.show(data)) { setQuick(false); setFind(null); setParts(null); setVersions(null); setAskMenu(null); setMoreMenu(null); lines.close(); leaveChanges.current(); git.look.leave(); leaveLook.current(); since.aside(); return; }
    if ((data as { since?: unknown } | null | undefined)?.since !== undefined) {
      const pass = (await import("@mini/sdk/since-pass")).parseSincePass((data as { since: unknown }).since);
      if (pass) { showSince(pass); return; }
    }
    const { paths, title, run } = changesToShow(data), seq = contextSeq.current, names = new Map<string, string>();
    const asked = await askedPaths(paths, (p) => mini.fs.stat(p), names);
    if (live(seq)) git.showAsked(asked, title, run && { ...run, names });
  };

  /** `commit.message`: what the Agent wrote, for the message box of the Changes view (./commit/messageBack.ts). */
  const commitMessage = (data: unknown) => {
    void import("./commit/messageBack").then((m) => m.takeMessage(commits, data, () => { setQuick(false); setFind(null); setParts(null); setVersions(null); setAskMenu(null); setMoreMenu(null); if (git.look.on) git.toCommit(); }));
  };

  /** A change the Agent proposed (review.ts): shown read-only, once per id; refused for another workspace or project. */
  const showReview = async (input: unknown): Promise<{ opened: true; path: string; review: "shown" | "duplicate" }> => {
    const parsed = parseReview(input);
    if ("error" in parsed) throw new Error(parsed.error);
    const r = parsed.review;
    const seq = contextSeq.current;
    const project = mini.context?.project;
    const wrong = wrongProject(r, { workspace: wsRef.current, project });
    if (wrong) throw new Error(wrong);
    const choice = ++reviewChoice.current;
    await LazyReviewPanel.preload();
    if (!live(seq) || project !== mini.context?.project) throw new Error("The workspace or project changed before this review opened.");
    if (reviewChoice.current !== choice) throw new ReviewLeft("You left that review before it opened.");
    const { duplicate } = reviews.current.add(r);
    shownReview.current = { review: r, workspace: mini.context?.workspace, project };
    if (ghostRef.current && ghostRef.current.reviewId !== r.id) { clearGhost(); setGhost(null); }
    setReview(r); // a duplicate shows the same single panel again (it may have been closed)
    void openFile(r.path, undefined, true).catch(() => {}); // a new file has nothing to open; the diff still shows
    return { opened: true, path: r.path, review: duplicate ? "duplicate" : "shown" };
  };

  /**
   * A drawn rewind, worked out again from its file's text after an edit there (rewindGhost.ts places each part where its
   * lines stand now and leaves out a part whose lines were edited). Drawn again, or, when none of it stands any more, taken
   * away with the reason. Only draws; changes no text.
   */
  const redrawGhost = () => {
    const g = ghostRef.current, r = shownReview.current?.review, core = loadedEditorCore(), v = view.current;
    if (!g?.drawn || r?.kind !== "rewind" || r.id !== g.reviewId || !core || !v || activeRef.current !== g.path) return;
    const d = ghostDraw(v.state.doc.toString(), r.diff);
    if (!d.ok) {
      v.dispatch({ effects: core.rewindGhostEffect.of(null) });
      setGhost({ reviewId: r.id, path: r.path, drawn: false, note: `Hidden because the file changed here. ${d.reason}` });
      return;
    }
    v.dispatch({ effects: core.rewindGhostEffect.of(d.marks) });
    setGhost({ reviewId: r.id, path: r.path, drawn: true, note: ghostDrawnText(d) });
  };

  /** Take a drawn rewind off its file, wherever that buffer is. Changes no text. */
  const clearGhost = () => {
    const g = ghostRef.current, core = loadedEditorCore();
    if (!g?.drawn || !core) return;
    const eff = core.rewindGhostEffect.of(null);
    if (activeRef.current === g.path && view.current) view.current.dispatch({ effects: eff });
    else { const st = states.current.get(g.path); if (st) states.current.set(g.path, st.update({ effects: eff }).state); }
  };

  /**
   * "Show over the code" on a rewind review (Replay's, read-only): open its file and draw, over the text here, the lines a
   * rewind would remove and bring back. Refused with a sentence when the text here is not what the rewind was worked out
   * from. A second press hides it. Nothing is written, and rewinding stays on Replay's own buttons in Agent.
   */
  const toggleGhost = async () => {
    const r = shownReview.current?.review;
    if (r?.kind !== "rewind") return;
    const g = ghostRef.current;
    if (g?.drawn && g.reviewId === r.id) { clearGhost(); setGhost({ reviewId: r.id, path: r.path, drawn: false }); return; }
    const seq = contextSeq.current;
    const still = () => live(seq) && shownReview.current?.review === r;
    const refuse = (note: string) => { if (still()) setGhost({ reviewId: r.id, path: r.path, drawn: false, note }); };
    try { await openFile(r.path); } catch { refuse("The file could not be opened here, so there is no code to draw it over."); return; }
    const core = loadedEditorCore(), v = view.current;
    if (!still()) return;
    if (!core || !v || activeRef.current !== r.path) { refuse("Open the file in front first, then show it over the code."); return; }
    const d = ghostDraw(v.state.doc.toString(), r.diff);
    if (!d.ok) { refuse(d.reason); return; }
    const first = Math.min(...d.marks.gone, ...d.marks.back.map((b) => Math.max(1, b.after)));
    const at = v.state.doc.line(Math.min(Math.max(1, first), v.state.doc.lines)).from;
    const draw = () => {
      if (!still() || activeRef.current !== r.path || view.current !== v) return;
      v.dispatch({ effects: [core.rewindGhostEffect.of(d.marks), core.EditorView.scrollIntoView(at, { y: "center" })] });
      setGhost({ reviewId: r.id, path: r.path, drawn: true, note: ghostDrawnText(d) });
    };
    if (modeRef.current === "edit") draw(); else { grid.pick(r.path, false); outline.leave(r.path); logs.leave(r.path); setMode("edit"); requestAnimationFrame(draw); }
  };

  // ------------------------------------------------------------------ find in files
  /** Go to a part of the file (Labs): only over the file's own text, so not in Preview or Diff. */
  const openParts = (): boolean => {
    const path = activeRef.current;
    if (!partsOn.current || !path || !view.current || modeRef.current === "preview" || modeRef.current === "diff" || modeRef.current === "outline" || modeRef.current === "log" || modeRef.current === "database" || !tabsRef.current.some((t) => t.path === path && t.kind === "text")) return false;
    if (parts === null) trail.hold();
    setQuick(false); setFind(null); setAskMenu(null); setMoreMenu(null); setParts(path);
    return true;
  };

  /** `text`: what another app or the file's find bar asks to find (`find.text`), as a `pattern` or not; else what is selected, or the last search. */
  const openFind = (text?: string, folder?: string, pattern?: { caseSensitive: boolean }) => {
    const v = view.current, m = v?.state.selection.main;
    const picked = v && m && !m.empty && activeRef.current && modeRef.current === "edit" ? v.state.sliceDoc(m.from, m.to) : "";
    setQuick(false); setParts(null);
    // A pattern of the file's own find bar goes on as one.
    if (text && pattern) findPlace.current = { query: text, regex: true, ...pattern };
    if (text) { setAskMenu(null); setMoreMenu(null); setFindTurn((n) => n + 1); setFindIn(null); setFind(text); return; }
    const words = picked && picked.length <= 100 && !picked.includes("\n") ? picked : lastQuery.current;
    // Back for the next result: in the folder the last one was looked for in.
    setFindIn(folder ?? (findPlace.current?.query === words ? findPlace.current.folder ?? null : null));
    setFindTurn((n) => (folder === undefined ? n : n + 1));
    setFind(words);
  };

  /** Every file of the workspace, walked once in a while. */
  const walkOnce = async (stale: () => boolean, within?: string) => {
    const w = walked.current, ws = wsRef.current;
    if (w && w.ws === ws && w.within === within && Date.now() - w.at < WALK_TTL_MS) return w.data;
    const data = await walkFiles(undefined, undefined, () => !stale(), within);
    if (!stale()) walked.current = { at: Date.now(), ws, within, data };
    return data;
  };
  const runSearch = async (query: string, opts: SearchOptions, cancelled: () => boolean) => {
    // A folder taken back on the map is not searched (the results say so); a search begun before the word is dropped.
    const turn = folderTurns.current;
    const stale = () => cancelled() || folderTaken() || turn !== folderTurns.current;
    if (stale()) return null;
    const { searchWorkspace } = await import("./search");
    return searchWorkspace(query, opts, {
      // The Files app narrows the search to the files that contain the text; anything but a plain answer falls back to scanning here.
      remote: async (q, within) => {
        const r = await mini.invoke("files.search.v1", { query: q, ...(within === undefined ? {} : { path: within }), maxDepth: 8, byteBudget: 5_000_000 });
        if (r.status !== "ok") return null;
        const out = r.output as { results?: { path?: unknown; kind?: unknown }[]; truncated?: unknown } | null;
        if (!Array.isArray(out?.results)) return null;
        return { paths: out.results.filter((x) => x.kind === "file" && typeof x.path === "string").map((x) => x.path as string), truncated: !!out.truncated };
      },
      walk: (within) => walkOnce(stale, within),
      read: (path) => (stale() ? Promise.reject(new Error("not read")) : fsx.read(path)),
      buffers: new Map(desks.every().filter((t) => t.kind === "text").flatMap((t) => { const st = stateOf(t.path); return st ? [[t.path, st.doc.toString()] as [string, string]] : []; })),
      // A text with no file yet belongs to the project it is open in.
      also: opts.within === undefined || opts.within !== finding?.scope?.folder ? [] : [...finding.scope.also(), ...tabsRef.current.filter((t) => t.draft).map((t) => t.path)],
    }, stale);
  };

  const allFiles = async () => { const ws = wsRef.current; return folderTaken() ? [] : (await walkOnce(() => ws !== wsRef.current || folderTaken())).files.map((f) => f.path); };
  const fromPage = useFromPage({
    view, front: activeRef, workspace: () => wsRef.current, open: openFile, find: (words) => { openFind(); setFind(words); },
    files: allFiles,
    search: (q, cancelled) => runSearch(q, { caseSensitive: true }, cancelled),
  });

  /** Replace in every file (Labs, ./replace): the open files' half of it, given to Find in files while the switch is on. */
  const namesRef = useRef<Names | null>(null);
  const { replace: replaceFiles, rename: renameHost, lines: linesHost } = useReplaceFiles({
    view, front: activeRef, tabs: { get current() { return desks.every(); } }, states, saved, saves, seq: contextSeq, folderTaken, patchTab,
    keepDraft: (p) => { const ws = wsRef.current; saver.schedule(ws, p, () => draftSource(ws, p)); },
    dropDraft: (p) => saver.discard(wsRef.current, p),
    saving: () => setSaving(new Set(saves.current.keys())),
    after: (paths) => {
      setRev((r) => r + 1);
      // The folder is not watched everywhere: what was written is told to the language program and to the names read so far.
      const changes = paths.map((name) => ({ name, kind: "modified" as const }));
      code.watched("", changes); namesRef.current?.changed("", changes);
      if (paths.some((p) => pinsRef.current.has(p))) void act.current.refreshPlaces();
    },
  });

  /** Review and commit (Labs, ./commit): the branch in the status bar, marks in the file list, and the Changes view. */
  const commits = useCommit({
    workspace: () => wsRef.current, folderTaken, taken: folderGone, unsaved: isEdited, save: (p) => save(false, p, true), rev,
    after: () => { reloadTree(true); void checkExternal(); }, covered: quick || find !== null || !!review,
    back: useRef(() => { view.current?.focus(); gridLink.focus(); }),
  });
  leaveChanges.current = commits.leave; commitSide.current = commits;
  useEffect(() => { if (commits.open && compactRef.current) setShowTree(false); }, [commits.open]);
  useEffect(() => { git.alongside(commits.open); if (commits.open) { git.hide(); leaveReview(); setVersions(null); } }, [commits.open]);
  /** From the review on to the commit, where the Changes view is on. */
  const goCommit = commits.on ? git.toCommit : undefined;

  /** Go to where a name is defined (Labs, ./names): its keys and presses, the places jumped from, and the list that is open. */
  const names = useNames({
    view, active: activeRef, front: active, tabs: tabsRef, docOf: (p) => stateOf(p)?.doc, openFile, openLink: (url) => openLink(url), seq: contextSeq, turns: folderTurns, folderTaken, explained: code.explains,
    editing: () => modeRef.current === "edit" && !!tabsRef.current.some((t) => t.path === activeRef.current && t.kind === "text"),
    exact: code.exact, host: renameHost, ask: (what) => { void sendAsk(what.intent, what.prompt, what.title); },
    find: (text) => { setQuick(false); setParts(null); setFind(text); },
    clearWay: () => { setQuick(false); setFind(null); setParts(null); setAskMenu(null); setMoreMenu(null); codeTodos.desk?.closeList(); },
    back: () => { void trail.go(-1); }, before: () => { const s = trail.next(-1); return s && { ...s, name: tabsRef.current.find((t) => t.path === s.path)?.name ?? basename(s.path) }; },
  });
  namesRef.current = names;

  /** Change code by saying so (Labs, ./sayedit): a field over the lines that are meant, and what a model proposes drawn under it. */
  const say = useSayEdit({
    view, active: activeRef, front: active, tabs, tabsRef, names, indents: () => indents.now(),
    editing: () => modeRef.current === "edit" && !!tabsRef.current.some((t) => t.path === activeRef.current && t.kind === "text"),
    files: () => indexFiles(() => true).then((found) => found.files), openFile: (p) => openFile(p), openDraft,
    clearWay: () => { setQuick(false); setFind(null); setParts(null); setAskMenu(null); setMoreMenu(null); },
  });

  /** Settle merge conflicts (./conflicts): what git says of the folder is used where one of the switches that read git is on. */
  const clash = useClash(git, commits);
  const conflicts = useConflicts({ view, active: activeRef, front: tabs.find((t) => t.path === active && t.kind === "text")?.path ?? null, inGit: clash.files, branch: clash.branch, docOf: (p) => stateOf(p)?.doc });
  conflictsRef.current = conflicts;

  /** The line found is lit for a moment: the cursor alone is easy to miss in a page of code. */
  const pickResult = (t: ResultTarget) => {
    const seq = contextSeq.current, line = t.line;
    void openFile(t.path, { line, column: t.column }).then((path) => {
      const v = view.current;
      if (line && live(seq)) lightLines(v, line, line, () => activeRef.current === path && view.current === v && isTextOpen(path));
    }).catch(() => {});
  };

  // ------------------------------------------------------------------ pins as places (place.ts)
  // A pinned file is a sidebar row with the place actions; its spot stays in the Editor's own storage on this device and is
  // written only here, on the person's press. No action reads or writes it, and nothing of it goes into the entry.
  const opened = (at: string) => desks.every().filter((t) => !t.draft && inside(t.path, at));
  /** A file or folder that is open here was renamed in Files: its tabs, edits and Undo go along, as they do with the Editor's own Rename. */
  const followOpen = async ({ from, to }: KinMove, seq: number): Promise<void> => {
    const there = async (p: string) => { try { return (await fsx.stat(p)).exists !== false; } catch (e) { if ((e as { code?: unknown } | null)?.code === "not_found") return false; throw e; } };
    const free = () => !renameBusy.current && !opened(to).length && !opened(from).some((t) => saves.current.has(t.path));
    if (folderTaken() || !free() || await there(from) || !await there(to) || !live(seq) || !free()) return;
    moveOpen(from, to);
    void checkExternal(true);
  };
  const inTurn = <T,>(fn: () => Promise<T>): Promise<T> => { const run = placeTurn.current.then(fn, fn); placeTurn.current = run.catch(() => {}); return run; };

  /** Where the person is in the open file `path`: the caret or selection, else (scrolled, never clicked) the line at the top of the view. */
  const spotHere = (path: string): FileSpot | null => {
    const v = view.current;
    if (activeRef.current !== path || !v) return null;
    const m = v.state.selection.main;
    let from = m.from, to = m.to;
    // Nothing pointed at (the caret never put anywhere): the spot is only where the view is, so going back never lights it.
    const unpointed = m.empty && from === 0 && !v.hasFocus;
    if (unpointed && v.scrollDOM.scrollTop > 0) { try { from = to = v.lineBlockAtHeight(v.scrollDOM.scrollTop).from; } catch { /* not laid out */ } }
    const spot = spotAt(v.state.doc.toString(), from, to);
    return unpointed ? { ...spot, view: true } : spot;
  };

  /**
   * Kin `made`: forget which Agent chat made the files in `paths` (gone from the folder, or made anew here by the person). The
   * worker keeps them in their own key (`madeKey`); a compare-and-swap where the host has one, so a maker it keeps meanwhile
   * stays. Never fails.
   */
  const forgetMakers = (paths: ReadonlySet<string>, ws = wsRef.current): Promise<void> => {
    const kv = mini.kv;
    if (!kv || !paths.size) return Promise.resolve();
    const key = madeKey(ws);
    return (async () => {
      for (let i = 0; i < 5; i++) {
        const raw = await kv.get(key, ws);
        const cur = readMade(raw), next = withoutMade(cur, paths);
        if (next.length === cur.length) return;
        const value = next.length ? { v: 1, made: next } : undefined;
        const swapped = kv.compareExchange ? await kv.compareExchange(key, raw, value, ws) : undefined;
        if (swapped) return;
        if (swapped === undefined) { await (value ? kv.set(key, value, ws) : kv.delete(key, ws)); return; }
      }
    })().catch(() => {});
  };

  /**
   * Kin, round eighty-three (kinMoves.ts): the person renamed a file or folder in Files and the shell said so. The makers kept
   * under the old path (a compare-and-swap, as `forgetMakers`) and the Copy links kept with the places move to the new one, in
   * the places' turn, so a publish that would forget a gone file's maker comes after; then the pinned rows are published again.
   * Only for this workspace. Round ninety: the pins move too, with their spots (`placesMoved`). Never fails.
   */
  const followMove = (move: KinMove): Promise<void> => {
    const seq = contextSeq.current, ws = wsRef.current;
    if (move.workspace === ws && opened(move.from).length) { const mine = opened(move.from); return followOpen(move, seq).catch(() => {}).then(() => (opened(move.from).length === mine.length ? followRecords(move) : undefined)); }
    return followRecords(move);
  };
  const followRecords = (move: KinMove): Promise<void> => {
    const kv = mini.kv, seq = contextSeq.current, ws = wsRef.current;
    if (move.workspace === ws) { taskCode.moved(move.from, move.to); codeTodos.moved(move.from, move.to); way.renamed(move.from, move.to); }
    if (move.workspace === ws) trail.renamed((p) => (tabsRef.current.some((t) => t.path === p) ? p : movedPath(p, move.from, move.to) ?? p));
    if (!kv || move.workspace !== ws) return Promise.resolve();
    return inTurn(async () => {
      if (!live(seq)) return;
      const key = madeKey(ws);
      let madeChanged = false;
      for (let i = 0; i < 5; i++) {
        const raw = await kv.get(key, ws);
        const cur = readMade(raw), next = madeMoved(cur, move.from, move.to);
        if (next === cur) break;
        const value = next.length ? { v: 1, made: next } : undefined;
        const swapped = kv.compareExchange ? await kv.compareExchange(key, raw, value, ws) : undefined;
        if (swapped === undefined) await (value ? kv.set(key, value, ws) : kv.delete(key, ws));
        else if (!swapped) continue;
        madeChanged = true;
        break;
      }
      if (!live(seq)) return;
      let went = false;
      const { places, stored } = await updatePlaces(kv, ws, () => live(seq), (p) => { const next = placesMoved(p, move.from, move.to); went = next !== p; return next; });
      if (stored && (madeChanged || went) && live(seq)) await publishPlaces(places, seq);
    }).catch(() => {});
  };

  /** The rows in Mini's sidebar: the pinned files as last published (null until they are read), and the open ones (openRows.ts). */
  const pinRows = useRef<FileEntry[] | null>(null);
  const sentRows = useRef("");
  const sendRows = async (force = false) => {
    const sb = mini.sidebar, pinned = pinRows.current;
    if (!sb || !pinned) return;
    let me = "";
    try { me = mini.view.instance ?? ""; } catch { /* not hosted yet */ }
    const rows = fileRows(pinned, tabsRef.current.map((t) => ({ path: t.path, name: t.name, dirty: t.dirty })), activeRef.current, me);
    const text = JSON.stringify(rows);
    if (!force && text === sentRows.current) return;
    sentRows.current = text;
    await sb.set(rows as Parameters<typeof sb.set>[0]);
  };
  const setPinRows = (rows: FileEntry[]) => { pinRows.current = rows; return sendRows(true); };

  /** Publish every pinned file to Mini's sidebar, saying of each whether its kept spot is still in it. Never fails: the sidebar is a view. */
  const publishPlaces = async (places: Places, seq: number) => {
    const mine = ++publishSeq.current;
    publishedPlaces.current = places;
    const sb = mini.sidebar;
    if (!sb) return;
    const ws = wsRef.current, kv = mini.kv;
    // Kin `made`: the Agent chats whose runs created files here (the worker keeps them, worker.ts `makerOf`).
    const madeRead: Promise<MadeFile[]> = places.pins.length && kv ? Promise.resolve().then(() => kv.get(madeKey(ws), ws)).then(readMade, () => []) : Promise.resolve([]);
    const status = new Map<string, PinStatus>();
    const more = new Map<string, MorePlaceState[]>();
    /** The text of each pinned file read here, for the small page with the spot marked (placeMarks.ts); kept for this publish only. */
    const texts = new Map<string, string>();
    // While the folder is taken back on the map it is not asked: each pinned file keeps what it was last found to be.
    const turn = folderTurns.current, taken = folderTaken();
    const found = new Map<string, { missing: boolean; text: string | null }>();
    await Promise.all(places.pins.map(async (p) => {
      const known = (text: string | null) => { status.set(p.path, placeStateOf(text, p.spot)); more.set(p.path, morePlaceStates(p, text)); if (text !== null) texts.set(p.path, text); };
      const gone = () => { status.set(p.path, "missing"); found.set(p.path, { missing: true, text: null }); };
      const open = stateOf(p.path);
      if (open) { known(open.doc.toString()); return; }
      if (taken) {
        const last = pinKnown.current.get(p.path);
        if (last?.missing) status.set(p.path, "missing"); else known(last?.text ?? null);
        return;
      }
      try {
        const st = await fsx.stat(p.path);
        if (st.exists === false || st.kind === "dir") { gone(); return; }
        const text = (p.spot || p.more?.length) && st.size <= MAX_OPEN_BYTES ? await fsx.read(p.path).catch(() => null) : null;
        known(text);
        found.set(p.path, { missing: false, text });
      } catch (e) { if ((e as { code?: unknown })?.code === "not_found") gone(); else known(null); }
    }));
    const made = new Map((await madeRead).map((m) => [m.path, m] as const));
    // Checked before the folder was taken back (or put back): that answer is dropped, and the word's own publish shows the rows.
    if (!live(seq) || mine !== publishSeq.current || turn !== folderTurns.current) return;
    for (const [path, f] of found) pinKnown.current.set(path, f);
    // A pinned file that is gone no longer has the maker it had: one made at its path later is another file.
    const gone = new Set(places.pins.filter((p) => status.get(p.path) === "missing" && made.has(p.path)).map((p) => p.path));
    if (gone.size) { for (const p of gone) made.delete(p); void forgetMakers(gone, ws); }
    spotMarks.current?.set(fileMarks(places, (path) => (status.get(path) === "missing" ? null : texts.get(path))));
    try { await setPinRows(sidebarEntries(places, (p) => status.get(p.path) ?? null, openedFrom.current.of, (p) => more.get(p.path) ?? morePlaceStates(p, null), (path) => made.get(path))); } catch { /* the next change publishes again */ }
  };

  /** Read this workspace's places, show which files are pinned, and publish them (only once something was ever pinned here). */
  const refreshPlaces = () => {
    const seq = contextSeq.current, ws = wsRef.current, kv = mini.kv;
    if (!kv) return Promise.resolve();
    void sweepKept(kv, ws); // the bar's undo copies (undo.ts): none stays past its 10 minutes
    return inTurn(async () => {
      if (!live(seq)) return;
      let r: Awaited<ReturnType<typeof loadPlaces>>;
      try { r = await loadPlaces(kv, ws); } catch { return; }
      if (!live(seq)) return;
      setPins(new Set(r.places.pins.map((p) => p.path)));
      if (r.stored) await publishPlaces(r.places, seq);
      else { spotMarks.current?.set([]); pinRows.current = []; await sendRows().catch(() => { /* the next change publishes again */ }); }
    });
  };

  /**
   * The word that the folder was taken or put back publishes the rows again at once, with the places last published, instead of
   * waiting its turn behind a pinned files' check still at the host: that check's answer is dropped (`folderTurns`, and a newer
   * publish), so nothing it would show is waited for. Before anything was published here, the places are read as usual.
   */
  const republishPlaces = (): Promise<void> => {
    const last = publishedPlaces.current;
    return last ? publishPlaces(last, contextSeq.current) : refreshPlaces();
  };

  /** Change this workspace's places (a press: pin, unpin, keep or forget a spot), keep them, and publish them. `change` may throw to refuse. */
  const changePlaces = (change: (p: Places) => Places) => {
    const seq = contextSeq.current, ws = wsRef.current, kv = mini.kv;
    return inTurn(async () => {
      if (!kv) throw new Error("The Editor can't keep places here.");
      const { places: next } = await updatePlaces(kv, ws, () => live(seq), change);
      if (!live(seq)) return next;
      setPins(new Set(next.pins.map((p) => p.path)));
      await publishPlaces(next, seq);
      return next;
    });
  };

  /** Another Editor pane may have pinned or unpinned meanwhile: this one shows it, and does not put its own older rows back in the sidebar. */
  const catchUpPlaces = async (): Promise<void> => {
    const last = publishedPlaces.current, kv = mini.kv;
    if (!kv || folderTaken()) return;
    const now = await loadPlaces(kv, wsRef.current).catch(() => null);
    if (now?.stored && publishedPlaces.current === last && JSON.stringify(now.places) !== JSON.stringify(last)) await refreshPlaces();
  };

  const pinRequests = useRef(new Set<string>());
  /** The toolbar's Pin button: pinning keeps where the person is in the file, quietly, before the sidebar row is published. */
  const togglePin = async () => {
    const t = tabsRef.current.find((x) => x.path === activeRef.current);
    if (t?.kind !== "text" || t.draft) return;
    if (!pinnable(t.path)) { setError(`${t.name} can't be pinned: its path is too long for the sidebar.`); return; }
    const was = pinsRef.current.has(t.path);
    const seq = contextSeq.current;
    const key = JSON.stringify([seq, t.path]);
    if (pinRequests.current.has(key)) return;
    const spot = was ? null : spotHere(t.path);
    pinRequests.current.add(key);
    try {
      await changePlaces((p) => (was ? withoutPin(p, t.path) : withPin(p, t.path, spot)));
      if (live(seq)) mini.ui.toast(was ? `Unpinned ${t.name}` : `Pinned ${t.name} to the sidebar`);
    } catch (e) {
      if (live(seq)) setError(`Could not ${was ? "unpin" : "pin"} ${t.name}: ${explain(e)}`);
    } finally { pinRequests.current.delete(key); }
  };

  /** Put the person at `pos` (selecting to `end`) in the open file `path`, in the editor. */
  const showSpot = (path: string, pos: number, end: number, lit = false) => {
    const core = loadedEditorCore(), v = view.current;
    if (!core || !v || activeRef.current !== path) return;
    const go = () => {
      if (activeRef.current !== path || view.current !== v) return;
      const len = v.state.doc.length, a = Math.min(pos, len), b = Math.min(end, len);
      v.dispatch({ selection: core.EditorSelection.range(a, b), effects: core.EditorView.scrollIntoView(a, { y: a === 0 ? "start" : "center" }) });
      v.focus();
      // Gravity (labs, placeLight.ts): "you land exactly there, with the paragraph lit". It only shows, in this view.
      if (lit && gravityLab.on) lightPlace(a, b, (l) => v.dispatch({ effects: core.placeLitEffect.of(l) }), () => activeRef.current === path && view.current === v);
    };
    if (modeRef.current === "edit") go(); else { outline.leave(path); logs.leave(path); setMode("edit"); requestAnimationFrame(go); }
  };

  /** `sidebar.activate` on a pinned file: open it. */
  const openPlace = async (id: string): Promise<boolean> => {
    try { await openFile(id, undefined, true); return true; } catch { return false; }
  };

  /** Refuse a press with `conflict` (the shell says why); the kept places are left as they are. */
  const refuse = (message: string): never => { throw Object.assign(new Error(message), { code: "conflict" }); };

  /** The place actions on a pinned file's row (CONTRACT § 3.4), each the person's press in the sidebar. */
  const placeAction = async (id: string, action: string): Promise<unknown> => {
    const seq = contextSeq.current, ws = wsRef.current, name = basename(id);
    if (action === CLOSE_FILE || action === "closeFile") { // the second is what rows published before 24 Dec 2026 say
      const t = tabsRef.current.find((x) => x.path === id);
      if (!t) return { done: false };
      // Closing from the sidebar never gives edits up, and the Editor may be out of sight, so its own question would not be seen.
      if (t.dirty && !desks.holds(id)) refuse(`${name} has edits that are not saved. Save it in the Editor first, or close it there.`);
      closeTab(id);
      return { done: true };
    }
    // Another place in the file (place.ts, "more places"): its own spot, kept with the pin.
    const moreId = /^place:[a-z0-9]{1,40}$/i.test(action) ? action.slice("place:".length) : null;
    if (action === "place" || moreId) {
      if (activeRef.current !== id && !await openPlace(id)) return { done: false };
      const kv = mini.kv;
      let spot: FileSpot | undefined;
      try {
        const pin = kv ? (await inTurn(() => loadPlaces(kv, ws))).places.pins.find((p) => p.path === id) : undefined;
        spot = moreId ? pin?.more?.find((m) => m.id === moreId)?.spot : pin?.spot;
      } catch { spot = undefined; }
      if (!live(seq) || activeRef.current !== id || !view.current) return { done: false };
      if (!spot) {
        if (moreId) mini.ui.toast("This place is no longer kept in this file.");
        return { done: true, found: "none" };
      }
      const text = view.current.state.doc.toString();
      const r = resolveSpot(text, spot);
      showSpot(id, r.pos, r.end, placeLights(text, r, spot));
      const note = spotNote(r);
      if (note) mini.ui.toast(note);
      if (r.found === "moved") void refreshPlaces();
      return { done: true, found: r.found };
    }
    if (action === "addPlace") {
      if (activeRef.current !== id || !view.current) throw new Error("Open this file first, then keep another place in it.");
      if (!pinsRef.current.has(id)) throw new Error("Pin this file first: a pin is a place.");
      const spot = spotHere(id);
      if (!spot) throw new Error("Couldn't keep a place in this file. Try again.");
      const placeId = Math.random().toString(36).slice(2, 10) || "p";
      const text = view.current.state.doc.toString();
      const next = await changePlaces((p) => {
        const pin = p.pins.find((x) => x.path === id);
        if (!pin) return refuse("Pin this file first: a pin is a place.");
        if (!pin.spot) return refuse("Remember a spot in this file first, then keep another place.");
        if ((pin.more?.length ?? 0) >= MAX_MORE_PLACES) return refuse(`This file already keeps ${MAX_MORE_PLACES + 1} places. Forget one to keep another.`);
        if (sameSpot(pin.spot, spot) || pin.more?.some((m) => sameSpot(m.spot, spot))) return refuse("This file already keeps a place here.");
        return addMorePlace(p, id, placeId, spot) ?? refuse("Couldn't keep another place in this file. Try again.");
      });
      const pin = next.pins.find((x) => x.path === id);
      const named = pin ? morePlaceStates(pin, text).find((m) => m.id === placeId)?.name : undefined;
      mini.ui.toast(`Mini will bring you back here too, as ${named ?? name}`);
      return { done: true, placeId };
    }
    const forgetId = /^(movedPlace|forgetPlace):([a-z0-9]{1,40})$/i.exec(action)?.[2];
    if (forgetId) {
      const placeId = forgetId;
      await changePlaces((p) => forgetMorePlace(p, id, placeId) ?? refuse("This place is no longer kept in this file."));
      return { done: true };
    }
    const restoreId = /^restorePlace:([a-z0-9]{1,40})$/i.exec(action)?.[1];
    if (restoreId) {
      await changePlaces((p) => restoreMorePlace(p, id, restoreId) ?? refuse("That place can't be brought back now."));
      return { done: true };
    }
    if (action === UNDO_PLACE) {
      await changePlaces((p) => undoPin(p, id) ?? refuse("That place can't be brought back now."));
      mini.ui.toast(`Pinned ${name} to the sidebar again`);
      return { done: true };
    }
    if (action === "spot") {
      if (activeRef.current !== id || !view.current) throw new Error("Open this file first, then remember a spot in it.");
      if (!pinsRef.current.has(id)) throw new Error("Pin this file first: a pin is a place.");
      const spot = spotHere(id);
      if (!spot) throw new Error("Couldn't keep a spot in this file. Try again.");
      await changePlaces((p) => (p.pins.some((x) => x.path === id) ? withPin(p, id, spot) : p));
      mini.ui.toast(spot.sel ? `Mini will bring you back to this passage in ${name}` : `Mini will bring you back here in ${name}`);
      return { done: true };
    }
    if (action === "forgetSpot") { await changePlaces((p) => withoutSpot(p, id)); return { done: true }; }
    if (action === "unpin") {
      // A pin is a place: unpinning gives it up, with its spot and more places, kept a minute so Mini's Undo can bring it back.
      let had = false;
      await changePlaces((p) => { had = p.pins.some((x) => x.path === id); return withoutPin(p, id); });
      return had ? { done: true, undo: UNDO_PLACE } : { done: true };
    }
    return { done: false };
  };

  // ------------------------------------------------------------------ ask agent
  // Kin: a link followed in the preview of a pinned file names that file's row (`kinFrom`; the host stamps the Editor as sender).
  const openLink = (url: string, row?: string) => { void mini.intents.send({ intent: "open.url", data: row ? { url, kinFrom: row } : { url } }).then((r) => { if (!r.ok && r.status === "error" && r.error) mini.ui.toastError(r.error.message); }).catch(() => {}); };

  /** Without an app that takes `ask.agent`: run the agent directly and show its answer here. */
  const askDirect = async (title: string, prompt: string, why: string, current: () => boolean) => {
    if (!current()) return;
    setAnswer({ title });
    void LazyMarkdown.preload().catch(() => {});
    try {
      const out = await mini.call<{ text?: string }>("agent.ask.v1", { prompt });
      if (current()) setAnswer({ title, text: out?.text?.trim() || "The agent finished without an answer." });
    } catch {
      if (!current()) return;
      setAnswer(null);
      setError(`Could not ask the Agent: ${why}`);
    }
  };

  /** Hand `intent` to the Agent, prefilled and not sent; where no app takes it, `prompt` says the same. */
  const sendAsk = async (intent: { intent: string; data: unknown }, prompt: string, title: string) => {
    const seq = contextSeq.current, mine = ++askSeq.current;
    const current = () => live(seq) && askSeq.current === mine;
    try {
      const r = await mini.intents.send(intent);
      if (!current()) return;
      if (r.ok || r.status !== "error") { if (r.status === "denied" && r.error) mini.ui.toastError(r.error.message); return; }
      await askDirect(title, prompt, r.error?.message ?? "No app took the request.", current);
    } catch (e) { await askDirect(title, prompt, explain(e), current); }
  };

  const ask = async (kind: AskKind) => {
    setAskMenu(null);
    const v = view.current, t = tabsRef.current.find((x) => x.path === activeRef.current);
    if (!v || !t || t.kind !== "text") return;
    const s = selectionOf(v.state, t.path, extname(t.name) || t.lang || undefined);
    if (!s) { mini.ui.toast("Select the code to ask about first."); return; }
    await askAbout(kind, s);
  };
  const askAbout = (kind: AskKind, s: CodeSelection) =>
    sendAsk(askIntent(kind, s), askPrompt(kind, s), `${ASK_KINDS.find((k) => k.kind === kind)?.label} ${lineRange(s.startLine, s.endLine)} of ${basename(s.path)}`);

  /** What "Send to…" sends: the selected text, else the whole file as it is here now, or with `picked` (words selected in Preview) those as the file has them. */
  const sendRequest = (picked?: string) => {
    const v = view.current, t = tabsRef.current.find((x) => x.path === activeRef.current);
    if (t?.kind !== "text") return null;
    const editing = v && showEditor, ext = extname(t.name), main = v?.state.selection.main, doc = () => stateOf(t.path)?.doc.toString() ?? "";
    const s = editing && main && !main.empty ? selectionOf(v.state, t.path, ext) : null;
    if (picked !== undefined && !s && !isMarkdownPath(t.path)) return null;
    return { t, req: fileRequest({ path: t.path, name: t.name, ext, draft: t.draft }, picked !== undefined && !s ? selectedMarkdown(doc(), picked) : doc(), s, editing && main ? v.state.doc.lineAt(main.head).number : undefined) };
  };
  /** The words selected in the file or its Preview, for "Send to…" on the shell's card beside them. Words selected anywhere else here are not the file's. */
  const selectedRequest = () => {
    const sel = window.getSelection(), at = sel?.rangeCount ? sel.getRangeAt(0).commonAncestorContainer : null;
    const el = at instanceof Element ? at : at?.parentElement, v = view.current;
    if (el?.closest("[data-preview]")) return sendRequest(sel?.toString())?.req ?? null;
    return v && showEditor && v.dom.contains(el ?? null) && !v.state.selection.main.empty ? sendRequest()?.req ?? null : null;
  };
  /** "Send to…": to an app the person picks (sendTo.ts). */
  const sendFile = async () => {
    setMoreMenu(null);
    gridLink.commit(); // a cell still being typed in the table is part of the file
    const now = sendRequest();
    if (!now) return;
    const { t, req } = now;
    if (!req) { mini.ui.toast("There is no text in this file to send."); return; }
    await sendTo(mini, req, () => { if (activeRef.current === t.path) view.current?.focus(); });
  };

  /** "Add to a task…": Board asks which task. Mini itself says when no app takes it, so only a send that broke is said here. */
  const fileOnTask = (path: string, name: string) => {
    setMoreMenu(null);
    void Promise.resolve(mini.intents.send(fileToTask(path, name))).catch(() => mini.ui.toastError("The Editor could not hand this file over. Try again."));
  };

  /** Run and fix (Labs, ./run): this project's own commands in Terminal, and what failed marked where it is. */
  const run = useRun({
    view, front: activeRef, tabs: tabsRef, states, saved, shows: textShows, save: (path) => save(false, path, true), open: openFile, ask: (s) => { void askAbout("fix", s); }, since: (pass) => showSince(pass),
    refusal: () => (noWorkspace ? "There is no workspace folder yet, so there is nothing to run." : folderTaken() ? "The Editor can't save or read this folder until access comes back, so nothing was run." : null),
  }, active, quick || find !== null || parts !== null);
  /** Errors from your last run, in the code (Labs, ./runerrors): what the last command in Terminal named, marked in the files. With Run and fix on too, the run that finished last is the one shown. */
  const runErrors = useRunErrors({ view, active: activeRef, front: active, files: tabs, desk: run.desk, saved: (p) => saved.current.get(p), docOf: (p) => stateOf(p)?.doc, shows: textShows, open: (p, at) => openFile(p, at) });
  /** From a file to its tests and back, and the tests for what changed (./neartests). */
  const near = useNearTests({ view, active: activeRef, tabs: tabsRef, docOf: (p) => stateOf(p)?.doc, openFile, ask: (a, title) => { void sendAsk(a, a.data.prompt, title); }, seq: contextSeq, turns: folderTurns, folderTaken,
    clearWay: () => { setQuick(false); setFind(null); setParts(null); setAskMenu(null); setMoreMenu(null); if (names.panel) names.close(); } }, quick || find !== null || parts !== null || !!names.panel || run.picker);
  runSaved.current = run.saved;
  /** Your page, checked as you save (Labs, ./site): the errors of the page being built, which the Browser tells, marked in the files. */
  const page = useSite({ view, active: activeRef, front: active, files: tabs, saved: (p) => saved.current.get(p), docOf: (p) => stateOf(p)?.doc, open: (p, at) => openFile(p, at), all: allFiles });
  pageSaved.current = page.saved;
  runCommand.current = run;
  /** See a value when it runs (Labs, ./seevalue): a line that prints a value, and what it printed beside it. */
  const seen = useSeeValue({ view, active: activeRef, tabs: tabsRef, docOf: (p) => stateOf(p)?.doc, saved: (p) => saved.current.get(p), shows: textShows, open: (p, at) => openFile(p, at), search: runSearch, host: linesHost }, active, tabs);
  /** The places a pasted error or a selection in Terminal names (./pasted). */
  const places = usePlaces({ index, loadIndex, held: folderGone, other: quick || find !== null || parts !== null || versions !== null || git.shown, taken: runErrors.errors.length > 0 || !!page.now?.placed.length || (problems.on && problems.told.now().count > 0), open: openFile, lines: (p) => stateOf(p)?.doc.lines, clearWay: () => { setQuick(false); setFind(null); setParts(null); setAskMenu(null); setMoreMenu(null); git.close(); } });
  const taskRef = useRef<ReturnType<typeof useTask>["desk"]>(null);
  /** The story of a line (Labs, ./linestory): why the caret's line is here. */
  const lineStory = useStory({
    view, front: frontFile, editing: () => modeRef.current === "edit", unsaved: (p) => !!tabsRef.current.find((t) => t.path === p)?.dirty, crlf: (p) => crlf.current.has(p), desk: () => taskRef.current,
    clearWay: () => { setQuick(false); setFind(null); setParts(null); setAskMenu(null); setMoreMenu(null); },
  });
  /** The code of a task (Labs, ./tasks): the Board task in hand, and which lines were written for which. */
  const taskCode = useTask({
    view, active: activeRef, path: active, front: frontFile, taken: folderGone || storageTaken, stateOf, open: openFile,
    other: quick || find !== null || parts !== null || versions !== null || lines.open || git.shown || places.shown,
    onShow: () => { setQuick(false); setFind(null); setParts(null); setVersions(null); setAskMenu(null); setMoreMenu(null); lines.close(); places.hide(); git.close(); leaveChanges.current(); codeTodos.desk?.closeList(); }, onCommit: lineStory.tellCommit,
  });
  taskRef.current = taskCode.desk;
  /** To-dos in your code (Labs, ./todos): what comments leave to do, and the tasks made of them. */
  const codeTodos = useTodos({
    view, active: activeRef, path: active, front: frontFile, taken: folderGone || storageTaken, tabs: tabsRef, stateOf, crlf: (p) => crlf.current.has(p), open: openFile, tasks: () => taskRef.current,
    other: quick || find !== null || parts !== null || versions !== null || lines.open || git.shown || places.shown,
    onShow: () => { setQuick(false); setFind(null); setParts(null); setVersions(null); setAskMenu(null); setMoreMenu(null); lines.close(); places.hide(); git.close(); leaveChanges.current(); names.close(); taskRef.current?.closePanel(); },
  });

  useCheckDone(commits.on, commits.host, places);
  // What is open at a line (an error's words and its button) is drawn over everything: it goes when Changes comes over the text.
  useEffect(() => { if (commits.open && view.current) { loadedEditorCore()?.putCardsAway(view.current); loadedEditorCore()?.siteMarks.close(view.current); } }, [commits.open]);
  const todoHere = moreMenu && modeRef.current === "edit" ? codeTodos.desk?.row() : null;

  /** What the window-level handlers call: always the functions of the latest render. */
  const act = useRef({ linesBack: async () => { await seen?.desk.undoAll(); }, readPlaces: places.read, openFind, openParts, ask, openParams, openFileUrl, openDraft, showChanges, commitMessage, showReview, restoreTabs, refreshPlaces, catchUpPlaces, republishPlaces, openPlace, placeAction, followMove, sendRows, reopenClosed, openRename, undoRename, trashRow, untrash, editsBack, selectedRequest, workBack });
  act.current = { linesBack: async () => { await seen?.desk.undoAll(); }, readPlaces: places.read, openFind, openParts, ask, openParams, openFileUrl, openDraft, showChanges, commitMessage, showReview, restoreTabs, refreshPlaces, catchUpPlaces, republishPlaces, openPlace, placeAction, followMove, sendRows, reopenClosed, openRename, undoRename, trashRow, untrash, editsBack, selectedRequest, workBack };

  // Kin, round eighty-three: a rename the person made in Files, as the shell said it (kinMoves.ts); heard since the document
  // started, taken here once the view is up, oldest first.
  useEffect(() => {
    const drain = () => { for (const move of kinMoves.take()) void act.current.followMove(move); };
    drain();
    return kinMoves.subscribe(drain);
  }, []);

  // Passing paper's Copy (src/duplicate.ts): only on the person's press of Copy in Mini does the shell ask for a duplicate of the
  // file in front; it is written beside it under a free "copy" name and never over anything. Only on their second press after Undo
  // does the shell ask to delete that copy, and the Editor removes it only while it is exactly as it was made.
  const dupDeps = useRef<DuplicateDeps | null>(null);
  dupDeps.current = {
    refusal: () => (noWorkspace ? "There is no workspace folder to put a copy in." : folderTakenLine(takenRef.current) ?? null),
    open: () => {
      const p = activeRef.current, t = tabsRef.current.find((x) => x.path === p), st = p ? stateOf(p) : undefined;
      if (!p || !t || t.kind !== "text" || !st) return null;
      return { path: t.draft ? null : p, name: t.name, lang: t.lang, text: asFile(p, st.doc) };
    },
    exists: async (path) => (await fsx.stat(path).catch((e: unknown) => { if ((e as { code?: string })?.code === "not_found") return { exists: false }; throw e; })).exists !== false,
    create: async (path, text) => { await mini.cap("host.fs", "create", { path: toHostPath(path), content: text, createDirs: true }); void forgetMakers(new Set([path])); },
    read: async (path) => {
      const st = await fsx.stat(path).catch((e: unknown) => { if ((e as { code?: string })?.code === "not_found") return null; throw e; });
      return !st || st.exists === false || st.kind === "dir" ? null : fsx.read(path);
    },
    unsaved: async (path) => {
      const seq = contextSeq.current;
      return isEdited(path) || await store.hasDraft(wsRef.current, path) || !live(seq) || isEdited(path);
    },
    remove: (path) => mini.fs.remove(toHostPath(path)),
    changed: () => { if (mounted.current) refreshTree(); },
    // Kin `forked`: kept with this workspace's places, so a pinned copy names the pinned file it was copied from.
    forked: async (copy, original) => { if (mini.kv) await changePlaces((p) => (original ? withFork(p, copy, original) : withoutFork(p, copy))); },
  };
  const dupActs = useMemo(() => makeEditorDuplicate(() => dupDeps.current as DuplicateDeps), []);
  useEffect(() => {
    // Optional: a test double of the SDK may have no `duplicate`.
    const offDup = mini.duplicate?.handle(async (req) => {
      const made = await dupActs.duplicate(req);
      // Refused while the folder is taken: the answer carries no words, so the banner says why (accessTaken.ts `heldLine`).
      if (made === null && takenRef.current.includes(FOLDER_CAP)) {
        const name = tabsRef.current.find((t) => t.path === activeRef.current)?.name;
        if (name) setHeld({ kind: "copy", name });
      }
      return made;
    }) ?? (() => {});
    const offDiscard = mini.duplicate?.onDiscard((req) => dupActs.discard(req)) ?? (() => {});
    return () => { offDup(); offDiscard(); };
  }, [dupActs]);

  // Living seams (labs): a copy or drag from here names the file in front by a session id (never its path) and, while its
  // text shows, the line and column the selection starts at, so the seam's ledger can bring the person back to it.
  useEffect(() => placeSeams(() => {
    const path = activeRef.current;
    if (!path) return null;
    const v = view.current, tab = tabsRef.current.find((t) => t.path === path);
    if (!v || tab?.kind !== "text" || modeRef.current !== "edit") return { path };
    const from = v.state.selection.main.from, l = v.state.doc.lineAt(from);
    return { path, line: l.number, column: from - l.from + 1 };
  }, fileRefs.current), []);

  // Living seams, Undo one item and a living source (labs; src/seams.ts, CONTRACT § 5). A paste or drop from another pane
  // that lands in the file in front, and a passage copied or dragged out of it, are kept here in memory with a token the
  // shell gets in their place. Only the person's press in the seam's ledger sends `seam.undo`, `seam.source` or
  // `seam.update`; the change then goes through `dispatch`, the same path as typing, while the file is in front here and
  // what landed is still as it landed. The code itself never leaves the Editor except for that one press of Take the change.
  const seamActs = useRef({
    refusal: (path: string): string | null => editorSeamRefusal({
      open: tabsRef.current.some((t) => t.path === path && t.kind === "text"),
      active: activeRef.current, editing: modeRef.current === "edit" && !!view.current,
    }, path),
    undo: (input: unknown): { ok: boolean; reason?: string } => {
      const token = (input as { landing?: unknown } | null | undefined)?.landing;
      const l = seamFollow.current.landing(token);
      if (!l || typeof token !== "string") return { ok: false, reason: "The Editor no longer knows where that went." };
      const no = seamActs.current.refusal(l.path);
      const v = view.current;
      if (no || !v) return { ok: false, reason: no ?? "Show the file it went into in this pane, then try again." };
      seamFollow.current.sync(l.path, v.state.doc);
      const change = undoChange(l, v.state.doc);
      if (!change) return { ok: false, reason: "It was changed since, so the Editor left it as it is." };
      v.dispatch({ changes: change, userEvent: "delete" });
      seamFollow.current.dropLanding(token);
      return { ok: true };
    },
    update: (input: unknown): { ok: boolean; reason?: string } => {
      const { landing: token, text } = (input ?? {}) as { landing?: unknown; text?: unknown };
      const l = seamFollow.current.landing(token);
      if (!l || typeof token !== "string") return { ok: false, reason: "The Editor no longer knows where that went." };
      if (typeof text !== "string" || !text.trim() || text.length > SEAM_TAKE_MAX) return { ok: false, reason: "The Editor could not take that change." };
      const no = seamActs.current.refusal(l.path);
      const v = view.current;
      if (no || !v) return { ok: false, reason: no ?? "Show the file it went into in this pane, then try again." };
      seamFollow.current.sync(l.path, v.state.doc);
      const change = swapChange(l, v.state.doc, text);
      if (!change) return { ok: false, reason: "It was changed since, so the Editor left it as it is." };
      v.dispatch({ changes: change, userEvent: "input.paste" });
      // Undo afterwards puts back what the first paste replaced.
      l.start = change.from; l.end = change.from + text.length; l.inserted = text; l.doc = v.state.doc;
      return { ok: true };
    },
    /**
     * A quote from a pane next to this one, on the person's press (src/seams.ts `placeQuote`): written after the caret's line
     * of the file in front through CodeMirror, like typing, with a landing token so the seam's ledger can Undo it.
     */
    quote: (input: unknown): { ok: boolean; reason?: string; landing?: string } => {
      const q = parseSeamQuote(input);
      if (!q) return { ok: false, reason: "The Editor could not read that quote." };
      const path = activeRef.current, v = view.current;
      const tab = path ? tabsRef.current.find((t) => t.path === path) : undefined;
      // By the tab's name, so an unsaved draft named like a file is written as one.
      const style = tab ? quoteStyleOf(tab.name) : null;
      const no = editorQuoteRefusal({ active: path, name: tab?.name, kind: tab?.kind, editing: modeRef.current === "edit" && !!v }, style);
      if (no || !path || !v || !style) return { ok: false, reason: no ?? "Show the file's text in that pane, then quote into it." };
      const before = v.state.doc;
      const sel = v.state.selection.main;
      const put = placeQuote(before.toString(), { from: sel.from, to: sel.to }, q, style);
      v.dispatch({ changes: { from: put.at, insert: put.inserted }, userEvent: "input.paste" });
      const landing = seamFollow.current.land(path, before, v.state.doc);
      return landing ? { ok: true, landing } : { ok: true };
    },
    source: (input: unknown) => {
      const token = (input as { source?: unknown } | null | undefined)?.source;
      const s = seamFollow.current.sourceOf(token);
      return seamFollow.current.take(token, s && desks.tab(s.path) ? stateOf(s.path)?.doc : undefined);
    },
  });
  useEffect(() => {
    // A copy or drag out of the file in front (one selection, while the editor has the keyboard; not a cut) names the passage.
    const offSource = sourceSeams((how) => {
      const v = view.current, path = activeRef.current;
      if (how === "cut" || !v || !path || modeRef.current !== "edit" || !v.hasFocus) return null;
      const sel = v.state.selection;
      if (sel.ranges.length !== 1 || sel.main.empty) return null;
      return seamFollow.current.source(path, v.state.doc, sel.main.from, sel.main.to);
    });
    // A paste or drop that CodeMirror takes into the file in front (one cursor or selection) is kept as a landing.
    const offLand = landSeams((e) => {
      const v = view.current, path = activeRef.current, target = e.target as Node | null;
      if (!v || !path || modeRef.current !== "edit" || !target || !v.contentDOM.contains(target)) return null;
      if (v.state.selection.ranges.length !== 1) return null;
      const before = v.state.doc;
      return () => (view.current === v && activeRef.current === path ? seamFollow.current.land(path, before, v.state.doc) : null);
    });
    const offUndo = mini.handle(SEAM_UNDO, (input: unknown) => seamActs.current.undo(input));
    const offTake = mini.handle(SEAM_SOURCE, (input: unknown) => seamActs.current.source(input));
    const offUpdate = mini.handle(SEAM_UPDATE, (input: unknown) => seamActs.current.update(input));
    // Quote the selection (round fifty-six): only the person's press of "Quote into Editor" on the Lasso card sends this.
    const offQuote = mini.handle(SEAM_QUOTE, (input: unknown) => seamActs.current.quote(input));
    // A quote's source (round seventy-four): only on the person's press of "Quote into ..." for a selection made here, the
    // shell asks for the file and line it named; the Editor answers the file's name and line, never its folder.
    const offCite = mini.handle(SEAM_CITE, (input: unknown) => editorCite(input, fileRefs.current));
    return () => { offSource(); offLand(); offUndo(); offTake(); offUpdate(); offQuote(); offCite(); };
  }, []);

  useEffect(() => answerSelection(mini, () => act.current.selectedRequest()), []);

  // Circle it (labs; src/ink.ts): the shell reads a pen stroke over this pane and asks which paragraph of the file in front
  // is under it (`ink.at`, read only, through CodeMirror's own hit-test). Only after the person pressed Do it does it pick
  // (select) a paragraph or cut one, which goes through CodeMirror like typing (so the Editor's own ⌘Z takes it back too);
  // a cut can be put back (`ink.uncut`). Only the shell sends these commands. Nothing is saved by them.
  const inkActs = useRef<ReturnType<typeof makeEditorInk> | null>(null);
  inkActs.current ??= makeEditorInk({
    front: () => {
      const v = view.current, path = activeRef.current;
      if (!v || !path || modeRef.current !== "edit" || !tabsRef.current.some((t) => t.path === path && t.kind === "text")) return null;
      return { path, doc: v.state.doc.toString() };
    },
    posAt: (x, y) => {
      const v = view.current;
      if (!v) return null;
      const r = v.scrollDOM.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)) return null;
      try { return v.posAtCoords({ x, y }); } catch { return null; }
    },
    caret: () => view.current?.state.selection.main.head ?? null,
    select: (from, to) => {
      const v = view.current;
      if (!v) return;
      v.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
      v.focus();
    },
    change: (c, how) => view.current?.dispatch({ changes: c, userEvent: how }),
  });
  useEffect(() => {
    const ink = () => inkActs.current;
    const offs = [
      mini.handle(INK_AT, (input: unknown) => ink()?.at(input) ?? { block: null }),
      mini.handle(INK_PICK, (input: unknown) => ink()?.pick(input) ?? { ok: false, reason: "The Editor is not ready." }),
      mini.handle(INK_CUT, (input: unknown) => ink()?.cut(input) ?? { ok: false, reason: "The Editor is not ready." }),
      mini.handle(INK_UNCUT, (input: unknown) => ink()?.uncut(input) ?? { ok: false, reason: "The Editor is not ready." }),
      // A new workspace: a cut from the one being left names nothing here.
      mini.on("context", () => ink()?.clear()),
    ];
    return () => { for (const off of offs) off(); };
  }, []);

  // ------------------------------------------------------------------ lifecycle
  useEffect(() => {
    // A draft (a selection handed over from another app) needs no folder, so it opens at once; a path opens after the tree loads.
    const launch = mini.view.params;
    // The remembered tabs come back first; a file asked for at launch then lands in front of them.
    // The pinned files' sidebar rows are read and published after that, so the remembered tabs are not kept waiting.
    // So does a file from an intent (`tabsBack`): its listener below hears the one this view was opened with too.
    const draft = !!(launch as { draft?: unknown } | null | undefined)?.draft;
    const instance = viewId, mark = askMark(instance(), launch), shared = (launch as { intent?: unknown } | null | undefined)?.intent === "share.text";
    // Mini hands it over again after a restart. By then it is among the kept texts, with what was typed in it, or it was saved or closed.
    const had = (draft || shared) && mini.kv ? lastWork.askedIn(wsRef.current, mark) : null;
    if (draft) { if (had) void had.then((was) => { if (!was && mounted.current) act.current.openParams(launch); }); else act.current.openParams(launch); }
    const tabsBack = Promise.all([loadDir(""), had]).then(([, was]) => desks.restore(draft && !was)).then(() => act.current.workBack()).catch(() => {});
    // Mini keeps what a view was opened for and says it again after a restart. The Editor went there then; now the person goes
    // back to where they were in the file since (leftAt.ts), unless tabs do not come back at all.
    launched.current = tabsBack.then(async () => {
      if (draft) return true;
      if (shared) return false; // its listener below opens it, and says when it is kept
      if (mark && mini.settings?.["general.reopenWindowsAndTabs"] !== false && await lastWork.askedBefore(mark)) return false;
      lastWork.asksFor(mark);
      act.current.openParams(launch);
      return !!mark;
    });
    void launched.current.finally(() => void act.current.refreshPlaces());
    // Nothing is looked at while hidden; showing the app again catches up on everything missed.
    let hidden = false;
    // Open files are always probed on show (a change made while parked must show); the folder listings only when it was parked long enough for them to have moved.
    let hiddenAt: number | null = null;
    const offVis = mini.on("visibility", (v) => {
      hidden = !v;
      if (!v) { hiddenAt = Date.now(); onHide(); return; }
      void act.current.sendRows(true).catch(() => {}); // with two Editor panes, the sidebar lists the files of the one looked at last
      const parked = hiddenAt === null ? Infinity : Date.now() - hiddenAt;
      hiddenAt = null;
      void checkExternal();
      if (parked >= RELIST_AFTER_PARKED_MS) reloadTree(false);
    });
    const onFocus = () => { if (!hidden) { void checkExternal(); void act.current.catchUpPlaces(); } };
    const onHide = () => { gridLink.commit(); saver.flush(); openTabs.flush(); keepPlace(); void left.flush(); lastWork.flush(); };
    // A new version of the Editor comes in: this document is told so, and goes before the next draft would be kept.
    const offLast = mini.on("lifecycle", ({ state }) => { if (state === "discarding") onHide(); });
    // A parked frame can be the only copy of an unsaved edit. Acknowledge only after
    // the host has stored the exact document revisions we saw when asked.
    const offCheckpoint = mini.handle("view.checkpoint.v1", async () => {
      gridLink.commit();
      const ws = wsRef.current, seq = contextSeq.current;
      const dirty = () => desks.every().filter((t) => t.draft || t.dirty || isEdited(t.path));
      const before = dirty().map((t) => ({ path: t.path, doc: stateOf(t.path)?.doc, draft: t.draft }));
      onHide();
      if (saves.current.size || savingCopy.current || together.now.current?.busy) return { saved: false };
      if (!before.length) return { saved: true };
      if (mini.settings?.["general.reopenWindowsAndTabs"] === false) return { saved: false };
      if (!before.every((t): t is typeof t & { doc: Text } => !t.draft && !!t.doc)) return { saved: false };
      const ok = await Promise.all([desks.confirmed(ws, before.map(t => t.path)), ...before.map((t) => store.confirmed(ws, t.path, t.doc.toString()))]);
      return { saved: live(seq) && !saves.current.size && !savingCopy.current && ok.every(Boolean) && dirty().length === before.length &&
        before.every((t) => stateOf(t.path)?.doc === t.doc) };
    });
    window.addEventListener("focus", onFocus);
    window.addEventListener("pagehide", onHide);
    const offCtx = mini.on("context", (ctx) => {
      gridLink.commit(); grid.clear(); outline.clear(); logs.clear(); database.clear();
      saver.flush(); // drafts of the workspace being left, under its own key
      autosaver.clear(); autoFailed.current.clear(); // a wait started in the workspace being left must not save in the next
      keepPlace(); void left.flush(); lastWork.flush();
      openTabs.flush(); // its open tabs too, still addressed to it (expectedWorkspace) before wsRef moves on
      restoring.current = true; // the cleared tab list below belongs to no workspace: keep it from overwriting either one
      oweNoTabs(); owedDrafts.current = []; // what a failed editor load left waiting belonged to the workspace being left
      code.leave();
      contextSeq.current++;
      setDraftProblems(new Map());
      const nextWs = ctx?.workspace ?? mini.context.workspace;
      // A word about access in the workspace being left does not carry over: the Editor starts from what it hears (as Files does).
      if (nextWs !== wsRef.current) { setTaken([]); setHeld(null); }
      wsRef.current = nextWs;
      askSeq.current++;
      desks.every().forEach((t) => { states.current.delete(t.path); }); desks.clear(); saved.current.clear(); unsure.current.clear(); changes.clear(); indents.now()?.clear(); closed.current.clear(); trail.clear(); dropped.current = null; lastRename.current = null; rowAfter.current = null; setRenaming(null); setTabs([]); tabsRef.current = []; activeRef.current = null; setActive(null); setSel(null);
      flights.clear(); // work of the workspace being left must not be shared with the new one
      setDirs({}); fileList.clear(); indexed.current = false; setIndex({ files: [], truncated: false, loading: false }); walked.current = null; lastQuery.current = ""; findPlace.current = null; namesRef.current?.clear();
      pinKnown.current.clear(); // what pinned files were found to be belongs to the workspace being left
      setFind(null); setQuick(false); setParts(null); setVersions(null); setAskMenu(null); setMoreMenu(null); setAddOnMenu(null); setAnswer(null); setCheckpoint(null); setMode("edit"); since.close();
      setSaveAs(null); setConfirmClose(null); setDiskReview(null);
      newFileJob.current = null; setNewFile(null); setCreatingFile(false); setNewFileError(null);
      shownReview.current = null; setGhost(null); // the buffers it was drawn in are gone with the workspace
      lastTrashed.current = null; givenUp.current = null; // their buttons are about the workspace being left
      cameIn.now.current.reset();
      setReview(null); reviews.current.clear(); // a review belongs to the workspace it was proposed for
      setPins(new Set()); publishSeq.current++; publishedPlaces.current = null; pinRows.current = null; sentRows.current = ""; // the pins of the workspace being left are its own
      fileRefs.current.clear(); // a seam's place from the workspace being left names nothing here
      seamFollow.current.clear(); // nor do its landings and sources
      openedFrom.current.clear(); // so does where its files were opened from
      void loadDir("").then(() => desks.restore(false)).then(() => act.current.workBack()).catch(() => {}).finally(() => void act.current.refreshPlaces());
    });
    // open.file, and open.url with a file: URL (CONTRACT § 3.8): open it here when it is inside the workspace folder.
    let atLaunch = (launch as { intent?: unknown } | null | undefined)?.intent === "open.file", atLaunchText = shared;
    const offIntent = mini.on("intent", (i) => {
      if (i.intent === "open.url") void tabsBack.then(() => act.current.openFileUrl((i.data as { url?: unknown }).url));
      else if (i.intent === "open.file") {
        // The one the view was opened with comes first, and again after a restart: then the person stays where they were (`launched`).
        const first = atLaunch;
        atLaunch = false;
        void (first ? launched.current : tabsBack.then(() => true)).then((go) => { if (go) act.current.openParams({ ...i, ...fileToOpen(i.data) }); }); // `i` itself says who sent it (Kin)
      }
      else if (i.intent === "show.changes") void tabsBack.then(() => act.current.showChanges(i.data));
      else if (i.intent === "open.places") void tabsBack.then(() => { const p = placesToOpen(i.data); if (p) act.current.readPlaces(p.text, "Terminal", p.cwd); });
      else if (i.intent === "find.text") void tabsBack.then(() => { const t = findAsked(i.data); if (t) act.current.openFind(t); });
      else if (i.intent === "commit.message") void tabsBack.then(() => act.current.commitMessage(i.data));
      else if (i.intent === "share.text") {
        const open = () => act.current.openDraft(i.data, askMark(instance(), i)), first = atLaunchText;
        atLaunchText = false;
        if (first && had) void had.then((was) => { if (!was && mounted.current) open(); }); else open();
      }
    });
    // A teammate's link to a file that has comments (mini.shared, ./comments).
    const offShared = mini.shared?.onOpen((key) => void tabsBack.then(() => { if (!together.openShared(key)) openShared(key); })) ?? (() => {});
    // New params for a view that is already open (the shell's search, another app's "open at line").
    const offCmd = mini.on("command", (c) => {
      if (c.name === "toast.action" && (c.args as { action?: unknown } | undefined)?.action === UNDO_RENAME) void act.current.undoRename();
      if (c.name === "toast.action" && (c.args as { action?: unknown } | undefined)?.action === LINES_BACK) void act.current.linesBack();
      if (c.name === "toast.action" && (c.args as { action?: unknown } | undefined)?.action === PUT_BACK) void act.current.untrash();
      if (c.name === "toast.action" && (c.args as { action?: unknown } | undefined)?.action === EDITS_BACK) void act.current.editsBack();
      if (c.name === "toast.action" && (c.args as { action?: unknown } | undefined)?.action === BRING_BACK && dropped.current !== null) void act.current.reopenClosed(dropped.current);
      if (c.name === "view.params") {
        const params = (c.args as { params?: unknown } | undefined)?.params ?? c.args;
        if (!(params as { draft?: unknown } | null | undefined)?.draft) lastWork.asksFor(askMark(instance(), params)); // a text: once it is kept (openDraft)
        act.current.openParams(params);
      }
    });
    const offOpen = mini.handle("editor.open.v1", async (input: { path: string; line?: number; column?: number; review?: unknown }) => {
      if (input.review !== undefined) return act.current.showReview(input.review);
      const path = await openFile(input.path, { line: wholeNumber(input.line), column: wholeNumber(input.column) }, true);
      return { opened: true, path };
    });
    // Pinned files in Mini's sidebar (Pins as places): a press opens the file, the menu goes back to the spot, keeps or forgets one, or unpins.
    const offSbOpen = mini.sidebar?.on("activate", async ({ id }) => ({ opened: await act.current.openPlace(id) })) ?? (() => {});
    const offSbAct = mini.sidebar?.on("action", ({ id, action }) => act.current.placeAction(id, action)) ?? (() => {});
    const offSbClose = mini.sidebar?.on("close", async ({ id }) => {
      await tabsBack; // asked of an Editor that is only starting
      return { closed: (await act.current.placeAction(id, CLOSE_FILE) as { done?: boolean }).done === true };
    }) ?? (() => {});
    const ro = new ResizeObserver(([e]) => { if (e) setCompact(e.contentRect.width < 640); });
    if (rootRef.current) ro.observe(rootRef.current);
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return; // the editor's own keymap already handled it (avoids a double save)
      const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
      // Format document: Alt+Shift+F (by the key's place, since Option changes the letter it types on a Mac).
      if (!mod && e.altKey && e.shiftKey && (e.code === "KeyF" || (!e.code && k === "f"))) { e.preventDefault(); formatDocument(); return; }
      // Explain, by the key's place too. ⌘⇧E is Mini's own: it edits the layout, and never reached this.
      if (!mod && e.altKey && e.shiftKey && (e.code === "KeyE" || (!e.code && k === "e")) && modeRef.current === "edit" && view.current?.hasFocus) { e.preventDefault(); void act.current.ask("explain"); return; }
      if (e.key === "F2" && !mod && !e.altKey && !e.shiftKey && !document.querySelector('[aria-modal="true"]')) {
        // The file or folder the keyboard is on in the list or the row of tabs, else the one in front.
        const row = e.target instanceof Element ? e.target.closest<HTMLElement>(".trow[data-path], .tab[data-tab]") : null;
        const path = row?.dataset.path ?? row?.dataset.tab ?? activeRef.current;
        if (path) { e.preventDefault(); act.current.openRename(path, row?.hasAttribute("aria-expanded"), !!row?.dataset.path); }
        return;
      }
      if (!mod || e.altKey) return;
      if (!e.shiftKey && k === "p") { e.preventDefault(); void openQuick(); }
      else if (!e.shiftKey && k === "s") { e.preventDefault(); void save(); }
      else if (!e.shiftKey && k === "g" && view.current && modeRef.current === "edit") { e.preventDefault(); view.current.focus(); loadedEditorCore()?.gotoLine(view.current); }
      // With the keyboard in the file list or on a tab too. A page has no find bar of its own, so its text comes back with one.
      else if (!e.shiftKey && k === "f" && view.current && (modeRef.current === "edit" || modeRef.current === "preview") && !document.querySelector('[aria-modal="true"], .qo')) {
        e.preventDefault();
        const open = () => { const v = view.current; if (v && modeRef.current === "edit") loadedEditorCore()?.openSearchPanel(v); };
        if (modeRef.current === "edit") open(); else { setMode("edit"); requestAnimationFrame(open); }
      }
      else if (e.shiftKey && k === "o") { if (act.current.openParts()) e.preventDefault(); }
      else if (e.shiftKey && k === "t" && closed.current.last(tabsRef.current.map((t) => t.path))) { e.preventDefault(); void act.current.reopenClosed(); }
      else if (e.shiftKey && k === "f") { e.preventDefault(); act.current.openFind(); }
      else if (e.shiftKey && (k === "r" || k === "x") && modeRef.current === "edit" && view.current?.hasFocus) { e.preventDefault(); void act.current.ask(k === "r" ? "review" : "fix"); }
    };
    window.addEventListener("keydown", key);
    return () => { autosaver.clear(); saver.flush(); openTabs.flush(); offCheckpoint(); offLast(); offVis(); offCtx(); offOpen(); offSbOpen(); offSbAct(); offSbClose(); offIntent(); offShared(); offCmd(); ro.disconnect(); window.removeEventListener("focus", onFocus); window.removeEventListener("pagehide", onHide); window.removeEventListener("keydown", key); };
  }, []);

  // Edits made elsewhere (the agent, a terminal) show up as they happen: the host reports changes in the folders of the open
  // files, the workspace root and the expanded tree folders, and the same pass that runs on returning to the app reads them. The pass is the one the person would otherwise
  // have to trigger by switching away and back.
  const followedFolders = useMemo(() => JSON.stringify([...new Set([...followSet([...tabs.filter((t) => t.kind === "text" && !t.draft).map((t) => dirname(t.path)), ...two.folder, ...twins.folder, ...setup.folder, ...(since.path !== null ? [dirname(since.path)] : []), ...(git.look.file ? [dirname(git.look.file.path)] : [])], fileList.followed), ...commits.folders])]), [tabs, fileList.followed, two.folder, twins.folder, setup.folder, commits.folders, git.look.file?.path, since.path]);
  const liveWatches = useRef<ReturnType<typeof watchFolders> | null>(null);
  /** `listingMoved`: a file appeared or went in a watched folder, so the tree and the file index are stale too. */
  const onWatched = useRef<(listingMoved: boolean) => void>(() => {});
  onWatched.current = (listingMoved) => {
    if (listingMoved) reloadTree(true);
    void checkExternal(true); // once more after a pass that is running: it may have looked before this change
    since.refresh();
    if (commits.on) commits.look(); else void git.refresh(); // one of them asks git for both
    branchFiles.look();
  };
  useEffect(() => {
    let timer: number | undefined, listingMoved = false;
    liveWatches.current = watchFolders(
      (folder, cb) => mini.fs.watch(toHostPath(folder), cb),
      (folder, changes) => {
        namesRef.current?.changed(folder, changes);
        code.watched(folder, changes);
        // One save can fire a burst of events (and one agent turn many saves): settle, then look once.
        listingMoved ||= changes.some((c) => c.kind !== "modified");
        window.clearTimeout(timer);
        timer = window.setTimeout(() => { const moved = listingMoved; listingMoved = false; onWatched.current(moved); }, WATCH_SETTLE_MS);
      },
    );
    return () => { window.clearTimeout(timer); liveWatches.current?.close(); liveWatches.current = null; };
  }, []);
  // A folder taken back on the map is not watched: every watch ends, and the same set starts again once it is put back.
  useEffect(() => { liveWatches.current?.follow(folderGone ? [] : JSON.parse(followedFolders) as string[]); }, [followedFolders, folderGone]);

  /**
   * The folder came back: read each open file again, carefully. A file the disk still holds as last loaded or saved keeps
   * everything; one with no unsaved text takes the disk copy; one whose disk copy moved under unsaved text gets the existing
   * changed-on-disk banner (Compare versions, Save a copy), so unsaved text is never written over.
   */
  const recheckOpen = useCallback((): Promise<void> => {
    const seq = contextSeq.current;
    return flights.run("access-back", async () => {
      const targets = desks.every().filter((t) => t.kind === "text" && !t.draft && !t.unavailable);
      await Promise.all(targets.map(async (t) => {
        try {
          const st = await fsx.stat(t.path), text = await fsx.read(t.path);
          if (live(seq) && !takenRef.current.includes(FOLDER_CAP)) await follow(t.path, text, st.mtime, seq);
        } catch { /* deleted or unreadable: leave the tab as is */ }
      }));
    }, { fresh: true, stale: () => seq !== contextSeq.current });
  }, [flights, patchTab, reload]);

  // The person took the Editor's folder or storage back on Mini's map, or put it back (the shell says so only with What it can
  // touch on, to every window). The Editor follows: it stops watching and reading the folder and holds Save, keeping every open
  // buffer as it is, and picks up again once it is put back. It asks for the access only when the person presses Allow again.
  useEffect(() => { const follow = (c: AccessWord) => {
    const prev = takenRef.current, next = nextTaken(prev, c);
    setTaken(next);
    if (prev.includes(FOLDER_CAP) !== next.includes(FOLDER_CAP)) {
      // Taken or put back: what Quick Open and Find in Files read before is stale, and a read under way is dropped.
      folderTurns.current++;
      indexed.current = false; walked.current = null;
      setIndex((i) => (i.loading ? { ...i, loading: false } : i));
      // The pinned rows again, at once: while taken each keeps what it was last found to be, asking nothing; put back, each is
      // checked once more. A check still at the host from before the word does not hold this up; its answer is dropped.
      void act.current.republishPlaces().catch(() => {});
    }
    if (cameBack(prev, c, STORAGE_CAP)) {
      // Recovery copies of unsaved text could not be kept while storage was taken: keep them now.
      const ws = wsRef.current;
      for (const t of desks.every()) if (!t.draft && (t.dirty || isEdited(t.path))) saver.schedule(ws, t.path, () => draftSource(ws, t.path));
    }
    if (!cameBack(prev, c, FOLDER_CAP)) return;
    setHeld(null);
    reloadTree(true);
    void recheckOpen();
  };
    const offAccess = mini.on("access", follow);
    // The host says it too: an access that ended by itself, or was taken back or allowed on the app's page.
    const offHost = mini.on("app.event", (e) => { const c = accessHeard(e); if (c) follow(c); });
    return () => { offAccess(); offHost(); };
  }, [recheckOpen, reloadTree, saver, setTaken]);

  const tab = tabs.find((t) => t.path === active);
  const isText = !!tab && tab.kind === "text";
  const isMd = isText && isMarkdownPath(tab.name);
  /** An SVG in front: its text, and what it draws (./pictures). A picture that is no text shows in its place. */
  const isDrawing = isText && !tab.live && isSvg(tab.name), isPic = !!tab && !isText && isPicture(tab.name);
  const plain: Mode = !isText || (tab.unavailable && mode === "diff") ? "edit" : mode === "preview" && !isMd && !isDrawing ? "edit" : mode;
  /** A teammate's text (Labs, ./together) stays text: a table's cells do not know when typing is paused. */
  const gridTab = tab?.live ? undefined : tab;
  const shown: Shown = plain === "edit" && grid.shows(gridTab) ? "table" : plain === "edit" && outline.shows(tab) ? "outline" : plain === "edit" && logs.shows(tab) ? "log" : plain === "edit" && database.shows(tab) ? "database" : plain;
  if (shown === "table" || shown === "outline" || shown === "log" || shown === "database") modeRef.current = shown;
  const showEditor = isText && shown === "edit";
  /** Save to Notes (Labs, ./codenotes): why the selected lines can't go, and whether the bar over them has room for it (code, several lines). */
  const keepNot = codeNotes.on && showEditor && sel && neighbours.notes ? codeNotes.why(tab) : null;
  const canvasNot = codeMap.on && moreMenu && showEditor && tab && sel && neighbours.canvas ? codeMap.why(tab) : undefined;
  const keepInBar = codeNotes.on && showEditor && neighbours.notes && !!sel && sel.from < sel.to && !keepNot && !compact && !isMarkdownPath(tab.path);
  const scriptHere = moreMenu && showEditor ? scripts.atCaret() : undefined;
  const pageCommands = usePageCommands(tab, isMd, neighbours);
  const { desk: comments, open: commentsOpen, forMe: commentsForMe, looks, looking, mayShare, openShared } = useComments(view, isText && !tab.draft && !tab.unavailable ? tab.path : null, textShows, wsRef, openFile);
  /** Change a buffer for Edit together (Labs, ./together), in front or not. One that is not in front is kept and marked as an edit in the view would be. */
  const changeBuffer = (path: string, spec: TransactionSpec) => {
    if (activeRef.current === path && view.current) {
      const was = view.current.state.doc;
      view.current.dispatch(spec);
      if (modeRef.current !== "edit" && view.current.state.doc !== was) setRev((r) => r + 1);
      return;
    }
    const st = states.current.get(path), t = desks.tab(path);
    if (!st || !t) return;
    const next = st.update(spec).state;
    states.current.set(path, next);
    if (next.doc === st.doc || t.live) return;
    const dirty = isEdited(path), ws = wsRef.current;
    if (t.dirty !== dirty) patchTab(path, { dirty });
    saver.schedule(ws, path, () => draftSource(ws, path));
    if (autosaveOn()) autosaver.touch(path);
    two.edited();
  };
  /** Markdown writing tools (./writing): the formatting bar, and what Enter, Tab, pictures and links by name do in the text. */
  const writing = useWriting({ view, active: activeRef, tab: isMd ? tab : undefined, shown: showEditor, index, loadIndex, state: stateOf, change: changeBuffer, made: refreshTree });
  const addLiveTab = async (path: string, name: string, text: string): Promise<boolean> => {
    const seq = contextSeq.current, core = loadedEditorCore() ?? await loadEditorCore(), lang = langOf(name, text);
    if (!live(seq)) return false;
    states.current.set(path, newState(core, text, lang, path));
    if (!tabsRef.current.some((t) => t.path === path)) { tabsRef.current = [...tabsRef.current, { path, name, lang, dirty: false, mtime: 0, kind: "text", draft: true, live: true }]; setTabs(tabsRef.current); }
    activate(path); setQuick(false); setError(null);
    return true;
  };
  /** Edit together (Labs, ./together): one text several teammates type in. */
  const together = useTogether({
    view: () => view.current, front: () => activeRef.current, state: stateOf, change: changeBuffer, workspace: () => wsRef.current,
    tab: () => { const t = tabsRef.current.find((x) => x.path === activeRef.current); return t?.kind === "text" ? { path: t.path, name: t.name, file: !t.draft && !t.unavailable && saved.current.has(t.path) } : null; },
    open: (path) => openFile(path), addTab: addLiveTab, show: (path) => { desks.bring(path); activate(path); }, closeTab: (path, ask) => { desks.bring(path); if (ask) setConfirmClose({ path }); else doClose(path); },
    keepTab: (path) => { patchTab(path, { live: false, dirty: true }); tabsRef.current = tabsRef.current.map((t) => t.path === path ? { ...t, live: false, dirty: true } : t); },
    saveCopy: (path) => setSaveAs({ token: Symbol(), path, name: desks.tab(path)?.name ?? "", closeAfter: false, copy: true }),
  }, active);

  /** Files for each branch (Labs, ./branchfiles): what was open on each git branch, offered again when the folder is back on it. Of the files outside projects: a project keeps its own (./desk). */
  const branchFiles = useBranchFiles({
    work: lastWork, workspace: () => wsRef.current, restored, taken: folderGone || storageTaken || desks.id !== null, shown: tabs, front: active, tabs: () => tabsRef.current, cursor,
    at: (p) => { const st = stateOf(p); return st && { doc: st.doc, head: st.selection.main.head }; }, busy: (p) => isEdited(p) || saves.current.has(p) || !!together.now.current?.shares(p), close: doClose,
    reopen: async (files, front) => {
      const seq = contextSeq.current, ws = wsRef.current, had = new Set(tabsRef.current.map((t) => t.path));
      for (const f of files) if (f.line) left.keep(ws, f.path, { line: f.line, column: f.column ?? 1, hash: f.hash }, false); // loadTabRecord puts the cursor there
      const loaded = (await Promise.all(files.filter((f) => !had.has(f.path)).map((f) => loadTabRecord(f.path, seq, true).catch((e) => { if (e instanceof EditorCoreError) throw e; return null; })))).filter((t): t is Tab => !!t);
      if (!live(seq)) return 0;
      const order = new Map(files.map((f, i) => [f.path, i])), list = [...tabsRef.current, ...loaded.filter((t) => !tabsRef.current.some((x) => x.path === t.path))];
      tabsRef.current = [...list.filter((t) => !order.has(t.path)), ...list.filter((t) => order.has(t.path)).sort((a, b) => (order.get(a.path) ?? 0) - (order.get(b.path) ?? 0))];
      setTabs(tabsRef.current);
      for (const f of files) { const st = f.line && had.has(f.path) && !isEdited(f.path) ? stateOf(f.path) : undefined; if (st) { const at = spotNow({ line: f.line ?? 1, column: f.column ?? 1, hash: f.hash }, st.doc); if (activeRef.current === f.path) activate(f.path, at, true); else states.current.set(f.path, cursorAt(st, at)); } }
      const to = front && tabsRef.current.some((t) => t.path === front) ? front : loaded[0]?.path, at = files.find((f) => f.path === to), doc = to ? stateOf(to)?.doc : undefined;
      if (to) { activate(to, at?.line && doc ? spotNow({ line: at.line, column: at.column ?? 1, hash: at.hash }, doc) : undefined, true); revealInTree(to); }
      return files.filter((f) => !tabsRef.current.some((t) => t.path === f.path)).length;
    },
  });
  /** Set changes aside, and bring them back (./setaside), where one of the labs that read git is on. */
  const aside = useSetAside({
    commits, branches: branchFiles, save: (p) => { void save(false, p, true); }, after: () => { reloadTree(true); void checkExternal(); },
    unsaved: () => tabsRef.current.filter((t) => t.kind === "text" && !t.draft && !t.unavailable && isEdited(t.path)).map((t) => t.path),
  });
  /** The last commit is a choice only where there is one. */
  const diffBase = twins.diff ? diffAgainst : diffAgainst === "checkpoint" || (diffAgainst === "commit" && git.ready && frontFile) ? diffAgainst : "saved";
  const picked = view.current?.state.selection.main;
  const runnable = showEditor && (moreMenu || addOnMenu) ? rowsNow(addOnRows, !!picked && picked.to > picked.from) : [];
  /** On to another picture of its folder, in the same place of the tab strip: looking through a folder does not leave a tab for each. A text that was opened by itself stays. */
  const passed = useRef(new Set<string>());
  const nextPicture = (from: string, to: string) => {
    const had = tabsRef.current.some((t) => t.path === to);
    void openFile(to).then(() => {
      if (!had) passed.current.add(to);
      const list = tabsRef.current, was = list.find((t) => t.path === from), is = list.find((t) => t.path === to);
      if (had || !was || !is || was.dirty || was.draft || (was.kind === "text" && !passed.current.has(from)) || pinsRef.current.has(from) || activeRef.current !== to) return;
      tabsRef.current = list.filter((t) => t !== is).flatMap((t) => (t === was ? [is, t] : [t])); setTabs(tabsRef.current);
      passed.current.delete(from);
      closeTab(from);
    }, () => { /* the Editor says why it did not open */ });
  };
  /** How code looks, and focus reading (./codelook): one part of the text, and nothing beside it. */
  const codeLook = useCodeLook({ root: rootRef, view, front: showEditor ? tab.path : null, files: showTree, showFiles: setShowTree });
  const pictures = usePictures(bodyRef, isPic || isDrawing ? tab.path : null, nextPicture);
  const drawn = showEditor && isDrawing && pictures.wide && pictures.beside && !two.second && !codeLook.reading;
  const both = showEditor && isMd && beside.offered && beside.chosen && !two.second && !codeLook.reading; // two sides at most: the kept file, or the page
  const tabRow = useTabRow(tabs.map((t) => t.path), active, closeTab);
  const tabMoves = useTabMoves({
    strip: tabStrip, list: () => tabsRef.current, front: () => activeRef.current, go: (path) => activate(path),
    move: (path, gap) => {
      const next = movedTo(tabsRef.current, path, gap);
      if (next === tabsRef.current) return false;
      tabsRef.current = [...next]; setTabs(tabsRef.current);
      return true;
    },
  });
  // A control that goes away with the keyboard on it (a closed tab, Save once saved, a notice) hands it to the code, else nearby.
  useKeepFocus(rootRef, (gone) => {
    const near = (sel: string) => rootRef.current?.querySelector<HTMLElement>(sel);
    const row = near('.tabs .tab:not([data-exit]) .name[tabindex="0"]');
    if (gone.closest(".tab") && row) row.focus();
    else if (gone.getAttribute("aria-label") === "Collapse all folders" || gone.closest(".tree, .tree-other") && near(".tree")) (near('.trow[tabindex="0"]') ?? near(".tree-gone button") ?? near(".tree-head button"))?.focus();
    else if (showEditor && view.current) view.current.focus();
    else if (shown === "table") gridLink.focus(true);
    else (row ?? near(".welcome .btn.primary") ?? near('.phead button[aria-label="More"]'))?.focus();
  });
  const placeBack = moreMenu ? trail.next(-1) : null, placeAhead = moreMenu ? trail.next(1) : null;
  const placeWords = (s: { path: string; line: number }) => `${tabs.find((t) => t.path === s.path)?.name ?? basename(s.path)}, line ${s.line}`;
  const lastClosed = moreMenu ? closed.current.last(tabs.map((t) => t.path)) : undefined;
  const pinnedNow = !!tab && pins.has(tab.path);
  // Gravity, Pins as places (placePane.ts): tell the shell which pinned file this pane shows, so going back to it opens here.
  useGravityPlace(pinnedNow && tab ? tab.path : null, gravityLab);
  // Gravity (gravityFront.ts): tell the shell what the open file links to, so tabs that sank and are cited in it can be offered back.
  useGravityFront(tab ?? null, () => (tab ? stateOf(tab.path)?.doc.toString() ?? "" : ""), `${rev}:${tab?.dirty ? 1 : 0}:${tab?.mtime ?? 0}`, gravityLab);
  const localSite = useLocalSite();
  // From your work (frontLink.ts): while the Agent's Add menu is open, tell it which file is in front and where, never its text.
  useFrontLink(tab, cursor, sel);
  // An Agent beside the file can offer it (CONTRACT § 5, `beside.item`), with the same files left out: its path and name, never its text.
  const front = frontNow(tab, 1, null);
  useEffect(() => { try { return mini.ui?.besideItem?.(front && { kind: "file", path: front.path, title: front.name }); } catch { return undefined; /* not hosted */ } }, [front?.path, front?.name]);
  // The bar knows the pane: a dry run of a write, an open or the bar's Undo of a write, drawn from what the view already
  // holds and, for the Undo, the copies the Editor keeps for it, read from its own storage (BarDryRun.tsx).
  const keptSource = useMemo<KeptSource>(() => ({
    workspace: () => wsRef.current,
    load: async (ws) => {
      const kv = mini.kv;
      if (!kv) throw new Error("no storage");
      return readKept(await kv.get(undoKey(ws), ws), Date.now());
    },
  }), []);
  const textOf = (p: string): string | undefined => {
    const st = activeRef.current === p && view.current ? view.current.state : states.current.get(p);
    return st?.doc.toString();
  };
  const dryRun = useBarDryRun(() => ({
    tabs: tabsRef.current, active: activeRef.current, dirs,
    saved: (p) => saved.current.get(p)?.toString(), buffer: textOf,
  }), undefined, keptSource);
  const dryTab = dryTabMark(dryRun);
  // The bar knows the pane: the bar's form filled in with the file in front (barFill.ts).
  useBarFill(() => ({ tabs: tabsRef.current, active: activeRef.current }));

  useEffect(() => {
    try { mini.ui?.setTitle?.(tab ? `${tab.name}${tab.dirty ? " •" : ""}` : "Editor", /* the title already says the app and the file */ tab && !tab.draft && dirname(tab.path) || undefined); } catch { /* not hosted */ }
  }, [tab?.path, tab?.name, tab?.dirty]);
  useEffect(() => { const v = view.current; if (v) requestAnimationFrame(() => v.requestMeasure()); }, [showTree, compact, active, shown]);

  // The editor is hidden in Preview and Diff, so the buffer cannot change while they show: read it when they open. The grid
  // is the one other view that changes it, and it reads the document itself (grid/Grid.tsx).
  const bufferText = useMemo(() => (isText && shown !== "edit" && shown !== "table" ? stateOf(tab.path)?.doc.toString() ?? "" : ""), [shown, active, rev, isText]);
  // Stain (labs, round seventy-nine): the values the Agent wrote into files through the Editor from web pages, as the shell
  // said (stainMarks.ts). Marks only show. The code view's one line is read when the file opens, loads or saves, not per key.
  const [stainMarks, setStainMarks] = useState(stainLab.marks);
  useEffect(() => stainLab.subscribe(setStainMarks), []);
  const stainHere = useMemo(() => ((showEditor || shown === "table") && tab && stainMarks.length ? stainLineOf(stateOf(tab.path)?.doc.toString() ?? "", stainMarks) : undefined), [showEditor || shown === "table", active, rev, stainMarks]);
  useEffect(() => { if (isMd) void LazyMarkdown.preload().catch(() => {}); }, [isMd]);
  /** The laid-out page is for using too: its links open files and headings, and a press on a task ticks it in the text. */
  const followLink = usePreviewLinks({ path: tab?.path ?? "", text: bufferText, root: rootRef, openFile, view, redraw: () => setRev((r) => r + 1) });
  const tickTask = (line: number, checked: boolean, box: HTMLInputElement) => {
    if (tickIn(view.current, line, bufferText.split("\n")[line - 1], checked)) setRev((r) => r + 1);
    else box.checked = !checked;
  };
  const unsaved = useMemo(() => (shown === "diff" && tab ? collapse(diffLines(saved.current.get(tab.path)?.toString() ?? "", bufferText), 3, true) : []), [shown, bufferText, active]);

  // "Last checkpoint": the Files app keeps a copy of a file before it is overwritten there; its diff is against the file on disk.
  useEffect(() => {
    if (shown !== "diff" || diffBase !== "checkpoint" || !tab) return;
    const path = tab.path, seq = contextSeq.current;
    let reading = true;
    const current = () => reading && live(seq) && activeRef.current === path;
    setCheckpoint({ path, loading: true });
    void (async () => {
      try {
        const list = await mini.call<{ checkpoints?: { id: string; path?: string; label?: string; createdAt?: number }[] }>("files.checkpoint.list.v1", { path, limit: 1 });
        if (!current()) return;
        if (!Array.isArray(list?.checkpoints)) throw new Error("Files did not return a checkpoint list.");
        if (!list.checkpoints.length) { setCheckpoint({ path, none: true }); return; }
        const cp = list.checkpoints[0];
        if (cp?.path !== path || typeof cp.id !== "string" || !cp.id.trim()) throw new Error("Files could not confirm the checkpoint for this file.");
        const d = await mini.call<{ diff?: string }>("files.checkpoint.diff.v1", { id: cp.id });
        if (!current()) return;
        if (typeof d?.diff !== "string") throw new Error("Files did not return a comparison.");
        const parsed = parseUnified(d.diff);
        // Round two hundred and ninety-three: the checkpoint's name is whatever its maker passed to `files.checkpoint.create.v1`
        // (the Agent and other apps among them; Files records no maker), so it is shown with a card or routing number masked
        // (`numbersMasked`) before the time joins it, in the bar and in "on disk matches …". Files is asked the same; only the
        // name drawn here changes.
        setCheckpoint({ path, rows: collapse(parsed.rows, 3, true), ...(parsed.note ? { note: parsed.note } : {}), label: `${numbersMasked(cp.label || "Checkpoint")}${cp.createdAt ? `, ${clock(cp.createdAt)}` : ""}` });
      } catch (e) { if (current()) setCheckpoint({ path, error: explain(e) }); }
    })();
    return () => { reading = false; };
  }, [shown, diffBase, active, tab?.mtime, checkpointAttempt]);

  /** Open a file that changed since the last commit, at its first change; a new folder opens in Files. */
  const openChanged = async (f: ChangedFile, at?: number) => {
    git.close();
    if (f.kind === "folder") { mini.ui.openView({ app: "dev.mini.files", view: "main", params: { path: f.path.replace(/\/$/, "") } }); return; }
    const seq = contextSeq.current, pick = picks.current, line = at ?? await git.placeOf(f);
    if (!live(seq) || pick !== picks.current) return; // something else was opened meanwhile
    const now = stateOf(f.path)?.doc, disk = saved.current.get(f.path);
    await openFile(f.path, line ? { line: now && disk && !now.eq(disk) ? lineNow(disk.toString(), now.toString(), line) : line } : undefined).catch(() => {});
  };
  const nextChanged = git.ready && frontFile ? nextFile(git.files, frontFile) : undefined;

  const everyTab = desks.every(), dirtyPaths = useMemo(() => new Set(everyTab.filter((t) => t.dirty).map((t) => t.path)), [everyTab.map((t) => (t.dirty ? t.path : "")).join("\n")]);
  const onTreeOpen = useCallback((p: string) => { void openFile(p).catch(() => {}); if (compactRef.current) setShowTree(false); }, [openFile]);
  const hints = useMemo(() => folderHints(tabs.filter((t) => !t.draft).map((t) => t.path)), [tabs]);
  const dirtyTab = tab?.dirty;
  const unsavedFiles = toSave(tabs).length;
  useSavedTick(rootRef, savedSaid.n);
  useFileShown(bodyRef, host, tab?.path ?? "", shown);
  textShows.current = showEditor && !looking;
  leaveLook.current = () => looks?.close();
  // Both lie over the text: the one opened last stays.
  useEffect(() => { if (looking) { git.look.leave(); since.aside(); } }, [looking]);
  useEffect(() => { if (git.look.on || commits.open) looks?.close(); }, [git.look.on, commits.open]);
  /** "Spaces: 4" and "Python" in the status bar, which come with the text editor (./langs/KindItems.tsx). */
  const KindItems = loadedEditorCore()?.KindItems;
  const closingTab = tabs.find((t) => t.path === confirmClose?.path), closingName = closingTab?.name ?? "file";
  // The title already has the name; two files can share one, so the line under it says which folder.
  const closingDir = closingTab && !closingTab.draft ? dirname(closingTab.path) : "";
  const cp = checkpoint && tab && checkpoint.path === tab.path ? checkpoint : null;
  const diffRows = twins.diff ? twins.diff.rows : diffBase === "commit" ? commitRows : diffBase === "saved" ? unsaved : cp && "rows" in cp ? cp.rows : [];
  // Round two hundred and eighty-seven: the checkpoint's added lines, what a write through Files brought in, are drawn with a
  // card or routing number masked (`checkpointShown`); the +/− counts are of the rows as Files gave them.
  const cpRows = cp && "rows" in cp ? cp.rows : undefined;
  const cpShown = useMemo(() => (cpRows ? checkpointShown(cpRows) : []), [cpRows]);
  // Round two hundred and ninety: Compare versions draws the disk version's lines the Editor's own text lacks, what the change
  // on disk brought in, with a card or routing number masked (`diskShown`); the draft and the other lines are as written.
  const diskShownText = useMemo(() => (diskReview ? diskShown(diskReview.disk, diskReview.own) : ""), [diskReview]);
  const stats = diffStats(diffRows);
  // A change teammates should look at (Labs, ./looks): what Diff shows is what is shared, so it is on screen first.
  const [askLook, setAskLook] = useState<string | null>(null);
  const mayAskLook = mayShare && !!looks?.mayAsk(frontFile);
  /** `since`: what the last version compared with the saved file was saved meanwhile, so that file no longer has the old lines. */
  const askToLook = (path: string, base?: Base, since = false) => {
    const own = isEdited(path) && !(since && git.ready), again = base === "commit" ? git.ready : base === "saved" ? own : !!base;
    const next: Base = base && again ? base : own ? "saved" : git.ready ? "commit" : "checkpoint";
    // Read again first: with one from an earlier look on screen, the dialog would take what is new in it for a change made meanwhile.
    if (next === "checkpoint") { setCheckpoint(null); setCheckpointAttempt((n) => n + 1); }
    setDiffBase(next);
    setMode("diff"); setAskLook(path);
  };
  const nextLook = async (c: Change) => {
    const seq = contextSeq.current, [{ fileHere, notHere }, { standsOn }] = await Promise.all([import("./comments/sharedFile"), import("./looks/model")]), path = await fileHere(c.path);
    if (!live(seq)) return;
    if (path === null) { mini.ui.toast(notHere(c.path)); return; }
    await openFile(path).then((p) => askToLook(p, c.from ?? undefined, c.from === "saved" && !standsOn(c.parts, saved.current.get(p)?.toString() ?? "")), () => { /* the Editor has said why */ });
  };
  useEffect(() => { if (askLook !== null && (askLook !== frontFile || shown !== "diff" || !looks)) setAskLook(null); }, [askLook, frontFile, shown, looks]);
  const modes: { value: Shown | "both"; label: string }[] = [{ value: "edit", label: "Edit" }, ...(grid.offers(gridTab) ? [{ value: "table" as Shown, label: "Table" }] : []), ...(outline.offers(tab) ? [{ value: "outline" as Shown, label: "Outline" }] : []), ...(isText && logs.offers(tab) ? [{ value: "log" as Shown, label: "Log" }] : []), ...(isMd && beside.offered ? [{ value: "both" as const, label: "Both" }] : []), ...(isMd ? [{ value: "preview" as Mode, label: "Preview" }] : []), ...(isDrawing && pictures.wide ? [{ value: "both" as const, label: "Both" }] : []), ...(isDrawing ? [{ value: "preview" as Mode, label: "Picture" }] : [])];
  if (!tab?.unavailable) modes.push({ value: "diff", label: "Changes" });
  const reading = usePreviewPlace({ path: tab && isMd && shown === "preview" ? tab.path : null, lines: tab ? stateOf(tab.path)?.doc.lines ?? 1 : 1, topOf: (p) => left.of(p)?.top, view: () => view.current });
  const pickMode = (next: Shown | "both") => {
    gridLink.commit();
    if (tab && isMd && next === "preview" && showEditor) reading.leaveText(tab.path);
    if (tab && isMd && shown === "preview" && (next === "edit" || next === "both")) reading.leavePage(tab.path);
    if (tab && grid.offers(gridTab) && (next === "edit" || next === "table")) {
      grid.pick(tab.path, next === "table");
      // Edit opens at the cell the grid was on.
      if (next === "edit") requestAnimationFrame(() => { const v = view.current, core = loadedEditorCore(); if (v && core) v.dispatch({ effects: core.EditorView.scrollIntoView(v.state.selection.main.head, { y: "center" }) }); });
    }
    if (tab && outline.offers(tab) && (next === "edit" || next === "outline")) outline.pick(tab.path, next === "outline");
    if (tab && logs.offers(tab) && next !== "diff" && next !== "preview") logs.choose(tab.path, next === "log");
    if (next === "both" && two.path) two.close(); // its place is taken by the page
    if (isMd && beside.offered && (next === "both" || next === "edit")) beside.choose(next === "both");
    if (isDrawing && pictures.wide && (next === "both" || next === "edit")) pictures.chooseBeside(next === "both");
    setMode(next === "table" || next === "outline" || next === "log" || next === "database" || next === "both" ? "edit" : next);
  };
  // Hosted, the shell already shows the Editor's icon and name, so the path bar keeps only the file path and actions.
  const shell = inShell();
  // What it can touch: one calm banner for a folder taken back (or the line for storage alone), with one next step.
  const takenBanner = folderTakenBanner(taken, held);
  const storageLine = storageTakenLine(taken);
  /** Quick Open's list and Find in Files' results while the folder is taken: one calm line with Open in Library. */
  const viewsHeld = folderTakenLine(taken);
  const openLibrary = () => { if (mounted.current) mini.ui.openView(libraryTarget()); };
  // Allow again: Mini's own card, with why. A yes takes the banner away by itself (the host says so).
  const askFolder = async () => {
    const now = await mini.access.ask(FOLDER_CAP, { reason: "To save the files you have open, and read this workspace's folder" }).catch(() => undefined);
    if (!mounted.current || now?.state === "allowed") return;
    setAskSays(now?.state === "once" ? "The Editor needs the folder for as long as it is open. Press Allow again and choose for how long." : now ? accessSays(now) : "Mini could not ask. Allow it in the Library.");
  };

  // The notices above the file, most urgent first: an error from what the person just did (a save failure card takes the
  // focus), then access taken back, changed on disk, per-file recovery problems, an unreadable draft, a restored draft, the
  // web source and the stain line. Only the first shows at rest (see `noticesOpen`); every notice keeps its own buttons.
  // A plain error note that comes with "changed on disk" (a refused save) shows with that banner as one notice: the banner
  // holds the way out (Compare versions, Save a copy).
  const notices: JSX.Element[] = [];
  const goneFile = !!tab?.missing, changedOnDisk = !!tab && !goneFile && !tab.unavailable && !!tab.external;
  const failCard = premended && saveFail && saveFail.text === error && saveFail.path === tab?.path;
  const errorNote = !error ? null : failCard && saveFail ? (
    <div key="error" class="ed-save-fail" data-failure={saveFail.card.kind}>
      <ErrorCard title={saveFail.card.title} happened={saveFail.card.happened} safe={saveFail.card.safe} todo={saveFail.card.todo}
        details={saveFail.card.details} level={2} focusAction
        action={saveFail.card.action === "retry" ? { label: "Try again", icon: "refresh", onClick: () => void save() }
          : saveFail.card.action === "copy" ? { label: "Save a copy", onClick: () => { const path = saveFail.path; setError(null); askCopy(path); } }
          : undefined} />
    </div>
  ) : <div key="error" class="ed-note"><ErrorNote error={error} />
    {readOnly && readOnly.text === error && readOnly.path === tab?.path && <Button size="sm" onClick={() => { setError(null); askCopy(readOnly.path); }}>Save a copy</Button>}
  </div>;
  const errorWithDisk = changedOnDisk && !failCard;
  if (errorNote && !errorWithDisk) notices.push(errorNote);
  if (takenBanner) notices.push(
    <Banner key="taken" class="ed-ext access-taken" layout="bleed" tone="warn" role="status" icon="lock" title={`${takenBanner.title}.`}
      attrs={{ "data-access-taken": "folder" }} action={<><Button size="sm" onClick={() => void askFolder()}>Allow again…</Button><Button size="sm" kind="ghost" onClick={openLibrary}>Open in Library</Button></>}>
      {askSays && <>{askSays} </>}
      {takenBanner.held ? <>{takenBanner.held} {takenBanner.body}</> : takenBanner.body}
    </Banner>,
  );
  else if (storageLine) notices.push(
    <Banner key="taken" class="ed-ext access-taken" layout="bleed" tone="warn" role="status" icon="lock"
      attrs={{ "data-access-taken": "storage" }} action={<Button size="sm" onClick={openLibrary}>Open in Library</Button>}>{storageLine}</Banner>,
  );
  if (goneFile && tab) notices.push(
    <Banner key="missing" class="ed-ext" layout="bleed" tone="warn" role="alert"
      action={<><Button size="sm" disabled={saving.has(tab.path)} onClick={() => void save()}>Put the file back</Button><Button size="sm" onClick={() => askCopy(tab.path)}>Save a copy</Button></>}>
      {tab.name} was moved or deleted. Your text is still here, but it is not saved.
    </Banner>,
  );
  if (changedOnDisk && tab) notices.push(<Fragment key="external">
    {errorWithDisk && errorNote}
    <Banner class="ed-ext" layout="bleed" tone="warn" role="alert"
      action={<><Button size="sm" onClick={() => void compareDisk(tab.path)}>Compare versions</Button><Button size="sm" onClick={() => askCopy(tab.path)}>Save a copy</Button><Button size="sm" kind="ghost" onClick={() => void reload(tab.path)}>Discard draft and load disk version</Button></>}>
      {tab.name} changed on disk while you have unsaved edits.
    </Banner>
  </Fragment>);
  // The access banner already says what can't be kept, so the per-file recovery warnings stay out while it shows.
  if (!taken.length) for (const [path, problem] of draftProblems) notices.push(
    <Banner key={`draft:${path}`} class="ed-ext" layout="bleed" role="alert" tone="warn">{tabs.find((t) => t.path === path)?.name ?? basename(path)} · {problem}</Banner>,
  );
  if (tab?.unavailable && !goneFile) notices.push(
    <Banner key="unavailable" class="ed-ext" layout="bleed" tone="warn" role="alert">
      Recovered your draft. {tab.name} could not be opened as text. Save a copy to keep your changes in a new file.
    </Banner>,
  );
  if (tab?.restored !== undefined && tab.dirty && !tab.external && !goneFile) notices.push(
    <Banner key="restored" class="ed-ext" layout="bleed" role="status" icon="history"
      action={<>
        <Button size="sm" onClick={() => { setDiffBase("saved"); setMode("diff"); }}>See changes</Button>
        <Button size="sm" onClick={() => void reload(tab.path)}>Discard draft</Button>
        <Button size="sm" kind="ghost" onClick={() => patchTab(tab.path, { restored: undefined })}>Keep</Button>
      </>}>
      Restored unsaved draft from {clock(tab.restored)}. The file on disk is unchanged until you save.
    </Banner>,
  );
  if (tab?.sourceUrl) notices.push(<Banner key="source" class="ed-ext" layout="bleed" role="note" icon="link">Source: <bdi>{tab.sourceUrl}</bdi></Banner>);
  if (branchFiles.offer || aside.here) notices.push(<BranchLine key="branch" work={branchFiles} aside={aside} />);
  if (cameIn.missing && cameIn.missing.path === tab?.path && showEditor) notices.push(<MissingSettings key="settings" missing={cameIn.missing} view={() => view.current} text={stateOf(tab.path)?.doc.toString() ?? ""} onDone={cameIn.settled} />);
  const noTable = grid.reason(gridTab);
  if (noTable && showEditor) notices.push(<Banner key="table" class="ed-ext" layout="bleed" role="note" icon="info">{noTable}</Banner>);
  // Code help (labs): its question waits behind anything the file itself has to say.
  if (code.ui && code.question && showEditor) { const { CodeQuestion } = code.ui; notices.push(<CodeQuestion key="code" question={code.question} onAnswer={(yes) => { void code.engine?.answer(yes); view.current?.focus(); }} />); }
  const codeAsks = !!code.ui && !!code.question && showEditor && notices.length > 1;
  // "N more notices" opens the rest for this file only; another file starts calm again.
  const noticesOpen = allNoticesFor !== undefined && allNoticesFor === (tab?.path ?? null), codeWaits = codeAsks && !noticesOpen;
  // Stain (labs): one calm line, last of all, and not while a review is open over the file.
  if (stainHere && !review) notices.push(
    <p key="stain" class="ed-stain-here" role="note" title={isMd ? "The Agent wrote these here from web pages. Switch to Preview to see each one." : "The Agent wrote these here from web pages."}>{stainHere}</p>,
  );
  const commandHere = moreMenu && showEditor && neighbours.terminal ? commandIn(view.current, tab) : null;

  // Changes covers the results, so they are not there for the keyboard either; the line in the status bar goes to them.
  const runOver = commits.open ? { ...run, panel: false, setPanel: () => { commits.leave(); run.setPanel(true); } } : run;
  // Reached from the status bar with Changes open too. They stand over it then: what is under it takes no key and no press.
  const asks = <>
    {run.picker && <LazyRunPicker run={run} desk={run.desk} held={viewsHeld} onLibrary={openLibrary} changed={near.changedRuns} />}
    {near.panel && <LazyNearPanel near={near} />}
    {places.shown && <LazyPlacesPanel key={places.asking ? "ask" : "list"} places={places} error={index.error} onRetry={() => void loadIndex(true)} held={viewsHeld} onLibrary={openLibrary} onClose={() => { places.hide(); view.current?.focus(); gridLink.focus(); }} />}
  </>;
  // It lies over everything, and so does the keyboard then: Tab used to go through what cannot be seen under it.
  const blocked = (noWorkspace || !!fatal) && !tab?.draft && !tab?.unavailable;
  useEffect(() => {
    const at = document.activeElement;
    if (blocked && document.hasFocus() && (!at || at === document.body || at.closest("[inert]"))) rootRef.current?.querySelector<HTMLElement>(".ed-blocker button")?.focus();
  }, [blocked]);
  return (
    <div ref={rootRef} class={`ed mini-root${compact ? " compact" : ""}${shell ? " in-shell" : ""}${run.on ? " runs" : ""}${codeLook.reading && showEditor ? " reading" : ""}`}>
      {blocked && <div class="center ed-blocker">{noWorkspace ?
        <Empty icon="folder" title="No workspace folder yet" sub="Editor opens the files in your workspace's folder, and there isn't one yet."
          action={<Button kind="primary" icon="folder" onClick={() => askForFolder(mini)}>Set up a folder</Button>} /> :
        <Empty icon="warn" title="Editor can't open your files" sub={fatal!} action={<Button icon="refresh" onClick={() => { setFatal(null); void loadDir(""); }}>Try again</Button>} />}</div>}
      {/* Over the file while the drawer is open: a press beside the list puts it away, as with any menu. */}
      {showTree && compact && <button type="button" class="tree-scrim" tabIndex={-1} aria-label="Close the file list" onClick={() => setShowTree(false)} />}
      {showTree && (
        <aside ref={treeCol} class="tree-col" inert={blocked} onKeyDown={(e) => { if (compact && e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); setShowTree(false); } }} aria-label="File explorer" onContextMenu={fileMenu.onMenu} onKeyDownCapture={fileMenu.onMenuKey} data-mini-region="file-tree" data-mini-region-label="File explorer">
          <div class="tree-head" data-mini-region="file-tree/header" data-mini-region-label="Explorer header"><TreeHomeHead list={fileList} />
            <IconButton icon="plus" label="New file" onClick={() => openNewFile()} size={14} />
            {expanded.size > 0 && fileList.gone === null && <IconButton icon="up" label="Collapse all folders" onClick={fileList.fold} size={14} />}
            <IconButton icon="refresh" label="Refresh files" onClick={refreshTree} size={14} />
          </div>
          {fileList.gone !== null ? <TreeHomeGone list={fileList} onRetry={loadDir} /> : dirs[""]?.entries ? <Tree key={fileList.home.key} root={fileList.home.root} label={fileList.words.list} place={fileList.place} dirs={dirs} expanded={expanded} active={active} dirty={dirtyPaths} selectedDir={fileList.dir} onToggle={toggle} onRetry={loadDir} onOpen={onTreeOpen} onBeside={two.on ? two.keep : undefined} onSelectDir={fileList.pick} onTrash={neighbours.files ? trashFromList : undefined} marks={commits.marks ?? clash.marks} keep={rowAfter.current} /> : <div class="tree-note" style={{ padding: "var(--sp-3)" }}><Spinner color="var(--muted)" /> Loading files…</div>}
        </aside>
      )}

      <main ref={fileCol} class="col" inert={blocked}>
        <h1 class="sr-only">{tab ? tab.name : "Editor"}</h1>
        <div class="phead" data-mini-region="toolbar" data-mini-region-label="Toolbar">
          <IconButton icon="sidebar" label={showTree ? "Hide files" : "Show files"} onClick={toggleTree} />
          {!shell && <><Icon name="code" size={14} /><span class="crumb">Editor</span></>}
          {tab && <>{!shell && <span class="crumb">/</span>}<PathBar key={tab.path} path={tab.path} name={tab.name} draft={!!tab.draft} way={way} text={showEditor} view={view} onOpen={(p) => void openFile(p).catch(() => {})} list={(dir) => (dirs[dir]?.entries ? Promise.resolve(dirs[dir].entries) : folderGone ? Promise.reject(new Error("This folder can't be read until access comes back.")) : fsx.list(dir))} /></>}
          {comments && tab && !compact && <LazyCommentPeople desk={comments} />}
          {!tab && <span style={{ flex: 1 }} />}
          {dirtyTab && <Button size="sm" kind="primary" onClick={() => void save()} disabled={saving.has(tab.path)}>{saving.has(tab.path) ? "Saving…" : tab.unavailable && !tab.missing ? "Save a copy" : "Save"}</Button>}
          {isText && modes.length > 1 && <Segmented label="View" items={modes} value={both || drawn ? "both" : shown} onChange={pickMode} />}
          {showEditor && <IconButton icon="agent" label="Ask the Agent about the selection" haspopup="menu" expanded={!!askMenu} color="var(--agent-ink)"
            onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAskMenu((m) => (m ? null : { x: Math.max(8, r.right - 330), y: r.bottom + 6 })); }} />}
          <IconButton icon="search" label="Quick open" shortcut="Mod+P" onClick={() => void openQuick()} />
          <IconButton icon="more" label="More" haspopup="menu" expanded={!!moreMenu}
            onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); if (moreMenu) setMoreMenu(null); else openMore({ x: Math.max(8, r.right - 288), y: r.bottom + 6 }); }} />
        </div>

        <DeskRow word={desks.word} openIn={desks.openIn}>{(tabs.length > 0 || dryTab?.ghost) && (
          <ul ref={tabStrip} class="tabs" aria-label="Open files" onContextMenu={fileMenu.onMenu} onKeyDownCapture={fileMenu.onMenuKey} {...tabRow.props} onPointerDown={tabMoves.onPointerDown} data-dragging={tabMoves.drag ? "" : undefined} onWheel={(e) => {
            // The strip has no scrollbar, and an ordinary mouse wheel only turns up and down. On Windows the kit does this for every strip (windowsPointer.ts).
            if (platformKind() !== "windows" && e.deltaY && !e.deltaX && !e.shiftKey && !e.ctrlKey) e.currentTarget.scrollLeft += e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
          }} data-mini-region={desks.word?.projects.length ? undefined : "tabs"} data-mini-region-label="Open files">
            {tabs.map((t) => (
              <li key={t.path} data-tab={t.path} data-flip-key={t.path} class={`tab${dryTab && !dryTab.ghost && !t.draft && dryTab.path === t.path ? " dry-mark" : ""}`} data-on={t.path === active} data-lifted={tabMoves.drag?.path === t.path ? "" : undefined} title={withProject(t.draft ? t.name : t.path, desks.otherOf(t.path))}
                onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); closeTab(t.path); } }}>
                <button type="button" class="name" aria-current={t.path === active ? "true" : undefined} tabIndex={tabRow.tabIndex(t.path)} title={withProject(t.live ? t.name : t.path, desks.otherOf(t.path))} onClick={() => activate(t.path)}><TabTile of={desks.otherOf(t.path)} /><Icon name={t.live ? "users" : fileIcon(t.name)} size={12} /><span class="tn"><FileName name={t.name} />{t.live && <span class="sr-only">, a teammate's, edited together</span>}</span>{hints.has(t.path) && <span class="td">{hints.get(t.path)}</span>}<TabWords of={desks.otherOf(t.path)} />{t.dirty && <span class="dirty" role="img" aria-label="Unsaved changes" />}</button>
                <button type="button" class="x" tabIndex={tabRow.tabIndex(t.path)} aria-label={`Close ${t.name}`} title={t.dirty ? "Close (has unsaved changes)" : "Close (or press Delete on the tab)"} onClick={() => closeTab(t.path)}><Icon name="x" size={10} /></button>
              </li>
            ))}
            {tabMoves.drag && <li class="tab-line" aria-hidden="true" style={{ left: `${tabMoves.drag.x}px` }} />}
            {dryTab?.ghost && <li class="tab dry-ghost" aria-hidden="true"><span class="name"><Icon name="file" size={12} /><span class="tn">{basename(dryTab.path)}</span></span></li>}
          </ul>
        )}</DeskRow>

        {together.desk && (together.desk.snap.bar || together.desk.snap.offer) && <LazyTogetherBar desk={together.desk} />}
        {/* One notice at a time above the file (SIMPLE_FIRST), most urgent first; the rest wait behind a quiet "N more notices". */}
        {noticesOpen ? notices : notices.slice(0, 1)}
        {notices.length > 1 && !noticesOpen && (
          <button type="button" class="ed-more-notices" onClick={(e) => {
            const first = e.currentTarget.previousElementSibling;
            setAllNoticesFor(tab?.path ?? null);
            // This button goes: the keyboard goes on to the first thing to press in the notices that came.
            requestAnimationFrame(() => { for (let at = first?.nextElementSibling; at && at !== bodyRef.current; at = at.nextElementSibling) { const to = at.querySelector<HTMLElement>("button:not(:disabled)"); if (to) { to.focus(); return; } } });
          }}>
            {notices.length - 1} more {notices.length === 2 ? "notice" : "notices"}
          </button>
        )}
        {review && <div class="review-wrap"><LazyReviewPanel review={review} onOpenFile={() => {
          const current = () => {
            const shown = shownReview.current;
            return mounted.current && shown?.review === review && shown.workspace === mini.context?.workspace && shown.project === mini.context?.project;
          };
          if (current()) void openFile(review.path).catch(e => { if (current()) setError(e instanceof Error ? e.message : String(e)); });
        }} ghost={review.kind === "rewind" ? {
          drawn: !!ghost?.drawn && ghost.reviewId === review.id,
          note: ghost?.reviewId === review.id ? ghost.note : undefined,
          onToggle: () => { void toggleGhost(); },
        } : undefined} onClose={() => {
          if (shownReview.current?.review !== review) return;
          clearGhost(); setGhost(null);
          shownReview.current = null;
          reviewChoice.current++;
          setReview(null);
        }} /></div>}

        {writing.bar}
        <div ref={bodyRef} class={two.second ? "body beside two" : both || drawn ? "body beside" : "body"} style={two.second ? { "--beside-part": two.part } : both ? { "--beside-part": beside.part } : drawn ? { "--beside-part": pictures.part } : undefined} data-mini-region="editor-area" data-mini-region-label="Editor area">
          <div ref={host} class={`cm-host${showEditor ? "" : " off"}`} data-mini-region="off" />
          {both && <LazyBesidePane key={tab.path} name={tab.name} view={() => view.current} beside={beside} onFile={followLink} onLink={(url) => openLink(url, pinsRef.current.has(tab.path) ? tab.path : undefined)} stain={stainMarks.length ? stainMarks : undefined} block={pageCommands} />}
          {tab && isDrawing && (drawn || shown === "preview") && <LazySvgPicture key="svg" path={tab.path} name={tab.name} view={() => view.current} beside={beside} side={drawn} pictures={pictures} />}
          {isPic && shown === "edit" && <LazyFilePicture key="file" path={tab.path} name={tab.name} stamp={tab.mtime} pictures={pictures} />}
          {two.second && <LazySecondFile file={two.second} two={two} front={active} onSwap={() => void two.swap(openFile)} onClose={() => { two.close(); view.current?.focus(); gridLink.focus(); }} />}
          {tab && tab.kind !== "text" && !isPic && shown !== "log" && shown !== "database" && <div class="center"><Empty icon={fileIcon(tab.name)} title={tab.name} sub={tab.note}
            action={<>{tab.old && <Button size="sm" onClick={() => void openOldText(tab)}>Open a copy</Button>}<Button size="sm" icon="folder" onClick={() => void mini.intents.send({ intent: "show.file", data: { path: toHostPath(tab.path) } }).catch(() => {})}>Show in Files</Button></>} /></div>}
          {!tab && !desks.coming && (
            <div class="center"><div class="mini-empty welcome">
              <Tile icon="code" size={48} color="var(--ink2)" bg="var(--raised)" radius={14} />
              <h2 class="welcome-t">{tabs.length ? "Select a tab" : dirs[""]?.entries?.length === 0 ? "No files yet" : desks.here ? nothingOpenIn(desks.here) : "Open a file"}</h2>
              {/* An empty workspace folder has no file to pick or find, so the welcome offers to make the first one. */}
              {!tabs.length && dirs[""]?.entries?.length === 0 ? <>
                <p class="welcome-s">This workspace folder is empty. Start with a new file.</p>
                <div class="welcome-a">
                  <Button kind="primary" icon="plus" onClick={() => openNewFile()}>New file</Button>
                </div>
              </> : <>
                {!tabs.length && leftOff.about && <LazyLeftOff left={leftOff} allChanges={git.offered ? git.show : undefined} />}
                <p class="welcome-s">{showTree ? <>Pick a file from the sidebar, or press {formatShortcut("Mod+Shift+F")} to find text in files.</> : <>Press {formatShortcut("Mod+Shift+F")} to find text in files.</>}</p>
                <div class="welcome-a">
                  <Button kind={!tabs.length && leftOff.about?.edit ? undefined : "primary"} icon="search" onClick={() => void openQuick()}>Open a file <Kbd>{formatShortcut("Mod+P")}</Kbd></Button>
                </div>
                <Button kind="ghost" size="sm" onClick={places.ask}>Paste an error</Button>
                {setup.bare && <Button kind="ghost" size="sm" icon="columns" onClick={setup.show}>Set up like another project…</Button>}
                {!tabs.length && !storageTaken && recentShown?.ws === wsRef.current && (
                  <WelcomeFiles recent={recentShown.files.map((f) => f.path)} desk={finding} folder={fileList.files()} onOpen={(path) => void openFile(path).catch(() => {})}
                    onFolder={() => mini.ui.openView({ app: "core", view: "settings", params: { section: "workspaces" } })} />
                )}
                {!tabs.length && !storageTaken && rootEntries && !together.desk && <CodingOffer entries={rootEntries} />}
              </>}
              {together.desk && together.desk.snap.others.length > 0 && <LazyTogetherWelcome desk={together.desk} />}
            </div></div>
          )}

          {fromPage.now ? <LazyFromPage from={fromPage} /> : page.shown && <LazySaved page={page} />}
          {tab && leftOff.about && !branchFiles.offer && <LazyLeftOff corner left={leftOff} allChanges={git.offered ? git.show : undefined} />}
          {tab && isMd && shown === "preview" && (
            <div class="ed-pane">
              <div ref={reading.page} class="pane-body" role="region" aria-label={`Preview of ${tab.name}`} tabIndex={0}>
                {bufferText.trim() ? <div class="md" data-preview=""><LazyMarkdown text={bufferText} page={{ file: followLink, tick: tickTask, block: pageCommands }} onLink={(url) => openLink(url, pinsRef.current.has(tab.path) ? tab.path : undefined)} stain={stainMarks.length ? stainMarks : undefined} /></div> : <div class="center"><Empty icon="doc" title="Nothing to preview" sub="This file is empty." /></div>}
              </div>
            </div>
          )}

          {tab && shown === "table" && <LazyGrid key={`${wsRef.current}:${tab.path}`} path={tab.path} name={tab.name} link={gridLink} onRefuse={(why) => grid.refuse(tab.path, why)}
            view={() => (activeRef.current === tab.path ? view.current : null)} />}

          {tab && shown === "outline" && <LazyOutlinePane key={`${wsRef.current}:${tab.path}`} name={tab.name} text={bufferText} lines={outline.lines(tab.name)} place={outline.place(tab.path)}
            caret={() => (activeRef.current === tab.path ? view.current?.state : states.current.get(tab.path))?.selection.main.head ?? 0} onLink={(url) => openLink(url)}
            onText={(offset) => { const doc = view.current?.state.doc; if (!doc) return; const at = doc.lineAt(Math.min(offset, doc.length)); activate(tab.path, { line: at.number, column: offset - at.from + 1 }); }} />}

          {tab && shown === "log" && <LazyLogPane key={`${wsRef.current}:${tab.path}`} name={tab.name} path={tab.path} keep={logs.keep(tab.path)} held={folderGone}
            files={() => indexFiles(() => true).then((found) => found.files)} onOpen={(path, line, column) => { void openFile(path, { line, column }).catch(() => {}); }} />}

          {tab && shown === "database" && <LazyDatabasePane key={`${wsRef.current}:${tab.path}`} name={tab.name} path={tab.path} keep={database.keep(tab.path)} held={folderGone}
            onFiles={() => void mini.intents.send({ intent: "show.file", data: { path: toHostPath(tab.path) } }).catch(() => {})} />}

          {tab && shown === "diff" && (
            // biome-ignore lint/a11y/noStaticElementInteractions: Mod+Z for the buttons inside it
            <div class="ed-pane" onKeyDown={twins.onKey}>
              <div class="pane-bar diff-bar">
                <Segmented kind="choice" label="Compare with" items={[{ value: "saved", label: "Unsaved changes" }, { value: "checkpoint", label: "Last checkpoint" }, ...(git.ready && frontFile ? [{ value: "commit" as const, label: "Last commit" }] : []), ...twinChoices(twins)]} value={diffBase} onChange={setDiffBase} />
                {twins.diff ? <TwinSides twins={twins} /> : <span class="what" title={diffBase === "checkpoint" && cp && "rows" in cp ? `${cp.label} → file on disk` : undefined}>{diffBase === "commit" ? `Last commit → saved file${dirtyTab ? ", without your unsaved edits" : ""}` : diffBase === "saved" ? "Saved file → your edits" : cp && "rows" in cp ? `${cp.label} → file on disk` : ""}</span>}
                <span class="grow" />
                {diffRows.length > 0 && <span class="num"><span class="add">+{stats.added}</span> <span class="del">−{stats.removed}</span></span>}
                <TwinActs twins={twins} />
                {mayAskLook && !twins.diff && diffRows.length > 0 && <Button size="sm" icon="users" haspopup="dialog" onClick={() => setAskLook(tab.path)}>Ask teammates to look…</Button>}
                {/* A draft has nothing to go back to, and a file changed on disk or a recovered draft has its own line with the ways on. */}
                {diffBase === "saved" && dirtyTab && unsaved.length > 0 && !tab.draft && !tab.live && !tab.unavailable && !tab.external && tab.restored === undefined && <Button size="sm" onClick={backToSaved} disabled={saving.has(tab.path)}>Go back to saved</Button>}
              </div>
              <div class="pane-body">
                {twins.diff ? <LazyTwinDiff diff={twins.diff} name={tab.name} /> : diffBase === "commit" ? <LazyCommitDiff git={git} path={tab.path} from={git.files.find((f) => f.path === tab.path)?.from} name={tab.name} stamp={tab.mtime} onRows={setCommitRows} onShown={(now) => setCommitHere(!!now)} /> : diffBase === "saved" ? (
                  unsaved.length ? <LazyDiffView rows={unsaved} label={`Unsaved changes in ${tab.name}`} /> : <div class="center"><Empty icon="check" title="No unsaved changes" sub={`${tab.name} matches the saved file.`} /></div>
                ) : !cp || "loading" in cp ? <div class="center"><Spinner color="var(--muted)" /></div>
                  : "error" in cp ? <div class="center"><Empty icon="warn" title="Can't compare with a checkpoint" sub={`Checkpoints are kept by the Files app. ${cp.error}`}
                      action={<Button size="sm" icon="refresh" onClick={() => {
                        if (retriedCheckpoint.current === cp || activeRef.current !== cp.path) return;
                        retriedCheckpoint.current = cp;
                        setCheckpointAttempt(n => n + 1);
                      }}>Retry comparison</Button>} /></div>
                  : "none" in cp ? <div class="center"><Empty icon="history" title="No checkpoint yet" sub={`Files keeps a checkpoint of ${tab.name} before it is overwritten there.`} /></div>
                  : cp.rows.length ? <LazyDiffView rows={cpShown} note={cp.note} label={`Changes to ${tab.name} since the last checkpoint`} />
                  : <div class="center"><Empty icon="check" title="No changes since the checkpoint" sub={cp.note ?? `${tab.name} on disk matches ${cp.label}.`} /></div>}
              </div>
            </div>
          )}

          {partsLab && tab && isText && parts === tab.path && shown !== "preview" && shown !== "diff" && shown !== "outline" && shown !== "log" && view.current && <LazyParts key={tab.path} view={view.current} name={tab.name} onClose={() => { trail.release(); setParts(null); }} />}
          {showEditor && codeLook.reading && <div class="reading-pill" role="status"><span>Focus reading</span><Button size="sm" kind="ghost" onClick={() => codeLook.read(false)}>Leave <Kbd>{formatShortcut(READING_KEY)}</Kbd></Button></div>}
          {showEditor && colours.picker}
          {way.open && <LazyBookmarks way={way} front={active} held={folderGone} nameOf={(p) => desks.tab(p)?.name ?? basename(p)} />}
          {lines.open && showEditor && view.current && <LazyLinesPanel view={view.current} onDone={lines.say} onClose={lines.close} />}
          {showEditor && sel && !say.up && !lines.open && !quick && !parts && find === null && !names.panel && (
            <Toolbar roving={false} surface role="toolbar" label={tab && isMarkdownPath(tab.path) ? "Selection" : comments || keepInBar ? "Selected lines" : "Ask the Agent about the selection"} class="sel-actions" toolbarRef={selBar} data-mini-region="selection-actions" data-mini-region-label="Selection actions">
              <Leaves bar={selBar} />
              {tab && isMarkdownPath(tab.path) && <TextMarkButtons view={view} />}
              <Icon name="agent" size={13} /><span class="what">{sel.from === sel.to ? `Line ${sel.from}` : `Lines ${sel.from}–${sel.to}`}</span>
              {names.on && sel.from === sel.to && <NameActions names={names} follow={cursor} />}
              {comments && <ToolbarButton size="sm" kind="ghost" title={`Comment on ${sel.from === sel.to ? "this line" : "these lines"} for your team (${formatShortcut(COMMENT_KEY)})`} onClick={() => comments.compose()}>Comment</ToolbarButton>}
              {say.on && <ToolbarButton size="sm" kind="ghost" title={`Say what should change in ${sel.from === sel.to ? "this line" : "these lines"} (${say.key})`} onClick={say.open}>Change…</ToolbarButton>}
              {tab && sel.from === sel.to && <SelectionToTerminal view={view} tab={tab} to={neighbours} follow={cursor} />}
              {taskCode.desk && taskCode.can && <ToolbarButton size="sm" kind="ghost" title="Keep these lines with a task of your board" onClick={() => taskCode.desk?.addLines({ line: sel.from, to: sel.to })}>{taskCode.busy ? "Add to the task" : "Add to a task…"}</ToolbarButton>}
              {ASK_KINDS.map((k) => <ToolbarButton key={k.kind} size="sm" kind="ghost" title={k.hint} onClick={() => void ask(k.kind)}>{k.label}</ToolbarButton>)}
              {keepInBar && <ToolbarButton size="sm" kind="ghost" title="Keep these lines in a note that stays connected to this file" onClick={() => void codeNotes.send(tab)}>Save to Notes</ToolbarButton>}
            </Toolbar>
          )}

          {say.panels}
          {dryRun && <BarDryRunView run={dryRun} />}
          {!commits.open && asks}
          {quick && <LazyQuickOpen files={index.files} open={lastFirst(tabs.map((t) => t.path), visits.current, active)} current={isText ? tab : undefined} truncated={index.truncated} loading={index.loading} error={index.error} onRetry={() => void openQuick(true)} onNames={names.on ? names.find : undefined} held={viewsHeld} onLibrary={openLibrary} onPlaces={(text) => places.read(text)} onNew={(name) => { setQuick(false); openNewFile("", name); }} onPick={(p, at) => void openFile(p, at).catch(() => {})} onBeside={two.on ? (p) => { setQuick(false); two.keep(p); view.current?.focus(); } : undefined} desk={finding} onClose={() => { setQuick(false); view.current?.focus(); gridLink.focus(); }} />}
          <NamesPanel names={names} front={active} desk={finding} held={viewsHeld} onFiles={() => { names.close(); void openQuick(); }} />
          {taskCode.desk && <LazyTaskViews desk={taskCode.desk} />}
          {codeTodos.desk && <LazyTodosViews desk={codeTodos.desk} />}
          {lineStory.now && <LazyStoryCard story={lineStory} />}
          {codeMap.sheet && <LazyMapSheet map={codeMap} />}
          {git.shown && <LazyChangedFiles git={git} front={active} unsaved={dirtyPaths.size > 0} onLibrary={openLibrary} onCommit={goCommit} onOpen={(f) => void openChanged(f)} />}
          {versions !== null && versions === active && view.current && <LazyEarlierVersions key={versions} path={versions} view={view.current} unsaved={!!dirtyTab} onClose={() => setVersions(null)}
            onUsed={(when) => { setVersions(null); setMode("edit"); mini.ui.toast(`The version from ${when} is in the editor${autosaveOn() ? "" : ", not saved yet"}`); requestAnimationFrame(() => view.current?.focus()); }} />}
          {find !== null && <LazyFindInFiles key={findTurn} initial={find} memory={findPlace} folder={findIn ?? undefined} onFolder={() => setFindIn(null)} run={runSearch} replace={replaceFiles} desk={finding} held={viewsHeld} onLibrary={openLibrary} onQuery={(q) => { lastQuery.current = q; }} onPick={pickResult} onClose={() => { setFind(null); view.current?.focus(); gridLink.focus(); }} />}
        </div>

        {commits.open && <LazyChangesView git={git.one ? git : undefined} aside={aside} desk={taskCode.desk} host={commits.host} memory={commits.memory} unsaved={tabs.filter((t) => t.dirty && t.kind === "text" && !t.draft && !t.unavailable).map((t) => t.path)} taken={folderGone} places={{ index, loadIndex, take: places.take }} tests={run.on ? { near, run: run.pick } : undefined}
          onOpen={(p, line) => { void openFile(p, { line }).catch(() => {}); }} onSave={(p) => { void save(false, p, true); }} onLibrary={openLibrary} onClose={() => { commits.leave(); view.current?.focus(); gridLink.focus(); }} />}
        {commits.open && asks}
        {run.on && run.desk && <LazyRunResults run={runOver} desk={run.desk} />}
        {/* Not a live region: the line and column change with every key, and a save says its own words. */}
        <div class="status" data-mini-region="status-bar" data-mini-region-label="Status bar">
          {commits.on && !folderGone && <BranchCount view={commits} />}
          <BranchMenu work={branchFiles} beside={commits.on} />
          {showEditor ? <><CursorPos tracker={cursor} />{KindItems && <KindItems key={tab.path} tab={tab} now={indents.now()?.now(tab.path) ?? null} view={() => view.current} crlf={crlf.current.has(tab.path)} onIndent={(to) => indents.now()?.choose(tab.path, to)} onLang={(lang) => { speak(tab.path, lang); }} />}<ConflictStatus conflicts={conflicts} onFile={(p) => void openFile(p).then(() => conflicts.arrive(p), () => {})} onMark={commits.on && clash.files.includes(tab.path) ? () => { commits.memory.at = tab.path; commits.memory.read = true; commits.show(); } : undefined} /><ProblemCount problems={problems} onGo={() => problems.step(1)} /><ChangeCount changes={changes} /><TwinPlace twins={twins} /><NamesBack names={names} /><span role="status" style={{ display: "contents" }}>{lines.said && <span class="sb lines-said">{lines.said}</span>}</span></> : shown === "table" ? <><GridStatus link={gridLink} /><ProblemCount problems={problems} onGo={() => { pickMode("edit"); requestAnimationFrame(() => problems.step(1)); }} /></> : shown === "log" || shown === "database" ? <span class="sb">{shown === "log" ? "Log" : "Database"} · read-only</span> : isText ? <span class="sb">{twins.diff ? "Diff" : shown === "diff" ? "Diff · read-only" : shown === "outline" ? "Outline · read-only" : "Preview"}</span> : <span class="sb">{tabs.length === 0 ? "No files open" : `${tabs.length} ${tabs.length === 1 ? "file" : "files"} open`}</span>}
          <LastRunStatus runs={runErrors} onPick={run.on ? run.openPicker : undefined} />
          {seen && showEditor && <seen.Views desk={seen.desk} view={view} />}
          <PlacesStatus places={places} />
          <SiteStatus page={page} />
          {comments && <LazyCommentCount desk={comments} />}
          {taskCode.desk && <LazyTaskChip desk={taskCode.desk} />}
          <span class="grow" />
          {git.look.paused !== null && !git.look.on && !git.shown && !commits.open && <button type="button" class="sb ed-changes-count" onClick={git.look.resume}>Back to review</button>}
          {since.paused && !git.look.on && !git.shown && !commits.open && <button type="button" class="sb ed-changes-count" title="The files that changed since the command last passed" onClick={since.resume}>Back to what changed</button>}
          <RunStatus run={runOver} held={runErrors.shown} />
          {tab && isText && shown !== "log" && (tab.live ? <span class="sb">Not in your files</span> : dirtyTab ? <span class="sb unsaved">Unsaved<Kbd>{formatShortcut("Mod+S")}</Kbd></span> : goneFile || tab.gone ? <span class="sb unsaved">Not in the folder any more</span> : <span class="sb saved"><Icon name="check" size={12} />Saved</span>)}
          {/* Said to a screen reader only; one unseen space tells the second save of a file from the first. */}
          <span class="ed-problem-said" role="status">{savedSaid.n ? `Saved ${savedSaid.name}${savedSaid.n % 2 ? "" : "\u00a0"}` : ""}</span>
          {/* Last, so it stays where it is while the rest of the bar comes and goes. */}
          {showEditor && code.ui && code.engine && <code.ui.CodeStatusButton engine={code.engine} />}
        </div>
        {cameIn.shown && <CameInPane between={cameIn.shown.between} title={cameIn.shown.title} onOpen={(p) => void openFile(p).catch(() => {})} onClose={() => { cameIn.close(); view.current?.focus(); gridLink.focus(); }} />}
        {since.on && <LazySincePane since={since} unsaved={dirtyPaths} changed={() => { since.refresh(); void checkExternal(); void git.refresh(); }} onEdit={(f, line) => { since.aside(); void openChanged(f, line); }} />}
        {looks && looking && !git.look.on && <LazyChangePane looks={looks} onNext={(c) => void nextLook(c)} onClosed={() => requestAnimationFrame(() => { const row = rootRef.current?.querySelector<HTMLElement>(".ed-lk-item"); if (row && commentsOpen) row.focus(); else view.current?.focus(); })} />}
        {git.look.on && <LazyReviewPane git={git} unsaved={dirtyPaths} onCommit={goCommit} onEdit={(f, line) => { git.look.pause(); void openChanged(f, line); }} />}
      </main>
      {comments && commentsOpen && <LazyCommentsPanel desk={comments} compact={compact} looks={looks} />}
      {looks && comments && askLook !== null && askLook === tab?.path && shown === "diff" && <LazyAskToLook key={askLook} looks={looks} people={comments} path={askLook} from={twins.diff ? "saved" : diffBase as Base} unsaved={!!dirtyTab && diffBase !== "saved" && !twins.diff} saved={() => saved.current.get(askLook)?.toString() ?? ""}
        rows={diffBase === "checkpoint" ? cpShown : diffRows} ready={diffBase === "saved" || (diffBase === "commit" ? commitHere : !!cp && ("rows" in cp || "none" in cp))} none={diffBase === "checkpoint" && !!cp && "none" in cp} onClose={() => setAskLook(null)} onShared={() => setAskLook(null)} />}

      {showEditor && <ChangesCard changes={changes} next={nextChanged && { name: basename(nextChanged.path), path: nextChanged.path, go: () => void openChanged(nextChanged) }} />}
      {codeLook.open && <LazyLookSheet desk={codeLook} onClose={() => { codeLook.setOpen(false); view.current?.focus(); }} />}
      {keysOpen && <LazyShortcuts tabLeaves={showEditor && view.current ? !!loadedEditorCore()?.tabLeaves(view.current) : undefined} onTab={() => { const v = view.current; if (v) loadedEditorCore()?.toggleTabOut(v); }} onClose={() => { setKeysOpen(false); view.current?.focus(); }} />}
      {askMenu && (
        <Popover x={askMenu.x} y={askMenu.y} width={Math.min(330, window.innerWidth - 16)} label="Ask the Agent" onClose={() => setAskMenu(null)}>
          {say.on && <MenuItem icon="wand" shortcut={say.key} sub="Say what should change, and keep it if you like it" onClick={() => { setAskMenu(null); say.open(); }}>Change it here</MenuItem>}
          <MenuItem icon="info" agent shortcut={formatShortcut("Shift+Alt+E")} sub="What this code does" onClick={() => void ask("explain")}>Explain</MenuItem>
          <MenuItem icon="eye" agent shortcut={formatShortcut("Mod+Shift+R")} sub="Bugs, risks and improvements" onClick={() => void ask("review")}>Review</MenuItem>
          <MenuItem icon="wand" agent shortcut={formatShortcut("Mod+Shift+X")} sub="Find what is wrong and correct it" onClick={() => void ask("fix")}>Fix</MenuItem>
        </Popover>
      )}
      {fileMenu.at && <FileMenu at={fileMenu.at} two={two} to={neighbours} onDraw={codeMap.on && neighbours.canvas ? codeMap.draw : undefined} draft={!!tabs.find((t) => t.path === fileMenu.at?.path)?.draft} onOpen={onTreeOpen} onRename={(path, folder) => openRename(path, folder, !fileMenu.at?.tab)} onMove={neighbours.files && !folderGone ? (path, folder) => openRename(path, folder, !fileMenu.at?.tab, true) : undefined} onCloseTab={closeTab} onCloseOthers={tabs.length > 1 ? closeOthers : undefined}
        onNear={folderGone ? undefined : near.go} onNew={openNewFile} onFind={folderGone ? undefined : (folder) => openFind(undefined, folder)} onTrash={neighbours.files ? trashRow : undefined} onClose={fileMenu.close} />}
      {moreMenu && (
        <Popover x={moreMenu.x} y={moreMenu.y} width={288} label="More" onClose={() => setMoreMenu(null)}>
          {/* About ten rows at a time: past that the ones with a key or another place of their own wait behind More…, those first that are found most easily without it. */}
          <FoldedRows>
          {unsavedFiles > 1 && <MenuItem icon="check" sub={`${unsavedFiles} have unsaved edits`} onClick={() => { setMoreMenu(null); void saveAll(); }}>Save all files</MenuItem>}
          {showEditor && <MenuItem icon="search" shortcut={formatShortcut("Mod+F")} onClick={() => { setMoreMenu(null); const v = view.current; if (v) loadedEditorCore()?.openSearchPanel(v); }}>Find in this file</MenuItem>}
          <MenuItem icon="filter" shortcut={formatShortcut("Mod+Shift+F")} onClick={() => { setMoreMenu(null); openFind(); }}>Find in files</MenuItem>
          {/* With Review and commit on, the status bar has it. */}{git.offered && !(git.one && git.ready) && <MenuItem icon="branch" shortcut={formatShortcut("Shift+Alt+G")} onClick={git.show}>Changed files</MenuItem>}
          <Rare n={3}>{git.ready && frontFile && view.current && <MenuItem icon="history" onClick={() => { setMoreMenu(null); setVersions(frontFile); }}>Earlier versions</MenuItem>}</Rare>
          <Rare n={2}>{localSite && <MenuItem icon="globe" sub={localSite.label} onClick={() => { setMoreMenu(null); openSiteBeside(localSite); }}>See your site beside</MenuItem>}</Rare>
          <Rare n={13}>{showEditor && <MenuItem icon="cursor" shortcut={formatShortcut("Mod+G")} onClick={() => { setMoreMenu(null); const v = view.current; if (v) { v.focus(); loadedEditorCore()?.gotoLine(v); } }}>Go to line</MenuItem>}</Rare>
          <Rare n={16}>{showEditor && isText && colours.here && <MenuItem icon="wand" shortcut={formatShortcut(COLOUR_KEY)} onClick={() => { setMoreMenu(null); requestAnimationFrame(colours.open); }}>Pick a colour</MenuItem>}</Rare>
          <Rare n={14}>{showEditor && isText && <MenuItem icon="bookmark" shortcut={formatShortcut(BOOKMARK_KEY)} onClick={() => { setMoreMenu(null); requestAnimationFrame(way.toggle); }}>Bookmark this line</MenuItem>}</Rare>
          <Rare n={7}>{way.store.count() > 0 && <MenuItem icon="list" shortcut={formatShortcut(BOOKMARKS_KEY)} onClick={way.openList}>Bookmarks</MenuItem>}</Rare>
          <Rare n={5}>{lineStory.on && showEditor && frontFile && <MenuItem icon="info" shortcut={formatShortcut(STORY_KEY)} onClick={() => { setMoreMenu(null); requestAnimationFrame(lineStory.tell); }}>Why is this line here?</MenuItem>}</Rare>
          {placeBack && <MenuItem icon="left" shortcut={formatShortcut(backKey())} sub={placeWords(placeBack)} onClick={() => { setMoreMenu(null); void trail.go(-1); }}>Back</MenuItem>}
          {placeAhead && <MenuItem icon="right" shortcut={formatShortcut(forwardKey())} sub={placeWords(placeAhead)} onClick={() => { setMoreMenu(null); void trail.go(1); }}>Forward</MenuItem>}
          <Rare n={scriptHere?.what === "script" ? 3 : 16}>{scriptHere && <MenuItem icon={scripts.runs(scriptHere) ? "play" : "term"} sub={scripts.sub(scriptHere)} onClick={() => { setMoreMenu(null); scripts.start(scriptHere); }}>{scripts.words(scriptHere)}</MenuItem>}</Rare>
          <Rare n={13}>{commandHere && !commandHere.sure && tab && <MenuItem icon="term" sub={`${commandHere.command.length > 60 ? `${commandHere.command.slice(0, 59)}…` : commandHere.command}, to run with Enter`} onClick={() => { setMoreMenu(null); putSelected(tab, commandHere); }}>Put the selection in Terminal</MenuItem>}</Rare>
          <Rare n={9}>{partsLab && isText && shown !== "preview" && shown !== "diff" && shown !== "outline" && shown !== "log" && <MenuItem icon="list" shortcut={formatShortcut("Mod+Shift+O")} onClick={() => { openParts(); }}>Go to a part</MenuItem>}</Rare>
          <Rare n={10}>{showEditor && isText && canFormat(tab.lang) && <MenuItem icon="wand" shortcut={formatShortcut("Shift+Alt+F")} onClick={() => { setMoreMenu(null); formatDocument(); }}>Format document</MenuItem>}</Rare>
          {/* Its question waits behind another notice: in sight here until it is answered. */}{showEditor && codeWaits && <MenuItem icon="code" onClick={() => { setMoreMenu(null); setAllNoticesFor(tab?.path ?? null); requestAnimationFrame(() => rootRef.current?.querySelector<HTMLElement>(".ed-code-ask button")?.focus()); }}>Turn on code help…</MenuItem>}
          <Rare n={14}>{showEditor && code.off && <MenuItem icon="code" onClick={() => { setMoreMenu(null); void code.engine?.askAgain(); }}>Turn on code help</MenuItem>}</Rare>
          <Rare n={11}>{showEditor && problems.on && problems.told.now().count > 0 && <MenuItem icon="warn" shortcut={formatShortcut("F8")} onClick={() => { setMoreMenu(null); problems.step(1); }}>Next problem</MenuItem>}</Rare>
          <Rare n={8}>{names.on && <MenuItem icon="code" shortcut={formatShortcut("Mod+T")} onClick={() => names.find()}>Find a name</MenuItem>}</Rare>
          <Rare n={8}>{seen && showEditor && <MenuItem icon="eye" shortcut={formatShortcut(SEE_KEY)} onClick={() => { setMoreMenu(null); seen.desk.toggle(); }}>Show this value when it runs</MenuItem>}</Rare>
          <Rare n={4}>{names.on && !!renameHost.state().end?.canUndo && <MenuItem icon="undo" onClick={() => { setMoreMenu(null); void renameHost.undo().then(() => { const { end } = renameHost.state(); if (end) mini.ui.toast(end.line); }); }}>Undo the last rename</MenuItem>}</Rare>
          <Rare n={15}>{tab && !tab.draft && !tab.unavailable && !folderGone && isText && nearWords(tab.path) && <MenuItem icon="code" shortcut={formatShortcut(NEAR_KEY)} onClick={() => { setMoreMenu(null); near.go(); }}>{nearWords(tab.path)}</MenuItem>}</Rare>
          <Rare n={5}>{lines.on && showEditor && isText && <MenuItem icon="sliders" onClick={() => { setMoreMenu(null); lines.show(); }}>Sort and tidy lines</MenuItem>}</Rare>
          {/* The status bar has it too, or the last run's list does ("Run something else…"). */}
          <Rare n={18}>{run.on && <MenuItem icon="play" shortcut={formatShortcut("Shift+F9")} onClick={() => { setMoreMenu(null); run.openPicker(); }}>Run…</MenuItem>}</Rare>
          <Rare n={17}>{showEditor && changes.on && changes.count.now() > 0 && <>
            <MenuItem icon="down" shortcut={formatShortcut("Alt+F5")} onClick={() => { setMoreMenu(null); changes.step(1); }}>Next change</MenuItem>
            <MenuItem icon="up" shortcut={formatShortcut("Shift+Alt+F5")} onClick={() => { setMoreMenu(null); changes.step(-1); }}>Previous change</MenuItem>
          </>}</Rare>
          <Rare n={6}>{showEditor && changes.on && changes.count.now() > 0 && !changes.fromCommit() && <MenuItem icon="flag" onClick={() => { setMoreMenu(null); changes.beginHere(); }}>Start again from here</MenuItem>}</Rare>
          <Rare n={4}>{codeNotes.on && showEditor && sel && neighbours.notes && <MenuItem icon="note" sub={keepNot ?? undefined} disabled={!!keepNot} onClick={() => { setMoreMenu(null); void codeNotes.send(tab); }}>Save to Notes</MenuItem>}</Rare>
          <Rare n={4}>{canvasNot !== undefined && <MenuItem icon="lay1" sub={canvasNot ?? undefined} disabled={!!canvasNot} onClick={() => { setMoreMenu(null); if (tab) codeMap.lines(tab); }}>Put on a canvas</MenuItem>}</Rare>
          <Rare n={3}>{codeMap.on && neighbours.canvas && frontFile && <MenuItem icon="lay1" onClick={() => { setMoreMenu(null); codeMap.draw({ kind: "file", path: frontFile }); }}>Draw this on a canvas</MenuItem>}</Rare>
          <Rare n={7}>{comments && showEditor && <MenuItem icon="plus" shortcut={formatShortcut(COMMENT_KEY)} onClick={() => { setMoreMenu(null); comments.compose(); }}>Comment on this line</MenuItem>}</Rare>
          <Rare n={commentsForMe ? 0 : 4}>{comments && <MenuItem icon="chat" check={commentsOpen} sub={commentsForMe ? `${commentsForMe} for you` : undefined} onClick={() => { setMoreMenu(null); comments.togglePanel(); }}>Comments</MenuItem>}</Rare>
          <Rare n={3}>{taskCode.desk && <MenuItem icon="kanban" shortcut={formatShortcut(TASK_KEY)} onClick={() => { setMoreMenu(null); taskCode.desk?.openPicker(); }}>{taskCode.busy ? "Change task…" : "Work on a task…"}</MenuItem>}</Rare>
          <Rare n={5}>{taskCode.desk && taskCode.can && showEditor && sel && <MenuItem icon="plus" onClick={() => { setMoreMenu(null); taskCode.desk?.addLines({ line: sel.from, to: sel.to }); }}>{taskCode.busy ? "Add to the task" : "Add to a task…"}</MenuItem>}</Rare>
          <Rare n={3}>{codeTodos.desk && <MenuItem icon="list" shortcut={formatShortcut(TODOS_KEY)} onClick={() => { setMoreMenu(null); codeTodos.desk?.openList(); }}>To-dos in the code</MenuItem>}</Rare>
          {todoHere && <MenuItem icon="kanban" sub={todoHere.sub} onClick={() => { setMoreMenu(null); requestAnimationFrame(todoHere.press); }}>{todoHere.words}</MenuItem>}
          <Rare n={12}>{mayAskLook && frontFile && <MenuItem icon="users" onClick={() => { setMoreMenu(null); askToLook(frontFile); }}>Ask teammates to look…</MenuItem>}</Rare>
          <Rare n={2}>{together.desk?.row && <MenuItem icon="users" onClick={() => { setMoreMenu(null); together.desk?.pressRow(); }}>{together.desk.row.words}</MenuItem>}</Rare>
          <Rare n={6}>{two.on && tab && two.path !== tab.path && <MenuItem icon="beside" onClick={() => { setMoreMenu(null); two.keep(tab.path); view.current?.focus(); }}>Keep this file beside</MenuItem>}</Rare>
          <Rare n={1}>{two.path && (!two.wide || two.path === tab?.path) && <MenuItem icon="x" onClick={() => { setMoreMenu(null); two.close(); }}>Close {two.name} beside</MenuItem>}</Rare>
          <Rare n={8}>{twins.list.length + twins.lacking.length > 0 && <TwinRow twins={twins} at={moreMenu} onClose={() => setMoreMenu(null)} />}</Rare>
          <Rare n={18}><MenuItem icon="plus" onClick={() => { setMoreMenu(null); openNewFile(); }}>New file</MenuItem></Rare>
          <Rare n={7}>{lastClosed && <MenuItem icon="undo" shortcut={formatShortcut("Mod+Shift+T")} onClick={() => { setMoreMenu(null); void reopenClosed(lastClosed.id); }}>Reopen {lastClosed.name}</MenuItem>}</Rare>
          <Rare n={12}>{tab && !tab.draft && !tab.unavailable && <MenuItem icon="edit" shortcut="F2" onClick={() => { setMoreMenu(null); openRename(tab.path); }}>Rename file</MenuItem>}</Rare>
          <Rare n={2} rows={(showEditor ? 1 : 2) + (neighbours.files ? 1 : 0) + (neighbours.terminal ? 1 : 0)}>{tab && !tab.draft && <PathRows path={tab.path} to={neighbours} run={(fn) => () => { setMoreMenu(null); fn(); }}
            withLine={showEditor ? () => (view.current && activeRef.current === tab.path ? pathWithLine(tab.path, view.current.state) : undefined) : undefined} />}</Rare>
          <Rare n={6}>{isText && <MenuItem icon="send" sub={showEditor && picked && picked.to > picked.from ? "Only the text you selected" : undefined} onClick={() => void sendFile()}>{SEND_TO}</MenuItem>}</Rare>
          <Rare n={14}>{tab && !tab.draft && !tab.unavailable && <MenuItem icon={TASK_LINK_ICON} onClick={() => fileOnTask(tab.path, tab.name)}>{TASK_LINK_LABEL}</MenuItem>}</Rare>
          {isText && !tab.draft && mini.kv && !taken.includes(STORAGE_CAP) && <>
            <MenuSep />
            <MenuItem icon="pin" check={pinnedNow} onClick={() => { setMoreMenu(null); void togglePin(); }}>{pinnedNow ? "Unpin this file" : "Pin this file"}</MenuItem>
          </>}
          <Rare n={15}>{setup.offered && <MenuItem icon="columns" onClick={() => { setMoreMenu(null); setup.show(); }}>Compare how projects are set up</MenuItem>}</Rare>
          <Rare n={4}>{writing.row(() => setMoreMenu(null))}</Rare>
          <Rare n={17}>{showEditor && <MenuItem icon="book" check={codeLook.reading} shortcut={formatShortcut(READING_KEY)} onClick={() => { setMoreMenu(null); codeLook.read(!codeLook.reading); }}>Focus reading</MenuItem>}</Rare>
          <Rare n={18}><MenuItem icon="sliders" onClick={() => { setMoreMenu(null); codeLook.setOpen(true); }}>How code looks…</MenuItem></Rare>
          <Rare n={19}><MenuItem icon="keyboard" onClick={() => { setMoreMenu(null); setKeysOpen(true); }}>Keyboard shortcuts</MenuItem></Rare>
          {runnable.length > 0 && <MenuSep />}
          {runnable.length > ROWS_INLINE
            ? <MenuItem icon="puzzle" sub={String(runnable.length)} onClick={() => { setAddOnMenu(moreMenu); setMoreMenu(null); }}>Commands from add-ons…</MenuItem>
            : runnable.map((r) => <MenuItem key={r.id} icon="puzzle" sub={r.from} onClick={() => { setMoreMenu(null); void runAddOn(r); }}>{r.title}</MenuItem>)}
          </FoldedRows>
        </Popover>
      )}
      <TwinMenuView twins={twins} />
      {setup.showing && <LazySetupGrid setup={setup} />}
      {addOnMenu && (
        <Popover x={addOnMenu.x} y={addOnMenu.y} width={288} label="Commands from add-ons" onClose={() => setAddOnMenu(null)}>
          {runnable.map((r) => <MenuItem key={r.id} sub={r.from} onClick={() => { setAddOnMenu(null); void runAddOn(r); }}>{r.title}</MenuItem>)}
        </Popover>
      )}
      {answer && (
        <Dialog title={answer.title} sub="Answered by the Agent" width={620} onClose={() => { askSeq.current++; setAnswer(null); }}
          footer={<Button kind="primary" onClick={() => { askSeq.current++; setAnswer(null); }}>{answer.text === undefined ? "Stop waiting" : "Done"}</Button>}>
          <div class="sr-only" role="status">{answer.text === undefined ? "Asking the Agent…" : "The Agent has answered."}</div>
          {answer.text === undefined ? <div class="asking"><Spinner label="" /> Asking the Agent…</div> : <div class="md answer"><LazyMarkdown text={answer.text} onLink={openLink} /></div>}
        </Dialog>
      )}
      <span class="sr-only" role="status">{tabMoves.said}</span>
      {renaming?.move && <MoveDialog key={renaming.path} path={renaming.path} folders={foldersOf(index.files, Object.entries(dirs).flatMap(([at, d]) => (d.entries ?? []).filter((e) => e.kind === "dir").map((e) => join(at, e.name))))} onMove={(folder, make) => finishMove(renaming.path, folder, make)} onClose={() => setRenaming(null)} />}
      {renaming && !renaming.move && <RenameDialog key={renaming.path} path={renaming.path} folder={renaming.folder} onRename={(name) => finishRename(renaming.path, name)} onClose={() => setRenaming(null)} />}
      {newFile !== null && (
        <Dialog title="New file" sub={newFileIn(newFile.dir, fileList.gone !== null && newFile.dir === fileList.home.root)} width={400} onClose={closeNewFile}
          footer={<><Button disabled={creatingFile} onClick={closeNewFile}>Cancel</Button><Button kind="primary" onClick={() => void createFile()} disabled={creatingFile || !newFile.name.trim()}>{creatingFile ? "Creating…" : "Create"}</Button></>}>
          <Field label="File name" disabled={creatingFile} value={newFile.name} onInput={(name) => { setNewFile({ ...newFile, name }); if (newFileThere) { setNewFileThere(null); setNewFileError(null); } }} placeholder="notes.md or plans/launch.md" onEnter={() => void createFile()} />
          {newFileError && <ErrorNote error={newFileError} />}
          {newFileThere && <div class="there"><Button icon="file" disabled={creatingFile} onClick={() => { closeNewFile(); void openFile(newFileThere).catch(() => {}); }}>Open {basename(newFileThere)}</Button></div>}
        </Dialog>
      )}
      {diskReview && (
        <Dialog title="Compare disk version and draft" sub={diskReview.path} width={760} onClose={() => setDiskReview(null)}
          footer={<><Button onClick={() => setDiskReview(null)}>Back to draft</Button><Button onClick={saveOver}>Save your draft over it</Button></>}>
          <LazyDiskCompare disk={diskShownText} draft={diskReview.draft} />
        </Dialog>
      )}
      {together.desk?.snap.dialog && <LazyTogetherDialog desk={together.desk} />}
      {aside.ask && <LazySetAsideDialogs aside={aside} />}
      {saveAs && (
        <Dialog title={saveAs.copy ? "Save a copy" : "Save draft to workspace"} sub="Choose a new file name. Existing files will not be replaced." width={420} onClose={() => closeSaveAs(saveAs.token)}
          footer={<><Button disabled={creating} onClick={() => closeSaveAs(saveAs.token)}>Cancel</Button><Button kind="primary" disabled={creating || !saveAs.name.trim()} onClick={() => void saveDraft(saveAs.token)}>{creating ? "Saving…" : saveAs.copy ? "Create copy" : "Save draft"}</Button></>}>
          <Field label="File name" disabled={creating} value={saveAs.name} onInput={(name) => nameSaveAs(saveAs.token, name)} placeholder="notes.md or src/snippet.ts" onEnter={() => void saveDraft(saveAs.token)} />
          {error && <ErrorNote error={error} />}
        </Dialog>
      )}
      {confirmClose && (
        <Dialog title={closingTab?.live ? `Save a copy of ${closingName}?` : `Save changes to ${closingName}?`} sub={closingTab?.live ? "What you typed last reached nobody. It will be lost if you don't save a copy." : "Your edits will be lost if you don't save them."} width={420} onClose={() => resolveClose(confirmClose, "cancel")}
          footer={<><Button kind="danger" onClick={() => resolveClose(confirmClose, "discard")}>Don't save</Button><Button onClick={() => resolveClose(confirmClose, "cancel")}>Cancel</Button>
            <Button kind="primary" onClick={() => resolveClose(confirmClose, "save")}>{closingTab?.live ? "Save a copy…" : "Save"}</Button></>}>
          {closingDir && <span class="muted">In {closingDir}</span>}
        </Dialog>
      )}
    </div>
  );
}
