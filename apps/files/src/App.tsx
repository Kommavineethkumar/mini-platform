import { PICTURE_SENT, pictureRequest, smallPicture } from "@mini/sdk/picture";
import { SEND_TO, sendFileText, sendTextRequest, sendTo } from "@mini/sdk/sendTo";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Fragment, type ComponentChildren } from "preact";
import { accessHeard, accessSays } from "@mini/sdk/access";
import { mini } from "@mini/sdk";
import { Badge, Banner, Button, Chip, Dialog, EmptyPanel, ErrorCard, Icon, IconButton, IconSwapButton, inShell, isApplePlatform, Kbd, RewindScrubber, Sheet, Spinner, formatShortcut, fileNameProblem, platformKind, listStep, measureRows, rowRuns, useRowWindow, useScrollEdges, personActed, useListMotion, useMakeApp, useSettle, SETTLE_SM } from "@mini/kit";
import type { RewindItem } from "@mini/kit";
import { api, explain } from "./api";
import { contentHash, fileIcon, fileTone, formatBytes, handOffPdf, holdsNoWords, isImage, keptOrder, orderWords, previewOf, readOrder, folderSummary, matchSummary, nameOnlyWords, sortFound, relativeTime, rowTime, SORT_CHOICES, SORT_KEY, sortListing, unifiedDiff, wordsOutOfReach, type Checkpoint, type FileEntry, type Order, type Preview, type RestoreReview, type SortBy } from "./core";
import { copyText } from "./copyText";
import { useFindInFile } from "./find/useFindInFile";
import { KeysDialog, FolderPicker, TrashSheet, PageView } from "./later";
import { useToName } from "./toName";
import { useKeepPlace } from "./keepPlace";
import { keepLineEnds, sameText } from "./lineEnds";
import { useKinds } from "./kinds/useKinds";
import { useAddFiles } from "./add/useAddFiles";
import { useDragMove } from "./drag/useDragMove";
import { useCarry } from "./drag/useCarry";
import { around } from "./find/around";
import { endingOf, lostEnding, withEnding } from "./nameEnding";
import { NumberedCode } from "./NumberedCode";
import { isTableFile, TableView, useTablesLab } from "./tables/TableView";
import { Through } from "./Through";
import { followFolder } from "./followFolder";
import { joinPath, normalizePath, pathSafety, requireLeafName, WORKSPACE } from "./policy";
import { PictureProblem, readPicture } from "./previews/bytes";
import { BarDryRunView, useBarDryRun } from "./BarDryRun";
import { dryRowMark } from "./barPreview";
import { useBarFill } from "./barFill";
import { premendedOn, usePremended } from "./premended";
import { filesSaveFailureCard, filesSaveFailureKind, tooBigToKeep, UNVERIFIED_SAVE, type FilesSaveFailureCard } from "./saveFailure";
import { chooseFolderTarget, FOLDER_SEEN_KEY, NO_FOLDER_RETRY_MS, noFolderReason, noFolderView, type NoFolderReason, type NoFolderView } from "./noFolder";
import { FOLDER_CAP, folderCameBack, folderTakenView, libraryTarget, nextTaken, storageTakenLine, type AccessWord } from "./accessTaken";
import { tellMoved } from "./kinMoved";
import { ProjectTray } from "./project/ProjectTray";
import { comparisonShown } from "./comparisonShown";
import { DiffLines } from "./DiffLines";
import { numberColumns } from "./csvLook";
import { checkpointNameShown } from "./checkpointName";
import { inGroups, MoreMenu, roomFor, under, type MoreRow } from "./MoreMenu";
import { lineInView } from "./handoff/lineInView";
import { askRow, contactsRow, editorRow, terminalRow } from "./handoff/rows";
import { useRowMenu, type RowMenuHost } from "./handoff/useRowMenu";
import { rowAfter } from "./rowAfter";
import { runOnPicked, runOnRows } from "./runOn";
import { makeAppRows, type OpenFile } from "./makeAppRow";
import { toTaskRows } from "./toTask";
import { focusFell } from "./focus";
import { useOnBoards } from "./onBoards";
import { tablesRow } from "./openInTables";
import { useDraftKeep } from "./draftKeep";
import { placeOfKey, shownPlace, stillThere, useOpenPlaces } from "./openPlaces";
import { asPick, type ChangedRow } from "./changed/model";
import { useChanged } from "./changed/useChanged";
import { GIT_KEY, useFilesGit } from "./changed/useFilesGit";
import { jsonTree } from "./previews/jsonTree";
import { kindOf } from "./kinds/kind";
import { itemCount, kindWord } from "./previewWords";
import { useAsk } from "./askfolder/useAsk";
import { useFinder } from "./finder/useFinder";
import { projectItem, useToProject } from "./toProject";
import { useCollections } from "./collections/useCollections";
import { useHistory } from "./history/useHistory";
import { useFlags } from "./flags/useFlags";
import { useNewHere } from "./newhere/useNewHere";
import { useAcross } from "./across/useAcross";
import { useCompare } from "./compare/useCompare";
import { useCopies } from "./copies/useCopies";
import { NOTE_KEY, useFolderNote } from "./foldernote/useFolderNote";
import { handleOpener, isHandleAsked } from "./handle/openHandle";
import { wayBack } from "./handle/wayBack";
import { labSwitchOn, useLabSwitch } from "./labSwitch";
import { useMake } from "./make/useMake";
import { tickLine } from "./previews/markdown";
import { listEnter, typeInto } from "./write/list";
import { readingLine, showReadingLine, writeAtLine, writingLine } from "./write/place";
import { WriteOutline } from "./write/WriteOutline";
import { PicturesGrid } from "./previews/PicturesGrid";
import { PictureView } from "./previews/PictureView";
import { usePhotos } from "./photos/usePhotos";
import { usePictureEdit } from "./pictureedit/usePictureEdit";
import { PickBox, usePicking } from "./pick/usePicking";
import { useShelf } from "./shelf/useShelf";
import { isShowFile, onShowFile, type ShowTarget, useRowInSight } from "./showFile";
import { useNames } from "./inside/useNames";
import { useSendReady } from "./sendready/useSendReady";
import { usePapers } from "./papers/usePapers";
import { useFilesTable } from "./filestable/useFilesTable";
import { usePdfPages } from "./pdfpages/usePdfPages";
import { useSmallPdf } from "./smallpdf/useSmallPdf";
import { useKeepFolder } from "./keepfolder/useKeepFolder";
import { useLook } from "./look/useLook";
import { useRules } from "./rules/useRules";
import { useReadFolder } from "./readfolder/useReadFolder";
import { useOverTime } from "./overtime/useOverTime";
import { useSpace } from "./space/useSpace";
import { useStart } from "./start/useStart";
import { Ahead, Columns, type ColumnsHost } from "./views/Columns";
import { Tile } from "./views/Tile";
import { useViewList } from "./views/useViewList";
import { useViews } from "./views/useViews";
import { tidyAsked } from "./tidy/link";
import { useStory } from "./story/useStory";
import { useTidy } from "./tidy/useTidy";
import { useBelongs } from "./belongs/useBelongs";
import { useTree } from "./tree/useTree";
import { useTwoFolders } from "./twofolders/useTwoFolders";
import type { FilesUndo } from "./undo";
import { useClip } from "./clip/useClip";
import { asMade } from "./undoLast";
import { UNDO, useUndoLast } from "./useUndoLast";
import { useZip } from "./zip/useZip";
import { useLayouts } from "./layouts/useLayouts";
import { useEditFade } from "./motion";

// Keep path labels and actions in one small local helper set.
const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1) || "Workspace";

/** A film, a zip or a Word file that is empty is a download that failed, not a page to write on. */
const noPage = (path: string) => holdsNoWords(path) || wordsOutOfReach(path);
/** The file is not there any more. A worker's own code does not reach the view, so its words count too (worker.ts, files.read.v1). */
const isGone = (e: unknown) => (e as { code?: unknown } | null)?.code === "not_found" || /(no longer exists|is not an accessible folder)\.$/.test(String((e as { message?: unknown } | null)?.message ?? ""));
/** Whether a file is still in its folder, and whether that folder is there: a copy can only go where the folder still is. */
const whereGone = (file: string): Promise<"there" | "gone" | "noFolder"> => api.list(parent(file), true, true)
  .then((all) => (all.entries.some((entry) => entry.path === file) ? "there" as const : "gone" as const), (e) => (isGone(e) ? "noFolder" as const : "there" as const));

function readableBookmarks(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(path => typeof path === "string");
}

function readableCheckpoint(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const cp = value as Partial<Checkpoint>;
  return typeof cp.id === "string" && !!cp.id && typeof cp.path === "string" && !!cp.path
    && typeof cp.label === "string"
    && typeof cp.size === "number" && Number.isSafeInteger(cp.size) && cp.size >= 0
    && typeof cp.createdAt === "number" && Number.isFinite(cp.createdAt);
}

type CheckpointScope = { workspace?: string; preview?: number; list: number };
type RestoreChoice = CheckpointScope & { checkpoint: Checkpoint; review: RestoreReview; diff: string };

type NameMode = "create" | "folder" | "rename" | "copy";

type Filter = "all" | "files" | "folders" | "changed" | "pictures" | "recent" | "blocked";

export const APP_NAME = "Files";
/** What the rows of the folder's More wait under when there are many (MoreMenu.tsx). */
const ABOUT_IT = "About this folder", TIDY_UP = "Tidy up", MAKE_KEEP = "Make or keep", THE_FOLDER = "Copy, move or mark it", BOOKMARKED = "Bookmarks";
const FOLDER_MENU_ICONS = { [ABOUT_IT]: "info", [TIDY_UP]: "layers", [MAKE_KEEP]: "plus", [THE_FOLDER]: "folder", [BOOKMARKED]: "bookmark" };
/** Saved folders shown in the bar's More before "More…": with the sort and Trash rows the menu stays at about ten rows. */
const BOOKMARKS_SHOWN = 2;
/** A table cell that is a number, an amount, a date or a time: kept on one line, its digits in columns. */
const FIGURE = /^[\d\s.,:/%$€£¥₹+()-]{1,24}$/;
/** Rows the folder menu opens with at most, "More…" among them (docs/dev/SIMPLE_FIRST.md). */
const MENU_ROWS = 10;

/** Shorten the middle of a long name, keeping the start and the end (the extension): a title band has a fixed width. */
export function middleEllipsis(text: string, max: number): string {
  if (text.length <= max) return text;
  const tail = Math.min(12, Math.floor((max - 1) / 3));
  return `${text.slice(0, max - tail - 1)}…${text.slice(text.length - tail)}`;
}

/** A long name in a row: only its middle gives way when the column is narrow, so "Screenshot 2026-12-02.png" and
 *  "Screenshot 2026-12-03.png" can be told apart. The text itself stays whole for copying, and the name says it
 *  whole for a screen reader, which would read the two parts as two words ("harbou r cafe"). */
function wholeEnd(name: string) {
  const letters = [...name];
  if (letters.length <= 20) return name;
  // biome-ignore lint/a11y/useAriaPropsSupportedByRole: it is part of the row's name, where a label counts whatever the element is
  return <span class="file-name-parts" aria-label={name}><span class="file-name-start">{letters.slice(0, -10).join("")}</span><span class="file-name-end">{letters.slice(-10).join("")}</span></span>;
}

/** The shell title band names the open file (or folder); the app name and folder path ride along as the subtitle. Both are capped: a very long name must not run under the window's own controls. */
export function filesTitle(path: string, selection: string | null): [title: string, subtitle: string] {
  const title = selection ? basename(selection) : path ? basename(path) : "Workspace";
  return [middleEllipsis(title, 40), path ? `${APP_NAME} · ${middleEllipsis(path, 56)}` : APP_NAME];
}

/** A row before one is measured (.file-row in styles.css): 32px, and a 1px margin shared with the next. */
const ROW_SIZE = { pitch: 33, gap: 1 };
const measureFileRows = (list: HTMLElement) => measureRows(list, ".file-row:not(.dry-ghost)");

/** The rewind timeline ends at the file as it is now; that end is never a checkpoint. */
export const CURRENT_ID = "current";

/**
 * Checkpoints, oldest first, plus a final "now" detent: what the RewindScrubber steps through. Each name is drawn with a card
 * or routing number masked (checkpointName.ts, round two hundred and ninety-six); the id it steps to is the checkpoint's own.
 */
export function rewindItems(rows: Checkpoint[], file: string | null, now = Date.now()): RewindItem[] {
  const items: RewindItem[] = [...rows].sort((a, b) => a.createdAt - b.createdAt).map((cp) => ({
    id: cp.id, label: checkpointNameShown(cp.label), ts: cp.createdAt, summary: `${file ? "" : `${basename(cp.path)} · `}${formatBytes(cp.size)}`,
  }));
  if (!items.length) return items;
  const ts = Math.max(now, items[items.length - 1]!.ts + 1);
  items.push({ id: CURRENT_ID, label: file ? "Current file" : "Now", ts, summary: file ? `${basename(file)} as it is now` : "Your workspace as it is now" });
  return items;
}

/** A storage call that may be missing (an older SDK, a test) or fail: the no-folder memory is a nicety, never a blocker. */
async function quietly<T>(run: () => Promise<T> | undefined): Promise<T | undefined> {
  try { return await run(); } catch { return undefined; }
}

/** Kind, size and language of a preview, in words. */
const previewFacts = (p: Preview): string => [kindWord(p.kind), formatBytes(p.size), p.language, p.older && "Older kind of text, only to read here"].filter(Boolean).join(" · ");

/** What the editor holds: the file's own bytes. JSON and HTML previews are renderings of it, so they carry it separately. */
const rawText = (p: Preview | null): string | undefined => p && !p.older ? p.source ?? p.content : undefined;

/**
 * Says what the list shows after it changed at the person's own doing: once per folder opened or search made, when it has
 * held still. Not the folder Files starts in (the page's heading says that), nor a file that comes or goes later.
 */
function ListSaid({ about, text }: { about: string; text: string }) {
  const [said, setSaid] = useState("");
  const last = useRef<string>();
  useEffect(() => {
    if (!text || last.current === about) return;
    if (last.current === undefined) { last.current = about; return; }
    const t = setTimeout(() => { last.current = about; setSaid(text); }, 600);
    return () => clearTimeout(t);
  }, [about, text]);
  return <div class="sr-only" role="status">{said}</div>;
}

