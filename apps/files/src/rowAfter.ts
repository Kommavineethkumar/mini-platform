/** The row the keys of the list go on with once `gone` has left: the one after it, else the one before. */
export function rowAfter(paths: readonly string[], gone: string): string | undefined {
  const at = paths.indexOf(gone);
  return at < 0 ? undefined : paths[at + 1] ?? paths[at - 1];
}
