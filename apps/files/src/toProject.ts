// "Add to project…" on files and folders (Labs: Projects; docs/design/projects.md, "From inside an app"). A file or folder goes by the id of
// the row it has in Mini's sidebar when it is open (openPlaces.ts), so it opens from the project as from that row. Mini asks which
// project; Files is not told.
import { mini } from "@mini/sdk";
import { ADD_TO_PROJECT, addToProject, type PickItem, useCanAddToProject } from "@mini/kit";
import type { MoreRow } from "./MoreMenu";
import { PLACE_PREFIX } from "./openPlaces";

export interface Placed { path: string; kind: string }
export const projectItem = ({ path, kind }: Placed): PickItem => ({ id: `${PLACE_PREFIX}${path}${kind === "dir" ? "/" : ""}`, title: path.slice(path.lastIndexOf("/") + 1) });

/** The command as menu rows: none while Mini does not offer it. */
export function useToProject(): (places: readonly Placed[]) => MoreRow[] {
  const can = useCanAddToProject();
  return (places) => can && places.length ? [{ key: "add-to-project", label: ADD_TO_PROJECT, icon: "folder", onSelect: () => {
    const problem = addToProject(places.map(projectItem));
    if (problem) mini.ui.toast(problem);
  } }] : [];
}
