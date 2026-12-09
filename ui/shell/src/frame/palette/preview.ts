// "The bar knows the pane", second step (Labs: `labs.bar`, design hub command.html#bar): while the bar is open over a
// pane, arrowing onto a row the shell can describe without running it draws the result as a ghost outline over the
// panes ("Preview · ↵ commit · Esc cancel"). Nothing changes until Return. Only the shell's own pane and layout commands
// draw boxes here; an app action that declares a text `preview` in the catalog gets a sentence instead (`appPreview.ts`).
// Pure geometry here (`barPreview`), plus one reader of the boxes on screen (`readPreviewContext`).
import { columnSlots, type ShellLayout } from "../../state/layout";
import { ARRANGEMENT_PRESETS } from "../../state/savedLayouts";
import type { PaletteItem } from "../../state/rank";

export interface Box { left: number; top: number; width: number; height: number }
/** `to`: where the pane (or panes) ends up. `from`: the pane as it is now, when it moves away or goes. */
export interface GhostBox extends Box { tone: "to" | "from" }
export interface BarPreview { command: string; label: string; boxes: GhostBox[] }

/** What a preview needs from the screen: the focused pane, its neighbours' columns, the panes area and the window. */
export interface PreviewContext {
  pane: Box;
  /** Where the focused view sits: a column, the dock, or elsewhere. */
  slot: "pane" | "dock" | "other";
  /** The column boxes on screen, left to right (null for a column with nothing drawn), and the focused one's index. */
  cols: (Box | null)[];
  at: number;
  /** The panes area (`.panes`); the window's box when it cannot be read. */
  area: Box;
  win: { w: number; h: number };
  /** Is the stage in Full skin already (then "toggleSkin" leaves it, which is not previewed). */
  fullSkin?: boolean;
}

/** The share of the panes area a dock takes in a preview: the lower 38%, close to the default dock. */
export const DOCK_SHARE = 0.38;
/** How far a popped-out window's ghost is shrunk and moved from the pane it leaves. */
const POP_SCALE = 0.62, POP_SHIFT = 24;

const to = (b: Box): GhostBox => ({ ...round(b), tone: "to" });
const from = (b: Box): GhostBox => ({ ...round(b), tone: "from" });
const round = (b: Box): Box => ({ left: Math.round(b.left), top: Math.round(b.top), width: Math.round(b.width), height: Math.round(b.height) });
const dockBox = (a: Box): Box => ({ left: a.left, top: a.top + a.height * (1 - DOCK_SHARE), width: a.width, height: a.height * DOCK_SHARE });
const aboveDock = (a: Box): Box => ({ left: a.left, top: a.top, width: a.width, height: a.height * (1 - DOCK_SHARE) });

/** The next column on screen to the right (wrapping), as "Swap with next pane" picks it. */
function nextCol(c: PreviewContext): Box | null {
  const n = c.cols.length;
  if (c.at < 0 || n < 2) return null;
  for (let k = 1; k < n; k++) { const b = c.cols[(c.at + k) % n]; if (b) return b; }
  return null;
}

/** Columns laid out by `weights` across `a` (the arrangement presets). */
function weighted(a: Box, weights: readonly number[]): Box[] {
  const sum = weights.reduce((s, w) => s + w, 0) || 1;
  let x = a.left;
  return weights.map((w) => { const width = (a.width * w) / sum; const b = { left: x, top: a.top, width, height: a.height }; x += width; return b; });
}

/** Commands that preview, for tests and the row's hint: every name `barPreview` can answer for some screen. */
export const PREVIEW_COMMANDS: readonly string[] = [
  "pane.move.left", "pane.move.right", "pane.move.up", "pane.move.down", "pane.swapNext", "pane.toNewPane", "pane.dock",
  "pane.popOut", "detachPane", "closeView", "toggleSkin", "layout.restoreDefault", ...ARRANGEMENT_PRESETS.map((p) => `arrange.${p.id}`),
];

/** The shell command a palette row runs, when it is one (rows built from `paletteCommands()`). */
export function rowCommand(item: PaletteItem | undefined): string | null {
  if (!item || item.kind !== "view" || !item.id.startsWith("command:")) return null;
  const c = (item.data as { command?: unknown } | undefined)?.command;
  return typeof c === "string" ? c : null;
}

