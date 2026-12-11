// Canvas: shapes, frames and text on one shared board. The document is the room's entries; the pointer is one state
// machine (tools.ts); drawing happens at most once per animation frame, and only when something changed.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabConflictError, mini, type Kv, type MiniCollab, type MiniMessages } from "@mini/sdk";
import { Badge, Button, CollabStatusPill, DoorCursor, DoorwayStack, doorwayLab, ErrorNote, IconButton, PeerCursor, Pill, PresenceStack, Segmented, Spinner, Toast, useCollabRoom, useDoorway } from "@mini/kit";
import { useCanvasChat, useFeedbackRoom, useWorkshopRoom } from "./panelHooks";
import { wantsChat } from "./chat";
import { readSession, type Session, type WorkshopEntry } from "./workshop";
import type { PortalRequest } from "./workshopIo";
import { tally, threads, type Note } from "./feedback";
import { useBoardBots, useTagBotsSwitch } from "./useBoardBots";
import { frameBoard } from "./boardBots";
import { frameOf, pinTally, shapeName, threadsAt } from "./review";
import { useReviewRoundSwitch } from "./useReview";
import { byFrame, compareProposal, compareVersion, frameLabel, lineage, roundComments, roundOf, versionBrief, type Version } from "./nextVersion";
import { placeVersion, useNextVersion, useVersionsRoom } from "./useVersions";
import { CANVAS_ROOM, ROOM_MAX, capacity, conversion, coordsOf, fullMessage, isAbsolute, liveDrag, liveOf, readRoom, roomOps, type CanvasRoom, type Coords, type LiveDrag } from "./collab";
import {
  DEFAULT_FILL, KIND_NAME, MAX_TEXT, center, edgePos, emptyHistory, frameAt, isBox, isConnector, moveOps, newClientId, record, removeOps, reorder, shifted, stepHistory, toLocal,
  topLevel, transact, validShape, type BoxKind, type BoxShape, type DocOp, type Rect, type Shape, type ShapeId, type Tree,
} from "./model";
import { connectorPath } from "./connector";
import { connectorBetween, duplicateOps, quickAddOps, reattachOps, type Dir } from "./connectorOps";
import { TEXT_SIZE, draw, readPalette, type Palette } from "./render";
import { Layout, boxAtPoint, endAt, handleAt, hitTest, ownBox, placedBounds, within, type Placed } from "./spatial";
import { handleCursor, rectFrom, step, type Effect, type Handle, type Input, type Mode, type Pt, type Tip, type Tool, type Viewport } from "./tools";
import { applyLinear, invert, turnOf } from "./transform";
import { alignOps, distributeOps, tidyTargets } from "./align";
import { createSnapper, snapModeFor } from "./snap";
import { TidyBar, useSnapKeys, useTidyKeys, type TidyAction } from "./Tidy";
import { annotateLab, queueKey, target } from "./annotate";
import { sentKey } from "./agentReplies";
import { AnnotateLayer } from "./AnnotateLayer";
import { boardPicture } from "./boardPicture";
import { ExportMenu } from "./ExportMenu";
import { COLLAB_LIMITS } from "@mini/types";
import { boardOf as copyBoardOf, makeCanvasDuplicate, type DuplicateDeps } from "./duplicate";
import { createQuoteLandings, parseSeamQuote, placeSeams, quoteCorner, quoteRefusal, quoteStickyHeight, quoteStickyText, quoteUndoRefusal, seamShape, sourceChangedSeam, sourceSeams, SEAM_QUOTE, SEAM_UNDO, type QuoteBoardState } from "./seams";
import { createWordsFollow, landWords, wordsRefusal, wordsSwap, SEAM_SOURCE, SEAM_TAKE_MAX, SEAM_UPDATE, type WordsBoardNow, type WordsFollow } from "./seamWords";
import { useMermaid } from "./mermaid";
import { useDiagram } from "./diagram";
import { diagramOn } from "./diagramAsk";
import { useMindMap } from "./mindmap";
import { boardOnDevice } from "./linkBoard";
import { linkOfParams, placeOf } from "./links";
import { useNavigation } from "./navigation";
import type { PresentState } from "./slides";
import { useBoardHistory } from "./useBoardHistory";

import { afterSteps, alsoOnLine, surfaceOf, surfaceSteps, surfaceTargets, type SurfaceState, type SurfaceView } from "@mini/types/oneSurface";
import { CANVAS_APP, NOTES_APP, SURFACE_PARAM, boardWhere, deletedWords, openLabel, puttingWords, separateWords, stickyHeight, stickyShape, surfaceRefusal, surfaceShapeParam, textOfShape } from "./surface";
import { type BoardRef, type Places, type PlaceState, loadPlaces, pinnable, placeStateOf, resolveSpot, savePlaces, sidebarEntries, spotAt, spotNote, withPin, withoutPin, withoutSpot } from "./place";

const collabApi = (): MiniCollab | undefined => (mini as { collab?: MiniCollab }).collab;
/** Chat needs a Mini with `mini.messages` (and the app's `collab.messages` grant, which the host checks). */
const messagesApi = (): MiniMessages | undefined => { try { return (mini as { messages?: MiniMessages }).messages; } catch { return undefined; } };
/** Drafts wait in `mini.kv`; publishing goes through `mini.portal` (the app's `portal.api` grant, which the host checks). */
const kvApi = (): Kv | undefined => { try { return (mini as { kv?: Kv }).kv; } catch { return undefined; } };
type Portal = { request<T>(account: string, method: string, path: string, body?: unknown): Promise<T> };
const portalApi = (): Portal | undefined => { try { return (mini as { portal?: Portal }).portal; } catch { return undefined; } };
/** Pins as places publish to Mini's sidebar (`shell.sidebar`, which the host checks); absent in an older Mini. */
type Sidebar = { set(entries: unknown[]): Promise<unknown>; on(command: string, fn: (args: { id: string; action?: string }) => unknown): () => void };
const sidebarApi = (): Sidebar | undefined => { try { return (mini as { sidebar?: Sidebar }).sidebar; } catch { return undefined; } };
const workspaceNow = (): string => { try { return mini.context?.workspace ?? ""; } catch { return ""; } };
const contextNow = (): unknown => { try { return mini.context; } catch { return null; /* not hosted yet */ } };
const tell = (text: string) => { try { mini.ui.toast(text); } catch { /* a host without toasts */ } };
/** The open board as a place: its scope's key, its name, and whose board it is. */
const boardOf = (r: CanvasRoom): BoardRef => ({ key: r.scope.key, title: r.scope.label.project ?? r.scope.label.workspace, kind: r.scope.kind });
/** Only the scope's own board is a place: a board in another room (a copy on this device) is not pinned or published. */
const placeBoard = (r: CanvasRoom | null | undefined): r is CanvasRoom => !!r && r.name === CANVAS_ROOM;
const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const raf = (cb: () => void): number => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(cb) : (setTimeout(cb, 16) as unknown as number));
const unraf = (n: number) => (typeof cancelAnimationFrame === "function" ? cancelAnimationFrame(n) : clearTimeout(n));

/** Who can own a follow-up: me, the people on the board now, and everyone whose idea made the results. */
function workshopPeople(me: { id: string; name: string }, peers: readonly { id: string; name: string }[], s: Session | null): { id: string; name: string }[] {
  const out = new Map<string, { id: string; name: string }>([[me.id, me]]);
  for (const p of peers) if (!out.has(p.id)) out.set(p.id, { id: p.id, name: p.name });
  for (const r of s?.results ?? []) if (!out.has(r.author.id)) out.set(r.author.id, r.author);
  return [...out.values()];
}

const TOOLS: { value: Tool; label: string; key: string }[] = [
  { value: "select", label: "Select", key: "v" }, { value: "rect", label: "Rectangle", key: "r" }, { value: "ellipse", label: "Ellipse", key: "o" },
  { value: "text", label: "Text", key: "t" }, { value: "frame", label: "Frame", key: "f" },
  { value: "diamond", label: "Diamond", key: "d" }, { value: "pill", label: "Pill", key: "p" }, { value: "hexagon", label: "Hexagon", key: "h" },
  { value: "cylinder", label: "Cylinder", key: "y" }, { value: "sticky", label: "Sticky note", key: "s" }, { value: "connector", label: "Connector", key: "l" },
];
/** Quick-add: Alt/Option with an arrow key adds a connected copy of the selected shape on that side. */
const QUICK_DIR: Record<string, Dir> = { ArrowUp: "up", ArrowRight: "right", ArrowDown: "down", ArrowLeft: "left" };
const STATUS_LOADING = { kind: "neutral" as const, text: "Loading" };
const STATUS: Record<string, { kind: "ok" | "warn" | "neutral"; text: string }> = {
  live: { kind: "ok", text: "Live" }, offline: { kind: "warn", text: "Offline" }, loading: STATUS_LOADING, closed: { kind: "neutral", text: "Closed" },
};
const loadChatPanel = () => import("./ChatPanel");
const loadFeedbackPanel = () => import("./FeedbackPanel");
const loadWorkshopPanel = () => import("./WorkshopPanel");
const loadReviewPanel = () => import("./ReviewPanel");
const panelCache = new WeakMap<() => Promise<unknown>, unknown>();
const panelInflight = new WeakMap<() => Promise<unknown>, Promise<unknown>>();

function useLazyPanel<T>(load: () => Promise<T>, open: boolean): T | null {
  const cached = panelCache.get(load) as T | undefined;
  const [mod, setMod] = useState<T | null>(() => cached ?? null);
  useEffect(() => {
    if (!open || mod) return;
    const hit = panelCache.get(load) as T | undefined;
    if (hit) { setMod(() => hit); return; }
    let cancelled = false;
    let p = panelInflight.get(load) as Promise<T> | undefined;
    if (!p) {
      p = load().then((m) => { panelCache.set(load, m); panelInflight.delete(load); return m; });
      panelInflight.set(load, p);
    }
    void p.then((m) => { if (!cancelled) setMod(() => m); });
    return () => { cancelled = true; };
  }, [open, load, mod]);
  return cached ?? mod;
}

const ZOOM_MIN = 0.1, ZOOM_MAX = 8, HOME: Viewport = { x: -40, y: -40, zoom: 1 };
const VP_DEBOUNCE_MS = 100;
const CURSOR_THROTTLE_MS = 60;
const round = (r: Rect): Rect => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.max(1, Math.round(r.w)), h: Math.max(1, Math.round(r.h)) });
const layerName = (s: Shape) => (s.kind === "text" && s.text?.trim() ? `Text: ${(s.text.trim().split("\n")[0] ?? "").slice(0, 40)}` : KIND_NAME[s.kind]);

