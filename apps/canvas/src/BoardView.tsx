// The board view: everything Canvas puts on screen, laid out from what `App` hands it. Nothing here
// holds board state or talks to the room; it is the markup and the few helpers only the markup uses.
import { PeerSay } from "./SayBubble";
import { LaserLayer, type LaserHandle } from "./LaserLayer";
import { EdgeMarks } from "./EdgeTabs";
import type { FollowWho } from "./follow";
import { FollowNote } from "./FollowNote";
import { SpotlightNote } from "./SpotlightNote";
import { RollCall, LayoutGallery, AnnotateLayer, BoardContextMenu, StylePicker, TypingBar, WordsField } from "./later";
import { HereCount } from "./RollList";
import { HopNote } from "./HopNote";
import { Component, Fragment, type ComponentChildren, type JSX, type RefObject } from "preact";
import { useEffect, useId, useLayoutEffect, useRef, useState, type Dispatch, type MutableRef, type StateUpdater } from "preact/hooks";
import type { SurfaceState, SurfaceView } from "@mini/types/oneSurface";
import type { BoardBotsView } from "./useBoardBots";
import type { BoardHistory } from "./useBoardHistory";
import type { CanvasChat, FeedbackRoomView, WorkshopRoomView } from "./panelHooks";
import type { DiagramFeature } from "./diagram";
import type { DocOp } from "./model";
import type { FrameTally, ThreadView } from "./feedback";
import type { Input, Viewport } from "./tools";
import type { Liveboard } from "./useLiveboard";
import type { BoardFiles } from "./bring/useBoardFiles";
import type { Mermaid } from "./mermaid";
import type { MindMap } from "./mindmap";
import type { Navigation } from "./navigation";
import type { Picture, Target } from "./annotate";
import type { Placed } from "./spatial";
import { mini, type Kv, } from "@mini/sdk";
import { AutoChunkSentinel, MOVE_WORK_LABEL, Badge, Button, CollabStatusPill, EmptyState, Field, frameHidden, DoorCursor, DoorwayStack, ErrorNote, Icon, IconButton, Kbd, MenuItem, PeerCursor, Pill, Popover, PresenceStack, Segmented, Toast, VersionsPrompt, markActed, reducedMotion, RollingTally, useAutoChunk, useLeaving as useExitPicture, useListMotion, type useCollabRoom, type useDoorway } from "@mini/kit";
import { readSession, type Session, type WorkshopEntry } from "./workshop";
import type { PortalRequest } from "./workshopIo";
import type { Note } from "./feedback";
import type { EditConfirmation } from "./edits";
import { cardWords } from "@mini/boardkit";
import { nextItem, tickAt, tickWords, typeInto } from "./checklist";
import { cardName, cardOf } from "./cards";
import { CAPTION_H, CAPTION_SIZE, pictureOf as pictureOn } from "./pictures";
import { frameTitle, layerName, layerRowName, layerWhere, shapeName, threadsAt } from "./review";
import { fullMessage, type CanvasRoom, type Coords } from "./collab";
import {
  descendants, isBox, isConnector, isDrawn, isKnown, MAX_TEXT, type Rect, type Shape, type ShapeId, type Tree,
} from "./model";
import { InkTray } from "./ink/InkTray";
import type { InkChoices } from "./ink/choices";
import { isInkTool, TOOL_ENTRIES, type ToolEntry } from "./kinds";
import { readPalette } from "./palette";
import { TEXT_SIZE, type Palette } from "./render";
import type { Layout } from "./spatial";
import type { OrderSide } from "./stacking";
import { inOneLine, LayerRename } from "./LayerRename";
import { placeBoard, } from "./usePins";
import type { Tool } from "./tools";
import { tidyTargets } from "./align";
import { tidyScope } from "./lineup";
import type { TidyAction } from "./Tidy";
import { ADD_WORK_ICON, ADD_WORK_LABEL } from "./addWork";
import { ArrangeMenu, BoardMoreMenu, ShapePicker, useAnchored, ZoomMenu, type MoreRow } from "./boardMenus";
import type { Library } from "./LibraryPanel";
import { isMoreKind, wordBox } from "./moreShapes";
import { OpenLock, ToolIcon } from "./toolIcons";
import { hintText } from "./CommandMenu";
import type { StarterId } from "./starters";
import { keepBoardKeys } from "./keymap";
import { MENU_SHORTCUT } from "./navigation";
import { FirstRunCard, toolHint } from "./FirstRun";
import type { GalleryView } from "./LayoutGallery";
import { KeyboardHelpSheet, shortcutGroups, useKeyboardHelp } from "./KeyboardHelp";
import { EXPORT_NOTICE_MS, ExportMenu } from "./ExportMenu";
import type { ExportScope } from "./exportScope";
import type { SaveToFiles } from "./useSaveToFiles";
import { COLLAB_LIMITS } from "@mini/types";
import { VERSIONS_LINE, VERSIONS_PRESS, VERSIONS_SUB, alsoOnLine, longLine, surfaceTargets, surfaceVersions } from "@mini/types/oneSurface";
import { CANVAS_APP, NOTES_APP, openLabel } from "./surface";
import { NO_FOLDS, foldableFrames, insideKey, keepFolds, layerRows, openAround, recallFolds, type Folds } from "./layerFolds";
import { isHidden, isLocked, selectable, type LayerFlag } from "./layerFlags";
import { rowStep } from "./layerKeys";
import { carriedRows, landingOps, stepLanding, type Landing } from "./layerMove";
import { rowIndent, useLayerDrag } from "./useLayerDrag";
import { revealLayerRow } from "./deleteNotice";
import { useSettleBoard } from "./settlePicked";
import { NOTICE_EXIT_MS, PANE_EXIT_MS, leavingProps, useLeaving, useLeavingValue } from "./useLeaving";
import { BoardOverview, type OverviewApi } from "./Overview";
import { STANDS_LIST } from "./FrameState";
import { anyTimeline } from "./timelineAim";
import { boardRows, lockedRows, selectionRows, type ContextActs } from "./BoardContextMenu";
import { alike } from "./alike";
import type { ReshapeKind } from "./reshape";
import { sizeOf, type SizeChoice } from "./textSize";
import { isMindNode } from "./mindTree";
import type { BoardClipboard } from "./useBoardClipboard";
import { ColourBar } from "./ColourBar";
import { StackTools, stackFoot } from "./StackTools";
import type { Stacks } from "./useStacks";
import { openStyle } from "./StylePicker";
import { lookStyle, pickedIn, typedIn } from "./WordsField";
import { useWordDraft } from "./wordDraft";
import { laidHere, layWords, nextListItem } from "./wordLayout";
import { wordKeyOf, type WordChange } from "./wordOps";
import { alignOf, fontOfWords, looksOf, placeOf, usualAlign, usualPlace, type WordLook } from "./wordStyle";
import { FRAME_NAME_MAX, frameNameField } from "./frameLabel";
import { SelectionDroplet } from "./SelectionDroplet";
import { SPROUT_ROOM, sproutFor } from "./sprout";
import { runsLeftward, textPx } from "./textLayout";
import type { Tables } from "./useTables";
import { takeAim, caretAt, editorLayout, endGrow, fontOf, grownFor, grows, growTo, heightFor, measureFor, setEditorField, shapeHeightFor, type Measure } from "./textFit";
import { BoardLoading } from "./BoardLoading";
import { useZoomStirring } from "./zoomReadout";
import { addedShapes, addedWords, selectedWords, toolWords, zoomWords } from "./boardSay";
import { freshSince, markerOf, newFromOthers, replay } from "./commentMotion";
import { SessionNewsLine } from "./SessionNews";
import { LineUpNote, type LineUpNoteProps } from "./LineUpNote";
import { SketchSinceLine } from "./SketchSinceLine";
import { ProjectBoardLine, type ProjectOffer } from "./useProjectBoard";
import { openWords } from "./asks";

/** The Agent's place in the kit presence palette: its cursor is always this colour, with its name beside it. */
const AGENT_HUE = 5;

/** Who can own a follow-up: me, the people on the board now, and everyone whose idea made the results. */
function workshopPeople(me: { id: string; name: string }, peers: readonly { id: string; name: string }[], s: Session | null): { id: string; name: string }[] {
  const out = new Map<string, { id: string; name: string }>([[me.id, me]]);
  for (const p of peers) if (!out.has(p.id)) out.set(p.id, { id: p.id, name: p.name });
  for (const r of s?.results ?? []) if (!out.has(r.author.id)) out.set(r.author.id, r.author);
  return [...out.values()];
}

const TOOLS = TOOL_ENTRIES;
/** The tools that are always a tab; every other shape waits in the shape picker, and the last one used is a tab too. */
const TAB_TOOLS: readonly Tool[] = ["select", "text", "sticky", "connector"];
// Frame holds other shapes rather than being one, so it ends the list.
const SHAPE_TOOLS = TOOLS.filter((t) => !TAB_TOOLS.includes(t.value) && !isInkTool(t.value)).sort((a, b) => Number(a.value === "frame") - Number(b.value === "frame"));
/** The shape tab before any shape is picked: Rectangle. */
const FIRST_SHAPE = SHAPE_TOOLS[0];

/** Everything the board view draws from: `App` works it out, this file only lays it out. */
type BoardRoomState = ReturnType<typeof useCollabRoom<Shape, Coords, CanvasRoom>>;

