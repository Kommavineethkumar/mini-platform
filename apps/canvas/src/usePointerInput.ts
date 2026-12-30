// Pointer input: what a press, a move and a double-click on the canvas do. Each becomes an `Input` for the tool
// machine (tools.ts), whose effects are applied here; the cursor and a drag in flight are sent to teammates.
import { useEffect, useRef } from "preact/hooks";
import { measure, measureWords } from "./measure";
import { liveOf, type CanvasRoom, type LiveCell, type LiveDrag } from "./collab";
import { type BoxShape, holdsWords, isBox, isConnector, isKnown, MAX_TEXT, removeOps, sameEnd, textOf, topLevel, type End, type ParentId, type Rect, type ShapeId, type Side } from "./model";
import { frameNameAt, frameNameOf } from "./frameLabel";
import { groupHandleAt, groupNow, type GroupStart } from "./groupResize";
import { isLocked } from "./layerFlags";
import { copyAt, isCopy, pickedFor } from "./parts";
import { aimLabel, labelAim, labelSpot } from "./connector";
import { aimPort } from "./ports";
import { setFinger, setHover, setShapeUnder } from "./handleHover";
import type { useMindMap } from "./mindmap";
import { TEXT_SIZE } from "./render";
import { LINE, textPx } from "./textLayout";
import type { PresentState } from "./slides";
import { snapModeFor, type createSnapper } from "./snap";
import { sproutAt, sproutFor } from "./sprout";
import { TURN_REACH, TURN_REACH_WIDE, turnCornerAt, type Corner } from "./turn";
import { lender } from "./borrow";
import { sameView as sameLiveView, type LiveView } from "./follow";
import type { LiveSpot } from "./spotlight";
import type { LiveCheer } from "./cheer";
import type { LiveTimer } from "./timer";
import { votable, type LiveBallot, type LiveVote } from "./vote";
import type { InkHands, Press } from "./ink/hands";
import type { LiveInk } from "./ink/live";
import { isInkTool, type PlacedKind } from "./kinds";
import { LASER_FADE_MS, boxOf, closesLoop, ringed, sendOf, strokeAdd, type LiveLaser, type Stroke } from "./laser";
import type { Dir } from "./connectorOps";
import { boxAtPoint, endAt, handleAt, hitTest, labelUnder, ownBox, within, type Layout } from "./spatial";
import type { SnapKeys } from "./Tidy";
import { DEFAULT_SIZE, handleCursor, step, type Effect, type Handle, type Input, type Mode, type Pt, type Tool, type Viewport } from "./tools";
import { checkAt, finishedList, finishedWords, tickWords, toggled } from "./checklist";
import { apply as through, invert, turnOf } from "./transform";
import { pictureOf } from "./pictures";
import { typedMarks } from "./wordDraft";
import { wordLook } from "./wordStyle";
import { aimCaret, fontOf, grownFor, grows, heightFor, measureFor, shapeHeightFor } from "./textFit";
import type { EditHistoryApi } from "./useEditHistory";
import { ZOOM_MAX, ZOOM_MIN, type ViewportApi } from "./useViewport";
import { restAtActual } from "./wheelZoom";

/** A teammate sees my cursor move at most this often. */
export const CURSOR_THROTTLE_MS = 60;
/** How far from a resize handle or a connector end (in screen pixels) a mouse press still takes hold of it. */
export const GRAB_SLOP = 6;
/** The same for a finger or a pen: a target at least 32 pixels across, as the handles are small for a fingertip. */
export const TOUCH_GRAB_SLOP = 16;

// A resize is absolute in the frame it started in. Colour, text and stacking aren't part of its geometry.
function resizeGeometry(layout: Layout, id: ShapeId): string | undefined {
  const shape = layout.doc.get(id);
  if (!isBox(shape)) return;
  const parent = layout.tree.parents.get(id) ?? "root";
  return JSON.stringify([shape.kind, shape.parent.id, parent, shape.x, shape.y, shape.w, shape.h, shape.rot ?? 0, layout.space(parent)]);
}

/** The same for every shape of a selection resized together, their lines' loose ends included. */
function handGeometry(layout: Layout, id: ShapeId, group?: GroupStart): string | undefined {
  if (!group) return resizeGeometry(layout, id);
  const boxes = group.boxes.map((b) => resizeGeometry(layout, b.id));
  if (boxes.some((g) => !g)) return;
  return JSON.stringify([boxes, group.lines.map((l) => { const s = layout.doc.get(l.id); return isConnector(s) ? [s.parent.id, s.from, s.to] : null; })]);
}

// A relative move may merge same-frame edits, but a drop must not reinterpret a gesture in a new frame.
function dragFrames(layout: Layout, ids: ShapeId[]): string {
  return JSON.stringify(topLevel(layout.tree, ids).map(id => {
    const chain: ParentId[] = [];
    for (let parent = layout.tree.parents.get(id); parent; parent = parent === "root" ? undefined : layout.tree.parents.get(parent)) {
      chain.push(parent);
    }
    return [id, layout.doc.get(id)?.parent.id, chain];
  }));
}

type Box = { left: number; top: number; right: number; bottom: number };
/** Space kept between the text box and the edge of what shows, when the board moves it into sight. */
export const EDITOR_MARGIN = 8;

/** The part of the board that shows: the board on screen, cut to the visible part of the page (smaller while a keyboard is up). */
export function editorRoom(stage: Box, visible: { left: number; top: number; width: number; height: number }): Box {
  return {
    left: Math.max(stage.left, visible.left), top: Math.max(stage.top, visible.top),
    right: Math.min(stage.right, visible.left + visible.width), bottom: Math.min(stage.bottom, visible.top + visible.height),
  };
}

/**
 * How far (in screen pixels) the board's view moves so that `field` is inside `room`, or null when it already is (or no
 * room is left). A box taller or wider than the room shows its top or its start, where the caret usually is.
 */
export function intoView(field: Box, room: Box): { dx: number; dy: number } | null {
  if (room.right - room.left <= 0 || room.bottom - room.top <= 0) return null;
  const along = (lo: number, hi: number, min: number, max: number) => {
    if (lo >= min && hi <= max) return 0;
    if (hi - lo + 2 * EDITOR_MARGIN > max - min || lo < min) return lo - min - EDITOR_MARGIN;
    return hi - max + EDITOR_MARGIN;
  };
  const dx = along(field.left, field.right, room.left, room.right), dy = along(field.top, field.bottom, room.top, room.bottom);
  return dx || dy ? { dx, dy } : null;
}

export interface PointerHost {
  roomRef: { current: CanvasRoom | null };
  store: { current: Layout };
  mode: { current: Mode };
  vpRef: { current: Viewport };
  toolRef: { current: Tool };
  selRef: { current: ShapeId[] };
  snapper: ReturnType<typeof createSnapper>;
  snapKeys: { readonly current: SnapKeys };
  /** The text shape just made with the text tool: left empty, it goes again without an undo step of its own. */
  fresh: { current: ShapeId | null };
  spaceDown: { current: boolean };
  /** Comments to the Agent (Labs): while `picking`, a click on a shape opens the composer instead of selecting or dragging it. */
  annotating: { current: { allowed: boolean; picking: boolean } };
  canvasRef: { current: HTMLCanvasElement | null };
  /** Where the canvas is on screen, as last measured; shared with the draw loop, which forgets it when the stage moves. */
  canvasRect: { current: DOMRect | null };
  readOnly: boolean;
  invalidate(): void;
  setViewport: ViewportApi["setViewport"];
  setSelection(ids: ShapeId[]): void;
  setEditing(id: ShapeId | null): void;
  setDraft(text: string): void;
  /** Opens a card's own editor; false when the shape is no card (its text is then typed as any shape's). */
  editCard?(id: ShapeId): boolean;
  /** A card of another app's thing (useThings.tsx): a double-click opens it there, on a board I can only read too. False for any other shape. */
  openThing?(id: ShapeId): boolean;
  keepConflictingText?(text: string, reason: "changed" | "removed" | "long"): void;
  setComposeFor(id: ShapeId | null): void;
  commit: EditHistoryApi["commit"];
  commitText?(id: ShapeId, patch: { text: string; textMarks?: BoxShape["textMarks"]; y?: number; h?: number; labelAt?: number | undefined }, extend: boolean): void;
  create(kind: PlacedKind, rect: Rect): void;
  moveBy(ids: ShapeId[], dx: number, dy: number, final: boolean): void;
  /** A drag with Alt held is over: put a copy this far from the shapes (leaveCopy.ts), none for no distance. */
  copyBy?(ids: ShapeId[], dx: number, dy: number): void;
  resizeTo(id: ShapeId, rect: Rect, final: boolean, group?: GroupStart): void;
  connect(e: Extract<Effect, { type: "connect" }>): void;
  connectorChanged?(): void;
  resizeInterrupted?(): void;
  dragInterrupted?(): void;
  mind: ReturnType<typeof useMindMap>;
  /** Side dots (Labs, ports.ts): a line's end aimed at a side's dot pins to that side. */
  portsRef?: { readonly current: boolean };
  /** The table a person types in (useTables.tsx): it has no resize handles then. */
  inTable?: { readonly current: ShapeId | null };
  /** Sprout (Labs, sprout.ts): a press on a "+" round the one selected shape grows a joined copy that way. */
  sproutRef?: { readonly current: boolean };
  sproutHot?: { current: Dir | null };
  sprout?(dir: Dir): void;
  /** Turn (Labs, turn.ts): a drag just outside a corner of the one selected shape turns it; `turn` writes the angle. */
  turnRef?: { readonly current: boolean };
  turnHot?: { current: { id: ShapeId; corner: Corner } | null };
  turn?(id: ShapeId, rot: number, final: boolean): void;
  /** Borrow a look (Labs, borrow.ts): with Alt held, the shape under the pointer lends its look; a click keeps it. */
  borrowRef?: { readonly current: boolean };
  borrowHot?: { current: ShapeId | null };
  borrow?(from: ShapeId): void;
  /** Measure spacing (Labs, measure.ts): while Alt is held with shapes selected, the spacing round them is shown. */
  measureRef?: { readonly current: boolean };
  measureHot?: { current: { over: ShapeId | null } | null };
  sayMeasure?(text: string): void;
  /** Dot vote (Labs, vote.ts): while a vote takes dots, a press on a note or shape gives it my dot or takes it back. */
  voteRef?: { readonly current: boolean };
  votePick?(id: ShapeId): void;
  /** The pen, the highlighter and the eraser (ink/hands.ts), which take the pointer while one of them is picked. */
  ink?: InkHands;
  /** Laser (Labs, laser.ts): while on, a drag draws a fading trail for everyone instead of selecting; it changes nothing. */
  laserRef?: { readonly current: boolean };
  /** My trail as my presence sends it, so the board shows it to me at once. */
  laserEcho?(l: LiveLaser | null): void;
}

