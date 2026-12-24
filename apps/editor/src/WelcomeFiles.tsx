// The files to go on with, on the welcome screen while no tab is open: in a project (Labs: Projects) its files first, opened lately or
// not, then the newest of the rest.
import { Button, inProjectLabel, useProjectHere } from "@mini/kit";
import { fileIcon } from "./fileIcon";
import { FileName } from "./fileName";
import { basename, dirname } from "./paths";

/** The project's files in sight; the sidebar lists them all. */
export const PROJECT_FILES = 8;

export function WelcomeFiles({ recent, onOpen }: { recent: readonly string[]; onOpen: (path: string) => void }) {
  const project = useProjectHere();
  const inside = project ? [...recent.filter((p) => project.ids.has(p)), ...[...project.ids].filter((p) => !recent.includes(p))].slice(0, PROJECT_FILES) : [];
  const rest = recent.filter((p) => !project?.ids.has(p));
  const list = (paths: readonly string[]) => paths.map((path) => (
    <Button key={path} kind="ghost" size="sm" icon={fileIcon(basename(path))} class="welcome-rf" title={path} onClick={() => onOpen(path)}>
      <span class="welcome-rn"><FileName name={basename(path)} /></span>{dirname(path) && <span class="welcome-rd">{dirname(path)}</span>}
    </Button>
  ));
  return (<>
    {project && inside.length > 0 && (
      <nav class="welcome-recent" aria-label={inProjectLabel(project)}>
        <h3 class="welcome-rh"><i class="mini-project-dot" style={{ background: project.color }} aria-hidden="true" /> {inProjectLabel(project)}</h3>
        {list(inside)}
      </nav>
    )}
    {rest.length > 0 && (
      <nav class="welcome-recent" aria-label="Recent files">
        <h3 class="welcome-rh">Recent</h3>
        {list(rest)}
      </nav>
    )}
  </>);
}
