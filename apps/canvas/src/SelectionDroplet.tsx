// The liquid selection bar (Labs, `labsDroplet`): in place of the colour bar, the kit's Droplet floats above the
// selection. It arrives as one glass bead that names what was picked ("Sticky note", "3 shapes"), then splits into
// drops: the colour (a swatch of the current one, swelling into a menu of colours), the selection commands this person
// reaches for most, More (every other command that acts on the selection) and Done. Which commands get a drop of their
// own is learnt from the command menu's Recent, so the bar takes the shape of how each person works; when a new one
// earns a place, the bar pinches in and splits again with it. While the board moves under it, the drops gather into the
// bead and step aside. People who can only read still get the commands that only read (Copy link), with no colour.
//
// Commands come from the Canvas's one registry (commands.ts), run as the menu runs them, so a feature that adds a
// selection command gets a place here too without knowing this bar exists.
import type { RefObject } from "preact";
import { useEffect, useState } from "preact/hooks";
import { DROP, Droplet, rowSize, type DropItem } from "@mini/kit";
import type { Doc, DocOp, Rect, ShapeId } from "./model";
import type { Viewport } from "./tools";
import { commands, type Command, type CommandContext, type Registry } from "./commands";
import { hintText } from "./CommandMenu";
import { FILL_LABEL } from "./review";
import { kindName } from "./kinds";
import { isLocked } from "./layerFlags";
import { rememberStickyColour } from "./stickyColour";
import { useBoardMoving } from "./ColourBar";
import { BAR_FILLS, BAR_MARGIN, colourOps, colourable, currentColour, dockRoom, fingerSized, inSight, placeBar, roomRound, screenBounds, type BarFill, type ScreenRect } from "./recolour";
import { FRAME_LABEL, LINE } from "./textLayout";
import { EDGE, big, pageOf } from "./pages/page";

/** The Canvas's own `labsDroplet` setting. */
export const dropletLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsDroplet === true;

/** The icon each selection command shows on its drop. A command without one still runs from More. */
export const COMMAND_ICON: Readonly<Record<string, string>> = {
  "style.open": "sliders",
  "edit.duplicate": "copy",
  "order.front": "up",
  "order.back": "down",
  "order.forward": "up",
  "order.backward": "down",
  "link.selection": "link",
  "link.frame": "link",
  "frame.clip": "layers",
  "frame.unclip": "layers",
  "diagram.children": "wand",
  "present.start": "play",
  "mindmap.copy": "copy",
  "mermaid.copy": "copy",
  "edit.delete": "trash",
};

/** Before anything is used: the commands most people reach for first, in the order their drops sit. */
const USUAL = ["style.open", "edit.duplicate", "order.front", "link.selection", "link.frame", "diagram.children", "present.start", "frame.clip", "frame.unclip", "order.back", "mindmap.copy", "mermaid.copy", "edit.delete"];

/** How many commands get a drop of their own; the rest are under More. */
export const QUICK_DROPS = 3;

/** The commands that act on this selection: the ones that apply now and would not without it. */
export function selectionCommands(ctx: CommandContext, registry: Registry = commands): Command[] {
  const without = new Set(registry.available({ ...ctx, selection: [] }).map((c) => c.id));
  return registry.available(ctx).filter((c) => !without.has(c.id));
}

/**
 * Which commands get a drop: the ones used last first (Recent), then the usual ones, and only those with an icon. They
 * sit in one fixed order, so a drop that was just pressed does not move under the pointer. The rest go under More, in
 * the menu's order.
 */
export function pickQuick(list: readonly Command[], recents: readonly string[], max: number = QUICK_DROPS): { quick: Command[]; more: Command[] } {
  const rank = (c: Command) => {
    const r = recents.indexOf(c.id);
    if (r >= 0) return r;
    const u = USUAL.indexOf(c.id);
    return u >= 0 ? 100 + u : 1000;
  };
  const place = (c: Command) => { const u = USUAL.indexOf(c.id); return u >= 0 ? u : USUAL.length; };
  const quick = list.filter((c) => COMMAND_ICON[c.id]).sort((a, b) => rank(a) - rank(b)).slice(0, max).sort((a, b) => place(a) - place(b));
  return { quick, more: list.filter((c) => !quick.includes(c)) };
}

/** What the bead says: the kind of one shape, a count of one kind ("3 sticky notes"), else a count of shapes. */
export function selectionTitle(doc: Doc, ids: readonly ShapeId[]): string {
  const kinds = new Set(ids.map((id) => doc.get(id)?.kind ?? "shape"));
  const [only] = kinds;
  if (ids.length === 1) return only && only !== "shape" ? kindName(only) : "Shape";
  if (kinds.size === 1 && only && only !== "shape") {
    const name = kindName(only).toLowerCase();
    return `${ids.length} ${name === "text" ? "text boxes" : `${name}s`}`;
  }
  return `${ids.length} shapes`;
}

