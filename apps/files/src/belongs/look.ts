// Every file of the workspace by name, for "where does this belong": through Files' own list, within limits, contents never read.
import { api } from "../api";
import { looksLikeCode, packageOf } from "../tidy/plan";
import { walk, type Ended } from "../space/walk";
import type { Known } from "./like";

/** Folders that tools fill by themselves. */
const MADE = /^(?:node_modules|target|dist|build|vendor|__pycache__|venv)$/i;

export async function lookAround(stopped: () => boolean, ms: number): Promise<{ files: Known[]; ended: Ended }> {
  const files: Known[] = [];
  const out = await walk("", {
    stopped,
    list: async (folder) => {
      const reply = await api.list(folder, true, true);
      if (!Array.isArray(reply?.entries)) throw new Error("Files could not read this folder.");
      // A code project and what one app keeps in a folder of its own are no place to put a file away.
      if (folder && (looksLikeCode(reply.entries) || packageOf(folder))) return { entries: [] };
      const entries = reply.entries.filter((entry) => !(entry.kind === "dir" && MADE.test(entry.name)));
      for (const entry of entries) if (entry.kind === "file" && !entry.hidden && !entry.blocked) files.push({ path: entry.path, mtime: entry.mtime, size: entry.size });
      return { entries };
    },
  }, { items: 20_000, depth: 12, ms, at: 6 });
  return { files, ended: out.ended };
}
