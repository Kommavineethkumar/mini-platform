// The actions a frame's controls press, the same ones the default chrome presses, so a frame changes how the window looks and
// never what it does: an app button (open, drag to a pane, context menu), closing a row, the palette, the account menu, the
// focused app's "new" action and its "More actions" menu, the split toggle, and the strip of empty band that drags the window. None of this may import
// Frame.tsx, Panes.tsx or `commands` (see registry.ts).
import { anchorOf, slowUse } from "../../state/firstHints";
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import { topbarSettingKey, topbarStripModel } from "@mini/types/topbar";
import type { SbEntry } from "../../state/sidebarModel";
import { fullScreen } from "../../state/fullScreen";
import { appById, layout, maxPanes, paletteOpen, setMode, winW } from "../../state/store";
import { pressTopbarAction, storedSettings, strip, wireTopbarActions } from "../../state/topbarActions";
import { stripCapacity } from "../../state/topbarActionsModel";
import { useMoreActions } from "../MoreActions";
import { AccountMenu } from "../sidebar/AccountMenu";
import { mayRun } from "../../state/teamWrites";
import { sidebarCommand } from "../sidebar/commands";
import { offerCloseUndo } from "../sidebar/closeUndo";
import { WINDOW_DRAG_ATTR } from "../windowDrag";
import { newAction, plusAction, splitMode } from "./model";

export { attention, useAppButton, type AppButtonHandlers } from "../sidebar/appButton";

/** Closes a row (a tab), as the sidebar's close button does: with Undo when the app kept it (flow TAB-03, sidebar/closeUndo.ts). */
export async function closeEntry(e: SbEntry): Promise<unknown> {
  const answer = await sidebarCommand(e, "close");
  offerCloseUndo(e, answer);
  return answer;
}

/** Opens the palette ("Search everything"). From a frame's button it is the slow way: the first time, a hint shows the key. */
export function openPalette(e?: { currentTarget: EventTarget | null }): void {
  paletteOpen.value = true;
  if (e) slowUse("palette", anchorOf(e.currentTarget as Element | null));
}

/** The focused app's "new" action and how to press it, or null when the app offers none (see model.ts `newAction`). */
export function useNewAction(appId: string | null): { label: string; press: () => void } | null {
  useEffect(() => { wireTopbarActions(); }, []);
  const a = newAction(strip.value, appId);
  if (!a || !appId) return null;
  return { label: a.title, press: () => void pressTopbarAction(appId, a) };
}

/**
 * Each app's own "new" action, for a list whose owner is not the focused app (Chats while a Browser is focused): a function from
 * an app id to its action and how to press it, or null when the app offers none. Pressing it opens or runs the app's action as
 * the top band's button would, whichever app has the keyboard.
 */
export function useNewActionOf(): (appId: string | null) => { label: string; press: () => void } | null {
  useEffect(() => { wireTopbarActions(); }, []);
  const capacity = stripCapacity(winW.value);
  const byId = appById.value;
  const stored = storedSettings.value;
  return (appId) => {
    const app = appId ? byId.get(appId) : undefined;
    if (!appId || !app?.enabled) return null;
    const a = plusAction(topbarStripModel(app.manifest, stored[topbarSettingKey(appId)], capacity));
    return a && mayRun({ id: a.action }) ? { label: a.title, press: () => void pressTopbarAction(appId, a) } : null;
  };
}

/** The split toggle: one pane to two and back, as the top band's layout buttons do; null when only one pane fits. */
export function useSplit(): { on: boolean; label: string; press: (e?: { currentTarget: EventTarget | null }) => void } | null {
  // The mode on screen, as the top band reads it: the layout's, capped by how many panes fit.
  const mode = Math.min(layout.value.mode, maxPanes.value);
  const next = splitMode(mode, maxPanes.value);
  if (next === null) return null;
  // Splitting with the frame's button is the slow way: the first time, a hint shows the key (state/firstHints.ts).
  return { on: mode > 1, label: mode > 1 ? "One pane" : "Split into two panes", press: (e) => { setMode(next); if (next > 1) slowUse("split", anchorOf(e?.currentTarget as Element | null)); } };
}

