// The tools on a selected stack (autoStack.ts): the spaces between its items and round them can be pulled, and a small bar under it says
// which way it runs and how its items line up, with every number behind one button. Nothing is written until a pull ends, so it is one
// undo step; until then the board draws the stack as it would be (`attempt`).
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, Popover } from "@mini/kit";
import { GAP_MAX, PAD_MAX, STACK_ALIGNS, STACK_DIRS, gripsOf, settleStacks, stackOf, stackOps, type Stack, type StackGrip } from "./autoStack";
import { useBoardMoving } from "./ColourBar";
import { isLocked } from "./layerFlags";
import { transact, type DocOp, type ShapeId } from "./model";
import { BAR_GAP, BAR_MARGIN, dockRoom, fingerSized, inSight, screenBounds } from "./recolour";
import type { Layout } from "./spatial";
import { ALIGN_LABEL, DIR_LABEL, StackFields, StackIcon, type StackChange } from "./StackFields";
import type { Viewport } from "./tools";
import { isTranslation } from "./transform";

export interface StackActs {
  /** Changes what these stacks keep, as one undo step. */
  set(ids: readonly ShapeId[], change: StackChange): void;
  /** Turns a stack back into loose items, where they stand. */
  loose(id: ShapeId): void;
  /** Keeps the frame and lets its items stand where they are put. */
  plain(ids: readonly ShapeId[]): void;
  /** Draws the board as if these were written; null for as it is. */
  attempt(ops: DocOp[] | null): void;
}

const PANEL = 300;
const BAR = { w: 7 * 28 + 6 * 2 + 18 + 8, h: 36 }, BAR_TOUCH = { w: 7 * 44 + 6 * 2 + 18 + 8, h: 52 };
/** The room the bar takes under the one selected stack, which the colours keep clear of (ColourBar.tsx). */
export const stackFoot = (doc: Layout["doc"], selection: readonly ShapeId[]): number => (selection.length === 1 && stackOf(doc.get(selection[0] as ShapeId)) ? BAR_GAP + (fingerSized() ? BAR_TOUCH : BAR).h : 0);
/** Shorter than this on the screen, a stack has no room for grips of its own. */
const LEAST = 72;

export function StackTools(p: { layout: Layout; selection: readonly ShapeId[]; vp: Viewport; stageRef: RefObject<HTMLDivElement>; off: boolean; acts: StackActs; keepKeys?: (e: MouseEvent) => void }) {
  const moving = useBoardMoving(p.stageRef, p.vp), [id, more] = p.selection;
  const [panel, setPanel] = useState<{ x: number; y: number } | null>(null);
  const [pull, setPull] = useState<{ what: "gap" | "pad"; n: number; at: number } | null>(null);
  const [hot, setHot] = useState<"gap" | "pad" | null>(null);
  const { doc, tree } = p.layout, frame = id === undefined || more !== undefined ? undefined : doc.get(id), stack = isLocked(frame) ? undefined : stackOf(frame);
  const shown = !!stack && !p.off, key = shown ? id : null;
  useEffect(() => { setPanel(null); setPull(null); setHot(null); return () => p.acts.attempt(null); }, [key]);
  const box = shown && id !== undefined ? p.layout.bounds(id) : undefined, m = shown && id !== undefined ? p.layout.transform(id) : undefined, stage = p.stageRef.current;
  if (!stack || !shown || id === undefined || !box || !m || !stage || (moving && !pull && !panel)) return null;
  const sel = screenBounds([box], p.vp), room = { w: stage.clientWidth, h: stage.clientHeight - dockRoom(stage) };
  if (!sel || !inSight(sel, room)) return null;
  const { zoom } = p.vp, now: Stack = pull ? { ...stack, [pull.what]: pull.n } : stack;
  // Turned, its spaces lie askew: they are set in the panel then.
  const roomy = isTranslation(m) && sel.w >= LEAST && sel.h >= LEAST;
  // While one is pulled the grips stand where the board draws the stack, not where it still is.
  const trial = pull ? transact(doc, settleStacks(doc, stackOps(doc, tree, [id], { [pull.what]: pull.n })).ops).doc : doc, grips = roomy ? gripsOf(trial, tree, id) : [];
  const size = fingerSized() ? BAR_TOUCH : BAR, x = Math.round(Math.max(BAR_MARGIN, Math.min(sel.x + sel.w / 2 - size.w / 2, room.w - size.w - BAR_MARGIN)));
  const y = Math.round(Math.max(BAR_MARGIN, Math.min(sel.y + sel.h + BAR_GAP, room.h - size.h - BAR_MARGIN)));
  const attempt = (what: "gap" | "pad", n: number, at: number) => { setPull({ what, n, at }); p.acts.attempt(stackOps(doc, tree, [id], { [what]: n })); };
  const end = (keep: boolean) => { p.acts.attempt(null); if (pull && keep && pull.n !== stack[pull.what]) p.acts.set([id], { [pull.what]: pull.n }); setPull(null); setHot(null); };
  let gaps = 0, pads = 0;
  return (
    <>
      <div class="stack-grips" data-hot={pull?.what ?? hot ?? undefined}>
        {grips.map((g, i) => {
          const first = g.what === "gap" ? gaps++ === 0 : pads++ === 0;
          return <Grip key={`${g.what} ${i}`} grip={g} first={first} n={now[g.what]} from={stack[g.what]} zoom={zoom} x={(m[4] - p.vp.x) * zoom} y={(m[5] - p.vp.y) * zoom} tip={pull?.what === g.what && pull.at === i}
            onHot={(on) => setHot(on ? g.what : null)} onPull={(n) => attempt(g.what, n, i)} onEnd={end} onStep={(by) => p.acts.set([id], { [g.what]: now[g.what] + by })} />;
        })}
      </div>
      {!pull && <div class="stack-bar" role="group" aria-label="Stack" style={{ left: x, top: y }} onMouseDown={p.keepKeys}>
        {STACK_DIRS.map((d) => <button key={d} type="button" class="stack-chip" title={DIR_LABEL[d]} aria-label={`Run as a ${d}`} aria-pressed={stack.dir === d} onClick={() => p.acts.set([id], { dir: d })}><StackIcon dir={d} /></button>)}
        <span class="stack-rule" aria-hidden="true" />
        {STACK_ALIGNS.map((a) => <button key={a} type="button" class="stack-chip" title={`Align: ${ALIGN_LABEL[stack.dir][a].toLowerCase()}`} aria-label={`Align items: ${ALIGN_LABEL[stack.dir][a].toLowerCase()}`} aria-pressed={stack.align === a} onClick={() => p.acts.set([id], { align: a })}><StackIcon dir={stack.dir} align={a} /></button>)}
        <span class="stack-rule" aria-hidden="true" />
        <button type="button" class="stack-chip" title="Spacing and more" aria-label="Spacing and more" aria-haspopup="dialog" aria-expanded={panel !== null}
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPanel(panel ? null : { x: r.right - PANEL, y: r.bottom + 6 }); }}>
          <Icon name="sliders" size={16} />
        </button>
      </div>}
      {panel && <Popover x={panel.x} y={panel.y} width={PANEL} role="dialog" label="Stack" onClose={() => setPanel(null)}>
        <StackFields now={stack} onChange={(change) => p.acts.set([id], change)} onLoose={() => { setPanel(null); p.acts.loose(id); }} onPlain={() => { setPanel(null); p.acts.plain([id]); }} />
      </Popover>}
    </>
  );
}

