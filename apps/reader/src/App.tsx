import type { ComponentChildren, ComponentType } from "preact";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { MAKE_APP_LABEL, makeAppRequest, mini, sourceView } from "@mini/sdk";
import { askForCards, MAKE_CARDS_LABEL } from "@mini/sdk/makeCards";
import { onBroughtFiles, type BroughtFile } from "@mini/sdk/broughtFile";
import { kinSourceOf } from "@mini/types";
import { progressLine, readFraction, timeLeft, wordsLeftByPage } from "./readingProgress";
import { Button, Dialog, EmptyState, Icon, inProjectFirst, inShell, Kbd, LinkButton, Sheet, Spinner, Toggle, useMakeApp, useProjectHere, ADD_TO_PROJECT, addToProject, useCanAddToProject, useLeaving, Waiting } from "@mini/kit";
import { activeContext, api, explain, sameWorkspace } from "./api";
import { BarDryRunView, useBarDryRun } from "./BarDryRun";
import { Appearance, Menu, FindAll, StudyPanel, FindPdf, Thumbnails } from "./later";
import { Bar, Sidebar } from "./Chrome";
import { RowGroups } from "./menuGroups";
import { cleanPrefs, DEFAULT_PREFS, effectiveMode, effectiveView, FONT_STEP, nextLineHeight, ZOOM_MAX, ZOOM_MIN, type DocRecord, type Prefs } from "./core";
import { makeHandlers } from "./handlers";
import { useKeepFocus } from "./keepFocus";
import { basename, isPdfPath, openTarget, placeTarget, requirePdfPath } from "./policy";
import { TAKE_NOTES } from "@mini/sdk/readingNote";
import { CompareRow } from "./notebook/readingTable";
import { useReadingNote } from "./notebook/useReadingNote";
import { PICTURE_SENT, pictureRequest, smallPicture } from "@mini/sdk/picture";
import { pagePicture } from "./view/pagePicture";
import { documentCapture, keptAboutView, passageSource, shareText, textWithWeb, upTo } from "./notesHandoff";
import { passageSeed, pdfSeed } from "./makeAppFrom";
import { cardsFromPassage, cardsFromPdf } from "./makeCardsFrom";
import { chapterAt, citation, searchModel, type SearchHit } from "./reading/queries";
import { RecentList, useRemoveRecent } from "./RecentList";
import { listPdfs, useFindAll, type FindAllApi } from "./findall/useFindAll";
import { ProjectShelf, type MarksList } from "./shelf/Shelf";
import { useKeepPages } from "./shelf/keep";
import { linkedPath, useLinkable } from "./linked";
import { markCurrent, Reflow, reflowPageAt, useReflowScroll } from "./Reflow";
import { ariaKeys, matchCommentKey, matchKey, shownKeys, type CommandId } from "./keys";
import { ReaderSession, type DocState } from "./session";
import { copyHeld, CopySourceError, libraryTarget } from "./accessTaken";
import { TakenNote } from "./Taken";
import { blockIdAt, blockOrdinal, DocRefs, placeSeams, readerCite, readerPlace, SEAM_CITE, SEAM_GONE, seamTarget, selectionSpot } from "./seams";
import { JumpBackButton, useJumpBack } from "./useJumpBack";
import { usePlaces } from "./usePlaces";
import { type SelectedPages, extendLine, pagesWords, selectedPages, selectionOn, selectParagraph, selectWholeWords, wordsToFind } from "./selectionPages";
import { arrivalQuote, useArrival } from "./useArrival";
import { dropLeftRow, useOpenPdfs } from "./useOpenPdfs";
import { bookmarkWords } from "./bookmarks";
import { BookmarkList, useBookmarks } from "./useBookmarks";
import { openRowId, shownPath, occupied } from "./openPdfs";
import { asksForSample, SAMPLE_NAME, SAMPLE_PATH } from "./sample/start";
import { useOwnView } from "./useOwnView";
import { useHoldPlace } from "./useHoldPlace";
import { useSpot } from "./useSpot";
import { useCarryView } from "./carryView";
import { useFolderPdfs } from "./sample/useFolderPdfs";
import { gravityLab } from "./placeLight";
import { useGravityPlace } from "./placePane";
import type { ActiveReview, EarlierRevisions, ProjectChoice, ReviewPanelProps } from "./ReviewPanel";
import { explainReview, fetchRevision, locate, pageTexts, ReviewClient, reviewTarget, verifiedRevisionBytes, type Note, type ReviewRef, type ReviewView, type RevisionPages } from "./review";
import { FollowStrip } from "./live/PeopleHere";
import { useFollowPerson } from "./live/useFollowPerson";
import { useLiveReview } from "./live/useLiveReview";
import { useReviewMarks } from "./reviewMarks/useReviewMarks";
import type { PdfDocument } from "./pdf";
import type { TaskDraft, TasksApi } from "./tasks/ReviewTasks";
import { makeFollower, type Follow, type FollowDeps } from "./view/follow";
import type { LinkTarget } from "./view/links";
import type { DrawnPage } from "./view/PageView";
import { PageScroller, type PageScrollerHandle, type ScrollerFind } from "./view/PageScroller";
import { selectedParagraphs } from "./view/copySelection";
import { keepDragToLine } from "./view/endOfText";
import { copyHtml } from "./view/copyText";
import { usePageFind } from "./view/usePageFind";
import { lazyPanel } from "./lazyPanel";
import { AloudRow, ReadAloud, useReadAloud, type AloudApi } from "./aloud/useReadAloud";
import { chapterTimes } from "./labs/chapterTime";
import { aloudFrom, chapterHere, type AloudChapter } from "./voiceHandoff";
import { FieldLight } from "./labs/FieldLight";
import { useReaderLabs } from "./labs/useReaderLabs";
import { usePaperTag } from "./paper/usePaperTag";
import { useCover } from "./cover/useCover";
import { useDraw } from "./draw/useDraw";
import { readable, useFill } from "./fill/useFill";
import { answerSelection, SEND_TO, sendTo } from "@mini/sdk/sendTo";
import { passageRequest } from "./sendTo";
import { withLines } from "./learn/known";
import { TASK_LINK_ICON, TASK_LINK_LABEL } from "@mini/sdk/taskLink";
import { toTask } from "./toTask";
import { useStudy, useStudyLab } from "./study/useStudy";
import { useAllStudies } from "./study/useAllStudies";
import { useStudyReading } from "./study/ReadingMarks";
import { readingExcerpt } from "./study/readingExcerpt";
import { arrivedFrom } from "./home/home";
import { useLibrary, type LibraryApi } from "./library/useLibrary";
import { LibraryWays } from "./library/Ways";
import { pagesShown, useReadingLog, wordsOn } from "./log/useReadingLog";
import { FolderList, type FolderLeft, type ListFolder } from "./home/FolderList";
import { useHome, workspacePathOf } from "./home/useHome";
import { useCite } from "./cite/useCite";
import { useWebPdf } from "./home/useWebPdf";
import { askedFromWeb, webAddress } from "./home/webPdf";
import { WebPdfCard } from "./home/WebPdfCard";
import { usePastedAddress } from "./home/usePastedAddress";
import { isFullPath } from "@mini/kit/src/workspacePath";
import { useShare } from "./study/useShare";
import { RefNext } from "./refs/RefNext";
import { useRefs } from "./refs/useRefs";
import { ExcerptChip, selectionEnd } from "./study/ExcerptChip";
import { recallMarks, useRecall } from "./study/useRecall";
import { RecallBar } from "./study/RecallBar";
import { useSharedReview } from "./live/useSharedReview";
import { useReviewWork } from "./reviewwork/seam";
import { useTeamReading, type TeamSpot } from "./team/ReadingMarks";
import { LAB_OFF, openTask, usePassOnLab, type PassApi } from "./passon/switch";
import { DATES_OFF, type DatesApi } from "./dates/switch";
import { useTeamScope, withTeam, type TeamApi } from "./team/seam";
import { openSitting, useReadToLab, withStop, type SittingApi } from "./sitting/seam";
import { useCutOutLab, withCut, type CutApi } from "./cutout/seam";
import { forgetToastActions, offerAction, toastPressed } from "./toastActions";
import { slipSelected, useEchoesLab, withEchoes, type EchoesApi } from "./echoes/switch";
import { useSaveCopy } from "./view/useSaveCopy";
import { dragLeft, useStageShown } from "./motion";
import { orderNotices } from "./notices";
import { usePrint } from "./view/usePrint";
import type { DocProperties } from "./view/docinfo";
import { isTeamWorkspace } from "@mini/types/workspace";
import { stepPage, type PageBox } from "./view/layout";
import { RenderQueue } from "./view/renderQueue";
import { rotated, spreadsAllowed, viewOf } from "./view/viewState";

const LibraryScreen = lazyPanel(() => import("./library/Library").then((m) => m.LibraryScreen));
const LogScreen = lazyPanel(() => import("./log/Log").then((m) => m.LogScreen));
const Presentation = lazyPanel(() => import("./view/Presentation").then((m) => m.Presentation));
const Stage = lazyPanel(() => import("./stage/Stage").then((m) => m.Stage));
const PrintDialog = lazyPanel(() => import("./view/PrintDialog").then((m) => m.PrintDialog));
const Properties = lazyPanel(() => import("./Properties").then((m) => m.Properties));
const Shortcuts = lazyPanel(() => import("./Shortcuts").then((m) => m.Shortcuts));
const LabPanels = lazyPanel(() => import("./labs/LabPanels").then((m) => m.LabPanels));
const RefsPanel = lazyPanel(() => import("./refs/RefsPanel").then((m) => m.RefsPanel));
const ImportRefs = lazyPanel(() => import("./refsfile/ImportRefs").then((m) => m.ImportRefs));
const PageTables = lazyPanel(() => import("./labs/PageTables").then((m) => m.PageTables));
const TableDialog = lazyPanel(() => import("./labs/TableDialog").then((m) => m.TableDialog));
const PageMarks = lazyPanel(() => import("./reviewMarks/PageMarks").then((m) => m.PageMarks));
const ReviewsHere = lazyPanel(() => import("./looks/ReviewsHere").then((m) => m.ReviewsHere));
const TeamMarks = lazyPanel(() => import("./team/TeamMarks").then((m) => m.TeamMarks));
const PassOn = lazyPanel(() => import("./passon/PassOn").then((m) => m.PassOn));
const KeptDates = lazyPanel(() => import("./dates/KeptDates").then((m) => m.KeptDates));
const Sitting = lazyPanel(() => import("./sitting/Sitting").then((m) => m.Sitting));
const Echoes = lazyPanel(() => import("./echoes/Echoes").then((m) => m.Echoes));
const CutOut = lazyPanel(() => import("./cutout/CutOut").then((m) => m.CutOut));
const ReviewTasks = lazyPanel(() => import("./tasks/ReviewTasks").then((m) => m.ReviewTasks));
const TermLayer = lazyPanel(() => import("./labs/TermLayer").then((m) => m.TermLayer));
const NO_SPOTS: readonly TeamSpot[] = [];
type ReviewTools = {
  source: "document" | "link";
  ownsDocument: () => boolean;
  context: ReturnType<typeof activeContext>;
  contextVisit: number;
  Panel?: ComponentType<ReviewPanelProps>;
  failed?: true;
};
let loadedReviewPanel: ReviewTools["Panel"];

const session = new ReaderSession();

type PageCue = Pick<DocState, "generation" | "page" | "pages">;
type TypedPdfPath = { generation: number; visit: number; context: NonNullable<ReturnType<typeof activeContext>>; text: string };
const cueMatches = (cue: PageCue, doc: DocState) => doc.status === "ready" &&
  cue.generation === doc.generation && cue.page === doc.page && cue.pages === doc.pages;

/** Re-render when the session changes. */
function useSession() {
  const [, tick] = useState(0);
  useEffect(() => session.subscribe(() => tick((n) => n + 1)), []);
  return session;
}

const selectionText = () => { try { return slipSelected() ? "" : String(window.getSelection() ?? ""); } catch { return ""; } };
/** The Reader's setting "Copy text as paragraphs": on unless the person turned it off. */
const paragraphsOn = () => { try { return (mini.settings as { copyParagraphs?: unknown } | undefined)?.copyParagraphs !== false; } catch { return true; } };
/** Read to the end and no text found: pictures of pages. A text that failed to read is not one. */
const isScan = (st: DocState) => st.textless && !st.textFailed;
/** Said where a search of one would answer "No matches", though the words are plain to see on the page. */
const SCAN_WORDS = "This PDF is a scan: its pages are pictures, so its words can’t be searched.";
const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** The Portal as the signed-in person, when this workspace has an account; null keeps Reader a plain PDF reader. */
function reviewClient(): ReviewClient | null {
  const account = (mini as { context?: { account?: string } }).context?.account;
  const portal = (mini as { portal?: ConstructorParameters<typeof ReviewClient>[0] }).portal;
  return account && portal ? new ReviewClient(portal, account) : null;
}

async function projectChoices(): Promise<ProjectChoice[]> {
  const account = (mini as { context?: { account?: string } }).context?.account;
  const portal = (mini as { portal?: ConstructorParameters<typeof ReviewClient>[0] }).portal;
  if (!account || !portal) return [];
  const me = await portal.request<{ orgs?: { name: string; workspaces?: { name: string; projects?: { id: string; name: string }[] }[] }[] }>(account, "GET", "/me");
  return (me?.orgs ?? []).flatMap((o) => (o.workspaces ?? []).flatMap((w) => (w.projects ?? []).map((p) => ({ projectId: p.id, label: `${p.name} · ${w.name} · ${o.name}` }))));
}

/** How many matches Find steps through in the reading view: in a long book a common word has to reach the page being read. */
const REFLOW_HITS = 2000;
/** The strip at the top of the pane that the toolbar and Find cover. */
const UNDER_BARS = 104;

