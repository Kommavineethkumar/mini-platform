// Folders for notes: pure rules shared by the worker (the actions) and the UI. No imports: it is bundled into worker.js.
//
// A folder is a name and, when it sits inside another, that folder's id. Every folder of a workspace is kept in one
// `storage.kv` value (`FOLDERS_KEY`), a small bounded list. A note says which folder it is in by id (`Note.folder`), so
// renaming or moving a folder never rewrites a note: its notes simply go with it. A note that names no folder, or one
// that is gone, is in no folder: it shows under "All notes" like every note did before folders.

/** A folder as stored. `parent` is absent for a folder at the top. */
export interface Folder { id: string; name: string; parent?: string }
/** A folder as the actions answer it: with its place in the tree. */
export interface FolderView extends Folder {
  /** Its name after the names of the folders it is inside, as a person reads it: "Work / Q3". */
  path: string;
  /** How deep it sits: 1 at the top. */
  depth: number;
}

/** The one key that holds every folder of a workspace. No note, version or image key starts like it. */
export const FOLDERS_KEY = "folders";
/** Folders in one workspace, at most: one stored value stays small and a picker stays readable. */
export const MAX_FOLDERS = 200;
/** How deep folders nest, at most. */
export const MAX_FOLDER_DEPTH = 5;
/** Characters in a folder's name, at most. */
export const MAX_FOLDER_NAME = 60;

export const PATH_SEPARATOR = " / ";

/** What storage holds, as folders: anything that is not a folder is dropped, and a parent that is gone, or loops, is cut. */
export function readFolders(value: unknown): Folder[] {
  if (!Array.isArray(value)) return [];
  const out: Folder[] = [];
  const seen = new Set<string>();
  for (const v of value.slice(0, MAX_FOLDERS)) {
    const f = v as Partial<Folder> | null;
    if (!f || typeof f !== "object" || typeof f.id !== "string" || !FOLDER_ID.test(f.id) || seen.has(f.id)) continue;
    if (typeof f.name !== "string" || !f.name.trim()) continue;
    seen.add(f.id);
    out.push(typeof f.parent === "string" && f.parent !== f.id ? { id: f.id, name: f.name, parent: f.parent } : { id: f.id, name: f.name });
  }
  // A parent that is not there, or a chain that comes back on itself, would hide the folder: it goes to the top.
  return out.map((f) => {
    if (f.parent === undefined) return f;
    let at: string | undefined = f.parent;
    for (let hops = 0; at !== undefined; hops++) {
      const up = out.find((x) => x.id === at);
      if (!up || hops > out.length || up.id === f.id) return { id: f.id, name: f.name };
      at = up.parent;
    }
    return f;
  });
}

const FOLDER_ID = /^f_[a-z0-9]{1,40}$/;

export function newFolderId(now = Date.now(), rnd = Math.random): string {
  return `f_${now.toString(36)}${Math.floor(rnd() * 36 ** 4).toString(36).padStart(4, "0")}`;
}

export function requireFolderId(v: unknown, name = "id"): string {
  if (typeof v !== "string" || !FOLDER_ID.test(v)) throw new Error(`"${name}" must be a folder id like "f_abc123" from notes.folders.list.v1`);
  return v;
}

/** A folder's name as it is kept: one line, trimmed, spaces squeezed. Refused in words when empty or too long. */
export function folderName(v: unknown): string {
  if (typeof v !== "string") throw new Error("A folder needs a name.");
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what a name may not hold
  const name = v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (!name) throw new Error("A folder needs a name.");
  if (name.length > MAX_FOLDER_NAME) throw new Error(`That name is too long. A folder's name is at most ${MAX_FOLDER_NAME} characters.`);
  return name;
}

const byId = (folders: readonly Folder[], id: string | undefined): Folder | undefined => (id === undefined ? undefined : folders.find((f) => f.id === id));

/** The folder with `id`, or a refusal that says it is gone. */
export function requireFolder(folders: readonly Folder[], id: string): Folder {
  const f = byId(folders, id);
  if (!f) throw new Error("That folder is no longer there.");
  return f;
}

/** The folders `id` sits inside, outermost first, ending with itself. Empty when there is no such folder. */
export function chainOf(folders: readonly Folder[], id: string | undefined): Folder[] {
  const chain: Folder[] = [];
  for (let f = byId(folders, id); f && chain.length <= folders.length; f = byId(folders, f.parent)) chain.unshift(f);
  return chain;
}

export const folderPath = (folders: readonly Folder[], id: string | undefined): string => chainOf(folders, id).map((f) => f.name).join(PATH_SEPARATOR);

/** `id` and every folder inside it, however deep. Empty when there is no such folder. */
export function withDescendants(folders: readonly Folder[], id: string): Set<string> {
  const out = new Set<string>();
  if (!byId(folders, id)) return out;
  out.add(id);
  for (let grew = true; grew; ) {
    grew = false;
    for (const f of folders) if (f.parent !== undefined && out.has(f.parent) && !out.has(f.id)) { out.add(f.id); grew = true; }
  }
  return out;
}