/** The account control: opens the shared account menu (personal or an organisation, settings, sign out) beside it. */
export function AccountMenuButton({ class: cls, label, title, below, children }: { class: string; label: string; title?: string; below?: boolean; children: ComponentChildren }) {
  const [at, setAt] = useState<{ x: number; y: number; down: boolean } | null>(null);
  const open = (e: JSX.TargetedMouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    // A control in the window's top half (Tint's workspace row) opens it downward: upward there is no room, and the menu would land on the window's buttons and on the control itself.
    // `below` says so outright for a frame that knows its control sits at the top.
    const down = below || r.top < window.innerHeight / 2;
    setAt({ x: Math.max(8, Math.min(r.left, window.innerWidth - 298)), y: down ? r.bottom + 6 : r.top - 6, down });
  };
  return (
    <>
      <button type="button" class={cls} aria-haspopup="menu" aria-expanded={!!at} aria-label={label} title={title} onClick={open}>{children}</button>
      {at && <AccountMenu x={at.x} y={at.y} down={at.down} onClose={() => setAt(null)} />}
    </>
  );
}

/**
 * "More actions": the default top bar's menu for the focused app, from a frame's own button. A frame draws no strip, so the menu
 * lists every action the person has not hidden (then Customize, Reset). Nothing is drawn while there is no action strip (no app with actions, or Mini locked).
 */
export function MoreActionsButton({ class: cls, children }: { class: string; children: ComponentChildren }) {
  const more = useMoreActions({ all: true });
  if (!more) return null;
  return (
    <>
      <button type="button" class={cls} aria-label="More actions" title="More actions" aria-haspopup="menu" aria-expanded={more.expanded}
        onClick={(e) => more.open(e.currentTarget)}>
        {children}
      </button>
      {more.element}
    </>
  );
}

/**
 * A piece of chrome whose empty part drags the window (and a double press zooms it), as the default top band does. Rendered as
 * a labelled `header` (a banner landmark) by default; controls inside it keep their own presses (windowDrag skips them).
 * The press is taken by windowDrag.ts's delegate for `data-window-drag`, which other chrome (a frame's column) can carry too.
 */
export function DragRegion({ as = "header", label, class: cls, children, ...rest }: { as?: "header" | "div"; label: string; class: string; children: ComponentChildren } & Record<`data-${string}`, string | undefined>) {
  const Tag = as;
  return <Tag class={cls} aria-label={label} {...{ [WINDOW_DRAG_ATTR]: "" }} {...rest}>{children}</Tag>;
}

/** Whether macOS draws its window buttons over the shell's top-left corner (not Windows, Linux or a browser), full screen or not. */
export function trafficLights(): boolean {
  const mini = (window as Window & { __MINI__?: { token?: string; platform?: string } }).__MINI__;
  return !!mini?.token && mini.platform === "macos";
}

/**
 * Whether the shell keeps room for those buttons now (Frame.tsx's `.shell.traffic`): on macOS, except in full screen, where
 * they are hidden (state/fullScreen.ts). Reads a signal, so a component calling it re-renders when the window enters or leaves
 * full screen.
 */
export function trafficRoom(): boolean {
  return trafficLights() && !fullScreen.value;
}

/**
 * Spread on the element a frame puts at the window's top-left: `data-traffic` while the room is kept (trafficRoom), nothing
 * elsewhere. The room itself is `--traffic-w`/`--traffic-h` (styles.css), read through `--frame-traffic-left`/`--frame-traffic-top`
 * (frames.css).
 */
export function trafficProps(): { "data-traffic"?: "" } {
  return trafficRoom() ? { "data-traffic": "" } : {};
}

/**
 * The strip above the stage of a frame with no top bar (frames.css `.frame-band`): under macOS's window buttons it is their
 * height, the stage starts below it, and it drags the window (a double press zooms). Elsewhere it is 0px tall. It lies above
 * the stage rather than over it, so it takes no press from a tab or a pane.
 */
export function WindowBand() {
  return <div class="frame-band" aria-hidden="true" {...{ [WINDOW_DRAG_ATTR]: "" }} {...trafficProps()} />;
}