export interface SelectionDropletProps {
  doc: Doc;
  /** A shape's box on the board, in board coordinates. */
  bounds(id: ShapeId): Rect | undefined;
  selection: readonly ShapeId[];
  vp: Viewport;
  stageRef: RefObject<HTMLDivElement>;
  readOnly: boolean;
  presenting: boolean;
  /** Room taken round the selection by the "+" buttons of Add the next shape (sprout.ts), in pixels. */
  round?: number;
  /** Presenting, editing text, looking at history: no bar. */
  off: boolean;
  /** Writes the ops as one undoable step; false when nothing was written. */
  commit(ops: DocOp[]): boolean;
  say?(text: string): void;
  /** The command menu's Recent, newest first. */
  recents: readonly string[];
  /** Runs a command as the menu does, and remembers it under Recent. */
  run(command: Command): void;
  /** Lets go of the selection (Done). */
  clear(): void;
  /** Escape on a drop: back to the board. */
  focusBoard?(): void;
}

/** The selection's box with what stands over a shape at its top (a frame's name, a web page's bar), so the drops are above that and not across it. */
function overNames(sel: ScreenRect, ids: readonly ShapeId[], p: Pick<SelectionDropletProps, "doc" | "bounds" | "vp">, stage: { w: number; h: number }): ScreenRect {
  const name = FRAME_LABEL.size * LINE + FRAME_LABEL.gap;
  let top = sel.y;
  for (const id of ids) {
    const s = p.doc.get(id), page = pageOf(s), r = page || s?.kind === "frame" ? p.bounds(id) : undefined, box = r && screenBounds([r], p.vp);
    // A page large enough to read has its bar over it; a smaller one its name, as a frame has.
    if (box) top = Math.min(top, box.y - (page && big(box, stage) ? EDGE.top : name));
  }
  return { ...sel, y: top, h: sel.y + sel.h - top };
}

export function SelectionDroplet(p: SelectionDropletProps) {
  const moving = useBoardMoving(p.stageRef, p.vp);
  // A feature that registers or removes a command changes what the bar offers.
  const [, changed] = useState(0);
  useEffect(() => commands.subscribe(() => changed((n) => n + 1)), []);
  const ids = p.selection.filter((id) => p.doc.get(id));
  const stage = p.stageRef.current;
  if (p.off || !ids.length || !stage) return null;
  const sel = screenBounds(ids.map((id) => p.bounds(id)).filter((r): r is Rect => !!r), p.vp);
  if (!sel || !inSight(sel, { w: stage.clientWidth, h: stage.clientHeight })) return null;

  const items: DropItem[] = [];
  // A locked shape keeps its colour, as in the colour bar.
  const tinted = p.readOnly ? [] : ids.filter((id) => colourable(p.doc.get(id)) && !isLocked(p.doc.get(id)));
  if (tinted.length) {
    const now = currentColour(p.doc, tinted);
    const pick = (fill: BarFill) => {
      if (tinted.some((id) => p.doc.get(id)?.kind === "sticky")) rememberStickyColour(fill);
      const ops = colourOps(p.doc, tinted, fill);
      if (!ops.length || !p.commit(ops)) return;
      p.say?.(`${tinted.length === 1 ? "Colour" : `Colour of ${tinted.length} shapes`} changed to ${FILL_LABEL[fill]}.`);
    };
    items.push({
      id: "colour",
      label: now ? `Colour: ${FILL_LABEL[now]}` : "Colour: mixed",
      swatch: now ?? "mixed",
      optionsLabel: "Colour",
      options: BAR_FILLS.map((f) => ({ id: f, label: FILL_LABEL[f], swatch: f, checked: now === f, run: () => pick(f) })),
    });
  }
  const ctx: CommandContext = { selection: ids, readOnly: p.readOnly, doc: p.doc, presenting: p.presenting };
  const { quick, more } = pickQuick(selectionCommands(ctx), p.recents);
  for (const c of quick) items.push({ id: c.id, label: c.label, icon: COMMAND_ICON[c.id], hint: c.shortcut && hintText(c.shortcut), run: () => p.run(c) });
  if (more.length) {
    items.push({
      id: "more", label: "More", icon: "more", optionsLabel: "More for the selection",
      options: more.map((c) => ({ id: c.id, label: c.label, icon: COMMAND_ICON[c.id] ?? "zap", hint: c.shortcut && hintText(c.shortcut), run: () => p.run(c) })),
    });
  }
  items.push({ id: "done", label: "Done", text: "Done", gather: true, run: p.clear });

  const touch = fingerSized();
  const w = stage.clientWidth, h = stage.clientHeight - dockRoom(stage);
  const at = placeBar(roomRound(overNames(sel, ids, p, { w, h: stage.clientHeight }), p.round ?? 0), rowSize(items, touch ? DROP.touch : DROP.size), { w, h });
  return (
    <Droplet class="canvas-droplet" label={ids.length === 1 ? "Selection" : `Selection of ${ids.length} shapes`} title={selectionTitle(p.doc, ids)}
      items={items} at={{ x: at.x, y: at.y }} below={at.below} gathered={moving} touch={touch}
      room={{ left: BAR_MARGIN - at.x, right: w - BAR_MARGIN - at.x }} onEscape={p.focusBoard} />
  );
}