/** How many levels a folder and what is inside it take: 1 for a folder with none inside. */
function heightOf(folders: readonly Folder[], id: string): number {
  let most = 1;
  for (const inside of withDescendants(folders, id)) most = Math.max(most, chainOf(folders, inside).length - chainOf(folders, id).length + 1);
  return most;
}

const sameName = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

/** Two folders in one place may not share a name: a person could not tell them apart. */
function refuseTwin(folders: readonly Folder[], name: string, parent: string | undefined, except?: string) {
  if (folders.some((f) => f.id !== except && f.parent === parent && sameName(f.name, name))) {
    throw new Error(parent === undefined ? `There is already a folder named “${name}”.` : `There is already a folder named “${name}” in “${requireFolder(folders, parent).name}”.`);
  }
}

const TOO_DEEP = `Folders can sit at most ${MAX_FOLDER_DEPTH} deep.`;

/** The folders with a new one added. */
export function addFolder(folders: readonly Folder[], input: { name: unknown; parent?: unknown }, id = newFolderId()): { folders: Folder[]; folder: Folder } {
  const name = folderName(input.name);
  const parent = input.parent === undefined || input.parent === null || input.parent === "" ? undefined : requireFolder(folders, requireFolderId(input.parent, "parent")).id;
  if (folders.length >= MAX_FOLDERS) throw new Error(`Notes keeps at most ${MAX_FOLDERS} folders. Delete one you no longer need first.`);
  if (chainOf(folders, parent).length + 1 > MAX_FOLDER_DEPTH) throw new Error(TOO_DEEP);
  refuseTwin(folders, name, parent);
  const folder: Folder = parent === undefined ? { id, name } : { id, name, parent };
  return { folders: [...folders, folder], folder };
}

/**
 * The folders with one renamed and/or moved. `parent: null` moves it to the top. A folder cannot go inside itself or
 * inside a folder it holds. Its notes are not touched: they name it by id, so they go where it goes.
 */
export function changeFolder(folders: readonly Folder[], id: string, patch: { name?: unknown; parent?: unknown }): { folders: Folder[]; folder: Folder; changed: boolean } {
  const cur = requireFolder(folders, id);
  const name = patch.name === undefined ? cur.name : folderName(patch.name);
  let parent = cur.parent;
  if (patch.parent !== undefined) {
    parent = patch.parent === null || patch.parent === "" ? undefined : requireFolder(folders, requireFolderId(patch.parent, "parent")).id;
    if (parent !== undefined && withDescendants(folders, id).has(parent)) throw new Error(parent === id ? "A folder cannot be moved into itself." : "A folder cannot be moved into a folder inside it.");
    if (parent !== cur.parent && chainOf(folders, parent).length + heightOf(folders, id) > MAX_FOLDER_DEPTH) throw new Error(TOO_DEEP);
  }
  if (name === cur.name && parent === cur.parent) return { folders: [...folders], folder: cur, changed: false };
  refuseTwin(folders, name, parent, id);
  const folder: Folder = parent === undefined ? { id, name } : { id, name, parent };
  return { folders: folders.map((f) => (f.id === id ? folder : f)), folder, changed: true };
}

/** The folders without `id` and everything inside it, and the ids that went. */
export function dropFolder(folders: readonly Folder[], id: string): { folders: Folder[]; removed: Set<string> } {
  const removed = withDescendants(folders, id);
  return { folders: folders.filter((f) => !removed.has(f.id)), removed };
}

const nameOrder = (a: Folder, b: Folder) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true }) || a.id.localeCompare(b.id);

/** The folders directly inside `parent` (the top when undefined), A to Z. */
export const childFolders = (folders: readonly Folder[], parent: string | undefined): Folder[] => folders.filter((f) => f.parent === parent).sort(nameOrder);

/** Every folder as a tree read top to bottom: each folder, then the ones inside it, A to Z at each level. */
export function folderTree(folders: readonly Folder[]): FolderView[] {
  const out: FolderView[] = [];
  const walk = (parent: string | undefined, depth: number, prefix: string) => {
    if (depth > folders.length + 1) return;
    for (const f of childFolders(folders, parent)) {
      const path = prefix ? `${prefix}${PATH_SEPARATOR}${f.name}` : f.name;
      out.push({ ...f, path, depth });
      walk(f.id, depth + 1, path);
    }
  };
  walk(undefined, 1, "");
  return out;
}

/** The folder a note is in: its `folder` when that folder is still there, else none. */
export function folderOf(note: { folder?: unknown } | null | undefined, folders: readonly Folder[]): string | undefined {
  const id = note?.folder;
  return typeof id === "string" && folders.some((f) => f.id === id) ? id : undefined;
}

/** Whether a note is in `folder` or in a folder inside it. */
export const inFolder = (note: { folder?: unknown }, within: ReadonlySet<string>): boolean => typeof note.folder === "string" && within.has(note.folder);

/** How many of `notes` are in each folder, counting the folders inside it. */
export function folderCounts(notes: readonly { folder?: unknown }[], folders: readonly Folder[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const n of notes) for (const f of chainOf(folders, folderOf(n, folders))) counts.set(f.id, (counts.get(f.id) ?? 0) + 1);
  return counts;
}
