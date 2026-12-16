import { useEffect, useState } from "preact/hooks";
import { Empty } from "@mini/kit";
import type { ViewSpec } from "../core/views";
import type { SurfaceProps, Workspace } from "../services";
import { listFiles } from "../workspace";
import { FileSource } from "./FileSource";
import { FileTree } from "./FileTree";
import { useSignals } from "./hooks";
import type { OpenFile } from "./useOpenFile";
import { ViewHost } from "./ViewHost";

/** How many files the size map draws (the biggest ones). */
export const MAP_ITEMS = 300;

interface Props {
  ws: Workspace; file?: OpenFile; line?: number; held?: boolean;
  /** The size map instead of the file (switched from the Code toolbar's More). */
  mapOn: boolean; onMapOn(on: boolean): void;
  onOpen(path: string): void; inspect: SurfaceProps["inspect"];
}

export function FilesTab({ ws, file, line, held, mapOn, onMapOn, onOpen, inspect }: Props) {
  const [map, setMap] = useState<ViewSpec>();
  const signal = useSignals();

  // The map is measured the first time it is switched on, then kept.
  useEffect(() => {
    if (!mapOn || map) return;
    const mine = signal();
    void (async () => {
      let files: { path: string; size: number }[];
      // The folder taken back: the banner says why, and the map goes back off.
      try { ({ files } = await listFiles(ws)); } catch { if (!mine.aborted) onMapOn(false); return; }
      if (mine.aborted) return;
      const biggest = [...files].sort((a, b) => b.size - a.size).slice(0, MAP_ITEMS);
      setMap({ kind: "treemap", items: biggest.map((f) => ({ label: f.path.split("/").pop() ?? f.path, size: f.size, path: f.path, value: f })) });
    })();
  }, [mapOn]);

  const pick = (path: string) => { onMapOn(false); onOpen(path); };

  return (
    <div class="sf-files">
      <FileTree ws={ws} selected={file?.path} held={held} onSelect={pick} />
      <div class="sf-viewer">
        {mapOn ? (map ? <ViewHost spec={map} onInspect={(v) => pick((v as { path: string }).path)} /> : <p class="sf-muted" role="status">Measuring files…</p>)
          : file ? <FileSource file={file} line={line} inspect={inspect} /> : <Empty icon="file" title="Choose a file to read it." />}
      </div>
    </div>
  );
}