export function App() {
  const s = useSession().state;
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [miniTheme, setMiniTheme] = useState<"light" | "dark">(mini.theme === "dark" ? "dark" : "light");
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const [chrome, setChrome] = useState(true);
  const [sidebar, setSidebar] = useState(false);
  const [tab, setTab] = useState<"outline" | "pages" | "results">("outline");
  const [findOpen, setFindOpen] = useState(false);
  /** Find opened the side panel for its results: closing Find closes it again. */
  const findBroughtSide = useRef(false);
  /** What the panel showed before Find turned it to its results: it shows that again once Find is closed. */
  const tabBeforeFind = useRef<"outline" | "pages">("outline"), tabNow = useRef(tab);
  tabNow.current = tab;
  // Presentation belongs to this document and this opening, even if the person exits and immediately tries again.
  const [presented, setPresented] = useState<{ generation: number; visit: number } | null>(null);
  const presentVisit = useRef(0);
  const [settledFind, setQuery] = useState("");
  const [popover, renderPopover] = useState<"" | "appearance" | "more" | "zoom">("");
  const menuVisit = useRef(0);
  const reviewedMenuVisit = menuVisit.current;
  const setPopover = (next: typeof popover) => { menuVisit.current++; renderPopover(next); };
  // The More menu's fold: shut each time the menu closes, and when opened it moves focus to its first row (Print).
  const [moreAll, setMoreAll] = useState(false);
  const moreFirst = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (popover !== "more") setMoreAll(false); }, [popover]);
  useEffect(() => { if (moreAll) moreFirst.current?.focus(); }, [moreAll]);
  // The bar's percent as PageScroller last measured it (box.scale / CSS_PER_PT), tagged with the document generation it was
  // measured in. Display only: the zoom itself lives in prefs.
  const [measuredZoom, setMeasuredZoom] = useState<{ gen: number; zoom: number } | null>(null);
  const recentRequest = useRef<{ context: ReturnType<typeof activeContext> } | null>(null);
  // Undefined documents mark a read still in progress; null is a settled unavailable read.
  const [recentRead, setRecent] = useState<{ request: NonNullable<typeof recentRequest.current>; documents?: DocRecord[] | null }>();
  const recentScopeCurrent = () => !!recentRead && recentRead.request === recentRequest.current && sameWorkspace(recentRead.request.context, activeContext());
  const currentRecent = () => recentScopeCurrent() && recentRead?.documents !== undefined;
  const recentLoading = recentScopeCurrent() && recentRead?.documents === undefined;
  const recent = currentRecent() ? recentRead?.documents ?? [] : [];
  const loadRecent = useCallback((context: ReturnType<typeof activeContext>) => {
    const request = { context };
    recentRequest.current = request;
    setRecent({ request });
    const finish = (documents: DocRecord[] | null) => {
      if (recentRequest.current === request && sameWorkspace(context, activeContext())) setRecent({ request, documents });
    };
    void api.library(undefined, context).then(result => {
      const documents = result?.documents;
      const readable = Array.isArray(documents) && documents.every(doc =>
        typeof doc?.path === "string" && !!doc.path && typeof doc.title === "string"
        && Number.isSafeInteger(doc.page) && Number.isSafeInteger(doc.pages) && doc.page >= 1 && doc.page <= doc.pages
        && Number.isFinite(doc.progress) && doc.progress >= 0 && doc.progress <= 1);
      finish(readable ? documents : null);
    }, () => finish(null));
  }, []);
  const retryRecent = currentRecent() && recentRead?.documents === null ? () => {
    if (!currentRecent()) return false;
    loadRecent(activeContext());
    return true;
  } : undefined;
  const [noticeEntry, setNoticeEntry] = useState<{ text: string; copyGeneration?: number; presentationGeneration?: number; printGeneration?: number; propertiesGeneration?: number; reviewRetry?: { generation: number; activate: () => void } }>();
  const noticeGeneration = noticeEntry?.copyGeneration ?? noticeEntry?.presentationGeneration ?? noticeEntry?.printGeneration ?? noticeEntry?.propertiesGeneration ?? noticeEntry?.reviewRetry?.generation;
  const notice = noticeGeneration !== undefined && noticeGeneration !== s.generation ? "" : noticeEntry?.text ?? "";
  const retryReview = notice ? noticeEntry?.reviewRetry?.activate : undefined;
  const setNotice = useCallback((text: string) => setNoticeEntry(text ? { text } : undefined), []);
  const agentPending = useRef<number>();
  const notesPending = useRef<number>();
  const [, paintHandoffs] = useState(0);
  const sendingToAgent = agentPending.current === s.generation;
  const savingToNotes = notesPending.current === s.generation;
  const [announce, setAnnounce] = useState<{ text: string; position?: PageCue }>();
  const [dragging, setDragging] = useState(false);
  const [reviewTools, paintReviewTools] = useState<ReviewTools>();
  const reviewToolsNow = useRef<ReviewTools>();
  const reviewToolsFallback = useRef<HTMLElement>(null);
  const reviewVisit = useRef(0);
  const commentsContextVisit = useRef(0);
  const typedOpening = useRef<TypedPdfPath>();
  const [returnedPath, setReturnedPath] = useState<TypedPdfPath & { focus: boolean }>();
  const [focusAfterClose, setFocusAfterClose] = useState<{ generation: number; visit: number }>();
  useEffect(() => {
    const { generation, status } = session.state;
    if (typedOpening.current && (typedOpening.current.generation !== generation || (status !== "loading" && status !== "error"))) {
      typedOpening.current = undefined;
    }
    setReturnedPath(path => path?.generation === generation ? path : undefined);
  }, [s.generation, s.status]);
  /** Properties belongs to this PDF and this particular opening. */
  const [propertiesFor, setPropertiesFor] = useState<{ generation: number; visit: number } | null>(null);
  const propertiesVisit = useRef(0);
  const [printFor, setPrintFor] = useState<{ generation: number; visit: number } | null>(null);
  const printVisit = useRef(0);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  /** What the sheet has read, tagged with the document (and page) it was read for, so an earlier one's never shows. */
  const [readProps, setReadProps] = useState<{ gen: number; visit: number; value: DocProperties | null } | null>(null);
  const [readSize, setReadSize] = useState<{ gen: number; page: number; value: { w: number; h: number } | null } | null>(null);
  const [review, setReview] = useState<(ActiveReview & { account?: string; workspace?: string; verifiedHash?: string; request: symbol; linkedNote?: ReviewRef }) | null>(null);
  const [, refreshReviewContext] = useState(0);
  const pendingReview = useRef<symbol | null>(null);
  // A prepared review is never a local file while the PDF becomes ready before its review record is applied.
  const earlierPdfGeneration = useRef<number>();
  /** The last text the person selected in the document (typing a comment moves focus and drops the live selection). */
  const [picked, setPicked] = useState<{ generation: number; page: number; text: string } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLElement | null>(null);
  /** The page view's scroller, while it is mounted. */
  const pagesHandle = useRef<PageScrollerHandle | null>(null);
  const studyRef = useRef<ReturnType<typeof useStudy> | null>(null);
  const arrivalRef = useRef<ReturnType<typeof useArrival> | null>(null);
  const openNotes = useRef<(() => void) | undefined>(undefined);
  const homeRef = useRef<ReturnType<typeof useHome> | null>(null);
  // Turn words into a task, event or card (Labs: the Reader's `labsPassOn`; passon/). Off, nothing of it is loaded.
  const passLab = usePassOnLab(), passOn = useRef(passLab);
  const [pass, setPass] = useState<PassApi | null>(null);
  const [passAsked, setPassAsked] = useState<{ id: string; n: number } | null>(null);
  // Keep a PDF's dates (Labs: the Reader's `labsKeepDates`; dates/): circled in the list of dates, and shown on the page and in Schedule.
  const [dates, setDates] = useState<DatesApi | null>(null), datesOn = useRef(false);
  const [dateAsked, setDateAsked] = useState<{ id: string; n: number } | null>(null);
  // Read to here (Labs: the Reader's `labsReadTo`; sitting/): a ribbon at the page the person will stop at. Off, nothing is loaded.
  const readTo = useReadToLab();
  const [sitting, setSitting] = useState<SittingApi | null>(null);
  // Cut out a figure (Labs: the Reader's `labsCutOut`; cutout/): scissors for the pages, and the pieces cut. Off, nothing is loaded.
  const cutLab = useCutOutLab();
  const [cut, setCut] = useState<CutApi | null>(null);
  const webPdfRef = useRef<ReturnType<typeof useWebPdf> | null>(null);
  const aloudRef = useRef<AloudApi | null>(null);
  // Where your notes quote this PDF (Labs: the Reader's `labsEchoes`; echoes/). Off, nothing of it is loaded and nothing asked.
  const echoesLab = useEchoesLab(), [echoes, setEchoes] = useState<EchoesApi | null>(null);
  const setPagesHandle = useCallback((h: PageScrollerHandle | null) => { pagesHandle.current = h; }, []);
  /** One render queue for the app's lifetime: the page view and the thumbnails now, print later. */
  const [queue] = useState(() => new RenderQueue());
  const findRef = useRef<HTMLInputElement>(null);
  const pageInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout>>();
  const blockTarget = useRef<string | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>();
  const initialPrefEdits = useRef<Partial<Prefs> | null>({});
  const pendingPrefEdits = useRef<Partial<Prefs>>({});
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  // What was chosen last, anywhere; the PDF on screen may be in a view of its own (useOwnView.ts).
  const lastPrefs = useRef(prefs);
  const ownView = useOwnView({ session, last: () => lastPrefs.current, show: (own) => {
    const next = { ...prefsRef.current, ...own };
    prefsRef.current = next;
    setPrefs(next);
  } });

  // Fill in and sign (Labs: the Reader's `labsFillSign`; fill/): a form is filled in on its pages, whatever view is kept.
  const fill = useFill({ session, pages: pagesHandle, say: (t) => say(t), tell: (t) => mini.ui.toast(t), problem: setNotice, focusPage: () => scroller.current?.focus({ preventScroll: true }),
    busy: !!notice || findOpen || !!presented }, s);
  // Cover details in a PDF (Labs: `labsCoverPdf`; cover/).
  const cover = useCover({ session, pages: pagesHandle, say: (t) => say(t), problem: setNotice, focusPage: () => scroller.current?.focus({ preventScroll: true }), narrow: width > 0 && width <= 760,
    makeWay: () => { if (findOpen) closeFind(); if (refs.open) refs.close(); study.setOpen(false); if (visibleReviewTools) closeReviewTools(visibleReviewTools); if (labs.panel) labs.close(); } }, s);
  // Draw on the pages (draw/): what was drawn shows with the pages; while drawing, the bar at their foot.
  const draw = useDraw({ session, pages: pagesHandle, say: (t) => say(t), problem: setNotice, focusPage: () => scroller.current?.focus({ preventScroll: true }), off: () => layers.current.presenting || fill.isOn() || cover.isOn() }, s, !!presented);
  const view = fill.on || cover.on || draw.on ? "page" : effectiveView(prefs.view, width, isScan(s));
  const reading = effectiveMode(prefs.mode, miniTheme);
  const model = s.model;
  /** The reading view may show a preview while a long book is still being read; search and the agent wait for the full model. */
  const reflowModel = model ?? s.preview;
  // Words still to read from each page on, once the whole text is in (a preview would undercount).
  const wordsLeft = useMemo(() => (model && !model.partial && model.pages.length === s.pages ? wordsLeftByPage(model.pages, s.pages) : null), [model, s.pages]);
  const readLine = progressLine(s.page, s.pages, timeLeft((wordsLeft?.[s.page - 1] ?? 0) * (sitting?.slower ?? 1)));
  const pageLabels = useMemo(() => reflowModel?.pages.map((page) => page.label) ?? null, [reflowModel]);
  const ready = s.status === "ready";
  const presenting = ready && presented?.generation === s.generation && view === "page";
  // The reading log (log/): how long, and which pages. On this device, and off once the person turns it off.
  const wordsHere = useMemo(() => wordsOn(wordsLeft), [wordsLeft]);
  useReadingLog({ s, here: session.inThisWorkspace(), words: wordsHere, away: presenting || cover.on,
    shown: pagesShown(s.page, s.pages, view === "page" && spreadsAllowed({ w: width, h: height }, presenting) ? prefs.spread : "none") });

  // ---- the Properties sheet ------------------------------------------------------------------------------------
  const propertiesOpen = ready && propertiesFor?.generation === s.generation;
  const metadataVisit = propertiesFor?.visit;
  const currentMetadata = readProps?.gen === s.generation && readProps.visit === metadataVisit ? readProps : null;
  const currentPageSize = readSize?.gen === s.generation && readSize.page === s.page ? readSize : null;
  // Answers stay with their exact open document (and page). Metadata refusal is distinct from a file with no metadata.
  useEffect(() => {
    if (!propertiesOpen || metadataVisit === undefined) return;
    const gen = s.generation, visit = metadataVisit;
    let live = true;
    session.properties().then((value) => { if (live) setReadProps({ gen, visit, value }); },
      (e: unknown) => { if (live && (e as Error | null)?.name !== "AbortError") setReadProps({ gen, visit, value: null }); });
    return () => { live = false; };
  }, [propertiesOpen, metadataVisit, s.generation]);
  useEffect(() => {
    if (!propertiesOpen) return;
    const gen = s.generation, page = s.page;
    let live = true;
    // A fresh measurement is pending; don’t carry an earlier failure into it.
    setReadSize((previous) => previous?.value === null ? null : previous);
    session.pageSize(page).then((value) => { if (live) setReadSize({ gen, page, value }); },
      (e: unknown) => { if (live && (e as Error | null)?.name !== "AbortError") setReadSize({ gen, page, value: null }); });
    return () => { live = false; };
  }, [propertiesOpen, s.generation, s.page]);
  // ---- the Print dialog --------------------------------------------------------------------------------------
  // Modal like the sheets; one at a time. Closing it stops any job in flight and clears the job's state.
  const printOpen = ready && printFor?.generation === s.generation;
  const retirePrint = useCallback(() => { printVisit.current++; layers.current.print = false; setPrintFor(null); }, []);
  const print = usePrint({ doc: session.doc, generation: s.generation, rotation: s.rotation, onDone: retirePrint });
  const closePrint = useCallback(() => { retirePrint(); print.cancel(); print.reset(); }, [retirePrint, print.cancel, print.reset]);
  const currentPrintOpening = () => !!printFor && layers.current.print && printFor.visit === printVisit.current
    && session.state.status === "ready" && printFor.generation === session.state.generation;
  const cancelPrintOpening = () => { if (currentPrintOpening()) closePrint(); };
  const closeProperties = useCallback(() => { propertiesVisit.current++; layers.current.properties = false; setPropertiesFor(null); }, []);
  const currentPropertiesOpening = () => propertiesFor && layers.current.properties && propertiesFor.visit === propertiesVisit.current
    && session.state.status === "ready" && propertiesFor.generation === session.state.generation;
  const cancelPropertiesOpening = () => { if (currentPropertiesOpening()) closeProperties(); };

  // ---- the Keyboard shortcuts sheet --------------------------------------------------------------------------
  // Modal as Properties is, and open with or without a document: opening or closing one leaves it open.
  const closeShortcuts = useCallback(() => { layers.current.shortcuts = false; setShortcutsOpen(false); }, []);

  // One sheet at a time (ruling 17c-l): the sheets have no scrim, so a mouse can reach the other sheet's menu item while one
  // is open. Opening either closes the other first, so there is never more than one aria-modal dialog or Escape target.
  const openProperties = () => {
    setPopover(""); closeShortcuts(); closePrint();
    setNoticeEntry(current => current?.propertiesGeneration !== undefined ? undefined : current);
    layers.current.properties = true;
    setPropertiesFor({ generation: session.state.generation, visit: ++propertiesVisit.current });
  };
  const openShortcuts = () => { setPopover(""); closeProperties(); closePrint(); layers.current.shortcuts = true; setShortcutsOpen(true); };

  const openPrint = () => {
    if (session.state.status !== "ready" || layers.current.print) return;
    setPopover(""); closeProperties(); closeShortcuts();
    setNoticeEntry(current => current?.printGeneration !== undefined ? undefined : current);
    layers.current.print = true; setPrintFor({ generation: session.state.generation, visit: ++printVisit.current });
  };

  // ---- Presentation ----------------------------------------------------------------------------------------
  // Entering closes the menus and the find bar; the sidebar keeps its state and is simply not drawn. On leaving, focus goes
  // back to the More button if the presentation was opened from it, otherwise to the stage, where the reader keeps it.
  const presentFrom = useRef<"more" | "key">("key");
  const present = (from: "more" | "key") => {
    const L = layers.current;
    if (session.state.status !== "ready" || ui.current.view() !== "page" || L.properties || L.shortcuts) return;
    L.popover = ""; setPopover("");
    L.findOpen = false; setFindOpen(false); setFindText("");
    setNoticeEntry((current) => current?.presentationGeneration !== undefined ? undefined : current);
    L.presenting = true; presentFrom.current = from;
    setPresented({ generation: session.state.generation, visit: ++presentVisit.current });
  };
  const leavePresenting = () => { presentVisit.current++; layers.current.presenting = false; setPresented(null); };
  useEffect(() => {
    layers.current.presenting = presenting;
    // The document closed, another opened, or the view changed under the presentation.
    if (!presenting && presented !== null) leavePresenting();
  }, [presenting, presented]);
  const wasPresenting = useRef(false);
  useEffect(() => {
    const was = wasPresenting.current;
    wasPresenting.current = presenting;
    if (!was || presenting) return;
    // The page view's scroller is a new one: it starts at the top unless it is told where the reader is, which is the page
    // the presenter reached. (A closed or replaced document has its own jump waiting, and this one is then a no-op.)
    if (session.state.status === "ready") pagesHandle.current?.scrollToPage(session.state.page);
    const more = presentFrom.current === "more" ? document.querySelector<HTMLElement>('button[aria-label="More"]') : null;
    (more ?? scroller.current)?.focus();
  }, [presenting]);

  // ---- Save a copy ------------------------------------------------------------------------------------------
  const copyVisit = commentsContextVisit.current;
  const copy = useSaveCopy({
    read: (opts) => session.bytes(opts), name: s.name, ranged: s.transfer === "ranged", generation: s.generation,
    canDownload: s.transfer === "ranged" ? () => commentsContextVisit.current === copyVisit && !session.folder.closed : undefined,
    onStarted: (name) => {
      setNoticeEntry(current => current?.copyGeneration === s.generation ? undefined : current);
      mini.ui.toast(`Download started: ${name}`);
    },
    onFailed: (error) => setNoticeEntry({
      text: session.folder.closed && session.state.transfer === "ranged" ? copyHeld()
        : error instanceof CopySourceError ? error.message : "Could not save a copy.",
      copyGeneration: s.generation,
    }),
  });
  const asItIsNow = <Button size="sm" onClick={() => { scroller.current?.focus({ preventScroll: true }); void session.reopen().catch((e) => setNotice(explain(e))); }}>Show it as it is now</Button>;
  const saveACopy = () => { setPopover(""); copy.start(); };

  // ---- preferences ------------------------------------------------------------------------------------------
  const flushPrefs = useCallback(() => {
    clearTimeout(saveTimer.current);
    const toSave = pendingPrefEdits.current;
    if (!Object.keys(toSave).length) return;
    pendingPrefEdits.current = {};
    void api.savePrefs(toSave).catch(() => {});
  }, []);

  /** Changes compose against the latest value (not the last render), so a held key or a fast double press never drops a step. */
  const change = useCallback((patch: Partial<Prefs> | ((p: Prefs) => Partial<Prefs>)) => {
    const base = prefsRef.current;
    const edits = typeof patch === "function" ? patch(base) : patch;
    const next = cleanPrefs(edits, base);
    const delta = Object.fromEntries((Object.keys(edits) as Array<keyof Prefs>).map(key => [key, next[key]]));
    prefsRef.current = next;
    lastPrefs.current = { ...lastPrefs.current, ...delta };
    setPrefs(next);
    ownView.changed(delta, next);
    if (initialPrefEdits.current) Object.assign(initialPrefEdits.current, delta);
    Object.assign(pendingPrefEdits.current, delta);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flushPrefs, 400);
  }, [flushPrefs]);

  // ---- chrome that gets out of the way while reading --------------------------------------------------------
  const reveal = useCallback((stay = false) => {
    setChrome(true);
    clearTimeout(hideTimer.current);
    if (!stay) hideTimer.current = setTimeout(() => {
      const root = rootRef.current;
      if (root && (root.querySelector(".lg:hover, .lg:focus-within, .side:focus-within") || root.querySelector(".pop"))) return reveal();
      setChrome(false);
    }, 3200);
  }, []);
  useEffect(() => { if (ready) reveal(); }, [ready, view]);

  // ---- boot: preferences, library, theme, size, params -------------------------------------------------------
  /** The pins (set below, every render): a hand-off that named its source tells them where the PDF came from. */
  const placesRef = useRef<ReturnType<typeof usePlaces> | null>(null);
  /** Living seams: session ids for the PDFs a copy or drag here came from (seams.ts), in this frame's memory only. */
  const docRefs = useRef(new DocRefs());
  // Living seams: a copy or drag names the PDF in front by its session id and the page (and paragraph) the selection
  // starts on, never the words or the path. Asked at each copy or drag start; a PDF with no workspace path names nothing.
  useEffect(() => placeSeams(() => {
    const st = session.state;
    if (st.status !== "ready" || !st.path) return null;
    let at: ReturnType<typeof selectionSpot> = null;
    try { at = selectionSpot(rootRef.current, window.getSelection()); } catch { at = null; }
    const page = at?.page ?? st.page;
    return readerPlace({ path: st.path, page, block: blockOrdinal(st.model ?? st.preview, at?.blockId, page) }, docRefs.current, activeContext());
  }), []);
  // Living seams (round seventy-two): on the person's press of "Quote into ..." the shell asks which paper and page a quote
  // from here comes from (`seam.cite { place }`), so it lands as "Deep-sea vents, p. 12" rather than "From Reader". Only
  // the shell sends it, only with the lab on; the answer is read from the PDF open here and nothing changes.
  // A PDF the person brought into Mini and chose Reader for (the shell's "Bring something in"): the same as picking it here.
  // References from Zotero and the like (refsfile/) open their own window, over whatever PDF is open.
  const takeBrought = useRef<(files: BroughtFile[]) => void>(() => {});
  useEffect(() => onBroughtFiles(mini, (files) => takeBrought.current(files)), []);
  const [refsFiles, setRefsFiles] = useState<BroughtFile[] | null>(null), [refsCame, setRefsCame] = useState(0);
  useEffect(() => mini.handle(SEAM_CITE, (input: unknown) => readerCite(input, docRefs.current, activeContext(), sameWorkspace, session.state)), []);
  useEffect(() => {
    let live = true;
    void api.prefs().then(({ prefs: stored }) => {
      if (!live) return;
      // Restore untouched settings without replacing preferences the person just changed.
      lastPrefs.current = cleanPrefs(initialPrefEdits.current, cleanPrefs(stored));
      const next = { ...lastPrefs.current, ...ownView.now() };
      initialPrefEdits.current = null;
      prefsRef.current = next;
      setPrefs(next);
    }).catch(() => { if (live) initialPrefEdits.current = null; });
    loadRecent(activeContext());
    const offTheme = mini.on("theme", (t) => setMiniTheme(t === "dark" ? "dark" : "light"));
    const offContext = mini.on("context", () => {
      // What it can touch: a word about the folder holds only in the workspace it was heard in.
      session.contextChanged();
      webPdfRef.current?.stop();
      commentsContextVisit.current++;
      typedOpening.current = undefined;
      setReturnedPath(undefined);
      refreshReviewContext(n => n + 1);
      const context = activeContext();
      if (!sameWorkspace(recentRequest.current?.context, context)) loadRecent(context);
    });
    let roRaf = 0;
    let nextW = 0, nextH = 0;
    const ro = new ResizeObserver(([e]) => {
      nextW = Math.round(e?.contentRect.width ?? 0);
      nextH = Math.round(e?.contentRect.height ?? 0);
      if (roRaf) return;
      roRaf = requestAnimationFrame(() => { roRaf = 0; setWidth(nextW); setHeight(nextH); });
    });
    if (rootRef.current) ro.observe(rootRef.current);
    const openParams = (p: unknown) => {
      if (asksForSample(p)) {
        const from = (p as { excerpt?: unknown }).excerpt;
        if (typeof from === "string" && /^x[a-z0-9]{10}$/.test(from)) studyRef.current?.arrive(SAMPLE_PATH, from);
        void openSample();
        return;
      }
      // Living seams (labs): "Go to where it came from" hands back the place a copy here was lifted from, `{ docRef, page }`.
      const back = seamTarget(p, docRefs.current, activeContext(), sameWorkspace);
      if (back === "gone") { mini.ui.toast?.(SEAM_GONE); return; }
      if (back) {
        // The paragraph is known only while that PDF is the one open here; otherwise the page is as close as it gets.
        const st = session.state;
        const id = st.path === back.path ? blockIdAt(st.model ?? st.preview, back.page, back.block) : undefined;
        if (id) blockTarget.current = id;
        void session.openPath(back.path, back.page).catch((e) => setNotice(explain(e)));
        return;
      }
      const ref = reviewTarget(p);
      if (ref) { void openReview(ref); return; }
      // Something the Reader gave another app, opened again from there: each tool answers for its own ids.
      if (openTask(p, {
        pass: (id) => { if (passOn.current) setPassAsked((was) => ({ id, n: (was?.n ?? 0) + 1 })); else mini.ui.toast(LAB_OFF); },
        date: (id) => { if (datesOn.current) setDateAsked((was) => ({ id, n: (was?.n ?? 0) + 1 })); else mini.ui.toast(DATES_OFF); },
        sit: (id) => {
          const visit = commentsContextVisit.current, { generation } = session.state;
          openSitting(id, () => live && visit === commentsContextVisit.current && session.state.generation === generation, (path) => session.openPath(path).catch((e) => setNotice(explain(e))));
        },
      })) return;
      const fromWeb = askedFromWeb(p, kinSourceOf(p)?.appId);
      if (fromWeb) { if (fromWeb.now) webPdfRef.current?.get(fromWeb.url); else webPdfRef.current?.ask(fromWeb.url); return; }
      const target = openTarget(p);
      if (!target.path) return;
      // The Browser and Terminal name a file by its full path on this computer: the same file, by its path in the workspace folder.
      if (isFullPath(target.path)) {
        const visit = commentsContextVisit.current, { generation } = session.state;
        const here = () => live && visit === commentsContextVisit.current && session.state.generation === generation;
        void workspacePathOf(target.path).then(async (path) => {
          if (!here()) return;
          // One the Browser saved to Downloads: a copy in the workspace is what the Reader can read.
          const kept = path ? { path } : await webPdfRef.current?.keep(target.path);
          if (!here() || !kept) return;
          if ("path" in kept) openParams(atPath(p, kept.path));
          else setNotice(kept.say);
        });
        return;
      }
      const place = placeTarget(p);
      if (place && placesRef.current) { void placesRef.current.arrive(place.path, place.more).catch((e) => setNotice(explain(e))); return; }
      // Study (Labs): Canvas's "Open in Reader" names the excerpt a node of the map came from; it is lit once the study is read.
      const ex = (p as { excerpt?: unknown } | null)?.excerpt;
      if (typeof ex === "string" && /^x[a-z0-9]{10}$/.test(ex)) { try { studyRef.current?.arrive(requirePdfPath(target.path), ex); } catch { /* openPath says why */ } }
      // Kin: a hand-off that names the row it came from (its sender stamped by Mini) is remembered for the PDF it opened.
      const source = kinSourceOf(p), web = arrivedFrom(p);
      const visit = commentsContextVisit.current;
      const opening = session.openPath(target.path, target.page);
      const generation = session.state.generation;
      // The words another app quoted from it, to light once they are found.
      const quote = arrivalQuote(p);
      if (quote) { try { void arrivalRef.current?.seek(quote, target.page, requirePdfPath(target.path), opening); } catch { /* openPath says why */ } }
      void opening.then((st) => {
        if (live && web && visit === commentsContextVisit.current && st.generation === generation && st.path && (st.status === "ready" || st.status === "password")) homeRef.current?.arrived(st.path, web);
        // A superseded open can resolve with the replacement PDF's state, not its own.
        if (live && source && visit === commentsContextVisit.current && st.generation === generation &&
            session.state.generation === generation && st.status !== "error" && st.path === requirePdfPath(target.path)) {
          placesRef.current?.openedFrom(st.path, source);
        }
      })
        .catch((e) => setNotice(explain(e)));
    };
    const bootParams = mini.view.params;
    let receivedBoot = false, bootFromParams = false, booted = false;
    // SDK flushes held params before its queued initial intent if this listener subscribes first. During boot the
    // actual queued params take priority over both the startup snapshot and its intent notification.
    // It stays for what is opened later: a view that is open already is handed its new params here. An intent comes by itself then.
    const offParams = mini.on("params", (p) => {
      if (!live || (booted && !!p && typeof p === "object" && "intent" in p)) return;
      receivedBoot = bootFromParams = true;
      openParams(p);
    });
    const offIntent = mini.on("intent", (d) => {
      if (!live || bootFromParams) return;
      receivedBoot = true;
      openParams({ intent: d.intent, data: d.data, from: d.from });
    });
    const offCmd = mini.on("command", ({ name, args }) => {
      if (live && name === "toast.action") { toastPressed((args as { action?: unknown } | undefined)?.action); return; }
      if (!live || name !== "view.params") return;
      // A modern command's nested params are delivered separately. Only the legacy raw arguments belong here.
      const nested = args && typeof args === "object" && "params" in args ? args.params : undefined;
      if (nested && typeof nested === "object" && !Array.isArray(nested)) return;
      receivedBoot = true;
      openParams(args);
    });
    queueMicrotask(() => {
      booted = true;
      bootFromParams = false;
      if (live && !receivedBoot) openParams(bootParams);
    });
    // What it can touch (accessTaken.ts): the shell's word that the person took the workspace folder back on the map, or put it back.
    const offAccess = mini.on("access", (change) => { session.folder.access(change); });
    return () => { live = false; pendingReview.current = null; recentRequest.current = null; offTheme(); offContext(); if (roRaf) cancelAnimationFrame(roRaf); ro.disconnect(); offParams(); offIntent(); offCmd(); offAccess(); forgetToastActions(); };
  }, [loadRecent]);

  // ---- the agent's actions ---------------------------------------------------------------------------------
  const ui = useRef({
    pickFile: () => fileInput.current?.click(),
    // The results panel opens beside the text only when there is room; on a phone it would cover what is being searched.
    focusFind: () => {
      const L = layers.current;
      const doc = rootRef.current?.ownerDocument, focused = doc?.activeElement;
      // With no PDF open there is nothing to find in but all of them.
      const start = session.state.status === "idle" && rootRef.current?.querySelector<HTMLInputElement>(".find-all input");
      if (start) { start.focus(); start.select(); return; }
      const generation = session.state.generation;
      // The words selected on the pages are what is looked for; else, on opening, the words looked for last in this PDF. Either way
      // the pages stay where they are until the person moves on.
      const words = wordsToFind(scroller.current) ?? (L.findOpen || lastFind.current?.generation !== generation ? null : lastFind.current.text);
      if (words) { typeFind(words); findHeld.current = true; }
      L.findOpen = true; setFindOpen(true);
      if (widthRef.current >= 760) { if (!L.sidebar) findBroughtSide.current = true; if (tabNow.current !== "results") tabBeforeFind.current = tabNow.current; setTab("results"); L.sidebar = true; setSidebar(true); }
      setTimeout(() => {
        const field = findRef.current;
        if (!field || session.state.generation !== generation || doc?.activeElement !== focused) return;
        field.focus();
        field.select();
      }, 0);
    },
    takeNotes: () => { const open = openNotes.current; open?.(); return !!open; },
    toggleReflow: () => change({ view: effectiveView(prefsRef.current.view, widthRef.current, isScan(session.state)) === "reflow" ? "page" : "reflow" }),
    selectionText,
    gotoBlock: (id: string) => { blockTarget.current = id; return true; },
    leaving: (page: number) => jump.leave(page),
    view: () => (fill.isOn() || cover.isOn() || draw.isOn() ? "page" as const : effectiveView(prefsRef.current.view, widthRef.current, isScan(session.state))),
    mode: () => effectiveMode(prefsRef.current.mode, miniThemeRef.current),
    filling: () => fill.isOn(),
    reviewComments: async (ask: { from?: unknown; limit?: unknown; open?: unknown }) => {
      const { commentsForAgent, nothingForAgent } = await import("./tasks/model");
      const at = agentReview.current?.();
      return at ? commentsForAgent(at.view, at.revision, at.me, at.known, ask) : nothingForAgent("No review of this project is open in Reader, or Review notes on the page is off in Settings › Advanced › Labs. Reader lists the comments of a review the person has open.");
    },
  });
  /** What an agent may read of the review in front: only what the panel shows (tasks/). Null when that is nothing. */
  const agentReview = useRef<() => { view: ReviewView; revision: number; me?: string; known?: TasksApi["known"] } | null>();
  const widthRef = useRef(width); widthRef.current = width;
  const heightRef = useRef(height); heightRef.current = height;
  const miniThemeRef = useRef(miniTheme); miniThemeRef.current = miniTheme;
  useEffect(() => {
    const handlers = makeHandlers(session, ui.current);
    const offs = (Object.keys(handlers) as (keyof typeof handlers)[]).map((id) => mini.handle(id, handlers[id] as never));
    return () => offs.forEach((off) => off());
  }, []);

  // The bar knows the pane: a dry run of going to a page, opening, searching, switching the view, forgetting a recent PDF or
  // saving preferences, drawn from what the view already holds when the shell asks (BarDryRun.tsx, barPreview.ts).
  const dryRun = useBarDryRun(() => {
    const st = session.state;
    return {
      status: st.status, path: st.path, name: st.name, title: st.title, pages: st.pages, page: st.page, model: st.model,
      textless: st.textless, extracted: st.extracted, outline: st.outline, view: ui.current.view(), prefs: prefsRef.current, recent,
      folderTaken: session.folderTaken(),
    };
  });

  // ---- title, announcements, reading position ---------------------------------------------------------------
  useEffect(() => {
    const flushReading = () => { session.flushSave(); flushPrefs(); ownView.flush(); spot.flush(); };
    // What it can touch: shown again while the folder is taken, the Reader looks once (session.lookAgain); nothing else asks.
    const off = mini.on("lifecycle", ({ state }) => {
      if (state !== "active") flushReading();
      else { void session.lookAgain(); void session.lookForChange(); }
    });
    const visibility = () => {
      if (document.hidden) flushReading();
      else { void session.lookAgain(); void session.lookForChange(); }
    };
    document.addEventListener("visibilitychange", visibility);
    return () => {
      off();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [flushPrefs]);
  useEffect(() => { try { mini.ui?.setTitle?.(...readerTitle(ready, s.title, s.page, s.pages)); } catch { /* not hosted */ } }, [ready, s.title, s.page, s.pages]);
  useLinkable(ready && session.inThisWorkspace() ? s.path : "", s.title || s.name);
  // An Agent beside the PDF can offer it (CONTRACT § 5, `beside.item`): its path and title, never its words. One from outside the workspace has no path.
  useEffect(() => { try { return mini.ui?.besideItem?.(ready && s.path ? { kind: "document", path: s.path, title: s.title || s.name } : null); } catch { return undefined; /* not hosted */ } }, [ready, s.path, s.title, s.name]);
  const announceTimer = useRef<{ timer: ReturnType<typeof setTimeout>; actionGeneration?: number }>();
  const say = useCallback((text: string, position?: PageCue) => {
    clearTimeout(announceTimer.current?.timer);
    const timer = setTimeout(() => {
      announceTimer.current = undefined;
      if (!position || cueMatches(position, session.state)) setAnnounce({ text, position });
    }, 250);
    announceTimer.current = { timer, actionGeneration: position ? undefined : session.state.generation };
  }, []);
  useEffect(() => {
    // An explicit cue (for example Find or opening a review) outranks the position it led to.
    // Nor is a page announced over the voice that is reading it aloud.
    if (!ready || announceTimer.current?.actionGeneration === s.generation || aloudRef.current?.quiet.current) return;
    say(`Page ${s.page} of ${s.pages}`, { generation: s.generation, page: s.page, pages: s.pages });
  }, [ready, s.generation, s.page, s.pages, say]);
  useEffect(() => () => clearTimeout(announceTimer.current?.timer), []);
  const spoken = announce && (!announce.position || cueMatches(announce.position, s)) ? announce.text : "";

  // ---- going to a page (the view scrolls; scrolling reports the page back) -----------------------------------
  const seq = session.gotoSeq;
  const lastSeq = useRef(-1);
  const lastGen = useRef(-1);
  // A new document's jobs never wait behind the last one's. A layout effect, so it runs before the new pages ask for theirs.
  useLayoutEffect(() => { queue.reset(); }, [queue, s.generation]);
  // A newly opened document counts as a jump too, so it opens at its remembered page (the scroller holds the jump until it
  // has a layout). A layout effect: the page view shares the pane with the reading view, so it mounts on whatever scroll
  // position that left, and its first frame reports that page unless a jump is already waiting.
  useLayoutEffect(() => {
    if (!ready || view !== "page" || (seq === lastSeq.current && s.generation === lastGen.current)) return;
    lastSeq.current = seq;
    lastGen.current = s.generation;
    pagesHandle.current?.scrollToPage(s.page);
  }, [ready, view, seq, s.page, s.generation]);
  const reflowOn = ready && view === "reflow" && !!reflowModel;
  useStageShown(scroller, s.status === "idle" ? "start" : !ready || (view === "reflow" && !reflowOn) ? "" : `${view} ${s.generation}`);
  useReflowScroll(scroller, reflowOn, seq, s.page, blockTarget);
  useHoldPlace(scroller, reflowOn, seq, reflowModel, `${prefs.fontPx}/${prefs.lineHeight}`);
  // The last jump the reading view has placed. Declared after `useReflowScroll`, so in each flush this runs after the hook
  // has written the jump's first placement: while `session.gotoSeq` is ahead of it, a jump is still waiting to be placed.
  const placedSeq = useRef(-1);
  useEffect(() => { if (reflowOn) placedSeq.current = seq; }, [reflowOn, seq]);

  // After a layout switch, land on the same page in the new view. In the same commit as the switch, before the new view
  // can report where the pane happens to be: the page read here is still the one the old view showed.
  useLayoutEffect(() => { if (ready) session.goto(session.state.page); }, [view]);

  // The reading view's page, reported from its scroll events and from its content moving (below); the page view reports
  // its own through `PageScroller`'s `onPage`. Never while a jump waits for its first placement: the pane still sits where
  // the last view or position left it, and that report would replace the page the jump is about to place.
  const onScroll = useMemo(() => {
    let raf = 0;
    return () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const el = scroller.current;
        if (!el || session.state.status !== "ready" || session.gotoSeq !== placedSeq.current || !el.querySelector(".reflow")) return;
        session.observe(reflowPageAt(el));
      });
    };
  }, []);
  // Sections not yet laid out stand in at 900 px and take their real size when Chrome first lays them out, often frames
  // after the last scroll event: the content under the pane moves with no scroll. Each size change of the article reports
  // again, through the same function. Its deliveries and the hold's (`useReflowScroll` makes a new observer per jump) come
  // in no set order, and need none: a delivery here only schedules a frame, and that frame reports only if it passes the
  // guard above, so it reads the pane after the placement, or not at all while a jump waits for its first one. A report
  // re-renders the app but never resizes the article, so it cannot feed itself. Follows a new article for a new model.
  useEffect(() => {
    const article = reflowOn ? scroller.current?.querySelector(".reflow") : null;
    if (!article) return;
    const observer = new ResizeObserver(onScroll);
    observer.observe(article);
    return () => observer.disconnect();
  }, [reflowOn, reflowModel, onScroll]);
  const observePage = useCallback((n: number) => { if (session.state.status === "ready") session.observe(n); }, []);
  // A settled zoom gesture: its zoom is against actual size, whatever fit it started from.
  // A presentation shows the page as fitted and writes no preference, so a zoom the scroller reports under it is dropped.
  const zoomTo = useCallback((zoom: number) => { if (!layers.current.presenting) change({ fit: "actual", zoom }); }, [change]);
  const showZoom = useCallback((zoom: number) => {
    const gen = session.state.generation;
    // The same measure again keeps the state as it is, so it re-renders nothing.
    setMeasuredZoom((prev) => (prev?.gen === gen && prev.zoom === zoom ? prev : { gen, zoom }));
  }, []);
  // No percent ("—") unless the pages are on screen and have measured the document open now.
  const shownZoom = view === "page" && measuredZoom?.gen === s.generation ? measuredZoom.zoom : null;

  const go = useCallback((n: number) => session.goto(n), []);
  // The way back after a jump (jumpBack.ts). Turning pages is not one; every other move by a press says so first.
  const jump = useJumpBack({ session, view: () => ui.current.view(), pages: pagesHandle, stage: scroller, block: blockTarget, say: (t) => say(t) });
  useCarryView({ session, view, seq, shown: view === "page" ? ready : reflowOn, pages: pagesHandle, stage: scroller, block: blockTarget });
  // The line on its page a PDF was left at (spot.ts), not while something of its own is over the pages.
  const spot = useSpot({ session, view, shown: view === "page" ? ready : reflowOn, off: presenting || fill.on || cover.on || draw.on, placed: () => !!places.pinned, pages: pagesHandle, stage: scroller, block: blockTarget });

  // The file has more or fewer pages than when it was left: a page kept for the one before is offered, not gone to, as it may be another PDF.
  useEffect(() => {
    const left = s.status === "ready" ? session.leftAt : null;
    if (!left) return;
    const generation = s.generation, to = Math.min(left.page, s.pages);
    if (to > 1) return offerAction(`This PDF has changed. You were on page ${left.page} of ${left.pages}.`, `Go to page ${to}`, () => { if (session.state.generation === generation) session.goto(to); });
  }, [s.generation, s.status]);

  // ---- pins as places (place.ts, usePlaces.ts) ----------------------------------------------------------------------
  // A pinned PDF keeps where the person was (page, point on it, zoom) and comes back there from Mini's sidebar; only the
  // view moves. Written only on the person's press: More › Pin and Remember this spot, or the sidebar row's menu.
  const places = usePlaces({
    session, pages: pagesHandle, openedAt: () => lastGen.current, view: () => ui.current.view(), rotation: () => session.state.rotation,
    sizing: () => ({ fit: prefsRef.current.fit, zoom: prefsRef.current.zoom }), setSizing: (z) => change(z),
    tell: (t) => mini.ui.toast(t), say: (t) => say(t), problem: setNotice,
  });
  placesRef.current = places;

  // ---- open PDFs as sidebar rows (openPdfs.ts, useOpenPdfs.ts) ------------------------------------------------------
  /** A comment or a reply is written in the review panel and not sent. */
  const unsentComment = useRef(false);
  const closePdf = (ownsFocus: boolean) => {
    setPopover(""); setReview(null);
    const hadPath = !!session.state.path;
    const recentAtClose = recentRequest.current;
    const context = activeContext(), visit = commentsContextVisit.current, backAt = session.comesBackAt();
    const progressSettled = session.close();
    if (backAt) mini.ui.toast(`To go on at page ${backAt}, open this PDF again.`);
    const idleGeneration = session.state.generation;
    if (ownsFocus) setFocusAfterClose({ generation: idleGeneration, visit });
    // Close now, but refresh from the stored page only after its queued write has settled.
    if (hadPath && recentAtClose) void progressSettled.then(() => {
      if (recentRequest.current === recentAtClose && commentsContextVisit.current === visit &&
          session.state.generation === idleGeneration && session.state.status === "idle" &&
          sameWorkspace(context, activeContext())) loadRecent(context);
    });
  };
  useOpenPdfs({
    session, isPinned: places.isPinned, readPins: places.readPins, problem: setNotice,
    close: () => {
      // The panel keeps the words while this view lives, but Mini may let a view with nothing open go.
      if (unsentComment.current) { mini.ui.toast("You have a comment you haven't sent. Send or discard it, then close this PDF."); return false; }
      // Leaving the field saves the words still being typed on an excerpt, while its PDF is open.
      const field = rootRef.current?.ownerDocument.activeElement;
      if (field instanceof HTMLElement && isTyping(field)) field.blur();
      closePdf(false);
      return true;
    },
  });

  // Team highlights (Labs: the Reader's `labsTeamMarks`; team/): highlights shared with the workspace or project in front. They
  // are the excerpts of Study, so its tools are here too. Off, or alone, nothing is loaded or opened.
  const teamScope = useTeamScope();
  const [team, setTeam] = useState<TeamApi | null>(null);
  // ---- Study (Labs: the Reader's `labsStudy`; study/) --------------------------------------------------------------------
  // Excerpts of the PDF become cards beside the pages, under its chapters, and a mind map in Canvas. Off, nothing is read.
  // What is known of the PDF apart from its pages: where on the web it came from, and the paths it had before (home/useHome.ts).
  const home = useHome({ session, study: useStudyLab(), tell: (t) => mini.ui.toast(t), left: (from) => void dropLeftRow(from).catch(() => { /* the sidebar is a view */ }), pinsChanged: () => void places.reread(), settle: () => draw.letGo() }, s);
  homeRef.current = home;
  useEffect(() => { draw.arrived(home.moves); if (home.moves) void ownView.again(); }, [home.moves]);
  const cite = useCite(session, s, home.web?.url, home.moves + refsCame);
  // A PDF from the web (home/webPdf.ts): saved in the workspace by the host, then opened like any other.
  const webPdf = useWebPdf({
    open: async (path) => { setNotice(""); const st = await session.openPath(path); return st.path === path && (st.status === "ready" || st.status === "password"); },
    arrived: home.arrived, tell: (t) => mini.ui.toast(t),
  });
  webPdfRef.current = webPdf;
  const webCard = webPdf.now && <WebPdfCard pdf={webPdf.now} onGet={webPdf.get} onStop={webPdf.stop}
    onBrowser={(url) => { webPdf.stop(); try { mini.ui.openView(sourceView({ kind: "page", url })); } catch { setNotice("The Browser could not be opened. Check that Browser is installed."); } }} />;
  const studied = s.sample ? { ...s, path: SAMPLE_PATH } : s; // the sample has no file, and keeps excerpts all the same
  const study = useStudy({ session, pages: pagesHandle, selectedInText: () => readingExcerpt(session.doc, scroller.current), view: () => ui.current.view(), narrow: () => widthRef.current > 0 && widthRef.current <= 760, tell: (t) => mini.ui.toast(t), say: (t) => say(t),
    seek: (quote, page, path) => void arrivalRef.current?.seek(quote, page, path) }, studied, !!teamScope, home.moves);
  studyRef.current = study;
  /** A teammate's card is among this PDF's, not in the list of every PDF's. */
  const openCard = (id: string) => { allExcerpts.setScope("this"); study.setOpen(true); study.setFocus(id); };
  const shareExcerpts = useShare({ on: study.on, tell: (t) => mini.ui.toast(t), problem: setNotice, webOf: (path) => home.webOf(path)?.url });
  // The project the person is in (Labs: Projects). A PDF of it that is read keeps its page for the shelf (shelf/keep.ts).
  const project = useProjectHere();
  useKeepPages(project && s.status === "ready" && s.path && session.inThisWorkspace() && (project.ids.has(s.path) || project.ids.has(openRowId(s.path))) ? [s.path] : [], activeContext()?.workspace);
  const allExcerpts = useAllStudies(study, studied, activeContext()?.workspace, {
    session, tell: (t) => mini.ui.toast(t),
    open: (path, e) => { study.arrive(path, e.id); setNotice(""); if (path === SAMPLE_PATH) { void openSample(); return; } void session.openPath(path, e.page).catch((x) => setNotice(explain(x))); },
    find: home.find,
  }, home.moves, project);
  // In a project, what is marked in all its PDFs opens from the start screen too, with no PDF open.
  const marksOpen = s.status === "idle" && !!project && !presenting && study.open && allExcerpts.scope !== "this";
  // Recall (Labs: the Reader's `labsRecall`; study/recall.ts): spaced review of the excerpts, each on its own page.
  const recall = useRecall(study, s, { tell: (t) => mini.ui.toast(t), say: (t) => say(t) }, home.moves);
  const recallCovered = recall.round && !recall.round.shown ? recall.current?.id ?? null : null;
  const teamReading = useTeamReading(team?.marks ?? NO_SPOTS, view === "reflow" ? model : null, openCard);
  // While an excerpt is being recalled the reading view does not give it away.
  const ownReading = useStudyReading(recall.round ? null : study.scroller, study.study.excerpts, view === "reflow" ? model : null);
  // Gravity, Pins as places (placePane.ts): tell the shell which pinned PDF this pane shows, so going back to it opens here.
  useGravityPlace(places.pinned ? places.rowNow() ?? null : null, gravityLab);

  // ---- reviews (Prompt 32) -----------------------------------------------------------------------------------
  const setReviewTools = (next?: ReviewTools) => {
    reviewToolsNow.current = next;
    paintReviewTools(next);
  };
  const currentReviewTools = (opening: ReviewTools) => reviewToolsNow.current === opening &&
    opening.contextVisit === commentsContextVisit.current && sameWorkspace(opening.context, activeContext()) && opening.ownsDocument();
  const releaseReviewToolsFocus = () => {
    // The lazy fallback and loaded panel occupy the same review region.
    const pane = reviewToolsFallback.current ?? rootRef.current?.querySelector<HTMLElement>('aside[data-mini-region="review"]');
    if (pane?.contains(pane.ownerDocument.activeElement)) {
      (rootRef.current?.querySelector<HTMLElement>('button[aria-label="More"]') ?? scroller.current)?.focus({ preventScroll: true });
    }
  };
  function openReviewTools(source: ReviewTools["source"], ownsDocument: () => boolean) {
    const prior = reviewToolsNow.current;
    // A loaded panel already owns its draft and context handling. The scope here fences only a pending module load.
    if (prior?.Panel || !ownsDocument() || (prior?.source === source && !prior.failed && currentReviewTools(prior))) return;
    const opening: ReviewTools = { source, ownsDocument, context: activeContext(), contextVisit: commentsContextVisit.current, Panel: loadedReviewPanel };
    if (prior?.failed) releaseReviewToolsFocus();
    setReviewTools(opening);
    if (opening.Panel) return;
    void import("./ReviewPanel").then(module => {
      if (!currentReviewTools(opening)) return;
      loadedReviewPanel = module.ReviewPanel;
      releaseReviewToolsFocus();
      setReviewTools({ ...opening, Panel: loadedReviewPanel });
    }, () => {
      if (currentReviewTools(opening)) setReviewTools({ ...opening, failed: true });
    });
  }
  const closeReviewTools = (opening: ReviewTools) => {
    if (reviewToolsNow.current !== opening) return;
    releaseReviewToolsFocus();
    reviewVisit.current++;
    setReviewTools();
  };
  const visibleReviewTools = reviewTools && (reviewTools.Panel || currentReviewTools(reviewTools)) ? reviewTools : undefined;
  const ReviewPanel = visibleReviewTools?.Panel;
  const reviewToolbarContextVisit = commentsContextVisit.current;
  // The PDF's own reference list (refs/): beside the page like the Labs tools, and never with one of them, Study or a review.
  const refs = useRefs({
    session, leave: (n) => jump.leave(n), light: (at) => labs.go(at), get: webPdf.get, style: () => cite.style, web: () => home.web?.url,
    open: (path) => { setNotice(""); void session.openPath(path).catch((e) => setNotice(explain(e))); },
    clear: () => { study.setOpen(false); if (visibleReviewTools) closeReviewTools(visibleReviewTools); },
    tell: (t) => mini.ui.toast(t), say: (t) => say(t), problem: setNotice, focusPage: () => scroller.current?.focus({ preventScroll: true }),
  }, s, study.open || !!visibleReviewTools || cover.on);
  // The Reader's Labs tools (src/labs/): one panel beside the page at a time, never with Study or a review. Off, nothing runs.
  const labs = useReaderLabs({
    session, pages: pagesHandle, queue, block: blockTarget, view: () => ui.current.view(), observe: (n) => observePage(n),
    tell: (t) => mini.ui.toast(t), say: (t) => say(t), problem: setNotice, closeFind: () => { if (layers.current.findOpen) closeFind(); },
    focusPage: () => scroller.current?.focus({ preventScroll: true }), showPages: () => change({ view: "page" }),
  }, s, { open: study.open || !!visibleReviewTools || refs.open, close: () => { study.setOpen(false); if (refs.open) refs.close(); if (visibleReviewTools) closeReviewTools(visibleReviewTools); } });
  // Tasks made from duties are passon's, so its marks show with either switch.
  datesOn.current = labs.on.dates;
  passOn.current = passLab || labs.on.dates;
  // Put a PDF where it belongs (Labs: the Reader's `labsPaperTag`; paper/): a tag at the top of a bill, a receipt, a booking or a recipe.
  const paper = usePaperTag({ session, s, labs, root: rootRef, stage: scroller, quiet: presenting || fill.on || draw.on, moves: home.moves, tell: (t) => mini.ui.toast(t), say: (t) => say(t) });
  // Opened at a passage another app quoted: its words are looked for and lit (useArrival.ts).
  arrivalRef.current = useArrival({ session, view: () => ui.current.view(), light: labs.go, tell: (t) => mini.ui.toast(t), say: (t) => say(t) });
  /** Open the revision a review link names, its bytes checked against the recorded hash, at the page and passage. */
  async function openReview(ref: ReviewRef, prepared?: { rev: Awaited<ReturnType<typeof fetchRevision>>; view: ReviewView }) {
    const visit = ++reviewVisit.current;
    const contextVisit = commentsContextVisit.current;
    const context = activeContext();
    const request = Symbol();
    pendingReview.current = request;
    const { account, workspace, org, project } = mini.context ?? {};
    let generation = session.state.generation;
    const current = () => pendingReview.current === request && session.state.generation === generation
      && mini.context?.account === account && mini.context?.workspace === workspace
      && (!prepared || (reviewVisit.current === visit && commentsContextVisit.current === contextVisit &&
        mini.context?.org === org && mini.context?.project === project));
    const client = reviewClient();
    openReviewTools("link", current);
    setNotice("");
    if (!client) { setNotice("This review is in a Portal this Reader cannot reach. Connect the workspace to the Portal to open it."); return; }
    try {
      const [rev, view] = prepared ? [prepared.rev, prepared.view] : await Promise.all([fetchRevision(client, ref), client.view(ref.reviewId)]);
      if (!current()) return;
      if (rev.meta.revision !== ref.revision) throw new Error("The Portal returned a different revision. Reader did not open it.");
      setPicked(null);
      const opening = session.openBytes(rev.bytes, rev.meta.fileName, ref.page);
      generation = session.state.generation; // openBytes starts a new document synchronously.
      if (prepared) earlierPdfGeneration.current = generation;
      await opening;
      if (!current()) return;
      const verifiedHash = view.review.id === ref.reviewId && rev.meta.revision === ref.revision ? rev.meta.sha256 : undefined;
      setReview({ view, revision: ref.revision, pages: rev.pages, textLayer: rev.textLayer, inexact: null, generation, account, workspace, verifiedHash, request,
        ...(ref.commentId ? { linkedNote: ref } : {}) });
      if (prepared && session.state.status !== "ready") return;
      const openedPage = session.state.page;
      const model = await session.ensureModel();
      // The PDF is already readable in page view. Don't return someone who moved on to the original review page.
      if (!current() || session.state.page !== openedPage) return;
      const at = locate(model, ref);
      if (at.blockId) blockTarget.current = at.blockId;
      session.goto(at.page);
      if (!at.exact || at.reason) setReview((r) => (r ? { ...r, inexact: { page: at.page, reason: at.reason ?? "no_text" } } : r));
      say(at.exact ? `Opened revision ${ref.revision}, page ${at.page}` : `Opened revision ${ref.revision}, page ${at.page}. The passage is shown as text in the review panel.`);
    } catch (e) {
      if (!current()) return;
      const text = explainReview(e);
      if (prepared) { setNotice(text); return; }
      setNoticeEntry({ text, reviewRetry: { generation, activate: () => {
        if (current() && commentsContextVisit.current === contextVisit && sameWorkspace(context, activeContext())) void openReview(ref);
      } } });
    }
  }
  /** The comment a teammate's link led to, until the panel has shown it. */
  const [linkedRow, setLinkedRow] = useState<{ review: string; id: string }>();
  /** A teammate's link to a review, or to a comment in one, from Mini: only ids, or null when it was none. The newest copy opens, or the one the comment is on, as a review link does. */
  const sharedOpening = useRef<symbol>();
  /** One of the person's own PDFs, from what it is linked to in another app. The newest link opens. */
  async function openLinked(id: string) {
    const request = Symbol(), context = activeContext();
    sharedOpening.current = request;
    setNotice("");
    try {
      const path = await linkedPath(id, context?.workspace);
      if (sharedOpening.current !== request || !sameWorkspace(context, activeContext())) return;
      if (path) await session.openPath(path); else setNotice("That PDF is not in Reader’s list any more.");
    } catch (e) { setNotice(explain(e)); }
  }
  async function openSharedReview(to: { reviewId: string; commentId?: string } | null) {
    const request = Symbol();
    sharedOpening.current = request;
    setLinkedRow(undefined);
    const missing = () => setNotice(explainReview({ status: 404 }));
    if (to === null) { missing(); return; }
    const { reviewId: id, commentId } = to;
    const noted = (view: ReviewView | undefined) => (commentId ? view?.comments.find((n) => n.id === commentId) : undefined);
    const noComment = () => mini.ui.toast("Reader could not find that comment in this review.");
    const visit = reviewVisit.current, generation = session.state.generation, context = activeContext();
    const current = () => sharedOpening.current === request && reviewVisit.current === visit && session.state.generation === generation && sameWorkspace(context, activeContext());
    // Already in front: what is being written there stays as it is.
    if (visibleReviewView.current?.review.id === id) {
      openReviewTools("document", current);
      if (!commentId) return;
      const refresh = commentRefresh;
      let note = noted(visibleReviewView.current);
      if (!note && refresh) {
        // Newer than what is here.
        const fresh = await refresh.read().catch(() => null);
        if (!current() || !refresh.current()) return;
        if (fresh && refresh.matches(fresh)) { refresh.apply(fresh); note = noted(fresh); }
      }
      if (!note) { noComment(); return; }
      if (note.revision === activeReview?.revision) placeReviewReference(note.reference, session.state.generation);
      setLinkedRow({ review: id, id: commentId });
      return;
    }
    const client = reviewClient();
    if (!client) { setNotice("This review is in a Portal this Reader cannot reach. Connect the workspace to the Portal to open it."); return; }
    setNotice("");
    try {
      const view = await client.view(id);
      if (!current()) return;
      const revision = view?.review?.id === id ? view.review.latestRevision : 0;
      if (!Number.isSafeInteger(revision) || revision < 1) { missing(); return; }
      const note = noted(view), ref = note && reviewTarget({ review: { ...note.reference, commentId } });
      if (ref?.reviewId === id) {
        setLinkedRow({ review: id, id: ref.commentId ?? "" });
        void openReview(ref);
        return;
      }
      if (commentId) noComment();
      void openReview({ reviewId: id, revision, page: 1 });
    } catch (e) {
      if (!current()) return;
      if ((e as { status?: number })?.status === 404) missing(); // nothing to try again
      else setNoticeEntry({ text: explainReview(e), reviewRetry: { generation, activate: () => { if (current()) void openSharedReview(to); } } });
    }
  }
  const excerptChip = ready && !presenting && study.on && study.keeps && picked?.generation === s.generation
    ? <ExcerptChip where={() => (view === "page" ? pagesHandle.current?.selectionEnd?.() ?? null : selectionEnd())} root={rootRef} stage={scroller} onExcerpt={study.excerpt} /> : null;
  const overPage = (b: PageBox) => [
    labs.on.tables && session.doc && <PageTables key={`tables-${b.page}`} api={labs} doc={session.doc} box={b} rotation={s.rotation} label={pageLabels?.[b.page - 1] || String(b.page)} />,
    labs.blanks.lit?.page === b.page && <FieldLight key={`field-${b.page}`} at={labs.blanks.lit} box={b} rotation={s.rotation} />,
  ];
  const termIndex = labs.cards;
  const chapterTime = useMemo(() => (labs.on.chapterTime && model && wordsLeft && s.outlineRead !== "pending" ? chapterTimes(s.outline, model.pages, wordsLeft, sitting?.slower) : null), [labs.on.chapterTime, model, wordsLeft, s.outline, s.outlineRead, sitting?.slower]);
  const chapterLeft = chapterTime?.leftAt(s.page);
  // Remember what was selected in the document, so a comment can quote it after focus moves to the comment box.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const onSel = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const sel = window.getSelection?.();
        const stage = scroller.current;
        if (!sel || !stage || !sel.anchorNode || !stage.contains(sel.anchorNode)) return; // focus moved elsewhere: keep the last pick
        const owningPage = (node: Node | null) => (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>(".page[data-page], .rpage[data-page]");
        const anchor = owningPage(sel.anchorNode);
        const page = Number(anchor?.dataset.page);
        const text = String(sel).trim();
        setPicked(text && page > 0 && anchor === owningPage(sel.focusNode) ? { generation: session.state.generation, page, text } : null);
      }, 120);
    };
    document.addEventListener("selectionchange", onSel);
    return () => { clearTimeout(t); document.removeEventListener("selectionchange", onSel); };
  }, []);
  // Copying from a page gives paragraphs, not a break at the end of every line (view/copyText.ts). Asked at each copy, so the
  // setting applies at once; the reading view's own copy is right already.
  useEffect(() => {
    const onCopy = (e: ClipboardEvent) => {
      if (e.defaultPrevented || !e.clipboardData || isTyping(e.target) || !paragraphsOn()) return;
      const text = selectedParagraphs(scroller.current, session.state.model ?? session.state.preview);
      if (text === null) return;
      e.clipboardData.setData("text/plain", text);
      e.clipboardData.setData("text/html", copyHtml(text));
      e.preventDefault();
    };
    document.addEventListener("copy", onCopy);
    return () => document.removeEventListener("copy", onCopy);
  }, []);
  const activeReview = ready && review && review.generation === s.generation ? review : null;
  const visibleReviewView = useRef<ReviewView>();
  visibleReviewView.current = activeReview?.view;
  const textReady = !!model || s.textless;

  const commentRefresh = (() => {
    const { account, org, workspace, project } = mini.context ?? {};
    const opened = activeReview, hash = opened?.verifiedHash;
    const bareId = (id: string | undefined): id is string => !!id && /^[A-Za-z0-9_-]{1,80}$/.test(id);
    if (!opened || !hash || !bareId(account) || !isTeamWorkspace(mini.context) || !bareId(org) || !bareId(project) ||
        typeof mini.request !== "function" || opened.account !== account || opened.workspace !== workspace) return undefined;
    // Active Host context uses the account-qualified workspace; Portal persists its bare workspace ID.
    const prefix = `${account}/`;
    const workspaceId = workspace?.startsWith(prefix) ? workspace.slice(prefix.length) : undefined;
    const id = opened.view.review.id, revision = opened.revision;
    if (!bareId(workspaceId) || !bareId(id)) return undefined;
    const minimumRevision = opened.view.review.latestRevision;
    const matches = (v: ReviewView) => {
      if (v?.review?.id !== id || v.review.orgId !== org || v.review.workspaceId !== workspaceId || v.review.projectId !== project ||
          !Array.isArray(v.revisions) || !Array.isArray(v.comments) ||
          !Number.isSafeInteger(v.review.latestRevision) || v.review.latestRevision < minimumRevision) return false;
      const exact = v.revisions.filter(r => r?.revision === revision);
      return exact.length === 1 && exact[0]?.sha256 === hash && exact[0].readable === true;
    };
    if (!matches(opened.view)) return undefined;
    const visit = reviewVisit.current, contextVisit = commentsContextVisit.current;
    const current = () => {
      const c = mini.context;
      return reviewVisit.current === visit && commentsContextVisit.current === contextVisit &&
        session.state.generation === opened.generation && c?.account === account && c.org === org &&
        c.workspace === workspace && c.project === project;
    };
    const apply = (view: ReviewView) => setReview(previous =>
      current() && previous?.generation === opened.generation && previous.revision === revision &&
      previous.verifiedHash === hash && previous.view.review.id === id &&
      view.review.latestRevision >= previous.view.review.latestRevision ? { ...previous, view } : previous);
    // The same authenticated Host proxy as mini.portal.request, without an HTTP cache hit.
    const read = () => mini.request<ReviewView>("GET", `/api/v1/portal/${encodeURIComponent(account)}/document-reviews/${encodeURIComponent(id)}`, undefined, { cache: "no-store" });
    return { key: JSON.stringify([opened.generation, visit, contextVisit, id, revision, hash]), current, matches, apply, read };
  })();

  // ---- live reviews (live/) ------------------------------------------------------------------------------------------
  const [arrived, setArrived] = useState("");
  // Said in a region of its own: the page cue, which changes as the person reads, must not replace it.
  const live = useLiveReview({ refresh: commentRefresh, active: activeReview, page: s.page,
    announce: (words) => setArrived((was) => (was === words ? `${words}\u00a0` : words)) });
  const sharedWords = useRef<{ id: string; words: string }>();
  // Not while presenting: what is shown to a room of people is not told to the team as well.
  const discussion = useSharedReview({ view: commentRefresh && !live.denied && !presenting ? activeReview?.view : undefined, open: (to) => void openSharedReview(to), mine: (id) => void openLinked(id), shared: sharedWords });
  // See a review through (Labs: the Reader's `labsReviewWork`; reviewwork/): how the tasks made from its comments stand.
  const workOn = labs.on.reviewWork && commentRefresh && !live.denied && !presenting ? activeReview?.view : undefined, work = useReviewWork(workOn);
  const follow = useFollowPerson({
    people: live.people, connection: activeReview && !live.denied ? live.connection : "off", visit: `${activeReview?.view.review.id}/${activeReview?.revision}/${s.generation}`,
    revision: activeReview?.revision ?? 0, page: s.page, pages: s.pages, jumps: () => session.gotoSeq, now: () => session.state.page,
    go: (n) => { blockTarget.current = null; session.goto(n); }, stage: scroller, loose: findOpen || (sidebar && tab === "results"), covered: presenting, say: (t) => say(t),
  });

  // Review notes on the page (Labs: the Reader's `labsReviewMarks`; reviewMarks/). Never for someone the panel hides them from.
  const [tasks, setTasks] = useState<TasksApi | null>(null);
  const commentsNow = tasks?.progress;
  const marks = useReviewMarks({
    resolved: commentsNow && activeReview ? activeReview.view.comments.filter((n) => commentsNow.resolved(n.id)).map((n) => n.id).join(" ") : "", showResolved: !!commentsNow && (commentsNow.unfolded || commentsNow.show === "all"),
    on: labs.on.reviewMarks && !presenting && !live.denied && review?.account === mini.context?.account && review?.workspace === mini.context?.workspace,
    active: activeReview, pages: s.pages, model: view === "reflow" ? model : null, scroller: pagesHandle, view: () => ui.current.view(),
    openPanel: () => { const visit = commentsContextVisit.current; openReviewTools("document", () => session.state.generation === s.generation && commentsContextVisit.current === visit); },
    settled: work.api?.settled,
  });
  // Tasks made from comments (Labs, the same switch; tasks/), and what an agent may read of a review: only for one of the project in front.
  const reviewTeam = labs.on.reviewMarks && !presenting && !live.denied && commentRefresh ? activeReview : null;
  const tasksOf = reviewTeam?.view ?? workOn;
  // What was typed for a task and not made yet: it stays while another revision opens.
  const taskDrafts = useRef(new Map<string, TaskDraft>());
  agentReview.current = () => (reviewTeam && commentRefresh?.current() ? { view: reviewTeam.view, revision: reviewTeam.revision, me: mini.collab?.scope()?.self?.id, known: tasks?.known } : null);
  const overDrawn = withLines(labs.learn, marks ? (d: DrawnPage) => {
    const here = marks.index.page(d.page);
    return here.length ? <PageMarks key={d.page} drawn={d} marks={here} current={marks.current} onPick={marks.pick} /> : null;
  } : undefined);
  const overPages = withCut(paper.over(pass && !presenting && !fill.on ? (d) => [overDrawn?.(d), pass.over(d)] : overDrawn), cut);

  // Read aloud (Labs: the Reader's `labsReadAloud`; aloud/): only with a voice on this device. It stops for a presentation and for a
  // review of excerpts, whose covered passages it would give away.
  const aloud = useReadAloud({ on: labs.on.aloud, session, s, stage: scroller, covered: presenting || !!recall.round });
  aloudRef.current = aloud;

  const linkedReviewNote = activeReview?.linkedNote;
  const currentLinkedReviewNote = () => !!linkedReviewNote && commentRefresh?.current() === true &&
    session.state.page === linkedReviewNote.page && activeReview?.request === pendingReview.current &&
    visibleReviewView.current === activeReview?.view;
  useLayoutEffect(() => {
    // A link is a cue for this visit, not a remembered selection after reading somewhere else.
    if (linkedReviewNote && !currentLinkedReviewNote()) {
      setReview(opened => opened?.linkedNote === linkedReviewNote ? { ...opened, linkedNote: undefined } : opened);
    }
  });

  const earlierRevisions = ((): EarlierRevisions | undefined => {
    const opened = activeReview, scope = commentRefresh;
    if (!opened || !scope?.current() || opened.request !== pendingReview.current || session.state.path) return;
    const { id, latestRevision, projectId } = opened.view.review;
    const account = opened.account;
    if (!account) return;
    const rows = opened.view.revisions.filter(row => Number.isSafeInteger(row?.revision) && row.revision > 0 &&
      row.revision < latestRevision && row.revision !== opened.revision &&
      opened.view.revisions.filter(other => other?.revision === row.revision).length === 1)
      .sort((a, b) => b.revision - a.revision)
      .map(row => ({ revision: row.revision, sha256: row.sha256, readable: row.readable === true && /^[a-f0-9]{64}$/.test(row.sha256) }));
    if (!rows.length) return;
    return {
      key: scope.key, rows,
      async open(row, mayReplace) {
        const page = session.state.page;
        const current = () => scope.current() && opened.request === pendingReview.current && visibleReviewView.current === opened.view &&
          session.state.status === "ready" && !session.state.path && session.state.page === page;
        if (!current()) return "retired";
        if (!mayReplace()) return "draft";
        if (!rows.some(r => r.revision === row.revision && r.readable && r.sha256 === row.sha256)) return "unavailable";
        const path = `/api/v1/portal/${encodeURIComponent(account)}/document-reviews/${encodeURIComponent(id)}/revisions/${row.revision}?pdf=1`;
        try {
          const [blob, view] = await Promise.all([
            mini.request<RevisionPages & { review?: { id: string; projectId: string } }>("GET", path, undefined, { cache: "no-store" }),
            scope.read(),
          ]);
          if (!current()) return "retired";
          if (!mayReplace()) return "draft";
          const exact = scope.matches(view) ? view.revisions.filter(r => r?.revision === row.revision) : [];
          if (exact.length !== 1 || exact[0]?.sha256 !== row.sha256 || exact[0].readable !== true ||
              blob?.review?.id !== id || blob.review.projectId !== projectId || blob.revision?.revision !== row.revision ||
              blob.revision.sha256 !== row.sha256 || blob.revision.readable !== true || blob.revision.pages !== exact[0].pages ||
              !Array.isArray(blob.pages)) return "unavailable";
          const rev = await verifiedRevisionBytes(blob);
          if (!current()) return "retired";
          if (!mayReplace()) return "draft";
          await openReview({ reviewId: id, revision: row.revision, page: 1 }, { rev, view });
          return "selected";
        } catch {
          return !current() ? "retired" : !mayReplace() ? "draft" : "unavailable";
        }
      },
    };
  })();

  // A match names a page of the verified PDF already open, not a new citation or a request to open a file.
  const matchingPage = (note: Note) => {
    const opened = activeReview, doc = session.state;
    if (!opened || !commentRefresh?.current() || opened.request !== pendingReview.current ||
        visibleReviewView.current !== opened.view || opened.revision !== opened.view.review.latestRevision ||
        doc.status !== "ready" || doc.path || !Number.isSafeInteger(note.revision) || note.revision < 1 || note.revision >= opened.revision ||
        note.reference?.reviewId !== opened.view.review.id || note.reference.revision !== note.revision) return;
    const match = note.onLatest;
    if (match?.revision !== opened.revision || (match.state !== "same_page" && match.state !== "moved") ||
        !Array.isArray(match.pages) || match.pages.length !== 1) return;
    const page = match.pages[0];
    const meta = opened.view.revisions.find(row => row?.revision === opened.revision);
    if (page === undefined || !Number.isSafeInteger(page) || page < 1 || page > doc.pages || meta?.pages !== doc.pages ||
        !Array.isArray(opened.pages) || !opened.pages.some(row => row?.page === page && row.hasText === true)) return;
    const rows = opened.view.comments.filter(row => row?.id === note.id);
    if (rows.length === 1 && rows[0] === note) return page;
  };
  const gotoMatchingPage = (note: Note, page: number) => {
    if (matchingPage(note) !== page) return;
    jump.leave(page);
    blockTarget.current = null;
    session.goto(page);
    setReview(current => current && current.view === activeReview?.view && current.inexact ? { ...current, inexact: null } : current);
  };

  const placeReviewReference = (ref: ReviewRef, generation: number) => {
    const at = locate(session.state.model, ref);
    jump.leave(at.page);
    blockTarget.current = at.blockId ?? null;
    session.goto(at.page);
    setReview((r) => r?.generation === generation
      ? { ...r, inexact: at.exact ? null : { page: at.page, reason: at.reason ?? "no_text" } }
      : r);
  };
  const draftPageContext = activeContext();
  const draftPageVisit = reviewVisit.current;
  const returnToDraftPage = (ref: ReviewRef, hash: string) => {
    const opened = activeReview, doc = session.state;
    // This draft already belongs to the PDF in front of us. Do not reopen it or replace its composer.
    if (!opened || doc.status !== "ready" || doc.path || doc.generation !== opened.generation ||
        reviewToolsNow.current !== visibleReviewTools || reviewVisit.current !== draftPageVisit ||
        commentsContextVisit.current !== reviewToolbarContextVisit || !sameWorkspace(draftPageContext, activeContext()) ||
        opened.account !== draftPageContext?.account || opened.workspace !== draftPageContext?.workspace ||
        ref.reviewId !== opened.view.review.id || ref.revision !== opened.revision || hash !== opened.verifiedHash ||
        !Number.isSafeInteger(ref.page) || ref.page < 1 || ref.page > doc.pages) return;
    placeReviewReference(ref, opened.generation);
    return session.state.generation === opened.generation && session.state.page === ref.page;
  };
  const gotoNote = (n: Note) => {
    if (activeReview && n.revision === activeReview.revision) {
      if (activeReview.linkedNote && n.id !== activeReview.linkedNote.commentId) {
        setReview(opened => opened === activeReview ? { ...opened, linkedNote: undefined } : opened);
      }
      placeReviewReference(n.reference, activeReview.generation);
      marks?.show(n);
    } else void openReview(n.reference);
  };
  // From one open comment to the next by key, wherever the keyboard is in Reader: the panel opens there, and the page goes along.
  const stepComment = useRef<(back: boolean) => void>();
  stepComment.current = reviewTeam && commentsNow && reviewTeam.view.comments.length ? (back) => {
    const note = commentsNow.step(reviewTeam.revision, back);
    if (!note) { say(commentsNow.open ? "Every open comment has a task." : "No open comments."); return; }
    const generation = session.state.generation;
    commentsNow.setAt(note.id);
    openReviewTools("document", () => session.state.generation === generation);
    setLinkedRow({ review: reviewTeam.view.review.id, id: note.id });
    if (note.revision === reviewTeam.revision) gotoNote(note);
  } : undefined;
  const reviewChanged = (view: ReviewView) => {
    if (commentRefresh) {
      // The GET after a send must not replace a verified review with an older or out-of-scope snapshot.
      if (commentRefresh.current() && commentRefresh.matches(view)) commentRefresh.apply(view);
      return;
    }
    setReview((r) => (r && r.view.review.id === view.review.id ? { ...r, view } : null) ?? null);
  };
  const shareAccount = mini.context?.account;
  const shareWorkspace = mini.context?.workspace;
  const shareVisit = reviewVisit.current;
  const sharedNow = (view: ReviewView) => {
    if (reviewVisit.current !== shareVisit || session.state.generation !== s.generation
        || mini.context?.account !== shareAccount || mini.context?.workspace !== shareWorkspace) return;
    setReview(null);
    sharedWords.current = { id: view.review.id, words: view.review.latestRevision > 1 ? "shared a new revision" : "shared it for review" };
    mini.ui.toast?.(`Shared as revision ${view.review.latestRevision} of “${view.review.title}”`);
    void openReview({ reviewId: view.review.id, revision: view.review.latestRevision, page: session.state.page });
  };

  // ---- find --------------------------------------------------------------------------------------------------
  const [findText, setFindText] = useState("");
  // The words looked for last, for the next time Find opens in this PDF; emptying the field forgets them.
  const lastFind = useRef<{ generation: number; text: string } | null>(null);
  // The words came back by themselves: the match they start at is shown as the first, and gone to only on Enter or a step.
  const findHeld = useRef(false);
  const typeFind = (text: string) => {
    findHeld.current = false;
    lastFind.current = text.trim() ? { generation: session.state.generation, text } : null;
    setFindText(text);
  };
  const closeFind = () => {
    const root = rootRef.current;
    const bar = findRef.current?.closest(".findbar");
    if (root && bar?.contains(root.ownerDocument.activeElement)) {
      // Return focus before removing the focused control, but leave focus outside Find alone.
      root.querySelector<HTMLButtonElement>('[role="toolbar"] button[aria-label="Find in PDF"]')?.focus({ preventScroll: true });
      reveal();
    }
    layers.current.findOpen = false;
    setFindOpen(false);
    setFindText("");
    // The results panel came with Find and goes with it; one the person opened, or turned to another tab, stays.
    if (findBroughtSide.current && tab === "results") { layers.current.sidebar = false; setSidebar(false); }
    // Without a search its results are an empty tab.
    if (tab === "results") setTab(tabBeforeFind.current);
  };
  useEffect(() => { if (!sidebar) findBroughtSide.current = false; }, [sidebar]);
  const [findComposing, setFindComposing] = useState(false);
  const findComposition = useRef(false);
  const markFindComposition = (on: boolean) => { findComposition.current = on; setFindComposing(on); };
  const typedFind = findText.trim();
  const findPending = !findComposing && !!typedFind && typedFind !== settledFind;
  const query = findOpen && !findComposing && typedFind === settledFind ? settledFind : "";
  useEffect(() => {
    if (findComposing) return;
    const t = setTimeout(() => { if (!findComposition.current) setQuery(typedFind); }, 160);
    return () => clearTimeout(t);
  }, [typedFind, findComposing]);
  useEffect(() => {
    if ((!findOpen || presenting) && findComposition.current) {
      markFindComposition(false);
      setFindText("");
    }
  }, [findOpen, presenting]);
  const found = useMemo(() => (model && query ? searchModel(model, query, REFLOW_HITS) : { hits: [] as SearchHit[], total: 0, truncated: false }), [model, query]);
  const reflowMatchCount = found.truncated ? `${found.hits.length} shown` : String(found.total);
  const [cursor, setCursor] = useState(0);
  const liveCursor = useRef(0);
  // Before the new count shows: an Enter pressed as soon as it does must not be set back to the first match.
  // The search starts where the person is reading, as it does on the pages: at the first match from this page on, else at the first.
  const newSearch = useRef(false);
  useLayoutEffect(() => {
    const next = found.hits.findIndex((h) => h.page >= session.state.page), at = next >= 0 ? next : found.truncated ? found.hits.length - 1 : 0;
    newSearch.current = found.hits.length > 0 && !findHeld.current;
    liveCursor.current = at; setCursor(at);
  }, [model, query]);
  const jumpHit = useCallback((h: SearchHit) => { jump.leave(h.page, "find"); blockTarget.current = h.blockId; session.goto(h.page); }, []);
  // The match Find is at stands out from the others in the reading view, as it does on the pages.
  useLayoutEffect(() => {
    const pane = scroller.current, hit = reflowOn ? found.hits[cursor] : undefined;
    if (pane && reflowOn) markCurrent(pane, hit ? { blockId: hit.blockId, nth: found.hits.slice(0, cursor).filter((h) => h.blockId === hit.blockId).length } : null);
    // A new search shows its match: the pane moves only when that is not in sight already.
    if (!hit || !reflowOn || !newSearch.current || cursor !== liveCursor.current) return;
    newSearch.current = false;
    const view = pane?.getBoundingClientRect(), mark = pane?.querySelector("mark.hit.current")?.getBoundingClientRect();
    if (view && mark && (mark.top < view.top + UNDER_BARS || mark.bottom > view.bottom)) jumpHit(hit);
  }, [found, cursor, reflowOn]);
  const chooseReflowHit = (index: number) => {
    const hit = found.hits[index];
    if (!hit) return false;
    findHeld.current = false;
    liveCursor.current = index;
    setCursor(index); jumpHit(hit);
    say(`Match ${index + 1} of ${reflowMatchCount}, page ${hit.label}`);
    return true;
  };
  const stepHit = (dir: 1 | -1) => {
    const total = found.hits.length;
    if (total) chooseReflowHit((liveCursor.current + dir + total) % total);
  };
  // Another document starts with no query.
  useEffect(() => { markFindComposition(false); setFindText(""); setQuery(""); }, [s.generation]);

  // Page view finds in the pages' own text as they are read, and marks the hits on the pages. Its options are not saved.
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  // The options show while the field has text or one of them is on. Turning the last one off with the field empty hides
  // them, so focus goes back to the field instead of falling to the page.
  const setFindOption = (set: (v: boolean) => void, other: boolean) => (v: boolean) => {
    set(v);
    if (!v && !other && !findText) findRef.current?.focus();
  };
  const pageFindOn = ready && view === "page" && findOpen;
  const searchPages = useCallback((q: string, o: { matchCase: boolean; wholeWord: boolean }) => session.findInPages(q, o), []);
  useEffect(() => { if (query) labs.unlight(); }, [query]);
  const pf = usePageFind({ search: searchPages, on: pageFindOn, query, matchCase, wholeWord, extracted: s.extracted, pages: s.pages, generation: s.generation, page: s.page, stay: findHeld });
  const findOpts = useMemo(() => ({ matchCase, wholeWord }), [matchCase, wholeWord]);
  const hitAt = pf.current ? { page: pf.current.page, ordinal: pf.current.ordinal } : null;
  const scrollerFind = useMemo<ScrollerFind | null>(() => (pageFindOn && query ? { query, opts: findOpts, hit: hitAt } : null),
    [pageFindOn, query, findOpts, hitAt?.page, hitAt?.ordinal]); // the hit by value: `hitAt` is new each render
  const pageHits = useMemo(() => pf.hits.map((h) => ({ ...h, label: pageLabels?.[h.page - 1] || String(h.page) })), [pf.hits, pageLabels]);
  // Going to a hit is a jump, as a link's is: its own scroll is not reported, so the page is reported here.
  useEffect(() => {
    const g = pf.go;
    if (!g || !pageFindOn) return;
    findHeld.current = false;
    jump.leave(g.page, "find");
    pagesHandle.current?.showMark?.(g.page);
    observePage(g.page);
  }, [pf.go]);
  const currentFindResult = () => !!query && !findComposition.current && layers.current.findOpen &&
    findRef.current?.value.trim() === query && session.state.status === "ready" && s.generation === session.state.generation;
  const stepFind = (dir: 1 | -1) => {
    if (!currentFindResult()) return;
    // The first press goes to the match that is already counted as the first.
    const held = findHeld.current;
    findHeld.current = false;
    if (view !== "page") { if (held) chooseReflowHit(liveCursor.current); else stepHit(dir); return; }
    const r = held && pf.current ? pf.pick(pf.current) : pf.step(dir);
    if (r) say(`Match ${r.n} of ${r.of}${r.atLeast ? "+" : ""}, page ${pageLabels?.[r.hit.page - 1] || r.hit.page}`);
  };

  // ---- actions -----------------------------------------------------------------------------------------------
  // Keys run these, and two presses can arrive before the next render: they read the view, prefs and what is open as
  // they are now (`ui.current.view()`, `prefsRef`, `layers`), never this render's values.
  const sizeStep = (dir: 1 | -1) => {
    if (ui.current.view() === "reflow") { change((p) => ({ fontPx: p.fontPx + dir * FONT_STEP })); say(`Text size ${prefsRef.current.fontPx}`); }
    else { change((p) => ({ zoom: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, p.zoom * (dir > 0 ? 1.15 : 1 / 1.15))) })); say(`Zoom ${Math.round(prefsRef.current.zoom * 100)} percent`); }
  };
  const toggleView = () => {
    const to = ui.current.view() === "reflow" ? "page" : "reflow";
    if (to === "reflow" && session.state.textless && !session.state.textFailed) {
      say("No selectable text in this PDF.");
      return;
    }
    change({ view: to });
    // The zoom menu belongs to the page view; leaving it closes it rather than keeping the bar up with nothing open.
    const L = layers.current;
    if (L.popover === "zoom") { L.popover = ""; setPopover(""); }
    say(to === "page" ? "Page view" : "Reading view");
  };
  // Rotation is per document, so it lives in the session (saved with the reading position), not in prefs.
  const rotate = (dir: 1 | -1) => { const r = rotated(session.state.rotation, dir); session.setRotation(r); say(`Rotated to ${r} degrees`); };
  /** Where next (`1`) or previous (`-1`) goes from the page now: by the rows on screen in the page view's one-page mode,
   *  one page otherwise (`stepPage`). The rows are the effective view's, derived as the page view's are (`viewOf`: a
   *  narrow pane shows one page a row whatever spread is saved), from the live prefs, session and pane size, so a press
   *  between renders steps from where the previous one left. The keys and the bar's buttons both ask this. */
  const stepTo = (dir: 1 | -1): number => {
    const v = viewOf(prefsRef.current, session.state, { w: widthRef.current, h: heightRef.current }, false);
    // The reading view scrolls continuously, so it steps as a scrolling mode does.
    return stepPage(v.page, dir, v.pages, ui.current.view() === "page" ? v.scroll : "vertical", v.spread);
  };
  /** A move to a page by its number, a contents entry, a thumbnail or Home and End. The next or previous one is turning pages. */
  const jumpTo = (n: number) => { if (n !== stepTo(1) && n !== stepTo(-1)) jump.leave(n); go(n); };
  const cycleMode = () => { const order = ["auto", "light", "dark", "sepia"] as const; change((p) => ({ mode: order[(order.indexOf(p.mode) + 1) % order.length] })); say(`${prefsRef.current.mode} mode`); };

  const openFromInput = async (file?: File | null) => {
    if (!file) return;
    if (!isPdfPath(file.name) && file.type !== "application/pdf" && await (await import("./refsfile/plan")).isRefsFile(file)) { setRefsFiles([{ file, path: file.name }]); return; }
    if (!isPdfPath(file.name) && file.type !== "application/pdf") { setNotice(`${file.name} is not a PDF.`); return; }
    setNotice(""); setFindText(""); await session.openFile(file);
  };
  takeBrought.current = (files) => { if (files.length > 1 && files.every((f) => !isPdfPath(f.file.name))) setRefsFiles(files); else void openFromInput(files[0]?.file); };
  /** The document that comes with the Reader. Shown already, it stays as it is; another PDF here is never put away for it. */
  const sampleOpening = useRef(false);
  async function openSample() {
    if (session.state.sample || sampleOpening.current) return;
    if (occupied(session.state)) { mini.ui.openView({ view: "main", newInstance: true, params: { startWith: "sample" } }); return; }
    const generation = session.state.generation;
    sampleOpening.current = true;
    try {
      const { sampleBytes } = await import("./sample/sample");
      if (session.state.generation !== generation) return;
      setNotice(""); setFindText("");
      await session.openSample(sampleBytes(), SAMPLE_NAME);
    } catch { if (session.state.generation === generation) setNotice("Couldn’t open the sample document. Try again."); }
    finally { sampleOpening.current = false; }
  }
  // "Find it" for the PDF that could not be opened: once it is found it opens, at the page that was asked for.
  const finder = { ...home, isHere: async (to: string) => {
    const { generation, path } = session.state, asked = session.fileMissing() && path === home.hunt?.path;
    const done = await home.isHere(to);
    if (done && asked && session.state.generation === generation) retryOpening(generation);
    return done;
  } };
  const pathContext = activeContext();
  const openByPath = async (path: string, typed = false, page?: number) => {
    if (!sameWorkspace(pathContext, activeContext())) return;
    setNotice("");
    try {
      const before = session.state.generation, visit = commentsContextVisit.current;
      const opening = session.openPath(path, page);
      const started = session.state;
      // An actual new open, not an ignored submission or a same-path request already in flight.
      if (typed && pathContext && started.generation !== before && started.status === "loading") {
        typedOpening.current = { generation: started.generation, visit, context: pathContext, text: path };
      }
      await opening;
    } catch (e) { if (sameWorkspace(pathContext, activeContext())) setNotice(explain(e)); }
  };
  const [takenOff, setTakenOff] = useState<readonly string[]>([]);
  const removal = useRemoveRecent({
    docs: () => recent, problem: setNotice, reload: () => loadRecent(activeContext()),
    take: (path) => { setTakenOff((t) => [...t, path]); setRecent((r) => (r?.documents ? { ...r, documents: r.documents.filter((d) => d.path !== path) } : r)); },
  });
  const library = useLibrary({ session, s, recent, reload: () => loadRecent(activeContext()), problem: setNotice });
  const bookmarks = useBookmarks({ session, label: (page) => pageLabels?.[page - 1] || String(page), say, problem: setNotice, moves: home.moves });
  const bookmarked = bookmarks.pages.includes(s.page);
  const openRecent = (path: string) => { if (currentRecent()) void openByPath(path); };
  // Find in all PDFs, on the start screen (findall/). A passage opens as one another app names: its page, with its words lit.
  const findAll = useFindAll({ session, idle: s.status === "idle", recent, webOf: (path) => home.webOf(path)?.url, open: (path, at) => {
    const opening = openByPath(path, false, at?.page);
    if (at) void arrivalRef.current?.seek(at.text, at.page, path, opening.then(() => session.state));
  } });
  const pathVisitCurrent = (path: TypedPdfPath) => path.visit === commentsContextVisit.current && sameWorkspace(path.context, activeContext());
  const retryOpening = (generation: number) => {
    const typed = typedOpening.current;
    const opening = session.retryWorkspaceRead(generation);
    if (opening && typed?.generation === generation && pathVisitCurrent(typed) &&
        session.state.generation !== generation && session.state.status === "loading") {
      // A retry starts a new open, but the path still came from the same form and workspace visit.
      typedOpening.current = { ...typed, generation: session.state.generation };
    }
    void opening;
  };
  const backFromOpenError = (generation: number, focus: boolean) => {
    if (session.state.status !== "error" || session.state.generation !== generation) return;
    const typed = typedOpening.current;
    const recover = typed && typed.generation === generation && pathVisitCurrent(typed) && session.canCorrectWorkspacePath(generation);
    typedOpening.current = undefined;
    session.close();
    setReturnedPath(recover ? { ...typed, generation: session.state.generation, focus } : undefined);
  };

  const currentMenuPage = () => menuVisit.current === reviewedMenuVisit && s.generation === session.state.generation && s.page === session.state.page;
  const changePlaceFromMenu = (action: () => Promise<void> | undefined) => {
    if (!currentMenuPage()) return;
    setPopover("");
    void action();
  };
  const sendToAgent = async () => {
    if (!model || agentPending.current === s.generation || !currentMenuPage()) return;
    const page = model.pages[s.page - 1];
    const sel = selectionText().trim();
    const picked = sel ? selectedPages(scroller.current) : null;
    // Words selected in the page kept beside (Labs) are on that page, not on the one being read.
    const beside = (sel && !picked && labs.panel === "beside" && selectionSpot(rootRef.current, window.getSelection())?.page) || 0;
    const from = picked?.from ?? (beside || s.page), to = picked?.to ?? from;
    const text = sel || page?.text || "";
    const source = passageSource(s, from, picked || beside ? sel : "");
    agentPending.current = s.generation;
    paintHandoffs(n => n + 1);
    setPopover("");
    setNotice("");
    const unconfirmed = "Could not confirm the handoff. Check Agent before trying again.";
    try {
      const r = await mini.intents.send({ intent: "ask.agent", data: { prompt: sel ? `Explain this passage from “${s.title}” (${pagesWords(from, to)}).` : `Summarize page ${s.page} of “${s.title}”.`, attachments: [{ kind: "text", title: `${s.title}, ${to > from ? pagesWords(from, to) : `p. ${from}`}`, text: textWithWeb(upTo(text, 12_000), home.web?.url), ...(source ? { from: source } : {}) }] } });
      if (s.generation !== session.state.generation || r.ok) return;
      if (r.status === "pending") setNotice("Sending to Agent is waiting for approval in Requests.");
      else if (r.status === "none") setNotice("No Agent is installed to send this to.");
      else if (r.status === "denied") setNotice("The handoff to Agent was declined.");
      else if (r.status !== "cancelled") setNotice(unconfirmed);
    } catch {
      if (s.generation === session.state.generation) setNotice(unconfirmed);
    } finally {
      if (agentPending.current === s.generation) {
        agentPending.current = undefined;
        if (s.generation === session.state.generation) paintHandoffs(n => n + 1);
      }
    }
  };
  const [notesHasSelection, setNotesHasSelection] = useState(false);
  // "Send to…" (sendTo.ts): what is selected on the pages while the More menu is open.
  const [passage, setPassage] = useState<SelectedPages | null>(null);
  const passageNow = (at: SelectedPages | null) => {
    if (!model || !at) return null;
    const words = (paragraphsOn() && selectedParagraphs(scroller.current, model)) || at.text;
    return passageRequest({ title: s.title, path: s.path }, { text: words, from: at.from }, citation(s.title, model, at.from, undefined, at.to).label);
  };
  const sendPassage = () => {
    if (!currentMenuPage()) return;
    const req = passageNow(passage);
    setPopover("");
    if (req) void sendTo(mini, req);
  };
  /** The page itself, as a picture with the way back to it: a chart or a figure is no words. */
  const sendPage = async () => {
    if (!currentMenuPage() || !session.doc || !model) return;
    setPopover("");
    const { doc } = session, page = s.page;
    try {
      const drawn = await pagePicture(doc, page, s.rotation), copy = drawn && await smallPicture(drawn, PICTURE_SENT);
      const req = copy && pictureRequest(copy, { title: citation(s.title, model, page).label, back: s.path ? { view: "main", params: { path: s.path, page } } : null });
      if (!req) throw new Error("not drawn");
      if (session.doc === doc) await sendTo(mini, req);
    } catch { mini.ui.toastError("This page could not be made into a picture. Try again."); }
  };
  // Voice reads the chapter, or on from here, beside the pages (voiceHandoff.ts). The Reader's own voice (Labs) has its row instead.
  const aloudChapter = useMemo(() => (popover === "more" && !aloud.on ? chapterHere(model, s.outline, wordsLeft, s.page) : null), [popover, aloud.on, model, s.outline, wordsLeft, s.page]);
  const readInVoice = (chapter: AloudChapter | null) => {
    if (!model || !currentMenuPage()) return;
    const view = aloudFrom({ model, doc: { title: s.title, path: s.path }, page: chapter ? s.page : passage?.from ?? s.page, chapter, selected: passage?.text });
    setPopover("");
    if (view) mini.ui.openView(view); else setNotice("There are no words to read aloud here.");
  };
  // A selection drawn with the pointer takes the words it cuts whole as it is let go, so the shell's card beside it (Save to Notes,
  // Copy, Explain) gets what the page shows as selected. Before the SDK's own listener reads it.
  useEffect(() => {
    const letGo = (e: MouseEvent) => { if (e.button === 0) selectWholeWords(scroller.current); }, dragEnds = scroller.current && keepDragToLine(scroller.current);
    document.addEventListener("mouseup", letGo, true);
    return () => { document.removeEventListener("mouseup", letGo, true); dragEnds?.(); };
  }, []);
  // The same, for "Send to…" on the shell's card beside the selection.
  const selectedPassage = useRef(passageNow); selectedPassage.current = passageNow;
  useEffect(() => answerSelection(mini, () => selectedPassage.current(selectedPages(scroller.current))), []);
  // "Take notes beside this" (notebook/): the note this PDF's words go to.
  const readingNote = useReadingNote({ path: s.status === "ready" ? s.path : "", title: s.title, page: s.page, web: home.web?.url }, () => {
    const at = selectedPages(scroller.current);
    return at && model ? { text: (paragraphsOn() && selectedParagraphs(scroller.current, model)) || at.text, from: at.from, source: citation(s.title, model, at.from, undefined, at.to).label } : at;
  }, popover === "more" && !!passage);
  openNotes.current = readingNote.open;
  useLayoutEffect(() => {
    if (popover !== "more") return;
    const doc = scroller.current?.ownerDocument;
    if (!doc) return;
    const update = () => { setNotesHasSelection(!!selectionOn(scroller.current, s.page)); setPassage(selectedPages(scroller.current)); };
    update();
    doc.addEventListener("selectionchange", update);
    return () => doc.removeEventListener("selectionchange", update);
  }, [popover, s.generation, s.page]);
  const sendToNotes = async () => {
    if (!model || notesPending.current === s.generation || !currentMenuPage()) return;
    selectWholeWords(scroller.current);
    const picked = selectionOn(scroller.current, s.page), sel = picked?.text ?? "", from = picked?.from ?? s.page;
    const c = citation(s.title, model, from, sel || undefined, picked?.to);
    // Notes' capture sheet opens with the selection (or the page's text) and where it came from; nothing is saved until the
    // person presses Save there (notesHandoff.ts).
    const chosen = (sel && paragraphsOn() && selectedParagraphs(scroller.current, model)) || sel;
    const handoff = shareText({ title: s.title, path: s.path, page: from, web: home.web?.url }, chosen, model.pages[s.page - 1]?.text ?? "", c.text, citation(s.title, model, from, undefined, picked?.to).text);
    notesPending.current = s.generation;
    paintHandoffs(n => n + 1);
    setPopover("");
    setNotice("");
    const unconfirmed = "Could not confirm the handoff. Check Notes or the app you chose before trying again.";
    try {
      const r = await mini.intents.send(handoff);
      if (s.generation !== session.state.generation || r.ok) return;
      if (r.status === "pending") setNotice("Saving to Notes is waiting for approval in Requests.");
      else if (r.status === "none") setNotice("No Notes app is installed to save this to.");
      else if (r.status === "denied") setNotice("The handoff was declined.");
      else if (r.status !== "cancelled") setNotice(unconfirmed);
    } catch {
      if (s.generation === session.state.generation) setNotice(unconfirmed);
    } finally {
      if (notesPending.current === s.generation) {
        notesPending.current = undefined;
        if (s.generation === session.state.generation) paintHandoffs(n => n + 1);
      }
    }
  };
  // "Make an app from this…" (labs): Builder opens with the selected words, or with the PDF's text (makeAppFrom.ts).
  const makeApp = useMakeApp();
  const makeAppFromThis = () => {
    if (!model || !currentMenuPage()) return;
    const picked = selectionOn(scroller.current, s.page), at = { title: s.title, path: s.path, page: picked?.from ?? s.page };
    const seed = picked ? passageSeed(at, (paragraphsOn() && selectedParagraphs(scroller.current, model)) || picked.text) : pdfSeed(at, model.text);
    setPopover("");
    setNotice("");
    if (!seed) return;
    const failed = () => { if (s.generation === session.state.generation) setNotice("Could not make an app from this PDF. Try again."); };
    try { mini.intents.send(makeAppRequest(seed)).catch(failed); } catch { failed(); }
  };
  // "Make flashcards": the Agent opens with the selected words, or with the PDF's text (makeCardsFrom.ts).
  const makeCards = () => {
    if (!model || !currentMenuPage()) return;
    const picked = selectionOn(scroller.current, s.page), at = { title: s.title, path: s.path, page: picked?.from ?? s.page };
    const ask = picked ? cardsFromPassage(at, (paragraphsOn() && selectedParagraphs(scroller.current, model)) || picked.text) : cardsFromPdf(at, model.pages);
    setPopover("");
    setNotice("");
    if (ask) void askForCards(mini, ask).then((problem) => { if (problem && s.generation === session.state.generation) setNotice(problem); });
  };
  // Mini itself says when no app takes it: only a send that broke is said here.
  const addToTask = () => {
    const link = currentMenuPage() ? toTask({ title: s.title, path: s.path, page: s.page }) : null;
    if (!link) return;
    setPopover("");
    setNotice("");
    void Promise.resolve(mini.intents.send(link)).catch(() => { if (s.generation === session.state.generation) setNotice("This PDF could not be handed over. Try again."); });
  };
  // "Add to project…" (labs: Projects): the workspace PDF shown here, by the id of its row in the sidebar. Mini asks which project.
  const canAddToProject = useCanAddToProject(), projectPath = canAddToProject ? shownPath(s, session.inThisWorkspace()) : "";
  const askProject = () => {
    const problem = addToProject([{ id: places.pinned ? projectPath : openRowId(projectPath), title: s.title.trim() || projectPath.slice(projectPath.lastIndexOf("/") + 1) }]);
    setPopover("");
    if (problem) setNotice(problem);
  };
  // "Save PDF to Notes" and "Where you used this PDF": Notes' own views, for a workspace PDF (a picked file has no path to name).
  const openInNotes = (target: { app: string; view: string; slot: "pane" | "sidebar-panel"; params: Record<string, unknown> } | null) => {
    if (!target || !currentMenuPage()) return;
    setPopover("");
    setNotice("");
    try { mini.ui.openView(target); } catch { setNotice("Notes could not be opened. Check that Notes is installed."); }
  };
  const citationRequest = useRef(0);
  // The PDF as a reference in the person's style (cite/); with words selected, the words first and the page they are on.
  const copyCitation = async (whole = false) => {
    if (!whole && !currentMenuPage()) return;
    if (!whole) selectWholeWords(scroller.current);
    const picked = whole ? null : selectionOn(scroller.current, s.page), quote = picked?.text.replace(/\s+/g, " ").trim();
    // The number printed on the page, where the PDF says it.
    const printed = (n: number) => { const label = Number(pageLabels?.[n - 1]); return Number.isSafeInteger(label) && label > 0 ? label : n; };
    const reference = cite.text(quote && picked ? { page: printed(picked.from), pageTo: printed(picked.to) } : undefined), text = quote && cite.style !== "bibtex" ? `“${quote}”\n${reference}` : reference;
    const request = ++citationRequest.current;
    const current = () => request === citationRequest.current && s.generation === session.state.generation && (whole || s.page === session.state.page);
    setPopover("");
    try {
      await navigator.clipboard.writeText(text);
      if (current()) mini.ui.toast("Citation copied");
    } catch {
      if (current()) setNotice(text);
    }
  };

  // Where on the web the PDF came from (home/): opened in the Browser, or its address copied.
  const openWebPage = () => {
    if (!home.web) return;
    setPopover("");
    setNotice("");
    try { mini.ui.openView(sourceView({ kind: "page", ...home.web })); } catch { setNotice("The Browser could not be opened. Check that Browser is installed."); }
  };
  const copyWebAddress = async () => {
    const url = home.web?.url;
    if (!url) return;
    try { await navigator.clipboard.writeText(url); mini.ui.toast("Address copied"); } catch { setNotice(url); }
  };

  // "Copy file path": the workspace path of the open PDF, for pasting elsewhere.
  const copyPath = async () => {
    const path = s.path;
    if (!path || !currentMenuPage()) return;
    setPopover("");
    try {
      await navigator.clipboard.writeText(path);
      mini.ui.toast("File path copied");
    } catch {
      setNotice(path);
    }
  };

  // ---- keyboard ----------------------------------------------------------------------------------------------
  // A key acts on the state the previous key left, whether or not a render came between them, so nothing here reads this
  // render's values: the page and status are the session's, the view and prefs `prefsRef`'s, what is open `layers`'.
  // Each is up to date the moment it changes.
  const commands: Record<CommandId, () => void> = {
    next: () => go(stepTo(1)),
    prev: () => go(stepTo(-1)),
    first: () => jumpTo(1),
    last: () => jumpTo(session.state.pages),
    goBack: jump.back,
    gotoPage: () => { reveal(true); pageInput.current?.focus(); },
    toggleView,
    cycleMode,
    toggleHdr: () => { change((p) => ({ hdr: !p.hdr })); say(prefsRef.current.hdr ? "Extra contrast on" : "Extra contrast off"); },
    sizeUp: () => sizeStep(1),
    sizeDown: () => sizeStep(-1),
    zoomReset: () => { change({ zoom: 1 }); say("Zoom reset"); },
    rotateRight: () => rotate(1),
    rotateLeft: () => rotate(-1),
    // The same flip as the Appearance popover's Hand tool switch, announced as Extra contrast's is.
    toggleHand: () => { change((p) => ({ tool: p.tool === "hand" ? "select" : "hand" })); say(prefsRef.current.tool === "hand" ? "Hand tool on" : "Hand tool off"); },
    lineHeight: () => change((p) => ({ lineHeight: nextLineHeight(p.lineHeight) })),
    toggleSidebar: () => { const L = layers.current; L.sidebar = !L.sidebar; setSidebar(L.sidebar); },
    find: () => ui.current.focusFind(),
    // With Find closed they open it, at the words looked for last.
    findNext: () => { if (layers.current.findOpen && findText.trim()) stepFind(1); else ui.current.focusFind(); },
    findPrev: () => { if (layers.current.findOpen && findText.trim()) stepFind(-1); else ui.current.focusFind(); },
    present: () => present("key"),
    // The bar lies over the top of the page.
    selectText: () => { if (selectParagraph(scroller.current, 60)) scroller.current?.focus({ preventScroll: true }); },
    bookmark: () => void bookmarks.toggle(),
    draw: () => draw.toggle(),
    print: openPrint,
    properties: openProperties,
    saveCopy: saveACopy,
    shortcuts: openShortcuts,
    escape: () => {
      const L = layers.current;
      if (L.presenting) leavePresenting();
      else if (L.popover) { L.popover = ""; setPopover(""); } else if (L.findOpen) { closeFind(); } else if (follow.on) follow.stop(); else if (study.open) study.setOpen(false); else if (L.sidebar) { L.sidebar = false; setSidebar(false); }
      else if (labs.brief) labs.unlight();
    },
  };
  const keyCommands = useRef(commands);
  keyCommands.current = commands;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || (findComposition.current && e.target === findRef.current)) return;
      // The Properties and Keyboard shortcuts sheets are modal: the reader's keys do nothing under them. A sheet's own focus
      // scope takes Escape (and stops it before it gets here), so one press closes the sheet and nothing under it.
      if (layers.current.print) {
        // The dialog is modal: its own Escape closes it; the browser's own print dialog never opens under it.
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "p") e.preventDefault();
        return;
      }
      if (layers.current.properties || layers.current.shortcuts) return;
      const id = matchKey(e, { ready: session.state.status === "ready", typing: isTyping(e.target), view: ui.current.view(), presenting: layers.current.presenting, selecting: !!selectionText() });
      if (!id) {
        const step = stepComment.current && matchCommentKey(e, { ready: session.state.status === "ready", typing: isTyping(e.target), view: ui.current.view(), presenting: layers.current.presenting });
        if (step) { e.preventDefault(); stepComment.current?.(step === "prevComment"); }
        else if (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp") && !isTyping(e.target) && selectionText() && extendLine(scroller.current, e.key === "ArrowDown")) e.preventDefault();
        return;
      }
      if (id === "escape" && e.repeat) return;
      if (id !== "escape") e.preventDefault();
      keyCommands.current[id]();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---- links on a page ---------------------------------------------------------------------------------------
  // The follower decides; this only gives it the Reader's side effects. Each opened document gets its own, so a send
  // pending in one holds nothing back in the next, and a destination still being resolved when another document opens
  // does not move the new one.
  const follower = useRef<{ doc: PdfDocument; follow: Follow } | null>(null);
  const onLink = (t: LinkTarget) => {
    const doc = session.doc;
    if (!doc) return;
    if (follower.current?.doc !== doc) follower.current = { doc, follow: makeFollower(linkDeps(doc)) };
    void follower.current.follow(t);
  };
  const linkDeps = (doc: PdfDocument): FollowDeps => ({
    doc,
    current: () => session.doc === doc,
    now: () => performance.now(), // monotonic: a wall-clock change does not stretch the hold window
    rotation: () => session.state.rotation,
    // A jump's own scroll is not reported (it lands on the scroller's pin), so the page is reported here, as the
    // wheel's page turn does. Through `session.goto` the point on the page would be lost.
    goto: (page, pos) => {
      if (session.doc !== doc || !pagesHandle.current) return;
      jump.leave(page);
      pagesHandle.current.scrollToPage(page, pos);
      observePage(page);
    },
    run: (action) => keyCommands.current[action](),
    // Kin: a link followed in a pinned PDF names its row (`kinFrom`; the host stamps the Reader as sender).
    openUrl: (url) => { const row = placesRef.current?.rowNow(); return mini.intents.send({ intent: "open.url", data: row ? { url, kinFrom: row } : { url } }); },
    copy: (text) => navigator.clipboard.writeText(text),
    toast: (text) => mini.ui.toast(text),
    notice: setNotice,
  });

  // ---- drag a PDF in --------------------------------------------------------------------------------------
  const onDragOver = (e: DragEvent) => {
    if (!Array.from(e.dataTransfer?.types ?? []).includes("Files")) return;
    e.preventDefault();
    setDragging(true);
  };
  const onDrop = (e: DragEvent) => {
    setDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    e.preventDefault();
    void openFromInput(file);
  };

  // What is open, innermost first (the order Escape closes it in). Mutated as a key opens or closes a layer, so the next
  // key sees it before the render does: two quick Escapes close two layers, and Escape right after S closes the sidebar.
  const layers = useRef({ popover: "", findOpen: false, sidebar: false, properties: false, shortcuts: false, print: false, presenting: false });
  layers.current = { popover, findOpen, sidebar, properties: propertiesOpen, shortcuts: shortcutsOpen || (!presenting && (!!labs.tables.shown || !!team?.asking)), print: printOpen, presenting: layers.current.presenting };
  const chapter = chapterAt(s.outline, s.page);
  const progress = s.extracted < s.pages ? `Reading the text… ${s.extracted} of ${s.pages} pages` : "";
  const narrowClose = () => {
    if (width >= 700) return;
    const sidebar = rootRef.current?.querySelector<HTMLElement>(".side");
    if (sidebar?.contains(sidebar.ownerDocument.activeElement)) scroller.current?.focus({ preventScroll: true });
    setSidebar(false);
  };
  const onSidePage = (n: number) => {
    if (s.generation !== session.state.generation || session.state.status !== "ready") return;
    jumpTo(n);
    narrowClose();
  };
  // Both views share the Pages panel; it is mounted only while its tab is open.
  const pagesPanel = session.doc
    ? <Thumbnails doc={session.doc} pages={s.pages} current={s.page} labels={pageLabels} rotation={s.rotation} queue={queue} gen={s.generation} onPick={onSidePage} />
    : undefined;
  // One notice at a time, the most important first; "N more" shows the rest until the waiting list changes.
  const waiting = orderNotices({
    alert: !!notice && s.status !== "idle",
    taken: !!session.folder.taken,
    copy: ready && copy.preparing !== null,
    changed: ready && session.changedOutside,
    another: !!home.other,
    partial: reflowOn && !!s.textFailed,
  });
  const waitingKey = waiting.join(" ");
  const [allNoticesFor, setAllNoticesFor] = useState<string | null>(null);
  useEffect(() => { setAllNoticesFor((k) => (k === waitingKey ? k : null)); }, [waitingKey]);
  const shownNotices = allNoticesFor === waitingKey ? waiting : waiting.slice(0, 1);
  // The "N more" link goes away once pressed, so focus moves on to the first notice it brought back.
  const noticesRef = useRef<HTMLDivElement>(null);
  const focusMoreNotices = useRef(false);
  const noticesBox = useLeaving(noticesRef), findBar = useLeaving<HTMLDivElement>(), dropCard = useLeaving<HTMLDivElement>();
  const showAllNotices = () => { focusMoreNotices.current = true; setAllNoticesFor(waitingKey); };
  useEffect(() => {
    if (!focusMoreNotices.current || allNoticesFor !== waitingKey) return;
    focusMoreNotices.current = false;
    const next = noticesRef.current?.children[1] ?? rootRef.current?.querySelector(".notice.partial");
    (next?.querySelector("button") ?? (next instanceof HTMLElement ? next : null))?.focus();
  }, [allNoticesFor, waitingKey]);
  const side = {
    tab, onTab: setTab, outline: s.outline, times: chapterTime?.times, outlineRead: s.outlineRead, textFailed: s.textFailed,
    chapter, query, textReady: !!model || s.textless, progress: progress || "Reading the text…",
    noWords: isScan(s) ? SCAN_WORDS : undefined, onPage: onSidePage, onClose: () => setSidebar(false), onFind: () => ui.current.focusFind(), pagesPanel,
    bookmarks: <BookmarkList current={s.page} onPage={onSidePage} onRemove={(n) => void bookmarks.remove(n)}
      rows={bookmarks.pages.map((page) => ({ page, label: pageLabels?.[page - 1] || String(page), words: bookmarkWords(page, s.outline, model) }))} />,
  };
  // The workspace folder's other PDFs are one press away, under what there is to go on reading. Not one just taken off that list.
  const folderLeft = useRef<FolderLeft>({});
  const folderFinds = useFolderPdfs(s.status === "idle" && currentRecent() && !!recentRead?.documents && !session.folder.closed, activeContext()?.workspace, [...recent.map((d) => d.path), ...takenOff]);
  const barHidden = !chrome && ready && !popover && !sidebar && !findOpen;

  const stageBody = () => {
    if (s.status === "idle") {
      const seed = returnedPath?.generation === s.generation && pathVisitCurrent(returnedPath) ? returnedPath : undefined;
      const client = reviewClient();
      const focusClosedPath = focusAfterClose?.generation === s.generation && focusAfterClose.visit === commentsContextVisit.current;
      return <Empty key={seed?.generation} initialPath={seed?.text} focusInitialPath={seed?.focus || focusClosedPath} recent={recent} recentLoading={recentLoading}
        onRetryRecent={retryRecent} notice={notice} onRetryReview={retryReview} library={library} onOpenLibrary={(path) => void openByPath(path)} onPick={() => fileInput.current?.click()}
        onOpen={(path) => void openByPath(path, true)} onOpenRecent={openRecent} onRemoveRecent={removal.remove} onShortcuts={openShortcuts} onGet={webPdf.get} webCard={webCard}
        coming={dates?.coming} find={session.folder.closed ? undefined : findAll} inFolder={folderFinds} folder={{ list: session.folder.closed ? undefined : listPdfs, left: folderLeft.current, workspace: activeContext()?.workspace }} onSample={() => void openSample()}
        marked={{ open: marksOpen, toggle: () => { allExcerpts.setScope(marksOpen ? "this" : "project"); study.setOpen(!marksOpen); } }}
        reviews={labs.on.reviewMarks && isTeamWorkspace(mini.context) && client ? <ReviewsHere client={client} onOpen={(r) => void openReview(r)} /> : undefined} />;
    }
    if (s.status === "loading") return <Waiting class="center" role="status"><Spinner size={18} /><p>Opening {s.name}…</p></Waiting>;
    if (s.status === "error") {
      // The first sentence says what happened, and the rest what to do about it.
      const [, what = s.error, then] = /^(.+?[.!?])\s+(.+)$/s.exec(s.error) ?? [];
      return <div class="center err" role="alert">
        <EmptyState icon="warn" title={<>{what} </>} sub={then} action={<>
          {session.fileMissing() && <Button kind="primary" onClick={() => home.find(s.path)}>Find it</Button>}
          {session.canRetryWorkspaceRead(s.generation) && <Button onClick={() => retryOpening(s.generation)}>Retry opening PDF</Button>}
          <Button onClick={(event) => backFromOpenError(s.generation, event.currentTarget === rootRef.current?.ownerDocument.activeElement)}>Back</Button>
        </>} />
      </div>;
    }
    if (s.status === "password") {
      const current = () => session.state.generation === s.generation && session.state.status === "password";
      return <PasswordForm key={s.generation} name={s.name} retry={s.passwordRetry}
        onSubmit={(pw) => { if (current()) void session.submitPassword(pw); }}
        onCancel={() => { if (current()) void session.close(); }} />;
    }
    if (view === "reflow") {
      if (reflowModel) return <>
        {s.textFailed && shownNotices.includes("partial") && <div class="notice partial"><span role="status">Reader could prepare only part of the text.</span><Button onClick={() => change({ view: "page" })}>Show the pages</Button></div>}
        {paper.reading}
        <Reflow model={reflowModel} title={s.title} query={query} fontPx={prefs.fontPx} lineHeight={prefs.lineHeight} incomplete={s.textFailed} lit={labs.lit} terms={termIndex} onTable={labs.on.tables ? labs.tables.showBlock : undefined} notes={marks} team={teamReading} own={ownReading} pass={presenting ? null : pass} stop={sitting?.stop} beside={echoes?.reading} />
        {aloud.inFlow}
      </>;
      if (s.textFailed) return <div class="center"><Icon name="doc" size={22} /><p role="status">Reader couldn't prepare the text for this PDF.</p><Button onClick={() => change({ view: "page" })}>Show the pages</Button></div>;
      if (s.textless) return <div class="center"><Icon name="doc" size={22} /><p><b>No text to show.</b> This PDF looks like a scan: each page is a picture.</p><Button onClick={() => change({ view: "page" })}>Show the pages</Button></div>;
      return <Waiting class="center" role="status"><Spinner size={18} /><p>{progress || "Preparing readable text…"}</p></Waiting>;
    }
    if (s.status !== "ready" || !session.doc) return null;
    const pageView = viewOf(readable(fill.on || cover.on, width, prefs), { page: s.page, pages: s.pages, rotation: s.rotation }, { w: width, h: height }, presenting);
    const scrollerEl = <PageScroller doc={session.doc} view={pageView} labels={pageLabels} gen={s.generation} queue={queue} onPage={observePage} onZoom={zoomTo} onShownZoom={showZoom} onLink={onLink} find={presenting ? scrollerFind : labs.find ?? scrollerFind} study={presenting ? null : withTeam(recallMarks(study.scroller, recall.recall, recall.now, recallCovered, recall.on), recall.round ? [] : team?.marks ?? [], openCard)} over={draw.over(presenting ? undefined : cover.over ?? fill.over ?? withStop(labs.on.tables || labs.blanks.lit ? overPage : undefined, sitting?.stop), pageLabels)} forms={fill.on && !presenting} overDrawn={withEchoes(echoes, aloud.over(overPages))} handle={setPagesHandle} />;
    if (!presenting || !presented) return scrollerEl;
    const current = () => layers.current.presenting && presented.visit === presentVisit.current
      && session.state.status === "ready" && presented.generation === session.state.generation && ui.current.view() === "page";
    return <Presentation key={presented.visit} page={s.page} pages={s.pages} onGo={go} onExit={leavePresenting}
      loading={<div class="center"><p role="status">Opening presentation…</p>
        <Button onClick={() => { if (current()) leavePresenting(); }}>Back to PDF</Button></div>}
      onLoadFailed={() => {
        if (!current()) return;
        leavePresenting();
        setNoticeEntry({ text: "Couldn’t open presentation. Your PDF is still open.", presentationGeneration: presented.generation });
      }}>{scrollerEl}{labs.on.phonePresent && <Stage s={s} study={study} go={go} end={leavePresenting} />}</Presentation>;
  };

  // The control with the keyboard went away with what it was in: a closed sidebar gives it to its bar button, and the start
  // screen (a PDF was chosen) or a notice to the document, where the arrows, Space and Page Down scroll.
  useKeepFocus(rootRef, (region) => {
    if (region.startsWith("review") || (region.startsWith("study") && rootRef.current?.querySelector(".side.study"))) return; // the review and the Study panel place their own
    const button = region.startsWith("sidebar") ? rootRef.current?.querySelector<HTMLElement>('[role="toolbar"] button[aria-label="Contents and search results"]') : null;
    (button ?? scroller.current)?.focus({ preventScroll: true });
  });

  const menuRow = (icon: string, label: string, run: () => void, keys?: string) => <button type="button" role="menuitem" aria-keyshortcuts={keys} onClick={() => { setPopover(""); run(); }}><Icon name={icon} size={14} />{label}</button>;
  return (
    <div ref={rootRef} class="reader" data-status={s.status} data-reading={reading} data-view={view} data-hdr={prefs.hdr ? "on" : "off"} data-chrome={barHidden ? "away" : "shown"}
      onPointerMove={(e) => { if (ready && e.clientY - (rootRef.current?.getBoundingClientRect().top ?? 0) < 90) reveal(); }}
      onDragOver={onDragOver} onDragLeave={(e) => { if (dragLeft(e, e.currentTarget)) setDragging(false); }} onDrop={onDrop}>
      <input ref={fileInput} type="file" accept="application/pdf,.pdf,.bib,.ris" class="sr" tabIndex={-1} aria-hidden="true" onChange={(e) => { const i = e.currentTarget as HTMLInputElement; void openFromInput(i.files?.[0]); i.value = ""; }} />
      {ready && !presenting && <div class="reveal" onPointerEnter={() => reveal()} aria-hidden="true" />}
      {ready && !presenting && (
        <Bar hidden={barHidden} onReveal={() => reveal()} page={s.page} pages={s.pages} view={view} prefs={prefs} sidebar={sidebar} findOpen={findOpen} appearanceOpen={popover === "appearance"} moreOpen={popover === "more"}
          zoomOpen={popover === "zoom"} shownZoom={shownZoom} onZoomMenu={() => setPopover(popover === "zoom" ? "" : "zoom")}
          onChange={change} canReflow={!s.textless} onPage={jumpTo} stepTo={stepTo} onSidebar={() => setSidebar((v) => !v)} onFind={() => (findOpen ? closeFind() : ui.current.focusFind())}
          onAppearance={() => setPopover(popover === "appearance" ? "" : "appearance")} onMore={() => setPopover(popover === "more" ? "" : "more")} onView={toggleView}
          onSizeStep={sizeStep} pageInput={pageInput} labels={pageLabels}
          onLeavePageField={() => scroller.current?.focus({ preventScroll: true })} />
      )}
      {ready && !presenting && findOpen && (
        <div ref={findBar} class="lg findbar" role="search" data-mini-region="find-bar" data-mini-region-label="Find bar"><span class="lg-filter" aria-hidden="true" /><span class="lg-overlay" aria-hidden="true" /><span class="lg-specular" aria-hidden="true" />
          <div class="lg-body">
            <Icon name="search" size={14} />
            <input ref={findRef} spellcheck={false} value={findText} placeholder={model || view === "page" ? "Find in PDF" : progress || "Preparing text…"} aria-label="Find in PDF" disabled={view !== "page" && !model && !s.textless}
              onCompositionStart={() => markFindComposition(true)}
              onCompositionEnd={(e) => {
                if (!findComposition.current) return;
                typeFind(e.currentTarget.value);
                markFindComposition(false);
              }}
              onBlur={() => {
                if (!findComposition.current) return;
                setFindText(settledFind);
                markFindComposition(false);
              }}
              onInput={(e) => typeFind((e.currentTarget as HTMLInputElement).value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || findComposition.current || e.isComposing || e.keyCode === 229) return;
                e.preventDefault();
                if (!e.repeat) stepFind(e.shiftKey ? -1 : 1);
              }} />
            {/* The "/" key comes back here from the page; its keycap shows while the field is empty and not in use. */}
            {!findText && <span class="find-key" aria-hidden="true"><Kbd>/</Kbd></span>}
            {view === "page"
              ? <span class="count" aria-live="polite" aria-busy={findPending || pf.searching ? "true" : undefined}>{isScan(s) ? query && <span class="sr">{SCAN_WORDS}</span> : pf.count}</span>
              : <span class="count" aria-live="polite">{query && model ? (found.total ? `${cursor + 1} of ${reflowMatchCount}` : "No matches") : ""}</span>}
            {/* At rest the bar is the field and Close. The steps arrive with a query; the count above stays mounted (and
                empty) so its live region is in place before the first result is announced. */}
            {findText && <>
              <button type="button" class="tool plain" aria-label="Previous match" title="Previous match (Shift+Enter)" onClick={() => stepFind(-1)} disabled={!(view === "page" ? pf.hits : found.hits).length}><Icon name="up" size={14} /></button>
              <button type="button" class="tool plain" aria-label="Next match" title="Next match (Enter)" onClick={() => stepFind(1)} disabled={!(view === "page" ? pf.hits : found.hits).length}><Icon name="down" size={14} /></button>
            </>}
            <button type="button" class="tool plain" aria-label="Close find" title="Close find (Esc)" onClick={closeFind}><Icon name="x" size={14} /></button>
            {findPending && <span class="searching">Searching…</span>}
            {view === "page" && query && isScan(s) && !(sidebar && tab === "results") && <p class="opts scan" aria-hidden="true">{SCAN_WORDS}</p>}
            {view === "page" && !isScan(s) && (findText || matchCase || wholeWord) && <div class="opts">
              <label class="opt"><Toggle on={matchCase} onChange={setFindOption(setMatchCase, wholeWord)} label="Match case" /><span aria-hidden="true">Match case</span></label>
              <label class="opt"><Toggle on={wholeWord} onChange={setFindOption(setWholeWord, matchCase)} label="Whole words" /><span aria-hidden="true">Whole words</span></label>
              {/* Outside the count's live region: progress is not announced as it goes. */}
              {pf.searching && <span class="searching">{pf.searching}</span>}
            </div>}
          </div>
        </div>
      )}
      {ready && !presenting && popover === "appearance" && <Appearance prefs={prefs} view={view} spreadsAllowed={spreadsAllowed({ w: width, h: height }, false)} onChange={change} onRotate={rotate} onClose={() => setPopover("")} />}
      {ready && !presenting && popover === "more" && (
        <Menu name="more" label="More" opener='button[aria-label="More"]'>
          <button type="button" role="menuitem" onClick={() => { setPopover(""); fileInput.current?.click(); }}><Icon name="folder" size={14} />Open file…</button>
          {/* These two need the page's words: a scan has none, so they are not offered. */}
          {!s.textless && <button type="button" role="menuitem" disabled={!model || sendingToAgent} onClick={() => void sendToAgent()}><Icon name="agent" size={14} />Ask the Agent about this {selectionText().trim() ? "selection" : "page"}</button>}
          {passage && readingNote.add && <button type="button" role="menuitem" onClick={() => { if (!currentMenuPage()) return; setPopover(""); readingNote.add?.run(); }}><Icon name="note" size={14} />{readingNote.add.words}</button>}
          {passage && readingNote.table && <button type="button" role="menuitem" onClick={() => { if (!currentMenuPage()) return; setPopover(""); readingNote.table?.run(); }}><Icon name="grid" size={14} />{readingNote.table.words}</button>}
          {!s.textless && <button type="button" role="menuitem" disabled={!model || savingToNotes} onClick={() => void sendToNotes()}><Icon name="note" size={14} />Save {notesHasSelection ? "selection" : "page"} to Notes</button>}
          {aloudChapter && <button type="button" role="menuitem" onClick={() => readInVoice(aloudChapter)}><Icon name="speaker" size={14} />Read this chapter aloud</button>}
          {!aloud.on && !s.textless && <button type="button" role="menuitem" disabled={!model || model.partial} onClick={() => readInVoice(null)}><Icon name="speaker" size={14} />Read aloud from {passage ? "the selection" : s.page > 1 ? "this page" : "the start"}</button>}
          {passage && model && <button type="button" role="menuitem" onClick={sendPassage}><Icon name="send" size={14} />{SEND_TO}</button>}
          {makeApp && notesHasSelection && <button type="button" role="menuitem" disabled={!model} onClick={makeAppFromThis}><Icon name="puzzle" size={14} />{MAKE_APP_LABEL}</button>}
          {bookmarks.can && <button type="button" role="menuitem" aria-keyshortcuts={ariaKeys("bookmark")} onClick={() => { setPopover(""); void bookmarks.toggle(); }}><Icon name="bookmark" size={14} />{bookmarked ? "Remove bookmark" : "Bookmark this page"}</button>}
          <button type="button" role="menuitem" disabled={!model && !s.textless} onClick={() => void copyCitation()}><Icon name="copy" size={14} />Copy citation</button>
          {projectPath && <button type="button" role="menuitem" onClick={askProject}><Icon name="folder" size={14} />{ADD_TO_PROJECT}</button>}
          {aloud.on && !recall.round && <AloudRow s={s} selection={notesHasSelection} onStart={() => { setPopover(""); aloud.start(notesHasSelection); }} onProblem={(t) => { setPopover(""); setNotice(t); }} />}
          <RowGroups groups={[
            { id: "write", label: "Write and mark", icon: "edit", rows: [
              !cover.on && !draw.on && fill.row(() => setPopover("")),
              !fill.on && !draw.on && cover.row(() => setPopover("")),
              !fill.on && !cover.on && draw.row(() => setPopover("")),
              labs.on.blanks && menuRow("edit", "Blanks in this form", () => labs.open("blanks")),
            ] },
            { id: "study", label: `Study and keep${team?.fresh ? ` (${team.fresh} new)` : ""}`, icon: "layers", rows: [
              study.lab && menuRow("layers", `${study.study.excerpts.length || team?.fresh ? "Study this PDF" : "Start studying this PDF"}${team?.fresh ? ` (${team.fresh} new)` : ""}`, () => {
                if (visibleReviewTools) closeReviewTools(visibleReviewTools);
                study.setOpen(true);
              }),
              pass?.row && menuRow("edit", pass.row.label, pass.row.run),
              sitting?.row && menuRow("flag", sitting.row.label, sitting.row.run),
              echoes?.row && menuRow("note", echoes.row.label, echoes.row.run),
              cut?.row && menuRow("edit", cut.row.label, cut.row.run, "X"),
              labs.on.beside && menuRow("beside", "Keep this page beside", () => labs.open("beside")),
            ] },
            { id: "find", label: "Look things up in it", icon: "list", rows: [
              refs.list && menuRow("list", "References", refs.show),
              labs.on.facts && menuRow("list", "Dates, amounts and duties", () => labs.open("facts")),
              labs.on.tables && menuRow("grid", "Tables in this PDF", () => labs.open("tables")),
              labs.on.terms && menuRow("book", "Terms in this PDF", () => labs.open("terms")),
              labs.on.compare && menuRow("split", "Compare with another version…", () => labs.open("compare")),
            ] },
          ]} />
          {team?.row && menuRow("users", team.row.label, team.row.run)}
          <button type="button" role="menuitem" onClick={() => {
            if (menuVisit.current !== reviewedMenuVisit) return;
            setPopover("");
            openReviewTools("document", () => session.state.generation === s.generation && commentsContextVisit.current === reviewToolbarContextVisit);
          }}><Icon name={activeReview ? "chat" : "share"} size={14} />{activeReview ? `Review comments${live.fresh.size ? ` (${live.fresh.size} new)` : ""}` : "Share for review…"}</button>
          <button type="button" role="menuitem" disabled={copy.preparing !== null} onClick={() => {
            if (menuVisit.current === reviewedMenuVisit && s.generation === session.state.generation) saveACopy();
          }}><Icon name="download" size={14} />{copy.preparing !== null ? "Preparing copy…" : "Save a copy"}</button>
          {places.pinStatus === "unavailable" && <button type="button" role="menuitem" onClick={() => void places.retryPins()}>
            <Icon name="refresh" size={14} />Retry reading saved places
          </button>}
          {/* The rest of the menu folds behind More…, which shows it in place and moves focus to its first row; the fold
              closes again with the menu. */}
          {moreAll ? (
            <div role="none" class="fold">
              <hr />
              <button type="button" role="menuitem" ref={moreFirst} disabled={!ready} aria-keyshortcuts={ariaKeys("print")} onClick={openPrint}><Icon name="print" size={14} />Print</button>
              {view === "page" && <button type="button" role="menuitem" aria-keyshortcuts={ariaKeys("present")} onClick={() => present("more")}><Icon name="present" size={14} />Present</button>}
              {(places.pinStatus === "checking" || places.canPin || places.canAddPlace) && <hr />}
              {places.pinStatus === "checking" && <button type="button" role="menuitem" disabled><Icon name="pin" size={14} />Checking saved places…</button>}
              {places.canPin && <button type="button" role="menuitem" onClick={() => changePlaceFromMenu(places.togglePin)}><Icon name="pin" size={14} />{places.pinned ? "Unpin from the sidebar" : "Pin to the sidebar"}</button>}
              {places.canPin && places.pinned && <button type="button" role="menuitem" onClick={() => changePlaceFromMenu(places.rememberSpot)}><Icon name="bookmark" size={14} />Remember this spot</button>}
              {places.canAddPlace && <button type="button" role="menuitem" onClick={() => changePlaceFromMenu(places.addPlace)}><Icon name="plus" size={14} />Keep another place in this PDF</button>}
              {s.path && <hr />}
              {model && <button type="button" role="menuitem" onClick={() => void sendPage()}><Icon name="send" size={14} />Send page as a picture…</button>}
              {s.path && <button type="button" role="menuitem" onClick={() => openInNotes(documentCapture({ title: s.title, path: s.path, page: s.page, web: home.web?.url }))}><Icon name="note" size={14} />Save PDF to Notes</button>}
              {readingNote.open && <button type="button" role="menuitem" onClick={() => { setPopover(""); readingNote.open?.(); }}><Icon name="beside" size={14} />{TAKE_NOTES}</button>}
              {s.path && <button type="button" role="menuitem" onClick={() => openInNotes(keptAboutView({ title: s.title, path: s.path, page: s.page }))}><Icon name="list" size={14} />Where you used this PDF</button>}
              {s.path && <button type="button" role="menuitem" onClick={addToTask}><Icon name={TASK_LINK_ICON} size={14} />{TASK_LINK_LABEL}</button>}
              {home.earlier && <button type="button" role="menuitem" onClick={() => { setPopover(""); home.earlier?.(); }}><Icon name="history" size={14} />Show your earlier marks</button>}
              {home.web && <button type="button" role="menuitem" onClick={openWebPage}><Icon name="globe" size={14} />Open the web page</button>}
              {s.path && <button type="button" role="menuitem" onClick={() => void copyPath()}><Icon name="copy" size={14} />Copy file path</button>}
              {s.path && !!model?.text.trim() && <button type="button" role="menuitem" onClick={makeCards}><Icon name="layers" size={14} />{MAKE_CARDS_LABEL}{notesHasSelection ? " from the selection" : ""}</button>}
              {/* With words selected the row is above, by Save selection to Notes. A scan has no text to make anything from. */}
              {makeApp && !notesHasSelection && !!model?.text.trim() && <button type="button" role="menuitem" onClick={makeAppFromThis}><Icon name="puzzle" size={14} />{MAKE_APP_LABEL}</button>}
              <hr />
              <button type="button" role="menuitem" aria-keyshortcuts={ariaKeys("properties")} onClick={openProperties}><Icon name="info" size={14} />Properties</button>
              <button type="button" role="menuitem" aria-keyshortcuts={ariaKeys("shortcuts")} onClick={openShortcuts}><Icon name="keyboard" size={14} />Keyboard shortcuts</button>
            </div>
          ) : <button type="button" role="menuitem" aria-expanded={false} onClick={() => setMoreAll(true)}><Icon name="more" size={14} />More…</button>}
          <hr />
          <button type="button" role="menuitem" onClick={event => {
            if (menuVisit.current !== reviewedMenuVisit || s.generation !== session.state.generation) return;
            closePdf(event.currentTarget.ownerDocument.activeElement === event.currentTarget);
          }}><Icon name="x" size={14} />Close PDF</button>
        </Menu>
      )}
      {ready && !presenting && sidebar && (
        view === "page"
          // Page hits come in as pages are read: the list shows them, and how far the search has got, from the start.
          ? <Sidebar {...side} textReady={tab === "results" || side.textReady} hits={pageHits} totalHits={pageHits.length} atLeast={pf.truncated} searching={pf.searching} incompleteSearch={pf.incompleteResults} currentHit={pf.current ? pf.hits.indexOf(pf.current) : -1} findOpts={findOpts}
              onHit={(h) => { if (currentFindResult() && pf.pick(h)) narrowClose(); }} />
          : <Sidebar {...side} hits={found.hits} totalHits={found.total} currentHit={found.hits.length ? cursor : -1}
              onHit={(h) => {
                if (currentFindResult() && ui.current.view() === "reflow" && chooseReflowHit(found.hits.indexOf(h))) narrowClose();
              }} />
      )}
      {visibleReviewTools && (ReviewPanel ? (
        <ReviewPanel client={activeReview && (review?.account !== mini.context?.account || review?.workspace !== mini.context?.workspace) ? null : reviewClient()} unavailable="Reviews need this workspace to be connected to an organisation, and Reader to be allowed to reach it (app settings). Reading PDFs works without either."
          active={activeReview} page={s.page} commentRefresh={commentRefresh}
          linkedNote={linkedReviewNote && currentLinkedReviewNote() ? { ref: linkedReviewNote, current: currentLinkedReviewNote } : undefined} earlierRevisions={earlierRevisions} matchingPage={{ forNote: matchingPage, go: gotoMatchingPage }}
          live={{ review: live, follow, pages: s.pages, go: (n) => { blockTarget.current = null; session.goto(n); } }}
          marks={marks} discussion={discussion} looks={!!reviewTeam} tasks={tasksOf ? tasks : null} work={work.api}
          reveal={linkedRow && linkedRow.review === activeReview?.view.review.id ? { id: linkedRow.id, shown: () => setLinkedRow(undefined) } : undefined}
          unsent={unsentComment} draftKv={mini.kv} draftWorkspace={mini.context?.workspace ?? undefined}
          isDraftScopeCurrent={(account, workspace) => mini.context?.account === account && mini.context?.workspace === workspace}
          local={ready && !activeReview && earlierPdfGeneration.current !== s.generation ? { name: s.name, bytes: session.wholeBytes(), texts: pageTexts(model, s.pages), title: s.title, textReady } : null}
          projects={projectChoices} selection={() => picked?.generation === s.generation && picked.page === s.page ? picked.text : ""} onOpen={(r) => void openReview(r)}
          onDraftPage={activeReview?.verifiedHash ? returnToDraftPage : undefined} onGoto={gotoNote}
          onChanged={(v) => (activeReview ? reviewChanged(v) : sharedNow(v))} onClose={() => closeReviewTools(visibleReviewTools)} />
      ) : (
        <aside ref={reviewToolsFallback} class="side review" aria-label="Review" data-mini-region="review" data-mini-region-label="Review panel"
          onKeyDown={e => {
            if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) closeReviewTools(visibleReviewTools);
          }}>
          <div class="side-head">
            <h2 class="review-title">Review</h2>
            <button type="button" class="tool plain" aria-label="Close review" title="Close review" onClick={() => closeReviewTools(visibleReviewTools)}><Icon name="x" size={14} /></button>
          </div>
          <div class="side-body">
            {visibleReviewTools.failed ? <>
              <p class="note-status" role="alert">Couldn’t open the review panel.</p>
              <Button size="sm" onClick={() => {
                if (currentReviewTools(visibleReviewTools)) openReviewTools(visibleReviewTools.source, visibleReviewTools.ownsDocument);
              }}>Try again</Button>
            </> : <p class="note-status" role="status">Opening review…</p>}
          </div>
        </aside>
      ))}
      {ready && !presenting && study.open && !visibleReviewTools && (
        <StudyPanel api={study} team={team?.panel ?? null} title={s.title || s.name} path={s.path} all={allExcerpts} share={shareExcerpts} onGoChapter={jumpTo} review={recall.on ? { due: recall.due, start: () => { if (ui.current.view() !== "page") change({ view: "page" }); recall.start(); } } : null}
          onClose={() => { study.setOpen(false); scroller.current?.focus({ preventScroll: true }); }} />
      )}
      {marksOpen && <StudyPanel api={study} title="" path="" all={allExcerpts} share={shareExcerpts} onGoChapter={jumpTo}
        onClose={() => { allExcerpts.setScope("this"); study.setOpen(false); rootRef.current?.querySelector<HTMLElement>(".shelf-marks")?.focus({ preventScroll: true }); }} />}
      {!presenting && labs.panel && <LabPanels key={labs.panel} api={labs} s={s} narrow={width > 0 && width <= 760} dates={dates} fill={fill.start && !cover.on && !draw.on ? () => { labs.close(); fill.start?.(); } : undefined}
        onLoadFailed={() => { labs.close(); setNotice("Couldn’t open this panel. Your PDF is still open."); }} />}
      {!presenting && refs.open && <RefsPanel api={refs} style={cite.style} onStyle={cite.setStyle} label={(n) => pageLabels?.[n - 1] || String(n)} narrow={width > 0 && width <= 760}
        onLoadFailed={() => { refs.close(); setNotice("Couldn’t open the references. Your PDF is still open."); }} />}
      {refsFiles && <ImportRefs brought={refsFiles} style={cite.style} onClose={() => setRefsFiles(null)} onProblem={setNotice}
        onDone={(said, undo) => {
          setRefsCame((n) => n + 1);
          if (undo) offerAction(said, "Undo", () => { void undo().then((t) => { setRefsCame((n) => n + 1); mini.ui.toast(t); }, (e) => setNotice(explain(e))); }); else if (said) mini.ui.toast(said);
        }}
        onLoadFailed={() => { setRefsFiles(null); setNotice("Couldn’t open the import. Try again."); }} />}
      {!presenting && labs.tables.shown && <TableDialog api={labs} table={labs.tables.shown} name={s.name} label={pageLabels?.[labs.tables.shown.page - 1] || String(labs.tables.shown.page)} tell={(t) => mini.ui.toast(t)} onClose={labs.tables.close}
        onLoadFailed={() => { labs.tables.close(); setNotice("Couldn’t open this table. Your PDF is still open."); }} />}
      {ready && !presenting && !cover.on && fill.layer}
      {ready && !presenting && draw.layer(pageLabels)}
      {ready && !presenting && cover.layer(study.open || !!visibleReviewTools || !!labs.panel || refs.open)}
      {ready && !presenting && termIndex && <TermLayer api={labs} index={termIndex} stage={scroller} root={rootRef}
        next={(t, close) => { const r = t.reference ? refs.numbered(t.term.replace(/^\[|\]$/g, ""), t.definitions[0]?.page ?? 0) : undefined; return r && <RefNext api={refs} r={r} onTaken={close} />; }} />}
      {ready && !presenting && recall.round && <RecallBar api={recall} />}
      {ready && !presenting && <FollowStrip follow={follow} />}
      {aloud.run && <ReadAloud key={aloud.run.key} api={aloud} run={aloud.run} session={session} s={s} stage={scroller} pages={pagesHandle} view={view} observe={observePage} tell={(t) => mini.ui.toast(t)}
        layout={[view, prefs.fit, prefs.zoom, prefs.scroll, prefs.spread, prefs.fontPx, prefs.lineHeight, s.rotation, height].join()}
        onLoadFailed={() => { aloud.stop(); setNotice("Couldn’t start reading aloud. Your PDF is still open."); }} />}
      {ready && echoesLab && <Echoes session={session} s={s} view={view} root={rootRef} stage={scroller} quiet={presenting || fill.on || draw.on || !!recall.round} dots={study.on} light={labs.go} tell={(t) => mini.ui.toast(t)} say={(t) => say(t)} onApi={setEchoes} />}
      {ready && teamScope && <TeamMarks key={teamScope.key} scope={teamScope} session={session} s={s} study={study} quiet={presenting || !!follow.on || !!recall.round}
        openStudy={() => { if (visibleReviewTools) closeReviewTools(visibleReviewTools); allExcerpts.setScope("this"); study.setOpen(true); }} refocus={() => scroller.current?.focus({ preventScroll: true })}
        tell={(t) => mini.ui.toast(t)} say={(t) => say(t)} onApi={setTeam} onLoadFailed={() => setNotice("Couldn’t load team highlights. Your PDF is still open.")} />}
      {tasksOf && <ReviewTasks key={tasksOf.review.id} view={tasksOf} drafts={taskDrafts.current} resolves={!!reviewTeam} life={work.api?.life} say={(t) => say(t)} onApi={setTasks} />}
      {work.draw(tasksOf ? tasks : null)}
      {home.hunt && <FindPdf home={finder} excerpts={allExcerpts.countOf(home.hunt.path)} />}
      {labs.on.dates && <KeptDates session={session} s={s} moves={home.moves} asked={dateAsked} task={pass?.task ?? null} openList={() => labs.open("facts")} seek={(quote, page, path, opening) => void arrivalRef.current?.seek(quote, page, path, opening)}
        tell={(t) => mini.ui.toast(t)} say={(t) => say(t)} problem={setNotice} onApi={setDates} onLoadFailed={() => setNotice("Couldn’t load the dates you keep. Your PDFs still open.")} />}
      {passLab || labs.on.dates ? <PassOn words={passLab} rings={dates?.rings ?? null} moves={home.moves} session={session} s={s} view={view} root={rootRef} stage={scroller} quiet={presenting || fill.on || draw.on} chip={excerptChip} loading={excerptChip} onExcerpt={excerptChip ? study.excerpt : undefined} asked={passAsked}
        light={labs.go} seek={(quote, page, path, opening) => void arrivalRef.current?.seek(quote, page, path, opening)}
        tell={(t) => mini.ui.toast(t)} say={(t) => say(t)} problem={setNotice} onApi={setPass} /> : excerptChip}
      {ready && readTo && <Sitting session={session} s={s} moves={home.moves} left={wordsLeft} labels={pageLabels} stage={scroller} root={rootRef} quiet={sidebar || study.open || !!labs.panel || !!pass?.open || paper.open}
        off={presenting || fill.on || draw.on || printOpen || !!visibleReviewTools || !!activeReview || !!recall.round} tell={(t) => mini.ui.toast(t)} say={(t) => say(t)} refocus={() => scroller.current?.focus({ preventScroll: true })} onApi={setSitting}
        onLoadFailed={() => setNotice("Couldn’t load the ribbon for Read to here. Your PDF is still open.")} />}
      {ready && cutLab && <CutOut key={s.generation} session={session} s={s} view={view} labels={pageLabels} queue={queue} web={home.web?.url} root={rootRef} stage={scroller}
        off={presenting || fill.on || draw.on || printOpen || propertiesOpen || shortcutsOpen || !!recall.round} say={(t) => say(t)} refocus={() => scroller.current?.focus({ preventScroll: true })} onApi={setCut}
        onLoadFailed={() => setNotice("Couldn’t load the scissors. Your PDF is still open.")} />}
      {propertiesOpen && propertiesFor && (
        <Properties key={propertiesFor.visit} name={s.name} size={session.size()} pages={s.pages} page={s.page}
          properties={currentMetadata?.value ?? null}
          pageSize={currentPageSize?.value ?? null}
          loaded={currentMetadata !== null && currentPageSize !== null}
          pageSizeUnavailable={currentPageSize?.value === null}
          metadataUnavailable={currentMetadata?.value === null}
          cite={{ api: cite, onCopy: () => void copyCitation(true) }}
          web={home.web && { ...home.web, open: () => { closeProperties(); openWebPage(); }, copy: () => void copyWebAddress(), remove: home.forgetWeb }}
          onClose={cancelPropertiesOpening}
          loading={<Sheet title="Properties" sub={s.name} onClose={cancelPropertiesOpening}
            footer={<Button onClick={cancelPropertiesOpening}>Cancel</Button>}>
            <p role="status">Opening Properties…</p>
          </Sheet>}
          onLoadFailed={() => {
            if (!currentPropertiesOpening()) return;
            closeProperties();
            setNoticeEntry({ text: "Couldn’t open Properties. Your PDF is still open.", propertiesGeneration: propertiesFor.generation });
          }} />
      )}
      {shortcutsOpen && <Shortcuts onClose={closeShortcuts} black={labs.on.phonePresent} cut={cutLab} comments={!!stepComment.current} />}
      {printOpen && printFor && <PrintDialog key={printFor.visit} page={s.page} pages={s.pages} state={print.state}
        onPrint={(pages) => { if (currentPrintOpening()) print.start(pages); }} onCancel={closePrint} onClose={closePrint}
        onSaveCopy={() => { if (currentPrintOpening()) { closePrint(); copy.start(); } }} onRetry={print.reset}
        loading={<Dialog title="Print" width={420} onClose={cancelPrintOpening}
          footer={<Button onClick={cancelPrintOpening}>Cancel</Button>}>
          <p role="status">Opening print options…</p>
        </Dialog>}
        onLoadFailed={() => {
          if (!currentPrintOpening()) return;
          closePrint();
          setNoticeEntry({ text: "Couldn’t open print options. Your PDF is still open.", printGeneration: printFor.generation });
        }} />}
      <main class="stage" data-mini-region="document" data-mini-region-label="Document" ref={scroller as never} tabIndex={0} aria-label={ready ? `${s.title}, ${view === "reflow" ? "reading view" : "pages"}` : "Reader"} onScroll={onScroll}
        onClick={(e) => { if (labs.brief) labs.unlight(); if (ready && !(e.target as HTMLElement).closest("a,button,input")) { if (barHidden) reveal(); else if ((e.target as HTMLElement).closest(".reflow, .pages") && width < 700) reveal(); } }}>
        {ready && view === "page" && <h1 class="sr">{s.title}</h1>}
        {ready && view === "page" && !s.textless && <button type="button" class="sr skip" onClick={() => change({ view: "reflow" })}>Switch to the reading view, which works with screen readers</button>}
        {stageBody()}
      </main>
      {paper.desk}
      {ready && !presenting && jump.page !== null && !labs.back && !recall.round && (
        <JumpBackButton api={jump} label={pageLabels?.[jump.page - 1] || String(jump.page)} after={() => scroller.current?.focus({ preventScroll: true })} />
      )}
      {ready && !presenting && (bookmarked || (s.pages > 1 && readLine)) && (
        <p class="readleft" data-mini-region="reading-progress" data-mini-region-label="Reading progress">
          {bookmarked && <span class="kept"><Icon name="bookmark" size={12} />Bookmarked</span>}{s.pages > 1 && readLine}
          {s.pages > 1 && readLine && chapterLeft && <span class="chapter-left"><span class="chapter-dot"> · </span>{chapterLeft}</span>}
        </p>
      )}
      {/* After the stage, so it paints over the pages without a layer of its own. */}
      {ready && !presenting && s.pages > 1 && (
        <div class="readbar" aria-hidden="true"><i style={{ transform: `scaleX(${readFraction(s.page, s.pages)})` }} /></div>
      )}
      {ready && progress && view === "page" && (findOpen || (sidebar && tab === "results")) && <div class="extract" role="status" data-mini-region="progress-note" data-mini-region-label="Progress note"><Spinner size={10} />{progress}</div>}
      {/* The first waiting notice; the partial-text one draws over the reading view itself (stageBody). */}
      {waiting.some((k) => k !== "partial") && (
        <div class="notices" ref={noticesBox}>
          {shownNotices.includes("alert") && <div class="notice" role="alert">{notice}{retryReview && <Button size="sm" onClick={retryReview}>Retry opening review</Button>}{noticeEntry?.copyGeneration !== undefined && session.changedOutside && asItIsNow}<button type="button" class="tool plain" aria-label="Dismiss" title="Dismiss" onClick={() => setNotice("")}><Icon name="x" size={12} /></button></div>}
          {shownNotices.includes("taken") && <TakenNote taken={session.folder.taken} heldName={session.heldOpen?.name}
            shown={s.status === "ready" && s.path ? (s.transfer === "ranged" ? "slices" : "whole") : "none"}
            openLibrary={() => { try { mini.ui.openView(libraryTarget()); } catch { /* not hosted */ } }} />}
          {shownNotices.includes("changed") && <div class="notice" role="status">This PDF was changed by another program.{asItIsNow}<button type="button" class="tool plain" aria-label="Dismiss" title="Dismiss" onClick={() => session.stayAsRead()}><Icon name="x" size={12} /></button></div>}
          {shownNotices.includes("another") && home.other && <div class="notice" role="status">This looks like another PDF than the one you marked here.
            <Button size="sm" onClick={() => { scroller.current?.focus({ preventScroll: true }); home.other?.clean(); }}>Start clean</Button>
            <Button size="sm" kind="ghost" onClick={() => { scroller.current?.focus({ preventScroll: true }); home.other?.stay(); }}>Keep the marks</Button></div>}
          {shownNotices.includes("copy") && (
            <div class="notice copying" role="status">Preparing copy…<span class="pct" aria-hidden="true">{copy.preparing}%</span>
              <Button kind="ghost" size="sm" onClick={copy.cancel}>Cancel</Button></div>
          )}
          {waiting.length > 1 && allNoticesFor !== waitingKey && (
            <LinkButton class="notices-more" expanded={false} onClick={showAllNotices}>{waiting.length - 1} more</LinkButton>
          )}
        </div>
      )}
      {webCard && s.status !== "idle" && !presenting && !waiting.some((k) => k !== "partial") && <div class="notices">{webCard}</div>}
      {dryRun && !presenting && <BarDryRunView run={dryRun} />}
      {dragging && <div ref={dropCard} class="drop" aria-hidden="true">Drop a PDF to open it</div>}
      <div class="sr" role="status" aria-live="polite">{spoken}</div>
      {activeReview && <div class="sr" role="status" aria-live="polite">{arrived}</div>}
    </div>
  );
}

