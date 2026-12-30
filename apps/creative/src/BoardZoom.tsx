// Zoom and board map (Labs, boardMap.ts): a session's board as one plane you can zoom and pan, with a small map.
//
// With the lab off (or on a narrow window, where one lane shows at a time) this draws its children and nothing else.
// With it on, the lanes stop scrolling one by one: the whole board is one tall plane inside a scrolling view. Pinch, or
// Ctrl/⌘ and scroll, zooms at the pointer; a drag on any empty part of the board pans it, and a quick drag throws it;
// a double click on empty board shows the whole board, or goes back to 100% where you clicked. The keys − + 0 and
// Shift+1 zoom out, in, to 100% and to fit (outside a field). Zooming is a transform on the board, so the cards keep
// their size in the page and every press, drag and key on them works as it does without the lab.
//
// The map in the corner shows while some of the board is out of view: the lanes, the cards, the part on screen, a face
// for each person here looking at a card, and a soft glow where things have just happened (cards added, edited,
// moved, voted on or labelled, and cards people are looking at). Pressing or dragging on the map moves the view;
// pressing a face flies there and rings that person's card in their colour; "Busiest" flies to the warmest spot. Long
// trips rise a little in the middle, as a map does, so the board passes under you. Reduced motion jumps.
import type { ComponentChildren, JSX } from "preact";
import { memo } from "preact/compat";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, IconButton, peerHue, peerShape, reducedMotion, springAnimator, SPRINGS, useLiveSession, type SpringAnimator } from "@mini/kit";
import { mini, type LiveSession } from "@mini/sdk";
import {
  arriveZoom, arrivedSaid, beyondView, boardMapLab, busiest, clampCentre, clampZoom, flyRise, flyZoom, fitZoom, fromMap, lookingAt, mapScale,
  peopleOnBoard, stepZoom, trackHeat, warmthOf, zoomSaid, zoomText, HEAT_FLOOR, type HeatMark, type MapPerson, type Rect, type Size, type Spot,
} from "./boardMap";
import type { Board } from "./model";
import "./BoardZoom.css";
import { onDevice } from "./kept";

