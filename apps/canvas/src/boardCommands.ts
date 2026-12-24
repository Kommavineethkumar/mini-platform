// The one place the Canvas's own commands are put in the registry (commands.ts). A new feature adds a line to
// `boardCommands`, or calls `commands.register(...)` from its own file: both end up in the same menu.
import { clipChoice } from "./clip";
import { needsEditable, needsEditableSelection, needsSelection, type Command, type CommandContext, type Registry } from "./commands";
import type { ShapeId } from "./model";
import type { OrderSide } from "./stacking";
import type { Tool } from "./tools";

/** A panel the toolbar can open. */
export interface PanelEntry { id: string; label: string; available: boolean; open: boolean; show: () => void }

/** What the commands do, read at the moment one runs: App.tsx hands its current functions. */
export interface BoardActions {
  tools: readonly { value: Tool; label: string; key: string }[];
  setTool(tool: Tool): void;
  travel(dir: "undo" | "redo"): void;
  canUndo: boolean;
  canRedo: boolean;
  removeSelection(): void;
  duplicateSelection(): void;
  reorderSelection(side: OrderSide): void;
  selectAll(): void;
  /** Select the next shape as the board is read, or the one before. */
  walk?(dir: 1 | -1): void;
  zoomBy(factor: number): void;
  fit(): void;
  /** The overview in the stage's corner: whether it is wanted, and the switch. Absent: no overview to show. */
  overview?: { on: boolean; set(on: boolean): void };
  panels: readonly PanelEntry[];
  /** Start presenting, from this frame when it is a slide. */
  present(from: ShapeId | null): void;
  /** Whether the board has a frame to present. */
  hasSlides: boolean;
  copyLink(ids: readonly ShapeId[], what: "frame" | "selection"): void;
  /** Pan and zoom to these shapes and select them. */
  goTo(ids: readonly ShapeId[]): void;
  /** Make the frames among these clip what they hold to their own box, or stop: one undo step. */
  clipFrames(ids: readonly ShapeId[], on: boolean): void;
}

const oneFrame = (ctx: CommandContext): ShapeId | null => {
  const [id] = ctx.selection;
  return id && ctx.selection.length === 1 && ctx.doc.get(id)?.kind === "frame" ? id : null;
};
const idle = (ctx: CommandContext): boolean => !ctx.presenting;
/** Whether the selection has a frame that could be made to clip (`on`) or to stop, on a board that can be changed. */
const canClip = (ctx: CommandContext, on: boolean): boolean => {
  if (!idle(ctx) || !needsEditableSelection(ctx)) return false;
  const now = clipChoice(ctx.doc, ctx.selection);
  return now === "mixed" || now === (on ? "off" : "on");
};

