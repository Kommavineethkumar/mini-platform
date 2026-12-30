// The colour bar: a small row of colours just above the selection, so recolouring is one press away without opening
// Inspect. Beside the colours is how lines and shapes are drawn (StylePicker.tsx), then how large the words are, or for one shape without any, Add text. It shows only when something that has a colour or words is selected (not for cards of other apps' things alone), and steps aside while the board is moving
// (a drag, a resize, a pan, a zoom, or shapes gliding to where Align, Distribute or Tidy put them), while text is being typed, while presenting and for people who can only read.
import { mapOf } from "./codemap/since";
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, MenuItem, Popover } from "@mini/kit";
import { isBox, isConnector, type Doc, type DocOp, type Rect, type ShapeId } from "./model";
import { isLocked } from "./layerFlags";
import type { Viewport } from "./tools";
import { FILL_LABEL } from "./review";
import { ZOOM_EASE_MS } from "./motion";
import { onGlide } from "./glideSignal";
import { FRAME_LABEL } from "./textLayout";
import { isArtKind } from "./art";
import { cardOf } from "./cards";
import { pictureOf } from "./pictures";
import { thingOf } from "./things";
import { pageOf } from "./pages/page";
import { rememberStickyColour } from "./stickyColour";
import { openStyle, StyleGlyph } from "./StylePicker";
import { stylable } from "./styling";
import { sizableIn, sizeNow, TEXT_SIZES, type SizeChoice } from "./textSize";
import { WordsButton } from "./WordsBar";
import { wordsNow, wordyIn, type WordChange } from "./wordOps";
import { BAR_FILLS, BAR_MARGIN, barSize, colourOps, colourable, currentColour, dockRoom, fingerSized, inSight, overAdd, placeBar, roomRound, screenBounds, type BarFill, type ScreenRect } from "./recolour";

/** How tall a frame's name is above the frame, with the space round it, and about how wide its words are, in screen pixels at any zoom. */
const TITLE = FRAME_LABEL.size + 2 * FRAME_LABEL.gap;
const nameWidth = (text: string | undefined): number => (text?.trim() || FRAME_LABEL.fallback).length * FRAME_LABEL.size * 0.6;

/** How long after the last wheel tick the bar waits before it comes back. */
const WHEEL_REST_MS = 250;

export interface ColourBarProps {
  doc: Doc;
  /** A shape's box on the board, in board coordinates. */
  bounds(id: ShapeId): Rect | undefined;
  selection: readonly ShapeId[];
  vp: Viewport;
  stageRef: RefObject<HTMLDivElement>;
  /** Read-only, presenting, editing text, looking at history: no bar. */
  off: boolean;
  /** Writes the ops as one undoable step; false when nothing was written. */
  commit(ops: DocOp[]): boolean;
  /** Draws the words of the selected shapes at this size; absent, the size is not offered. */
  setTextSize?(size: SizeChoice): void;
  /** Changes how the words of the selected shapes look (wordOps.ts); absent, only their size is offered. */
  setWords?(change: WordChange): void;
  /** Opens the editor on a shape that has no words yet; absent, that is not offered. */
  addText?(id: ShapeId): void;
  /** Says what happened to screen readers. */
  say?(text: string): void;
  /** The bar's mousedown (keymap.ts `keepBoardKeys`): a press on a chip leaves the keyboard on the board. */
  keepKeys?(e: MouseEvent): void;
  /** The shapes whose boxes may meet a board rect (the board's spatial index), so the bar can keep clear of them. */
  near?(r: Rect): readonly ShapeId[];
  /** Room taken right under the selection by a bar of its own (StackTools.tsx), in pixels. */
  foot?: number;
  /** Room taken round the selection by the "+" buttons of Add the next shape (sprout.ts), in pixels. */
  round?: number;
}

/** True while the board is moving under the bar: a press on the canvas until it lifts, a wheel, a zoom that eases, a glide. */
export function useBoardMoving(stageRef: RefObject<HTMLDivElement>, vp: Viewport): boolean {
  const [pressed, setPressed] = useState(false);
  const [settling, setSettling] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const rest = (ms: number) => {
    setSettling(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSettling(false), ms);
  };
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const down = (e: PointerEvent) => { if (e.target instanceof HTMLCanvasElement) setPressed(true); };
    const up = () => setPressed(false);
    const wheel = () => rest(WHEEL_REST_MS);
    const win = stage.ownerDocument.defaultView;
    stage.addEventListener("pointerdown", down);
    stage.addEventListener("wheel", wheel, { passive: true });
    win?.addEventListener("pointerup", up);
    win?.addEventListener("pointercancel", up);
    return () => {
      stage.removeEventListener("pointerdown", down);
      stage.removeEventListener("wheel", wheel);
      win?.removeEventListener("pointerup", up);
      win?.removeEventListener("pointercancel", up);
      clearTimeout(timer.current);
    };
  }, [stageRef.current]);
  // Align, Distribute or Tidy: the shapes glide to their new place; the bar comes back once they are there, not before.
  useEffect(() => onGlide(rest), []);
  // A zoom button or Zoom to fit eases the picture for a moment after the viewport has moved: wait for it.
  const seen = useRef(vp);
  useEffect(() => {
    const was = seen.current;
    seen.current = vp;
    if (was.x !== vp.x || was.y !== vp.y || was.zoom !== vp.zoom) rest(ZOOM_EASE_MS);
  }, [vp.x, vp.y, vp.zoom]);
  return pressed || settling;
}

