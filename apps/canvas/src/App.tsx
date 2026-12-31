import { useLayoutEffect } from "preact/hooks";
import type { Doc, DocOp, SketchedPart } from "./model";
// Canvas: shapes, frames and text on one shared board. The document is the room's entries; the pointer is one state
// machine (tools.ts); drawing happens at most once per animation frame, and only when something changed.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabConflictError, mini, parseIntentBack, serveWorkHere, sourceView, workCardsSource, workHereSource, type Kv, type MiniCollab, type MiniLink, type MiniMessages, type MiniSidebar, type UiHandlerCtx, type WorkCardsSource, type WorkOutlineUpdate, type WorkQuestion, type WorkUpdateCounts } from "@mini/sdk";
import { doorwayLab, frameHidden, keepTrail, mayWriteHere, reducedMotion, Trail, TRAIL_APP_ICON, TRAIL_APP_NAME, TRAIL_HERE_WHERE, TrailArrive, armTrailSendOff, trailSendOff, useCanMoveWork, useCollabRoom, useDoorway, useTrailHere, withTrail, withTrailFrom, type TrailStop } from "@mini/kit";
import { useCanvasChat, useFeedbackRoom, useWorkshopRoom } from "./panelHooks";
import { chatRoomOf, conversationIn, mentionIn, wantsChat } from "./chat";
import { withReplies } from "./asks";
import { useAsks } from "./useAsks";
import { namesHere, useBoardSince } from "./useBoardSince";
import type { WorkshopEntry } from "./workshop";
import type { PortalRequest } from "./workshopIo";
import { FEEDBACK_ROOM, tally, threads, type Note } from "./feedback";
import { collabScopeKey, type CollabScope } from "@mini/types";
import { isTeamWorkspace, type WorkspaceAt } from "@mini/types/workspace";
import { useBoardBots, useTagBotsSwitch } from "./useBoardBots";
import { frameBoard } from "./boardBots";
import { frameOf, frameTitle, layerName, layerRowName, layerWhere, pinTally, shapeName } from "./review";
import { viewShowing, walkOrder, walkStep } from "./shapeWalk";
import { deletedWords, landedWords, movedWords, orderedOut, orderWords, tidiedWords, travelWords, walkedWords } from "./boardSay";
import { COMMENT_GLIDE_MS, viewToShow } from "./commentMotion";
import { useReviewRoundSwitch } from "./useReview";
import { byFrame, compareProposal, compareVersion, frameLabel, lineage, roundComments, roundOf, versionBrief, type Version } from "./nextVersion";
import { placeVersion, useNextVersion, useVersionsRoom } from "./useVersions";
import { useBoardAsk } from "./useBoardAsk";
import { askShell } from "./askShell";
import { useFilm } from "./useFilm";
import { useRun } from "./useRun";
import { useLiveboard } from "./useLiveboard";
import { CANVAS_ROOM, capacity, conflictWords, coordsOf, fullMessage, heard, isAbsolute, readRoom, refusedTexts, type CanvasRoom, type Coords } from "./collab";
import {
  DEFAULT_FILL, MAX_TEXT, center, descendants, drawnOrder, edgePos, emptyHistory, frameAt, isBox, isConnector, isKnown, moveOps, newClientId, removeOps, toLocal,
  textOf, topLevel, validShape, type BoxShape, type Rect, type Shape, type ShapeId, type ParentId,
} from "./model";
import { DEFAULT_SIZE, isInkTool, KIND_NAME, TOOL_ENTRIES, type PlacedKind } from "./kinds";
import { NIBS, useInkChoices } from "./ink/choices";
import { ERASER_R, inkHands, type HandsHost, type InkHands } from "./ink/hands";
import { inkCursor } from "./ink/InkTray";
import { inkColour } from "./ink/paint";
import type { GalleryView } from "./LayoutGallery";
import { useRecentLayouts } from "./recentLayouts";
import { FIRST_STARTERS, STARTERS, clearMiddle, starterOps, starterRoom, starterSize, type StarterId } from "./starters";
import { useStartWith } from "./startWith";
import { commands, needsEditable, type CommandContext } from "./commands";
import { fitViewport } from "./fit";
import { setShapeUnder } from "./handleHover";
import { lastCopyOf, nextCopyOps, sameShapes, type LastCopy } from "./copyStep";
import { labelNudged, nudgesLabel } from "./connector";
import { connectorBetween, quickAddOps, reattachOps, type Dir } from "./connectorOps";
import { readPalette } from "./palette";
import { selectionBounds, type Palette } from "./render";
import { clearSpot } from "./clearSpot";
import { Layout } from "./spatial";
import { heldOn, keepStrays } from "./strays";
import { orderOps, type OrderSide } from "./stacking";
import { useBoardRoom } from "./useBoardRoom";
import { movedBy, movedOnly } from "./glideSignal";
import { useDrawLoop } from "./useDrawLoop";
import { BoardView } from "./BoardView";
import { useBoardPour } from "./BoardPour";
import { boardEdits, isKept } from "./edits";
import { usePins } from "./usePins";
import { useBoardViews } from "./useBoardViews";
import { useBoards } from "./useBoards";
import { tellBoardMade, useProjectBoard } from "./useProjectBoard";
import { useWorkBoard, workMemoKey } from "./useWorkBoard";
import { memoKey } from "./projectBoard";
import { BoardName } from "./BoardName";
import { NewBoardDialog } from "./NewBoardDialog";
import { RemovedBoards } from "./RemovedBoards";
import { TEAM_BOARD_ELSEWHERE, besideBoard, isTeamBoard } from "./teamBoards";
import { boardAsked, teamCopyOps } from "./teamShare";
import { useTeamBoards } from "./useTeamBoards";
import { useLayoutParts } from "./KeptLayouts";
import { placeLayout } from "./teamLayouts";
import { useTeamLayouts } from "./useTeamLayouts";
import { COPY_HELD, exactly, guardCopies } from "./parts";
import { useParts, type Parts } from "./useParts";
import { FRAME_LABEL, TEXT_SIZE, textPx } from "./textLayout";
import { nameSpot, useTypeView } from "./typeView";
import { stickyShape, textOfShape } from "./surface";
import { useSurface } from "./useSurface";
import { intoView, usePointerInput } from "./usePointerInput";
import { useViewport, ZOOM_MAX, ZOOM_MIN } from "./useViewport";
import { useOverview } from "./Overview";
import type { Effect, Mode, Tool, Viewport } from "./tools";
import { alignOps, distributeOps } from "./align";
import { leaveCopyOps } from "./leaveCopy";
import { createSnapper } from "./snap";
import { panned, placedRect, resizeStepOps } from "./keyMoves";
import { useBoardKeys, useFindKey, useLineUpKey, useSnapKeys, useTidyKeys, type KeyActs, type ZoomKey } from "./keymap";
import type { TidyAction } from "./Tidy";
import { annotateLab, queueKey, target } from "./annotate";
import { dropletLab } from "./SelectionDroplet";
import { flowLab } from "./flow";
import { lanternLab } from "./lantern";
import { loopsLab } from "./loops";
import { TALLY_SIZE, talliesLab, talliesOf, tallyWidth } from "./tallies";
import { gapsLab } from "./gaps";
import { FLAG_KEYS, flagNext, flagOps, flagWords, freeOf, isHidden, isLocked, labelOff, selectable, stayedWords, type LayerFlag } from "./layerFlags";
import { groupOps, type GroupStart } from "./groupResize";
import { sproutLab } from "./sprout";
import { turnLab, wrap, type Corner } from "./turn";
import { borrowLab, borrowOps, lookOf, resized, type Look } from "./borrow";
import { measureLab } from "./measure";
import { recallStickyColour } from "./stickyColour";
import { boardTalkLab } from "./boardAsk";
import { focusLab, focusTarget, peopleIn, type FocusLook, FOCUS_PAD, FOCUS_ZOOM_MAX } from "./focus";
import { FocusPill } from "./FocusPill";
import { cursorSayLab, hueOfId, sayClearRect, sayStickyRect } from "./cursorSay";
import { CHEER_GAP_MS, CHEER_HOLD_MS, cheerLab } from "./cheer";
import { CheerBursts, CheerPicker, type BurstHandle, type CheerHandle } from "./CheerLayer";
import { peekLab } from "./peek";
import { PeekLayer, SayComposer, CardEditor, FindBar } from "./later";
import type { PeekHandle } from "./PeekLayer";
import { addMinute, newTimer, TIMER_CHOICES, TIMER_UP_MS, timerLab, type LiveTimer } from "./timer";
import { TimerPill } from "./TimerPill";
import { quietPeers } from "./quietPeers";
import { dotsLeft, dotsOn, newVote, resultWords, runningVote, togglePick, votable, voteLab, votedCount, voteMarks, voters, type LiveVote, type VoteMark } from "./vote";
import { VotePill } from "./VotePill";
import type { SayHandle } from "./SayBubble";
import { laserLab } from "./laser";
import { useLaser } from "./useLaser";
import { centredOn, edgeLab } from "./edgeMarks";
import { FOLLOW_EASE_MS, FOLLOW_OFFER_MS, followLab, followTarget, sameView as sameLiveView, stopsFollowing, viewOf, type FollowWho } from "./follow";
import { rollLab, rollOf, type RollRow } from "./rollcall";
import { facesLab, facesOf } from "./mapFaces";
import { hopLab, hopOps, hopTarget, outOf } from "./framehop";
import { landingOps, type Landing } from "./layerMove";
import { nextNoteOps } from "./nextNote";
import { invite as spotInvite, liveSpot, spotKey, spotlightLab, type LiveSpot } from "./spotlight";
import type { LaserHandle } from "./LaserLayer";
import { turnOf } from "./transform";
import { portsLab } from "./ports";
import { sentKey } from "./agentReplies";
import { boardPicture } from "./boardPicture";
import type { CardFace } from "@mini/boardkit";
import { besideCard } from "./CardEditor";
import { cardMeasureFor, cardName, cardOf, editCard, type CardChange } from "./cards";
import { useCodeArrival } from "./codemap/useCodeArrival";
import { useCodeLooks } from "./codemap/looked";
import { useMapSince } from "./codemap/MapSince";
import { isChatBoard } from "./chatBoard";
import { sweepGone } from "./chatGone";
import { CHECKED_SIZE, checkedIn, checkedWidth, checkedWords, isChecklist, LIST_WIDE } from "./checklist";
import { fontOf, heightFor, measureFor, takeAim } from "./textFit";
import { registerWordCommands } from "./wordCommands";
import { wordOps, wordPatch, wordsSaid, wordy, wordyIn, type WordChange } from "./wordOps";
import { pickedOf, typedIn } from "./WordsField";
import { sizable, sizableIn, sizeNow, sizeOf, sizeStep, sizeWords, TEXT_SIZES, textSizeOps, type SizeChoice } from "./textSize";
import { kitInUse } from "./kits";
import { outsideOn } from "./outside";
import { boardOf as copyBoardOf, makeCanvasDuplicate, type DuplicateDeps } from "./duplicate";
import { createQuoteLandings, parseSeamQuote, placeSeams, quoteCorner, quoteRefusal, quoteSource, quoteStickyHeight, quoteStickyText, quoteUndoRefusal, seamShape, sourceChangedSeam, sourceSeams, SEAM_QUOTE, SEAM_UNDO, type QuoteBoardState } from "./seams";
import { createWordsFollow, landWords, wordsRefusal, wordsSwap, SEAM_SOURCE, SEAM_TAKE_MAX, SEAM_UPDATE, type WordsBoardNow, type WordsFollow } from "./seamWords";
import { useMermaid } from "./mermaid";
import { useBoardFiles } from "./bring/useBoardFiles";
import { broughtKey } from "./bring/place";
import { useDiagram } from "./diagram";
import { alike, moreAlike, type Alike } from "./alike";
import { frameAroundOps, removeUnlockedOps, unframeOps } from "./framing";
import { anyStack, placeCopies, placeNew, settleStacks, stackDrop } from "./autoStack";
import { useStacks } from "./useStacks";
import { useStackMend } from "./useStackMend";
import { mindForest } from "./mindTree";
import { isArtKind } from "./art";
import { pictureOps } from "./library";
import { seenMiddle, useLibrary, type Library } from "./LibraryPanel";
import { canReshape, RESHAPE_KINDS, reshapable, reshapeOps, type ReshapeKind } from "./reshape";
import { useBoardClipboard } from "./useBoardClipboard";
import { pasteOps, pastePoint, type CopiedShapes } from "./boardClipboard";
import { useShapeSources, type ShapeSources } from "./useShapeSources";
import { layoutWithHeld, withHeld } from "./shapeSource";
import { late, LateNote, useLate } from "./late";
import { LINKS_MAX, linkCards, linkSource, linksWords, pastedLinks, siteOf, wordsCard, type Link } from "./linkCards";
import { useBoardDrops } from "./useBoardDrops";
import { usePageDrop } from "./usePageDrop";
import { askParams } from "./askSources";
import { AGENT_PANEL, boardWords, WORDS_MAX, type WordsBoard } from "./boardWords";
import { againOn, againWords } from "./againNote";
import { useWriteUp, WRITE_UP_LABEL } from "./WriteUpDialog";
import { writeUp } from "./writeUp";
import { scopeIds, type ExportScope } from "./exportScope";
import { diagramOn } from "./diagramAsk";
import { useMindMap } from "./mindmap";
import { boardOnDevice } from "./linkBoard";
import { followMoved, keyOf } from "./move/away";
import { encodeLink, linkOfParams, placeOf } from "./links";
import { isTyping, useNavigation } from "./navigation";
import { boardDid, frameDid, linkableBoardOf, useSharedBoard } from "./sharedBoard";
import { forgetPast, useBoardHistory, type BoardHistory } from "./useBoardHistory";
import { WayBar } from "./WayBar";
import { DELETE_NOTICE_MS, deletedText, hiddenText } from "./deleteNotice";
import {
  APP_NAME, APPS_PATH, AS_NOTES, CARD_SUB, HANDOFF_SEEN_KEY, type BoardArrival, addSeen, arrivalCard, arrivalOps, arrivalRefusal, arrivalSentence, arrivalSize, handoffId, hasWords, readBoardArrival, readSeen, sentRefusal,
  openApp, selectionOutline, SENDER_ICON, sendTo, sourceLine, toBuilder, toCreative, type Back, type CanvasBack, type SenderKey,
} from "./handoff";
import { ADD_BOARD_LABEL, ADD_WORK_LABEL, BOARD_APP, ONLY_HERE, addWork, boardTitle, onlyHere, planWork } from "./addWork";
import { isSourceLine } from "./fromLine";
import { selectionScreen } from "./sketchToApp";
import { keepSketchSentIn } from "./sketchSent";
import { boundsOfAll } from "./fit";
import { linkParams } from "./links";
import { boardHere, boardTrail, keepArrival, readBook, selectionTrail, TRAIL_BOOK_KEY, trailLab } from "./trail";
import { arrivedOnScreen, backArrived, boardArrived, boardPlace, type BoardArrived } from "./trailArrive";
import { arrivalsFrom, useServeBoardFeedback } from "./feedbackLink";
import { askBoardRoom } from "./askLink";
import { arrivalRecord, INSTEP_KEY, inStepPlan, inStepWords, keepInStep, readInStep } from "./boardInStep";
import { clearOnNextTouch, useSketchSince } from "./SketchSinceLine";
import { sinceSpoken } from "./sketchSince";
import { sketchInStepPlan } from "./screenSketch";
import { MadeMarks, useMadeMarks } from "./MadeMark";
import { readSent, sentAppIcon, sentAppName, sentId, type SentBack, type SentIn } from "@mini/kit";
import { viewForFocus } from "./pinReveal";
import { missedWords, pastedCaption, pictureCards, PICTURES_MAX, picturesWords } from "./pictures";
import { pictureBlob, pictureSource, readSentPicture, smallPicture, type SmallPicture } from "@mini/sdk/picture";
import { readSentBoard, readSentPictureBoard, sentBoardOps, sentProblem, sentSentence, sentSize, sentSource, shareOf, type SentBoard } from "./sentBoard";
import { StudyWays, studyLinksChanged, useStudyLinks } from "./StudyWays";
import { useBoardTasks } from "./MakeTask";
import { type LandedMore, useFrameStates } from "./FrameState";
import { sharedPlace, splitThings, thingOf, wentPlain } from "./things";
import { pageCards, PAGES_MAX, pagesWords } from "./pages/page";
import type { PagesNow } from "./pages/pageDraw";
import { useBoardPages, type PagesHost } from "./pages/useBoardPages";
import { useLayPages } from "./pages/useLayPages";
import { useThings, type Things } from "./useThings";
import type { ThingsNow } from "./thingDraw";
import { useMeetingBoard } from "./MeetingBoard";
import { useTimelines, type Timelines } from "./TimelinePanels";
import { settleOps, stretchOps, timelineOf, todayKey } from "./timeline";
import { anyTimeline, clickedOn, dropOps, movedOnWords } from "./timelineAim";
import { meetingView } from "./meetingFrames";
import { usePlanTime, type PlanTime } from "./PlanTime";
import { OUTCOMES, useOutcomes } from "./useOutcomes";
import { NOTES_MOST } from "./teamTimes";
import { READER_APP, keepStudyLinks, linksFor, readStudyArrival, readStudyLinks, readerParams, STUDY_LINKS_KEY, studyRefusal, studySentence, studyWays, type StudyArrival, type StudyWay } from "./studyArrival";
import { treeToBoard } from "./graphBoard";
import { anyVotes, colourCount, lineUpLab, lineUpOps, lineUpWords, planLineUp, putBackOps, tidyScope, LINE_UP_MAX, type LineUpPlan, type LineUpWay } from "./lineup";
import type { LineUpNoteProps } from "./LineUpNote";
import { listNotesLab, mapAsNotesOps, readList } from "./listNotes";
import { useListNotes } from "./useListNotes";
import { outAndBackLab } from "./copies";
import { useCopies } from "./useCopies";
import { openedWith } from "./layAsk";
import { useLayOut } from "./useLayOut";
import { asTyped, linesPasted, pasteOffer, splitNoteOps } from "./pasteLines";
import { hasNotes, speakerNotesLab } from "./speakerNotes";
import { useSpeakerNotes } from "./useSpeakerNotes";
import { useSaveToFiles } from "./useSaveToFiles";
import { findLab, findMatches, matchFrame, sameIds, matchWords, selectWords, startIndex, stepIndex, viewFor, type FindLook, type FindMatch } from "./find";
import { hintText } from "./CommandMenu";
import { drawnTable, layoutTable, parseTable, stretchedOps, TABLE_FULL, tablePx, tableWords, wordsIn } from "./table";
import { cellsFrom, cellsOfText, tableFrom } from "./tablePaste";
import { useTables, type Tables } from "./useTables";
import { heldSketch } from "./sketchMade";
import { frameReviewKey, keepSketchReviewIn, markReviewInRoom, newSketchKey, sketchReviewIn } from "./sketchReview";
import { keptCompare } from "./sketchKept";
import { toCreativeTalk, type TalkCard } from "./talkOver";
import { frameTalkKey, markTalkInRoom, talkAgainIn } from "./talkAgain";
import { useReviewLive, useTalkAsk, useTalkLive } from "./talkGoing";
import { madeInOf, madeInOps, markInRoom } from "./madeIn";
import {
  arrivalCardIds, bringInPlan, broughtText, broughtWhere, keepSessionCards, litOnArrival, newCards, newsText, readSessionCards, restoreSessionCards, SESSION_CARDS_KEY,
  sessionArrivalRecord, sessionArrivals, useSessionNews, type SessionNews,
} from "./sessionInStep";
import { ALREADY_SHOWN, useInStepHint, wantedFirst } from "./sessionUpdate";


const collabApi = (): MiniCollab | undefined => (mini as { collab?: MiniCollab }).collab;
const linkApi = (): MiniLink | undefined => { try { return (mini as { link?: MiniLink }).link; } catch { return undefined; } };
const activeApi = () => { try { return (mini as { onActive?: (cb: (active: boolean) => void) => () => void }).onActive; } catch { return undefined; } };
/** Chat needs a Mini with `mini.messages` (and the app's `collab.messages` grant, which the host checks). */
const messagesApi = (): MiniMessages | undefined => { try { return (mini as { messages?: MiniMessages }).messages; } catch { return undefined; } };
/** Drafts wait in `mini.kv`; publishing goes through `mini.portal` (the app's `portal.api` grant, which the host checks). */
const kvApi = (): Kv | undefined => { try { return (mini as { kv?: Kv }).kv; } catch { return undefined; } };
type Portal = { request<T>(account: string, method: string, path: string, body?: unknown): Promise<T> };
const portalApi = (): Portal | undefined => { try { return (mini as { portal?: Portal }).portal; } catch { return undefined; } };
/** Pins as places publish to Mini's sidebar (`shell.sidebar`, which the host checks); absent in an older Mini. */
type Sidebar = Partial<Pick<MiniSidebar, "list" | "remove">> & { upsert?(entries: unknown[]): Promise<unknown>; set(entries: unknown[]): Promise<unknown>; on(command: string, fn: (args: { id: string; action?: string }) => unknown): () => void };
const sidebarApi = (): Sidebar | undefined => { try { return (mini as { sidebar?: Sidebar }).sidebar; } catch { return undefined; } };
const workspaceNow = (): string => { try { return mini.context?.workspace ?? ""; } catch { return ""; } };
const contextNow = (): unknown => { try { return mini.context; } catch { return null; /* not hosted yet */ } };
/** `mini.handle`, for a hook that keeps its actions answering; a host without it answers nothing. */
const handleAction = (action: string, fn: (input: never, ctx?: UiHandlerCtx) => unknown): (() => void) => {
  try { return mini.handle(action, (input: unknown, ctx) => fn(input as never, ctx)); } catch { return () => {}; /* not hosted */ }
};
const tell = (text: string) => { try { mini.ui.toast(text); } catch { /* a host without toasts */ } };
const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const reviewIdentity = (s: CollabScope) => s.kind !== "personal" && s.account && s.orgId && s.self?.id
  ? JSON.stringify([s.kind, s.key, s.account, s.orgId, s.workspaceId, s.projectId, s.self.id, s.role]) : undefined;


/** How long after the last arrow key a moved selection says where it is. */
const NUDGE_REST_MS = 500;
/** How long a move to another workspace waits for the last edits to be kept. */
const MOVE_SAVE_MS = 4000;
const TOOLS = TOOL_ENTRIES;
/** Quick-add: Alt/Option with an arrow key adds a connected copy of the selected shape on that side. */
const STATUS_LOADING = { kind: "neutral" as const, text: "Loading" };
const STATUS: Record<string, { kind: "ok" | "warn" | "neutral"; text: string }> = {
  live: { kind: "ok", text: "Live" }, offline: { kind: "warn", text: "Offline" }, loading: STATUS_LOADING, closed: { kind: "neutral", text: "Closed" },
};
const chatPart = late(() => import("./ChatPanel"));
const feedbackPart = late(() => import("./FeedbackPanel"));
const workshopPart = late(() => import("./WorkshopPanel"));
const reviewPart = late(() => import("./ReviewPanel"));

const round = (r: Rect): Rect => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.max(1, Math.round(r.w)), h: Math.max(1, Math.round(r.h)) });

