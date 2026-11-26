// What an app button does, wherever it is drawn: press opens the app, a drag carries it to a pane, the context menu lists its
// surfaces and settings. The sidebar's AppButton (Sidebar.tsx) and the theme frames' rails (frames/actions.tsx) both spread these,
// so a frame's button behaves as the sidebar's does. A frame cannot import Sidebar.tsx (it reaches Panes, which imports the frame
// registry), so this lives here, beside the sidebar's other leaf pieces.
import type { JSX } from "preact";
import { useState } from "preact/hooks";
import type { InstalledApp } from "@mini/types";
import { openApp } from "../../state/launcher";
import { badges, islands } from "../../state/store";
import { AppSurfaceMenu } from "../AppSurfaceMenu";
import { beginPaneDrag } from "./dnd";

/** The app asks for attention: an island entry that is not at rest, or a badge. */
export const attention = (id: string): boolean => (!!islands.value[id] && islands.value[id]?.kind !== "rest") || !!badges.value[id];

export interface AppButtonHandlers {
  onClick: () => void;
  onPointerDown: (e: JSX.TargetedPointerEvent<HTMLElement>) => void;
  onContextMenu: (e: JSX.TargetedMouseEvent<HTMLElement>) => void;
}

/** The handlers for an app button and the context menu they open (render `menu` beside the button). */
export function useAppButton(a: InstalledApp): { props: AppButtonHandlers; menu: JSX.Element | null } {
  const [ctx, setCtx] = useState<{ x: number; y: number } | null>(null);
  return {
    props: {
      onClick: () => openApp(a),
      onPointerDown: (e) => beginPaneDrag(e, { appId: a.id, title: a.manifest.name }),
      onContextMenu: (e) => { e.preventDefault(); setCtx({ x: e.clientX, y: e.clientY }); },
    },
    menu: ctx ? <AppSurfaceMenu a={a} x={ctx.x} y={ctx.y} onClose={() => setCtx(null)} /> : null,
  };
}
