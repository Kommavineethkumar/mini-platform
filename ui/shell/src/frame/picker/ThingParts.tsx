// How one of an app's things looks in the launcher's list and beside it: what the app gave, drawn as on its own screen.
import type { PaletteItem } from "../../state/rank";
import { thingOf } from "./appThings";
import { Detail, Mark } from "./ScreenParts";
import { typedOf } from "./typedRows";

/** Its own mark or colour, when the app gave one; the icon is drawn as for any other row. */
export function thingMark(it: PaletteItem, size: number) {
  const item = thingOf(it)?.item;
  return item && (item.color || item.mark || item.image) ? <Mark it={item} size={size} /> : null;
}

/** A press on it adds or changes something, so its row shows its whole second line: that is what will be done. */
export const thingChanges = (it: PaletteItem): boolean => thingOf(it)?.changes === true;

export function ThingDetail({ it }: { it: PaletteItem }) {
  const thing = thingOf(it), typed = typedOf(it);
  if (thing) return <>{thing.item.detail && <Detail key={thing.item.id} d={thing.item.detail} bare />}<div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{thing.changes ? "Nothing changes until you press Enter." : `Found in ${thing.search.appName}${thing.found === "team" ? ", where your team shares it" : ""}.`}</div></>;
  if (!typed) return null;
  return <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{"look" in typed ? `${typed.look.appName} did not come with Mini, so it gets what you type only when you press this.` : "Runs as you, with the text you typed."}</div>;
}
