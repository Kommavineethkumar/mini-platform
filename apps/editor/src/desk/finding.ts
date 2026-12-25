// Finding a file, a text or a name across the projects of a workspace (Labs: `labs.projectdesk`; docs/design/projects.md, "In the
// Editor"): which project each file is in, and where a search looks. Pure; ./useFinding gives it to the panels.
import { type DeskProject, deskFolderIn, deskProjectAt, type ProjectDesk } from "@mini/kit";

/** Which project each file is in, worked out once a file: a list asks it for thousands of them at every letter. */
export function projectsOf(word: ProjectDesk | null): (path: string) => DeskProject | null {
  const known = new Map<string, DeskProject | null>();
  return (path) => {
    let of = known.get(path);
    if (of === undefined) { of = deskProjectAt(word, path); known.set(path, of); }
    return of;
  };
}

/** Whether a file is one of `here`. The cheap questions come first: most files of a workspace are in another folder. */
export function filesOf(here: DeskProject | null, projectOf: (path: string) => DeskProject | null): (path: string) => boolean {
  if (!here) return () => false;
  const folder = deskFolderIn(here);
  return (path) => (here.ids.has(path) || (!!folder && isUnder(folder, path))) && projectOf(path)?.id === here.id;
}

export const isUnder = (folder: string, path: string): boolean => path.startsWith(`${folder}/`);

/** The files of a project that are not in its folder: put there by hand. A search there reads them too. */
export const besideFolder = (here: DeskProject, folder: string): string[] => [...here.ids].filter((id) => !isUnder(folder, id));

/** Where a search looks: in the folder of the project shown, or everywhere. */
export interface FindScope {
  project: DeskProject;
  /** The project's folder, from the workspace folder down. */
  folder: string;
  everywhere: boolean;
  /** Kept for this project while the Editor is open. */
  look(everywhere: boolean): void;
  /** Whether a search of the project covers this file. */
  holds(path: string): boolean;
  /** The project's files outside its folder. */
  also(): string[];
}
/** The folder a search keeps to now, or undefined for everywhere. */
export const withinOf = (scope: FindScope | null | undefined): string | undefined => (scope && !scope.everywhere ? scope.folder : undefined);

/** What the choice calls the project, and how a sentence does. Its name is left out while someone else may be looking. */
export const scopeName = (p: Pick<DeskProject, "name">): string => p.name || "This project";
export const inScope = (p: Pick<DeskProject, "name">): string => (p.name ? `in ${p.name}` : "in this project");

/** What the panels need to tell the projects apart. */
export interface Finding {
  /** The file is in the project shown. */
  mine(path: string): boolean;
  /** The other project a file is in, or null: in its own project a file says nothing. */
  otherOf(path: string): DeskProject | null;
  /** Go to that project with the file in front there. */
  openThere(project: DeskProject, path: string, at?: { line: number; column?: number }): void;
  /** Null outside projects, and in one without a folder in this workspace: then a search looks everywhere, as ever. */
  scope: FindScope | null;
}