export interface BoardViewProps {
  incomplete: import("./edits").IncompleteEdit | null;
  /** Pour (Labs): the hovering Add menu, drawn over the stage; null while its switch is off. */
  pour?: import("preact").ComponentChild;
  /** Cursor chat (Labs): my own bubble, and whether others' bubbles show beside their pointers. */
  cursorSay?: import("preact").ComponentChild;
  peerSays?: boolean;
  /** Quick reactions (Labs, Cheer.tsx): the reactions rising on the board, and the row that sends one. Absent: none. */
  cheer?: import("preact").ComponentChild;
  /** Tasks made from the board (MakeTask.tsx): the shape menu's row, and the dialog while it is open. */
  tasks?: Pick<import("./MakeTask").BoardTasks, "row" | "dialog" | "threads">;
  /** A frame or the board kept as a note or a table (useCopies.tsx, Labs): its sheet, notice and quiet line, and the Export rows. */
  copies?: import("./useCopies").Copies;
  /** "Lay out a note or table…" (useLayOut.tsx, Labs): its row in More and its dialog. */
  layOut?: import("./useLayOut").LayOutParts;
  /** "Lay out pages…" (Labs, pages/useLayPages.tsx). */
  layPages?: import("./pages/useLayPages").LayPagesParts;
  /** Cards of other apps' things (useThings.tsx): their names as they are now, opening one, and adding more. */
  things?: Pick<import("./useThings").Things, "name" | "row" | "rows" | "add" | "picker" | "notice">;
  thingsNow?: { current: import("./thingDraw").ThingsNow | null };
  /** The web pages on the board (pages/useBoardPages.tsx): the bar above the one the person is at. */
  pages?: import("./pages/useBoardPages").BoardPages;
  /** Where frames stand (FrameState.tsx): the row of a frame's menu, the menu of its mark, and the list in Comments. */
  stands?: Omit<import("./FrameState").FrameStates, "marks">;
  /** Asking a teammate to look (useAsks.ts), and what the board has to say since you last looked (SinceLine.tsx). */
  asks?: import("./useAsks").Asks | null;
  /** What came of this board: its row in More, and its panel (useOutcomes.tsx). */
  outcomes?: import("./useOutcomes").Outcomes | null;
  boardSince?: { key: string; node: JSX.Element; going: boolean } | null;
  /** Time set aside for a shape (Labs, PlanTime.tsx): the menu's row, the panel while it is open, and the notice with Undo. */
  plan?: Pick<import("./PlanTime").PlanTime, "row" | "panel" | "notice">;
  /** Timelines on the board (TimelinePanels.tsx): menu rows, the open panel, the starter, and what a shape's date is called. */
  timelines?: import("./TimelinePanels").Timelines;
  /** Layouts kept here (KeptLayouts.tsx): the row that saves one, its dialog, and their list. */
  layouts?: import("./KeptLayouts").TeamLayouts;
  /** The library of parts, the bar by a selected one and the dialog that makes one (useParts.tsx). */
  parts?: import("./useParts").Parts & { open: boolean; setOpen(open: boolean): void };
  /** Peek (Labs): the whole board while Z is held, with where letting go lands. */
  peek?: import("preact").ComponentChild;
  /** Board timer (Labs): the clock in the corner. */
  timer?: import("preact").ComponentChild;
  /** Focus a frame (Labs): the note at the top while one frame has the focus. */
  focusNote?: import("preact").ComponentChild;
  /** Dot vote (Labs): the note at the top while a vote runs. */
  voteNote?: import("preact").ComponentChild;
  /** Whether that vote takes dots now. */
  voting?: boolean;
  /** Opens Find on the board; absent when it is turned off. */
  openFind?: (() => void) | undefined;
  /** Find on the board: the bar at the top while finding; the board's other top notes sit below it. */
  findNote?: import("preact").ComponentChild;
  /** Speaker notes (Labs): the panel that writes a slide's notes, docked at the board's bottom right. */
  notesPanel?: import("preact").ComponentChild;
  /** Line up (Labs): the note after a line-up, and the Arrange menu's row (null when the switch is off or the board is read only). */
  lineUpNote?: LineUpNoteProps | null;
  lineUp?: (() => void) | null;
  /** Laser (Labs): everyone's trails, drawn while its switch is on; `on` while mine is in hand, with a way to put it down. */
  /** What the person draws with (ink/choices.ts), and how to change it. */
  ink?: { choices: InkChoices; change(to: Partial<InkChoices>): void; /** The pointer to show, as wide as the ink. */ cursor: string | null };
  laser?: { handle: { current: LaserHandle | null }; selfHue: number; on: boolean; /** K is held: it draws, and stays. */ held: boolean; stop(): void } | null;
  /** Edge marks (Labs): tabs on the edge of the view for teammates out of it; `go` takes the view to a board point. */
  edges?: { go(at: { x: number; y: number }, who: FollowWho, shift: boolean): void } | null;
  /** Follow along (Labs): whom a tab just took me to (offered to follow), whom I ride along with, and the ways in and out. */
  follow?: { offer: FollowWho | null; following: FollowWho | null; start(who: FollowWho): void; stop(): void } | null;
  /** Spotlight (Labs): my spotlight while it is on, or a teammate's I have not answered, with the ways to answer. */
  spotlight?: import("preact").ComponentProps<typeof SpotlightNote> | null;
  /** Roll call (Labs): the faces become a list of who is here, doing what, where. */
  roll?: import("preact").ComponentProps<typeof RollCall> | null;
  /** Frame hop (Labs): the offer a nudge left, with the frame to outline. */
  hop?: import("preact").ComponentProps<typeof HopNote> | null;
  setIncomplete(value: null): void;
  annotPinsRef: RefObject<HTMLDivElement>;
  annotateKey: string | undefined;
  annotateSentKey: string | undefined;
  annotating: MutableRef<{ allowed: boolean; picking: boolean; }>;
  canAnnotate: boolean;
  canComment: boolean;
  /** False on a board of this device: it has no comments, so nothing offers them. */
  hasComments: boolean;
  canPutHere: () => boolean;
  canvasRef: RefObject<HTMLCanvasElement>;
  cap: { state: "ok" | "near" | "full"; max: number; };
  chat: CanvasChat;
  chatDraftKey: string | undefined;
  chatMod: typeof import("./ChatPanel") | null;
  chatOpen: boolean;
  chipAnchors: MutableRef<Map<string, HTMLElement>>;
  commentOnFrame: () => void;
  commenting: boolean;
  commit: (ops: DocOp[], extend?: boolean, restore?: boolean) => boolean;
  composeFor: ShapeId | null;
  composeRequest: number;
  count: number;
  describeShape: (id: ShapeId) => Target | null;
  diagram: DiagramFeature;
  dispatch: (input: Input) => void;
  door: ReturnType<typeof useDoorway<BoardRoomState["peers"][number]>>;
  doorwayOn: boolean;
  /** The liquid selection bar (Labs): the kit's Droplet above the selection, in place of the colour bar. */
  dropletOn: boolean;
  /** Add the next shape (Labs): the "+" buttons round the one shape selected, which the selection's bar keeps clear of. */
  sproutOn?: boolean;
  draft: string;
  draftWorkspace: string;
  editShape: Rect | undefined;
  /** Changes how the words of the selected shapes look (wordOps.ts), or of the one shape typed in. */
  setWords?: ((change: WordChange, only?: ShapeId) => void) | undefined;
  /** The open card's fields (CardEditor.tsx), when one is being changed. */
  cardEditor: ComponentChildren;
  /** What the board says for itself, and the box to talk to it (useFilm.tsx, useBoardAsk.tsx). */
  boardDock: ComponentChildren;
  editing: ShapeId | null;
  error: string | null;
  retryOpen?: () => void;
  feedback: FeedbackRoomView;
  feedbackMod: typeof import("./FeedbackPanel") | null;
  feedbackOpen: boolean;
  finishText: (id: ShapeId, text: string) => void;
  fit: () => void;
  focus: ShapeId | null;
  frameName: (id: ShapeId) => string;
  frameNo: Map<ShapeId, number>;
  fs: ReturnType<typeof useCollabRoom<Note, never>>;
  hasSel: boolean;
  historyLen: { undo: number; redo: number; };
  kv: Kv | undefined;
  layersOpen: boolean;
  layersRef: RefObject<HTMLUListElement>;
  liveboard: Liveboard;
  me: { id: string; name: string; };
  mermaid: Mermaid;
  /** Boards in and out as files. */
  boardFiles?: BoardFiles;
  mind: MindMap;
  moved: () => Map<ShapeId, Placed>;
  nav: Navigation;
  nextVersionPanel: (frame: ShapeId) => JSX.Element | null;
  onDblClick: (e: MouseEvent) => void;
  onPointerDown: (e: PointerEvent) => void;
  onPointerMove: (e: PointerEvent) => void;
  onPointerUp: (e: PointerEvent) => void;
  onPointerCancel: (e: PointerEvent) => void;
  onWheel: (e: WheelEvent) => void;
  onlySelected: ShapeId | undefined;
  openThreads: number;
  order: ShapeId[];
  /** The overview in the stage's corner (Overview.tsx). Absent: none. */
  overview?: OverviewApi;
  palette: MutableRef<Palette | null>;
  past: BoardHistory;
  pictureOf: (marks: readonly { n: number; shape: ShapeId; }[]) => Picture | null;
  pinName: (id: ShapeId) => string;
  pinnedNow: boolean;
  pins: Map<ShapeId, FrameTally>;
  pinsRef: { current: HTMLDivElement | null; };
  placePins: (placed: ReadonlyMap<ShapeId, Placed>) => void;
  putInNotes: () => void;
  readOnly: boolean;
  removeSelection: () => void;
  reorderSelection: (side: OrderSide) => void;
  request: PortalRequest | undefined;
  confirmInspectGeometry: (ops: DocOp[]) => Promise<EditConfirmation>;
  pinnedCommentCurrent(shape: ShapeId, frame: ShapeId): boolean;
  reviewFrame: ShapeId | null;
  reviewMod: typeof import("./ReviewPanel") | null;
  reviewOn: boolean;
  reviewOpen: boolean;
  reviewQueueCurrent: () => boolean;
  room: CanvasRoom | null;
  rs: BoardRoomState;
  said: string;
  sayDone: (text: string, ok: boolean) => void;
  selectedLink: SurfaceView | undefined;
  selectedSticky: ShapeId | null;
  selection: ShapeId[];
  sendCursor: (cursor: { x: number; y: number; } | null) => void;
  separateSticky: () => void;
  keepVersion: (pick: number) => void;
  setChatOpen: (on: boolean) => void;
  setCommenting: Dispatch<StateUpdater<boolean>>;
  setComposeFor: Dispatch<StateUpdater<ShapeId | null>>;
  setDraft: Dispatch<StateUpdater<string>>;
  setFeedbackOpen: (on: boolean) => void;
  setLayersOpen: Dispatch<StateUpdater<boolean>>;
  setReviewOpen: (on: boolean) => void;
  setSelection: (ids: ShapeId[]) => void;
  selectLayer: (id: ShapeId, additive: boolean) => void;
  /** Outline a shape on the board while its row in Layers is pointed at or has the keyboard; null for none. */
  pointAt?: (id: ShapeId | null) => void;
  /** Words typed in a row of Layers, which said `was` when the typing began. */
  renameShape?: (id: ShapeId, was: string, text: string) => void;
  /** Tab while typing in a sticky note: true when it made the next one. */
  noteTab?: (id: ShapeId, text: string) => boolean;
  /** Text pasted while typing in a shape's words: several lines in a note are offered as notes of their own. */
  pastedLines?: (id: ShapeId, text: string) => void;
  pasteOffer?: { words: string; make: string } | null;
  /** Tells screen readers what a key did to the words being typed. */
  saySoftly?: (text: string) => void;
  takePasteOffer?: () => void;
  dropPasteOffer?: () => void;
  /** Puts rows of Layers somewhere else in the list. */
  moveLayers?: (ids: readonly ShapeId[], at: Landing) => void;
  /** Lock or hide shapes from their row in Layers, or undo that. */
  flagLayer?: (ids: readonly ShapeId[], flag: LayerFlag, on: boolean) => void;
  /** The words of the notice after a delete, while it shows. */
  deleted?: string | null;
  deletedIcon?: string;
  undoDelete?: () => void;
  dismissDeleted?: () => void;
  /** The notice after a hand-off landed (Put on a board, handoff.ts): where it came from, and the way back when there is one. */
  landed?: { text: string; sub: string; icon: string; /** Nothing is on the board yet: the button that puts it there, in place of Undo. */ ask?: string; back?: string; trail?: ComponentChildren } | null;
  undoLanded?: () => void;
  dismissLanded?: () => void;
  openLandedBack?: () => void;
  /** The sketch knows its app (Trail, Labs; MadeMark.tsx): the "Made in Builder" marks below the frames apps were made from. */
  madeMarks?: ComponentChildren;
  /** The controls of the table a person is in (useTables.tsx). */
  tables?: Tables;
  /** The shape and sticker library (LibraryPanel.tsx). */
  library?: Library;
  /** New cards from the session (Trail, Labs; sessionInStep.ts): the quiet line, when a session has cards the board does not. */
  sessionNews?: { arrival: string; text: string; onBring?: () => void; focus?: boolean; onFocused?: () => void } | null;
  /** The board's sketch since you looked (Labs, Trail; sketchSince.ts): what Builder changed on a sketch while you were away. */
  sketchSince?: { frame: string; text: string; onShow: () => void; onDismiss: () => void } | null;
  /** A project's own board (Labs: Projects; useProjectBoard.tsx): what is in the project and not on the board yet. */
  projectOffer?: ProjectOffer | null;
  /** Make an app from this (Builder), Start a session about this (Creative): the selection's words to another app. */
  sendSelection?: (to: "builder" | "creative") => void;
  /** Send to…: the selection's words, or its page, to an app the person picks. */
  shareSelection?: () => void;
  /** The selection's words and where they came from, for a question to the Agent (boardWords.ts). */
  askAgent?: () => void;
  /** What Export has in scope as one note, with its sources (boardWords.ts). */
  saveToNotes?: (scope: ExportScope) => void;
  /** Add to a task… (addWork.ts): the selection, or the whole board, as linked work on a task of Board. */
  addToTask?: (what: "selection" | "board") => void;
  /** Save to Files (Labs, useSaveToFiles.tsx): the export menu's row and the dialog. */
  saveFiles?: SaveToFiles;
  /** What the board's right-click menu (BoardContextMenu.tsx) needs beside the rest: what is under the pointer, the clipboard, and adding a shape there. */
  pressMenu?: { under(e: MouseEvent): { at: { x: number; y: number }; shape: ShapeId | null; locked?: ShapeId | null }; clipboard: BoardClipboard; duplicate(): void; add(kind: "sticky" | "text", at: { x: number; y: number }): void; frame(): void; unframe(): void; reshape(kind: ReshapeKind): void; textSize(size: SizeChoice): void; centreLabel(): void; copyLook(): void; /** Null when no look was copied. */ pasteLook(): (() => void) | undefined };
  /** Stacks (useStacks.ts): the bar and grips on a selected one, and the menus' rows. */
  stacks?: Stacks;
  setToast: Dispatch<StateUpdater<string | null>>;
  /** The words of `toast` when it tells of something done. */
  goodToast?: string | null;
  setTool: (t: Tool) => void;
  setWorkshopOpen: (on: boolean) => void;
  shapeExists: (id: ShapeId) => boolean;
  showFrame: (id: ShapeId) => void;
  stageRef: RefObject<HTMLDivElement>;
  /** The keyboard came to something on the stage: a mark out of sight is brought into view. */
  showPin(target: EventTarget | null, stage: Element): void;
  status: { kind: "ok" | "warn" | "neutral"; text: string; };
  store: MutableRef<Layout>;
  surf: SurfaceState;
  surfaceApi: () => typeof mini.surface | undefined;
  tagBots: BoardBotsView;
  team: boolean;
  tidy: (a: TidyAction) => void;
  textConflicts: readonly { id: number; text: string; reason: "changed" | "removed" | "long" | "unconfirmed" | "offline" | "access"; dismiss(): void }[];
  toast: string | null;
  togglePin: () => Promise<void>;
  /** The name of a board (BoardName.tsx); absent on the first shared board. */
  boardName?: ComponentChildren;
  /** Make another board and go to it; absent where boards can't be kept. */
  newBoard?: () => void;
  /** Make another board for the team (useTeamBoards.ts); absent where there is no team to have it. */
  newTeamBoard?: () => void;
  /** Give the team a copy of this board of the person's own. */
  shareBoard?: () => void;
  /** The team's boards that were removed; absent when there are none. */
  removedBoards?: () => void;
  /** Take this board to another workspace, in Mini's own window; absent where there is none to take it to. */
  moveBoard?: () => void;
  /** This team board was taken off the team's list while it is open here. */
  removed?: { text: string; putBack?: () => void } | null;
  tool: Tool;
  travel: (dir: "undo" | "redo") => void;
  views: ThreadView[];
  vp: Viewport;
  workshop: WorkshopRoomView;
  workshopCloseRequest: { current?: ((after: () => void) => void) | undefined };
  workshopMod: typeof import("./WorkshopPanel") | null;
  workshopOpen: boolean;
  ws: ReturnType<typeof useCollabRoom<WorkshopEntry, never>>;
  zoomBy: (factor: number) => void;
  /** The empty board's first step: a sticky note in the middle of the view, open for typing. */
  firstSticky: () => void;
  /** Put a starter layout (starters.ts) in the middle of the view, as one undo step. */
  startLayout: (id: StarterId) => void;
  /** "Start from a layout…" is open. */
  layoutPicker: GalleryView | null;
  setLayoutPicker: (on: GalleryView | null) => void;
  /** The layouts used last on this device. */
  recentLayouts?: readonly StarterId[];
}

/** The notes and groups whose buttons leave with the press: the keyboard goes back to the board. */
const PRESSED_AWAY = ".canvas-notes, .sel-group, .laser-pill, .follow-pill, .vote-pill, .timer-pill";
/** How narrow the pane is before the toolbar folds its extra controls into More (and the tools show only their glyphs). With a finger the
 *  buttons are twice as wide, so the bar runs out of room sooner. */
export const NARROW_BAR = "(max-width: 560px), (pointer: coarse) and (max-width: 760px)";
/** Below this the selection's actions float at the foot of the board: on the bar they would fold it in two and push the board down. */
const FLOAT_ACTIONS = "(max-width: 820px), (pointer: coarse) and (max-width: 1100px)";
/** Below this a frame's own buttons and four faces do not fit on one row together: fewer faces, so picking a frame does not fold the bar. */
const FEW_FACES_BAR = "(max-width: 1240px)";
/** In the narrowest pane the tools take the row: who is here is one count, and Export is in More, so teammates who arrive do not fold the
 *  bar in two and push the board down. Someone who may only view the board has no tools, and the room for both. */
const TIGHT_BAR = "(max-width: 400px)";

/** Whether the pane is narrow (NARROW_BAR), following it as the pane is resized. False where it cannot be told. */
function useNarrow(ref: RefObject<HTMLElement>, width = NARROW_BAR): boolean {
  const query = () => ref.current?.ownerDocument.defaultView?.matchMedia?.(width) ?? null;
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = query();
    if (!mq) return;
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return narrow;
}

/** A quiet hint in an empty sticky or text box while it is being typed in; only the editor shows it, never the board or an export. */
export function typeHere(kind: string | undefined): string | undefined {
  return kind === "sticky" || kind === "text" ? "Type here" : undefined;
}

/**
 * Where the editor goes over a box being typed into, on screen: over the box, with its words placed as the board draws
 * them (textFit.ts `editorLayout`), `h` tall in board units. A growing box's height is kept in step by the draw loop.
 */
export function editorStyle(kind: string, text: string, box: Rect, h: number, vp: Viewport, measure: Measure, px = TEXT_SIZE, look?: WordLook | null): JSX.CSSProperties {
  const z = vp.zoom, { side, top, centre } = editorLayout(kind, text, box.w, h, measure, px, look);
  // A shape grown to hold its words grew over and under alike (textFit.ts shapeHeightFor).
  const shift = !centre ? top : grows(kind) ? 0 : (box.h - h) / 2;
  return {
    left: (box.x - vp.x) * z, top: (box.y + shift - vp.y) * z, width: Math.max(40, box.w * z), minHeight: box.h * z, fontSize: px * z,
    ...(centre ? { paddingTop: top * z, paddingLeft: side * z, paddingRight: side * z, textAlign: look?.align ?? "center" } : look?.align || runsLeftward(text) ? { textAlign: look?.align ?? "left" } : {}),
    ...(grows(kind) ? {} : { height: h * z }),
  };
}

