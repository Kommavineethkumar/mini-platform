// The files of a project as Terminal may look at them (`host.fs`, only to read): for naming the file of a Go test (goPackages.ts).
import type { GoIo } from "@mini/kit/src/goPackages";
import type { FolderStat } from "@mini/kit/src/workspacePath";
import { mini } from "@mini/sdk";

const stat: FolderStat = (p) => mini.fs.stat(p) as ReturnType<FolderStat>;
export const projectFiles: GoIo = { read: async (p) => mini.fs.read(p), exists: async (p) => (await stat(p))?.exists === true };
