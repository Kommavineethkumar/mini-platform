// "Keep Shopping list on screen" in the menu of an app's view (labs.keepwidget; frame/ViewActions.tsx, behind More…): where the need
// arises, over the recipe or the running block, whether or not the widget is in the sidebar. The shell's own rows: an app has no way
// to ask for one, and is not told that one is up.
import { MenuItem } from "@mini/kit";
import { isKept, keepable, keepToggle } from "../state/keptWidgets";
import type { ViewItem } from "../state/layout";

/** The first ones of the app: the others are in the command bar and the gallery. */
const MOST = 2;
const rowsOf = (item: ViewItem) => keepable(item.appId).slice(0, MOST);
export const keptMenuRows = (item: ViewItem): number => rowsOf(item).length;

export function KeptMenuItems({ item, onClose }: { item: ViewItem; onClose: () => void }) {
  return <>{rowsOf(item).map(({ w, title }) => <MenuItem key={w.widget} icon="pin" check={isKept(w)} onClick={() => { onClose(); keepToggle(w); }}>Keep {title} on screen</MenuItem>)}</>;
}
