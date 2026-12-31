// The draw loop: the board is painted at most once per animation frame, and only when something changed
// (`invalidate`). What is painted is the doc as it stands plus what is in flight (`moved`): my drag or resize,
// teammates' live drags, a connector end on its way somewhere else; and, for the picture only, shapes still gliding to
// where Align, Distribute or Tidy put them (`glide`). Comment markers follow the same picture.
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { FOCUS_MS, focusAlpha, focusAmount, focusKeep, type FocusLook } from "./focus";
import { measure } from "./measure";
import { frameHidden, onDisplayScale, reducedMotion } from "@mini/kit";
import type { CollabPeer } from "@mini/types";
import { liveCell, liveDrag, type CanvasRoom } from "./collab";
import { connectorPath, type ConnectorPath } from "./connector";
import { connectorBetween, reattachOps } from "./connectorOps";
import { copyInHand } from "./leaveCopy";
import { tellGlide } from "./glideSignal";
import type { ThingsNow } from "./thingDraw";
import type { PagesNow } from "./pages/pageDraw";
import { isLocked } from "./layerFlags";
import { copyAt } from "./parts";
import { groupNow, groupPatches } from "./groupResize";
import { fingerOf, hoverOf, shapeUnder } from "./handleHover";
import { GLIDE_MS, HANDLE_HOVER_SCALE, SWAY_SETTLE_MS, arrival, between, betweenRects, constrainEase, glideOffset, growth, guideFade, handleGrow, leaving, liftEase, readoutFade, selectionBoxEase, selectionFade, sizeText, sway } from "./motion";
import { descendants, isBox, isConnector, isOpaque, isPlaceholderBox, shifted, toLocal, topLevel, transact, type BoxShape, type Doc, type DocOp, type Rect, type Shape, type ShapeId } from "./model";
import { FLOW_RUN_MS, FLOW_STEP_MS, FLOW_TRAVEL_MS, followFlow, flowSummary, hushAt, type Flow } from "./flow";
import { backsOver, loopBacks } from "./loops";
import { portMarks, type PortMark } from "./ports";
import { checkedIn, type Checked } from "./checklist";
import { talliesOf, tallyPulse, type ShownTally, type Tally } from "./tallies";
import { sproutFor, sproutGhost } from "./sprout";
import { cornerPoint, turnLabel, wrap, type Corner } from "./turn";
import { borrowPreview, lookOf } from "./borrow";
import type { Dir } from "./connectorOps";
import { LANTERN_CARRY, LANTERN_FADE_MS, LANTERN_IDLE_MS, LANTERN_MAX, LANTERN_PEER_MARGIN, LANTERN_PEER_MAX, LANTERN_PEER_STRENGTH, LANTERN_REACH, chase, fadeToward, type Lantern } from "./lantern";
import { readPalette } from "./palette";
import { haloAlpha } from "./sketchSince";
import type { VoteMark } from "./vote";
import { draw, selectionBounds, type Departed, type FlowLook, type Ghost, type Palette, type Scene } from "./render";
import type { Guide, createSnapper } from "./snap";
import { placedBounds, type Layout, type Placed } from "./spatial";
import { ViewportCache } from "./viewportCache";
import { onPicture } from "./pictures";
import type { InkLook } from "./ink/hands";
import { peerStroke } from "./ink/live";
import { onGrow, shownHeight, sizeEditor } from "./textFit";
import { FIND_DIM, FIND_MS, findAmount, findRings, type FindLook } from "./find";
import { newLineFields } from "./styling";
import { pulledTo } from "./table";
import { CLICK_SLOP, angleTo, drawnTo, keptBox, rectFrom, squareTo, type Handle, type Mode, type Pt, type Tip, type Viewport } from "./tools";
import { todayKey } from "./timeline";
import { aimNow, stretchPreview } from "./timelineAim";
import { settleStacks, stackOf, stackPreview, type StackPreview } from "./autoStack";
import { applyLinear, invert, multiply, placementOf, turnOf } from "./transform";

/** How long a board that is not on screen waits after the last change before it is drawn. */
export const PARKED_MS = 1000;
/** A change that takes more shapes than this off the board at once is not animated. */
const MAX_GHOSTS = 200;
/** An Align, Distribute or Tidy that moves more shapes than this in sight puts them in place at once, without gliding. */
const MAX_GLIDES = 200;
/** How much of a glide, a fade, a shape settling in or a line growing one paint shows at most (ms): a board so full that a paint takes longer lets it take longer, and still shows every part of the way. */
export const STEP_MS = 25;
/** How soon the items of a stack are where they make room for what is dragged over it: most of the way in twice this. */
const STACK_EASE_MS = 55;
const isDrawnBox = (s: Shape | undefined): s is BoxShape => isBox(s) || isPlaceholderBox(s);
/** Those start a frame in, so the first paint of a change already shows it under way. */
const FIRST_MS = 16;
/** How long a part just brought in from the app stays outlined (Keeping the board in step, Labs). */
const LIGHT_MS = 1600;
/** How many shapes taken off the board are remembered, so an undo brings them back settling in. */
const MAX_DEPARTED = 500;
/** How far past the stage's edge a comment marker may be (in stage pixels) and still be moved: more than half a marker. */
const PIN_MARGIN = 64;
/**
 * The same sideways, where the mark of a frame's state or task reaches away from its corner by its whole width (16rem at most):
 * with a smaller figure, one whose corner had just passed the edge was left standing on the board, away from its frame.
 */
const PIN_REACH = 400;

export const raf = (cb: () => void): number => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(cb) : (setTimeout(cb, 16) as unknown as number));
export const unraf = (n: number) => (typeof cancelAnimationFrame === "function" ? cancelAnimationFrame(n) : clearTimeout(n));

export interface DrawLoopHost {
  roomRef: { current: CanvasRoom | null };
  store: { current: Layout };
  mode: { current: Mode };
  vpRef: { current: Viewport };
  /** What to paint when it is not `vpRef`: the view easing after a zoom button, key or Zoom to fit (useViewport.ts). */
  shownRef?: { current: Viewport };
  selRef: { current: ShapeId[] };
  snapper: ReturnType<typeof createSnapper>;
  canvasRef: { current: HTMLCanvasElement | null };
  stageRef: { current: HTMLDivElement | null };
  /** Comments to the Agent pins (Labs): placed with the comment markers. */
  annotPinsRef: { current: HTMLDivElement | null };
  /** The sketch knows its app (Labs; MadeMark.tsx): "Made in Builder" marks, placed below their frame's bottom-left corner. */
  madePinsRef?: { current: HTMLDivElement | null };
  /** Study from Reader (Labs; StudyWays.tsx): "Open in Reader" under a selected node, placed below its bottom-left corner. */
  studyPinsRef?: { current: HTMLDivElement | null };
  /** Tasks made from the board (TaskMark.tsx): where each stands, placed below its shape's bottom-right corner. */
  taskPinsRef?: { current: HTMLDivElement | null };
  /** Marks of the frames that are a note too (Labs; CopyMark.tsx): just below a frame's bottom-left corner. */
  copyPinsRef?: { current: HTMLDivElement | null };
  /** The times this person set aside for shapes (PlanTime.tsx), placed as the task marks are, one row lower where both show. */
  planPinsRef?: { current: HTMLDivElement | null };
  /** Where a shape came from (useShapeSources.tsx): the button under the one selected shape, placed the same way. */
  sourcePinsRef?: { current: HTMLDivElement | null };
  /** Things of other apps (useThings.tsx): how each card's thing is now. */
  thingsRef?: { current: ThingsNow | null };
  /** The web pages on the board: their pictures (pages/useBoardPages.tsx). */
  pagesRef?: { current: (() => PagesNow) | null };
  /** The marks of meetings above their frames (MeetingBoard.tsx): placed on the top-left corner, clear of the frame's name. */
  meetingPinsRef?: { current: HTMLDivElement | null };
  /** Where a frame stands (FrameState.tsx): on the line of the frame's name, after it. `marked`: the frames that have one. */
  statePinsRef?: { current: HTMLDivElement | null };
  markedRef?: { current: ReadonlySet<ShapeId> };
  /** The theme's colours as last read; null to read them again at the next paint. */
  palette: { current: Palette | null };
  /** Where the canvas is on screen, as last measured; forgotten when the stage or the window moves. */
  canvasRect: { current: DOMRect | null };
  frameReq: { current: number };
  dirty: { current: boolean };
  /** The node a dragged mind map node would hang from if let go at `at`. */
  mindOver: (ids: ShapeId[], at: Pt) => ShapeId | null;
  /** The table a person types in (useTables.tsx): drawn without resize handles. */
  inTable?: () => ShapeId | null;
  /** Called after each paint of the board, with nothing to say what changed: the overview (Overview.tsx) checks that itself. */
  afterPaint?: () => void;
  /** What the markers depend on besides the picture: they are placed again, before they show, when any of it changes. */
  deps: readonly unknown[];
  /** Follow the flow (Labs): on, the selection shows where it leads (flow.ts). */
  flowRef?: { current: boolean };
  /** Whether only the slide should show (presenting): no dot grid round it, and no outline under the pointer. */
  plain?: () => boolean;
  /** The lit grid (Labs, `labsLantern`): when on, the grid's dots brighten around your pointer and each collaborator. */
  lanternRef?: { current: boolean };
  /** Loops (Labs, `labsLoops`): lines that go back to an earlier step are drawn quieter and dashed (loops.ts). */
  loopsRef?: { current: boolean };
  /** Side dots (Labs, `labsPorts`): while a line is in hand, nearby shapes show the dots it can land on (ports.ts). */
  portsRef?: { current: boolean };
  /** What a pen or an eraser in hand has done so far (ink/hands.ts). */
  inkLook?: { readonly current: InkLook };
  /** Frame tallies (Labs, `labsTallies`): each frame's name carries a count of what it holds (tallies.ts). */
  talliesRef?: { current: boolean };
  /** Sprout (Labs, `labsSprout`): "+" buttons round the one selected shape, and the one under the pointer (sprout.ts). */
  sproutRef?: { current: boolean };
  sproutHot?: { current: Dir | null };
  /** Turn (Labs, `labsTurn`): the corner of the selected shape whose turning zone the pointer is in (turn.ts). */
  turnRef?: { current: boolean };
  turnHot?: { current: { id: ShapeId; corner: Corner } | null };
  /** Borrow a look (Labs): the shape lending its look while Alt is held over it; the selection is drawn wearing it. */
  borrowRef?: { current: boolean };
  borrowHot?: { current: ShapeId | null };
  /** Measure spacing (Labs, measure.ts): while Alt is held, the shape the pointer is over (if any) to measure to. */
  measureRef?: { current: boolean };
  /** A change to a stack that is tried and not written yet (StackTools.tsx). */
  stackTry?: { current: DocOp[] | null };
  measureHot?: { current: { over: ShapeId | null } | null };
  /** Focus a frame (Labs, focus.ts): the frame in focus, and when focus began or began to end. */
  focusLook?: { current: FocusLook | null };
  /** Dot vote (Labs, vote.ts): the dots to draw on the board, worked out by the app from everyone's presence. */
  votes?: { current: readonly VoteMark[] | null };
  /** Find on the board (Labs, find.ts): the matches, the one in view, and when finding began or began to end. */
  findLook?: { current: FindLook | null };
  /** Told, once a selection settles, what its flow comes to in words (flow.ts `flowSummary`): for screen readers. */
  sayFlow?: (text: string) => void;
}

