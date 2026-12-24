// Pure parts of the log actions (LogActions.tsx): the host's answer and the text to copy.

export interface LogsReply { dir: string; files: { name: string; bytes: number }[]; lines: string[] }

export function parseLogs(raw: unknown): LogsReply {
  const r = (raw ?? {}) as Partial<LogsReply>;
  return {
    dir: typeof r.dir === "string" ? r.dir : "",
    files: Array.isArray(r.files) ? r.files.filter((f) => typeof f?.name === "string").map((f) => ({ name: f.name, bytes: Number(f.bytes) || 0 })) : [],
    lines: Array.isArray(r.lines) ? r.lines.filter((l): l is string => typeof l === "string") : [],
  };
}

/** What lands on the clipboard: a header a support person can use, then the lines (already scrubbed by the host). */
export function copyText(r: LogsReply, version = ""): string {
  const head = `Mini log, last ${r.lines.length} lines${version ? ` (Mini ${version})` : ""}. Secrets are removed.`;
  return `${head}\n${r.lines.join("\n")}\n`;
}

/** The system refused the copy: the same lines are in the folder the button beside it opens. */
export const NOT_COPIED = "Mini could not copy the log. Your system did not allow it. The log folder has the same lines.";

export function copiedMessage(r: LogsReply): string {
  return r.lines.length === 0 ? "There are no log lines yet." : `Copied the last ${r.lines.length} ${r.lines.length === 1 ? "line" : "lines"}.`;
}
