// The start page (Labs): what is kept of the bookmarks, their order and the files among them. No imports: the worker reads it too, so that
// a bookmark follows a file that is renamed or moved.
export interface Pin { path: string; kind: "dir" | "file" }
/** The order of all of them, and the files among them. The folders are Files' own bookmarks (worker.ts), which this only puts in order. */
export const PINS_KEY = "files:start:pins";
export const MAX_FILE_PINS = 30;
export function readPins(value: unknown): Pin[] {
  const items = (value as { items?: unknown } | null | undefined)?.items, seen = new Set<string>();
  if (!Array.isArray(items)) return [];
  return items.flatMap((item): Pin[] => {
    const p = item as Partial<Pin> | null;
    if (!p || typeof p.path !== "string" || (p.kind !== "dir" && p.kind !== "file") || seen.has(`${p.kind}:${p.path}`) || (p.kind === "file" && !p.path)) return [];
    seen.add(`${p.kind}:${p.path}`);
    return [{ path: p.path, kind: p.kind }];
  });
}