/** Creative's `labsBoardMap` setting, followed live; off when Creative is not hosted. */
export function useBoardMapLab(): boolean {
  const [on, setOn] = useState(() => { try { return boardMapLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(boardMapLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** Whether the map shows, kept on this device. Absent means shown. */
export const MAP_KEY = "creative.boardMap";
function readMapOn(): boolean { try { return onDevice.getItem(MAP_KEY) !== "off"; } catch { return true; } }
function keepMapOn(on: boolean): void {
  try { if (on) onDevice.removeItem(MAP_KEY); else onDevice.setItem(MAP_KEY, "off"); } catch { /* this visit only */ }
}

/** The map's box in CSS pixels. */
const MAP_W = 184, MAP_H = 124;
/** What floats over the foot of the board, in CSS pixels: the zoom pill, and the map with its faces while it shows. The board can be scrolled
 *  that much further, so the last card and the field under it are never stuck behind them. */
const PILL_FOOT = 44, MAP_FOOT = MAP_H + 52;
/** A press that moves less than this is a press, not a drag (on the board and on the map). */
const SLOP = 4;
/** What a press on the board may never start a pan from: anything you can press, type in or drag. */
const NOT_PAN = "button, a, input, textarea, select, label, [contenteditable], [role=menu], [role=dialog], .card, .lane-well, .lane-starters, .lane-add, .board-zoom, .board-map";
/** Whether a key press is meant for a field, so the zoom keys leave it alone. */
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

interface Layout { w: number; h: number; lanes: Rect[]; cards: Map<string, Rect> }
interface Ping { key: number; rect: Rect; hue: number | null }

export interface BoardZoomProps {
  /** The lab is on and the window is wide enough for the lanes side by side. */
  on: boolean;
  live: LiveSession | null;
  board: Board;
  /** Say something on the session's one status line. */
  onSay: (text: string) => void;
  /** The lanes. */
  children: ComponentChildren;
}

export function BoardZoom({ on, children, ...rest }: BoardZoomProps): ComponentChildren {
  return on ? <ZoomFrame {...rest}>{children}</ZoomFrame> : children;
}

function ZoomFrame({ live, board, onSay, children }: Omit<BoardZoomProps, "on">): JSX.Element {
  const view = useRef<HTMLDivElement>(null), size = useRef<HTMLDivElement>(null), world = useRef<HTMLDivElement>(null);
  const zRef = useRef(1);
  const [z, setZ] = useState(1);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [seen, setSeen] = useState<{ view: Rect; size: Size } | null>(null);
  const [mapOn, setMapOn] = useState(readMapOn);
  const [ping, setPing] = useState<Ping | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const lastBoard = useRef<Board | null>(null);
  const zoomAnim = useRef<SpringAnimator | null>(null), flight = useRef<SpringAnimator | null>(null);
  const anchor = useRef<{ x: number; y: number } | null>(null);
  const throwFrame = useRef<number | null>(null);
  const foot = useRef(PILL_FOOT);
  const sayRef = useRef(onSay);
  sayRef.current = onSay;

  // ---- The camera: the board's scale and the view's scroll. -------------------------------------------------------
  /** Scale the board to `z` and size the scroll area to match, so the scrollbars reach exactly the board's edges. */
  const apply = useCallback((next: number) => {
    const w = world.current, s = size.current;
    if (!w || !s) return;
    const moved = zRef.current !== next;
    zRef.current = next;
    w.style.transform = `scale(${next})`;
    w.style.setProperty("--board-z", String(next));
    s.style.width = `${w.offsetWidth * next}px`;
    s.style.height = `${w.offsetHeight * next + foot.current}px`;
    // To what is drawn over the cards this is a scroll: every card is somewhere else now, so it measures them again.
    if (moved) w.querySelector(":scope > .lanes")?.dispatchEvent(new Event("scroll"));
  }, []);
  /** Zoom to `next` keeping the board point under (`x`, `y`) on screen where it is (the view's middle by default). */
  const zoomAt = useCallback((next: number, x?: number, y?: number) => {
    const v = view.current, w = world.current;
    if (!v || !w) return;
    const vr = v.getBoundingClientRect();
    const px = x ?? vr.left + v.clientWidth / 2, py = y ?? vr.top + v.clientHeight / 2;
    const before = w.getBoundingClientRect(), z0 = zRef.current || 1;
    const wx = (px - before.left) / z0, wy = (py - before.top) / z0;
    apply(next);
    const after = w.getBoundingClientRect();
    v.scrollLeft += after.left + wx * next - px;
    v.scrollTop += after.top + wy * next - py;
  }, [apply]);
  /** The board point in the middle of the view. */
  const middle = useCallback((): { x: number; y: number } => {
    const v = view.current, w = world.current;
    if (!v || !w) return { x: 0, y: 0 };
    const vr = v.getBoundingClientRect(), wr = w.getBoundingClientRect(), k = zRef.current || 1;
    return { x: (vr.left + v.clientWidth / 2 - wr.left) / k, y: (vr.top + v.clientHeight / 2 - wr.top) / k };
  }, []);
  /** Scroll so the board point (`x`, `y`) is in the middle of the view, as far as the board's edges allow. */
  const centreOn = useCallback((x: number, y: number) => {
    const v = view.current, w = world.current;
    if (!v || !w) return;
    const vr = v.getBoundingClientRect(), wr = w.getBoundingClientRect(), k = zRef.current || 1;
    v.scrollLeft += wr.left + x * k - (vr.left + v.clientWidth / 2);
    v.scrollTop += wr.top + y * k - (vr.top + v.clientHeight / 2);
  }, []);
  const stopAll = useCallback(() => {
    zoomAnim.current?.stop(); flight.current?.stop();
    if (throwFrame.current !== null) { cancelAnimationFrame(throwFrame.current); throwFrame.current = null; }
  }, []);
  /** Glide the zoom to `target`, about the pointer (or the view's middle); a new target mid-glide bends the path. */
  const zoomTo = useCallback((target: number, x?: number, y?: number, say = false) => {
    flight.current?.stop();
    const goal = clampZoom(target);
    anchor.current = x === undefined || y === undefined ? null : { x, y };
    if (!zoomAnim.current) {
      zoomAnim.current = springAnimator([zRef.current], SPRINGS.glide, ([v]) => {
        const a = anchor.current;
        zoomAt(v ?? 1, a?.x, a?.y);
      }, { tolerance: [0.0005] });
    } else if (!zoomAnim.current.moving) zoomAnim.current.jump([zRef.current]);
    zoomAnim.current.to([goal], () => { setZ(goal); if (say) sayRef.current(zoomSaid(goal)); });
    setZ(goal);
  }, [zoomAt]);
  /** Fly to the board point `to` at zoom `z1`: straight for a hop, rising a little in the middle for a long trip. */
  const flyTo = useCallback((to: { x: number; y: number }, z1: number, then?: () => void) => {
    const v = view.current;
    if (!v) return;
    stopAll();
    const z0 = zRef.current, from = middle();
    const diag = Math.hypot(v.clientWidth, v.clientHeight) / (z0 || 1);
    const rise = flyRise(Math.hypot(to.x - from.x, to.y - from.y), diag);
    flight.current = springAnimator([0], SPRINGS.gentle, ([t]) => {
      const u = t ?? 1;
      apply(flyZoom(z0, z1, u, rise));
      centreOn(from.x + (to.x - from.x) * u, from.y + (to.y - from.y) * u);
    }, { tolerance: [0.001] });
    flight.current.to([1], () => { setZ(clampZoom(z1)); then?.(); });
    setZ(clampZoom(z1));
  }, [apply, centreOn, middle, stopAll]);

  // ---- Measuring: the board's size, its lanes and cards (for the map), and the part on screen. ----------------------
  const measureFrame = useRef<number | null>(null);
  const measure = useCallback(() => {
    measureFrame.current = null;
    const w = world.current, v = view.current;
    if (!w || !v) return;
    const k = zRef.current || 1, wr = w.getBoundingClientRect();
    const rel = (el: Element): Rect => { const r = el.getBoundingClientRect(); return { x: (r.left - wr.left) / k, y: (r.top - wr.top) / k, w: r.width / k, h: r.height / k }; };
    const cards = new Map<string, Rect>();
    for (const el of w.querySelectorAll<HTMLElement>("section.lane .card[data-card]")) if (el.dataset.card) cards.set(el.dataset.card, rel(el));
    setLayout({ w: w.offsetWidth, h: w.offsetHeight, lanes: [...w.querySelectorAll("section.lane")].map(rel), cards });
    const vr = v.getBoundingClientRect();
    setSeen({ view: { x: (vr.left - wr.left) / k, y: (vr.top - wr.top) / k, w: v.clientWidth / k, h: v.clientHeight / k }, size: { w: v.clientWidth, h: v.clientHeight } });
  }, []);
  const remeasure = useCallback(() => { if (measureFrame.current === null) measureFrame.current = requestAnimationFrame(measure); }, [measure]);
  useEffect(() => () => { if (measureFrame.current !== null) cancelAnimationFrame(measureFrame.current); stopAll(); }, [stopAll]);

  // The board is as wide as the view and at least as tall down to the zoom pill, so at 100% it looks as it does without the
  // lab. Its size and the scroll area follow the view and the board's content.
  useLayoutEffect(() => {
    const v = view.current, w = world.current;
    if (!v || !w) return;
    const fitView = () => {
      w.style.setProperty("--board-vw", `${v.clientWidth}px`);
      w.style.setProperty("--board-vh", `${Math.max(0, v.clientHeight - PILL_FOOT)}px`);
      apply(zRef.current);
      remeasure();
    };
    fitView();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(() => fitView());
    ro.observe(v); ro.observe(w);
    return () => ro.disconnect();
  }, [apply, remeasure]);
  useEffect(() => {
    const w = world.current;
    if (!w || typeof MutationObserver !== "function") return;
    const mo = new MutationObserver(remeasure);
    mo.observe(w, { childList: true, subtree: true, characterData: true });
    return () => mo.disconnect();
  }, [remeasure]);
  useEffect(() => { remeasure(); }, [board, z, remeasure]);

  // ---- Heat: what changed on the board, and who is looking where. ------------------------------------------------------
  const heat = useRef(new Map<string, HeatMark>());
  const signs = useRef<Map<string, string> | null>(null);
  const [beat, setBeat] = useState(0);
  // The heat is read from the board itself, so it is in step on the render that shows the change.
  const now = Date.now();
  if (signs.current === null || board !== lastBoard.current) { signs.current = trackHeat(signs.current, board, heat.current, now); lastBoard.current = board; }
  const snap = useLiveSession(live);
  const ids = useMemo(() => { const s = new Set<string>(); for (const l of board.lanes) for (const c of l.cards) s.add(c.id); return s; }, [board]);
  const people = useMemo(() => peopleOnBoard(snap?.people ?? [], (id) => ids.has(id)), [snap, ids]);
  const warmth = useMemo(() => warmthOf(heat.current, lookingAt(people), now), [people, beat, board]);
  const busy = useMemo<Spot | null>(() => (layout ? busiest(layout.cards, warmth) : null), [layout, warmth]);
  // While anything is warm, look again every few seconds so the glow cools on the map.
  const warm = warmth.size > 0;
  useEffect(() => {
    if (!warm) return;
    const t = setInterval(() => setBeat((n) => n + 1), 4000);
    return () => clearInterval(t);
  }, [warm]);

  // ---- Going places. ------------------------------------------------------------------------------------------------
  const pingKey = useRef(0);
  const goToCard = useCallback((id: string, who: MapPerson | null) => {
    const w = world.current;
    const el = w?.querySelector<HTMLElement>(`section.lane .card[data-card="${CSS.escape(id)}"]`);
    if (!w || !el) return;
    const k = zRef.current || 1, wr = w.getBoundingClientRect(), r = el.getBoundingClientRect();
    const rect = { x: (r.left - wr.left) / k, y: (r.top - wr.top) / k, w: r.width / k, h: r.height / k };
    const text = el.querySelector(".card-text")?.textContent ?? el.textContent ?? "";
    flyTo({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }, arriveZoom(zRef.current), () => {
      setPing({ key: ++pingKey.current, rect, hue: who?.hue ?? null });
      sayRef.current(arrivedSaid(who?.name ?? null, text));
    });
  }, [flyTo]);
  const fitWhole = useCallback(() => {
    const v = view.current, w = world.current;
    if (!v || !w) return;
    const target = fitZoom({ w: w.offsetWidth, h: w.offsetHeight }, { w: v.clientWidth, h: v.clientHeight - PILL_FOOT });
    flyTo({ x: w.offsetWidth / 2, y: w.offsetHeight / 2 }, target, () => sayRef.current(`Whole board, ${zoomSaid(target).toLowerCase()}`));
  }, [flyTo]);
  const step = useCallback((dir: 1 | -1) => zoomTo(stepZoom(zoomAnim.current?.moving ? (zoomAnim.current.targets[0] ?? zRef.current) : zRef.current, dir), undefined, undefined, true), [zoomTo]);
  const reset = useCallback(() => zoomTo(1, undefined, undefined, true), [zoomTo]);

  // ---- Pinch and Ctrl/⌘ + scroll, Safari's gesture events, and the zoom keys. --------------------------------------
  const pillZ = useRef<number | null>(null);
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    let gesture: number | null = null;
    const showZ = () => {
      if (pillZ.current !== null) return;
      pillZ.current = requestAnimationFrame(() => { pillZ.current = null; setZ(zRef.current); });
    };
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey) || gesture !== null) return;
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      const from = zoomAnim.current?.moving ? (zoomAnim.current.targets[0] ?? zRef.current) : zRef.current;
      const target = clampZoom(from * Math.exp(-dy * 0.0025));
      // A trackpad pinch sends many small steps: follow the fingers at once. A mouse wheel's notch glides.
      if (e.deltaMode === 0 && Math.abs(dy) < 40) { stopAll(); zoomAt(target, e.clientX, e.clientY); showZ(); }
      else zoomTo(target, e.clientX, e.clientY);
    };
    const onGestureStart = (e: Event) => { e.preventDefault(); stopAll(); gesture = zRef.current; };
    const onGestureChange = (e: Event) => {
      const g = e as Event & { scale?: number; clientX?: number; clientY?: number };
      if (gesture === null) return;
      e.preventDefault();
      zoomAt(clampZoom(gesture * (g.scale ?? 1)), g.clientX, g.clientY);
      showZ();
    };
    const onGestureEnd = (e: Event) => { e.preventDefault(); gesture = null; setZ(zRef.current); };
    v.addEventListener("wheel", onWheel, { passive: false });
    v.addEventListener("gesturestart", onGestureStart);
    v.addEventListener("gesturechange", onGestureChange);
    v.addEventListener("gestureend", onGestureEnd);
    const onScroll = () => remeasure();
    v.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      v.removeEventListener("wheel", onWheel);
      v.removeEventListener("gesturestart", onGestureStart);
      v.removeEventListener("gesturechange", onGestureChange);
      v.removeEventListener("gestureend", onGestureEnd);
      v.removeEventListener("scroll", onScroll);
      if (pillZ.current !== null) cancelAnimationFrame(pillZ.current);
    };
  }, [remeasure, stopAll, zoomAt, zoomTo]);
  useEffect(() => {
    const doc = view.current?.ownerDocument;
    if (!doc) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || typing(e.target)) return;
      if (doc.querySelector('[role="menu"], [role="dialog"]')) return;
      if (e.key === "-" || e.key === "_") step(-1);
      else if (e.key === "=" || e.key === "+") step(1);
      else if (e.key === "0") reset();
      else if (e.shiftKey && e.code === "Digit1") fitWhole();
      else return;
      e.preventDefault();
    };
    doc.addEventListener("keydown", onKey);
    return () => doc.removeEventListener("keydown", onKey);
  }, [fitWhole, reset, step]);

  // ---- Panning by dragging empty board, with a throw. --------------------------------------------------------------
  const pan = useRef<{ id: number; x: number; y: number; t: number; vx: number; vy: number; moving: boolean } | null>(null);
  const [panning, setPanning] = useState(false);
  const onPointerDown = (e: JSX.TargetedPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch" || (e.button !== 0 && e.button !== 1)) return;
    const t = e.target as Element | null;
    if (e.button === 0 && (!t || t.closest(NOT_PAN))) return;
    if (e.button === 1) e.preventDefault();
    stopAll();
    pan.current = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, vx: 0, vy: 0, moving: e.button === 1 };
    if (e.button === 1) { e.currentTarget.setPointerCapture?.(e.pointerId); setPanning(true); }
  };
  const onPointerMove = (e: JSX.TargetedPointerEvent<HTMLDivElement>) => {
    const p = pan.current, v = view.current;
    if (!p || p.id !== e.pointerId || !v) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!p.moving) {
      if (Math.hypot(dx, dy) < SLOP) return;
      p.moving = true;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      v.ownerDocument.getSelection()?.removeAllRanges();
      setPanning(true);
    }
    v.scrollLeft -= dx; v.scrollTop -= dy;
    const dt = Math.max(1, e.timeStamp - p.t);
    p.vx = 0.8 * (dx / dt) + 0.2 * p.vx; p.vy = 0.8 * (dy / dt) + 0.2 * p.vy;
    p.x = e.clientX; p.y = e.clientY; p.t = e.timeStamp;
  };
  const endPan = (e: JSX.TargetedPointerEvent<HTMLDivElement>) => {
    const p = pan.current, v = view.current;
    if (!p || p.id !== e.pointerId) return;
    pan.current = null;
    setPanning(false);
    if (!p.moving || !v || reducedMotion() || e.type === "pointercancel") return;
    // A quick drag throws the board: it slides on and slows, as a sheet of paper does on a desk.
    let vx = p.vx, vy = p.vy, last: number | null = null;
    if (Math.hypot(vx, vy) < 0.3) return;
    const glide = (t: number) => {
      const dt = last === null ? 16 : Math.min(48, t - last);
      last = t;
      v.scrollLeft -= vx * dt; v.scrollTop -= vy * dt;
      const k = Math.exp(-dt / 325);
      vx *= k; vy *= k;
      throwFrame.current = Math.hypot(vx, vy) > 0.02 ? requestAnimationFrame(glide) : null;
    };
    throwFrame.current = requestAnimationFrame(glide);
  };
  const onDblClick = (e: JSX.TargetedMouseEvent<HTMLDivElement>) => {
    const t = e.target as Element | null, v = view.current, w = world.current;
    if (!t || t.closest(NOT_PAN) || !v || !w) return;
    const whole = fitZoom({ w: w.offsetWidth, h: w.offsetHeight }, { w: v.clientWidth, h: v.clientHeight - PILL_FOOT });
    if (Math.abs(zRef.current - whole) < 0.02 && whole < 0.98) zoomTo(1, e.clientX, e.clientY, true);
    else fitWhole();
  };

  // ---- The map's presses. ------------------------------------------------------------------------------------------
  const goToPoint = useCallback((p: { x: number; y: number }, glide: boolean) => {
    const v = view.current;
    if (!v || !layout) return;
    const k = zRef.current || 1;
    const c = clampCentre(p, { w: v.clientWidth / k, h: v.clientHeight / k }, layout);
    if (glide) flyTo(c, zRef.current);
    else { stopAll(); centreOn(c.x, c.y); }
  }, [centreOn, flyTo, layout, stopAll]);
  const toggleMap = () => setMapOn((was) => { keepMapOn(!was); sayRef.current(was ? "Map hidden" : "Map shown"); return !was; });

  const beyond = !!layout && !!seen && beyondView(layout, seen.size, z);
  // In a small view the map would lie over most of what can be seen of the board.
  const mapShown = mapOn && beyond && seen.size.h > 1.5 * MAP_FOOT;
  useLayoutEffect(() => { foot.current = mapShown ? MAP_FOOT : PILL_FOOT; apply(zRef.current); }, [mapShown, apply]);
  return (
    <div class="board-frame">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: drags on the board's empty space pan it; the zoom pill and the keys do the same */}
      <div ref={view} class={`board-view${panning ? " panning" : ""}`} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endPan} onPointerCancel={endPan} onDblClick={onDblClick}>
        <div ref={size} class="board-size">
          <div ref={world} class="board-world">
            {children}
            {ping && (
              <span key={ping.key} class="board-ping" data-peer-hue={ping.hue === null ? undefined : peerHue(ping.hue)} aria-hidden="true"
                style={{ left: `${ping.rect.x}px`, top: `${ping.rect.y}px`, width: `${ping.rect.w}px`, height: `${ping.rect.h}px` }}
                onAnimationEnd={(e) => { if (e.target === e.currentTarget) setPing(null); }} />
            )}
          </div>
        </div>
      </div>
      {/* biome-ignore lint/a11y/useSemanticElements: a floating set of buttons, not a form; a fieldset brings a form's box and disabled semantics */}
      <div class="board-zoom" role="group" aria-label="Zoom">
        <IconButton icon="minus" size={14} label="Zoom out (−)" onClick={() => step(-1)} disabled={z <= 0.301} />
        <button type="button" class="board-zoom-level" title="Back to 100% (0)" aria-label={`Zoom ${zoomText(z)}, back to 100%`} onClick={reset}>{zoomText(z)}</button>
        <IconButton icon="plus" size={14} label="Zoom in (+)" onClick={() => step(1)} disabled={z >= 1.999} />
        <button type="button" class="board-zoom-fit" title="Show the whole board (Shift+1)" onClick={fitWhole}>Fit</button>
        <IconButton icon="map" size={14} label={mapOn ? "Hide map" : "Show map"} pressed={mapOn} onClick={toggleMap} />
      </div>
      {mapShown && layout && seen && (
        <BoardMapPanel layout={layout} view={seen.view} warmth={warmth} busy={busy} people={people} hover={hover} onHover={setHover}
          onPoint={goToPoint} onPerson={(p) => goToCard(p.card, p)} onBusy={() => { if (busy) goToCard(busy.id, null); }} />
      )}
    </div>
  );
}

