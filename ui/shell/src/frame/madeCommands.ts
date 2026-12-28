// The apps this team made, in the command bar: the Library's page of them. Spread into frame/commands.ts.
import { activeTeamScope } from "../state/itemDiscussions";
import { isRuntimeWindow, openCore, paletteOpen } from "../state/store";
import { placeName } from "../state/teamShelf";

const ALL = "made.all";
/** Nothing in a personal workspace: there is no team there. */
export const madePaletteCommands = () => {
  const team = activeTeamScope.value;
  return team ? [{ name: ALL, title: `Made in ${placeName(team)}`, sub: "Apps your team made, ready to add or still in the making", keywords: ["team", "apps", "made", "shared", "builder", "library", "add", "workspace", "project", "group"], icon: "users", available: () => !isRuntimeWindow }] : [];
};
/** One of them, on its own page. */
export const openMadeApp = (packageId: string) => openCore("library", "made", { made: packageId, at: Date.now() });
export function runMadeCommand(name: string): boolean {
  if (name !== ALL || !activeTeamScope.peek()) return false;
  paletteOpen.value = false;
  openCore("library", "made", { made: "all", at: Date.now() });
  return true;
}
