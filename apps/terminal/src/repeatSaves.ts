// Labs: Run again when you save. How Terminal hears of a save, only while something repeats: the Editor's own word for it
// (`editor.saved`, apps/editor/src/saved.ts) and, for other editors and agents, the host's watch on the command's folder and the few
// usual ones right below it. A watch is one folder deep and an app may hold 16, so deeper folders are not followed.
import { mini } from "@mini/sdk";
import { WORKSPACE, type FolderStat, insideWorkspace } from "@mini/kit/src/workspacePath";
import { NEAR_FOLDERS, countsAsSave } from "./repeatRules";

export const EDITOR_SAVED_LINK = "editor.saved";
const RANGE = "^1.0.0";
/** For all repeats together; the rest of the host's 16 stay free. */
const MAX_WATCHES = 12;

const whole = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
/** `{count, at, path?}`, read defensively: null for anything else. The path is not used here. */
export function parseSaved(v: unknown): { count: number; at: number } | null {
  const s = v as { count?: unknown; at?: unknown } | null;
  return whole(s?.count) && whole(s?.at) ? { count: s.count, at: s.at } : null;
}

/** Hear each save in the Editor. What it says first, each time it comes, is where its count stands and no save; nor is one from before. */
export function editorSaves(onSave: () => void): () => void {
  if (!mini.link) return () => {};
  const since = Date.now();
  let known: number | null = null;
  const link = mini.link.consume(EDITOR_SAVED_LINK, { range: RANGE });
  const offs = [
    link.on("status", (s) => { if (s.state !== "up") known = null; }),
    link.on("state", (v) => {
      const now = parseSaved(v), was = known;
      if (!now) return;
      known = now.count;
      if (was !== null && now.count > was && now.at >= since) onSave();
    }),
  ];
  return () => { for (const off of offs) off(); link.close(); };
}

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
