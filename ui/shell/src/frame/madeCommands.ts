// The apps this team made, in the command bar: the Library's page of them, and adding to one from here. Spread into frame/commands.ts.
import { mayAddHere, openAdd } from "../state/addOpen";
import { activeTeamScope } from "../state/itemDiscussions";
import { isRuntimeWindow, openCore, paletteOpen } from "../state/store";
import { placeName } from "../state/teamShelf";

const ALL = "made.all", ADD = "made.add";
/** The page is a team's: there is none in a personal workspace. Adding is offered where there may be something to add to. */
export const madePaletteCommands = () => {
  const team = activeTeamScope.value;
  return [
    ...(team ? [{ name: ALL, title: `Made in ${placeName(team)}`, sub: "Apps your team made, ready to add or still in the making", keywords: ["team", "apps", "made", "shared", "builder", "library", "add", "workspace", "project", "group"], icon: "users", available: () => !isRuntimeWindow }] : []),
    ...(mayAddHere.value ? [{ name: ADD, title: "Add to an app…", sub: "Something new for an app made in Builder, without opening it", keywords: ["add", "new", "record", "entry", "item", "made", "builder"], icon: "plus", available: () => true }] : []),
  ];
};
/** One of them, on its own page. */
export const openMadeApp = (packageId: string) => openCore("library", "made", { made: packageId, at: Date.now() });
export function runMadeCommand(name: string): boolean {
  if (name === ADD) { paletteOpen.value = false; return openAdd(); }
  if (name !== ALL || !activeTeamScope.peek()) return false;
  paletteOpen.value = false;
  openCore("library", "made", { made: "all", at: Date.now() });
  return true;
}
