// The files to go on with, on the welcome screen while no tab is open: in a project (Labs: Projects) its files first, opened lately or
// not, then the newest of the rest. While nothing was opened here yet: the folder's own files, and the way to another folder. With a
// project keeping its files (./desk) its folder counts too, and a file of another one says so; while nothing of the project was opened,
// the files in its folder stand first.
import { Button, inProjectLabel, useProjectHere } from "@mini/kit";
import { TabTile, TabWords, withProject } from "./desk/DeskViews";
import type { Finding } from "./desk/finding";
import { fileIcon } from "./fileIcon";
import { FileName } from "./fileName";
import { basename, dirname } from "./paths";

/** The project's files in sight; the sidebar lists them all. */
export const PROJECT_FILES = 8;

export function WelcomeFiles({ recent, desk, folder = [], onOpen, onFolder }: { recent: readonly string[]; desk?: Finding; /** The folder's own files (folderFiles.ts), or those of the project's folder (desk/treeHome.ts). */ folder?: readonly string[]; onOpen: (path: string) => void; onFolder?: () => void }) {
  const project = useProjectHere();
  const isIn = (path: string) => !!project && (project.ids.has(path) || !!desk?.mine(path)), otherOf = (path: string) => desk?.otherOf(path) ?? null;
  const inside = project ? [...recent.filter(isIn), ...[...project.ids].filter((p) => !recent.includes(p))].slice(0, PROJECT_FILES) : [];
  const rest = recent.filter((p) => !isIn(p));
  /** The project shown has a folder here, so "this folder" is that one, and there is no other to go to. */
  const own = !!desk?.scope;
  const list = (paths: readonly string[]) => paths.map((path) => (
    <Button key={path} kind="ghost" size="sm" icon={fileIcon(basename(path))} class="welcome-rf" title={withProject(path, otherOf(path))} onClick={() => onOpen(path)}>
      <TabTile of={otherOf(path)} /><span class="welcome-rn"><FileName name={basename(path)} /></span><TabWords of={otherOf(path)} />{dirname(path) && <span class="welcome-rd">{dirname(path)}</span>}
    </Button>
  ));
  return (<>
    {project && inside.length > 0 && (
      <nav class="welcome-recent" aria-label={inProjectLabel(project)}>
        <h3 class="welcome-rh"><i class="mini-project-dot" style={{ background: project.color }} aria-hidden="true" /> {inProjectLabel(project)}</h3>
        {list(inside)}
      </nav>
    )}
    {(own || !rest.length) && !inside.length && folder.length > 0 && (
      <nav class="welcome-recent" aria-label="Files in this folder">
        <h3 class="welcome-rh">In this folder</h3>
        {list(folder)}
        {onFolder && !own && <Button kind="ghost" size="sm" icon="folder" class="welcome-rf welcome-other" onClick={onFolder}>Work in another folder</Button>}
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
