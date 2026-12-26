// The style picker: how the selected lines and shapes are drawn, one press away from the colours on the bar over the selection.
// For lines, the route, what stands at each end, the width and the dash. For shapes, the fill, the outline, the corners and the
// shadow. A selection of both has both, each for its own. Every row is a choice of one that shows what the selection has now, and
// nothing chosen where it differs; a pick is one undo step and the board changes under it at once, so the picker opens beside
// what it styles and stays open. Inspect has the same rows (`StyleRows`).
import type { ComponentChildren, JSX, RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Popover, Segmented } from "@mini/kit";
import { commands, needsEditable, type CommandContext } from "./commands";
import { CORNER_CHOICES, DASHES, END_MARKS, LINE_PX, ROUTE_CHOICES, WEIGHTS, dashOf, type CornerChoice, type Dash, type EndMark, type RouteChoice } from "./drawStyle";
import { markInset, markParts } from "./marks";
import { isBox, isConnector, type BoxShape, type Connector, type Doc, type DocOp, type Rect, type ShapeId } from "./model";
import { fingerSized, screenBounds } from "./recolour";
import {
  CORNER_WORDS, DASH_WORDS, FILL_WORDS, MARK_WORDS, ROUTE_WORDS, WEIGHT_WORDS, boxStyleOf, cornersIn, lineStyleOf, pickedWords, rememberLine, sharedStyle, stylable, styleOps,
  type BoxStyle, type EdgeChoice, type FillWay, type StylePick,
} from "./styling";
import type { Viewport } from "./tools";
import "./stylePicker.css";

// ------------------------------------------------------------------ the drawings on the choices

const Glyph = ({ w = 16, children }: { w?: number; children: ComponentChildren }) => (
  <svg width={w} height="16" viewBox={`0 0 ${w} 16`} fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">{children}</svg>
);
const ROUTE_PATH: Readonly<Record<RouteChoice, string>> = { elbow: "M2 12.5h6v-9h6", curve: "M2 12.5c8 0 4-9 12-9", straight: "M2 12.5l12-9" };
const CORNER_PATH: Readonly<Record<CornerChoice, string>> = { square: "M3 13V3h10", soft: "M3 13V7a4 4 0 0 1 4-4h6", round: "M3 13A10 10 0 0 1 13 3" };

/** A short line with the mark at the end it is for: the very parts the board draws (marks.ts). */
function MarkGlyph({ mark, end }: { mark: EndMark; end: "from" | "to" }) {
  const size = 7, line = [{ x: 2, y: 8 }, { x: 18, y: 8 }], cut = markInset(mark, size), x0 = end === "from" ? 2 + cut : 2, x1 = end === "to" ? 18 - cut : 18;
  return (
    <Glyph w={20}>
      <path d={`M${x0} 8H${x1}`} />
      {markParts(line, end, mark, size).map((part, i) => {
        const fill = part.paint === "fill" ? "currentColor" : "none";
        return "r" in part ? <circle key={i} cx={part.at.x} cy={part.at.y} r={part.r} fill={fill} />
          : <path key={i} d={`M${part.points.map((p) => `${p.x} ${p.y}`).join("L")}${part.closed ? "Z" : ""}`} fill={fill} stroke-width={part.paint === "fill" ? 0.5 : undefined} />;
      })}
    </Glyph>
  );
}
const WeightGlyph = ({ of }: { of: EdgeChoice }) => (of === "none"
  ? <Glyph><circle cx="8" cy="8" r="5" /><path d="M4.6 11.4l6.8-6.8" /></Glyph>
  : <Glyph w={20}><path d="M3 8h14" stroke-width={LINE_PX[of]} /></Glyph>);
const DashGlyph = ({ of }: { of: Dash }) => <Glyph w={24}><path d="M2 8h20" stroke-width={of === "dotted" ? 2 : 1.5} stroke-linecap={of === "dotted" ? "round" : "butt"} stroke-dasharray={dashOf(of, of === "dotted" ? 2 : 1.25).join(" ") || undefined} /></Glyph>;
/** Three lines, each wider than the last: the button that opens the picker. */
export const StyleGlyph = () => <Glyph><path d="M2.5 3.5h11" stroke-width="1" /><path d="M2.5 7.5h11" stroke-width="2" /><path d="M2.5 12.5h11" stroke-width="3" /></Glyph>;

/** A choice drawn, not written: its name is its tooltip, and what a screen reader says. */
const drawn = (name: string, glyph: JSX.Element) => <span class="style-pick" title={name}>{glyph}<span class="sr-only">{name}</span></span>;

// ------------------------------------------------------------------ the rows

function Row<T extends string>({ label, about, value, items, onPick }: { label: string; /** Whose it is, for a screen reader: "Outline". */ about?: string; value: T | "mixed"; items: readonly { value: T; label: ComponentChildren }[]; onPick(v: T): void }) {
  const name = about ? `${about} ${label.toLowerCase()}` : label;
  return (
    <div class="style-row">
      <span class="style-row-label" aria-hidden="true">{label}</span>
      <Segmented kind="choice" label={value === "mixed" ? `${name}, mixed` : name} items={[...items]} value={value as T} onChange={(v) => { if (v !== value) onPick(v); }} />
    </div>
  );
}