export interface PointerApi {
  /** K went down (the pointer draws with the laser until it comes up), or came up. */
  laserHold(on: boolean): void;
  /** The stroke this person is drawing, for everybody else to see; null once it is on the board or given up. */
  sendInk(l: LiveInk | null, now: boolean): void;
  /** One input through the tool machine: the mode moves on and its effects are applied. */
  dispatch(input: Input): void;
  /** The text being typed into a shape is done: write what changed and leave the text edit. */
  finishText(id: ShapeId, text: string): void;
  /** Words typed for a shape somewhere other than on the board (its row in Layers), begun when they were `was`. */
  rename(id: ShapeId, was: string, text: string): void;
  /** Keep changed local text before the editor for a teammate-deleted shape unmounts. */
  keepRemovedText(id: ShapeId, text: string): void;
  /** Where a mouse event is on the canvas, in screen pixels from its top-left corner. */
  local(e: MouseEvent): Pt;
  /** The board point under a mouse event, the shape a press there would take hold of, and the locked one on top of it, which a press goes through. */
  under(e: MouseEvent): { at: Pt; shape: ShapeId | null; locked: ShapeId | null };
  /** My cursor in board coordinates, for teammates; `null` when it has left the canvas. */
  sendCursor(cursor: { x: number; y: number } | null): void;
  /** The presentation I am running, or `null` once it ends. */
  present(state: PresentState | null): void;
  /** Cursor chat (Labs): the words beside my pointer; null takes them down. */
  say(words: { text: string; done: boolean } | null): void;
  /** Follow along (Labs): the middle of my view and my zoom for whoever rides along; null takes it down. */
  shareView(v: LiveView | null): void;
  /** Spotlight (Labs): asks everyone to follow me while set; null ends it. */
  spotlight(spot: LiveSpot | null): void;
  /** Quick reactions (Labs): my latest reaction, or null to take it down. Sent at once. */
  cheer(c: LiveCheer | null): void;
  /** Board timer (Labs): my running timer, or null to take it down. Sent at once. */
  timer(t: LiveTimer | null): void;
  /** Dot vote (Labs): the vote I started, or null to end it. Sent at once. */
  vote(v: LiveVote | null): void;
  /** Dot vote (Labs): my dots in the running vote, or null to take them down. Sent at once. */
  ballot(b: LiveBallot | null): void;
  /** The cell of a table I am in, for everyone on the board; null when I step out. */
  cell(c: LiveCell | null): void;
  onPointerDown(e: PointerEvent): void;
  onPointerMove(e: PointerEvent): void;
  onPointerUp(e: PointerEvent): void;
  onPointerCancel(e: PointerEvent): void;
  onDblClick(e: MouseEvent): void;
}