/** The Canvas's standing commands. `act()` is read when a command runs or is asked whether it applies. */
export function boardCommands(act: () => BoardActions): Command[] {
  const a = act();
  return [
    ...a.tools.map((t): Command => ({
      id: `tool.${t.value}`, label: `${t.label} tool`, shortcut: t.key.toUpperCase(), keywords: ["draw", "add"],
      enabled: (ctx) => idle(ctx) && needsEditable(ctx), run: () => act().setTool(t.value),
    })),
    { id: "edit.undo", label: "Undo", shortcut: "Mod+Z", enabled: (ctx) => idle(ctx) && needsEditable(ctx) && act().canUndo, run: () => act().travel("undo") },
    { id: "edit.redo", label: "Redo", shortcut: "Mod+Shift+Z", enabled: (ctx) => idle(ctx) && needsEditable(ctx) && act().canRedo, run: () => act().travel("redo") },
    { id: "edit.delete", label: "Delete selection", shortcut: "Delete", keywords: ["remove"], enabled: (ctx) => idle(ctx) && needsEditableSelection(ctx), run: () => act().removeSelection() },
    { id: "edit.duplicate", label: "Duplicate selection", keywords: ["copy", "clone"], enabled: (ctx) => idle(ctx) && needsEditableSelection(ctx), run: () => act().duplicateSelection() },
    { id: "order.front", label: "Bring to front", shortcut: "]", keywords: ["reorder", "arrange"], enabled: (ctx) => idle(ctx) && needsEditableSelection(ctx), run: () => act().reorderSelection("front") },
    { id: "order.back", label: "Send to back", shortcut: "[", keywords: ["reorder", "arrange"], enabled: (ctx) => idle(ctx) && needsEditableSelection(ctx), run: () => act().reorderSelection("back") },
    { id: "order.forward", label: "Bring forward", shortcut: "Shift+]", keywords: ["reorder", "arrange", "up", "one step"], enabled: (ctx) => idle(ctx) && needsEditableSelection(ctx), run: () => act().reorderSelection("forward") },
    { id: "order.backward", label: "Send backward", shortcut: "Shift+[", keywords: ["reorder", "arrange", "down", "one step"], enabled: (ctx) => idle(ctx) && needsEditableSelection(ctx), run: () => act().reorderSelection("backward") },
    { id: "edit.selectAll", label: "Select all", shortcut: "Mod+A", enabled: (ctx) => idle(ctx) && ctx.doc.size > 0, run: () => act().selectAll() },
    { id: "select.next", label: "Select the next shape", shortcut: "PageDown", keywords: ["go through", "walk", "keyboard"], enabled: (ctx) => idle(ctx) && ctx.doc.size > 0, run: () => act().walk?.(1) },
    { id: "select.previous", label: "Select the previous shape", shortcut: "PageUp", keywords: ["go through", "walk", "back", "keyboard"], enabled: (ctx) => idle(ctx) && ctx.doc.size > 0, run: () => act().walk?.(-1) },
    { id: "view.fit", label: "Zoom to fit", shortcut: "Shift+1", keywords: ["whole board", "everything"], enabled: idle, run: () => act().fit() },
    { id: "view.zoomIn", label: "Zoom in", shortcut: "Mod+=", keywords: ["bigger", "closer"], enabled: idle, run: () => act().zoomBy(1.25) },
    { id: "view.zoomOut", label: "Zoom out", shortcut: "Mod+-", keywords: ["smaller", "further"], enabled: idle, run: () => act().zoomBy(1 / 1.25) },
    { id: "view.overview.show", label: "Show overview", keywords: ["mini-map", "minimap", "map", "where am I"], enabled: (ctx) => idle(ctx) && act().overview?.on === false, run: () => act().overview?.set(true) },
    { id: "view.overview.hide", label: "Hide overview", keywords: ["mini-map", "minimap", "map"], enabled: (ctx) => idle(ctx) && act().overview?.on === true, run: () => act().overview?.set(false) },
    ...a.panels.map((p): Command => ({
      id: `panel.${p.id}`, label: `Open ${p.label}`, keywords: ["panel", "show"],
      enabled: (ctx) => { const now = act().panels.find((x) => x.id === p.id); return idle(ctx) && !!now && now.available && !now.open; },
      run: () => act().panels.find((x) => x.id === p.id)?.show(),
    })),
    { id: "present.start", label: "Present frames as slides", keywords: ["slideshow", "presentation", "play", "deck"], enabled: (ctx) => idle(ctx) && act().hasSlides, run: (ctx) => act().present(oneFrame(ctx)) },
    { id: "frame.clip", label: "Clip frame contents", keywords: ["crop", "mask", "hide", "overflow", "cut"], enabled: (ctx) => canClip(ctx, true), run: (ctx) => act().clipFrames(ctx.selection, true) },
    { id: "frame.unclip", label: "Show all frame contents", keywords: ["clip", "crop", "mask", "overflow", "uncut"], enabled: (ctx) => canClip(ctx, false), run: (ctx) => act().clipFrames(ctx.selection, false) },
    { id: "link.frame", label: "Copy link to this frame", keywords: ["share", "url"], enabled: (ctx) => oneFrame(ctx) !== null, run: (ctx) => { const id = oneFrame(ctx); if (id) act().copyLink([id], "frame"); } },
    { id: "link.selection", label: "Copy link to selection", keywords: ["share", "url"], enabled: needsSelection, run: (ctx) => act().copyLink(ctx.selection, "selection") },
  ];
}

/** "Go to frame: <name>" for each frame on the board, in layers order. */
export function frameCommands(frames: readonly { id: ShapeId; name: string }[], act: () => BoardActions): Command[] {
  return frames.map(({ id, name }): Command => ({
    id: `frame.go:${id}`, label: `Go to frame: ${name}`, keywords: ["jump", "navigate"],
    enabled: (ctx) => idle(ctx) && ctx.doc.has(id), run: () => act().goTo([id]),
  }));
}

/** Puts these in the registry. Returns what takes them out again. */
export function registerAll(registry: Registry<CommandContext>, list: readonly Command[]): () => void {
  const undo = list.map((c) => registry.register(c));
  return () => { for (const u of undo) u(); };
}
