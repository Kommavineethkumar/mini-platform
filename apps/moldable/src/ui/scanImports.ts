// Reads code files from the workspace (a few at a time) and works out which file imports which.
import { importGraph, languageOf } from "../core/code";
import type { GraphEdge, GraphNode } from "../core/views";
import { isFolderHeld } from "../accessTaken";
import type { Workspace } from "../services";
import { listFiles } from "../workspace";
import { indexFile } from "./codeIndex";
import type { Signal } from "./hooks";
import { MAX_FILE } from "./useOpenFile";

export const MAX_FILES = 400;
const CONCURRENCY = 6;
const WITH_IMPORTS = new Set(["typescript", "javascript", "rust", "python"]);

export interface Scan { nodes: GraphNode[]; edges: GraphEdge[]; truncated: boolean }

/** `onProgress` reports files read so far out of the total; a signal that becomes aborted ends the scan with `undefined`. */
export async function scanImports(ws: Workspace, signal: Signal, onProgress: (done: number, total: number) => void): Promise<Scan | undefined> {
  const { files } = await listFiles(ws);
  const code = files.filter((f) => WITH_IMPORTS.has(languageOf(f.path)));
  const paths = code.slice(0, MAX_FILES).map((f) => f.path);
  const sources = new Map<string, string>();
  let next = 0;
  let done = 0;
  let held: unknown;
  const worker = async () => {
    while (next < paths.length && !signal.aborted && !held) {
      const path = paths[next++];
      try {
        const source = (await ws.read(path)).slice(0, MAX_FILE);
        sources.set(path, source);
        indexFile(path, source);
      } catch (e) {
        // An unreadable file is simply not in the graph; the folder taken back ends the scan with its own words.
        if (isFolderHeld(e)) held = e;
      }
      onProgress(++done, paths.length);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (signal.aborted) return undefined;
  if (held) throw held;
  const g = importGraph(sources);
  return {
    nodes: g.nodes.map((path) => ({ id: path, label: path, value: { path } })),
    edges: g.edges.map((e) => ({ ...e, kind: "imports" })),
    truncated: code.length > MAX_FILES,
  };
}
