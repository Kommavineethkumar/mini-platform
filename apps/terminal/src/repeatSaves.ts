// Labs: Run again when you save. How Terminal hears of a save, only while something repeats: the Editor's own word for it
// (`editor.saved`, apps/editor/src/saved.ts) and, for other editors and agents, the host's watch on the command's folder and the few
// usual ones right below it. A watch is one folder deep and an app may hold 16, so deeper folders are not followed.
import { mini } from "@mini/sdk";
import { onEditorSave } from "@mini/sdk/editor-saved";
import { WORKSPACE, type FolderStat, insideWorkspace } from "@mini/kit/src/workspacePath";
import { NEAR_FOLDERS, countsAsSave } from "./repeatRules";

export { parseSaved } from "@mini/sdk/editor-saved";

/** For all repeats together; the rest of the host's 16 stay free. */
const MAX_WATCHES = 12;

/** Hear each save in the Editor. */
export const editorSaves = (onSave: () => void): (() => void) => onEditorSave(mini.link, onSave);

/** The place of a session's folder in the workspace folder; null when it is not in there or Terminal may not look. */
export const placeIn = (cwd: string): Promise<string | null> => insideWorkspace(cwd, ((p) => mini.fs.stat(p)) as FolderStat).catch(() => null);

let held = 0;
/** Follow the files of this folder of the workspace. Quiet when the host refuses: saves in the Editor still count. */
export function folderSaves(rel: string, onSave: () => void): () => void {
  const top = rel ? `${WORKSPACE}/${rel}` : WORKSPACE, offs: (() => void)[] = [];
  let over = false;
  const follow = async (path: string) => {
    if (over || held >= MAX_WATCHES) return;
    held++;
    const free = () => { held--; };
    try {
      const off = await mini.fs.watch(path, (changes) => { if (!over && countsAsSave(changes.map((c) => c.name))) onSave(); });
      if (over) { off(); free(); } else offs.push(() => { off(); free(); });
    } catch { free(); }
  };
  void (async () => {
    await follow(top);
    const there = await mini.fs.list(top).catch(() => []);
    for (const name of NEAR_FOLDERS) if (there.some((e) => e.name === name && e.kind === "dir")) await follow(`${top}/${name}`);
  })();
  return () => { over = true; for (const off of offs) off(); };
}