const ROUTES = ROUTE_CHOICES.map((value) => ({ value, label: <span class="style-pick"><Glyph><path d={ROUTE_PATH[value]} /></Glyph>{ROUTE_WORDS[value]}</span> }));
const MARKS = { from: END_MARKS.map((value) => ({ value, label: drawn(MARK_WORDS[value], <MarkGlyph mark={value} end="from" />) })), to: END_MARKS.map((value) => ({ value, label: drawn(MARK_WORDS[value], <MarkGlyph mark={value} end="to" />) })) };
const LINE_WIDTHS = WEIGHTS.map((value) => ({ value, label: drawn(WEIGHT_WORDS[value], <WeightGlyph of={value} />) }));
const EDGES = (["none", ...WEIGHTS] as const).map((value) => ({ value, label: drawn(WEIGHT_WORDS[value], <WeightGlyph of={value} />) }));
const DASH_PICKS = DASHES.map((value) => ({ value, label: drawn(DASH_WORDS[value], <DashGlyph of={value} />) }));
const FILL_PICKS = (["filled", "sheer", "none"] as const satisfies readonly FillWay[]).map((value) => ({ value, label: FILL_WORDS[value] }));
const CORNERS = CORNER_CHOICES.map((value) => ({ value, label: drawn(CORNER_WORDS[value], <Glyph><path d={CORNER_PATH[value]} /></Glyph>) }));
const SHADOWS = ([["none", "None"], ["soft", "Soft"]] as const satisfies readonly (readonly [BoxStyle["shadow"], string])[]).map(([value, label]) => ({ value, label }));

export interface StyleRowsProps { doc: Doc; selection: readonly ShapeId[]; onPick(pick: StylePick): void }

