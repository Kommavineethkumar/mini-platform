// Widgets kept for one project (Labs: Projects, the shell's `labs.projects`; docs/design/projects.md). Pure: what is stored, and which
// tiles are a project's own or another's. projectTilesState.ts keeps the record; ui/ProjectTiles.tsx draws the line and the choices.
import { cut } from "./cut";
import { TILE_ID, alwaysShown } from "./dayparts";
import type { Instance } from "./types";

export const PROJECT_TILES_KEY = "projecttiles.v1";
/** The project a tile is kept for: its lasting key and the name it had when last heard. `only`: in it, the person last chose to see just its own. */
export interface Kept { key: string; name: string; only?: true }
/** By instance id. A tile with no entry shows everywhere. */
export type KeptRecord = Readonly<Record<string, Kept>>;

/** What is read back: only whole entries under ids a tile can have. */
export function parseKept(v: unknown): KeptRecord {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v).flatMap(([id, e]: [string, Partial<Kept> | null]): [string, Kept][] => {
    const name = typeof e?.name === "string" ? cut(e.name.trim(), 80) : "";
    return TILE_ID.test(id) && name && typeof e?.key === "string" && /^[\w:.-]{1,120}$/.test(e.key) ? [[id, { key: e.key, name, ...(e.only === true ? { only: true as const } : {}) }]] : [];
  }).slice(0, 200));
}

/** The project a tile is kept for, or null when it shows everywhere. Needs you always does. */
export const keptOf = (r: KeptRecord, i: Pick<Instance, "id" | "ref">): Kept | null => (!alwaysShown(i.ref) && Object.hasOwn(r, i.id) ? r[i.id] : null);

/** Every entry of one project changed the same way. The same record when it has none. */
function each(r: KeptRecord, key: string, fn: (k: Kept) => Kept): KeptRecord {
  return Object.values(r).some((k) => k.key === key) ? Object.fromEntries(Object.entries(r).map(([id, k]) => [id, k.key === key ? fn(k) : k])) : r;
}
/** The project is called something else now. */
export const renamed = (r: KeptRecord, key: string, name: string): KeptRecord => each(r, key, (k) => ({ ...k, name }));
export const withOnly = (r: KeptRecord, key: string, on: boolean): KeptRecord => each(r, key, ({ only: _, ...k }) => (on ? { ...k, only: true } : k));
export const onlyIn = (r: KeptRecord, key: string): boolean => Object.values(r).some((k) => k.key === key && k.only === true);

const pick = (items: readonly Instance[], is: (i: Instance) => boolean): Set<string> => new Set(items.filter(is).map((i) => i.id));
export const ownOf = (r: KeptRecord, items: readonly Instance[], key: string): Set<string> => pick(items, (i) => keptOf(r, i)?.key === key);
/** Kept for a project the person is not in now. `key`: the one they are in, if any. */
export const elsewhereOf = (r: KeptRecord, items: readonly Instance[], key: string | undefined): Set<string> => pick(items, (i) => { const k = keptOf(r, i); return !!k && k.key !== key; });
/** What "Only these" sets aside: the tiles kept for no project. Needs you is where people are waited for, so it stays. */
export const generalOf = (r: KeptRecord, items: readonly Instance[]): Set<string> => pick(items, (i) => !alwaysShown(i.ref) && !keptOf(r, i));
