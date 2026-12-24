// A file and line that a command printed, pressed in the terminal. A path from no folder belongs to the one the command ran in; but
// tools of a package print paths from the package's folder, wherever they were started. So where no such file is there, the Editor
// is asked for it by what was printed: it looks through the packages and shows the list when more than one has it. Nothing is
// opened by its name alone. Pure but for the question passed in.
import { insideWorkspace, isFullPath, type FolderStat } from "@mini/kit/src/workspacePath";

export interface PrintedPlace { path: string; line?: number; col?: number }

/** `full`: the same in the command's folder. Null when that is the file to open, or it can't be told (the folder may not be read). */
export async function placeElsewhere(printed: PrintedPlace, full: string, cwd: string, stat: FolderStat): Promise<{ intent: "open.places"; data: { text: string; cwd: string } } | null> {
  if (!printed.line || !cwd || isFullPath(printed.path) || /^(?:~|\.\.?[\\/])/.test(printed.path)) return null;
  try {
    const st = await stat(full);
    if (!st || st.exists !== false || (await insideWorkspace(cwd, stat)) === null) return null;
  } catch { return null; }
  return { intent: "open.places", data: { text: `${printed.path}:${printed.line}${printed.col ? `:${printed.col}` : ""}`, cwd } };
}
