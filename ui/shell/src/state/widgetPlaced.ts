// A widget that was just added, and the way back: the notice that says where it went has an Undo, as the ones of a set and of taking a
// widget off do. It takes out exactly what was added; what the person changed since stays. The menu bar and the team's layout are set
// for the whole computer and for others, and have their own place to take one off, so theirs says no more than it did.
import { announce } from "./announce";
import { failToast, toast } from "./store";
import { addToDashboard, dashboardTakesSets, placeWidget, removeAllFromSidebar, removeFromTopbar, sidebarWidgets, takeOffDashboard, topbarWidgets, type PlaceRequest } from "./widgets";

export interface Placed { said: string; undo?: () => void }

export async function placeWithUndo(r: PlaceRequest): Promise<Placed> {
  const { title } = r.widget;
  if (r.target === "dashboard" && dashboardTakesSets() && r.widget.placements.includes("dashboard")) {
    const id = await addToDashboard(r);
    return { said: `${title} added to the Dashboard`, ...(id ? { undo: () => { void takeOffDashboard([id]); } } : {}) };
  }
  const side = sidebarWidgets.peek(), top = topbarWidgets.peek(), said = await placeWidget(r);
  const added = (was: readonly { id: string }[], is: readonly { id: string }[]) => is.filter((w) => !was.some((x) => x.id === w.id)).map((w) => w.id);
  const ids = r.target === "sidebar" ? added(side, sidebarWidgets.peek()) : r.target === "topbar" ? added(top, topbarWidgets.peek()) : [];
  if (!ids.length) return { said };
  return { said, undo: () => {
    if (r.target === "sidebar") removeAllFromSidebar(ids); else ids.forEach(removeFromTopbar);
    announce(`${title} is taken out again`);
  } };
}

/** Add it and say so. */
export const placeAndTell = (r: PlaceRequest, icon?: string): Promise<void> => placeWithUndo(r).then(
  ({ said, undo }) => { toast(said, { ...(icon ? { icon } : {}), ...(undo ? { action: "Undo", undo: true, onAction: undo } : {}) }); },
  (e) => { failToast(e); });