/**
 * What `command` would do to the focused pane, as ghost boxes over the panes and one plain line, or null when the
 * shell cannot say without running it (or it would do nothing on this screen).
 */
export function barPreview(command: string, c: PreviewContext): BarPreview | null {
  const out = (label: string, boxes: GhostBox[]): BarPreview => ({ command, label, boxes });
  switch (command) {
    case "pane.move.left": case "pane.move.right": {
      if (c.slot !== "pane") return null;
      const j = c.at + (command === "pane.move.left" ? -1 : 1);
      const b = c.cols[j];
      if (!b) return null;
      return out(`Trades places with the pane on the ${command === "pane.move.left" ? "left" : "right"}`, [from(c.pane), to(b)]);
    }
    case "pane.swapNext": {
      if (c.slot !== "pane") return null;
      const b = nextCol(c);
      return b ? out("Trades places with the next pane", [from(c.pane), to(b)]) : null;
    }
    case "pane.move.down": case "pane.dock":
      if (c.slot === "dock") return null;
      return out("Docks under the columns", [from(c.pane), to(dockBox(c.area))]);
    case "pane.move.up":
      if (c.slot !== "dock") return null;
      return out("Goes back into the columns", [from(c.pane), to(aboveDock(c.area))]);
    case "pane.toNewPane": {
      if (c.slot === "pane") {
        const half = c.pane.width / 2;
        return out("Opens beside itself, in a new pane on the right", [to({ ...c.pane, width: half }), to({ ...c.pane, left: c.pane.left + half, width: half })]);
      }
      const third = c.area.width / 3;
      return out("Moves into a new column", [from(c.pane), to({ left: c.area.left + c.area.width - third, top: c.area.top, width: third, height: c.area.height })]);
    }
    case "pane.popOut": case "detachPane": {
      const w = c.pane.width * POP_SCALE, hh = c.pane.height * POP_SCALE;
      const left = Math.min(c.pane.left + (c.pane.width - w) / 2 + POP_SHIFT, Math.max(0, c.win.w - w));
      const top = Math.min(c.pane.top + (c.pane.height - hh) / 2 + POP_SHIFT, Math.max(0, c.win.h - hh));
      return out("Leaves for its own window", [from(c.pane), to({ left, top, width: w, height: hh })]);
    }
    case "closeView":
      return out("Closes this pane", [from(c.pane)]);
    case "toggleSkin":
      if (c.fullSkin) return null;
      return out("Fills the whole window", [to({ left: 0, top: 0, width: c.win.w, height: c.win.h })]);
    case "layout.restoreDefault":
      return out("One pane fills the workspace; other views stay open out of sight", [to(c.area)]);
  }
  if (command.startsWith("arrange.")) {
    const p = ARRANGEMENT_PRESETS.find((x) => `arrange.${x.id}` === command);
    if (!p) return null;
    const top = p.dock ? aboveDock(c.area) : c.area;
    const boxes = weighted(top, p.weights).map(to);
    if (p.dock) boxes.push(to(dockBox(c.area)));
    return out(p.label, boxes);
  }
  return null;
}

const boxOf = (el: Element | null): Box | null => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
};
const paneSel = (id: string) => `section.pane[data-pane="${typeof CSS !== "undefined" && CSS.escape ? CSS.escape(id) : id}"]`;

/** The boxes on screen a preview of view `id` needs; null when it has no pane on screen. */
export function readPreviewContext(id: string, l: ShellLayout, win: { w: number; h: number }, fullSkin = false): PreviewContext | null {
  const pane = boxOf(document.querySelector(paneSel(id)));
  if (!pane) return null;
  const item = l.items.find((i) => i.id === id);
  const slot = item?.slot === "pane" ? "pane" : item?.slot === "dock" ? "dock" : "other";
  const slots = columnSlots(l, l.mode);
  const cols = slots.map((s, i) => boxOf(s ? document.querySelector(paneSel(s.id)) : document.querySelector(`.slot-empty[data-slot="${i}"]`)));
  const at = slots.findIndex((s) => s?.id === id);
  const area = boxOf(document.querySelector(".panes")) ?? { left: 0, top: 0, width: win.w, height: win.h };
  return { pane, slot, cols, at, area, win, fullSkin };
}
