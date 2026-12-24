// The repository here (here.ts), for the views: which project it is, and following the file in front and the workspace.
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { repoHere } from "./here";

/** The project's folder inside the workspace folder; "" when the workspace folder is the repository. Draws again when it moves. */
export function useRepoDir(): string {
  const [dir, set] = useState(repoHere.dir);
  useEffect(() => { set(repoHere.dir); return repoHere.subscribe(() => set(repoHere.dir)); }, []);
  return dir;
}

/** Called once, before whatever asks git: another workspace is heard here first. `front`: the file of the folder that is in front. */
export function useRepoHere(front: string | null): void {
  useEffect(() => {
    repoHere.reset();
    return mini.on("context", () => repoHere.reset());
  }, []);
  useEffect(() => { repoHere.follow(front); }, [front]);
}