interface MapProps {
  layout: Layout; view: Rect; warmth: ReadonlyMap<string, number>; busy: Spot | null; people: readonly MapPerson[];
  hover: string | null; onHover: (id: string | null) => void;
  onPoint: (p: { x: number; y: number }, glide: boolean) => void; onPerson: (p: MapPerson) => void; onBusy: () => void;
}

/** The map: the board in small, the part on screen, faces where people are, and a glow where things are happening. */
const BoardMapPanel = memo(function BoardMapPanel({ layout, view, warmth, busy, people, hover, onHover, onPoint, onPerson, onBusy }: MapProps) {
  const glow = `bm-glow-${useId()}`;
  const m = mapScale(layout, { w: MAP_W, h: MAP_H });
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const at = (e: JSX.TargetedPointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(); return fromMap(m, e.clientX - r.left, e.clientY - r.top); };
  const s = 1 / m.scale;
  const busyRect = busy ? layout.cards.get(busy.id) : undefined;
  const shown = people.slice(0, 5);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a floating map and its buttons, not a form; a fieldset brings a form's box and disabled semantics
    <div class="board-map" role="group" aria-label="Board map">
      <svg width={MAP_W} height={MAP_H} aria-hidden="true" class={drag.current?.moved ? "dragging" : undefined}
        onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture?.(e.pointerId); drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }; }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId) return;
          if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < SLOP) return;
          d.moved = true;
          onPoint(at(e), false);
        }}
        onPointerUp={(e) => { const d = drag.current; drag.current = null; if (d && d.id === e.pointerId && !d.moved) onPoint(at(e), true); }}
        onPointerCancel={() => { drag.current = null; }}>
        <defs>
          <radialGradient id={glow}>
            <stop offset="0" style={{ stopColor: "var(--k)", stopOpacity: 0.6 }} />
            <stop offset="1" style={{ stopColor: "var(--k)", stopOpacity: 0 }} />
          </radialGradient>
        </defs>
        <g transform={`translate(${m.ox} ${m.oy}) scale(${m.scale})`}>
          {layout.lanes.map((r, i) => <rect key={i} class="bm-lane" x={r.x} y={r.y} width={r.w} height={r.h} rx={10} vector-effect="non-scaling-stroke" />)}
          {[...warmth].map(([id, h]) => {
            const r = layout.cards.get(id);
            if (!r || h < HEAT_FLOOR) return null;
            return <circle key={id} class="bm-heat" cx={r.x + r.w / 2} cy={r.y + r.h / 2} r={90 + 50 * Math.min(h, 3)} fill={`url(#${glow})`} style={{ opacity: Math.min(1, h / 2.5) }} />;
          })}
          {[...layout.cards].map(([id, r]) => <rect key={id} class={`bm-card${(warmth.get(id) ?? 0) >= HEAT_FLOOR ? " warm" : ""}`} x={r.x} y={r.y} width={r.w} height={r.h} rx={5} />)}
          {busyRect && <circle class="bm-busy" cx={busyRect.x + busyRect.w / 2} cy={busyRect.y + busyRect.h / 2} r={9 * s} vector-effect="non-scaling-stroke" />}
          <rect class="bm-view" x={view.x} y={view.y} width={view.w} height={view.h} rx={4 * s} vector-effect="non-scaling-stroke" />
          {people.map((p) => {
            const r = layout.cards.get(p.card);
            if (!r) return null;
            return (
              <g key={p.id} class={`bm-person${hover === p.id ? " hover" : ""}`} data-peer-hue={p.hue === null ? undefined : peerHue(p.hue)}>
                <circle cx={r.x + r.w - 6 * s} cy={r.y + 6 * s} r={(hover === p.id ? 6.5 : 4.5) * s} vector-effect="non-scaling-stroke" />
              </g>
            );
          })}
        </g>
      </svg>
      {(shown.length > 0 || busy) && (
        <div class="bm-jump">
          {shown.map((p) => (
            <button key={p.id} type="button" class="bm-face peer-chip" data-peer-hue={p.hue === null ? undefined : peerHue(p.hue)} title={`Go to ${p.name}`} aria-label={`Go to ${p.name}`}
              onClick={() => onPerson(p)} onPointerEnter={() => onHover(p.id)} onPointerLeave={() => onHover(null)} onFocus={() => onHover(p.id)} onBlur={() => onHover(null)}>
              {p.hue !== null && <span class="peer-glyph" aria-hidden="true">{peerShape(p.hue)}</span>}
              <span aria-hidden="true">{p.name.trim().charAt(0).toUpperCase()}</span>
            </button>
          ))}
          {people.length > shown.length && <span class="bm-more muted">+{people.length - shown.length}</span>}
          {busy && <button type="button" class="bm-busy-go" title="Go to where most is happening" onClick={onBusy}><Icon name="zap" size={12} />Busiest</button>}
        </div>
      )}
    </div>
  );
});
