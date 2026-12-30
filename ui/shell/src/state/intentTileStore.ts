// Intent tiling, the shell's side (labs.intenttile; the model is state/intentTile.ts). Reads the views on screen and the
// installed apps, previews what a sentence would arrange, and applies a plan through the shell's own one undo step.
//
// Local and deterministic: the words are read by a small set of rules in this window, never sent anywhere and never given
// to a model. Arrange only changes which views sit in which panes (it may open an app's view you named); it never closes a
// view, runs the Agent, sends, edits or loads anything on its own. Nothing happens while the lab is off or Mini is locked.
import { computed, signal } from "@preact/signals";
import { announce } from "./announce";
import { lockedNow } from "./audience";
import {
  UNDO_MS, alternatives, readIntent, screenSig, tileLayout, viewsOf, type PanesPlan, type TileApp, type TileInput, type TilePlan, type TileResult, type TileView,
} from "./intentTile";
import { labIntentTile } from "./labs";
import type { ShellLayout } from "./layout";
import { sameLayout, type LayoutHistory } from "./layoutHistory";
import { isPrivateView } from "./layoutRecall";
import { awayApps } from "./openApps";
import { currentRoomId, enterRoom, leaveRoom, roomsState } from "./roomsStore";
import { bundleEnv } from "./savedLayouts";
import { activeWorkspaceId, appById, focusedId, itemTitle, layout, layoutHistory, maxPanes, newItemId, replaceLayout, slotsOf, toast, undoLayout } from "./store";

/** The last arrangement made from words: what it said, for "Why it looks like this" and Undo arrangement. */
export interface TileDone {
  at: number; text: string; because: string; lines: string[]; sig: string; roomId?: string;
  /** The history step this press made, and the layout it left. Null when it did not make a step of its own. */
  undoStep: { mark: LayoutHistory; after: ShellLayout; workspace: string } | null;
}
export const tileDone = signal<TileDone | null>(null);
/** The clock Undo arrangement is offered against (bumped on arrange, so the palette row appears at once). */
export const tileClock = signal(Date.now());

const withPane = (slots: readonly string[]) => slots.includes("pane") || slots.includes("full-page");

/** The installed apps the reader may open, each with the view it would put in a pane. */
export function tileApps(): TileApp[] {
  const out: TileApp[] = [];
  for (const a of appById.value.values()) {
    if (a.enabled === false) continue;
    const views = a.manifest.views.filter((v) => withPane(v.slots ?? ["pane"]));
    if (!views.length) continue;
    const view = views.find((v) => v.id === "main") ?? views[0];
    out.push({ id: a.id, name: a.manifest.name, view: view.id });
  }
  return out;
}

/** What the reader needs for `text`, from the screen as it is now. */
export function tileInput(text: string): TileInput {
  const l = layout.value;
  const maxCols = maxPanes.value;
  const apps = tileApps();
  // The apps on screen just before this one: with one pane they are what "these two" means beside it.
  const away = awayApps.value.flatMap((a): TileView[] => {
    const viewId = a.item?.viewId ?? apps.find((x) => x.id === a.appId)?.view;
    return viewId ? [{ id: `open:${a.appId}`, appId: a.appId, viewId, slot: "pane", title: a.title, focused: false, visible: false, away: true, ...(a.item && isPrivateView(a.item) ? { private: true } : {}) }] : [];
  });
  return {
    text,
    views: [...viewsOf(l, maxCols, focusedId.value, (v) => itemTitle(v).title, isPrivateView), ...away],
    apps,
    rooms: roomsState.value.rooms.map((r) => ({ id: r.id, name: r.name })),
    maxCols,
    canDock: (appId, viewId) => slotsOf({ id: "", appId, viewId, slot: "pane" }).includes("dock"),
  };
}

export interface TilePreview {
  result: TileResult;
  /** The other arrangements offered beside it. */
  alts: { label: string; plan: PanesPlan }[];
  /** The screen already looks like this. */
  same: boolean;
}

const env = () => { const b = bundleEnv(); return { maxCols: maxPanes.peek(), makeId: newItemId, reuse: b.reuse }; };

/** Would this plan change the screen? */
function sameAsScreen(p: TilePlan): boolean {
  if (p.kind === "room") return currentRoomId.peek() === p.roomId;
  const l = layout.peek();
  return screenSig(tileLayout(l, p, { ...env(), reuse: () => undefined }).layout, maxPanes.peek()) === screenSig(l, maxPanes.peek());
}

/** What `text` would arrange now, its alternatives, and whether that is already on screen. Null with the lab off. */
export function previewIntent(text: string): TilePreview | null {
  if (!labIntentTile.value || lockedNow.value) return null;
  const input = tileInput(text);
  const result = readIntent(input);
  if (!result.ok) return { result, alts: [], same: false };
  return { result, alts: alternatives(result.plan, input), same: sameAsScreen(result.plan) };
}