export interface DrawLoopApi {
  /** Something changed: paint at the next frame. */
  invalidate(): void;
  /** A shape I just placed: it settles in over the next few frames (not with reduced motion). */
  arrive(id: ShapeId): void;
  /**
   * These shapes are leaving the board: each fades and shrinks away over the next few frames (not with reduced
   * motion). Call it before the store drops them, while it still knows where they are drawn.
   */
  leave(ids: readonly ShapeId[]): void;
  /** These shapes are back on the board: one that faded away not long ago, as an undo brings it back, settles in. */
  rejoin(ids: readonly ShapeId[]): void;
  /**
   * These shapes are about to be moved by Align, Distribute or Tidy: call it before the change, while the store still
   * has them where they were. The doc moves at once; only the picture glides them from there over the next few frames
   * (not with reduced motion, nor for more than a couple of hundred shapes in sight), and the connectors they hold follow. An undo
   * or a redo glides what it moves too; `over` are the ones that change frame, drawn above the frames they cross. `at` is where a
   * hand let go of them, for shapes that settle from there rather than from where the store has them.
   */
  glide(ids: readonly ShapeId[], over?: readonly ShapeId[], at?: ReadonlyMap<ShapeId, Pt>): void;
  /** Runs `write`, and lets what it puts out of sight (a folded branch, a shape hidden from Layers) fade and what it brings back settle in. Returns what `write` does. */
  sight(write: () => boolean): boolean;
  /** A connector I just drew: its line grows from its start to its end over the next few frames (not with reduced motion). */
  grow(id: ShapeId): void;
  /**
   * Keeping the board in step (Labs): these shapes were just brought in from the app; each is outlined in the accent, which
   * fades over a second and a half. Not with reduced motion, and not in a hidden frame (nobody would see it).
   */
  light(ids: readonly ShapeId[]): void;
  /**
   * The board's sketch since you looked (Labs, sketchSince.ts): these shapes are haloed in the accent as `light` outlines them,
   * held a few seconds and faded; `still` (reduced motion) keeps them outlined, asking for no frames, until `halo([])`.
   */
  halo(ids: readonly ShapeId[], still: boolean): void;
  /** Where shapes are drawn away from the doc: my drag or resize in progress, teammates' live drags, and what they hold. */
  moved(): Map<ShapeId, Placed>;
  peers(): readonly CollabPeer[];
  /**
   * A shape's box as drawn on the canvas (`Layout.turned`, what a resize works on) as its x, y, w, h in its parent's
   * space. A shape turns about its centre, so the centre is what is carried across: right whatever turns the shape or its frames.
   */
  localRect(id: ShapeId, r: Rect): Rect;
  /** Comment markers sit on their frame's top-right corner as drawn, so they follow a drag or resize as it happens. */
  pinsRef: { current: HTMLDivElement | null };
  placePins(placed: ReadonlyMap<ShapeId, Placed>): void;
}