export function usePointerInput(host: PointerHost): PointerApi {
  // The latest host: a handler kept from an earlier render still acts on today's board.
  const hostRef = useRef(host);
  hostRef.current = host;
  const activePointer = useRef<number | null>(null);
  /** The shape a line in hand starts from (the end not being dragged): its own dots do not catch the dragged end from outside it. */
  const startOf = (layout: Layout, m: Mode): ShapeId | null => {
    if (m.kind !== "connecting") return null;
    if (m.fixed) return "shape" in m.fixed ? m.fixed.shape : null;
    const c = m.id ? layout.doc.get(m.id) : undefined;
    if (!isConnector(c)) return null;
    const other = m.end === "from" ? c.to : c.from;
    return "shape" in other ? other.shape : null;
  };
  /** The box a line's end at `at` would land on, and with side dots on, the side it would pin to (ports.ts). */
  const aimAt = (layout: Layout, at: Pt, skip: ShapeId | null): { over: ShapeId | null; side: Side | null } => {
    const over = boxAtPoint(layout, at.x, at.y);
    if (!hostRef.current.portsRef?.current) return { over, side: null };
    const port = aimPort(layout, at, hostRef.current.vpRef.current.zoom, over, skip);
    return port ? { over: port.shape, side: port.side } : { over, side: null };
  };
  const textStart = useRef<{ room: CanvasRoom | null; id: ShapeId; value: string } | null>(null);
  const cursorThrottle = useRef<{ room: CanvasRoom | null; last: number; timer: ReturnType<typeof setTimeout> | null; pending: { x: number; y: number } | null }>({
    room: null, last: 0, timer: null, pending: null,
  });
  // Presence replaces `live` whole, so a drag in flight and a running presentation are always sent together.
  const liveParts = useRef<{ drag: LiveDrag | null; cell: LiveCell | null; present: PresentState | null; say: { text: string; done: boolean } | null; laser: LiveLaser | null; view: LiveView | null; spot: LiveSpot | null; cheer: LiveCheer | null; timer: LiveTimer | null; vote: LiveVote | null; ballot: LiveBallot | null; ink: LiveInk | null }>({ ink: null, drag: null, cell: null, present: null, say: null, laser: null, view: null, spot: null, cheer: null, timer: null, vote: null, ballot: null });
  const liveThrottle = useRef<{ room: CanvasRoom | null; last: number; timer: ReturnType<typeof setTimeout> | null }>({
    room: null, last: 0, timer: null,
  });
  const cancelLive = () => {
    const live = liveThrottle.current;
    if (live.timer !== null) { clearTimeout(live.timer); live.timer = null; }
  };
  const bindLive = () => {
    const live = liveThrottle.current, room = hostRef.current.roomRef.current;
    if (live.room !== room) {
      cancelLive();
      live.room = room;
      live.last = 0;
      liveParts.current = { ink: null, drag: null, cell: null, present: null, say: null, laser: null, view: null, spot: null, cheer: null, timer: null, vote: null, ballot: null };
    }
    return room;
  };
  const sendLiveNow = (room: CanvasRoom | null) => {
    cancelLive();
    if (!room || room !== bindLive()) return;
    liveThrottle.current.last = performance.now();
    room.setPresence({ live: liveOf(liveParts.current) });
  };
  const sendLiveThrottled = (room: CanvasRoom | null) => {
    if (!room) return;
    const elapsed = performance.now() - liveThrottle.current.last;
    if (liveThrottle.current.last === 0 || elapsed >= CURSOR_THROTTLE_MS) { sendLiveNow(room); return; }
    if (liveThrottle.current.timer === null) {
      liveThrottle.current.timer = setTimeout(() => { liveThrottle.current.timer = null; sendLiveNow(room); }, CURSOR_THROTTLE_MS - elapsed);
    }
  };
  /** Cursor chat (Labs): the words beside my pointer, sent as typed (a few times a second) and at once when let go or taken down. */
  const say = (words: { text: string; done: boolean } | null) => {
    const room = bindLive();
    liveParts.current.say = words;
    if (words && !words.done) sendLiveThrottled(room); else sendLiveNow(room);
  };
  /** Laser (Labs): the stroke being drawn, the last stroke's number, and the timer that takes a finished trail down. */
  const stroke = useRef<{ pointer: number; st: Stroke } | null>(null);
  const strokeSeq = useRef(0);
  /** K is held (useLaser.ts): the pointer draws without a press, and what it draws stays until K is let go. */
  const laserHeld = useRef(false);
  const laserDone = useRef<ReturnType<typeof setTimeout> | null>(null);
  const laserSend = (to: LiveLaser | null, now: boolean) => {
    const room = bindLive(), l = to && laserHeld.current ? { ...to, hold: true as const } : to;
    liveParts.current.laser = l;
    hostRef.current.laserEcho?.(l);
    if (now) sendLiveNow(room); else sendLiveThrottled(room);
  };
  /** The stroke this person is drawing, for everybody else (ink/live.ts). */
  const sendInk = (l: LiveInk | null, now: boolean) => {
    const room = bindLive();
    liveParts.current.ink = l;
    if (now) sendLiveNow(room); else sendLiveThrottled(room);
  };
  /** Every place the pointer went since the last event, as the pen that has pressure felt it. */
  const pressesOf = (e: PointerEvent): Press[] => {
    const all = e.getCoalescedEvents?.() ?? [], pen = e.pointerType === "pen";
    return (all.length ? all : [e]).map((x) => ({ ...toWorld(local(x)), ...(pen ? { p: x.pressure } : {}) }));
  };
  /** Whether a pen was used here: a finger then moves the board while drawing, and a resting palm leaves no mark. */
  const penHere = useRef(false);
  const laserStart = (pointer: number, at: Pt) => {
    if (laserDone.current !== null) { clearTimeout(laserDone.current); laserDone.current = null; }
    // Stroke numbers only grow, also across a reload, so a reader never takes a new stroke for an old one.
    strokeSeq.current = Math.max(strokeSeq.current + 1, Date.now());
    const st: Stroke = { s: strokeSeq.current, n: 0, pts: [] };
    strokeAdd(st, at);
    stroke.current = { pointer, st };
    laserSend(sendOf(st), true);
  };
  /** Ends my stroke: a loop rings the shapes inside it, then the trail is taken down once it has faded for everyone. */
  const laserEnd = (ring: boolean) => {
    const cur = stroke.current;
    if (!cur) return;
    stroke.current = null;
    const { store, vpRef } = hostRef.current, layout = store.current;
    let ids: string[] = [];
    if (ring && closesLoop(cur.st.pts, vpRef.current.zoom)) {
      const hidden = layout.hidden;
      const candidates = layout.seen(boxOf(cur.st.pts)).filter((id) => !hidden.has(id) && !isConnector(layout.doc.get(id)));
      ids = ringed(cur.st.pts, candidates, (id) => layout.bounds(id as ShapeId));
    }
    laserSend(sendOf(cur.st, ids), true);
    laserLater(cur.st.s);
  };
  /** Takes stroke `s` down once it has faded for everyone. */
  const laserLater = (s: number) => {
    if (laserDone.current !== null) clearTimeout(laserDone.current);
    laserDone.current = setTimeout(() => {
      laserDone.current = null;
      if (!stroke.current && liveParts.current.laser?.s === s) laserSend(null, true);
    }, LASER_FADE_MS);
  };
  const laserHold = (on: boolean) => {
    if (on === laserHeld.current) return;
    laserHeld.current = on;
    if (on) { if (!stroke.current && hoverAt.current && hostRef.current.mode.current.kind === "idle") laserStart(-1, hoverAt.current); return; }
    if (stroke.current) { laserEnd(true); return; }
    // Let go off the board: its last stroke ended as the pointer left, and is still kept.
    const { hold, ...last } = liveParts.current.laser ?? { hold: undefined };
    if (hold && "s" in last) { laserSend(last, true); laserLater(last.s); }
  };
  useEffect(() => () => { if (laserDone.current !== null) clearTimeout(laserDone.current); }, []);
  /** Follow along (Labs): the middle of my view and my zoom, sent a few times a second while it moves; null takes it down. */
  const shareView = (v: LiveView | null) => {
    const room = bindLive();
    if (sameLiveView(liveParts.current.view, v)) return;
    liveParts.current.view = v;
    if (v) sendLiveThrottled(room); else sendLiveNow(room);
  };
  /** Spotlight (Labs): asks everyone to follow me while set; null ends it. Sent at once either way. */
  const spotlight = (spot: LiveSpot | null) => {
    const room = bindLive();
    liveParts.current.spot = spot;
    sendLiveNow(room);
  };
  /** Quick reactions (Labs): my latest reaction, sent at once; null takes it down. */
  const cheer = (c: LiveCheer | null) => {
    const room = bindLive();
    liveParts.current.cheer = c;
    sendLiveNow(room);
  };
  /** Board timer (Labs): my running timer, sent at once; null takes it down. */
  const timer = (t: LiveTimer | null) => {
    const room = bindLive();
    liveParts.current.timer = t;
    sendLiveNow(room);
  };
  /** Dot vote (Labs): the vote I started, sent at once; null ends it. */
  const vote = (v: LiveVote | null) => {
    const room = bindLive();
    liveParts.current.vote = v;
    sendLiveNow(room);
  };
  /** Dot vote (Labs): my dots, sent at once; null takes them down. */
  const ballot = (b: LiveBallot | null) => {
    const room = bindLive();
    liveParts.current.ballot = b;
    sendLiveNow(room);
  };
  /** The cell of a table I am in, for everyone on the board; null when I step out. */
  const cell = (c: LiveCell | null) => {
    const room = bindLive();
    if (!c && !liveParts.current.cell) return;
    liveParts.current.cell = c;
    sendLiveThrottled(room);
  };
  const present = (state: PresentState | null) => {
    const room = bindLive();
    liveParts.current.present = state;
    sendLiveNow(room);
  };

  const apply = (e: Effect) => {
    const { store, mode, selRef, setSelection, setViewport, create, connect, moveBy, resizeTo } = hostRef.current;
    switch (e.type) {
      // A box drawn round a copy of a part takes the copy, not its pieces (parts.ts).
      case "select": setSelection(e.ids.length > 1 || mode.current.kind === "selecting" ? [...new Set(e.ids.map((id) => pickedFor(store.current, id, selRef.current, false)))] : e.ids); break;
      case "pan": setViewport(e.viewport); break;
      // Only the top-level ids travel: a peer draws what a dragged frame holds through its transform.
      case "live": {
        const room = bindLive();
        liveParts.current.drag = e.live ? { ...e.live.drag, ids: topLevel(store.current.tree, e.live.drag.ids) } : null;
        if (e.live) sendLiveThrottled(room);
        else sendLiveNow(room);
        break;
      }
      case "create": create(e.kind, e.rect); break;
      case "connect": connect(e); break;
      case "move": moveBy(e.ids, e.dx, e.dy, e.final); break;
      case "copy": hostRef.current.copyBy?.(e.ids, e.dx, e.dy); break;
      case "resize": resizeTo(e.id, e.rect, e.final, ...(e.group ? [e.group] as const : [])); break;
      case "turn": hostRef.current.turn?.(e.id, e.rot, e.final); break;
      case "label": {
        const s = store.current.doc.get(e.id);
        if (isConnector(s) && s.labelAt !== e.at) hostRef.current.commit([{ op: "update", id: e.id, patch: { labelAt: e.at } }]);
        break;
      }
    }
  };
  /** Fingers on the board, where each is on the stage. Two of them pinch to zoom and pull the board along together. */
  const touches = useRef(new Map<number, Pt>());
  /** A pinch in progress: its two fingers, the point between them and how far apart they were, and the view then. */
  const pinch = useRef<{ ids: [number, number]; mid: Pt; dist: number; start: Viewport } | null>(null);
  const touchSelection = useRef<readonly ShapeId[] | null>(null);
  const connectorStart = useRef<{ room: CanvasRoom | null; id: ShapeId; end: "from" | "to"; parent: ParentId; value: End } | null>(null);
  const dragStart = useRef<{ room: CanvasRoom | null; frames: string; doc: Layout["doc"] } | null>(null);
  const resizeStart = useRef<{ room: CanvasRoom | null; geometry: string | undefined; doc: Layout["doc"] } | null>(null);
  const dispatch = (input: Input) => {
    const { mode, store, toolRef, selRef, vpRef, roomRef, snapper, snapKeys, mind, setDraft, setEditing, invalidate } = hostRef.current;
    const before = mode.current;
    if (input.type === "cancel") hostRef.current.ink?.cancel();
    // A session board's card is fields, not one text: it has an editor of its own (CardEditor.tsx).
    if (input.type === "edit" && before.kind === "idle" && hostRef.current.editCard?.(input.id)) return;
    const layout = store.current;
    if (before.kind === "dragging") {
      const reviewed = dragStart.current;
      if (!reviewed || reviewed.room !== roomRef.current ||
          (reviewed.doc !== layout.doc && dragFrames(layout, before.ids) !== reviewed.frames)) {
        // Do not finish or roll back a drag inside a frame assigned by someone else.
        dragStart.current = null;
        mode.current = { kind: "idle" };
        activePointer.current = null;
        snapper.end();
        if (reviewed?.room === roomRef.current) {
          apply({ type: "live", live: null });
          hostRef.current.dragInterrupted?.();
        }
        invalidate();
        return;
      }
      reviewed.doc = layout.doc;
    }
    if (before.kind === "turning" && !isBox(layout.doc.get(before.id))) {
      mode.current = { kind: "idle" };
      activePointer.current = null;
      invalidate();
      return;
    }
    // The line went, or lost its words, while its label was in hand.
    if (before.kind === "labelling" && !textOf(layout.doc.get(before.id))) {
      mode.current = { kind: "idle" };
      activePointer.current = null;
      invalidate();
      return;
    }
    if (before.kind === "resizing") {
      const reviewed = resizeStart.current;
      // The same board as at the last look has the same shapes in it.
      const geometry = reviewed?.doc === layout.doc ? reviewed.geometry : handGeometry(layout, before.id, before.group);
      if (!reviewed || reviewed.room !== roomRef.current || !geometry || geometry !== reviewed.geometry) {
        // Never finish or roll back the old coordinates over a new teammate edit.
        resizeStart.current = null;
        mode.current = { kind: "idle" };
        activePointer.current = null;
        snapper.end();
        hostRef.current.resizeInterrupted?.();
        invalidate();
        return;
      }
    }
    const r = step(before, input, {
      tool: toolRef.current, selection: selRef.current, viewport: vpRef.current, now: performance.now(), readOnly: !roomRef.current || roomRef.current.readOnly,
      rectOf: (id) => layout.turned(id),
      within: (rect) => within(layout, rect),
      group: (ids) => groupNow(layout, ids),
      labelSpot: (id, p) => { const line = layout.path(id); return line && labelSpot(line.points, p); },
      snap: snapper.bind(layout, vpRef.current.zoom, snapModeFor(snapKeys.current)),
    });
    // A mind map node is dragged with its branch.
    mode.current = r.mode.kind === "dragging" && before.kind !== "dragging" ? { ...r.mode, ids: mind.carried(r.mode.ids).filter((id) => !isLocked(layout.doc.get(id))) } : r.mode;
    if (mode.current.kind === "dragging" && before.kind !== "dragging") {
      dragStart.current = { room: roomRef.current, frames: dragFrames(layout, mode.current.ids), doc: layout.doc };
    } else if (mode.current.kind !== "dragging") dragStart.current = null;
    if (before.kind !== "resizing" && r.mode.kind === "resizing") {
      resizeStart.current = { room: roomRef.current, geometry: handGeometry(layout, r.mode.id, r.mode.group), doc: layout.doc };
    } else if (r.mode.kind !== "resizing") resizeStart.current = null;
    const reviewedEnd = connectorStart.current;
    if (before.kind !== "connecting" && r.mode.kind === "connecting") {
      const { id, end } = r.mode, line = id === null ? undefined : layout.doc.get(id);
      connectorStart.current = id && isConnector(line)
        ? { room: roomRef.current, id, end, parent: line.parent.id, value: line[end] } : null;
    } else if (r.mode.kind !== "connecting") connectorStart.current = null;
    if (r.mode.kind === "idle" || r.mode.kind === "editingText") activePointer.current = null;
    if (r.mode.kind !== "dragging" && r.mode.kind !== "resizing") snapper.end();
    if (before.kind !== "editingText" && r.mode.kind === "editingText") {
      const { id } = r.mode;
      const value = textOf(store.current.doc.get(id)) ?? "";
      textStart.current = { room: roomRef.current, id, value };
      setDraft(value); setEditing(id);
    } else if (before.kind === "editingText" && r.mode.kind !== "editingText") {
      textStart.current = null;
      aimLabel(before.id, undefined);
      setEditing(null);
    }
    for (const e of r.effects) {
      if (e.type === "connect" && e.id) {
        if (!reviewedEnd || reviewedEnd.room !== roomRef.current || reviewedEnd.id !== e.id || reviewedEnd.end !== e.end) continue;
        const line = store.current.doc.get(e.id);
        if (!isConnector(line)) continue;
        if (line.parent.id !== reviewedEnd.parent || !sameEnd(line[e.end], reviewedEnd.value)) {
          hostRef.current.connectorChanged?.();
          continue;
        }
      }
      apply(e);
      // The SDK applies our own checkpoint optimistically, synchronously. Review that new geometry for the next move.
      if (e.type === "resize" && resizeStart.current) {
        const doc = store.current.doc;
        resizeStart.current = { ...resizeStart.current, geometry: handGeometry(store.current, e.id, e.group), doc };
      }
    }
    // A node let go: it hangs from the node it was dropped on, in the same undo step as the move.
    if (before.kind === "dragging" && before.moved && !before.copy && input.type === "up") mind.drop(before.ids, { x: before.from.x + before.dx, y: before.from.y + before.dy });
    invalidate();
  };
  const finishText = (id: ShapeId, typed: string) => {
    const { mode, fresh, roomRef } = hostRef.current;
    const started = textStart.current;
    if (!started || started.id !== id || started.room !== roomRef.current || mode.current.kind !== "editingText" || mode.current.id !== id) return;
    writeWords(id, started.value, typed);
    fresh.current = null;
    dispatch({ type: "editDone" });
  };
  /** Write what was typed for a shape whose words were `was` when the typing began, unless someone changed them since. */
  const writeWords = (id: ShapeId, was: string, typed: string) => {
    const { store, mind, fresh, commit, commitText, keepConflictingText } = hostRef.current;
    const s = store.current.doc.get(id);
    const latest = textOf(s) ?? "";
    // A frame's name is one line, whatever was pasted into it.
    const text = typed === was ? typed : s?.kind === "frame" ? frameNameOf(typed) : isBox(s) ? finishedWords(s.kind === "sticky" ? finishedList(typed) : typed) : typed;
    // The looks chosen while typing go in with the words (wordDraft.ts).
    const marks = isBox(s) ? typedMarks(id, typed, text, s) : null, look = isBox(s) ? wordLook({ ...s, ...marks } as BoxShape, text) : null;
    if (isKnown(s) && text !== was && latest !== was && latest !== text) { keepConflictingText?.(text, "changed"); return; }
    // More than a shape holds: all of it is handed back, never a part of it kept. A new text box is its words, so it goes.
    if (isKnown(s) && text !== was && text.length > MAX_TEXT) {
      keepConflictingText?.(text, "long");
      if (fresh.current === id && s.kind === "text" && !s.text) commit(removeOps(store.current.doc, store.current.tree, [id]), true);
      return;
    }
    // Only looks were changed here while a teammate changed the words: the looks go on theirs (wordStyle.ts `carryLooks`).
    if (marks && text === was && latest !== was) { commit([{ op: "update", id, patch: marks as Partial<BoxShape> }]); return; }
    // With no local edit, preserve any teammate wording received while this editor was open.
    // A newly created, still-blank text shape is the exception: leaving it empty cleans it up.
    const blankNew = fresh.current === id && isKnown(s) && s.kind === "text" && !text.trim() && s.text === was;
    if (text !== was || blankNew || marks) {
      // A mind map node makes room for its text, and its map is laid out again around it.
      const mindOps = s && mind.text(id, text, marks as Pick<BoxShape, "textMarks"> | undefined ?? undefined);
      if (mindOps) { if (mindOps.length) commit(mindOps, fresh.current === id); }
      else if (isKnown(s)) {
        const px = isBox(s) ? textPx(s) : TEXT_SIZE;
        // A sticky or text box keeps the height it grew to while typed into (textFit.ts), and never gets shorter.
        const tall = () => isBox(s) ? grownFor(id, text) ?? heightFor(s.kind, text, s.w, s.h, measureFor(fontOf(hostRef.current.canvasRef.current), px), px, look) : 0;
        // Only a text shape is its text: emptied it goes, and it grows to hold what was typed. Elsewhere text is a label.
        const saveText = (words: { text: string; y?: number; h?: number; labelAt?: number | undefined }, extend = false) => {
          const patch = { ...words, ...marks } as typeof words;
          if (commitText) commitText(id, patch, extend);
          else commit([{ op: "update", id, patch }], extend);
        };
        if (s.kind !== "text") {
          const h = s.kind === "sticky" ? tall() : 0;
          // Any other shape makes room over and under alike, so what is joined to its middle stays straight.
          const round = isBox(s) && !grows(s.kind) && s.kind !== "frame" && s.kind !== "table" && pictureOf(s) === null ? shapeHeightFor(s.kind, text, s.w, s.h, measureFor(fontOf(hostRef.current.canvasRef.current), px), px, look) : 0;
          // A line's label stands where it was asked for; taken off the line, the next one starts in the middle again.
          const label = !isConnector(s) ? {} : !text.trim() ? (s.labelAt === undefined ? {} : { labelAt: undefined }) : labelAim(id) === undefined ? {} : { labelAt: labelAim(id) };
          if (text !== (s.text ?? "") || marks) saveText(isBox(s) && h > s.h ? { text, h } : isBox(s) && round > s.h ? { text, y: s.y - (round - s.h) / 2, h: round } : { text, ...label });
        }
        else if (!text.trim()) commit(removeOps(store.current.doc, store.current.tree, [id]), fresh.current === id);
        else if (text !== s.text || marks) saveText({ text, h: Math.max(s.h, Math.ceil(text.split("\n").length * px * LINE) + 8, tall()) }, fresh.current === id);
      }
    }
  };
  const rename = (id: ShapeId, was: string, text: string) => {
    const { store, readOnly, keepConflictingText } = hostRef.current, s = store.current.doc.get(id);
    if (text === was || readOnly) return;
    if (!s) { if (text.trim()) keepConflictingText?.(text, "removed"); return; }
    // A text box is its words: emptied on the board it goes, but a name left empty in a list takes nothing off the board.
    if (s.kind === "text" && !text.trim()) return;
    writeWords(id, was, text);
  };

  const keepRemovedText = (id: ShapeId, text: string) => {
    const { roomRef, mode, keepConflictingText } = hostRef.current;
    const started = textStart.current;
    if (!text || !started || started.id !== id || started.room !== roomRef.current ||
        mode.current.kind !== "editingText" || mode.current.id !== id || text === started.value) return;
    keepConflictingText?.(text, "removed");
  };

  const readCanvasRect = () => {
    const { canvasRect, canvasRef } = hostRef.current;
    if (!canvasRect.current) {
      const el = canvasRef.current;
      if (!el) throw new Error("The canvas is not mounted.");
      canvasRect.current = el.getBoundingClientRect();
    }
    return canvasRect.current;
  };
  const local = (e: MouseEvent): Pt => { const b = readCanvasRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
  const toWorld = (p: Pt): Pt => { const v = hostRef.current.vpRef.current; return { x: v.x + p.x / v.zoom, y: v.y + p.y / v.zoom }; };
  const sendCursor = (cursor: { x: number; y: number } | null) => {
    // Off the board: no "+" stays lit.
    if (cursor === null) { setSproutHot(null); setTurnHot(null); setBorrowHot(null); hoverAt.current = null; if (laserHeld.current) stroke.current = null; }
    const room = hostRef.current.roomRef.current, ct = cursorThrottle.current;
    if (cursor === null || ct.room !== room) {
      if (ct.timer !== null) { clearTimeout(ct.timer); ct.timer = null; }
      ct.pending = null;
      ct.last = 0;
      ct.room = room;
    }
    // The pointer left the board: no handle is under it any more.
    if (cursor === null) { hover(null); overShape(null); }
    if (cursor === null || !room) { room?.setPresence({ cursor: null }); return; }
    const now = performance.now();
    const wait = CURSOR_THROTTLE_MS - (now - ct.last);
    if (ct.last === 0 || wait <= 0) {
      if (ct.timer !== null) { clearTimeout(ct.timer); ct.timer = null; }
      ct.pending = null;
      ct.last = now;
      room.setPresence({ cursor });
    } else {
      ct.pending = cursor;
      if (ct.timer === null) {
        ct.timer = setTimeout(() => {
          ct.timer = null;
          const next = ct.pending;
          ct.pending = null;
          if (!next || hostRef.current.roomRef.current !== room) return;
          ct.last = performance.now();
          room.setPresence({ cursor: next });
        }, wait);
      }
    }
  };
  // Neither pending cursor nor drag is still relevant after the hook closes.
  useEffect(() => () => {
    const ct = cursorThrottle.current;
    if (ct.timer !== null) { clearTimeout(ct.timer); ct.timer = null; }
    cancelLive();
  }, []);

  /** The frame whose name is under a canvas point, when nothing drawn over the name is in the way. */
  const nameAt = (at: Pt, hit: ShapeId | null): ShapeId | null => {
    const { store, vpRef, canvasRef } = hostRef.current, layout = store.current;
    const named = frameNameAt(layout, at, vpRef.current.zoom, (text) => measureFor(fontOf(canvasRef.current))(text));
    return named && !isLocked(layout.doc.get(named)) && (!hit || (layout.tree.rank.get(named) ?? -1) > (layout.tree.rank.get(hit) ?? -1)) ? named : null;
  };
  /** The line whose label is under a canvas point. */
  const labelAt = (at: Pt): ShapeId | null => {
    const { store, vpRef, canvasRef } = hostRef.current;
    return labelUnder(store.current, at, vpRef.current.zoom, (text) => measureFor(fontOf(canvasRef.current))(text));
  };
  /** The box of a checklist (checklist.ts) under a canvas point: its note, and which line it is on. Only where a press may tick it. */
  const checkUnder = (at: Pt): { id: ShapeId; line: number } | null => {
    const { store, vpRef, canvasRef, toolRef, annotating, roomRef, readOnly } = hostRef.current, layout = store.current;
    if (readOnly || roomRef.current?.readOnly || toolRef.current !== "select" || annotating.current.picking) return null;
    const id = hitTest(layout, at.x, at.y, 0, true), s = id ? layout.doc.get(id) : undefined, m = id ? layout.transform(id) : undefined;
    if (!id || !m || isLocked(s)) return null;
    const line = checkAt(s, through(invert(m), at), vpRef.current.zoom, (px) => measureFor(fontOf(canvasRef.current), px));
    return line === null ? null : { id, line };
  };
  /** The box a press went down on, ticked when it is let go without having moved. */
  const checking = useRef<{ id: ShapeId; line: number } | null>(null);
  const tick = ({ id, line }: { id: ShapeId; line: number }) => {
    const s = hostRef.current.store.current.doc.get(id), next = isBox(s) && s.text ? toggled(s.text, line) : null;
    if (next && hostRef.current.commit([{ op: "update", id, patch: { text: next.text } }])) hostRef.current.sayMeasure?.(tickWords(next));
  };
  /** What a press at a canvas point takes hold of: a line by its label, the topmost shape there, or a frame by its name. */
  const shapeAt = (at: Pt, piece = false): ShapeId | null => {
    const { store, vpRef, selRef } = hostRef.current;
    const hit = labelAt(at) ?? hitTest(store.current, at.x, at.y, 3 / vpRef.current.zoom, true), found = nameAt(at, hit) ?? hit;
    // A copy of a part is picked whole; a piece of it with Mod held, or once the person is inside that copy (parts.ts).
    return found && pickedFor(store.current, found, selRef.current, piece);
  };
  const under = (e: MouseEvent): { at: Pt; shape: ShapeId | null; locked: ShapeId | null } => {
    // The board may have moved on the page since it was last pressed.
    hostRef.current.canvasRect.current = null;
    const at = toWorld(local(e));
    const { store, vpRef } = hostRef.current, hit = hitTest(store.current, at.x, at.y, 3 / vpRef.current.zoom), named = nameAt(at, hit);
    return { at, shape: shapeAt(at), locked: !named && hit && isLocked(store.current.doc.get(hit)) ? hit : null };
  };
  /** One selected connector has an end to drag at each tip instead of resize handles: the one under a canvas point. */
  const endUnder = (at: Pt, wide = false): "from" | "to" | null => {
    const { store, selRef, readOnly, vpRef } = hostRef.current, only = selRef.current.length === 1 ? selRef.current[0] : undefined;
    const line = only === undefined || readOnly || isLocked(store.current.doc.get(only)) ? undefined : store.current.path(only);
    return line ? endAt(line, at.x, at.y, (wide ? TOUCH_GRAB_SLOP : GRAB_SLOP) / vpRef.current.zoom) : null;
  };
  /** The resize handle of the one selected shape under a canvas point, and how far that shape is turned on the canvas. Handles sit on the shape's own corners and sides. */
  const handleUnder = (at: Pt, slop = GRAB_SLOP): { handle: Handle; rot: number } | null => {
    const { store, selRef, roomRef, vpRef } = hostRef.current;
    const layout = store.current, sel = selRef.current;
    const id = sel.length === 1 ? sel[0] : undefined;
    if (!roomRef.current || roomRef.current.readOnly || (id && hostRef.current.inTable?.current === id)) return null;
    // Several shapes: the corners and sides of the dashed box round them all.
    if (sel.length > 1) {
      const group = groupNow(layout, sel), z = vpRef.current.zoom, handle = group ? groupHandleAt(group.box, at, slop / z, z) : null;
      return handle ? { handle, rot: 0 } : null;
    }
    if (id === undefined) return null;
    const s = layout.doc.get(id), m = layout.transform(id);
    // A copy of a part is as large as its original.
    if (!isBox(s) || !m || isLocked(s) || copyAt(layout, id)) return null;
    const handle = handleAt(ownBox(s), at.x, at.y, slop / vpRef.current.zoom, m, vpRef.current.zoom);
    return handle ? { handle, rot: turnOf(m) } : null;
  };
  const between = (a: Pt, b: Pt) => ({ mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dist: Math.hypot(a.x - b.x, a.y - b.y) });
  /**
   * A finger goes down. The second one starts a pinch: whatever the first began (a drag, a box, a selection) is undone
   * as Escape would, and from then on the board follows both fingers. True when the press is the pinch's to keep.
   */
  const touchDown = (e: PointerEvent): boolean => {
    const { canvasRef, canvasRect, mode, vpRef } = hostRef.current;
    const canvasEl = canvasRef.current;
    if (!canvasEl) return false;
    if (pinch.current) return true;
    canvasRect.current = canvasEl.getBoundingClientRect();
    touches.current.set(e.pointerId, local(e));
    // A palm laid down while the pen is drawing is not a pinch.
    if (penHere.current && activePointer.current !== null && mode.current.kind === "inking" && !touches.current.has(activePointer.current)) return true;
    if (touches.current.size < 2) return false;
    laserEnd(false);
    const [[ia, a], [ib, b]] = [...touches.current].slice(-2) as [[number, Pt], [number, Pt]];
    if (activePointer.current !== null) {
      activePointer.current = null;
      const m = mode.current;
      if (m.kind !== "idle" && m.kind !== "editingText") dispatch({ type: "cancel" });
      // The first finger meant the pinch, not to pick the shape it landed on.
      const before = touchSelection.current, now = hostRef.current.selRef.current;
      if (before && (before.length !== now.length || before.some((id, i) => id !== now[i]))) hostRef.current.setSelection([...before]);
    }
    touchSelection.current = null;
    canvasEl.setPointerCapture?.(e.pointerId);
    const { mid, dist } = between(a, b);
    pinch.current = { ids: [ia, ib], mid, dist: Math.max(1, dist), start: vpRef.current };
    return true;
  };
  /** The fingers moved: the board point that was between them stays between them, zoomed by how far they spread. */
  const touchMove = (e: PointerEvent): boolean => {
    if (!touches.current.has(e.pointerId)) return false;
    touches.current.set(e.pointerId, local(e));
    const p = pinch.current;
    if (!p) return false;
    if (!p.ids.includes(e.pointerId)) return true;
    const a = touches.current.get(p.ids[0]), b = touches.current.get(p.ids[1]);
    if (!a || !b) return true;
    const { mid, dist } = between(a, b), v = p.start;
    const zoom = restAtActual(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.zoom * dist / p.dist)), v.zoom);
    const wx = v.x + p.mid.x / v.zoom, wy = v.y + p.mid.y / v.zoom;
    hostRef.current.setViewport({ zoom, x: wx - mid.x / zoom, y: wy - mid.y / zoom });
    return true;
  };
  /** A finger lifts. Once a pinch ends, the finger still down does nothing until it lifts too. True when it was the pinch's. */
  const touchUp = (e: PointerEvent): boolean => {
    touches.current.delete(e.pointerId);
    const p = pinch.current;
    if (!p) return false;
    if (p.ids.includes(e.pointerId)) pinch.current = null;
    return true;
  };
  /** The pointer says a copy is in hand, or no longer is, as Alt goes down or up without it moving. */
  const copyCursor = () => {
    const { mode, canvasRef } = hostRef.current, m = mode.current;
    if (canvasRef.current && m.kind === "dragging") canvasRef.current.style.cursor = m.copy ? "copy" : m.moved ? "move" : "";
  };
  // Where the pointer in hand last was: Shift pressed or let go without moving it still squares the shape being drawn,
  // keeps the proportions of the one being resized or keeps a drag straight. Alt does the same for a copy of the shapes being dragged.
  const lastPoint = useRef<{ at: Pt; screen: Pt } | null>(null);
  useEffect(() => {
    const onShift = (e: KeyboardEvent) => {
      if ((e.key !== "Shift" && e.key !== "Alt") || activePointer.current === null) return;
      const m = hostRef.current.mode.current, p = lastPoint.current;
      if (m.kind === "inking") { if (e.key === "Shift" && !e.repeat) hostRef.current.ink?.shift(e.type === "keydown"); return; }
      if (e.key === "Alt") {
        if ((m.kind !== "dragging" && m.kind !== "resizing") || !p) return;
        // On Windows, Alt let go would take the keyboard to the window's menu.
        e.preventDefault();
        if (e.repeat) return;
        dispatch({ type: "move", at: p.at, screen: p.screen, alt: e.type === "keydown" });
        copyCursor();
        return;
      }
      if (e.repeat) return;
      if (!p || !(m.kind === "drawing" || m.kind === "resizing" || m.kind === "dragging" || (m.kind === "connecting" && m.id === null))) return;
      const aimed = m.kind === "connecting" ? aimAt(hostRef.current.store.current, p.at, startOf(hostRef.current.store.current, m)) : null;
      dispatch({ type: "move", at: p.at, screen: p.screen, ...aimed, shift: e.type === "keydown" });
    };
    window.addEventListener("keydown", onShift);
    window.addEventListener("keyup", onShift);
    return () => { window.removeEventListener("keydown", onShift); window.removeEventListener("keyup", onShift); };
  }, []);
  // The on-screen keyboard: when it opens over the text being typed (the visible part of the page gets shorter), the board
  // moves just enough to keep the text box in sight, as a phone does for any other field.
  useEffect(() => {
    const vv = typeof window.visualViewport === "object" ? window.visualViewport : null;
    const keep = () => {
      const { mode, canvasRef, vpRef, setViewport } = hostRef.current;
      const canvas = canvasRef.current;
      if (mode.current.kind !== "editingText" || !canvas) return;
      const field = canvas.parentElement?.querySelector<HTMLElement>(".text-edit");
      if (!field) return;
      const r = field.getBoundingClientRect(), stage = canvas.getBoundingClientRect();
      const shown = editorRoom(stage, vv ? { left: vv.offsetLeft, top: vv.offsetTop, width: vv.width, height: vv.height } : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight });
      const by = intoView(r, shown);
      if (!by) return;
      const v = vpRef.current;
      setViewport({ ...v, x: v.x + by.dx / v.zoom, y: v.y + by.dy / v.zoom });
    };
    // The page and the visible part of it both say they changed: look once, at the next frame, when the board has drawn the box where it now is.
    let frame = 0;
    const soon = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; keep(); }); };
    vv?.addEventListener("resize", soon);
    window.addEventListener("resize", soon);
    return () => { vv?.removeEventListener("resize", soon); window.removeEventListener("resize", soon); if (frame) cancelAnimationFrame(frame); };
  }, []);
  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === "touch" && touchDown(e)) return;
    const { canvasRef, canvasRect, vpRef, store, mode, selRef, annotating, spaceDown, toolRef, setComposeFor } = hostRef.current;
    if (e.button === 2 || (activePointer.current !== null && mode.current.kind !== "idle" && mode.current.kind !== "editingText")) return;
    canvasRef.current?.setPointerCapture?.(e.pointerId);
    // A press takes the keyboard to the board without the focus ring: the ring is for arriving by keyboard, and a ring
    // round the whole board after every click reads as an error. Tab still shows it.
    // `focusVisible` is newer than this TypeScript's DOM types; a browser without it ignores the option.
    canvasRef.current?.focus({ focusVisible: false } as FocusOptions);
    const canvasEl = canvasRef.current;
    if (!canvasEl) return;
    canvasRect.current = canvasEl.getBoundingClientRect();
    const screen = local(e), at = toWorld(screen), z = vpRef.current.zoom;
    const layout = store.current, sel = selRef.current;
    // Comments to the Agent: no selecting or dragging; no mousedown either, so the canvas does not take focus back from the composer.
    if (annotating.current.picking && e.button === 0 && !spaceDown.current) { e.preventDefault(); setComposeFor(hitTest(layout, at.x, at.y, 3 / z)); return; }
    // Laser (Labs): a press draws a trail for everyone and does nothing else, on a board I can only read too.
    if ((hostRef.current.laserRef?.current || laserHeld.current) && e.button === 0 && !spaceDown.current) { e.preventDefault(); activePointer.current = e.pointerId; if (!laserHeld.current || !stroke.current) laserStart(e.pointerId, at); return; }
    // Drawing by hand (ink/hands.ts). The other end of a pen that has one is an eraser, whatever is in hand.
    const { ink, readOnly } = hostRef.current, tool = toolRef.current, rubber = e.pointerType === "pen" && e.button === 5;
    if (e.pointerType === "pen") penHere.current = true;
    const palm = e.pointerType === "touch" && penHere.current && isInkTool(tool);
    if (ink && !readOnly && isInkTool(tool) && (e.button === 0 || rubber) && !spaceDown.current && !palm) {
      e.preventDefault();
      if (!ink.down(rubber ? "eraser" : tool, pressesOf(e).at(-1) ?? at, e.pointerType === "touch")) return;
      activePointer.current = e.pointerId;
      lastPoint.current = { at, screen };
      mode.current = { kind: "inking" };
      return;
    }
    // Dot vote (Labs): while a vote takes dots, a press on a note or shape gives it my dot, or takes it back, and does
    // nothing else; a press on the empty board or a frame still pans and selects as ever.
    if (hostRef.current.voteRef?.current && e.button === 0 && !spaceDown.current && toolRef.current === "select") {
      const picked = hitTest(layout, at.x, at.y, 3 / z);
      if (picked && votable(layout.doc.get(picked)?.kind)) { e.preventDefault(); hostRef.current.votePick?.(picked); return; }
    }
    // Borrow a look (Labs): Alt and a click on another shape gives the selection its look, and does nothing else.
    const lends = e.button === 0 && !spaceDown.current ? borrowUnder(at, e.altKey) : null;
    if (lends) { e.preventDefault(); setBorrowHot(null); hostRef.current.borrow?.(lends); return; }
    // Sprout (Labs): a press on a "+" round the one selected shape grows a joined copy that way, and nothing else.
    const grow = sproutUnder(at, e.pointerType === "touch" || e.pointerType === "pen");
    if (grow && e.button === 0 && !spaceDown.current) { e.preventDefault(); setSproutHot(null); hostRef.current.sprout?.(grow); return; }
    // A finger or a pen takes hold of a handle or an end from further away; a handle only off the shape itself, so a small selected shape can still be moved.
    const hit = shapeAt(at, e.metaKey || e.ctrlKey);
    const wide = e.pointerType === "touch" || e.pointerType === "pen";
    const handle = handleUnder(at)?.handle ?? (wide && !(hit && sel.includes(hit)) ? handleUnder(at, TOUCH_GRAB_SLOP)?.handle : null) ?? null;
    const end = endUnder(at, wide);
    const { over, side } = toolRef.current === "connector" ? aimAt(layout, at, null) : { over: null, side: null };
    activePointer.current = e.pointerId;
    lastPoint.current = { at, screen };
    const finger = e.pointerType === "touch";
    setFinger(hostRef.current.mode, finger);
    // What was selected before a finger's press: a second finger turns the press into a pinch and puts it back.
    touchSelection.current = finger ? selRef.current : null;
    const turn = !handle && !end && e.button === 0 && !!turnUnder(at, wide);
    setTurnHot(null);
    const label = hit && hit === labelAt(at) ? layout.path(hit) : undefined;
    checking.current = e.button === 0 && !e.shiftKey && !e.altKey && !spaceDown.current && !handle && !end && !turn ? checkUnder(at) : null;
    dispatch({ type: "down", at, screen, hit, handle, shift: e.shiftKey, pan: e.button === 1 || spaceDown.current || palm, over, side, end, ...(finger ? { finger } : {}), ...(turn ? { turn } : {}), ...(hit && label ? { label: { id: hit, mid: label.mid } } : {}) });
    // The hand closes as it takes hold of the board or of a line's end, not only once it moves.
    const m = mode.current, held = m.kind === "panning" || (m.kind === "connecting" && m.id !== null);
    if (held && canvasRef.current) canvasRef.current.style.cursor = "grabbing";
  };
  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType === "touch" && touchMove(e)) return;
    const { mode, store, canvasRef, spaceDown, toolRef, annotating } = hostRef.current;
    const screen = local(e), at = toWorld(screen);
    sendCursor({ x: Math.round(at.x), y: Math.round(at.y) });
    const m = mode.current;
    if (activePointer.current === e.pointerId) lastPoint.current = { at, screen };
    if (laserHeld.current) {
      if (m.kind === "idle") {
        if (!stroke.current) laserStart(e.pointerId, at);
        else { strokeAdd(stroke.current.st, at); laserSend(sendOf(stroke.current.st), false); }
      }
    } else if (stroke.current && stroke.current.pointer === e.pointerId) { strokeAdd(stroke.current.st, at); laserSend(sendOf(stroke.current.st), false); }
    // The board was replaced or changed under the pen: the stroke goes with it.
    if (m.kind !== "inking") hostRef.current.ink?.cancel();
    if (m.kind === "inking") { if (activePointer.current === e.pointerId) hostRef.current.ink?.move(pressesOf(e), e.shiftKey); return; }
    if (activePointer.current === e.pointerId && m.kind !== "idle" && m.kind !== "editingText") dispatch({ type: "move", at, screen, ...(m.kind === "connecting" ? aimAt(store.current, at, startOf(store.current, m)) : { over: null }), shift: e.shiftKey, ...(m.kind === "dragging" || m.kind === "resizing" ? { alt: e.altKey } : {}) });
    // Over a handle, and for as long as it is dragged, the cursor shows which way it pulls; four arrows while
    // shapes are moved, a closed hand while the board is pulled along; elsewhere the stylesheet's cursor for the tool.
    // It says what a press would do: with Space held that is moving the board, and with a drawing tool it is drawing, whatever is under it.
    const now = mode.current, free = now.kind === "idle" && !spaceDown.current && toolRef.current === "select", grip = now.kind === "resizing" ? { handle: now.handle, rot: now.rot } : free ? handleUnder(at) : null;
    const pulls = (now.kind === "connecting" && now.id !== null) || (free && !!endUnder(at)), sprouting = free && !grip ? sproutUnder(at, e.pointerType === "touch" || e.pointerType === "pen") : null;
    setSproutHot(sprouting);
    hoverAt.current = at;
    const borrowing = free ? borrowUnder(at, e.altKey) : null;
    setBorrowHot(borrowing);
    setMeasureHot(at, e.altKey);
    const turning = free && !grip && !sprouting ? turnUnder(at, e.pointerType === "touch" || e.pointerType === "pen") : null;
    setTurnHot(turning);
    const cursor = hostRef.current.laserRef?.current || laserHeld.current ? "crosshair" : grip ? handleCursor(grip.handle, grip.rot) : now.kind === "panning" || now.kind === "turning" || (now.kind === "labelling" && now.moved) || (pulls && now.kind === "connecting") ? "grabbing" : borrowing || (now.kind === "dragging" && now.copy) ? "copy" : now.kind === "dragging" && now.moved ? "move" : sprouting ? "pointer" : turning || pulls || spaceDown.current ? "grab" : "";
    // The shape a press would select is outlined faintly; not for a finger, nor while something else is under the pointer.
    const bare = free && !cursor && e.pointerType !== "touch" && !annotating.current.picking;
    const over = bare ? shapeAt(at) : null;
    // An open hand over a line's label: it slides along its line.
    const shows = over && !hostRef.current.readOnly && over === labelAt(at) ? "grab" : over && checkUnder(at) ? "pointer" : cursor;
    const el = canvasRef.current;
    if (el && el.style.cursor !== shows) el.style.cursor = shows;
    // The handle under the pointer grows a little (the draw loop eases it), so it is clear what a press takes hold of.
    if (now.kind === "idle" || now.kind === "resizing") hover(now.kind === "resizing" ? now.handle : grip?.handle ?? null);
    overShape(over);
  };
  /** Sprout (Labs): the "+" under canvas point `at`, when the switch is on and the select tool is idle on one shape. */
  const sproutUnder = (at: { x: number; y: number }, wide: boolean): Dir | null => {
    const { sproutRef, toolRef, readOnly, mode, store, selRef, vpRef } = hostRef.current;
    if (!sproutRef?.current || readOnly || toolRef.current !== "select" || mode.current.kind !== "idle") return null;
    const z = vpRef.current.zoom, sp = sproutFor(store.current, selRef.current, z);
    return sp ? sproutAt(sp.buttons, at, z, wide ? 22 : undefined) : null;
  };
  const setSproutHot = (dir: Dir | null) => {
    const { sproutHot, invalidate } = hostRef.current;
    if (!sproutHot || sproutHot.current === dir) return;
    sproutHot.current = dir;
    invalidate();
  };
  /** Borrow a look (Labs): the shape under canvas point `at` that would lend its look, while Alt is held. */
  const borrowUnder = (at: Pt, alt: boolean): ShapeId | null => {
    const { borrowRef, toolRef, readOnly, mode, store, selRef, vpRef, roomRef } = hostRef.current;
    if (!alt || !borrowRef?.current || readOnly || roomRef.current?.readOnly || toolRef.current !== "select" || mode.current.kind !== "idle") return null;
    const layout = store.current;
    return lender(layout.doc, selRef.current, hitTest(layout, at.x, at.y, 3 / vpRef.current.zoom));
  };
  const setBorrowHot = (id: ShapeId | null) => {
    const { borrowHot, invalidate } = hostRef.current;
    if (!borrowHot || borrowHot.current === id) return;
    borrowHot.current = id;
    invalidate();
  };
  /** Measure spacing (Labs): whether holding Alt now measures (the switch on, the select tool idle, shapes selected). */
  const measuring = (alt: boolean): boolean => {
    const { measureRef, toolRef, mode, selRef } = hostRef.current;
    return alt && !!measureRef?.current && toolRef.current === "select" && mode.current.kind === "idle" && selRef.current.length > 0;
  };
  /** Measure spacing (Labs): start, move or end a measure, with the shape under canvas point `at` to measure to. */
  const setMeasureHot = (at: Pt | null, alt: boolean, announce = false) => {
    const { measureHot, invalidate, store, vpRef, selRef, sayMeasure } = hostRef.current;
    if (!measureHot) return;
    const was = measureHot.current;
    const next = measuring(alt) ? { over: at ? hitTest(store.current, at.x, at.y, 3 / vpRef.current.zoom) : null } : null;
    if (was === null ? next === null : next !== null && next.over === was.over) return;
    measureHot.current = next;
    invalidate();
    if (announce && next && !was) { const got = measure(store.current, selRef.current, next.over); if (got) sayMeasure?.(measureWords(got.spans)); }
  };
  /** Where the pointer last hovered on the board: pressing or letting go of Alt there starts or ends a borrow at once. */
  const hoverAt = useRef<Pt | null>(null);
  useEffect(() => {
    const onAlt = (e: KeyboardEvent) => {
      if (e.key !== "Alt") return;
      const at = hoverAt.current;
      setBorrowHot(e.type === "keydown" && at ? borrowUnder(at, true) : null);
      setMeasureHot(at, e.type === "keydown", true);
    };
    const off = () => { setBorrowHot(null); setMeasureHot(null, false); };
    window.addEventListener("keydown", onAlt);
    window.addEventListener("keyup", onAlt);
    window.addEventListener("blur", off);
    return () => { window.removeEventListener("keydown", onAlt); window.removeEventListener("keyup", onAlt); window.removeEventListener("blur", off); };
  }, []);
  /** Turn (Labs): the corner of the one selected shape whose turning zone holds canvas point `at`, when the switch is on. */
  const turnUnder = (at: Pt, wide: boolean): { id: ShapeId; corner: Corner } | null => {
    const { turnRef, toolRef, readOnly, mode, store, selRef, vpRef, roomRef } = hostRef.current;
    if (!turnRef?.current || readOnly || roomRef.current?.readOnly || toolRef.current !== "select" || mode.current.kind !== "idle") return null;
    const sel = selRef.current, id = sel.length === 1 ? sel[0] : undefined;
    const s = id === undefined ? undefined : store.current.doc.get(id), m = id === undefined ? undefined : store.current.transform(id);
    if (id === undefined || !isBox(s) || !m) return null;
    const corner = turnCornerAt(s.w, s.h, m, at, vpRef.current.zoom, wide ? TURN_REACH_WIDE : TURN_REACH);
    return corner ? { id, corner } : null;
  };
  const setTurnHot = (hot: { id: ShapeId; corner: Corner } | null) => {
    const { turnHot, invalidate } = hostRef.current;
    if (!turnHot) return;
    const was = turnHot.current;
    if (was === hot || (was && hot && was.id === hot.id && was.corner === hot.corner)) return;
    turnHot.current = hot;
    invalidate();
  };
  const hover = (handle: Handle | null) => {
    const { mode, invalidate } = hostRef.current;
    if (setHover(mode, handle, performance.now())) invalidate();
  };
  const overShape = (id: ShapeId | null) => {
    const { mode, invalidate } = hostRef.current;
    if (setShapeUnder(mode, id)) invalidate();
  };
  const onPointerUp = (e: PointerEvent) => {
    if (e.pointerType === "touch" && touchUp(e)) return;
    if (activePointer.current !== e.pointerId) return;
    // The browser then releases capture normally; that follow-on event must not cancel the result.
    activePointer.current = null;
    if (laserHeld.current && hostRef.current.mode.current.kind === "idle") return;
    if (stroke.current && !laserHeld.current) { laserEnd(true); return; }
    const { mode, store, canvasRef } = hostRef.current;
    if (mode.current.kind === "inking") { mode.current = { kind: "idle" }; hostRef.current.ink?.up(); return; }
    hostRef.current.ink?.cancel();
    if (mode.current.kind === "connecting" && canvasRef.current) {
      const at = toWorld(local(e));
      dispatch({ type: "up", release: { at, ...aimAt(store.current, at, startOf(store.current, mode.current)) } });
    } else {
      const m = mode.current, box = checking.current;
      dispatch({ type: "up" });
      if (box && (m.kind === "idle" || (m.kind === "dragging" && !m.moved))) tick(box);
    }
    checking.current = null;
    if (canvasRef.current) canvasRef.current.style.cursor = hostRef.current.spaceDown.current ? "grab" : "";
    hover(null);
  };
  const onPointerCancel = (e: PointerEvent) => {
    if (e.pointerType === "touch" && touchUp(e)) return;
    if (activePointer.current !== e.pointerId) return;
    activePointer.current = null;
    if (laserHeld.current && hostRef.current.mode.current.kind === "idle") return;
    if (stroke.current && !laserHeld.current) { laserEnd(false); return; }
    const { mode, canvasRef } = hostRef.current;
    if (mode.current.kind !== "idle" && mode.current.kind !== "editingText") dispatch({ type: "cancel" });
    if (canvasRef.current) canvasRef.current.style.cursor = "";
    hover(null);
  };
  const onDblClick = (e: MouseEvent) => {
    const { readOnly, store, vpRef, toolRef, mode, annotating, laserRef, voteRef, create } = hostRef.current;
    const at = toWorld(local(e)), layout = store.current;
    const hit = labelAt(at) ?? hitTest(layout, at.x, at.y, 3 / vpRef.current.zoom, true);
    const free = toolRef.current === "select" && mode.current.kind === "idle" && !annotating.current.picking && !laserRef?.current && !voteRef?.current;
    if (hit && free && hostRef.current.openThing?.(hit)) return;
    if (readOnly) return;
    // Two quick presses on a checklist's box are two presses, not a way into the words.
    if (free && checkUnder(at)) return;
    // On a frame's name: name the frame.
    const named = nameAt(at, hit);
    if (named) { dispatch({ type: "edit", id: named }); return; }
    // Text is typed into anything but a frame: a text shape's words, a shape's or a connector's label. A kind this
    // build does not know has no text it can vouch for, so nothing opens on it.
    const s = hit ? layout.doc.get(hit) : undefined;
    // Into a copy of a part: its piece is picked, so its colour can be changed too; its ground takes no new text.
    if (hit && copyAt(layout, hit)) { hostRef.current.setSelection([hit]); if (s?.kind === "frame" || isCopy(s)) return; }
    if (hit && holdsWords(s) && s.kind !== "frame") {
      aimCaret(hit, at);
      // A line with no label yet gets one where it was pressed; a cable between cards places its own words.
      const line = isConnector(s) && !s.text && !s.cable ? layout.path(hit) : undefined;
      aimLabel(hit, line && labelSpot(line.points, at));
      dispatch({ type: "edit", id: hit });
      return;
    }
    // On empty ground, a frame's included: a text box with its first line where the press was, open for typing.
    if ((hit && s?.kind !== "frame") || !free) return;
    create("text", { x: at.x, y: at.y - (TEXT_SIZE * LINE) / 2, ...DEFAULT_SIZE.text });
  };

  return { laserHold, sendInk, dispatch, finishText, rename, keepRemovedText, local, under, sendCursor, present, say, shareView, spotlight, cheer, timer, vote, ballot, cell, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onDblClick };
}
