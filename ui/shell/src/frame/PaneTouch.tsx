// What it can touch, from the pane (Labs `labs.touch`, round sixty-three; design hub portal.html#touch, "Open app & split
// panes: The same map shows on install, update, Builder, Portal approvals and App settings. In a split pane it shrinks to the
// compact 2-column form."). Every earlier round drew the map where you go to manage an app (Library, Settings, Portal,
// Builder), never beside the app you are using. Here a pane's View options menu has "What Notes can touch", which opens the
// app's installed map over that pane in its compact form (PaneTouchSheet.tsx, loaded on first use). It only shows; a revoke
// is the map's own press, with the put-back the Library page and Settings share. Nothing here grants or widens access.
import { signal } from "@preact/signals";
import { MenuItem, MenuSep } from "@mini/kit";
import { labTouch } from "../state/labs";
import { CORE, type ViewItem } from "../state/layout";
import { apps } from "../state/store";
import { lazyComponent } from "./lazy";

/** The app whose map is open over a pane, or none. */
export const paneTouchFor = signal<{ appId: string } | null>(null);

/** The menu item's words: "What Notes can touch". */
export const paneTouchLabel = (name: string): string => `What ${name} can touch`;

/** The item in a pane's View options menu (frame/ViewActions.tsx). Nothing while the lab is off, or for Mini's own pages. */
export function PaneTouchMenuItem({ item, onClose }: { item: ViewItem; onClose: () => void }) {
  if (!labTouch.value || item.appId === CORE) return null;
  const a = apps.value.find((x) => x.id === item.appId);
  if (!a) return null;
  return (
    <>
      <MenuSep />
      <MenuItem icon="shield" onClick={() => { onClose(); paneTouchFor.value = { appId: a.id }; }}>{paneTouchLabel(a.manifest.name)}</MenuItem>
    </>
  );
}

const PaneTouchSheet = lazyComponent(() => import("./PaneTouchSheet").then((m) => m.PaneTouchSheet));

/** Mounted with the other overlays (frame/FrameOverlays.tsx). The lab going off closes it. */
export function PaneTouchMount() {
  const p = paneTouchFor.value;
  if (!labTouch.value || !p) return null;
  return <PaneTouchSheet key={p.appId} appId={p.appId} onClose={() => { paneTouchFor.value = null; }} />;
}