/** A panes plan that names a view which is no longer open was read against an older screen: applying it would reopen what was closed. */
function planIsStale(p: TilePlan): boolean {
  if (p.kind !== "panes") return false;
  const open = new Set(layout.peek().items.map((v) => v.id));
  return [...p.cols, ...(p.dock ? [p.dock] : [])].some((part) => "id" in part.ref && !open.has(part.ref.id));
}

function ownsUndo(d: TileDone, history: LayoutHistory, current: ShellLayout, workspace: string, room: string | null): boolean {
  const step = d.undoStep;
  return !!step && step.mark === history && step.workspace === workspace && (!d.roomId || d.roomId === room) && sameLayout(current, step.after);
}

/** Undo arrangement is offered for 10 minutes after Arrange, while the panes are still the ones it set. */
export const canUndoIntent = computed(() => {
  const d = tileDone.value;
  return !!d && labIntentTile.value && !lockedNow.value && tileClock.value - d.at <= UNDO_MS
    && ownsUndo(d, layoutHistory.value, layout.value, activeWorkspaceId.value, currentRoomId.value)
    && screenSig(layout.value, maxPanes.value) === d.sig;
});
/** `canUndoIntent`, also checked against the clock now (the signal alone does not change when the 10 minutes pass). */
export function undoOffered(): boolean {
  const d = tileDone.peek();
  return canUndoIntent.value && !!d && Date.now() - d.at <= UNDO_MS;
}
/** The because of the arrangement on screen, while it is still the one the words made (for "Why it looks like this"). */
export const tileWhy = computed<TileDone | null>(() => {
  const d = tileDone.value;
  return d && labIntentTile.value && screenSig(layout.value, maxPanes.value) === d.sig ? d : null;
});

/**
 * Arrange the panes for a plan: enter its room, or put its views in their panes. One undo step either way; nothing is
 * closed. False when the lab is off, Mini is locked, or nothing would change.
 */
export function arrangeIntent(p: TilePlan): boolean {
  if (!labIntentTile.peek() || lockedNow.peek()) return false;
  if (planIsStale(p)) {
    toast("The open views changed since this was read, so nothing was arranged. Describe it again.", { icon: "info" });
    return false;
  }
  if (sameAsScreen(p)) { announce("The panes already look like this."); return false; }
  const workspace = activeWorkspaceId.peek();
  const before = layout.peek();
  const historyBefore = layoutHistory.peek();
  if (p.kind === "room") {
    if (!enterRoom(p.roomId)) return false;
  } else {
    const out = tileLayout(before, p, env());
    replaceLayout(out.layout, [], out.focus);
  }
  const after = layout.peek();
  const mark = layoutHistory.peek();
  // Entering a different Room can be a real change even when its panes are identical. Neither path owns a deduped step.
  const madeStep = mark !== historyBefore && mark.past.at(-1) === before && (p.kind === "room" || !sameLayout(after, before));
  const now = Date.now();
  const done: TileDone = {
    at: now, text: p.text, because: p.because, lines: p.lines, sig: screenSig(after, maxPanes.peek()),
    undoStep: madeStep ? { mark, after, workspace } : null,
    ...(p.kind === "room" ? { roomId: p.roomId } : {}),
  };
  tileDone.value = done;
  tileClock.value = now;
  const withUndo = ownsUndo(done, layoutHistory.peek(), layout.peek(), activeWorkspaceId.peek(), currentRoomId.peek());
  toast(p.because, {
    icon: "columns",
    ...(withUndo ? { action: "Undo", onAction: () => { if (tileDone.peek() === done) undoIntent(); } } : {}),
  });
  announce(`Arranged for ${p.text}. ${p.because}${withUndo ? " Undo arrangement is in the command bar for 10 minutes." : ""}`);
  return true;
}

/** Put the panes back as they were before Arrange. False when there is nothing to put back. */
export function undoIntent(): boolean {
  if (!labIntentTile.peek() || lockedNow.peek()) return false;
  const d = tileDone.peek();
  if (!d || Date.now() - d.at > UNDO_MS) { announce("There is no arrangement to undo."); return false; }
  const current = layout.peek();
  if (!ownsUndo(d, layoutHistory.peek(), current, activeWorkspaceId.peek(), currentRoomId.peek()) || screenSig(current, maxPanes.peek()) !== d.sig) {
    toast("The layout or room changed after Arrange, so this would undo something else. Use Undo layout instead.", { icon: "info" });
    return false;
  }
  // Leave the room first, so its autosave keeps the room as it was, not the arrangement that comes back.
  if (d.roomId && currentRoomId.peek() === d.roomId) leaveRoom();
  const ok = undoLayout();
  tileDone.value = null;
  if (ok) announce("Put the panes back as they were.");
  return ok;
}

/** Test hook. */
export function __resetIntentTileForTests(): void {
  tileDone.value = null;
  tileClock.value = Date.now();
}
