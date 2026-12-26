// "Open in" on a project's Home, and on a workspace's: one quiet row of the apps that work in this place, each opened there in one press.
// Which apps and in what order is ../projectApps.ts; what is installed comes with the team's items (TeamItems.tsx).
import { useId, useState } from "preact/hooks";
import { Chip, ChipGroup } from "@mini/kit";
import { mini } from "../host";
import { placeId, type Place } from "../itemDiscussions";
import { toast } from "../kitx";
import { PackageIcon } from "../PackageIcon";
import { appLabel, firstApps, projectApps, type ProjectApp } from "../projectApps";
import { boardContext, type ProjectRow } from "../projects";
import { useSession } from "../session";
import { bare } from "../util";
import { useAppsHere } from "./TeamItems";

export function ProjectApps({ row }: { row: ProjectRow }) {
  return row.projectId ? <AppsAt place={{ kind: "project", id: bare(row.projectId), workspaceId: bare(row.workspaceId) }} /> : null;
}

/** The same for the workspace itself: with no project along, each app opens on the workspace's own things. */
export function WorkspaceApps({ row }: { row: ProjectRow }) {
  return <AppsAt place={{ kind: "workspace", id: bare(row.workspaceId) }} />;
}

function AppsAt({ place }: { place: Place }) {
  const s = useSession();
  return <AppRow key={JSON.stringify([s.account, s.me.user.id, s.org.id, placeId(place)])} place={place} />;
}

function AppRow({ place }: { place: Place }) {
  const s = useSession(), title = useId();
  const [all, setAll] = useState(false);
  const here = useAppsHere(place);
  const apps = here ? projectApps(here.apps, here.items, place.kind) : [];
  if (!apps.length) return null;
  const first = firstApps(apps);
  const open = (a: ProjectApp) => {
    // In its own workspace, as the board opens (openBoard): Mini goes there first when the person is somewhere else.
    try { mini.ui.openView({ app: a.id, view: a.view, context: place.kind === "project" ? boardContext(s.account, s.org.id, place.workspaceId, place.id) : boardContext(s.account, s.org.id, place.id) }); }
    catch { toast(`${a.name} could not be opened. Check that it is installed for this workspace.`, "error"); }
  };
  return (
    <ChipGroup class="pt-apps" labelledBy={title}>
      <span id={title} class="muted">Open in</span>
      {(all ? apps : first).map((a) => (
        <Chip key={a.id} size="sm" lead={<PackageIcon id={a.id} name={a.name} size={14} />} label={appLabel(a)} onClick={() => open(a)}>{a.name}</Chip>
      ))}
      {apps.length > first.length && <Chip key="more" size="sm" class="pt-apps-more" expanded={all} label={all ? "Fewer apps" : "More apps"} onClick={() => setAll(!all)}>{all ? "Fewer" : "More"}</Chip>}
    </ChipGroup>
  );
}