export function App() {
  const initial = mini.view.params as { path?: unknown; folder?: unknown; checkpoints?: boolean } | undefined;
  const [tidyFirst] = useState(() => tidyAsked(initial));
  const [path, setPath] = useState(() => { if (tidyFirst) return "folder" in tidyFirst ? tidyFirst.folder : ""; try { return normalizePath(initial?.path ?? initial?.folder ?? ""); } catch { return ""; } });
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [selection, setSelection] = useState<string | null>(null);
  // The rows say how long ago: looked at again each minute, and when the view is shown again.
  const [, lookAgain] = useState(0), dated = entries.length > 0;
  useEffect(() => dated ? mini.activeInterval?.(() => lookAgain((n) => n + 1), 60_000, { resume: "always" }) : undefined, [dated]);
  // The file Files opened by itself on start. Until the person picks something this view is at home: no row (openPlaces.ts).
  const [autoFile, setAutoFile] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  // No folder yet (APP-FILES-07): the host refused with its no-folder reason, so the tree is replaced by an empty state.
  const [noFolder, paintNoFolder] = useState<NoFolderView | null>(null);
  const noFolderRef = useRef<NoFolderView | null>(null);
  const setNoFolder = useCallback((next: NoFolderView | null) => {
    if (noFolderRef.current?.kind === next?.kind && noFolderRef.current?.body === next?.body) return;
    noFolderRef.current = next; paintNoFolder(next);
  }, []);
  const shelfAsked = useRef<(params: unknown) => boolean>(() => false);
  const shelfHears = useRef<(intent: unknown) => void>(() => {});
  const folderSeen = useRef(false);
  const seenLookup = useRef<{ workspace: string | undefined; seen: boolean }>();
  const noFolderLookup = useRef(0);
  /** Without a folder there is nothing to find or keep, so Mini's bar and its shortcuts go to the one step that helps. */
  const setUpFolder = useCallback((): boolean => {
    const workspace = mini.context?.workspace;
    if (!noFolderRef.current?.canChoose || !workspace) return false;
    mini.ui.openView(chooseFolderTarget(workspace));
    return true;
  }, []);
  // What it can touch (Labs): what the person took back from Files on Mini's map, as the shell told it (accessTaken.ts).
  const [taken, paintTaken] = useState<string[]>([]);
  const takenRef = useRef<string[]>([]);
  const setTaken = useCallback((next: string[]) => { takenRef.current = next; paintTaken(next); }, []);
  const folderGone = taken.includes(FOLDER_CAP);
  const [queryState, renderQuery] = useState({ text: "" });
  const query = queryState.text;
  const currentQuery = useRef(queryState);
  const composingSearch = useRef(false);
  const [searchComposing, setSearchComposing] = useState(false);
  const setQuery = (value: string) => {
    if (value === currentQuery.current.text) return;
    currentQuery.current = { text: value };
    setSearchResult(undefined);
    renderQuery(currentQuery.current);
  };
  const [searchResult, setSearchResult] = useState<{ key: string; rows?: { path: string; kind: string; size: number; mtime?: number; snippet?: string }[]; truncated?: boolean; nameOnly?: number; error?: string }>();
  const [chosenFilter, setFilter] = useState<Filter>("all");
  // A folder's pictures as a grid (Labs: previews/PicturesGrid.tsx). One picture, or one Markdown page, is always drawn in the preview.
  const labGrid = useLabSwitch("labsPreviews");
  const labGitMarks = useLabSwitch(GIT_KEY); // What changed since your last commit (Labs: changed/)
  const filter = (chosenFilter === "pictures" && !labGrid) || (chosenFilter === "changed" && !labGitMarks) ? "all" : chosenFilter;
  // The order of the list. The choice is kept for this workspace on this device (storage may be missing: then it lasts the visit).
  const [usualOrder, paintOrder] = useState<Order>({ by: "name", back: false });
  const sortChosen = useRef(false);
  /** The order that is on already turns round. */
  const chooseSort = (by: SortBy) => {
    if (views.sort(by, order)) return;
    sortChosen.current = true;
    const next: Order = { by, back: order.by === by && !order.back };
    paintOrder(next);
    const workspace = mini.context?.workspace;
    void quietly(() => mini.kv?.set(SORT_KEY, keptOrder(next), workspace));
  };
  const loadSort = async () => {
    const workspace = mini.context?.workspace;
    sortChosen.current = false;
    const saved = await quietly(() => mini.kv?.get<string>(SORT_KEY, workspace));
    // A choice made while the saved one was being read wins.
    if (!mounted.current || sortChosen.current || workspace !== mini.context?.workspace) return;
    paintOrder(readOrder(saved));
  };
  const [trashOpen, setTrashOpen] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const [picker, setPicker] = useState<{ verb: "Move" | "Copy"; target: string; workspace?: string } | null>(null);
  const [pickerError, setPickerError] = useState("");
  const itemFlight = useRef(false);
  const [itemPending, setItemPending] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  type RecentRead = { kind: "loading" | "ready" | "error"; workspace?: string };
  const [recentRead, paintRecentRead] = useState<RecentRead>({ kind: "loading" });
  const recentReadNow = useRef(recentRead);
  const setRecentRead = (next: RecentRead) => { recentReadNow.current = next; paintRecentRead(next); };
  const [bookmarks, setBookmarks] = useState<string[]>([]);
  const bookmarkFlight = useRef(false);
  type BookmarkRead = { workspace?: string } & ({ kind: "ready" } | { kind: "loading" | "error"; unconfirmed?: boolean });
  const [bookmarkRead, paintBookmarkRead] = useState<BookmarkRead>({ kind: "loading" });
  const bookmarkReadNow = useRef(bookmarkRead);
  const setBookmarkRead = (next: BookmarkRead) => { bookmarkReadNow.current = next; paintBookmarkRead(next); };
  const bookmarkReading = useRef<{ workspace?: string }>();
  const [bookmarkPending, setBookmarkPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [edit, paintEdit] = useState(false);
  const [draft, paintDraft] = useState("");
  const currentDraft = useRef("");
  const editText = useRef<HTMLTextAreaElement>(null);
  const composingFile = useRef<HTMLTextAreaElement | null>(null);
  const [composingInEditor, setComposingInEditor] = useState(false);
  const fileTextComposing = useCallback((): boolean => !!composingFile.current && composingFile.current === editText.current, []);
  const setDraft = useCallback((text: string) => { currentDraft.current = text; paintDraft(text); }, []);
  const [openedRevision, setOpenedRevision] = useState<string>();
  const openedWorkspace = useRef<string>();
  const draftRevision = useRef(0);
  const editOpening = useRef<{ startRevision: number }>();
  /** The lines on top of the page when Edit was pressed, and of the text box when it closed: each view opens where the other was left. */
  const readAt = useRef<number>(), wroteAt = useRef<{ file: string | null; line: number }>();
  const setEdit = useCallback((next: boolean) => {
    const line = next ? undefined : writingLine(editText.current);
    wroteAt.current = line === undefined ? undefined : { file: selectionRef.current, line };
    editOpening.current = next ? { startRevision: draftRevision.current } : undefined;
    if (!next) { composingFile.current = null; setComposingInEditor(false); }
    paintEdit(next);
  }, []);
  const writingFile = useRef<{ preview: number; workspace?: string; text: string }>();
  const renamingFile = useRef(false);
  const [savingFile, setSavingFile] = useState(false);
  const [saveError, setSaveError] = useState("");
  /** Pre-mended (labs, settings.html#premended, STA-17): the three-part card for the failed save, drawn in place of the red
   *  line while that same failure is showing and the lab is on (saveFailure.ts). */
  const [saveFail, setSaveFail] = useState<{ path: string; text: string; card: FilesSaveFailureCard } | null>(null);
  const premended = usePremended();
  const tablesLab = useTablesLab(); // Sort and add up a table (Labs: tables/)
  const [tableRead, setTableRead] = useState<OpenFile["table"]>(); // the table it has on screen
  const makeApp = useMakeApp();
  const kinds = useKinds(); // Word, Excel, slides, sound and video (Labs: kinds/)
  const [diskReview, setDiskReview] = useState<{ pending: true } | { text: string; retry?: number; draftMatched?: boolean } | null>(null);
  const diskReviewRequest = useRef(0);
  const closeDiskReview = useCallback(() => {
    diskReviewRequest.current++;
    setDiskReview(null);
  }, []);
  const [checkpointOpen, setCheckpointOpen] = useState(initial?.checkpoints === true);
  const checkpointListFocus = useRef<HTMLDivElement>(null);
  const creatingCheckpoint = useRef(false);
  const [checkpointCreating, setCheckpointCreating] = useState(false);
  const [checkpointRows, setCheckpointRows] = useState<Checkpoint[]>([]);
  const [checkpointList, setCheckpointList] = useState<"loading" | "ready" | {
    error: string; file?: string; workspace?: string; request: number; preview: number;
  }>("loading");
  const [checkpointComparison, setCheckpointComparison] = useState<{ diff: string; currentMissing: boolean }>();
  const diffText = checkpointComparison?.diff ?? "";
  const [comparisonPending, setComparisonPending] = useState<CheckpointScope & { request: number }>();
  const [comparisonError, setComparisonError] = useState("");
  const [inspectId, setInspectId] = useState<string>(CURRENT_ID);
  const [restoreTarget, paintRestoreTarget] = useState<RestoreChoice | null>(null);
  const activeRestoreTarget = useRef<RestoreChoice | null>(null);
  const setRestoreTarget = (choice: RestoreChoice | null) => {
    activeRestoreTarget.current = choice ? { ...choice } : null;
    paintRestoreTarget(activeRestoreTarget.current);
  };
  const restoreComparison = useRef<RestoreChoice | null>(null);
  // Round two hundred and ninety: a checkpoint's comparison, in the sheet and before a restore, is drawn with the lines the
  // file gained since the checkpoint, what a write through Files brought in, showing a card or routing number masked
  // (`comparisonShown`); what Files gave, the review a restore sends and the bar's preview keep the comparison as written.
  const diffShown = useMemo(() => comparisonShown(diffText), [diffText]);
  const restoreShown = useMemo(() => (restoreTarget ? comparisonShown(restoreTarget.diff) : ""), [restoreTarget]);
  // Compare with disk the same way: its added lines are what changed on disk since the file was opened here.
  const diskShown = useMemo(() => (diskReview && "text" in diskReview ? comparisonShown(diskReview.text) : ""), [diskReview]);
  const [restoring, setRestoring] = useState(false);
  const restoreFlight = useRef(false);
  const [closedRestoreNotice, setClosedRestoreNotice] = useState<{ path: string; view: number; workspace?: string; visit: number; text: string }>();
  const [isNarrowWidth, setIsNarrowWidth] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const focusPreviewOnReveal = useRef(false);
  const showFilePreview = useCallback((focus: boolean) => {
    focusPreviewOnReveal.current = focus;
    setShowPreview(true);
  }, []);
  const [pendingNav, paintPendingNav] = useState<{
    run: () => void; workspace?: string; opening: typeof editOpening.current; revision: number; preview: number; file: string | null;
  } | null>(null);
  const currentPendingNav = useRef<typeof pendingNav>(null);
  const editActionEpoch = useRef(0);
  const renderedEditEpoch = editActionEpoch.current;
  const setPendingNav = useCallback((action: (() => void) | null) => {
    editActionEpoch.current++;
    const review = action ? {
      run: action, workspace: mini.context?.workspace, opening: editOpening.current, revision: draftRevision.current,
      preview: previewRequest.current, file: selectionRef.current,
    } : null;
    currentPendingNav.current = review;
    paintPendingNav(review);
  }, []);
  const [nameDialog, showNameDialog] = useState<{ mode: NameMode; target: string; /** Rename of a file, not a folder: it has an ending to keep. */ file?: boolean; workspace?: string; sourcePreview?: number } | null>(null);
  const activeNameDialog = useRef<typeof nameDialog>(null);
  const workspaceVisit = useRef(0);
  const undoPressed = useRef<() => void>(() => {});
  const pointWhenListed = useRef<string>();
  const startFile = useRef<() => boolean>(() => false);
  const cameFrom = useRef<{ path: string; keys: boolean }>();
  /** Renamed with F2 in the list: the keys go on from its new name. */
  const renamedFromList = useRef<string>();
  const uncertainCopies = useRef(new Map<string, { text: string; bytes: number; opening: typeof editOpening.current }>());
  const [copyMatched, setCopyMatched] = useState(false);
  const composingName = useRef(false);
  const setNameDialog = (next: typeof nameDialog) => {
    uncertainCopies.current.clear();
    setCopyMatched(false);
    composingName.current = false;
    activeNameDialog.current = next;
    showNameDialog(next);
  };
  const [nameValue, setNameValue] = useState("");
  const [namePending, setNamePending] = useState(false);
  const submittingName = useRef(false);
  const [nameError, setNameError] = useState("");
  const dirtyRef = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const field = nameRef.current;
    if (!nameDialog || !field) return;
    field.focus();
    // A file keeps its ending unless the person changes that too.
    field.setSelectionRange(0, field.value.length - (nameDialog.file ? endingOf(field.value).length : 0));
  }, [nameDialog]);
  const filterRef = useRef<HTMLInputElement>(null);
  const workspaceCrumb = useRef<HTMLButtonElement>(null);
  const [bannersOpen, setBannersOpen] = useState(false);
  const bannerCount = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const previewPane = useRef<HTMLElement>(null);
  const previewBody = useRef<HTMLDivElement>(null);
  // Another file opened in place of the one previewed, or the first one the person chose: the preview settles into place (not
  // the file Files opens by itself, a retry or a rename, which keep the same file in view).
  const openedVisit = useRef(0);
  useSettle(previewBody, openedVisit.current, SETTLE_SM);
  useEditFade(previewBody, edit, openedVisit.current);
  const checkpointAction = useRef<() => Promise<void>>(async () => {});
  const placesNow = useRef<Pick<ReturnType<typeof useOpenPlaces>, "keep">>({ keep: () => {} });
  const resumeLinkedDraft = useRef<(file: string) => boolean>(() => false);
  const folderRequest = useRef(0);
  type FolderFailure = { folder: string; workspace?: string; message: string; /** There is no such folder now. */ gone?: boolean };
  const [folderFailure, paintFolderFailure] = useState<FolderFailure>();
  const folderFailureNow = useRef<FolderFailure>();
  const setFolderFailure = useCallback((failure?: FolderFailure) => {
    folderFailureNow.current = failure;
    paintFolderFailure(failure);
  }, []);
  const folderListing = useRef<"foreground" | "quiet" | false>(false);
  const settledListing = useRef<{ entries: FileEntry[]; workspace?: string; folder: string; cursorScope: symbol; partial?: true }>();
  const previewRequest = useRef(0);
  const unconfirmedPreview = useRef<{ request: number; workspace?: string }>();
  const [previewError, setPreviewError] = useState<{ file: string; workspace?: string; request: number; message: string }>();
  const readerFlights = useRef(new Set<string>());
  const [readerOpening, setReaderOpening] = useState<ReadonlySet<string>>(new Set());
  const readerKey = (file: string) => JSON.stringify([mini.context?.workspace, file]);
  const diffRequest = useRef(0);
  const checkpointListRequest = useRef(0);
  const checkpointScope = useRef<CheckpointScope>();
  const currentCheckpointScope = (scope: CheckpointScope | undefined) => !!scope &&
    scope.workspace === mini.context?.workspace && (scope.preview === undefined || scope.preview === previewRequest.current) &&
    scope.list === checkpointListRequest.current;
  const narrow = isNarrowWidth || mini.view.slot === "sidebar-panel";
  const views = useViews({ folder: path, workspace: mini.context?.workspace, narrow, plain: !!query.trim() || filter === "changed" || filter === "pictures" }); // Icons, columns and groups (Labs: views/)
  const order = views.order ?? usualOrder;

  const draftIsDirty = (text: string) => {
    const pending = writingFile.current;
    return !sameText(text, rawText(preview) ?? "") ||
      (!!pending && pending.preview === previewRequest.current && pending.workspace === openedWorkspace.current && !sameText(text, pending.text));
  };
  const dirty = edit && !!preview && draftIsDirty(draft);
  dirtyRef.current = dirty;
  /** Files lists this workspace's folder: remember it, so a later no-folder refusal reads as "moved or removed". */
  function markFolderSeen() {
    if (folderSeen.current) return;
    folderSeen.current = true;
    const workspace = mini.context?.workspace;
    void quietly(() => mini.kv?.set(FOLDER_SEEN_KEY, true, workspace));
  }
  /** Show the empty state for the host's no-folder refusal, worded for never had one, moved or removed, or a team workspace. */
  async function showNoFolder(reason: NoFolderReason, listing?: { folder: string; request: number }) {
    const lookup = ++noFolderLookup.current;
    const workspace = mini.context?.workspace;
    const known = seenLookup.current?.workspace === workspace ? seenLookup.current.seen : undefined;
    const hadFolder = folderSeen.current || (known ?? (await quietly(() => mini.kv?.get<boolean>(FOLDER_SEEN_KEY, workspace))) === true);
    seenLookup.current = { workspace, seen: hadFolder };
    if (!mounted.current || lookup !== noFolderLookup.current || workspace !== mini.context?.workspace ||
        (listing && listing.request !== folderRequest.current)) return;
    // Keep the draft visible; only a read of its displayed folder can offer an in-place Retry.
    if (dirtyRef.current || fileTextComposing()) {
      const message = "The workspace folder couldn't be opened. Your draft is still open.";
      if (listing && listing.folder === pathRef.current) setFolderFailure({ folder: listing.folder, workspace, message });
      else setError(message);
      return;
    }
    setError(""); setEntries([]); setPath("");
    setNoFolder(noFolderView({ workspace, reason, hadFolder }));
  }
  const deferWhileComposing = useCallback(() => {
    if (!fileTextComposing()) return false;
    mini.ui.toast("Finish composing your text, then try again.");
    return true;
  }, [fileTextComposing]);
  /** Unsaved edits are never dropped silently: navigation asks first, then runs `action`. */
  const guard = useCallback((action: () => void) => {
    if (deferWhileComposing()) return;
    if (dirtyRef.current) setPendingNav(action); else action();
  }, [deferWhileComposing, setPendingNav]);
  // `quiet`: a re-read after an outside change. Keep unrelated errors and avoid flashing busy or adding a new error.
  const loadFolder = useCallback(async (folder: string, force = false, quiet = false): Promise<FileEntry[]> => {
    if (!force && (dirtyRef.current || fileTextComposing())) { guard(() => void loadFolder(folder, true)); return []; }
    const request = ++folderRequest.current;
    const workspace = mini.context?.workspace;
    const current = () => request === folderRequest.current && workspace === mini.context?.workspace;
    const failure = folderFailureNow.current;
    const recovering = quiet && workspace !== undefined && failure &&
      failure.workspace === workspace && failure.folder === folder ? failure : undefined;
    folderListing.current = quiet ? "quiet" : "foreground";
    if (!quiet) { setBusy(true); setError(""); setFolderFailure(); }
    try {
      const result = await api.list(folder, true);
      if (!current()) return [];
      if (typeof result?.path !== "string" || !Array.isArray(result.entries) ||
          !result.entries.every(row => typeof row?.path === "string" && !!row.path &&
            typeof row.kind === "string" && !!row.kind && Number.isSafeInteger(row.size) && row.size >= 0)) {
        throw new Error("Files could not read this folder listing.");
      }
      if (result.path !== normalizePath(folder)) throw new Error("The listing did not confirm the requested folder.");
      if (recovering && folderFailureNow.current === recovering) setFolderFailure();
      noFolderLookup.current++;
      setNoFolder(null);
      markFolderSeen();
      const prior = settledListing.current;
      const cursorScope = quiet && prior && prior.workspace === workspace && prior.folder === result.path
        ? prior.cursorScope : Symbol();
      settledListing.current = { entries: result.entries, workspace, folder: result.path, cursorScope };
      setPath(result.path); setEntries(result.entries);
      const open = selectionRef.current, row = (rows?: readonly FileEntry[]) => rows?.find((entry) => entry.path === open);
      if (open && prior && prior.workspace === workspace && prior.folder === result.path) {
        const now = row(result.entries), was = openListed.current?.path === open ? openListed.current : row(prior.entries);
        openListed.current = now ?? was;
        // After whoever asked for this listing: a file they open next is read instead of this one, and one they moved is followed.
        if (now) { setOpenGone(undefined); if (was && (was.mtime !== now.mtime || was.size !== now.size)) setTimeout(() => void readOpenAgain.current(open)); }
        else if (was) setTimeout(() => { if (selectionRef.current === open && !itemFlight.current && !renamingFile.current) setOpenGone(open); });
      }
      return result.entries;
    } catch (e) {
      if (!current()) return [];
      const reason = noFolderReason(e);
      if (reason) void showNoFolder(reason, { folder, request }); else if (!quiet) setFolderFailure({ folder, workspace, message: explain(e), ...(isGone(e) ? { gone: true } : {}) });
      else if (folder && folder === pathRef.current && isGone(e) && !itemFlight.current && !renamingFile.current) {
        // The folder on screen was deleted, moved or renamed by something else: its rows are of files that are not there.
        setEntries([]);
        const open = selectionRef.current;
        if (open?.startsWith(`${folder}/`)) setOpenGone(open);
        setFolderFailure({ folder, workspace, message: `The folder “${basename(folder)}” is not here any more. It was moved, renamed or deleted.`, gone: true });
      }
      return [];
    } finally { if (current()) { folderListing.current = false; if (!quiet) setBusy(false); } }
  }, [guard, setFolderFailure]);
  /** The open file changed on disk (an agent, another app): show what it says now. */
  const openListed = useRef<FileEntry>();
  const openStale = useRef<string>();
  /** The open file that is not in its folder any more. What it said stays on screen. */
  const [openGone, setOpenGone] = useState<string>();
  const readOpenAgain = useRef<(file: string) => Promise<void>>(async () => {});
  /** Go into a folder with no file chosen. Callers have settled unsaved edits first (`guard`). */
  const enterFolder = (folder: string) => {
    previewRequest.current++;
    closeDiskReview();
    setQuery(""); setSearchResult(undefined); setFilter("all");
    const loading = loadFolder(folder, true);
    setSelection(null); setPreview(null);
    return loading;
  };
  // Edits that were not saved when this view went away wait on this device and come back with their file (draftKeep.ts).
  const drafts = useDraftKeep(dirty, draft, () => dirtyRef.current && selectionRef.current && openedWorkspace.current
    ? { workspace: openedWorkspace.current, path: selectionRef.current, text: currentDraft.current, base: rawText(preview), revision: openedRevision } : null);
  const bringBackDraft = async (file: string, value: { preview: Preview; revision?: string }, current: () => boolean) => {
    const disk = rawText(value.preview), typed = draftRevision.current;
    if (disk === undefined) return;
    const kept = await drafts.find(file);
    if (!kept || !current() || editOpening.current || typed !== draftRevision.current) return;
    drafts.hold(kept);
    if (sameText(kept.text, disk)) { drafts.settle(); return; }
    setAutoFile(null);
    if (kept.revision !== value.revision) {
      // The file changed meanwhile: the edit goes on from the text it began with, so Save and Compare still see the change.
      if (kept.base !== undefined) setPreview({ ...previewOf(file, kept.base), hint: value.preview.hint });
      setOpenedRevision(kept.revision);
      setSaveError("This file changed on disk since these edits. Compare with disk before you save.");
    }
    setEdit(true);
    draftRevision.current++;
    dirtyRef.current = true;
    setDraft(kept.text);
    mini.ui.toast("Your unsaved edits are back.");
  };
  /** The open edits are all there is of the file: it is gone (sayGone). */
  const editsLeft = edit && saveFail?.card.kind === "gone" && saveFail.path === selection && saveFail.text === saveError;
  const sayGone = (file: string, error: unknown, disk: "gone" | "noFolder") => {
    const card = filesSaveFailureCard({ name: basename(file), error, checkpoint: false, disk }), text = `${card.happened} ${card.todo}`;
    setSaveFail({ path: file, text, card });
    setSaveError(text);
  };
  /** The file is not there any more, but edits to it are: they open again, with the way to keep them in a new file. */
  const bringBackLost = async (file: string, workspace: string | undefined, reason: unknown, current: () => boolean) => {
    const kept = await drafts.find(file);
    if (!kept || !current()) return false;
    const disk = await whereGone(file);
    if (disk === "there" || !current()) return false;
    drafts.hold(kept);
    openedWorkspace.current = workspace;
    setPreview(previewOf(file, kept.base ?? "")); setOpenedRevision(kept.revision);
    sayGone(file, reason, disk);
    setAutoFile(null);
    setEdit(true);
    draftRevision.current++;
    dirtyRef.current = true;
    setDraft(kept.text);
    mini.ui.toast("Your unsaved edits are back.");
    return true;
  };
  const bringLost = useRef(bringBackLost);
  bringLost.current = bringBackLost;
  const bringBack = useRef(bringBackDraft);
  bringBack.current = bringBackDraft;
  const openFile = useCallback(async (file: string, force = false, focus?: "retry" | "preview") => {
    if (!force && (dirtyRef.current || fileTextComposing())) { guard(() => void openFile(file, true, focus)); return; }
    const workspace = mini.context?.workspace;
    const request = ++previewRequest.current;
    unconfirmedPreview.current = { request, workspace };
    closeDiskReview();
    setPreviewError(undefined);
    if (selectionRef.current ? selectionRef.current !== file : personActed()) openedVisit.current++;
    setSelection(file); setPreview(null); setOpenedRevision(undefined); setSaveError(""); showFilePreview(focus === "preview"); setEdit(false); setError("");
    try {
      const value = await api.read(file);
      if (request !== previewRequest.current || workspace !== mini.context?.workspace) return;
      if (!value?.preview) throw new Error("The file read did not include a preview.");
      if (value.path !== undefined && value.path !== file) throw new Error("The read did not confirm the selected file.");
      unconfirmedPreview.current = undefined;
      openedWorkspace.current = workspace;
      setRecent((paths) => [file, ...paths.filter((p) => p !== file)].slice(0, 50));
      // Keep focus in the preview when its focused recovery panel unmounts.
      const pane = previewPane.current;
      if (focus === "retry" && pane && previewBody.current?.contains(pane.ownerDocument.activeElement)) pane.focus({ preventScroll: true });
      setPreview(value.preview); setOpenedRevision(value.revision); setDraft(rawText(value.preview) ?? "");
      void bringBack.current(file, value, () => mounted.current && request === previewRequest.current && workspace === mini.context?.workspace);
    } catch (e) {
      if (request !== previewRequest.current || workspace !== mini.context?.workspace) return;
      setPreview(null);
      if (isGone(e) && await bringLost.current(file, workspace, e, () => mounted.current && request === previewRequest.current && workspace === mini.context?.workspace)) { unconfirmedPreview.current = undefined; return; }
      if (request !== previewRequest.current || workspace !== mini.context?.workspace) return;
      const reason = noFolderReason(e);
      if (reason) { setSelection(null); void showNoFolder(reason); }
      else setPreviewError({ file, workspace, request, message: explain(e) });
    }
  }, [guard, closeDiskReview, setEdit, showFilePreview]);
  /** Whether the file on screen may be replaced by a newer reading of it: nothing is being written, read or compared here. */
  const settledFile = useRef<() => boolean>(() => false);
  settledFile.current = () => mounted.current && !!preview && !edit && !dirtyRef.current && !fileTextComposing() && !editOpening.current && !unconfirmedPreview.current &&
    !writingFile.current && !renamingFile.current && !itemFlight.current && !checkpointOpen && openedWorkspace.current === mini.context?.workspace;
  readOpenAgain.current = async (file) => {
    // A sound or a film that grows while it plays goes on playing.
    if (file !== selectionRef.current || kindOf(file)?.types) return;
    if (!settledFile.current()) { openStale.current = file; return; }
    const request = previewRequest.current, workspace = mini.context?.workspace, revision = openedRevision;
    const value = await quietly(() => api.read(file, { trackRecent: false }));
    if (!value?.preview || (value.path !== undefined && value.path !== file) || !settledFile.current() ||
        request !== previewRequest.current || workspace !== mini.context?.workspace || file !== selectionRef.current) return;
    if (value.revision !== undefined && value.revision === revision) return;
    // Text changes in place, so it stays where it was scrolled to. A picture or a document is read anew by its viewer.
    if (value.revision === undefined || rawText(value.preview) === undefined) previewRequest.current++;
    setPreview(value.preview); setOpenedRevision(value.revision); setDraft(rawText(value.preview) ?? "");
  };
  // It changed while it was being edited, and the edit ended without a save.
  useEffect(() => {
    const file = openStale.current;
    if (edit || !file) return;
    openStale.current = undefined;
    void readOpenAgain.current(file);
  }, [edit]);
  /** After the workspace root loads: preview its first file, unless the pane is narrow. */
  const startNow = useRef<{ open: boolean; wanted: boolean; leave: () => boolean }>({ open: false, wanted: false, leave: () => false }); // The start page (Labs: start/)
  const leaveTwo = useRef(() => {}); // Two folders side by side (twofolders/) make way for a file or folder that was asked for
  const openFirstFile = useCallback((items: FileEntry[]) => {
    const first = items.find((item) => item.kind === "file" && !item.hidden && !item.blocked);
    // A narrow pane shows either the list or a file: do not hide the list behind a file nobody chose.
    const narrowPane = mini.view.slot === "sidebar-panel" || window.innerWidth < 620;
    // With a folder's own notes (Labs: foldernote/) the folder itself is shown until a file is chosen.
    if (first && !narrowPane && !startNow.current.wanted && !labSwitchOn(NOTE_KEY)) { setAutoFile(first.path); void openFile(first.path); }
  }, [openFile]);
  // While the no-folder state shows, look again when the view comes back on screen, when the window gets focus and every
  // few seconds while it is visible: once a folder is chosen (Settings › Workspaces), the tree loads without a reload.
  const showingNoFolder = !!noFolder;
  const mounted = useRef(true);
  /** The sheet of tidy/, for a link from another app; set once its hook has run below. */
  const openTidy = useRef<(folder: string) => void>(() => {});
  /** Only over the folder's own listing: one that could not be read says so in the list instead. */
  const openTidyOn = (folder: string) => { if (mounted.current && settledListing.current?.folder === folder) openTidy.current(folder); };
  const loadRecent = async () => {
    const workspace = mini.context?.workspace;
    const read: RecentRead = { kind: "loading", workspace };
    setRecentRead(read);
    const current = () => mounted.current && recentReadNow.current === read && workspace === mini.context?.workspace;
    try {
      const reply = await api.recent();
      if (!current()) return;
      const items = reply?.items === undefined && reply?.kind === "empty" && typeof reply.empty?.text === "string"
        ? [] : reply?.items;
      if (!Array.isArray(items)) { setRecentRead({ kind: "error", workspace }); return; }
      const saved: string[] = [];
      for (const item of items) {
        const id = (item as { id?: unknown } | null)?.id;
        if (typeof id !== "string" || !id) { setRecentRead({ kind: "error", workspace }); return; }
        saved.push(id);
      }
      setRecent(paths => [...new Set([...paths, ...saved])].slice(0, 50));
      setRecentRead({ kind: "ready", workspace });
    } catch { if (current()) setRecentRead({ kind: "error", workspace }); }
  };
  const loadBookmarks = async (supersede = false) => {
    const workspace = mini.context?.workspace;
    if (!mounted.current || (!supersede && bookmarkReading.current && bookmarkReading.current.workspace === workspace)) return;
    const read = { workspace };
    bookmarkReading.current = read;
    const current = () => mounted.current && bookmarkReading.current === read && workspace === mini.context?.workspace;
    // Only a trustworthy list can resolve an uncertain write in the same workspace.
    const previous = bookmarkReadNow.current;
    const unconfirmed = previous.workspace === workspace && previous.kind !== "ready" && previous.unconfirmed;
    setBookmarkRead({ kind: "loading", workspace, unconfirmed });
    try {
      const result = await api.bookmarks();
      if (!current()) return;
      if (!readableBookmarks(result?.bookmarks)) { setBookmarkRead({ kind: "error", workspace, unconfirmed }); return; }
      setBookmarks(result.bookmarks);
      setBookmarkRead({ kind: "ready", workspace });
    } catch {
      if (current()) setBookmarkRead({ kind: "error", workspace, unconfirmed });
    } finally { if (bookmarkReading.current === read) bookmarkReading.current = undefined; }
  };
  useEffect(() => () => { mounted.current = false; }, []);
  // A folder event during an edit is deferred, not lost. The refresh waits for a clean draft and never supersedes navigation.
  const deferredFolderRefresh = useRef<{ path: string; workspace?: string }>();
  useEffect(() => {
    if (noFolder || folderGone) return; // a folder taken back on the map is not watched any more (accessTaken.ts)
    const stop = followFolder(path, {
      watch: (hostPath, onChange) => mini.fs.watch(hostPath, onChange),
      missed: (cb) => mini.onResync?.(cb),
      refresh: () => {
        if (!mounted.current) return;
        if (dirtyRef.current) deferredFolderRefresh.current = { path, workspace: mini.context?.workspace };
        else void loadFolder(path, true, true);
      },
      listing: () => !!folderListing.current,
    });
    return () => { stop(); deferredFolderRefresh.current = undefined; };
  }, [path, noFolder, folderGone, loadFolder]);
  useEffect(() => {
    const pending = deferredFolderRefresh.current;
    if (dirty || !pending) return;
    deferredFolderRefresh.current = undefined;
    if (mounted.current && pending.path === path && pending.workspace === mini.context?.workspace && !folderListing.current) {
      void loadFolder(path, true, true);
    }
  }, [dirty, path, loadFolder]);
  useEffect(() => {
    if (!showingNoFolder || folderGone) return;
    let flight = false, live = true;
    const retry = () => {
      if (flight || !live || dirtyRef.current) return;
      flight = true;
      // A success clears the state, which ends this effect; the tree's first file still opens unless Files went away.
      void loadFolder("", true).then((items) => {
        if (!mounted.current || noFolderRef.current) return;
        openFirstFile(items);
        try { mini.ui.toast("Files is showing this workspace's folder"); } catch { /* not hosted */ }
      }).finally(() => { flight = false; });
    };
    const offActive = mini.activeInterval?.(retry, NO_FOLDER_RETRY_MS, { resume: "always" });
    window.addEventListener("focus", retry);
    return () => { live = false; offActive?.(); window.removeEventListener("focus", retry); };
  }, [showingNoFolder, folderGone, loadFolder, openFirstFile]);
  // The person took Files' folder or storage back on Mini's map, or put it back (the shell says so only with What it can
  // touch on). Files follows: it stops watching and showing the folder, and reads it again once it is put back. It never asks
  // for the access itself. A word for another workspace does not carry over: on a switch Files starts from what it hears.
  const pathRef = useRef(path);
  pathRef.current = path;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  useEffect(() => {
    let workspace = mini.context?.workspace;
    const follow = (c: AccessWord) => {
      const prev = takenRef.current;
      setTaken(nextTaken(prev, c));
      if (!folderCameBack(prev, c)) return;
      void loadFolder(pathRef.current, true);
      // The file on screen is read again too, so nothing shown was read before the revoke. Unsaved changes stay as they are.
      const file = selectionRef.current;
      if (file && !dirtyRef.current && !fileTextComposing()) void openFile(file, true);
    };
    const offAccess = mini.on("access", follow);
    // The host says it too: an access that ended by itself, or was taken back or allowed on the app's page.
    const offHost = mini.on("app.event", (e) => { const c = accessHeard(e); if (c) follow(c); });
    const offContext = mini.on("context", () => {
      if (workspace === mini.context?.workspace) return;
      workspace = mini.context?.workspace;
      workspaceVisit.current++;
      setTaken([]);
    });
    return () => { offAccess(); offHost(); offContext(); };
  }, [loadFolder, openFile, setTaken, fileTextComposing]);
  const loadCheckpointList = useCallback(async (filePath?: string, relevant: () => boolean = () => true) => {
    const request = ++checkpointListRequest.current;
    const workspace = mini.context?.workspace, preview = previewRequest.current;
    const scope = { workspace, preview: filePath ? preview : undefined, list: request };
    checkpointScope.current = scope;
    const current = () => mounted.current && currentCheckpointScope(scope) && relevant();
    setCheckpointList("loading");
    diffRequest.current++;
    setComparisonPending(undefined);
    restoreComparison.current = null;
    setCheckpointRows([]);
    setCheckpointComparison(undefined);
    setComparisonError("");
    setInspectId(CURRENT_ID);
    try {
      const result = await api.checkpoints(filePath);
      if (!current()) return;
      const rows = result?.checkpoints;
      if (!Array.isArray(rows) || !rows.every(readableCheckpoint)) {
        throw new Error("Saved checkpoints could not be read.");
      }
      setCheckpointRows(rows);
      setCheckpointList("ready");
    } catch (e) {
      if (current()) setCheckpointList({ error: explain(e), file: filePath, workspace, request, preview });
    }
  }, []);
  const closeCheckpoints = () => {
    checkpointListRequest.current++;
    diffRequest.current++;
    setComparisonPending(undefined);
    restoreComparison.current = null;
    setRestoreTarget(null);
    setCheckpointComparison(undefined);
    setComparisonError("");
    setInspectId(CURRENT_ID);
    setCheckpointOpen(false);
  };

  useEffect(() => {
    let initialFile = "", initialFolder = "";
    try {
      if (typeof initial?.path === "string") initialFile = normalizePath(initial.path);
      else if (typeof initial?.folder === "string") initialFolder = normalizePath(initial.folder);
    } catch (e) { setError(explain(e)); }
    if (tidyFirst) {
      if ("problem" in tidyFirst) void loadFolder("").then(() => { if (mounted.current) setError(tidyFirst.problem); });
      else void loadFolder(tidyFirst.folder).then(() => openTidyOn(tidyFirst.folder));
    } else if (initialFile) { void loadFolder(parent(initialFile)); void openFile(initialFile); }
    else if (initialFolder) void loadFolder(initialFolder);
    // Opened to show a file (show.file below): the folder waits for it, without a first file nobody chose.
    else if (isShowFile(initial) || isHandleAsked(initial)) void loadFolder("");
    else start.first(() => void loadFolder("").then(openFirstFile), (folder, file) => { void loadFolder(folder); if (file) void openFile(file); });
    if (initial?.checkpoints) void loadCheckpointList(initialFile || undefined);
    void loadRecent();
    void loadSort();
    let bookmarkWorkspace = mini.context?.workspace;
    void loadBookmarks();
    const offBookmarkContext = mini.on("context", () => {
      if (bookmarkWorkspace === mini.context?.workspace) return;
      bookmarkWorkspace = mini.context?.workspace;
      const opening = unconfirmedPreview.current;
      // Retire just the pending or failed preview; an editor with loaded bytes keeps its draft.
      if (opening && opening.request === previewRequest.current && opening.workspace !== bookmarkWorkspace) {
        unconfirmedPreview.current = undefined;
        previewRequest.current++;
        setSelection(null);
        setPreviewError(undefined);
        setShowPreview(false);
      }
      folderRequest.current++;
      settledListing.current = undefined;
      // Don't carry a checkpoint list, loading state, or reviewed restore into a different workspace.
      closeCheckpoints();
      checkpointScope.current = undefined;
      setCheckpointRows([]);
      setCheckpointList("loading");
      noFolderLookup.current++;
      folderSeen.current = false;
      folderListing.current = false;
      setEntries([]);
      setPath("");
      setNoFolder(null);
      setBusy(false);
      if (currentPendingNav.current) setPendingNav(null);
      // Trash and a half-chosen destination belong to the workspace that opened them.
      setTrashOpen(false);
      setPicker(null);
      void loadSort();
      setBookmarks([]);
      setRecent([]);
      void loadBookmarks();
      void loadRecent();
      void loadFolder("", true);
    });
    const ro = new ResizeObserver(([entry]) => {
      const next = (entry?.contentRect.width ?? 1000) < 620;
      setIsNarrowWidth((prev) => (prev === next ? prev : next));
    });
    if (rootRef.current) ro.observe(rootRef.current);
    const offNewCheckpoint = mini.handle("files.checkpoint.create.open.v1", async () => { if (setUpFolder()) return { started: false }; await checkpointAction.current(); return { started: true }; });
    const offNewFile = mini.handle("files.create.open.v1", async () => { if (setUpFolder()) return { started: false }; return { started: startFile.current() }; });
    const goTo = (next: { path?: unknown; folder?: unknown; checkpoints?: boolean; show?: boolean } | undefined) => {
      if (next?.path !== undefined || next?.folder !== undefined) startNow.current.leave();
      const tidying = tidyAsked(next);
      if (tidying) {
        if ("problem" in tidying) { setError(tidying.problem); return; }
        const { folder } = tidying;
        guard(() => {
          placesNow.current.keep({ kind: "folder", path: folder }); closeCheckpoints(); setPreviewError(undefined); setShowPreview(false);
          void enterFolder(folder).then(() => openTidyOn(folder));
        });
        return;
      }
      const checkpoints = next?.checkpoints;
      const target = typeof next?.path === "string" ? next.path : next?.folder;
      if (typeof target === "string") {
        // Another plain link must not replace the destination already awaiting this workspace's discard decision.
        const pending = currentPendingNav.current;
        if (!checkpoints && pending && pending.workspace === mini.context?.workspace) return;
        if (fileTextComposing()) {
          mini.ui.toast(`Finish composing your text, then open the ${target === next?.path ? "file" : "folder"} again.`);
          return;
        }
        try {
          const file = normalizePath(target);
          if (target !== next?.path) {
            guard(() => { placesNow.current.keep({ kind: "folder", path: file }); closeCheckpoints(); setPreviewError(undefined); setShowPreview(false); enterFolder(file); });
            return;
          }
          if (!checkpoints && resumeLinkedDraft.current(file)) return;
          guard(() => {
            placesNow.current.keep({ kind: "file", path: file });
            // Retire the previous file's history only after this navigation is accepted.
            closeCheckpoints();
            setAutoFile(null);
            if (next?.show) { rowInSight(file); setQuery(""); setSearchResult(undefined); setFilter("all"); }
            void loadFolder(parent(file), true);
            void openFile(file, true);
            if (checkpoints) { setCheckpointOpen(true); void loadCheckpointList(file); }
          });
        } catch (e) { setError(explain(e)); }
      } else if (checkpoints) { setCheckpointOpen(true); void loadCheckpointList(); }
    };
    const showTarget = (target: ShowTarget) => { leaveTwo.current(); if ("problem" in target) setError(target.problem); else goTo(target); };
    const byHandle = handleOpener((ref) => api.fileOfHandle(ref), showTarget, () => !mounted.current); // the way back of what was made from a file
    const offParams = mini.on("command", ({ name, args }) => {
      if (name === "toast.action" && (args as { action?: unknown } | undefined)?.action === UNDO) undoPressed.current();
      else if (name === "view.params") { leaveTwo.current(); if (!byHandle(args) && !shelfAsked.current(args)) goTo(args as Parameters<typeof goTo>[0]); }
    });
    const offShow = onShowFile(showTarget, (intent) => shelfHears.current(intent));
    byHandle(initial);
    return () => { folderRequest.current++; ro.disconnect(); offBookmarkContext(); offNewCheckpoint(); offNewFile(); offParams(); offShow(); };
  }, []);

  // A content search reads up to 2000 files in the worker and cannot be stopped once it started, so one runs at a time:
  // a query that settles while a scan runs waits, only the latest waiting one runs next, and a superseded scan's
  // results or error are dropped.
  const searching = !!query.trim();
  const unreadableFolder = folderFailure?.workspace === mini.context?.workspace ? folderFailure : undefined;
  const showingRecent = !searching && filter === "recent";
  const recentUnavailable = recentRead.kind === "error" && recentRead.workspace === mini.context?.workspace;
  const recentReady = recentRead.kind === "ready" && recentRead.workspace === mini.context?.workspace;
  const searchWorkspace = mini.context?.workspace;
  const searchKey = JSON.stringify([searchWorkspace, query, path]);
  const [searchAttempt, setSearchAttempt] = useState(0);
  const result = !busy && !searchComposing && searchResult?.key === searchKey ? searchResult : undefined;
  const searchFlight = useRef<{ running: boolean; next: (() => void) | null }>({ running: false, next: null });
  useEffect(() => {
    if (!searching || searchComposing || busy) { setSearchResult(undefined); searchFlight.current.next = null; return; }
    let live = true;
    const flight = searchFlight.current;
    // A quiet refresh re-reads the same folder. It neither replaces this query nor reschedules its debounce.
    const wanted = () => live && searchWorkspace === mini.context?.workspace && folderListing.current !== "foreground" &&
      !composingSearch.current && currentQuery.current === queryState;
    const run = () => {
      if (!wanted()) return;
      flight.running = true;
      api.search(query, path).then((r) => {
        if (!wanted()) return;
        if (!Array.isArray(r?.results) || !r.results.every(row => typeof row?.path === "string" && !!row.path
            && typeof row.kind === "string" && Number.isSafeInteger(row.size) && row.size >= 0)
            || (r.truncated !== undefined && typeof r.truncated !== "boolean")) {
          setSearchResult({ key: searchKey, error: "Files could not read these search results." });
          return;
        }
        setSearchResult({ key: searchKey, rows: r.results, truncated: r.stopped ?? r.truncated, nameOnly: r.nameOnly });
      })
        .catch((e) => wanted() && setSearchResult({ key: searchKey, error: explain(e) })).finally(() => {
        flight.running = false;
        const next = flight.next;
        flight.next = null;
        next?.();
      });
    };
    const timer = window.setTimeout(() => { if (flight.running) flight.next = run; else run(); }, 300);
    return () => { live = false; window.clearTimeout(timer); if (flight.next === run) flight.next = null; };
  }, [queryState, path, searchWorkspace, searchAttempt, searchComposing, busy]);

  const recentSet = useMemo(() => new Set(recent), [recent]);
  // A listing longer than its box fades the row cut at an edge (.mini-scroll-fade); the key re-attaches when the list replaces the loading state.
  const listRef = useRef<HTMLDivElement>(null);
  const rowInSight = useRowInSight(listRef);
  const git = useFilesGit({ workspace: mini.context?.workspace, folder: path, entries, can: !noFolder && !folderGone && !!settledListing.current, viewing: !searching && filter === "changed", open: selection, revision: openedRevision });
  const ask = useAsk({ // Ask this folder (Labs: askfolder/)
    folder: path, workspace: mini.context?.workspace, selection, preview, body: previewBody, covered: narrow && showPreview, uncover: () => setShowPreview(false), copy: (text) => copyText(text),
    open: (file) => { setAutoFile(null); changed.file(file); if (file !== selectionRef.current || !preview) void openFile(file, false, narrow ? "preview" : undefined); else showFilePreview(narrow); },
  });
  const finder = useFinder({ // Find a file you half remember (Labs: finder/)
    folder: path, workspace: mini.context?.workspace, narrow, covered: narrow && showPreview, selection, taken: !!ask.panel, listed: entries, makeRoom: () => { ask.leave(); flags.leave(); collections.leave(); fresh.leave(); done.leave(); setShowPreview(false); }, unsaved: () => dirtyRef.current || fileTextComposing(),
    open: (file, words) => { if (resumeOpenDraft(file, true)) return; setAutoFile(null); if (file !== selectionRef.current || !preview) void openFile(file, false, narrow ? "preview" : undefined); else showFilePreview(narrow); if (words) find.at(file, words); },
    show: (file) => guard(() => {
      rowInSight(file); setQuery(""); setFilter("all"); setAutoFile(null); setShowPreview(false);
      void loadFolder(parent(file), true).then(() => listRef.current?.focus({ preventScroll: true }));
      if (file !== selectionRef.current || dirtyRef.current) void openFile(file, true);
    }),
  });
  const flags = useFlags({ // Files to come back to (Labs: flags/)
    folder: path, workspace: mini.context?.workspace, narrow, covered: narrow && showPreview, selection, entries, taken: !!(ask.panel || finder.panel), makeRoom: () => { ask.leave(); finder.leave(); collections.leave(); fresh.leave(); done.leave(); setShowPreview(false); }, openTrash: () => openTrash(),
    open: (at, kind) => { if (kind === "dir") { guard(() => void enterFolder(at)); return; } if (resumeOpenDraft(at, true)) return; setAutoFile(null); if (at !== selectionRef.current || !preview) void openFile(at, false, narrow ? "preview" : undefined); else showFilePreview(narrow); },
    show: (at) => guard(() => { rowInSight(at); setQuery(""); setFilter("all"); setAutoFile(null); setShowPreview(false); void loadFolder(parent(at), true).then(() => listRef.current?.focus({ preventScroll: true })); }),
  });
  const collections = useCollections({ // Collections of files from anywhere (Labs: collections/)
    folder: path, workspace: mini.context?.workspace, narrow, covered: narrow && showPreview, selection, entries, taken: !!(ask.panel || finder.panel || flags.panel), makeRoom: () => { startNow.current.leave(); ask.leave(); finder.leave(); flags.leave(); fresh.leave(); done.leave(); setShowPreview(false); }, openTrash: () => openTrash(),
    open: (at, kind) => { if (kind === "dir") { guard(() => void enterFolder(at)); return; } if (resumeOpenDraft(at, true)) return; setAutoFile(null); if (at !== selectionRef.current || !preview) void openFile(at, false, narrow ? "preview" : undefined); else showFilePreview(narrow); },
    show: (at) => guard(() => { rowInSight(at); setQuery(""); setFilter("all"); setAutoFile(null); setShowPreview(false); void loadFolder(parent(at), true).then(() => listRef.current?.focus({ preventScroll: true })); }),
  });
  const done = useHistory({ // What was done in Files (Labs: history/)
    folder: path, workspace: mini.context?.workspace, narrow, covered: narrow && showPreview, selection, taken: !!(ask.panel || finder.panel || flags.panel || collections.panel), makeRoom: () => { startNow.current.leave(); ask.leave(); finder.leave(); flags.leave(); collections.leave(); fresh.leave(); setShowPreview(false); }, openTrash: () => openTrash(),
    holdsDraft: (at) => holdsDraft(at), available: () => itemsAvailable(), run: (work) => runItem(work), changed: (back, gone) => { diskChanged(back, gone); void loadBookmarks(true); },
    open: (at, kind) => { if (kind === "dir") { guard(() => void enterFolder(at)); return; } if (resumeOpenDraft(at, true)) return; setAutoFile(null); if (at !== selectionRef.current || !preview) void openFile(at, false, narrow ? "preview" : undefined); else showFilePreview(narrow); },
    show: (at) => guard(() => { rowInSight(at); setQuery(""); setFilter("all"); setAutoFile(null); setShowPreview(false); void loadFolder(parent(at), true).then(() => listRef.current?.focus({ preventScroll: true })); }),
  });
  const listing = settledListing.current; // What is new here (Labs: newhere/)
  const fresh = useNewHere({
    folder: path, workspace: mini.context?.workspace, listed: listing?.entries === entries && !listing.partial && listing.workspace === mini.context?.workspace && listing.folder === path ? entries : undefined,
    watched: !startNow.current.open && !ask.panel && !finder.panel && !flags.panel && !collections.panel && !done.panel && !(narrow && showPreview), narrow, covered: narrow && showPreview, selection, opened: preview && selection !== autoFile ? selection : null, taken: !!(ask.panel || finder.panel || flags.panel || collections.panel || done.panel),
    makeRoom: () => { ask.leave(); finder.leave(); flags.leave(); collections.leave(); done.leave(); setShowPreview(false); }, unsaved: () => dirtyRef.current || fileTextComposing(), trash: () => setTrashOpen(true),
    open: (file) => { if (resumeOpenDraft(file, true)) return; setAutoFile(null); if (file !== selectionRef.current || !preview) void openFile(file, false, narrow ? "preview" : undefined); else showFilePreview(narrow); },
    show: (target, kind) => guard(() => {
      if (kind === "dir") { void enterFolder(target).then(() => listRef.current?.focus({ preventScroll: true })); return; }
      rowInSight(target); setQuery(""); setFilter("all"); setAutoFile(null); setShowPreview(false);
      void loadFolder(parent(target), true).then(() => listRef.current?.focus({ preventScroll: true }));
      if (target !== selectionRef.current || dirtyRef.current) void openFile(target, true);
    }),
  });
  const start = useStart({ // The start page, back and forward, Go to folder (Labs: start/)
    workspace: mini.context?.workspace, folder: path, listed: listing?.entries === entries && !listing.partial && listing.workspace === mini.context?.workspace && listing.folder === path ? entries : undefined,
    selection: selection === autoFile ? null : selection, narrow, bookmarks, bookmarksRead: bookmarkRead.kind === "ready" && bookmarkRead.workspace === mini.context?.workspace, shut: !!noFolder || folderGone, guard,
    enter: (folder) => { setAutoFile(null); setPreviewError(undefined); setShowPreview(false); return enterFolder(folder); }, out: (folder) => goOut(folder),
    file: (file) => { rowInSight(file); setQuery(""); setFilter("all"); setAutoFile(null); if (parent(file) !== pathRef.current) void loadFolder(parent(file), true); void openFile(file, true, narrow ? "preview" : undefined); },
    makeRoom: () => { ask.leave(); finder.leave(); flags.leave(); fresh.leave(); closeCheckpoints(); },
  });
  startNow.current = start;
  useEffect(() => { try { mini.ui?.setTitle?.(...(start.title ? [start.title, APP_NAME] : filesTitle(path, selection)) as [string, string]); } catch { /* not hosted */ } }, [path, selection, start.title]);
  const tree = useTree({ workspace: mini.context?.workspace, folder: path, entries, whole: !searching && filter === "all" && views.look === "list" && !views.grouped, selection, sort: (rows) => sortListing(rows, order.by, order.back), list: listRef });
  // Opening a file adds it to Recent: only that filter's list is made again for it, or each arrow key sorted a long folder anew.
  const recentShown = filter === "recent" ? recentSet : null;
  const listed = useMemo(() => {
    if (searching) return sortFound((result?.rows ?? []).filter((row) => filter === "files" ? row.kind !== "dir" : filter === "folders" ? row.kind === "dir" : true), order.by, order.back, query);
    const source = entries.filter((e) => !e.hidden || e.blocked);
    const sorted = (rows: FileEntry[]) => sortListing(rows, order.by, order.back);
    switch (filter) {
      case "files": return sorted(entries.filter((e) => e.kind === "file" && (!e.hidden || e.blocked)));
      case "folders": return sorted(entries.filter((e) => e.kind === "dir" && (!e.hidden || e.blocked)));
      case "pictures": return sorted(entries.filter((e) => e.kind === "file" && !e.hidden && !e.blocked && isImage(e.path)));
      case "changed": return git.rows ?? [];
      case "blocked": return sorted(entries.filter((e) => e.blocked));
      case "recent": return sorted(entries.filter((e) => recentSet.has(e.path)));
      default: return tree.on ? tree.rows(sorted(source)) : sorted(source);
    }
  }, [entries, filter, recentShown, searching, result, order, tree.on, tree.state, git.rows]);
  const shown = useMemo(() => views.arrange(listed as FileEntry[]) as typeof listed, [listed, views.state]);
  // Recent and Blocked only show up when there is something to show (or when they are the filter in use).
  const recentCount = useMemo(() => entries.filter((e) => recentSet.has(e.path)).length, [entries, recentSet]);
  const hasPictures = useMemo(() => labGrid && entries.some((e) => e.kind === "file" && !e.hidden && !e.blocked && isImage(e.path)), [entries, labGrid]);
  const blockedCount = useMemo(() => entries.filter((e) => e.blocked).length, [entries]);
  const emptyKindInNonemptyFolder = !searching && !shown.length && (filter === "files" || filter === "folders") &&
    entries.some(e => !e.hidden || e.blocked);
  // A file made, renamed, moved or trashed here arrives, leaves or slides to its new place; another folder or filter is another list.
  const shownPaths = useMemo(() => shown.map((e) => e.path), [shown]);
  useListMotion(listRef, shownPaths, { view: [mini.context?.workspace, path, filter, query, views.way].join("\u0003") });
  const keepPlace = useKeepPlace(listRef, [mini.context?.workspace, path, filter, query, keptOrder(order), views.look, views.chosen.group].join("\u0003"), !narrow || !showPreview, selection);
  type ReturnFocus = { target: "list" | "filter"; workspace?: string; finish?: (focused: boolean) => void };
  const focusFilesOnReturn = useRef<ReturnFocus>();
  const canFind = useCallback(() => !!filterRef.current && !composingSearch.current && !fileTextComposing() &&
    !rootRef.current?.querySelector('[aria-modal="true"]'), [fileTextComposing]);
  const focusFilter = useCallback(() => {
    const field = filterRef.current;
    if (!field || !canFind()) return false;
    field.focus();
    if (field.ownerDocument.activeElement !== field) return false;
    field.select();
    return field.ownerDocument.activeElement === field;
  }, [canFind]);
  const backToFiles = useCallback((target: ReturnFocus["target"], finish?: ReturnFocus["finish"]) => {
    if (!showPreview) { finish?.(false); return; }
    focusFilesOnReturn.current?.finish?.(false);
    focusFilesOnReturn.current = { target, workspace: mini.context?.workspace, finish };
    setShowPreview(false);
  }, [showPreview]);
  const findFile = useCallback(async () => {
    if (setUpFolder() || !canFind()) return { focused: false };
    if ([ask.leave(), finder.leave(), flags.leave(), collections.leave(), fresh.leave(), done.leave(), startNow.current.leave()].includes(true)) await new Promise((done) => setTimeout(done, 0));
    const focused = narrow && showPreview
      ? await new Promise<boolean>(resolve => backToFiles("filter", resolve))
      : focusFilter();
    return { focused };
  }, [canFind, narrow, showPreview, backToFiles, focusFilter]);
  useLayoutEffect(() => mini.handle("files.find.open.v1", findFile), [findFile]);
  useLayoutEffect(() => () => {
    const pending = focusFilesOnReturn.current;
    focusFilesOnReturn.current = undefined;
    pending?.finish?.(false);
  }, []);
  useLayoutEffect(() => {
    const focus = focusFilesOnReturn.current;
    if (showPreview || !focus) return;
    focusFilesOnReturn.current = undefined;
    if (focus.workspace !== mini.context?.workspace) { focus.finish?.(false); return; }
    if (focus.target === "filter") focus.finish?.(focusFilter());
    else (listRef.current ?? filterRef.current)?.focus({ preventScroll: true });
  }, [showPreview, focusFilter]);
  useLayoutEffect(() => {
    if (!showPreview || !focusPreviewOnReveal.current) return;
    focusPreviewOnReveal.current = false;
    if (narrow) previewPane.current?.focus({ preventScroll: true });
  }, [showPreview, narrow]);
  // Edit starts in the text (edits that come back by themselves take no focus from the list), and Save or Cancel, gone with the editor, hands focus back to Edit.
  const editPressed = useRef(false);
  const wasEditing = useRef(edit);
  useLayoutEffect(() => {
    if (wasEditing.current === edit) return;
    wasEditing.current = edit;
    const pressed = editPressed.current;
    editPressed.current = false;
    const from = readAt.current, to = wroteAt.current;
    readAt.current = undefined; wroteAt.current = undefined;
    if (edit) {
      if (!pressed || !editText.current) return;
      editText.current.focus({ preventScroll: true });
      if (from !== undefined) writeAtLine(editText.current, from);
      return;
    }
    if (to && to.file === selection) showReadingLine(previewBody.current, to.line);
    if (focusFell()) previewPane.current?.querySelector<HTMLElement>(".preview-head > .btn")?.focus({ preventScroll: true });
  }, [edit]);
  // The open file went away (Trash), and its actions with it: back to the list, unless a sheet that keeps focus itself is over it.
  const hadSelection = useRef(selection);
  useLayoutEffect(() => {
    const had = hadSelection.current;
    hadSelection.current = selection;
    if (had && !selection && focusFell() && !document.querySelector('[aria-modal="true"]')) (listRef.current ?? filterRef.current)?.focus({ preventScroll: true });
  }, [selection]);
  const listLoading = busy && (searching || !entries.length);
  // A folder of thousands draws the rows near what is in sight; every row is 32px and a 1px margin until it is measured.
  const inSight = useRowWindow(listRef, { count: listLoading || views.look === "icons" || views.grouped || (filter === "pictures" && !searching) ? 0 : shown.length, guess: ROW_SIZE, measure: measureFileRows, onLeave: (from, to) => {
    // A pressed row has the keyboard itself. Out of sight, the list takes it, with the row still its place.
    const list = listRef.current, row = document.activeElement;
    if (!list || !(row instanceof HTMLElement) || row === list || !list.contains(row)) return;
    const index = shownPaths.indexOf(row.dataset.flipKey ?? "");
    if (index < from || index >= to) list.focus({ preventScroll: true });
  } });
  useScrollEdges(listRef, `${listLoading}:${shown.length}${filter === "pictures" ? ":pictures" : ""}`);
  const renderedListing = settledListing.current;
  const renderedPreview = previewRequest.current;
  // Activating the exact loaded draft is not navigation. Reveal it only if Back to files hid it.
  const resumeOpenDraft = (file: string, focusPreview = false) => {
    if (!edit || !preview || !dirtyRef.current || file !== selection || !mounted.current ||
        renderedPreview !== previewRequest.current || renderedEditEpoch !== editActionEpoch.current ||
        openedWorkspace.current === undefined || openedWorkspace.current !== mini.context?.workspace || currentPendingNav.current) return false;
    if (narrow && !showPreview) showFilePreview(focusPreview);
    return true;
  };
  resumeLinkedDraft.current = resumeOpenDraft;
  const changed = useChanged({
    git, workspace: mini.context?.workspace, folder: path, viewing: !searching && filter === "changed", selection, preview, copy: copyText,
    view: () => { setQuery(""); setFilter("changed"); setShowPreview(false); git.refresh(); },
    draft: () => edit && dirtyRef.current ? currentDraft.current : undefined, facts: preview ? previewFacts(preview) : undefined,
    library: () => mini.ui.openView(libraryTarget()),
  });
  const asTable = tablesLab && !!selection && !!preview && isTableFile(selection, preview);
  const find = useFindInFile({
    file: selection, readable: !!preview && !edit && (kinds.words || asTable || ["text", "markdown", "code", "json", "csv", "html"].includes(preview.kind)) && !changed.covers, shown: !narrow || showPreview, text: preview, body: previewBody, parts: kinds.parts, cut: preview?.kind === "csv" && !!preview.summary, own: asTable ? ".tv-find input" : undefined,
    back: () => (previewBody.current?.querySelector<HTMLElement>('[tabindex="0"]') ?? previewPane.current)?.focus({ preventScroll: true }),
  });
  const selectEntry = (entry: FileEntry | { path: string; kind: string; size: number; snippet?: string }, focusPreview = false) => {
    if (!searching && (!renderedListing || renderedListing !== settledListing.current || renderedListing.entries !== entries ||
        renderedListing.workspace !== mini.context?.workspace)) return;
    if ((searching && (folderListing.current === "foreground" || searchWorkspace !== mini.context?.workspace)) || composingSearch.current || currentQuery.current !== queryState) return;
    if ((entry as FileEntry).blocked) { setError((entry as FileEntry).blockReason ?? "This credential path is blocked."); return; }
    if (entry.kind === "dir") {
      guard(() => enterFolder(entry.path));
      return;
    }
    if (resumeOpenDraft(entry.path, focusPreview)) return;
    setAutoFile(null);
    void openFile(entry.path, false, focusPreview ? "preview" : undefined);
    // Found by the words in it: the file opens at them.
    if (searching && "snippet" in entry && entry.snippet) find.at(entry.path, query);
  };
  /** A paper of the project's tray (project/): a folder is gone into, and a file opens as a found one does, with the list left where it is. */
  const openPaper = (target: string, kind: "file" | "folder") => {
    if (kind === "folder") { guard(() => enterFolder(target)); return; }
    if (resumeOpenDraft(target, narrow)) return;
    setAutoFile(null);
    void openFile(target, false, narrow ? "preview" : undefined);
  };
  /** Out of this folder to `to`, one that it is in: its own row is marked there, so the person sees where they came from. `keys`: the list has the keyboard, and keeps it. */
  const goOut = (to: string, keys = false) => {
    const inner = path.slice(to ? to.length + 1 : 0).split("/")[0] ?? "", from = joinPath(to, inner);
    guard(() => {
      cameFrom.current = { path: from, keys };
      void loadFolder(to, true).then((listed) => { if (cameFrom.current?.path === from && !listed.some((row) => row.path === from && !row.hidden)) cameFrom.current = undefined; });
    });
  };
  const goBack = () => goOut(parent(path));
  const checkpointView = previewRequest.current;
  const reviewedCheckpointList = checkpointListRequest.current;
  const createCheckpoint = async () => {
    if (creatingCheckpoint.current || checkpointView !== previewRequest.current) return;
    if (!selection) { setError("Select a file before creating a checkpoint."); return; }
    const file = selection, workspace = mini.context?.workspace, view = checkpointView;
    if (!preview || openedWorkspace.current !== workspace) {
      setError("Open the file in this workspace before creating a checkpoint.");
      return;
    }
    const current = () => mounted.current && view === previewRequest.current && workspace === mini.context?.workspace;
    const beforeList = checkpointListRequest.current;
    const hadDraft = dirtyRef.current || fileTextComposing();
    creatingCheckpoint.current = true;
    setCheckpointCreating(true);
    try {
      const result = await api.createCheckpoint(file, "Manual checkpoint");
      if (!current() || beforeList !== checkpointListRequest.current) return;
      if (result?.checkpoint?.path !== file || typeof result.checkpoint.id !== "string" || !result.checkpoint.id.trim()) {
        setError("Files could not confirm this checkpoint. Open checkpoints to check whether it was saved.");
        return;
      }
      setCheckpointOpen(true);
      void loadCheckpointList(file, current);
      mini.ui.toast(hadDraft || dirtyRef.current || fileTextComposing()
        ? "Checkpoint created from disk, not from the editor draft."
        : "Checkpoint created");
    } catch (e) { if (current() && beforeList === checkpointListRequest.current) setError(explain(e)); }
    finally { creatingCheckpoint.current = false; setCheckpointCreating(false); }
  };
  checkpointAction.current = createCheckpoint;
  const discardEditor = () => {
    setEdit(false);
    setDraft(rawText(preview) ?? "");
    setSaveError("");
    setSaveFail(null);
    dirtyRef.current = false;
  };
  const startEdit = () => { readAt.current = readingLine(previewBody.current); setAutoFile(null); changed.file(); editPressed.current = true; setEdit(true); };
  /** A file just made is there to be written in: it opens with the keyboard in its text. */
  const writeIn = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!preview || !writeIn.current) return;
    const mine = writeIn.current === selection && !preview.size && rawText(preview) !== undefined;
    writeIn.current = null;
    if (mine) startEdit();
  }, [preview]);
  /** The same words again, now under the workspace folder instead of the one that is open. */
  const searchEverywhere = () => guard(() => {
    const words = query;
    void enterFolder("");
    setQuery(words);
    filterRef.current?.focus({ preventScroll: true });
  });
  const cancelEdit = () => {
    if (deferWhileComposing()) return;
    if (dirtyRef.current) setPendingNav(() => {});
    else { editActionEpoch.current++; discardEditor(); }
  };
  /** What the person was about to do, once the edits are on disk. A save that did not work leaves them where they were, with what went wrong. */
  const saveAndGo = async () => {
    const nav = pendingNav;
    if (!nav || currentPendingNav.current !== nav) return;
    setPendingNav(null);
    if (nav.workspace !== mini.context?.workspace || deferWhileComposing() || !await saveEdit(editActionEpoch.current)) return;
    if (!mounted.current || nav.workspace !== mini.context?.workspace || nav.preview !== previewRequest.current || nav.file !== selectionRef.current || editOpening.current) return;
    dirtyRef.current = false;
    nav.run();
  };
  const discardAndGo = () => {
    if (!pendingNav || currentPendingNav.current !== pendingNav) return;
    setPendingNav(null);
    if (pendingNav.workspace !== mini.context?.workspace || deferWhileComposing()) return;
    if (pendingNav.opening !== editOpening.current || pendingNav.revision !== draftRevision.current ||
        pendingNav.preview !== previewRequest.current || pendingNav.file !== selectionRef.current) {
      mini.ui.toast("The edit changed. Review it again before discarding.");
      return;
    }
    discardEditor();
    pendingNav.run();
  };
  const openNameDialog = (mode: NameMode, target: string) => {
    if (mode === "rename" && (writingFile.current || renamingFile.current)) return;
    const workspace = mini.context?.workspace;
    if (mode === "copy") {
      if (!mounted.current || !edit || selection !== target || renderedEditEpoch !== editActionEpoch.current) return;
      if (openedWorkspace.current !== workspace) {
        setSaveFail(null);
        setSaveError("The workspace changed. Return to the original workspace to save a copy of this draft.");
        return;
      }
    }
    const file = mode === "rename" && (target === selectionRef.current || shown.some((row) => row.path === target && row.kind !== "dir"));
    setNameDialog({ mode, target, workspace, ...(file ? { file } : {}), ...(mode === "copy" ? { sourcePreview: previewRequest.current } : {}) });
    renamedFromList.current = undefined;
    // A file that is gone left its name free, so the edits can go back under it.
    setNameValue(mode === "rename" || (mode === "copy" && editsLeft) ? target.split("/").at(-1) ?? "" : "");
    setNameError("");
  };
  // A painted toolbar names a folder in the workspace that rendered it, not whatever workspace a delayed click reaches.
  const folderActionWorkspace = mini.context?.workspace;
  const openFolderName = (mode: "create" | "folder" | "rename") => {
    const current = () => mounted.current && folderActionWorkspace === mini.context?.workspace && pathRef.current === path;
    if (!current()) return;
    const open = () => { if (current()) openNameDialog(mode, path); };
    if (mode === "create") guard(open); else open();
  };
  // "+" in Mini's bar and Mod+N, wherever the keyboard is.
  startFile.current = () => { if (noFolderRef.current) return false; openFolderName("create"); return true; };
  const renameView = previewRequest.current;
  const renameFile = () => {
    if (!selection || !mounted.current || renameView !== previewRequest.current) return;
    if (!preview || openedWorkspace.current !== mini.context?.workspace) {
      setError("Open the file in this workspace before renaming it.");
      return;
    }
    openNameDialog("rename", selection);
  };
  // Copy, move, duplicate and Trash act on the open file (the preview's More) or the open folder (the bar's More). One runs
  // at a time; each waits for Files' receipt and names the exact result, because a taken name gets a number.
  const itemWorkspace = mini.context?.workspace, itemView = previewRequest.current;
  const itemsAvailable = () => mounted.current && !itemFlight.current && itemWorkspace === mini.context?.workspace &&
    itemView === previewRequest.current && !writingFile.current && !renamingFile.current;
  const holdsDraft = (target: string) => {
    const file = selectionRef.current;
    return !!file && (file === target || file.startsWith(`${target}/`)) && (dirtyRef.current || fileTextComposing());
  };
  const runItem = async (work: (current: () => boolean) => Promise<void>, onError: (message: string) => void = setError) => {
    if (itemFlight.current) return;
    const workspace = mini.context?.workspace, visit = workspaceVisit.current;
    const current = () => mounted.current && workspace === mini.context?.workspace && visit === workspaceVisit.current;
    itemFlight.current = true;
    setItemPending(true);
    try { await work(current); }
    catch (e) { if (current()) onError(explain(e)); }
    finally { itemFlight.current = false; if (mounted.current) setItemPending(false); }
  };
  const leftBehind = (skipped: number) => skipped > 0 ? ` ${skipped === 1 ? "1 protected item was" : `${skipped} protected items were`} left out.` : "";
  /** After a change on disk: show it in the folder on screen without leaving an edit. */
  const refreshShownFolder = () => {
    // Like a change seen from outside: an unsaved edit puts the re-read off until the draft is clean.
    if (dirtyRef.current) deferredFolderRefresh.current = { path: pathRef.current, workspace: mini.context?.workspace };
    else void loadFolder(pathRef.current, true, true);
  };
  /** A search still lists what was renamed, moved or trashed until it runs again. */
  const searchAgain = () => { if (searching) setSearchAttempt((n) => n + 1); };
  /** The item at `from` now lives at `to` (or nowhere): move the view off it. `many`: one step of a job over several items (pick/), which reads the folder again itself. */
  const leavingFor = useRef<string>();
  const followItem = (from: string, to: string | null, many = false) => {
    tree.moved(from, to);
    const inside = (p: string) => p === from || p.startsWith(`${from}/`);
    const file = selectionRef.current;
    if (to === null) setRecent((paths) => paths.filter((p) => !inside(p)));
    else setRecent((paths) => paths.map((p) => inside(p) ? to + p.slice(from.length) : p));
    if (many && file && inside(file) && (dirtyRef.current || fileTextComposing())) {
      // Edits begun while the job ran stay open, and are saved where the file is now.
      if (to !== null) { editActionEpoch.current++; closeDiskReview(); setSelection(to + file.slice(from.length)); }
    } else if (file && inside(file)) {
      closeCheckpoints();
      if (to === null) {
        previewRequest.current++;
        closeDiskReview();
        setEdit(false); setSelection(null); setPreview(null); setPreviewError(undefined); setSaveError(""); setShowPreview(false);
      } else void openFile(to + file.slice(from.length), true);
    }
    const folder = pathRef.current;
    if (inside(folder)) {
      const next = to === null ? parent(from) : to + folder.slice(from.length);
      leavingFor.current = next;
      void loadFolder(next, true).finally(() => { if (leavingFor.current === next) leavingFor.current = undefined; });
    }
    else if (!many) refreshShownFolder();
    if (!many) searchAgain();
  };
  /** Several files changed on disk at once (keepfolder/): the open one is read again, or let go of with its folder. Edits in it stay. */
  const diskChanged = (back: readonly string[], gone: readonly string[]) => {
    const file = selectionRef.current, within = (at: string | null, all: readonly string[]) => all.find((p) => at !== null && (at === p || at.startsWith(`${p}/`)));
    const left = (file !== null && holdsDraft(file) ? undefined : within(file, gone)) ?? within(pathRef.current, gone);
    if (left !== undefined) { followItem(left, null); return; }
    if (file !== null && !holdsDraft(file) && within(file, back)) void openFile(file, true);
    refreshShownFolder(); searchAgain();
  };
  /** One new item, made here: said with an Undo, which leaves it alone once it was written in. */
  const madeHere = (out: { path: string; undo?: FilesUndo }, words: string) => {
    const as = asMade(out.undo);
    if (as) undoLast.did({ kind: "add", paths: [out.path], as }, words); else mini.ui.toast(words);
  };
  const duplicateItem = (target: string) => {
    if (!itemsAvailable()) return;
    const draft = holdsDraft(target);
    void runItem(async (current) => {
      const out = await api.copy(target);
      if (!current()) return;
      if (out?.from !== target || typeof out.path !== "string" || !out.path || out.path === target) throw new Error("Files could not confirm this duplicate. Check the folder before trying again.");
      madeHere(out, `Duplicated as ${basename(out.path)}.${draft ? " Your unsaved edits are not in the copy." : ""}${leftBehind(out.skipped)}`);
      refreshShownFolder();
    });
  };
  const trashItem = (target: string) => {
    if (!itemsAvailable()) return;
    const go = () => void runItem(async (current) => {
      const out = await api.trashItem(target);
      if (!current()) return;
      if (out?.item?.from !== target || typeof out.item.id !== "string") throw new Error("Files could not confirm the move to Trash. Open Trash to check before trying again.");
      undoLast.did({ kind: "trash", id: out.item.id, from: target, wasOpen: selectionRef.current === target }, `Moved ${basename(target)} to Trash`);
      followItem(target, null);
      // Trashed from its row while another file is being edited: the list is read now, which leaves the edit alone.
      if (dirtyRef.current) void loadFolder(pathRef.current, true, true);
    });
    // Unsaved edits to it are never dropped silently.
    if (holdsDraft(target)) guard(go); else go();
  };
  const openPicker = (verb: "Move" | "Copy", target: string) => {
    if (!itemsAvailable()) return;
    setPickerError("");
    setPicker({ verb, target, workspace: mini.context?.workspace });
  };
  /** Moves it and says so with Undo. False when the view has gone to another workspace meanwhile. */
  const moveNow = async (target: string, folder: string, current: () => boolean) => {
    const out = await api.move(target, folder);
    if (!current()) return false;
    if (out?.from !== target || typeof out.path !== "string" || !out.path || out.path === target) throw new Error("Files could not confirm this move. Check both folders before trying again.");
    // Related tabs: the person's move, said to Mini's window so open editors and copied links follow it (kinMoved.ts).
    tellMoved(out.from, out.path);
    undoLast.did({ kind: "move", from: out.from, to: out.path }, out.trackingIncomplete
      ? `Moved to ${out.path}. Some saved bookmarks, Recent entries, or checkpoints may still use the old place.`
      : `Moved to ${out.path}`);
    followItem(out.from, out.path);
    void loadBookmarks(true);
    return true;
  };
  const pickFolder = (folder: string) => {
    const chosen = picker;
    if (!chosen || itemFlight.current) return;
    if (chosen.workspace !== mini.context?.workspace) { setPicker(null); return; }
    const { verb, target } = chosen;
    const draft = holdsDraft(target);
    setPickerError("");
    const go = () => void runItem(async (current) => {
      if (verb === "Copy") {
        const out = await api.copy(target, folder);
        if (!current()) return;
        if (out?.from !== target || typeof out.path !== "string" || !out.path || out.path === target) throw new Error("Files could not confirm this copy. Check the destination before trying again.");
        setPicker(null);
        madeHere(out, `Copied to ${out.path}.${draft ? " Your unsaved edits are not in the copy." : ""}${leftBehind(out.skipped)}`);
        refreshShownFolder();
        return;
      }
      if (!await moveNow(target, folder, current)) return;
      setPicker(null);
    }, setPickerError);
    if (verb === "Move" && draft) { setPicker(null); guard(go); } else go();
  };
  const comparing = useCompare({ workspace: itemWorkspace, holdsDraft }); // Compare two files (Labs: compare/)
  const showItem = (target: string, kind: string) => {
    setQuery(""); setFilter("all");
    if (kind === "dir") { void loadFolder(target, true); return; }
    void loadFolder(parent(target), true);
    void openFile(target, true, narrow ? "preview" : undefined);
  };
  // Pictures ready to send (Labs: sendready/)
  const sendReady = useSendReady({ folder: path, workspace: itemWorkspace, entries, available: itemsAvailable, show: (target, kind) => guard(() => showItem(target, kind)) });
  const smallPdf = useSmallPdf({ workspace: itemWorkspace, entries, available: itemsAvailable, show: (target, kind) => guard(() => showItem(target, kind)) }); // Make a PDF smaller (Labs: smallpdf/)
  const overTime = useOverTime({ workspace: itemWorkspace, hasFolder: !noFolder && !folderGone, guard, show: (target, kind) => { start.leave(); showItem(target, kind); } }); // How the space changed (Labs: overtime/)
  const space = useSpace({
    folder: path, workspace: itemWorkspace, busy: itemPending, available: itemsAvailable, run: runItem, holdsDraft, guard, show: showItem,
    gone: (target) => followItem(target, null), refresh: refreshShownFolder, copies: (folder) => copies.open(folder), overTime: overTime.open,
  });
  // Files shared with the workspace (Labs: shelf/)
  useReadFolder(); // An agent reads a folder's documents (readfolder/)
  const shelf = useShelf({ hasFolder: !noFolder, folder: path, workspace: itemWorkspace, narrow, available: itemsAvailable, run: runItem, holdsDraft, refresh: refreshShownFolder });
  shelfAsked.current = shelf.asked;
  shelfHears.current = shelf.hear;
  const writeAtEnd = useRef(false);
  const folderNote = useFolderNote({ // A folder's own notes (Labs: foldernote/)
    folder: path, workspace: itemWorkspace, entries, selection, unchosen: selection !== null && selection === autoFile, narrow, available: itemsAvailable, run: runItem, open: (file) => void openFile(file),
    ready: renderedListing?.entries === entries && !renderedListing.partial && renderedListing.workspace === itemWorkspace && renderedListing.folder === path,
    write: async (file) => {
      const view = previewRequest.current, visit = workspaceVisit.current;
      await loadFolder(parent(file), true);
      if (!mounted.current || view !== previewRequest.current || visit !== workspaceVisit.current || dirtyRef.current || fileTextComposing()) return;
      await openFile(file, true, narrow ? "preview" : undefined);
      if (!mounted.current || view + 1 !== previewRequest.current || visit !== workspaceVisit.current || !currentDraft.current) return;
      writeAtEnd.current = true;
      setAutoFile(null);
      setEdit(true);
    },
    letGo: () => {
      if (edit || dirtyRef.current || fileTextComposing() || writingFile.current || renamingFile.current || itemFlight.current || checkpointOpen) return;
      previewRequest.current++;
      closeDiskReview();
      setSelection(null); setPreview(null); setPreviewError(undefined); setSaveError("");
    },
  });
  useLayoutEffect(() => {
    const field = writeAtEnd.current && edit ? editText.current : null;
    writeAtEnd.current = false;
    if (field) { field.focus(); field.setSelectionRange(field.value.length, field.value.length); }
  }, [edit]);
  const story = useStory({ // About this file (Labs: story/)
    workspace: itemWorkspace, file: preview && openedWorkspace.current !== itemWorkspace ? null : selection, lost: previewError && previewError.file === selection && previewError.workspace === itemWorkspace ? selection : null, holdsDraft, shared: shelf.about, openShared: shelf.open,
    open: (file, words) => guard(() => { showItem(file, "file"); if (words) find.at(file, words); }),
    versions: () => openCheckpoints(), wrote: (files) => diskChanged(files, []), undo: () => undoLast.pressed(), back: () => previewPane.current?.focus({ preventScroll: true }),
  });
  const undoJob = useRef<(id: number) => void>(() => {});
  const undoLast = useUndoLast({
    job: (id) => undoJob.current(id),
    workspace: itemWorkspace, available: itemsAvailable, run: runItem, heard: story.heard,
    moved: (from, to) => { tellMoved(from, to); followItem(from, to, true); void loadBookmarks(true); },
    gone: (item) => followItem(item, null), holdsDraft, changed: (back, gone) => diskChanged(back, gone),
    done: (change, item) => {
      // The folder on screen is read again, unless the undo is already taking the view to another place.
      if (folderListing.current !== "foreground") void loadFolder(pathRef.current, true, true);
      if (change.kind === "trash" && change.wasOpen && !narrow && !selectionRef.current && parent(item) === pathRef.current) void openFile(item, true);
    },
  });
  undoPressed.current = undoLast.pressed;
  const showAdded = (files: readonly string[], words?: string) => {
    undoLast.did({ kind: "add", paths: files }, words);
    refreshShownFolder();
    // One file added to this folder is shown, unless something is being written.
    const [only] = files;
    if (only && files.length === 1 && !narrow && !dirtyRef.current && !fileTextComposing() && !edit && parent(only) === pathRef.current) { setAutoFile(null); void openFile(only); }
  };
  const keeping = useKeepFolder({ folder: path, workspace: itemWorkspace, selection, available: itemsAvailable, run: runItem, holdsDraft, guard, did: undoLast.did, changed: diskChanged }); // Keep a folder as it is now (Labs: keepfolder/)
  const adding = useAddFiles({
    folder: path, list: listRef, available: itemsAvailable, run: runItem, isFolder: (target) => shown.some((entry) => entry.path === target && entry.kind === "dir" && !("blocked" in entry && entry.blocked)),
    added: (files, words) => {
      const paths = files.map((file) => file.path);
      if (files.some((file) => file.files !== undefined)) { undoLast.did({ kind: "add", paths }, words); refreshShownFolder(); } else showAdded(paths, words);
    },
    failed: setError,
  });
  const papers = usePapers({ // Photos of papers to a PDF (Labs: papers/)
    folder: path, workspace: itemWorkspace, entries, available: itemsAvailable, run: runItem, made: (file) => showAdded([file]), undo: undoLast.pressed,
    openPdf: (file) => void openInReader(file, previewRequest.current, itemWorkspace),
  });
  const filesTable = useFilesTable({ folder: path, workspace: itemWorkspace, entries, available: itemsAvailable, run: runItem, made: (file) => showAdded([file]), undo: undoLast.pressed }); // Make a table from these files (Labs: filestable/)
  const toProject = useToProject(); // "Add to project…" (Labs: Projects)
  const pdfPages = usePdfPages({ // Arrange PDF pages (Labs: pdfpages/)
    workspace: itemWorkspace, available: itemsAvailable, run: runItem, undo: undoLast.pressed,
    made: (file, folder) => { if (folder) { undoLast.did({ kind: "add", paths: [file] }); refreshShownFolder(); } else showAdded([file]); },
    open: (file, folder) => { if (folder) guard(() => showItem(file, "dir")); else void openInReader(file, previewRequest.current, itemWorkspace); },
  });
  const dragging = useDragMove({
    folder: path, list: listRef,
    // Only the folder on screen changes: the file that is open stays open, and with edits in it nothing leaves the page.
    open: dirty || searching || filter !== "all" || tree.on ? undefined : (target) => void loadFolder(target, true, true),
    item: (target) => projectItem({ path: target, kind: shown.find((entry) => entry.path === target)?.kind ?? "file" }),
    isFolder: (target) => shown.some((entry) => entry.path === target && entry.kind === "dir" && !("blocked" in entry && entry.blocked)),
    move: (target, folder) => {
      if (!itemsAvailable()) { mini.ui.toast("Files is still busy with another change. Try again in a moment."); return; }
      const go = () => void runItem(async (current) => { if (await moveNow(target, folder, current) && folder === pathRef.current) refreshShownFolder(); });
      if (holdsDraft(target)) guard(go); else go();
    },
  });
  const pictureEdit = usePictureEdit({ // Crop and resize a picture (Labs: pictureedit/)
    workspace: itemWorkspace, available: itemsAvailable, run: runItem,
    saved: (copy, words) => {
      undoLast.did({ kind: "add", paths: [copy.path] }, words);
      refreshShownFolder(); searchAgain(); rowInSight(copy.path);
      setAutoFile(null); void openFile(copy.path, true, narrow ? "preview" : undefined);
    },
  });
  const openTrash = useCallback(() => { setTrashOpen(true); }, []);
  useLayoutEffect(() => mini.handle("files.trash.open.v1", async () => { openTrash(); return { opened: true }; }), [openTrash]);
  const restoreNow = async (choice: RestoreChoice) => {
    const { checkpoint: target, review, workspace } = choice;
    if (!mounted.current || restoreFlight.current || !currentCheckpointScope(choice)) return;
    restoreFlight.current = true;
    setRestoring(true);
    setClosedRestoreNotice(undefined);
    const view = previewRequest.current, list = checkpointListRequest.current, visit = workspaceVisit.current;
    const samePreview = (expectedView: number) => mounted.current && workspace === mini.context?.workspace
      && workspaceVisit.current === visit && previewRequest.current === expectedView && !activeRestoreTarget.current;
    const current = (expectedView: number, expectedList: number) =>
      samePreview(expectedView) && checkpointListRequest.current === expectedList;
    const exactPreview = () => samePreview(view) && selectionRef.current === target.path && openedWorkspace.current === workspace;
    // Closing only this Rewind list does not retire the already-requested restore of the file still in view.
    const closedForExactPreview = () => checkpointListRequest.current === list + 1 && checkpointScope.current?.list === list && exactPreview();
    const closeSpentConfirmation = () => { if (mounted.current && !activeRestoreTarget.current) setRestoreTarget(null); };
    const unconfirmed = "Files could not confirm this restore. Check the file on disk before trying again.";
    const mismatchedReceipt = new Error(unconfirmed);
    try {
      const result = await api.restore(target.id, review);
      if (result?.restored !== true || result.path !== target.path || result.checkpointId !== target.id) {
        throw mismatchedReceipt;
      }
      closeSpentConfirmation();
      const rewindClosed = closedForExactPreview();
      if (!current(view, list) && !rewindClosed) return;
      // The confirmation discarded the old draft, not edits started while the worker was restoring the file.
      if (dirtyRef.current || fileTextComposing()) {
        restoreComparison.current = null;
        setCheckpointComparison(undefined);
        setSaveError("The checkpoint was restored on disk. Your newer draft is still open.");
        return;
      }
      await openFile(target.path, true);
      if (rewindClosed) {
        if (samePreview(view + 1)) mini.ui.toast("Checkpoint restored");
        return;
      }
      if (!current(view + 1, list)) return;
      // The restore is confirmed; the optional history refresh has its own loading and Retry states.
      void loadCheckpointList(target.path, () => current(view + 1, list + 1));
      if (current(view + 1, list + 1)) mini.ui.toast("Checkpoint restored");
    } catch (e) {
      closeSpentConfirmation();
      if (current(view, list)) { restoreComparison.current = null; setCheckpointComparison(undefined); setError(explain(e)); }
      else {
        const code = (e as { code?: unknown } | null)?.code;
        const uncertain = e === mismatchedReceipt || code === "timeout" || code === "network_error" || code === "not_ready";
        // A newly opened list must not hide an uncertain restore of the same file or lose its own comparison.
        if (closedForExactPreview() || (uncertain && exactPreview())) {
          setClosedRestoreNotice({ path: target.path, view, workspace, visit, text: uncertain ? unconfirmed : explain(e) });
        }
      }
    } finally {
      restoreFlight.current = false;
      if (mounted.current) setRestoring(false);
    }
  };
  const confirmRestore = (target: RestoreChoice) => {
    if (activeRestoreTarget.current !== target || restoreFlight.current) return;
    activeRestoreTarget.current = null;
    if (target.workspace !== mini.context?.workspace) {
      restoreComparison.current = null;
      setRestoreTarget(null);
      setError("The workspace changed. Reopen checkpoints and review the file again.");
      return;
    }
    if (!currentCheckpointScope(target)) {
      restoreComparison.current = null;
      setRestoreTarget(null);
      setCheckpointComparison(undefined);
      setError("The file changed. Reopen checkpoints and review the file again.");
      return;
    }
    if (dirtyRef.current) {
      setRestoreTarget(null);
      guard(() => void restoreNow(target));
    } else void restoreNow(target);
  };
  const closeNameDialog = () => { if (!submittingName.current) setNameDialog(null); };
  /** No other folder was asked for since `request`. The one on screen read again, which the change itself brings about, is not leaving it. */
  const sameFolder = (request: number) => folderRequest.current === request || (pathRef.current === path && folderListing.current !== "foreground");
  const submitName = async (checkOnly: boolean) => {
    if (!nameDialog || activeNameDialog.current !== nameDialog || submittingName.current || composingName.current) return;
    if (nameDialog.mode === "copy" && fileTextComposing()) {
      setNameError("Finish composing the file text before creating a copy.");
      return;
    }
    if (nameDialog.mode === "rename" && writingFile.current) {
      setNameError("Wait for the current save before renaming.");
      return;
    }
    submittingName.current = true;
    renamingFile.current = nameDialog.mode === "rename";
    setNamePending(true);
    setNameError("");
    setCopyMatched(false);
    try {
      const name = requireLeafName(nameRef.current?.value ?? nameValue);
      const refused = nameDialog.mode === "rename" && name === basename(nameDialog.target) ? null : fileNameProblem(name, platformKind());
      if (refused) throw new Error(refused);
      if (nameDialog.mode === "create") {
        const folder = nameDialog.target;
        const originalFolder = folderRequest.current, originalPreview = previewRequest.current;
        const workspace = nameDialog.workspace;
        if (workspace !== mini.context?.workspace) throw new Error("The workspace changed. Reopen New file in the folder you want.");
        const samePreview = () => workspace === mini.context?.workspace && originalPreview === previewRequest.current;
        const destination = joinPath(folder, name);
        const created = await api.create(destination);
        if (created?.path !== destination || created.bytes !== 0) {
          if (workspace === mini.context?.workspace) setNameError("Files could not confirm this creation. Check the folder before trying again.");
          else setNameDialog(null);
          return;
        }
        setNameDialog(null);
        if (workspace === mini.context?.workspace) {
          // The exact creation is confirmed before the optional folder and preview reads.
          try { madeHere(created, `Created ${created.path}`); } catch { /* Feedback must not interrupt the refresh. */ }
        }
        if (folder !== path || !sameFolder(originalFolder) || !samePreview()) return;
        const refresh = loadFolder(folder, true);
        const refreshRequest = folderRequest.current;
        await refresh;
        if (refreshRequest === folderRequest.current && samePreview() && !dirtyRef.current && !fileTextComposing()) {
          writeIn.current = created.path;
          void openFile(created.path, true);
        }
      } else if (nameDialog.mode === "folder") {
        const folder = nameDialog.target, workspace = nameDialog.workspace;
        const sameWorkspace = () => mounted.current && workspace === mini.context?.workspace;
        if (!sameWorkspace()) throw new Error("The workspace changed. Reopen New folder in the workspace you want.");
        const destination = joinPath(folder, name);
        const made = await api.createFolder(destination);
        if (made?.path !== destination) {
          if (sameWorkspace()) setNameError("Files could not confirm the new folder. Check the list before trying again.");
          else setNameDialog(null);
          return;
        }
        setNameDialog(null);
        if (!sameWorkspace()) return;
        madeHere(made, `Created the folder ${name}`);
        if (pathRef.current !== folder) return;
        // The open file, and an edit in it, stay as they are. The list shows the new folder, whatever it was filtered to.
        setQuery(""); setFilter("all");
        if (!edit) setShowPreview(false);
        pointWhenListed.current = made.path;
        const listed = await loadFolder(folder, true, true);
        if (pointWhenListed.current === made.path && !listed.some((row) => row.path === made.path && !row.hidden)) pointWhenListed.current = undefined;
      } else if (nameDialog.mode === "copy") {
        const original = nameDialog.target;
        const workspace = nameDialog.workspace, originalView = previewRequest.current;
        if (workspace !== mini.context?.workspace || workspace !== openedWorkspace.current ||
            originalView !== nameDialog.sourcePreview || !edit || selection !== original) {
          throw new Error("The file or workspace changed. Reopen Save a copy from the file you are editing.");
        }
        const folder = parent(original);
        const destination = joinPath(folder, name);
        if (destination === original && !editsLeft) throw new Error("Choose a different name for the copy.");
        const opening = editOpening.current, visit = workspaceVisit.current;
        const current = () => mounted.current && activeNameDialog.current === nameDialog && workspaceVisit.current === visit &&
          originalView === previewRequest.current && workspace === mini.context?.workspace &&
          workspace === openedWorkspace.current && editOpening.current === opening && selectionRef.current === original;
        const prior = uncertainCopies.current.get(destination);
        // An old Check button cannot create a newly typed name, nor can an old Create repeat an uncertain write.
        if (checkOnly !== !!prior || (checkOnly && name !== nameValue.trim())) return;
        if (prior) {
          if (prior.opening !== opening) throw new Error("The original edit changed. Check the folder before creating another copy.");
          const unknown = "Files still could not verify the copy.";
          try {
            const result = await api.read(destination, { trackRecent: false });
            if (!current()) return;
            const disk = rawText(result?.preview ?? null);
            if (result?.path !== destination || typeof disk !== "string" || result.revision !== contentHash(disk) ||
                result.size !== new TextEncoder().encode(disk).byteLength) setNameError(unknown);
            else if (disk === prior.text && result.size === prior.bytes) setCopyMatched(true);
            else setNameError("The destination contains different text.");
          } catch { if (current()) setNameError(unknown); }
          return;
        }
        const typed = currentDraft.current, text = keepLineEnds(typed, rawText(preview) ?? "");
        const bytes = new TextEncoder().encode(text).byteLength;
        const unconfirmed = () => {
          if (current()) {
            uncertainCopies.current.set(destination, { text, bytes, opening });
            setNameError("Files could not confirm this copy. Your draft is still open. Check the destination before trying again.");
          } else if (mounted.current && activeNameDialog.current === nameDialog) setNameDialog(null);
        };
        let saved: Awaited<ReturnType<typeof api.create>>;
        try {
          saved = await api.create(destination, text);
          if (saved?.path !== destination || saved.bytes !== bytes) { unconfirmed(); return; }
        } catch (error) {
          const code = (error as { code?: unknown } | null)?.code;
          if (code !== "timeout" && code !== "network_error" && code !== "not_ready") throw error;
          unconfirmed();
          return;
        }
        setNameDialog(null);
        if (!mounted.current || workspace !== mini.context?.workspace) return;
        madeHere(saved, `Saved a copy as ${name}`);
        // With the file itself gone the edits live in the copy now, so the copy opens in its place. Newer typing stays where it is.
        if (editsLeft && originalView === previewRequest.current && editOpening.current === opening && currentDraft.current === typed) { void loadFolder(folder, true); void openFile(destination, true); return; }
        if (path === folder && originalView === previewRequest.current) void loadFolder(folder, true);
      } else {
        const workspace = nameDialog.workspace;
        const originalFolder = folderRequest.current, originalPreview = previewRequest.current;
        const sameWorkspace = () => workspace === mini.context?.workspace;
        const samePreview = () => sameWorkspace() && originalPreview === previewRequest.current;
        if (!sameWorkspace()) throw new Error("The workspace changed. Reopen Rename in the workspace you want.");
        const from = nameDialog.target;
        const to = joinPath(parent(from), name);
        const renamed = await api.rename(from, name);
        if (renamed?.from !== from || renamed.path !== to) {
          if (sameWorkspace()) setNameError("Files could not confirm this rename. Check the folder before trying again.");
          else setNameDialog(null);
          return;
        }
        setNameDialog(null);
        if (renamedFromList.current === from) pointWhenListed.current = to;
        // Kin: the person's rename, said to Mini's window so the Editor's makers and Copy links follow it (kinMoved.ts).
        if (sameWorkspace()) { tellMoved(renamed.from, renamed.path); tree.moved(renamed.from, renamed.path); searchAgain(); }
        const renameNotice = renamed.trackingIncomplete
          ? `Renamed to ${renamed.path}. Some saved bookmarks, Recent entries, or checkpoints may still use the old name.`
          : `Renamed to ${renamed.path}`;
        if (sameWorkspace() && renamed.from !== renamed.path) undoLast.did({ kind: "rename", from: renamed.from, to: renamed.path }, renameNotice);
        if (!sameFolder(originalFolder) || !samePreview()) return;
        const inside = (p: string) => p === renamed.from || p.startsWith(`${renamed.from}/`);
        const moved = (p: string) => renamed.path + p.slice(renamed.from.length);
        const folder = inside(path) ? moved(path) : path;
        const showRenamedFolder = () => {
          settledListing.current = undefined;
          setEntries([]);
          setPath(folder);
        };
        const updateRenameLists = () => {
          // Keep recently opened siblings too: reopening the active file records only that one.
          if (renamed.from !== renamed.path) {
            setRecent((paths) => paths.some(inside) ? paths.map((p) => inside(p) ? moved(p) : p) : paths);
            const read = recentReadNow.current;
            if (read.kind === "loading" && read.workspace === workspace) void loadRecent();
          }
          void loadBookmarks(true);
        };
        const relocateDraft = (file: string) => {
          editActionEpoch.current++; // Retire Save controls that still name the old path.
          closeDiskReview();
          setSelection(file);
          if (checkpointOpen) void loadCheckpointList(file);
        };
        if (selection && selectionRef.current === selection && openedWorkspace.current === workspace && inside(selection) &&
            (dirtyRef.current || fileTextComposing())) {
          // The rename receipt moves this draft, not the optional folder listing. Allow a new Save on its new path.
          const listing = settledListing.current;
          if (folder === path && listing && listing.folder === folder && listing.workspace === workspace && listing.entries === entries) {
            // Keep confirmed siblings usable, without displaying either rename path with stale listing metadata.
            const siblings = listing.entries.filter(row => !inside(row.path) && row.path !== renamed.path);
            settledListing.current = { ...listing, entries: siblings, partial: true };
            setEntries(siblings);
          } else showRenamedFolder();
          relocateDraft(moved(selection));
          void loadFolder(folder, true);
          updateRenameLists();
          return;
        }
        const refresh = loadFolder(folder, true);
        const refreshRequest = folderRequest.current;
        await refresh;
        if (folderRequest.current !== refreshRequest || !samePreview()) return;
        const failed = folderFailureNow.current;
        if (folder !== path && failed?.folder === folder && failed.workspace === workspace) showRenamedFolder();
        if (selection && inside(selection)) {
          // Also preserve edits that started while the folder listing was in flight.
          if (dirtyRef.current || (selectionRef.current === selection && fileTextComposing())) relocateDraft(moved(selection));
          else void openFile(moved(selection), true);
        }
        updateRenameLists();
      }
    } catch (e) { setNameError(explain(e)); }
    finally { renamingFile.current = false; submittingName.current = false; setNamePending(false); }
  };
  const checkingCopy = nameDialog?.mode === "copy" &&
    uncertainCopies.current.has(joinPath(parent(nameDialog.target), nameValue.trim()));
  const endingLost = nameDialog?.file ? lostEnding(basename(nameDialog.target), nameValue) : "";
  const updateFileText = (text: string) => {
    draftRevision.current++;
    dirtyRef.current = draftIsDirty(text);
    setDraft(text);
  };
  /** True once everything that was typed is on disk and the editor is closed. */
  const saveEdit = async (epoch = renderedEditEpoch, keepEarlier = true): Promise<boolean> => {
    if (!selection || !edit || fileTextComposing() || writingFile.current || renamingFile.current || currentPendingNav.current || epoch !== editActionEpoch.current) return false;
    const workspace = openedWorkspace.current;
    const scopeChanged = "The workspace changed. Your draft is still here; reopen the file in its original workspace before saving.";
    if (workspace !== mini.context?.workspace) {
      setSaveError(scopeChanged);
      return false;
    }
    if (!openedRevision || !/^[0-9a-f]{16}$/.test(openedRevision)) {
      if (premendedOn()) setSaveFail({ path: selection, text: UNVERIFIED_SAVE, card: filesSaveFailureCard({ name: basename(selection), error: new Error(UNVERIFIED_SAVE), checkpoint: false }) });
      setSaveError(UNVERIFIED_SAVE);
      return false;
    }
    const revision = draftRevision.current, submittedOpening = editOpening.current;
    const text = keepLineEnds(currentDraft.current, rawText(preview) ?? "");
    const view = previewRequest.current;
    // Finish an unchanged edit locally only when the displayed text is the verified base.
    if (mounted.current && submittedOpening && renderedPreview === view && selectionRef.current === selection &&
        !saveError && !restoreFlight.current && closedRestoreNotice?.view !== view &&
        rawText(preview) === text && contentHash(text) === openedRevision) {
      setEdit(false);
      return true;
    }
    const sameView = () => mounted.current && view === previewRequest.current;
    const canReport = () => {
      if (!sameView()) return false;
      if (workspace === mini.context?.workspace) return true;
      setSaveError(scopeChanged);
      return false;
    };
    writingFile.current = { preview: view, workspace, text };
    setSavingFile(true);
    setSaveError("");
    setSaveFail(null);
    try {
      const saved = await (keepEarlier ? api.write(selection, text, openedRevision) : api.write(selection, text, openedRevision, false));
      if (saved?.path !== selection || saved.revision !== contentHash(text) || saved.bytes !== new TextEncoder().encode(text).byteLength) {
        if (editOpening.current === submittedOpening && canReport()) {
          setSaveError("Files could not confirm this save. Your draft is still open. Compare with disk before trying again.");
        }
        return false;
      }
      if (!canReport()) return false;
      setOpenedRevision(saved.revision);
      setPreview((old) => old ? { ...previewOf(selection, text, saved.bytes), hint: old.hint } : old);
      const composing = fileTextComposing();
      const opening = editOpening.current;
      const originalEditor = !!opening && opening === submittedOpening;
      const newerTyping = !!opening && draftRevision.current !== (originalEditor ? revision : opening.startRevision);
      if (!composing && !newerTyping) {
        // Closing the sent edit is fine. A new or closed editor instead starts from the confirmed bytes.
        if (originalEditor) setEdit(false);
        else setDraft(text);
      }
      setError("");
      mini.ui.toast(composing ? "Earlier edit saved. Finish composing in the editor."
        : newerTyping ? "Earlier edit saved. Newer typing is still unsaved." : saved.checkpointId ? "Saved with a checkpoint" : "File saved");
      return !composing && !newerTyping && originalEditor;
    } catch (e) {
      // A later edit of the same preview is not the draft whose save failed.
      if (editOpening.current !== submittedOpening || !canReport()) return false;
      const text = filesSaveFailureKind(e) === "checkpointTooBig" ? tooBigToKeep(basename(selection)) : explain(e);
      setSaveError(text);
      // The same refusal is given for a file that changed and for one that is not there: only the first can be compared.
      if (filesSaveFailureKind(e) === "changed") void whereGone(selection).then((disk) => {
        if (disk !== "there" && sameView() && workspace === mini.context?.workspace && editOpening.current === submittedOpening) sayGone(selection, e, disk);
      });
      if (premendedOn()) {
        const details = { name: basename(selection), error: e };
        const found: { checkpoint: boolean; disk?: "same" | "unsure" } = { checkpoint: false };
        let failure = { path: selection, text, card: filesSaveFailureCard({ ...details, ...found }) };
        setSaveFail(failure);
        const learned = (more: Partial<typeof found>) => {
          if (!sameView() || workspace !== mini.context?.workspace) return;
          const was = failure;
          failure = { ...was, card: filesSaveFailureCard({ ...details, ...Object.assign(found, more) }) };
          const now = failure;
          setSaveFail(current => current === was ? now : current);
        };
        // On a full disk the old file is normally still whole: say so only when it is there (saveFailure.ts).
        if (failure.card.kind === "full") void api.read(selection, { trackRecent: false }).then(
          now => learned({ disk: now?.path === selection && now.revision === openedRevision ? "same" : "unsure" }),
          () => learned({ disk: "unsure" }));
        // Recovery is available now; only enrich this same failure if its exact checkpoint can be confirmed.
        void api.checkpoints(selection).then(result => {
          const rows = result?.checkpoints;
          if (Array.isArray(rows) && rows.every(readableCheckpoint) &&
              rows.some(c => c.path === selection && c.hash === openedRevision)) {
            learned({ checkpoint: true });
          }
        }, () => { /* The save failure is already shown without a checkpoint claim. */ });
      }
    }
    finally { writingFile.current = undefined; setSavingFile(false); }
    return false;
  };
  /** A task's box pressed on the page: the file with that one line changed, by the same guarded write as Save. Pressing again puts it back, so no checkpoint is kept. */
  const tickTask = async (line: number, done: boolean) => {
    const was = rawText(preview), workspace = openedWorkspace.current, view = previewRequest.current;
    if (!selection || edit || was === undefined || !openedRevision || workspace !== mini.context?.workspace || writingFile.current || renamingFile.current || currentPendingNav.current) return;
    const text = tickLine(was, line, done);
    if (text === null) return;
    const sameView = () => mounted.current && view === previewRequest.current && workspace === mini.context?.workspace;
    setAutoFile(null);
    writingFile.current = { preview: view, workspace, text };
    try {
      const saved = await api.write(selection, text, openedRevision, false);
      if (!sameView()) return;
      if (saved?.path !== selection || saved.revision !== contentHash(text)) { setError("Files could not confirm that tick. Open the file again to see what it holds."); return; }
      setOpenedRevision(saved.revision);
      setPreview((old) => old ? { ...previewOf(selection, text, saved.bytes), hint: old.hint } : old);
      setDraft(text);
      setError("");
    } catch (e) { if (sameView()) setError(explain(e)); }
    finally { writingFile.current = undefined; }
  };
  const compareWithDisk = async () => {
    const opened = rawText(preview);
    if (!selection || opened === undefined || !mounted.current || renderedEditEpoch !== editActionEpoch.current) return;
    const workspace = openedWorkspace.current;
    const changed = "The workspace changed. Reopen the file in its original workspace to compare.";
    const request = ++diskReviewRequest.current;
    const view = previewRequest.current;
    const currentView = () => mounted.current && request === diskReviewRequest.current && view === previewRequest.current;
    if (workspace !== mini.context?.workspace) { setDiskReview({ text: changed }); return; }
    const opening = editOpening.current;
    const draftAtRequest = opening && !fileTextComposing()
      ? { text: currentDraft.current, revision: draftRevision.current } : undefined;
    setDiskReview({ pending: true });
    try {
      const current = await api.read(selection, { trackRecent: false });
      if (!currentView()) return;
      if (workspace !== mini.context?.workspace) { setDiskReview({ text: changed }); return; }
      const disk = rawText(current?.preview);
      if (current?.path !== selection || !current.preview ||
          (disk !== undefined && (typeof disk !== "string" || current.revision !== contentHash(disk)))) {
        setDiskReview({ text: "Files could not verify this disk comparison.", retry: request });
        return;
      }
      const text = disk === undefined ? "The current file is not readable as text."
        : disk === opened ? "The current file matches the text you opened."
        : unifiedDiff(opened, disk, 500).replace(/^--- checkpoint\n\+\+\+ current/, "--- Opened version\n+++ Disk version");
      const draftMatched = !!draftAtRequest && editOpening.current === opening &&
        draftRevision.current === draftAtRequest.revision && !fileTextComposing() && disk !== undefined && sameText(disk, draftAtRequest.text);
      setDiskReview({ text, draftMatched });
    } catch (e) {
      if (currentView()) {
        setDiskReview(workspace === mini.context?.workspace
          ? { text: `Could not read the current file: ${explain(e)}`, retry: request } : { text: changed });
      }
    }
  };
  const inspectCheckpoint = async (id: string, forRestore = false) => {
    const listScope = checkpointScope.current;
    if (!listScope || !currentCheckpointScope(listScope)) return;
    const scope = { ...listScope, preview: previewRequest.current };
    const request = ++diffRequest.current;
    const current = () => request === diffRequest.current && currentCheckpointScope(scope);
    restoreComparison.current = null;
    setInspectId(id);
    setCheckpointComparison(undefined);
    setComparisonError("");
    setComparisonPending(id === CURRENT_ID ? undefined : { ...scope, request });
    if (id === CURRENT_ID) return;
    try {
      const result = await api.diff(id);
      if (!current()) return;
      const checkpoint = checkpointRows.find(row => row.id === id);
      const review = result?.review;
      if (!checkpoint || result?.checkpoint?.id !== checkpoint.id || typeof result.diff !== "string" || review?.path !== checkpoint.path ||
          (review.currentHash !== null && typeof review.currentHash !== "string")) {
        setComparisonError("Files could not verify this comparison. Choose the checkpoint again before restoring.");
        return;
      }
      setCheckpointComparison({ diff: result.diff, currentMissing: result.currentExists === false && review.currentHash === null });
      const choice = { ...scope, checkpoint, review, diff: result.diff };
      restoreComparison.current = choice;
      if (forRestore) setRestoreTarget(choice);
    } catch (e) {
      if (current()) setComparisonError(explain(e));
    } finally {
      if (mounted.current && current()) setComparisonPending(undefined);
    }
  };
  const askRestore = (id: string) => {
    if (restoreFlight.current || !currentCheckpointScope(checkpointScope.current) || !checkpointRows.some(row => row.id === id)) return;
    const compared = restoreComparison.current;
    if (compared?.checkpoint.id === id && currentCheckpointScope(compared)) setRestoreTarget(compared);
    else void inspectCheckpoint(id, true);
  };
  const timeline = useMemo(() => rewindItems(checkpointRows, selection), [checkpointRows, selection]);
  // The bar knows the pane (labs `labs.bar`): a dry run of one of Files' actions, drawn from what this view holds now.
  const dryRun = useBarDryRun(() => ({
    folder: path, entries: noFolderRef.current || (busy && !entries.length) ? null : entries, selection,
    text: preview && preview.kind !== "oversize" && preview.kind !== "binary" ? rawText(preview) : undefined,
    dirty: dirtyRef.current, bookmarks, checkpoints: checkpointRows,
    inspected: inspectId !== CURRENT_ID && diffText ? { id: inspectId, diff: diffText } : null,
  }));
  // The bar knows the pane: the bar's form filled in from what this pane shows (the open file, the folder, the compared checkpoint).
  useBarFill(() => ({ folder: path, selection, checkpoints: checkpointRows, inspected: checkpointOpen && inspectId !== CURRENT_ID ? inspectId : null }));
  const dryMark = dryRowMark(dryRun, path);
  const pathCopyPreview = previewRequest.current, pathCopyWorkspace = mini.context?.workspace;
  const copyPath = () => selection ? copyText(selection, () =>
    mounted.current && previewRequest.current === pathCopyPreview && mini.context?.workspace === pathCopyWorkspace) : false;
  /** "Send to…": the open file's words (prose as written, code as a block) to an app the person picks. Not while it is being
   *  edited here, and not for a file with no text to show: a picture or a PDF is opened or copied, not read out. */
  const sendsPicture = !edit && preview?.kind === "image" && !!selection && !pathSafety(selection).blocked;
  const sendable = !edit && !!rawText(preview)?.trim();
  /** The open picture: a small copy, without where a photo was taken, and the way back to the file here. The file stays where it is. */
  const sendPicture = async (file: string) => {
    const name = basename(file), focused = document.activeElement, workspace = mini.context?.workspace;
    const size = preview?.kind === "image" ? preview.size : undefined;
    let req = null;
    try { const copy = await smallPicture((await readPicture(file, size, workspace)).blob, PICTURE_SENT); req = copy && pictureRequest(copy, { title: name, back: { view: "main", params: { path: file } } }); }
    catch (e) { mini.ui.toastError(e instanceof PictureProblem ? e.message : `${name} could not be read.`); return; }
    if (workspace !== mini.context?.workspace) return;
    if (!req) { mini.ui.toastError(`${name} could not be opened as a picture.`); return; }
    await sendTo(mini, req, () => { if (focused instanceof HTMLElement && focused.isConnected) focused.focus({ preventScroll: true }); });
  };
  const sendFile = async (file: string) => {
    const name = basename(file), focused = document.activeElement;
    const req = sendTextRequest({ text: sendFileText(rawText(preview) ?? "", /[^.]\.([^.]+)$/.exec(name)?.[1] ?? ""), title: name, back: await wayBack("file", file) });
    if (req) await sendTo(mini, req, () => { if (focused instanceof HTMLElement && focused.isConnected) focused.focus({ preventScroll: true }); });
  };
  const openCheckpoints = useCallback(() => { setCheckpointOpen(true); void loadCheckpointList(selection ?? undefined); }, [loadCheckpointList, selection]);
  useLayoutEffect(() => mini.handle("files.checkpoint.open.v1", async () => {
    if (setUpFolder()) return { opened: false };
    openCheckpoints();
    return { opened: true };
  }), [openCheckpoints]);
  const canToggleFolderBookmark = !!renderedListing && !renderedListing.partial && renderedListing.workspace === folderActionWorkspace && !busy;
  /** A bookmark of a folder that is gone: it can't be opened, so the menu of the open folder never offers to remove it. */
  const dropBookmark = async (folder: string) => {
    const workspace = mini.context?.workspace;
    if (bookmarkFlight.current) return;
    bookmarkFlight.current = true;
    setBookmarkPending(true);
    try {
      const result = await api.removeBookmark(folder);
      if (!mounted.current || workspace !== mini.context?.workspace) return;
      if (!readableBookmarks(result?.bookmarks) || result.bookmarks.includes(folder)) throw new Error("Files could not confirm this bookmark change.");
      setBookmarks(result.bookmarks);
      if (folderFailureNow.current?.folder === folder) setFolderFailure();
      filterRef.current?.focus({ preventScroll: true });
    } catch (e) { if (mounted.current && workspace === mini.context?.workspace) setError(explain(e)); }
    finally { bookmarkFlight.current = false; setBookmarkPending(false); }
  };
  const toggleBookmark = async () => {
    const current = bookmarkReadNow.current;
    if (!mounted.current || !canToggleFolderBookmark || folderListing.current || renderedListing !== settledListing.current
        || folderActionWorkspace !== mini.context?.workspace
        || bookmarkFlight.current || current.kind !== "ready" || current.workspace !== folderActionWorkspace) return;
    bookmarkFlight.current = true;
    setBookmarkPending(true);
    const workspace = mini.context?.workspace;
    try {
      const adding = !bookmarks.includes(path);
      const result = adding ? await api.addBookmark(path) : await api.removeBookmark(path);
      if (!mounted.current || workspace !== mini.context?.workspace) return;
      if (!readableBookmarks(result?.bookmarks) || result.bookmarks.includes(path) !== adding) {
        throw new Error("Files could not confirm this bookmark change.");
      }
      setBookmarks(result.bookmarks);
    } catch (e) {
      if (!mounted.current || workspace !== mini.context?.workspace) return;
      const status = (e as { status?: number } | null)?.status;
      if (!status || status === 408 || status >= 500) setBookmarkRead({ kind: "error", workspace, unconfirmed: true });
      else setError(explain(e));
    } finally {
      bookmarkFlight.current = false;
      setBookmarkPending(false);
    }
  };
  // A keyboard cursor can point at a folder without entering it or changing the file in the preview.
  type KeyboardRow = { rows: typeof shown; path: string | null; folderScope?: symbol; filter: Filter };
  const [keyboardRow, paintKeyboardRow] = useState<KeyboardRow>();
  const keyboardRowNow = useRef<KeyboardRow>();
  const pointAtRow = (row?: KeyboardRow) => { keyboardRowNow.current = row; paintKeyboardRow(row); };
  const pointedPath = (row?: KeyboardRow) => {
    if (!row || (row.rows !== shown && (searching || row.folderScope === undefined ||
        row.folderScope !== renderedListing?.cursorScope || row.filter !== filter))) return undefined;
    // A vanished keyboard target must not fall back to the previously selected preview.
    return shown.some(item => item.path === row.path) ? row.path : null;
  };
  useLayoutEffect(() => {
    const row = keyboardRowNow.current;
    if (!row) return;
    const pointed = pointedPath(row);
    if (pointed === undefined) pointAtRow();
    else if (pointed === null && row.path !== null) pointAtRow({ ...row, path: null });
  }, [shown, searching, renderedListing, filter]);
  const listId = useId();
  const rowId = (index: number) => `${listId}-file-${index}`;
  /** Bring row `index` into sight; it may not be drawn yet (rowWindow). */
  const showRow = (index: number) => { if (viewList.show(index)) return; if (inSight.long) inSight.show(index); else listRef.current?.ownerDocument.getElementById(rowId(index))?.scrollIntoView?.({ block: "nearest" }); };
  const pointed = pointedPath(keyboardRow);
  const selectedRow = pointed === undefined ? selection : pointed;
  const selectedIndex = shown.findIndex(item => item.path === selectedRow);
  // The row the keys were on, and the rows around it: when it goes (another program deleted it), they go on from its place.
  const listView = [mini.context?.workspace, path, filter, query].join("\u0003");
  const keysAt = useRef<{ view: string; rows: typeof shown; index: number }>();
  useLayoutEffect(() => {
    if (selectedIndex >= 0) keysAt.current = { view: listView, rows: shown, index: selectedIndex };
    else if (keysAt.current?.view !== listView) keysAt.current = undefined;
  }, [listView, shown, selectedIndex]);
  /** Where the row that went would stand now, or -1. */
  const goneAt = (): number => {
    const was = keysAt.current;
    if (!was || was.view !== listView) return -1;
    const here = new Map(shown.map((item, index) => [item.path, index]));
    if (here.has(was.rows[was.index]?.path ?? "")) return -1;
    for (const next of was.rows.slice(was.index + 1)) { const at = here.get(next.path); if (at !== undefined) return at; }
    return shown.length;
  };
  // A row that had the keyboard and is gone leaves it to the list. Read before this render takes the row away.
  const keyRow = listRef.current?.contains(document.activeElement) && document.activeElement !== listRef.current ? document.activeElement : null;
  useLayoutEffect(() => { if (keyRow && !keyRow.isConnected && focusFell()) listRef.current?.focus({ preventScroll: true }); }, [shown]);
  const closePreview = () => guard(() => { previewRequest.current++; closeDiskReview(); setEdit(false); setAutoFile(null); setSelection(null); setPreview(null); setPreviewError(undefined); setSaveError(""); });
  const viewList = useViewList({
    views, folder: path, shown: shown as FileEntry[], drawn: !listLoading && (filter !== "pictures" || searching), list: listRef, at: selectedIndex, narrow, open: selection === autoFile ? null : selection, searching,
    into: async (folder) => guard(() => void enterFolder(folder)), out: () => goOut(parent(path), true), point: (target) => rowCursor(target),
    closePreview,
  });
  const focusedRow = (event: KeyboardEvent) => {
    const target = event.target instanceof Element ? event.target.closest('[role="option"], [role="treeitem"]') : null;
    return target && listRef.current?.contains(target) ? shown.find((_, index) => target.id === rowId(index)) : undefined;
  };
  /** The row a key acts on: the one that has focus, then the keyboard cursor, then the open file. */
  const listKeyRow = (event: KeyboardEvent) => {
    const cursor = pointedPath(keyboardRowNow.current);
    return focusedRow(event)?.path ?? (cursor === undefined ? selection : cursor);
  };
  const rowCursor = (path: string) => pointAtRow({ rows: shown, path, folderScope: searching ? undefined : renderedListing?.cursorScope, filter });
  // A folder just made here: once the list shows it, its row has the keyboard, so Enter goes in.
  useLayoutEffect(() => {
    const made = pointWhenListed.current;
    if (!made || !shownPaths.includes(made)) return;
    pointWhenListed.current = undefined;
    rowCursor(made);
    listRef.current?.focus({ preventScroll: true });
    showRow(shownPaths.indexOf(made));
  }, [shownPaths]);
  useLayoutEffect(() => {
    const from = cameFrom.current;
    if (!from || !shownPaths.includes(from.path)) return;
    cameFrom.current = undefined;
    rowCursor(from.path);
    if (from.keys) listRef.current?.focus({ preventScroll: true });
    showRow(shownPaths.indexOf(from.path));
  }, [shownPaths]);
  const pickRows = useMemo(() => shown.map(asPick), [shown]);
  const runOnHost = { send: (req: Parameters<typeof mini.intents.send>[0]) => mini.intents.send(req), failed: (text: string) => mini.ui.toastError(text) };
  const picking = usePicking({
    folder: path, workspace: itemWorkspace, view: JSON.stringify([filter, query]), shown: pickRows,
    available: itemsAvailable, run: runItem, holdsDraft, guard, refuse: setError, copy: copyText,
    saving: (target) => !!writingFile.current && !!selectionRef.current && (selectionRef.current === target || selectionRef.current.startsWith(`${target}/`)),
    follow: (from, to) => { story.follow(from, to); followItem(from, to, true); },
    // The open folder may have gone with the job (an Undo takes back the folder it made): then the one the view is on its way to is read.
    finished: () => { story.settled(); void loadFolder(leavingFor.current ?? pathRef.current, true, leavingFor.current === undefined); void loadBookmarks(true); if (searching) setSearchAttempt((n) => n + 1); },
    did: (id) => undoLast.did({ kind: "job", id }), undone: undoLast.jobGone,
    focusList: () => listRef.current?.focus({ preventScroll: true }), compare: comparing.pair, ready: sendReady.picked, share: shelf.many, papers: papers.fromPicks, project: (items) => [...look.pickRows(items), ...toProject(items), ...across(items)], pages: pdfPages.fromPicks, table: filesTable.fromPicks, smaller: smallPdf.fromPicks, mark: flags.many, collect: collections.many, runOn: (rows) => runOnPicked(rows, runOnHost),
  });
  undoJob.current = picking.undoJob;
  const two = useTwoFolders({ // Two folders side by side (twofolders/)
    folder: path, workspace: itemWorkspace, narrow, jobs: picking.jobs, available: itemsAvailable, guard, show: (target, kind) => { start.leave(); showItem(target, kind); }, compareTwo: comparing.pair, keys: () => setKeysOpen(true),
  });
  leaveTwo.current = two.leave;
  const carry = useCarry({ shown, picked: picking.active ? picking.has : undefined, open: preview && openedWorkspace.current === mini.context?.workspace ? selection : null, workspace: itemWorkspace }); // Drag a file into another app (Labs: drag/)
  const across = useAcross({ workspace: itemWorkspace, jobs: picking.jobs, available: itemsAvailable }); // Copy to another workspace (Labs: across/)
  const zips = useZip({ // Look inside a zip (Labs: zip/)
    folder: path, workspace: itemWorkspace, entries, jobs: picking.jobs, available: itemsAvailable, holdsDraft, guard, copy: copyText, trash: trashItem, covered: narrow && !showPreview,
    open: (to, kind) => guard(() => { setShowPreview(false); if (kind === "folder") void enterFolder(to); else { setAutoFile(null); void loadFolder(parent(to), true); void openFile(to, true); } }),
  });
  const make = useMake({ workspace: itemWorkspace, file: selection, words: (file) => file === selection ? rawText(preview) : undefined }); // Make something from a file (Labs: make/)
  const layouts = useLayouts({ // Start a folder the way you always do (Labs: layouts/)
    folder: path, workspace: itemWorkspace, jobs: picking.jobs, available: itemsAvailable, show: (to) => guard(() => showItem(to, "dir")),
    newFile: () => openFolderName("create"), newFolder: () => openFolderName("folder"),
  });
  // What stands in place of the list has its own files: quick look and details go by those, not by the rows behind it.
  const covered = start.open ? { spots: [], noPanel: true } : fresh.panel || finder.panel || ask.panel || flags.panel ? { spots: [] } : collections.panel ? { spots: collections.spots } : undefined;
  const look = useLook({ // Quick look and details (Labs: look/)
    cover: covered,
    workspace: itemWorkspace, folder: path, shown, picked: picking.active ? picking.has : undefined, cursor: selectedRow, file: (preview && openedWorkspace.current !== mini.context?.workspace) || changed.gone ? null : selection,
    open: (target, kind) => { const row = shown.find((item) => item.path === target); if (row) { pointAtRow(); selectEntry(row, narrow); } else guard(() => showItem(target, kind)); },
    point: (target) => { rowCursor(target); showRow(shownPaths.indexOf(target)); }, list: () => listRef.current, about: (file) => story.rows(file)[0],
  });
  const wayRows = useRef<readonly (typeof shown)[number][]>([]);
  const rowHost: RowMenuHost<(typeof shown)[number]> = {
    workspace: itemWorkspace, shown, point: rowCursor,
    rows: (entry) => {
      const copyRow: MoreRow = { key: "copy-path", label: "Copy path", icon: "copy", onSelect: () => void copyText(entry.path).then((ok) => { if (ok) mini.ui.toast("Copied the path"); else mini.ui.toastError("Files could not copy the path."); }) };
      if ("blocked" in entry && entry.blocked) return [[copyRow]];
      const busyNow = savingFile || renamingFile.current || itemPending;
      if ("gone" in entry) return [[{ key: "open", label: "Show what was in it", icon: "file", onSelect: () => { pointAtRow(); selectEntry(entry, narrow); } }, copyRow, ...changed.history(entry.path)]];
      return make.into([
        [{ key: "open", label: "Open", icon: fileIcon({ kind: entry.kind, name: entry.path }), onSelect: () => { pointAtRow(); selectEntry(entry, narrow); } }, ...look.rows(entry.path, entry.kind), ...(entry.kind === "dir" ? [] : [...tablesRow(entry.path), ...editorRow(entry.path)]), ...(entry.kind === "dir" ? [] : contactsRow(entry.path, () => entry.path === selectionRef.current && dirtyRef.current))],
        [{ key: "rename", label: "Rename", icon: "edit", shortcut: "F2", disabled: busyNow, onSelect: () => { if (itemsAvailable()) openNameDialog("rename", entry.path); } }, ...flags.rows(entry.path, entry.kind), ...collections.rows(entry.path, entry.kind), ...done.rows(entry.path, entry.kind),
          ...(entry.kind === "dir" ? [] : [...sendReady.rows(entry.path, entry.kind), ...papers.fileRows(entry.path), ...pdfPages.fileRows(entry.path), ...smallPdf.rows(entry.path, entry.kind), ...shelf.rows(entry.path)]), ...zips.rows(entry), ...layouts.rowsFor(entry), ...toProject([entry]), ...across([entry]),
          { key: "trash", label: "Move to Trash", icon: "trash", shortcut: isApplePlatform() ? formatShortcut("Mod+Backspace") : "Delete", disabled: busyNow, onSelect: () => trashItem(entry.path) }],
        // Last, what few people come for: the path, a recipe, the terminal.
        [copyRow, ...runOnRows(entry.kind === "dir" ? "folder" : "file", entry.path, runOnHost), terminalRow(entry.path, entry.kind)],
      ], entry.path, entry.kind);
    },
  };
  const rowMenu = useRowMenu(rowHost);
  const wayMenu = useRowMenu({ ...rowHost, shown: wayRows.current, point: () => {} }); // The folders beside the list (Labs: views/)
  collections.wire({ jobs: picking.jobs, available: itemsAvailable, picked: () => picking.active ? pickRows.filter((row) => picking.has(row.path)) : [], rows: (row) => rowHost.rows({ path: row.path, name: row.name, kind: row.kind, size: row.size, mtime: row.mtime, hidden: false, blocked: false }), ...(look.on ? { look } : {}) });
  const onBoards = useOnBoards(selection, itemWorkspace);
  const copies = useCopies({ folder: path, workspace: itemWorkspace, jobs: picking.jobs, available: itemsAvailable, holdsDraft, guard }); // Clear out copies (Labs: copies/)
  const rules = useRules({ // Folder rules (Labs: rules/)
    folder: path, workspace: itemWorkspace, noFolder: !!noFolder, drafts: () => selectionRef.current && (dirtyRef.current || fileTextComposing()) ? [selectionRef.current] : [], moved: (from, to) => followItem(from, to), refresh: refreshShownFolder,
    go: (to) => guard(() => { start.leave(); void enterFolder(to); }), list: () => listRef.current, atStart: start.open,
  });
  const tidy = useTidy({ folder: path, workspace: itemWorkspace, jobs: picking.jobs, available: itemsAvailable, holdsDraft, guard, send: runOnHost.send, list: () => listRef.current });
  openTidy.current = tidy.openFor;
  const belongs = useBelongs({ folder: path, workspace: itemWorkspace, jobs: picking.jobs, available: itemsAvailable, holdsDraft, guard });
  const photos = usePhotos({ folder: path, workspace: itemWorkspace, entries, jobs: picking.jobs, available: itemsAvailable, show: (target) => guard(() => showItem(target, "dir")) }); // Go through photos (Labs: photos/)
  const names = useNames({ folder: path, workspace: itemWorkspace, entries, jobs: picking.jobs, available: itemsAvailable }); // Names from what is inside (Labs: inside/)
  const toName = useToName();
  // Among icons the preview opens on a press or Enter, and follows the arrows from then on.
  const panelUp = !!(fresh.panel ?? finder.panel ?? ask.panel ?? flags.panel ?? collections.panel ?? done.panel), previewShut = views.wide && !panelUp && filter !== "changed" && (!selection || selection === autoFile || (!searching && parent(selection) !== path)) && !edit && !checkpointOpen, previewFollows = !previewShut;
  const clip = useClip({ // Copy, cut and paste files (clip/)
    folder: path, workspace: itemWorkspace, open: !noFolder && !folderGone && !two.view && !start.open && !panelUp,
    begin: picking.begin, add: adding.paste, focusList: () => listRef.current?.focus({ preventScroll: true }),
  });
  /** Rows that fit in the list, less the one that stays in sight. */
  const rowsInSight = () => Math.max(1, Math.floor((listRef.current?.clientHeight || 11 * ROW_SIZE.pitch) / ((listRef.current?.querySelector<HTMLElement>(".file-row")?.offsetHeight || ROW_SIZE.pitch - ROW_SIZE.gap) + ROW_SIZE.gap)) - 1);
  const onListKey = (event: KeyboardEvent) => {
    if (look.key(event, listKeyRow(event), event.target === filterRef.current)) return;
    if (picking.key(event, listKeyRow(event))) return;
    if (clip.key(event, () => {
      if (picking.active) return picking.chosen;
      const at = listKeyRow(event), entry = shown.find((item) => item.path === at);
      return entry && !("gone" in entry) && !("blocked" in entry && entry.blocked) ? [entry.path] : [];
    })) return;
    // The row menu's own Rename and Move to Trash, on the row the keys are on. Not from the filter, and not while several are picked.
    const doing = event.key === "F2" ? "rename" : event.key === "Delete" || (event.metaKey && event.key === "Backspace") ? "trash" : "";
    if (doing && event.target !== filterRef.current && !picking.active && !event.ctrlKey && !event.altKey && !event.shiftKey && (!event.metaKey || event.key === "Backspace")) {
      const path = listKeyRow(event), entry = shown.find((item) => item.path === path);
      event.preventDefault();
      if (!entry || "gone" in entry || event.repeat || ("blocked" in entry && entry.blocked) || !itemsAvailable()) return;
      rowCursor(entry.path);
      if (doing === "rename") { openNameDialog("rename", entry.path); renamedFromList.current = entry.path; return; }
      // The row goes with its focus: the keys stay in the list, on the next one.
      listRef.current?.focus({ preventScroll: true });
      if (!holdsDraft(entry.path)) rowCursor(rowAfter(shownPaths, entry.path) ?? entry.path);
      trashItem(entry.path);
      return;
    }
    // Out to the folder this one is in: Backspace, and the keys the file windows of Windows, Linux and the Mac have.
    if (event.target !== filterRef.current && path && !searching && !picking.active && !event.shiftKey && !event.isComposing &&
        ((event.key === "Backspace" && !event.altKey && !event.ctrlKey && !event.metaKey) || (event.key === "ArrowUp" && (isApplePlatform() ? event.metaKey && !event.altKey : event.altKey && !event.metaKey) && !event.ctrlKey))) {
      event.preventDefault();
      if (!event.repeat) goOut(parent(path), true);
      return;
    }
    // Modified keys belong to the browser, system or assistive technology, not to Files navigation.
    if (event.ctrlKey || event.altKey || event.metaKey || composingSearch.current || event.isComposing || event.keyCode === 229) return;
    const focused = focusedRow(event);
    const current = listKeyRow(event);
    // In the filter Home, End and Space edit the text. In the list Home and End jump to its ends (with Shift they pick up to there,
    // as Shift with an arrow does) and Space opens the row, unless picking has taken Space above.
    const typing = event.target === filterRef.current;
    const hop = viewList.key(event, current) || tree.key(event, current);
    if (hop === true) return;
    // Letters go to the next name that begins with them.
    const named = !typing && !hop && !event.defaultPrevented ? toName(event, shown.map((row) => basename(row.path)), shown.findIndex((item) => item.path === current)) : null;
    if (named !== null) {
      event.preventDefault();
      const row = shown[named];
      if (!row) return;
      rowCursor(row.path);
      if (!narrow && previewFollows && row.kind !== "dir" && !("blocked" in row && row.blocked)) selectEntry(row);
      if (focused) (listRef.current?.ownerDocument.getElementById(rowId(named)) ?? listRef.current)?.focus({ preventScroll: true });
      showRow(named);
      return;
    }
    // A screenful at a time, with the cursor along: scrolling alone left it behind, and the next arrow went back to it.
    const page = !typing && views.look !== "icons" && (event.key === "PageDown" || event.key === "PageUp") ? event.key === "PageDown" ? 1 : -1 : 0;
    if (hop || (page && (!event.shiftKey || picking.on)) || event.key === "ArrowDown" || event.key === "ArrowUp" || (!typing && (!event.shiftKey || picking.on) && (event.key === "Home" || event.key === "End"))) {
      event.preventDefault();
      const at = shown.findIndex(item => item.path === current), gone = at < 0 && !hop && event.key.startsWith("Arrow") ? goneAt() : -1;
      const index = gone >= 0 ? Math.max(0, Math.min(shown.length - 1, event.key === "ArrowUp" ? gone - 1 : gone)) : page ? Math.max(0, Math.min(shown.length - 1, Math.max(0, at) + page * rowsInSight())) : hop ? shown.findIndex(item => item.path === hop) : event.key === "ArrowUp" ? Math.max(0, at - 1) : listStep(event.key, at, shown.length) ?? 0;
      const row = shown[index];
      if (!row) return;
      pointAtRow({ rows: shown, path: row.path, folderScope: searching ? undefined : renderedListing?.cursorScope, filter });
      // A wide preview can follow the cursor; a narrow preview would hide the list before the user can keep exploring.
      if (!picking.extend(event, current, row.path) && !narrow && previewFollows && row.kind !== "dir" && !("blocked" in row && row.blocked)) selectEntry(row);
      // A row that is not drawn yet can't take the keyboard: the list keeps it, and names the row (aria-activedescendant).
      if (focused) (listRef.current?.ownerDocument.getElementById(rowId(index)) ?? listRef.current)?.focus({ preventScroll: true });
      showRow(index);
    } else if ((event.key === "Enter" || (event.key === " " && !typing)) && current) {
      const row = shown.find(item => item.path === current);
      if (row) { event.preventDefault(); selectEntry(row, narrow && !showPreview); }
    } else if (event.key === "Escape" && query) setQuery("");
    else if (event.key === "Escape" && narrow && showPreview) setShowPreview(false);
  };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (composingSearch.current || composingName.current || event.isComposing || event.keyCode === 229) return;
      // "/" jumps to the filter from anywhere in Files, except while typing in a field.
      if (event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.defaultPrevented &&
          !(event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])")) && canFind()) {
        event.preventDefault();
        void findFile();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "n" && !event.defaultPrevented && !rootRef.current?.querySelector('[aria-modal="true"]')) {
        event.preventDefault();
        if (!event.repeat) startFile.current();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "p") {
        if (event.defaultPrevented || !canFind()) return;
        event.preventDefault();
        void findFile();
      }
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "z") {
        // In a text field this chord is the editor's native Redo, not Files Rewind.
        if (event.defaultPrevented || (event.target instanceof Element && event.target.closest("input, textarea, [contenteditable]:not([contenteditable=false])"))) return;
        event.preventDefault();
        if (!event.repeat) openCheckpoints();
      }
      if (event.key === "Escape" && checkpointOpen) { closeCheckpoints(); return; }
      // Where the open file covers the list, Escape goes back to it. An edit, a field and whatever is open over the file keep the key.
      if (event.key === "Escape" && narrow && showPreview && !edit && !event.defaultPrevented && !event.repeat && !rootRef.current?.querySelector('[aria-modal="true"]') &&
          !(event.target instanceof Element && event.target.closest("input, textarea, select, [role=dialog], [role=menu], [contenteditable]:not([contenteditable=false])"))) { event.preventDefault(); backToFiles("list"); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [checkpointOpen, openCheckpoints, canFind, findFile, narrow, showPreview, edit, backToFiles]);

  /** Hand a PDF to whichever app opens PDFs (`open.file`, then `open.pdf`): the Reader. Files never names or requires it. */
  const openInReader = async (file: string, request: number, workspace: string | undefined) => {
    const current = () => mounted.current && request === previewRequest.current && workspace === mini.context?.workspace;
    if (!current()) return;
    const key = readerKey(file);
    if (readerFlights.current.has(key)) return;
    readerFlights.current.add(key);
    setReaderOpening(new Set(readerFlights.current));
    try {
      const outcome = await handOffPdf((req) => current()
        ? mini.intents.send(req)
        : Promise.resolve({ ok: false, handler: null, status: "cancelled" }), `${WORKSPACE}/${file}`);
      if (!current()) return;
      if (outcome === "unavailable") mini.ui.toast("Install Reader to read PDFs in Mini");
      else if (outcome === "unconfirmed") mini.ui.toastError("Couldn’t confirm the PDF opened. Check Reader before trying again.");
      else if (outcome === "pending") mini.ui.toast("Opening this PDF needs approval in Requests.");
      else if (outcome === "denied") mini.ui.toast("The request to open this PDF was declined.");
    } finally {
      readerFlights.current.delete(key);
      setReaderOpening(new Set(readerFlights.current));
    }
  };

  // One row in Mini's sidebar for the place this view shows (openPlaces.ts). A draft left from another workspace is not one here.
  const foreign = !!preview && openedWorkspace.current !== mini.context?.workspace;
  const goHome = () => {
    closeCheckpoints();
    setPicker(null);
    closeNameDialog();
    setEdit(false); setPreviewError(undefined); setShowPreview(false);
    settledListing.current = undefined;
    setEntries([]); setPath("");
    enterFolder("");
  };
  const places = useOpenPlaces(shownPlace({
    file: foreign || selection === autoFile || changed.gone ? null : selection, folder: path,
    settled: !busy && (!path || settledListing.current?.folder === path),
  }), {
    open: async (key) => {
      const place = placeOfKey(key), workspace = mini.context?.workspace;
      if (!place) return false;
      startNow.current.leave();
      if (!(await stillThere(place.path, api.list))) {
        mini.ui.toast(`${basename(place.path)} is no longer in this workspace.`);
        return false;
      }
      // The person went somewhere here while Files looked: that stays.
      if (!mounted.current || workspace !== mini.context?.workspace || places.shown() || dirtyRef.current || fileTextComposing()) return true;
      two.leave();
      if (place.kind === "folder") enterFolder(place.path);
      else { setAutoFile(null); void loadFolder(parent(place.path), true); void openFile(place.path, true); }
      return true;
    },
    close: () => {
      const held = dirtyRef.current || fileTextComposing();
      guard(goHome);
      return !held;
    },
    create: () => setShowPreview(false),
    holdsDraft: () => dirtyRef.current || fileTextComposing(),
  });
  placesNow.current = places;

  /** The save was held back only because the earlier version can't be kept: the person may save all the same. */
  const saveAnyway = selection && saveError === tooBigToKeep(basename(selection)) && <Button size="sm" disabled={savingFile} onClick={() => void saveEdit(renderedEditEpoch, false)}>Save anyway</Button>;
  const failCard = premended && saveFail && saveFail.text === saveError && saveFail.path === selection ? saveFail.card : null;
  const memoJsonTree = useMemo(
    () => (preview?.kind === "json" && !edit && preview.tree !== undefined ? jsonTree(preview.tree) : null),
    [preview?.kind, preview?.tree, edit],
  );
  /** The open file as it looks (previews/): a picture, or a page of Markdown. It draws its own line of facts; nothing while it is being edited. */
  const richPreview = () => {
    const other = foreign ? null : kinds.view(selection, preview, previewRequest.current, !narrow || showPreview, copyText);
    if (other) return other;
    if (edit || !preview || !selection) return null;
    if (preview.kind === "image") return <PictureView key={previewRequest.current} path={selection} size={preview.size} edit={pictureEdit.edit(selection)} />;
    // An empty one has no page to lay out: it says so, with the way to write in it, like any other empty file.
    if (preview.kind === "markdown" && (preview.size || preview.content)) return <PageView key={previewRequest.current} path={selection} text={preview.content ?? ""} size={preview.size}
      onTick={/^[0-9a-f]{16}$/.test(openedRevision ?? "") && preview.content === rawText(preview) ? (line, done) => void tickTask(line, done) : undefined}
      openFile={(file) => { if (openedWorkspace.current === mini.context?.workspace) void openFile(file); }} />;
    return null;
  };
  const renderPreview = () => {
    // In an empty folder there is nothing to select, so the preview does not ask for it.
    if (!selection) return folderNote.page || (!searching && folderConfirmed && entries.length === 0
      ? <EmptyPanel fill icon="eye" title="Nothing to preview yet" body="Add a file to this folder, then pick it to see it here." actions={folderNote.offer} />
      : searching && !finder.panel && !ask.panel && result?.rows && !shown.length ? <EmptyPanel fill icon="eye" title="Nothing to preview" body="No file fits what you typed." actions={folderNote.offer} />
      : <EmptyPanel fill icon="eye" title={ask.panel ? "Sources open here" : "Choose a file to preview"} body={ask.panel ? "Press a file under your question to see where it says so." : fresh.panel ? "Press a file in the list to see it here." : finder.panel ? "Press a file that fits to see it here." : "Select any file from the workspace list."} actions={folderNote.offer} />);
    if (previewError?.file === selection && previewError.request === previewRequest.current && previewError.workspace === mini.context?.workspace) {
      if (story.found) return story.found;
      const { file, workspace, request, message } = previewError;
      return <EmptyPanel fill kind="error" class="error-note" title={`Could not read ${basename(file)}`} body={message}
        action={{ label: "Retry preview", icon: "refresh", onClick: () => {
          if (mounted.current && workspace === mini.context?.workspace && request === previewRequest.current) void openFile(file, false, "retry");
        } }} />;
    }
    if (!preview) return <EmptyPanel fill kind="loading" title={`Reading ${basename(selection)}`} />;
    if (preview.kind === "pdf") {
      const request = previewRequest.current, workspace = openedWorkspace.current;
      return <EmptyPanel fill icon="file" title={basename(selection)} body={preview.summary} attrs={{ role: "group", "aria-label": "PDF document" }}
        action={{ label: "Open in Reader", icon: "reader", disabled: readerOpening.has(readerKey(selection)), onClick: () => void openInReader(selection, request, workspace) }} secondary={pdfPages.button(selection)} />;
    }
    if (tablesLab && isTableFile(selection, preview)) return <TableView key={previewRequest.current} path={selection} preview={preview} copy={copyText} onTable={setTableRead} find={find.begin} />;
    if (preview.kind === "binary" || preview.kind === "oversize") return <EmptyPanel fill icon={fileIcon({ kind: "file", name: selection })} title={basename(selection)} body={preview.summary} action={tablesRow(selection).map((r) => ({ label: r.label, icon: r.icon, onClick: r.onSelect }))[0]} />;
    if (!edit && preview.size === 0 && !preview.content && !preview.rows?.length) {
      const writable = rawText(preview) !== undefined && !noPage(selection);
      return <EmptyPanel fill icon={fileIcon({ kind: "file", name: selection })} title="This file is empty" body={writable ? "What you write in it shows here." : undefined}
        action={writable ? { label: "Write in it", icon: "edit", onClick: startEdit } : tablesRow(selection).map((r) => ({ label: r.label, icon: r.icon, onClick: r.onSelect }))[0]} />;
    }
    if (preview.kind === "csv") {
      const rows = preview.rows ?? [], figures = numberColumns(rows);
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
      return <section class="csv-wrap" aria-label="Table" tabIndex={0}><table>{preview.summary && <caption>{preview.summary}</caption>}<tbody>{rows.map((row, ri) => <tr key={ri}>{row.map((cell, ci) => ri === 0 ? <th key={ci} scope="col" class={figures.has(ci) ? "num" : undefined}>{cell}</th> : <td key={ci} class={figures.has(ci) ? "fig num" : FIGURE.test(cell) ? "fig" : undefined}>{cell}</td>)}</tr>)}</tbody></table></section>;
    }
    const content = edit ? draft : preview.kind === "html" ? preview.content ?? "" : preview.content ?? "";
    if (memoJsonTree) return <div class="json-tree" role="group" aria-label="JSON preview">{memoJsonTree}</div>;
    // Keep the browser's marked text until composition ends, even if a save receipt rerenders before the first input.
    return <div class="text-preview" {...(edit ? {} : { role: "region", "aria-label": "File text", tabIndex: 0 })}>{edit && preview.kind === "markdown" ? <WriteOutline text={draft} go={(line) => { const field = editText.current; if (field) { field.focus({ preventScroll: true }); writeAtLine(field, line); } }} /> : null}{edit ? <textarea ref={editText} aria-label={`Edit ${basename(selection)}`} value={fileTextComposing() ? editText.current?.value : draft}
        aria-keyshortcuts="Control+S Meta+S Escape"
        onKeyDown={e => {
          if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
          // Out of the text as Cancel is: at once while nothing changed, and never past edits that are not saved.
          if (e.key === "Escape") { e.preventDefault(); if (!e.repeat) cancelEdit(); return; }
          if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && (preview.kind === "markdown" || preview.kind === "text")) {
            const field = e.currentTarget, at = field.selectionStart, next = at === field.selectionEnd ? listEnter(field.value, at, preview.kind === "markdown") : null;
            if (next) { e.preventDefault(); typeInto(field, next.from, at, next.insert); }
            return;
          }
          if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "s") return;
          e.preventDefault();
          if (!e.repeat) void saveEdit();
        }}
        onInput={e => updateFileText(e.currentTarget.value)}
        onCompositionStart={e => { composingFile.current = e.currentTarget; setComposingInEditor(true); }}
        onCompositionEnd={e => {
          if (composingFile.current !== e.currentTarget) return;
          composingFile.current = null;
          setComposingInEditor(false);
          updateFileText(e.currentTarget.value);
        }} /> : <div class="numbered-code" role="group" aria-label="Code preview with line numbers"><NumberedCode text={content} /></div>}</div>;
  };

  const shell = inShell();
  const takenView = folderTakenView(taken, dirty || composingInEditor);
  const storageLine = storageTakenLine(taken);
  const openLibrary = () => { if (mounted.current) mini.ui.openView(libraryTarget()); };
  // Allow again: Mini's own card, with why. A yes clears the panel by itself (the host says so); a no is said in one line.
  const [askSays, setAskSays] = useState("");
  const [askingFolder, setAskingFolder] = useState(false);
  const askFolder = async () => {
    if (askingFolder) return;
    setAskingFolder(true); setAskSays("");
    const now = await mini.access.ask(FOLDER_CAP, { reason: "To show the files in this workspace's folder, and save the changes you make to them" }).catch(() => undefined);
    if (!mounted.current) return;
    setAskingFolder(false);
    if (!now) setAskSays("Mini could not ask. Open Files' page in the Library to allow it.");
    else if (now.state === "once") setAskSays("Files needs the folder for as long as it shows it. Press Allow again and choose for how long.");
    else if (!now.ok) setAskSays(accessSays(now));
  };
  // The banner fold closes again once only one banner is left.
  useEffect(() => { if (bannerCount.current < 2) setBannersOpen(false); });
  if (takenView?.kind === "panel") {
    return <main class={`files no-folder${narrow ? " narrow" : ""}${shell ? " in-shell" : ""}`} ref={rootRef}>
      <EmptyPanel fill level={2} announce focusAction icon="lock" title={takenView.title} body={askSays || takenView.body}
        attrs={{ role: "region", "data-access-taken": "folder", "data-mini-region": "access-taken", "data-mini-region-label": "Access taken back" }}
        action={{ label: askingFolder ? "Waiting for your answer…" : "Allow again…", icon: "lock", onClick: () => void askFolder() }} secondary={{ label: "Open in Library", onClick: openLibrary }} />
      {shelf.layer}
    </main>;
  }
  if (noFolder) {
    const workspace = mini.context?.workspace;
    return <main class={`files no-folder${narrow ? " narrow" : ""}${shell ? " in-shell" : ""}`} ref={rootRef}>
      <EmptyPanel fill level={2} announce focusAction icon="folder" title={noFolder.title} body={noFolder.body}
        attrs={{ role: "region", "data-no-folder": noFolder.kind, "data-mini-region": "no-folder", "data-mini-region-label": "No folder" }}
        action={noFolder.canChoose && workspace ? { label: noFolder.verb, icon: "folder", onClick: () => {
          if (mounted.current && mini.context?.workspace === workspace && noFolderRef.current === noFolder) mini.ui.openView(chooseFolderTarget(workspace));
        } } : undefined}
        secondary={shelf.folderRows.map((r) => ({ label: r.sub ? `${r.label} (${r.sub})` : r.label, icon: r.icon, onClick: r.onSelect }))[0]} />
      {shelf.layer}
    </main>;
  }
  const bookmarkReady = bookmarkRead.kind === "ready" && bookmarkRead.workspace === mini.context?.workspace;
  const folderRows: MoreRow[] = [
    { key: "new-folder", label: "New folder", icon: "plus", onSelect: () => openFolderName("folder") },
    { key: "add-files", label: "Add files…", icon: "upload", disabled: savingFile || renamingFile.current || itemPending, onSelect: adding.choose },
    { key: "checkpoints", label: "Open checkpoints", icon: "history", shortcut: formatShortcut("Mod+Shift+Z"), onSelect: openCheckpoints },
    { key: "bookmark", label: bookmarks.includes(path) ? "Remove folder bookmark" : "Bookmark this folder", icon: "bookmark", selected: bookmarks.includes(path), disabled: !canToggleFolderBookmark || bookmarkPending || !bookmarkReady, onSelect: () => void toggleBookmark() },
    ...(path ? [{ key: "rename-folder", label: "Rename folder", icon: "edit", disabled: savingFile || renamingFile.current, onSelect: () => openFolderName("rename") }] : []),
  ];
  // Saved folders are rows of the same menu: the first few show, the rest wait behind "More…".
  const bookmarkRows: MoreRow[] = bookmarkReady ? bookmarks.map((b) => ({ key: `bookmark:${b}`, label: b || "Workspace root", icon: "folder", selected: b === path, onSelect: () => void loadFolder(b) })) : [];
  // The Changed view has its own order, the last to change first, and is no tree.
  const inChanged = filter === "changed" && !searching;
  // The order is the list's own, and what stands in its place has one of its own or none. With folder views on, the button beside this
  // menu has it.
  const sortRows: MoreRow[] = inChanged || covered || views.on ? [] : SORT_CHOICES.map((by) => ({ key: `sort:${by}`, label: `Sort by ${by}`, selected: order.by === by, ...(order.by === by ? { sub: `${orderWords(order)}. Press again for ${orderWords({ by, back: !order.back }).replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}` } : {}), onSelect: () => chooseSort(by) }));
  // The menu stays about ten rows: two of the tools show, the ones that apply to this folder first, and the rest wait behind “More…”.
  const freshRows = under(ABOUT_IT, fresh.rows);
  const tools = [...(fresh.any ? freshRows : []), ...photos.rows, ...finder.rows, ...under(MAKE_KEEP, [...filesTable.rows, ...layouts.rows, ...sendReady.folderRows, ...papers.rows]), ...under(ABOUT_IT, ask.rows), ...under(TIDY_UP, [...names.rows, ...copies.rows]), ...under(ABOUT_IT, [...space.rows, ...overTime.rows]), ...under(MAKE_KEEP, [...zips.folderRows, ...keeping.rows]), ...(fresh.any ? [] : freshRows)];
  const trashRows: MoreRow[] = [...flags.folderRows, ...collections.folderRows, ...done.folderRows, ...shelf.folderRows, ...tools.slice(0, 2), { key: "trash", label: "Open Trash", icon: "trash", onSelect: openTrash }];
  // What is done to the open folder itself waits behind "More…", ahead of the bookmarks that did not fit.
  const itemBusy = savingFile || renamingFile.current || itemPending;
  const folderItemRows: MoreRow[] = path ? under(THE_FOLDER, [
    ...flags.rows(path, "dir", "button"), ...collections.rows(path, "dir"), ...done.rows(path, "dir").map((row) => ({ ...row, label: "History of this folder…" })), // "History" above is of all folders
    { key: "duplicate-folder", label: "Duplicate folder", icon: "copy", disabled: itemBusy, onSelect: () => duplicateItem(path) },
    { key: "copy-folder", label: "Copy folder to…", icon: "copy", disabled: itemBusy, onSelect: () => openPicker("Copy", path) },
    { key: "move-folder", label: "Move folder to…", icon: "move", disabled: itemBusy, onSelect: () => openPicker("Move", path) },
    ...toProject([{ path, kind: "dir" }]), ...across([{ path, kind: "dir" }]),
    { key: "trash-folder", label: "Move folder to Trash", icon: "trash", disabled: itemBusy, onSelect: () => trashItem(path) },
  ]) : [];
  const folderConfirmed = renderedListing?.entries === entries && !renderedListing.partial && renderedListing.workspace === mini.context?.workspace;
  // Two bookmarks show, or one where a second would make the menu longer than its budget.
  const treeRows = inChanged || start.open || views.look !== "list" || views.grouped ? [] : tree.menu, changedRows = inChanged ? changed.rows : [];
  const fixedRows = folderRows.length + treeRows.length + changedRows.length + sortRows.length + trashRows.length;
  const bookmarksShown = bookmarkRows.length > BOOKMARKS_SHOWN && fixedRows + BOOKMARKS_SHOWN + 1 > MENU_ROWS ? 1 : BOOKMARKS_SHOWN;
  const folderGroups = [changedRows, folderRows, treeRows, sortRows, trashRows, bookmarkRows.slice(0, bookmarksShown)];
  // Tidying is for every folder, so it waits behind "More…" and takes no room from what is used every day.
  const folderExtra = [{ key: "add-folder", label: "Add a folder…", icon: "upload", disabled: itemBusy, onSelect: adding.chooseFolder } satisfies MoreRow, ...two.rows, ...under(ABOUT_IT, [...(inChanged ? [] : changed.rows), ...(start.open ? [] : look.folderRows)]), ...under(TIDY_UP, [...tidy.rows, ...rules.rows, ...belongs.rows]), ...tools.slice(2),
    ...under(MAKE_KEEP, [...folderNote.rows, ...runOnRows("folder", path, runOnHost), ...make.rows(path, "dir", toTaskRows("folder", path, runOnHost))]), ...folderItemRows];
  const restOfBookmarks = bookmarkRows.slice(bookmarksShown);
  folderExtra.push(...(inGroups(folderExtra) ? under(BOOKMARKED, restOfBookmarks) : restOfBookmarks));
  folderExtra.push(...start.rows, { key: "keys", label: "Keyboard shortcuts", icon: "keyboard", onSelect: () => setKeysOpen(true) });
  // The terminal is for few people: it comes last.
  if (folderConfirmed) folderExtra.push(terminalRow(path, "dir"));
  const folderActions = <>{two.back}{!start.open && !panelUp && views.bar(usualOrder)}{layouts.plus ?? <IconButton icon="plus" label="New file" shortcut={formatShortcut("Mod+N")} onClick={() => openFolderName("create")} />}<MoreMenu label="More" menuLabel="Folder actions" groups={folderGroups} extra={folderExtra} icons={FOLDER_MENU_ICONS} news={shelf.news} /></>;
  const fileMenu = (file: string): { groups: MoreRow[][]; extra: MoreRow[] } => {
    const past = changed.history(file); // History of this file (Labs: changed/)
    if (changed.gone) return { groups: [past], extra: [] };
    const copyName: MoreRow = { key: "copy-name", label: "Copy file name", icon: "copy", onSelect: () => void copyText(basename(file)) };
    const duplicate: MoreRow = { key: "duplicate-file", label: "Duplicate", icon: "copy", disabled: itemBusy, onSelect: () => duplicateItem(file) };
    const compare = [...(foreign ? [] : [...start.fileRows(file), ...flags.rows(file, "file", "button"), ...collections.rows(file, "file"), ...done.rows(file, "file")]), ...story.rows(file), ...comparing.rows(file), ...sendReady.rows(file), ...papers.fileRows(file), ...pdfPages.fileRows(file), ...smallPdf.rows(file), ...shelf.rows(file)], unsaved = () => dirtyRef.current;
    // Where to go with the open file. Not for one left over from another workspace, or still being read.
    const go = foreign || !preview ? [] : [
      ...tablesRow(file),
      // An HTML page is shown without its marks, so its lines here are not the file's.
      ...editorRow(file, preview, () => preview.kind === "html" && !edit ? undefined : changed.line() ?? lineInView(previewBody.current), unsaved),
      ...askRow(file, () => edit ? currentDraft.current : rawText(preview), unsaved),
      ...(sendsPicture ? [{ key: "send-file", label: SEND_TO, icon: "send" as const, onSelect: () => void sendPicture(file) }] : []),
      ...(sendable ? [{ key: "send-file", label: SEND_TO, icon: "send" as const, onSelect: () => void sendFile(file) }] : []),
    ];
    const copyTo: MoreRow = { key: "copy-file", label: "Copy to…", icon: "copy", disabled: itemBusy, onSelect: () => openPicker("Copy", file) };
    const change = [
      { key: "move-file", label: "Move to…", icon: "move", disabled: itemBusy, onSelect: () => openPicker("Move", file) },
    ];
    const groups = (name: MoreRow[], twin: MoreRow[]): MoreRow[][] => [go, [
      ...pictureEdit.rows(file),
      ...(find.can ? [{ key: "find", label: "Find in this file", icon: "search" as const, shortcut: formatShortcut("Mod+F"), onSelect: find.open }] : []),
      ...name,
      { key: "rename-file", label: "Rename file", icon: "edit", disabled: savingFile || renamingFile.current, onSelect: renameFile },
      { key: "create-checkpoint", label: "Create checkpoint", icon: "plus", disabled: checkpointCreating, onSelect: () => void createCheckpoint() },
      ...compare,
    ], [...twin, ...change], [
      { key: "trash-file", label: "Move to Trash", icon: "trash", disabled: itemBusy, onSelect: () => trashItem(file) },
    ]];
    const along = carry.rows(file), alongIn = roomFor(along.length, groups([], []), true); // Add to an open app… (Labs: drag/), in sight while there is room
    if (alongIn) go.push(...along);
    // All of it while it fits; else the rarer ones wait behind "More…", the other way to copy too when "Send to…" is there.
    const project = foreign ? [] : toProject([{ path: file, kind: "file" }]);
    const all = groups([copyName], [duplicate, copyTo, ...project]);
    const run = [...(alongIn ? [] : along), ...(foreign ? [] : [...across([{ path: file, kind: "file" }]), ...onBoards.rows(file, unsaved()), ...contactsRow(file, unsaved)]), ...runOnRows("file", file, runOnHost), ...make.rows(file, "file", toTaskRows("file", file, runOnHost)), ...(makeApp && !foreign && preview ? makeAppRows({ path: file, preview, draft: edit ? currentDraft.current : undefined, table: tableRead }, runOnHost) : []), ...(foreign || !preview ? [] : [terminalRow(file, "file")])];
    if (roomFor(past.length, all, run.length > 0)) return { groups: [...all.slice(0, 1), past, ...all.slice(1)], extra: run };
    return sendable ? { groups: groups([], []), extra: [...project, ...past, copyName, duplicate, copyTo, ...run] } : { groups: groups([], [copyTo]), extra: [...project, ...past, copyName, duplicate, ...run] };
  };
  const crumbs = start.open ? <>{start.buttons}<span class="start-title">{start.title}</span></> : <>{start.buttons}{path && !(start.on && (narrow || views.on)) && <IconButton icon={start.on ? "up" : "left"} label="Go to parent folder" onClick={(e) => {
    // The button goes away at the workspace root; keep focus on the bar instead of dropping it to the page.
    const button = e.currentTarget as HTMLElement;
    if (!parent(path) && button.ownerDocument.activeElement === button) workspaceCrumb.current?.focus({ preventScroll: true });
    goBack();
  }} />}<nav aria-label="Breadcrumbs"> <button type="button" ref={workspaceCrumb} {...dragging.crumb("")} onClick={() => path ? goOut("") : void loadFolder("")}>Workspace</button>{path.split("/").filter(Boolean).map((part, index, all) => { const to = all.slice(0, index + 1).join("/"); return <span key={to} class="crumb"><span aria-hidden="true">/</span><button type="button" {...dragging.crumb(to)} onClick={() => to === path ? void loadFolder(to) : goOut(to)}>{part}</button></span>; })}</nav></>;
  const countUnconfirmed = searching ? result?.rows === undefined : !folderConfirmed || (showingRecent && !recentReady) || (inChanged && !git.rows);
  const count = countUnconfirmed || start.open ? null : <span class="location-count">{itemCount(views.whole(shown as FileEntry[]).length)}</span>;
  // For a screen reader (ListSaid): the folder that opened, or how many files a search found.
  const listNow = countUnconfirmed || listLoading || start.open ? "" : searching ? matchSummary(shown.length) || "No matches" : `${path ? basename(path) : "Workspace"}, ${shown.length ? itemCount(shown.length) : "empty"}`;
  const restoreNotice = closedRestoreNotice && closedRestoreNotice.path === selection && closedRestoreNotice.view === previewRequest.current &&
    closedRestoreNotice.workspace === mini.context?.workspace && closedRestoreNotice.visit === workspaceVisit.current &&
    <Banner class="error-note" tone="danger" role="alert" dismissLabel="Dismiss restore message"
      onDismiss={() => setClosedRestoreNotice(undefined)}>{closedRestoreNotice.text}</Banner>;
  const bookmarkWords = bookmarkRead.kind === "error" && bookmarkRead.unconfirmed ? "Bookmark change not confirmed. Check the saved list before changing it again." : "Saved folder bookmarks could not be loaded.";
  const recentWords = "Saved recent files could not be loaded.";
  // One banner at a time, most urgent first; the rest wait behind a quiet "{n} more" that opens them in place.
  const banners = ([
    { key: "taken", said: takenView && `${takenView.title}. ${takenView.body}`, node: takenView && <Banner class="access-taken" tone="warn" role="status" icon="lock" title={`${takenView.title}.`} attrs={{ "data-access-taken": "folder" }} action={<Button size="sm" onClick={openLibrary}>Open in Library</Button>}>{takenView.body}</Banner> },
    { key: "unreadable", said: unreadableFolder?.message, node: unreadableFolder && <Banner class="error-note" tone="danger"
          action={<>{unreadableFolder.gone && bookmarkReady && bookmarks.includes(unreadableFolder.folder) && <Button size="sm" onClick={() => void dropBookmark(unreadableFolder.folder)}>Remove bookmark</Button>}<Button size="sm" onClick={(event) => {
            if (!mounted.current || folderFailureNow.current !== unreadableFolder
                || unreadableFolder.workspace !== mini.context?.workspace || folderListing.current) return;
            const sameFolder = unreadableFolder.folder === pathRef.current;
            const field = filterRef.current;
            // The focused Retry disappears as soon as the same-folder refresh begins.
            if (sameFolder && field?.ownerDocument.activeElement === event.currentTarget) field.focus({ preventScroll: true });
            // Re-reading the folder already on screen does not leave the current editor.
            void loadFolder(unreadableFolder.folder, sameFolder);
          }}>Retry folder</Button></>}>{unreadableFolder.message}</Banner> },
    { key: "error", said: error, node: error && <Banner class="error-note" tone="danger" dismissLabel="Dismiss message" onDismiss={() => setError("")}>{error}</Banner> },
    { key: "storage", said: storageLine, node: storageLine && <Banner class="access-taken" tone="warn" role="status" icon="lock" attrs={{ "data-access-taken": "storage" }} action={<Button size="sm" onClick={openLibrary}>Open in Library</Button>}>{storageLine}</Banner> },
    { key: "bookmarks", said: bookmarkWords, node: bookmarkRead.kind === "error" && bookmarkRead.workspace === mini.context?.workspace && <Banner tone="warn">
          {bookmarkWords} <Button size="sm" onClick={event => {
            const read = bookmarkReadNow.current;
            if (!mounted.current || read !== bookmarkRead || read.kind !== "error" || read.workspace !== mini.context?.workspace) return;
            const field = filterRef.current;
            if (field?.ownerDocument.activeElement === event.currentTarget) field.focus({ preventScroll: true });
            void loadBookmarks();
          }}>Retry bookmarks</Button>
        </Banner> },
    { key: "recent", said: recentWords, node: showingRecent && recentUnavailable && <Banner tone="warn">
          {recentWords} <Button size="sm" onClick={(event) => {
            const read = recentReadNow.current;
            if (!mounted.current || read !== recentRead || read.kind !== "error" || read.workspace !== mini.context?.workspace) return;
            const field = filterRef.current;
            // The Retry button disappears as soon as the read begins.
            if (field?.ownerDocument.activeElement === event.currentTarget) field.focus({ preventScroll: true });
            void loadRecent();
          }}>Retry recent files</Button>
        </Banner> },
  ] satisfies { key: string; said: string | false | null | undefined; node: ComponentChildren }[]).filter((b) => !!b.node);
  bannerCount.current = banners.length;
  const rich = zips.view(selection, preview) ?? richPreview();
  // The rows are on the page: not while they load, nor while the pictures stand in for them.
  const listDrawn = !listLoading && (filter !== "pictures" || searching);
  // The row the list names (aria-activedescendant) stays drawn wherever a long list is scrolled.
  const runs = inSight.long ? rowRuns(shown.length, inSight.from, inSight.to, [selectedIndex]) : [{ key: "in", skip: 0, from: 0, to: shown.length }];
  /** One row of the list, whichever view it stands in: what a press, a drag and a menu do is the same in all of them. */
  const icons = viewList.on && views.look === "icons", columnsOn = views.look === "columns" && !panelUp && !start.open && !noFolder && !folderGone;
  const drawRow = (entry: (typeof shown)[number], index: number) => {
    const name = entry.path.split("/").at(-1) || entry.path;
    const blocked = "blocked" in entry && entry.blocked;
    const gone = "gone" in entry;
    const mark = changed.mark(entry.path, entry.kind);
    const selected = selectedRow === entry.path;
    const dry = dryMark && !dryMark.ghost && dryMark.path === entry.path ? dryMark : null;
    // A search result says where it lives and, for a text match, the words around the match, on a quiet second line.
    const found = searching && "snippet" in entry && entry.snippet?.trim() ? around(entry.snippet, query) : null;
    const sub = searching ? found ? <span class="sub-found"><span>{parent(entry.path) || "Workspace"}</span><span> · {found.before}{found.hit && <mark>{found.hit}</mark>}{found.after}</span></span> : parent(entry.path) || "Workspace" : inChanged ? changed.where(entry as ChangedRow) || null : null;
    return <button type="button" key={entry.path} data-flip-key={entry.path} id={rowId(index)} role="option" tabIndex={-1} aria-posinset={inSight.long || viewList.on ? index + 1 : undefined} aria-setsize={inSight.long || viewList.on ? shown.length : undefined} {...(blocked || gone ? undefined : collections.drag(entry, carry.row(entry.path, picking.active ? undefined : dragging.row(entry.path))))} {...tree.item(entry.path)} aria-selected={picking.on ? picking.has(entry.path) : selected} aria-current={(picking.on || !selected) && selection === entry.path ? "true" : undefined} class={`file-row ${icons ? "tile " : ""}${selected ? "selected" : selection === entry.path ? "shown-now" : ""}${picking.on ? `${blocked || gone ? "" : " pickable"}${selected && pointed ? " at-cursor" : ""}${picking.has(entry.path) ? " picked" : ""}` : ""} ${blocked ? "blocked" : ""}${dry ? " dry-mark" : ""}${adding.over === entry.path || dragging.over === entry.path ? " add-over" : ""}${sub ? " with-sub" : ""}${gone ? " gone" : ""}${mark ? " marked" : ""}`} data-dry-row={dry ? "touched" : undefined} data-opening={dragging.opening === entry.path ? "" : undefined} onClick={(e) => { if (tree.press(e, entry.path)) { rowCursor(entry.path); return; } if (picking.press(e, asPick(entry), selectedRow)) { rowCursor(entry.path); return; } pointAtRow(); selectEntry(entry); }} title={blocked ? (entry as FileEntry).blockReason : fresh.title(entry.path)}>
      {icons ? <Tile item={entry as FileEntry} name={name} size={views.size} blocked={!!blocked} gone={gone} marks={<>{fresh.dot(entry.path) || rules.dot(entry.path)}{mark}{!gone && flags.row(entry.path)}{entry.kind === "dir" && flags.inside(entry.path)}</>} box={picking.on && !blocked && !gone && <PickBox picked={picking.has(entry.path)} />} words={blocked ? <Badge kind="warn">Blocked</Badge> : undefined} /> : <>
      {tree.arrow(entry.path)}
      {picking.on && !blocked && !gone && <PickBox picked={picking.has(entry.path)} />}
      <span class={`ficon tone-${blocked ? "blocked" : fileTone({ kind: entry.kind, name })}`} aria-hidden="true"><Icon name={blocked ? "lock" : fileIcon({ kind: entry.kind, name })} size={14}/>{fresh.dot(entry.path)}{rules.dot(entry.path)}</span>{sub ? <span class="file-text"><span class="file-name">{wholeEnd(name)}</span><span class="file-sub">{sub}</span></span> : <span class={`file-name${dry?.name ? " dry-old" : ""}`}>{wholeEnd(name)}</span>}{dry?.name && <span class="dry-name" aria-hidden="true">{dry.name}</span>}{fresh.words(entry.path)}{rules.words(entry.path)}{mark}{!gone && flags.row(entry.path)}{blocked ? <Badge kind="warn">Blocked</Badge> : entry.kind === "dir" ? tree.on ? <>{flags.inside(entry.path)}{tree.meta(entry.path)}</> : !mark && (flags.inside(entry.path) ?? (columnsOn ? null : <span class="row-meta">Folder</span>)) : <>{"mtime" in entry && relativeTime(entry.mtime) && <span class="row-meta row-date" title={`Changed ${new Date(entry.mtime as number).toLocaleString()}`}>{rowTime(entry.mtime)}</span>}{!inChanged && <span class="row-meta row-size" title={`${Number(entry.size).toLocaleString("en-US")} ${Number(entry.size) === 1 ? "byte" : "bytes"}`}>{formatBytes(entry.size)}</span>}</>}{columnsOn && entry.kind === "dir" && !blocked && <span class="views-more" aria-hidden="true"><Icon name="right" size={12} /></span>}</>}
    </button>;
  };
  // Folders in columns (Labs: views/): the way to this folder stands before the list, and what the folder under the cursor holds after it.
  const cursorDir = columnsOn && pointed && !edit && !checkpointOpen ? shown[selectedIndex] : undefined;
  const ahead = cursorDir?.kind === "dir" && !("blocked" in cursorDir && cursorDir.blocked) ? cursorDir.path : undefined;
  const viewsBody = panelUp ? "" : views.wide || (narrow && icons) ? ` views-with-icons${previewShut ? " views-alone" : ""}` : columnsOn ? ` views-with-columns${ahead !== undefined ? " views-ahead" : ""}` : "";
  const columnsHost: ColumnsHost = {
    folder: path, workspace: itemWorkspace, entries, orderOf: (folder) => views.orderOf(folder) ?? usualOrder, enter: (folder) => { if (folder !== path) guard(() => void enterFolder(folder)); }, toList: () => listRef.current?.focus({ preventScroll: true }),
    file: (file) => guard(() => { rowInSight(file); setAutoFile(null); showItem(file, "file"); }), drop: dragging.crumb, drag: dragging.row, sign: rules.dot, signWords: rules.words, marks: (entry) => entry.kind === "dir" ? (changed.mark(entry.path, "dir") ?? flags.inside(entry.path)) && <span class="views-dot" role="img" aria-label="Something in it is changed or marked" title="Something in it is changed or marked" /> : <>{changed.mark(entry.path, entry.kind)}{flags.row(entry.path)}</>,
    menu: (event, rows) => { wayRows.current = rows; wayMenu.onMenu(event); },
  };
  return <main class={`files${narrow ? " narrow" : ""}${shell ? " in-shell" : ""}`} ref={rootRef} onDragEnter={(e) => { dragging.onDragEnter(e); adding.on.onDragEnter(e); }} onDragLeave={(e) => { dragging.onDragLeave(e); adding.on.onDragLeave(e); }}
    onDragOver={(e) => { if (!dragging.onDragOver(e)) adding.on.onDragOver(e); }} onDrop={(e) => { if (!dragging.onDrop(e)) adding.on.onDrop(e); }}>
    {!start.open && <h1 class="sr-only">{path ? basename(path) : "Workspace files"}</h1>}
    <ListSaid about={searching ? `find:${query.trim()}` : `folder:${path}`} text={listNow} />
    {two.view ?? <>{shell
      // Hosted: one slim bar. The shell already shows the app's name and the open file, so only navigation and actions remain.
      ? <header class="toolbar unified" data-mini-region="toolbar" data-mini-region-label="Toolbar">{crumbs}<span class="toolbar-grow" />{count}{folderActions}</header>
      : <><header class="toolbar" data-mini-region="toolbar" data-mini-region-label="Toolbar"><div class="toolbar-grow" />{folderActions}</header>
        <div class="location" data-mini-region="location" data-mini-region-label="Location bar">{crumbs}<span class="location-spacer" />{count}</div></>}
    {start.page({
      newFile: () => openFolderName("create"), newFolder: () => openFolderName("folder"), addFiles: adding.choose, layout: layouts.rows[0], overTime: overTime.open,
      unbookmark: async (folder) => { const out = await api.removeBookmark(folder); if (readableBookmarks(out?.bookmarks)) setBookmarks(out.bookmarks); },
      marked: flags.folderRows[0] && (() => { start.leave(); flags.folderRows[0]?.onSelect(); }), fresh: fresh.rows[0] && (() => { start.leave(); fresh.rows[0]?.onSelect(); }),
      search: (asked) => { start.leave(); finder.again(asked); }, checkpoint: (file) => { start.leave(); setAutoFile(null); void loadFolder(parent(file), true); void openFile(file, true); setCheckpointOpen(true); void loadCheckpointList(file); },
      showIn: (at) => guard(() => { start.leave(); rowInSight(at); setQuery(""); setFilter("all"); setAutoFile(null); setShowPreview(false); void loadFolder(parent(at), true).then(() => listRef.current?.focus({ preventScroll: true })); }), ...(look.on ? { look } : {}), collections: collections.home, more: collections.rows, rules: rules.home,
    })}
    <div class={`browser-body${start.open ? " start-away" : ""}${viewsBody}`} data-mini-region="browser" data-mini-region-label="Browser">
      {fresh.panel ?? finder.panel ?? ask.panel ?? flags.panel ?? collections.panel ?? done.panel}
      {columnsOn && <Columns host={columnsHost} />}
      <section class={`file-column ${narrow && showPreview ? "hidden-narrow" : ""}`} aria-label="Workspace files" data-mini-region="file-column" data-mini-region-label="Files">
        <label class="search-row" data-mini-region="file-column/search" data-mini-region-label="Filter"><Icon name="search" size={14}/><input ref={filterRef} value={query} onInput={(e) => setQuery(e.currentTarget.value)}
          onCompositionStart={() => { composingSearch.current = true; setSearchComposing(true); }}
          onCompositionEnd={(e) => { composingSearch.current = false; setSearchComposing(false); setQuery(e.currentTarget.value); }}
          onKeyDown={onListKey} role="combobox" aria-autocomplete="list" aria-expanded={listDrawn} aria-controls={listDrawn ? `${listId}-list` : undefined} aria-activedescendant={!listDrawn || selectedIndex < 0 ? undefined : rowId(selectedIndex)} placeholder="Filter files" aria-label="Filter and search workspace files" aria-keyshortcuts="/"/>{!query && <span class="search-key" title={`Press / or ${formatShortcut("Mod+P")} to filter files`} aria-hidden="true"><Kbd>/</Kbd></span>}{query && <IconButton icon="x" size={13} label="Clear filter" onClick={() => { setQuery(""); filterRef.current?.focus({ preventScroll: true }); }} />}</label>
        <div class="quick-filters" role="group" aria-label="Quick filters" data-mini-region="file-column/filters" data-mini-region-label="Quick filters">{(["all", "files", "folders", "changed", "pictures", "recent", "blocked"] as Filter[]).filter((f) => filter === f || (f === "changed" ? git.here.length > 0 : f === "pictures" ? hasPictures : f === "recent" ? recentCount > 0 || recentUnavailable : f === "blocked" ? blockedCount > 0 : true)).map((f) => <Chip key={f} pressed={filter === f} onClick={() => { setFilter(f); if (f !== "all" && f !== "files" && f !== "folders") setQuery(""); }}>{f === "all" ? "All" : f[0]!.toUpperCase() + f.slice(1)}{f === "changed" && git.here.length > 0 && <span class="git-count">{git.here.length.toLocaleString("en-US")}</span>}</Chip>)}</div>
        {!path && !searching && <ProjectTray workspace={mini.context?.workspace} home={folderConfirmed ? entries : undefined} selection={foreign ? null : selection} onOpen={openPaper} />}
        {(bannersOpen ? banners : banners.slice(0, 1)).map((b) => <Fragment key={b.key}>{b.node}</Fragment>)}
        {/* What waits behind "{n} more" is not on the page, so nothing told a screen reader that it came. */}
        <span class="sr-only" role="status">{bannersOpen ? "" : banners.slice(1).map((b) => b.said).join(" ")}</span>
        {banners.length > 1 && <button type="button" class="banner-more" aria-expanded={bannersOpen} onClick={() => setBannersOpen((v) => !v)}>{bannersOpen ? "Show fewer" : `${banners.length - 1} more`}</button>}
        {/* One line at a time: what the rules did just now says more than that files are new. */}
        {!listLoading && !searching && !inChanged && !picking.active && ((rules.news && rules.strip) || fresh.strip || rules.strip)}
        {listLoading ? <div class="loading"><Spinner/> {searching ? "Loading folder…" : "Loading workspace"}</div> : !listDrawn ? <PicturesGrid entries={shown as FileEntry[]} selection={selection} listRef={listRef} onOpen={(entry) => { pointAtRow(); selectEntry(entry, narrow); }} /> : <div class={`file-list mini-scroll-fade${picking.active ? " picking" : ""}${tree.on ? " tree" : ""}${viewList.class}`} style={viewList.style} id={`${listId}-list`} ref={listRef} onScroll={keepPlace} role="listbox" {...tree.box} aria-multiselectable={picking.on || undefined} aria-label="Files and folders" aria-activedescendant={selectedIndex < 0 ? undefined : rowId(selectedIndex)} data-mini-region="file-column/list" data-mini-region-label="File list" tabIndex={0} onContextMenu={rowMenu.onMenu} onKeyDown={(e) => { if (!rowMenu.onKey(e, listKeyRow(e))) onListKey(e); }}>
          {dryMark?.ghost && dryMark.name && <div class="file-row dry-ghost" aria-hidden="true" data-dry-row="new"><span class={`ficon tone-${fileTone({ kind: "file", name: dryMark.name })}`}><Icon name={fileIcon({ kind: "file", name: dryMark.name })} size={14}/></span><span class="file-name">{dryMark.name}</span><span class="row-meta">New</span></div>}
          {viewList.on ? viewList.body((index) => drawRow(shown[index]!, index)) : runs.flatMap((run, n) => [inSight.long && <div key={`skip:${run.key}`} aria-hidden="true" style={{ height: `${inSight.room(run.skip, n > 0)}px` }} />, ...shown.slice(run.from, run.to).map((entry, i) => drawRow(entry, run.from + i))])}
          {searching && !result && <p class="muted" role="status">{searchComposing ? "Finish typing to search." : "Searching files…"}</p>}
          {showingRecent && recentRead.kind === "loading" && <p class="muted" role="status">Checking saved recent files…</p>}
          {inChanged && !shown.length && changed.empty}
          {!shown.length && !inChanged && (searching || folderConfirmed) && (!unreadableFolder || searching) && (!showingRecent || recentReady) && (!searching || result?.rows !== undefined) &&
            <EmptyPanel size="compact" fill icon="folder"
              title={searching ? (result?.truncated ? "No matches in the files checked" : "No matches")
                : filter === "blocked" ? "No blocked files here" : showingRecent ? "No recent files in this folder"
                : emptyKindInNonemptyFolder ? `No visible ${filter} in this folder` : "Folder is empty"}
              body={searching ? (result?.truncated ? undefined : `Nothing ${path ? `in ${basename(path)}` : "here"} fits “${query.trim()}”. Try a shorter word.`)
                : emptyKindInNonemptyFolder || filter === "blocked" || showingRecent ? "Choose All to see the other items." : "Files you add to this folder show here."}
              action={searching && path ? { label: "Look in the whole workspace", icon: "search", onClick: searchEverywhere } : !searching && filter !== "blocked" && !showingRecent && !emptyKindInNonemptyFolder ? { label: "New file", icon: "plus", onClick: () => openFolderName("create") } : undefined}
              secondary={!searching && filter !== "blocked" && !showingRecent && !emptyKindInNonemptyFolder ? { label: "Add files", icon: "upload", onClick: adding.choose } : undefined} actions={searching ? finder.offer(query) : undefined} />}
        </div>}
        {tree.on && <span class="sr-only" role="status">{tree.said}</span>}
        {adding.progress && <div class="folder-summary add-progress"><span role="status">{adding.progress}</span><Button size="sm" onClick={() => { adding.stop(); listRef.current?.focus({ preventScroll: true }); }}>Stop</Button></div>}
        {picking.foot(!listLoading && shown.length > 0 && (!searching || !!result?.rows) && <p class="folder-summary" data-mini-region="file-column/summary" data-mini-region-label="Folder summary">{searching ? matchSummary(shown.length) : inChanged ? changed.summary : folderSummary(views.whole(shown as FileEntry[]))}</p>)}
        {searching && shelf.found(query)}
        {!listLoading && !searching && filter === "all" && !picking.active && (photos.offer ?? tidy.offer)}
        {searching && result?.truncated && <p class="muted" role="status">The search stopped before it had looked everywhere. Open a folder to search inside it.</p>}
        {searching && !result?.truncated && !!result?.nameOnly && <p class="folder-summary search-note">{nameOnlyWords(result.nameOnly)}</p>}
        {searching && result?.error && <div class="error-note">
          <p role="alert">{result.error}</p>
          <Button size="sm" onClick={(event) => {
            if (searchWorkspace !== mini.context?.workspace || folderListing.current === "foreground" || composingSearch.current || currentQuery.current !== queryState) return;
            const field = filterRef.current;
            if (field && field.ownerDocument.activeElement === event.currentTarget) field.focus({ preventScroll: true });
            setSearchResult(undefined);
            setSearchAttempt(searchAttempt + 1);
          }}>Retry search</Button>
        </div>}
      </section>
      {ahead !== undefined && <Ahead host={columnsHost} folder={ahead} />}
      <section ref={previewPane} tabIndex={-1} class={`preview-column ${narrow && !showPreview ? "hidden-narrow" : ""}`} aria-label="File preview" data-mini-region="preview" data-mini-region-label="Preview">
        <div class="preview-head" data-mini-region="preview/header" data-mini-region-label="Preview header">{narrow && <IconButton icon="left" label="Back to files" onClick={() => backToFiles("list")} />}<div class="preview-title"><span class="ficon" aria-hidden="true"><Icon name={selection ? fileIcon({ kind: "file", name: selection }) : "eye"} size={14}/></span><h2 title={selection || undefined}>{selection ? basename(selection) : "Preview"}</h2>{selection && <span class="preview-path" hidden={parent(selection) === path || !parent(selection) || undefined}>{parent(selection)}{parent(selection) && <span class="sr-only">/</span>}<span class="sr-only">{basename(selection)}</span></span>}{selection && <IconSwapButton key={pathCopyPreview} icon="copy" activeIcon="check" label="Copy path" activeLabel="Copied path" size={14} onClick={copyPath} />}</div><span class="toolbar-grow" />{!foreign && !changed.gone && look.buttons(selection)}{selection && rawText(preview) !== undefined && (edit || preview?.size !== 0 || !noPage(selection)) && <>{edit ? <><Button size="sm" onClick={cancelEdit}>Cancel</Button><Button size="sm" kind="primary" disabled={savingFile || renamingFile.current || !!pendingNav} title={`Save (${formatShortcut("Mod+S")})`} onClick={() => void saveEdit()}>{savingFile ? "Saving file…" : "Save file"}</Button></> : <Button size="sm" onClick={startEdit}>Edit</Button>}</>}{selection && <MoreMenu label={`More for ${basename(selection)}`} menuLabel="File actions" {...fileMenu(selection)} />}{views.wide && !panelUp && !edit && selection && <IconButton icon="x" label="Close the preview" shortcut="Escape" onClick={closePreview} />}</div>
        {!foreign && !changed.gone && flags.line(selection)}
        {!checkpointOpen && restoreNotice}
        {edit && saveError && (failCard ? <div class="files-save-fail" data-failure={failCard.kind}>
          <ErrorCard title={failCard.title} happened={failCard.happened} safe={failCard.safe} todo={failCard.todo} details={failCard.details} level={2} focusAction
            action={failCard.action === "retry" ? { label: "Try again", icon: "refresh", onClick: () => void saveEdit() }
              : failCard.action === "compare" ? { label: "Compare with disk", icon: "split", onClick: () => void compareWithDisk() }
              : failCard.action === "copy" && selection ? { label: "Save a copy", icon: "copy", onClick: () => openNameDialog("copy", selection) }
              : failCard.action === "copyText" ? { label: "Copy your edits", icon: "copy", onClick: () => {
                if (deferWhileComposing()) return;
                const opening = editOpening.current, revision = draftRevision.current;
                const preview = previewRequest.current, workspace = mini.context?.workspace;
                const current = () => mounted.current && !!opening && editOpening.current === opening &&
                  draftRevision.current === revision && previewRequest.current === preview &&
                  mini.context?.workspace === workspace && !fileTextComposing();
                void copyText(currentDraft.current, current).then((ok) => {
                  if (current()) mini.ui.toast(ok ? "Copied your edits." : "Files could not copy your edits.");
                });
              } }
              : undefined} />
          {saveAnyway && <p class="save-anyway"><span>If you save anyway, you can’t go back to how it was.</span>{saveAnyway}</p>}
        </div>
          : <Banner class="error-note" tone="danger" role="alert" dismissLabel="Dismiss save error" onDismiss={() => setSaveError("")}>{saveError}{saveAnyway}{!editsLeft && !saveAnyway && <Button size="sm" onClick={() => void compareWithDisk()}>Compare with disk</Button>}{selection && <Button size="sm" onClick={() => openNameDialog("copy", selection)}>Save a copy</Button>}</Banner>)}
        {preview && openGone === selection && !changed.gone && !editsLeft && <div class="preview-meta" role="status">This file is no longer in its folder. You see what it last said.</div>}
        {preview?.size !== undefined && !rich && !changed.pane && !["pdf", "binary", "oversize"].includes(preview.kind) && <div class="preview-meta">{previewFacts(preview)}{dirty && <span class="unsaved"> · Edits not saved yet{drafts.unkept && <span role="status">, and this device can’t keep them now. Save before you close the file.</span>}</span>}</div>}
        {make.line}
        {changed.pane}
        {find.bar}
        <div ref={previewBody} class={`preview-content${changed.covers ? " git-away" : ""}`} data-mini-region="preview/content" data-mini-region-label="Preview content">{rich ?? renderPreview()}</div>
        {narrow && showPreview && !edit && !changed.pane && <Through rows={shown as readonly (typeof shown)[number][]} open={selection} go={(row) => { pointAtRow(); selectEntry(row); }} />}
        {story.panel}
      </section>
      {look.panel}
    </div></>}
    {story.line}
    {look.layer}
    {adding.layer}
    {dragging.layer}
    {picking.layers}
    {rowMenu.layer}{wayMenu.layer}
    {space.layer}{overTime.layer}
    {copies.layer}
    {comparing.layer}{shelf.layer}{pictureEdit.layer}
    {changed.layer}
    {tidy.layer}
    {rules.layer}
      {belongs.layer}
    {photos.layer}{names.layer}{papers.layer}{pdfPages.layer}{make.layer}{filesTable.layer}{flags.layer}{collections.layer}{layouts.layer}{start.layer}
    {sendReady.layer(picking.jobs)}{smallPdf.layer(picking.jobs)}
    {keeping.layer}
    {diskReview && <Dialog title="Compare with disk" sub="Read-only snapshot, up to 500 lines. Your draft and the version used for Save are unchanged." onClose={closeDiskReview} footer={<>
      {"retry" in diskReview && <Button onClick={() => {
        if (diskReview.retry === diskReviewRequest.current && openedWorkspace.current === mini.context?.workspace) void compareWithDisk();
      }}>Retry comparison</Button>}
      <Button onClick={closeDiskReview}>Close comparison</Button>
    </>}>
      {"pending" in diskReview ? <p role="status">Reading the current file…</p> : <>
        {diskReview.draftMatched && <p role="status">The file on disk matched your draft when checked.</p>}
        <div class="diff-panel"><pre aria-label="Disk comparison" aria-live="polite" tabIndex={0}><DiffLines text={diskShown} /></pre></div>
      </>}
    </Dialog>}
    {pendingNav && <Dialog title="Save your changes?" sub={`${selection ? `The edits to ${basename(selection)}` : "Your edits"} are lost if you leave without saving.`} onClose={() => setPendingNav(null)} footer={<><Button onClick={() => setPendingNav(null)}>Keep editing</Button><Button kind="danger" onClick={discardAndGo}>Discard changes</Button><Button kind="primary" disabled={savingFile} onClick={() => void saveAndGo()}>Save</Button></>} />}
    {nameDialog && <Dialog title={nameDialog.mode === "copy" ? "Save a copy" : nameDialog.mode === "create" ? "New file" : nameDialog.mode === "folder" ? "New folder" : `Rename ${nameDialog.target.split("/").at(-1)}`} sub={nameDialog.mode === "copy" ? editsLeft ? "Your edits go into a new file in the same folder." : "Create a separate file in the same folder. Your current edit stays open." : nameDialog.mode === "create" || nameDialog.mode === "folder" ? nameDialog.target ? `In ${nameDialog.target}.` : "In your workspace folder." : "Enter a new name; it stays in the same folder."} onClose={closeNameDialog} canEscape={() => !composingName.current} footer={<><Button disabled={namePending} onClick={closeNameDialog}>Cancel</Button><Button kind="primary" disabled={namePending} onClick={() => void submitName(checkingCopy)}>{nameDialog.mode === "copy" ? checkingCopy ? "Check copy" : "Create copy" : nameDialog.mode === "create" ? "Create file" : nameDialog.mode === "folder" ? "Create folder" : "Rename"}</Button></>}><input class="name-input" aria-label="Name" placeholder={nameDialog.mode === "create" ? "Name, like list.txt" : nameDialog.mode === "folder" ? "Folder name" : undefined} value={nameValue} ref={nameRef} readOnly={namePending} onCompositionStart={() => { composingName.current = true; }} onCompositionEnd={(e) => { composingName.current = false; if (!submittingName.current) { setNameValue(e.currentTarget.value); setNameError(""); setCopyMatched(false); } }} onInput={(e) => { if (!submittingName.current) { setNameValue(e.currentTarget.value); setNameError(""); setCopyMatched(false); } }} onKeyDown={(e) => { if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); if (!e.repeat) void submitName(checkingCopy); } }} /><div role="status">{endingLost && !namePending && <p class="name-ending">Without “{endingLost}”, Mini may not know how to open it.<Button size="sm" onClick={() => { setNameValue(withEnding(nameValue, endingLost)); nameRef.current?.focus(); }}>Keep {endingLost}</Button></p>}</div>{namePending && <p class="muted" role="status">{checkingCopy ? "Checking the copy…" : "Waiting for Files to confirm…"}</p>}{copyMatched && <p role="status">The checked copy matches the text you submitted.</p>}{nameError && <div class="error-note" role="alert"><Icon name="warn" size={13} />{nameError}</div>}</Dialog>}
    {checkpointOpen && <Sheet title="Checkpoints" sub={selection ? basename(selection) : "All files"} onClose={closeCheckpoints} footer={selection ? <Button kind="primary" icon="plus" disabled={checkpointCreating} onClick={() => {
      if (reviewedCheckpointList === checkpointListRequest.current) void createCheckpoint();
    }}>Create checkpoint</Button> : undefined}>
      {restoreNotice}
      {timeline.length > 0 && <div class="rewind-wrap"><RewindScrubber items={timeline} value={inspectId} onChange={(id) => void inspectCheckpoint(id)} onRestore={askRestore} label={selection ? `Checkpoints of ${basename(selection)}` : "Workspace checkpoints"} restoreLabel="Restore" /></div>}
      <div ref={checkpointListFocus} class="checkpoint-list" role="region" aria-label="Saved checkpoints" tabIndex={-1}>{checkpointRows.length > 0 && <ul class="checkpoint-rows">{checkpointRows.map((cp) => <li key={cp.id} class={`checkpoint-card${inspectId === cp.id ? " inspected" : ""}`}><button type="button" class="checkpoint-main" aria-pressed={inspectId === cp.id} onClick={() => void inspectCheckpoint(cp.id)}><Icon name="history"/><span><strong>{checkpointNameShown(cp.label)}</strong><small>{selection ? "" : `${cp.path} · `}{formatBytes(cp.size)} · <span title={new Date(cp.createdAt).toLocaleString()}>{new Date(cp.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span></small></span></button><Button size="sm" class="checkpoint-restore" label={`Restore ${checkpointNameShown(cp.label)}, ${new Date(cp.createdAt).toLocaleString()}`} onClick={() => askRestore(cp.id)}>Restore</Button></li>)}</ul>}{checkpointList === "ready" && !checkpointRows.length && <EmptyPanel size="compact" icon="history" title="No checkpoints yet" body={selection ? "Files also saves one before each change." : "Choose a file to make one."} />}</div>
      {checkpointList === "loading" && <p role="status">Reading checkpoints…</p>}
      {typeof checkpointList === "object" && <div class="error-note">
        <p role="alert">{checkpointList.error}</p>
        <Button size="sm" onClick={event => {
          const { file, request, workspace, preview } = checkpointList;
          if (!mounted.current || request !== checkpointListRequest.current || workspace !== mini.context?.workspace ||
              (file && preview !== previewRequest.current)) return;
          const list = checkpointListFocus.current;
          // The focused error control disappears at the start of the read, not on its eventual result.
          if (list?.ownerDocument.activeElement === event.currentTarget) list?.focus({ preventScroll: true });
          void loadCheckpointList(file);
        }}>Retry checkpoints</Button>
      </div>}
      {comparisonPending?.request === diffRequest.current && currentCheckpointScope(comparisonPending) && <p role="status">Reading checkpoint comparison…</p>}
      {comparisonError && <p class="error-note" role="alert">{comparisonError}</p>}
      {diffText && <section class="diff-panel" aria-label="Checkpoint difference">
        <strong>Checkpoint comparison</strong>
        {checkpointComparison?.currentMissing && <p role="status">The current file was missing when Files checked.</p>}
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
        <pre tabIndex={0}><DiffLines text={diffShown} /></pre>
      </section>}
    </Sheet>}
    {keysOpen && <KeysDialog views={views.on} start={start.on} look={look.on} picks={picking.on} onClose={() => setKeysOpen(false)} />}
    {trashOpen && <TrashSheet onClose={() => setTrashOpen(false)} onRestored={refreshShownFolder} />}
    {picker && <FolderPicker verb={picker.verb} target={picker.target} start={parent(picker.target)} pending={itemPending} error={pickerError} onPick={pickFolder} onClose={() => setPicker(null)} />}
    {dryRun && <BarDryRunView run={dryRun} />}
    {restoreTarget && <Dialog title="Restore this checkpoint?" sub={restoreTarget.review.currentHash === null
      ? `${restoreTarget.checkpoint.path} is missing. Restoring will recreate it from this checkpoint.`
      : `${restoreTarget.checkpoint.path} will be replaced with the saved version. The current file will be checkpointed first.`} onClose={() => { if (!restoreFlight.current) setRestoreTarget(null); }} footer={<><Button disabled={restoring} onClick={() => setRestoreTarget(null)}>Cancel</Button><Button disabled={restoring} kind="danger" onClick={() => confirmRestore(restoreTarget)}>Restore file</Button></>}><p class="restore-copy">{restoreTarget.review.currentHash === null
      ? "Files won’t overwrite a file that appears after this comparison."
      : "Restore only if the current file still matches this comparison."}</p>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
      <div class="diff-panel bare"><pre aria-label="Reviewed checkpoint comparison" tabIndex={0}><DiffLines text={restoreShown} /></pre></div></Dialog>}
  </main>;
}
