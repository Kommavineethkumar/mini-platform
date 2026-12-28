// The page a drawing is made on, over the note: tools above, the page under them, its name and "Add to note" at the foot.
// Everything that is drawn goes through `commit`, which is one step for Undo and is kept on this device (drafts.ts).
import { Button, Dialog, ErrorNote, IconButton, MenuItem, MenuSep, Popover, Portal, formatShortcut } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Glyph } from "./glyphs";
import { COLOURS, COLOUR_NAMES, EMPTY, Hand, PAGES, begun, boundsOf, boundsOfAll, evenEnd, itemAt, itemsIn, moved, newId, rectOf, redone, rubbed, sayAll, sayItem, scaled, shapeFrom, stepped, undone, withLook, type Colour, type Drawing, type Item, type Page, type Pt, type Rect, type Stroke, type Words } from "./model";
import { LETTERS, LINE_HEIGHT, paintItem, paintItems, paintPage, roomFor, shadeOf } from "./paint";
import { useDark } from "./theme";
import "./draw.css";

export type Tool = "select" | "pen" | "mark" | "line" | "arrow" | "rect" | "ellipse" | "text" | "eraser" | "hand";
type Shape = "line" | "arrow" | "rect" | "ellipse";
const SHAPES: readonly { id: Shape; label: string; key: string }[] = [{ id: "line", label: "Line", key: "L" }, { id: "arrow", label: "Arrow", key: "A" }, { id: "rect", label: "Rectangle", key: "R" }, { id: "ellipse", label: "Ellipse", key: "O" }];
const isShape = (t: Tool): t is Shape => SHAPES.some((s) => s.id === t);
const TOOL_KEYS: Record<string, Tool> = { v: "select", p: "pen", h: "mark", l: "line", a: "arrow", r: "rect", o: "ellipse", t: "text", e: "eraser", m: "hand" };
const PAGE_NAMES: Record<Page, string> = { plain: "Plain page", dots: "Dotted page", lines: "Lined page", squares: "Squared page" };

type Kind = "pen" | "mark" | "shape" | "text" | "eraser";
const WIDTHS: Record<Kind, readonly number[]> = { pen: [2.5, 4.5, 9], mark: [14, 22, 34], shape: [2, 3.5, 6], text: [18, 26, 42], eraser: [10, 22, 44] };
const SIZES = ["Small", "Medium", "Large"] as const;
const WIDTH_NAMES: Record<Kind, readonly string[]> = { pen: ["Thin", "Medium", "Thick"], mark: ["Thin", "Medium", "Thick"], shape: ["Thin", "Medium", "Thick"], text: SIZES, eraser: SIZES };
const kindOfTool = (t: Tool): Kind | null => (isShape(t) ? "shape" : t === "select" || t === "hand" ? null : t);
const kindOfItem = (it: Item): Kind => (it.k === "pen" || it.k === "mark" || it.k === "text" ? it.k : "shape");

/** What each tool was last set to, for as long as Notes is open. */
interface Look { colour: Record<Kind, Colour>; width: Record<Kind, number>; fill: boolean; whole: boolean; shape: Shape; tool: Tool }
let last: Look = { colour: { pen: "ink", mark: "yellow", shape: "blue", text: "ink", eraser: "ink" }, width: { pen: 1, mark: 1, shape: 1, text: 1, eraser: 1 }, fill: false, whole: false, shape: "arrow", tool: "pen" };

interface View { x: number; y: number; zoom: number }
const LEAST = 0.1, MOST = 8;
const HANDLE = 5;
type Corner = 0 | 1 | 2 | 3;

type Act =
  | { on: "draw"; hand: Hand; item: Stroke }
  | { on: "shape"; k: Shape; id: string; from: Pt; item: Item | null }
  | { on: "rub"; was: Pt; items: readonly Item[] }
  | { on: "move"; from: Pt; ids: ReadonlySet<string>; items: readonly Item[] | null; pressed: Item; more: boolean }
  | { on: "scale"; corner: Corner; box: Rect; ids: ReadonlySet<string>; items: readonly Item[] | null }
  | { on: "end"; id: string; first: boolean; items: readonly Item[] | null }
  | { on: "frame"; from: Pt; to: Pt; keep: ReadonlySet<string> }
  | { on: "pan"; x: number; y: number };

const NONE: ReadonlySet<string> = new Set();
const cornersOf = (b: Rect): Pt[] => [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }];

export interface DrawEditorProps {
  /** What is there already, or null for an empty page. */
  start: Drawing | null;
  label: string;
  /** It changes a drawing that is in the note. */
  changes: boolean;
  /** It was begun before and is not in the note yet. */
  begun: boolean;
  /** Keep it on this device; called after every step. */
  onKeep: (d: Drawing, label: string) => void;
  /** The last try to keep it failed. */
  unkept: boolean;
  /** Put it in the note. Answers what went wrong, or null. */
  onSave: (d: Drawing, label: string) => Promise<string | null>;
  /** `changed`: there is something on the page that is not in the note. */
  onClose: (changed: boolean) => void;
}

