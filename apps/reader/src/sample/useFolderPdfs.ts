// PDFs already in the workspace folder, for the start screen of a person with nothing to go on reading. The folder is looked at
// only then, with the access the Reader opens its PDFs with; a folder that is not there or not allowed simply shows none.
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { WORKSPACE } from "../policy";
import { folderPdfs } from "./start";

export function useFolderPdfs(look: boolean, workspace: string | undefined): string[] {
  const [found, setFound] = useState<{ workspace?: string; paths: string[] }>({ paths: [] });
  useEffect(() => {
    if (!look) return;
    let live = true;
    void Promise.resolve().then(() => folderPdfs((path) => mini.fs.list(path ? `${WORKSPACE}/${path}` : WORKSPACE), () => live))
      .then((paths) => { if (live) setFound({ workspace, paths }); }, () => { if (live) setFound({ workspace, paths: [] }); });
    return () => { live = false; };
  }, [look, workspace]);
  return look && found.workspace === workspace ? found.paths : [];
}
