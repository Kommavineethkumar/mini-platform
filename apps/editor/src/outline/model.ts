// "Read JSON as an outline" (Labs, `labsJsonView`): which files have one, and what is remembered. No imports.

export const isOutlinePath = (name: string): boolean => /\.(json|jsonl|ndjson|geojson|webmanifest|har)$/i.test(name);
/** Files that hold one value on each line, by their name. The others may still turn out to. */
export const holdsLines = (name: string): true | undefined => (/\.(jsonl|ndjson)$/i.test(name) ? true : undefined);

/** The files last read as an outline, newest first, for each workspace. */
export type OutlineKept = Record<string, string[]>;
export const FILES_KEPT = 100, WORKSPACES_KEPT = 20;

/** What the Editor's storage held: anything that is not a list of paths is dropped. */
export function readOutlines(v: unknown): OutlineKept {
  const out: OutlineKept = {};
  if (typeof v !== "object" || v === null || Array.isArray(v)) return out;
  for (const [ws, files] of Object.entries(v).slice(0, WORKSPACES_KEPT)) {
    if (Array.isArray(files)) out[ws] = files.filter((f): f is string => typeof f === "string" && f.length < 4096).slice(0, FILES_KEPT);
  }
  return out;
}

export function keepOutline(kept: OutlineKept, ws: string, path: string, on: boolean): OutlineKept {
  const rest = (kept[ws] ?? []).filter((f) => f !== path), next = on ? [path, ...rest].slice(0, FILES_KEPT) : rest;
  // The workspace used last comes first, so the ones that fall off are the ones not used for long.
  const others = Object.entries(kept).filter(([w]) => w !== ws).slice(0, WORKSPACES_KEPT - 1);
  return Object.fromEntries(next.length ? [[ws, next], ...others] : others);
}