function Grip(p: { grip: StackGrip; first: boolean; n: number; from: number; zoom: number; x: number; y: number; tip: boolean; onHot(on: boolean): void; onPull(n: number): void; onEnd(keep: boolean): void; onStep(by: number): void }) {
  const { grip: g, zoom } = p, start = useRef<{ at: number; n: number; pointer: number } | null>(null);
  const along = g.what === "gap" ? g.axis : g.side === "left" || g.side === "right" ? "x" : "y", most = g.what === "gap" ? GAP_MAX : PAD_MAX;
  const left = p.x + g.box.x * zoom, top = p.y + g.box.y * zoom, w = g.box.w * zoom, h = g.box.h * zoom;
  const name = g.what === "gap" ? "Spacing" : "Padding", way = g.what === "pad" && (g.side === "right" || g.side === "bottom") ? -1 : 1;
  return (
    <div class="stack-space" data-what={g.what} style={{ left, top, width: w, height: h }}>
      <div class="stack-grip" data-along={along} role="slider" tabIndex={p.first ? 0 : -1} aria-hidden={p.first ? undefined : true} aria-label={name} aria-valuemin={0} aria-valuemax={most} aria-valuenow={p.n} title={`${name} ${p.n}. Drag to change it.`}
        onContextMenu={(e) => e.preventDefault()}
        onPointerEnter={() => p.onHot(true)} onPointerLeave={() => p.onHot(false)} onFocus={() => p.onHot(true)} onBlur={() => { p.onHot(false); if (start.current) { start.current = null; p.onEnd(false); } }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault(); e.stopPropagation();
          e.currentTarget.setPointerCapture?.(e.pointerId);
          start.current = { at: along === "x" ? e.clientX : e.clientY, n: p.from, pointer: e.pointerId };
        }}
        onPointerMove={(e) => {
          const s = start.current;
          if (!s || s.pointer !== e.pointerId) return;
          e.stopPropagation();
          const raw = s.n + (way * ((along === "x" ? e.clientX : e.clientY) - s.at)) / zoom, n = e.shiftKey ? Math.round(raw / 8) * 8 : Math.round(raw);
          p.onPull(Math.max(0, Math.min(most, n)));
        }}
        onPointerUp={(e) => { if (start.current?.pointer !== e.pointerId) return; e.stopPropagation(); start.current = null; p.onEnd(true); }}
        onPointerCancel={() => { if (start.current) { start.current = null; p.onEnd(false); } }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && start.current) { e.preventDefault(); e.stopPropagation(); start.current = null; p.onEnd(false); return; }
          const by = e.key === "ArrowUp" || e.key === "ArrowRight" ? 1 : e.key === "ArrowDown" || e.key === "ArrowLeft" ? -1 : 0;
          if (!by) return;
          e.preventDefault(); e.stopPropagation();
          p.onStep(by * (e.shiftKey ? 8 : 1));
        }}>
        <span class="stack-pill" aria-hidden="true" />
        {p.tip && <span class="stack-tip" aria-hidden="true">{p.n}</span>}
      </div>
    </div>
  );
}