export function App() {
  /** The board this pane is on, by its room: one of this device (a copy, duplicate.ts; a chat's), a team board (teamBoards.ts), or null for the shared board. */
  // A link names its board itself and navigation.tsx goes there, the same way whether the Canvas was open or not.
  const [copyBoard, setCopyBoard] = useState(() => { try { return linkOfParams(mini.view.params) ? null : boardAsked(mini.view.params); } catch { return null; /* not hosted yet */ } });
  /** The same, only for a board of this device: what is beside it (comments, versions, tasks) is not a team's. */
  const ownBoard = isTeamBoard(copyBoard) ? null : copyBoard;
  const [room, setRoom] = useState<CanvasRoom | null>(null);
  // The board the open room is: while another board is opening (a link to it), the room on screen is still the old one.
  const [roomBoard, setRoomBoard] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const rs = useCollabRoom<Shape, Coords, CanvasRoom>(room);
  const [tool, setToolState] = useState<Tool>("select");
  const [selection, setSelectionState] = useState<ShapeId[]>([]);
  const [editing, setEditing] = useState<ShapeId | null>(null);
  /** The session board card whose fields are open (CardEditor.tsx). */
  const [cardEdit, setCardEdit] = useState<{ id: ShapeId; card: CardFace; room: CanvasRoom } | null>(null);
  const [draft, setDraft] = useState("");
  const [conflictingTexts, setConflictingTexts] = useState<{ room: CanvasRoom; epoch: number; id: number; text: string; reason: "changed" | "removed" | "long" | "unconfirmed" | "offline" | "access" }[]>([]);
  const [inlineTextWrites, setInlineTextWrites] = useState<{ room: CanvasRoom; epoch: number }[]>([]);
  const conflictId = useRef(0);
  const [toast, setToast] = useState<string | null>(null);
  /** The words of a notice that tells of something done, not of something that needs care: it has a check mark, not a warning sign. */
  const [goodToast, setGoodToast] = useState<string | null>(null);
  const toastDone = (text: string) => { setGoodToast(text); setToast(text); };
  // The notice after a delete that offers Undo. It goes as soon as any other step lands in the undo history.
  const [deleted, setDeleted] = useState<{ n: number; at: number; /** Hidden, not deleted. */ hid?: boolean; /** Locked shapes selected with them, still there. */ stayed?: number } | null>(null);
  const deleteLanding = useRef(false);
  // The notice after a hand-off landed on the board (Put on a board, handoff.ts): where it came from, Undo, and the way back.
  // Like the delete notice, it goes as soon as any other step lands in the undo history.
  const [landed, setLanded] = useState<{ text: string; sub: string; from?: SenderKey; back?: Back; icon?: string; open?: { label: string; act: () => void }; at: number; trail?: TrailStop[]; title?: string; undone?: () => void; undo?: () => void; ask?: { label: string; act: () => void; no: () => void } } | null>(null);
  const arriveLanding = useRef(false);
  /** Arrive where you were sent (Labs, Trail; trailArrive.ts): what Trail last put on the board, for its moment. */
  const [boardArrival, setBoardArrival] = useState<BoardArrived | null>(null);
  const [said, say] = useState("");
  const [layersOpen, setLayersOpen] = useState(false);
  // Layers and Parts stand in the same place beside the board: opening one puts the other away.
  const [partsOpen, setPartsOpen] = useState(false), partsRef = useRef<Parts | null>(null);
  const openParts = (on: boolean) => { setPartsOpen(on); if (on) setLayersOpen(false); };
  useEffect(() => { if (layersOpen) setPartsOpen(false); }, [layersOpen]);
  const layersOpenRef = useRef(layersOpen);
  layersOpenRef.current = layersOpen;
  const [chatOpen, setChatOpenState] = useState(() => { try { return wantsChat(mini.view.params); } catch { return false; /* not hosted yet */ } });
  const [feedbackOpen, setFeedbackOpenState] = useState(false);
  const [workshopOpen, setWorkshopOpenState] = useState(false);
  const [reviewOpen, setReviewOpenState] = useState(false);
  const [outcomesOpen, setOutcomesOpenState] = useState(false);
  // One side panel at a time: let the mounted Workshop review any private draft before replacing it.
  const workshopCloseRequest = useRef<(after: () => void) => void>();
  const only = (which: "chat" | "feedback" | "workshop" | "review" | "outcomes", after?: () => void) => {
    const show = () => {
      setChatOpenState(which === "chat"); setFeedbackOpenState(which === "feedback");
      setWorkshopOpenState(which === "workshop"); setReviewOpenState(which === "review"); setOutcomesOpenState(which === "outcomes");
      after?.();
    };
    if (which !== "workshop" && workshopCloseRequest.current) workshopCloseRequest.current(show);
    else show();
  };
  const setChatOpen = (on: boolean) => (on ? only("chat") : setChatOpenState(false));
  const setFeedbackOpen = (on: boolean) => (on ? only("feedback") : setFeedbackOpenState(false));
  const setWorkshopOpen = (on: boolean) => (on ? only("workshop") : setWorkshopOpenState(false));
  const setReviewOpen = (on: boolean) => (on ? only("review") : setReviewOpenState(false));
  const setOutcomesOpen = (on: boolean) => (on ? only("outcomes") : setOutcomesOpenState(false));
  const [composeRequest, setComposeRequest] = useState(0);
  // Mini is quitting, or a new version of Canvas comes in: leaving the field keeps the words still open for typing, as a press elsewhere does.
  useEffect(() => mini.on("lifecycle", ({ state }) => { if (state === "discarding" && document.activeElement instanceof HTMLElement) document.activeElement.blur(); }), []);
  // a mention opened from the shell's inbox while the canvas is already open asks for the chat again
  const [arrival, setArrival] = useState(() => { try { const message = mentionIn(mini.view.params); return message ? { message, n: 1 } : null; } catch { return null; /* not hosted yet */ } });
  useEffect(() => mini.on("command", (c) => {
    const { args } = c as { args?: unknown }, message = mentionIn(args);
    if (wantsChat(args)) setChatOpen(true);
    if (message) setArrival((a) => ({ message, n: (a?.n ?? 0) + 1 }));
    void mentionOpen.current(args);
  }), []);
  /** A mention opens the board it was made on (set each render below, once navigation exists). */
  const mentionOpen = useRef<(params: unknown) => Promise<void>>(async () => {});
  const boardNow = useRef(copyBoard);
  boardNow.current = copyBoard;
  useEffect(() => { try { void mentionOpen.current(mini.view.params); } catch { /* not hosted yet */ } }, []);
  /** Living seams (labs): what "Go to where it came from" does here (set each render below, once the board helpers exist). */
  const seamActs = useRef<(params: unknown) => Promise<void>>(async () => {});
  /** Living seams (labs): a quote put on the board, and the seam's Undo of one (set each render below). */
  type SeamAnswer = { ok: boolean; reason?: string; landing?: string };
  const seamQuoteActs = useRef<(input: unknown) => Promise<SeamAnswer>>(async () => ({ ok: false }));
  const seamUndoActs = useRef<(input: unknown) => Promise<SeamAnswer>>(async () => ({ ok: false }));
  /** Living seams (labs): the passage a copy lifted out of a shape's words, and a change swapped into them (seamWords.ts). */
  const seamSourceActs = useRef<(input: unknown) => Promise<{ ok: boolean; reason?: string; text?: string }>>(async () => ({ ok: false }));
  const seamUpdateActs = useRef<(input: unknown) => Promise<SeamAnswer>>(async () => ({ ok: false }));
  const quoteLandings = useRef(createQuoteLandings());
  const wordsFollow = useRef<WordsFollow | null>(null);
  wordsFollow.current ??= createWordsFollow((token) => sourceChangedSeam(token));
  useEffect(() => {
    const handle = (() => { try { return (mini as { handle?: typeof mini.handle }).handle?.bind(mini); } catch { return undefined; /* not hosted yet */ } })();
    if (!handle) return;
    const offQuote = handle(SEAM_QUOTE, (input: unknown) => seamQuoteActs.current(input));
    const offUndo = handle(SEAM_UNDO, (input: unknown) => seamUndoActs.current(input));
    const offSource = handle(SEAM_SOURCE, (input: unknown) => seamSourceActs.current(input));
    const offUpdate = handle(SEAM_UPDATE, (input: unknown) => seamUpdateActs.current(input));
    return () => { offQuote(); offUndo(); offSource(); offUpdate(); };
  }, []);
  /** One surface (labs): show the sticky a view param names (set below, once the board helpers exist). */
  const surfaceShow = useRef<(params: unknown) => void>(() => {});
  /** Links: follow a link to a frame or shapes (set below, once navigation exists). */
  const linkOpen = useRef<(params: unknown) => void>(() => {});
  /** "Start a brainstorm" (startWith.ts): set below, once the board helpers exist. */
  const startAsked = useRef<(params: unknown) => void>(() => {});
  /** Found in Mini's launcher while the Canvas is open: a board of the person's own list (set below, with the boards). */
  const boardFound = useRef<(params: unknown) => void>(() => {});
  /** Update from the session (sessionUpdate.ts): set below, once New cards from the session exists. */
  const inStepHint = useRef<(params: unknown) => void>(() => {});
  const retirePresentation = useRef<() => void>(() => {});
  const boardEpoch = useRef(0);
  // Access can change without a new Room. Retire only notices, not the edits themselves.
  const mindPasteNoticeEpoch = useRef(0);
  // One listener for view params, so a host that keeps one handler per event still reaches every use.
  useEffect(() => mini.on("command", (c) => {
    if (c.name !== "view.params") return;
    const args = openedWith((c as { args?: unknown }).args);
    layAsked.current(args);
    surfaceShow.current(args);
    void seamActs.current(args);
    linkOpen.current(args);
    startAsked.current(args);
    boardFound.current((args as { params?: unknown } | null | undefined)?.params);
    inStepHint.current(args);
    meetingAsked.current(args);
    if (!sentActs.current(args, false)) void arrivalActs.current(args);
  }), []);
  /** "Lay out on a board…" pressed in Notes, Tables or Files (useLayOut.tsx). */
  const layAsked = useRef<(params: unknown) => void>(() => {});
  /** A board for a meeting (MeetingBoard.tsx): "Open its board" pressed in Schedule while Canvas is open. */
  const meetingAsked = useRef<(params: unknown) => void>(() => {});
  /** Put on a board, for words and pages from any app (sentBoard.ts): set each render below. False for params that carry none. */
  const sentActs = useRef<(params: unknown, first: boolean) => boolean>(() => false);
  /** Hand-offs (handoff.ts): put what another app sent on the board (set each render below, once the board helpers exist). */
  const arrivalActs = useRef<(params: unknown) => Promise<void>>(async () => {});
  /** Keeping the board in step (boardInStep.ts): set each render below, once the board helpers exist. */
  const inStepActs = useRef<(u: WorkOutlineUpdate, until: number) => Promise<WorkUpdateCounts | null>>(async () => null);
  /** Ask the board (askLink.ts): set each render below, once the board helpers exist. */
  const askActs = useRef<(q: WorkQuestion, until: number) => Promise<string | null>>(async () => null);
  /** Everyone sees the made mark (madeIn.ts): set each render below, once the board helpers exist. */
  const madeActs = useRef<(frame: ShapeId, name: string, board: string | undefined, sketched?: readonly SketchedPart[]) => Promise<boolean> | null>(() => null);
  // A hand-off the Canvas was opened with is in its first view params.
  // One that came with the `canvas.open` intent (layAsk.ts) is a link inside it.
  useEffect(() => { try { const sent = openedWith(mini.view.params); if (sent !== mini.view.params) linkOpen.current(sent); } catch { /* not hosted yet */ } }, []);
  useEffect(() => { try { inStepHint.current(mini.view.params); if (!sentActs.current(mini.view.params, true)) void arrivalActs.current(mini.view.params); } catch { /* not hosted yet */ } }, []);
  // Leave as one motion (Labs, Trail; trailArrive.ts): a way back that opened the Canvas says where it came from, around what it opens.
  useEffect(() => { try { const back = backArrived(mini.view.params, trailRef.current); if (back) setBoardArrival(back); } catch { /* not hosted yet */ } }, []);
  // Comments to the Agent (Labs): the Canvas's own `labsAnnotate` setting, followed live; off, nothing of it shows.
  const [annotateOn, setAnnotateOn] = useState(() => { try { return annotateLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  // Describe a diagram (Labs): the Canvas's own `labsDiagram` setting, off by default, heard on the same listener.
  const [diagramLab, setDiagramLab] = useState(() => { try { return diagramOn(mini.settings); } catch { return false; /* not hosted yet */ } });
  // Doorway (Labs): the Canvas's own `labsDoorway` setting, followed live. On, teammates arrive and leave with motion,
  // their pointers fly out of their chips and glide between updates; off, the stack and pointers are as before.
  const [doorwayOn, setDoorwayOn] = useState(() => { try { return doorwayLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => mini.on("settings", (s) => setDoorwayOn(doorwayLab(s))), []);
  // Trail (Labs, trail.ts): the Canvas's own `labsTrail` setting, followed live. On, what arrives keeps the path it came by and
  // what is sent from it carries that path on; off, no trail is read, kept or sent.
  const [trailOn, setTrailOn] = useState(() => { try { return trailLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const trailRef = useRef(trailOn);
  trailRef.current = trailOn;
  useEffect(() => { if (trailOn) armTrailSendOff(); }, [trailOn]);
  useEffect(() => mini.on("settings", (s) => { trailRef.current = trailLab(s); setTrailOn(trailRef.current); }), []);
  // Follow the flow (Labs): the Canvas's own `labsFlow` setting, followed live. On, the selection shows where it leads:
  // dots travel down its arrows and each shape it reaches wears a step number; off, the board is drawn as before.
  const flowRef = useRef((() => { try { return flowLab(mini.settings); } catch { return false; /* not hosted yet */ } })());
  const lanternRef = useRef((() => { try { return lanternLab(mini.settings); } catch { return false; /* not hosted yet */ } })());
  const portsRef = useRef((() => { try { return portsLab(mini.settings); } catch { return false; /* not hosted yet */ } })());
  const loopsRef = useRef((() => { try { return loopsLab(mini.settings); } catch { return false; /* not hosted yet */ } })());
  const talliesRef = useRef((() => { try { return talliesLab(mini.settings); } catch { return false; /* not hosted yet */ } })());
  const gapsRef = useRef((() => { try { return gapsLab(mini.settings); } catch { return false; /* not hosted yet */ } })());
  // Sprout (Labs): "+" buttons round one selected shape; the one under the pointer shows where the next shape lands.
  const sproutRef = useRef((() => { try { return sproutLab(mini.settings); } catch { return false; /* not hosted yet */ } })());
  const [sproutOn, setSproutOn] = useState(sproutRef.current);
  const sproutHot = useRef<Dir | null>(null);
  // Turn (Labs): a drag just outside a corner of one selected shape turns it; the corner under the pointer shows an arrow.
  const turnRef = useRef((() => { try { return turnLab(mini.settings); } catch { return false; /* not hosted yet */ } })());
  const stackTry = useRef<DocOp[] | null>(null);
  const turnHot = useRef<{ id: ShapeId; corner: Corner } | null>(null);
  // Borrow a look (Labs): Alt over another shape shows the selection wearing its look; a click keeps it. A copied look
  // waits here for Paste look, so it can go to shapes far apart on the board.
  const borrowRef = useRef((() => { try { return borrowLab(mini.settings); } catch { return false; /* not hosted yet */ } })());
  const borrowHot = useRef<ShapeId | null>(null);
  const measureRef = useRef((() => { try { return measureLab(mini.settings); } catch { return false; /* not hosted yet */ } })());
  const measureHot = useRef<{ over: ShapeId | null } | null>(null);
  const copiedLook = useRef<Look | null>(null);
  // Cursor chat (Labs): ' opens a bubble beside my pointer that everyone on the board reads as I type; others' show by theirs.
  const [sayOn, setSayOn] = useState(() => { try { return cursorSayLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const sayOnRef = useRef(sayOn);
  sayOnRef.current = sayOn;
  const sayHandle = useRef<SayHandle | null>(null);
  // Quick reactions (Labs, cheer.ts): E opens a row of six at the pointer; the pick rises from it for everyone.
  const [cheerOn, setCheerOn] = useState(() => { try { return cheerLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const cheerOnRef = useRef(cheerOn);
  cheerOnRef.current = cheerOn;
  const cheerHandle = useRef<CheerHandle | null>(null), burstHandle = useRef<BurstHandle | null>(null);
  // Peek (Labs, peek.ts): Z held draws the view back to the whole board; letting go dives in where you point.
  const [peekOn, setPeekOn] = useState(() => { try { return peekLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const peekOnRef = useRef(peekOn);
  peekOnRef.current = peekOn;
  const peekHandle = useRef<PeekHandle | null>(null);
  // Board timer (Labs, timer.ts): a countdown in the corner of the board, shared with the room through presence.
  const [timerOn, setTimerOn] = useState(() => { try { return timerLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const timerOnRef = useRef(timerOn);
  timerOnRef.current = timerOn;
  // Focus a frame (Labs, focus.ts): the frame in focus and the view to go back to; the draw loop's look of it.
  const [focusOn, setFocusOn] = useState(() => { try { return focusLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const focusOnRef = useRef(focusOn);
  focusOnRef.current = focusOn;
  // Talk to the board (Labs, boardAsk.ts): the thought bubble and the box, on any board.
  const [boardTalkOn, setBoardTalkOn] = useState(() => { try { return boardTalkLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => mini.on("settings", (s) => setBoardTalkOn(boardTalkLab(s))), []);
  const [focused, setFocused] = useState<{ id: ShapeId; back: Viewport } | null>(null);
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const focusLook = useRef<FocusLook | null>(null);
  // Dot vote (Labs, vote.ts): the vote I started (if any), my dots in the running one, and what the board draws.
  const [voteOn, setVoteOn] = useState(() => { try { return voteLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const voteOnRef = useRef(voteOn);
  voteOnRef.current = voteOn;
  const [myVote, setMyVote] = useState<LiveVote | null>(null);
  const myVoteRef = useRef(myVote);
  myVoteRef.current = myVote;
  const [myPicks, setMyPicks] = useState<{ v: string; picks: ShapeId[] } | null>(null);
  const myPicksRef = useRef(myPicks);
  myPicksRef.current = myPicks;
  const voteTaking = useRef(false);
  const voteDrawn = useRef<readonly VoteMark[] | null>(null);
  const voteAct = useRef({ start: () => {}, show: () => {}, end: () => {}, clear: () => {}, pick: (_id: ShapeId | undefined) => {}, has: (_id: ShapeId | undefined): boolean => false, running: (): boolean => false, mine: (): boolean => false, shown: (): boolean => false });
  // Line up (Labs, lineup.ts): the plan of the last line-up and the way in use, while its note shows.
  const [lineUpOn, setLineUpOn] = useState(() => { try { return lineUpLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const lineUpOnRef = useRef(lineUpOn);
  lineUpOnRef.current = lineUpOn;
  const [lined, setLined] = useState<{ plan: LineUpPlan; way: LineUpWay | "back" } | null>(null);
  const linedRef = useRef(lined);
  linedRef.current = lined;
  const lineUpAct = useRef({ run: (_way: LineUpWay) => {}, can: (_way: LineUpWay): boolean => false });
  // Find on the board (find.ts): what is typed, the match in view, how often the bar was asked for, and what was in view before.
  const [findOn, setFindOn] = useState(() => { try { return findLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const [listNotesOn, setListNotesOn] = useState(() => { try { return listNotesLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const [outAndBackOn, setOutAndBackOn] = useState(() => { try { return outAndBackLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const [speakerNotesOn, setSpeakerNotesOn] = useState(() => { try { return speakerNotesLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const findOnRef = useRef(findOn);
  findOnRef.current = findOn;
  const [finding, setFinding] = useState<{ query: string; at: ShapeId | null; ask: number; from: Viewport } | null>(null);
  const findingRef = useRef(finding);
  findingRef.current = finding;
  const findLook = useRef<FindLook | null>(null);
  const findAct = useRef({ open: () => {} });
  const [myTimer, setMyTimer] = useState<LiveTimer | null>(null);
  const myTimerRef = useRef(myTimer);
  myTimerRef.current = myTimer;
  const timerAct = useRef({ start: (_minutes: number) => {}, add: () => {}, stop: () => {} });
  const cheerSent = useRef<{ last: number; s: number; timer: ReturnType<typeof setTimeout> | null }>({ last: 0, s: 0, timer: null });
  // Laser (Labs, laser.ts): whether the switch is on, and whether the laser is in hand (K, the command menu, Stop).
  const [laserLabOn, setLaserLabOn] = useState(() => { try { return laserLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const laserLabRef = useRef(laserLabOn);
  laserLabRef.current = laserLabOn;
  const laserHoldRef = useRef<(on: boolean) => void>(() => {});
  const laser = useLaser((on) => laserHoldRef.current(on)), laserOn = laser.on;
  const laserSet = useRef(laser.set);
  laserSet.current = laser.set;
  const laserRef = useRef(false);
  laserRef.current = laserOn && laserLabOn;
  const laserHandle = useRef<LaserHandle | null>(null);
  // Edge marks (Labs, edgeMarks.ts): tabs on the edge of the view for teammates whose pointers are out of it.
  const [edgeOn, setEdgeOn] = useState(() => { try { return edgeLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  // Follow along (Labs, follow.ts): whether the switch is on, whom I ride along with, and whom a tab just took me to.
  const [hopOn, setHopOn] = useState(() => { try { return hopLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const hopOnRef = useRef(hopOn);
  hopOnRef.current = hopOn;
  // Frame hop (Labs): the selection a nudge left over another frame, and that frame; Enter acts on it.
  const [hop, setHop] = useState<{ ids: ShapeId[]; to: ParentId; moving: number } | null>(null);
  const [rollOn, setRollOn] = useState(() => { try { return rollLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  // People on the overview (Labs, mapFaces.ts): everyone's place, and their view when they share it, in the overview.
  const [facesOn, setFacesOn] = useState(() => { try { return facesLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const [followOn, setFollowOn] = useState(() => { try { return followLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const [following, setFollowing] = useState<FollowWho | null>(null);
  const [followOffer, setFollowOffer] = useState<FollowWho | null>(null);
  // Spotlight (Labs, spotlight.ts): whether the switch is on, my own spotlight while it is on, the spotlights I have
  // answered (Follow or Not now), and which spotlight my ride came from, so it ends when that spotlight does.
  const [spotOn, setSpotOn] = useState(() => { try { return spotlightLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const spotOnRef = useRef(spotOn);
  spotOnRef.current = spotOn;
  const [mySpot, setMySpot] = useState<LiveSpot | null>(null);
  const [answered, setAnswered] = useState<ReadonlySet<string>>(() => new Set());
  const spotRide = useRef<string | null>(null);
  const door = useDoorway(rs.peers, { returnSource: doorwayOn ? room : undefined });
  // The liquid selection bar (Labs): the Canvas's own `labsDroplet` setting, followed live; off, the colour bar as before.
  const [dropletOn, setDropletOn] = useState(() => { try { return dropletLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => mini.on("settings", (s) => setDropletOn(dropletLab(s))), []);
  const chipAnchors = useRef(new Map<string, HTMLElement>());
  const [commenting, setCommenting] = useState(false);
  const [composeFor, setComposeFor] = useState<ShapeId | null>(null);
  // Switched off, view only, or another board: nothing stays open for a shape that is not there to comment on.
  useEffect(() => { setCommenting(false); setComposeFor(null); }, [annotateOn, room, rs.readOnly]);

  /** The shapes and where they are on the canvas. Outside Preact state: pointer moves read it at 60 fps. */
  const store = useRef<Layout>(new Layout());
  /** Some entries are still in the first Canvas's canvas coordinates: each change reads the room again (collab.ts). */
  /** Conversion writes in flight: a teammate converting at the same time is expected, not a conflict to report. */
  const mode = useRef<Mode>({ kind: "idle" });
  const toolRef = useRef<Tool>("select");
  // Drawing by hand (ink/): what the person draws with, and the pen or eraser while it is on the board.
  const [inkChoices, changeInk] = useInkChoices(), inkNow = useRef(inkChoices);
  inkNow.current = inkChoices;
  const inkHost = useRef<HandsHost | null>(null), hands = useRef<InkHands | null>(null);
  hands.current ??= inkHands(() => inkHost.current!);
  const ink = hands.current;
  useEffect(() => () => ink.stop(), []);
  const selRef = useRef<ShapeId[]>([]);
  // Snapping (snap.ts): one gesture's targets and guides, and the keys held that change it.
  const snapper = useRef(createSnapper(undefined, () => gapsRef.current)).current;
  const snapKeys = useSnapKeys();
  const history = useRef(emptyHistory());
  const client = useRef({ id: newClientId(), n: 0 });
  /** A drag or resize already wrote part of itself: the rest folds into the same undo step. */
  const gesture = useRef(false);
  /** How wide the shape being resized was, to tell a new width from a new height. */
  const wideAtStart = useRef(0);
  /** The text shape just made with the text tool: left empty, it goes again without an undo step of its own. */
  const fresh = useRef<ShapeId | null>(null);
  const spaceDown = useRef(false);
  /** Comments to the Agent (Labs): `allowed` while the switch is on and I can edit; `picking` while a click on a shape opens the composer instead of selecting or dragging it. */
  const annotating = useRef({ allowed: false, picking: false });
  const annotPinsRef = useRef<HTMLDivElement>(null);
  /** The sketch knows its app (Labs, Trail; MadeMark.tsx): the layer of "Made in Builder" marks. */
  const madePinsRef = useRef<HTMLDivElement>(null);
  /** Study from Reader (Labs; StudyWays.tsx): the layer of "Open in Reader" buttons under selected nodes. */
  const studyPinsRef = useRef<HTMLDivElement>(null);
  /** Tasks made from the board (MakeTask.tsx): the layer of marks that say where they stand. */
  const taskPinsRef = useRef<HTMLDivElement>(null), copyPinsRef = useRef<HTMLDivElement>(null);
  /** Meetings that have their frame here (MeetingBoard.tsx): the layer of the marks above them. */
  const meetingPinsRef = useRef<HTMLDivElement>(null);
  /** Where a frame stands (FrameState.tsx): the layer of the marks beside the frames' names, and the frames that have one. */
  const statePinsRef = useRef<HTMLDivElement>(null), markedRef = useRef<ReadonlySet<ShapeId>>(new Set());
  /** Time set aside for shapes (Labs, PlanTime.tsx): the layer of its marks, and what is known of them (set each render below). */
  const planPinsRef = useRef<HTMLDivElement>(null), planTime = useRef<PlanTime | null>(null);
  const timelineRef = useRef<Timelines | null>(null);
  /** Where a shape came from (useShapeSources.tsx): the layer of the button under the one selected shape. */
  const sourcePinsRef = useRef<HTMLDivElement>(null);
  /** What an edit may write on this board, and the sources kept beside it (set each render below). */
  const sources = useRef<ShapeSources | null>(null);
  /** Things of other apps (useThings.tsx): how each card's thing is now, for the draw loop. */
  const thingsNow = useRef<ThingsNow | null>(null);
  const pagesNow = useRef<(() => PagesNow) | null>(null), pagesPainted = useRef<() => void>(() => {});
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const layersRef = useRef<HTMLUListElement>(null);
  const palette = useRef<Palette | null>(null);
  const frameReq = useRef(0);
  const dirty = useRef(true);
  // Declared before `invalidate` and `local`, which it only calls later, from handlers.
  const { vp, vpRef, shownRef, setViewport, zoomBy, zoomAt, easeTo, fit, onWheel } = useViewport({ stageRef, layout: () => store.current, invalidate: () => invalidate(), local: (e) => local(e) });
  // The overview in the stage's corner (Overview.tsx): painted after the board, only when what it shows changed.
  const overview = useOverview({
    layout: () => store.current, shown: () => shownRef.current, viewport: () => vpRef.current, stage: () => stageRef.current,
    palette: () => palette.current, setViewport, easeTo,
    faces: () => (facesOn && room && room.scope.kind !== "personal" ? facesOf(rs.peers, stageRef.current?.clientWidth ?? 0, stageRef.current?.clientHeight ?? 0) : []),
  });
  // Someone moved, came or went: the overview paints again if what it shows changed (it checks).
  useEffect(() => { overview.paint(); }, [facesOn, rs.peers]);
  const makeWay = useRef<(board: string | null) => Promise<void>>(async () => {});
  const { retryOpen, roomRef, legacy, converting, reread, convert, roomFor } = useBoardRoom({
    copyBoard, makeWay: (board) => makeWay.current(board), collabApi, explain, store, mode, selRef, history, gesture, frameReq,
    setRoom, setRoomBoard, setError, setSelectionState, setEditing, setToast,
    retirePresentation: () => retirePresentation.current(), invalidate: () => invalidate(),
    leaveTeamBoard: (personal) => { setCopyBoard(null); if (personal) setToast(TEAM_BOARD_ELSEWHERE); },
  });
  // Trail (Labs): who is working on a stop right now (`work.here`, docs/design/trail.md "Who is there now"). With the lab on,
  // Canvas answers for the board it has open, from the presence it already holds; and the trail it shows asks Canvas and
  // Creative about its earlier stops while it is on screen. Off, it answers nothing and asks nothing.
  const hereOpen = useRef<{ board: string | null | undefined }>({ board: roomBoard });
  hereOpen.current.board = roomBoard;
  useEffect(() => {
    const link = linkApi();
    if (!trailOn || !link) return;
    const served = serveWorkHere(link, "canvas", (back) => boardHere(back, { room: roomRef.current, board: hereOpen.current.board }, Date.now()));
    return () => served.close();
  }, [trailOn]);
  const hereSource = useMemo(() => { const link = linkApi(); return trailOn && link ? workHereSource(link) : null; }, [trailOn]);
  const canvasRect = useRef<DOMRect | null>(null);

  const readOnly = !room || rs.readOnly;
  const team = !!room && room.scope.kind !== "personal";
  const [messages] = useState(messagesApi);
  const chat = useCanvasChat(team ? messages : undefined, room?.scope, team && room ? room.name : CANVAS_ROOM, rs.peers, rs.status === "live");
  const [collab] = useState(collabApi);
  const teamBoards = useTeamBoards({ collab, start: !!room, tell: setToast });
  /** What the team board on screen is called; undefined on any other. */
  const teamBoardTitle = () => (isTeamBoard(copyBoard) ? teamBoards.find(copyBoard)?.title ?? "Team board" : undefined);
  /** Where the person is, for an app they go on to (Trail). */
  const placeName = () => teamBoardTitle() ?? boardPlace(roomRef.current?.scope, copyBoard);
  // A copy board has no comments or versions of its own: the shared board's would point at its shapes, not the copy's.
  const hasComments = !ownBoard;
  const feedback = useFeedbackRoom(collab, hasComments ? room : null);
  const fs = useCollabRoom<Note, never>(feedback.room);
  // Feedback comes home (Labs, Trail): the comments on what a Builder app put on the shared board go back to that app over
  // `work.feedback.canvas` (feedbackLink.ts), read without joining any room's presence. Off, nothing answers.
  useServeBoardFeedback(trailOn, () => ({
    collab: collabApi(), kv: kvApi(), feedbackRoom: copyBoard ? null : feedback.room,
    doc: !copyBoard && roomRef.current && roomRef.current.status !== "loading" ? store.current.doc : null,
    // Changes drawn on the sketch (sketchChanges.ts) are dated by the shape's last write in the board's room.
    editedAt: (id) => (copyBoard ? undefined : roomRef.current?.get(id)?.at),
    // Keeping the board in step (boardInStep.ts): set below, once the board's edits exist.
    update: (u, until) => inStepActs.current(u, until),
    ask: (q, until) => askActs.current(q, until),
    // The sketch knows its app (sketchMade.ts): a `made` that names a copy board is kept only while it is the board open here.
    copy: ownBoard && roomRef.current && roomRef.current.status !== "loading" ? { board: ownBoard, doc: store.current.doc } : null,
    mark: (frame, name, board, sketched) => madeActs.current(frame, name, board, sketched),
  }));
  const threadViews = useMemo(
    () => threads(fs.entries, (id) => store.current.doc.get(id)?.kind === "frame"),
    [fs.entries, rs.entries],
  );
  const views = useMemo(() => withReplies(threadViews, chat.items), [threadViews, chat.items]);
  // Review round (Labs, off by default): with the switch off, none of it renders and markers stay on frames.
  const reviewOn = useReviewRoundSwitch(mini);
  const shapeExists = (id: ShapeId) => store.current.doc.has(id);
  const pins = useMemo(() => (reviewOn ? pinTally(views, shapeExists) : tally(views)), [views, reviewOn]);
  const openTally = useMemo(() => tally(views), [views]);
  const openThreads = useMemo(() => views.reduce((n, v) => n + (v.value.resolved && !v.pending ? 0 : 1), 0), [views]);
  const me = { id: room?.scope.self?.id ?? "me", name: room?.scope.self?.name ?? "You" };
  const workshop = useWorkshopRoom(collab, room);
  const ws = useCollabRoom<WorkshopEntry, never>(workshop.room);
  const [kv] = useState(kvApi);
  // The sketch knows its app (Labs, Trail; sketchMade.ts): the frames on this board that Builder apps were made from.
  const madeHere = useMadeMarks(trailOn, kv, room ? `${room.scope.key}|${copyBoard ?? ""}` : null, store.current.doc);
  // How the talk is going (Labs, talkGoing.ts): the list asks Creative once, when it opens, how a frame's talk is going.
  const askTalk = useTalkAsk(trailOn);
  // Live across apps (Labs, talkGoing.ts): a frame's mark asks Creative how many are in its talk now, while it is on screen.
  const askLive = useTalkLive(trailOn);
  // Live in the review too (Labs, talkGoing.ts): and how many are in the review its sketch was sent to, by the sketch's key.
  const askReviewLive = useReviewLive(trailOn);
  // Study from Reader (studyArrival.ts): the ways back to the passages, kept on this device, for the selected nodes.
  const studyBook = useStudyLinks(kv, room ? `${room.scope.key}|${copyBoard ?? ""}` : null);
  const studyHere = studyWays(studyBook, room ? `${room.scope.key}|${copyBoard ?? ""}` : null, store.current.doc, selection);
  const [portal] = useState(portalApi);
  const account = room?.scope.account;
  const request: PortalRequest | undefined = portal && account ? (method, path, body) => portal.request(account, method, path, body) : undefined;
  const chatLate = useLate(chatPart, chatOpen && chat.status !== "off"), chatMod = chatLate.now;
  const chatDraftKey = room && chat.me && chat.conversation
    ? `canvas-chat-draft:v1:${JSON.stringify([room.scope.key, chat.me, chat.conversation.id])}` : undefined;
  const draftWorkspace = mini.context?.workspace;
  const feedbackLate = useLate(feedbackPart, feedbackOpen && !!room), feedbackMod = feedbackLate.now;
  // Tag a bot on the board (Labs, off by default): with the switch off this is inert.
  const tagBotsSwitch = useTagBotsSwitch(mini);
  const frameNameRef = useRef<(id: ShapeId) => string>(() => "a frame");
  const askNames = useRef<string[]>([]);
  const tagBots = useBoardBots({
    on: tagBotsSwitch, mini, room: feedback.room, entries: fs.entries, me, kv, frameName: (id) => frameNameRef.current(id),
    board: (frame, pinned) => frameBoard(store.current, frame, pinned), people: () => askNames.current, canvas: copyBoard ?? CANVAS_ROOM,
  });
  const asks = useAsks({
    room: feedback.room, scope: ownBoard ? undefined : room?.scope, board: teamBoardTitle(), views, me, chat, request, bots: tagBots.bots, arrival,
    frameName: (id) => frameTitle(store.current.doc.get(id), frameNameRef.current(id)), go: (frame) => { if (frame) showFrame(frame); else setSelection([]); setFeedbackOpen(true); },
  });
  askNames.current = Array.isArray(asks?.people) ? asks.people.map((x) => x.label) : [];
  const workshopLate = useLate(workshopPart, workshopOpen && team), workshopMod = workshopLate.now;
  const reviewLate = useLate(reviewPart, reviewOpen && reviewOn), reviewMod = reviewLate.now;
  /** The side panel that was asked for and could not be loaded. */
  const latePanel = [
    { what: "Chat", ...chatLate, close: () => setChatOpen(false) }, { what: "Comments", ...feedbackLate, close: () => setFeedbackOpen(false) },
    { what: "Workshop", ...workshopLate, close: () => setWorkshopOpen(false) }, { what: "Inspect", ...reviewLate, close: () => setReviewOpen(false) },
  ].find((x) => x.failed > 0);
  // Review round's next version: the board's lineage of versions, and the one draft this device is waiting on or holding.
  const versions = useVersionsRoom(collab, ownBoard ? null : room, reviewOn);
  const reviewRooms = useRef({ versions: versions.room, feedback: feedback.room });
  reviewRooms.current = { versions: versions.room, feedback: feedback.room };
  const vs = useCollabRoom<Version, never>(versions.room);
  const made = useMemo(() => byFrame(vs.entries), [vs.entries]);
  const nextVersion = useNextVersion((action, input) => mini.call(action, input), room);
  // Live board (liveboard.ts): the Agent's plan for a task, drawn as a frame on the team board, and people's edits to it sent back.
  const liveboard = useLiveboard(collab, rs.status !== "loading" && (copyBoard ? isChatBoard(copyBoard) && room?.name === copyBoard : team) ? room : null, {
    cardMeasure: (text, size, weight) => cardMeasureFor(fontOf(canvasRef.current))(text, size, weight),
    shows: () => (isChatBoard(copyBoard) ? copyBoard : null),
    me: () => { try { return collab?.scope().self; } catch { return undefined; /* not hosted yet */ } },
    board: () => store.current.doc,
    commitConfirmed: (ops, revision) => (revision ? edits.current?.commitAtRevision(ops, revision) : edits.current?.commitConfirmed(ops))
      ?? Promise.resolve("not-started"),
    nextId: () => `${client.current.id}:${++client.current.n}` as ShapeId,
    place: () => placeOf(contextNow()),
    openingHidden: () => mini.visible === false && copyBoard === null && !error,
    outside: () => { try { return outsideOn(mini.settings); } catch { return false; /* not hosted yet */ } },
    kit: () => kitInUse({ get: async (key) => mini.kv.get(key) }),
    link: (frame) => encodeLink([frame], copyBoard, placeOf(contextNow())),
    call: (action, input) => mini.call(action, input),
  }, handleAction, rs.entries);
  makeWay.current = liveboard.makeWay;

  // Passing paper's Copy (duplicate.ts): only on the person's press of Copy in Mini does the shell ask for a duplicate of this
  // board; the copy is a new board on this device that nobody else sees. Only on their second press after Undo does the shell ask
  // to delete it, and it is emptied only while every shape is as it was copied. The board on screen is only read.
  const dupDeps = useRef<DuplicateDeps | null>(null);
  dupDeps.current = {
    refusal: () => { const r = roomRef.current; return !r || r.status === "loading" ? "The board is still opening." : r.status === "closed" ? "The board is closed." : null; },
    source: () => { const r = roomRef.current; return r ? { doc: withHeld(readRoom(r).doc, sources.current?.held ?? new Map()), label: isChatBoard(copyBoard) ? "this chat's board" : ownBoard ? "the copy" : teamBoardTitle() ?? r.scope.label.project ?? r.scope.label.workspace } : null; },
    open: async (name) => {
      const c = collabApi();
      if (!c) throw new Error("This version of Mini cannot make a copy of the board.");
      return c.room<Shape, Coords>(name, { validate: validShape, scope: "personal" });
    },
  };
  /** A copy is a board of the person's own: it is on their list too, under the name the shell was told (useBoards.ts). */
  const noteCopy = useRef<(board: string, title: string) => void>(() => {});
  const dropCopy = useRef<(board: string) => void>(() => {});
  const dupActs = useMemo(() => makeCanvasDuplicate(() => dupDeps.current as DuplicateDeps), []);
  useEffect(() => {
    // Optional: an older SDK, or a test double, may have no `duplicate`.
    const dup = (mini as { duplicate?: typeof mini.duplicate }).duplicate;
    const offDup = dup?.handle(async (req) => {
      const made = await dupActs.duplicate(req), board = copyBoardOf(made?.params);
      if (made && board) noteCopy.current(board, made.title ?? "");
      return made;
    }) ?? (() => {});
    const offDiscard = dup?.onDiscard(async (req) => {
      const r = await dupActs.discard(req), board = copyBoardOf(req.params);
      if (r.deleted && board) dropCopy.current(board);
      return r;
    }) ?? (() => {});
    return () => { offDup(); offDiscard(); };
  }, [dupActs]);

  // Drawing (useDrawLoop.ts): at most once per animation frame, and only when something changed.
  const { invalidate, arrive, leave, rejoin, sight, glide, grow, light, halo, moved, localRect, pinsRef, placePins } = useDrawLoop({
    roomRef, store, mode, vpRef, shownRef, selRef, snapper, canvasRef, stageRef, annotPinsRef, madePinsRef, studyPinsRef, taskPinsRef, planPinsRef, sourcePinsRef, copyPinsRef, meetingPinsRef, statePinsRef, markedRef, thingsRef: thingsNow, pagesRef: pagesNow, palette, canvasRect, frameReq, dirty,
    // Declared further down; only called from a paint, long after this render.
    mindOver: (ids, at) => mind.over(ids, at), afterPaint: () => { overview.paint(); pagesPainted.current(); }, plain: () => nav.presenting, deps: [pins, vp, rs.entries],
    inTable: () => tablesHere.current?.inside ?? null, flowRef, sayFlow: (text) => say(text), lanternRef, portsRef, loopsRef, talliesRef, sproutRef, sproutHot, turnRef, turnHot, borrowRef, borrowHot, measureRef, measureHot, stackTry, focusLook, votes: voteDrawn, findLook, inkLook: ink.look,
  });
  useEffect(() => mini.on("settings", (s) => { const on = flowLab(s); if (on !== flowRef.current) { flowRef.current = on; invalidate(); } }), []);
  useEffect(() => mini.on("settings", (s) => { const on = lanternLab(s); if (on !== lanternRef.current) { lanternRef.current = on; invalidate(); } }), []);
  useEffect(() => mini.on("settings", (s) => { const on = portsLab(s); if (on !== portsRef.current) { portsRef.current = on; invalidate(); } }), []);
  useEffect(() => mini.on("settings", (s) => { const on = loopsLab(s); if (on !== loopsRef.current) { loopsRef.current = on; invalidate(); } }), []);
  useEffect(() => mini.on("settings", (s) => { const on = talliesLab(s); if (on !== talliesRef.current) { talliesRef.current = on; invalidate(); } }), []);
  useEffect(() => mini.on("settings", (s) => { gapsRef.current = gapsLab(s); }), []);
  useEffect(() => mini.on("settings", (s) => { const on = sproutLab(s); if (on !== sproutRef.current) { sproutRef.current = on; sproutHot.current = null; setSproutOn(on); invalidate(); } }), []);
  useEffect(() => mini.on("settings", (s) => { const on = turnLab(s); if (on !== turnRef.current) { turnRef.current = on; turnHot.current = null; invalidate(); } }), []);
  useEffect(() => mini.on("settings", (s) => setSayOn(cursorSayLab(s))), []);
  useEffect(() => mini.on("settings", (s) => { const on = laserLab(s); setLaserLabOn(on); if (!on) laserSet.current(false); }), []);
  useEffect(() => mini.on("settings", (s) => setEdgeOn(edgeLab(s))), []);
  useEffect(() => mini.on("settings", (s) => setRollOn(rollLab(s))), []);
  useEffect(() => mini.on("settings", (s) => setCheerOn(cheerLab(s))), []);
  useEffect(() => mini.on("settings", (s) => setPeekOn(peekLab(s))), []);
  useEffect(() => mini.on("settings", (s) => setVoteOn(voteLab(s))), []);
  useEffect(() => mini.on("settings", (s) => setLineUpOn(lineUpLab(s))), []);
  useEffect(() => mini.on("settings", (s) => setFindOn(findLab(s))), []);
  useEffect(() => mini.on("settings", (s) => setListNotesOn(listNotesLab(s))), []);
  useEffect(() => mini.on("settings", (s) => setSpeakerNotesOn(speakerNotesLab(s))), []);
  useEffect(() => mini.on("settings", (s) => setOutAndBackOn(outAndBackLab(s))), []);
  useEffect(() => mini.on("settings", (s) => { const on = focusLab(s); setFocusOn(on); if (!on && focusedRef.current) focusAct.current.leave(); }), []);
  useEffect(() => mini.on("settings", (s) => setTimerOn(timerLab(s))), []);
  useEffect(() => mini.on("settings", (s) => setFacesOn(facesLab(s))), []);
  useEffect(() => mini.on("settings", (s) => { const on = hopLab(s); setHopOn(on); if (!on) setHop(null); }), []);
  useEffect(() => mini.on("settings", (s) => { const on = followLab(s); setFollowOn(on); if (!on) { setFollowing(null); setFollowOffer(null); } }), []);
  useEffect(() => mini.on("settings", (s) => { const on = spotlightLab(s); setSpotOn(on); if (!on) setMySpot(null); }), []);
  useEffect(() => mini.on("settings", (s) => { const on = measureLab(s); if (on !== measureRef.current) { measureRef.current = on; measureHot.current = null; invalidate(); } }), []);
  useEffect(() => mini.on("settings", (s) => { const on = borrowLab(s); if (on !== borrowRef.current) { borrowRef.current = on; borrowHot.current = null; invalidate(); } }), []);

  const setSelection = (ids: ShapeId[]) => {
    selRef.current = ids;
    setSelectionState(ids);
    roomRef.current?.setPresence({ selection: ids });
    invalidate();
  };
  const setTool = (t: Tool) => {
    // What was selected would hold its handles and its colours under the pen.
    if (isInkTool(t) && selRef.current.length) setSelection([]);
    if ((t === "pen" || t === "highlighter") && inkChoices.tool !== t) changeInk({ tool: t });
    toolRef.current = t; setToolState(t);
  };

  // Every change goes through `commit` (useEditHistory.ts), so it is undoable and is written as the room ops of its diff.
  const [incomplete, setIncomplete] = useState<import("./edits").IncompleteEdit | null>(null);
  const [historyLen, setHistoryLen] = useState({ undo: 0, redo: 0 });
  const edits = useRef<ReturnType<typeof boardEdits> | null>(null);
  useLayoutEffect(() => {
    setIncomplete(null);
    setHistoryLen({ undo: 0, redo: 0 });
    setDeleted(null); deleteLanding.current = false;
    setLanded(null); arriveLanding.current = false;
    if (!room) return;
    edits.current = boardEdits(room, {
      doc: () => store.current.doc, roomFor,
      current: () => roomRef.current === room && room.status !== "closed",
      changed: (undo, redo) => {
        setHistoryLen({ undo, redo });
        if (deleteLanding.current) deleteLanding.current = false; else setDeleted(null);
        if (arriveLanding.current) arriveLanding.current = false; else setLanded((l) => (l?.ask ? l : null));
        const step = travelled.current;
        if (step && step.doc !== store.current.doc) { travelled.current = null; sayEdit(travelWords(step.dir, step.doc, store.current.doc, nameIn)); }
      },
      failed: e => { travelled.current = null; deleteLanding.current = false; setDeleted(null); arriveLanding.current = false; setLanded(null); if (!(e instanceof CollabConflictError)) setToast(explain(e)); },
      incomplete: setIncomplete,
      kept: (dir, n) => setToast(`${dir === "undo" ? "Undone" : "Redone"}, except for ${n === 1 ? "a shape" : `${n} shapes`} someone else has changed since.`),
      // Whatever makes a timeline wider or narrower takes what stands on it along, in the same step (timeline.ts).
      // A copy of a part keeps its original's layout (parts.ts).
      prepare: (asked) => { const l = store.current, before = l.doc, { ops, held } = guardCopies(l, asked, stretchedOps(l.doc, asked)), all = anyTimeline(l.doc) ? stretchOps(l.doc, l.tree, ops) : ops; if (held) setToast(COPY_HELD); queueMicrotask(() => stackTouched(asked.map((op) => op.id), before)); return arranged(splitThings(sources.current?.prepare(all) ?? all, sharedPlace(room.scope))); },
      replaced() {
        boardEpoch.current++;
        retirePresentation.current();
        nextVersion.retire();
        setIncomplete(null);
        mode.current = { kind: "idle" }; gesture.current = false;
        setEditing(null); setSelection([]);
        room.setPresence({ editing: null, live: null });
        store.current = new Layout(reread(room));
        setToast("This canvas was replaced. Selection and undo history were cleared.");
        invalidate();
      },
    });
    const offAccess = room.subscribe("access", ({ readOnly }) => { if (readOnly) mindPasteNoticeEpoch.current++; });
    const offStatus = room.subscribe("status", ({ status }) => {
      if (status === "closed" || status === "access-removed") mindPasteNoticeEpoch.current++;
    });
    return () => {
      mindPasteNoticeEpoch.current++;
      offAccess(); offStatus(); edits.current = null;
    };
  }, [room]);
  // What the keyboard changes on the board is told on its status line (boardSay.ts): nothing on the board can be read there.
  // The same words twice in a row are told twice: a no-break space comes and goes at their end, so the line still changes.
  const sayEdit = (text: string) => say((was) => (was === text ? `${text}\u00a0` : text));
  const nameIn = (id: ShapeId, doc: Doc) => { const s = doc.get(id); return s ? layerName(s) : "Shape"; };
  const namesNow = (ids: readonly ShapeId[]) => ids.map((id) => nameIn(id, store.current.doc));
  const travelled = useRef<{ dir: "undo" | "redo"; doc: Doc; moved: ShapeId[]; over: ShapeId[] } | null>(null);
  const commit = (ops: DocOp[], extend = false) => { travelled.current = null; partsRef.current?.touched(); return edits.current?.commit(ops, extend, (r) => { if (r?.confirmed) boardDid(ops); }) ?? false; };
  const travel = (dir: "undo" | "redo") => {
    if (mode.current.kind !== "idle" || !edits.current) return;
    if (historyLen[dir]) travelled.current = { dir, doc: store.current.doc, moved: [], over: [] };
    partsRef.current?.touched();
    const before = store.current.doc;
    edits.current.travel(dir);
    // What a step leaves of a stack or a mind map when part of it stayed as someone else made it is put right too.
    const after = store.current.doc;
    if (after !== before && (anyStack(before) || mindForest(before).nodes.size)) stackTouched([...new Set([...before.keys(), ...after.keys()])].filter((id) => before.get(id) !== after.get(id)), before);
  };
  const stackTouched = useStackMend({
    doc: store.current.doc, ready: !!room && !readOnly && rs.status === "live", layout: () => store.current, idle: () => mode.current.kind === "idle",
    pending: (id) => roomRef.current?.get(id)?.pending === true, settle: (ops) => edits.current?.settle(ops) ?? Promise.resolve(false), glide: (ids) => glide([...ids]),
  });

  // What a change makes necessary in the stacks it touches is written with it (autoStack.ts), and what makes room glides there. While a
  // shape is in the hand nothing settles: the board draws the room it would get, and the drop writes it.
  const stackHeld = useRef(false), stackQuiet = useRef(false);
  const arranged = (ops: DocOp[]): DocOp[] => {
    if (stackHeld.current) return ops;
    const { ops: all, moved: along } = settleStacks(store.current.doc, ops);
    if (along.length && !stackQuiet.current) { const by = new Map(all.map((op) => [op.id, op])); glide(along.filter((id) => { const op = by.get(id); return op?.op === "update" && ("x" in op.patch || "y" in op.patch); })); }
    return all;
  };
  /** What is put on a timeline settles on its days (timeline.ts), unless the key that turns snapping off is held. */
  const settled = (ops: DocOp[]): DocOp[] => { const { doc, tree } = store.current; return anyTimeline(doc) && !snapKeys.current.off ? settleOps(doc, tree, ops) : ops; };
  /** `words`, when given, are the new shape's text from the start (a kept Cursor chat bubble); it is not opened for typing. */
  const create = (kind: PlacedKind, rect: Rect, words?: string, art?: string): ShapeId | null => {
    const layout = store.current, { doc, tree } = layout, cap = capacity(doc.size);
    if (cap.state === "full") { setToast(fullMessage(cap.max)); return null; }
    const id = `${client.current.id}:${++client.current.n}` as ShapeId;
    const r = round(rect);
    const parent = frameAt(layout, center(r));
    const at = toLocal(layout, parent, r);
    const shape: Shape = { kind, parent: { id: parent, pos: edgePos(doc, tree, parent, "front") }, ...r, x: Math.round(at.x), y: Math.round(at.y), rot: 0, ...DEFAULT_FILL[kind], ...(art ? { art } : {}), ...(kind === "text" ? { text: words ?? "" } : words ? { text: words } : {}), ...(kind === "table" ? { table: drawnTable(r.w, r.h) } : {}) };
    if (!commit(settled(placeNew(layout, [{ op: "create", id, shape }])))) return null;
    arrive(id);
    setSelection([id]);
    setTool("select");
    if ((kind === "text" || kind === "sticky") && words === undefined) { fresh.current = id; dispatch({ type: "edit", id }); }
    // A new table is ready to be typed in: its first cell is in hand.
    if (kind === "table") tablesHere.current?.open(id);
    return id;
  };
  /** The controls of the table a person is in (useTables, below), for what is above it. */
  const tablesHere = useRef<Tables | null>(null);
  const libraryHere = useRef<Library | null>(null);
  /** That table: the board leaves its resize handles away while someone types in it. */
  const inTable = useRef<ShapeId | null>(null);
  /** The canvas point in the middle of what the stage shows now. */
  const viewMiddle = () => {
    const s = stageRef.current, v = vpRef.current;
    return { x: v.x + (s?.clientWidth ?? 0) / 2 / v.zoom, y: v.y + (s?.clientHeight ?? 0) / 2 / v.zoom };
  };
  /** The empty board's first step: a sticky note in the middle of the view, open for typing, as one undo step. */
  const firstSticky = () => {
    if (readOnly || mode.current.kind !== "idle") return;
    // An empty board can be left far zoomed out by what was on it: the first note opens at a size that can be read.
    if (vpRef.current.zoom < 1) zoomBy(1 / vpRef.current.zoom);
    const m = viewMiddle(), { w, h } = DEFAULT_SIZE.sticky;
    const id = create("sticky", { x: m.x - w / 2, y: m.y - h / 2, w, h });
    if (!id) return;
    fresh.current = id;
    dispatch({ type: "edit", id });
  };
  /** Moves the board as little as it takes to bring this part of it into sight. */
  const showBox = (b: Rect) => {
    const s = stageRef.current, v = vpRef.current;
    if (!s) return;
    const by = intoView({ left: (b.x - v.x) * v.zoom, top: (b.y - v.y) * v.zoom, right: (b.x + b.w - v.x) * v.zoom, bottom: (b.y + b.h - v.y) * v.zoom }, { left: 0, top: 0, right: s.clientWidth, bottom: s.clientHeight });
    if (by) easeTo({ ...v, x: v.x + by.dx / v.zoom, y: v.y + by.dy / v.zoom });
  };
  /** The next sticky beside this one, in its colour and open for typing (nextNote.ts), brought into sight. */
  const nextNote = (from: ShapeId): boolean => {
    if (readOnly || mode.current.kind !== "idle" || !fits(1)) return false;
    const id = nextId(), ops = nextNoteOps(store.current, from, id);
    if (!ops || !commit(ops)) return false;
    arrive(id);
    setSelection([id]);
    const b = store.current.bounds(id);
    if (b) showBox(b);
    fresh.current = id;
    dispatch({ type: "edit", id });
    return true;
  };
  /** Tab while typing in a note: what was typed is kept, and the next note is ready. An empty note lets Tab go on out of the board. */
  const noteTab = (id: ShapeId, text: string): boolean => {
    if (readOnly || !text.trim() || store.current.doc.get(id)?.kind !== "sticky") return false;
    finishText(id, text);
    nextNote(id);
    return true;
  };
  /** Lines pasted into the note being typed in (pasteLines.ts): offered as notes of their own while the note holds them as pasted. */
  const [pasted, setPasted] = useState<{ id: ShapeId; text: string; room: CanvasRoom | null; /** How tall the note was then. */ h: number } | null>(null);
  const pastedLines = (id: ShapeId, text: string) => {
    const s = store.current.doc.get(id);
    if (!readOnly && isBox(s) && s.kind === "sticky" && linesPasted(text)) setPasted({ id, text, room: roomRef.current, h: s.h });
  };
  useEffect(() => { setPasted((p) => (p && (p.room !== room || (editing && (editing !== p.id || !draft.includes(asTyped(p.text))))) ? null : p)); }, [draft, editing, room]);
  useEffect(() => {
    if (!pasted || editing) return;
    const t = setTimeout(() => setPasted(null), 2 * DELETE_NOTICE_MS);
    return () => clearTimeout(t);
  }, [pasted, editing]);
  /** Notes from a list (Labs): a pasted list with bullets is a mind map, as without the lab, and a notice offers it as sticky notes. */
  const [mapped, setMapped] = useState<{ text: string; made: ShapeId[]; notes: number; room: CanvasRoom | null } | null>(null);
  useEffect(() => setMapped((m) => (m && (m.room !== room || editing || !listNotesOn) ? null : m)), [room, editing, listNotesOn]);
  useEffect(() => {
    if (!mapped) return;
    const t = setTimeout(() => setMapped(null), 2 * DELETE_NOTICE_MS);
    return () => clearTimeout(t);
  }, [mapped]);
  const inView = (top: ShapeId[]) => {
    const b = selectionBounds(store.current, new Map(), top), st = stageRef.current, v = vpRef.current;
    if (b && st && (b.x < v.x || b.y < v.y || b.x + b.w > v.x + st.clientWidth / v.zoom || b.y + b.h > v.y + st.clientHeight / v.zoom)) easeTo(viewToShow(b, st.clientWidth, st.clientHeight, v, ZOOM_MIN, ZOOM_MAX));
  };
  const mapToNotes = () => {
    const m = mapped;
    setMapped(null);
    if (!m || readOnly || m.room !== roomRef.current || mode.current.kind !== "idle") return;
    canvasRef.current?.focus({ preventScroll: true });
    const out = mapAsNotesOps(m.text, m.made, store.current, nextId);
    if (!out) { setToast("The mind map has changed since, so it stays as it is."); return; }
    if (!fits(Math.max(0, out.ops.filter((op) => op.op === "create").length - m.made.length)) || !commit(out.ops)) return;
    setSelection(out.top);
    inView(out.top);
  };
  const splitPasted = () => {
    const p = pasted;
    setPasted(null);
    if (!p || readOnly || p.room !== roomRef.current) return;
    if (mode.current.kind === "editingText" && mode.current.id === p.id) finishText(p.id, draft);
    canvasRef.current?.focus({ preventScroll: true });
    if (mode.current.kind !== "idle") return;
    const made = splitNoteOps(store.current, p.id, p.text, nextId, p.h);
    if (!made || !fits(made.ops.length)) return;
    if (!commit(made.ops)) return;
    setSelection(made.top);
    inView(made.top);
  };
  const besideNote = useRef(nextNote);
  besideNote.current = nextNote;
  useEffect(() => commands.register({
    id: "note.beside", label: "Add a sticky note beside this one", keywords: ["next note", "another", "sticky", "same colour", "same color"],
    enabled: (ctx) => !ctx.presenting && needsEditable(ctx) && ctx.selection.length === 1 && ctx.doc.get(ctx.selection[0] as ShapeId)?.kind === "sticky",
    run: () => { const [id] = selRef.current; if (id) requestAnimationFrame(() => { besideNote.current(id); }); },
  }), []);
  /** A sticky note or text box with its middle at a board point, open for typing (the board's right-click menu). */
  const addAt = (kind: "sticky" | "text", at: { x: number; y: number }) => {
    if (readOnly || mode.current.kind !== "idle") return;
    const { w, h } = DEFAULT_SIZE[kind];
    create(kind, { x: at.x - w / 2, y: at.y - h / 2, w, h });
  };
  const recentLayouts = useRecentLayouts(kv);
  /** A starter layout (starters.ts) in the middle of the view, or beside what is there already: one commit, so one undo step; then selected and brought into view. */
  const startLayout = (id: StarterId): readonly ShapeId[] => {
    if (readOnly || mode.current.kind !== "idle" || !fits(starterSize(id))) return [];
    const { doc, tree } = store.current;
    const taken = [...doc.keys()].flatMap((k) => { const b = isBox(doc.get(k)) ? store.current.bounds(k) : undefined; return b ? [b] : []; });
    const placed = starterOps(id, { doc, tree, anchor: clearMiddle(viewMiddle(), starterRoom(id), taken), nextId });
    const top = landLayout(placed);
    if (top.length) recentLayouts.used(id);
    return top;
  };
  const landLayout = (placed: { ops: DocOp[]; top: ShapeId[]; bounds: Rect }): readonly ShapeId[] => {
    if (!commit(placed.ops)) return [];
    for (const t of placed.top) arrive(t);
    setTool("select");
    setSelection(placed.top);
    const s = stageRef.current, w = s?.clientWidth ?? 0, h = s?.clientHeight ?? 0;
    if (w && h) easeTo(fitViewport(placed.bounds, { width: w, height: h, pad: 64, zoomMin: ZOOM_MIN, zoomMax: 1 }));
    return placed.top;
  };
  /** The same for someone who came here to start with it: the first empty note is open, so what they type goes in it. */
  const startToType = (id: StarterId) => {
    const note = startLayout(id).find((x) => { const s = store.current.doc.get(x); return s?.kind === "sticky" && !s.text; });
    if (note) { setSelection([note]); dispatch({ type: "edit", id: note }); }
  };
  const [layoutPicker, setLayoutPicker] = useState<GalleryView | null>(null);
  // The layouts kept in this workspace or project (teamLayouts.ts): read once somebody could want one, placed as the ones above are.
  const [savingLayout, setSavingLayout] = useState(false);
  const layoutParts = useLayoutParts({
    store: useTeamLayouts({ collab, wanted: !!layoutPicker || savingLayout || (!!room && !readOnly && rs.status === "live" && rs.entries.length === 0), tell }),
    picked: () => ({ doc: store.current.doc, ids: selRef.current }), canEdit: !readOnly,
    place: (l) => {
      if (readOnly || mode.current.kind !== "idle" || !fits(l.drawing.doc.size)) return;
      const placed = placeLayout(store.current, l.drawing, viewMiddle(), nextId);
      if (placed) landLayout(placed);
    },
    openPicker: () => setLayoutPicker("own"), onAsking: setSavingLayout, tell, done: tell, explain,
  });
  // "Start from a layout…" and one command per layout, in the command menu as long as the board can be changed.
  const layoutAct = useRef<(id: StarterId) => void>(startLayout);
  layoutAct.current = startLayout;
  useEffect(() => {
    const can = (ctx: CommandContext) => !ctx.presenting && needsEditable(ctx);
    const undo = [
      commands.register({ id: "layout.pick", label: "Start from a layout…", keywords: ["template", "templates", "starter", "gallery"], enabled: can, run: () => setLayoutPicker("all") }),
      ...STARTERS.map((s) => commands.register({ id: `layout.add:${s.id}`, label: `Add layout: ${s.label}`, keywords: ["starter", ...s.keywords], searched: !FIRST_STARTERS.includes(s.id), enabled: can, run: () => layoutAct.current(s.id) })),
    ];
    return () => { for (const u of undo) u(); };
  }, []);
  const moveBy = (ids: ShapeId[], dx: number, dy: number, final: boolean) => {
    const drop = final && !snapKeys.current.off ? dropOps(store.current, ids, dx, dy) : null;
    if (drop?.from.size) glide([...drop.from.keys()], [], drop.from);
    const base = drop?.ops ?? moveOps(store.current, ids, dx, dy, final), stacked = final && anyStack(store.current.doc) ? stackDrop(store.current, ids, base, dx, dy) : null;
    // What lands in a stack goes from the hand to its place there.
    const landing = stacked?.drops.flatMap((d) => d.items) ?? [];
    if (landing.length) glide(landing, landing, new Map(landing.flatMap((id) => { const b = store.current.bounds(id); return b ? [[id, { x: b.x + dx, y: b.y + dy }] as const] : []; })));
    stackHeld.current = !final; stackQuiet.current = true;
    const wrote = commit(stacked?.ops ?? base, gesture.current);
    stackHeld.current = stackQuiet.current = false;
    if (wrote || gesture.current) for (const d of stacked?.drops ?? []) sayEdit(`${d.items.length === 1 ? namesNow(d.items)[0] : `${d.items.length} items`} in ${nameIn(d.into, store.current.doc)}, place ${d.index + 1} of ${d.order.length}.`);
    if (final && (wrote || gesture.current)) { const top = topLevel(store.current.tree, ids), said = movedOnWords(store.current, top, namesNow(top), todayKey()); if (said) sayEdit(said); }
    gesture.current = !final && (gesture.current || wrote);
  };
  /** Alt held while dragging (leaveCopy.ts): the shapes stay and a copy goes where they were let go, as one undo step. */
  const copyBy = (ids: ShapeId[], dx: number, dy: number) => {
    // A drag that had been written before Alt was pressed was taken back since: the copy joins that same step.
    const extend = gesture.current;
    gesture.current = false;
    if (!dx && !dy) return;
    const made = leaveCopyOps(store.current, ids, nextId, dx, dy);
    const last = lastCopyOf(store.current, ids, made.ids);
    if (made.ops.length && fits(made.ops.length) && commit(settled(placeNew(store.current, made.ops)), extend)) { lastCopy.current = last; setSelection(made.ids); }
  };
  const resizeTo = (id: ShapeId, rect: Rect, final: boolean, group?: GroupStart) => {
    const { doc, tree } = store.current, s = doc.get(id);
    // A timeline with things on it is written once, when it is let go: they all go along with it.
    if (!final && timelineOf(s) && tree.children.get(id)?.length) return;
    if (!gesture.current) wideAtStart.current = isBox(s) ? s.w : 0;
    let ops: DocOp[] = group ? groupOps(store.current, group, rect) : [{ op: "update", id, patch: round(localRect(id, rect)) }];
    // A thing on a timeline made wider or narrower takes whole days. Only taller, it stays as it is.
    if (final && !group && !snapKeys.current.off && isBox(s) && Math.round(rect.w) !== wideAtStart.current) ops = settleOps(doc, tree, ops, [], true);
    const wrote = commit(ops, gesture.current);
    if (final && wrote && !group) { const said = movedOnWords(store.current, [id], namesNow([id]), todayKey()); if (said) sayEdit(said); }
    gesture.current = !final && (gesture.current || wrote);
  };
  /** Turn (Labs): `rot` is the angle on the canvas; the shape keeps its own, under whatever frame holds it. */
  const turnShape = (id: ShapeId, rot: number, final: boolean) => {
    const layout = store.current, s = layout.doc.get(id);
    if (!isBox(s)) return;
    const own = Math.round(wrap(rot - turnOf(layout.space(s.parent.id))) * 1e6) / 1e6;
    const wrote = commit([{ op: "update", id, patch: { rot: own } }], gesture.current);
    gesture.current = !final && (gesture.current || wrote);
  };
  /** Give the selection `look`, as one undo step; says so when nothing could take it. */
  const wearLook = (look: Look | null) => {
    if (readOnly || !look || !selRef.current.length) return false;
    const { doc } = store.current, ops = borrowOps(doc, selRef.current, look, look.size ? sizeOpsFor(resized(doc, selRef.current, look), look.size) : []);
    // Locked shapes keep the look they have, and one line says so.
    const free = freeNow();
    if (!ops.length) { if (free.length) setToast("The selection already looks like that."); return true; }
    commit(ops);
    return true;
  };
  const borrowFrom = (from: ShapeId) => { borrowHot.current = null; wearLook(lookOf(store.current.doc.get(from))); invalidate(); };
  /** Copy look (Mod+Alt+C) and Paste look (Mod+Alt+V). True: the key was taken. */
  const borrowKey = (what: "copy" | "paste"): boolean => {
    if (what === "paste") {
      if (copiedLook.current) return wearLook(copiedLook.current);
      setToast("Copy a look first: select a shape and press Copy look.");
      return true;
    }
    const one = selRef.current.length === 1 ? lookOf(store.current.doc.get(selRef.current[0] as ShapeId)) : null;
    if (!one) { setToast("Select one shape to copy its look."); return true; }
    copiedLook.current = one;
    toastDone("Look copied. Select other shapes and press Paste look.");
    return true;
  };
  /** Laser (Labs): K (useLaser.ts), Escape (`"off"`), and the command menu's `"turn"`; false when the key is not the laser's. */
  const laserKey = (what?: "off" | "again" | "turn"): boolean => {
    if (!laserLabRef.current) return false;
    if (what === "off") { if (!laserRef.current) return false; laser.set(false); return true; }
    if (what === "turn") laser.set(!laserRef.current); else laser.press(what === "again");
    return true;
  };
  const spotToggle = () => {
    if (!spotOnRef.current || !roomRef.current) return;
    setMySpot((was) => {
      if (was) return null;
      setFollowing(null);
      return { s: Date.now() };
    });
  };
  const spotAct = useRef(spotToggle);
  spotAct.current = spotToggle;
  const laserAct = useRef(laserKey);
  laserAct.current = laserKey;
  const hopAct = useRef((ids: ShapeId[], to: ParentId) => { hopTo([...ids], to); });
  const borrowAct = useRef(borrowKey);
  borrowAct.current = borrowKey;
  useEffect(() => {
    const on = (ctx: CommandContext) => !ctx.presenting && ctx.selection.length > 0;
    const undo = [
      commands.register({ id: "look.copy", label: "Copy look", shortcut: "Mod+Alt+C", keywords: ["style", "format", "painter", "borrow"], enabled: (ctx) => on(ctx) && ctx.selection.length === 1, run: () => void borrowAct.current("copy") }),
      // Cursor chat (Labs): after the menu has closed and given the board its focus back, so the bubble keeps it.
      commands.register({ id: "say.open", label: "Say something to the board", keywords: ["cursor chat", "chat", "message", "bubble", "say"], enabled: (ctx) => sayOnRef.current && !ctx.presenting, run: () => { requestAnimationFrame(() => { sayHandle.current?.open(); }); } }),
      // Quick reactions (Labs): after the menu has closed, so the row of reactions takes the focus.
      ...TIMER_CHOICES.map((m) => commands.register({ id: `timer.start:${m}`, label: `Start a ${m} minute timer`, keywords: ["timer", "countdown", "timebox", "board timer"], enabled: (ctx) => timerOnRef.current && !ctx.presenting, run: () => timerAct.current.start(m) })),
      commands.register({ id: "timer.add", label: "Add a minute to the timer", keywords: ["timer", "countdown", "more time"], enabled: () => timerOnRef.current && !!myTimerRef.current, run: () => timerAct.current.add() }),
      // Focus a frame (Labs): one entry to focus on the frame in hand, one to step back out.
      commands.register({ id: "focus.enter", label: "Focus on this frame", keywords: ["focus", "isolate", "frame", "dim the rest"], enabled: (ctx) => focusOnRef.current && !ctx.presenting && !focusedRef.current && focusAct.current.target() !== null, run: () => focusAct.current.enter() }),
      commands.register({ id: "focus.leave", label: "Leave focus", keywords: ["focus", "unfocus", "back"], enabled: () => focusOnRef.current && !!focusedRef.current, run: () => focusAct.current.leave() }),
      commands.register({ id: "vote.start", label: "Start a dot vote", keywords: ["vote", "dot vote", "dot voting", "poll", "choose"], enabled: (ctx) => voteOnRef.current && !ctx.presenting && !voteAct.current.running(), run: () => voteAct.current.start() }),
      commands.register({ id: "vote.show", label: "Show the votes", keywords: ["vote", "reveal", "results"], enabled: () => voteOnRef.current && voteAct.current.mine() && !voteAct.current.shown(), run: () => voteAct.current.show() }),
      commands.register({ id: "vote.end", label: "End the vote", keywords: ["vote", "stop", "finish"], enabled: () => voteOnRef.current && voteAct.current.mine(), run: () => voteAct.current.end() }),
      // The same for the selected shape as a click on it, for a person who has no pointer.
      ...[false, true].map((has) => commands.register({ id: has ? "vote.untake" : "vote.give", label: has ? "Take my dot back from the selected shape" : "Give the selected shape a dot", shortcut: ".", keywords: ["vote", "dot"], enabled: (ctx) => voteTaking.current && !ctx.presenting && ctx.selection.length === 1 && votable(ctx.doc.get(ctx.selection[0] as ShapeId)?.kind) && voteAct.current.has(ctx.selection[0]) === has, run: (ctx) => voteAct.current.pick(ctx.selection[0]) })),
      commands.register({ id: "vote.clear", label: "Take back my dots", keywords: ["vote", "clear", "undo dots"], enabled: () => voteOnRef.current && voteAct.current.running() && !voteAct.current.shown() && !!myPicksRef.current?.picks.length, run: () => voteAct.current.clear() }),
      commands.register({ id: "find.open", label: "Find on the board", shortcut: "Mod+F", keywords: ["find", "search", "look for", "text", "where is"], enabled: (ctx) => findOnRef.current && !ctx.presenting, run: () => findAct.current.open() }),
      // Tidy up, and with Line up (Labs) the other ways when they apply.
      commands.register({ id: "lineup.grid", label: "Tidy up", shortcut: "Alt+G", keywords: ["line up", "clean up", "grid", "arrange", "neat", "sort"], enabled: (ctx) => !ctx.presenting && needsEditable(ctx) && lineUpAct.current.can("grid"), run: () => lineUpAct.current.run("grid") }),
      commands.register({ id: "lineup.colour", label: "Line up by colour", keywords: ["line up", "group by colour", "group by color", "affinity", "cluster", "sort"], enabled: (ctx) => lineUpOnRef.current && !ctx.presenting && needsEditable(ctx) && lineUpAct.current.can("colour"), run: () => lineUpAct.current.run("colour") }),
      commands.register({ id: "lineup.votes", label: "Line up by votes", keywords: ["line up", "rank", "most votes", "dot vote", "sort"], enabled: (ctx) => lineUpOnRef.current && !ctx.presenting && needsEditable(ctx) && lineUpAct.current.can("votes"), run: () => lineUpAct.current.run("votes") }),
      commands.register({ id: "timer.stop", label: "Stop the timer", keywords: ["timer", "countdown", "cancel"], enabled: () => timerOnRef.current && !!myTimerRef.current, run: () => timerAct.current.stop() }),
      commands.register({ id: "cheer.open", label: "React on the board", keywords: ["reaction", "emoji", "thumbs up", "celebrate", "quick reactions"], enabled: (ctx) => cheerOnRef.current && !!roomRef.current && roomRef.current.scope.kind !== "personal" && !ctx.presenting, run: () => { requestAnimationFrame(() => { cheerHandle.current?.open(); }); } }),
      // Spotlight (Labs): one entry that asks everyone to follow me, and ends it.
      commands.register({ id: "spotlight.toggle", label: "Spotlight: ask everyone to follow me", keywords: ["spotlight", "follow me", "present", "lead", "everyone", "bring everyone"], enabled: () => spotOnRef.current && !!roomRef.current, run: () => spotAct.current() }),
      // Frame hop (Labs): the two steps a drop takes, for the keyboard and for a shape already inside a frame's edges.
      commands.register({ id: "hop.in", label: "Put selection in the frame under it", keywords: ["frame", "into frame", "group", "move into", "reparent", "hop"], enabled: (ctx) => hopOnRef.current && needsEditable(ctx) && !ctx.presenting && (hopTarget(store.current, selRef.current)?.to ?? "root") !== "root", run: () => { const t = hopTarget(store.current, selRef.current); if (t) hopAct.current(selRef.current, t.to); } }),
      commands.register({ id: "hop.out", label: "Take selection out of its frame", keywords: ["frame", "out of frame", "ungroup", "move out", "reparent", "hop"], enabled: (ctx) => hopOnRef.current && needsEditable(ctx) && !ctx.presenting && !!outOf(store.current, selRef.current), run: () => { const o = outOf(store.current, selRef.current); if (o) hopAct.current(selRef.current, o.to); } }),
      // Laser (Labs): one entry that turns it on and off.
      commands.register({ id: "laser.toggle", label: "Laser pointer", keywords: ["laser", "point", "pointer", "show", "highlight", "circle"], enabled: () => laserLabRef.current, run: () => void laserAct.current("turn") }),
      commands.register({ id: "look.paste", label: "Paste look", shortcut: "Mod+Alt+V", keywords: ["style", "format", "painter", "borrow"], enabled: (ctx) => on(ctx) && needsEditable(ctx) && !!copiedLook.current, run: () => void borrowAct.current("paste") }),
    ];
    return () => { for (const u of undo) u(); };
  }, []);
  const nextId = () => `${client.current.id}:${++client.current.n}` as ShapeId;
  /** Whether `more` new shapes still fit; says so when they do not. */
  const fits = (more: number) => {
    const size = store.current.doc.size, cap = capacity(size + more - 1);
    if (cap.state === "full") setToast(fullMessage(cap.max));
    return cap.state !== "full";
  };
  const connect = (e: Extract<Effect, { type: "connect" }>) => {
    const layout = store.current;
    if (e.id) { commit(reattachOps(layout, e.id, e.end, e.tip)); return; }
    const shape = e.fixed && connectorBetween(layout, e.fixed, e.tip);
    if (!shape || !fits(1)) return;
    const id = nextId();
    if (commit([{ op: "create", id, shape }])) { grow(id); setSelection([id]); setTool("select"); }
  };
  const quickAdd = (dir: Dir) => {
    const from = selRef.current.length === 1 ? selRef.current[0] : undefined;
    if (!from || !fits(2)) return;
    const ids = { shape: nextId(), line: nextId() }, ops = quickAddOps(store.current, from, dir, ids);
    if (ops && commit(ops)) setSelection([ids.shape]);
  };
  type DuplicateFlight = { ids: ShapeId[]; settled: boolean };
  const duplicateFlights = useRef(new WeakMap<CanvasRoom, Map<string, DuplicateFlight>>());
  /** The copy made last, while it stays selected: Duplicate goes on from it by the same step (copyStep.ts). */
  const lastCopy = useRef<LastCopy | null>(null);
  useEffect(() => { if (lastCopy.current && !sameShapes(lastCopy.current.ids, selection)) lastCopy.current = null; }, [selection]);
  /** Copies come out of what they were made from: each is drawn from the place of its original to its own. */
  const fromSource = (of: readonly ShapeId[], copies: readonly ShapeId[]) => {
    const { doc, tree } = store.current, from = new Map<ShapeId, { x: number; y: number }>();
    topLevel(tree, of.filter((id) => doc.has(id))).forEach((id, i) => {
      const at = store.current.bounds(id), copy = copies[i];
      if (at && copy && isBox(doc.get(copy))) from.set(copy, { x: at.x, y: at.y });
    });
    glide([...from.keys()], [], from);
  };
  const duplicateSelection = () => {
    const board = roomRef.current, edit = edits.current, epoch = boardEpoch.current, selected = selRef.current;
    if (!board || !edit || !selected.length) return;
    if (board.scope.kind === "personal") {
      const { ops, ids } = nextCopyOps(store.current, selected, lastCopy.current, nextId), last = lastCopyOf(store.current, selected, ids);
      if (ops.length && fits(ops.length) && commit(placeCopies(store.current, selected, ops))) { lastCopy.current = last; fromSource(selected, ids); setSelection(ids); }
      return;
    }
    const key = JSON.stringify([epoch, [...selected].sort()]);
    const flights = duplicateFlights.current.get(board) ?? new Map<string, DuplicateFlight>();
    for (const [k, prior] of flights) {
      if (prior.settled && !prior.ids.some(id => board.get(id)?.pending)) flights.delete(k);
    }
    if (flights.has(key)) return;
    const { ops, ids } = nextCopyOps(layoutWithHeld(store.current, sources.current?.held ?? new Map()), selected, lastCopy.current, nextId), last = lastCopyOf(store.current, selected, ids);
    if (!ops.length || !fits(ops.length)) return;
    const ticket = { ids: ops.map(op => op.id), settled: false };
    flights.set(key, ticket);
    duplicateFlights.current.set(board, flights);
    const settle = () => {
      // A durable offline queue can outlive the returned write promise.
      ticket.settled = true;
      if (!ticket.ids.some(id => board.get(id)?.pending)) flights.delete(key);
    };
    const saving = edit.commitConfirmed(placeCopies(store.current, selected, ops));
    fromSource(selected, ids);
    void saving.then(receipt => {
      settle();
      // Without a connection the copies wait here to be sent, and are the person's to go on with; what was refused is not on the board.
      if (receipt !== "not-started" && roomRef.current === board && edits.current === edit && boardEpoch.current === epoch &&
          selRef.current === selected && mode.current.kind === "idle" && ids.every(id => board.get(id))) { lastCopy.current = last; setSelection(ids); }
    }, settle);
  };
  /** Put a frame round the selection (framing.ts), as one undo step, and open its name for typing. */
  const frameSelection = () => {
    if (readOnly || mode.current.kind !== "idle") return;
    const id = nextId(), ops = frameAroundOps(store.current, selRef.current, id);
    if (!ops) { setToast("Select a shape to put a frame round it."); return; }
    if (!fits(1) || !commit(ops)) return;
    arrive(id);
    setSelection([id]);
    dispatch({ type: "edit", id });
  };
  /** Take the one selected frame off and leave what it held where it was, selected. */
  const unframeSelection = () => {
    const [id, more] = selRef.current;
    if (readOnly || mode.current.kind !== "idle" || !id || more) return;
    const { ops, kept } = unframeOps(store.current, id), names = namesNow([id]);
    if (!ops.length || !commit(ops)) return;
    setSelection(kept);
    sayEdit(`${names[0]} removed. ${kept.length ? "What it held is still on the board." : "It held nothing."} Undo brings it back.`);
  };
  const framed = useRef({ on: frameSelection, off: unframeSelection });
  framed.current = { on: frameSelection, off: unframeSelection };
  useEffect(() => {
    const can = (ctx: CommandContext) => !ctx.presenting && needsEditable(ctx);
    const undo = [
      commands.register({ id: "frame.around", label: "Put in a new frame", shortcut: "Mod+G", keywords: ["group", "frame", "section", "wrap", "surround"], enabled: (ctx) => can(ctx) && ctx.selection.some((id) => isBox(ctx.doc.get(id))), run: () => framed.current.on() }),
      commands.register({ id: "frame.off", label: "Remove frame, keep shapes", keywords: ["ungroup", "unframe", "take apart", "dissolve"], enabled: (ctx) => can(ctx) && ctx.selection.length === 1 && ctx.doc.get(ctx.selection[0] as ShapeId)?.kind === "frame", run: () => framed.current.off() }),
    ];
    return () => { for (const u of undo) u(); };
  }, []);
  // Pick everything like the selection (alike.ts), on a board I can only read too: it changes the selection and nothing else.
  useEffect(() => {
    const like = (by: Alike, label: string, keywords: string[]) => commands.register({
      id: `select.${by}`, label, keywords: ["select similar", "same", "every", ...keywords],
      enabled: (ctx) => !ctx.presenting && ctx.selection.length > 0 && moreAlike(ctx.doc, [...ctx.doc.keys()], ctx.selection, by),
      run: () => { const { doc, tree } = store.current; setSelection(alike(doc, selectable({ doc, tree }), selRef.current, by)); },
    });
    const undo = [like("kind", "Select all of the same kind", ["type", "sticky notes"]), like("colour", "Select all in the same colour", ["color", "fill"])];
    return () => { for (const u of undo) u(); };
  }, []);
  /** Stacks (useStacks.ts): made, changed and taken apart from the bar on one, the menus and the keyboard. */
  const stacks = useStacks({
    layout: () => store.current, selection: () => selRef.current, ready: () => !readOnly && mode.current.kind === "idle", nextId, fits, commit: (ops) => commit(ops), glide, quiet: stackQuiet, arrive, select: setSelection,
    tried: stackTry, repaint: invalidate, say: sayEdit, tell: setToast, nameOf: (id) => nameIn(id, store.current.doc),
  });
  /** Make the selected shapes another kind (reshape.ts), their words and place kept, as one undo step. */
  const reshape = (kind: ReshapeKind) => {
    if (readOnly || mode.current.kind !== "idle") return;
    const { doc } = store.current, ids = selRef.current.filter((id) => reshapable(doc.get(id)) && doc.get(id)?.kind !== kind), names = namesNow(ids);
    if (ids.length) freeNow();
    if (commit(reshapeOps(doc, ids, kind))) sayEdit(`${names.length === 1 ? names[0] : `${names.length} shapes`} changed to ${KIND_NAME[kind].toLowerCase()}.`);
  };
  /** Put the one selected line's label back in the middle of it. */
  const centreLabel = () => {
    const [id] = selRef.current;
    if (readOnly || mode.current.kind !== "idle" || !id || !labelOff(store.current.doc, selRef.current)) return;
    if (commit([{ op: "update", id, patch: { labelAt: undefined } as Partial<Shape> }])) sayEdit("Label in the middle of the line.");
  };
  const centreAct = useRef(centreLabel);
  centreAct.current = centreLabel;
  useEffect(() => commands.register({
    id: "line.labelMiddle", label: "Put label in the middle", keywords: ["connector", "line", "centre", "center", "reset"],
    enabled: (ctx) => !ctx.presenting && needsEditable(ctx) && labelOff(ctx.doc, ctx.selection), run: () => centreAct.current(),
  }), []);
  const reshapeAct = useRef(reshape);
  reshapeAct.current = reshape;
  useEffect(() => {
    const undo = RESHAPE_KINDS.map((kind) => commands.register({
      id: `shape.${kind}`, label: `Change to ${KIND_NAME[kind].toLowerCase()}`, keywords: ["change shape", "turn into", "convert", "swap"],
      enabled: (ctx) => !ctx.presenting && needsEditable(ctx) && canReshape(ctx.doc, ctx.selection, kind), run: () => reshapeAct.current(kind),
    }));
    return () => { for (const u of undo) u(); };
  }, []);
  /** The ops that draw the words of these shapes at `size` (textSize.ts). A mind map makes room for them. */
  const sizeOpsFor = (ids: readonly ShapeId[], size: SizeChoice): DocOp[] => {
    const nodes = mind.textSize(ids, size === "normal" ? undefined : size), done = new Set(nodes.map((op) => op.id)), font = fontOf(canvasRef.current);
    return [...nodes, ...textSizeOps(store.current.doc, ids.filter((id) => !done.has(id)), size, (px) => measureFor(font, px))];
  };
  /** Draw the words of the selected shapes at another size, as one undo step. */
  const setTextSize = (size: SizeChoice) => {
    if (readOnly || mode.current.kind !== "idle") return;
    const { doc } = store.current, ids = sizableIn(doc, selRef.current).filter((id) => { const s = doc.get(id); return sizable(s) && sizeOf(s) !== size; });
    const names = namesNow(ids);
    if (ids.length) freeNow();
    if (commit(sizeOpsFor(ids, size))) sayEdit(sizeWords(names, size));
  };
  /** Change how the words of the selected shapes look (wordOps.ts), as one undo step, or of `only`, the shape typed in. False when nothing selected has words of its own. */
  const setWords = (c: WordChange, only?: ShapeId): boolean => {
    const { doc } = store.current, ids = only ? [only] : wordyIn(doc, selRef.current);
    if (readOnly || (!only && mode.current.kind !== "idle")) return false;
    if (!ids.length) { if (selRef.current.some((id) => wordy(doc.get(id)))) { freeNow(); return true; } return false; }
    const { patch, on } = wordPatch(doc, ids, c), nodes = mind.textLook(ids, patch), done = new Set(nodes.map((op) => op.id)), font = fontOf(canvasRef.current);
    const names = namesNow(ids);
    if (!only) freeNow();
    if (commit([...nodes, ...wordOps(doc, ids.filter((id) => !done.has(id)), c, (px) => measureFor(font, px), { patch, typing: !!only })])) sayEdit(wordsSaid(names, c, on));
    return true;
  };
  const wordsAct = useRef(setWords);
  wordsAct.current = setWords;
  useEffect(() => registerWordCommands((c) => wordsAct.current(c)), []);
  /** The keys > and <: the words of the selection one size larger or smaller. False when nothing selected has words of its own. */
  const stepTextSize = (by: 1 | -1): boolean => {
    const { doc } = store.current, ids = sizableIn(doc, selRef.current), size = sizeStep(doc, ids, by);
    if (!ids.length) { if (selRef.current.some((id) => sizable(doc.get(id)))) freeNow(); return false; }
    if (size) setTextSize(size); else setToast(`The text is as ${by > 0 ? "large" : "small"} as it gets.`);
    return true;
  };
  const sizeAct = useRef(setTextSize);
  sizeAct.current = setTextSize;
  useEffect(() => {
    const undo = TEXT_SIZES.map(([size, label]) => commands.register({
      id: `text.${size}`, label: `Text size: ${label.toLowerCase()}`, keywords: ["font", "bigger", "smaller", "words", "heading"],
      enabled: (ctx) => { const ids = sizableIn(ctx.doc, ctx.selection); return !ctx.presenting && needsEditable(ctx) && ids.length > 0 && sizeNow(ctx.doc, ids) !== size; }, run: () => sizeAct.current(size),
    }));
    return () => { for (const u of undo) u(); };
  }, []);
  /** The selected shapes a key may change. Locked ones stay as they are, and one quiet line says so, once for a selection. */
  const toldStay = useRef<readonly ShapeId[] | null>(null);
  const freeNow = (): ShapeId[] => {
    const { free, stay } = freeOf(store.current, selRef.current);
    if (stay.length && !readOnly && (!free.length || toldStay.current !== selRef.current)) { toldStay.current = selRef.current; setToast(stayedWords(stay.length, !free.length)); }
    return free;
  };
  const removeSelection = () => {
    const { tree } = store.current, free = freeOf(store.current, selRef.current), ids = topLevel(tree, free.free);
    if (!ids.length) { freeNow(); return; }
    const names = namesNow(ids), { ops, kept } = removeUnlockedOps(store.current, ids), gone = new Set(ops.flatMap((op) => (op.op === "delete" ? [op.id] : [])));
    // A locked line goes with the shape it is joined to, as there is nothing left for it to join.
    // So does what a frame held, but for the locked shapes in it.
    const stay = [...free.stay.filter((id) => !gone.has(id) && !kept.includes(id)), ...kept];
    if (!commit(ops)) return;
    sayEdit(`${deletedWords(names)}${stay.length ? ` ${stayedWords(stay.length)}` : ""}`);
    // What stayed is still selected, so it is plain which ones they are.
    setSelection(stay);
    toldStay.current = selRef.current;
    deleteLanding.current = true;
    // One notice at a time: this one says what stayed too.
    setToast(null);
    setDeleted({ n: ids.length, at: Date.now(), ...(stay.length ? { stayed: stay.length } : {}) });
  };
  const undoDelete = () => { setDeleted(null); travel("undo"); };
  const reorderSelection = (side: OrderSide) => {
    const layout = store.current, free = freeNow(), ops = orderOps(layout, free, side), names = namesNow(topLevel(layout.tree, free));
    if (!readOnly && names.length && !ops.length && (side === "forward" || side === "backward")) sayEdit(orderedOut(names, side));
    else if (commit(ops)) sayEdit(orderWords(names, side));
  };
  /** Rows of Layers put somewhere else in the list (layerMove.ts): in front or behind, or into or out of a frame. */
  /** The lock or the eye of a row in Layers (layerFlags.ts): one undo step. What is hidden is no longer selected, as there is nothing to see of it. */
  const flagLayer = (ids: readonly ShapeId[], flag: LayerFlag, on: boolean) => {
    if (readOnly || mode.current.kind !== "idle") return;
    const ops = flagOps(store.current.doc, ids, flag, on), names = namesNow(ops.map((op) => op.id));
    if (!ops.length || !sight(() => commit(ops))) return;
    if (flag === "hidden" && on) {
      const left = selRef.current.filter((id) => !store.current.off.has(id));
      if (left.length !== selRef.current.length) setSelection(left);
    }
    sayEdit(flagWords(names, flag, on));
    // With Layers closed nothing on screen says where they went: the notice does, with the way back.
    if (flag === "hidden" && on && !layersOpenRef.current) { deleteLanding.current = true; setDeleted({ n: ops.length, at: Date.now(), hid: true }); }
  };
  const flagAct = useRef(flagLayer);
  flagAct.current = flagLayer;
  // The way back without looking for the row: offered only while something is locked or hidden.
  useEffect(() => {
    const having = (is: (s: Shape | undefined) => boolean) => (ctx: CommandContext) => !ctx.presenting && needsEditable(ctx) && [...ctx.doc.values()].some(is);
    const picked = (flag: LayerFlag, is: (s: Shape | undefined) => boolean) => ({
      enabled: (ctx: CommandContext) => !ctx.presenting && needsEditable(ctx) && ctx.selection.some((id) => !is(ctx.doc.get(id))),
      run: () => flagAct.current([...selRef.current], flag, true),
    });
    const all = (flag: LayerFlag) => () => flagAct.current([...store.current.doc.keys()], flag, false);
    const undo = [
      commands.register({ id: "layers.lock", label: "Lock selection", shortcut: FLAG_KEYS.locked, keywords: ["lock", "in place", "fix", "pin", "layers"], ...picked("locked", isLocked) }),
      commands.register({ id: "layers.hide", label: "Hide selection", shortcut: FLAG_KEYS.hidden, keywords: ["hide", "invisible", "layers"], ...picked("hidden", isHidden) }),
      commands.register({ id: "layers.unlockAll", label: "Unlock everything", keywords: ["lock", "locked", "layers"], enabled: having(isLocked), run: all("locked") }),
      commands.register({ id: "layers.showAll", label: "Show everything hidden", keywords: ["hide", "hidden", "visible", "layers"], enabled: having(isHidden), run: all("hidden") }),
    ];
    return () => { for (const u of undo) u(); };
  }, []);
  const moveLayers = (ids: readonly ShapeId[], at: Landing) => {
    if (readOnly || mode.current.kind !== "idle") return;
    const { doc, tree } = store.current, ops = landingOps(store.current, ids, at), going = ops.map((op) => op.id).filter((id) => ids.includes(id));
    if (!ops.length) return;
    const names = namesNow(going), stays = going.every((id) => tree.parents.get(id) === at.into);
    const words = stays ? landedWords(names, at.above === null ? {} : { behind: nameIn(at.above, doc) }) : landedWords(names, at.into === "root" ? { out: true } : { frame: hopName(at.into) });
    if (!commit(ops)) return;
    if (selRef.current.length !== ids.length || ids.some((id) => !selRef.current.includes(id))) setSelection([...ids]);
    sayEdit(words);
  };
  // A nudge moves and nothing else: only letting go of a drag puts a shape in the frame under it or takes it out.
  // Where it came to rest is told once the arrow keys stop, not on every press.
  const nudgeRest = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(nudgeRest.current), []);
  const nudge = (dx: number, dy: number) => {
    if (!selRef.current.length) return;
    const free = freeNow();
    if (!free.length) return;
    if (stacks.step(free, dx, dy)) return;
    // A line held at both ends stays where its shapes are: the arrows slide its label along it.
    const [only] = free, line = free.length === 1 && only ? store.current.doc.get(only) : undefined, along = only && isConnector(line) && nudgesLabel(line) ? store.current.path(only) : undefined;
    if (only && along && isConnector(line)) {
      const at = labelNudged(along.points, line.labelAt, { x: dx, y: dy });
      if (at === null || !commit([{ op: "update", id: only, patch: { labelAt: at } as Partial<Shape> }])) return;
      clearTimeout(nudgeRest.current);
      nudgeRest.current = setTimeout(() => sayEdit(at === undefined ? "Label in the middle of the line." : "Label moved along the line."), NUDGE_REST_MS);
      return;
    }
    if (commit(moveOps(store.current, free, dx, dy, false))) {
      clearTimeout(nudgeRest.current);
      nudgeRest.current = setTimeout(() => {
        const { doc, tree } = store.current, ids = topLevel(tree, freeOf(store.current, selRef.current).free), [first] = ids, one = ids.length === 1 && first ? doc.get(first) : undefined;
        if (ids.length) sayEdit(movedOnWords(store.current, ids, namesNow(ids), todayKey()) ?? movedWords(namesNow(ids), isBox(one) ? one : undefined));
      }, NUDGE_REST_MS);
    }
    // Frame hop (Labs): a nudge only moves; when it leaves the selection over another frame, offer the step a drop takes.
    if (hopOnRef.current) { const ids = [...selRef.current], t = hopTarget(store.current, ids); setHop(t && { ids, ...t }); }
  };
  // The frame a hop goes into, or (for "root" or the frame around it) the one it leaves, by the name people see.
  const hopName = (id: ParentId): string => {
    if (id === "root") return "the board";
    const name = (textOf(store.current.doc.get(id as ShapeId) as Shape) ?? "").trim();
    return name || frameName(id as ShapeId);
  };
  // Puts the selection in `to` where it is on the board, says so, and sets the offer aside. False when nothing moved.
  const hopTo = (ids: ShapeId[], to: ParentId): boolean => {
    setHop(null);
    const ops = hopOps(store.current, ids, to);
    if (!ops.length || !commit(ops)) return false;
    toastDone(to === "root" ? "Taken out onto the board." : `Put in ${hopName(to)}.`);
    return true;
  };
  const hopKey = (e: KeyboardEvent): boolean => {
    const h = hopRef.current;
    if (!h) return false;
    if (e.key === "Escape") { setHop(null); return true; }
    if (e.key === "Enter" && !e.shiftKey) {
      // Read again: an undo or a teammate may have moved things since the offer.
      const same = h.ids.length === selRef.current.length && h.ids.every((id, i) => selRef.current[i] === id);
      const t = same ? hopTarget(store.current, h.ids) : null;
      if (!t) { setHop(null); return false; }
      hopTo(h.ids, t.to);
      return true;
    }
    if (!e.key.startsWith("Arrow") && e.key !== "Shift") setHop(null);
    return false;
  };
  const hopRef = useRef(hop);
  hopRef.current = hop;
  useEffect(() => { setHop((h) => (h && (h.ids.length !== selection.length || h.ids.some((id, i) => selection[i] !== id)) ? null : h)); }, [selection]);
  // Align and distribute (align.ts): one commit each, so one undo step. The doc moves at once; the picture glides there.
  const tidy = (a: TidyAction) => {
    if (mode.current.kind !== "idle") return;
    const layout = store.current, stays = new Set(freeOf(layout, selRef.current).stay);
    if (stays.size) freeNow();
    // The others line up with a locked shape as it stands.
    const ops = ("align" in a ? alignOps(layout, selRef.current, a.align) : distributeOps(layout, selRef.current, a.distribute)).filter((op) => !stays.has(op.id));
    if (ops.length) glide(ops.map((op) => op.id));
    commit(ops);
  };
  useTidyKeys(tidy, (t) => !t || t === document.body || t === canvasRef.current || !!layersRef.current?.contains(t));

  const readableCopyTarget = () => {
    const board = roomRef.current, epoch = boardEpoch.current;
    return board && (() => roomRef.current === board && boardEpoch.current === epoch &&
      (board.status === "live" || board.status === "offline") && board.capabilities.canRead);
  };
  const pasteTarget = () => {
    const board = roomRef.current, epoch = boardEpoch.current;
    if (!board) return null;
    return () => roomRef.current === board && boardEpoch.current === epoch &&
      board.status !== "closed" && board.status !== "access-removed" && !board.readOnly;
  };
  // Mind maps (mindmap.tsx): its keys, text and drops are handed over below, one line each.
  const mind = useMindMap({
    ready: !!room && rs.status !== "loading", readOnly, get selection() { return selRef.current; }, layout: () => store.current,
    copyTarget: readableCopyTarget,
    pasteTarget,
    pasted: (text, made) => { const notes = listNotesOn ? readList(text)?.notes ?? 0 : 0; setMapped(notes > 1 ? { text, made, notes, room: roomRef.current } : null); },
    stage: () => stageRef.current, viewport: () => vpRef.current, nextId: () => nextId(), fits,
    shared: () => roomRef.current?.scope.kind !== "personal",
    pasteNoticeTarget: () => {
      const epoch = mindPasteNoticeEpoch.current, target = pasteTarget();
      return () => mindPasteNoticeEpoch.current === epoch && target?.() === true;
    },
    // The branches that make room glide there, a new line grows from its node, and a branch folded away fades.
    makeRoom: (ops) => glide(movedBy(ops)),
    commit: (ops, extend, onSettled) => {
      glide(movedBy(ops));
      if (!sight(() => edits.current?.commit(ops, extend, onSettled) ?? false)) return false;
      const drawn = ops.filter((op) => op.op === "create" && isConnector(op.shape));
      if (drawn.length === 1) grow(drawn[0].id);
      return true;
    },
    setSelection: (ids) => setSelection(ids),
    edit: (id, opts) => { if (opts?.fresh) fresh.current = id; dispatch({ type: "edit", id }); if (opts?.text !== undefined) setDraft(opts.text); },
    font: () => (palette.current ?? (stageRef.current ? readPalette(stageRef.current) : null))?.font ?? null,
    say: (text, ok) => sayDone(text, ok),
  });

  const rememberLabel = (original: CanvasRoom, epoch: number, text: string, reason: "changed" | "removed" | "long" | "unconfirmed" | "offline" | "access") => {
    const id = ++conflictId.current;
    setConflictingTexts(current => [...current.filter(copy => copy.room === original && copy.epoch === epoch),
      { room: original, epoch, id, text, reason }]);
  };
  /** Words a person typed, written as one edit; what could not be kept is handed back to them. */
  const commitWords = (ops: DocOp[], text: string, extend = false) => {
    const original = roomRef.current, epoch = boardEpoch.current, edit = edits.current;
    if (!original || !edit) return;
    const keep = () => {
      if (text && edits.current === edit && roomRef.current === original && boardEpoch.current === epoch) {
        rememberLabel(original, epoch, text, "unconfirmed");
      }
    };
    // Without a connection they are on this device, and are handed back only if the portal refuses them later (`refused`).
    const waits = () => (original.waiting?.() ?? []).some((w) => ops.some((op) => op.id === w.id));
    const attempt = { room: original, epoch };
    setInlineTextWrites(writes => [...writes, attempt]);
    void edit.commitConfirmed(ops, extend)
      .then(result => { if (!isKept(result) && !waits()) keep(); }, keep)
      .finally(() => setInlineTextWrites(writes => writes.filter(write => write !== attempt)));
  };
  const { dispatch, finishText, rename, keepRemovedText, sendInk, laserHold, local, under, sendCursor, present, say: sayAtPointer, shareView, spotlight: sendSpot, cheer: sendCheer, timer: sendTimer, vote: sendVote, ballot: sendBallot, cell: sendCell, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onDblClick } = usePointerInput({
    roomRef, store, mode, vpRef, toolRef, selRef, snapper, snapKeys, fresh, spaceDown, annotating, canvasRef, canvasRect, readOnly,
    invalidate, setViewport, setSelection, setEditing, setDraft, setComposeFor, commit, create: (kind, rect) => { create(kind, clickedOn(store.current, kind, rect)); }, moveBy, copyBy, resizeTo, connect, mind, portsRef,
    inTable, sproutRef, sproutHot, sprout: (dir) => quickAdd(dir), turnRef, turnHot, turn: turnShape, borrowRef, borrowHot, borrow: borrowFrom, measureRef, measureHot, sayMeasure: (text) => say(text), voteRef: voteTaking, votePick: (id) => votePickRef.current(id),
    ink, laserRef, laserEcho: (l) => laserHandle.current?.mine(l),
    connectorChanged: () => setToast("Someone moved this connector end. Drag it again from its current position."),
    resizeInterrupted: () => {
      gesture.current = false;
      setToast("This shape changed while resizing. Drag its handle again from its current position.");
    },
    dragInterrupted: () => {
      gesture.current = false;
      setToast("The shapes or their frames changed while dragging. Drag again from where they are now.");
    },
    openThing: (id) => pages.open(id) || things.open(id) || (readOnly && !!tablesHere.current?.open(id, takeAim(id))),
    editCard: (id) => {
      if (pages.open(id) || things.open(id)) return true;
      if (isArtKind(store.current.doc.get(id)?.kind ?? "")) { if (!isLocked(store.current.doc.get(id))) { setSelection([id]); libraryHere.current?.open("picture", store.current.doc.get(id)?.kind === "icon" ? "icons" : "stickers"); } return true; }
      if (store.current.doc.get(id)?.kind === "table") { const at = takeAim(id), m = store.current.transform(id); return !!tablesHere.current?.open(id, at && m ? at : null, !!at); }
      const card = cardOf(store.current.doc.get(id)), on = roomRef.current;
      if (!card) return false;
      if (on && !on.readOnly) setCardEdit({ id, card, room: on });
      return true;
    },
    keepConflictingText: (text, reason) => {
      const original = roomRef.current;
      // Taken off the board, a person sees every shape of it go: nobody removed the one they were writing on.
      if (original) rememberLabel(original, boardEpoch.current, text, reason === "removed" && original.status === "access-removed" ? "access" : reason);
    },
    commitText: (id, patch, extend) => commitWords([{ op: "update", id, patch }], patch.text, extend),
  });
  // Name a frame (frameLabel.ts): the command beside Enter on the frame and a double-click on its name.
  useEffect(() => {
    const oneFrame = (ctx: CommandContext) => (ctx.selection.length === 1 && ctx.doc.get(ctx.selection[0] as ShapeId)?.kind === "frame" ? ctx.selection[0] : undefined);
    return commands.register({
      id: "frame.name", label: "Name this frame", shortcut: "Enter", keywords: ["rename", "title", "label"],
      enabled: (ctx) => !ctx.presenting && needsEditable(ctx) && !!oneFrame(ctx), run: (ctx) => { const id = oneFrame(ctx); if (id) dispatch({ type: "edit", id }); },
    });
  }, []);
  // Follow along (Labs): my view rides in presence while the switch is on, so whoever follows me sees what I see.
  // Spotlight shares it too, so its riders see what I see.
  useEffect(() => {
    if (!(followOn || spotOn) || !room) { shareView(null); return; }
    const st = stageRef.current;
    shareView(viewOf(vp, st?.clientWidth ?? 0, st?.clientHeight ?? 0));
  }, [followOn, spotOn, room, vp]);
  // Spotlight (Labs): my spotlight goes out at once, and comes down when the room changes or the switch goes off.
  useEffect(() => { sendSpot(room ? mySpot : null); }, [mySpot, room]);
  useEffect(() => { setMySpot(null); }, [room]);
  // A ride that came from a spotlight ends with it.
  useEffect(() => {
    const from = spotRide.current;
    if (!from || !following) { if (!following) spotRide.current = null; return; }
    const peer = rs.peers.find((p) => (p.session ?? p.id) === following.key);
    const spot = peer ? liveSpot(peer) : null;
    if (peer && (!spot || spotKey(following.key, spot) !== from)) {
      spotRide.current = null;
      setFollowing(null);
      toastDone(`${following.name} ended the spotlight.`);
    }
  }, [following, rs.peers]);
  // The offer to follow someone a tab took me to fades on its own.
  useEffect(() => {
    if (!followOffer) return;
    const t = setTimeout(() => setFollowOffer(null), FOLLOW_OFFER_MS);
    return () => clearTimeout(t);
  }, [followOffer]);
  // The ride: each time their presence changes, my view eases to theirs (or to their pointer). If they leave, it ends.
  useEffect(() => {
    if (!following) return;
    const peer = rs.peers.find((p) => (p.session ?? p.id) === following.key);
    if (!peer) { setFollowing(null); setToast(`${following.name} left the board, so you're no longer following.`); return; }
    const st = stageRef.current, w = st?.clientWidth ?? 0, h = st?.clientHeight ?? 0;
    const t = followTarget(peer, vpRef.current, w, h, { min: ZOOM_MIN, max: ZOOM_MAX });
    if (t && !sameLiveView(viewOf(t.view, w, h), viewOf(vpRef.current, w, h))) easeTo(t.view, { ms: FOLLOW_EASE_MS, keepOnPress: true });
  }, [following, rs.peers]);
  // Pressing the board, scrolling or zooming it, or a key on it takes me off the ride: my own move always wins.
  useEffect(() => {
    if (!following) return;
    const st = stageRef.current, app = st?.closest(".canvas-app");
    if (!st) return;
    const stop = () => setFollowing(null);
    const onKey = (e: Event) => {
      const key = e as KeyboardEvent, target = key.target as HTMLElement | null;
      // A comment or another text field isn't a move of the board.
      if (target?.matches?.("input, textarea") || target?.isContentEditable) return;
      if (stopsFollowing(key)) stop();
    };
    st.addEventListener("pointerdown", stop, true);
    st.addEventListener("wheel", stop, { capture: true, passive: true });
    app?.addEventListener("keydown", onKey, true);
    return () => {
      st.removeEventListener("pointerdown", stop, true);
      st.removeEventListener("wheel", stop, { capture: true });
      app?.removeEventListener("keydown", onKey, true);
    };
  }, [following]);
  // Selection shortcuts act only while the canvas or the layer list has focus: arrows elsewhere move focus.
  /** Cursor chat (Labs): open my bubble; false when the switch is off or there is no board, so the key does what it did. */
  const sayKey = () => sayOnRef.current && !!room && (sayHandle.current?.open() ?? false);
  /** Quick reactions (Labs): only on a shared board, since on your own there is no one to see them. */
  const cheerKey = () => cheerOnRef.current && !!room && room.scope.kind !== "personal" && (cheerHandle.current?.open() ?? false);
  /** Sends reaction `r` from stage point `at`, plays it here at once, and takes it down again a moment later. */
  /** Peek (Labs): not while presenting, where the view is the slide's. */
  const peekKey = () => peekOnRef.current && !nav.presenting && (peekHandle.current?.start() ?? false);
  /** Focus a frame (Labs): the frame Shift+F would focus on, from the selection or the middle of the view. */
  const focusTargetNow = (): ShapeId | null => {
    const layout = store.current, s = stageRef.current, v = vpRef.current;
    const mid = s ? { x: v.x + s.clientWidth / v.zoom / 2, y: v.y + s.clientHeight / v.zoom / 2 } : null;
    return focusTarget(layout.doc, layout.tree, selRef.current, mid ? frameAt(layout, mid) : null);
  };
  const enterFocus = (id: ShapeId) => {
    const b = store.current.bounds(id), s = stageRef.current;
    if (!b) return;
    setFocused({ id, back: { ...vpRef.current } });
    focusLook.current = { id, since: performance.now(), leaving: false };
    if (s?.clientWidth && s.clientHeight) easeTo(fitViewport(b, { width: s.clientWidth, height: s.clientHeight, pad: FOCUS_PAD, zoomMin: ZOOM_MIN, zoomMax: FOCUS_ZOOM_MAX }));
    say(`Focused on ${hopName(id)}. Press Escape or Shift+F to step back out.`);
    invalidate();
  };
  /** Steps back out of focus: the rest of the board fades back in, and the view goes back where it was (`back`). */
  const leaveFocus = (back = true) => {
    const was = focusedRef.current;
    if (!was) return;
    setFocused(null);
    focusedRef.current = null;
    focusLook.current = { id: was.id, since: performance.now(), leaving: true };
    if (back) easeTo(was.back);
    say("Stepped back out of focus.");
    invalidate();
  };
  const finishFocus = (button: HTMLButtonElement) => {
    const board = canvasRef.current, doc = button.ownerDocument;
    const ownsFocus = doc.hasFocus() && doc.activeElement === button;
    leaveFocus();
    // The focused Done button disappears. Return to its board, without taking focus from another control or pane.
    if (!ownsFocus || !board?.isConnected || board.hidden || canvasRef.current !== board || board.ownerDocument !== doc || !doc.hasFocus()) return;
    if (doc.activeElement === button || doc.activeElement === doc.body) board.focus({ preventScroll: true });
  };
  const focusKey = (what: "toggle" | "escape"): boolean => {
    if (!focusOnRef.current || nav.presenting) return false;
    if (focusedRef.current) { leaveFocus(); return true; }
    if (what === "escape") return false;
    const id = focusTargetNow();
    if (id) enterFocus(id); else say("Select a frame, or something in one, to focus on it.");
    return true;
  };
  const focusAct = useRef({ target: focusTargetNow, enter: () => { const id = focusTargetNow(); if (id) enterFocus(id); }, leave: () => leaveFocus() });
  focusAct.current = { target: focusTargetNow, enter: () => { const id = focusTargetNow(); if (id) enterFocus(id); }, leave: () => leaveFocus() };
  // A focused frame that is taken off the board ends the focus, where the view is.
  useEffect(() => { if (focusedRef.current && !store.current.doc.has(focusedRef.current.id)) leaveFocus(false); });
  /** The box round everything drawn on the board, as Zoom to fit sees it. */
  const boardBox = (): Rect | null => {
    const layout = store.current;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const id of layout.doc.keys()) { const b = layout.bounds(id); if (!b) continue; x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
    return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
  const frameUnder = (p: { x: number; y: number }) => {
    const id = frameAt(store.current, p), r = id === "root" ? undefined : store.current.bounds(id);
    return r && id !== "root" ? { rect: r, name: frameName(id) } : null;
  };
  const cheerSend = (r: number, at: { x: number; y: number }) => {
    const c = cheerSent.current, now = performance.now(), v = vpRef.current;
    if (now - c.last < CHEER_GAP_MS) return;
    c.last = now;
    // Numbers only grow, also across a reload, so a reader never takes a new reaction for an old one.
    c.s = Math.max(c.s + 1, Date.now());
    const x = v.x + at.x / v.zoom, y = v.y + at.y / v.zoom;
    sendCheer({ r, x, y, s: c.s });
    burstHandle.current?.play({ key: `me:${c.s}`, who: "You", hue: hueOfId(room?.scope.self?.id ?? "me"), r, x, y });
    if (c.timer !== null) clearTimeout(c.timer);
    c.timer = setTimeout(() => { c.timer = null; sendCheer(null); }, CHEER_HOLD_MS);
  };
  useEffect(() => () => { const t = cheerSent.current.timer; if (t !== null) clearTimeout(t); }, []);
  const [quiet] = useState(quietPeers), withQuiet = quiet(room, rs.peers, Date.now());
  /** Board timer (Labs): set or take down my timer, here and in presence. */
  const setTimer = (t: LiveTimer | null) => { myTimerRef.current = t; setMyTimer(t); sendTimer(t); };
  timerAct.current = {
    start: (m) => setTimer(newTimer(m, Date.now())),
    add: () => { const t = myTimerRef.current; if (t) setTimer(addMinute(t, Date.now())); },
    stop: () => setTimer(null),
  };
  // A timer goes a moment after it runs out, and at once when the switch is turned off.
  useEffect(() => {
    if (!myTimer) return;
    if (!timerOn) { timerAct.current.stop(); return; }
    const id = setTimeout(() => timerAct.current.stop(), Math.max(0, myTimer.end + TIMER_UP_MS - Date.now()));
    return () => clearTimeout(id);
  }, [myTimer, timerOn]);
  // Dot vote (Labs): which vote runs, everyone's dots in it, and what a press on a shape does.
  const voteSelf = { key: room?.scope.self?.id ?? "me", hue: hueOfId(room?.scope.self?.id ?? "me") };
  const votePeers = voteOn && room && room.scope.kind !== "personal" ? withQuiet : [];
  const running = voteOn ? runningVote(myVote, voteSelf, votePeers) : null;
  const myDots = running && myPicks?.v === running.key ? myPicks.picks : [];
  const votedBy = running ? voters(running, { hue: voteSelf.hue, picks: myDots }, votePeers, voteSelf.key) : [];
  const marks = running ? voteMarks(running, votedBy, (id) => store.current.doc.has(id)) : null;
  voteDrawn.current = marks;
  voteTaking.current = !!running && !running.shown;
  useEffect(() => { invalidate(); }, [marks?.map((m) => `${m.id}:${m.count}:${m.lead}`).join(",")]);
  const shapeWords = (id: ShapeId) => { const s = store.current.doc.get(id); const words = s ? (textOf(s) ?? "").trim() : ""; return words ? (words.length > 40 ? `${words.slice(0, 39)}…` : words) : "an untitled shape"; };
  const setBallot = (next: { v: string; picks: ShapeId[] } | null) => { myPicksRef.current = next; setMyPicks(next); sendBallot(next?.picks.length ? next : null); };
  const votePickRef = useRef((_id: ShapeId) => {});
  votePickRef.current = (id) => {
    if (!running || running.shown) return;
    const was = myPicksRef.current?.v === running.key ? myPicksRef.current.picks : [];
    const next = togglePick(was, id, running.dots);
    if (next.full) { setToast(`You have used all ${running.dots} dots. Take one back to move it.`); return; }
    setBallot({ v: running.key, picks: next.picks });
    sayEdit(`Dot ${next.given ? "given to" : "taken back from"} ${shapeWords(id)}. ${dotsLeft(running, next.picks.length)}.`);
  };
  /** The dot key and the command: a dot for the one shape selected, or mine taken back, as a click on it does. */
  const votePick = (id: ShapeId | undefined) => {
    const kind = id && selRef.current.length === 1 ? store.current.doc.get(id)?.kind : undefined;
    if (id && votable(kind)) votePickRef.current(id);
    else sayEdit(kind ? `A ${kind} takes no dot.` : "Select one shape to give it a dot.");
  };
  const voteKey = (held: boolean): boolean => {
    if (!voteTaking.current) return false;
    if (!held) votePick(selRef.current[0]);
    return true;
  };
  const setVote = (v: LiveVote | null) => { myVoteRef.current = v; setMyVote(v); sendVote(v); };
  voteAct.current = {
    start: () => { setVote(newVote(Date.now(), myVoteRef.current?.s ?? 0)); say("Dot vote started. Everyone has 3 dots: click a note to give it one, or select it and press the period key."); },
    show: () => { const v = myVoteRef.current; if (v && !v.shown) setVote({ ...v, shown: true }); },
    end: () => { if (myVoteRef.current) { setVote(null); say("Vote ended."); } },
    clear: () => { if (myPicksRef.current) { setBallot(null); say("Your dots are taken back."); } },
    pick: votePick,
    has: (id) => !!id && myDots.includes(id),
    running: () => !!running,
    mine: () => !!running?.mine,
    shown: () => !!running?.shown,
  };
  // My dots belong to one vote: a new vote, or none, takes them down. The switch going off ends mine too.
  useEffect(() => { if (myPicksRef.current && myPicksRef.current.v !== running?.key) setBallot(null); }, [running?.key]);
  // Two people who started one at the same moment have the first of the two; the other is taken down, or it would begin when that one ends.
  useEffect(() => { if (running && !running.mine && myVoteRef.current) setVote(null); }, [running?.key]);
  useEffect(() => { if (!voteOn) { if (myVoteRef.current) setVote(null); if (myPicksRef.current) setBallot(null); } }, [voteOn]);
  // Once the votes are shown, a screen reader hears the leaders; once, for each vote.
  const voteSaid = useRef("");
  // Someone else's vote starting or ending shows only as the note at the top, so it is told; my own is told as I press.
  const voteHeard = useRef<{ key: string; mine: boolean } | null>(null);
  useEffect(() => {
    const was = voteHeard.current;
    voteHeard.current = running && { key: running.key, mine: running.mine };
    if (running && !running.mine && !running.shown) say(`${running.who} started a dot vote. You have ${running.dots} dots: select a note and press the period key to give it one.`);
    else if (!running && was && !was.mine) say("The dot vote has ended.");
  }, [running?.key]);
  useEffect(() => {
    if (!running?.shown || !marks || voteSaid.current === running.key) return;
    voteSaid.current = running.key;
    say(resultWords(marks, shapeWords));
  }, [running?.shown, running?.key]);
  // Tidy up (lineup.ts): the selection in even rows, one glide and one undo step. With Line up (Labs) a note then offers the
  // other ways, each worked out from the same reading of the selection, and Put back.
  const voteCounts = running?.shown && marks ? new Map(marks.map((m) => [m.id, m.count])) : null;
  const samePlan = (plan: LineUpPlan, ids: readonly ShapeId[]) => {
    const want = new Set(plan.order);
    const got = tidyScope(store.current, ids).ids;
    return got.length === want.size && got.every((id) => want.has(id));
  };
  const planNow = (): LineUpPlan | null => {
    const was = linedRef.current?.plan;
    return was && samePlan(was, selRef.current) ? was : planLineUp(store.current, selRef.current);
  };
  const lineUp = (way: LineUpWay | "back") => {
    if (readOnly || mode.current.kind !== "idle") return;
    if (tidyScope(store.current, selRef.current).ids.length > LINE_UP_MAX) { setToast(`Tidy up moves ${LINE_UP_MAX} shapes at most. Select fewer and try again.`); return; }
    const plan = planNow();
    if (!plan) return;
    const layout = store.current;
    const ops = way === "back" ? putBackOps(layout, plan) : lineUpOps(layout, plan, way, voteCounts ?? undefined);
    if (ops.length) { glide(ops.map((op) => op.id)); if (!commit(ops)) return; }
    if (!lineUpOnRef.current) { if (ops.length) sayEdit(tidiedWords(namesNow(plan.order))); else setToast("These shapes are already tidy."); return; }
    setLined({ plan, way });
    say(lineUpNoteWords(plan, way));
  };
  const lineUpNoteWords = (plan: LineUpPlan, way: LineUpWay | "back") => {
    const live = plan.order.filter((id) => store.current.doc.has(id));
    const notes = live.every((id) => store.current.doc.get(id)?.kind === "sticky");
    return lineUpWords(live.length, way, colourCount(store.current, plan), notes);
  };
  const lineUpWays = (plan: LineUpPlan): Set<LineUpWay> => {
    const ways = new Set<LineUpWay>(["grid"]);
    if (colourCount(store.current, plan) > 1) ways.add("colour");
    if (anyVotes(plan, voteCounts)) ways.add("votes");
    return ways;
  };
  lineUpAct.current = {
    run: (way) => lineUp(way),
    can: (way) => {
      if (readOnly) return false;
      const plan = planNow();
      return !!plan && lineUpWays(plan).has(way);
    },
  };
  useLineUpKey(() => lineUp("grid"), (t) => !t || t === document.body || t === canvasRef.current || !!layersRef.current?.contains(t));
  // The note goes once the selection is something else, the board turns read only, or the switch goes off.
  useEffect(() => { setLined((l) => (l && !samePlan(l.plan, selection) ? null : l)); }, [selection]);
  useEffect(() => { if (!lineUpOn || readOnly) setLined(null); }, [lineUpOn, readOnly]);
  const lineUpNote: LineUpNoteProps | null = lined && lineUpOn ? {
    words: lineUpNoteWords(lined.plan, lined.way), way: lined.way, ways: lineUpWays(lined.plan),
    onWay: (w) => lineUp(w), onBack: () => lineUp("back"), onDismiss: () => setLined(null),
  } : null;
  // Find on the board: the matches for what is typed, worked out afresh each render so a teammate's edit counts.
  const findHits: FindMatch[] = finding && findOn ? findMatches(store.current, finding.query) : [];
  const findIndex = finding?.at ? findHits.findIndex((m) => m.id === finding.at) : -1;
  const findView = () => {
    const st = stageRef.current, v = vpRef.current;
    return { x: v.x, y: v.y, w: (st?.clientWidth ?? 0) / v.zoom, h: (st?.clientHeight ?? 0) / v.zoom };
  };
  const findLand = (hits: readonly FindMatch[], i: number, query: string) => {
    const m = hits[i];
    if (!m) return;
    const st = stageRef.current;
    if (st?.clientWidth && st.clientHeight) {
      const to = viewFor(vpRef.current, m.box, { w: st.clientWidth, h: st.clientHeight, zoomMin: ZOOM_MIN, zoomMax: ZOOM_MAX });
      if (to) easeTo(to);
    }
    const f = matchFrame(store.current, m.id);
    say(matchWords(i, hits.length, wordsIn(store.current.doc.get(m.id) ?? { kind: "" }) ?? "", query, f ? hopName(f) : null));
  };
  const findQuery = (query: string) => {
    const was = findingRef.current;
    if (!was) return;
    const hits = findMatches(store.current, query);
    // Typing on keeps the match in view while it still matches, so the view only moves when it has to.
    const kept = was.at ? hits.findIndex((m) => m.id === was.at) : -1;
    const i = kept >= 0 ? kept : startIndex(hits, findView());
    setFinding({ ...was, query, at: hits[i]?.id ?? null });
    if (hits[i] && hits[i].id !== was.at) findLand(hits, i, query);
  };
  const findStep = (dir: 1 | -1) => {
    const was = findingRef.current;
    if (!was || !findHits.length) return;
    const i = stepIndex(findIndex, findHits.length, dir), m = findHits[i];
    if (!m) return;
    setFinding({ ...was, at: m.id });
    findLand(findHits, i, was.query);
  };
  const findClose = (how: "back" | "select" | "keep") => {
    const { at, from } = findingRef.current ?? {};
    setFinding(null);
    if (how === "back" && from) easeTo(from);
    if (how === "select" && at && store.current.doc.has(at)) setSelection([at]);
    canvasRef.current?.focus();
  };
  const findSelectAll = () => {
    if (!findHits.length) return;
    setSelection(findHits.map((m) => m.id));
    say(selectWords(findHits.length));
    setFinding(null);
    canvasRef.current?.focus();
  };
  findAct.current.open = () => {
    if (!findOnRef.current || nav.presenting || past.open) return;
    setFinding((was) => (was ? { ...was, ask: was.ask + 1 } : { query: "", at: null, ask: 0, from: vpRef.current }));
  };
  useFindKey(() => findAct.current.open(), (t) => findOnRef.current && !nav.presenting && !past.open && (!!t?.closest?.(".find-bar") || !isTyping(t) && !t?.closest?.('[role="dialog"], [role="menu"]')));
  // What the board draws while finding: the matches lit, the rest stepped back, easing in and (once closed, or
  // when nothing matches: there is no match to stand out, so the board stays as it is) back out.
  useEffect(() => {
    const was = findLook.current;
    if (finding && findOn && findHits.length) {
      const ids = new Set(findHits.map((m) => m.id));
      if (was && !was.leaving && was.current === finding.at && sameIds(was.matches, ids)) return;
      findLook.current = { matches: ids, current: finding.at, since: was && !was.leaving ? was.since : performance.now(), leaving: false };
    } else if (was && !was.leaving) findLook.current = { ...was, since: performance.now(), leaving: true };
    else return;
    invalidate();
  });
  // Turned off, or another board opened: what was found was on the board before.
  useEffect(() => { setFinding(null); }, [findOn, room?.scope.key, room?.name]);
  const findWhere = (() => { const id = findHits[findIndex]?.id, f = id ? matchFrame(store.current, id) : null; return f ? hopName(f) : null; })();
  const findNote = finding && findOn ? (
    <FindBar
      query={finding.query} index={findIndex} count={findHits.length} ask={finding.ask} where={findWhere}
      onQuery={findQuery} onStep={findStep} onSelectAll={findSelectAll} onClose={findClose}
    />
  ) : null;
  /** Mod+Enter in my bubble: the words become a sticky note where my pointer is, on a board I can change. */
  const keepSay = (text: string, at: { x: number; y: number }): boolean => {
    if (readOnly || mode.current.kind !== "idle") return false;
    const v = vpRef.current, world = { x: v.x + at.x / v.zoom, y: v.y + at.y / v.zoom };
    const l = store.current, taken = [...l.doc].flatMap(([id, s]) => { const b = isBox(s) && s.kind !== "frame" ? l.visible(id) : undefined; return b ? [b] : []; });
    return create("sticky", sayClearRect(sayStickyRect(world, DEFAULT_SIZE.sticky), taken), text) !== null;
  };
  /** The view keys (keymap.ts): step in or out, fit the board, 100%, or fit the selection. */
  const zoomKey = (what: ZoomKey) => {
    if (what === "in") zoomBy(1.25);
    else if (what === "out") zoomBy(1 / 1.25);
    else if (what === "fit") fit();
    else if (what === "actual") zoomBy(1 / vpRef.current.zoom);
    else if (selRef.current.length) nav.goTo(selRef.current);
  };
  /** The keyboard's pan, resize and place (keyMoves.ts), for the same keys on every board. */
  const pan = (dir: Dir, far: boolean) => setViewport(panned(vpRef.current, dir, far));
  /** Page Down and Page Up: the next shape as the board is read, or the one before, brought into view and named. */
  const walk = (dir: 1 | -1) => {
    const layout = store.current, order = walkOrder(layout), was = selRef.current, to = walkStep(order, was, dir), st = stageRef.current;
    if (!to) { sayEdit("There is nothing on the board yet."); return; }
    if (was.length !== 1 || was[0] !== to.id) setSelection([to.id]);
    const box = layout.visible(to.id);
    const view = box && st?.clientWidth && st.clientHeight ? viewShowing(vpRef.current, box, { w: st.clientWidth, h: st.clientHeight }) : null;
    if (view) easeTo(view);
    const s = layout.doc.get(to.id);
    const holds = s?.kind === "frame" ? descendants(layout.tree, to.id).filter((id) => layout.visible(id)).length : undefined;
    const more = running ? dotsOn(running, marks?.find((m) => m.id === to.id)) : "";
    sayEdit(walkedWords(layerRowName(s, (id) => layout.doc.get(id)), layerWhere(to.id, layout), { holds, more }, to.at, order.length, was.at(-1) === to.id));
  };
  laserHoldRef.current = laserHold;
  inkHost.current = {
    layout: () => store.current, zoom: () => vpRef.current.zoom, choices: () => inkNow.current, commit: (ops) => commit(ops), nextId, fits,
    pending: (id) => !!roomRef.current?.get(id)?.pending, live: sendInk, invalidate, say: (text) => sayEdit(text),
  };
  const inkPointer = (() => {
    const pal = isInkTool(tool) ? palette.current ?? (stageRef.current ? readPalette(stageRef.current) : null) : null;
    if (!pal || !isInkTool(tool)) return null;
    const own = tool === "eraser" ? null : inkChoices[tool];
    return inkCursor(tool, own && tool !== "eraser" ? NIBS[tool][own.nib] * vp.zoom : ERASER_R * 2, (own && inkColour(own.colour, pal)) ?? pal.ink, pal.ground, pal.ink);
  })();
  const resize = (dir: Dir) => { const [, more] = selRef.current; if (more) return; const [id] = freeNow(); if (id) commit(resizeStepOps(store.current.doc, id, dir)); };
  const place = (): boolean => {
    const t = toolRef.current;
    if (t === "select") return false;
    if (isInkTool(t)) { setToast(t === "eraser" ? "Drag over a drawing to erase it." : "Drag on the board to draw."); return true; }
    if (t !== "connector") { create(t, placedRect(viewMiddle(), DEFAULT_SIZE[t], [...store.current.doc.keys()].flatMap((id) => store.current.rectOf(id) ?? []))); return true; }
    const [a, b, more] = selRef.current;
    if (a && b && !more) connect({ type: "connect", id: null, end: "to", fixed: { shape: a }, tip: { shape: b } });
    else setToast("Select two shapes to join them.");
    return true;
  };
  const putToolDown = (): boolean => { if (toolRef.current === "select") return false; setTool("select"); return true; };
  // A locked node stays when Delete is pressed, like any other locked shape.
  const mindKey = (e: KeyboardEvent): boolean => ((e.key === "Delete" || e.key === "Backspace") && !freeOf(store.current, selRef.current).free.length ? false : mind.key(e));
  const flagKey = (flag: LayerFlag) => flagAct.current([...selRef.current], flag, flagNext(store.current.doc, selRef.current, flag));
  const acts = useRef<KeyActs>({ dispatch, travel, removeSelection, reorderSelection, nudge, setTool, setSelection, setComposeFor, quickAdd, duplicateSelection, makePart: () => partsRef.current?.make(), frame: frameSelection, textStep: stepTextSize, words: (c) => setWords(c), borrowKey, sayKey, laserKey, cheerKey, peekKey, focusKey, hopKey, zoom: zoomKey, pan, walk, voteKey, resize, place, putToolDown, openThing: (id: ShapeId) => pages.open(id) || things.open(id) || (readOnly && !!tablesHere.current?.open(id)), mindKey, stays: freeNow, flag: flagKey });
  acts.current = { dateStep: (by) => timelineRef.current?.step(by) ?? false, dispatch, travel, removeSelection, reorderSelection, nudge, setTool, setSelection, setComposeFor, quickAdd, duplicateSelection, makePart: () => partsRef.current?.make(), frame: frameSelection, stack: stacks.key, textStep: stepTextSize, words: (c) => setWords(c), borrowKey, sayKey, laserKey, cheerKey, peekKey, focusKey, hopKey, zoom: zoomKey, pan, walk, voteKey, resize, place, putToolDown, openThing: (id: ShapeId) => pages.open(id) || things.open(id) || (readOnly && !!tablesHere.current?.open(id)), mindKey, stays: freeNow, flag: flagKey };
  useBoardKeys({ acts, mode, canvasRef, layersRef, spaceDown, store, selRef, roomRef, annotating, tools: TOOLS });
  // Pour (Labs): the hovering Add menu at the top of the board; null while the Canvas's `labsPour` switch is off.
  const pour = useBoardPour({
    readOnly, peers: team ? rs.peers : [], stageRef, vpRef, store, selRef, mode, cancelDrag: () => dispatch({ type: "cancel" }),
    create, commit: (ops) => commit(ops), fits, nextId, setSelection,
  });

  useEffect(() => {
    if (!room) return;
    let wasOffline = room.status === "offline";
    const strays = keepStrays(room, { layout: () => store.current, idle: () => mode.current.kind === "idle" && !gesture.current, settle: (ops) => edits.current?.settle(ops) ?? Promise.resolve(false), ...(room.scope.kind === "personal" ? {} : heldOn(kvApi(), workspaceNow(), room)) });
    const offs = [
      room.subscribe("change", (e) => {
        let doc: Doc;
        // What is taken off fades away from where it was drawn; one that went not long ago and comes back settles in.
        const was = store.current.doc;
        strays.leaving(e.removed, e.entries);
        if (e.removed.length) leave(e.removed.filter((id): id is ShapeId => was.has(id as ShapeId)));
        // An entry can come back in canvas coordinates too: a refused conversion puts back what the room holds.
        const coords = coordsOf(room.arrangement());
        if (legacy.current || e.entries.some((x) => isAbsolute(x, coords))) doc = reread(room);
        else doc = heard(store.current.doc, e);
        // What an undo or a redo put somewhere else glides there: a whole step at once, though its shapes may be heard one by one.
        if (travelled.current) {
          const moved = movedOnly(was, doc, e.entries.map((x) => x.id as ShapeId));
          if (moved.length) {
            const step = travelled.current;
            step.moved = [...new Set([...step.moved, ...moved])];
            step.over.push(...moved.filter((id) => was.get(id)?.parent.id !== doc.get(id)?.parent.id));
            glide(step.moved, step.over);
          }
        }
        store.current.update(doc);
        strays.changed();
        rejoin(e.entries.flatMap((x) => (was.has(x.id as ShapeId) ? [] : [x.id as ShapeId])));
        if (e.removed.length && selRef.current.some((id) => !doc.has(id))) setSelection(selRef.current.filter((id) => doc.has(id)));
        const m = mode.current;
        if (m.kind === "editingText" && !doc.has(m.id)) {
          const field = stageRef.current?.querySelector<HTMLElement>(".text-edit");
          if (roomRef.current === room && field?.dataset.shape === m.id) keepRemovedText(m.id, typedIn(field));
          dispatch({ type: "cancel" });
        }
        invalidate();
      }),
      // The marker says which entries hold canvas coordinates: a new one changes how every entry reads.
      room.subscribe("arrange", () => { store.current.update(reread(room)); invalidate(); }),
      room.subscribe("presence", () => invalidate()),
      room.subscribe("conflict", (e) => {
        if (converting.current.has(e.id)) return;
        const who = room.presence().find((p) => p.id === e.theirs.by)?.name;
        setToast(conflictWords(who ?? "Someone", e));
      }),
      // What was done without a connection and can no longer be added: why, and the words a person wrote in it, which are nowhere else.
      room.subscribe("refused", ({ writes, message }) => {
        const texts = refusedTexts(writes, store.current.doc);
        for (const text of texts) rememberLabel(room, boardEpoch.current, text, "offline");
        setToast(texts.length === writes.length && writes.every((w) => w.code === "conflict") ? null : message);
      }),
      room.subscribe("access", (e) => {
        if (e.readOnly) { setTool("select"); say("Your access changed to view only."); }
        else { convert(room); say(`Your access changed. You can edit as ${e.role}.`); }
      }),
      room.subscribe("status", (e) => {
        if (e.status === "offline") { wasOffline = true; say("Offline. Your changes are kept here and sent when you reconnect."); }
        else if (e.status === "live" && wasOffline) { wasOffline = false; say("Back online."); }
      }),
    ];
    // What changed between opening and listening (a teammate's write, how the conversion went) was not heard: read it.
    const doc = reread(room), was = store.current.doc;
    if (doc.size !== was.size || [...doc].some(([id, s]) => was.get(id) !== s)) { store.current.update(doc); invalidate(); }
    return () => { strays.stop(); for (const off of offs) off(); };
  }, [room]);

  const { surfaceApi, surf, selectedLink, selectedSticky, canPutHere, putInNotes, separateSticky, keepVersion } = useSurface({
    copyBoard, room, entries: rs.entries, selection, editing, roomRef, store, vpRef, client, stageRef, surfaceShow,
    setToast, say, setViewport, setSelection, commit,
  });

  // More boards (boards.ts, teamBoards.ts): the team's others and the person's own, beside the shared one, each a row in Mini's sidebar.
  // "Move or copy to another workspace" (move/steps.ts): Mini's window reads the board as it is kept, so what is being typed or saved goes first.
  const placeNow = contextNow() as { workspace?: string; project?: string } | null;
  const canMove = useCanMoveWork(mini, `${placeNow?.workspace ?? ""}|${placeNow?.project ?? ""}`);
  const moveBoard = async (key: string, title: string, shown: boolean): Promise<void> => {
    try {
      if (shown) {
        if (editing) finishText(editing, draft);
        await new Promise((ok) => setTimeout(ok));
        for (const end = Date.now() + MOVE_SAVE_MS; roomRef.current?.entries().some((e) => e.pending); await new Promise((ok) => setTimeout(ok, 50))) {
          if (Date.now() > end) { setToast("This board is still being saved. Try again when you are online."); return; }
        }
      }
      if (!await mini.places?.move?.({ key, title })) setToast("Mini could not open that now. Try again.");
    } catch (e) { setToast(explain(e)); }
  };
  /** Whether a board a link names is here to go to: one that was moved away opens where it is now. */
  const reachBoard = async (board: string | null): Promise<boolean | "followed"> => {
    if (board === null || isChatBoard(board)) return boardOnDevice(collabApi(), board);
    const here = isTeamBoard(board) ? (await teamBoards.ready()) && teamBoards.find(board) : null, moved = isTeamBoard(board) ? !here || !!here.gone?.moved : await boards.away(board);
    if (!moved && (here || await boardOnDevice(collabApi(), board))) return true;
    return await followMoved(board) ? "followed" : !!here;
  };
  const boards = useBoards({
    canMove, move: (board, title) => void moveBoard(keyOf(board), title, board === copyBoard),
    room, roomRef, copyBoard, openBoard: setCopyBoard, team: teamBoards, shareOps: () => { const src = (dupDeps.current as DuplicateDeps).refusal() ? null : dupDeps.current?.source(); return src ? teamCopyOps(src.doc) : null; }, notes: () => hasNotes(store.current.doc), openRoom: (name) => (dupDeps.current as DuplicateDeps).open(name),
    kvApi, workspaceNow, sidebarApi, me: () => { try { return mini.view.instance ?? ""; } catch { return ""; /* not hosted yet */ } }, setToast, toastDone, explain,
    made: tellBoardMade, forget: async (board) => { await kvApi()?.delete(memoKey(board)); await kvApi()?.delete(workMemoKey(board)); await kvApi()?.delete(broughtKey(board)); await forgetPast(kvApi(), board); },
  });
  boardFound.current = (params) => { const p = params as { board?: unknown; listed?: unknown } | null | undefined; if (p?.listed === true && typeof p.board === "string") boards.open(p.board); };
  // A deleted chat's board that was still open, and written again, goes when Canvas shows another one (chatGone.ts).
  useEffect(() => {
    const k = kvApi(), ws = workspaceNow();
    if (room && k && ws) void sweepGone(k, ws, copyBoard).catch(() => { /* done again when the next board opens */ });
  }, [room]);
  noteCopy.current = boards.can ? boards.note : () => {};
  dropCopy.current = boards.can ? boards.drop : () => {};
  const { stageSize, boundsNow, boardReady, togglePin, pinnedNow } = usePins({
    room, entries: rs.entries, roomRef, store, mode, vpRef, selRef, canvasRef, stageRef, kvApi, workspaceNow, sidebarApi: boards.sidebar,
    fit, setViewport, setSelection, setToast, tell, explain,
  });

  // The cursor that was waiting to be sent has no board to go to.

  useEffect(() => {
    if (!deleted) return;
    const t = setTimeout(() => setDeleted(null), DELETE_NOTICE_MS);
    return () => clearTimeout(t);
  }, [deleted]);
  // The notice after a hand-off stays a little longer than the delete notice: it has two things to offer.
  useEffect(() => {
    if (!landed || landed.ask) return;
    const t = setTimeout(() => setLanded((l) => (l === landed ? null : l)), 2 * DELETE_NOTICE_MS);
    return () => clearTimeout(t);
  }, [landed]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const count = rs.entries.length, cap = capacity(count);
  const status = STATUS[rs.status] ?? STATUS_LOADING;
  const editShape = editing ? store.current.textRect(editing) : undefined;
  useTypeView({
    editing, vpRef, stageRef, easeTo, setViewport,
    at: () => {
      const s = editing ? store.current.doc.get(editing) : undefined, box = editing ? store.current.textRect(editing) : undefined;
      if (!s || !box) return null;
      return s.kind === "frame" ? nameSpot(box, vpRef.current.zoom) : { box, px: textPx(isKnown(s) ? s : undefined) };
    },
  });
  // The editor belongs to the board it was opened on. There it stays until it is closed, also when its card is taken away meanwhile.
  const cardOpen = cardEdit?.room === room ? cardEdit : null;
  const lastPlace = useRef<{ x: number; y: number; w: number }>({ x: 0, y: 0, w: 0 });
  const cardEditorPlace = () => {
    const stage = stageRef.current;
    lastPlace.current = (cardOpen && store.current.bounds(cardOpen.id)) || lastPlace.current;
    const b = lastPlace.current;
    return stage ? besideCard({ x: (b.x - vp.x) * vp.zoom, y: (b.y - vp.y) * vp.zoom, w: b.w * vp.zoom }, { w: stage.clientWidth, h: stage.clientHeight }) : {};
  };
  const saveCard = (change: CardChange) => {
    const s = cardOpen ? store.current.doc.get(cardOpen.id) : undefined;
    if (!cardOpen || !cardOf(s)) return false;
    const patch = editCard(s as BoxShape, change, cardMeasureFor(fontOf(canvasRef.current)));
    if (commit([{ op: "update", id: cardOpen.id, patch }])) tell(`${cardName(cardOpen.card)} changed`);
    return true;
  };
  const hasSel = selection.length > 0 && !readOnly;
  // What is on the canvas, back to front: an element this build cannot draw is in the document but not in this list.
  const currentDoc = store.current.doc;
  const { order, frameNo } = useMemo(() => {
    const nextOrder = drawnOrder(currentDoc, store.current.tree);
    const nextFrames = new Map<ShapeId, number>();
    for (const id of nextOrder) {
      if (currentDoc.get(id)?.kind === "frame") nextFrames.set(id, nextFrames.size + 1);
    }
    return { order: nextOrder, frameNo: nextFrames };
  }, [currentDoc]);
  const frameName = (id: ShapeId) => (frameNo.has(id) ? `Frame ${frameNo.get(id)}` : "a removed frame");
  frameNameRef.current = frameName;
  const onlySelected = selection.length === 1 ? selection[0] : undefined;
  const focus = onlySelected !== undefined && frameNo.has(onlySelected) ? onlySelected : null;
  // Mermaid in and out (mermaid.tsx): paste, the import dialog and copy. Its commands join the menu on their own.
  const sayDone = (text: string, ok: boolean) => (ok ? tell(text) : setToast(text));
  const diagramBoard = () => { const r = roomRef.current; return r ? JSON.stringify([r.scope.key, r.name]) : null; };
  const mermaid = useMermaid({
    ready: !!room && roomBoard === copyBoard && rs.status !== "loading", readOnly, selection, layout: () => store.current, stage: () => stageRef.current,
    boardIdentity: diagramBoard, copyTarget: readableCopyTarget,
    viewport: () => vpRef.current, nextId, commit: (ops) => commit(ops), setSelection,
    commitConfirmed: (ops) => edits.current?.commitConfirmed(ops) ?? Promise.resolve("not-started"),
    font: () => (palette.current ?? (stageRef.current ? readPalette(stageRef.current) : null))?.font ?? null, say: sayDone,
    show: (ids) => {
      const b = selectionBounds(store.current, new Map(), ids) ?? (ids[0] ? store.current.bounds(ids[0]) : undefined), s = stageRef.current, v = vpRef.current;
      if (!b || !s?.clientWidth || !s.clientHeight) return;
      const seen = b.x >= v.x && b.y >= v.y && b.x + b.w <= v.x + s.clientWidth / v.zoom && b.y + b.h <= v.y + s.clientHeight / v.zoom;
      if (!seen) easeTo(viewToShow(b, s.clientWidth, s.clientHeight, v, ZOOM_MIN, ZOOM_MAX));
    },
  });
  // Notes from a list (useListNotes.ts, Labs): a plain list pasted on the board becomes sticky notes, and notes copy out as a list.
  useListNotes({
    on: listNotesOn, ready: !!room && roomBoard === copyBoard && rs.status !== "loading", readOnly, selection: () => selRef.current,
    layout: () => store.current, stage: () => stageRef.current, viewport: () => vpRef.current, nextId, fits,
    commit: (ops) => commit(ops), setSelection: (ids) => { setSelection(ids); inView(ids); }, copyTarget: readableCopyTarget, pasteTarget, say: sayDone,
  });
  // Speaker notes (useSpeakerNotes.tsx, Labs): notes written for each slide, read by the presenter alone.
  const speakerNotes = useSpeakerNotes({
    on: speakerNotesOn, ready: !!room && roomBoard === copyBoard && rs.status !== "loading", readOnly, selection,
    layout: () => store.current, frameName, canvas: () => canvasRef.current, commit: (ops) => commit(ops), copyTarget: readableCopyTarget, say: sayDone,
  });
  // Describe a diagram (diagram.tsx, Labs): ask the person's model for a diagram, preview it, insert or refine in place.
  const diagram = useDiagram({
    on: diagramLab, ready: !!room && roomBoard === copyBoard && rs.status !== "loading", readOnly, selection, layout: () => store.current, nextId,
    boardIdentity: diagramBoard,
    commit: (ops) => commit(ops), setSelection, say: sayDone, complete: (req, opts) => mini.model.complete(req, opts), place: mermaid.place,
    font: () => (palette.current ?? (stageRef.current ? readPalette(stageRef.current) : null))?.font ?? null,
  });
  const syncDiagram = diagram.syncSwitch;
  useEffect(() => mini.on("settings", (s) => {
    setAnnotateOn(annotateLab(s));
    const on = diagramOn(s);
    syncDiagram(on);
    setDiagramLab(on);
  }), [syncDiagram]);
  const canComment = !!feedback.room && !fs.readOnly;
  const commentOnFrame = () => only("feedback", () => setComposeRequest((n) => n + 1));
  const canAnnotate = annotateOn && !readOnly;
  annotating.current = { allowed: canAnnotate, picking: canAnnotate && commenting };
  // Board history (useBoardHistory.tsx): recording while the board is edited, and the view that plays it back. While
  // the view is up the board underneath is not edited: the menu's editing commands see it as read-only.
  /** The run on this chat's board, for "Try another way" (WayBar.tsx). */
  const wayRun = useRef<string | null>(null);
  const past: BoardHistory = useBoardHistory({
    collab, room: room && rs.status !== "loading" ? room : null, board: copyBoard, readOnly, doc: () => store.current.doc, peers: rs.peers,
    client: client.current.id, newId: nextId, setSelection,
    commitConfirmed: (ops) => edits.current?.commitConfirmed(exactly(ops)) ?? Promise.resolve("not-started"),
    viewport: () => vpRef.current, zoom: { min: ZOOM_MIN, max: ZOOM_MAX }, toast: setToast, say,
    done: (text, sub) => { setDeleted(null); setLanded({ text, sub, from: "canvas", icon: "history", at: Date.now() }); },
    ...(isChatBoard(copyBoard) ? { foot: (m) => <WayBar host={{ board: copyBoard, running: wayRun.current, call: (action, input) => mini.call(action, input), tell: setToast, go: (board) => { past.close(); setCopyBoard(board); } }} at={m.at} /> } : {}),
  });
  // Command menu, presenting and links (navigation.tsx). Its commands are the toolbar's, so they share these conditions.
  useBoardViews({ room, ready: !!room && roomBoard === copyBoard && rs.status !== "loading", vpRef, setViewport, fit });
  startAsked.current = useStartWith({ ready: !!room && roomBoard === copyBoard && rs.status === "live" && !past.open, count, readOnly, start: startToType });
  const nav = useNavigation({
    boardOffline: rs.status === "offline",
    ready: !!room && roomBoard === copyBoard && rs.status !== "loading", readOnly: readOnly || past.open, selection: past.open ? [] : selection, layout: () => store.current, stage: () => stageRef.current,
    viewport: () => vpRef.current, setViewport, easeTo, setSelection, commit: (ops) => commit(ops), zoom: { min: ZOOM_MIN, max: ZOOM_MAX }, board: copyBoard,
    commitConfirmed: (ops) => edits.current?.commitConfirmed(ops) ?? Promise.resolve("not-started"),
    skipStillPending: id => roomRef.current?.get(id)?.pending === true,
    // Links (navigation.tsx): where this board lives, going to another board, and keeping what is being typed before a link is followed.
    place: () => placeOf(contextNow()), boardOnDevice: reachBoard, openBoard: setCopyBoard,
    linkCopyTarget: readableCopyTarget,
    inlineLinkHold: editing !== null || cardOpen ? "editing"
      : inlineTextWrites.some(write => write.room === room && write.epoch === boardEpoch.current) ? "saving"
      : conflictingTexts.some(copy => copy.room === room && copy.epoch === boardEpoch.current) ? "recovery" : null,
    settle: () => { if (editing) finishText(editing, draft); if (past.open) past.close(); },
    frameName, toast: setToast, say, done: tell, kv, tools: TOOLS, setTool, travel, canUndo: historyLen.undo > 0, canRedo: historyLen.redo > 0,
    removeSelection, duplicateSelection, reorderSelection, walk, zoomBy, fit, overview: { on: overview.on, set: overview.set },
    peers: room?.presence() ?? [], present, speakerNotes: speakerNotes.notesFor, phone: mini.phone,
    panels: [
      { id: "layers", label: "Layers", available: true, open: layersOpen, show: () => setLayersOpen(true) },
      { id: "parts", label: "Parts", available: !!room, open: partsOpen, show: () => openParts(true) },
      { id: "comments", label: "Comments", available: !!room && hasComments, open: feedbackOpen, show: () => setFeedbackOpen(true) },
      { id: "inspect", label: "Inspect", available: reviewOn && !!room, open: reviewOpen, show: () => setReviewOpen(true) },
      { id: "workshop", label: "Workshop", available: team, open: workshopOpen, show: () => setWorkshopOpen(true) },
      { id: "outcomes", label: OUTCOMES, available: team && !copyBoard, open: outcomesOpen, show: () => setOutcomesOpen(true) },
      { id: "chat", label: "Chat", available: chat.status !== "off", open: chatOpen, show: () => setChatOpen(true) },
    ],
  });
  /** The cards of other apps' things (useThings, below), for what is above it. */
  const thingsHere = useRef<Things | null>(null);
  // Copy, cut and paste (useBoardClipboard.ts): Mod+C, Mod+X and Mod+V on the board, their commands, and the calls the menus make.
  const clipboard = useBoardClipboard({
    ready: !!room && roomBoard === copyBoard && rs.status !== "loading" && !past.open && !nav.presenting, readOnly, idle: () => mode.current.kind === "idle",
    selection: () => selRef.current, layout: () => store.current, stage: () => stageRef.current,
    owns: (t) => !t || t === document.body || t === canvasRef.current || !!layersRef.current?.contains(t),
    viewport: () => vpRef.current, nextId, fits, commit: (ops) => commit(ops), setSelection, remove: () => removeSelection(),
    held: () => sources.current?.held ?? new Map(), addLinks: (data, at, aimed) => { if (thingsHere.current?.paste(data.getData("text/plain"), at)) return true; const links = pastedLinks(data); return !!links && putLinks(links, at, !aimed, true); },
    // Rows and columns become a table. With notes from a list on, pasted cells are notes, as that switch says.
    addTable: (data, at) => {
      if (listNotesOn && !data.getData("text/html")) return false;
      return putTable(tableFrom(cellsFrom(data)), at);
    },
    addChecklist: (text, at) => {
      const words = asTyped(text).trim();
      if (!isChecklist(words) || words.length > MAX_TEXT) return false;
      const w = LIST_WIDE, h = heightFor("sticky", words, w, DEFAULT_SIZE.sticky.h, measureFor(fontOf(canvasRef.current)));
      const id = create("sticky", placedRect(at, { w, h }, [...store.current.doc.keys()].flatMap((k) => store.current.rectOf(k) ?? [])), words);
      if (id && linesPasted(words)) setPasted({ id, text: words, room: roomRef.current, h: DEFAULT_SIZE.sticky.h });
      return true;
    },
    addPictures: (files, at) => { void putPictures.current(files, at); },
    addWords: (words, size, at) => { create("text", placedRect(at, size, [...store.current.doc.keys()].flatMap((id) => store.current.rectOf(id) ?? [])), words); },
    measure: (text) => measureFor(fontOf(canvasRef.current))(text),
    copyTarget: readableCopyTarget, pasteTarget, tell: sayEdit, say: sayDone,
    pasted: (made) => { const plain = wentPlain(made.doc.values(), sharedPlace(room?.scope)); if (plain) sayDone(plain, true); },
  });
  /** A pasted or read table put on the board with its middle at `at`, clear of what is there, and selected. */
  const putTable = (made: ReturnType<typeof tableFrom>, at: { x: number; y: number }): boolean => {
    if (!made) return false;
    if (made === "large") { setToast(TABLE_FULL); return true; }
    if (!fits(1)) return true;
    const t = parseTable(made.table), id = nextId();
    if (!t) return false;
    const { w, h } = layoutTable(t, tablePx({}), false), { doc, tree } = store.current;
    const r = placedRect(at, { w, h }, [...doc.keys()].flatMap((k) => store.current.rectOf(k) ?? [])), parent = frameAt(store.current, at), p = toLocal(store.current, parent, r);
    const shape: Shape = { kind: "table", parent: { id: parent, pos: edgePos(doc, tree, parent, "front") }, x: Math.round(p.x), y: Math.round(p.y), w, h, rot: 0, ...DEFAULT_FILL.table, table: made.table };
    if (!commit([{ op: "create", id, shape }])) return true;
    arrive(id); setSelection([id]);
    const b = store.current.bounds(id);
    if (b) showBox(b);
    sayDone(`A table with ${tableWords(t)}.`, true);
    return true;
  };
  // Working in a table (useTables.tsx): the cell in hand, typing, rows and columns. It lies over the one table a person stepped into.
  const tables = useTables({
    ready: !!room && roomBoard === copyBoard && rs.status !== "loading" && !past.open && !nav.presenting, readOnly, selection, layout: () => store.current, vp, stageRef, canvas: () => canvasRef.current,
    picking: () => mode.current.kind === "idle" && toolRef.current === "select" && !spaceDown.current && !annotating.current.picking && !laserRef.current && !voteTaking.current,
    commit: (ops, extend) => commit(ops, extend), commitTyped: (ops, text) => commitWords(ops, text),
    keepText: (text, reason) => { const original = roomRef.current; if (original) rememberLabel(original, boardEpoch.current, text, reason); },
    setSelection, travel, show: showBox, copyTarget: readableCopyTarget, tell: sayEdit, say: sayDone, here: sendCell,
  });
  // The shape and sticker library: what it adds goes on as from any tool, and stays selected.
  const library = useLibrary({
    ready: !!room && roomBoard === copyBoard && rs.status !== "loading" && !readOnly && !past.open && !nav.presenting, zoom: vp.zoom, stageRef,
    can: (use) => selection.length > 0 && selection.some((id) => { const s = store.current.doc.get(id); return use === "shape" ? reshapable(s) : !!s && isArtKind(s.kind) && !isLocked(s); }),
    add: (item, at) => {
      if (mode.current.kind !== "idle") dispatch({ type: "cancel" });
      const size = DEFAULT_SIZE[item.kind], r = stageRef.current?.getBoundingClientRect(), v = vpRef.current, seen = stageRef.current && seenMiddle(stageRef.current);
      const rect = at && r ? { x: v.x + (at.x - r.left) / v.zoom - size.w / 2, y: v.y + (at.y - r.top) / v.zoom - size.h / 2, ...size } : placedRect(seen ? { x: v.x + seen.x / v.zoom, y: v.y + seen.y / v.zoom } : viewMiddle(), size, [...store.current.doc.keys()].flatMap((id) => store.current.rectOf(id) ?? []));
      return create(item.kind, rect, undefined, item.art) !== null;
    },
    change: (item) => {
      if (!item.art) { reshape(item.kind as ReshapeKind); return; }
      const { doc } = store.current, ids = selRef.current.filter((id) => !isLocked(doc.get(id)));
      if (commit(pictureOps(doc, ids, item))) sayEdit(`Changed to ${item.name.toLowerCase()}.`);
    },
    leave: () => canvasRef.current?.focus({ preventScroll: true }), tell: sayEdit,
  });
  libraryHere.current = library;
  tablesHere.current = tables;
  inTable.current = tables.inside;
  const pressBoard = (e: PointerEvent) => { const { at, shape } = under(e); tables.press(e, at, shape); onPointerDown(e); };
  const releaseBoard = (e: PointerEvent) => { onPointerUp(e); tables.release(e); };
  useEffect(() => {
    const paste = () => {
      const target = pasteTarget(), at = viewMiddle(), refused = () => { if (target?.()) setToast(`Could not read the clipboard here. Click the board and paste with ${hintText("Mod+V")} instead.`); };
      if (!target?.()) return;
      if (!navigator.clipboard?.readText) { refused(); return; }
      navigator.clipboard.readText().then((text) => { if (target() && !tableActs.current.put(tableFrom(cellsOfText(text)), at)) setToast("Copy some rows and columns first, from a spreadsheet, a page or a note."); }, refused);
    };
    const can = (ctx: CommandContext) => !ctx.presenting && needsEditable(ctx);
    const undo = [
      commands.register({ id: "table.new", label: "Add a table", shortcut: "G", keywords: ["table", "grid", "rows", "columns", "cells", "insert"], enabled: can, run: () => { requestAnimationFrame(() => tableActs.current.add()); } }),
      commands.register({ id: "table.paste", label: "Paste as a table", keywords: ["spreadsheet", "excel", "sheets", "csv", "cells", "clipboard", "rows"], enabled: can, run: paste }),
    ];
    return () => { for (const u of undo) u(); };
  }, []);
  const tableActs = useRef({ put: putTable, add: () => {} });
  tableActs.current = {
    put: putTable,
    add: () => {
      const { w, h } = DEFAULT_SIZE.table, m = viewMiddle();
      create("table", placedRect(m, { w, h }, [...store.current.doc.keys()].flatMap((k) => store.current.rectOf(k) ?? [])));
    },
  };
  // The dot grid leaves with the board's other furniture while a slide shows, and is back as the show ends.
  useEffect(() => invalidate(), [nav.presenting]);
  // Leave as one motion (Labs, Trail; trailArrive.ts): a way back that says where it came from arrives around what it opens.
  // A mention made in a team board's chat opens that board, whichever is on screen (chat.ts): Mini knows only the conversation.
  mentionOpen.current = async (params) => {
    const id = conversationIn(params), c = collabApi(), scope = c?.scope();
    if (!id || !messages || !scope?.account || scope.kind === "personal") return;
    const chatRoom = await messages.at({ account: scope.account, org: scope.orgId }).get(id).then((conversation) => chatRoomOf(conversation, scope), () => null);
    if (!chatRoom || c?.scope().key !== scope.key || (chatRoom !== CANVAS_ROOM && !isTeamBoard(chatRoom))) return;
    const board = chatRoom === CANVAS_ROOM ? null : chatRoom;
    if (board !== boardNow.current) nav.openParams({ params: board ? { board } : {} });
  };
  linkOpen.current = (params) => { nav.openParams(params); const back = backArrived(params, trailRef.current); if (back) setBoardArrival(back); };
  retirePresentation.current = nav.retirePresentation;
  const movable = linkableBoardOf(room, copyBoard === null ? roomBoard : copyBoard, boards.removed ? null : boards.title, !isTeamWorkspace(contextNow() as WorkspaceAt | null));
  useSharedBoard({ room, board: copyBoard === null ? roomBoard : copyBoard, title: boards.removed ? null : boards.title, team: () => { const c = collabApi(); return !!c && c.scope().kind !== "personal"; }, openShared: (board) => { if (copyBoard !== board) nav.openParams({ params: board ? { board } : {} }); }, toast: setToast,
    home: !isTeamWorkspace(contextNow() as WorkspaceAt | null), openMine: (board, missing) => { if (board === null) nav.openParams({ params: {} }); else if (board !== copyBoard) boards.open(board, missing); } });
  const describeShape = (id: ShapeId) => {
    const s = store.current.doc.get(id), b = store.current.bounds(id);
    // A kind this build does not know is not described to the Agent: there is nothing true to say about it but its box.
    if (!isKnown(s) || !b) return null;
    const holder = frameOf(store.current.doc, store.current.tree, id);
    return target(id, s, b, s.kind === "frame" ? frameName(id) : undefined, holder && holder !== id ? frameName(holder) : undefined);
  };
  /** Comments to the Agent: the board around the commented shapes, drawn for the Agent with each one outlined and numbered. */
  const pictureOf = (marks: readonly { n: number; shape: ShapeId }[]) => {
    const stage = stageRef.current, pal = palette.current ?? (stage ? readPalette(stage) : null);
    return pal ? boardPicture(store.current, pal, marks) : null;
  };
  // Personal copies can share the scope and shape IDs, but not the board's private annotations.
  const annotateRoom = room && room.name !== CANVAS_ROOM ? room.name : undefined;
  const annotateKey = room ? queueKey(room.scope.key, room.scope.self?.id ?? "me", annotateRoom) : undefined;
  const annotateSentKey = room ? sentKey(room.scope.key, room.scope.self?.id ?? "me", annotateRoom) : undefined;
  const pinName = (id: ShapeId) => (frameNo.has(id) ? frameName(id) : shapeName(store.current.doc.get(id)));
  const reviewFrame = onlySelected !== undefined ? frameOf(store.current.doc, store.current.tree, onlySelected) : null;
  /** Bring the selected comment's frame or version into view without changing the board. */
  const showFrame = (id: ShapeId) => {
    if (!room || roomRef.current !== room || (room.status !== "live" && room.status !== "offline")) return;
    const b = store.current.bounds(id), s = stageRef.current;
    if (!b) return;
    setSelection([id]);
    const w = s?.clientWidth ?? 0, h = s?.clientHeight ?? 0;
    if (!w || !h) return;
    easeTo(viewToShow(b, w, h, vpRef.current, ZOOM_MIN, ZOOM_MAX), { ms: COMMENT_GLIDE_MS });
  };

  // ------------------------------------------------------------------ living seams (seams.ts, labs)
  // A copy or drag from the words of a shape being edited, or with the board in focus and a shape selected, names that shape
  // (and the copy board, if this is one), ids only. "Go to where it came from" hands it back: the shape is selected and
  // brought into view at the zoom the person has. Presence only, never an entry, so it never edits the board; it never
  // switches boards, and a drag or resize under way is left alone.
  useEffect(() => placeSeams(() => {
    const m = mode.current;
    if (m.kind === "editingText") return { board: copyBoard, shape: m.id };
    const stage = stageRef.current, focused = document.activeElement;
    const first = selRef.current[0];
    return first && stage && focused && stage.contains(focused) ? { board: copyBoard, shape: first } : null;
  }), [copyBoard]);
  const blockSeamReturn = () => {
    if (past.isOpen()) {
      tell("Close Board history, then go to where it came from again.");
      return true;
    }
    // Focusing the canvas would blur the text field and save the draft.
    if (mode.current.kind === "editingText") {
      tell("Finish editing this shape, then go to where it came from again.");
      return true;
    }
    return false;
  };
  seamActs.current = async (params: unknown) => {
    const want = seamShape(params, copyBoard);
    if (!want) return;
    if (want === "elsewhere") { tell("That came from another board, not the one open here."); return; }
    // The live Canvas behind History is not the view the person can see or use.
    if (blockSeamReturn()) return;
    // Readiness can resolve to a different board if the person follows a link while this one is opening.
    const scope = collab?.scope();
    if (!scope) return;
    const name = copyBoard ?? CANVAS_ROOM;
    const key = ownBoard ? collabScopeKey("personal", scope) : scope.key;
    const r = await boardReady();
    if (!r || roomRef.current !== r || r.name !== name || r.scope.key !== key || collab?.scope().key !== scope.key ||
      blockSeamReturn() || mode.current.kind !== "idle") return;
    const b = store.current.doc.has(want) ? boundsNow(want) : null;
    if (!b) { tell("That shape is no longer on the board."); return; }
    const { w, h } = stageSize(), zoom = vpRef.current.zoom;
    setSelection([want]);
    setViewport({ zoom, x: b.x + b.w / 2 - w / 2 / zoom, y: b.y + b.h / 2 - h / 2 / zoom }, true);
    canvasRef.current?.focus();
  };
  // Quote the selection onto the board (seams.ts, labs): only the person's press of "Quote into Canvas" on the Lasso card
  // beside a pane next to this one sends `seam.quote`. The quote becomes a sticky with its source, in the middle of what this
  // pane shows, as one step of the board's Undo; the landing token lets the seam's ledger take it back off. The keyboard
  // stays where the person is.
  const boardKey = (r: CanvasRoom | null): string | null => (r ? `${r.scope.key}|${copyBoard ?? ""}` : null);
  const quoteState = (r: CanvasRoom | null): QuoteBoardState => ({
    status: r?.status ?? "none", team: !!r && r.scope.kind !== "personal", readOnly: !r || r.readOnly,
    full: capacity(store.current.doc.size).state === "full", past: past.open, presenting: nav.presenting,
  });
  seamQuoteActs.current = async (input) => {
    const q = parseSeamQuote(input);
    if (!q) return { ok: false, reason: "Canvas could not read that quote." };
    for (let i = 0; i < 8 && (roomRef.current?.status ?? "loading") === "loading"; i++) await new Promise((ok) => setTimeout(ok, 250));
    const r = roomRef.current, no = quoteRefusal(quoteState(r)), key = boardKey(r);
    if (no || !r || !key) return { ok: false, reason: no ?? "Open a board in that pane, then quote onto it." };
    const text = quoteStickyText(q);
    if (!text) return { ok: false, reason: "That quote is longer than a sticky note holds." };
    const st = stageRef.current, v = vpRef.current, { doc, tree } = store.current;
    const mid = { x: v.x + (st?.clientWidth ?? 0) / 2 / v.zoom, y: v.y + (st?.clientHeight ?? 0) / 2 / v.zoom };
    const base = stickyShape(doc, tree, mid, text) as BoxShape;
    const corner = quoteCorner(doc, { x: base.x, y: base.y });
    const source = quoteSource(q);
    const shape: BoxShape = { ...base, ...corner, h: quoteStickyHeight(text, base.w, base.h, TEXT_SIZE), ...(source ? { source } : {}) };
    const id = nextId();
    if (!commit([{ op: "create", id, shape }])) return { ok: false, reason: "The board did not take it." };
    setSelection([id]);
    say(`A quote${q.from ? ` from ${q.from}` : ""} is on the board as a sticky note.`);
    return { ok: true, landing: quoteLandings.current.add({ board: key, id, text }) };
  };
  seamUndoActs.current = async (input) => {
    const token = (input as { landing?: unknown } | null | undefined)?.landing;
    if (wordsFollow.current?.landing(token)) return swapWords(token, null);
    const l = quoteLandings.current.get(token);
    if (!l || typeof token !== "string") return { ok: false, reason: "Canvas no longer knows where that went." };
    const r = roomRef.current;
    const no = quoteUndoRefusal(l, { board: r && r.status !== "loading" && r.status !== "closed" ? boardKey(r) : null, readOnly: !r || r.readOnly, past: past.open, text: textOfShape(store.current.doc, l.id) });
    if (no) return { ok: false, reason: no };
    if (!commit(removeOps(store.current.doc, store.current.tree, [l.id]))) return { ok: false, reason: "The board did not take it back off." };
    quoteLandings.current.drop(token);
    setSelection(selRef.current.filter((x) => x !== l.id));
    say("Took the quote back off the board.");
    return { ok: true };
  };

  // ------------------------------------------------------------------ hand-offs (handoff.ts)
  // Put on a board: Creative (a session's cards) or Builder (an app's outline) opens the Canvas with `{ handoff }`. Only that
  // press sends it. It lands as one step of the board's Undo, to the right of everything already there, selected and in view,
  // with a notice that says where it came from, offers Undo and, where the sender said how, the way back. A hand-off is put on
  // a board once: its id is kept on this device, so a reload that brings the same view params back changes nothing.
  const arrivalsHere = useRef(new Set<string>());
  // From the Editor (Labs there; codemap/): a map of some files, or lines of one. It says itself which board it goes on.
  const fromEditor = useCodeArrival({
    kv: kvApi(), ready: () => arrivalReady.current() && roomBoard === copyBoard && rs.status !== "loading", board: copyBoard, openBoard: setCopyBoard, boards, boardReady,
    status: rs.status, readOnly, past: past.open, presenting: !!nav.presenting,
    settle: () => { if (mode.current.kind === "editingText" && editing) finishText(editing, draft); return mode.current.kind === "idle"; },
    target: () => { const layout = store.current, { doc, tree } = layout; return { doc, tree, beside: boundsOfAll(layout, (tree.children.get("root") ?? []).filter((id) => layout.bounds(id))), anchor: viewMiddle(), nextId, shared: team }; },
    commit: (ops) => commit(ops), toast: setToast,
    show: (placed, text, sub) => { arriveLanding.current = true; showArrival(placed); setDeleted(null); setLanded({ text, sub, icon: "code", at: Date.now() }); say(`${text}. ${sub}`); },
  });
  arrivalActs.current = async (params: unknown) => {
    if (fromEditor(params)) return;
    // A map from Reader's Study (Labs; studyArrival.ts): read before the other hand-offs, which would not know it.
    const study = readStudyArrival(params, Date.now());
    if (study) {
      if (!study.ok) { setToast(study.reason); return; }
      const h = study.value;
      if (arrivalsHere.current.has(h.id)) return;
      arrivalsHere.current.add(h.id);
      const k = kvApi();
      let seen: string[] = [];
      try { seen = readSeen(await k?.get(HANDOFF_SEEN_KEY)); } catch { /* not kept: this pane's own memory still holds it */ }
      if (seen.includes(h.id)) return;
      await boardReady();
      for (let i = 0; i < 40 && !arrivalReady.current(); i++) await new Promise((ok) => setTimeout(ok, 50));
      studyPut.current(h, seen, k);
      return;
    }
    // A sketch of the screen (Labs, Trail; screenSketch.ts): a Builder app's parts in page order are read only with the lab on.
    const read = readBoardArrival(params, Date.now(), { screen: trailRef.current });
    if (!read) return;
    if (!read.ok) { setToast(read.reason); return; }
    const h = read.value;
    if (arrivalsHere.current.has(h.id)) return;
    arrivalsHere.current.add(h.id);
    const k = kvApi();
    let seen: string[] = [];
    try { seen = readSeen(await k?.get(HANDOFF_SEEN_KEY)); } catch { /* not kept: this pane's own memory still holds it */ }
    if (seen.includes(h.id)) return;
    await boardReady();
    // The board's helpers belong to the render of the room that is open now: wait until that render has them (its edits are
    // set up a moment after the room opens), and let that render's own helpers do the rest.
    for (let i = 0; i < 40 && !arrivalReady.current(); i++) await new Promise((ok) => setTimeout(ok, 50));
    // The sketch knows its app (Labs, Trail; sketchMade.ts): an app whose sketch is on this board already is kept in step there.
    if (trailRef.current && h.from === "builder" && h.back?.app === "builder" && k && (await arrivalStep.current(h, seen, k, h.back.params.project))) return;
    arrivalPut.current(h, seen, k, trailRef.current ? boardTrail(params) : null, trailRef.current ? arrivalCardIds(params) : null);
  };
  /**
   * Put on a board from a Builder app whose sketch this board already keeps (a frame the app was made from, or a "Screen" it drew
   * earlier): that frame is brought in step, as Update does, instead of a second sketch being drawn. False when there is no such
   * frame on the shared board open here, or the update could not be made: the arrival is then drawn as always.
   */
  const arrivalStep = useRef<(h: BoardArrival, seen: string[], k: Kv, project: string) => Promise<boolean>>(async () => false);
  arrivalStep.current = async (h, seen, k, project) => {
    const r = roomRef.current, board = boardKey(r);
    if (!r || !board || copyBoard !== null) return false;
    let held: ReturnType<typeof heldSketch>;
    try { held = heldSketch(readBook(await k.get(TRAIL_BOOK_KEY)), readInStep(await k.get(INSTEP_KEY)), store.current.doc, board, project); } catch { return false; }
    if (!held) return false;
    const out = await inStepActs.current({ project, outline: { title: h.title, groups: h.groups }, ...(h.screen ? { screen: h.screen } : {}) }, Date.now() + 2000);
    if (!out) return false;
    void k.set(HANDOFF_SEEN_KEY, addSeen(seen, h.id)).catch(() => { /* this pane still remembers it */ });
    setTool("select");
    setSelection([held.frame]);
    const b = store.current.bounds(held.frame), s = stageRef.current, w = s?.clientWidth ?? 0, hh = s?.clientHeight ?? 0;
    if (b && w && hh) easeTo(fitViewport(b, { width: w, height: hh, pad: 64, zoomMin: ZOOM_MIN, zoomMax: 1 }));
    if (!out.added && !out.gone && !frameHidden()) {
      // Nothing changed: say so, rather than nothing at all after a press in Builder.
      const text = `From Builder: ${h.title}`;
      setDeleted(null);
      setLanded({ text, sub: "Its sketch on the board already shows it as it is now.", from: "builder", at: Date.now() });
      say(`${text}. Its sketch on the board already shows it as it is now.`);
    }
    return true;
  };
  /** Open a passage in Reader: the PDF at its page, the excerpt lit (Reader's Study). */
  const openInReader = (w: Pick<StudyWay, "path" | "page" | "excerpt">) => {
    try { mini.ui.openView({ app: READER_APP, view: "main", params: readerParams({ shape: "" as ShapeId, ...w }) }); } catch (e) { setToast(`Reader could not be opened: ${e instanceof Error ? e.message : String(e)}`); }
  };
  // Cards of other apps' things (useThings.tsx): what each is now, the button under one, and the picker that adds more.
  const things = useThings({
    scope: room && roomBoard === copyBoard && rs.status !== "loading" ? room.scope : undefined, board: copyBoard, doc: store.current.doc, selection, readOnly, hidden: nav.presenting || past.open || !!editing,
    layer: sourcePinsRef, place: () => placePins(moved()), now: thingsNow, invalidate, say: sayDone,
    view: () => { const s = stageRef.current, v = vpRef.current; return s?.clientWidth && s.clientHeight ? { x: v.x, y: v.y, w: s.clientWidth / v.zoom, h: s.clientHeight / v.zoom } : null; },
    near: (r) => store.current.seen(r).map((id) => ({ shape: store.current.doc.get(id), box: store.current.bounds(id) })),
    reveal: (r) => showBox(r), zoom: vp.zoom, palette: () => palette.current ?? (stageRef.current ? readPalette(stageRef.current) : null), commit: (ops) => commit(ops), focus: () => canvasRef.current?.focus({ preventScroll: true }),
    put: (made, at, words) => { const n = store.current.doc.size; putDown(made, at, words); return store.current.doc.size > n; },
    kv, wordsOf: (id) => { const { doc, tree } = store.current, text = (x: ShapeId): string => { const s = doc.get(x); return isBox(s) ? s.text?.trim() ?? "" : ""; }; return [id, ...(doc.get(id)?.kind === "frame" ? tree.children.get(id) ?? [] : [])].map(text).filter(Boolean).join("\n"); },
    boardName: (board) => (board === CANVAS_ROOM ? room && `${room.scope.label.project ?? room.scope.label.workspace} board` : teamBoards.find(board)?.title) || undefined,
  });
  thingsHere.current = things;
  // Web pages on the board (pages/useBoardPages.tsx): a picture from afar, the working page once the person is at it.
  const pages = useBoardPages({
    kv: kv as PagesHost["kv"], board: room && roomBoard === copyBoard && rs.status !== "loading" ? boardKey(room) : null, shared: team, readOnly, hidden: nav.presenting || past.open || !!editing,
    layout: () => store.current, doc: store.current.doc, vpRef, shownRef, stageRef, canvasRef, now: pagesNow, idle: () => mode.current.kind === "idle", invalidate, easeTo, setViewport, zoomAt,
    setSelection, commit: (ops) => commit(ops), nextId, arrive, say: sayDone,
    openBrowser: (url, title) => { try { const { params, ...view } = sourceView({ kind: "page", url, ...(title ? { title } : {}) }, mini.context); mini.ui.openView({ ...view, params }); } catch (e) { setToast(`That could not be opened: ${explain(e)}`); } },
  });
  pagesPainted.current = pages.painted;
  // Where a shape came from (shapeSource.ts, useShapeSources.tsx): one quiet button under the one selected shape opens it again.
  sources.current = useShapeSources({
    kv, board: boardKey(room), shared: team, doc: store.current.doc, selection, taken: new Set([...studyHere.map((w) => w.shape), ...selection.filter(things.has), ...(pages.at ? [pages.at] : [])]), hidden: nav.presenting || past.open || !!editing,
    layer: sourcePinsRef, place: () => placePins(moved()), under: (id) => planTime.current?.under(id) ?? 0, commit: (ops) => commit(ops), say: sayDone,
    open: (from) => {
      const { params, ...view } = sourceView(from, mini.context);
      try { mini.ui.openView({ ...view, params }); } catch (e) { setToast(`That could not be opened: ${explain(e)}`); }
    },
  });
  useCodeLooks({
    board: room && roomBoard === copyBoard && rs.status !== "loading" ? boardKey(room) : null, doc: store.current.doc, of: (id) => sources.current?.of(id) ?? null,
    cap: (op) => mini.cap("actions.invoke", op, {}), call: (action, input) => mini.call(action, input), redraw: invalidate, say,
  });
  const mapSince = useMapSince({
    layout: store.current, selection, hidden: nav.presenting || past.open || !!editing || readOnly, of: (id) => sources.current?.of(id) ?? null, layer: sourcePinsRef, place: () => placePins(moved()), under: (id) => planTime.current?.under(id) ?? 0,
    call: (action, input) => mini.call(action, input), nextId, commit: (ops) => commit(ops), say: (text) => sayDone(text, true), toast: setToast, redraw: invalidate, arrive,
    offer: (text, sub, label, act, no) => { setDeleted(null); setLanded({ text, sub, icon: "code", at: Date.now(), ask: { label, act: () => { setLanded(null); act(); }, no } }); say(`${text}. ${sub}`); },
  });
  // Links become cards (linkCards.ts): shapes made ready beside the board go down as a paste does, in one step of Undo, and are selected.
  const putDown = (made: CopiedShapes, at: { x: number; y: number }, words: string): boolean => {
    if (!fits(made.doc.size)) return true;
    const { ops, ids } = pasteOps(store.current, made, at, nextId);
    if (!ops.length || !commit(settled(ops))) { setToast("That could not be added to this board."); return true; }
    for (const id of ids) arrive(id);
    setTool("select");
    setSelection(ids);
    sayEdit(words);
    return true;
  };
  /** Pictures pasted or dropped (pictures.ts): a small copy of each, drawn here, side by side and one step of Undo. */
  const putPictures = useRef<(files: readonly File[], at: { x: number; y: number }) => Promise<void>>(async () => {});
  putPictures.current = async (files, at) => {
    if (files.length > PICTURES_MAX) { setToast(`Canvas takes ${PICTURES_MAX} pictures at a time. Add them in parts.`); return; }
    const target = pasteTarget(), made: { picture: SmallPicture; caption: string }[] = [], missed: string[] = [];
    // One after another: a photo opened whole takes a lot of memory.
    for (const f of files) { const picture = await smallPicture(f); if (picture) made.push({ picture, caption: pastedCaption(f.name) }); else missed.push(f.name); }
    if (!target?.()) return;
    if (!made.length) { setToast(missedWords(missed, files.length)); return; }
    putDown(pictureCards(made), at, picturesWords(made.length));
    if (missed.length) setToast(missedWords(missed, files.length));
  };
  /** Links pasted or dropped. One address pasted with one shape of words picked that came from nowhere becomes where that shape came from. */
  const putLinks = (links: readonly Link[], at: { x: number; y: number }, onto: boolean, clear = false): boolean => {
    const most = pages.on ? PAGES_MAX : LINKS_MAX;
    if (links.length > most) { setToast(`Canvas takes ${most} links at a time. Paste them in parts.`); return true; }
    const [link] = links, [id, more] = selRef.current, s = id && store.current.doc.get(id);
    if (onto && links.length === 1 && link && id && !more && s && isBox(s) && s.kind !== "frame" && s.text?.trim() && !thingOf(s, false) && !sources.current?.of(id) && !studyHere.some((w) => w.shape === id)) {
      const source = linkSource(link);
      if (source && commit([{ op: "update", id, patch: { source } }])) sayDone(`This now opens ${siteOf(link.url)}. Undo takes the link off.`, true);
      return true;
    }
    const cards = (pages.on ? pageCards : linkCards)(links), size = clear && boundsOfAll(new Layout(cards.doc), cards.top), spot = size ? clearSpot(store.current, at, size) : at;
    if (pages.on) pages.mine(links.flatMap((l) => { const from = linkSource(l); return from?.kind === "page" ? [from.url] : []; }));
    const done = putDown(cards, spot, (pages.on ? pagesWords : linksWords)(links.length)), b = boundsOfAll(store.current, selRef.current), stage = stageRef.current, v = vpRef.current;
    // All of them in sight, so the person sees what came.
    if (b && stage?.clientWidth && !(b.x >= v.x && b.y >= v.y && b.x + b.w <= v.x + stage.clientWidth / v.zoom && b.y + b.h <= v.y + stage.clientHeight / v.zoom)) easeTo(viewToShow(b, stage.clientWidth, stage.clientHeight, v, ZOOM_MIN, 1));
    return done;
  };
  // A project laid out on a board of the person's own, and what is new in it since (Labs: Projects; projectBoard.ts).
  const workBoardOpen = copyBoard && room && roomBoard === copyBoard && rs.status !== "loading" && !readOnly && !past.open && !nav.presenting ? copyBoard : null;
  /** What was just added: selected, and in sight. */
  const showAdded = (ids: ShapeId[]) => {
      for (const id of ids) arrive(id);
      setTool("select");
      setSelection(ids);
      const b = boundsOfAll(store.current, ids), s = stageRef.current, v = vpRef.current, w = s?.clientWidth ?? 0, hh = s?.clientHeight ?? 0;
      if (b && w && hh && !(b.x >= v.x && b.y >= v.y && b.x + b.w <= v.x + w / v.zoom && b.y + b.h <= v.y + hh / v.zoom)) easeTo(viewToShow(b, w, hh, v, ZOOM_MIN, ZOOM_MAX));
      canvasRef.current?.focus({ preventScroll: true });
    };
  const projectOffer = useProjectBoard({
    mine: pages.mine, kv, board: workBoardOpen,
    layout: () => store.current, nextId, fits, commit: (ops) => commit(ops), say: sayEdit, lay: boards.lay, focus: () => canvasRef.current?.focus({ preventScroll: true }), show: showAdded,
  });
  // The Agent's setups and work laid out as live cards, and what is new since (useWorkBoard.tsx).
  const workOffer = useWorkBoard({
    kv, board: workBoardOpen, doc: () => store.current.doc, nextId, fits, commit: (ops) => commit(ops), say: sayDone, lay: boards.lay, open: boards.open, focus: () => canvasRef.current?.focus({ preventScroll: true }), show: showAdded,
  });
  // Study from Reader: the map lands as a two-sided mind map to the right of what is on the board, one step of Undo, selected and
  // in view. Which node goes back to which page is kept on this device (studyArrival.ts), never on the board.
  const studyPut = useRef<(h: StudyArrival, seen: string[], k: Kv | undefined) => void>(() => {});
  studyPut.current = (h, seen, k) => {
    const r = roomRef.current && roomRef.current.status !== "loading" && roomRef.current.status !== "closed" ? roomRef.current : null;
    const layout = store.current, { doc, tree } = layout;
    const no = studyRefusal({
      status: r ? r.status : "none", readOnly: !r || r.readOnly, past: past.isOpen(), presenting: nav.presenting,
      fits: capacity(doc.size + 2 * (h.sources.size + 1) - 1).state !== "full",
    });
    if (no || !r) { setToast(no ?? "The board is not open."); return; }
    if (mode.current.kind === "editingText" && editing) finishText(editing, draft);
    if (mode.current.kind !== "idle") { setToast("Finish what you are doing on the board, then try again from Reader."); return; }
    const beside = boundsOfAll(layout, (tree.children.get("root") ?? []).filter((id) => layout.bounds(id)));
    const anchor = beside ? { x: beside.x + beside.w + 160, y: beside.y } : viewMiddle();
    const placed = treeToBoard(h.tree, { doc, tree, parent: "root", anchor, align: beside ? "top-left" : "center", nextId }, { direction: "both" });
    if (!placed.ok) { setToast(placed.message); return; }
    if (!commit(placed.ops)) { setToast("The board did not take the map from Reader."); return; }
    arriveLanding.current = true;
    void k?.set(HANDOFF_SEEN_KEY, addSeen(seen, h.id)).catch(() => { /* this pane still remembers it */ });
    const board = boardKey(r);
    if (board && k) {
      const links = linksFor(h.sources, placed.nodes);
      void k.get(STUDY_LINKS_KEY).then((stored) => k.set(STUDY_LINKS_KEY, keepStudyLinks(readStudyLinks(stored), { board, at: Date.now(), path: h.path, links })))
        .then(() => studyLinksChanged(), () => { /* the map is on the board; only the way back is missing */ });
    }
    const root = placed.nodes.get(h.tree.id);
    showArrival(placed, root ? [root] : placed.top);
    const excerpts = [...h.sources.values()].filter((x) => x.excerpt).length;
    const text = `From Reader: ${h.title}`, sub = studySentence(excerpts, h.left + placed.losses.folded);
    setDeleted(null);
    setLanded({ text, sub, from: "canvas", icon: "book", open: { label: "Open in Reader", act: () => openInReader({ path: h.path, page: 1 }) }, at: Date.now() });
    say(`${text}. ${sub}`);
  };
  // Words and pages from any app (sentBoard.ts): the person picked "Put on a board" in the shell's chooser. An intent carries no id
  // or time, so a send that comes with the view's first params is checked against the ones this pane already put down (sentId):
  // a restored layout brings the same params back. One that arrives while the board is open is always a fresh press. On a board
  // other people see, it is offered and waits for "Put on this board": whoever sent it could not know who would read it there.
  const sentLast = useRef({ id: "", at: 0 });
  // One press can reach a pane that is just opening twice; nobody gets through the chooser again this quickly.
  const SENT_AGAIN_MS = 500;
  sentActs.current = (params, first) => {
    const sent = readSentPicture(params), read = sent ? null : readSent(params, parseIntentBack);
    if (!sent && !read) return false;
    const id = sentId((() => { try { return mini.view.instance ?? ""; } catch { return ""; } })(), params);
    if (sentLast.current.id === id && Date.now() - sentLast.current.at < SENT_AGAIN_MS) return true;
    sentLast.current = { id, at: Date.now() };
    void (async () => {
      const k = kvApi();
      let seen: string[] = [];
      try { seen = readSeen(await k?.get(HANDOFF_SEEN_KEY)); } catch { /* not kept: it lands */ }
      if (first && seen.includes(id)) return;
      const from = sent ? (sent === "unreadable" ? (params as { from?: string }).from : sent.from) : read?.ok ? read.value.from : read?.from;
      const name = sentAppName(from) ?? (from ? sentAppName(from, await Promise.resolve().then(() => mini.request("GET", APPS_PATH)).catch(() => null)) : null);
      if (read && !read.ok) { setToast(sentProblem(read.reason, name ?? "the other app")); return; }
      // A picture (pictures.ts): a small copy is drawn here from what came, which is all the board keeps of it.
      const blob = sent && sent !== "unreadable" ? pictureBlob(sent) : null, copy = blob && await smallPicture(blob);
      if (sent && !copy) { setToast(sentProblem("picture", name ?? "the other app")); return; }
      await boardReady();
      for (let i = 0; i < 40 && !arrivalReady.current(); i++) await new Promise((ok) => setTimeout(ok, 50));
      const keep = () => { void k?.set(HANDOFF_SEEN_KEY, addSeen(seen, id)).catch(() => { /* a reload may offer it again */ }); };
      if (sent && sent !== "unreadable" && copy) {
        const { back } = sent, h: SentIn = { kind: "text", title: sent.title, text: "", ...(from ? { from } : {}), ...(back ? { back } : {}) };
        sentPut.current(h, readSentPictureBoard(sent, copy, pictureSource(sent)), name, keep);
        return;
      }
      if (read?.ok) sentPut.current(read.value, readSentBoard(read.value, name ?? "another app", sentSource(params, read.value.title)), name, keep);
    })();
    return true;
  };
  /** The way back to what was sent, in the app that sent it. A page needs none here: its card has its own (useShapeSources.tsx). */
  const openSent = (app: string, back: SentBack) => {
    try { mini.ui.openView({ app, view: back.view, params: back.params }); } catch (e) { setToast(`It could not be opened: ${e instanceof Error ? e.message : String(e)}`); }
  };
  const sentPut = useRef<(h: SentIn, b: SentBoard, name: string | null, keep: () => void, sure?: boolean) => void>(() => {});
  sentPut.current = (h, b, name, keep, sure = false) => {
    const r = roomRef.current && roomRef.current.status !== "loading" && roomRef.current.status !== "closed" ? roomRef.current : null;
    const app = name ?? "the other app", text = `From ${name ?? "another app"}: ${b.title}`, icon = sentAppIcon(h.from, h.kind);
    const no = sentRefusal({
      status: r ? r.status : "none", readOnly: !r || r.readOnly, past: past.isOpen(), presenting: nav.presenting,
      fits: capacity(store.current.doc.size + sentSize(b) - 1).state !== "full",
    }, app);
    if (no || !r) { keep(); setToast(no ?? "The board is not open."); return; }
    if (r.scope.kind !== "personal" && !sure) {
      const sub = "Everyone on this board will see it.";
      setDeleted(null);
      setLanded({ text, sub, icon, at: Date.now(), ask: { label: "Put on this board", act: () => { setLanded(null); sentPut.current(h, b, name, keep, true); }, no: keep } });
      say(`${text}. ${sub}`);
      return;
    }
    if (mode.current.kind === "editingText" && editing) finishText(editing, draft);
    if (mode.current.kind !== "idle") { setToast(`Finish what you are doing on the board, then try again from ${app}.`); return; }
    const layout = store.current, { doc, tree } = layout;
    const beside = boundsOfAll(layout, (tree.children.get("root") ?? []).filter((id) => layout.bounds(id)));
    const placed = sentBoardOps(b, { doc, tree, beside, anchor: viewMiddle(), nextId }, name ?? "another app", Date.now());
    if (!commit(placed.ops)) { setToast(`The board did not take what ${app} sent.`); return; }
    arriveLanding.current = true;
    keep();
    showArrival(placed);
    const sub = sentSentence(b, placed), { back, from } = h;
    const open = !b.page && back && from ? { label: name ? `Open in ${name}` : "Open it", act: () => openSent(from, back) } : undefined;
    setDeleted(null);
    setLanded({ text, sub, icon, ...(open ? { open } : {}), at: Date.now() });
    say(`${text}. ${sub}`);
  };
  /** What just landed settles in, selected and in view. */
  const showArrival = (placed: { top: ShapeId[]; bounds: Rect }, pick = placed.top) => {
    for (const t of placed.top) arrive(t);
    setTool("select");
    setSelection(pick);
    // The board's keys (Undo, the arrows, Escape) work on it at once, unless something here is being typed in.
    // No ring round the whole board for it: what landed is selected, which says where the keys go.
    const quiet: FocusOptions & { focusVisible?: boolean } = { preventScroll: true, focusVisible: false };
    if (!document.activeElement || document.activeElement === document.body) canvasRef.current?.focus(quiet);
    const s = stageRef.current, w = s?.clientWidth ?? 0, hh = s?.clientHeight ?? 0;
    // Clear of the notice at the foot of the board, which says what landed; a narrow pane keeps less of its width empty.
    if (w && hh) easeTo(fitViewport(placed.bounds, { width: w, height: Math.max(hh / 2, hh - 56), pad: Math.min(64, w * .06), zoomMin: ZOOM_MIN, zoomMax: 1 }));
  };
  const arrivalReady = useRef<() => boolean>(() => false);
  arrivalReady.current = () => room !== null && room === roomRef.current && edits.current !== null;
  const arrivalPut = useRef<(h: BoardArrival, seen: string[], k: Kv | undefined, trail: TrailStop[] | null, cards: string[][] | null, instead?: ShapeId, sure?: boolean) => void>(() => {});
  /** `instead`: the card this already put down, which its words now take the place of, as one step of Undo. */
  arrivalPut.current = (h, seen, k, trail, cards, instead, sure = false) => {
    const card = h.thing && !instead ? things.sent(h.thing) : null;
    const r = roomRef.current && roomRef.current.status !== "loading" && roomRef.current.status !== "closed" ? roomRef.current : null;
    const no = arrivalRefusal({
      status: r ? r.status : "none", readOnly: !r || r.readOnly, past: past.isOpen(), presenting: nav.presenting,
      fits: capacity(store.current.doc.size + (card ? 1 : arrivalSize(h)) - 1).state !== "full",
    }, h.from);
    if (no || !r) { setToast(no ?? "The board is not open."); return; }
    if (mode.current.kind === "editingText" && editing) finishText(editing, draft);
    if (mode.current.kind !== "idle") { setToast(`Finish what you are doing on the board, then try again from ${APP_NAME[h.from]}.`); return; }
    const layout = store.current, { doc, tree } = layout;
    // The same note again (againNote.ts): what is here already is said first, and only what is new is offered.
    const again = h.from === "notes" && !sure && !card && !instead ? againOn(h, doc, (id) => sources.current?.of(id) ?? null) : null;
    if (again) {
      const { fresh } = again, text = `From Notes: ${h.title}`, sub = againWords(again);
      const put = (what: BoardArrival) => () => { setLanded(null); arrivalPut.current(what, seen, k, trail, cards, undefined, true); };
      const no = () => void k?.set(HANDOFF_SEEN_KEY, addSeen(seen, h.id)).catch(() => { /* this pane still remembers it */ });
      setDeleted(null);
      setLanded({ text, sub, from: "notes", at: Date.now(), open: { label: "Add all of it again", act: put(h) },
        ask: { label: fresh ? "Add what is new" : "Show it", act: fresh ? put(fresh) : () => { no(); setLanded(null); const bounds = boundsOfAll(store.current, again.shapes); if (bounds) showArrival({ top: [], bounds }, again.shapes); }, no } });
      say(`${text}. ${sub}`);
      return;
    }
    const beside = boundsOfAll(layout, (tree.children.get("root") ?? []).filter((id) => id !== instead && layout.bounds(id)));
    const to = { doc, tree, beside, anchor: viewMiddle(), nextId, source: sourceLine(h.from, Date.now()) }, placed = card ? arrivalCard(card, to) : arrivalOps(h, to);
    if (!commit(instead && doc.has(instead) ? [{ op: "delete", id: instead }, ...placed.ops] : placed.ops)) { setToast(`The board did not take what ${APP_NAME[h.from]} sent.`); return; }
    // The commit's own change keeps the notice; the next change (an edit, the board's Undo) takes it away.
    arriveLanding.current = true;
    void k?.set(HANDOFF_SEEN_KEY, addSeen(seen, h.id)).catch(() => { /* this pane still remembers it */ });
    // Trail (Labs): what arrived keeps the path it came by, against the shapes it put down, on this device.
    const board = boardKey(r);
    if (trail?.length && board && k) {
      void k.get(TRAIL_BOOK_KEY).then((stored) => k.set(TRAIL_BOOK_KEY, keepArrival(readBook(stored), board, h.id, placed.top, trail))).catch(() => { /* the board itself is unchanged */ });
      // Keeping the board in step: what a Builder app put down, with its words, so a later update knows its own stickies.
      if (h.from === "builder") {
        const kept = arrivalRecord(`${board}#${h.id}`, placed.ops, h.title);
        void k.get(INSTEP_KEY).then((stored) => k.set(INSTEP_KEY, keepInStep(readInStep(stored), kept))).catch(() => { /* an update falls back to the frames */ });
      }
      // New cards from the session (sessionInStep.ts): which of the session's cards this arrival put down, by the ids Creative sent.
      if (h.from === "creative" && cards) {
        const kept = sessionArrivalRecord(`${board}#${h.id}`, placed.ops, cards);
        void k.get(SESSION_CARDS_KEY).then((stored) => k.set(SESSION_CARDS_KEY, keepSessionCards(readSessionCards(stored), kept))).catch(() => { /* matched by words then */ });
      }
    }
    showArrival(placed);
    const text = `From ${APP_NAME[h.from]}: ${h.title}`;
    const sub = card ? CARD_SUB : arrivalSentence(placed.frames, placed.notes, placed.parts, h.slides), [landedCard] = placed.top;
    setDeleted(null);
    setLanded({ text, sub, from: h.from, ...(card && landedCard && hasWords(h) ? { open: { label: AS_NOTES, act: () => arrivalPut.current(h, seen, k, null, null, landedCard) } } : {}), ...(h.back ? { back: h.back } : {}), at: Date.now(), ...(trail && trail.length > 1 ? { trail, title: h.title } : {}) });
    if (trailRef.current && (h.from === "creative" || h.from === "builder")) setBoardArrival(boardArrived(h.id, h.from, h.title, placed.top));
    say(`${text}. ${sub}`);
  };
  // Keeping the board in step (Labs, Trail; boardInStep.ts): Builder's "Update the board" brings the newest arrival from that
  // app on the shared board open here up to date, as one step of Undo. New parts arrive lit for a moment; parts no longer in the
  // app are dimmed, never deleted. A view-only board, its history, presenting or any other board: not done, nothing changed.
  inStepActs.current = async (u, until) => {
    const r = roomRef.current, k = kvApi();
    const open = () => !!r && roomRef.current === r && trailRef.current && copyBoard === null && r.status !== "loading" && r.status !== "closed"
      && r.status !== "access-removed" && !r.readOnly && !past.isOpen() && !nav.presenting && edits.current !== null;
    if (!r || !k || !open()) return null;
    const board = boardKey(r);
    let book: ReturnType<typeof readBook>, records: ReturnType<typeof readInStep>;
    try { [book, records] = [readBook(await k.get(TRAIL_BOOK_KEY)), readInStep(await k.get(INSTEP_KEY))]; } catch { return null; }
    const entry = board ? arrivalsFrom(book, board, u.project).at(-1) : undefined;
    if (!entry || !open() || Date.now() > until) return null;
    if (mode.current.kind === "editingText" && editing) finishText(editing, draft);
    if (mode.current.kind !== "idle") return null;
    const layout = store.current;
    const stepInput = {
      doc: layout.doc, tree: layout.tree, bounds: (id: ShapeId) => layout.bounds(id), ids: entry.ids ?? [], key: entry.key,
      record: records.find((x) => x.key === entry.key) ?? null, outline: u.outline, nextId, now: Date.now(),
    };
    // An arrival drawn as a sketch of the screen keeps its sketch in step (screenSketch.ts); any other, its stickies.
    const plan = sketchInStepPlan({ ...stepInput, ...(u.screen ? { screen: u.screen } : {}), editedAt: (id: string) => r.get(id)?.at }) ?? inStepPlan(stepInput);
    if (!plan) return null;
    if (plan.ops.length) {
      if (capacity(layout.doc.size + plan.creates - 1).state === "full" || !commit(plan.ops)) return null;
      // The commit's own change keeps the notice; the next change (an edit, the board's Undo) takes it away.
      arriveLanding.current = true;
      for (const id of plan.added) arrive(id);
      light([...plan.added, ...plan.back]);
    }
    void k.set(INSTEP_KEY, keepInStep(records, plan.record)).catch(() => { /* the board itself is in step */ });
    // A new frame is one of the arrival's now, so comments on it come home too; the trail keeps the app's new name.
    if (plan.frames.length || plan.titled) {
      const trail = entry.trail.map((stop, i) => (i === entry.trail.length - 1 && plan.titled ? { ...stop, title: u.outline.title } : stop));
      void k.set(TRAIL_BOOK_KEY, keepTrail(book, { key: entry.key, trail, ids: [...(entry.ids ?? []), ...plan.frames] })).catch(() => {});
    }
    const added = plan.added.length + plan.back.length, gone = plan.gone.length;
    if (plan.ops.length) {
      const text = `Updated from Builder: ${inStepWords(added, gone, plan.titled)}`;
      // The person on this board sees the notice when Canvas is in front; everyone else just sees the board change.
      if (!frameHidden()) { setDeleted(null); setLanded({ text, sub: u.outline.title, from: "builder", at: Date.now() }); }
      setBoardArrival(boardArrived(`update:${entry.key}:${Date.now()}`, "builder", u.outline.title, [...plan.added, ...plan.back]));
      say(`${text}.`);
    }
    return { added, gone };
  };
  // Everyone sees the made mark (Labs, Trail; madeIn.ts): the frame a Builder app was made from says so on the board itself, when
  // it is the board open here. Idle on the live board: one step of Undo, as Keeping the board in step writes. Otherwise (mid-gesture,
  // its history open, presenting) the one field goes straight to the room, merged. Null for any other board.
  madeActs.current = (frame, name, board, sketched) => {
    const r = roomRef.current;
    if (!r || r.status === "loading" || (board ?? null) !== copyBoard) return null;
    if (r.readOnly || r.status === "closed" || r.status === "access-removed") return Promise.resolve(false);
    if (mode.current.kind === "idle" && !past.isOpen() && edits.current) {
      const ops = madeInOps(store.current.doc, frame, name, Date.now(), sketched);
      return Promise.resolve(!ops.length ? !!madeInOf(store.current.doc.get(frame)) : commit(ops));
    }
    return markInRoom(r, frame, name, Date.now(), sketched).catch(() => false);
  };
  // Ask the board (Labs, Trail; askLink.ts): Builder's question opens a comment thread from Builder on the newest arrival from that
  // app on the shared board open here. The person on this board sees "Builder asked: …" with Undo until someone replies. A
  // view-only board or comments, its history, presenting, a copy board or any other board: not done, nothing written.
  askActs.current = async (q, until) => {
    const r = roomRef.current, k = kvApi(), comments = feedback.room;
    const open = () => !!r && roomRef.current === r && trailRef.current && copyBoard === null && r.status !== "loading" && r.status !== "closed"
      && r.status !== "access-removed" && !r.readOnly && !past.isOpen() && !nav.presenting;
    const board = boardKey(r);
    if (!r || !k || !comments || !board || comments.scope.key !== r.scope.key || !open()) return null;
    let book: ReturnType<typeof readBook>;
    try { book = readBook(await k.get(TRAIL_BOOK_KEY)); } catch { return null; }
    const entry = arrivalsFrom(book, board, q.project).at(-1);
    if (!entry || !open()) return null;
    const title = entry.trail.at(-1)?.title ?? "";
    return askBoardRoom({
      room: comments, board, doc: store.current.doc, ids: entry.ids ?? [], title, question: q.question, until, clock: Date.now,
      tell: (text, undo) => {
        // The person on this board sees the notice when Canvas is in front; everyone else just sees the thread arrive.
        if (!frameHidden()) {
          setDeleted(null);
          setLanded({ text, sub: title, from: "builder", at: Date.now(), undo: () => { void undo().then(message => { if (message) setToast(message); }); } });
        }
        say(`${text}.`);
      },
    });
  };
  const landedHere = useTrailHere(trailOn ? landed?.trail : null, hereSource, { onActive: activeApi() });
  // New cards from the session (Labs, Trail; sessionInStep.ts): a board that a Creative session was put on asks that session for
  // the cards added since (`work.cards.creative`), while it is on screen and can be changed here, and offers them in one quiet
  // line. Bring them in: at the end of their lane's frame, one step of Undo, people's stickies untouched. Off: nothing is asked.
  const cardsSource = useMemo(() => { const link = linkApi(); return trailOn && link ? workCardsSource(link) : null; }, [trailOn]);
  const newsBoard = room && copyBoard === roomBoard && rs.status !== "loading" && rs.status !== "closed" && rs.status !== "access-removed" ? boardKey(room) : null;
  // Update from the session (sessionUpdate.ts): opened from Creative's Update, the wanted session is looked at first, its offer
  // takes the focus, or "already shows" is said when nothing is new; when Canvas cannot tell, nothing is said.
  const hint = useInStepHint(say);
  const findNews = async (src: WorkCardsSource): Promise<SessionNews | null> => {
    const r = roomRef.current, k = kvApi(), board = boardKey(r), want = hint.wanted(copyBoard);
    if (!r || !k || !board) return null;
    let book: ReturnType<typeof readBook>, records: ReturnType<typeof readSessionCards>;
    try { [book, records] = [readBook(await k.get(TRAIL_BOOK_KEY)), readSessionCards(await k.get(SESSION_CARDS_KEY))]; } catch { return null; }
    for (const a of wantedFirst(sessionArrivals(book, board), want)) {
      if (!(a.entry.ids ?? []).some((id) => store.current.doc.has(id as ShapeId))) continue;
      const answer = await src.ask(a.back);
      if (!answer || boardKey(roomRef.current) !== board) continue;
      const { doc, tree } = store.current;
      const found = newCards({ doc, tree, ids: a.entry.ids ?? [], record: records.find((x) => x.key === a.entry.key) ?? null, answer });
      if (a.session === want) hint.settle(found?.count ? { kind: "news", key: a.entry.key, count: found.count, title: a.title } : { kind: found ? "none" : "unknown", key: a.entry.key });
      if (found?.count) return { key: a.entry.key, title: a.title, count: found.count, answer };
    }
    if (want) hint.settle({ kind: "unknown" });
    return null;
  };
  const sessionNews = useSessionNews(cardsSource, newsBoard, readOnly || past.open || nav.presenting, findNews, activeApi());
  inStepHint.current = (params) => { if (hint.take(params, trailOn)) sessionNews.ask(); };
  const bringIn = async () => {
    const n = sessionNews.news, r = roomRef.current, k = kvApi();
    const open = () => !!r && roomRef.current === r && trailRef.current && r.status !== "loading" && r.status !== "closed" && r.status !== "access-removed"
      && !r.readOnly && !past.isOpen() && !nav.presenting && edits.current !== null;
    if (!n || !r || !k || !open()) return;
    let book: ReturnType<typeof readBook>, records: ReturnType<typeof readSessionCards>;
    try { [book, records] = [readBook(await k.get(TRAIL_BOOK_KEY)), readSessionCards(await k.get(SESSION_CARDS_KEY))]; } catch { return; }
    const entry = book.find((e) => e.key === n.key);
    if (!entry || !open()) return;
    if (mode.current.kind === "editingText" && editing) finishText(editing, draft);
    if (mode.current.kind !== "idle") { setToast("Finish what you are doing on the board, then bring the cards in."); return; }
    const layout = store.current, was = records.find((x) => x.key === n.key) ?? null;
    const found = newCards({ doc: layout.doc, tree: layout.tree, ids: entry.ids ?? [], record: was, answer: n.answer });
    if (!found?.count) { sessionNews.clear(); return; }
    const plan = bringInPlan({ doc: layout.doc, tree: layout.tree, bounds: (id) => layout.bounds(id), ids: entry.ids ?? [], key: n.key, record: was, news: found, nextId });
    if (capacity(layout.doc.size + plan.creates - 1).state === "full") { setToast(fullMessage(capacity(layout.doc.size).max)); return; }
    if (!commit(plan.ops)) { setToast("The board did not take the new cards."); return; }
    // The commit's own change keeps the notice; the next change (an edit, the board's Undo) takes it away.
    arriveLanding.current = true;
    for (const id of plan.added) arrive(id);
    light(litOnArrival(plan.added, reducedMotion(), frameHidden()));
    sessionNews.clear();
    void k.set(SESSION_CARDS_KEY, keepSessionCards(records, plan.record)).catch(() => { /* offered again next time */ });
    // A new frame is one of the arrival's now: what is sent from it later carries the trail on.
    if (plan.frames.length) void k.set(TRAIL_BOOK_KEY, keepTrail(book, { key: entry.key, trail: entry.trail, ids: [...(entry.ids ?? []), ...plan.frames] })).catch(() => {});
    const text = broughtText(plan.added.length, n.title);
    setBoardArrival(boardArrived(`cards:${n.key}:${Date.now()}`, "creative", n.title, plan.added));
    setDeleted(null);
    setLanded({
      text, sub: broughtWhere(plan.lanes), from: "creative", at: Date.now(),
      // Undone from the notice: the cards are offered again, unless the board kept any of them.
      // The Undo is saved first; look for a few seconds for the board to show it.
      undone: () => {
        let tries = 0;
        const check = () => {
          if (plan.added.some((id) => store.current.doc.has(id))) { if (++tries < 30) setTimeout(check, 100); return; }
          void k.get(SESSION_CARDS_KEY).then((stored) => k.set(SESSION_CARDS_KEY, restoreSessionCards(readSessionCards(stored), n.key, was))).then(() => sessionNews.ask(), () => {});
        };
        check();
      },
    });
    say(`${text}.`);
  };
  // The board's sketch since you looked (Labs, Trail; sketchSince.ts): on returning to the board, one quiet line says what Builder
  // changed on a sketch here while you were away. Show me brings the frame into view and haloes the changed parts, all at once
  // (an overlay, never the board); with reduced motion the view jumps and the outline stays still until the next touch.
  const sketchSince = useSketchSince({
    on: trailOn, kv, board: newsBoard, blocked: past.open || nav.presenting, doc: () => store.current.doc,
    inView: (frame) => {
      const b = store.current.bounds(frame), s = stageRef.current, v = vpRef.current, w = s?.clientWidth ?? 0, hh = s?.clientHeight ?? 0;
      return !!b && w > 0 && hh > 0 && b.x < v.x + w / v.zoom && b.x + b.w > v.x && b.y < v.y + hh / v.zoom && b.y + b.h > v.y;
    },
    watch: [vp, store.current.doc],
  });
  // Since you last looked (useBoardSince.tsx): what teammates did on the team's own board while the person was away.
  const boardSince = useBoardSince({
    board: team ? newsBoard : null, me, kv, stand: { shapes: rs.entries, notes: fs.entries, timeline: past.timeline },
    whole: (fs.status === "live" || fs.status === "offline" || !!feedback.error) && !past.reading, blocked: past.open || nav.presenting,
    ...namesHere({ names: chat.names, peers: rs.peers, notes: fs.entries, scope: room?.scope, request }),
    layout: () => ({ doc: store.current.doc, tree: store.current.tree, bounds: (id) => store.current.bounds(id), frameName: (id) => frameTitle(store.current.doc.get(id), frameName(id)) }),
    show: (b) => { const s = stageRef.current, width = s?.clientWidth ?? 0, height = s?.clientHeight ?? 0; if (width && height) easeTo(fitViewport(b, { width, height, pad: 96, zoomMin: ZOOM_MIN, zoomMax: 1 })); },
    halo: (ids) => halo(ids, true), say, read: (thread) => asks?.open(thread), back: () => canvasRef.current?.focus({ preventScroll: true }),
  });
  const haloStop = useRef<() => void>(() => {});
  const showSince = () => {
    const shown = sketchSince.current();
    if (!shown) return;
    const b = store.current.bounds(shown.frame), s = stageRef.current, w = s?.clientWidth ?? 0, hh = s?.clientHeight ?? 0;
    if (!b || !w || !hh) return;
    easeTo(fitViewport(b, { width: w, height: hh, pad: 64, zoomMin: ZOOM_MIN, zoomMax: 1 }));
    const still = reducedMotion();
    haloStop.current();
    haloStop.current = still ? clearOnNextTouch(() => halo([], true)) : () => {};
    halo(shown.since.halo as ShapeId[], still);
    say(`${shown.text}. ${sinceSpoken(shown.since.changes)}`);
    sketchSince.seen();
    canvasRef.current?.focus({ preventScroll: true });
  };
  // A question from Builder (askLink.ts) is in the comments, not the board's history: its own Undo takes it back.
  const undoArrival = () => { const was = landed; setLanded(null); if (was?.undo) { was.undo(); return; } travel("undo"); was?.undone?.(); };
  /** Open the app a hand-off came from, where it came from (only the view params the sender gave for that). */
  const openBack = async (back: Back) => {
    // Leave as one motion (Labs, Trail; trailArrive.ts): the send-off on the press, and the board's name for the arrival there.
    const leaving = trailRef.current ? trailSendOff(back.app) : null;
    const params = trailRef.current ? withTrailFrom(back.params, "canvas", placeName()) : back.params;
    const sent = await sendTo(back.app, params, { request: (m, path) => mini.request(m, path), openView: (o) => mini.ui.openView(o as Parameters<typeof mini.ui.openView>[0]) });
    if (!sent.ok) { leaving?.cancel(); setToast(sent.message); }
  };
  // Make an app from this, Start a session about this: the words of the selected frame or shapes, in reading order, go to
  // Builder's prompt box or to a new session in Creative, for the person to read there and start. The way back is a link to
  // the selection. Nothing is made or added until they press the button in the other app.
  // Talk over the differences (Labs, talkOver.ts): `talk` names one frame made into an app, to review with its differences as cards.
  // Where this frame went (Labs, FrameWhereMark.tsx): `talk.open` opens the frame's talk adding nothing; `again` sends one frame for
  // review again with the key it went with before, so Creative opens that review (a key it cannot find starts a new one).
  const sendSelection = async (to: "builder" | "creative", talk?: { frame: ShapeId; cards: readonly TalkCard[]; open?: true }, again?: ShapeId) => {
    const current = readableCopyTarget();
    if (!current?.()) return;
    const sel = talk ? [talk.frame] : again ? [again] : selRef.current;
    if (!sel.length) return;
    const layout = store.current;
    const outline = selectionOutline({ doc: layout.doc, tree: layout.tree, bounds: (id) => layout.bounds(id) }, sel, frameName);
    if (!outline) { setToast("Select a frame or shapes with words on them, then try again."); return; }
    // Leave as one motion (Labs, Trail; trailArrive.ts): the send-off around what is sent, where it is drawn, at the press.
    const leaving = trailRef.current ? trailSendOff(to, { rect: arrivedOnScreen(sel, (id) => layout.bounds(id as ShapeId), shownRef.current, stageRef.current?.getBoundingClientRect() ?? null) }) : null;
    const [one] = sel;
    const onlyFrame = sel.length === 1 && one !== undefined && layout.doc.get(one)?.kind === "frame";
    const link = linkParams(onlyFrame && one !== undefined ? [one] : sel, copyBoard);
    const back: CanvasBack | null = link?.go ? { go: link.go, ...(link.board ? { board: link.board } : {}) } : null;
    // Make an app from a sketch (Trail, Labs; sketchToApp.ts): one frame drawn as a screen also sends its parts in page order,
    // to Builder to make, or to Creative to review before it is built.
    const screen = trailRef.current ? selectionScreen({ doc: layout.doc, tree: layout.tree, bounds: (id) => layout.bounds(id) }, sel) : null;
    // The review follows the sketch into the app (Labs, sketchReview.ts): a sketch reviewed in Creative carries a key there, and
    // the same frame made into an app carries that key on, so Creative's review becomes the app's.
    const reviewed = !talk && screen?.length && onlyFrame && one !== undefined ? { board: boardKey(roomRef.current), frame: one } : null;
    // The review travels with the board (sketchReview.ts): the key the frame carries on the board wins over this device's record.
    const reviewRoom = roomRef.current, fresh = to === "creative" && !again;
    const sketchKey = !reviewed ? null : fresh ? newSketchKey() : (await sketchReviewIn(kvApi(), reviewed.board, reviewed.frame, frameReviewKey(layout.doc.get(reviewed.frame)))) ?? (again ? newSketchKey() : null);
    // Pick the talk up again (Labs, talkAgain.ts): a frame talked over before carries its talk's key, so Creative opens that session.
    // The talk travels with the board: the key the frame carries on the board wins over this device's record.
    const talkRoom = roomRef.current;
    const talkAgain = talk ? await talkAgainIn(kvApi(), boardKey(talkRoom), talk.frame, talk.cards, undefined, talk.open, frameTalkKey(layout.doc.get(talk.frame))) : null;
    const made = to === "builder" ? toBuilder(outline, handoffId(), Date.now(), back, screen, sketchKey)
      : talk ? toCreativeTalk(outline, handoffId(), Date.now(), back, screen, talk.cards, talkAgain?.mark) : toCreative(outline, handoffId(), Date.now(), back, screen, sketchKey);
    const params = trailRef.current ? withTrail(made, await trailOfSelection(sel)) : made;
    if (!current()) { leaving?.cancel(); return; }
    const sent = await sendTo(to, params, {
      request: (m, path) => mini.request(m, path),
      // Both the local Trail read and the catalogue can finish after a different board opens.
      openView: o => { if (current()) mini.ui.openView(o as Parameters<typeof mini.ui.openView>[0]); },
    });
    if (!sent.ok) leaving?.cancel();
    if (current() && !sent.ok) setToast(sent.message);
    if (sent.ok && to === "creative" && reviewed?.board && sketchKey) {
      void keepSketchReviewIn(kvApi(), { board: reviewed.board, frame: reviewed.frame, sketchKey, at: Date.now(), title: outline.title });
      // And on the frame, for every device on the board: a fresh send's key over any other, else only where the frame has none.
      if (roomRef.current === reviewRoom) void markReviewInRoom(reviewRoom, reviewed.frame, sketchKey, { replace: fresh });
    }
    // Every step has its moment (Labs, sketchSent.ts): when this device sent a frame drawn as a screen to Builder, for its story.
    if (sent.ok && to === "builder" && reviewed?.board) void keepSketchSentIn(kvApi(), { board: reviewed.board, frame: reviewed.frame, at: Date.now() });
    if (sent.ok && talkAgain) { void talkAgain.keep(); if (talk && roomRef.current === talkRoom) void markTalkInRoom(talkRoom, talk.frame, talkAgain.mark.key); }
  };
  // Send to… (share.text, or share.url for a link's card): the selection's words as a list, without their source lines (Write up as a note
  // and Ask the Agent carry those), to an app the person picks in the shell's chooser. The way back is a link to the shapes.
  const sendShare = async () => {
    const current = readableCopyTarget(), sel = selRef.current;
    if (!current?.() || !sel.length) return;
    const link = linkParams(sel, copyBoard);
    // "From Notes · 24 December 2026" says where the shapes came from, not what they say.
    const share = shareOf(readWords(sel.filter((id) => !isSourceLine(store.current.doc.get(id))), WORDS_MAX.note, { plain: true }), link?.go ? { go: link.go, ...(link.board ? { board: link.board } : {}) } : null);
    if (!share) { setToast("Select a frame or shapes with words on them, then try again."); return; }
    try { await mini.intents.send({ ...share, choose: true }); } catch (e) { if (current()) setToast(`It could not be sent: ${e instanceof Error ? e.message : String(e)}`); }
  };
  /** Trail (Labs): the path the selected shapes came by, when they (or a frame they sit in) arrived from another app. */
  const trailOfSelection = async (sel: readonly ShapeId[]): Promise<TrailStop[]> => {
    const k = kvApi();
    if (!k) return [];
    const doc = store.current.doc, chain = new Set<string>();
    for (const id of sel) {
      let at: ParentId | undefined = id;
      for (let hops = 0; at && at !== "root" && !chain.has(at) && hops < 64; hops++) { chain.add(at); at = doc.get(at)?.parent.id; }
    }
    try { return selectionTrail(readBook(await k.get(TRAIL_BOOK_KEY)), boardKey(roomRef.current), chain); } catch { return []; }
  };
  /** Trail (Labs): open one earlier stop again, by that app's own way back. */
  const openStop = async (stop: TrailStop) => {
    if (!stop.back) return;
    const leaving = trailRef.current ? trailSendOff(stop.from) : null;
    const params = trailRef.current ? withTrailFrom(stop.back, "canvas", placeName()) : stop.back;
    const sent = await sendTo(stop.from, params, { request: (m, path) => mini.request(m, path), openView: (o) => mini.ui.openView(o as Parameters<typeof mini.ui.openView>[0]) });
    if (!sent.ok) { leaving?.cancel(); setToast(sent.message); }
  };
  // The board's words leave with their sources (boardWords.ts): to the Agent's panel, where the person writes the question, or as a note
  // they look over first (WriteUpDialog.tsx). The board is only read. With no scope, the selection, else the whole board.
  const wordsBoard = (): WordsBoard => {
    const layout = store.current;
    // The nodes of a map from Reader's Study go back to their pages too (studyArrival.ts).
    const study = new Map(studyWays(studyBook, boardKey(roomRef.current), layout.doc, [...layout.doc.keys()], Infinity).map((w) => [w.shape, { kind: "document" as const, path: w.path, page: w.page }]));
    return { doc: layout.doc, tree: layout.tree, bounds: (id) => layout.bounds(id), sourceOf: (id) => sources.current?.of(id) ?? study.get(id) ?? null, frameName };
  };
  const readWords = (ids: readonly ShapeId[], max: number, o: { title?: string; plain?: boolean } = {}) => boardWords(wordsBoard(), ids, { max, ...o });
  const askAgent = async () => {
    const current = readableCopyTarget();
    if (!current?.()) return;
    const words = readWords(selRef.current, WORDS_MAX.agent);
    if (!words) { setToast("Select a frame or shapes with words on them, then try again."); return; }
    const ask = askParams(words, boards.title || boardPlace(roomRef.current?.scope, copyBoard));
    const sent = await sendTo("agent", ask.params, {
      request: (m, path) => mini.request(m, path),
      openView: (o) => { if (current()) mini.ui.openView(o as Parameters<typeof mini.ui.openView>[0]); },
    }, AGENT_PANEL);
    if (current() && (!sent.ok || ask.left)) setToast(sent.ok ? ask.left : sent.message);
  };
  const writing = useWriteUp({
    request: (m, path) => mini.request(m, path), openView: (o) => mini.ui.openView(o as Parameters<typeof mini.ui.openView>[0]),
    team: () => { try { return collabApi()?.scope().kind !== "personal"; } catch { return false; } }, workspace: () => mini.context?.workspace, explain,
  });
  const writeUpNote = (scope?: ExportScope) => {
    const r = roomRef.current;
    if (!readableCopyTarget()?.() || !r) return;
    const { doc, tree } = store.current, sel = selRef.current, whole = scope ? scope.kind === "board" : !sel.length;
    const ids = whole ? scopeIds(doc, tree, { kind: "board" }) : scope?.kind === "frame" ? [scope.id] : [...(scope?.kind === "selection" ? scope.ids : sel)];
    const board = wordsBoard(), workspace = placeOf(contextNow())?.workspace ?? null, own = teamBoardTitle() ?? boards.title;
    const draft = writeUp(board, ids, { ...(whole ? { title: own || placeName(), named: !!own } : {}), ...(running?.shown && marks ? { votes: new Map(marks.map((m) => [m.id, m.count])) } : {}) });
    if (!draft) { setToast(whole ? "There are no words on this board yet." : "Select a frame or shapes with words on them, then try again."); return; }
    const on = { board: copyBoard, title: boardTitle({ board: copyBoard, own, label: r.scope.label, workspace }) };
    // More shapes than a link points to: the way back is the board.
    const part = whole ? null : planWork(board, ids, on), plan = part?.ok ? part : planWork(board, null, on);
    if (plan.ok) writing.open({ draft, board: on.title, back: plan.back });
  };
  const wordsRef = useRef({ askAgent, writeUpNote });
  wordsRef.current = { askAgent, writeUpNote };
  // Add to a task… (addWork.ts): the selected shapes, or the whole board, as linked work on a task. Board opens with a title and
  // the way back here; the person picks the task there, and nothing is written until they do.
  const addToTask = async (what: "selection" | "board") => {
    const current = readableCopyTarget(), r = roomRef.current;
    if (!current?.() || !r) return;
    const layout = store.current, workspace = placeOf(contextNow())?.workspace ?? null;
    if (onlyHere(copyBoard, workspace)) { setToast(ONLY_HERE); return; }
    const plan = planWork({ doc: layout.doc, tree: layout.tree, bounds: (id) => layout.bounds(id), frameName }, what === "board" ? null : selRef.current,
      { board: copyBoard, title: boardTitle({ board: copyBoard, own: boards.title, label: r.scope.label, workspace }) });
    if (!plan.ok) { setToast(plan.message); return; }
    const sent = await openApp(BOARD_APP, addWork(plan.title, plan.back, handoffId(), Date.now()), {
      request: (m, path) => mini.request(m, path),
      openView: (o) => { if (current()) mini.ui.openView(o as Parameters<typeof mini.ui.openView>[0]); },
    });
    if (!sent.ok && current()) setToast(sent.message);
  };
  const addWorkRef = useRef(addToTask);
  addWorkRef.current = addToTask;
  const sendRef = useRef(sendSelection);
  sendRef.current = sendSelection;
  const shareRef = useRef(sendShare);
  shareRef.current = sendShare;
  useEffect(() => {
    const can = (ctx: CommandContext) => !ctx.presenting && ctx.selection.length > 0;
    const undo = [
      commands.register({ id: "handoff.builder", label: "Make an app from this", keywords: ["builder", "app", "build", "make"], enabled: can, run: () => void sendRef.current("builder") }),
      commands.register({ id: "handoff.creative", label: "Start a session about this", keywords: ["creative", "session", "brainstorm", "vote", "workshop"], enabled: can, run: () => void sendRef.current("creative") }),
      commands.register({ id: "handoff.share", label: "Send to…", keywords: ["share", "send", "note", "task", "agent", "selection"], enabled: can, run: () => void shareRef.current() }),
      commands.register({ id: "handoff.agent", label: "Ask the Agent about this", keywords: ["ai", "question", "explain", "chat", "sources"], enabled: can, run: () => void wordsRef.current.askAgent() }),
      commands.register({ id: "handoff.notes", label: WRITE_UP_LABEL, keywords: ["export", "save to notes", "markdown", "sources", "outline", "summary"], enabled: (ctx) => !ctx.presenting && ctx.doc.size > 0, run: () => wordsRef.current.writeUpNote() }),
      commands.register({ id: "work.selection", label: ADD_WORK_LABEL, keywords: ["board", "link", "linked work", "selection"], enabled: (ctx) => can(ctx) && mayWriteHere(mini), run: () => void addWorkRef.current("selection") }),
      commands.register({ id: "work.board", label: ADD_BOARD_LABEL, keywords: ["whole", "link", "linked work"], enabled: (ctx) => !ctx.presenting && mayWriteHere(mini), run: () => void addWorkRef.current("board") }),
    ];
    return () => { for (const u of undo) u(); };
  }, []);

  // The words of a shape on both sides of a seam (seamWords.ts, labs). A paste or drop the field of the shape being edited
  // takes gets a landing token, and a copy or drag of one selection out of it (not a cut) a source token; both are followed
  // through every change to that shape's words this pane sees. Only the tokens reach the shell. Undo and Take the change
  // run only on the person's press in the seam's ledger, change the words in the field while the shape is being edited (and
  // on the board as one step of its Undo when the field closes), or as one step of the board's Undo otherwise, and only
  // while what landed is still there as it landed.
  const wordsField = (id: string): HTMLElement | null => {
    const m = mode.current;
    return m.kind === "editingText" && m.id === id ? document.querySelector<HTMLElement>(".text-edit") : null;
  };
  /** The words of shape `id` now: in its field while it is being edited, else on the board; undefined when it is not there. */
  const wordsNow = (id: string): string | undefined => {
    const field = wordsField(id);
    if (field) return typedIn(field);
    const s = store.current.doc.get(id as ShapeId);
    return s && isKnown(s) ? s.text ?? "" : undefined;
  };
  const openBoard = (): string | null => {
    const r = roomRef.current;
    return r && r.status !== "loading" && r.status !== "closed" ? boardKey(r) : null;
  };
  useEffect(() => landWords((e) => {
    const field = e.target instanceof Element ? e.target.closest<HTMLElement>(".text-edit") : null;
    const m = mode.current, r = roomRef.current, board = openBoard();
    if (!field || m.kind !== "editingText" || !r || r.readOnly || !board) return null;
    const id = m.id, before = typedIn(field);
    return () => {
      const now = mode.current;
      if (!field.isConnected || now.kind !== "editingText" || now.id !== id || openBoard() !== board) return null;
      return wordsFollow.current?.land(board, id, before, typedIn(field)) ?? null;
    };
  }), [copyBoard]);
  useEffect(() => sourceSeams((how) => {
    const m = mode.current, field = document.activeElement?.closest<HTMLElement>(".text-edit"), board = openBoard(), picked = field && pickedOf(field);
    if (how === "cut" || m.kind !== "editingText" || !board || !field || !picked) return null;
    return wordsFollow.current?.source(board, m.id, typedIn(field), picked.from, picked.to) ?? null;
  }), [copyBoard]);
  // Follow every change to a followed shape's words: typing in its field, a commit, the board's Undo, a collaborator's edit.
  useEffect(() => {
    const f = wordsFollow.current, board = openBoard();
    if (!f || !board) return;
    for (const id of f.shapes(board)) { const now = wordsNow(id); if (now !== undefined) f.sync(board, id, now); }
  }, [rs.entries, draft, editing, room]);
  /** Put `text` as the words of shape `id`, which is not being edited, as one step of the board's Undo, the way finishing typing does. */
  const putWords = (id: ShapeId, text: string): boolean => {
    const s = store.current.doc.get(id);
    if (!s || !isKnown(s)) return false;
    const mindOps = mind.text(id, text);
    if (mindOps) return mindOps.length ? commit(mindOps) : true;
    if (s.kind === "text" && !text.trim()) return commit(removeOps(store.current.doc, store.current.tree, [id]));
    const lines = text.split("\n").length;
    return commit([{ op: "update", id, patch: s.kind === "text" ? { text, h: Math.max(s.h, Math.ceil(lines * textPx(s) * 1.3) + 8) } : { text } }]);
  };
  /** Take landing `token` back out (`put` null) or swap it for `put`, on the person's press in the seam's ledger. */
  const swapWords = async (token: unknown, put: string | null): Promise<SeamAnswer> => {
    const f = wordsFollow.current, l = f?.landing(token);
    if (!f || !l || typeof token !== "string") return { ok: false, reason: "Canvas no longer knows where that went." };
    const r = roomRef.current, board = openBoard();
    const words = board === l.board ? wordsNow(l.id) : undefined;
    if (board === l.board && words !== undefined) f.sync(l.board, l.id, words);
    const now: WordsBoardNow = { board, team: !!r && r.scope.kind !== "personal", readOnly: !r || r.readOnly, past: past.open, words };
    const no = wordsRefusal(l, now, put !== null);
    if (no || words === undefined) return { ok: false, reason: no ?? "That shape is no longer on the board." };
    const next = wordsSwap(l, words, put ?? l.replaced);
    if (next === null) return { ok: false, reason: "It was changed since, so Canvas left it as it is." };
    if (next.length > MAX_TEXT) return { ok: false, reason: "That change is longer than a shape holds." };
    const field = wordsField(l.id);
    if (field) { if (field instanceof HTMLTextAreaElement) field.value = next; setDraft(next); }
    else if (!putWords(l.id as ShapeId, next)) return { ok: false, reason: "The board did not take it." };
    if (put === null) { f.dropLanding(token); f.sync(l.board, l.id, next); }
    else f.swapped(token, next, put);
    say(put === null ? "Took that back out of the shape." : "Took the change into the shape.");
    return { ok: true };
  };
  seamUpdateActs.current = async (input) => {
    const { landing, text } = (input ?? {}) as { landing?: unknown; text?: unknown };
    if (!wordsFollow.current?.landing(landing)) return { ok: false, reason: "Canvas no longer knows where that went." };
    if (typeof text !== "string" || !text.trim() || text.length > SEAM_TAKE_MAX) return { ok: false, reason: "Canvas could not take that change." };
    return swapWords(landing, text);
  };
  seamSourceActs.current = async (input) => {
    const token = (input as { source?: unknown } | null | undefined)?.source;
    const f = wordsFollow.current, s = f?.sourceOf(token), board = openBoard();
    if (!f || !s) return { ok: false, reason: "Canvas no longer knows where that came from." };
    return f.take(token, board, board === s.board ? wordsNow(s.id) : undefined);
  };

  const versionHistoryWritable = () => {
    const history = versions.room;
    return !!history && !history.readOnly && (history.status === "live" || history.status === "offline") &&
      (vs.status === "live" || vs.status === "offline");
  };
  const draftNextVersion = (frame: ShapeId): boolean => {
    if (!room || roomRef.current !== room || room.status === "closed" || !versionHistoryWritable()) return false;
    const brief = versionBrief(store.current.doc, store.current.tree, frame, views);
    if (!brief) { setToast("This frame has no open comments for Mini to answer."); return false; }
    const epoch = boardEpoch.current;
    const started = nextVersion.start(brief, () => store.current.doc);
    // The return value only controls focus for the still-owning board and actor, not the request.
    return started && roomRef.current === room && boardEpoch.current === epoch && (room.scope.self?.id ?? "me") === me.id;
  };
  const placeNextVersion = async () => {
    const d = nextVersion.draft;
    if (d?.status !== "ready" || !room || roomRef.current !== room || room.status === "closed" || !versionHistoryWritable()) return;
    const { doc, tree } = store.current;
    const epoch = boardEpoch.current, viewport = vpRef.current, selected = selRef.current;
    const r = await nextVersion.place(d, async () => {
      const history = versions.room, comments = feedback.room, scope = room.scope.key;
      let replaced = false;
      const retire = () => { replaced = true; };
      const endHistory = history?.subscribe("replaced", retire), endComments = comments?.subscribe("replaced", retire);
      const numbered = (entry?: { seq: number; pending?: true }) => !!entry && !entry.pending && Number.isSafeInteger(entry.seq) && entry.seq > 0;
      try {
        return await placeVersion({
          doc, tree, proposal: d.proposal, me, now: Date.now(), round: roundOf(made, d.frame), count: doc.size,
          nextId: () => `${client.current.id}:${++client.current.n}` as ShapeId,
          commit: (ops) => edits.current?.commitConfirmed(ops) ?? Promise.resolve("not-started"),
          versions: history, feedback: comments,
          receiptBlocked(thread, destination) {
            if (!comments || replaced || roomRef.current !== room || boardEpoch.current !== epoch ||
                reviewRooms.current.feedback !== comments || comments.readOnly || [room, comments].some(r =>
                  r.status !== "live" || r.scope.key !== scope || !r.capabilities.canRead)) return "original";
            const placed = room.get(destination);
            if (!numbered(placed) || placed?.value.kind !== "frame") return "destination";
            // A retained thread can still receive a plain reply after its frame is removed. Links require live frames below.
            const original = comments.get(thread);
            if (!numbered(original) || original?.value.kind !== "thread" || original.value.frame !== d.frame) return "original";
            if (original.value.resolved) return "resolved";
            return undefined;
          },
          canLinkReply(revision, seq, thread) {
            if (!history || !comments || replaced || roomRef.current !== room || boardEpoch.current !== epoch ||
                reviewRooms.current.versions !== history || reviewRooms.current.feedback !== comments ||
                room.scope.kind === "personal" || [room, history, comments].some(r =>
                  r.status !== "live" || r.scope.key !== scope || r.scope.self?.id !== me.id || !r.capabilities.canRead)) return false;
            const source = room.get(revision.source), target = room.get(revision.target);
            const record = history.get(revision.version), original = comments.get(thread);
            return numbered(source) && source?.value.kind === "frame" && numbered(target) && target?.value.kind === "frame" &&
              numbered(record) && record?.seq === seq && record.by === me.id && record.value.of === revision.source &&
              record.value.frame === revision.target && record.value.answered.includes(thread) &&
              numbered(original) && original?.value.kind === "thread" && original.value.frame === revision.source;
          },
        });
      } finally { endHistory?.(); endComments?.(); }
    });
    if (!r || roomRef.current !== room || boardEpoch.current !== epoch) return;
    // A confirmed placement need not take the person away from what they did while its receipts were pending.
    if ("frame" in r && store.current.doc.get(r.frame)?.kind === "frame" &&
        vpRef.current === viewport && selRef.current === selected && mode.current.kind === "idle") showFrame(r.frame);
    if (r.problem) setToast(r.problem);
  };
  const nextVersionPanel = (frame: ShapeId) => {
    if (!reviewMod) return null;
    const { doc, tree } = store.current;
    const here = nextVersion.draft?.frame === frame ? nextVersion.draft : null;
    const other = !here && nextVersion.draft?.status !== "problem" ? nextVersion.draft : null;
    const removed = other?.status === "ready" && !nextVersion.placing && doc.get(other.frame)?.kind !== "frame" ? other : null;
    const discardRemoved = removed ? () => {
      if (!room || roomRef.current !== room || !room.capabilities.canRead ||
          (room.status !== "live" && room.status !== "offline") || store.current.doc.get(removed.frame)?.kind === "frame") return;
      nextVersion.discardReviewed(removed);
    } : undefined;
    const prior = made.get(frame);
    const ready = here?.status === "ready" ? here.proposal : null;
    const text = new Map(views.map((v) => [v.id, v.value.text]));
    return (
      <reviewMod.NextVersion frame={frame} label={frameLabel({ text: textOf(doc.get(frame)) })} open={roundComments(views, frame).length}
        chain={lineage(made, frame).map((id) => ({ id, label: frameLabel({ text: textOf(doc.get(id)) }), exists: doc.get(id)?.kind === "frame" }))}
        draft={here} busyElsewhere={!!other} onDiscardRemovedDraft={discardRemoved}
        blocked={readOnly ? "Your access to this canvas is view only, so Mini cannot add a version to it."
          : !feedback.room || fs.readOnly ? "Comments are not open on this board yet."
          : !versionHistoryWritable() ? "Version history needs to be available before Mini can add a version." : null}
        historyError={versions.error} onRetryHistory={versions.retry}
        compare={ready ? compareProposal(doc, tree, ready) : prior ? compareVersion(doc, tree, prior) : null}
        answers={ready ? ready.answers.map((a) => ({ comment: text.get(a.thread) ?? "", done: a.done, note: a.note })) : []}
        placing={nextVersion.placing} onDraft={() => draftNextVersion(frame)} onPlace={() => void placeNextVersion()} onDiscard={nextVersion.discard} onShow={showFrame} />
    );
  };
  const queueScope = room && reviewIdentity(room.scope);
  const queueEpoch = boardEpoch.current, queueComments = feedback.room;
  const pinnedCommentCurrent = (shape: ShapeId, frame: ShapeId) => {
    if (!room || !queueComments || roomRef.current !== room || boardEpoch.current !== queueEpoch ||
        reviewRooms.current.feedback !== queueComments || queueComments.readOnly ||
        (room.scope.self?.id ?? "me") !== me.id || (queueComments.scope.self?.id ?? "me") !== me.id ||
        selRef.current.length !== 1 || selRef.current[0] !== shape) return false;
    const { doc, tree } = store.current;
    return doc.has(shape) && frameOf(doc, tree, shape) === frame;
  };
  const reviewQueueCurrent = () => !!queueScope && !!collab && !!room && !!queueComments &&
    roomBoard === copyBoard && !ownBoard && roomRef.current === room && reviewRooms.current.feedback === queueComments &&
    boardEpoch.current === queueEpoch && room.name === (copyBoard ?? CANVAS_ROOM) && queueComments.name === besideBoard(FEEDBACK_ROOM, room.name) &&
    room.status === "live" && queueComments.status === "live" && room.capabilities.canRead && queueComments.capabilities.canRead &&
    reviewIdentity(room.scope) === queueScope && reviewIdentity(queueComments.scope) === queueScope && reviewIdentity(collab.scope()) === queueScope;
  // These are the person's own words, which are nowhere else: they stay to be copied by somebody who was taken off the board.
  const textConflicts = room && roomRef.current === room &&
    (room.capabilities.canRead ? rs.status === "live" || rs.status === "offline" : rs.status === "access-removed")
    ? conflictingTexts.filter(copy => copy.room === room && copy.epoch === boardEpoch.current).map(copy => ({
      id: copy.id, text: copy.text, reason: copy.reason,
      dismiss: () => setConflictingTexts(current => current.filter(item => item !== copy)),
    })) : [];
  /** The shape whose row in Layers is pointed at, or has the keyboard: outlined on the board as if the pointer were on it. */
  const pointAt = (id: ShapeId | null) => { if (setShapeUnder(mode, id)) invalidate(); };
  const layerEpoch = boardEpoch.current;
  const selectLayer = (id: ShapeId, additive: boolean) => {
    if (!room || roomRef.current !== room || boardEpoch.current !== layerEpoch ||
        !room.capabilities.canRead || (room.status !== "live" && room.status !== "offline")) return;
    const doc = store.current.doc;
    if (!doc.has(id)) return;
    // The replica can remove a selected shape before the surviving Layers row repaints.
    const selected = selRef.current.filter(shape => doc.has(shape));
    setSelection(!additive ? [id] : selected.includes(id) ? selected.filter(shape => shape !== id) : [...selected, id]);
  };
  // The film (useFilm.tsx): the board an agent draws on explains itself, and what is typed there goes to that agent.
  const pickedCard = selection.length === 1 ? selection[0] : null;
  const cardTitle = (id: ShapeId) => { const s = store.current.doc.get(id); return cardOf(s)?.title ?? (textOf(s)?.split("\n")[0] || undefined); };
  const filmBlocked = !room || nav.presenting || past.open || rs.status === "loading" || !!focused || !!cardOpen, chatBoardOn = isChatBoard(copyBoard) ? copyBoard : null;
  const boardId = () => `board.${nextId().replace(/[^A-Za-z0-9._:-]/g, "_")}`;
  // Running that agent from here: pause, stop, its question, and what is given to a card (useRun.tsx).
  const shellAsk = useMemo(() => askShell(), []);
  wayRun.current = liveboard.film?.active ? liveboard.film.task : null;
  const runView = useRun({
    film: liveboard.film, board: chatBoardOn, blocked: filmBlocked, stage: stageRef, vp, bounds: (id) => store.current.bounds(id), title: cardTitle, picked: pickedCard, path: (id) => store.current.path(id), ...(past.available ? { lookBack: past.show } : {}),
    call: (action, input) => mini.call(action, input), shell: shellAsk, newId: boardId, leave: () => canvasRef.current?.focus({ preventScroll: true }),
    // In the sidebar's panel, so that the board stays in view.
    openChat: (conversationId) => {
      void sendTo("agent", { conversationId }, { request: (m, p) => mini.request(m, p), openView: (o) => mini.ui.openView(o as never) }, { view: "panel", slot: "sidebar-panel" }).then((r) => {
        if (!r.ok) setToast(r.message);
      });
    },
  });
  const filmView = useFilm({
    run: runView,
    film: liveboard.film, board: chatBoardOn, blocked: filmBlocked,
    stage: stageRef, canvas: canvasRef, bounds: (id) => store.current.bounds(id), has: (id) => store.current.doc.has(id),
    vp, busy: () => mode.current.kind !== "idle" || !!editing || !!following, editing: !!editing || !!following,
    easeTo, zoom: { min: ZOOM_MIN, max: ZOOM_MAX }, look: focusLook, invalidate,
    palette: () => palette.current ?? (stageRef.current ? readPalette(stageRef.current) : null),
    picked: pickedCard, unpick: () => setSelection([]), title: cardTitle,
    call: (action, input) => mini.call(action, input), kv, newId: boardId,
  });
  // Boards in and out as files (bring/useBoardFiles.tsx).
  const filesReady = !!room && roomBoard === copyBoard && rs.status !== "loading";
  const boardFiles = useBoardFiles({
    kv: kvApi, board: filesReady ? ownBoard ?? `${room.scope.key}|${copyBoard ?? ""}` : null, own: ownBoard, shared: team && !ownBoard, editable: filesReady && !readOnly, hidden: past.open || !!nav.presenting, canMake: boards.can,
    title: () => boards.title || boardPlace(roomRef.current?.scope, copyBoard) || "Board", layout: () => store.current, nextId, commit: (ops) => edits.current?.commitConfirmed(ops) ?? Promise.resolve("not-started"),
    lay: boards.lay, remove: boards.remove, offerUndo: boards.offerUndo, show: (ids) => { const bounds = boundsOfAll(store.current, ids); if (bounds) showArrival({ top: ids, bounds }); }, say: sayDone, explain, palette: () => palette.current ?? (stageRef.current ? readPalette(stageRef.current) : null),
  });
  const dropping = useBoardDrops({
    putPictures: (files, at) => { void putPictures.current(files, at); }, putBoard: (file) => boardFiles.open?.([file]),
    stage: stageRef, viewport: () => vpRef.current, running: runView.live, say: sayDone,
    ready: () => !!room && roomBoard === copyBoard && rs.status !== "loading" && !readOnly && !past.open && !nav.presenting && mode.current.kind === "idle",
    put: (dropped, at) => {
      if ("links" in dropped) { putLinks(dropped.links, at, false); return; }
      const made = wordsCard(dropped.words, dropped.source, DEFAULT_FILL.sticky);
      if (made === "long") { setToast(`Text is at most ${MAX_TEXT} characters. Drop it in parts.`); return; }
      putDown(made, at, "What you dropped is on the board as a sticky note.");
    },
  });
  usePageDrop({
    open: !!room && roomBoard === copyBoard && rs.status !== "loading",
    state: () => ({ readOnly, past: past.open, presenting: !!nav.presenting, busy: mode.current.kind !== "idle" }),
    put: ({ pages, at }) => { putLinks(pages, pastePoint(stageRef.current, vpRef.current, at ?? null), false, !at); },
    rows: things.rowsInto, putRows: (rows, at) => things.takeRows(rows, at ? pastePoint(stageRef.current, vpRef.current, at) : null),
  });
  const boardTalk = useBoardAsk({
    on: boardTalkOn && !filmView.node && !!room && roomBoard === copyBoard && rs.status !== "loading" && !readOnly && !nav.presenting && !past.open && !cardOpen,
    board: diagramBoard(), layout: () => store.current, selection, setSelection, nextId, commit: (ops) => commit(ops), undo: () => travel("undo"), history: historyLen, place: mermaid.place, kv,
    view: () => { const v = vpRef.current, s = stageRef.current; return { x: v.x, y: v.y, w: (s?.clientWidth ?? 800) / v.zoom, h: (s?.clientHeight ?? 600) / v.zoom }; },
    fill: () => recallStickyColour() ?? "progress", complete: (req, opts) => mini.model.complete(req, opts), onSize: () => {},
  });
  // A task from a sticky, a shape or a frame, and where it stands (MakeTask.tsx): on the team's own board only.
  const tasks = useBoardTasks({
    collab, room: team && !ownBoard && roomBoard === copyBoard && rs.status !== "loading" ? room : null, doc: store.current.doc, selection, readOnly: readOnly || past.open,
    layer: taskPinsRef, stage: stageRef, vp, bounds: (id) => (store.current.hidden.has(id) ? undefined : store.current.bounds(id)), place: () => placePins(moved()), say: sayDone,
    threads: views, frameName: (id) => frameTitle(store.current.doc.get(id), frameName(id)),
    moved: (text, undo) => { setDeleted(null); setLanded({ text, sub: "On the Board", from: "canvas", icon: "kanban", at: Date.now(), undo }); },
  });
  // A meeting from Schedule has a frame here, made on the first "Open its board" (MeetingBoard.tsx): on the place's own board only.
  const meetings = useMeetingBoard({
    collab, kv, room: !copyBoard && roomBoard === copyBoard && rs.status !== "loading" ? room : null, asked: meetingAsked, elsewhere: !!copyBoard, home: () => { past.close(); setCopyBoard(null); },
    layout: () => store.current, doc: store.current.doc, selection, readOnly, hidden: nav.presenting || past.open, layer: meetingPinsRef, stage: stageRef, vp, place: () => placePins(moved()), say: sayDone, announce: say,
    blocked: () => {
      if (mode.current.kind === "editingText" && editing) finishText(editing, draft);
      return past.isOpen() ? "Canvas is showing an earlier version of this board. Close Board history" : nav.presenting ? "Canvas is presenting this board. Stop presenting"
        : mode.current.kind !== "idle" ? "Finish what you are doing on the board" : null;
    },
    fits, middle: viewMiddle, nextId,
    commit: async (ops) => { travelled.current = null; const saving = edits.current?.commitConfirmed(ops); arriveLanding.current = !!saving; return (await saving) ?? "not-started"; },
    show: (frame, start) => {
      const s = stageRef.current, see = meetingView(store.current, frame, { w: s?.clientWidth ?? 0, h: s?.clientHeight ?? 0, zoomMin: ZOOM_MIN }, start);
      setTool("select"); setSelection([see.type ?? frame]);
      if (see.vp) easeTo(see.vp);
      if (see.type) dispatch({ type: "edit", id: see.type });
    },
    landed: (text, sub) => { setDeleted(null); setLanded({ text, sub, from: "canvas", icon: "cal", at: Date.now() }); },
  });
  // Where a frame stands (FrameState.tsx): on the team's boards and on a person's own first one, not on a copy or a chat's board.
  const nameWide = (text: string) => (measureFor(fontOf(canvasRef.current))(text) * FRAME_LABEL.size) / TEXT_SIZE;
  const tallied = useMemo(() => (talliesRef.current ? talliesOf(currentDoc) : null), [currentDoc, talliesRef.current]);
  const checked = useMemo(() => checkedIn(currentDoc), [currentDoc]);
  const stands = useFrameStates({
    collab, room: !ownBoard && roomBoard === copyBoard && rs.status !== "loading" ? room : null, layout: () => store.current, doc: currentDoc, selection, readOnly, hidden: nav.presenting || past.open, naming: editing,
    layer: statePinsRef, stage: stageRef, vp, place: () => placePins(moved()), marked: markedRef, repaint: () => invalidate(),
    width: nameWide, after: (id) => {
      const t = tallied?.get(id), counted = t ? tallyWidth(t, (nameWide(String(t.total)) * TALLY_SIZE) / FRAME_LABEL.size) : 0, c = checked.get(id), f = currentDoc.get(id);
      return counted + (c && isBox(f) ? checkedWidth(f.w * vp.zoom, (nameWide(checkedWords(c)) * CHECKED_SIZE) / FRAME_LABEL.size, counted) : 0);
    },
    nameOf: (id) => frameTitle(store.current.doc.get(id), frameName(id)), say: (text) => sayDone(text, false), did: frameDid,
    landed: (text, icon, undo, more) => {
      const put = (m?: LandedMore) => ({ text, sub: m?.sub ?? "", from: "canvas" as const, icon, undo, ...(m?.open ? { open: { label: m.open.label, act: () => { setLanded(null); m.open?.act(); } } } : {}) });
      const first = { ...put(more), at: Date.now() };
      setDeleted(null); setLanded(first);
      return (m) => setLanded((l) => (l === first ? { ...first, ...put(m) } : l));
    },
    // Asking teammates to look at a frame, on the boards of a team (useFrameLooks.tsx).
    ...(team && !ownBoard ? { looks: {
      chat, asks, board: teamBoardTitle() ?? room?.scope.label.project ?? room?.scope.label.workspace ?? "team", where: room?.scope.label.project ?? room?.scope.label.workspace ?? "this workspace", arrival,
      comments: (id: ShapeId) => openTally.get(id)?.open ?? 0, openComments: (id: ShapeId) => { showFrame(id); setFeedbackOpen(true); }, tell: (text: string) => sayDone(text, true),
    } } : {}),
    taskStep: (id) => tasks.step(id),
    go: (id) => { const b = store.current.bounds(id), s = stageRef.current; if (b && s?.clientWidth && s.clientHeight) easeTo(viewToShow(b, s.clientWidth, s.clientHeight, vpRef.current, ZOOM_MIN, ZOOM_MAX), { ms: COMMENT_GLIDE_MS }); },
    openList: () => { setSelection([]); setFeedbackOpen(true); }, focus: () => canvasRef.current?.focus({ preventScroll: true }),
  });
  // What came of this board (useOutcomes.tsx): those tasks, the questions asked in comments and the loose ends, in one list.
  const outcomes = useOutcomes({
    scope: team && !copyBoard && roomBoard === copyBoard && rs.status !== "loading" && rs.status !== "closed" && rs.status !== "access-removed" ? room?.scope : undefined, open: outcomesOpen, setOpen: setOutcomesOpen,
    tasks, doc: store.current.doc, dots: voteCounts, frames: stands.shown, asks, say: sayDone, has: (id) => store.current.doc.has(id), views, comments: { status: fs.status, error: feedback.error, retry: feedback.retry }, workshop: ws.entries,
    me: me.id, readOnly, online: rs.status === "live", chat,
    show: showFrame, hidden: (id) => store.current.hidden.has(id), toast: setToast, focusBoard: () => canvasRef.current?.focus({ preventScroll: true }), openWorkshop: () => setWorkshopOpen(true), openChat: () => setChatOpen(true),
  });
  // A timeline: a frame whose things are dated by where they stand (TimelinePanels.tsx).
  const timelines = useTimelines({
    layout: () => store.current, doc: store.current.doc, selection, readOnly: readOnly || !room || rs.status === "loading", hidden: nav.presenting || past.open, stage: stageRef, vp, zoomMin: ZOOM_MIN, idle: () => mode.current.kind === "idle",
    middle: viewMiddle, nextId, fits, commit: (ops) => commit(ops), glide: (ids) => glide(ids), arrive, select: (ids) => { setTool("select"); setSelection(ids); }, easeTo: (v) => easeTo(v),
    name: (id) => nameIn(id, store.current.doc), tell: sayEdit, toast: setToast, invalidate, focus: () => canvasRef.current?.focus({ preventScroll: true }),
  });
  timelineRef.current = timelines;
  // Time on the person's own Schedule for a shape (Labs, PlanTime.tsx): on any board, and nothing of it is written there. On the
  // team's own board an event for everyone too, unless the frame was made for a meeting and so has its event.
  const plan = usePlanTime({
    kv, board: copyBoard, ready: !!room && roomBoard === copyBoard && rs.status !== "loading", place: () => placeOf(contextNow()), doc: store.current.doc, selection, hidden: nav.presenting || past.open,
    frameName, tasks: tasks.marked, made: new Set(madeHere?.map((m) => m.frame)), layer: planPinsRef, stage: stageRef, vp, bounds: (id) => (store.current.hidden.has(id) ? undefined : store.current.bounds(id)),
    team: team && !copyBoard, canAdd: !readOnly, meetings: meetings.frames,
    frameNotes: (id) => readWords([id], NOTES_MOST, { plain: true })?.markdown ?? "",
    placeMarks: () => placePins(moved()), say: sayDone, focus: () => canvasRef.current?.focus({ preventScroll: true }),
  });
  planTime.current = plan;
  // A frame or the whole board kept as a note or a table, in step both ways (useCopies.tsx, Labs).
  const keptBoard = room && roomBoard === copyBoard && rs.status !== "loading" && rs.status !== "closed" && rs.status !== "access-removed" ? boardKey(room) : null;
  const boardTitleNow = () => boards.title || boardPlace(roomRef.current?.scope, copyBoard) || "Board";
  const copies = useCopies({
    on: outAndBackOn, kv, board: keptBoard, workspace: workspaceNow,
    title: boardTitleNow, shared: team && !ownBoard, readOnly, hidden: past.open || nav.presenting, layout: () => store.current, selection,
    sourceOf: (id) => sources.current?.of(id) ?? null, frameName, marked: new Set((trailOn && madeHere ? madeHere : []).map((m) => m.frame)), tasked: { has: (id) => tasks.marked.has(id) || plan.under(id) > 0 },
    layer: copyPinsRef, vp, place: () => placePins(moved()), nextId, commit: (ops) => commit(ops), undo: () => travel("undo"), history: historyLen, say: sayDone,
  });
  // One of the person's notes or tables laid out on the board, and kept in step from then on (useLayOut.tsx, Labs).
  const layOut = useLayOut({
    on: outAndBackOn, kv, board: keptBoard, workspace: workspaceNow, title: boardTitleNow, several: boards.several, asked: layAsked, shared: team && !ownBoard, readOnly,
    hidden: past.open || nav.presenting, layout: () => store.current, viewMiddle, nextId, commit: (ops) => commit(ops), land: showArrival, say: sayDone,
  });
  // Open tabs, a site or a project laid out as pages in named rows (pages/useLayPages.tsx, Labs).
  const layPages = useLayPages({
    on: pages.on, kv, board: room && roomBoard === copyBoard && rs.status !== "loading" ? boardKey(room) : null, shared: team && !ownBoard, readOnly, hidden: past.open || nav.presenting, layout: () => store.current, viewMiddle, nextId, fits,
    commit: (ops) => commit(ops), mine: pages.mine, land: showArrival, glide, lay: boards.lay, say: sayDone, focus: () => canvasRef.current?.focus({ preventScroll: true }),
  });
  // A frame or the board as a picture or slides in the workspace's files, and brought up to date later (useSaveToFiles.tsx, Labs).
  const saveFiles = useSaveToFiles({
    on: outAndBackOn, kv, board: keptBoard, workspace: workspaceNow, title: boardTitleNow, layout: () => store.current, selection, frameName, target: readableCopyTarget, say: sayDone,
    palette: () => palette.current ?? (stageRef.current ? readPalette(stageRef.current) : null), things: () => thingsNow.current, team: () => mini.team ?? null,
  });
  // Parts (useParts.tsx): the library beside the board, linked copies, and keeping them in step with their originals.
  const parts = useParts({
    collab, ready: !!room && roomBoard === copyBoard && rs.status !== "loading" && rs.status !== "closed" && rs.status !== "access-removed" && !past.open, board: copyBoard, readOnly, online: rs.status === "live",
    doc: store.current.doc, selection, editing, layout: () => store.current, idle: () => mode.current.kind === "idle", open: partsOpen && !nav.presenting && !past.open, setOpen: openParts, hidden: nav.presenting || past.open,
    stage: stageRef, vp, palette: () => palette.current ?? (stageRef.current ? readPalette(stageRef.current) : null), nextId, fits, commit: (ops) => commit(ops), settle: (ops) => edits.current?.settle(ops) ?? Promise.resolve(false), viewMiddle,
    toBoard: (c) => {
      const st = stageRef.current, r = st?.getBoundingClientRect(), v = vpRef.current;
      if (!st || !r || c.x < r.left || c.x > r.right || c.y < r.top || c.y > r.bottom) return null;
      const on = typeof document.elementFromPoint === "function" ? document.elementFromPoint(c.x, c.y) : null;
      return on && !st.contains(on) ? null : { x: v.x + (c.x - r.left) / v.zoom, y: v.y + (c.y - r.top) / v.zoom };
    },
    select: (ids) => { setTool("select"); setSelection(ids); }, show: (ids) => showAdded(ids),
    openBoard: (home) => nav.openParams({ params: { go: home.shape, ...(home.board ? { board: home.board } : {}) } }),
    boardName: (board) => (board === copyBoard ? boardTitleNow() : board === null ? (room ? `${room.scope.label.project ?? room.scope.label.workspace ?? "Shared"} board` : undefined) : isTeamBoard(board) ? teamBoards.find(board)?.title : undefined),
    nameOf: (id) => nameIn(id, store.current.doc), tell: setToast, done: tell, say: sayEdit, explain, focus: () => canvasRef.current?.focus({ preventScroll: true }),
  });
  partsRef.current = parts;
  return (<>
    <BoardView parts={{ ...parts, open: partsOpen, setOpen: openParts }} tables={tables} library={library} pages={pages} layPages={layPages} boardFiles={boardFiles} showPin={(target, stage) => { const v = viewForFocus(target, stage, vpRef.current, () => placePins(moved())); if (v) easeTo(v); }} layouts={layoutParts} stands={stands} timelines={timelines} tasks={tasks} outcomes={outcomes} things={{ ...things, notice: things.notice && !(deleted && deleted.at > things.notice.at) ? things.notice : null }} thingsNow={thingsNow} copies={copies} layOut={layOut} saveFiles={saveFiles} plan={{ row: plan.row, panel: plan.panel, notice: plan.notice && !(deleted && deleted.at > plan.notice.at) ? plan.notice : null }} renameShape={rename} noteTab={noteTab} saySoftly={sayEdit} pastedLines={pastedLines} pasteOffer={pasted ? pasteOffer(pasted.text) : mapped && { words: "Your list is a mind map now.", make: `Make ${mapped.notes} notes` }} takePasteOffer={pasted ? splitPasted : mapToNotes} dropPasteOffer={() => { setPasted(null); setMapped(null); }} moveLayers={moveLayers} flagLayer={flagLayer} pointAt={pointAt} incomplete={incomplete} setIncomplete={setIncomplete} selectLayer={selectLayer} pour={pour}
      edges={edgeOn ? { go: (at, who, shift) => {
        const st = stageRef.current, w = st?.clientWidth ?? 0, h = st?.clientHeight ?? 0;
        if (w && h) easeTo(centredOn(at, vpRef.current, w, h), { ms: COMMENT_GLIDE_MS });
        if (!followOn) return;
        if (shift) { setFollowing(who); setFollowOffer(null); } else setFollowOffer(who);
      } } : null}
      hop={hop && !nav.presenting ? (() => {
        const into = hop.to !== "root", ring = into ? hop.to as ShapeId : (hop.ids[0] ? store.current.tree.parents.get(hop.ids[0]) as ShapeId | undefined : undefined);
        const b = ring && ring !== ("root" as ShapeId) ? store.current.bounds(ring) : undefined;
        return {
          way: into ? "in" as const : "out" as const,
          frame: into ? hopName(hop.to) : ring ? hopName(ring) : "its frame",
          count: hop.moving,
          ring: b ? { x: (b.x - vp.x) * vp.zoom, y: (b.y - vp.y) * vp.zoom, w: b.w * vp.zoom, h: b.h * vp.zoom } : null,
        };
      })() : null}
      sproutOn={sproutOn}
      roll={rollOn && room ? {
        rows: rollOf(rs.peers, (pt) => {
          const id = frameAt(store.current, pt);
          if (id === "root") return null;
          const name = (textOf(store.current.doc.get(id as ShapeId) as Shape) ?? "").trim();
          return name || frameName(id as ShapeId);
        }, Date.now()),
        go: (r: RollRow) => {
          const st = stageRef.current, w = st?.clientWidth ?? 0, h = st?.clientHeight ?? 0;
          if (r.at && w && h) easeTo(centredOn(r.at, vpRef.current, w, h), { ms: COMMENT_GLIDE_MS });
        },
        follow: followOn ? (r: RollRow) => { spotRide.current = null; setFollowOffer(null); setFollowing({ key: r.key, name: r.name, hue: r.hue }); } : null,
      } : null}
      follow={followOn || spotOn ? { offer: followOffer, following, start: (who) => { spotRide.current = null; setFollowing(who); setFollowOffer(null); }, stop: () => setFollowing(null) } : null}
      spotlight={spotOn && room ? (() => {
        const inv = mySpot || following || followOffer ? null : spotInvite(rs.peers, answered, null);
        const answer = () => { if (inv) setAnswered((was) => new Set(was).add(spotKey(inv.key, inv.spot))); };
        return {
          mine: mySpot !== null,
          invite: inv && { id: spotKey(inv.key, inv.spot), name: inv.name, hue: inv.hue },
          follow: () => { if (!inv) return; answer(); spotRide.current = spotKey(inv.key, inv.spot); setFollowOffer(null); setFollowing({ key: inv.key, name: inv.name, hue: inv.hue }); },
          dismiss: answer,
          stop: () => setMySpot(null),
        };
      })() : null}
      ink={{ choices: inkChoices, change: changeInk, cursor: inkPointer }}
      laser={laserLabOn ? { handle: laserHandle, selfHue: hueOfId(room?.scope.self?.id ?? "me"), on: laserOn, held: laser.held, stop: () => laser.set(false) } : null}
      peerSays={sayOn} cursorSay={sayOn && room ? <SayComposer handle={sayHandle} canvasRef={canvasRef} hue={hueOfId(room.scope.self?.id ?? "me")} send={sayAtPointer} keep={keepSay} /> : null}
      cheer={cheerOn && room && room.scope.kind !== "personal" ? <><CheerBursts peers={rs.peers} vp={vp} handle={burstHandle} /><CheerPicker handle={cheerHandle} canvasRef={canvasRef} send={cheerSend} /></> : null}
      focusNote={focusOn && focused ? <FocusPill name={hopName(focused.id)} people={(() => { const b = store.current.bounds(focused.id); return b && room && room.scope.kind !== "personal" ? peopleIn(rs.peers, b) : []; })()} onDone={finishFocus} /> : null}
      lineUpNote={lineUpNote}
      findNote={nav.presenting ? null : findNote} openFind={findOn ? () => findAct.current.open() : undefined}
      notesPanel={nav.presenting ? null : speakerNotes.panel}
      stacks={stacks}
      lineUp={readOnly ? null : () => lineUp("grid")}
      voting={!!running && !running.shown} voteNote={running ? <VotePill run={running} mine={myDots.length} voted={votedCount(votedBy)} onShow={() => voteAct.current.show()} onEnd={() => voteAct.current.end()} onClear={() => voteAct.current.clear()} /> : null}
      timer={timerOn ? <TimerPill mine={myTimer} peers={room && room.scope.kind !== "personal" ? withQuiet : []} onAdd={() => timerAct.current.add()} onStop={() => timerAct.current.stop()} /> : null}
      peek={peekOn ? <PeekLayer handle={peekHandle} canvasRef={canvasRef} vpRef={vpRef} easeTo={easeTo} board={boardBox} frameUnder={frameUnder} zoomMin={ZOOM_MIN} /> : null}
      deleted={deleted && (deleted.hid ? hiddenText(deleted.n) : deletedText(deleted.n, deleted.stayed))} deletedIcon={deleted?.hid ? "eyeoff" : "trash"} undoDelete={undoDelete} dismissDeleted={() => setDeleted(null)}
      landed={landed && {
        text: landed.text, sub: landed.sub, ...(landed.ask ? { ask: landed.ask.label } : {}), icon: landed.icon ?? SENDER_ICON[landed.from ?? "notes"],
        // With a trail the sender's own chip is the way back, so the notice keeps one button for it.
        back: landed.open ? landed.open.label : landed.back && !(trailOn && landed.trail) ? `Open in ${APP_NAME[landed.back.app]}` : undefined,
        trail: trailOn && landed.trail && <Trail stops={landed.trail.map((s, i) => ({ app: TRAIL_APP_NAME[s.from], icon: TRAIL_APP_ICON[s.from], title: s.title, where: TRAIL_HERE_WHERE[s.from], ...(landedHere[i] ? { here: landedHere[i] } : {}), ...(s.back ? { onOpen: () => void openStop(s) } : {}) }))}
          here={{ app: "Canvas", icon: TRAIL_APP_ICON.canvas, title: landed.title ?? landed.text }} />,
      }}
      boardName={boards.title && roomBoard === copyBoard ? <BoardName key={copyBoard} title={boards.title} naming={boards.naming} fixed={!boards.canRename} onRename={boards.rename} onDone={() => { boards.named(); canvasRef.current?.focus(); }} /> : null}
      {...(boards.can ? { newBoard: () => void boards.create() } : {})}
      {...(boards.createForTeam ? { newTeamBoard: boards.createForTeam } : {})} goodToast={goodToast} {...(boards.share ? { shareBoard: boards.share } : {})} {...(boards.showRemoved ? { removedBoards: boards.showRemoved } : {})} {...(canMove && movable ? { moveBoard: () => void moveBoard(movable.key, movable.title, true) } : {})} removed={roomBoard === copyBoard ? boards.removed : null}
      undoLanded={landed?.ask ? landed.ask.act : undoArrival} dismissLanded={() => { landed?.ask?.no(); setLanded(null); }} openLandedBack={() => { if (landed?.open) { landed.open.act(); return; } const b = landed?.back; if (b) void openBack(b); }}
      boardDock={<>{runView.layer}{filmView.node ?? boardTalk}</>}
      cardEditor={cardOpen && !past.open ? <CardEditor key={cardOpen.id} card={cardOpen.card} style={cardEditorPlace()} onSave={saveCard} viewOnly={readOnly}
        onClose={() => { setCardEdit(null); canvasRef.current?.focus(); }} /> : null}
      madeMarks={<>
        {trailOn && <MadeMarks marks={madeHere} layer={madePinsRef} place={() => placePins(moved())} open={(project) => void openBack({ app: "builder", params: { project } })}
          talk={(frame) => { const cards = keptCompare(store.current.doc, frame as ShapeId)?.talk ?? []; void sendSelection("creative", { frame: frame as ShapeId, cards }); }} askTalk={askTalk} askLive={askLive} askReviewLive={askReviewLive}
          openReview={(frame) => void sendSelection("creative", undefined, frame as ShapeId)}
          openTalk={(frame) => { const cards = keptCompare(store.current.doc, frame as ShapeId)?.talk ?? []; void sendSelection("creative", { frame: frame as ShapeId, cards, open: true }); }} />}
        <StudyWays ways={studyHere} layer={studyPinsRef} place={() => placePins(moved())} under={(id) => planTime.current?.under(id) ?? 0} open={openInReader} />
        {tasks.marks}{plan.marks}{copies.marks}{meetings.marks}{stands.marks}
        {sources.current.node}{things.node}{mapSince}{dropping}
      </>}
      sessionNews={sessionNews.news ? { arrival: sessionNews.news.key, text: newsText(sessionNews.news.count, sessionNews.news.title), onBring: () => void bringIn(), focus: hint.focus === sessionNews.news.key, onFocused: hint.focused }
        : hint.quiet ? { arrival: `quiet:${hint.quiet}`, text: ALREADY_SHOWN } : null}
      asks={asks} boardSince={boardSince}
      sketchSince={sketchSince.shown && { frame: sketchSince.shown.frame, text: sketchSince.shown.text, onShow: showSince, onDismiss: () => { if (sketchSince.seen()) canvasRef.current?.focus({ preventScroll: true }); } }}
      projectOffer={projectOffer ?? workOffer}
      sendSelection={(to) => void sendSelection(to)} shareSelection={() => void sendShare()} askAgent={() => void askAgent()} saveToNotes={writeUpNote}
      addToTask={mayWriteHere(mini) ? (what) => void addToTask(what) : undefined}
      setWords={setWords}
      pressMenu={{ under, clipboard, duplicate: duplicateSelection, add: addAt, frame: frameSelection, unframe: unframeSelection, reshape, textSize: setTextSize, centreLabel, copyLook: () => void borrowKey("copy"), pasteLook: () => copiedLook.current ? () => void borrowKey("paste") : undefined }}
      confirmInspectGeometry={(ops) => edits.current?.commitConfirmed(ops) ?? Promise.resolve("not-started")} pinnedCommentCurrent={pinnedCommentCurrent} textConflicts={textConflicts}
      {...{
        annotPinsRef, annotateKey, annotateSentKey, annotating, canAnnotate, canComment, hasComments, canPutHere, canvasRef, cap, chat, chatDraftKey, chatMod, chatOpen, chipAnchors, commentOnFrame, commenting, commit, composeFor, composeRequest, count, describeShape, diagram, dispatch, door, doorwayOn, draft, dropletOn, draftWorkspace, editShape, editing, error, feedback, feedbackMod, feedbackOpen, finishText, fit, focus, frameName, frameNo, fs, hasSel, historyLen, kv, layersOpen, layersRef, liveboard, me, mermaid, mind, moved, nav, nextVersionPanel, onDblClick, onPointerDown: pressBoard, onPointerMove, onPointerUp: releaseBoard, onPointerCancel, onWheel, onlySelected, openThreads, order, overview, palette, past, pictureOf, pinName, pinnedNow, pins, pinsRef, placePins, putInNotes, readOnly, firstSticky, startLayout, layoutPicker, setLayoutPicker, recentLayouts: recentLayouts.recent, removeSelection, reorderSelection, request, reviewFrame, reviewMod, reviewOn, reviewOpen, retryOpen, reviewQueueCurrent, room, rs, said, sayDone, selectedLink, selectedSticky, selection, sendCursor, separateSticky, keepVersion, setChatOpen, setCommenting, setComposeFor, setDraft, setFeedbackOpen, setLayersOpen, setReviewOpen, setSelection, setToast, setTool, setWorkshopOpen, shapeExists, showFrame, stageRef, status, store, surf, surfaceApi, tagBots, team, tidy, toast, togglePin, tool, travel, views, vp, workshop, workshopCloseRequest, workshopMod, workshopOpen, ws, zoomBy,
      }}
    />
    {writing.node}
    {latePanel && <LateNote key={latePanel.what} {...latePanel} />}
    {boards.removedBoards && <RemovedBoards {...boards.removedBoards} />}
    {boards.asking && <NewBoardDialog key={boards.asking.ask.kind} ask={boards.asking.ask} busy={boards.asking.busy} onMake={boards.asking.make} onClose={boards.asking.close} />}
    <TrailArrive arrival={trailOn ? boardArrival?.arrival : null} announce={boardArrival?.announce === true}
      rect={() => arrivedOnScreen(boardArrival?.ids ?? [], (id) => store.current.bounds(id as ShapeId), shownRef.current, stageRef.current?.getBoundingClientRect() ?? null)} />
  </>);
}
