// The files to go on with, on the welcome screen while no tab is open: in a project (Labs: Projects) its files first, opened lately or
// not, then the newest of the rest. While nothing was opened here yet: the folder's own files, and the way to another folder.
import { Button, inProjectLabel, useProjectHere } from "@mini/kit";
import { fileIcon } from "./fileIcon";
import { FileName } from "./fileName";
import { basename, dirname } from "./paths";

/** The project's files in sight; the sidebar lists them all. */
export const PROJECT_FILES = 8;

export function WelcomeFiles({ recent, folder = [], onOpen, onFolder }: { recent: readonly string[]; /** The folder's own files (folderFiles.ts). */ folder?: readonly string[]; onOpen: (path: string) => void; onFolder?: () => void }) {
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
    {!rest.length && !inside.length && folder.length > 0 && (
      <nav class="welcome-recent" aria-label="Files in this folder">
        <h3 class="welcome-rh">In this folder</h3>
        {list(folder)}
        {onFolder && <Button kind="ghost" size="sm" icon="folder" class="welcome-rf welcome-other" onClick={onFolder}>Work in another folder</Button>}
      </nav>
    )}
  </>);
}
