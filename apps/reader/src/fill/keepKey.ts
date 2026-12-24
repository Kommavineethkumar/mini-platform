/** Where a PDF's typing is kept: by its path in the workspace, or by its bytes for one opened from the computer. */
export const KEEP_PREFIX = "mini.reader.fill.v1:";
export const keepKey = (workspace: string, doc: { path: string } | { hash: string }): string =>
  `${KEEP_PREFIX}${encodeURIComponent(workspace)}:${"path" in doc ? `p:${encodeURIComponent(doc.path)}` : `f:${doc.hash}`}`;
