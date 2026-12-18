// Palette commands for arranging panes without a drag or a grip (WCAG 2.5.7 single-pointer alternative), and for
// restoring and undoing the arrangement. Everything routes through `arrange` (frame/Panes.tsx), the one command table
// that pointer, keys, header menu and palette share, so the announcement and the focus target cannot differ.
import { columnSlots, columns } from "../state/layout";
import type { ArrangeAction } from "../state/arrange";
import { announce } from "../state/announce";
import { canUndoLayoutChange, focusView, focused, layout, layoutIsDefault, restoreDefaultArrangement, toast, undoLayoutStep } from "../state/store";
import { arrange, arrangeOps } from "./Panes";
import { labPair } from "../state/labSignals";
import { canRestorePair, pair, pairShape, restorePair } from "../state/pair";
import { focusBeforeOverlay, focusFrontView, focusOrigin } from "./focusReturn";

type Dir = "left" | "right" | "up" | "down";

/** Run on the focused pane, then keep keyboard focus on it (the palette gives focus back as it closes). */
function onFocused(a: (id: string) => ArrangeAction | null): void {
  const it = focused.value;
  if (!it) { announce("No pane is focused.", { priority: "assertive" }); return; }
  const action = a(it.id);
  if (!action) { announce("There is no other pane to swap with.", { priority: "assertive" }); return; }
  const r = arrange(action, it.id);
  if (r.ok) { focusView(r.focus?.itemId ?? it.id); focusFrontView(); }
}

const canRun = (a: ArrangeAction) => { const it = focused.value; return !!it && arrangeOps.can(a, it.id).ok; };

/** The column to swap with: the next one to the right, wrapping to the first. Null with fewer than two panes on screen. */
function nextColumn(id: string): number | null {
  const slots = columnSlots(layout.value, layout.value.mode);
  const at = slots.findIndex((s) => s?.id === id);
  const n = slots.length;
  if (at < 0 || n < 2) return null;
  for (let k = 1; k < n; k++) { const j = (at + k) % n; if (slots[j]) return j; }
  return null;
}

export interface PaneCommand { name: string; title: string; sub: string; keywords: string[]; icon: string; action: (id: string) => ArrangeAction | null }
const MOVE_ICON: Record<Dir, string> = { left: "left", right: "right", up: "move", down: "dock" };

export const PANE_COMMANDS: PaneCommand[] = [
  ...(["left", "right", "up", "down"] as Dir[]).map((dir) => ({
    name: `pane.move.${dir}`, title: `Move pane ${dir}`, icon: MOVE_ICON[dir],
    sub: dir === "up" ? "Back out of the dock into the columns" : dir === "down" ? "Dock the focused pane under the columns" : `Swap the focused pane one column ${dir}`,
    keywords: ["move", "pane", "view", "arrange", "layout", dir, "reorder"],
    action: (): ArrangeAction => ({ kind: "movePane", dir }),
  })),
  { name: "pane.swapNext", title: "Swap with next pane", sub: "Trade places with the pane beside it", keywords: ["swap", "exchange", "switch", "pane", "next", "layout"], icon: "move",
    action: (id) => { const j = nextColumn(id); return j === null ? null : { kind: "moveTo", target: { slot: "pane", index: j } }; } },
  { name: "pane.toNewPane", title: "Move view to new pane", sub: "From the dock or sidebar into a column; a pane view opens beside itself", keywords: ["new pane", "split", "move", "pane", "view", "column", "beside"], icon: "beside",
    action: (id) => {
      const it = layout.value.items.find((i) => i.id === id);
      if (it && it.slot !== "pane") return { kind: "moveTo", target: { slot: "pane", index: Math.min(columns(layout.value).length, layout.value.mode - 1) } };
      return { kind: "attachBeside", side: "right" };
    } },
  { name: "pane.dock", title: "Dock pane", sub: "Stack the focused pane under the columns", keywords: ["dock", "bottom", "stack", "pane", "layout"], icon: "dock", action: () => ({ kind: "split", axis: "row" }) },
  { name: "pane.popOut", title: "Pop pane out to its own window", sub: "Tear the focused pane off", keywords: ["pop out", "window", "detach", "tear off", "pane"], icon: "popout", action: () => ({ kind: "detach" }) },
];

