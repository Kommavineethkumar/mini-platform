import { useState } from "preact/hooks";
import { Button, Empty, ErrorNote } from "@mini/kit";
import type { SurfaceProps, Workspace } from "../services";
import { useSignals, type Signal } from "./hooks";
import { MAX_FILES, scanImports, type Scan } from "./scanImports";
import { ViewHost } from "./ViewHost";

export function ImportsTab({ ws, inspect }: { ws: Workspace; inspect: SurfaceProps["inspect"] }) {
  const [scan, setScan] = useState<Scan>();
  const [progress, setProgress] = useState<[number, number]>();
  const [error, setError] = useState("");
  const [running, setRunning] = useState<Signal>();
  const signal = useSignals();

  const start = async () => {
    const mine = signal();
    setRunning(mine);
    setError("");
    setProgress([0, 0]);
    try {
      const result = await scanImports(ws, mine, (done, total) => setProgress([done, total]));
      if (result) setScan(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setRunning(undefined);
    setProgress(undefined);
  };

  return (
    <div class="sf-imports">
      <div class="sf-toolbar">
        {running
          ? <Button onClick={() => { running.aborted = true; }}>Cancel</Button>
          : <Button kind="primary" icon="refresh" onClick={() => void start()}>{scan ? "Scan again" : "Scan imports"}</Button>}
        <p role="status" class="sf-muted">
          {progress ? `Reading ${progress[0]} of ${progress[1]} files…` : scan ? `${scan.nodes.length} files, ${scan.edges.length} imports.${scan.truncated ? ` Only the first ${MAX_FILES} code files were read.` : ""}` : ""}
        </p>
      </div>
      <ErrorNote error={error} />
      {scan ? <ViewHost spec={{ kind: "graph", nodes: scan.nodes, edges: scan.edges }} onInspect={inspect} />
        : <Empty icon="branch" title="See which files import which." sub={`Reads up to ${MAX_FILES} code files from the workspace.`} />}
    </div>
  );
}
