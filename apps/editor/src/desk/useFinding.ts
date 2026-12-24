// What Quick open, Find in files and Find a name know of the workspace's projects (./finding). Undefined with the switch off or
// without a project: the panels are then as they were before there were any.
import { deskFolderIn } from "@mini/kit";
import { useMemo, useReducer, useRef } from "preact/hooks";
import { besideFolder, filesOf, type Finding, isUnder } from "./finding";
import type { Desks } from "./useDesks";

type At = { line: number; column?: number };
export function useFinding(desks: Pick<Desks<never>, "word" | "here" | "projectOf" | "otherOf" | "openThere">, open: (path: string, at?: At) => Promise<unknown>): Finding | undefined {
  /** The projects where the person chose to look everywhere. */
  const wide = useRef(new Set<string>()).current;
  const [, again] = useReducer((n: number) => n + 1, 0);
  const { word, here, projectOf, otherOf } = desks, folder = here && deskFolderIn(here);
  const mine = useMemo(() => filesOf(here, projectOf), [here, projectOf]);
  if (!word?.projects.length) return undefined;
  return {
    mine, otherOf,
    openThere: (project, path, at) => desks.openThere(project.id, () => { void open(path, at).catch(() => {}); }),
    scope: here && folder ? {
      project: here, folder, everywhere: wide.has(here.id),
      look: (everywhere) => { if (everywhere) wide.add(here.id); else wide.delete(here.id); again(undefined); },
      holds: (path) => isUnder(folder, path) || here.ids.has(path),
      also: () => besideFolder(here, folder),
    } : null,
  };
}