export function BoardView(p: BoardViewProps): JSX.Element {
  const { incomplete, setIncomplete, textConflicts, pour, cursorSay, peerSays, cheer, peek, timer, focusNote, voteNote, voting = false, laser, edges, follow, spotlight, roll, hop } = p;
  const {
    annotPinsRef, annotateKey, annotateSentKey, annotating, canAnnotate, canComment, hasComments, canPutHere, canvasRef, cap, chat, chatDraftKey, chatMod, chatOpen, chipAnchors, commentOnFrame, commenting, commit, composeFor, composeRequest, count, describeShape, diagram, door, doorwayOn, draft, dropletOn, draftWorkspace, editShape, editing, error, feedback, feedbackMod, feedbackOpen, finishText, fit, focus, frameName, frameNo, fs, hasSel, historyLen, kv, layersOpen, layersRef, liveboard, me, mermaid, mind, moved, nav, nextVersionPanel, onDblClick, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onWheel, onlySelected, openThreads, order, palette, past, pictureOf, pinName, pinnedNow, pins, pinsRef, placePins, putInNotes, readOnly, removeSelection, reorderSelection, request, reviewFrame, reviewMod, reviewOn, reviewOpen, retryOpen, reviewQueueCurrent, room, rs, said, sayDone, selectedLink, selectedSticky, selection, sendCursor, separateSticky, keepVersion, setChatOpen, setCommenting, setComposeFor, setDraft, setFeedbackOpen, setLayersOpen, setReviewOpen, setSelection, setToast, setTool, setWorkshopOpen, shapeExists, showFrame, stageRef, status, store, surf, surfaceApi, tagBots, team, tidy, toast, togglePin, tool, travel, views, vp, workshop, workshopCloseRequest, workshopMod, workshopOpen, ws, zoomBy,
  } = p;
  // Comments name a frame by its title, as Present does, and fall back to its number ("Frame 2"). Two frames with one
  // title keep their numbers too, so a thread's frame is never in doubt.
  const titleCount = new Map<string, number>();
  for (const id of frameNo.keys()) { const t = frameTitle(store.current.doc.get(id), ""); if (t) titleCount.set(t, (titleCount.get(t) ?? 0) + 1); }
  const commentFrameName = (id: ShapeId) => {
    const s = store.current.doc.get(id);
    return frameTitle(s, frameName(id), (titleCount.get(frameTitle(s, "")) ?? 0) > 1);
  };
  // Still on its way: the room itself has not answered yet, or it has and its shapes are being read.
  const opening = room ? rs.status === "loading" : !error;
  const unavailable = rs.status === "closed" || rs.status === "access-removed";
  useSettleBoard(canvasRef, room ? JSON.stringify([room.scope.key, room.name]) : "", !unavailable && rs.status !== "loading");
  // The Layers pane slides out when closed; a canvas that has gone away takes it at once, and so does less motion.
  const layersPane = useLeaving(!unavailable && layersOpen, unavailable || reducedMotion() ? 0 : PANE_EXIT_MS);
  // Comments slides away as it closes, as Layers does. Each opening is a fresh panel: one opened again while the last
  // is still leaving starts anew rather than taking over the closed one.
  const feedbackPane = useLeaving(feedbackOpen && hasComments && !!room && !!feedbackMod, unavailable || reducedMotion() ? 0 : PANE_EXIT_MS);
  const feedbackOpenings = useRef(0);
  const feedbackWasOpen = useRef(false);
  if (feedbackOpen && !feedbackWasOpen.current) feedbackOpenings.current++;
  feedbackWasOpen.current = feedbackOpen;
  const closeLayers = (e: MouseEvent | KeyboardEvent) => {
    const button = e.currentTarget as HTMLElement;
    const focused = button.contains(button.ownerDocument.activeElement);
    setLayersOpen(false);
    if (!focused) return;
    // Focus goes back to More, which opened the pane, rather than being lost with the pane.
    const more = button.closest(".canvas-app")?.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]');
    if (more?.isConnected) more.focus({ preventScroll: true });
    else canvasRef.current?.focus({ preventScroll: true });
  };
  // Opened from the keyboard, Layers takes it: the list is how a shape is reached without a pointer, and it sits past the board
  // in the tab order. Asked once the menu that opened it has handed focus back; opened with the pointer, focus stays where it is.
  const byKey = useRef(false);
  useEffect(() => {
    const win = canvasRef.current?.ownerDocument.defaultView;
    const on = (e: Event) => { byKey.current = e.type === "keydown"; };
    for (const type of ["keydown", "pointerdown"]) win?.addEventListener(type, on, true);
    return () => { for (const type of ["keydown", "pointerdown"]) win?.removeEventListener(type, on, true); };
  }, []);
  useEffect(() => {
    const doc = canvasRef.current?.ownerDocument;
    if (!layersOpen || unavailable || !doc || !byKey.current) return;
    const t = setTimeout(() => {
      const at = doc.activeElement;
      // Still on the button that opened it, or on the board (the command menu): not once something else has been gone on to.
      if (doc.hasFocus() && (at === canvasRef.current || at === doc.body || at?.closest(".bar"))) layersRef.current?.querySelector<HTMLElement>('button[data-layer-id][tabindex="0"]')?.focus();
    }, LAYERS_FOCUS_MS);
    return () => clearTimeout(t);
  }, [layersOpen, unavailable]);
  // After an export: "Saved as canvas-board.png" in the notice at the bottom, which leaves by itself. It takes no focus, and
  // its own status role is the one announcement (the shell's toast is not used for it). A problem goes to the warning toast.
  const [exported, setExported] = useState<{ text: string; at: number } | null>(null);
  useEffect(() => {
    if (!exported) return;
    const t = setTimeout(() => setExported(null), EXPORT_NOTICE_MS);
    return () => clearTimeout(t);
  }, [exported]);
  const sayExport = (text: string, ok: boolean) => {
    if (!ok) { setExported(null); setToast(text); return; }
    // The person just asked for this, so it replaces an older warning rather than waiting behind it.
    setToast(null);
    setExported({ text, at: Date.now() });
  };
  const dismissExported = () => {
    // Dismiss pressed from the keyboard: focus goes back to the board rather than being lost with the notice.
    const canvas = canvasRef.current;
    const focused = canvas?.ownerDocument.activeElement?.closest(".export-notice");
    setExported(null);
    if (canvas && focused) canvas.focus({ preventScroll: true });
  };
  // A pane the shell has parked keeps a visible document: chat must not mark messages read that nobody can see.
  const [shown, setShown] = useState(true);
  useEffect(() => mini.onActive?.(setShown), []);
  const composingText = useRef<HTMLTextAreaElement | null>(null);
  // Typing into a sticky or text box grows it to hold the words (textFit.ts): the board eases the box taller, never
  // shorter, and the editor's words sit where the board draws them, so nothing jumps as the editor opens or closes.
  const editingShape = editing ? store.current.doc.get(editing) : undefined;
  const captioned = pictureOn(editingShape) !== null;
  const editBox = isBox(editingShape) && editingShape.kind !== "frame" && !captioned ? editingShape : undefined;
  // A frame's name is typed in a field of one line, above the frame where the name is drawn (frameLabel.ts).
  const naming = editingShape?.kind === "frame";
  // The words are typed at the size the shape has them drawn at (textSize.ts).
  // Looks chosen while typing (wordDraft.ts): the letters in the field, with where they stand and their face as the shape has them.
  const words = useWordDraft(editBox ? editing : null, editBox, draft, setDraft);
  const typedText = editBox ? words.text() : draft;
  const typedLook: WordLook | null = editBox ? { chars: words.chars, align: alignOf(editBox), place: placeOf(editBox), font: fontOfWords(editBox) } : null;
  const plainLook = !typedLook || (!typedLook.chars && !typedLook.font && (typedLook.align ?? usualAlign(editBox?.kind ?? "")) === usualAlign(editBox?.kind ?? "") && (typedLook.place ?? usualPlace(editBox?.kind ?? "")) === usualPlace(editBox?.kind ?? ""));
  const look = plainLook ? null : typedLook;
  const typedPx = textPx(editBox), textMeasure = measureFor(palette.current?.font ?? fontOf(stageRef.current), typedPx);
  // How tall a shape that is no note and no text box is with the words typed so far. Opened and not yet typed into, it is as it was;
  // a node of a mind map gets its size from its map.
  const roomTall = !editBox || !editing || grows(editBox.kind) || mind.text(editing, editBox.text ?? "") ? null
    : typedText === (editBox.text ?? "") && words.chars === looksOf(editBox) ? editBox.h : shapeHeightFor(editBox.kind, typedText, editBox.w, editBox.h, textMeasure, typedPx, look);
  useLayoutEffect(() => {
    const s = editing ? store.current.doc.get(editing) : undefined;
    if (!editing || !isBox(s) || !editBox) { endGrow(); return; }
    const t = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (!grows(s.kind)) {
      if (roomTall === null) endGrow(); else growTo(editing, s.h, roomTall, typedText, t, reducedMotion(), true);
      return;
    }
    growTo(editing, s.h, heightFor(s.kind, typedText, s.w, s.h, textMeasure, typedPx, look), typedText, t, reducedMotion());
  }, [editing, typedText, words.chars, typedPx, typedLook?.font, typedLook?.align, typedLook?.place, editBox?.h]);
  useEffect(() => () => endGrow(), []);
  /** How tall the shape typed in is once it has made room for the words. */
  const typedTall = editing && editBox ? roomTall ?? grownFor(editing, typedText) ?? editBox.h : 0;
  // A shape of the library holds its words in a part of it (moreShapes.ts): the field stands over that part, as tall as it is now, and is laid out as a plain box.
  const wholeBox = editBox && editing ? store.current.rectOf(editing) : undefined;
  const partOf = editBox && wholeBox && isMoreKind(editBox.kind) ? wordBox(editBox.kind, { ...wholeBox, y: wholeBox.y - (typedTall - wholeBox.h) / 2, h: typedTall }) : null;
  const area = { kind: partOf ? "rect" : editBox?.kind ?? "rect", box: partOf ?? editShape ?? { x: 0, y: 0, w: 0, h: 0 }, tall: partOf?.h ?? typedTall };
  // While the plain field gives way to the one for words with looks, losing the focus does not end the typing.
  const swapping = useRef(false), wasRich = useRef<ShapeId | null>(null);
  if (editing && words.rich && wasRich.current !== editing) swapping.current = true;
  wasRich.current = editing && words.rich ? editing : null;
  useLayoutEffect(() => { swapping.current = false; });
  /** The keys that change how the picked letters look. */
  const wordKey = (e: KeyboardEvent): boolean => {
    const c = editBox ? wordKeyOf(e) : null;
    if (c) { e.preventDefault(); words.change(c); }
    return !!c;
  };
  /** Enter in a list with dots or numbers starts its next line. A node of a mind map ends with Enter. */
  const listKey = (e: KeyboardEvent, at: { from: number; to: number }, put: (n: { from: number; to: number; put: string }) => void): boolean => {
    const next = editBox && editing && e.key === "Enter" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !isMindNode(editBox) ? nextListItem(typedText, at.from, at.to) : null;
    if (next) { e.preventDefault(); put(next); }
    return !!next;
  };
  // Comment markers (commentMotion.ts): a new one drops in, and the Comments count pops when someone else adds a comment.
  // What is already there when a board's comments open is taken in quietly; another board starts afresh.
  const commentsKey = room ? JSON.stringify([room.scope.key, room.name]) : "";
  const seenPins = useRef<{ key: string; ids: Set<string> | null; arrived: Set<string> }>({ key: commentsKey, ids: null, arrived: new Set() });
  const seenThreads = useRef<{ key: string; ids: Set<string> | null }>({ key: commentsKey, ids: null });
  if (seenPins.current.key !== commentsKey) seenPins.current = { key: commentsKey, ids: null, arrived: new Set() };
  for (const id of freshSince(seenPins.current, fs.status === "live", pins.keys())) seenPins.current.arrived.add(id);
  const countRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (seenThreads.current.key !== commentsKey) seenThreads.current = { key: commentsKey, ids: null };
    if (newFromOthers(seenThreads.current, fs.status === "live", views, me.id)) replay(countRef.current, "data-pop", "canvas-count-pop");
  }, [views, fs.status, commentsKey, me.id]);
  /** Choosing a comment: the board glides to its frame (App.tsx) and the frame's marker rings once. */
  const showComment = (id: ShapeId) => {
    showFrame(id);
    replay(markerOf(pinsRef.current, id), "data-pulse", "canvas-pin-pulse");
  };
  const chatCloseRequest = useRef<() => void>();
  // The Chat count pops once, as the Comments count does, when someone else writes while the panel is closed. What is
  // already unread when a chat opens is taken in quietly; another chat starts afresh. No sound, no announcement.
  const chatCountRef = useRef<HTMLSpanElement>(null);
  const seenUnread = useRef<{ key: string; n: number | null }>({ key: chat.identity, n: null });
  useEffect(() => {
    const seen = seenUnread.current;
    if (seen.key !== chat.identity) { seen.key = chat.identity; seen.n = null; }
    if (chat.status !== "ready") return;
    const before = seen.n;
    seen.n = chat.unread;
    if (before !== null && chat.unread > before && !chatOpen) replay(chatCountRef.current, "data-pop", "canvas-count-pop");
  }, [chat.unread, chat.status, chat.identity, chatOpen]);
  // The shape tab shows the shape tool in use, else the last one used (a key or the picker can choose any of them).
  const lastShape = useRef(FIRST_SHAPE);
  const [allNotes, setAllNotes] = useState(false);
  const keysHelp = useKeyboardHelp(!nav.presenting);
  const barRef = useRef<HTMLElement>(null);
  const narrow = useNarrow(barRef), tight = useNarrow(barRef, TIGHT_BAR) && !readOnly, faces = useNarrow(barRef, FEW_FACES_BAR) ? (tight ? 0 : narrow ? 1 : 2) : undefined;
  /** Opens Export under a button of the bar, where its own is not drawn. */
  const openExport = useRef<((under: HTMLElement) => void) | null>(null);
  const floating = useNarrow(barRef, FLOAT_ACTIONS) || narrow;
  const barRoom = p.sproutOn && !readOnly && tool === "select" && sproutFor(store.current, selection, vp.zoom) ? SPROUT_ROOM : 0;
  /** Who is here, opened by its own button and by the count after the faces. */
  const [hereOpen, setHereOpen] = useState(false);
  const inUse = SHAPE_TOOLS.find((t) => t.value === tool);
  if (inUse) lastShape.current = inUse;
  // Drawing by hand is one tab: the pen or the highlighter, whichever was last in hand. The tray has the rest.
  const inkTab = isInkTool(tool) ? tool : p.ink?.choices.tool ?? "pen";
  const tabs = TOOLS.filter((t) => TAB_TOOLS.includes(t.value) || t === lastShape.current || t.value === inkTab);
  const tabName = (t: ToolEntry) => (isInkTool(t.value) ? "Draw" : t.label);
  const forYou = p.asks?.mine.size ?? 0;
  const toggleWorkshop = () => {
    if (!workshopOpen) setWorkshopOpen(true);
    else if (workshopCloseRequest.current) workshopCloseRequest.current(() => setWorkshopOpen(false));
    else setWorkshopOpen(false);
  };
  const toggleChat = () => {
    if (chatOpen && chatCloseRequest.current) chatCloseRequest.current();
    else setChatOpen(!chatOpen);
  };
  const commentFocus = useRef<{ room: CanvasRoom; frame: ShapeId; source: Element | null }>();
  const currentComment = (move: NonNullable<typeof commentFocus.current>) =>
    feedbackOpen && move.room === room && move.frame === focus;
  const startComment = (event: MouseEvent) => {
    if (!room || !focus) return;
    const doc = (event.currentTarget as HTMLButtonElement).ownerDocument;
    commentFocus.current = { room, frame: focus, source: doc.activeElement };
    commentOnFrame();
  };
  const closeFeedback = () => { commentFocus.current = undefined; setFeedbackOpen(false); };
  const feedbackCloseRequest = useRef<() => void>();
  const toggleFeedback = () => {
    if (!feedbackOpen) setFeedbackOpen(true);
    else if (feedbackCloseRequest.current) feedbackCloseRequest.current();
    else closeFeedback();
  };
  const focusFromComment = (field: HTMLTextAreaElement) => {
    const move = commentFocus.current;
    if (!move || !currentComment(move)) return;
    commentFocus.current = undefined;
    const { activeElement, body } = field.ownerDocument;
    if (!activeElement || activeElement === body || activeElement === move.source) field.focus({ preventScroll: true });
  };
  const [readRequest, setReadRequest] = useState(0);
  const inspectReply = useRef<{ room: CanvasRoom; frame: ShapeId | null; source: EventTarget | null; composeRequest: number; marker?: true }>();
  const isInspectReply = (move: NonNullable<typeof inspectReply.current>) =>
    feedbackOpen && move.room === room && move.frame === focus && move.composeRequest === composeRequest;
  useLayoutEffect(() => {
    if (inspectReply.current && !isInspectReply(inspectReply.current)) inspectReply.current = undefined;
    if (commentFocus.current && !currentComment(commentFocus.current)) commentFocus.current = undefined;
  });
  const focusFromRead = (heading: HTMLHeadingElement) => {
    const move = inspectReply.current;
    if (!move || !isInspectReply(move)) return false;
    inspectReply.current = undefined;
    const doc = heading.ownerDocument;
    // Unlike Inspect, a marker stays mounted. Only follow its focus if the marker still owns it.
    if (move.marker) {
      if (doc.hasFocus() && doc.activeElement === move.source) heading.focus({ preventScroll: true });
      return true;
    }
    // Inspect has unmounted. Keep any newer focus while Comments was loading.
    if (move.source && (doc.activeElement === move.source || doc.activeElement === doc.body || !doc.activeElement)) {
      heading.focus({ preventScroll: true });
    }
    return true;
  };

  const inspectPinTitle = useRef<HTMLHeadingElement>(null);
  const inspectPinFocus = useRef<{ board: CanvasRoom; feedback: FeedbackRoomView["room"]; actor: string; shape: ShapeId; source: HTMLButtonElement }>();
  const [, requestInspectPinFocus] = useState(0);
  useLayoutEffect(() => {
    const move = inspectPinFocus.current;
    if (!move) return;
    const doc = move.source.ownerDocument;
    if (!reviewOn || !reviewOpen || !shown || nav.presenting || past.open || unavailable ||
        move.board !== room || move.feedback !== feedback.room || move.actor !== me.id ||
        move.shape !== onlySelected || !pins.has(move.shape) || !move.source.isConnected ||
        !doc.hasFocus() || frameHidden(doc) || doc.activeElement !== move.source) {
      inspectPinFocus.current = undefined;
      return;
    }
    const title = inspectPinTitle.current;
    if (!title?.isConnected || title.ownerDocument !== doc) return;
    // The pin opened these comments, not the shape editing fields above them. Scroll the heading into view on focus.
    inspectPinFocus.current = undefined;
    title.focus();
  });

  // A teammate can delete the focused row. Remember its position before the keyed DOM changes, then keep keyboard
  // focus in the Layers list. Never select the fallback or replace focus that has already moved elsewhere.
  const oldLayers = layersRef.current;
  const active = oldLayers?.ownerDocument.activeElement;
  const focused = active instanceof HTMLButtonElement && oldLayers?.contains(active) && active.dataset.layerId ? active : null;
  const removed = focused && !order.includes(focused.dataset.layerId as ShapeId) ? focused : null;
  const rowIndex = removed && oldLayers ? [...oldLayers.querySelectorAll("button[data-layer-id]")].indexOf(removed) : -1;
  useLayoutEffect(() => {
    const layers = layersRef.current;
    if (!removed || removed.isConnected || rowIndex < 0 || !layers || !layersOpen || unavailable) return;
    const doc = layers.ownerDocument;
    if (doc.activeElement && doc.activeElement !== doc.body && doc.activeElement !== removed) return;
    // Not the fading copy of the row that just went.
    const rows = layers.querySelectorAll<HTMLButtonElement>("li:not([data-exit]) > button[data-layer-id]");
    const next = rows[Math.min(rowIndex, rows.length - 1)];
    if (next) next.focus(); else canvasRef.current?.focus({ preventScroll: true });
  });

  // A teammate can remove the shape under a focused inline editor. Give its private recovery a keyboard entry
  // point only when that exact field owned focus, and only after it retires with no newer focus.
  const notesRef = useRef<HTMLDivElement>(null);
  const seenTextConflicts = useRef(textConflicts);
  const recovered = textConflicts.filter(copy => copy.reason === "removed" && !seenTextConflicts.current.some(seen => seen.id === copy.id));
  const stage = stageRef.current;
  const localFocus = shown && stage?.ownerDocument.hasFocus() ? stage.ownerDocument.activeElement : null;
  const recovery = recovered.length === 1 ? recovered[0] : undefined;
  const retiredEditor = recovery && !editing && localFocus instanceof HTMLElement && stage?.contains(localFocus) &&
    localFocus.matches(".text-edit") && typedIn(localFocus) === recovery.text ? localFocus : null;
  useLayoutEffect(() => {
    seenTextConflicts.current = textConflicts;
    if (unavailable || !recovery || !retiredEditor || retiredEditor.isConnected) return;
    const doc = retiredEditor.ownerDocument, notes = notesRef.current;
    if (!doc.hasFocus() || doc.activeElement !== doc.body || notes?.ownerDocument !== doc) return;
    const exact = notes.querySelector<HTMLElement>(`[data-removed-text="${recovery.id}"]`);
    // If another notice is above the recovery, keep the usual explicit disclosure rather than forcing it open.
    (exact ?? notes.querySelector<HTMLButtonElement>("button.note-more"))?.focus();
  });

  // A notice (the delete notice with Undo, a problem), Comments or Chat can go while it has keyboard focus: its own
  // button, a time-out, Escape, the "Close without keeping…" dialog inside it. Remember the focused element before the DOM
  // changes; if it went with them and focus fell to the page, hand it back to the panel's toolbar button (Comments, or
  // Chat while it shows), else to the board, never to nothing. Focus moving inside a panel that stays is the panel's own
  // business: this only acts once the whole notice or panel is gone. A button on a note under the toolbar or over the board
  // ("Stop", "Dismiss") and one for the selection ("Delete") goes as it is pressed: that one hands it to the board.
  const lostFocus = useRef<{ from: Element; to: "board" | "comments" | "chat" } | null>(null);
  {
    const at = stageRef.current?.ownerDocument.activeElement;
    const app = stageRef.current?.closest(".canvas-app");
    const notice = at && app?.contains(at) ? at.closest(".mini-toast") : null;
    const panel = at && app?.contains(at) && !notice ? at.closest('.chat.feedback, .chat[data-mini-region="chat"]') : null;
    lostFocus.current = notice ? { from: notice, to: "board" } : panel ? { from: panel, to: panel.classList.contains("feedback") ? "comments" : "chat" }
      : at && app?.contains(at) && at.closest(PRESSED_AWAY) ? { from: at, to: "board" } : null;
  }
  useLayoutEffect(() => {
    const lost = lostFocus.current;
    lostFocus.current = null;
    // A panel sliding away or a notice fading (useLeaving.ts) is gone for the keyboard, though still on screen.
    const leaving = !!lost?.from.isConnected && !!lost.from.closest("[data-leaving]");
    if (!lost || (lost.from.isConnected && !leaving)) return;
    const doc = lost.from.ownerDocument;
    // A peer can retire this notice while Canvas is parked; only the foreground board owns this focus handback.
    if (lost.from.classList.contains("sketch-since") && (!doc.hasFocus() || frameHidden(doc))) return;
    const active = doc.activeElement;
    const board = canvasRef.current;
    // A dialog in the panel ("Close without keeping…") that went with it hands focus to what stands nearest, the board.
    const stoodIn = lost.to !== "board" && !!board && active === board;
    if (active && active !== doc.body && !stoodIn && !(leaving && lost.from.contains(active))) return;
    const label = lost.to === "comments" ? "Comments" : lost.to === "chat" ? "Chat" : null;
    const toggle = label ? board?.closest(".canvas-app")?.querySelector<HTMLButtonElement>(`.bar button[aria-label^="${label}"]`) : null;
    toggle?.focus({ preventScroll: true });
    if (doc.activeElement === toggle && toggle) return;
    if (board?.isConnected && !board.hidden) board.focus({ preventScroll: true });
  });

  // The notice at the bottom: one at a time, a problem or a paste status first, then the note after a delete, then the
  // note after an export. Dismissed, undone or timed out, it fades and lifts a little before it goes (useLeaving.ts),
  // inert and hidden from screen readers meanwhile; a new notice takes its place at once instead of stacking on it.
  const notice: { key: string; cls: string; node: JSX.Element } | null = toast || mind.pasteStatus
    ? { key: "warn", cls: mind.pasteStatus ? "toast-wrap with-paste-status" : "toast-wrap", node: <>
        {mind.pasteStatus && <div role="status" class="mini-toast mind-paste-status" data-mini-region="mind-paste-status" data-mini-region-label="Mind map paste">
          <span class="tt">
            {mind.pasteStatus === "pending" ? "Waiting for the shared board to confirm this paste."
              : mind.pasteStatus === "unconfirmed" ? "This mind map paste couldn’t be confirmed."
                : `Confirmed ${mind.pasteStatus.confirmed} of ${mind.pasteStatus.total} changes from this paste.`}
            {mind.pasteStatus !== "pending" && <span class="ts"> Check the board before pasting again.</span>}
          </span>
          {mind.pasteStatus !== "pending" && <IconButton icon="x" label="Dismiss paste status" onClick={(e) => {
            const canvas = canvasRef.current;
            const focused = canvas && canvas.ownerDocument.activeElement === e.currentTarget;
            mind.dismissPasteStatus();
            if (focused) canvas.focus({ preventScroll: true });
          }} />}
        </div>}
        {toast && <Toast icon={toast === p.goodToast ? "check" : "warn"} text={toast} onDismiss={() => setToast(null)} />}
      </> }
    : p.landed ? { key: "landed", cls: "toast-wrap", node: <ArrivalNotice {...p.landed} onUndo={p.undoLanded} onBack={p.openLandedBack} onDismiss={p.dismissLanded} /> }
    : p.pasteOffer ? { key: "pasted", cls: "toast-wrap", node: <Toast icon="note" text={p.pasteOffer.words} action={p.pasteOffer.make} onAction={p.takePasteOffer} onDismiss={p.dropPasteOffer} /> }
    : p.plan?.notice ? { key: `planned:${p.plan.notice.at}`, cls: "toast-wrap", node: p.plan.notice.node }
    : p.things?.notice ? { key: `moved:${p.things.notice.at}`, cls: "toast-wrap", node: p.things.notice.node }
    : p.deleted ? { key: "deleted", cls: "toast-wrap", node: <Toast icon={p.deletedIcon ?? "trash"} text={p.deleted} action="Undo" onAction={p.undoDelete} onDismiss={p.dismissDeleted} /> }
    : p.copies?.notice ? { ...p.copies.notice, cls: "toast-wrap" }
    : p.lineUpNote ? { key: "lineup", cls: "toast-wrap", node: <LineUpNote {...p.lineUpNote} /> }
      : exported ? { key: "exported", cls: "toast-wrap export-notice", node: <Toast icon="check" text={exported.text} onDismiss={dismissExported} /> }
        : null;
  // Last, and quiet: new cards from a session on this board (Labs, Trail; sessionInStep.ts) wait behind every other notice.
  const news = p.sessionNews ? { key: `session-news:${p.sessionNews.arrival}`, cls: "toast-wrap", node: <SessionNewsLine {...p.sessionNews} /> } : null;
  // Quieter still: what Builder changed on a sketch since you looked (Labs, Trail; SketchSinceLine.tsx).
  const since = p.sketchSince ? { key: `sketch-since:${p.sketchSince.frame}`, cls: "toast-wrap", node: <SketchSinceLine {...p.sketchSince} /> } : null;
  // Last of all: what is new in the project this board is of (Labs: Projects; useProjectBoard.tsx).
  const offer = p.projectOffer ? { key: `project-offer:${p.projectOffer.board}`, cls: "toast-wrap", node: <ProjectBoardLine {...p.projectOffer} /> } : null;

  // The notes under the toolbar share one slot, most urgent first; the rest wait behind "Show N more notes".
  const notes: { key: string; node: JSX.Element }[] = [];
  if (error) notes.push({ key: "error", node: <><ErrorNote error={error} />{retryOpen && <Button size="sm" onClick={retryOpen}>Retry opening the board</Button>}</> });
  if (incomplete) notes.push({ key: "incomplete", node: (
    <div class="cap-note" role="alert" data-mini-region="save-note" data-mini-region-label="Incomplete edit">
      <span>Confirmed {incomplete.confirmed} of {incomplete.confirmed + incomplete.missing.length} changes during this edit. Undo includes only changes confirmed then. Other changes can sync later; check the board before retrying.</span>
      <Button size="sm" kind="ghost" onClick={() => setIncomplete(null)}>Dismiss</Button>
      <details class="set-disc">
        <summary>Not confirmed during this edit ({incomplete.missing.length})</summary>
        {/* biome-ignore lint/a11y/useSemanticElements: words to read, not a set of form fields */}
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
        <div role="group" aria-label="Unconfirmed shapes" tabIndex={0} style={{ maxHeight: "6rem", overflow: "auto" }}>
          {incomplete.missing.map((id, i) => <Fragment key={id}>{i > 0 && ", "}<span title={id}>{shapeName(store.current.doc.get(id))}</span></Fragment>)}
        </div>
      </details>
    </div>
  ) });
  for (const [i, copy] of textConflicts.entries()) notes.push({ key: `text-${copy.id}`, node: (
    <section class="cap-note" data-removed-text={copy.reason === "removed" ? copy.id : undefined} tabIndex={copy.reason === "removed" ? -1 : undefined}
      aria-label={textConflicts.length > 1 ? `Unsaved shape edit ${i + 1}` : "Unsaved shape edit"}>
      <p role="alert">{copy.reason === "removed"
        ? "Someone removed this shape while you were editing. Your text was not added to the board."
        : copy.reason === "access" ? "You can no longer open this board, so your text was not added. Your copy is kept here."
        : copy.reason === "offline" ? "You wrote this without a connection, and it could not be added to the board. Your copy is kept here."
        : copy.reason === "unconfirmed" ? "Mini could not confirm that this text was added to the board. Your copy is kept here."
        : copy.reason === "long" ? `A shape holds at most ${MAX_TEXT} characters, so this text was not added to the board. Your copy is kept here.`
          : "Someone changed this shape’s text while you were editing. Your text was not added to the board."}</p>
      <textarea class="inp" aria-label="Your unsaved shape text" rows={2} value={copy.text} readOnly />
      <Button size="sm" kind="ghost" onClick={copy.dismiss}>Dismiss unsaved text</Button>
    </section>
  ) });
  if (p.removed) { const { text, putBack } = p.removed; notes.push({ key: "removed", node: (
    <div class="cap-note board-removed" role="status" data-mini-region="removed-note" data-mini-region-label="Removed board">
      <span>{text}</span>
      {putBack && <Button size="sm" onClick={putBack}>Put it back</Button>}
    </div>
  ) }); }
  if (cap.state !== "ok") notes.push({ key: "limit", node: (
    <p class="cap-note" role="status" data-mini-region="limit-note" data-mini-region-label="Limit note">
      {cap.state === "full" ? fullMessage(cap.max) : `This board holds ${count} of ${cap.max} shapes and connectors. Start another board for more.`}
    </p>
  ) });
  if (surf.on && selectedLink?.others?.length && !readOnly) notes.push({ key: "versions", node: (
    <fieldset class="surface-strip" aria-label="Where else this sticky lives" data-mini-region="surface" data-mini-region-label="Also on">
      <VersionsPrompt line={VERSIONS_LINE} press={VERSIONS_PRESS} title="Which version should this sticky keep?" sub={VERSIONS_SUB}
        versions={surfaceVersions(selectedLink)} onKeep={keepVersion} />
    </fieldset>
  ) });
  else if (surf.on && selectedLink && (selectedLink.elsewhere.length > 0 || selectedLink.pending)) notes.push({ key: "also-on", node: (
    <fieldset class="surface-strip" aria-label="Where else this sticky lives" data-mini-region="surface" data-mini-region-label="Also on">
      {selectedLink.elsewhere.length > 0 && <span>{alsoOnLine(selectedLink)}</span>}
      {longLine(selectedLink) && <span role="status">{longLine(selectedLink)}</span>}
      {selectedLink.pending && <span role="status">On its way to {selectedLink.pending.appName}…</span>}
      {selectedLink.elsewhere.map((e) => <Button key={e.app} size="sm" kind="ghost" onClick={() => surfaceApi()?.open(selectedLink.id, e.app)}>{openLabel(e)}</Button>)}
      {!readOnly && !selectedLink.pending && canPutHere() && surfaceTargets(CANVAS_APP, selectedLink, [NOTES_APP]).filter((t) => !t.where && !t.pending).map((t) => (
        <Button key={t.app} size="sm" kind="ghost" icon="note" onClick={putInNotes} title="The same sticky as a note in Notes on this device, not a copy: edit it in either place">{t.put}</Button>
      ))}
      <span class="grow" />
      {!readOnly && selectedLink.elsewhere.length > 0 && <Button size="sm" kind="ghost" onClick={separateSticky} title="This sticky and the other places keep their words and stop following each other">Make a separate copy</Button>}
    </fieldset>
  ) });
  if (surf.on && selectedSticky && !(selectedLink && (selectedLink.elsewhere.length > 0 || selectedLink.pending)) && !readOnly && canPutHere()) notes.push({ key: "show-elsewhere", node: (
    <fieldset class="surface-strip" aria-label="Show this sticky elsewhere" data-mini-region="surface" data-mini-region-label="Show elsewhere">
      <span class="grow" />
      {surfaceTargets(CANVAS_APP, undefined, [NOTES_APP]).map((t) => (
        <Button key={t.app} size="sm" kind="ghost" icon="note" onClick={putInNotes} title="The same sticky as a note in Notes on this device, not a copy: edit it in either place">{t.put}</Button>
      ))}
    </fieldset>
  ) });
  // Offline is a quiet fact, not a problem: it yields to any error and to a paste waiting on the shared board.
  if (rs.status === "offline" && !error && !mind.pasteStatus) notes.push({ key: "offline", node: (
    <p class="board-offline" data-mini-region="offline-note" data-mini-region-label="Offline note">
      {readOnly ? "You are offline. The board may be out of date." : "You are offline. Changes are kept on this device and sent when you are back."}
    </p>
  ) });

  // What teammates did here since you last looked waits for its turn too, and only while no note under the toolbar needs reading
  // and no panel is open whose message box it could lie over.
  // On a phone Layers and the other panel are sheets in one place: the one asked for last lies on top.
  const side = feedbackOpen ? "comments" : chatOpen ? "chat" : workshopOpen ? "workshop" : reviewOpen ? "inspect" : p.outcomes?.open ? "outcomes" : "";
  const sheets = useRef({ layers: false, side: "", front: "side" });
  if (layersOpen && !sheets.current.layers) sheets.current.front = "layers";
  else if (side && side !== sheets.current.side) sheets.current.front = "side";
  sheets.current.layers = layersOpen;
  sheets.current.side = side;
  const covered = feedbackOpen || chatOpen || workshopOpen || reviewOpen || p.outcomes?.open || (narrow && (layersOpen || p.parts?.open));
  const boardSince = p.boardSince && !covered && (p.boardSince.going || notes.length === 0) ? { ...p.boardSince, cls: "toast-wrap" } : null;
  const bottomNotice = useLeavingValue(notice ?? news ?? boardSince ?? since ?? (p.copies?.line ? { ...p.copies.line, cls: "toast-wrap" } : null) ?? offer, unavailable || reducedMotion() ? 0 : NOTICE_EXIT_MS);

  // The More menu: what a person reaches for now and then, each row only when it applies. The rest waits behind "More…".
  const moreDaily: MoreRow[] = [];
  // With a selection, its words can go to another app (handoff.ts); the rows show only then, first, as they are about it.
  const sending = selection.length > 0 && !nav.presenting && !!p.sendSelection;
  if (sending && p.sendSelection) {
    const send = p.sendSelection;
    moreDaily.push({ label: "Make an app from this", icon: "puzzle", run: () => send("builder") });
    moreDaily.push({ label: "Start a session about this", icon: "users", run: () => send("creative") });
    if (p.askAgent) moreDaily.push({ label: "Ask the Agent about this", icon: "agent", run: p.askAgent });
    if (p.shareSelection) moreDaily.push({ label: "Send to…", icon: "send", run: p.shareSelection });
    const end = moreDaily.at(-1);
    if (end) end.last = true;
  }
  // Beside "New team board" the other one says whose it is.
  if (p.newBoard) moreDaily.push({ label: p.newTeamBoard ? "New private board" : "New board", icon: "plus", run: p.newBoard });
  if (p.newTeamBoard) moreDaily.push({ label: "New team board", icon: "users", run: p.newTeamBoard });
  if (p.shareBoard) moreDaily.push({ label: "Share with the team", icon: "share", run: p.shareBoard });
  if (p.removedBoards) moreDaily.push({ label: "Removed team boards", icon: "undo", run: p.removedBoards });
  if (p.moveBoard) moreDaily.push({ label: MOVE_WORK_LABEL, icon: "move", run: p.moveBoard });
  if (nav.canPresent) moreDaily.push({ label: "Present frames as slides", icon: "present", run: nav.startPresent });
  // With something selected those rows come first, and the ones that start something new wait behind "More…" to keep the menu short.
  const starting: MoreRow[] = readOnly ? [] : [
    { label: "Start from a layout…", icon: "grid", run: () => p.setLayoutPicker("all") },
    { label: "New mind map", icon: "plus", run: mind.start },
  ];
  if (!selection.length) moreDaily.push(...starting);
  if (diagram.shown) moreDaily.push({ label: "Describe a diagram", icon: "wand", run: diagram.open });
  moreDaily.push({ label: "Layers", icon: "layers", check: layersOpen, run: () => setLayersOpen(!layersOpen) });
  if (p.parts && room) { const parts = p.parts; moreDaily.push({ label: "Parts", icon: "puzzle", check: parts.open, run: () => parts.setOpen(!parts.open) }); }
  // Once More has closed, so that Export takes its place and the keyboard.
  if (tight && !unavailable) moreDaily.push({ label: "Export…", icon: "download", run: () => { const under = barRef.current?.querySelector<HTMLElement>(':scope > [aria-label="More"]'); if (under) void Promise.resolve().then(() => openExport.current?.(under)); } });
  // A narrow pane folds Comments and the zoom figure into More; wide, they are on the bar.
  if (narrow && room && hasComments) moreDaily.push({ label: "Comments", icon: "chat", check: feedbackOpen, sub: openWords(openThreads, forYou) || undefined, run: toggleFeedback });
  if (chat.status !== "off") moreDaily.push({ label: "Chat", icon: "users", check: chatOpen, sub: chat.unread > 0 && !chatOpen ? `${chat.unread} unread` : undefined, run: toggleChat });
  if (team) moreDaily.push({ label: "Workshop", icon: "list", check: workshopOpen, run: toggleWorkshop });
  // With shapes selected, or nothing to list yet, it waits behind "More…" to keep the menu short.
  const outcomesFirst = p.outcomes?.some && !selection.length;
  if (p.outcomes && outcomesFirst) moreDaily.push(p.outcomes.row);
  if (reviewOn && room) moreDaily.push({ label: "Inspect", icon: "eye", check: reviewOpen, run: () => setReviewOpen(!reviewOpen) });
  const moreRest: MoreRow[] = narrow ? [
    { label: "Zoom to fit", icon: "map", sub: `Now ${Math.round(vp.zoom * 100)}%`, run: fit },
    { label: "Zoom in", icon: "plus", run: () => zoomBy(1.25) },
    { label: "Zoom out", icon: "minus", run: () => zoomBy(1 / 1.25) },
  ] : [];
  if (selection.length) moreRest.unshift(...starting);
  if (p.boardFiles?.open) { const bring = p.boardFiles.open; moreRest.push({ label: "Import a board…", icon: "folder", run: () => bring() }); }
  if (p.layOut?.row) moreRest.push(p.layOut.row);
  if (p.layPages?.row) moreRest.push(p.layPages.row);
  // One row for both: what is selected, or the whole board when nothing is. The words beside it say which.
  if (p.addToTask && room && !nav.presenting) { const add = p.addToTask, what = selection.length > 0 ? "selection" : "board"; moreRest.push({ label: ADD_WORK_LABEL, icon: ADD_WORK_ICON, sub: what === "board" ? "This board" : "Selection", run: () => add(what) }); }
  if (p.outcomes && !outcomesFirst) moreRest.push(p.outcomes.row);
  if (p.stands?.open && !nav.presenting && !past.open) moreRest.push({ label: STANDS_LIST, icon: "list", run: p.stands.open });
  if (p.overview) { const ov = p.overview; moreRest.push({ label: "Overview", icon: "map", check: ov.on, run: () => ov.set(!ov.on) }); }
  moreRest.push(
    { label: "Board history", icon: "history", disabled: !past.available, run: past.show },
  );
  // The menu a right-click opens, and Shift+F10 or the menu key from the keyboard: on the shapes under the pointer, which
  // are picked first when they were not, or on the empty board. `at` is the board point it was opened on.
  const [pressed, setPressed] = useState<{ x: number; y: number; at: { x: number; y: number }; on: "selection" | "board"; inList?: boolean; /** The locked shape it was opened on. */ locked?: ShapeId } | null>(null);
  const finger = useRef(false);
  const noMenu = !p.pressMenu || unavailable || !room || rs.status === "loading" || nav.presenting || past.open;
  const openPressMenu = (e: MouseEvent) => {
    e.preventDefault();
    // A finger held on the board starts a selection box (tools.ts); it opens no menu.
    if (noMenu || finger.current || !p.pressMenu) return;
    // Ctrl and a click on a Mac began as an ordinary press: let go of what it took hold of.
    if (!editing) p.dispatch({ type: "cancel" });
    const { at, shape, locked } = p.pressMenu.under(e);
    if (locked) { if (selection.length) setSelection([]); setPressed({ x: e.clientX, y: e.clientY, at, on: "board", locked }); return; }
    if (shape ? !selection.includes(shape) : selection.length > 0) setSelection(shape ? [shape] : []);
    setPressed({ x: e.clientX, y: e.clientY, at, on: shape ? "selection" : "board" });
  };
  const keyPressMenu = (e: KeyboardEvent) => {
    if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
    if (e.defaultPrevented || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const stage = stageRef.current?.getBoundingClientRect();
    if (noMenu || !stage) return;
    // Beside the first selected shape while it is in view, else in the middle of the board.
    const b = selection[0] !== undefined ? store.current.bounds(selection[0]) : undefined;
    const within = (v: number, size: number) => Math.min(Math.max(v, 0), size);
    const x = b ? within((b.x + b.w - vp.x) * vp.zoom, stage.width) : stage.width / 2, y = b ? within((b.y - vp.y) * vp.zoom, stage.height) : stage.height / 2;
    setPressed({ x: stage.left + x, y: stage.top + y, at: { x: vp.x + x / vp.zoom, y: vp.y + y / vp.zoom }, on: selection.length ? "selection" : "board" });
  };
  // The same menu on a row of Layers, which is picked first when it was not.
  const openLayerMenu = (id: ShapeId, x: number, y: number) => {
    if (noMenu) return;
    if (!editing) p.dispatch({ type: "cancel" });
    if (!selection.includes(id)) setSelection([id]);
    setPressed({ x, y, at: { x: 0, y: 0 }, on: "selection", inList: true });
  };
  const hiddenIds = layersPane.mounted && store.current.off.size ? order.filter((id) => isHidden(store.current.doc.get(id))) : [];
  /** The row of Layers being typed in, if any. */
  const [renaming, setRenaming] = useState<ShapeId | null>(null);
  /** Type a shape's words in its row; the ones a row has no room for are typed on the board, brought into view. */
  const startRename = (id: ShapeId) => {
    const s = store.current.doc.get(id);
    if (readOnly || !isKnown(s)) return;
    if (inOneLine(s)) { setRenaming(id); return; }
    nav.goTo([id]);
    p.dispatch({ type: "edit", id });
  };
  // A teammate can take the last picked shape off the board under the open menu: there is nothing left for it to act on.
  const menuUp = pressed && !noMenu && (pressed.on === "board" || selection.length > 0) ? pressed : null;
  useEffect(() => { if (pressed && !menuUp) setPressed(null); });
  const menuActs: ContextActs | null = menuUp && p.pressMenu ? {
    edit: (id) => (menuUp.inList && p.renameShape ? startRename(id) : p.dispatch({ type: "edit", id })),
    cut: p.pressMenu.clipboard.cut, copy: p.pressMenu.clipboard.copy, paste: () => p.pressMenu?.clipboard.paste(menuUp.inList ? undefined : menuUp.at),
    duplicate: p.pressMenu.duplicate, frame: p.pressMenu.frame, unframe: p.pressMenu.unframe, stack: p.stacks?.can() === "make" ? { make: p.stacks.make } : p.stacks?.can() === "loose" && onlySelected ? { loose: () => p.stacks?.loose(onlySelected) } : undefined, reshape: p.pressMenu.reshape, moreShapes: p.library ? () => p.library?.open("shape") : undefined, textSize: p.pressMenu.textSize, words: (c) => p.setWords?.(c), style: openStyle, centreLabel: p.pressMenu.centreLabel, copyLook: p.pressMenu.copyLook, pasteLook: p.pressMenu.pasteLook(), order: reorderSelection, tidyUp: () => p.lineUp?.(), remove: removeSelection,
    ...(p.addToTask ? { addToTask: () => p.addToTask?.("selection") } : {}),
    copyLink: () => (focus ? nav.copyLink([focus], "frame") : nav.copyLink(selection, "selection")),
    zoomToSelection: () => nav.goTo(selection), add: (kind) => p.pressMenu?.add(kind, menuUp.at),
    selectAll: () => setSelection(selectable(store.current)), selectAlike: (by) => setSelection(alike(store.current.doc, selectable(store.current), selection, by)), fit, layouts: () => p.setLayoutPicker("all"), apps: () => p.things?.add?.(), commandMenu: nav.openMenu, find: p.openFind,
    // A shape unlocked where it was pressed is picked, as a press on it now does.
    flag: (flag, on) => { const { locked } = menuUp; p.flagLayer?.(locked ? [locked] : selection, flag, on); if (locked) setSelection([locked]); },
  } : null;
  const toggleCommenting = () => { setCommenting(!commenting); setComposeFor(null); };
  if (canAnnotate) moreRest.push({ label: "Comment for the Agent", icon: "agent", check: commenting, run: toggleCommenting });
  if (placeBoard(room) && kv) moreRest.push({ label: "Pin this board", icon: "bookmark", check: pinnedNow, run: () => void togglePin() });
  moreRest.push({ label: "Keyboard shortcuts", icon: "keyboard", shortcut: "?", run: keysHelp.show });

  // What applies to the selection: Delete, Arrange and Copy link, together. On a wide pane they sit in the toolbar after
  // Undo and Redo; on a narrow one they float at the foot of the board, so the toolbar keeps one row and does not jump.
  const selLeaves = useExitPicture<HTMLFieldSetElement>();
  const selActions = selection.length > 0 && !nav.presenting ? (
    // A fieldset, so the buttons are one named group ("Selection") for a screen reader, as the sticky's surface strip is.
    <fieldset ref={selLeaves} class={floating ? "sel-group sel-float" : "group sel-group"} aria-label="Selection">
      {hasSel && <IconButton icon="trash" label="Delete" shortcut="Delete" onClick={removeSelection} />}
      {hasSel && <ArrangeMenu count={tidyTargets(store.current, selection).length} loose={tidyScope(store.current, selection).ids.length} onOrder={reorderSelection} onTidy={tidy} onLineUp={p.lineUp ?? null} onStack={p.stacks?.can() === "make" ? () => p.stacks?.make() : null} />}
      {floating && canComment && focus && <IconButton icon="chat" label={`Comment on ${commentFrameName(focus)}`} onClick={startComment} />}
      <IconButton icon="link" label={focus ? "Copy link to this frame" : "Copy link to selection"} onClick={() => (focus ? nav.copyLink([focus], "frame") : nav.copyLink(selection, "selection"))} />
    </fieldset>
  ) : null;
  // The toolbar readout marks a zoom under way (zoomReadout.ts); it is the one place the zoom is shown.
  const zoomStirring = useZoomStirring(vp.zoom);
  // The board's own words on its status line (boardSay.ts): a shape this person added and the way back, a tool picked
  // from the keyboard (a press on its tab is already read out), and the zoom once it has rested, while the person is
  // working in the board. App's `said` shares the line and wins when both change at once. Present and Board history
  // have words of their own, so the board keeps quiet under them. A repeat is told again: a no-break space comes and goes
  // at its end so the line still changes.
  const [own, setOwn] = useState<{ text: string; n: number } | null>(null);
  const ownCount = useRef(0);
  const seen = useRef({ doc: store.current.doc, selection, tool, said, stirring: zoomStirring, zoom: vp.zoom });
  useEffect(() => {
    const was = seen.current, doc = store.current.doc;
    seen.current = { doc, selection, tool, said, stirring: zoomStirring, zoom: was.zoom };
    const tell = (text: string) => setOwn({ text, n: ++ownCount.current });
    if (said !== was.said) { setOwn(null); return; }
    if (nav.presenting || past.open || unavailable) return;
    const app = stageRef.current?.closest(".canvas-app");
    const active = app?.ownerDocument.activeElement ?? null;
    const added = selection !== was.selection ? addedShapes(was.doc, selection) : [];
    if (added.length) { tell(addedWords(added.map((id) => doc.get(id)?.kind))); return; }
    if (tool !== was.tool && !active?.closest(".bar")) {
      const entry = TOOLS.find((t) => t.value === tool);
      if (entry) { tell(toolWords(entry.label)); return; }
    }
    if (was.stirring && !zoomStirring && Math.round(vp.zoom * 100) !== Math.round(was.zoom * 100) && active && app?.contains(active)) {
      seen.current.zoom = vp.zoom;
      tell(zoomWords(vp.zoom));
      return;
    }
    // On the board itself nothing else names what is selected; a row of Layers says so with its own pressed state.
    if (selection !== was.selection && selection.join() !== was.selection.join() && active !== null && active === canvasRef.current && !editing) {
      // A shape deleted, by this person or a teammate, takes the selection with it: that has words of its own.
      if (selection.length || was.selection.every((id) => doc.has(id))) tell(selectedWords(selection.map((id) => { const s = doc.get(id); return p.things?.name(id) ?? (s ? layerName(s) : "Shape"); })));
    }
  });
  // The board's name for screen readers says what is on it. While a press is down (a drag, a box select, a draw) it
  // keeps the words it had, so it is not re-read on every move; it catches up once the press lifts.
  const selectedCard = selection.length === 1 ? cardOf(store.current.doc.get(selection[0])) : undefined;
  const boardLabel = unavailable ? undefined : `Canvas with ${count} ${count === 1 ? "shape" : "shapes"}${selection.length ? `, ${selection.length} selected` : ""}${selectedCard ? `. ${cardName(selectedCard)}, ${cardWords(selectedCard).replace(/\n+/g, ", ")}${readOnly ? "" : ". Enter changes it"}` : ""}`;
  // Said after that name: which shape is selected, or where the shapes can be read one by one. A card's name is in the label already.
  const onlyShape = onlySelected !== undefined && !selectedCard ? store.current.doc.get(onlySelected) : undefined;
  const dated = onlySelected !== undefined ? p.timelines?.said(onlySelected) : null;
  const boardHint = onlyShape ? `${selectedWords([p.things?.name(onlySelected as ShapeId) ?? layerName(onlyShape)])}${dated ? ` ${dated}` : ""}` : count && !selectedCard ? "Page Down and Page Up go from shape to shape. Layers, in the More menu, lists them all." : "";
  const [heldLabel, setHeldLabel] = useState<{ label: string | undefined } | null>(null);
  const pressEnd = () => setHeldLabel(null);
  // A press can lift off the board (outside the frame, or without pointer capture): let go of the words then too.
  const holding = heldLabel !== null;
  useEffect(() => {
    const win = stageRef.current?.ownerDocument.defaultView;
    if (!holding || !win) return;
    win.addEventListener("pointerup", pressEnd);
    win.addEventListener("pointercancel", pressEnd);
    return () => { win.removeEventListener("pointerup", pressEnd); win.removeEventListener("pointercancel", pressEnd); };
  }, [holding]);

  return (
    <div class="canvas-app mini-root" data-tool={tool} data-readonly={readOnly ? "" : undefined} data-annotating={annotating.current.picking ? "" : undefined} data-presenting={nav.presenting ? "" : undefined} data-in-page={p.pages?.inside ? "" : undefined} style={p.ink?.cursor ? { "--ink-cursor": p.ink.cursor } : undefined}>
      <header ref={barRef} class="bar" data-narrow={narrow ? "" : undefined} data-mini-region="toolbar" data-mini-region-label="Toolbar" onMouseDown={(e) => keepBoardKeys(e, canvasRef.current)}>
        {!readOnly && <Segmented label="Tool" items={tabs.map((t) => ({ value: t.value, label: (
          <span class="tool-tab" title={`${tabName(t)} (${t.key.toUpperCase()})`}><ToolIcon tool={t.value} /><span class="tool-name">{tabName(t)}</span></span>
        ) }))} value={tool} onChange={(t) => setTool(t)} />}
        {!readOnly && <ShapePicker tool={tool} shapes={SHAPE_TOOLS} onPick={setTool} onApps={p.things?.add ?? null} onMore={p.library ? () => p.library?.open() : null} />}
        {/* Undo and Redo keep their place whatever happens: Redo is greyed out, not hidden, when there is nothing to redo. */}
        {!readOnly && (
          <span class="group hist-group">
            <IconButton icon="undo" label="Undo" shortcut="Mod+Z" disabled={!historyLen.undo} onClick={() => travel("undo")} />
            <IconButton icon="redo" label="Redo" shortcut="Mod+Shift+Z" disabled={!historyLen.redo} onClick={() => travel("redo")} />
          </span>
        )}
        {/* While the mode is on, its button stays in the bar so it can be turned off in one step; at rest it lives in More. */}
        {canAnnotate && commenting && <IconButton icon="agent" label="Comment for the Agent" title="Comment for the Agent (C on a selected shape)" pressed onClick={toggleCommenting} />}
        {!floating && selActions}
        {canComment && focus && !floating && <Button size="sm" kind="ghost" icon="plus" label={`Comment on ${commentFrameName(focus)}`} title={`Comment on ${commentFrameName(focus)}`} onClick={startComment}><span class="bar-word">Comment</span><span class="bar-bare"><Icon name="chat" /></span></Button>}
        <span class="group">
          {!narrow && <ZoomMenu zoom={vp.zoom} stirring={zoomStirring} selection={selection.length > 0} onFit={fit} onActual={() => zoomBy(1 / vp.zoom)}
            onSelection={() => nav.goTo(selection)} onIn={() => zoomBy(1.25)} onOut={() => zoomBy(1 / 1.25)} />}
          {!unavailable && <ExportMenu opener={tight ? openExport : undefined} room={room} boardKey={room ? JSON.stringify([room.scope.key, room.name]) : ""} doc={() => store.current.doc} selection={selection} say={sayExport} onCopyMermaid={mermaid.copy} onSaveBoard={p.boardFiles?.save} onSaveNotes={p.saveToNotes} keepAs={p.copies?.rows} onSaveFiles={p.saveFiles?.open}
            palette={() => palette.current ?? (stageRef.current ? readPalette(stageRef.current) : null)} team={() => mini.team ?? null} things={() => p.thingsNow?.current ?? null} />}
          {room && hasComments && !narrow && (
            <Button size="sm" kind="ghost" icon="chat" pressed={feedbackOpen} label={openThreads ? `Comments, ${openWords(openThreads, forYou)}` : "Comments"} onClick={toggleFeedback}>
              <span class="bar-word">Comments</span>{openThreads > 0 && <span ref={countRef} class="fb-count"><Badge kind="progress">{forYou > 0 ? openWords(0, forYou) : openThreads}</Badge></span>}
            </Button>
          )}
          {chat.status !== "off" && chat.unread > 0 && !chatOpen && !narrow && (
            <Button size="sm" kind="ghost" icon="users" pressed={false} label={`Chat, ${chat.unread} unread`} onClick={toggleChat}>
              Chat<span ref={chatCountRef} class="fb-count"><Badge kind="progress">{chat.unread}</Badge></span>
            </Button>
          )}
        </span>
        {p.boardName}
        <span class="grow" />
        {room && team && (rs.status === "loading" || rs.status === "closed") && <Pill kind={status.kind} dot>{status.text}</Pill>}
        {team && (tight && !roll ? rs.peers.length > 0 && <HereCount n={rs.peers.length} expanded={hereOpen} onClick={() => setHereOpen(true)} />
          : doorwayOn && !tight ? door.items.length > 0 && (roll
            ? <RollCall {...roll} faces={faces} door={(open) => <DoorwayStack door={door} max={faces} onOverflow={open} anchors={chipAnchors.current} />} />
            : <DoorwayStack door={door} max={faces} onOverflow={() => setHereOpen(true)} anchors={chipAnchors.current} />)
            : rs.peers.length > 0 && (roll ? <RollCall {...roll} faces={faces} /> : <PresenceStack peers={rs.peers} max={faces} onOverflow={() => setHereOpen(true)} />))}
        {room && <CollabStatusPill compact scope={room.scope} peers={rs.peers} status={rs.status} open={hereOpen} onOpenChange={setHereOpen} onWho={() => mini.collab.who?.()} />}
        <BoardMoreMenu daily={moreDaily} menu={{ label: "Command menu", icon: "search", shortcut: hintText(MENU_SHORTCUT), run: nav.openMenu }} rest={moreRest} />
      </header>
      {notes.length > 0 && (
        <div ref={notesRef} class="canvas-notes" style={allNotes ? { maxHeight: "35vh", overflowY: "auto" } : undefined}>
          {(allNotes ? notes : notes.slice(0, 1)).map((n) => <Fragment key={n.key}>{n.node}</Fragment>)}
          {notes.length > 1 && (
            <Button size="sm" kind="ghost" class="note-more" expanded={allNotes} onClick={() => setAllNotes(!allNotes)}>
              {allNotes ? "Show fewer notes" : `Show ${notes.length - 1} more ${notes.length === 2 ? "note" : "notes"}`}
            </Button>
          )}
        </div>
      )}
      <div class="main" data-front={sheets.current.front}>
        <div ref={stageRef} class="stage" onFocusIn={(e) => p.showPin(e.target, e.currentTarget)} data-mini-region="off" aria-busy={opening ? "true" : undefined}>
          <canvas ref={canvasRef} hidden={unavailable} style={unavailable ? { display: "none" } : undefined} tabIndex={unavailable ? -1 : 0} role="application" aria-label={unavailable ? undefined : heldLabel ? heldLabel.label : boardLabel}
            aria-describedby={!unavailable && boardHint ? BOARD_HINT_ID : undefined}
            onBlur={(e) => { delete e.currentTarget.dataset.pressed; }}
            onContextMenu={(e) => { openPressMenu(e); pressEnd(); }} onKeyDown={keyPressMenu}
            onPointerDown={(e) => { markActed(); finger.current = e.pointerType === "touch"; e.currentTarget.dataset.pressed = ""; setHeldLabel((was) => was ?? { label: boardLabel }); onPointerDown(e); }} onPointerMove={onPointerMove}
            onPointerUp={(e) => { markActed(); onPointerUp(e); pressEnd(); }} onPointerCancel={(e) => { onPointerCancel(e); pressEnd(); }} onLostPointerCapture={(e) => { onPointerCancel(e); pressEnd(); }}
            onPointerLeave={() => sendCursor(null)} onDblClick={onDblClick} onWheel={onWheel} />
          {!unavailable && boardHint && <span id={BOARD_HINT_ID} hidden>{boardHint}</span>}
          {!unavailable && pour}
          {unavailable ? <p class="hint" role="status">{rs.status === "access-removed" ? "You are no longer on this board. To see it again, ask somebody on the team to add you." : "This board is no longer available."}</p> : <>
          {doorwayOn ? door.items.map((it) => {
            const p = it.peer, cx = p.cursor?.x, cy = p.cursor?.y;
            return typeof cx === "number" && typeof cy === "number" && Number.isFinite(cx) && Number.isFinite(cy)
              ? <DoorCursor key={it.key} peer={p} x={(cx - vp.x) * vp.zoom} y={(cy - vp.y) * vp.zoom} leaving={it.phase === "leaving"} from={() => chipAnchors.current.get(it.key)} />
              : null;
          }) : rs.peers.map((p) => {
            const cx = p.cursor?.x, cy = p.cursor?.y;
            return typeof cx === "number" && typeof cy === "number" && Number.isFinite(cx) && Number.isFinite(cy)
              ? <PeerCursor key={p.session ?? p.id} peer={p} x={(cx - vp.x) * vp.zoom} y={(cy - vp.y) * vp.zoom} />
              : null;
          })}
          {peerSays && rs.peers.map((peer) => {
            const cx = peer.cursor?.x, cy = peer.cursor?.y;
            return typeof cx === "number" && typeof cy === "number" && Number.isFinite(cx) && Number.isFinite(cy)
              ? <PeerSay key={`say:${peer.session ?? peer.id}`} peer={peer} x={(cx - vp.x) * vp.zoom} y={(cy - vp.y) * vp.zoom} />
              : null;
          })}
          {cursorSay}
          {cheer}
          {peek}
          {timer}
          {p.findNote}
          {p.notesPanel}
          {focusNote}
          {voteNote}
          {laser && <LaserLayer peers={rs.peers} selfHue={laser.selfHue} vp={vp} boundsOf={(id) => store.current.bounds(id as ShapeId)} handle={laser.handle} />}
          {edges && rs.peers.length > 0 && !nav.presenting && (
            <EdgeMarks peers={rs.peers} vp={vp} w={stageRef.current?.clientWidth ?? 0} h={stageRef.current?.clientHeight ?? 0} go={edges.go} />
          )}
          {follow && <FollowNote {...follow} />}
          {spotlight && !nav.presenting && <SpotlightNote {...spotlight} />}
          {hop && <HopNote {...hop} />}
          {p.ink && !readOnly && !nav.presenting && isInkTool(tool) && <InkTray tool={tool} choices={p.ink.choices} change={p.ink.change} pick={setTool} />}
          {laser?.on && (
            <div class="laser-pill" role="status">
              <span>{laser.held ? "Move to draw. It stays until you let go of K." : "Laser on. Drag to point, or hold K to draw and keep it."}</span>
              <Button size="sm" kind="ghost" onClick={laser.stop}>Stop</Button>
            </div>
          )}
          {liveboard.cursors.map((c) => {
            const b = store.current.bounds(c.shape);
            return b ? <PeerCursor key={`agent:${c.task}`} peer={{ id: `agent:${c.task}`, name: "Agent", role: "member", hue: AGENT_HUE }} x={(b.x + b.w - vp.x) * vp.zoom} y={(b.y + b.h / 2 - vp.y) * vp.zoom} /> : null;
          })}
          <div ref={pinsRef} class="fb-pins">
            {/* Each marker is placed by a plain wrapper: moving a styled button restyles it in full every frame of a pan or zoom. */}
            {[...pins].map(([id, t]) => (
              <div key={id} class="pin-at" data-frame={id}>
              <button type="button" class="fb-pin" data-frame={id} data-resolved={t.open ? undefined : ""} data-arrive={seenPins.current.arrived.has(id) ? "" : undefined} aria-pressed={feedbackOpen && focus === id}
                aria-label={`${pinName(id)}: ${t.open ? `${t.open} open ${t.open === 1 ? "thread" : "threads"}` : `${t.total} resolved ${t.total === 1 ? "thread" : "threads"}`}`}
                onClick={e => {
                  setSelection([id]);
                  const source = e.currentTarget, doc = source.ownerDocument;
                  if (reviewOn && !frameNo.has(id)) {
                    inspectPinFocus.current = e.detail === 0 && room && feedback.room && shown &&
                      doc.hasFocus() && !frameHidden(doc) && doc.activeElement === source
                      ? { board: room, feedback: feedback.room, actor: me.id, shape: id, source } : undefined;
                    if (inspectPinFocus.current) requestInspectPinFocus(n => n + 1);
                    setReviewOpen(true);
                    return;
                  }
                  if (e.detail === 0 && room && doc.hasFocus() && doc.activeElement === source) {
                    inspectReply.current = { room, frame: id, source, composeRequest, marker: true };
                    setReadRequest(n => n + 1);
                  }
                  setFeedbackOpen(true);
                }}>
                {t.open || t.total}
              </button>
              </div>
            ))}
          </div>
          {p.madeMarks}
          {canAnnotate && annotateKey && (
            <AnnotateLayer key={annotateKey} storage={kv && draftWorkspace ? { kv, workspace: draftWorkspace, key: annotateKey, ...(annotateSentKey ? { sent: annotateSentKey } : {}) } : undefined}
              composeFor={composeFor} onComposeClose={() => setComposeFor(null)} describe={describeShape} picture={pictureOf} vp={vp}
              stageWidth={() => stageRef.current?.clientWidth ?? 0} pinsRef={annotPinsRef} placePins={() => placePins(moved())} onError={setToast} />
          )}
          {p.pages?.node}
          {p.boardDock}
          {p.cardEditor}
          {p.tables?.node}
          {p.library?.node}
          {editing && editShape && editBox && words.rich && (
            <WordsField key={editing} id={editing} kind={editBox.kind} text={typedText} words={words} font={typedLook?.font} zoom={vp.zoom} placeholder={typeHere(editBox.kind)}
              laid={layWords(area.kind, typedText, partOf?.w ?? editBox.w, area.tall, look, textMeasure, typedPx)}
              style={{ ...editorStyle(area.kind, typedText, area.box, area.tall, vp, textMeasure, typedPx, laidHere(editBox.kind, typedText, look) ? look : typedLook) }}
              hold={setEditorField}
              first={() => { const at = takeAim(editing); return at ? caretAt(area.kind, typedText, partOf?.w ?? editBox.w, area.tall, textMeasure, { x: at.x - area.box.x, y: at.y - area.box.y }, typedPx, typedLook) : null; }}
              onDone={(text) => finishText(editing, text)} onPasted={(text) => p.pastedLines?.(editing, text)}
              onKey={(e, field) => {
                const at = pickedIn(field) ?? { from: typedText.length, to: typedText.length }, focusBoard = () => { const stage = canvasRef.current; if (stage?.isConnected && !stage.hidden) stage.focus({ preventScroll: true }); };
                if (wordKey(e) || listKey(e, at, (n) => words.edit(n.from, n.to, n.put))) return;
                const sticky = editBox.kind === "sticky" && !e.shiftKey && !e.altKey && e.key === "Enter" ? e.metaKey || e.ctrlKey ? tickAt(typedText, at.from) : nextItem(typedText, at.from, at.to) : null;
                if (sticky) { e.preventDefault(); words.edit(sticky.from, sticky.to, sticky.put, sticky.caret); if (sticky.ticked) p.saySoftly?.(tickWords(sticky.ticked)); }
                else if (e.key === "Escape") { e.preventDefault(); focusBoard(); field.blur(); }
                else if (mind.editKey(e, editing, typedText, finishText) && e.key === "Enter") focusBoard();
                else if (!e.defaultPrevented && e.key === "Tab" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && p.noteTab?.(editing, typedText)) e.preventDefault();
              }} />
          )}
          {editing && editShape && editBox && !readOnly && p.setWords && (
            <TypingBar box={{ ...(wholeBox ?? editShape), y: grows(editBox.kind) ? editShape.y : (wholeBox ?? editShape).y + ((wholeBox ?? editShape).h - typedTall) / 2, h: typedTall }} vp={vp} stageRef={stageRef} words={words} size={sizeOf(editBox)}
              now={{ marks: words.now.marks, ink: words.now.ink, list: words.now.list, align: typedLook?.align ?? usualAlign(editBox.kind), place: typedLook?.place ?? usualPlace(editBox.kind), font: typedLook?.font ?? null, plain: !look }}
              act={(c) => p.setWords?.(c, editing)} setSize={(size) => p.setWords?.({ size }, editing)} />
          )}
          {editing && editShape && !(editBox && words.rich) && (
            <textarea class="text-edit" dir={runsLeftward(draft) ? "rtl" : undefined} aria-label={naming ? "Frame name" : "Text"} data-shape={editing} value={draft} data-frame-name={naming ? "" : undefined}
              rows={naming ? 1 : undefined} maxLength={naming ? FRAME_NAME_MAX : undefined}
              placeholder={naming ? "Name this frame" : captioned ? "Add a caption" : typeHere(store.current.doc.get(editing)?.kind)} ref={(el) => {
                setEditorField(el);
                if (!el || document.activeElement === el) return;
                el.focus();
                // A name is mostly replaced whole: the old one is picked, so typing takes its place.
                if (naming) { el.select(); return; }
                // A double-click puts the caret where it pressed; Enter, or a box just made, puts it after the words.
                const at = takeAim(editing);
                const caret = at && editBox
                  ? caretAt(area.kind, el.value, area.box.w, partOf ? area.tall : grownFor(editing, el.value) ?? editShape.h, textMeasure, { x: at.x - area.box.x, y: at.y - area.box.y }, typedPx, look)
                  : el.value.length;
                el.setSelectionRange(caret, caret);
              }}
              style={naming ? frameNameField(editShape, vp) : captioned
                ? { left: (editShape.x - vp.x) * vp.zoom, top: (editShape.y + editShape.h - CAPTION_H - vp.y) * vp.zoom, width: editShape.w * vp.zoom, height: CAPTION_H * vp.zoom, padding: `${6 * vp.zoom}px ${8 * vp.zoom}px`, fontSize: CAPTION_SIZE * vp.zoom, textAlign: "center", background: "var(--ground-solid)", overflow: "hidden" }
                : editBox ? { ...editorStyle(area.kind, draft, area.box, area.tall, vp, textMeasure, typedPx, look), ...lookStyle(words.whole, typedLook?.font) }
                : { left: (editShape.x - vp.x) * vp.zoom, top: (editShape.y - vp.y) * vp.zoom, width: Math.max(40, editShape.w * vp.zoom), minHeight: editShape.h * vp.zoom, fontSize: textPx(isConnector(editingShape) ? editingShape : undefined) * vp.zoom }}
              onInput={(e) => { words.at(e.currentTarget.selectionStart, e.currentTarget.selectionEnd); setDraft(naming ? e.currentTarget.value.replace(/\s*\n\s*/g, " ") : e.currentTarget.value); }}
              onCompositionStart={(e) => { composingText.current = e.currentTarget; }}
              onCompositionEnd={(e) => {
                if (composingText.current === e.currentTarget) composingText.current = null;
                setDraft(e.currentTarget.value);
              }}
              onPaste={(e) => { const text = e.clipboardData?.getData("text/plain"); if (text) p.pastedLines?.(editing, text); }}
              // The field for words with looks took over: this one is on its way out, and the typing goes on there.
              onSelect={(e) => words.picked(e.currentTarget.selectionStart, e.currentTarget.selectionEnd)}
              onBlur={(e) => { if (!swapping.current) finishText(editing, e.currentTarget.value); }}
              onKeyDown={(e) => {
                const field = e.currentTarget;
                if (composingText.current === field || e.isComposing || e.keyCode === 229) return;
                if (editBox) words.picked(field.selectionStart, field.selectionEnd);
                if (wordKey(e) || listKey(e, { from: field.selectionStart, to: field.selectionEnd }, (n) => typeInto(field, { ...n, caret: n.from + n.put.length }))) return;
                const focusBoard = () => {
                  const stage = canvasRef.current;
                  if (field.ownerDocument.activeElement === field && stage?.isConnected && !stage.hidden) stage.focus({ preventScroll: true });
                };
                const plain = !e.shiftKey && !e.altKey, listed = plain && e.key === "Enter" && store.current.doc.get(editing)?.kind === "sticky"
                  ? e.metaKey || e.ctrlKey ? tickAt(field.value, field.selectionStart) : nextItem(field.value, field.selectionStart, field.selectionEnd) : null;
                if (listed) {
                  e.preventDefault();
                  typeInto(field, listed);
                  if (listed.ticked) p.saySoftly?.(tickWords(listed.ticked));
                } else if (e.key === "Escape" || (naming && e.key === "Enter")) {
                  e.preventDefault();
                  focusBoard();
                  field.blur();
                } else if (mind.editKey(e, editing, field.value, finishText) && e.key === "Enter") focusBoard();
                else if (!e.defaultPrevented && e.key === "Tab" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && p.noteTab?.(editing, field.value)) e.preventDefault();
              }} />
          )}
          {p.stacks && <StackTools layout={store.current} selection={selection} vp={vp} stageRef={stageRef} acts={p.stacks}
            off={readOnly || nav.presenting || past.open || !!editing || !!p.tables?.inside} keepKeys={(e) => keepBoardKeys(e, canvasRef.current)} />}
          {dropletOn ? (
            <SelectionDroplet round={barRoom} doc={store.current.doc} bounds={(id) => (store.current.off.has(id) ? undefined : store.current.bounds(id))} selection={selection} vp={vp} stageRef={stageRef}
              readOnly={readOnly} presenting={nav.presenting} off={nav.presenting || past.open || !!editing || !!p.tables?.inside} commit={(ops) => commit(ops)} say={(text) => sayDone(text, true)}
              recents={nav.recents} run={nav.runCommand} clear={() => setSelection([])} focusBoard={() => canvasRef.current?.focus({ preventScroll: true })} />
          ) : (
            <ColourBar round={barRoom} doc={store.current.doc} bounds={(id) => (store.current.off.has(id) ? undefined : store.current.bounds(id))} selection={selection} vp={vp} stageRef={stageRef}
              off={readOnly || nav.presenting || past.open || !!editing || !!p.tables?.inside} commit={(ops) => commit(ops)} say={p.saySoftly} keepKeys={(e) => keepBoardKeys(e, canvasRef.current)}
              near={(r) => store.current.seen(r)} foot={p.stacks ? stackFoot(store.current.doc, selection) : 0} setTextSize={p.pressMenu?.textSize} setWords={p.setWords} addText={(id) => p.dispatch({ type: "edit", id })} />
          )}
          <StylePicker doc={store.current.doc} bounds={(id) => store.current.bounds(id)} selection={selection} vp={vp} stageRef={stageRef}
            off={readOnly || nav.presenting || past.open || !!editing} commit={(ops) => commit(ops)} say={p.saySoftly} />
          {!nav.presenting && !past.open && !unavailable && p.parts?.bar}
          {floating && !editing && selActions}
          {p.overview?.on && p.overview.needed && !nav.presenting && <BoardOverview ov={p.overview} />}
          <BoardLoading on={opening} />
          {room && readOnly && rs.status !== "loading" && !count && <div class="hint nothing">Nothing on this board yet. What your team draws shows up here.</div>}
          {room && !readOnly && rs.status !== "loading" && !count && !editing && toolHint(tool, TOOLS) && <p class="hint tool-hint">{toolHint(tool, TOOLS)} <Kbd>{hintText("Escape")}</Kbd> goes back to Select.</p>}
          {room && !readOnly && <FirstRunCard show={rs.status !== "loading" && !count && tool === "select"} tools={TOOLS} menuShortcut={MENU_SHORTCUT} onFirstStep={p.firstSticky} onStarter={p.startLayout} timeline={p.timelines?.starter} onMore={() => p.setLayoutPicker("all")} own={p.layouts?.start} {...(p.boardFiles?.open ? { onImport: () => p.boardFiles?.open?.() } : {})}
            copied={p.pressMenu?.clipboard.copied()} onPaste={p.pressMenu && (() => {
              const c = p.pressMenu?.clipboard;
              // The card is on its way out: the keyboard goes to the board, where what was pasted is selected.
              canvasRef.current?.focus({ preventScroll: true });
              if (c?.copied()) c.pasteCopied(); else c?.paste();
            })} />}
          </>}
        </div>
        {layersPane.mounted && (
          <div class="layers-pane" {...leavingProps(layersPane.leaving)} onKeyDown={(e) => {
            // Escape first lets go of the selection (keymap.ts); with nothing selected it closes the pane (on a phone,
            // the sheet) as its close button does, unless something inside used it.
            if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.repeat || layersPane.leaving || selection.length) return;
            e.preventDefault();
            e.stopPropagation();
            closeLayers(e);
          }}>
            <header class="layers-head chat-head"><h2 class="chat-title">Layers{order.length > 0 && <span class="layers-total"><span class="sr-only">, </span><Badge><RollingTally value={order.length} /></Badge></span>}</h2><IconButton icon="x" label="Close layers" onClick={closeLayers} /></header>
            {order.length === 0 && <div class="panel-empty"><EmptyState icon="layers" title="No shapes yet" sub="Every shape on this board is listed here, front first." /></div>}
            {hiddenIds.length > 0 && (
              <div class="layers-hidden"><span>{hiddenIds.length} hidden</span>
                {!readOnly && p.flagLayer && <Button size="sm" kind="ghost" onClick={() => {
                  // The line goes with the press: the keyboard goes on in the list under it.
                  const focused = !!layersRef.current?.ownerDocument.activeElement?.closest(".layers-hidden");
                  p.flagLayer?.(hiddenIds, "hidden", false);
                  if (focused) layersRef.current?.querySelector<HTMLButtonElement>('button[data-layer-id][tabindex="0"]')?.focus();
                }}>Show all</Button>}
              </div>
            )}
            <LayersList room={room} boardKey={room ? JSON.stringify([room.scope.key, room.name]) : ""} layersRef={layersRef} order={order} selection={selection} store={store} kv={kv} selectLayer={p.selectLayer} pointAt={p.pointAt}
              renaming={renaming} setRenaming={setRenaming} startRename={readOnly || !p.renameShape ? null : startRename} rename={p.renameShape} thingName={p.things?.name} move={readOnly ? undefined : p.moveLayers} flag={readOnly ? undefined : p.flagLayer} openMenu={openLayerMenu} />
          </div>
        )}
        {!unavailable && p.parts?.panel}
        {chatOpen && chat.status !== "off" && chatMod && <chatMod.ChatPanel key={JSON.stringify([chat.identity, chatDraftKey, draftWorkspace])} chat={chat} peers={rs.peers} readingVisible={!nav.presenting && !past.open && shown}
          draftStorage={kv?.compareExchange && draftWorkspace && chatDraftKey ? { kv, workspace: draftWorkspace, key: chatDraftKey } : undefined}
          closeRequest={chatCloseRequest} opens={(id) => { const comment = p.asks?.opener(id); if (comment) return { label: "Open the comment", act: comment }; const frame = p.stands?.opener(id); return frame ? { label: "Show the frame", act: frame } : null; }} onClose={() => setChatOpen(false)} />}
        {feedbackPane.mounted && room && feedbackMod && (
          <feedbackMod.FeedbackPanel key={feedbackOpenings.current} leaving={feedbackPane.leaving} room={feedback.room} state={fs} error={feedback.error} onRetryOpen={feedback.retry} views={views} focus={focus} frameName={commentFrameName} me={me}
            draftStorage={kv?.compareExchange ? { kv, workspace: mini.context.workspace } : undefined}
            framesReady={rs.status === "live"} frameExists={(id) => store.current.doc.get(id)?.kind === "frame"}
            {...(team && rs.status === "live" ? { reviewQueue: { board: room, current: reviewQueueCurrent,
              frameName: (id: ShapeId) => frameNo.has(id) ? commentFrameName(id) : undefined } } : {})}
            composeRequest={composeRequest} readRequest={readRequest} stands={p.stands?.list} focusFromRead={focusFromRead} focusFromComment={focusFromComment} onShow={(id) => { if (id) showComment(id); else setSelection([]); }} onClose={closeFeedback} closeRequest={feedbackCloseRequest}
            {...(tagBots.on ? { tagBots } : {})} asks={p.asks ?? null} tasks={p.tasks?.threads ?? null}
            {...(reviewOn ? { pinnedName: (id: ShapeId) => (store.current.doc.has(id) ? shapeName(store.current.doc.get(id)) : null) } : {})} />
        )}
        {reviewOn && room && reviewMod && (
          <reviewMod.ReviewPanel shown={reviewOpen} commentsTitleRef={inspectPinTitle} draftScope={room} doc={store.current.doc} selection={selection} readOnly={readOnly} onWrite={(ops) => commit(ops)} stacks={p.stacks}
            onWriteConfirmed={p.confirmInspectGeometry} pinnedCommentCurrent={p.pinnedCommentCurrent} frame={reviewFrame} frameName={frameName} me={me}
            threads={onlySelected !== undefined ? threadsAt(views, onlySelected, shapeExists) : []}
            comments={{ room: feedback.room, status: fs.status, error: feedback.error, readOnly: fs.readOnly, full: fs.entries.length >= COLLAB_LIMITS.roomEntries,
              onRetryOpen: unavailable ? undefined : feedback.retry }}
            onOpenComments={(frame, trigger) => {
              const active = stageRef.current?.ownerDocument.activeElement;
              const target = frame && store.current.doc.get(frame)?.kind === "frame" ? frame : null;
              inspectReply.current = { room, frame: target, source: active === trigger ? trigger : null, composeRequest };
              setSelection(target ? [target] : []);
              setFeedbackOpen(true);
            }} onClose={(trigger) => {
              setReviewOpen(false);
              if (trigger.ownerDocument.activeElement !== trigger) return;
              const toggle = trigger.closest(".canvas-app")?.querySelector<HTMLButtonElement>('.bar button[aria-label="More"]');
              if (toggle?.isConnected) toggle.focus({ preventScroll: true });
            }}>
            {reviewOpen && reviewFrame && nextVersionPanel(reviewFrame)}
          </reviewMod.ReviewPanel>
        )}
        {workshopOpen && team && workshopMod && (
          <workshopMod.WorkshopPanel room={workshop.room} state={ws} error={workshop.error} onRetryOpen={workshop.retry} me={me} people={workshopPeople(me, rs.peers, readSession(ws.entries))}
            kv={kv} storageWorkspace={mini.context?.workspace} request={request} roomRequest={(method, path, body) => mini.request(method, path, body)}
            readScope={() => mini.collab?.scope()}
            closeRequest={workshopCloseRequest} onClose={() => setWorkshopOpen(false)} />
        )}
        {p.outcomes?.panel}
      </div>
      {bottomNotice.value && <div key={bottomNotice.value.key} class={bottomNotice.value.cls} {...leavingProps(bottomNotice.leaving)}>{bottomNotice.value.node}</div>}
      <div class="sr-only" role="status" aria-live="polite">{own ? `${own.text}${own.n % 2 ? "" : "\u00a0"}` : said}</div>
      {menuUp && menuActs && <BoardContextMenu x={menuUp.x} y={menuUp.y} label={menuUp.locked ? "Locked shape" : menuUp.on === "selection" ? "Selected shapes" : "Board"} onClose={() => setPressed(null)}
        menu={menuUp.on === "selection" ? selectionRows({ doc: store.current.doc, order: selectable(store.current), selection, readOnly, inList: menuUp.inList, task: p.tasks?.row, time: p.plan?.row, stand: p.stands?.row, dates: p.timelines?.rows, keep: p.layouts?.row, part: p.parts?.row, open: p.things?.row, card: p.things?.rows, loose: p.lineUp ? tidyScope(store.current, selection).ids.length : 0 }, menuActs) : (menuUp.locked ? lockedRows : boardRows)({ count, readOnly, apps: !!p.things?.add }, menuActs)} />}
      {nav.overlay}
      {p.parts?.dialog}
      {p.tasks?.dialog}
      {p.copies?.dialog}
      {p.layOut?.dialog}
      {p.layPages?.dialog}
      {p.saveFiles?.dialog}
      {p.stands?.menu}
      {p.plan?.panel}
      {p.things?.picker}
      {p.timelines?.panel}
      {p.layouts?.dialog}
      {mermaid.overlay}
      {p.boardFiles?.overlay}
      {past.overlay}
      {diagram.overlay}
      {p.layoutPicker && !readOnly && <LayoutGallery first={p.layoutPicker} recent={p.recentLayouts} timeline={p.timelines?.starter} onPick={p.startLayout} own={p.layouts?.list(() => p.setLayoutPicker(null))} onClose={() => p.setLayoutPicker(null)} />}
      {keysHelp.open && <KeyboardHelpSheet groups={shortcutGroups({ tools: TOOLS, find: !!p.openFind, readOnly, comment: canAnnotate, vote: voting, dates: anyTimeline(store.current.doc) })} onClose={keysHelp.close} />}
    </div>
  );
}