/**
 * How much a place for the bar (stage pixels) hides of the shapes beside the selection, 0 when no shape that is not
 * selected meets it, leaving out a frame the selection sits in (the bar is over its empty inside, not its content). No
 * frame's name is covered either, that one's included: it stands just above the frame's top left corner.
 */
function coveredBy(p: ColourBarProps, picked: readonly Rect[]): (r: ScreenRect) => number {
  const mine = new Set(p.selection);
  const within = (o: Rect) => picked.every((r) => r.x >= o.x && r.y >= o.y && r.x + r.w <= o.x + o.w && r.y + r.h <= o.y + o.h);
  return (r) => {
    const z = p.vp.zoom || 1;
    const b: Rect = { x: p.vp.x + r.x / z, y: p.vp.y + r.y / z, w: r.w / z, h: r.h / z };
    const high = TITLE / z;
    let sum = 0;
    // One that only touches the bar counts a little too: a place that touches nothing is better still.
    const hide = (o: Rect) => { sum += Math.max(1, (Math.min(o.x + o.w, b.x + b.w) - Math.max(o.x, b.x)) * z * (Math.min(o.y + o.h, b.y + b.h) - Math.max(o.y, b.y)) * z); };
    for (const id of p.near?.({ ...b, h: b.h + high }) ?? []) {
      if (mine.has(id)) continue;
      const o = p.bounds(id);
      const at = p.doc.get(id);
      if (o && isBox(at) && at.kind === "frame" && o.x <= b.x + b.w && o.x + Math.min(o.w, nameWidth(at.text) / z) >= b.x && o.y - high <= b.y + b.h && o.y >= b.y) hide({ x: o.x, y: o.y - high, w: Math.min(o.w, nameWidth(at.text) / z), h: high });
      if (!o || o.x > b.x + b.w || o.x + o.w < b.x || o.y > b.y + b.h || o.y + o.h < b.y) continue;
      if (p.doc.get(id)?.kind === "frame" && within(o)) continue;
      // A line is thin: its box is mostly empty ground.
      if (isConnector(at)) sum += 1; else hide(o);
    }
    return sum;
  };
}

/** How large the words of the selection are: one button, and the sizes in a small menu over it. */
function SizeButton({ now, set }: { now: SizeChoice | null; set: (size: SizeChoice) => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const name = TEXT_SIZES.find(([size]) => size === now)?.[1] ?? "mixed";
  return (
    <>
      <button type="button" class="size-chip" title="Text size" aria-label={`Text size: ${name}`} aria-haspopup="menu" aria-expanded={at !== null}
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: r.left, y: r.bottom + 4 }); }}>Aa</button>
      {at && (
        <Popover x={at.x} y={at.y} width={160} onClose={() => setAt(null)} label="Text size">
          {TEXT_SIZES.map(([size, label]) => <MenuItem key={size} check={now === size} onClick={() => { setAt(null); set(size); }}>{label}</MenuItem>)}
        </Popover>
      )}
    </>
  );
}

/** About how wide "Add text" is with the gap before it, in screen pixels (styles.css `.add-text`). */
const ADD_TEXT = 82;
/** The one shape selected, when it can hold words and has none: a press on it selects, so how to write in it is said here. */
export function wordless(doc: Doc, selection: readonly ShapeId[]): ShapeId | null {
  const id = selection.length === 1 ? selection[0] : undefined, s = id === undefined ? undefined : doc.get(id);
  return id !== undefined && isBox(s) && s.kind !== "frame" && s.kind !== "text" && s.kind !== "table" && s.kind !== "drawing" && !isArtKind(s.kind) && !s.text?.trim() && !isLocked(s) && !cardOf(s) && !thingOf(s, false) && !pageOf(s) && !pictureOf(s) ? id : null;
}

