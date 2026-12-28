// The team's shared items as rows of the launcher (state/teamFind.ts finds them): what Return does with one, what else its Actions
// menu has, and which rows of other lists they stand in for. Palette.tsx holds the state.
import { recordOfKey } from "@mini/types/recordLinks";
import type { PaletteItem } from "../../state/rank";
import { teamOf, type TeamItem, type TeamRowData } from "../../state/teamFind";
import { canDiscuss, canLink, copyTeamLink } from "../../state/teamFindLive";
import type { RowAction } from "../picker/Actions";
import { thingOf } from "../picker/appThings";
import { SHELF_OPEN } from "../shelfCommands";
import { CORE } from "../../state/layout";
import { TEAM_DECIDED, TEAM_DISCUSS, TEAM_OPEN } from "../teamFindCommands";
import { teamBehind } from "./openNow";

/** The shelf's own command for an item: found by the line under it and by "team shelf" too, so it is a row where this one is not. */
export const shelfRowOf = (i: Pick<TeamItem, "id">): string => `command:${SHELF_OPEN}${i.id}`;
/** Rows that say what the team's rows say already. */
export function withoutShelfRows(items: readonly PaletteItem[], team: readonly PaletteItem[]): PaletteItem[] {
  const said = new Set(team.flatMap((r) => { const d = teamOf(r); return d ? [shelfRowOf(d.team)] : []; }));
  return items.filter((i) => !said.has(i.id));
}
/** What apps found, less what a team's row shows already. An app that lists what is shared beside the person's own puts "team:" before the key; a record of a made app goes by its table and id. */
export function withoutThings(things: readonly PaletteItem[], team: readonly PaletteItem[]): PaletteItem[] {
  const said = new Set(team.flatMap((r) => { const t = teamOf(r), i = t?.decided ? undefined : t?.team, on = i && recordOfKey(i.key); return i ? [`${i.appId} ${i.key}`, `${i.appId} team:${i.key}`, ...(on ? [`${i.appId} ${on.table}:${on.id}`] : [])] : []; }));
  return said.size ? things.filter((r) => { const t = thingOf(r); return !t || !said.has(`${t.search.appId} ${t.item.id}`); }) : [...things];
}

export const teamCommand = (d: TeamRowData): string => (d.decided ? `${TEAM_DECIDED}${d.decided}` : `${d.decision ? TEAM_DISCUSS : TEAM_OPEN}${d.team.id}`);
/** What Return does, in the detail beside the list. */
export const teamOpens = (d: TeamRowData): string =>
  d.decided ? (d.team.blocked ? "It cannot be opened on this computer." : d.team.appId === CORE ? "Opens the poll it was decided in." : `Opens ${d.team.title}, where it was decided.`)
    : d.decision ? (d.team.blocked ? "Opens the discussion it was decided in." : `Opens ${d.team.title} with its discussion beside it.`)
    : d.team.blocked ? "It cannot be opened on this computer." : `Opens it in ${d.team.app}.`;

/** The second actions of a team's item, also when it is open already ("Open now"). None for any other row. */
export function teamActions(it: PaletteItem | undefined, d: { close: () => void; run: (command: string) => void }): RowAction[] {
  const t = teamBehind(it);
  if (!t || t.decided) return [];
  return [
    ...(!t.decision && canDiscuss(t.team) ? [{ id: "team-discuss", title: "Discuss", icon: "chat", run: () => { d.close(); d.run(`${TEAM_DISCUSS}${t.team.id}`); } }] : []),
    // Copied before the launcher closes, so that it still counts as the person's press.
    ...(canLink(t.team) ? [{ id: "team-link", title: "Copy link", icon: "link", run: () => { copyTeamLink(t.team); d.close(); } }] : []),
  ];
}