/**
 * The notice after a hand-off landed: what came and from where, Undo, and the way back to the app it came from when the sender
 * said how. Drawn as the kit's toast is, with a second button.
 */
function ArrivalNotice({ text, sub, icon, ask, back, trail, onUndo, onBack, onDismiss }: { text: string; sub: string; icon: string; ask?: string; back?: string; trail?: ComponentChildren; onUndo?: () => void; onBack?: () => void; onDismiss?: () => void }) {
  const sourceId = useId();
  return (
    <div role="status" class="mini-toast handoff-notice">
      <span class="ti"><Icon name={icon} size={15} /></span>
      {/* Trail (Labs): the whole path the work took, in place of "From X: title"; its chips are the ways back. */}
      {trail ? <span class="tt handoff-trail"><span class="sr-only">{text}</span>{trail}<span class="ts">{sub}</span></span> : <span class="tt"><span id={sourceId}>{text}</span>{sub && <span class="ts">{sub}</span>}</span>}
      <span class="ta">
        <Button size="sm" kind={ask ? "primary" : undefined} describedBy={ask ? sourceId : undefined} onClick={onUndo}>{ask ?? "Undo"}</Button>
        {back && onBack && <Button size="sm" kind="ghost" describedBy={trail ? undefined : sourceId} onClick={onBack}>{back}</Button>}
      </span>
      {onDismiss && <button type="button" class="ib tx" aria-label="Dismiss" title="Dismiss" onClick={onDismiss}><Icon name="x" size={13} /></button>}
    </div>
  );
}