export function DrawEditor({ start, label, changes, begun: before, onKeep, unkept, onSave, onClose }: DrawEditorProps) {
  const dark = useDark();
  const [steps, setSteps] = useState(() => begun(start ?? EMPTY));
  /** The page as it was opened: back at it, there is nothing to keep. */
  const begunWith = useRef(steps.now);
  const [name, setName] = useState(label);
  const [look, setLook] = useState<Look>(() => ({ ...last, tool: last.tool === "select" || last.tool === "hand" ? "pen" : last.tool }));
  const [chosen, setChosen] = useState<ReadonlySet<string>>(NONE);
  const [zoom, setZoom] = useState(1);
  const [writing, setWriting] = useState<{ item: Words; fresh: boolean } | null>(null);
  const [menu, setMenu] = useState<{ kind: "shapes" | "more"; x: number; y: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [said, setSaid] = useState("");
  const { tool } = look, doc = steps.now;
  useEffect(() => { last = look; }, [look]);

  const stage = useRef<HTMLDivElement>(null), base = useRef<HTMLCanvasElement>(null), top = useRef<HTMLCanvasElement>(null), box = useRef<HTMLTextAreaElement>(null);
  const view = useRef<View>({ x: 0, y: 0, zoom: 1 });
  const size = useRef({ w: 0, h: 0, dpr: 1 });
  const act = useRef<Act | null>(null);
  const hands = useRef(new Map<number, { x: number; y: number; type: string }>());
  const pinch = useRef<{ far: number; x: number; y: number } | null>(null);
  /** Once a pen has drawn, a finger moves the page: the hand that rests on it draws nothing. */
  const pen = useRef(false);
  const space = useRef(false);
  const rubAt = useRef<Pt | null>(null);
  const frame = useRef(0), stale = useRef(true);
  const live = useRef({ steps, look, chosen, writing, dark, name });
  live.current = { steps, look, chosen, writing, dark, name };

  // ---- steps
  const commit = (next: Drawing, words?: string) => {
    const was = live.current.steps, now = stepped(was, next);
    if (now === was) return;
    live.current.steps = now;
    setSteps(now); setProblem(null);
    onKeep(now.now, live.current.name);
    if (words) setSaid(words);
    redraw();
  };
  const withItems = (items: readonly Item[], words?: string) => commit({ ...live.current.steps.now, items }, words);
  const goTo = (next: typeof steps, words: string) => {
    if (next === live.current.steps) return;
    live.current.steps = next;
    setSteps(next); onKeep(next.now, live.current.name); setSaid(words);
    const there = new Set(next.now.items.map((it) => it.id));
    pick([...live.current.chosen].filter((id) => there.has(id)));
    redraw();
  };
  const undo = () => goTo(undone(live.current.steps), "Undone.");
  const redo = () => goTo(redone(live.current.steps), "Done again.");
  const pick = (ids: Iterable<string>) => { const next = new Set(ids); live.current.chosen = next; setChosen(next); soon(); };

  // ---- painting: the page below, what is under the hand above it
  const soon = () => { if (!frame.current) frame.current = requestAnimationFrame(() => { frame.current = 0; paint(); }); };
  const redraw = () => { stale.current = true; soon(); };
  const seen = (): Rect => { const v = view.current; return { x: v.x, y: v.y, w: size.current.w / v.zoom, h: size.current.h / v.zoom }; };
  const itemsNow = (): readonly Item[] => { const a = act.current; return a && "items" in a && a.items ? a.items : live.current.steps.now.items; };
  const clear = (canvas: HTMLCanvasElement | null) => {
    const ctx = canvas?.getContext("2d") ?? null, { dpr } = size.current, v = view.current;
    if (!canvas || !ctx) return null;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr * v.zoom, 0, 0, dpr * v.zoom, -v.x * v.zoom * dpr, -v.y * v.zoom * dpr);
    return ctx;
  };
  const paint = () => {
    const a = act.current, { dark: night, writing: typed, chosen: ids } = live.current, v = view.current;
    const marking = a?.on === "draw" && a.item.k === "mark" ? a.item : null;
    if (stale.current || marking) {
      stale.current = false;
      const ctx = clear(base.current), area = seen();
      if (ctx) {
        paintPage(ctx, live.current.steps.now.page, area, night, v.zoom);
        const shown = typed ? itemsNow().filter((it) => it.id !== typed.item.id) : itemsNow();
        // A highlighter lies under the ink also while it is drawn.
        paintItems(ctx, marking ? [...shown, marking] : shown, night, area);
      }
    }
    const ctx = clear(top.current);
    if (!ctx) return;
    if (a?.on === "draw" && !marking) paintItem(ctx, a.item, night);
    if (a?.on === "shape" && a.item) paintItem(ctx, a.item, night);
    const accent = getComputedStyle(ctx.canvas).color, px = 1 / v.zoom;
    ctx.strokeStyle = accent; ctx.lineWidth = 1.5 * px;
    if (a?.on === "frame") {
      const r = rectOf(a.from, a.to);
      ctx.save(); ctx.globalAlpha = 0.1; ctx.fillStyle = accent; ctx.fillRect(r.x, r.y, r.w, r.h); ctx.restore();
      ctx.strokeRect(r.x, r.y, r.w, r.h);
    }
    if (ids.size && !typed) {
      const some = itemsNow().filter((it) => ids.has(it.id)), all = boundsOfAll(some), one = some.length === 1 ? some[0] : undefined;
      if (all) {
        const knob = (p: Pt) => { ctx.beginPath(); ctx.arc(p.x, p.y, HANDLE * px, 0, 2 * Math.PI); ctx.fillStyle = "#fff"; ctx.fill(); ctx.stroke(); }; // style-ok: a handle is white on the paper in both themes, with a ring in the accent
        if (one && (one.k === "line" || one.k === "arrow")) { knob({ x: one.x1, y: one.y1 }); knob({ x: one.x2, y: one.y2 }); }
        else {
          const m = 4 * px, r = { x: all.x - m, y: all.y - m, w: all.w + 2 * m, h: all.h + 2 * m };
          ctx.strokeRect(r.x, r.y, r.w, r.h);
          if (a?.on !== "move") for (const c of cornersOf(r)) knob(c);
        }
      }
    }
    if (rubAt.current && live.current.look.tool === "eraser") {
      ctx.beginPath(); ctx.arc(rubAt.current.x, rubAt.current.y, reachOf(), 0, 2 * Math.PI);
      ctx.strokeStyle = night ? "rgba(255,255,255,.7)" : "rgba(0,0,0,.55)"; ctx.lineWidth = px; ctx.stroke(); // style-ok: a ring on the drawing's own paper
    }
  };
  /** How far the eraser reaches, in the page's units: the same on screen at any zoom. */
  const reachOf = () => (WIDTHS.eraser[live.current.look.width.eraser] as number) / 2 / view.current.zoom;

  useEffect(redraw, [dark, writing, doc]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  // ---- the part of the page that is in sight
  const lookAt = (v: View) => {
    view.current = v;
    setZoom(v.zoom); placeBox(); redraw();
  };
  const zoomAt = (to: number, sx = size.current.w / 2, sy = size.current.h / 2) => {
    const v = view.current, z = Math.min(MOST, Math.max(LEAST, to));
    lookAt({ x: v.x + sx / v.zoom - sx / z, y: v.y + sy / v.zoom - sy / z, zoom: z });
  };
  const showAll = () => {
    const b = boundsOfAll(live.current.steps.now.items), { w, h } = size.current;
    if (!b || !w) { lookAt({ x: -w / 2, y: -h / 2, zoom: 1 }); return; }
    const z = Math.min(1, Math.max(LEAST, Math.min((w - 64) / Math.max(1, b.w), (h - 64) / Math.max(1, b.h))));
    lookAt({ x: b.x + b.w / 2 - w / 2 / z, y: b.y + b.h / 2 - h / 2 / z, zoom: z });
  };
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    let first = true;
    const measure = () => {
      const w = el.clientWidth, h = el.clientHeight, dpr = window.devicePixelRatio || 1, was = size.current;
      if (!w || !h) return;
      size.current = { w, h, dpr };
      for (const c of [base.current, top.current]) if (c) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
      if (first) { first = false; showAll(); }
      // The middle of what was in sight stays in the middle.
      else lookAt({ ...view.current, x: view.current.x + (was.w - w) / 2 / view.current.zoom, y: view.current.y + (was.h - h) / 2 / view.current.zoom });
    };
    measure();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (act.current) return;
      const r = el.getBoundingClientRect(), by = e.deltaMode === 1 ? 16 : 1;
      if (e.ctrlKey || e.metaKey) zoomAt(view.current.zoom * Math.exp(-Math.max(-60, Math.min(60, e.deltaY * by)) * 0.01), e.clientX - r.left, e.clientY - r.top);
      else { const v = view.current, side = e.shiftKey && !e.deltaX; lookAt({ ...v, x: v.x + ((side ? e.deltaY : e.deltaX) * by) / v.zoom, y: v.y + ((side ? 0 : e.deltaY) * by) / v.zoom }); }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => { ro?.disconnect(); el.removeEventListener("wheel", onWheel); };
  }, []);

  // ---- the hand
  const spot = (e: { clientX: number; clientY: number }): Pt => {
    const r = (stage.current as HTMLElement).getBoundingClientRect(), v = view.current;
    return { x: v.x + (e.clientX - r.left) / v.zoom, y: v.y + (e.clientY - r.top) / v.zoom };
  };
  const setCursor = (c: string) => { if (stage.current) stage.current.style.cursor = c; };
  const restCursor = () => setCursor(space.current || tool === "hand" ? "grab" : tool === "select" ? "default" : tool === "text" ? "text" : tool === "eraser" ? "none" : "crosshair");
  useEffect(restCursor, [tool]);

  /** What of the chosen thing's handles is at `p`. */
  const handleAt = (p: Pt, touch: boolean): Act | null => {
    const ids = live.current.chosen, some = live.current.steps.now.items.filter((it) => ids.has(it.id)), b = boundsOfAll(some), one = some.length === 1 ? some[0] : undefined;
    if (!b) return null;
    const z = view.current.zoom, near = (touch ? 20 : 9) / z, at = (q: Pt) => Math.hypot(p.x - q.x, p.y - q.y) <= near;
    if (one && (one.k === "line" || one.k === "arrow")) return at({ x: one.x1, y: one.y1 }) ? { on: "end", id: one.id, first: true, items: null } : at({ x: one.x2, y: one.y2 }) ? { on: "end", id: one.id, first: false, items: null } : null;
    const m = 4 / z, corner = cornersOf({ x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m }).findIndex(at);
    return corner < 0 ? null : { on: "scale", corner: corner as Corner, box: b, ids, items: null };
  };

  const onDown = (e: PointerEvent) => {
    if (saving || (e.target as Element).closest(".draw-write, .draw-zoom")) return;
    const el = stage.current as HTMLElement;
    if (live.current.writing) { endWriting(); if (tool === "text") { e.preventDefault(); return; } }
    e.preventDefault();
    el.focus({ preventScroll: true });
    el.setPointerCapture?.(e.pointerId);
    hands.current.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
    if (e.pointerType === "pen") pen.current = true;
    const fingers = [...hands.current.values()].filter((h) => h.type === "touch");
    if (fingers.length === 2) {
      // A second finger: what the first one had begun was the start of a pinch, not of a line.
      act.current = null; redraw();
      const a = fingers[0] as Pt, b = fingers[1] as Pt;
      pinch.current = { far: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      return;
    }
    if (fingers.length > 2 || act.current || (e.pointerType === "mouse" && e.button === 2)) return;
    const p = spot(e), touch = e.pointerType === "touch", { look: l, steps: s, chosen: ids } = live.current, items = s.now.items;
    if (space.current || tool === "hand" || e.button === 1 || (touch && pen.current)) { act.current = { on: "pan", x: e.clientX, y: e.clientY }; setCursor("grabbing"); return; }
    // The other end of a pen rubs out, whatever tool is on.
    if (tool === "eraser" || (e.pointerType === "pen" && (e.buttons & 32 || e.button === 5))) {
      rubAt.current = p;
      act.current = { on: "rub", was: p, items: rubbed(items, p, p, reachOf(), l.whole) };
      redraw();
    } else if (tool === "pen" || tool === "mark") {
      const hand = new Hand(e.pointerType === "pen", 1.2 / view.current.zoom);
      hand.add(p.x, p.y, e.pressure, e.timeStamp);
      act.current = { on: "draw", hand, item: { id: newId(), k: tool, c: l.colour[tool], w: WIDTHS[tool][l.width[tool]] as number, p: hand.p } };
      soon();
    } else if (isShape(tool)) act.current = { on: "shape", k: tool, id: newId(), from: p, item: null };
    else if (tool === "text") {
      const there = itemAt(items, p, 4 / view.current.zoom);
      if (there?.k === "text") write(there, false);
      else { const w = WIDTHS.text[l.width.text] as number; write({ id: newId(), k: "text", c: l.colour.text, w, x: p.x, y: p.y - (w * LINE_HEIGHT) / 2, wd: w, ht: w * LINE_HEIGHT, t: "" }, true); }
    } else {
      const handle = handleAt(p, touch);
      if (handle) { act.current = handle; return; }
      const hit = itemAt(items, p, (touch ? 14 : 6) / view.current.zoom);
      if (!hit) { act.current = { on: "frame", from: p, to: p, keep: e.shiftKey ? ids : NONE }; if (!e.shiftKey) pick([]); return; }
      const more = e.shiftKey, next = ids.has(hit.id) ? ids : new Set(more ? [...ids, hit.id] : [hit.id]), had = ids.has(hit.id);
      if (!had) pick(next);
      act.current = { on: "move", from: p, ids: next, items: null, pressed: hit, more: more && had };
    }
  };

  const onMove = (e: PointerEvent) => {
    const was = hands.current.get(e.pointerId);
    if (was) hands.current.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
    if (pinch.current) {
      const fingers = [...hands.current.values()].filter((h) => h.type === "touch");
      if (fingers.length < 2) return;
      const a = fingers[0] as Pt, b = fingers[1] as Pt, far = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
      const r = (stage.current as HTMLElement).getBoundingClientRect(), v = view.current, z = Math.min(MOST, Math.max(LEAST, v.zoom * (far / pinch.current.far)));
      lookAt({ x: v.x + (pinch.current.x - r.left) / v.zoom - (x - r.left) / z, y: v.y + (pinch.current.y - r.top) / v.zoom - (y - r.top) / z, zoom: z });
      pinch.current = { far, x, y };
      return;
    }
    const p = spot(e), a = act.current;
    if (tool === "eraser") { rubAt.current = e.pointerType === "touch" && !was ? null : p; soon(); }
    if (!a) {
      if (tool === "select" && !space.current && !(e.target as Element).closest(".draw-zoom, .draw-write")) {
        const handle = handleAt(p, false);
        setCursor(handle?.on === "scale" ? (handle.corner % 2 ? "nesw-resize" : "nwse-resize") : handle ? "pointer" : itemAt(live.current.steps.now.items, p, 6 / view.current.zoom) ? "move" : "default");
      }
      return;
    }
    if (!was) return;
    const items = live.current.steps.now.items;
    if (a.on === "pan") { const v = view.current; lookAt({ ...v, x: v.x - (e.clientX - a.x) / v.zoom, y: v.y - (e.clientY - a.y) / v.zoom }); a.x = e.clientX; a.y = e.clientY; }
    else if (a.on === "draw") {
      // The window gives one move for several that the hand made: all of them are taken.
      const all = e.getCoalescedEvents?.() ?? [];
      for (const each of all.length ? all : [e]) { const q = spot(each); a.hand.add(q.x, q.y, each.pressure, each.timeStamp); }
      a.item = { ...a.item, p: [...a.hand.p] };
      soon();
    } else if (a.on === "shape") {
      const far = Math.hypot(p.x - a.from.x, p.y - a.from.y) * view.current.zoom, l = live.current.look;
      a.item = far < 4 && !a.item ? null : shapeFrom(a.k, a.id, l.colour.shape, WIDTHS.shape[l.width.shape] as number, a.from, evenEnd(a.k, a.from, p, e.shiftKey), l.fill);
      soon();
    } else if (a.on === "rub") { const next = rubbed(a.items, a.was, p, reachOf(), live.current.look.whole); if (next !== a.items) stale.current = true; a.items = next; a.was = p; soon(); }
    else if (a.on === "move") {
      const dx = p.x - a.from.x, dy = p.y - a.from.y;
      if (!a.items && Math.hypot(dx, dy) * view.current.zoom < 3) return;
      // With Shift it goes straight across or straight down.
      const [mx, my] = e.shiftKey ? (Math.abs(dx) > Math.abs(dy) ? [dx, 0] : [0, dy]) : [dx, dy];
      a.items = items.map((it) => (a.ids.has(it.id) ? moved(it, mx as number, my as number) : it));
      redraw();
    } else if (a.on === "end") {
      a.items = items.map((it) => {
        if (it.id !== a.id || (it.k !== "line" && it.k !== "arrow")) return it;
        const q = evenEnd(it.k, a.first ? { x: it.x2, y: it.y2 } : { x: it.x1, y: it.y1 }, p, e.shiftKey);
        return a.first ? { ...it, x1: q.x, y1: q.y } : { ...it, x2: q.x, y2: q.y };
      });
      redraw();
    } else if (a.on === "scale") { a.items = scaledTo(items, a, p, e.shiftKey); redraw(); }
    else if (a.on === "frame") { a.to = p; const inside = itemsIn(items, rectOf(a.from, p)).map((it) => it.id); pick([...a.keep, ...inside]); }
  };

  /** Pull a corner: the one across stays. What was drawn or written by hand keeps its shape; a rectangle or ellipse does with Shift. */
  const scaledTo = (items: readonly Item[], a: { corner: Corner; box: Rect; ids: ReadonlySet<string> }, p: Pt, even: boolean): readonly Item[] => {
    const corners = cornersOf(a.box), o = corners[(a.corner + 2) % 4] as Pt, c = corners[a.corner] as Pt, z = 8 / view.current.zoom;
    const one = (from: number, to: number, at: number) => { const long = to - from; return Math.abs(long) < 0.5 ? 1 : Math.max(Math.min(1, z / Math.abs(long)), (at - from) / long); };
    let sx = one(o.x, c.x, p.x), sy = one(o.y, c.y, p.y);
    if (even || items.some((it) => a.ids.has(it.id) && kindOfItem(it) !== "shape")) sx = sy = Math.max(sx, sy);
    return items.map((it) => (a.ids.has(it.id) ? scaled(it, o, sx, sy) : it));
  };

  const onUp = (e: PointerEvent, dropped = false) => {
    const was = hands.current.get(e.pointerId);
    hands.current.delete(e.pointerId);
    if (pinch.current) { if (![...hands.current.values()].some((h) => h.type === "touch")) pinch.current = null; return; }
    const a = act.current;
    if (!a || !was) return;
    act.current = null;
    if (e.pointerType === "touch") rubAt.current = null;
    if (dropped) { redraw(); return; }
    const items = live.current.steps.now.items, p = spot(e);
    if (a.on === "draw") { a.hand.end(p.x, p.y); withItems([...items, { ...a.item, p: [...a.hand.p] }]); }
    else if (a.on === "shape") { if (a.item) withItems([...items, a.item], `${sayItem(a.item)} added.`); }
    else if (a.on === "rub") { if (a.items !== items) withItems(a.items, "Rubbed out."); }
    else if (a.on === "move" && !a.items) { if (a.more) pick([...a.ids].filter((id) => id !== a.pressed.id)); else if (!e.shiftKey && a.ids.size > 1) pick([a.pressed.id]); }
    else if ((a.on === "move" || a.on === "scale" || a.on === "end") && a.items) withItems(a.items, a.on === "move" ? "Moved." : "Changed.");
    else if (a.on === "frame") say(live.current.chosen);
    restCursor(); redraw();
  };
  const say = (ids: ReadonlySet<string>) => { const some = live.current.steps.now.items.filter((it) => ids.has(it.id)); if (some.length) setSaid(some.length === 1 ? `${sayItem(some[0] as Item)} chosen.` : `${some.length} things chosen.`); };

  // ---- words on the page: written in a box of the same letters that lies where they will be
  const write = (item: Words, fresh: boolean) => { live.current.writing = { item, fresh }; pick([]); setWriting({ item, fresh }); };
  const placeBox = () => {
    const el = box.current, w = live.current.writing;
    if (!el || !w) return;
    const v = view.current, s = w.item.w * v.zoom;
    el.style.left = `${(w.item.x - v.x) * v.zoom}px`; el.style.top = `${(w.item.y - v.y) * v.zoom}px`;
    el.style.fontSize = `${s}px`;
    const ctx = top.current?.getContext("2d"), room = ctx ? roomFor(ctx, el.value, w.item.w) : { wd: 80, ht: w.item.w };
    el.style.width = `${room.wd * v.zoom + s}px`; el.style.height = `${room.ht * v.zoom + 2}px`;
  };
  useLayoutEffect(() => {
    if (!writing) return;
    placeBox();
    const el = box.current;
    el?.focus({ preventScroll: true });
    el?.setSelectionRange(el.value.length, el.value.length);
  }, [writing]);
  const endWriting = () => {
    const w = live.current.writing, el = box.current;
    if (!w) return;
    const t = (el?.value ?? w.item.t).replace(/\s+$/, ""), items = live.current.steps.now.items;
    live.current.writing = null; setWriting(null);
    const ctx = top.current?.getContext("2d"), room = ctx ? roomFor(ctx, t, w.item.w) : { wd: w.item.wd, ht: w.item.ht };
    if (!t.trim()) { if (!w.fresh) withItems(items.filter((it) => it.id !== w.item.id), "Text removed."); }
    else if (w.fresh) withItems([...items, { ...w.item, ...room, t }], "Text added.");
    else if (t !== w.item.t) withItems(items.map((it) => (it.id === w.item.id ? { ...w.item, ...room, t } : it)), "Text changed.");
    redraw();
    stage.current?.focus({ preventScroll: true });
  };

  // ---- what is chosen
  const some = doc.items.filter((it) => chosen.has(it.id));
  const remove = () => { const ids = live.current.chosen; if (!ids.size) return; withItems(live.current.steps.now.items.filter((it) => !ids.has(it.id)), ids.size === 1 ? "Removed." : `${ids.size} things removed.`); pick([]); };
  const twice = () => {
    const ids = live.current.chosen, { items } = live.current.steps.now, more = items.filter((it) => ids.has(it.id)).map((it) => ({ ...moved(it, 16, 16), id: newId() }));
    if (!more.length) return;
    withItems([...items, ...more], "Copied.");
    pick(more.map((it) => it.id));
  };
  const setTool = (t: Tool) => { endWriting(); if (t !== "select") pick([]); setLook((l) => ({ ...l, tool: t, ...(isShape(t) ? { shape: t } : {}) })); };
  /** The tool the row of colours and widths is about: what is chosen, or what is held. */
  const kind: Kind | null = some.length ? kindOfItem(some[0] as Item) : kindOfTool(tool);
  const colourNow = some.length ? (some.every((it) => it.c === some[0]?.c) ? some[0]?.c : undefined) : kind ? look.colour[kind] : undefined;
  const widthNow = !kind ? -1 : some.length ? WIDTHS[kind].findIndex((w) => some.every((it) => Math.abs(it.w - w) < 0.05)) : look.width[kind];
  const fillNow = some.length ? some.some((it) => (it.k === "rect" || it.k === "ellipse") && it.fill) : look.fill;
  const canFill = some.length ? some.some((it) => it.k === "rect" || it.k === "ellipse") : tool === "rect" || tool === "ellipse";
  const setColour = (c: Colour) => {
    if (writing) { const next = { ...writing, item: { ...writing.item, c } }; live.current.writing = next; setWriting({ ...next, item: { ...next.item, t: box.current?.value ?? next.item.t } }); }
    if (some.length) withItems(withLook(doc.items, chosen, { c }), `${COLOUR_NAMES[c]}.`);
    if (kind) setLook((l) => ({ ...l, colour: { ...l.colour, [kind]: c } }));
  };
  const setWidth = (i: number) => {
    if (!kind) return;
    const w = WIDTHS[kind][i] as number;
    if (writing) { const next = { ...writing, item: { ...writing.item, w, t: box.current?.value ?? writing.item.t } }; live.current.writing = next; setWriting(next); }
    if (some.length) {
      const ctx = top.current?.getContext("2d");
      withItems(doc.items.map((it) => (!chosen.has(it.id) || kindOfItem(it) !== kind ? it : it.k === "text" && ctx ? { ...it, w, ...roomFor(ctx, it.t, w) } : { ...it, w })));
    }
    setLook((l) => ({ ...l, width: { ...l.width, [kind]: i } }));
  };
  const setFill = () => { if (some.length) withItems(withLook(doc.items, chosen, { fill: !fillNow }), fillNow ? "Not filled." : "Filled."); setLook((l) => ({ ...l, fill: !fillNow })); };

  // ---- from the keyboard: a shape or text in the middle, moved and made larger with the arrows
  const putMiddle = () => {
    const v = seen(), at = { x: v.x + v.w / 2, y: v.y + v.h / 2 }, items = live.current.steps.now.items;
    if (tool === "text") { const w = WIDTHS.text[look.width.text] as number; write({ id: newId(), k: "text", c: look.colour.text, w, x: at.x - 40, y: at.y, wd: w, ht: w, t: "" }, true); return; }
    if (!isShape(tool)) return;
    const flat = tool === "line" || tool === "arrow", item = shapeFrom(tool, newId(), look.colour.shape, WIDTHS.shape[look.width.shape] as number, { x: at.x - 70, y: at.y - (flat ? 0 : 45) }, { x: at.x + 70, y: at.y + (flat ? 0 : 45) }, look.fill);
    withItems([...items, item], `${sayItem(item)} added in the middle. The arrow keys move it.`);
    setLook((l) => ({ ...l, tool: "select" }));
    pick([item.id]);
  };
  const nextItem = (by: 1 | -1) => {
    const { items } = live.current.steps.now;
    if (!items.length) return;
    const at = items.findIndex((it) => live.current.chosen.has(it.id)), to = at < 0 ? (by > 0 ? 0 : items.length - 1) : (at + by + items.length) % items.length, it = items[to] as Item;
    setLook((l) => ({ ...l, tool: "select" }));
    pick([it.id]);
    const b = boundsOf(it), v = seen();
    if (b.x < v.x || b.y < v.y || b.x + b.w > v.x + v.w || b.y + b.h > v.y + v.h) lookAt({ ...view.current, x: b.x + b.w / 2 - v.w / 2, y: b.y + b.h / 2 - v.h / 2 });
    setSaid(`${sayItem(it)}, ${to + 1} of ${items.length}.`);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || saving) return;
    const field = (e.target as Element).closest("input, textarea"), mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase(), onPage = e.target === stage.current;
    if (mod && key === "enter") { e.preventDefault(); e.stopPropagation(); void save(); return; }
    if (field) return;
    const done = () => { e.preventDefault(); e.stopPropagation(); };
    if (mod && key === "z") { done(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && key === "y") { done(); redo(); return; }
    if (mod && key === "a") { done(); setLook((l) => ({ ...l, tool: "select" })); pick(live.current.steps.now.items.map((it) => it.id)); say(live.current.chosen); return; }
    if (mod && key === "d") { done(); twice(); return; }
    if (mod && (key === "=" || key === "+")) { done(); zoomAt(zoom * 1.25); return; }
    if (mod && key === "-") { done(); zoomAt(zoom / 1.25); return; }
    if (mod && key === "0") { done(); showAll(); return; }
    if (mod || e.altKey) return;
    if (e.key === "Delete" || e.key === "Backspace") { if (live.current.chosen.size) { done(); remove(); } return; }
    if (e.key === " " && onPage) { done(); if (!space.current) { space.current = true; restCursor(); } return; }
    if (e.key === "Enter" && onPage) {
      done();
      const one = live.current.steps.now.items.filter((it) => live.current.chosen.has(it.id));
      if (one.length === 1 && one[0]?.k === "text") write(one[0], false); else putMiddle();
      return;
    }
    if (onPage && e.key.startsWith("Arrow")) {
      done();
      const dx = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0, dy = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0, ids = live.current.chosen;
      if (ids.size) { const by = e.shiftKey ? 1 : 10; withItems(live.current.steps.now.items.map((it) => (ids.has(it.id) ? moved(it, dx * by, dy * by) : it))); }
      else { const v = view.current; lookAt({ ...v, x: v.x + (dx * 60) / v.zoom, y: v.y + (dy * 60) / v.zoom }); }
      return;
    }
    if (key === "n" && onPage) { done(); nextItem(e.shiftKey ? -1 : 1); return; }
    const t = TOOL_KEYS[key];
    if (t && !e.shiftKey) { done(); setTool(t); }
  };
  useEffect(() => {
    const up = (e: KeyboardEvent) => { if (e.key === " " && space.current) { space.current = false; restCursor(); } };
    const away = () => { space.current = false; restCursor(); };
    window.addEventListener("keyup", up); window.addEventListener("blur", away);
    return () => { window.removeEventListener("keyup", up); window.removeEventListener("blur", away); };
  }, [tool]);

  // ---- leaving
  const changed = before || (doc !== begunWith.current && (doc.items.length > 0 || changes));
  const save = async () => {
    endWriting();
    const now = live.current.steps.now;
    if (saving) return;
    if (!now.items.length) { setProblem("Draw something first."); return; }
    setSaving(true); setProblem(null);
    const why = await onSave(now, live.current.name.trim());
    // Saved, the page is gone; otherwise it stays with everything on it.
    if (why !== null) { setSaving(false); setProblem(why); }
  };
  const close = () => {
    endWriting();
    if (saving) return;
    const now = live.current.steps.now, more = before || (now !== begunWith.current && (now.items.length > 0 || changes));
    if (more && unkept && !leaving) { setLeaving(true); setProblem("This drawing could not be kept on this device. Add it to the note, or press Close once more to leave it."); return; }
    onClose(more);
  };
  const canEscape = () => {
    if (live.current.writing) { endWriting(); return false; }
    if (act.current) { act.current = null; redraw(); return false; }
    if (live.current.chosen.size) { pick([]); return false; }
    return true;
  };

  const openMenu = (which: "shapes" | "more") => (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu((m) => (m?.kind === which ? null : { kind: which, x: which === "more" ? Math.max(8, r.right - 232) : r.left, y: r.bottom + 4 }));
  };
  const shapeNow = SHAPES.find((s) => s.id === look.shape) as (typeof SHAPES)[number];
  const toolButton = (t: Tool, words: string, key: string) => (
    <button type="button" class="ib mini-ib draw-tool" aria-label={words} title={`${words} (${key})`} aria-keyshortcuts={key} aria-pressed={tool === t} onClick={() => setTool(t)}><Glyph name={t} /></button>
  );
  const swatches = useMemo(() => COLOURS.map((c) => ({ c, name: c === "ink" && dark ? "White" : COLOUR_NAMES[c], shade: shadeOf(c, dark, kind === "mark") })), [dark, kind]);

  return (
    <Portal><Dialog class="draw-page" width={1280} title={changes ? "Change drawing" : "Drawing"} label={changes ? "Change drawing" : "New drawing"} first=".draw-stage" still onClose={close} canEscape={canEscape}
      footer={<>
        <label class="draw-name"><span>Name</span><input class="inp" value={name} maxLength={80} placeholder="Drawing" autocomplete="off" onInput={(e) => { live.current.name = e.currentTarget.value; setName(e.currentTarget.value); if (steps.past.length || changes) onKeep(live.current.steps.now, e.currentTarget.value); }} /></label>
        <span class="draw-space" />
        <Button onClick={close} disabled={saving} title="What you drew is kept until you go on">{changed ? "Finish later" : "Close"}</Button>
        <Button kind="primary" busy={saving} disabled={saving || !doc.items.length} title={formatShortcut("Mod+Enter")} onClick={() => void save()}>{changes ? "Save drawing" : "Add to note"}</Button>
      </>}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: shortcuts for the buttons in it, and the page's own keys */}
      <div class="draw" onKeyDown={onKey}>
        <div class="draw-bar" role="toolbar" aria-label="Drawing tools">
          <div class="draw-tools">
            {toolButton("select", "Select and move", "V")}
            {toolButton("pen", "Pen", "P")}
            {toolButton("mark", "Highlighter", "H")}
            <span class="draw-split" data-on={isShape(tool) || undefined}>
              <button type="button" class="ib mini-ib draw-tool" aria-label={shapeNow.label} title={`${shapeNow.label} (${shapeNow.key})`} aria-pressed={isShape(tool)} onClick={() => setTool(look.shape)}><Glyph name={look.shape} /></button>
              <button type="button" class="ib mini-ib draw-more" aria-label="Other shapes" title="Other shapes" aria-haspopup="menu" aria-expanded={menu?.kind === "shapes"} onClick={openMenu("shapes")}><svg width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3.5l3 3 3-3" /></svg></button>
            </span>
            {toolButton("text", "Text", "T")}
            {toolButton("eraser", "Eraser", "E")}
          </div>
          <div class="draw-look">
            {kind && kind !== "eraser" && (
              // biome-ignore lint/a11y/useSemanticElements: a few buttons under one name; a fieldset brings a form's box
              <div class="draw-colours" role="group" aria-label="Colour">
                {swatches.map((s) => <button key={s.c} type="button" class="draw-colour" aria-label={s.name} title={s.name} aria-pressed={colourNow === s.c} style={{ "--shade": s.shade }} onClick={() => setColour(s.c)} />)}
              </div>
            )}
            {kind && (
              // biome-ignore lint/a11y/useSemanticElements: a few buttons under one name; a fieldset brings a form's box
              <div class="draw-widths" role="group" aria-label={kind === "text" || kind === "eraser" ? "Size" : "Width"}>
                {WIDTHS[kind].map((w, i) => (
                  <button key={w} type="button" class="ib mini-ib draw-width" aria-label={WIDTH_NAMES[kind][i]} title={WIDTH_NAMES[kind][i]} aria-pressed={widthNow === i} onClick={() => setWidth(i)}>
                    {kind === "text" ? <span style={{ fontSize: `${11 + i * 4}px` }}>A</span> : <i style={{ width: `${5 + i * 5}px`, height: `${5 + i * 5}px` }} />}
                  </button>
                ))}
              </div>
            )}
            {canFill && <button type="button" class="ib mini-ib draw-tool" aria-label="Fill" title="Fill" aria-pressed={fillNow} onClick={setFill}><Glyph name="fill" /></button>}
            {tool === "eraser" && !some.length && <button type="button" class="btn sm ghost draw-whole" aria-pressed={look.whole} title="Take away a whole line at a touch" onClick={() => setLook((l) => ({ ...l, whole: !l.whole }))}>Whole lines</button>}
            {some.length > 0 && <><IconButton icon="copy" label="Duplicate" shortcut="Mod+D" onClick={twice} /><IconButton icon="trash" label="Remove" shortcut="Delete" onClick={() => { remove(); stage.current?.focus({ preventScroll: true }); }} /></>}
          </div>
          <div class="draw-steps">
            <IconButton icon="undo" label="Undo" shortcut="Mod+Z" disabled={!steps.past.length} onClick={() => { endWriting(); undo(); }} />
            <IconButton icon="redo" label="Redo" shortcut="Mod+Shift+Z" disabled={!steps.next.length} onClick={() => { endWriting(); redo(); }} />
            <IconButton icon="more" label="Page and more" haspopup="menu" expanded={menu?.kind === "more"} onClick={openMenu("more")} />
          </div>
        </div>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a page to draw on, which has keys of its own */}
        <div ref={stage} class="draw-stage" role="application" tabIndex={0} aria-label={`Page. ${sayAll(doc.items)}.`} aria-describedby="draw-keys"
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={(e) => onUp(e)} onPointerCancel={(e) => onUp(e, true)} onPointerLeave={() => { if (!act.current && rubAt.current) { rubAt.current = null; soon(); } }}
          onDblClick={(e) => { if (tool !== "select") return; const hit = itemAt(doc.items, spot(e), 6 / view.current.zoom); if (hit?.k === "text") write(hit, false); }} onContextMenu={(e) => e.preventDefault()}>
          <canvas ref={base} /><canvas ref={top} />
          {!doc.items.length && !writing && <p class="draw-hint" aria-hidden="true">{tool === "text" ? "Press where the words go" : "Draw here"}</p>}
          {writing && <textarea ref={box} key={writing.item.id} class="draw-write" aria-label="Text on the page" defaultValue={writing.item.t} spellcheck style={{ color: shadeOf(writing.item.c, dark), fontFamily: LETTERS, lineHeight: LINE_HEIGHT, fontWeight: 500 }}
            onInput={placeBox} onPointerDown={(e) => e.stopPropagation()} />}
          {/* biome-ignore lint/a11y/useSemanticElements: a few buttons under one name; a fieldset brings a form's box */}
          <div class="draw-zoom" role="group" aria-label="View">
            <button type="button" class="ib mini-ib draw-tool" aria-label="Move the page" title="Move the page (M, or hold Space)" aria-pressed={tool === "hand"} onClick={() => setTool(tool === "hand" ? "pen" : "hand")}><Glyph name="hand" size={15} /></button>
            <IconButton icon="minus" size={14} label="Zoom out" shortcut="Mod+-" disabled={zoom <= LEAST} onClick={() => zoomAt(zoom / 1.25)} />
            <button type="button" class="draw-percent" title="Show all of it" aria-label={`Zoom ${Math.round(zoom * 100)} percent. Show all of it`} onClick={showAll}>{Math.round(zoom * 100)}%</button>
            <IconButton icon="plus" size={14} label="Zoom in" shortcut="Mod+=" disabled={zoom >= MOST} onClick={() => zoomAt(zoom * 1.25)} />
          </div>
        </div>
        <p id="draw-keys" class="sr-only">Pick a tool above. Enter puts a shape or text in the middle, N goes to the next thing on the page, the arrow keys move it and Delete removes it.</p>
        <span class="sr-only" role="status">{said}</span>
        {problem && <div class="draw-problem"><ErrorNote error={problem} /></div>}
      </div>
      {menu?.kind === "shapes" && (
        <Popover x={menu.x} y={menu.y} width={180} label="Shapes" onClose={() => setMenu(null)}>
          {SHAPES.map((s) => <MenuItem key={s.id} check={look.shape === s.id} shortcut={s.key} onClick={() => { setMenu(null); setTool(s.id); }}><span class="draw-shape"><Glyph name={s.id} size={14} />{s.label}</span></MenuItem>)}
        </Popover>
      )}
      {menu?.kind === "more" && (
        <Popover x={menu.x} y={menu.y} width={232} label="Page and more" onClose={() => setMenu(null)}>
          {PAGES.map((p) => <MenuItem key={p} check={doc.page === p} onClick={() => { setMenu(null); commit({ ...live.current.steps.now, page: p }, `${PAGE_NAMES[p]}.`); }}>{PAGE_NAMES[p]}</MenuItem>)}
          <MenuSep />
          <MenuItem icon="trash" disabled={!doc.items.length} onClick={() => { setMenu(null); endWriting(); pick([]); withItems([], "The page is empty. Undo brings it back."); }}>Clear the page</MenuItem>
        </Popover>
      )}
    </Dialog></Portal>
  );
}
