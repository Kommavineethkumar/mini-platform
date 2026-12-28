// A team's shared item from Mini's search (state/teamFindLive.ts): opening it, and opening it with its discussion. Names, not
// functions, so that the floating launcher can hand them to the main window as it does any command. They are not listed anywhere:
// commands.ts hands names starting `team.` to `runTeamCommand`, and the launcher's own rows (frame/palette/teamRows.ts) press them.
import { paletteOpen } from "../state/store";
import { openDecidedById } from "../state/decidedStore";
import { openTeamItem } from "../state/teamFindLive";
import { focusFrontView } from "./focusReturn";

export const TEAM_PREFIX = "team.";
export const TEAM_OPEN = "team.open:", TEAM_DISCUSS = "team.discuss:", /** A decision of a meeting or a poll, where it was made. */ TEAM_DECIDED = "team.decided:";

/** Run a `team.` name. False when it opened nothing, which the person was then told. */
export function runTeamCommand(name: string): boolean {
  if (name.startsWith(TEAM_DECIDED)) { paletteOpen.value = false; return openDecidedById(name.slice(TEAM_DECIDED.length)); }
  const talk = name.startsWith(TEAM_DISCUSS);
  if (!talk && !name.startsWith(TEAM_OPEN)) return false;
  paletteOpen.value = false;
  const done = openTeamItem(name.slice((talk ? TEAM_DISCUSS : TEAM_OPEN).length), talk);
  // A discussion takes the keyboard itself.
  if (done && !talk) focusFrontView();
  return done;
}
