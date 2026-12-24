// Pages across workspaces in the palette (labs.pagesacross; docs/design/pages-across-workspaces.md): one row for each workspace the tab in
// front can move to. Spread into frame/commands.ts; with the lab off, or nowhere to go, none is listed.
import { acrossTargets } from "../state/pagesAcross";
import { canGoAcross, moveLabel } from "../state/pagesAcrossWords";
import { entries } from "../state/sidebar";
import { paletteOpen } from "../state/store";
import { moveAcross } from "./sidebar/moveAcross";

export const ACROSS_MOVE = "across.move:";
const front = () => entries.value.find((e) => e.selected && canGoAcross(e));

export function acrossPaletteCommands(): { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean }[] {
  const e = front();
  if (!e) return [];
  return acrossTargets.value.map((w) => ({
    name: `${ACROSS_MOVE}${w.context.workspace}`, title: moveLabel({ to: w.label }).replace(/^Move /, "Move this tab "), sub: e.title, icon: "move",
    keywords: ["move", "tab", "page", "send", "workspace", "another", "other", ...w.label.toLowerCase().split(/\s+/)], available: () => !!front(),
  }));
}
export function runAcrossCommand(name: string): boolean {
  const id = name.slice(ACROSS_MOVE.length), e = front(), to = acrossTargets.value.find((w) => w.context.workspace === id);
  paletteOpen.value = false;
  if (!e || !to) return false;
  void moveAcross([e], to);
  return true;
}
