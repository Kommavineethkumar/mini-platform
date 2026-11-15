import { ErrorNote, Spinner } from "@mini/kit";
import { languageOf } from "../core/code";
import type { SurfaceProps } from "../services";
import { MAX_FILE, type OpenFile } from "./useOpenFile";
import { ViewHost } from "./ViewHost";

/** The open file as code, with the line marked; says so when it is loading, unreadable or cut short. */
export function FileSource({ file, line, inspect }: { file: OpenFile; line?: number; inspect: SurfaceProps["inspect"] }) {
  if (file.status === "loading") return <p class="sf-muted"><Spinner /> Reading {file.path}…</p>;
  if (file.status === "error") return <ErrorNote error={`Could not read ${file.path}. ${file.message}`} />;
  return (
    <>
      {file.truncated && <p class="sf-muted" role="status">Showing the first {MAX_FILE / 1024} KB of this file.</p>}
      <ViewHost spec={{ kind: "code", source: file.source, language: languageOf(file.path), line }} onInspect={inspect} />
    </>
  );
}
