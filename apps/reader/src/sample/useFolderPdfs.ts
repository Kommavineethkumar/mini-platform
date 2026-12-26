// PDFs already in the workspace folder, for the start screen: the ones not opened yet, under what there is to go on reading. The folder is looked at
// only there, with the access the Reader opens its PDFs with; a folder that is not there or not allowed simply shows none.
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { WORKSPACE } from "../policy";
import { folderPdfs } from "./start";

export function useFolderPdfs(look: boolean, workspace: string | undefined, known: readonly string[] = []): string[] {
  const [found, setFound] = useState<{ workspace?: string; paths: string[] }>({ paths: [] });
  const had = known.join("\n");
  useEffect(() => {
    if (!look) return;
    let live = true;
    void Promise.resolve().then(() => folderPdfs((path) => mini.fs.list(path ? `${WORKSPACE}/${path}` : WORKSPACE), () => live, new Set(had ? had.split("\n") : [])))
      .then((paths) => { if (live) setFound({ workspace, paths }); }, () => { if (live) setFound({ workspace, paths: [] }); });
    return () => { live = false; };
  }, [look, workspace, had]);
  // One opened, or put back on the list above, leaves this one at once, not when the folder has been read again.
  return look && found.workspace === workspace ? found.paths.filter((path) => !known.includes(path)) : [];
}