export function ColourBar(p: ColourBarProps) {
  const moving = useBoardMoving(p.stageRef, p.vp);
  // A locked shape keeps its colour, so with nothing else selected there is no bar.
  const ids = p.selection.filter((id) => colourable(p.doc.get(id)) && !isLocked(p.doc.get(id)) && !mapOf(p.doc.get(id))); // a map of code has its colours from its folders
  const { setTextSize, setWords } = p, sized = setTextSize ? sizableIn(p.doc, p.selection) : [], looks = setWords ? wordsNow(p.doc, wordyIn(p.doc, p.selection)) : null;
  // Cards of other apps' things have a button of their own under them; their colour is in Inspect.
  if (p.off || moving || !(ids.length || sized.length) || p.selection.every((id) => thingOf(p.doc.get(id), false) || pageOf(p.doc.get(id)))) return null;
  // The bar sits off the whole selection, not only the shapes it colours: a text shape selected with them stays in sight.
  const rects = p.selection.map((id) => p.bounds(id)).filter((r): r is Rect => !!r);
  const box = screenBounds(rects, p.vp);
  // A frame's title sits just above it (the same size at any zoom): the bar keeps clear of it rather than covering it.
  const title = p.selection.some((id) => p.doc.get(id)?.kind === "frame") ? TITLE : 0;
  const foot = p.foot ?? 0, named = box && (title || foot) ? { ...box, y: box.y - title, h: box.h + title + foot } : box, sel = named && p.round ? roomRound(named, p.round) : named;
  const stage = p.stageRef.current;
  if (!sel || !stage || !inSight(sel, { w: stage.clientWidth, h: stage.clientHeight })) return null;
  const empty = p.addText ? wordless(p.doc, p.selection) : null;
  const { lines, boxes } = stylable(p.doc, p.selection), styled = lines.length + boxes.length > 0;
  const chips = barSize((ids.length ? BAR_FILLS.length : 0) + (sized.length ? 1 : 0) + (styled ? 1 : 0), fingerSized()), whole = empty ? chips.w + ADD_TEXT : chips.w;
  // On a phone the row can be wider than the board: it is as wide as there is room for, and scrolls sideways (styles.css).
  const size = { ...chips, w: stage.clientWidth ? Math.min(whole, stage.clientWidth - 2 * BAR_MARGIN) : whole };
  const at = placeBar(sel, size, { w: stage.clientWidth, h: stage.clientHeight - dockRoom(stage) }, p.near && coveredBy(p, rects));
  const now = currentColour(p.doc, ids);
  const pick = (fill: BarFill) => {
    // The next sticky placed takes this colour too, so a run of stickies looks alike.
    if (ids.some((id) => p.doc.get(id)?.kind === "sticky")) rememberStickyColour(fill);
    const ops = colourOps(p.doc, ids, fill);
    if (!ops.length || !p.commit(ops)) return;
    p.say?.(`${ids.length === 1 ? "Colour" : `Colour of ${ids.length} shapes`} changed to ${FILL_LABEL[fill]}.`);
  };
  return (
    // A group, not a toolbar: Tab reaches each chip, and a toolbar would promise arrow keys between them instead.
    // Keyed by the selection: a new one (Duplicate, Select all, an undo) brings the bar in afresh at its new place,
    // fading in with the selection outline, instead of jumping there.
    <div key={p.selection.join(" ")} class="colour-bar" role="group" aria-label={!ids.length ? looks ? "Text" : "Text size" : ids.length === 1 ? "Colour" : `Colour of ${ids.length} shapes`}
      data-below={at.below ? "" : undefined} data-over-add={overAdd(at.x, at.y, size.w, stage.clientWidth) ? "" : undefined} style={{ left: at.x, top: at.y }} onMouseDown={p.keepKeys}>
      {ids.length > 0 && BAR_FILLS.map((f) => (
        <button key={f} type="button" class="colour-chip" data-fill={f} title={FILL_LABEL[f]} aria-label={FILL_LABEL[f]} aria-pressed={now === f}
          onClick={() => pick(f)}>
          {now === f && <Icon name="check" size={14} />}
        </button>
      ))}
      {styled && <button type="button" class="style-chip" title={boxes.length ? lines.length ? "Line and shape style" : "Shape style" : "Line style"} aria-label={boxes.length ? lines.length ? "Line and shape style" : "Shape style" : "Line style"} aria-haspopup="dialog" onClick={openStyle}><StyleGlyph /></button>}
      {setTextSize && setWords && looks ? <WordsButton now={looks} size={sizeNow(p.doc, sized)} act={setWords} setSize={setTextSize} /> : setTextSize && sized.length > 0 && <SizeButton now={sizeNow(p.doc, sized)} set={setTextSize} />}
      {empty && <button type="button" class="size-chip add-text" title="Double-click the shape or press Enter to write in it" onClick={() => p.addText?.(empty)}>Add text</button>}
    </div>
  );
}
