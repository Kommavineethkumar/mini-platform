import { useRef, useState } from "preact/hooks";
import type { Sym } from "../core/code";
import type { Workspace } from "../services";
import { indexFile } from "./codeIndex";
import { useSignals, type Signal } from "./hooks";

export const MAX_FILE = 512 * 1024;

export type OpenFile =
  | { path: string; status: "loading" }
  | { path: string; status: "error"; message: string }
  | { path: string; status: "ok"; source: string; symbols: Sym[]; truncated: boolean };

/** The file shown in the Code surface. Reading is asynchronous; opening another file abandons the one still loading. */
export function useOpenFile(ws: Workspace) {
  const [file, setFile] = useState<OpenFile>();
  const signal = useSignals();
  const last = useRef<Signal>();
  const open = async (path: string) => {
    if (last.current) last.current.aborted = true;
    const mine = signal();
    last.current = mine;
    setFile({ path, status: "loading" });
    try {
      const text = await ws.read(path);
      if (mine.aborted) return;
      const source = text.slice(0, MAX_FILE);
      setFile({ path, status: "ok", source, symbols: indexFile(path, source), truncated: text.length > MAX_FILE });
    } catch (e) {
      if (!mine.aborted) setFile({ path, status: "error", message: e instanceof Error ? e.message : String(e) });
    }
  };
  const close = () => { if (last.current) last.current.aborted = true; setFile(undefined); };
  return { file, open, close };
}
