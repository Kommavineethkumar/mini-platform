import { useState } from "preact/hooks";
import { Empty, Toggle } from "@mini/kit";
import type { ViewSpec } from "../core/views";
import type { SurfaceProps, Workspace } from "../services";
import { listFiles } from "../workspace";
import { FileSource } from "./FileSource";
import { FileTree } from "./FileTree";
import { useSignals } from "./hooks";
import type { OpenFile } from "./useOpenFile";
import { ViewHost } from "./ViewHost";

const MAP_ITEMS = 300;

interface Props { ws: Workspace; file?: OpenFile; line?: number; held?: boolean; onOpen(path: string): void; inspect: SurfaceProps["inspect"] }

export function FilesTab({ ws, file, line, held, onOpen, inspect }: Props) {
  const [map, setMap] = useState<ViewSpec>();
  const [mapOn, setMapOn] = useState(false);
  const signal = useSignals();

  const showMap = async (on: boolean) => {
    setMapOn(on);
    if (!on || map) return;
    const mine = signal();
    let files: { path: string; size: number }[];
    // The folder taken back: the banner says why, and the switch goes back off.
    try { ({ files } = await listFiles(ws)); } catch { if (!mine.aborted) setMapOn(false); return; }
    if (mine.aborted) return;
    const biggest = [...files].sort((a, b) => b.size - a.size).slice(0, MAP_ITEMS);
    setMap({ kind: "treemap", items: biggest.map((f) => ({ label: f.path.split("/").pop() ?? f.path, size: f.size, path: f.path, value: f })) });
  };

  return (
    <div class="sf-files">
      <FileTree ws={ws} selected={file?.path} held={held} onSelect={(path) => { setMapOn(false); onOpen(path); }} />
      <div class="sf-viewer">
        <label class="sf-switch"><Toggle on={mapOn} onChange={(on) => void showMap(on)} label="Size map" /><span aria-hidden="true">Size map (the {MAP_ITEMS} biggest files)</span></label>
        {mapOn ? (map ? <ViewHost spec={map} onInspect={(v) => { setMapOn(false); onOpen((v as { path: string }).path); }} /> : <p class="sf-muted" role="status">Measuring files…</p>)
          : file ? <FileSource file={file} line={line} inspect={inspect} /> : <Empty icon="file" title="Choose a file to read it." />}
      </div>
    </div>
  );
}
