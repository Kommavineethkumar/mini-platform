// "New tab in the Editor's folder": while a menu that opens tabs is on screen, Terminal asks the Editor which file is in front
// (`editor.front`, docs/INTEGRATION.md) and offers its folder when this terminal is in another one. Only the folder is used, nothing
// is kept, and without an Editor or a file there is no row.
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { MenuItem } from "@mini/kit";
import { WORKSPACE } from "@mini/kit/src/workspacePath";
import { EDITOR_FRONT_LINK, EDITOR_FRONT_RANGE, parseEditorFront } from "@mini/sdk/editor-front";
import { placeIn } from "./repeatSaves";

const folderOfFile = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** The folder of the file in front in the Editor, in the workspace folder ("" is that folder itself); null while there is none, or `cwd` is it. */
export function useEditorFolder(cwd: string): string | null {
  const [front, setFront] = useState<string | null>(null), [here, setHere] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const link = mini.link?.consume?.(EDITOR_FRONT_LINK, { range: EDITOR_FRONT_RANGE });
    if (!link) return;
    const offs = [
      link.on("state", (v) => { const f = parseEditorFront(v); setFront(f && folderOfFile(f.path)); }),
      link.on("status", (s) => { if (s.state !== "up") setFront(null); }),
    ];
    return () => { for (const off of offs) off(); link.close(); };
  }, []);
  useEffect(() => { let gone = false; setHere(undefined); void placeIn(cwd).then((at) => { if (!gone) setHere(at); }); return () => { gone = true; }; }, [cwd]);
  // Offered once it is known where this terminal is: a row that goes away again would move what is under the pointer.
  return front === null || here === undefined || here === front ? null : front;
}

/** `cwd`: the folder of the terminal the menu is about. */
export function EditorFolderRow({ cwd, disabled, open }: { cwd: string; disabled?: boolean; open: (cwd: string) => void }) {
  const folder = useEditorFolder(cwd);
  if (folder === null) return null;
  return <MenuItem icon="folder" disabled={disabled} sub={folder || "Workspace folder"} onClick={() => open(folder ? `${WORKSPACE}/${folder}` : WORKSPACE)}>New tab in the Editor's folder</MenuItem>;
}
