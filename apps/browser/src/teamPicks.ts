// Picking and choosing pages of a shared tab group: what a press does. What is believed of teammates' picks is in core/teamPicks.ts,
// the room is the reading list's (teamPages.ts).
import { choiceEntryId, livePicks, pickKey, picksEntryId, withPick, type TeamChoice, type TeamPicked } from "./core/teamPicks";
import { laterKey } from "./core/readLater";
import { teamUrl } from "./core/teamPages";
import type { Tab } from "./core/types";
import { mini } from "./mini";
import { followed } from "./teamGroups";
import { TEAM_CLOSED, teamGroups, teamHere, teamPicks, teamPlace, teamWhy } from "./teamPages";

/** Pick a page for the team to see, or take the pick back. Answers why it did not happen, or null. */
export async function pickPage(group: string, page: string, on: boolean): Promise<string | null> {
  const at = teamHere();
  if (!at?.self) return TEAM_CLOSED;
  const { room, self } = at, id = picksEntryId(self.id), old = room.get(id)?.value;
  try {
    await room.update(id, withPick(old && "picks" in old ? old as TeamPicked : undefined, { id: self.id, name: self.name }, pickKey(group, page), on, livePicks(teamGroups.peek())));
    return null;
  } catch (e) { return teamWhy(e, "Your pick was not saved."); }
}

/** Say which page of the group it is, in place of any choice before, or `null` for none again. */
export async function choosePage(group: string, page: string | null): Promise<string | null> {
  const at = teamHere();
  if (!at?.self) return TEAM_CLOSED;
  const { room, self } = at, id = choiceEntryId(group);
  try {
    if (page) await room.update(id, { v: 1, page, at: Date.now(), by: { id: self.id, name: self.name } } satisfies TeamChoice);
    else if (room.get(id)) await room.remove(id);
    return null;
  } catch (e) { return teamWhy(e, "The choice was not saved."); }
}

/** The page of a shared group that this tab shows, in the group here that follows it. */
function groupPageOf(t: Tab | null | undefined) {
  if (!t?.group || t.private || t.agent || teamPlace.value.readOnly) return undefined;
  const row = followed(t.group), clean = row && teamUrl(t.url), page = clean ? row.pages.find((p) => laterKey(p.url) === laterKey(clean)) : undefined;
  return row && page && { row, page, mine: !!teamPicks.value[row.id]?.pages[page.id]?.mine };
}
/** What the page's menu offers on such a tab. Undefined on any other. */
export const pickLabel = (t: Tab | null | undefined): string | undefined => {
  const at = groupPageOf(t);
  return at && (at.mine ? `Take back your pick in ${at.row.name}` : `Pick this page in ${at.row.name}`);
};
export async function pickTab(t: Tab): Promise<void> {
  const at = groupPageOf(t);
  if (!at) return;
  const sorry = await pickPage(at.row.id, at.page.id, !at.mine);
  if (sorry) mini.ui.toastError(sorry); else mini.ui.toast(at.mine ? "Took back your pick." : `Picked for the team in ${at.row.name}.`);
}