export function useDrawLoop(host: DrawLoopHost): DrawLoopApi {
  const { roomRef, store, mode, vpRef, selRef, snapper, canvasRef, stageRef, annotPinsRef, palette, canvasRect, frameReq, dirty } = host;

  const shown = (): Viewport => (host.shownRef ?? vpRef).current;
  const peers = (): readonly CollabPeer[] => roomRef.current?.presence() ?? [];
  const localRect = (id: ShapeId, r: Rect): Rect => {
    const layout = store.current, c = toLocal(layout, layout.tree.parents.get(id) ?? "root", { x: r.x + r.w / 2, y: r.y + r.h / 2 });
    return { x: c.x - r.w / 2, y: c.y - r.h / 2, w: r.w, h: r.h };
  };
  /**
   * Where shapes are drawn away from the doc; `extra` shifts some top-level shapes further, by a world offset, and
   * `resized` is the box to draw the shape being resized at, when not where the hand has it (easing as Shift goes down or up).
   */
  // The stacks a drag is over or left (autoStack.ts): where their items are drawn now, easing to where they would stand if it ended here,
  // and once it has, to where they do. `slots` are the empty places that wait for what is in hand.
  const stackEase = useRef<{ now: Map<ShapeId, Rect>; t: number; key: unknown[]; to: StackPreview | null }>({ now: new Map(), t: 0, key: [], to: null });
  /** The board as it would be with a change that is being tried: a stack's spacing in the hand (StackTools.tsx). */
  const attempted = (doc: Doc, ops: DocOp[]) => {
    const { ops: all } = settleStacks(doc, ops), next = transact(doc, all).doc, out = new Map<ShapeId, Shape>();
    for (const op of all) { const s = next.get(op.id); if (s) out.set(op.id, s); }
    return out;
  };
  const stacksNow = (t: number, m: Mode): { slots: StackPreview["slots"]; easing: boolean } => {
    const ease = stackEase.current, { doc } = store.current, held = m.kind === "dragging" && m.moved ? m : null;
    const tried = host.stackTry?.current ?? null, key: unknown[] = tried ? [doc, tried] : held ? [doc, held.ids, held.dx, held.dy, held.written, held.copy, held.ids.length] : [];
    if (key.length !== ease.key.length || key.some((k, i) => k !== ease.key[i])) {
      ease.key = key;
      ease.to = tried ? { changes: attempted(doc, tried), slots: [], drops: [] } : held && !roomRef.current?.readOnly ? stackPreview(store.current, held.ids, held.copy ? held.dx : held.dx - held.written.x, held.copy ? held.dy : held.dy - held.written.y, !!held.copy) : null;
    }
    const to = ease.to, k = reduced() ? 1 : 1 - Math.exp(-Math.min(STEP_MS * 2, Math.max(8, t - ease.t)) / STACK_EASE_MS);
    ease.t = t;
    let easing = false;
    for (const id of new Set([...ease.now.keys(), ...(to?.changes.keys() ?? [])])) {
      const own = doc.get(id), aim = to?.changes.get(id) ?? own;
      if (!isDrawnBox(own) || !isDrawnBox(aim) || held?.ids.includes(id)) { ease.now.delete(id); continue; }
      const was = ease.now.get(id) ?? own, step = (a: number, b: number) => (Math.abs(b - a) < 0.4 ? b : a + (b - a) * k);
      const next = { x: step(was.x, aim.x), y: step(was.y, aim.y), w: step(was.w, aim.w), h: step(was.h, aim.h) };
      const there = next.x === aim.x && next.y === aim.y && next.w === aim.w && next.h === aim.h;
      if (!there) easing = true;
      if (there && aim === own) ease.now.delete(id); else ease.now.set(id, next);
    }
    return { slots: to?.slots ?? [], easing };
  };
  const placedWith = (extra?: ReadonlyMap<ShapeId, { dx: number; dy: number }>, resized?: Rect | null, tall?: { id: ShapeId; h: number; up?: number | undefined } | null): Map<ShapeId, Placed> => {
    const layout = store.current, { doc, tree } = layout, changes = new Map<ShapeId, Shape>();
    const shift = (ids: ShapeId[], dx: number, dy: number, further = false) => {
      for (const id of topLevel(tree, ids.filter((i) => doc.has(i)))) {
        const s = (further ? changes.get(id) : undefined) ?? doc.get(id), parent = tree.parents.get(id);
        if (!s || parent == null) continue;
        const by = applyLinear(invert(layout.space(parent)), { x: dx, y: dy });
        changes.set(id, shifted(s, by));
      }
    };
    for (const p of peers()) { const d = liveDrag(p); if (d && (d.dx || d.dy)) shift(d.ids, d.dx, d.dy); }
    const m = mode.current;
    for (const [id, r] of stackEase.current.now) { const s = doc.get(id); if (s && !changes.has(id)) changes.set(id, { ...s, ...r } as Shape); }
    if (m.kind === "dragging" && m.moved && !m.copy) {
      // What is in hand stays in the hand, also when the stack it came from moves as that closes up.
      const under = stackEase.current.now.size ? layout.preview(changes) : null;
      shift(m.ids, m.dx - m.written.x, m.dy - m.written.y);
      if (under) for (const id of topLevel(tree, m.ids.filter((i) => doc.has(i)))) {
        const s = doc.get(id), home = under.get(tree.parents.get(id) as ShapeId), at = layout.transform(id);
        if (!home || !at || !isBox(s)) continue;
        const [a, b, c, d, e, f] = at;
        changes.set(id, { ...s, ...placementOf(multiply(invert(home.m), [a, b, c, d, e + m.dx - m.written.x, f + m.dy - m.written.y]), s.w, s.h) });
      }
    }
    if (m.kind === "resizing" && m.group) {
      for (const [id, patch] of groupPatches(layout, m.group, resized ?? m.rect)) { const s = doc.get(id); if (s) changes.set(id, pulledTo(s, patch as Partial<BoxShape>)); }
    } else if (m.kind === "resizing") {
      const s = doc.get(m.id), r = localRect(m.id, resized ?? m.rect);
      // A stack is drawn as it will be let go: a row wraps, a grid takes its columns, and it is as tall as what it holds.
      if (stackOf(s)) for (const [id, next] of attempted(doc, [{ op: "update", id: m.id, patch: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) } as Partial<Shape> }])) changes.set(id, next);
      else if (isBox(s)) changes.set(m.id, pulledTo(s, r));
    }
    // A line's label slid along it: the line with its label where the hand has it.
    if (m.kind === "labelling" && m.moved) { const s = doc.get(m.id); if (isConnector(s)) changes.set(m.id, { ...s, labelAt: m.spot }); }
    // Turning by a corner (Turn, Labs): the shape at the angle in hand, which is on the canvas; its own is under its frame's.
    if (m.kind === "turning") { const s = doc.get(m.id); if (isBox(s)) changes.set(m.id, { ...s, rot: wrap(m.rot - turnOf(layout.space(s.parent.id))) }); }
    // Borrow a look (Labs): the selection wearing the look of the shape under the pointer, before the click keeps it.
    const lends = m.kind === "idle" && host.borrowRef?.current ? host.borrowHot?.current : null, look = lends ? lookOf(doc.get(lends)) : null;
    if (look) for (const [id, s] of borrowPreview(doc, selRef.current, look)) if (!changes.has(id)) changes.set(id, s);
    // A connector's end being dragged somewhere else: the line as it would be if dropped here.
    if (m.kind === "connecting" && m.id) {
      const s = doc.get(m.id), [op] = reattachOps(layout, m.id, m.end, m.tip);
      if (isConnector(s) && op?.op === "update") changes.set(m.id, { ...s, ...op.patch } as Shape);
    }
    if (extra) for (const [id, o] of extra) shift([id], o.dx, o.dy, true);
    // A box growing to hold what is being typed into it (textFit.ts).
    if (tall && m.kind === "editingText" && m.id === tall.id) { const s = doc.get(tall.id); if (isBox(s) && s.h !== tall.h) changes.set(tall.id, { ...s, y: s.y - (tall.up ?? 0), h: tall.h }); }
    // A timeline pulled wider takes what stands on it along (timelineAim.ts).
    if (m.kind === "resizing") stretchPreview(layout, changes);
    return changes.size ? layout.preview(changes) : new Map();
  };
  const moved = (): Map<ShapeId, Placed> => placedWith();

  const pinsRef = useRef<HTMLDivElement>(null);
  /** Where each marker was last put, in stage pixels: one off the stage then and now is not moved again (see placePins). */
  const pinAt = useRef(new WeakMap<HTMLElement, Pt>());
  const placePins = (placed: ReadonlyMap<ShapeId, Placed>) => {
    // Markers follow the viewport itself, as every other overlay on the board does, not the picture easing to it.
    const layout = store.current, v = vpRef.current, hidden = layout.hidden, at = pinAt.current;
    // Read before any marker is moved, so the size does not cost a layout. Unmeasured (0), every marker is placed.
    const stage = stageRef.current, sw = stage?.clientWidth ?? 0, sh = stage?.clientHeight ?? 0;
    const off = (x: number, y: number) => sw > 0 && sh > 0 && (x < -PIN_REACH || y < -PIN_MARGIN || x > sw + PIN_REACH || y > sh + PIN_MARGIN);
    const focused = typeof document !== "undefined" ? document.activeElement : null;
    // Comment markers on a frame's top-right corner; Comments to the Agent pins (Labs) on any shape's top-left one.
    // "Made in Builder" marks (Labs) just below a frame's bottom-left one, and task marks below any shape's bottom-right one.
    for (const [box, corner] of [[pinsRef.current, "tr"], [annotPinsRef.current, "tl"], [host.madePinsRef?.current ?? null, "bl"], [host.studyPinsRef?.current ?? null, "bl"], [host.sourcePinsRef?.current ?? null, "bl"], [host.taskPinsRef?.current ?? null, "br"], [host.planPinsRef?.current ?? null, "br"], [host.copyPinsRef?.current ?? null, "bl"], [host.meetingPinsRef?.current ?? null, "above"], [host.statePinsRef?.current ?? null, "above"]] as const) {
      for (const el of Array.from(box?.children ?? []) as HTMLElement[]) {
        const id = (el.dataset.frame ?? el.dataset.shape) as ShapeId, p = placed.get(id);
        const b = hidden.has(id) ? undefined : p ? placedBounds(p) : layout.bounds(id);
        el.style.visibility = b ? "" : "hidden";
        if (!b) continue;
        const x = (b.x + (corner === "tr" || corner === "br" ? b.w : 0) - v.x) * v.zoom, y = (b.y + (corner === "bl" || corner === "br" ? b.h : 0) - v.y) * v.zoom, was = at.get(el);
        // What moves is the marker's plain wrapper (`.pin-at`), so the styled button inside is not restyled each frame.
        // Each moved wrapper still costs a style recalc: a marker that was off the stage and still is cannot be seen
        // either way, so a pan or zoom over a board with many of them moves only those that show. The focused one is
        // always placed.
        if (was && off(was.x, was.y) && off(x, y) && !(focused && el.contains(focused))) continue;
        at.set(el, { x, y });
        el.style.transform = corner === "bl" ? `translate(${x}px, ${y}px)` : corner === "br" ? `translate(${x}px, ${y}px) translate(-100%, 0)` : corner === "above" ? `translate(${x}px, ${y}px) translate(0, -100%)` : `translate(${x}px, ${y}px) translate(-50%, -50%)`;
      }
    }
  };

  /** The line of a connector being drawn, before it is in the doc. */
  const draftLine = (from: Tip | null, to: Tip) => {
    const layout = store.current, c = from && connectorBetween(layout, from, to);
    return c ? connectorPath(c, layout.boxAt, layout.space(c.parent.id)) : null;
  };
  // Motion that confirms an action (motion.ts): when each shape I placed arrived, and when each selected shape was
  // selected. Each lasts a few frames; the loop asks for frames only while one is still under way.
  const arrivals = useRef(new Map<ShapeId, number>());
  const selSeen = useRef<{ ids: readonly ShapeId[]; since: Map<ShapeId, number> }>({ ids: [], since: new Map() });
  const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
  // Whether motion is reduced is asked once a paint, not by each part of it (each asking reads a media query).
  const motionNow = useRef<boolean | null>(null);
  const reduced = () => motionNow.current ?? reducedMotion();
  /** Printing now: the size pill is not printed. One query kept, not one made each paint. */
  const printQuery = useRef<MediaQueryList | null | undefined>(undefined);
  const printing = () => {
    if (printQuery.current === undefined) { try { printQuery.current = typeof matchMedia === "function" ? matchMedia("print") : null; } catch { printQuery.current = null; } }
    return !!printQuery.current?.matches;
  };
  // The clock of what a change to the board sets moving. It stands still between paints and goes by STEP_MS at most
  // from one to the next, so a full board, slow to paint, neither loses the start of a glide to the change itself nor
  // skips the middle of it.
  const play = useRef({ at: 0, painted: 0, going: false });
  const starts = () => play.current.at - FIRST_MS;
  const playNow = (t: number) => {
    const p = play.current;
    if (p.going) p.at += Math.min(STEP_MS, Math.max(0, t - p.painted));
    p.painted = t;
    return p.at;
  };
  const arrive = (id: ShapeId) => {
    if (reducedMotion()) return;
    arrivals.current.set(id, starts());
    invalidate();
  };
  // Shapes taken off the board, as they were last drawn, fading away; and the ones that went, so one an undo brings
  // back settles in again. A change that takes many shapes off at once (a board replaced) is not animated.
  const departures = useRef<{ t0: number; shapes: (Departed & { id: ShapeId })[] }[]>([]);
  const departed = useRef(new Set<ShapeId>());
  const pictures = (ids: readonly ShapeId[], unseen: ReadonlySet<ShapeId>) => {
    const layout = store.current, { doc, tree } = layout, going = new Set(ids), shapes: (Departed & { id: ShapeId })[] = [];
    for (const id of going.size === 1 ? going : tree.order.filter((id) => going.has(id))) {
      const s = doc.get(id);
      if (!s || isOpaque(s) || unseen.has(id)) continue;
      const clips = layout.clipOf(id);
      if (isConnector(s)) { const line = layout.path(id); if (line) shapes.push({ id, shape: s, line, clips }); continue; }
      const m = layout.transform(id);
      if (m) shapes.push({ id, shape: s, m, clips });
    }
    return shapes;
  };
  const leave = (ids: readonly ShapeId[]) => {
    if (!ids.length || ids.length > MAX_GHOSTS || reducedMotion()) return;
    const shapes = pictures(ids, store.current.hidden);
    for (const id of ids) {
      departed.current.delete(id);
      departed.current.add(id);
    }
    // Only the latest few are remembered: an undo much later brings a shape back plainly.
    for (const id of departed.current) { if (departed.current.size <= MAX_DEPARTED) break; departed.current.delete(id); }
    if (!shapes.length) return;
    departures.current.push({ t0: starts(), shapes });
    invalidate();
  };
  const rejoin = (ids: readonly ShapeId[]) => {
    for (const id of ids) if (departed.current.delete(id)) arrive(id);
  };
  /** The shapes still fading away, and how far along. One already back on the board is not drawn twice. */
  const ghosts = (t: number, doc: Layout["doc"]): Ghost[] => {
    const out: Ghost[] = [];
    departures.current = departures.current.filter((d) => {
      const l = leaving(t - d.t0);
      if (l) for (const s of d.shapes) if (!doc.has(s.id) || store.current.hidden.has(s.id)) out.push({ ...s, ...l });
      return l !== null;
    });
    return out;
  };
  // Snap guides: the last ones a drag showed, when it let go of them and what was selected then, so they fade instead
  // of vanishing. They belong to what was just moved: another gesture, or another selection, takes them away at once.
  const NONE = { guides: [] as readonly Guide[], since: null, sel: null };
  const lastGuides = useRef<{ guides: readonly Guide[]; since: number | null; sel: readonly ShapeId[] | null }>(NONE);
  const guidesNow = (t: number, idle: boolean): { guides: readonly Guide[]; alpha?: number } => {
    const live = snapper.guides(), last = lastGuides.current, sel = selRef.current;
    if (live.length) { lastGuides.current = { guides: live, since: null, sel }; return { guides: live }; }
    if (!last.guides.length) return { guides: live };
    if (last.since === null) last.since = t;
    const alpha = !idle || last.sel !== sel || reduced() ? null : guideFade(t - last.since);
    if (alpha === null) { lastGuides.current = NONE; return { guides: live }; }
    return { guides: last.guides, alpha };
  };
  // Shapes Align, Distribute or Tidy just moved: where each was drawn before the change, in world space, and since when.
  // The doc already has them in their new place; the picture eases them there. One glide at a time: a second one
  // starts from where the first had them drawn.
  const glides = useRef<{ t0: number; from: Map<ShapeId, { x: number; y: number }>; over: ReadonlySet<ShapeId>; /** Those that go by out of sight are left out, once the change is in. */ picked?: boolean } | null>(null);
  /** Whether shapes may be on their way: with nothing in hand, or while words are typed (a new branch of a mind map is named while the others make room). */
  const atRest = (m: Mode) => m.kind === "idle" || m.kind === "editingText";
  /** Whether a shape on its way from `from` to where it is now comes by the part of the board on screen, or close to it. Not measured, everything does. */
  const passes = (to: Rect | undefined, from: Pt): boolean => {
    const stage = stageRef.current, v = shown(), w = (stage?.clientWidth ?? 0) / v.zoom, h = (stage?.clientHeight ?? 0) / v.zoom;
    if (!to || !w || !h) return !!to;
    return Math.max(to.x, from.x) + to.w >= v.x - w / 2 && Math.min(to.x, from.x) <= v.x + w * 1.5 && Math.max(to.y, from.y) + to.h >= v.y - h / 2 && Math.min(to.y, from.y) <= v.y + h * 1.5;
  };
  /** How far each gliding shape is still drawn from its place in the doc, in world space; null once none is. */
  const gliding = (t: number, idle: boolean): Map<ShapeId, { dx: number; dy: number }> | null => {
    const g = glides.current;
    if (!g) return null;
    // A gesture takes over at once: the hand moves shapes where the doc has them.
    if (!idle || reduced()) { glides.current = null; return null; }
    const layout = store.current, out = new Map<ShapeId, { dx: number; dy: number }>(), m = mode.current;
    // The field to type in stands where the doc has its shape, so that shape is drawn there too.
    if (m.kind === "editingText") g.from.delete(m.id);
    if (!g.picked) {
      g.picked = true;
      for (const [id, from] of g.from) if (!passes(layout.bounds(id), from)) g.from.delete(id);
      if (!g.from.size || g.from.size > MAX_GLIDES) { glides.current = null; return null; }
    }
    for (const [id, from] of g.from) {
      const b = layout.bounds(id);
      if (!b) continue;
      const o = glideOffset(t - g.t0, from.x - b.x, from.y - b.y);
      if (!o) { glides.current = null; return null; }
      if (Math.abs(o.dx) > 0.01 || Math.abs(o.dy) > 0.01) out.set(id, o);
    }
    return out;
  };
  const glide = (ids: readonly ShapeId[], over: readonly ShapeId[] = [], at?: ReadonlyMap<ShapeId, Pt>) => {
    if (!ids.length || reducedMotion() || !atRest(mode.current)) return;
    const layout = store.current, { doc, tree } = layout, t0 = starts(), still = glides.current?.picked ? gliding(play.current.at, true) : null, from = new Map<ShapeId, { x: number; y: number }>();
    for (const id of topLevel(tree, ids.filter((i) => doc.has(i)))) {
      const b = layout.bounds(id), o = still?.get(id);
      const hand = at?.get(id);
      if (hand) from.set(id, hand);
      else if (b && !isConnector(doc.get(id))) from.set(id, { x: b.x + (o?.dx ?? 0), y: b.y + (o?.dy ?? 0) });
    }
    glides.current = from.size ? { t0, from, over: new Set(over.flatMap((id) => [id, ...descendants(tree, id)])) } : null;
    if (!from.size) return;
    invalidate();
    tellGlide(GLIDE_MS);
  };
  // A branch folded away, or a shape hidden from Layers, stays in the doc: it fades from where it stands, and settles in as it comes back.
  const sight = (write: () => boolean): boolean => {
    const was = store.current.hidden;
    if (!write()) return false;
    const { doc, hidden } = store.current, gone = [...hidden].filter((id) => !was.has(id)), back = [...was].filter((id) => !hidden.has(id) && doc.has(id));
    if (reducedMotion() || gone.length + back.length > MAX_GHOSTS) return true;
    const shapes = gone.length ? pictures(gone, was) : [];
    if (shapes.length) departures.current.push({ t0: starts(), shapes });
    for (const id of back) if (isConnector(doc.get(id))) grow(id); else arrive(id);
    invalidate();
    return true;
  };
  // Connectors I just drew, and when: each line grows from its start to its end. The dashed line shown while drawing
  // it (the last one painted) stays under it and fades as it grows, so the line never pulls back to its start.
  const grows = useRef(new Map<ShapeId, { t0: number; draft: ConnectorPath | null }>());
  const lastDraft = useRef<ConnectorPath | null>(null);
  const grow = (id: ShapeId) => {
    const draft = lastDraft.current;
    lastDraft.current = null;
    if (reduced()) return;
    grows.current.set(id, { t0: starts(), draft });
    invalidate();
  };
  const lights = useRef(new Map<ShapeId, number>());
  const light = (ids: readonly ShapeId[]) => {
    if (!ids.length || reducedMotion() || frameHidden()) return;
    const t = now();
    for (const id of ids) lights.current.set(id, t);
    invalidate();
  };
  const halos = useRef<{ ids: readonly ShapeId[]; t0: number; still: boolean } | null>(null);
  const halo = (ids: readonly ShapeId[], still: boolean) => { halos.current = ids.length ? { ids: [...ids], t0: now(), still } : null; invalidate(); };
  /** The shapes haloed now (with the lit ones), and whether the halo is still fading. */
  const haloNow = (t: number, doc: Layout["doc"], lighted: ReadonlyMap<ShapeId, number> | null) => {
    const h = halos.current, a = h ? (h.still ? 1 : haloAlpha(t - h.t0)) : 0;
    if (!h || a <= 0) { halos.current = null; return { lit: lighted, easing: false }; }
    const out = new Map(lighted ?? []);
    for (const id of h.ids) if (doc.has(id)) out.set(id, Math.max(out.get(id) ?? 0, a));
    return { lit: out, easing: !h.still };
  };
  /** The shapes still lit, and how strongly. */
  const lit = (t: number, doc: Layout["doc"]) => {
    const out = new Map<ShapeId, number>();
    for (const [id, t0] of lights.current) {
      const k = (t - t0) / LIGHT_MS;
      if (!doc.has(id) || k >= 1 || reduced()) { lights.current.delete(id); continue; }
      out.set(id, 1 - Math.max(0, k) ** 2);
    }
    return out;
  };
  /** The connectors still growing, and how much of each shows; and the dashed line drawn under the first, fading. */
  const growing = (t: number, doc: Layout["doc"]) => {
    const out = new Map<ShapeId, number>();
    let under: { path: ConnectorPath; alpha: number } | null = null;
    for (const [id, g] of grows.current) {
      const k = doc.has(id) && !reduced() ? growth(t - g.t0) : null;
      if (k === null) { grows.current.delete(id); continue; }
      out.set(id, k);
      if (g.draft && !under) under = { path: g.draft, alpha: 1 - k };
    }
    return { parts: out, under };
  };
  // A shape that is new on the board and selected at the same paint is one I just made and was handed, as Duplicate
  // or Add a connected shape do: it settles in like a shape just placed. A connector grows instead (`grow`), and a
  // change that brings many at once puts them down plainly. A copy on its way out of its original is there from the start.
  const lastSeen = useRef<{ doc: Layout["doc"] | null; sel: readonly ShapeId[] }>({ doc: null, sel: [] });
  const welcome = (doc: Layout["doc"], sel: readonly ShapeId[]) => {
    const seen = lastSeen.current;
    lastSeen.current = { doc, sel };
    if (!seen.doc || seen.doc === doc || seen.sel === sel || reduced()) return;
    const was = new Set(seen.sel), fresh = sel.filter((id) => !was.has(id) && !seen.doc!.has(id) && doc.has(id) && !isConnector(doc.get(id)) && !arrivals.current.has(id) && !glides.current?.from.has(id));
    if (fresh.length > MAX_GLIDES) return;
    for (const id of fresh) arrivals.current.set(id, starts());
  };
  /** The shapes still settling in, and how far along. */
  const arriving = (t: number, doc: Layout["doc"]) => {
    const out = new Map<ShapeId, { scale: number; alpha: number }>();
    for (const [id, t0] of arrivals.current) {
      const a = doc.has(id) ? arrival(t - t0) : null;
      if (a) out.set(id, a); else arrivals.current.delete(id);
    }
    return out;
  };
  /**
   * The selection outlines still fading in, and how far along. A shape that stays selected does not fade again, and
   * while a drag, a resize or any other gesture is under way the outline shows in full: it is what the hand is moving.
   */
  const fading = (t: number, sel: readonly ShapeId[], still: boolean) => {
    const seen = selSeen.current;
    if (seen.ids !== sel) {
      const was = new Set(seen.ids), since = new Map<ShapeId, number>(), motion = !reduced();
      for (const id of sel) {
        const t0 = seen.since.get(id);
        if (t0 !== undefined) since.set(id, t0);
        // Seen first at this paint: counted from a frame ago, so the outline shows on the very first frame.
        else if (!was.has(id) && motion) since.set(id, t - 16);
      }
      selSeen.current = { ids: sel, since };
    }
    const out = new Map<ShapeId, number>();
    if (!still) { selSeen.current.since.clear(); return out; }
    for (const [id, t0] of selSeen.current.since) {
      const a = selectionFade(t - t0);
      if (a === null) selSeen.current.since.delete(id); else out.set(id, a);
    }
    return out;
  };
  // Shift held while drawing: the preview eases between the shape as dragged (0) and held square (1). Each gesture
  // starts where it is, so a press with Shift already down does not ease at all.
  const squared = useRef<{ gesture: Pt | null; to: number; from: number; t0: number }>({ gesture: null, to: 0, from: 0, t0: 0 });
  /** How far the shape being drawn is from as dragged to held square, 0..1, and whether it is still easing. */
  const squareness = (t: number, gesture: Pt, on: boolean): { k: number; easing: boolean } => {
    const q = squared.current, to = on ? 1 : 0;
    if (q.gesture !== gesture || reduced()) { squared.current = { gesture, to, from: to, t0: t }; return { k: to, easing: false }; }
    if (q.to !== to) {
      const was = constrainEase(q.from, q.to, t - q.t0) ?? q.to;
      squared.current = { gesture, to, from: was, t0: t };
    }
    const cur = squared.current, k = constrainEase(cur.from, cur.to, t - cur.t0);
    return k === null ? { k: cur.to, easing: false } : { k, easing: true };
  };
  /** The draft of a box or a new connector in flight, eased toward held square; and the size to show beside the pointer, if any. */
  const drafting = (t: number, m: Mode, zoom: number) => {
    if (m.kind === "drawing") {
      const { k, easing } = squareness(t, m.from, !!m.square);
      const shown = rectFrom(m.from, between(m.to, squareTo(m.from, m.to), k)), end = rectFrom(m.from, drawnTo(m));
      // A press that has not gone past a click shows no size: it places a shape of the default size instead.
      const dragged = Math.max(Math.abs(m.to.x - m.from.x), Math.abs(m.to.y - m.from.y)) * zoom >= CLICK_SLOP;
      return { draft: { kind: m.shape, rect: shown }, tip: null, easing, readout: dragged ? { text: sizeText(end.w, end.h), at: m.to } : null };
    }
    if (m.kind === "connecting" && m.id === null && "at" in m.tip) {
      const { k, easing } = squareness(t, m.start, !!m.square), raw = m.tip.at, end = m.square ? angleTo(m.start, raw) : raw;
      const loose = !!m.fixed && "at" in m.fixed, dragged = Math.max(Math.abs(raw.x - m.start.x), Math.abs(raw.y - m.start.y)) * zoom >= CLICK_SLOP;
      // The size of a line from a point: how far across and down it goes. From a shape it starts at that shape's edge, so none is shown.
      return { draft: null, tip: { at: between(raw, angleTo(m.start, raw), k) } as Tip, easing, readout: loose && dragged ? { text: sizeText(end.x - m.start.x, end.y - m.start.y), at: raw } : null };
    }
    if (m.kind === "resizing") {
      // Shift held while resizing: the box eases between as dragged and with the shape's proportions kept.
      const { k, easing } = squareness(t, m.from, !!m.keep || !!m.group?.keep), free = m.free ?? m.rect;
      const resized = easing ? betweenRects(free, keptBox({ ...m, free }), k) : null;
      const changed = m.rect.w !== m.start.w || m.rect.h !== m.start.h;
      return { draft: null, tip: null, easing, resized, readout: m.free && changed ? { text: sizeText(m.rect.w, m.rect.h), at: m.at ?? m.from } : null };
    }
    squared.current.gesture = null;
    if (m.kind === "turning") return { draft: null, tip: null, easing: false, readout: m.rot !== m.start ? { text: turnLabel(m.rot), at: m.at ?? m.from } : null };
    return { draft: null, tip: null, easing: false, readout: null };
  };
  /**
   * How the resize handles look: the one under the pointer grows (and the one it left shrinks back), and while one is
   * dragged it stays grown and the rest fade. With reduced motion a handle is grown or not, at once.
   */
  const handleLook = (t: number, m: Mode): { look: NonNullable<Scene["handleLook"]> | null; easing: boolean } => {
    const active = m.kind === "resizing" ? m.handle : null, hv = hoverOf(mode), still = reduced();
    const grow: Partial<Record<Handle, number>> = {};
    let easing = false;
    if (hv?.on) {
      const k = still ? null : handleGrow(t - hv.onSince, true);
      grow[hv.on] = k ?? HANDLE_HOVER_SCALE;
      easing ||= k !== null;
    }
    if (hv?.off && hv.off !== hv.on && !still) {
      const k = handleGrow(t - hv.offSince, false);
      if (k !== null) { grow[hv.off] = k; easing = true; }
    }
    return { look: active || hv?.on || easing ? { grow, active } : null, easing };
  };
  // The dashed box around several selected shapes: when the selection changes it eases from where it was drawn to
  // where it goes, instead of jumping. A drag or a resize moves it with the hand.
  const groupSeen = useRef<{ sel: readonly ShapeId[]; from: Rect | null; t0: number; shown: Rect | null }>({ sel: [], from: null, t0: 0, shown: null });
  const groupBoxNow = (t: number, sel: readonly ShapeId[], placed: ReadonlyMap<ShapeId, Placed>, idle: boolean): { box: Rect | null; easing: boolean } => {
    const target = selectionBounds(store.current, placed, sel), seen = groupSeen.current;
    if (seen.sel !== sel) {
      // Only a box that was already showing moves; one that appears fades in with the outlines.
      groupSeen.current = { sel, from: seen.shown && target && !reduced() ? seen.shown : null, t0: t, shown: seen.shown };
    }
    const cur = groupSeen.current, k = cur.from && idle ? selectionBoxEase(t - cur.t0) : null;
    if (k === null) cur.from = null;
    const box = target && cur.from && k !== null ? betweenRects(cur.from, target, k) : target;
    cur.shown = box;
    return { box, easing: k !== null };
  };
  // The size shown while drawing: the last one, and when the drag let go of it, so it fades instead of vanishing.
  // Drawn by a finger, it sits above the finger instead of under it.
  const lastReadout = useRef<{ text: string; at: Pt; finger?: boolean; since: number | null } | null>(null);
  const readoutNow = (t: number, live: { text: string; at: Pt } | null, m: Mode): { text: string; at: Pt; finger?: boolean; alpha?: number } | null => {
    // Not in print, and not with reduced motion once let go: it goes at once.
    const print = printing();
    if (live && !print) {
      const shown = fingerOf(mode) ? { ...live, finger: true } : live;
      lastReadout.current = { ...shown, since: null };
      return shown;
    }
    const last = lastReadout.current;
    if (!last || print || reduced() || (m.kind !== "idle" && m.kind !== "editingText")) { lastReadout.current = null; return null; }
    if (last.since === null) last.since = t;
    const alpha = readoutFade(t - last.since);
    if (alpha === null) { lastReadout.current = null; return null; }
    return { text: last.text, at: last.at, ...(last.finger ? { finger: true } : {}), alpha };
  };
  // Shapes in hand lift off the board on a deeper shadow, and settle back down once let go; a sticky in hand also leans
  // a little with the way it is pulled, like paper, and comes upright as the hand slows. Not with reduced motion: there
  // a shape in hand is lifted at once, with no lean.
  const liftSeen = useRef<{ ids: readonly ShapeId[]; up: boolean; t0: number } | null>(null);
  const swaySeen = useRef<{ angle: number; dx: number; t: number; speed: number } | null>(null);
  const liftNow = (t: number, m: Mode, doc: Doc): { lift: Map<ShapeId, number> | null; sway: number; easing: boolean } => {
    const holding = m.kind === "dragging" && m.moved && !m.copy ? m.ids : null, still = reduced();
    let cur = liftSeen.current;
    if (holding) {
      if (!cur?.up) cur = liftSeen.current = { ids: holding, up: true, t0: still ? -Infinity : t };
      else cur.ids = holding;
    } else if (cur?.up) cur = liftSeen.current = { ids: cur.ids, up: false, t0: still ? -Infinity : t };
    if (!cur) { swaySeen.current = null; return { lift: null, sway: 0, easing: false }; }
    const k = liftEase(t - cur.t0, cur.up);
    if (!cur.up && k === null) { liftSeen.current = null; swaySeen.current = null; return { lift: null, sway: 0, easing: false }; }
    const level = k ?? 1, lift = new Map<ShapeId, number>();
    for (const id of cur.ids) if (doc.has(id)) lift.set(id, level);
    // The lean follows the hand's sideways speed on screen, smoothed, and settles to upright once the hand stops.
    let angle = 0, swaying = false;
    if (!still) {
      const sw = swaySeen.current, dx = holding && m.kind === "dragging" ? m.dx * shown().zoom : sw?.dx ?? 0;
      if (!sw) swaySeen.current = { angle: 0, dx, t, speed: 0 };
      else {
        const dt = Math.min(64, t - sw.t), raw = dt > 0 ? (dx - sw.dx) / dt : 0;
        sw.speed = dt > 0 ? raw + (sw.speed - raw) * Math.exp(-dt / SWAY_SETTLE_MS) : sw.speed;
        sw.angle = sway(sw.angle, holding ? sw.speed : 0, dt);
        sw.dx = dx; sw.t = t;
        angle = sw.angle;
        swaying = Math.abs(angle) > 0.0005;
      }
    }
    return { lift, sway: angle, easing: k !== null || swaying };
  };
  // Follow the flow (Labs): the flow is worked out again only when the doc or the selection changes; it ripples out from
  // the selection a step at a time, then its dots travel for a few seconds and come to rest, so an idle board goes quiet.
  const flowSeen = useRef<{ doc: Doc; sel: readonly ShapeId[]; flow: Flow; t0: number } | null>(null);
  const flowNow = (t: number, m: Mode, doc: Doc): { look: FlowLook | null; easing: boolean } => {
    const sel = selRef.current;
    if (!host.flowRef?.current || !sel.length || (m.kind !== "idle" && m.kind !== "editingText")) { flowSeen.current = null; return { look: null, easing: false }; }
    let seen = flowSeen.current;
    if (!seen || seen.sel !== sel) {
      const flow = followFlow(doc, sel), said = flowSummary(flow);
      seen = flowSeen.current = { doc, sel, flow, t0: t };
      if (said) host.sayFlow?.(said);
    } else if (seen.doc !== doc) {
      seen.flow = followFlow(doc, sel); seen.doc = doc;
    }
    const { flow } = seen;
    if (!flow.out.size && !flow.in.size) return { look: null, easing: false };
    const still = reduced(), age = t - seen.t0;
    const reach = still ? Infinity : age / FLOW_STEP_MS, running = !still && age < FLOW_RUN_MS;
    // At rest the dots sit halfway between where they set off and the next gap.
    const phase = still ? 0.5 : (Math.min(age, FLOW_RUN_MS) / FLOW_TRAVEL_MS) % 1;
    const hush = hushAt(age, still);
    // Keep painting until a frame has drawn the board at full strength again, so no faint hush is left behind.
    return { look: { out: flow.out, in: flow.in, steps: flow.steps, phase, reach, ...(hush > 0 ? { hush } : {}) }, easing: running || hush > 0 };
  };
  // The lit grid: where your pointer is over the board (screen pixels, and when it last moved), and the lights as drawn
  // last frame, each chasing where it should be.
  const aim = useRef<{ x: number; y: number; at: number; over: boolean } | null>(null);
  const lamps = useRef(new Map<string, { x: number; y: number; r: number; strength: number; colour: string }>());
  const lampsAt = useRef(0);
  // Loops (Labs): which lines go back, worked out once for each doc (the walk reads every connector).
  const loopsSeen = useRef<{ doc: Doc; backs: ReadonlySet<ShapeId>; beside: Layout["beside"] } | null>(null);
  const loopsNow = (layout: Layout): ReadonlySet<ShapeId> | null => {
    if (!host.loopsRef?.current) { loopsSeen.current = null; layout.beside = null; return null; }
    const seen = loopsSeen.current;
    if (seen && seen.doc === layout.doc) { layout.beside = seen.beside; return seen.backs; }
    const backs = loopBacks(layout.doc, (id) => layout.bounds(id));
    layout.beside = null;
    layout.beside = backsOver(layout.doc, backs, (id) => layout.path(id), (id) => layout.bounds(id));
    loopsSeen.current = { doc: layout.doc, backs, beside: layout.beside };
    return backs;
  };
  // Frame tallies (Labs): what each frame holds, counted once for each doc, and when each count last changed, so it pulses.
  const talliesSeen = useRef<{ doc: Doc; tallies: Map<ShapeId, Tally>; staticShown: Map<ShapeId, ShownTally> } | null>(null);
  const talliesChanged = useRef(new Map<ShapeId, number>());
  const talliesNow = (t: number, layout: Layout): { list: Map<ShapeId, ShownTally> | null; easing: boolean } => {
    const changed = talliesChanged.current;
    if (!host.talliesRef?.current) { talliesSeen.current = null; changed.clear(); return { list: null, easing: false }; }
    const seen = talliesSeen.current;
    let tallies = seen?.tallies;
    let staticShown = seen?.staticShown;
    if (!seen || seen.doc !== layout.doc) {
      const next = talliesOf(layout.doc);
      // A count that moved pulses; the first count after the switch is turned on does not (nothing changed yet).
      if (seen && !reduced()) {
        for (const [id, n] of next) if (seen.tallies.get(id)?.total !== n.total) changed.set(id, t);
      }
      staticShown = new Map<ShapeId, ShownTally>();
      for (const [id, n] of next) staticShown.set(id, { ...n, pulse: 0 });
      talliesSeen.current = { doc: layout.doc, tallies: next, staticShown };
      tallies = next;
    }
    if (changed.size === 0 && staticShown) return { list: staticShown, easing: false };
    const list = new Map<ShapeId, ShownTally>();
    let easing = false;
    for (const [id, n] of tallies ?? []) {
      const since = changed.get(id), pulse = since === undefined ? 0 : tallyPulse(t - since);
      if (pulse > 0) easing = true; else if (since !== undefined && t - since >= 0) changed.delete(id);
      list.set(id, { ...n, pulse });
    }
    return { list, easing };
  };
  // How far the checklists in each frame are, counted once for each doc (O(1) when the board has no checklists).
  const emptyChecked = useRef(new Map<ShapeId, Checked>());
  const checkedSeen = useRef<{ doc: Doc; checked: Map<ShapeId, Checked> } | null>(null);
  const checkedNow = (layout: Layout) => {
    if (!layout.hasChecklists) return emptyChecked.current;
    if (checkedSeen.current?.doc !== layout.doc) checkedSeen.current = { doc: layout.doc, checked: checkedIn(layout.doc) };
    return checkedSeen.current.checked;
  };
  // Side dots (Labs): which dots show while a line is in hand, and when each taken one was taken, so it grows in.
  const portsTaken = useRef(new Map<string, number>());
  const portsNow = (t: number, m: Mode, layout: Layout, zoom: number): { list: (PortMark & { on: number })[] | null; easing: boolean } => {
    const taken = portsTaken.current;
    if (!host.portsRef?.current || m.kind !== "connecting") { taken.clear(); return { list: null, easing: false }; }
    const at = m.at ?? ("at" in m.tip ? m.tip.at : m.start);
    const aimed = "shape" in m.tip ? m.tip : null, fixed = m.fixed && "shape" in m.fixed ? m.fixed : null;
    const marks = portMarks(layout, at, zoom, aimed, fixed), still = reduced();
    let easing = false;
    const keep = new Set<string>();
    const list = marks.map((p) => {
      if (!p.taken) return { ...p, on: 0 };
      keep.add(p.key);
      const since = taken.get(p.key) ?? t;
      taken.set(p.key, since);
      const e = still ? null : liftEase(t - since, true);
      if (e !== null) easing = true;
      return { ...p, on: e ?? 1 };
    });
    for (const key of [...taken.keys()]) if (!keep.has(key)) taken.delete(key);
    return { list, easing };
  };

  const lanternNow = (t: number, m: Mode, layout: Layout, placed: ReadonlyMap<ShapeId, Placed>, pal: Palette): { list: Lantern[] | null; easing: boolean } => {
    const lit = lamps.current;
    if (!host.lanternRef?.current) { lit.clear(); return { list: null, easing: false }; }
    const still = reduced(), dt = still ? Infinity : Math.min(100, t - lampsAt.current);
    lampsAt.current = t;
    const vp = shown(), z = vp.zoom, want = new Map<string, { x: number; y: number; r: number; colour: string }>();
    const a = aim.current;
    if (a?.over && t - a.at < LANTERN_IDLE_MS) want.set("you", { x: a.x, y: a.y, r: m.kind === "dragging" && m.moved ? LANTERN_REACH * LANTERN_CARRY : LANTERN_REACH, colour: pal.accent });
    for (const p of peers()) {
      if (want.size >= LANTERN_MAX) break;
      const colour = pal.peers[p.hue % 8] ?? pal.accent, c = p.cursor;
      if (c && Number.isFinite(c.x) && Number.isFinite(c.y)) {
        want.set(`peer:${p.id}`, { x: ((c.x ?? 0) - vp.x) * z, y: ((c.y ?? 0) - vp.y) * z, r: LANTERN_REACH * 0.8, colour });
        continue;
      }
      const sel = (p.selection ?? []).filter((id): id is ShapeId => layout.doc.has(id as ShapeId));
      const b = sel.length ? selectionBounds(layout, placed, sel) : null;
      if (!b) continue;
      const r = Math.min(LANTERN_PEER_MAX, (Math.hypot(b.w, b.h) / 2) * z + LANTERN_PEER_MARGIN);
      want.set(`peer:${p.id}`, { x: (b.x + b.w / 2 - vp.x) * z, y: (b.y + b.h / 2 - vp.y) * z, r, colour });
    }
    let easing = false;
    for (const [key, w] of want) {
      const was = lit.get(key);
      if (!was) { lit.set(key, { x: w.x, y: w.y, r: w.r, colour: w.colour, strength: still ? 1 : fadeToward(0, true, dt) }); easing ||= !still; continue; }
      was.x = chase(was.x, w.x, dt); was.y = chase(was.y, w.y, dt); was.r = chase(was.r, w.r, dt); was.colour = w.colour;
      was.strength = fadeToward(was.strength, true, dt);
      easing ||= was.strength < 1 || Math.abs(was.x - w.x) > 0.3 || Math.abs(was.y - w.y) > 0.3 || Math.abs(was.r - w.r) > 0.3;
    }
    for (const [key, was] of lit) {
      if (want.has(key)) continue;
      was.strength = still ? 0 : fadeToward(was.strength, false, dt);
      if (was.strength <= 0) lit.delete(key); else easing = true;
    }
    const top = (key: string) => (key === "you" ? 1 : LANTERN_PEER_STRENGTH);
    const list = [...lit].map(([key, l]) => ({ x: l.x, y: l.y, r: l.r, colour: l.colour, strength: l.strength * top(key) }));
    return { list: list.length ? list : null, easing };
  };
  const paint = () => {
    frameReq.current = 0;
    if (parked.current) { clearTimeout(parked.current); parked.current = undefined; }
    if (!dirty.current) return;
    dirty.current = false;
    motionNow.current = reducedMotion();
    try { paintFrame(); } finally { motionNow.current = null; }
  };
  const paintFrame = () => {
    const canvas = canvasRef.current, stage = stageRef.current;
    if (!canvas || !stage) return;
    const w = stage.clientWidth, h = stage.clientHeight, dpr = window.devicePixelRatio || 1;
    const bw = Math.max(1, Math.round(w * dpr)), bh = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
    const g = canvas.getContext("2d");
    if (!g) return;
    palette.current ??= readPalette(stage);
    const m = mode.current, layout = store.current, { doc } = layout, t = now(), at = playNow(t), glidingNow = gliding(at, atRest(m));
    const inFlight = drafting(t, m, shown().zoom), readout = readoutNow(t, inFlight.readout, m);
    const fit = m.kind === "editingText" ? shownHeight(m.id, t) : null, tall = fit && m.kind === "editingText" ? { id: m.id, h: fit.h, up: fit.up } : null;
    // A shape that grows from its middle has its field at its new size at once (BoardView.tsx editorStyle): the words stand still.
    if (tall && tall.up === undefined) sizeEditor(tall.id, tall.h * shown().zoom);
    const stacks = stacksNow(t, m);
    const placed = glidingNow?.size || inFlight.resized || tall ? placedWith(glidingNow ?? undefined, inFlight.resized, tall) : moved();
    placePins(placed);
    welcome(doc, selRef.current);
    const grown = growing(at, doc), growingNow = grown.parts, settling = arriving(at, doc), fadingIn = fading(t, selRef.current, m.kind === "idle" || m.kind === "editingText");
    // Alt held while dragging (leaveCopy.ts): the shapes stay, and the copy in hand is drawn over the board.
    const copying = m.kind === "dragging" && m.moved && !!m.copy, inHand = copying ? copyInHand(layout, m.ids, m.dx, m.dy) : [];
    const gone = ghosts(at, doc), guides = guidesNow(t, m.kind === "idle");
    const look = handleLook(t, m), picked = copying ? [] : selRef.current, group = groupBoxNow(t, picked, placed, m.kind === "idle" || m.kind === "editingText");
    const held = liftNow(t, m, doc), flat = printing(), flowing = flat ? { look: null, easing: false } : flowNow(t, m, doc);
    const lighted = flat ? null : lit(t, doc), haloed = flat ? { lit: null, easing: false } : haloNow(t, doc, lighted);
    const lighting = flat ? { list: null, easing: false } : lanternNow(t, m, layout, placed, palette.current);
    const docking = flat ? { list: null, easing: false } : portsNow(t, m, layout, shown().zoom);
    const looping = flat ? null : loopsNow(layout);
    const checking = flat ? undefined : checkedNow(layout);
    const counting = flat ? { list: null, easing: false } : talliesNow(t, layout);
    // Turn (Labs): a small curved arrow at the corner whose turning zone the pointer is in.
    const turnHint = ((): Scene["turnHint"] => {
      const hot = host.turnHot?.current, sel = selRef.current;
      if (flat || !host.turnRef?.current || !hot || m.kind !== "idle" || sel.length !== 1 || sel[0] !== hot.id) return undefined;
      const s = layout.doc.get(hot.id), tm = layout.transform(hot.id);
      if (!isBox(s) || !tm) return undefined;
      const at = cornerPoint(s.w, s.h, tm, hot.corner), mid = cornerPoint(s.w, s.h, tm, "nw"), far = cornerPoint(s.w, s.h, tm, "se");
      const c = { x: (mid.x + far.x) / 2, y: (mid.y + far.y) / 2 }, d = Math.hypot(at.x - c.x, at.y - c.y) || 1;
      return { at, out: { x: (at.x - c.x) / d, y: (at.y - c.y) / d } };
    })();
    // Borrow a look (Labs): a dashed ring round the shape lending its look.
    const lender = !flat && host.borrowRef?.current && m.kind === "idle" ? host.borrowHot?.current ?? null : null;
    const lendBox = lender && layout.doc.has(lender) ? layout.bounds(lender) : undefined;
    // Measure spacing (Labs): the spaces round the selection while Alt is held.
    const measuring = !flat && host.measureRef?.current && m.kind === "idle" && host.measureHot?.current ? measure(layout, selRef.current, host.measureHot.current.over) : null;
    // Focus a frame (Labs): the rest of the board fades out, or back in once focus ends.
    const fl = flat ? null : host.focusLook?.current ?? null, inFocus = (fl?.ids ?? (fl ? [fl.id] : [])).filter((id) => layout.doc.has(id)), focusAt = fl && inFocus.length ? focusAmount(fl, t, reduced()) : 0;
    if (fl?.leaving && focusAt <= 0 && host.focusLook) host.focusLook.current = null;
    const focusing = fl && focusAt > 0 ? { keep: inFocus.length === 1 ? focusKeep(layout.tree, inFocus[0]) : new Set(inFocus.flatMap((id) => [...focusKeep(layout.tree, id)])), alpha: focusAlpha(focusAt) } : null;
    const focusEasing = !!fl && t - fl.since < FOCUS_MS && !reduced();
    // Find on the board (Labs): the shapes that do not match step back, and each match is ringed, the one in view most.
    const fd = flat ? null : host.findLook?.current ?? null, findAt = fd ? findAmount(fd.since, t, fd.leaving, reduced()) : 0;
    if (fd?.leaving && findAt <= 0 && host.findLook) host.findLook.current = null;
    const finding = fd && findAt > 0 ? { keep: fd.matches, alpha: 1 - (1 - FIND_DIM) * findAt } : null;
    const findEasing = !!fd && !reduced() && t - fd.since < FIND_MS;
    const ringed = finding && fd ? findRings(haloed.lit, fd, findAt) : haloed.lit;
    const sprouting = flat || !host.sproutRef?.current || m.kind !== "idle" || roomRef.current?.readOnly ? null : sproutFor(layout, selRef.current, shown().zoom);
    const sproutHot = sprouting && host.sproutHot?.current && sprouting.buttons.some((b) => b.dir === host.sproutHot?.current) ? host.sproutHot.current : null;
    // A thing in hand over a timeline: its columns and its date, which then stands in for its size.
    const sized = m.kind === "resizing" && !m.group && stackOf(doc.get(m.id)) ? placed.get(m.id)?.shape as BoxShape | undefined : undefined;
    const aim = flat ? null : aimNow(layout, m, localRect, todayKey());
    if (aim) lastReadout.current = null;
    const drafted = m.kind === "connecting" && !m.id ? draftLine(m.fixed, inFlight.tip ?? m.tip) : null;
    // Kept for `grow`, which comes as the gesture lets go, before the next paint; any other paint forgets it.
    lastDraft.current = drafted;
    const scene: Scene = {
      // The outline belongs to what the hand moves; while that is a copy, the shapes left behind go without.
      layout, moved: placed, selection: picked, things: host.thingsRef?.current ?? null,
      peers: peers().map((p) => ({ hue: p.hue, name: p.name, selection: (p.selection ?? []).filter((id): id is ShapeId => doc.has(id as ShapeId)), cell: liveCell(p) })),
      marquee: m.kind === "selecting" ? rectFrom(m.from, m.to) : null,
      draft: inFlight.draft,
      link: m.kind === "connecting" ? { path: drafted, over: "shape" in m.tip ? m.tip.shape : null, look: m.id ? {} : newLineFields() }
        // A dragged mind map node: the node it would hang from if let go here.
        : m.kind === "dragging" && m.moved && !copying ? { path: null, over: host.mindOver(m.ids, { x: m.from.x + m.dx, y: m.from.y + m.dy }) }
        // A connector just drawn: the dashed line it was drawn with, fading as the connector grows over it.
        : grown.under ? { path: grown.under.path, over: null, alpha: grown.under.alpha, look: newLineFields() } : null,
      editing: m.kind === "editingText" ? m.id : null,
      handles: !roomRef.current?.readOnly && m.kind !== "dragging" && !(picked.length === 1 && (isLocked(doc.get(picked[0])) || copyAt(store.current, picked[0]) !== null || host.inTable?.() === picked[0])),
      groupHandles: picked.length > 1 && (m.kind === "resizing" ? !!m.group : m.kind !== "editingText" && !!groupNow(layout, picked)),
      // Over a stack it is the place that waits which says where it goes.
      guides: stacks.slots.length ? [] : guides.guides,
      ...(stacks.slots.length ? { slots: stacks.slots } : {}),
      strokes: [...peers().flatMap((p) => peerStroke(p, (id) => doc.has(id)) ?? []), ...(host.inkLook?.current.mine ? [host.inkLook.current.mine] : [])],
      rubbed: host.inkLook?.current.rubbed ?? null,
      grid: !host.plain?.(),
      crisp: true,
      ...(flat ? {} : { depth: true }),
      ...(flowing.look ? { flow: flowing.look } : {}),
      ...(lighting.list ? { lanterns: lighting.list } : {}),
      ...(docking.list?.length ? { ports: docking.list } : {}),
      ...(looping?.size ? { loops: looping } : {}),
      ...(counting.list?.size ? { tallies: counting.list } : {}),
      ...(checking?.size ? { checked: checking } : {}),
      ...(host.markedRef?.current.size ? { marked: host.markedRef.current } : {}),
      ...(turnHint ? { turnHint } : {}),
      ...(lendBox ? { lender: lendBox } : {}),
      ...(measuring?.guides.length ? { measure: measuring.guides } : {}),
      ...(finding ? { focus: finding } : focusing ? { focus: focusing } : {}),
      ...(!flat && host.votes?.current?.length ? { votes: host.votes.current } : {}),
      ...(sprouting ? { sprout: { buttons: sprouting.buttons, hot: sproutHot, ghost: sproutHot ? sproutGhost(layout, sprouting.from, sproutHot) : null } } : {}),
      // Over a stack what is in hand is in front of it, whatever was made first.
      ...(stacks.slots.length && m.kind === "dragging" ? { over: new Set(m.ids.flatMap((id) => [id, ...descendants(layout.tree, id)])) } : glides.current?.over.size ? { over: glides.current.over } : {}),
      ...(held.lift?.size && !flat ? { lift: held.lift, ...(held.sway ? { sway: held.sway } : {}) } : {}),
      ...(guides.alpha !== undefined ? { guideAlpha: guides.alpha } : {}),
      ...(gone.length || inHand.length ? { leaving: [...gone, ...inHand] } : {}),
      ...(settling.size ? { arriving: settling } : {}),
      ...(ringed?.size ? { lit: ringed } : {}),
      ...(fadingIn.size ? { selectionAlpha: fadingIn } : {}),
      ...(growingNow.size ? { growing: growingNow } : {}),
      // A stack says the size it comes to, which is not always the one in the hand.
      ...(aim ? { aim } : readout ? { readout: m.kind === "resizing" && sized ? { ...readout, text: sizeText(sized.w, sized.h) } : readout } : {}),
      ...(look.look ? { handleLook: look.look } : {}),
      ...(group.box ? { groupBox: group.box } : {}),
      ...(!flat && m.kind === "idle" && shapeUnder(mode) && !host.plain?.() ? { under: shapeUnder(mode) } : {}),
    };
    const pages = host.pagesRef?.current?.() ?? null;
    if (pages) scene.pages = pages;
    if (frameHidden()) {
      vpCache.current?.dispose();
      draw(g, scene, shown(), { w, h, dpr }, palette.current);
    } else {
      (vpCache.current ??= new ViewportCache()).render(g, scene, shown(), { w, h, dpr }, palette.current);
    }
    host.afterPaint?.();
    play.current.going = settling.size > 0 || gone.length > 0 || !!glidingNow || growingNow.size > 0;
    // Still under way: paint again at the next frame. Once all of it has finished, no more frames are asked for.
    if (pages?.moving || settling.size || lighted?.size || haloed.easing || fadingIn.size || gone.length || guides.alpha !== undefined || glidingNow || growingNow.size || inFlight.easing || readout?.alpha !== undefined || look.easing || group.easing || fit?.easing || held.easing || flowing.easing || lighting.easing || docking.easing || counting.easing || focusEasing || findEasing || stacks.easing) invalidate();
  };
  const vpCache = useRef<ViewportCache | null>(null);
  // The frame runs the latest render's paint, whichever render asked for it.
  const paintRef = useRef(paint);
  paintRef.current = paint;
  // A board nobody can see (another tab, the spare the shell keeps ready) hears every change made in the one that is open, and both
  // draw on one thread. It waits until the changes stop, so it never costs the open board a frame. Shown again, its document
  // loses the mark that says it is hidden, and the observer below asks for a frame at once.
  const parked = useRef<ReturnType<typeof setTimeout>>();
  const invalidate = () => {
    dirty.current = true;
    if (frameReq.current) return;
    if (!frameHidden()) { frameReq.current = raf(() => paintRef.current()); return; }
    if (parked.current) clearTimeout(parked.current);
    parked.current = setTimeout(() => { parked.current = undefined; paintRef.current(); }, PARKED_MS);
  };
  /** Paint now, instead of at the next frame (which is no longer asked for). */
  const paintNow = () => {
    if (frameReq.current) { unraf(frameReq.current); frameReq.current = 0; }
    dirty.current = true;
    paintRef.current();
  };

  // A marker just rendered is placed before it is shown, not on the next paint.
  useLayoutEffect(() => placePins(moved()), host.deps);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const clearRect = () => { canvasRect.current = null; };
    // A new stage size (a side panel opening or closing, the window resized) is painted in the same frame: the canvas is
    // sized by CSS, so waiting for the next frame would show the old picture stretched to the new size for a frame.
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => { clearRect(); paintNow(); }) : null;
    ro?.observe(stage);
    window.addEventListener("resize", clearRect);
    const offScale = onDisplayScale(() => { clearRect(); paintNow(); });
    window.addEventListener("scroll", clearRect, true);
    // The theme lives in classes and attributes on <html>: read its colours again when they change.
    const mo = new MutationObserver(() => { palette.current = null; invalidate(); });
    mo.observe(document.documentElement, { attributes: true });
    const offGrow = onGrow(invalidate);
    // The kept picture of the board shows the colour that stood in for it, and nothing in the doc says that has changed.
    const offPicture = onPicture(() => { vpCache.current?.forget(); invalidate(); });
    invalidate();
    return () => {
      offGrow(); offPicture();
      ro?.disconnect();
      offScale();
      mo.disconnect();
      window.removeEventListener("resize", clearRect);
      window.removeEventListener("scroll", clearRect, true);
      // A frame still waiting would paint a board that is gone.
      if (parked.current) { clearTimeout(parked.current); parked.current = undefined; }
      if (frameReq.current) { unraf(frameReq.current); frameReq.current = 0; }
      vpCache.current?.dispose();
    };
  }, []);

  // The lit grid follows a mouse or pen over the board (a finger has no hover to follow), and dims a little after it
  // rests: one more paint then, as nothing else would ask for it.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    let rest: ReturnType<typeof setTimeout> | null = null;
    const onMove = (e: PointerEvent) => {
      if (!host.lanternRef?.current) { aim.current = null; return; }
      if (e.pointerType === "touch") { aim.current = null; invalidate(); return; }
      const b = el.getBoundingClientRect();
      aim.current = { x: e.clientX - b.left, y: e.clientY - b.top, at: now(), over: true };
      if (rest !== null) clearTimeout(rest);
      rest = setTimeout(() => { rest = null; invalidate(); }, LANTERN_IDLE_MS + LANTERN_FADE_MS / 4);
      invalidate();
    };
    const onLeave = () => { if (aim.current) { aim.current = { ...aim.current, over: false }; invalidate(); } };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", onLeave);
    return () => {
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
      if (rest !== null) clearTimeout(rest);
    };
  }, []);

  return { invalidate, arrive, leave, rejoin, sight, glide, grow, light, halo, moved, peers, localRect, pinsRef, placePins };
}