function LayersList({
  room,
  boardKey,
  layersRef,
  order,
  selection,
  store,
  kv,
  selectLayer,
  pointAt,
  renaming,
  setRenaming,
  startRename,
  rename,
  move,
  flag,
  openMenu,
  thingName,
}: {
  room: CanvasRoom | null;
  boardKey: string;
  layersRef: RefObject<HTMLUListElement>;
  order: ShapeId[];
  selection: ShapeId[];
  store: MutableRef<Layout>;
  kv: Kv | undefined;
  selectLayer: (id: ShapeId, additive: boolean) => void;
  pointAt?: (id: ShapeId | null) => void;
  renaming: ShapeId | null;
  setRenaming: (id: ShapeId | null) => void;
  /** Null on a board that can only be read. */
  startRename: ((id: ShapeId) => void) | null;
  rename?: (id: ShapeId, was: string, text: string) => void;
  /** Absent on a board that can only be read. */
  move?: ((ids: readonly ShapeId[], at: Landing) => void) | undefined;
  /** Lock or hide a shape, or undo that; absent on a board that can only be read. */
  flag?: ((ids: readonly ShapeId[], flag: LayerFlag, on: boolean) => void) | undefined;
  openMenu: (id: ShapeId, x: number, y: number) => void;
  /** What a card of another app's thing is called, with how it is now. */
  thingName?: ((id: ShapeId) => string | null) | undefined;
}) {
  const [query, setQuery] = useState("");
  const [findFocused, setFindFocused] = useState(false);
  useEffect(() => { setQuery(""); setFindFocused(false); }, [boardKey]);
  // Folded frames (layerFolds.ts). Picking something inside one opens it before its row is looked for; a frame folded by hand
  // with the selection inside stays folded until something else is picked. A search looks inside every frame.
  const { tree } = store.current;
  const [folds, setFolds] = useState<{ board: string; set: Folds }>({ board: "", set: NO_FOLDS });
  const inside = insideKey(tree, selection), lastInside = useRef<string | null>(null);
  const kept = folds.board === boardKey ? folds.set : NO_FOLDS;
  const folded = lastInside.current === inside ? kept : openAround(tree, selection, kept);
  const live = useRef({ tree, selection });
  live.current = { tree, selection };
  const changeFolds = (set: Folds) => {
    setFolds({ board: boardKey, set });
    if (kv && boardKey) void keepFolds(kv, boardKey, set).catch(() => { /* kept for this visit only */ });
  };
  useLayoutEffect(() => {
    lastInside.current = inside;
    if (folded !== kept) changeFolds(folded);
  });
  useEffect(() => {
    if (!kv || !boardKey) return;
    let gone = false;
    void recallFolds(kv, boardKey).then((set) => {
      if (gone || !set.size) return;
      setFolds((now) => (now.board === boardKey ? now : { board: boardKey, set: openAround(live.current.tree, live.current.selection, set) }));
    }).catch(() => { /* none kept */ });
    return () => { gone = true; };
  }, [kv, boardKey]);
  const foldRef = useRef((_id: ShapeId) => {});
  foldRef.current = (id) => { const next = new Set(folded); if (!next.delete(id)) next.add(id); changeFolds(next); };
  const fold = useRef((id: ShapeId) => foldRef.current(id)).current;
  const holds = (id: ShapeId) => (query || store.current.doc.get(id)?.kind !== "frame" ? 0 : descendants(tree, id).filter((x) => isDrawn(store.current.doc.get(x))).length);
  const all = layerRows(tree, order, query ? NO_FOLDS : folded);
  const nameOf = (id: ShapeId) => thingName?.(id) ?? layerRowName(store.current.doc.get(id), (at) => store.current.doc.get(at));
  const reversed = filterLayers(all, query, (id) => store.current.doc.get(id), nameOf);
  const findRef = useRef<HTMLDivElement>(null);
  const actor = room?.scope.self?.id;
  const lastBoard = useRef({ room, boardKey, actor });
  const list = layersRef.current;
  const doc = list?.ownerDocument;
  const at = query && doc?.hasFocus() ? doc.activeElement : null;
  const id = at instanceof HTMLButtonElement && list?.contains(at) ? at.dataset.layerId as ShapeId | undefined : undefined;
  // A renamed shape can leave the filter without leaving the board. Keep the search and the board selection as they are.
  const vanished = room && lastBoard.current.room === room && lastBoard.current.boardKey === boardKey &&
    lastBoard.current.actor === actor && id && query && order.includes(id) && !reversed.includes(id) ? at : null;
  useLayoutEffect(() => {
    lastBoard.current = { room, boardKey, actor };
    if (!vanished || vanished.isConnected || !doc?.hasFocus() || frameHidden(doc)) return;
    if (doc.activeElement !== doc.body && doc.activeElement !== vanished) return;
    const field = findRef.current?.querySelector("input");
    if (field?.isConnected && field.ownerDocument === doc && !field.closest("[inert]")) field.focus({ preventScroll: true });
  });
  const chunk = useAutoChunk(reversed.length, { initial: LAYERS_FIRST, step: LAYERS_FIRST, resetKey: `${boardKey}\n${query}` });
  const visible = chunk.hasMore ? reversed.slice(0, chunk.shown) : reversed;
  // Tab stops once in the list, on the row the keyboard was last on, else the one selected; the arrows go from row to row.
  const [stop, setStop] = useState<ShapeId | null>(null);
  const stopAt = stop !== null && visible.includes(stop) ? stop : [...selection].reverse().find((id) => visible.includes(id)) ?? visible[0];
  const foldable = query ? [] : foldableFrames(tree, order);
  const [foldMenu, toggleFoldMenu, closeFoldMenu] = useAnchored();
  // A shape added, deleted, brought back or put in front moves its row there. Only the rows a list starts with take part, so
  // the ones that load as it scrolls are no change, and a board of thousands costs no more than one of sixty.
  useListMotion(layersRef, visible.slice(0, LAYERS_FIRST), { selector: LAYERS_MOVING, view: `${boardKey}\n${query}\n${[...folded].join(" ")}` });
  const selectedSet = new Set(selection);
  // A shape picked on the board brings its row into view with a short highlight; a row picked here is already in view.
  const picked = useRef<ShapeId | null>(null);
  const opened = useRef(false);
  // One function for every row, so a row whose shape, selection and depth did not change is left as it is.
  const selectRef = useRef(selectLayer);
  selectRef.current = selectLayer;
  const pick = useRef((id: ShapeId, additive: boolean) => { picked.current = id; selectRef.current(id, additive); }).current;
  const rowActs = useRef({ startRename, openMenu, flag });
  rowActs.current = { startRename, openMenu, flag };
  // The row under the pointer, else the one the keyboard is on, is outlined on the board; a finger has no hover to show.
  const pointRef = useRef(pointAt);
  pointRef.current = pointAt;
  const onRow = useRef<{ over: ShapeId | null; focus: ShapeId | null }>({ over: null, focus: null });
  const mark = (change: { over?: ShapeId | null; focus?: ShapeId | null }) => {
    Object.assign(onRow.current, change);
    pointRef.current?.(onRow.current.over ?? onRow.current.focus);
  };
  const rowOf = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>("li[data-flip-key]")?.dataset.flipKey as ShapeId | undefined : undefined) ?? null;
  useEffect(() => () => pointRef.current?.(null), []);
  const rowButton = (id: ShapeId) => [...(layersRef.current?.querySelectorAll<HTMLButtonElement>("button[data-layer-id]") ?? [])].find((b) => b.dataset.layerId === id);
  /** Move rows and keep the keyboard on the one it was on: the browser drops the focus of a row that changes place. */
  const moveRows = (ids: readonly ShapeId[], to: Landing, at: ShapeId) => {
    if (!move || !landingOps(store.current, ids, to).length) return;
    picked.current = at;
    backTo.current = at;
    move(ids, to);
  };
  const drag = useLayerDrag({
    list: layersRef, on: !!move && !query && renaming === null, tree: () => store.current.tree,
    carry: (id) => carriedRows(store.current.tree, selection, id), depth: (id) => depth(store.current.tree, id),
    frame: (id) => store.current.doc.get(id)?.kind === "frame", open: (id) => foldable.includes(id) && !folded.has(id),
    lands: (ids, to) => landingOps(store.current, ids, to).length > 0, drop: moveRows,
  });
  const onRowKey = (e: KeyboardEvent) => {
    const at = rowOf(e.target);
    if (!at || e.isComposing || e.defaultPrevented || e.ctrlKey || e.metaKey) return;
    if (e.altKey) {
      // Alt with Up or Down takes the row along (layerMove.ts); while searching, the rows beside it are not all in sight.
      if (e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
      e.preventDefault();
      e.stopPropagation();
      if (!move || query) return;
      const ids = carriedRows(tree, selection, at), to = stepLanding({ tree, folded: (id) => folded.has(id), frame: (id) => store.current.doc.get(id)?.kind === "frame" }, store.current, ids, e.key === "ArrowUp" ? "up" : "down");
      if (to) moveRows(ids, to, at);
      return;
    }
    // Enter and Space press the row they are on: they pick it, and nothing on the board behind.
    if (e.key === "Enter") { e.stopPropagation(); return; }
    const step = rowStep(e.key, at, { rows: visible, holds: (id) => foldable.includes(id), folded: (id) => folded.has(id), frameOf: (id) => { const p = tree.parents.get(id); return p && p !== "root" ? p : undefined; } });
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    if (step === "stay") { if (chunk.hasMore && (e.key === "ArrowDown" || e.key === "End")) chunk.loadMore(); return; }
    if ("fold" in step) { rowButton(at)?.focus(); fold(step.fold); return; }
    rowButton(step.go)?.focus();
    // Shift takes the rows it passes into the selection.
    if (e.shiftKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) for (const id of [at, step.go]) if (!selectedSet.has(id)) pick(id, true);
  };
  const startRow = useRef((id: ShapeId) => rowActs.current.startRename?.(id)).current;
  const menuRow = useRef((id: ShapeId, x: number, y: number) => { picked.current = id; rowActs.current.openMenu(id, x, y); }).current;
  const flagRow = useRef((id: ShapeId, flag: LayerFlag, on: boolean) => rowActs.current.flag?.([id], flag, on)).current;
  // Another board, or an unmounted list: nothing is being named any more.
  useEffect(() => () => setRenaming(null), [boardKey]);
  /** The row to hand the keyboard back to once its new name is in; the search field when the new name left the list. */
  const backTo = useRef<ShapeId | null>(null);
  const doneRow = (id: ShapeId) => (was: string, text: string | null, back: boolean) => {
    if (back) backTo.current = id;
    setRenaming(null);
    if (text !== null && lastBoard.current.room === room) rename?.(id, was, text);
  };
  useLayoutEffect(() => {
    const id = backTo.current;
    if (id === null || renaming !== null) return;
    backTo.current = null;
    (rowButton(id) ?? findRef.current?.querySelector("input"))?.focus();
  });
  const selKey = selection.join("\n");
  useEffect(() => {
    if (picked.current === null) {
      setStop(null);
      revealLayerRow(layersRef.current, selection.at(-1), reducedMotion(), opened.current);
    }
    picked.current = null;
    opened.current = true;
  }, [selKey, layersRef]);
  return (
    <>
    {(order.length > 1 || query !== "" || findFocused) && (
      <div ref={findRef} class="layers-find" onFocusIn={() => setFindFocused(true)} onFocusOut={() => setFindFocused(false)} onKeyDown={(e) => {
        // Down goes from the search into the list.
        const first = visible[0];
        if (e.key === "ArrowDown" && !e.isComposing && e.target instanceof HTMLInputElement && first !== undefined) { e.preventDefault(); rowButton(first)?.focus(); return; }
        // Escape empties the search first; with nothing typed it goes on to the pane (the selection, then closing).
        if (e.key !== "Escape" || !query) return;
        e.preventDefault();
        e.stopPropagation();
        setQuery("");
      }}>
        <Field ariaLabel="Find a layer" icon="search" placeholder="Find a layer" value={query} onInput={setQuery}
          trailing={query ? <span class="layers-find-count num" aria-live="polite">{reversed.length} of {all.length}</span> : undefined} />
        {foldable.length > 0 && <IconButton icon="more" label="Fold or open frames" haspopup="menu" expanded={foldMenu !== null} onClick={toggleFoldMenu} />}
        {foldMenu && foldable.length > 0 && (
          <Popover x={foldMenu.x} y={foldMenu.y} width={180} onClose={closeFoldMenu} label="Fold or open frames">
            <MenuItem disabled={foldable.every((id) => folded.has(id))} onClick={() => { closeFoldMenu(); changeFolds(new Set([...folded, ...foldable])); }}>Fold all</MenuItem>
            <MenuItem disabled={!foldable.some((id) => folded.has(id))} onClick={() => { closeFoldMenu(); changeFolds(NO_FOLDS); }}>Open all</MenuItem>
          </Popover>
        )}
      </div>
    )}
    {query && reversed.length === 0 && <div class="panel-empty"><EmptyState icon="search" title="No matching layers" sub="Try other words, or press Escape to see every layer." /></div>}
    {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back. */}
    <ul ref={layersRef} class="layers" role="list" aria-label="Layers" data-mini-region="layers" data-mini-region-label="Layers"
      onPointerOver={(e) => { if (e.pointerType !== "touch") mark({ over: rowOf(e.target) }); }} onPointerLeave={() => mark({ over: null })}
      onKeyDown={onRowKey} {...drag}
      onFocusIn={(e) => { const at = rowOf(e.target); if (at) setStop(at); mark({ focus: e.target instanceof Element && e.target.matches(":focus-visible") ? at : null }); }} onFocusOut={() => mark({ focus: null })}>
      {visible.map((id) => {
        const s = store.current.doc.get(id);
        if (!s) return null;
        if (id === renaming) return <li key={id} data-flip-key={id} style={{ paddingLeft: rowIndent(depth(store.current.tree, id)) }}><LayerRename shape={s} onDone={doneRow(id)} /></li>;
        return <LayerRow key={id} id={id} shape={s} name={nameOf(id)} on={selectedSet.has(id)} depth={depth(store.current.tree, id)} where={layerWhere(id, store.current)} pick={pick} start={startRow} menu={menuRow} holds={holds(id)} folded={folded.has(id)} fold={fold} tab={id === stopAt} off={store.current.off.has(id)} flag={flag ? flagRow : undefined} />;
      })}
      {chunk.hasMore && <li aria-hidden="true" style={{ listStyle: "none", padding: 0, margin: 0 }}><AutoChunkSentinel enabled={chunk.hasMore} onReach={chunk.loadMore} /></li>}
    </ul>
    </>
  );
}