const APP_NAME = "Reader";
const noFolderLeft: FolderLeft = {};
/** What a hand-off said, naming its file by `path`. */
const atPath = (p: unknown, path: string): unknown => {
  const o = p as { path?: unknown; data?: object };
  return typeof o.path === "string" ? { ...o, path } : { ...o, data: { ...o.data, path } };
};

/** The shell title band: the open document, with the app name and reading position as the subtitle. */
export function readerTitle(ready: boolean, title: string, page: number, pages: number): [title: string, subtitle: string | undefined] {
  return ready ? [title, `${APP_NAME} · Page ${page} of ${pages}`] : [APP_NAME, undefined];
}

/** The open-a-PDF screen. Hosted in Mini's shell, which already shows the Reader's icon and name, it drops that banner. */
export function Empty({ recent, recentLoading, initialPath = "", focusInitialPath = false, notice, onPick, onOpen, onOpenRecent, onRemoveRecent, onShortcuts, onRetryRecent, onRetryReview, inFolder = [], folder, onSample, reviews, coming, find, onGet, webCard, marked, library, onOpenLibrary }: { /** Opens a PDF by its path, and says when it could not. */ onOpenLibrary?: (path: string) => void; /** The library and the reading log (library/, log/), which take the place of Continue reading. */ library?: LibraryApi; /** Lists the whole folder on a press, and where that list was left (home/FolderList.tsx). */ folder?: { list?: ListFolder; left: FolderLeft; workspace?: string }; /** What is marked in the project (Labs), under its shelf. */ marked?: MarksList; /** The next date of the week ahead (Labs, dates/), above the PDFs. */ coming?: ComponentChildren; /** Get the PDF at a web address. */ onGet?: (url: string) => void; webCard?: ComponentChildren; /** Find in all PDFs (findall/); absent while the folder is taken back. */ find?: FindAllApi; /** The project's reviews (Labs), above the PDFs. */ reviews?: ComponentChildren; recent: DocRecord[]; recentLoading?: boolean; initialPath?: string; focusInitialPath?: boolean; notice: string; onPick: () => void; onOpen: (path: string) => void; onOpenRecent?: (path: string) => void; onRemoveRecent?: (doc: DocRecord) => void; onShortcuts?: () => void; onRetryRecent?: () => boolean; onRetryReview?: () => void; inFolder?: string[]; onSample?: () => void }) {
  const [path, setPath] = useState(initialPath);
  const web = onGet ? webAddress(path) : null;
  usePastedAddress(onGet && !webCard ? setPath : undefined);
  const pathField = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const input = pathField.current;
    if (focusInitialPath && input && input.ownerDocument.activeElement === input.ownerDocument.body) {
      input.focus({ preventScroll: true });
    }
  }, [focusInitialPath]);
  const composingPath = useRef(false);
  const openPrimary = useRef<HTMLButtonElement>(null);
  // The path field and the shortcuts sit under More options, which opens itself (and stays open) once there is a path,
  // a notice, or the field is to take focus. Once open it is the person's to close.
  const moreOpen = useRef(false);
  if (path || notice || focusInitialPath) moreOpen.current = true;
  const shell = inShell(), finding = !!find?.asking;
  // In a project (labs): all its PDFs first, on a shelf (shelf/). A PDF's row in the sidebar goes by its path when it is pinned, else by `openRowId`.
  const project = useProjectHere();
  const { rest } = inProjectFirst(recent, project, (d) => (project?.ids.has(d.path) ? d.path : openRowId(d.path)));
  const screen = library && !finding && !(recentLoading && !library.ready) ? library.screen : "start";
  if (library && (screen !== "start" || (finding && library.screen === "library"))) return (
    <div class={`empty-state${shell ? " in-shell" : ""}`} data-screen={screen === "start" ? "library" : screen} data-finding={finding ? "" : undefined}>
      <h1 class="sr">{screen === "log" ? "Reading log" : "Open a PDF"}</h1>
      {webCard}
      {notice && <div class="err-line"><p role="alert">{notice}</p>{onRetryReview && <Button size="sm" onClick={onRetryReview}>Retry opening review</Button>}</div>}
      {find && screen !== "log" && <FindAll find={find} onPick={onPick} />}
      {!finding && coming}
      {screen === "library" && <LibraryScreen lib={library} onOpen={onOpenLibrary ?? onOpen} onPick={onPick} list={folder?.list} />}
      {screen === "log" && <LogScreen lib={library} onOpen={onOpenLibrary ?? onOpen} />}
    </div>
  );
  return (
    <div class={`empty-state${shell ? " in-shell" : ""}`} data-finding={finding ? "" : undefined}>
      {(shell || finding) && <h1 class="sr">Open a PDF</h1>}
      {!finding && <EmptyState icon="book" title={shell ? "Open a document" : <h1>{APP_NAME}</h1>} sub="Read, search and cite your PDFs."
        action={<><button ref={openPrimary} type="button" class="btn primary" onClick={onPick}><Icon name="folder" size={14} />Open a PDF…</button>
          {/* While there is nothing to go on reading; after that it waits under More options. */}
          {onSample && !recent.length && !recentLoading && !onRetryRecent && <Button kind="ghost" icon="book" onClick={onSample}>Try the sample document</Button>}</>} />}
      {webCard}
      {notice && <div class="err-line"><p role="alert">{notice}</p>{onRetryReview && <Button size="sm" onClick={onRetryReview}>Retry opening review</Button>}</div>}
      {find && <FindAll find={find} onPick={onPick} />}
      {!finding && coming}
      {!finding && reviews}
      {!finding && (recentLoading || onRetryRecent) && <section aria-label="Continue reading">
        <h2>Continue reading</h2>
        {recentLoading ? <p role="status">Checking recent PDFs…</p> : <>
          <p class="err-line" role="alert">Could not load recent PDFs.</p>
          <Button onClick={(event) => {
            // The button goes once the retry starts: focus moves to Open a PDF…, always on screen.
            const primary = openPrimary.current;
            const focused = primary?.ownerDocument.activeElement === event.currentTarget;
            if (onRetryRecent?.() && focused) primary?.focus({ preventScroll: true });
          }}>Retry recent PDFs</Button>
        </>}
      </section>}
      {!finding && project && !recentLoading && <ProjectShelf key={project.name} project={project} recent={recent} onOpen={onOpenRecent ?? onOpen} marked={marked} />}
      {!finding && rest.length > 0 && <section aria-label="Continue reading">
        <h2>Continue reading</h2>
        <RecentList docs={rest} fold={5} onOpen={onOpenRecent ?? onOpen} onRemove={onRemoveRecent} />
      </section>}
      {!finding && library && <LibraryWays lib={library} />}
      {!finding && <FolderList title={recent.length ? "Also in your folder" : "In your workspace folder"} first={inFolder} known={recent.map((d) => d.path)} list={folder?.list} left={folder?.left ?? noFolderLeft} workspace={folder?.workspace} onOpen={onOpen} />}
      {!finding && <CompareRow docs={[...recent, ...inFolder.map((path) => ({ path, title: basename(path).replace(/\.pdf$/i, "") }))]} />}
      {!finding && <details class="more-opts" open={moreOpen.current || undefined}>
        <summary>More options</summary>
        <div class="more-opts-body">
          <form class="path-field" onSubmit={(e) => {
            e.preventDefault();
            if (composingPath.current) return;
            const current = pathField.current?.value.trim();
            const address = onGet && current ? webAddress(current) : null;
            if (address) { onGet?.(address); setPath(""); }
            else if (current) onOpen(current);
          }}>
            <Icon name="doc" size={14} />
            <input ref={pathField} class="inp" value={path} onInput={(e) => setPath(e.currentTarget.value)}
              onCompositionStart={() => { composingPath.current = true; }} onCompositionEnd={() => { composingPath.current = false; }}
              placeholder={onGet ? "A PDF in your folder, or a web address" : "A PDF in your folder, like notes/a.pdf"} aria-label="Workspace PDF path" aria-description={onGet ? "A web address of a PDF works too." : undefined} spellcheck={false} />
          </form>
          {web && <Button class="get-web" size="sm" icon="download" onClick={() => { onGet?.(web); setPath(""); }}>Get this PDF</Button>}
          {onSample && recent.length > 0 && <button type="button" class="shortcuts-open" onClick={onSample}>Open the sample document</button>}
          {onShortcuts && <button type="button" class="shortcuts-open" onClick={onShortcuts}>Keyboard shortcuts{shownKeys("shortcuts").map((k) => <Kbd key={k}>{k}</Kbd>)}</button>}
        </div>
      </details>}
    </div>
  );
}

function PasswordForm({ name, retry, onSubmit, onCancel }: { name: string; retry: boolean; onSubmit: (pw: string) => void; onCancel: () => void }) {
  const password = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const why = useId();
  // The browser honours autofocus once for a page, so the box that comes back after a wrong password asks for the keyboard itself.
  useLayoutEffect(() => { if (retry || document.hasFocus()) password.current?.focus(); }, []);
  return (
    <form class="center" onSubmit={(e) => {
      e.preventDefault();
      if (!composing.current && password.current) onSubmit(password.current.value);
    }}>
      <Icon name="lock" size={22} />
      <h1 class="sr">{name}</h1>
      <p id={why}>{name} is password protected.<span role="alert">{retry ? " That password was not right." : ""}</span></p>
      <input class="inp" type="password" autoFocus ref={password} aria-label="PDF password" aria-describedby={why} aria-invalid={retry || undefined}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }} />
      <div class="row2"><Button type="submit" kind="primary">Open</Button><Button onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}
