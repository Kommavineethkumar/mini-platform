// "Open in" on a project's Home: one quiet row of the apps that work in this project, each opened there in one press.
// Which apps and in what order is ../projectApps.ts; what is installed comes with the team's items (TeamItems.tsx).
import { useId, useState } from "preact/hooks";
import { Chip, ChipGroup } from "@mini/kit";
import { mini } from "../host";
import { toast } from "../kitx";
import { PackageIcon } from "../PackageIcon";
import { appLabel, firstApps, projectApps, type ProjectApp } from "../projectApps";
import { boardContext, type ProjectRow } from "../projects";
import { useSession } from "../session";
import { bare } from "../util";
import { useProjectApps } from "./TeamItems";

export function ProjectApps({ row }: { row: ProjectRow }) {
  const s = useSession();
  if (!row.projectId) return null;
  return <AppRow key={JSON.stringify([s.account, s.me.user.id, s.org.id, row.workspaceId, row.projectId])} row={row} projectId={bare(row.projectId)} />;
}

function AppRow({ row, projectId }: { row: ProjectRow; projectId: string }) {
  const s = useSession(), title = useId();
  const [all, setAll] = useState(false);
  const here = useProjectApps(row, projectId);
  const apps = here ? projectApps(here.apps, here.items) : [];
  if (!apps.length) return null;
  const first = firstApps(apps);
  const open = (a: ProjectApp) => {
    // In the project's own workspace, as the board opens (openBoard): Mini goes there first when the person is somewhere else.
    try { mini.ui.openView({ app: a.id, view: a.view, context: boardContext(s.account, s.org.id, row.workspaceId, projectId) }); }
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