/** How many rows Layers starts with, and how many more each time it is scrolled to its end. */
const LAYERS_FIRST = 60;
/** How long after Layers opens its list takes the keyboard: the menu that opened it gives focus back to its button first. */
const LAYERS_FOCUS_MS = 60;
const LAYERS_MOVING = `li[data-flip-key]:nth-child(-n + ${LAYERS_FIRST})`;

/** Where the board's description for a screen reader is: the selected shape, or where every shape is listed. */
const BOARD_HINT_ID = "canvas-board-hint";

/** The layers whose name has every word typed, in any order and any case; all of them when nothing is typed. */
export function filterLayers<S extends { kind: string; text?: unknown }>(ids: readonly ShapeId[], query: string, get: (id: ShapeId) => S | undefined, nameOf?: (id: ShapeId) => string): ShapeId[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return ids as ShapeId[];
  return ids.filter((id) => {
    const s = get(id);
    if (!s) return false;
    const name = (nameOf?.(id) ?? layerName(s)).toLowerCase();
    return words.every((w) => name.includes(w));
  });
}

/** A row's name: its glyph already says the kind, so a shape with words of its own shows only those. A screen reader still hears both. */
function LayerName({ name, wire }: { name: string; wire: boolean }) {
  const cut = name.indexOf(": ") + 2, to = wire && cut > 1 ? name.indexOf(" to ", cut) : -1;
  if (to > 0) return <span class="layer-name layer-ends"><span class="sr-only">{name.slice(0, cut)}</span><span class="layer-end">{name.slice(cut, to)}</span> <span>to</span> <span class="layer-end">{name.slice(to + 4)}</span></span>;
  return cut < 2 ? <span class="layer-name">{name}</span> : <span class="layer-name"><span class="sr-only">{name.slice(0, cut)}</span>{name.slice(cut)}</span>;
}

