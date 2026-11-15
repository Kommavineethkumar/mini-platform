import { useMemo } from "preact/hooks";
import { Empty } from "@mini/kit";
import type { Sym } from "../core/code";
import { list } from "../core/views";
import type { SurfaceProps } from "../services";
import { FileSource } from "./FileSource";
import type { OpenFile } from "./useOpenFile";
import { ViewHost } from "./ViewHost";

/** The symbols of the open file; choosing one shows the code at its line. */
export function OutlineTab({ file, line, onLine, inspect }: { file?: OpenFile; line?: number; onLine(line: number): void; inspect: SurfaceProps["inspect"] }) {
  const symbols = file?.status === "ok" ? file.symbols : undefined;
  const spec = useMemo(() => symbols && list(symbols, (s: Sym) => `${s.kind} ${s.name}`, (s: Sym) => `line ${s.line}`), [symbols]);
  if (!file) return <Empty icon="file" title="Open a file under Files to see its outline." />;
  if (!symbols || !spec) return <FileSource file={file} inspect={inspect} />;
  if (!symbols.length) return <p class="sf-muted">No symbols found in {file.path}.</p>;
  return (
    <div class="sf-outline">
      <ViewHost spec={spec} onInspect={(v) => onLine((v as Sym).line)} />
      <FileSource file={file} line={line} inspect={inspect} />
    </div>
  );
}
