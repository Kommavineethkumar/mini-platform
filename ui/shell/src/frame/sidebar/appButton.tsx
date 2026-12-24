// What an app button does, wherever it is drawn: press opens the app (with Alt or Shift, beside the focused pane), a drag carries it to a pane, the context menu lists its
// surfaces and settings. The sidebar's AppButton (Sidebar.tsx) and the theme frames' rails (frames/actions.tsx) both spread these,
// so a frame's button behaves as the sidebar's does. A frame cannot import Sidebar.tsx (it reaches Panes, which imports the frame
// registry), so this lives here, beside the sidebar's other leaf pieces.
import type { JSX } from "preact";
import { useState } from "preact/hooks";
import type { ShellApp } from "../../api/client";
import { arrangeApp, openApp } from "../../state/launcher";
import { appRuns } from "../../state/sidebar";
import { badges, islands } from "../../state/store";
import { AppSurfaceMenu } from "../AppSurfaceMenu";
import { prefetchAppOpen } from "../settingsPush";
import { isRowMenuKey } from "../palette/pins";
import { pairTarget } from "../../state/pair";
import { beginPaneDrag, dropOnAppButton, leaveAppButton, overAppButton } from "./dnd";

/** The app asks for attention: an island entry that is not at rest, or a badge. */
export const attention = (id: string): boolean => (!!islands.value[id] && islands.value[id]?.kind !== "rest") || !!badges.value[id] || asks(id);
/** The app waits for the person's answer: it says so itself, or a run of its rows does. */
export const asks = (id: string): boolean => islands.value[id]?.kind === "needs" || appRuns.value.get(id) === "needs";

export interface AppButtonHandlers {
  /** The Pair lab finds the button under a drag by this, and lights the one a drop would pair with. */
  "data-app-id": string;
  "data-pair-target": "" | undefined;
  onClick: (e: JSX.TargetedMouseEvent<HTMLElement>) => void;
  onPointerEnter: () => void;
  onFocus: () => void;
  onPointerDown: (e: JSX.TargetedPointerEvent<HTMLElement>) => void;
  onContextMenu: (e: JSX.TargetedMouseEvent<HTMLElement>) => void;
  /** The menu key or Shift+F10 opens the same menu from the keyboard. */
  onKeyDown: (e: JSX.TargetedKeyboardEvent<HTMLElement>) => void;
  onDragOver: (e: JSX.TargetedDragEvent<HTMLElement>) => void;
  onDragLeave: (e: JSX.TargetedDragEvent<HTMLElement>) => void;
  onDrop: (e: JSX.TargetedDragEvent<HTMLElement>) => void;
}

/** The handlers for an app button and the context menu they open (render `menu` beside the button). */
export function useAppButton(a: ShellApp): { props: AppButtonHandlers; menu: JSX.Element | null } {
  const [ctx, setCtx] = useState<{ x: number; y: number } | null>(null);
  return {
    props: {
      "data-app-id": a.id,
      "data-pair-target": pairTarget.value === a.id ? "" : undefined,
      // Alt- or Shift-click opens the app beside the focused pane (the arrange bar's "Open beside", once "Attach Right"); a plain click opens it as ever.
      onClick: (e) => { if (e.altKey || e.shiftKey) arrangeApp(a, "attach-right"); else openApp(a); },
      onPointerEnter: () => prefetchAppOpen(a.id),
      onFocus: () => prefetchAppOpen(a.id),
      onPointerDown: (e) => beginPaneDrag(e, { appId: a.id, title: a.manifest.name }),
      onContextMenu: (e) => { e.preventDefault(); setCtx({ x: e.clientX, y: e.clientY }); },
      // The menu a right click opens, from the keyboard too (the menu key, or Shift+F10), at the button's lower left: there is
      // no pointer to anchor it, and the lower left keeps the button itself in view.
      onKeyDown: (e) => {
        if (!isRowMenuKey(e)) return;
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        setCtx({ x: r.left, y: r.bottom });
      },
      // A Browser tab dropped on the Agent's icon (Pair lab); every other drop is left alone.
      onDragOver: (e) => overAppButton(a.id, e),
      onDragLeave: (e) => leaveAppButton(a.id, e),
      onDrop: (e) => dropOnAppButton(a.id, e),
    },
    menu: ctx ? <AppSurfaceMenu a={a} x={ctx.x} y={ctx.y} onClose={() => setCtx(null)} /> : null,
  };
}
