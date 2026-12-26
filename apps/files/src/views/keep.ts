// Folder views (Labs): how each folder is shown, as it is kept on this device. No imports: the worker reads it too, so that a folder
// keeps its view when it is renamed or moved.
export type Look = "list" | "icons" | "columns";
export type GroupBy = "none" | "kind" | "date" | "size";
/** `by` and `back` are left out until the person chose an order here: then the list's usual one holds. */
export interface View { look: Look; group: GroupBy; by?: "name" | "date" | "size"; back?: boolean }
export interface Views {
  /** One view for every folder. */
  same: boolean;
  /** How wide an icon is. */
  size: number;
  /** For every folder while `same` is on, and for one that has none of its own. */
  all: View;
  /** Only what the person chose in each; the one chosen last stands last. */
  folders: Record<string, Partial<View>>;
}
export const VIEWS_KEY = "files:views";
export const MAX_FOLDERS = 400;
export const SIZES = { min: 88, max: 232, step: 8, first: 136 } as const;
export const PLAIN: View = { look: "list", group: "none" };
export const NO_VIEWS: Views = { same: false, size: SIZES.first, all: PLAIN, folders: {} };

const LOOKS = ["list", "icons", "columns"], GROUPS = ["none", "kind", "date", "size"], ORDERS = ["name", "date", "size"];
function readView(value: unknown): Partial<View> | undefined {
  const v = value as Partial<View> | null | undefined;
  if (!v || typeof v !== "object") return undefined;
  return { ...(LOOKS.includes(v.look as string) ? { look: v.look } : {}), ...(GROUPS.includes(v.group as string) ? { group: v.group } : {}), ...(ORDERS.includes(v.by as string) ? { by: v.by, back: v.back === true } : {}) };
}
export function readViews(value: unknown): Views {
  const v = value as Partial<Views> | null | undefined;
  if (!v || typeof v !== "object") return NO_VIEWS;
  const folders = v.folders && typeof v.folders === "object" ? Object.entries(v.folders).flatMap(([path, one]) => { const view = readView(one); return view && Object.keys(view).length ? [[path, view] as const] : []; }) : [];
  const size = typeof v.size === "number" && Number.isFinite(v.size) ? Math.min(SIZES.max, Math.max(SIZES.min, Math.round(v.size))) : SIZES.first;
  return { same: v.same === true, size, all: { ...PLAIN, ...readView(v.all) }, folders: Object.fromEntries(folders.slice(-MAX_FOLDERS)) };
}
export const viewOf = (views: Views, folder: string): View => ({ ...views.all, ...(views.same ? undefined : views.folders[folder]) });
/** How a folder looks when the person comes to it from one that looked like `before`: columns go on through folders nobody chose a look for. */
export const lookOf = (views: Views, folder: string, before: Look): Look => !views.same && before === "columns" ? views.folders[folder]?.look ?? before : viewOf(views, folder).look;
/** `folder` is shown another way now. The folders chosen longest ago are let go first. */
export function changeView(views: Views, folder: string, change: Partial<View>): Views {
  if (views.same) return { ...views, all: { ...views.all, ...change } };
  const { [folder]: had, ...rest } = views.folders;
  return { ...views, folders: Object.fromEntries([...Object.entries(rest), [folder, { ...had, ...change }] as const].slice(-MAX_FOLDERS)) };
}
/** One view for all: the one of the folder on screen. Turned off again, a folder has back what was chosen in it, and the others stay as they are. */
export const sameForAll = (views: Views, folder: string, same: boolean): Views => same ? { ...views, same, all: viewOf(views, folder) } : { ...views, same };
/** What is kept when folders have another path now, or nothing when none of it changes. */
export function movedViews(value: unknown, moved: (path: string) => string): Views | undefined {
  if (!value) return undefined;
  const views = readViews(value), rows = Object.entries(views.folders);
  return rows.some(([path]) => path && moved(path) !== path) ? { ...views, folders: Object.fromEntries(rows.map(([path, view]) => [path ? moved(path) : path, view])) } : undefined;
}