interface LayerRowProps { id: ShapeId; shape: { kind: string; text?: unknown }; name: string; on: boolean; depth: number; where: string; pick: (id: ShapeId, additive: boolean) => void; start: (id: ShapeId) => void; menu: (id: ShapeId, x: number, y: number) => void;
  /** How many rows are inside this one (a frame's), whether they are folded away, and the press that does it. */ holds: number; folded: boolean; fold: (id: ShapeId) => void;
  /** Whether Tab stops on this row. */ tab: boolean;
  /** Whether it is not on the board now, by its own eye or its frame's; and the press of its lock or eye. */ off: boolean; flag?: ((id: ShapeId, flag: LayerFlag, on: boolean) => void) | undefined }
/**
 * One row of Layers. With thousands of rows shown, a change of selection or one shape re-renders only the rows it
 * changed: the others keep their shape (the doc's own object), selection and depth, and are skipped.
 */
class LayerRow extends Component<LayerRowProps> {
  override shouldComponentUpdate(next: LayerRowProps): boolean {
    const was = this.props;
    return next.id !== was.id || next.shape !== was.shape || next.name !== was.name || next.on !== was.on || next.depth !== was.depth || next.where !== was.where || next.holds !== was.holds || next.folded !== was.folded || next.tab !== was.tab || next.off !== was.off || !next.flag !== !was.flag;
  }
  override render({ id, shape, name, on, depth, where, holds, folded, tab, off, flag }: LayerRowProps) {
    const tabIndex = tab ? 0 : -1;
    const inside = `${holds} ${holds === 1 ? "layer" : "layers"} inside`;
    const locked = isLocked(shape as Shape), hidden = isHidden(shape as Shape);
    const mark = (what: LayerFlag, set: boolean, icon: string, verb: string, title: string) => (flag || set) && (
      <button type="button" class="layer-mark" tabIndex={tabIndex} data-set={set ? "" : undefined} data-layer-mark={what} disabled={!flag} aria-label={`${verb} ${name}`} title={title} onClick={() => flag?.(id, what, !set)}>{what === "locked" && !set ? <OpenLock size={14} /> : <Icon name={icon} size={14} />}</button>
    );
    return (
      <li data-flip-key={id} data-holds={holds ? "" : undefined} data-marked={locked || hidden ? "" : undefined} data-off={off ? "" : undefined} data-on={on ? "" : undefined} style={{ paddingLeft: rowIndent(depth) }}>
        <button type="button" tabIndex={tabIndex} data-layer-id={id} aria-pressed={on} title={name.includes(": ") ? name.slice(name.indexOf(": ") + 2) : undefined} onClick={(e) => this.props.pick(id, e.shiftKey)}
          onDblClick={() => this.props.start(id)} onContextMenu={(e) => { e.preventDefault(); this.props.menu(id, e.clientX, e.clientY); }}
          onKeyDown={(e) => {
            if (e.altKey || e.ctrlKey || e.metaKey) return;
            if (e.key === "F2") { e.preventDefault(); this.props.start(id); return; }
            if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
            e.preventDefault();
            const r = e.currentTarget.getBoundingClientRect();
            this.props.menu(id, r.left + 24, r.bottom);
          }}>
          <ToolIcon tool={shape.kind} /><LayerName name={name} wire={shape.kind === "connector" && !shape.text} />{where && <span class="sr-only">{where}</span>}
        </button>
        <span class="layer-marks">
          {mark("locked", locked, "lock", locked ? "Unlock" : "Lock", locked ? "Locked: a press on the board passes it by. Unlock" : "Lock in place")}
          {mark("hidden", hidden, hidden ? "eyeoff" : "eye", hidden ? "Show" : "Hide", hidden ? "Hidden: not drawn or exported. Show" : "Hide on the board")}
        </span>
        {holds > 0 && <button type="button" class="layer-fold" tabIndex={tabIndex} data-layer-fold={id} aria-expanded={!folded} aria-label={`${name}, ${inside}`} title={folded ? `Show ${inside}` : `Hide ${inside}`} onClick={() => this.props.fold(id)}>
          {folded && <span class="num">{holds}</span>}<Icon name="down" size={14} />
        </button>}
      </li>
    );
  }
}

function depth(tree: Tree, id: ShapeId): number {
  let n = 0;
  for (let p = tree.parents.get(id); p && p !== "root"; p = tree.parents.get(p)) n++;
  return n;
}