/** The rows for what is selected: those of its lines, then those of its shapes, each under its name when there are both. Null when nothing selected has a style. */
export function StyleRows({ doc, selection, onPick }: StyleRowsProps) {
  const { lines, boxes } = stylable(doc, selection), both = lines.length > 0 && boxes.length > 0;
  const line = sharedStyle(lines.map((id) => doc.get(id)).filter((s): s is Connector => isConnector(s)).map(lineStyleOf));
  const box = sharedStyle(boxes.map((id) => doc.get(id)).filter((s): s is BoxShape => isBox(s)).map(boxStyleOf));
  if (!line && !box) return null;
  return (
    <div class="style-rows">
      {line && (
        <fieldset class="style-part" aria-label={lines.length === 1 ? "Line" : `${lines.length} lines`}>
          {both && <span class="style-part-name" aria-hidden="true">{lines.length === 1 ? "Line" : `${lines.length} lines`}</span>}
          <Row label="Route" value={line.route} items={ROUTES} onPick={(route) => onPick({ line: { route } })} />
          <Row label="Start" value={line.from} items={MARKS.from} onPick={(from) => onPick({ line: { from } })} />
          <Row label="End" value={line.to} items={MARKS.to} onPick={(to) => onPick({ line: { to } })} />
          <Row label="Width" about="Line" value={line.weight} items={LINE_WIDTHS} onPick={(weight) => onPick({ line: { weight } })} />
          <Row label="Style" about="Line" value={line.dash} items={DASH_PICKS} onPick={(dash) => onPick({ line: { dash } })} />
        </fieldset>
      )}
      {box && (
        <fieldset class="style-part" aria-label={boxes.length === 1 ? "Shape" : `${boxes.length} shapes`}>
          {both && <span class="style-part-name" aria-hidden="true">{boxes.length === 1 ? "Shape" : `${boxes.length} shapes`}</span>}
          <Row label="Fill" value={box.fill} items={FILL_PICKS} onPick={(fill) => onPick({ box: { fill } })} />
          <Row label="Outline" value={box.edge} items={EDGES} onPick={(edge) => onPick({ box: { edge } })} />
          {box.edge !== "none" && <Row label="Style" about="Outline" value={box.dash} items={DASH_PICKS} onPick={(dash) => onPick({ box: { dash } })} />}
          {cornersIn(doc, boxes) && <Row label="Corners" value={box.corners} items={CORNERS} onPick={(corners) => onPick({ box: { corners } })} />}
          <Row label="Shadow" value={box.shadow} items={SHADOWS} onPick={(shadow) => onPick({ box: { shadow } })} />
        </fieldset>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ the picker over the board

const askers = new Set<() => void>();
/** Open the style picker for what is selected: from the bar over it, the right-click menu or the command menu. */
export function openStyle(): void { for (const f of [...askers]) f(); }

/** The one edit a pick makes, and what it leaves behind: the next line drawn looks like the one just styled. */
export function pickStyle(doc: Doc, ids: readonly ShapeId[], pick: StylePick, commit: (ops: DocOp[]) => boolean, say?: (text: string) => void): void {
  const ops = styleOps(doc, ids, pick);
  if (pick.line && stylable(doc, ids).lines.length) rememberLine(pick.line);
  if (ops.length && commit(ops)) say?.(pickedWords(pick, ops.length));
}

/** How wide the picker is, how tall it can be, and how far it keeps from what it styles, in screen pixels. */
const WIDE = 328, TALL = { line: 212, box: 200, pad: 20 }, GAP = 16, EDGE = 8;

/** Where the picker goes: beside the selection, on the side with room for it, so what changes stays in sight; else under or over it. */
export function pickerPlace(sel: Rect, size: { w: number; h: number }, win: { w: number; h: number }): { x: number; y: number } {
  const level = Math.max(EDGE, Math.min(sel.y + sel.h / 2 - size.h / 2, win.h - size.h - EDGE));
  if (sel.x + sel.w + GAP + size.w + EDGE <= win.w) return { x: sel.x + sel.w + GAP, y: level };
  if (sel.x - GAP - size.w >= EDGE) return { x: sel.x - GAP - size.w, y: level };
  const x = Math.max(EDGE, Math.min(sel.x + sel.w / 2 - size.w / 2, win.w - size.w - EDGE)), under = sel.y + sel.h + GAP;
  // With no room anywhere it stands at the foot of the window: most of what it styles shows above it.
  return under + size.h + EDGE <= win.h ? { x, y: under } : sel.y - GAP - size.h >= EDGE ? { x, y: sel.y - GAP - size.h } : { x, y: win.h - size.h - EDGE };
}

export interface StylePickerProps {
  doc: Doc;
  bounds(id: ShapeId): Rect | undefined;
  selection: readonly ShapeId[];
  vp: Viewport;
  stageRef: RefObject<HTMLDivElement>;
  /** Read-only, presenting, editing text, looking at history: no picker. */
  off: boolean;
  /** Writes the ops as one undoable step; false when nothing was written. */
  commit(ops: DocOp[]): boolean;
  say?: ((text: string) => void) | undefined;
}

export function StylePicker(p: StylePickerProps) {
  const [at, setAt] = useState<{ x: number; y: number; w: number; of: string } | null>(null);
  const live = useRef(p);
  live.current = p;
  const pick = (what: StylePick) => { const { off, doc, selection, commit, say } = live.current; if (!off) pickStyle(doc, selection, what, commit, say); };
  const picks = useRef(pick);
  picks.current = pick;
  useEffect(() => {
    const open = () => {
      const { doc, bounds, selection, vp, stageRef, off } = live.current, stage = stageRef.current, { lines, boxes } = stylable(doc, selection);
      if (off || !stage || !(lines.length || boxes.length)) return;
      const box = screenBounds(selection.map((id) => bounds(id)).filter((r): r is Rect => !!r), vp), on = stage.getBoundingClientRect(), win = { w: window.innerWidth, h: window.innerHeight };
      const touch = fingerSized(), w = Math.min(touch ? 380 : WIDE, win.w - 2 * EDGE), h = ((lines.length ? TALL.line : 0) + (boxes.length ? TALL.box : 0)) * (touch ? 1.7 : 1) + TALL.pad;
      const sel = box ? { ...box, x: box.x + on.left, y: box.y + on.top } : { x: on.left, y: on.top, w: 0, h: 0 };
      setAt({ ...pickerPlace(sel, { w, h }, win), w, of: selection.join(" ") });
    };
    askers.add(open);
    const can = (ctx: CommandContext, lines = false) => { if (ctx.presenting || !needsEditable(ctx)) return false; const s = stylable(ctx.doc, ctx.selection); return s.lines.length > 0 || (!lines && s.boxes.length > 0); };
    const undo = [
      commands.register({ id: "style.open", label: "Line and shape style…", keywords: ["border", "outline", "width", "thickness", "dashed", "dotted", "arrow", "arrowhead", "curved", "corners", "rounded", "shadow", "transparent", "opacity"], enabled: (ctx) => can(ctx), run: () => { requestAnimationFrame(open); } }),
      ...ROUTE_CHOICES.map((route) => commands.register({
        id: `line.route:${route}`, label: `Make line ${ROUTE_WORDS[route].toLowerCase()}`, keywords: ["connector", "route", "arrow", ...(route === "curve" ? ["bend", "bezier"] : route === "elbow" ? ["right angle", "corner"] : ["direct"])],
        enabled: (ctx) => can(ctx, true) && ctx.selection.some((id) => { const s = ctx.doc.get(id); return isConnector(s) && lineStyleOf(s).route !== route; }), run: () => picks.current({ line: { route } }),
      })),
    ];
    return () => { askers.delete(open); for (const u of undo) u(); };
  }, []);
  // Another selection, or a board that can no longer be changed: what the picker was about is gone.
  const stays = at !== null && !p.off && at.of === p.selection.join(" ") && p.selection.some((id) => p.doc.has(id));
  useEffect(() => { if (at && !stays) setAt(null); });
  if (!at || !stays) return null;
  return (
    <Popover x={at.x} y={at.y} width={at.w} role="dialog" label="Line and shape style" onClose={() => setAt(null)}>
      <StyleRows doc={p.doc} selection={p.selection} onPick={pick} />
    </Popover>
  );
}