export function App() {
  /** A copy board this pane was opened on (Passing paper's Copy, duplicate.ts): a room on this device, or null for the shared board. */
  // A link names its board itself and navigation.tsx goes there, the same way whether the Canvas was open or not.
  const [copyBoard, setCopyBoard] = useState(() => { try { return linkOfParams(mini.view.params) ? null : copyBoardOf(mini.view.params); } catch { return null; /* not hosted yet */ } });
  const [room, setRoom] = useState<CanvasRoom | null>(null);
  // The board the open room is: while another board is opening (a link to it), the room on screen is still the old one.
  const [roomBoard, setRoomBoard] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const rs = useCollabRoom<Shape, Coords, CanvasRoom>(room);
  const [tool, setToolState] = useState<Tool>("select");
  const [selection, setSelectionState] = useState<ShapeId[]>([]);
  const [editing, setEditing] = useState<ShapeId | null>(null);
  const [draft, setDraft] = useState("");
  const [vp, setVp] = useState<Viewport>(HOME);
  const [toast, setToast] = useState<string | null>(null);
  const [said, say] = useState("");
  const [layersOpen, setLayersOpen] = useState(false);
  const [chatOpen, setChatOpenState] = useState(() => { try { return wantsChat(mini.view.params); } catch { return false; /* not hosted yet */ } });
  const [feedbackOpen, setFeedbackOpenState] = useState(false);
  const [workshopOpen, setWorkshopOpenState] = useState(false);
  const [reviewOpen, setReviewOpenState] = useState(false);
  // One side panel at a time: the board keeps its width.
  const only = (which: "chat" | "feedback" | "workshop" | "review") => { setChatOpenState(which === "chat"); setFeedbackOpenState(which === "feedback"); setWorkshopOpenState(which === "workshop"); setReviewOpenState(which === "review"); };
  const setChatOpen = (on: boolean) => (on ? only("chat") : setChatOpenState(false));
  const setFeedbackOpen = (on: boolean) => (on ? only("feedback") : setFeedbackOpenState(false));
  const setWorkshopOpen = (on: boolean) => (on ? only("workshop") : setWorkshopOpenState(false));
  const setReviewOpen = (on: boolean) => (on ? only("review") : setReviewOpenState(false));
  const [composeRequest, setComposeRequest] = useState(0);
  // a mention opened from the shell's inbox while the canvas is already open asks for the chat again
  useEffect(() => mini.on("command", (c) => { if (wantsChat((c as { args?: unknown }).args)) setChatOpen(true); }), []);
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
  // One listener for view params, so a host that keeps one handler per event still reaches every use.
  useEffect(() => mini.on("command", (c) => {
    if (c.name !== "view.params") return;
    const args = (c as { args?: unknown }).args;
    surfaceShow.current(args);
    void seamActs.current(args);
    linkOpen.current(args);
  }), []);
  const [historyLen, setHistoryLen] = useState({ undo: 0, redo: 0 });
  // Comments to the Agent (Labs): the Canvas's own `labsAnnotate` setting, followed live; off, nothing of it shows.
  const [annotateOn, setAnnotateOn] = useState(() => { try { return annotateLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  // Describe a diagram (Labs): the Canvas's own `labsDiagram` setting, off by default, heard on the same listener.
  const [diagramLab, setDiagramLab] = useState(() => { try { return diagramOn(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => mini.on("settings", (s) => { setAnnotateOn(annotateLab(s)); setDiagramLab(diagramOn(s)); }), []);
  // Doorway (Labs): the Canvas's own `labsDoorway` setting, followed live. On, teammates arrive and leave with motion,
  // their pointers fly out of their chips and glide between updates; off, the stack and pointers are as before.
  const [doorwayOn, setDoorwayOn] = useState(() => { try { return doorwayLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => mini.on("settings", (s) => setDoorwayOn(doorwayLab(s))), []);
  const door = useDoorway(rs.peers);
  const chipAnchors = useRef(new Map<string, HTMLElement>());
  const [commenting, setCommenting] = useState(false);
  const [composeFor, setComposeFor] = useState<ShapeId | null>(null);
  // Switched off, view only, or another board: nothing stays open for a shape that is not there to comment on.
  useEffect(() => { setCommenting(false); setComposeFor(null); }, [annotateOn, room, rs.readOnly]);

  const roomRef = useRef<CanvasRoom | null>(null);
  /** The shapes and where they are on the canvas. Outside Preact state: pointer moves read it at 60 fps. */
  const store = useRef<Layout>(new Layout());
  /** Some entries are still in the first Canvas's canvas coordinates: each change reads the room again (collab.ts). */
  const legacy = useRef(false);
  /** Conversion writes in flight: a teammate converting at the same time is expected, not a conflict to report. */
  const converting = useRef(new Set<string>());
  const mode = useRef<Mode>({ kind: "idle" });
  const vpRef = useRef<Viewport>(HOME);
  const toolRef = useRef<Tool>("select");
  const selRef = useRef<ShapeId[]>([]);
  // Snapping (snap.ts): one gesture's targets and guides, and the keys held that change it.
  const snapper = useRef(createSnapper()).current;
  const snapKeys = useSnapKeys();
  const history = useRef(emptyHistory());
  const client = useRef({ id: newClientId(), n: 0 });
  /** A drag or resize already wrote part of itself: the rest folds into the same undo step. */
  const gesture = useRef(false);
  /** The text shape just made with the text tool: left empty, it goes again without an undo step of its own. */
  const fresh = useRef<ShapeId | null>(null);
  const spaceDown = useRef(false);
  /** Comments to the Agent (Labs): `allowed` while the switch is on and I can edit; `picking` while a click on a shape opens the composer instead of selecting or dragging it. */
  const annotating = useRef({ allowed: false, picking: false });
  const annotPinsRef = useRef<HTMLDivElement>(null);
  const openGen = useRef(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const layersRef = useRef<HTMLUListElement>(null);
  const palette = useRef<Palette | null>(null);
  const frameReq = useRef(0);
  const dirty = useRef(true);
  const vpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const canvasRect = useRef<DOMRect | null>(null);
  const cursorThrottle = useRef<{ last: number; timer: ReturnType<typeof setTimeout> | null; pending: { x: number; y: number } | null }>({
    last: 0, timer: null, pending: null,
  });

  const readOnly = !room || rs.readOnly;
  const team = !!room && room.scope.kind !== "personal";
  const [messages] = useState(messagesApi);
  const chat = useCanvasChat(team ? messages : undefined, room?.scope, CANVAS_ROOM, rs.peers, rs.status === "live");
  const [collab] = useState(collabApi);
  // A copy board has no comments or versions of its own: the shared board's would point at its shapes, not the copy's.
  const feedback = useFeedbackRoom(collab, copyBoard ? null : room);
  const fs = useCollabRoom<Note, never>(feedback.room);
  const views = useMemo(
    () => threads(fs.entries, (id) => store.current.doc.get(id)?.kind === "frame"),
    [fs.entries, rs.entries],
  );
  // Review round (Labs, off by default): with the switch off, none of it renders and markers stay on frames.
  const reviewOn = useReviewRoundSwitch(mini);
  const shapeExists = (id: ShapeId) => store.current.doc.has(id);
  const pins = useMemo(() => (reviewOn ? pinTally(views, shapeExists) : tally(views)), [views, reviewOn]);
  const openThreads = useMemo(() => views.reduce((n, v) => n + (v.value.resolved && !v.pending ? 0 : 1), 0), [views]);
  const me = { id: room?.scope.self?.id ?? "me", name: room?.scope.self?.name ?? "You" };
  const workshop = useWorkshopRoom(collab, room);
  const ws = useCollabRoom<WorkshopEntry, never>(workshop.room);
  const [kv] = useState(kvApi);
  const [portal] = useState(portalApi);
  const account = room?.scope.account;
  const request: PortalRequest | undefined = portal && account ? (method, path, body) => portal.request(account, method, path, body) : undefined;
  const chatMod = useLazyPanel(loadChatPanel, chatOpen && chat.status !== "off");
  const chatDraftKey = room && chat.me && chat.conversation
    ? `canvas-chat-draft:v1:${JSON.stringify([room.scope.key, chat.me, chat.conversation.id])}` : undefined;
  const draftWorkspace = mini.context?.workspace;
  const feedbackMod = useLazyPanel(loadFeedbackPanel, feedbackOpen && !!room);
  // Tag a bot on the board (Labs, off by default): with the switch off this is inert.
  const tagBotsSwitch = useTagBotsSwitch(mini);
  const frameNameRef = useRef<(id: ShapeId) => string>(() => "a frame");
  const tagBots = useBoardBots({
    on: tagBotsSwitch, mini, room: feedback.room, entries: fs.entries, me, kv, frameName: (id) => frameNameRef.current(id),
    board: (frame, pinned) => frameBoard(store.current, frame, pinned),
  });
  const workshopMod = useLazyPanel(loadWorkshopPanel, workshopOpen && team);
  const reviewMod = useLazyPanel(loadReviewPanel, reviewOpen && reviewOn);
  // Review round's next version: the board's lineage of versions, and the one draft this device is waiting on or holding.
  const versions = useVersionsRoom(collab, copyBoard ? null : room, reviewOn);
  const vs = useCollabRoom<Version, never>(versions.room);
  const made = useMemo(() => byFrame(vs.entries), [vs.entries]);
  const nextVersion = useNextVersion((action, input) => mini.call(action, input), room);
  // Pins as places (place.ts): the boards pinned in this workspace, for the toolbar's Pin button.
  const [pinnedKeys, setPinnedKeys] = useState<ReadonlySet<string>>(() => new Set());
  /** Place changes run one at a time, so two presses never read and write the kept places over each other. */
  const placeTurn = useRef<Promise<unknown>>(Promise.resolve());
  /** Only the newest sidebar publish is sent. */
  const publishSeq = useRef(0);
  /** The places last published, and how each pinned board stood then (to publish again only when the open board's changes). */
  const placesRef = useRef<Places | null>(null);
  const placeStates = useRef<ReadonlyMap<string, PlaceState>>(new Map());
  const placeActs = useRef<{
    refreshPlaces: () => Promise<unknown>; openPlace: (id: string) => Promise<boolean>; placeAction: (id: string, action: string) => Promise<unknown>;
    publishPlaces: (p: Places) => Promise<void>; stateOf: (key: string, spot: unknown) => PlaceState;
  } | null>(null);

  // Passing paper's Copy (duplicate.ts): only on the person's press of Copy in Mini does the shell ask for a duplicate of this
  // board; the copy is a new board on this device that nobody else sees. Only on their second press after Undo does the shell ask
  // to delete it, and it is emptied only while every shape is as it was copied. The board on screen is only read.
  const dupDeps = useRef<DuplicateDeps | null>(null);
  dupDeps.current = {
    refusal: () => { const r = roomRef.current; return !r || r.status === "loading" ? "The board is still opening." : r.status === "closed" ? "The board is closed." : null; },
    source: () => { const r = roomRef.current; return r ? { doc: readRoom(r).doc, label: copyBoard ? "the copy" : r.scope.label.project ?? r.scope.label.workspace } : null; },
    open: async (name) => {
      const c = collabApi();
      if (!c) throw new Error("This version of Mini cannot make a copy of the board.");
      return c.room<Shape, Coords>(name, { validate: validShape, scope: "personal" });
    },
  };
  const dupActs = useMemo(() => makeCanvasDuplicate(() => dupDeps.current as DuplicateDeps), []);
  useEffect(() => {
    // Optional: an older SDK, or a test double, may have no `duplicate`.
    const dup = (mini as { duplicate?: typeof mini.duplicate }).duplicate;
    const offDup = dup?.handle((req) => dupActs.duplicate(req)) ?? (() => {});
    const offDiscard = dup?.onDiscard((req) => dupActs.discard(req)) ?? (() => {});
    return () => { offDup(); offDiscard(); };
  }, [dupActs]);

  // Drawing: at most once per animation frame, and only when something changed.
  const peers = () => roomRef.current?.presence() ?? [];
  /** Where shapes are drawn away from the doc: my drag or resize in progress, teammates' live drags, and what they hold. */
  const moved = (): Map<ShapeId, Placed> => {
    const layout = store.current, { doc, tree } = layout, changes = new Map<ShapeId, Shape>();
    const shift = (ids: ShapeId[], dx: number, dy: number) => {
      for (const id of topLevel(tree, ids.filter((i) => doc.has(i)))) {
        const s = doc.get(id), parent = tree.parents.get(id);
        if (!s || parent == null) continue;
        const by = applyLinear(invert(layout.space(parent)), { x: dx, y: dy });
        changes.set(id, shifted(s, by));
      }
    };
    for (const p of peers()) { const d = liveDrag(p); if (d && (d.dx || d.dy)) shift(d.ids, d.dx, d.dy); }
    const m = mode.current;
    if (m.kind === "dragging" && m.moved) shift(m.ids, m.dx - m.written.x, m.dy - m.written.y);
    if (m.kind === "resizing") { const s = doc.get(m.id); if (isBox(s)) changes.set(m.id, { ...s, ...localRect(m.id, m.rect) }); }
    // A connector's end being dragged somewhere else: the line as it would be if dropped here.
    if (m.kind === "connecting" && m.id) {
      const s = doc.get(m.id), [op] = reattachOps(layout, m.id, m.end, m.tip);
      if (isConnector(s) && op?.op === "update") changes.set(m.id, { ...s, ...op.patch } as Shape);
    }
    return changes.size ? layout.preview(changes) : new Map();
  };
  /**
   * A shape's box as drawn on the canvas (`Layout.turned`, what a resize works on) as its x, y, w, h in its parent's
   * space. A shape turns about its centre, so the centre is what is carried across: right whatever turns the shape or its frames.
   */
  const localRect = (id: ShapeId, r: Rect): Rect => {
    const layout = store.current, c = toLocal(layout, layout.tree.parents.get(id) ?? "root", { x: r.x + r.w / 2, y: r.y + r.h / 2 });
    return { x: c.x - r.w / 2, y: c.y - r.h / 2, w: r.w, h: r.h };
  };
  /** Comment markers sit on their frame's top-right corner as drawn, so they follow a drag or resize as it happens. */
  const pinsRef = useRef<HTMLDivElement>(null);
  const placePins = (placed: ReadonlyMap<ShapeId, Placed>) => {
    const layout = store.current, v = vpRef.current;
    // Comment markers on a frame's top-right corner; Comments to the Agent pins (Labs) on any shape's top-left one.
    for (const [box, right] of [[pinsRef.current, true], [annotPinsRef.current, false]] as const) {
      for (const el of Array.from(box?.children ?? []) as HTMLElement[]) {
        const id = (el.dataset.frame ?? el.dataset.shape) as ShapeId, p = placed.get(id);
        const b = p ? placedBounds(p) : layout.bounds(id);
        el.style.visibility = b ? "" : "hidden";
        if (b) el.style.transform = `translate(${(b.x + (right ? b.w : 0) - v.x) * v.zoom}px, ${(b.y - v.y) * v.zoom}px) translate(-50%, -50%)`;
      }
    }
  };
  /** The line of a connector being drawn, before it is in the doc. */
  const draftLine = (from: Tip | null, to: Tip) => {
    const layout = store.current, c = from && connectorBetween(layout, from, to);
    return c ? connectorPath(c, layout.boxAt, layout.space(c.parent.id)) : null;
  };
  const paint = () => {
    frameReq.current = 0;
    if (!dirty.current) return;
    dirty.current = false;
    const canvas = canvasRef.current, stage = stageRef.current;
    if (!canvas || !stage) return;
    const w = stage.clientWidth, h = stage.clientHeight, dpr = window.devicePixelRatio || 1;
    const bw = Math.max(1, Math.round(w * dpr)), bh = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
    const g = canvas.getContext("2d");
    if (!g) return;
    palette.current ??= readPalette(stage);
    const m = mode.current, layout = store.current, { doc } = layout, placed = moved();
    placePins(placed);
    draw(g, {
      layout, moved: placed, selection: selRef.current,
      peers: peers().map((p) => ({ hue: p.hue, name: p.name, selection: (p.selection ?? []).filter((id): id is ShapeId => doc.has(id as ShapeId)) })),
      marquee: m.kind === "selecting" ? rectFrom(m.from, m.to) : null,
      draft: m.kind === "drawing" ? { kind: m.shape, rect: rectFrom(m.from, m.to) } : null,
      link: m.kind === "connecting" ? { path: m.id ? null : draftLine(m.fixed, m.tip), over: "shape" in m.tip ? m.tip.shape : null }
        // A dragged mind map node: the node it would hang from if let go here.
        : m.kind === "dragging" && m.moved ? { path: null, over: mind.over(m.ids, { x: m.from.x + m.dx, y: m.from.y + m.dy }) } : null,
      editing: m.kind === "editingText" ? m.id : null,
      handles: !roomRef.current?.readOnly && m.kind !== "dragging",
      guides: snapper.guides(),
    }, vpRef.current, { w, h, dpr }, palette.current);
  };
  const paintRef = useRef(paint);
  paintRef.current = paint;
  const invalidate = () => { dirty.current = true; if (!frameReq.current) frameReq.current = raf(() => paintRef.current()); };
  // A marker just rendered is placed before it is shown, not on the next paint.
  useLayoutEffect(() => placePins(moved()), [pins, vp, rs.entries]);

  const setViewport = (v: Viewport, immediate = false) => {
    const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.zoom));
    vpRef.current = { ...v, zoom };
    invalidate();
    if (vpTimer.current !== null) {
      clearTimeout(vpTimer.current);
      vpTimer.current = null;
    }
    if (immediate) {
      setVp(vpRef.current);
    } else {
      vpTimer.current = setTimeout(() => {
        vpTimer.current = null;
        setVp(vpRef.current);
      }, VP_DEBOUNCE_MS);
    }
  };
  const zoomAt = (p: Pt, factor: number, immediate = false) => {
    const v = vpRef.current, zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.zoom * factor));
    setViewport({ zoom, x: v.x + p.x / v.zoom - p.x / zoom, y: v.y + p.y / v.zoom - p.y / zoom }, immediate);
  };
  const zoomBy = (factor: number) => { const s = stageRef.current; zoomAt({ x: (s?.clientWidth ?? 0) / 2, y: (s?.clientHeight ?? 0) / 2 }, factor, true); };
  const fit = () => {
    const s = stageRef.current, layout = store.current;
    const w = s?.clientWidth ?? 0, h = s?.clientHeight ?? 0;
    if (!layout.doc.size || !w || !h) { setViewport(HOME, true); return; }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const id of layout.doc.keys()) { const b = layout.bounds(id); if (!b) continue; x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
    const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.min((w - 80) / Math.max(1, x1 - x0), (h - 80) / Math.max(1, y1 - y0), 1)));
    setViewport({ zoom, x: (x0 + x1) / 2 - w / 2 / zoom, y: (y0 + y1) / 2 - h / 2 / zoom }, true);
  };

  const setSelection = (ids: ShapeId[]) => {
    selRef.current = ids;
    setSelectionState(ids);
    roomRef.current?.setPresence({ selection: ids });
    invalidate();
  };
  const setTool = (t: Tool) => { toolRef.current = t; setToolState(t); };

  // Every change goes through `transact`, so it is undoable and is written as the room ops of its diff.
  const failed = (e: unknown) => { if (!(e instanceof CollabConflictError)) setToast(explain(e)); };
  const write = (before: ReadonlyMap<ShapeId, Shape>, after: ReadonlyMap<ShapeId, Shape>, ops: DocOp[], restore = false) => {
    const r = roomRef.current;
    if (r && ops.length) r.batch(roomOps(before, after, ops.map((o) => o.id), restore)).catch(failed);
  };
  /** The room's entries, every x, y in its parent frame's space whatever coordinates it was written in. */
  const reread = (r: CanvasRoom) => {
    const v = readRoom(r);
    legacy.current = !v.coords || v.stale.size > 0;
    return v.doc;
  };
  /** A writer brings a room the first Canvas wrote onto frame-relative coordinates, once (collab.ts `conversion`). */
  const convert = (r: CanvasRoom) => {
    if (r.readOnly) return;
    const ops = conversion(r), ids = ops.flatMap((o) => (o.op === "set" ? [o.id] : []));
    if (!ops.length) return;
    for (const id of ids) converting.current.add(id);
    r.batch(ops).catch(() => { /* kept stale: the next writer to open converts it */ }).finally(() => { for (const id of ids) converting.current.delete(id); });
  };
  const syncHistory = () => setHistoryLen({ undo: history.current.undo.length, redo: history.current.redo.length });
  /**
   * Whether a change may be written: one that adds entries must leave the room within its cap. The portal refuses a
   * request that does not, whole, so the app refuses first (paste, duplicate, an inserted diagram, an undo that brings
   * shapes back) and writes none of it. A change that adds nothing always goes, even in a room a teammate overfilled.
   */
  const roomFor = (before: ReadonlyMap<ShapeId, Shape>, after: ReadonlyMap<ShapeId, Shape>): boolean => {
    if (after.size <= before.size || after.size <= ROOM_MAX) return true;
    setToast(fullMessage());
    return false;
  };
  /** `restore`: the ops may bring shapes back under ids that were deleted (board history), as an undo does. */
  const commit = (ops: DocOp[], extend = false, restore = false): boolean => {
    const r = roomRef.current;
    if (!r || r.readOnly || !ops.length) return false;
    const before = store.current.doc;
    const t = transact(before, ops);
    if (!t.applied.length || !roomFor(before, t.doc)) return false;
    history.current = record(history.current, t.inverse, extend);
    write(before, t.doc, t.applied, restore);
    syncHistory();
    return true;
  };
  const travel = (dir: "undo" | "redo") => {
    const r = roomRef.current;
    if (!r || r.readOnly || mode.current.kind !== "idle") return;
    const before = store.current.doc;
    const s = stepHistory(history.current, before, dir);
    if (!s || !roomFor(before, s.doc)) return;
    history.current = s.history;
    write(before, s.doc, s.applied, true);
    setSelection(selRef.current.filter((id) => s.doc.has(id)));
    syncHistory();
  };

  const create = (kind: BoxKind, rect: Rect) => {
    const layout = store.current, { doc, tree } = layout, cap = capacity(doc.size);
    if (cap.state === "full") { setToast(fullMessage(cap.max)); return; }
    const id = `${client.current.id}:${++client.current.n}` as ShapeId;
    const r = round(rect);
    const parent = frameAt(layout, center(r));
    const at = toLocal(layout, parent, r);
    const shape: Shape = { kind, parent: { id: parent, pos: edgePos(doc, tree, parent, "front") }, ...r, x: Math.round(at.x), y: Math.round(at.y), rot: 0, ...DEFAULT_FILL[kind], ...(kind === "text" ? { text: "" } : {}) };
    if (!commit([{ op: "create", id, shape }])) return;
    setSelection([id]);
    setTool("select");
    if (kind === "text") { fresh.current = id; dispatch({ type: "edit", id }); }
  };
  const moveBy = (ids: ShapeId[], dx: number, dy: number, final: boolean) => {
    const wrote = commit(moveOps(store.current, ids, dx, dy, final), gesture.current);
    gesture.current = !final && (gesture.current || wrote);
  };
  const resizeTo = (id: ShapeId, rect: Rect, final: boolean) => {
    const wrote = commit([{ op: "update", id, patch: round(localRect(id, rect)) }], gesture.current);
    gesture.current = !final && (gesture.current || wrote);
  };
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
    if (commit([{ op: "create", id, shape }])) { setSelection([id]); setTool("select"); }
  };
  const quickAdd = (dir: Dir) => {
    const from = selRef.current.length === 1 ? selRef.current[0] : undefined;
    if (!from || !fits(2)) return;
    const ids = { shape: nextId(), line: nextId() }, ops = quickAddOps(store.current, from, dir, ids);
    if (ops && commit(ops)) setSelection([ids.shape]);
  };
  const duplicateSelection = () => {
    const { ops, ids } = duplicateOps(store.current, selRef.current, nextId);
    if (ops.length && fits(ops.length) && commit(ops)) setSelection(ids);
  };
  const removeSelection = () => { const { doc, tree } = store.current; if (commit(removeOps(doc, tree, topLevel(tree, selRef.current)))) setSelection([]); };
  const reorderSelection = (side: "front" | "back") => { const { doc, tree } = store.current; commit(reorder(doc, tree, topLevel(tree, selRef.current), side)); };
  // A nudge moves and nothing else: only letting go of a drag puts a shape in the frame under it or takes it out.
  const nudge = (dx: number, dy: number) => { if (selRef.current.length) commit(moveOps(store.current, selRef.current, dx, dy, false)); };
  // Align and distribute (align.ts): one commit each, so one undo step.
  const tidy = (a: TidyAction) => {
    if (mode.current.kind !== "idle") return;
    const layout = store.current;
    commit("align" in a ? alignOps(layout, selRef.current, a.align) : distributeOps(layout, selRef.current, a.distribute));
  };
  useTidyKeys(tidy, (t) => !t || t === document.body || t === canvasRef.current || !!layersRef.current?.contains(t));

  // Mind maps (mindmap.tsx): its keys, text and drops are handed over below, one line each.
  const mind = useMindMap({
    ready: !!room && rs.status !== "loading", readOnly, get selection() { return selRef.current; }, layout: () => store.current,
    stage: () => stageRef.current, viewport: () => vpRef.current, nextId: () => nextId(), commit: (ops, extend) => commit(ops, extend), fits,
    setSelection: (ids) => setSelection(ids),
    edit: (id, opts) => { if (opts?.fresh) fresh.current = id; dispatch({ type: "edit", id }); if (opts?.text !== undefined) setDraft(opts.text); },
    font: () => (palette.current ?? (stageRef.current ? readPalette(stageRef.current) : null))?.font ?? null,
    say: (text, ok) => sayDone(text, ok),
  });

  // Presence replaces `live` whole, so a drag in flight and a running presentation are always sent together.
  const liveParts = useRef<{ drag: LiveDrag | null; present: PresentState | null }>({ drag: null, present: null });
  const sendLive = () => { roomRef.current?.setPresence({ live: liveOf(liveParts.current) }); };
  const apply = (e: Effect) => {
    switch (e.type) {
      case "select": setSelection(e.ids); break;
      case "pan": setViewport(e.viewport); break;
      // Only the top-level ids travel: a peer draws what a dragged frame holds through its transform.
      case "live": liveParts.current.drag = e.live ? { ...e.live.drag, ids: topLevel(store.current.tree, e.live.drag.ids) } : null; sendLive(); break;
      case "create": create(e.kind, e.rect); break;
      case "connect": connect(e); break;
      case "move": moveBy(e.ids, e.dx, e.dy, e.final); break;
      case "resize": resizeTo(e.id, e.rect, e.final); break;
    }
  };
  const dispatch = (input: Input) => {
    const before = mode.current;
    const layout = store.current;
    const r = step(before, input, {
      tool: toolRef.current, selection: selRef.current, viewport: vpRef.current, now: performance.now(), readOnly: !roomRef.current || roomRef.current.readOnly,
      rectOf: (id) => layout.turned(id),
      within: (rect) => within(layout, rect),
      snap: snapper.bind(layout, vpRef.current.zoom, snapModeFor(snapKeys.current)),
    });
    // A mind map node is dragged with its branch.
    mode.current = r.mode.kind === "dragging" && before.kind !== "dragging" ? { ...r.mode, ids: mind.carried(r.mode.ids) } : r.mode;
    if (r.mode.kind !== "dragging" && r.mode.kind !== "resizing") snapper.end();
    if (before.kind !== "editingText" && r.mode.kind === "editingText") { setDraft(store.current.doc.get(r.mode.id)?.text ?? ""); setEditing(r.mode.id); }
    else if (before.kind === "editingText" && r.mode.kind !== "editingText") setEditing(null);
    for (const e of r.effects) apply(e);
    // A node let go: it hangs from the node it was dropped on, in the same undo step as the move.
    if (before.kind === "dragging" && before.moved && input.type === "up") mind.drop(before.ids, { x: before.from.x + before.dx, y: before.from.y + before.dy });
    invalidate();
  };
  const finishText = (id: ShapeId, text: string) => {
    const s = store.current.doc.get(id);
    // A mind map node makes room for its text, and its map is laid out again around it.
    const mindOps = s && mind.text(id, text);
    if (mindOps) { if (mindOps.length) commit(mindOps, fresh.current === id); }
    else if (s) {
      const lines = text.split("\n").length;
      // Only a text shape is its text: emptied it goes, and it grows to hold what was typed. Elsewhere text is a label.
      if (s.kind !== "text") { if (text !== (s.text ?? "")) commit([{ op: "update", id, patch: { text } }]); }
      else if (!text.trim()) commit(removeOps(store.current.doc, store.current.tree, [id]), fresh.current === id);
      else if (text !== s.text) commit([{ op: "update", id, patch: { text, h: Math.max(s.h, Math.ceil(lines * TEXT_SIZE * 1.3) + 8) } }], fresh.current === id);
    }
    fresh.current = null;
    if (mode.current.kind === "editingText" && mode.current.id === id) dispatch({ type: "editDone" });
  };

  const readCanvasRect = () => {
    if (!canvasRect.current) {
      const el = canvasRef.current;
      if (!el) throw new Error("The canvas is not mounted.");
      canvasRect.current = el.getBoundingClientRect();
    }
    return canvasRect.current;
  };
  const local = (e: MouseEvent): Pt => { const b = readCanvasRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
  const toWorld = (p: Pt): Pt => { const v = vpRef.current; return { x: v.x + p.x / v.zoom, y: v.y + p.y / v.zoom }; };
  const sendCursor = (cursor: { x: number; y: number } | null) => {
    const ct = cursorThrottle.current;
    if (cursor === null) {
      if (ct.timer !== null) { clearTimeout(ct.timer); ct.timer = null; }
      ct.pending = null;
      ct.last = 0;
      roomRef.current?.setPresence({ cursor: null });
      return;
    }
    const now = performance.now();
    const wait = CURSOR_THROTTLE_MS - (now - ct.last);
    if (ct.last === 0 || wait <= 0) {
      if (ct.timer !== null) { clearTimeout(ct.timer); ct.timer = null; }
      ct.pending = null;
      ct.last = now;
      roomRef.current?.setPresence({ cursor });
    } else {
      ct.pending = cursor;
      if (ct.timer === null) {
        ct.timer = setTimeout(() => {
          ct.timer = null;
          if (ct.pending) {
            ct.last = performance.now();
            const next = ct.pending;
            ct.pending = null;
            roomRef.current?.setPresence({ cursor: next });
          }
        }, wait);
      }
    }
  };
  const onPointerDown = (e: PointerEvent) => {
    if (e.button === 2) return;
    canvasRef.current?.setPointerCapture?.(e.pointerId);
    canvasRef.current?.focus();
    const canvasEl = canvasRef.current;
    if (!canvasEl) return;
    canvasRect.current = canvasEl.getBoundingClientRect();
    const screen = local(e), at = toWorld(screen), z = vpRef.current.zoom;
    const layout = store.current, sel = selRef.current;
    // Comments to the Agent: no selecting or dragging; no mousedown either, so the canvas does not take focus back from the composer.
    if (annotating.current.picking && e.button === 0 && !spaceDown.current) { e.preventDefault(); setComposeFor(hitTest(layout, at.x, at.y, 3 / z)); return; }
    const only = sel.length === 1 ? sel[0] : undefined;
    // One selected connector has an end to drag at each tip instead of resize handles.
    const line = only === undefined ? undefined : layout.path(only);
    const handle = handleUnder(at)?.handle ?? null;
    const end = line && !readOnly ? endAt(line, at.x, at.y, 6 / z) : null;
    const over = toolRef.current === "connector" ? boxAtPoint(layout, at.x, at.y) : null;
    dispatch({ type: "down", at, screen, hit: hitTest(layout, at.x, at.y, 3 / z), handle, shift: e.shiftKey, pan: e.button === 1 || spaceDown.current, over, end });
  };
  /** The resize handle of the one selected shape under a canvas point, and how far that shape is turned on the canvas. Handles sit on the shape's own corners and sides. */
  function handleUnder(at: Pt): { handle: Handle; rot: number } | null {
    const layout = store.current, sel = selRef.current;
    const id = sel.length === 1 ? sel[0] : undefined;
    if (id === undefined || !roomRef.current || roomRef.current.readOnly) return null;
    const s = layout.doc.get(id), m = layout.transform(id);
    if (!isBox(s) || !m) return null;
    const handle = handleAt(ownBox(s), at.x, at.y, 6 / vpRef.current.zoom, m);
    return handle ? { handle, rot: turnOf(m) } : null;
  }
  const onPointerMove = (e: PointerEvent) => {
    const screen = local(e), at = toWorld(screen);
    sendCursor({ x: Math.round(at.x), y: Math.round(at.y) });
    const m = mode.current;
    if (m.kind !== "idle" && m.kind !== "editingText") dispatch({ type: "move", at, screen, over: m.kind === "connecting" ? boxAtPoint(store.current, at.x, at.y) : null });
    // Over a handle, and for as long as it is dragged, the cursor shows which way it pulls; elsewhere the stylesheet's cursor for the tool.
    const now = mode.current, grip = now.kind === "resizing" ? { handle: now.handle, rot: now.rot } : now.kind === "idle" ? handleUnder(at) : null;
    const cursor = grip ? handleCursor(grip.handle, grip.rot) : "";
    const el = canvasRef.current;
    if (el && el.style.cursor !== cursor) el.style.cursor = cursor;
  };
  const onDblClick = (e: MouseEvent) => {
    if (readOnly) return;
    const at = toWorld(local(e)), layout = store.current;
    const hit = hitTest(layout, at.x, at.y, 3 / vpRef.current.zoom);
    // Text is typed into anything but a frame: a text shape's words, a shape's or a connector's label.
    const kind = hit ? layout.doc.get(hit)?.kind : undefined;
    if (hit && kind && kind !== "frame") dispatch({ type: "edit", id: hit });
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const v = vpRef.current;
    if (e.ctrlKey || e.metaKey) zoomAt(local(e), Math.exp(-e.deltaY * 0.01));
    else setViewport({ ...v, x: v.x + e.deltaX / v.zoom, y: v.y + e.deltaY / v.zoom });
  };

  // Selection shortcuts act only while the canvas or the layer list has focus: arrows elsewhere move focus.
  const acts = useRef({ dispatch, travel, removeSelection, reorderSelection, nudge, setTool, setSelection, setComposeFor, quickAdd, duplicateSelection, mindKey: mind.key });
  acts.current = { dispatch, travel, removeSelection, reorderSelection, nudge, setTool, setSelection, setComposeFor, quickAdd, duplicateSelection, mindKey: mind.key };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null, a = acts.current;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      const onCanvas = !t || t === document.body || t === canvasRef.current || !!layersRef.current?.contains(t);
      const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
      if (e.key === " " && onCanvas) { spaceDown.current = true; e.preventDefault(); return; }
      if (e.key === "Escape") { if (mode.current.kind !== "idle") a.dispatch({ type: "cancel" }); else if (onCanvas) a.setSelection([]); return; }
      if (mode.current.kind !== "idle") return;
      if (mod && k === "z") { e.preventDefault(); a.travel(e.shiftKey ? "redo" : "undo"); return; }
      if (mod && k === "y") { e.preventDefault(); a.travel("redo"); return; }
      if (!onCanvas) return;
      // A selected mind map node has keys of its own (mindmap.tsx); any other selection keeps the ones below.
      if (mode.current.kind === "idle" && a.mindKey(e)) return;
      if (mod && k === "a") { e.preventDefault(); a.setSelection([...store.current.tree.order]); return; }
      const writes = !roomRef.current?.readOnly;
      if (mod && k === "d" && !e.altKey) { e.preventDefault(); if (writes && selRef.current.length) a.duplicateSelection(); return; }
      const dir = QUICK_DIR[e.key];
      if (e.altKey && !mod && dir && selRef.current.length === 1) { e.preventDefault(); if (writes) a.quickAdd(dir); return; }
      if (mod || e.altKey) return;
      const by = e.shiftKey ? 10 : 1;
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] };
      const arrow = arrows[e.key];
      if (arrow && selRef.current.length) { e.preventDefault(); a.nudge(...arrow); return; }
      if ((e.key === "Delete" || e.key === "Backspace") && selRef.current.length) { e.preventDefault(); a.removeSelection(); return; }
      if (e.key === "]") { a.reorderSelection("front"); return; }
      if (e.key === "[") { a.reorderSelection("back"); return; }
      // C means one thing, a comment for the Agent (Labs) on the one selected shape, and nothing otherwise:
      // it is no tool's key, so what it does never depends on a setting or on the selection. The Connector is L.
      if (k === "c") { if (annotating.current.allowed && selRef.current.length === 1) { e.preventDefault(); a.setComposeFor(selRef.current[0] ?? null); } return; }
      const found = TOOLS.find((x) => x.key === k);
      if (found && !roomRef.current?.readOnly) a.setTool(found.value);
    };
    const onUp = (e: KeyboardEvent) => { if (e.key === " ") spaceDown.current = false; };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onUp);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("keyup", onUp); };
  }, []);

  // A new scope key is another room, and so is another board (a link to one, navigation.tsx): open it again (the old one closes itself).
  useEffect(() => {
    const c = collabApi();
    let opened: { key: string; person?: string; role: string } | undefined;
    const open = async () => {
      const gen = ++openGen.current;
      if (!c) { setError("This version of Mini cannot open a shared canvas. Update Mini and try again."); return; }
      roomRef.current?.close();
      setRoom(null);
      try {
        // A copy board is the person's own room on this device, whatever scope the pane is in.
        const r = await c.room<Shape, Coords>(copyBoard ?? CANVAS_ROOM, copyBoard ? { validate: validShape, scope: "personal" } : { validate: validShape });
        if (gen !== openGen.current) { r.close(); return; }
        roomRef.current = r;
        const s0 = copyBoard ? c.scope() : r.scope;
        opened = { key: s0.key, person: s0.self?.id, role: s0.role };
        // Before reading: the conversion shows at once, and nothing listens yet to hear it.
        convert(r);
        store.current = new Layout(reread(r));
        history.current = emptyHistory(); syncHistory();
        mode.current = { kind: "idle" }; gesture.current = false;
        selRef.current = []; setSelectionState([]); setEditing(null);
        setError(null);
        setRoom(r); setRoomBoard(copyBoard);
        try { mini.ui.setTitle("Canvas", copyBoard ? "A copy on this device" : r.scope.label.project ?? r.scope.label.workspace); } catch { /* a host without titles */ }
        invalidate();
      } catch (e) { if (gen === openGen.current) setError(explain(e)); }
    };
    void open();
    const off = c?.onScope((s) => {
      if (!opened || roomRef.current?.status === "closed" || s.key !== opened.key || s.self?.id !== opened.person || s.role !== opened.role) void open();
    });
    return () => { off?.(); openGen.current++; roomRef.current?.close(); roomRef.current = null; if (frameReq.current) unraf(frameReq.current); };
  }, [copyBoard]);

  useEffect(() => {
    if (!room) return;
    let wasOffline = room.status === "offline";
    const offs = [
      room.subscribe("change", (e) => {
        let doc: Map<ShapeId, Shape>;
        // An entry can come back in canvas coordinates too: a refused conversion puts back what the room holds.
        const coords = coordsOf(room.arrangement());
        if (legacy.current || e.entries.some((x) => isAbsolute(x, coords))) doc = reread(room);
        else {
          doc = new Map(store.current.doc);
          for (const x of e.entries) doc.set(x.id as ShapeId, x.value);
          for (const id of e.removed) doc.delete(id as ShapeId);
        }
        store.current.update(doc);
        if (e.removed.length && selRef.current.some((id) => !doc.has(id))) setSelection(selRef.current.filter((id) => doc.has(id)));
        const m = mode.current;
        if (m.kind === "editingText" && !doc.has(m.id)) dispatch({ type: "cancel" });
        invalidate();
      }),
      // The marker says which entries hold canvas coordinates: a new one changes how every entry reads.
      room.subscribe("arrange", () => { store.current.update(reread(room)); invalidate(); }),
      room.subscribe("presence", () => invalidate()),
      room.subscribe("conflict", (e) => {
        if (converting.current.has(e.id)) return;
        const who = room.presence().find((p) => p.id === e.theirs.by)?.name;
        setToast(`${who ?? "Someone"} changed this shape at the same time. Their change was kept.`);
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
    return () => { for (const off of offs) off(); };
  }, [room]);

  // One surface (labs; src/surface.ts, CONTRACT § 5): a sticky here can be the same object as a note in Notes. The shell keeps the
  // link on this device; the canvas takes a note the person puts here as a sticky, follows the object's text into it and sends
  // its own edits back. With the lab off the shell sends nothing (or `{ on: false }`) and none of this shows.
  const surfaceApi = (): typeof mini.surface | undefined => { try { return (mini as { surface?: typeof mini.surface }).surface; } catch { return undefined; } };
  const [surf, setSurf] = useState<SurfaceState>({ on: false, objects: [] });
  const surfRef = useRef(surf); surfRef.current = surf;
  /** Per object, the text last agreed on; per sticky, text being written into it now; stickies seen on this board (to tell a delete). */
  const surfSync = useRef({ base: new Map<string, string>(), applying: new Map<string, string>(), present: new Set<string>(), board: "", undoable: new Map<string, string>() });
  /** A sticky a view param asked to show before the board had it. */
  const wantShape = useRef<ShapeId | null>(null);
  const surfaceNow = (): string | null => {
    const r = roomRef.current;
    return surfaceRefusal({ team: !!r && r.scope.kind !== "personal", copy: !!copyBoard, readOnly: !r || r.readOnly, status: r?.status ?? "loading", full: capacity(store.current.doc.size).state === "full" });
  };
  const showShape = (id: ShapeId): boolean => {
    const b = store.current.bounds(id), st = stageRef.current;
    if (!b) { wantShape.current = id; return false; }
    wantShape.current = null;
    const zoom = vpRef.current.zoom, w = st?.clientWidth ?? 0, h = st?.clientHeight ?? 0;
    setViewport({ zoom, x: b.x + b.w / 2 - w / 2 / zoom, y: b.y + b.h / 2 - h / 2 / zoom }, true);
    setSelection([id]);
    return true;
  };
  useEffect(() => {
    const first = (() => { try { return surfaceShapeParam(mini.view.params); } catch { return null; } })();
    if (first) wantShape.current = first;
  }, []);
  surfaceShow.current = (params: unknown) => {
    const id = surfaceShapeParam(params);
    if (id) showShape(id);
  };
  useEffect(() => { if (wantShape.current && room) showShape(wantShape.current); }, [rs.entries, room]);
  useEffect(() => {
    const sf = surfaceApi();
    if (!sf) return;
    const offState = sf.onState((st) => setSurf(st));
    const offTake = sf.onTake(async ({ text }) => {
      // A board that is still opening gets a moment; anything else that stands in the way is said, never worked around.
      for (let i = 0; i < 20 && (roomRef.current?.status ?? "loading") === "loading"; i++) await new Promise((res) => setTimeout(res, 250));
      const no = surfaceNow();
      const r = roomRef.current;
      if (no || !r) return { refused: no ?? "The board is not open yet." };
      const st = stageRef.current, v = vpRef.current;
      const at = { x: v.x + (st?.clientWidth ?? 0) / 2 / v.zoom, y: v.y + (st?.clientHeight ?? 0) / 2 / v.zoom };
      const { doc, tree } = store.current;
      const id = `${client.current.id}:${++client.current.n}` as ShapeId;
      if (!commit([{ op: "create", id, shape: stickyShape(doc, tree, at, text) }])) return { refused: "The board did not take it." };
      surfSync.current.present.add(id);
      setSelection([id]);
      say("A note from Notes is on the board as a sticky. Edit it here or there: it is one note.");
      return { place: { scope: r.scope.key, item: id, where: boardWhere(r.scope.label.project ?? r.scope.label.workspace), params: { [SURFACE_PARAM]: id } } };
    });
    return () => { offState(); offTake(); };
  }, []);
  // Ready for linked stickies once a board is open (and again for another board).
  useEffect(() => { if (room) surfaceApi()?.hello(); }, [room]);
  // Follow the object: a newer text from Notes goes into the sticky; an edit here goes back; a linked sticky deleted here leaves
  // the object (the note stays, and the person is told so). The sticky being typed in is left alone until it is done.
  useEffect(() => {
    const sf = surfaceApi(), r = roomRef.current;
    const sync = surfSync.current;
    if (!r || sync.board !== r.scope.key) { sync.present.clear(); sync.undoable.clear(); sync.board = r?.scope.key ?? ""; }
    if (!sf || !surf.on || !r || copyBoard || r.scope.kind !== "personal" || r.status === "loading" || r.status === "closed") return;
    const key = r.scope.key, doc = store.current.doc;
    // A linked sticky deleted here and back (Undo, or Redo of its making): it rejoins its object, if the shell still holds it.
    for (const [item, oid] of [...sync.undoable]) {
      if (textOfShape(doc, item) === undefined) continue;
      sync.undoable.delete(item);
      sync.present.add(item);
      sf.restore(oid, { scope: key, item, where: boardWhere(r.scope.label.project ?? r.scope.label.workspace), params: { [SURFACE_PARAM]: item } });
    }
    const gone: SurfaceView[] = [];
    for (const o of surf.objects) for (const h of o.here) {
      if (h.scope !== key) continue;
      const t = textOfShape(doc, h.item);
      if (t === undefined) { if (sync.present.has(h.item)) { sync.present.delete(h.item); sync.undoable.set(h.item, o.id); gone.push(o); } continue; }
      sync.present.add(h.item);
      if (t === o.text) sync.base.set(o.id, o.text);
    }
    for (const o of gone) sf.unlink(o.id, "deleted");
    if (gone.length) {
      const where = [...new Set(gone.flatMap((o) => o.elsewhere.map((e) => e.where)))];
      setToast(deletedWords(where)); say(deletedWords(where));
      setSurf((cur) => ({ ...cur, objects: cur.objects.filter((o) => !gone.includes(o)) }));
      return;
    }
    if (r.readOnly) return;
    const steps = surfaceSteps(surf.objects, key, (id) => textOfShape(doc, id), { ...sync, hold: (id) => editing === id });
    if (!steps.length) return;
    for (const st of steps) {
      if (st.kind === "push") { sync.base.set(st.id, st.text); sf.edit(st.id, st.text); continue; }
      if (st.kind === "seen") { sync.base.set(st.id, textOfShape(doc, st.item) ?? ""); sf.seen(st.id, st.rev); continue; }
      const cur = doc.get(st.item as ShapeId);
      sync.base.set(st.id, st.text); sync.applying.set(st.item, st.text);
      if (cur && commit([{ op: "update", id: st.item as ShapeId, patch: { text: st.text, h: stickyHeight(st.text, isBox(cur) ? cur.h : 0) } }])) {
        sf.seen(st.id, st.rev);
        say("A linked sticky changed in Notes, and here too.");
      } else sync.applying.delete(st.item);
    }
    setSurf((cur) => afterSteps(cur, steps));
  }, [surf, rs.entries, room, editing]);
  // The sticky the person is typing in has the last word: once they are done, the entries change and the effect above sends it.
  useEffect(() => { const a = surfSync.current.applying; for (const [id, t] of a) if (textOfShape(store.current.doc, id) === t) a.delete(id); }, [rs.entries]);
  const selectedLink = room && selection.length === 1 && selection[0] ? surfaceOf(surf, room.scope.key, selection[0]) : undefined;
  /** The selected text shape, when it is one sticky on a board that can hold a linked one: it can be put in Notes from here. */
  const selectedSticky = room && selection.length === 1 && selection[0] && textOfShape(store.current.doc, selection[0]) !== undefined ? selection[0] : null;
  const canPutHere = (): boolean => {
    const r = roomRef.current;
    return !surfaceRefusal({ team: !!r && r.scope.kind !== "personal", copy: !!copyBoard, readOnly: !r || r.readOnly, status: r?.status ?? "loading", full: false });
  };
  // "Put in Notes": the selected sticky becomes a note on this device too, the same object, not a copy (the shell asks Notes to
  // take it, opening Notes beside when it is not open). Only from a board on this device, as for a note put on a canvas.
  const putInNotes = () => {
    const sf = surfaceApi(), r = roomRef.current, id = selectedSticky;
    if (!sf || !r || !id) return;
    if (!canPutHere()) { const no = surfaceNow(); if (no) { setToast(no); say(no); } return; }
    const text = textOfShape(store.current.doc, id);
    if (text === undefined) return;
    if (sf.put({ scope: r.scope.key, item: id, where: boardWhere(r.scope.label.project ?? r.scope.label.workspace), params: { [SURFACE_PARAM]: id } }, text, NOTES_APP)) say(puttingWords);
  };
  const separateSticky = () => {
    const link = selectedLink;
    if (!link || !surfaceApi()?.unlink(link.id, "copy")) return;
    const words = separateWords(link.elsewhere.map((e) => e.where));
    setSurf((cur) => ({ ...cur, objects: cur.objects.filter((o) => o.id !== link.id) }));
    setToast(words); say(words);
  };

  // Pinned boards in Mini's sidebar (Pins as places): a press shows the board, the menu goes back to the spot, keeps or forgets one, or unpins.
  useEffect(() => {
    const sb = sidebarApi();
    if (!sb) return;
    const offs = [
      sb.on("activate", async ({ id }) => ({ opened: (await placeActs.current?.openPlace(id)) ?? false })),
      sb.on("action", ({ id, action }) => placeActs.current?.placeAction(id, action ?? "") ?? { done: false }),
    ];
    return () => { for (const off of offs) off(); };
  }, []);
  // A board opened (or another one): read which boards are pinned here and publish them.
  useEffect(() => { if (placeBoard(room)) void placeActs.current?.refreshPlaces(); }, [room]);
  // The open pinned board changed: publish again only when its kept spot came or went (a teammate deleted what it was on).
  useEffect(() => {
    const key = placeBoard(room) ? room.scope.key : undefined;
    if (!key || !placesRef.current?.pins.some((p) => p.key === key && p.spot)) return;
    const t = setTimeout(() => {
      const acts = placeActs.current, places = placesRef.current;
      const pin = places?.pins.find((p) => p.key === key);
      if (!acts || !places || !pin) return;
      if (acts.stateOf(key, pin.spot) !== placeStates.current.get(key)) void acts.publishPlaces(places);
    }, 500);
    return () => clearTimeout(t);
  }, [rs.entries, room]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const clearRect = () => { canvasRect.current = null; };
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => { clearRect(); invalidate(); }) : null;
    ro?.observe(stage);
    window.addEventListener("resize", clearRect);
    window.addEventListener("scroll", clearRect, true);
    // The theme lives in classes and attributes on <html>: read its colours again when they change.
    const mo = new MutationObserver(() => { palette.current = null; invalidate(); });
    mo.observe(document.documentElement, { attributes: true });
    invalidate();
    return () => {
      ro?.disconnect();
      mo.disconnect();
      window.removeEventListener("resize", clearRect);
      window.removeEventListener("scroll", clearRect, true);
      if (vpTimer.current !== null) { clearTimeout(vpTimer.current); vpTimer.current = null; }
      if (cursorThrottle.current.timer !== null) { clearTimeout(cursorThrottle.current.timer); cursorThrottle.current.timer = null; }
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const count = rs.entries.length, cap = capacity(count);
  const status = STATUS[rs.status] ?? STATUS_LOADING;
  const editShape = editing ? store.current.textRect(editing) : undefined;
  const hasSel = selection.length > 0 && !readOnly;
  const order = store.current.tree.order;
  // Frames are named by their place on the canvas: what a person can find again by looking.
  const frameNo = new Map<ShapeId, number>();
  for (const id of order) if (store.current.doc.get(id)?.kind === "frame") frameNo.set(id, frameNo.size + 1);
  const frameName = (id: ShapeId) => (frameNo.has(id) ? `Frame ${frameNo.get(id)}` : "a removed frame");
  frameNameRef.current = frameName;
  const onlySelected = selection.length === 1 ? selection[0] : undefined;
  const focus = onlySelected !== undefined && frameNo.has(onlySelected) ? onlySelected : null;
  // Mermaid in and out (mermaid.tsx): paste, the import dialog and copy. Its commands join the menu on their own.
  const sayDone = (text: string, ok: boolean) => (ok ? tell(text) : setToast(text));
  const mermaid = useMermaid({
    ready: !!room && rs.status !== "loading", readOnly, selection, layout: () => store.current, stage: () => stageRef.current,
    viewport: () => vpRef.current, nextId, commit: (ops) => commit(ops), setSelection,
    font: () => (palette.current ?? (stageRef.current ? readPalette(stageRef.current) : null))?.font ?? null, say: sayDone,
  });
  // Describe a diagram (diagram.tsx, Labs): ask the person's model for a diagram, preview it, insert or refine in place.
  const diagram = useDiagram({
    on: diagramLab, ready: !!room && rs.status !== "loading", readOnly, selection, layout: () => store.current, nextId,
    commit: (ops) => commit(ops), setSelection, say: sayDone, complete: (req, opts) => mini.model.complete(req, opts), place: mermaid.place,
    font: () => (palette.current ?? (stageRef.current ? readPalette(stageRef.current) : null))?.font ?? null,
  });
  const canComment = !!feedback.room && !fs.readOnly;
  const commentOnFrame = () => { setFeedbackOpen(true); setComposeRequest((n) => n + 1); };
  const canAnnotate = annotateOn && !readOnly;
  annotating.current = { allowed: canAnnotate, picking: canAnnotate && commenting };
  // Board history (useBoardHistory.tsx): recording while the board is edited, and the view that plays it back. While
  // the view is up the board underneath is not edited: the menu's editing commands see it as read-only.
  const past = useBoardHistory({
    collab, room: room && rs.status !== "loading" ? room : null, board: copyBoard, readOnly, doc: () => store.current.doc, peers: rs.peers,
    client: client.current.id, newId: nextId, commit: (ops, restore) => commit(ops, false, restore), setSelection,
    viewport: () => vpRef.current, zoom: { min: ZOOM_MIN, max: ZOOM_MAX }, toast: setToast, say,
  });
  // Command menu, presenting and links (navigation.tsx). Its commands are the toolbar's, so they share these conditions.
  const nav = useNavigation({
    ready: !!room && roomBoard === copyBoard && rs.status !== "loading", readOnly: readOnly || past.open, selection: past.open ? [] : selection, layout: () => store.current, stage: () => stageRef.current,
    viewport: () => vpRef.current, setViewport, setSelection, commit: (ops) => commit(ops), zoom: { min: ZOOM_MIN, max: ZOOM_MAX }, board: copyBoard,
    // Links (navigation.tsx): where this board lives, going to another board, and keeping what is being typed before a link is followed.
    place: placeOf(contextNow()), openBoard: (board) => boardOnDevice(collabApi(), board).then((ok) => { if (ok) setCopyBoard(board); return ok; }),
    settle: () => { if (editing) finishText(editing, draft); if (past.open) past.close(); },
    frameName, toast: setToast, say, kv, tools: TOOLS, setTool, travel, canUndo: historyLen.undo > 0, canRedo: historyLen.redo > 0,
    removeSelection, duplicateSelection, reorderSelection, zoomBy, fit,
    peers: room?.presence() ?? [], present: (state) => { liveParts.current.present = state; sendLive(); },
    panels: [
      { id: "layers", label: "Layers", available: true, open: layersOpen, show: () => setLayersOpen(true) },
      { id: "comments", label: "Comments", available: !!room, open: feedbackOpen, show: () => setFeedbackOpen(true) },
      { id: "inspect", label: "Inspect", available: reviewOn && !!room, open: reviewOpen, show: () => setReviewOpen(true) },
      { id: "workshop", label: "Workshop", available: team, open: workshopOpen, show: () => setWorkshopOpen(true) },
      { id: "chat", label: "Chat", available: chat.status !== "off", open: chatOpen, show: () => setChatOpen(true) },
    ],
  });
  linkOpen.current = nav.openParams;
  const describeShape = (id: ShapeId) => {
    const s = store.current.doc.get(id), b = store.current.bounds(id);
    if (!s || !b) return null;
    const holder = frameOf(store.current.doc, store.current.tree, id);
    return target(id, s, b, s.kind === "frame" ? frameName(id) : undefined, holder && holder !== id ? frameName(holder) : undefined);
  };
  /** Comments to the Agent: the board around the commented shapes, drawn for the Agent with each one outlined and numbered. */
  const pictureOf = (marks: readonly { n: number; shape: ShapeId }[]) => {
    const stage = stageRef.current, pal = palette.current ?? (stage ? readPalette(stage) : null);
    return pal ? boardPicture(store.current, pal, marks) : null;
  };
  const annotateKey = room ? queueKey(room.scope.key, room.scope.self?.id ?? "me") : undefined;
  const annotateSentKey = room ? sentKey(room.scope.key, room.scope.self?.id ?? "me") : undefined;
  const pinName = (id: ShapeId) => (frameNo.has(id) ? frameName(id) : shapeName(store.current.doc.get(id)));
  const reviewFrame = onlySelected !== undefined ? frameOf(store.current.doc, store.current.tree, onlySelected) : null;
  /** Select a frame and bring it into view: where a version lives on the board. */
  const showFrame = (id: ShapeId) => {
    const b = store.current.bounds(id), s = stageRef.current;
    if (!b) return;
    setSelection([id]);
    const w = s?.clientWidth ?? 0, h = s?.clientHeight ?? 0;
    if (!w || !h) return;
    const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.min((w - 80) / Math.max(1, b.w), (h - 80) / Math.max(1, b.h), vpRef.current.zoom)));
    setViewport({ zoom, x: b.x + b.w / 2 - w / 2 / zoom, y: b.y + b.h / 2 - h / 2 / zoom }, true);
  };
  // ------------------------------------------------------------------ pins as places (place.ts)
  // A pinned board is a sidebar row with the place actions; its spot (view, zoom, selection) stays in Canvas's own storage
  // on this device and is written only here, on the person's press. Going back sets the view and the selection, never an
  // entry, so it never edits the board. No action reads or writes the spot, and nothing of it goes into the entry.
  const inTurn = <T,>(fn: () => Promise<T>): Promise<T> => { const run = placeTurn.current.then(fn, fn); placeTurn.current = run.catch(() => {}); return run; };
  const stageSize = () => ({ w: stageRef.current?.clientWidth ?? 0, h: stageRef.current?.clientHeight ?? 0 });
  const boundsNow = (id: string) => store.current.bounds(id as ShapeId);
  /** Zoom to fit, by another name (a bare `fit()` call reads to the linter as a focused test). */
  const fitBoard = fit;
  /** The open board, once it has loaded (a press from the sidebar can come while Canvas is still opening). */
  const boardReady = async (): Promise<CanvasRoom | null> => {
    for (let i = 0; i < 100; i++) {
      const r = roomRef.current;
      if (r && r.status !== "loading" && r.status !== "closed") return r;
      await new Promise((ok) => setTimeout(ok, 50));
    }
    return null;
  };
  /** How each pinned board stands: the open one is read from the board as it is now, the others say nothing new. */
  const stateOf = (key: string, spot: unknown): PlaceState => {
    const r = roomRef.current;
    return placeStateOf(spot, placeBoard(r) && r.scope.key === key && r.status !== "loading" ? boundsNow : null);
  };
  /** Publish every pinned board to Mini's sidebar. Never fails: the sidebar is a view. */
  const publishPlaces = async (places: Places) => {
    const mine = ++publishSeq.current, sb = sidebarApi();
    placesRef.current = places;
    const states = new Map(places.pins.map((p) => [p.key, stateOf(p.key, p.spot)] as const));
    placeStates.current = states;
    if (!sb) return;
    try { if (mine === publishSeq.current) await sb.set(sidebarEntries(places, (p) => states.get(p.key) ?? null)); } catch { /* the next change publishes again */ }
  };
  /** Read this workspace's places, show whether the open board is pinned, and publish them (only once something was ever pinned here). */
  const refreshPlaces = () => {
    const ws = workspaceNow(), kv = kvApi();
    if (!kv || !ws) return Promise.resolve();
    return inTurn(async () => {
      let r: Awaited<ReturnType<typeof loadPlaces>>;
      try { r = await loadPlaces(kv, ws); } catch { return; }
      if (workspaceNow() !== ws) return;
      setPinnedKeys(new Set(r.places.pins.map((p) => p.key)));
      if (r.stored) await publishPlaces(r.places);
    });
  };
  /** Change this workspace's places (a press: pin, unpin, keep or forget a spot), keep them, and publish them. */
  const changePlaces = (change: (p: Places) => Places) => {
    const ws = workspaceNow(), kv = kvApi();
    return inTurn(async () => {
      if (!kv || !ws) throw new Error("Canvas can't keep places here.");
      const { places } = await loadPlaces(kv, ws);
      if (workspaceNow() !== ws) throw new Error("The workspace changed. Try again.");
      const next = change(places);
      await savePlaces(kv, ws, next);
      setPinnedKeys(new Set(next.pins.map((p) => p.key)));
      await publishPlaces(next);
      return next;
    });
  };
  /** Where the person is on the open board now. */
  const spotHere = () => spotAt(vpRef.current, stageSize(), selRef.current, store.current.doc.keys(), boundsNow);
  /** The toolbar's Pin button: pinning keeps where the person is on the board, quietly, before the sidebar row is published. */
  const togglePin = async () => {
    const r = roomRef.current;
    if (!placeBoard(r)) return;
    const board = boardOf(r);
    if (!pinnable(board.key)) { setToast("This board can't be pinned: its name is too long for the sidebar."); return; }
    const was = pinnedKeys.has(board.key);
    const spot = was ? null : spotHere();
    try {
      await changePlaces((p) => (was ? withoutPin(p, board.key) : withPin(p, board, spot)));
      tell(was ? `Unpinned ${board.title}` : `Pinned ${board.title} to the sidebar`);
    } catch (e) { setToast(`Could not ${was ? "unpin" : "pin"} this board: ${explain(e)}`); }
  };
  /** A pinned board that is not the one open here: Canvas shows the board of where you are, and never switches by itself. */
  const elsewhere = (id: string) => {
    const title = placesRef.current?.pins.find((p) => p.key === id)?.title ?? "That board";
    tell(`${title} is not the board open here. Open Canvas there to go back to it.`);
  };
  /** `sidebar.activate` on a pinned board: it is the board open here, or nothing opens. */
  const openPlace = async (id: string): Promise<boolean> => {
    const r = await boardReady();
    if (!placeBoard(r)) return false;
    if (r.scope.key !== id) { elsewhere(id); return false; }
    return true;
  };
  /** The place actions on a pinned board's row (CONTRACT § 3.4), each the person's press in the sidebar. */
  const placeAction = async (id: string, action: string): Promise<unknown> => {
    if (action === "place") {
      const r = await boardReady();
      if (!placeBoard(r)) return { done: false };
      if (r.scope.key !== id) { elsewhere(id); return { done: false }; }
      const ws = workspaceNow(), kv = kvApi();
      let spot: unknown;
      try { spot = kv && ws ? (await inTurn(() => loadPlaces(kv, ws))).places.pins.find((p) => p.key === id)?.spot : undefined; } catch { spot = undefined; }
      // A drag, resize or marquee under way is the person's: going back waits for it rather than cut it short (text being
      // typed is left to finish as their own edit when the canvas takes focus).
      if (roomRef.current !== r || (mode.current.kind !== "idle" && mode.current.kind !== "editingText")) return { done: false };
      if (!spot) return { done: true, found: "none" };
      const at = resolveSpot(spot as Parameters<typeof resolveSpot>[0], stageSize(), boundsNow);
      setSelection(at.sel as ShapeId[]);
      if (at.vp) setViewport(at.vp, true); else fitBoard();
      canvasRef.current?.focus();
      const note = spotNote(at);
      if (note) tell(note);
      if (at.found === "moved") void refreshPlaces();
      return { done: true, found: at.found };
    }
    if (action === "spot") {
      const r = roomRef.current;
      if (!placeBoard(r) || r.scope.key !== id || r.status === "loading") throw new Error("Open this board first, then remember a spot on it.");
      if (!pinnedKeys.has(id)) throw new Error("Pin this board first: a pin is a place.");
      const spot = spotHere(), board = boardOf(r);
      await changePlaces((p) => (p.pins.some((x) => x.key === id) ? withPin(p, board, spot) : p));
      tell(spot.sel.length ? `Mini will bring you back to this selection on ${board.title}` : `Mini will bring you back here on ${board.title}`);
      return { done: true };
    }
    if (action === "forgetSpot") { await changePlaces((p) => withoutSpot(p, id)); return { done: true }; }
    if (action === "unpin") { await changePlaces((p) => withoutPin(p, id)); return { done: true }; }
    return { done: false };
  };
  placeActs.current = { refreshPlaces, openPlace, placeAction, publishPlaces, stateOf };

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
  seamActs.current = async (params: unknown) => {
    const want = seamShape(params, copyBoard);
    if (!want) return;
    if (want === "elsewhere") { tell("That came from another board, not the one open here."); return; }
    const r = await boardReady();
    if (!r || roomRef.current !== r || (mode.current.kind !== "idle" && mode.current.kind !== "editingText")) return;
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
    const shape: BoxShape = { ...base, ...corner, h: quoteStickyHeight(text, base.w, base.h, TEXT_SIZE) };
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

  // The words of a shape on both sides of a seam (seamWords.ts, labs). A paste or drop the field of the shape being edited
  // takes gets a landing token, and a copy or drag of one selection out of it (not a cut) a source token; both are followed
  // through every change to that shape's words this pane sees. Only the tokens reach the shell. Undo and Take the change
  // run only on the person's press in the seam's ledger, change the words in the field while the shape is being edited (and
  // on the board as one step of its Undo when the field closes), or as one step of the board's Undo otherwise, and only
  // while what landed is still there as it landed.
  const wordsField = (id: string): HTMLTextAreaElement | null => {
    const m = mode.current;
    return m.kind === "editingText" && m.id === id ? document.querySelector<HTMLTextAreaElement>("textarea.text-edit") : null;
  };
  /** The words of shape `id` now: in its field while it is being edited, else on the board; undefined when it is not there. */
  const wordsNow = (id: string): string | undefined => {
    const field = wordsField(id);
    if (field) return field.value;
    const s = store.current.doc.get(id as ShapeId) as { text?: string } | undefined;
    return s ? s.text ?? "" : undefined;
  };
  const openBoard = (): string | null => {
    const r = roomRef.current;
    return r && r.status !== "loading" && r.status !== "closed" ? boardKey(r) : null;
  };
  useEffect(() => landWords((e) => {
    const field = e.target instanceof HTMLTextAreaElement && e.target.classList.contains("text-edit") ? e.target : null;
    const m = mode.current, r = roomRef.current, board = openBoard();
    if (!field || m.kind !== "editingText" || !r || r.readOnly || !board) return null;
    const id = m.id, before = field.value;
    return () => {
      const now = mode.current;
      if (!field.isConnected || now.kind !== "editingText" || now.id !== id || openBoard() !== board) return null;
      return wordsFollow.current?.land(board, id, before, field.value) ?? null;
    };
  }), [copyBoard]);
  useEffect(() => sourceSeams((how) => {
    const m = mode.current, field = document.activeElement, board = openBoard();
    if (how === "cut" || m.kind !== "editingText" || !board || !(field instanceof HTMLTextAreaElement) || !field.classList.contains("text-edit")) return null;
    return wordsFollow.current?.source(board, m.id, field.value, field.selectionStart, field.selectionEnd) ?? null;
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
    if (!s) return false;
    const mindOps = mind.text(id, text);
    if (mindOps) return mindOps.length ? commit(mindOps) : true;
    if (s.kind === "text" && !text.trim()) return commit(removeOps(store.current.doc, store.current.tree, [id]));
    const lines = text.split("\n").length;
    return commit([{ op: "update", id, patch: s.kind === "text" ? { text, h: Math.max(s.h, Math.ceil(lines * TEXT_SIZE * 1.3) + 8) } : { text } }]);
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
    if (field) { field.value = next; setDraft(next); }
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

  const draftNextVersion = (frame: ShapeId) => {
    if (!room || roomRef.current !== room || room.status === "closed") return;
    const brief = versionBrief(store.current.doc, store.current.tree, frame, views);
    if (!brief) { setToast("This frame has no open comments for Mini to answer."); return; }
    nextVersion.start(brief, () => store.current.doc);
  };
  const placeNextVersion = async () => {
    const d = nextVersion.draft;
    if (d?.status !== "ready" || !room || roomRef.current !== room || room.status === "closed") return;
    const { doc, tree } = store.current;
    const r = await nextVersion.place(d, () => placeVersion({
      doc, tree, proposal: d.proposal, me, now: Date.now(), round: roundOf(made, d.frame), count: doc.size,
      nextId: () => `${client.current.id}:${++client.current.n}` as ShapeId, commit: (ops) => commit(ops),
      versions: versions.room, feedback: feedback.room,
    }));
    if (!r || roomRef.current !== room) return;
    if ("frame" in r) showFrame(r.frame);
    if (r.problem) setToast(r.problem);
  };
  const nextVersionPanel = (frame: ShapeId) => {
    if (!reviewMod) return null;
    const { doc, tree } = store.current;
    const here = nextVersion.draft?.frame === frame ? nextVersion.draft : null;
    const other = nextVersion.draft && !here && nextVersion.draft.status !== "problem";
    const prior = made.get(frame);
    const ready = here?.status === "ready" ? here.proposal : null;
    const text = new Map(views.map((v) => [v.id, v.value.text]));
    return (
      <reviewMod.NextVersion frame={frame} label={frameLabel(doc.get(frame))} open={roundComments(views, frame).length}
        chain={lineage(made, frame).map((id) => ({ id, label: frameLabel(doc.get(id)), exists: doc.get(id)?.kind === "frame" }))}
        draft={here} busyElsewhere={!!other}
        blocked={readOnly ? "Your access to this canvas is view only, so Mini cannot add a version to it." : !feedback.room || fs.readOnly ? "Comments are not open on this board yet." : null}
        compare={ready ? compareProposal(doc, tree, ready) : prior ? compareVersion(doc, tree, prior) : null}
        answers={ready ? ready.answers.map((a) => ({ comment: text.get(a.thread) ?? "", done: a.done, note: a.note })) : []}
        placing={nextVersion.placing} onDraft={() => draftNextVersion(frame)} onPlace={() => void placeNextVersion()} onDiscard={nextVersion.discard} onShow={showFrame} />
    );
  };
  const pinnedNow = placeBoard(room) && pinnedKeys.has(room.scope.key);
  return (
    <div class="canvas-app mini-root" data-tool={tool} data-readonly={readOnly ? "" : undefined} data-annotating={annotating.current.picking ? "" : undefined} data-presenting={nav.presenting ? "" : undefined}>
      <header class="bar" data-mini-region="toolbar" data-mini-region-label="Toolbar">
        {!readOnly && <Segmented label="Tool" items={TOOLS.map((t) => ({ value: t.value, label: <span title={`${t.label} (${t.key.toUpperCase()})`}>{t.label}</span> }))} value={tool} onChange={(t) => setTool(t)} />}
        {diagram.shown && <IconButton icon="wand" label="Describe a diagram" title="Describe a diagram for your model to draw" onClick={diagram.open} />}
        {canAnnotate && <IconButton icon="agent" label="Comment for the Agent" title="Comment for the Agent (C on a selected shape)" pressed={commenting}
          onClick={() => { setCommenting(!commenting); setComposeFor(null); }} />}
        <span class="group">
          <IconButton icon="trash" label="Delete" disabled={!hasSel} onClick={removeSelection} />
          <IconButton icon="up" label="Bring to front" disabled={!hasSel} onClick={() => reorderSelection("front")} />
          <IconButton icon="down" label="Send to back" disabled={!hasSel} onClick={() => reorderSelection("back")} />
          <Button size="sm" kind="ghost" disabled={readOnly || !historyLen.undo} onClick={() => travel("undo")}>Undo</Button>
          <Button size="sm" kind="ghost" disabled={readOnly || !historyLen.redo} onClick={() => travel("redo")}>Redo</Button>
        </span>
        {!readOnly && <TidyBar count={tidyTargets(store.current, selection).length} onAction={tidy} />}
        <span class="group">
          <IconButton icon="minus" label="Zoom out" onClick={() => zoomBy(1 / 1.25)} />
          <Button size="sm" kind="ghost" label={`Zoom to fit, now ${Math.round(vp.zoom * 100)}%`} onClick={fit}><span class="num">{Math.round(vp.zoom * 100)}%</span></Button>
          <IconButton icon="plus" label="Zoom in" onClick={() => zoomBy(1.25)} />
          <IconButton icon="layers" label="Layers" pressed={layersOpen} onClick={() => setLayersOpen(!layersOpen)} />
          {!readOnly && <Button size="sm" kind="ghost" icon="plus" label="New mind map" onClick={mind.start}>Mind map</Button>}
          <ExportMenu doc={() => store.current.doc} selection={selection} say={sayDone} onCopyMermaid={mermaid.copy}
            palette={() => palette.current ?? (stageRef.current ? readPalette(stageRef.current) : null)} />
          {placeBoard(room) && kv && <IconButton icon="pin" label="Pin this board" title={pinnedNow ? "Unpin this board" : "Pin this board to the sidebar"} pressed={pinnedNow} active={pinnedNow} onClick={() => void togglePin()} />}
        </span>
        <span class="group">
          {canComment && <Button size="sm" kind="ghost" icon="note" disabled={!focus} label={focus ? `Comment on ${frameName(focus)}` : "Comment on frame: select one frame first"} onClick={commentOnFrame}>Comment</Button>}
          {room && (
            <Button size="sm" kind="ghost" icon="pin" pressed={feedbackOpen} label={openThreads ? `Comments, ${openThreads} open` : "Comments"} onClick={() => setFeedbackOpen(!feedbackOpen)}>
              Comments{openThreads > 0 && <Badge kind="progress">{openThreads}</Badge>}
            </Button>
          )}
          {reviewOn && room && (
            <Button size="sm" kind="ghost" icon="edit" pressed={reviewOpen} label="Inspect: edit the selected shape and comment on it" onClick={() => setReviewOpen(!reviewOpen)}>Inspect</Button>
          )}
          {team && (
            <Button size="sm" kind="ghost" icon="list" pressed={workshopOpen} label="Workshop" onClick={() => setWorkshopOpen(!workshopOpen)}>Workshop</Button>
          )}
          {chat.status !== "off" && (
            <Button size="sm" kind="ghost" icon="users" pressed={chatOpen} label={chat.unread && !chatOpen ? `Chat, ${chat.unread} unread` : "Chat"} onClick={() => setChatOpen(!chatOpen)}>
              Chat{chat.unread > 0 && !chatOpen && <Badge kind="progress">{chat.unread}</Badge>}
            </Button>
          )}
        </span>
        {nav.toolbar}
        {past.toolbar}
        <span class="grow" />
        {room && (team ? <Pill kind={status.kind} dot>{status.text}</Pill> : <Pill kind="neutral">On this device</Pill>)}
        {team && doorwayOn && door.items.length > 0 && <DoorwayStack door={door} anchors={chipAnchors.current} />}
        {team && !doorwayOn && rs.peers.length > 0 && <PresenceStack peers={rs.peers} />}
        {room && <CollabStatusPill compact scope={room.scope} peers={rs.peers} status={rs.status} />}
      </header>
      <ErrorNote error={error} />
      {surf.on && selectedLink && (selectedLink.elsewhere.length > 0 || selectedLink.pending) && (
        <fieldset class="surface-strip" aria-label="Where else this sticky lives" data-mini-region="surface" data-mini-region-label="Also on">
          <span>{alsoOnLine(selectedLink) || (selectedLink.pending ? `On its way to ${selectedLink.pending.appName}…` : "")}</span>
          {selectedLink.elsewhere.map((e) => <Button key={e.app} size="sm" kind="ghost" onClick={() => surfaceApi()?.open(selectedLink.id, e.app)}>{openLabel(e)}</Button>)}
          {!readOnly && !selectedLink.pending && canPutHere() && surfaceTargets(CANVAS_APP, selectedLink, [NOTES_APP]).filter((t) => !t.where && !t.pending).map((t) => (
            <Button key={t.app} size="sm" kind="ghost" icon="note" onClick={putInNotes} title="The same sticky as a note in Notes on this device, not a copy: edit it in either place">{t.put}</Button>
          ))}
          <span class="grow" />
          {!readOnly && <Button size="sm" kind="ghost" onClick={separateSticky} title="This sticky and the other places keep their words and stop following each other">Make a separate copy</Button>}
        </fieldset>
      )}
      {surf.on && selectedSticky && !(selectedLink && (selectedLink.elsewhere.length > 0 || selectedLink.pending)) && !readOnly && canPutHere() && (
        <fieldset class="surface-strip" aria-label="Show this sticky elsewhere" data-mini-region="surface" data-mini-region-label="Show elsewhere">
          <span class="grow" />
          {surfaceTargets(CANVAS_APP, undefined, [NOTES_APP]).map((t) => (
            <Button key={t.app} size="sm" kind="ghost" icon="note" onClick={putInNotes} title="The same sticky as a note in Notes on this device, not a copy: edit it in either place">{t.put}</Button>
          ))}
        </fieldset>
      )}
      {cap.state !== "ok" && (
        <p class="cap-note" role="status" data-mini-region="limit-note" data-mini-region-label="Limit note">
          {cap.state === "full" ? fullMessage(cap.max) : `This canvas holds ${count} of ${cap.max} shapes and connectors. Start another canvas for more.`}
        </p>
      )}
      <div class="main">
        <div ref={stageRef} class="stage" data-mini-region="off">
          <canvas ref={canvasRef} tabIndex={0} role="img" aria-label={`Canvas with ${count} ${count === 1 ? "shape" : "shapes"}${selection.length ? `, ${selection.length} selected` : ""}`}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={() => { dispatch({ type: "up" }); if (canvasRef.current) canvasRef.current.style.cursor = ""; }} onPointerCancel={() => { dispatch({ type: "cancel" }); if (canvasRef.current) canvasRef.current.style.cursor = ""; }}
            onPointerLeave={() => sendCursor(null)} onDblClick={onDblClick} onWheel={onWheel} />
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
          <div ref={pinsRef} class="fb-pins">
            {[...pins].map(([id, t]) => (
              <button key={id} type="button" class="fb-pin" data-frame={id} data-resolved={t.open ? undefined : ""} aria-pressed={feedbackOpen && focus === id}
                aria-label={`${pinName(id)}: ${t.open ? `${t.open} open ${t.open === 1 ? "thread" : "threads"}` : `${t.total} resolved ${t.total === 1 ? "thread" : "threads"}`}`}
                onClick={() => { setSelection([id]); if (reviewOn && !frameNo.has(id)) setReviewOpen(true); else setFeedbackOpen(true); }}>
                {t.open || t.total}
              </button>
            ))}
          </div>
          {canAnnotate && annotateKey && (
            <AnnotateLayer key={annotateKey} storage={kv && draftWorkspace ? { kv, workspace: draftWorkspace, key: annotateKey, ...(annotateSentKey ? { sent: annotateSentKey } : {}) } : undefined}
              composeFor={composeFor} onComposeClose={() => setComposeFor(null)} describe={describeShape} picture={pictureOf} vp={vp}
              stageWidth={() => stageRef.current?.clientWidth ?? 0} pinsRef={annotPinsRef} placePins={() => placePins(moved())} onError={setToast} />
          )}
          {editing && editShape && (
            <textarea class="text-edit" aria-label="Text" value={draft} ref={(el) => { if (el && document.activeElement !== el) el.focus(); }}
              style={{ left: (editShape.x - vp.x) * vp.zoom, top: (editShape.y - vp.y) * vp.zoom, width: Math.max(40, editShape.w * vp.zoom), minHeight: editShape.h * vp.zoom, fontSize: TEXT_SIZE * vp.zoom }}
              onInput={(e) => setDraft((e.currentTarget as HTMLTextAreaElement).value)}
              onBlur={(e) => finishText(editing, (e.currentTarget as HTMLTextAreaElement).value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") { e.preventDefault(); (e.currentTarget as HTMLTextAreaElement).blur(); }
                else mind.editKey(e, editing, (e.currentTarget as HTMLTextAreaElement).value, finishText);
              }} />
          )}
          {room && rs.status === "loading" && <div class="hint"><Spinner /> Loading the canvas</div>}
          {room && rs.status !== "loading" && !count && <div class="hint">{readOnly ? "Nothing on this canvas yet." : "Pick a tool and drag on the canvas to draw."}</div>}
        </div>
        {layersOpen && (
          <ul ref={layersRef} class="layers" aria-label="Layers" data-mini-region="layers" data-mini-region-label="Layers">
            {[...order].reverse().map((id) => {
              const s = store.current.doc.get(id);
              if (!s) return null;
              const on = selection.includes(id);
              return (
                <li key={id} style={{ paddingLeft: 8 + depth(store.current.tree, id) * 12 }}>
                  <button type="button" aria-pressed={on} onClick={(e) => setSelection(e.shiftKey ? (on ? selection.filter((x) => x !== id) : [...selection, id]) : [id])}>{layerName(s)}</button>
                </li>
              );
            })}
          </ul>
        )}
        {chatOpen && chat.status !== "off" && chatMod && <chatMod.ChatPanel key={JSON.stringify([chat.identity, chatDraftKey, draftWorkspace])} chat={chat} peers={rs.peers}
          draftStorage={kv?.compareExchange && draftWorkspace && chatDraftKey ? { kv, workspace: draftWorkspace, key: chatDraftKey } : undefined}
          onClose={() => setChatOpen(false)} />}
        {feedbackOpen && room && feedbackMod && (
          <feedbackMod.FeedbackPanel room={feedback.room} state={fs} error={feedback.error} views={views} focus={focus} frameName={frameName} me={me}
            draftStorage={kv?.compareExchange ? { kv, workspace: mini.context.workspace } : undefined}
            framesReady={rs.status === "live"} frameExists={(id) => store.current.doc.get(id)?.kind === "frame"}
            composeRequest={composeRequest} onShow={(id) => setSelection(id ? [id] : [])} onClose={() => setFeedbackOpen(false)}
            {...(tagBots.on ? { tagBots } : {})}
            {...(reviewOn ? { pinnedName: (id: ShapeId) => (store.current.doc.has(id) ? shapeName(store.current.doc.get(id)) : null) } : {})} />
        )}
        {reviewOpen && reviewOn && room && reviewMod && (
          <reviewMod.ReviewPanel doc={store.current.doc} selection={selection} readOnly={readOnly} onWrite={(ops) => commit(ops)}
            frame={reviewFrame} frameName={frameName} me={me}
            threads={onlySelected !== undefined ? threadsAt(views, onlySelected, shapeExists) : []}
            comments={{ room: feedback.room, readOnly: fs.readOnly, full: fs.entries.length >= COLLAB_LIMITS.roomEntries }}
            onOpenComments={(f) => { setSelection([f]); setFeedbackOpen(true); }} onClose={() => setReviewOpen(false)}>
            {reviewFrame && nextVersionPanel(reviewFrame)}
          </reviewMod.ReviewPanel>
        )}
        {workshopOpen && team && workshopMod && (
          <workshopMod.WorkshopPanel room={workshop.room} state={ws} error={workshop.error} me={me} people={workshopPeople(me, rs.peers, readSession(ws.entries))}
            kv={kv} storageWorkspace={mini.context?.workspace} request={request} roomRequest={(method, path, body) => mini.request(method, path, body)}
            onClose={() => setWorkshopOpen(false)} />
        )}
      </div>
      {toast && <div class="toast-wrap"><Toast icon="warn" text={toast} onDismiss={() => setToast(null)} /></div>}
      <div class="sr-only" role="status" aria-live="polite">{said}</div>
      {nav.overlay}
      {mermaid.overlay}
      {past.overlay}
      {diagram.overlay}
    </div>
  );
}

function depth(tree: Tree, id: ShapeId): number {
  let n = 0;
  for (let p = tree.parents.get(id); p && p !== "root"; p = tree.parents.get(p)) n++;
  return n;
}