/** Window commands (name → run) and palette entries for `PANE_COMMANDS`. */
export const paneRunners = Object.fromEntries(PANE_COMMANDS.map((c) => [c.name, () => onFocused(c.action)]));
export const paneAvailable = (c: PaneCommand) => () => { const it = focused.value; if (!it) return false; const a = c.action(it.id); return !!a && canRun(a); };

/** "Restore default layout": see `restoreDefaultLayout` for what stays open. The toast is the visible way back. */
export function restoreDefaultCommand(): void {
  const { changed, kept } = restoreDefaultArrangement();
  if (!changed) { announce("The layout is already the default."); return; }
  const text = `Layout restored to default: one pane.${kept ? ` ${kept === 1 ? "1 other view stays" : `${kept} other views stay`} open out of sight; a split brings ${kept === 1 ? "it" : "them"} back.` : ""}`;
  announce(text);
  toast(text, { action: "Undo", icon: "refresh", ttl: 12000, onAction: undoLayoutCommand });
  focusFrontView();
}

/**
 * Commands the palette asks one line about before they run (flow SHL-22), in their own words with their own button and
 * Back. `needed` false skips the line (nothing would change, so there is nothing to ask). The window's menu and other
 * callers of the command by name run it at once, as before; the toast's Undo is the way back either way.
 */
export const COMMAND_QUESTIONS: Record<string, { line: string; button: string; needed: () => boolean }> = {
  "layout.restoreDefault": { line: "Put the panes back to the default? Undo stays in the toast.", button: "Restore", needed: () => !layoutIsDefault() },
};
/** The palette's question for the command `name`, when it should ask now. `always`: a palette in its own window, which
 *  cannot see the main window's panes, asks whatever they are. */
export function commandQuestion(name: string | undefined, opts: { always?: boolean } = {}): { line: string; button: string } | null {
  const q = name ? COMMAND_QUESTIONS[name] : undefined;
  return q && (opts.always || q.needed()) ? { line: q.line, button: q.button } : null;
}

/** "Undo layout change": one step back through restore, preset, saved layout, move, swap and dock. */
export function undoLayoutCommand(): void {
  // Kin round one hundred and twenty: when this undoes a press that moved a Browser tab to a new view, the tab goes back to
  // the pane it left first, and that step puts the panes back and says so itself (round one hundred and twenty-three: through
  // `undoLayoutStep`, which the desk's own Undo and other Undo toasts share).
  const r = undoLayoutStep();
  if (typeof r !== "boolean") { void r.then((back) => { if (back) focusFrontView(); }); return; }
  if (!r) { announce("No layout change to undo."); return; }
  announce("Layout change undone.");
  focusFrontView();
}

export const canUndoLayout = () => canUndoLayoutChange.value;

/** "Restore Pair split" (Pair lab): the two views a Pair drag put side by side, after a tap gave one the whole window. */
export function restorePairCommand(): void {
  const origin = focusOrigin();
  const opener = origin?.closest(".palette") ? focusBeforeOverlay() : null;
  if (!labPair.value || !restorePair()) { announce("There is no Pair split to restore."); return; }
  const restored = pair.peek();
  const target = focused.peek()?.id;
  if (!restored || !target) return;
  // The restored frame may arrive later. A closed/reshaped Pair or a newer keyboard owner retires this wait.
  focusFrontView(1000, () => {
    const active = focusOrigin();
    return labPair.peek() && pair.peek() === restored && pairShape(layout.peek(), restored) === "split" &&
      focused.peek()?.id === target && (!active || active === origin || active === opener);
  });
}
export const canRestorePairSplit = () => labPair.value && canRestorePair();
