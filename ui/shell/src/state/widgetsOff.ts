// "Remove from sidebar" and "Remove from top bar", wherever a person presses them, with the Undo that "Take off Home" has
// (state/homeWidgetsStore.ts): a widget holds choices and a look that adding it again would not bring back. What only takes back an add
// (the gallery's own Undo, Settle in) calls `removeFromSidebar` itself.
import { announce } from "./announce";
import { UNDO_MS } from "./projectsStore";
import { toast } from "./store";
import { putBackInSidebar, putBackInTopbar, removeFromSidebar, removeFromTopbar, sidebarWidgets, topbarWidgets } from "./widgets";
import { SIDEBAR_WIDGETS_MAX, TOPBAR_WIDGETS_MAX, type SidebarWidget } from "./widgetsModel";

function takeOff(list: readonly SidebarWidget[], id: string, place: string, max: number, remove: (id: string) => void, putBack: (w: SidebarWidget, at: number) => boolean): void {
  const at = list.findIndex((x) => x.id === id), w = list[at];
  if (!w) return;
  remove(id);
  announce(`Removed from the ${place}. Undo available`);
  toast(`Removed from the ${place}.`, { icon: "trash", ttl: UNDO_MS, action: "Undo", undo: true, onAction: () => {
    if (putBack(w, at)) announce(`Back in the ${place}`);
    else toast(`The ${place} holds at most ${max} widgets.`, { icon: "warn" });
  } });
}
export const removeFromSidebarWithUndo = (id: string): void => takeOff(sidebarWidgets.peek(), id, "sidebar", SIDEBAR_WIDGETS_MAX, removeFromSidebar, putBackInSidebar);
export const removeFromTopbarWithUndo = (id: string): void => takeOff(topbarWidgets.peek(), id, "top bar", TOPBAR_WIDGETS_MAX, removeFromTopbar, putBackInTopbar);
