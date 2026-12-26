// Spaces in the sidebar, the pure half (docs/design/spaces.md): a space is a set of pinned apps with a name, an icon and a colour, and a
// folder keeps some of a space's apps in one tile. The apps of the space in front are the shell's pins (state/launcher.ts), so
// everything that pins, unpins or reorders an app works on that space; what is here is where each app stands among them. No signals
// and no storage: state/spaces.ts holds those. Every function gives a new state back, or the same one when nothing changed.

/** The colours a space or a folder can have: the names projects use too (state/projects.ts PROJECT_COLORS, state/sidebarModel.ts `colorOf`). */
export const SPACE_COLORS = ["blue", "purple", "pink", "red", "orange", "yellow", "green", "teal", "indigo", "brown"] as const;
/** The icons a space can have, each with the word a screen reader says. All are in the kit's set. */
export const SPACE_ICONS: readonly { id: string; label: string }[] = [
  { id: "star", label: "Star" }, { id: "sun", label: "Sun" }, { id: "moon", label: "Moon" }, { id: "zap", label: "Lightning" },
  { id: "org", label: "Building" }, { id: "users", label: "People" }, { id: "user", label: "Person" }, { id: "book", label: "Book" },
  { id: "code", label: "Code" }, { id: "wand", label: "Wand" }, { id: "image", label: "Picture" }, { id: "chart", label: "Chart" },
  { id: "cal", label: "Calendar" }, { id: "mail", label: "Mail" }, { id: "globe", label: "Globe" }, { id: "map", label: "Map" },
  { id: "flag", label: "Flag" }, { id: "bag", label: "Bag" },
];
export const MAX_SPACES = 12;
export const MAX_FOLDERS = 24;
export const MAX_SPACE_NAME = 32;
/** How many spaces a number key reaches. */
export const SPACE_JUMPS = 9;

export interface Folder { id: string; name: string; color: string; apps: string[] }
/** A tile of a space: an app by its id, or a folder. */
export type SpaceItem = string | Folder;
export interface Space { id: string; name: string; icon: string; color: string; items: SpaceItem[] }
/** `tabs`: the pinned tabs that stand in one space only, each by `tabKey` with the id of its space. One that is not named stands in every space. */
export interface SpacesState { v: 1; active: string; spaces: Space[]; tabs?: Readonly<Record<string, string>> }
/** The most pinned tabs that are kept to a space. */
export const MAX_SPACE_TABS = 400;
export const tabKey = (e: { appId: string; id: string }): string => `${e.appId}/${e.id}`;

export const isFolder = (i: SpaceItem): i is Folder => typeof i !== "string";
export const itemId = (i: SpaceItem): string => (isFolder(i) ? i.id : i);
export const cleanName = (s: string): string => s.replace(/\s+/g, " ").trim().slice(0, MAX_SPACE_NAME);
const uid = (kind: "sp" | "fo", rand: () => number): string => `${kind}_${Array.from({ length: 8 }, () => Math.floor(rand() * 36).toString(36)).join("")}`;
export const newSpaceId = (rand: () => number = Math.random): string => uid("sp", rand);
export const newFolderId = (rand: () => number = Math.random): string => uid("fo", rand);

/** The apps of a space in the order its tiles stand, those in a folder where the folder is. */
export const appsOf = (items: readonly SpaceItem[]): string[] => items.flatMap((i) => (isFolder(i) ? i.apps : [i]));
export const foldersOf = (items: readonly SpaceItem[]): Folder[] => items.filter(isFolder);
export const activeSpace = (s: SpacesState): Space => s.spaces.find((x) => x.id === s.active) ?? s.spaces[0];
/** Is there more than a plain row of pins to show? Until then the sidebar looks as it always did. */
export const inUse = (s: SpacesState | null): s is SpacesState => !!s && (s.spaces.length > 1 || foldersOf(s.spaces[0].items).length > 0);
export const folderWith = (items: readonly SpaceItem[], appId: string): Folder | undefined => foldersOf(items).find((f) => f.apps.includes(appId));

/** The first space, made of the pins there are when the person makes their first folder or second space. */
export const firstSpace = (pins: readonly string[], id = "sp_first"): SpacesState => ({ v: 1, active: id, spaces: [{ id, name: "Main", icon: "star", color: SPACE_COLORS[0], items: [...pins] }] });

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const mapSpace = (s: SpacesState, id: string, f: (x: Space) => Space): SpacesState => {
  let changed = false;
  const spaces = s.spaces.map((x) => { if (x.id !== id) return x; const n = f(x); if (n !== x) changed = true; return n; });
  return changed ? { ...s, spaces } : s;
};

/**
 * A space's tiles after its pins changed somewhere else (the launcher, an app's menu, an Undo): an app that is no longer pinned leaves,
 * a new one stands on its own where it was pinned, and the tiles take the pins' order, a folder by its first app. A folder that lost its
 * last app goes with it.
 */
export function reconcile(items: readonly SpaceItem[], pins: readonly string[]): SpaceItem[] {
  if (sameList(appsOf(items), pins)) return items as SpaceItem[];
  const at = new Map(pins.map((id, i) => [id, i]));
  const held = new Set<string>();
  const folders = foldersOf(items).flatMap((f) => {
    const apps = f.apps.filter((a) => at.has(a)).sort((a, b) => at.get(a)! - at.get(b)!);
    for (const a of apps) held.add(a);
    return apps.length ? [{ ...f, apps }] : [];
  });
  const loose = [...new Set(pins)].filter((a) => !held.has(a));
  const place = (i: SpaceItem) => at.get(isFolder(i) ? i.apps[0] : i)!;
  return [...folders, ...loose].sort((a, b) => place(a) - place(b));
}

/** The same for the space in front of a whole state. */
export function withPins(s: SpacesState, pins: readonly string[]): SpacesState {
  const now = activeSpace(s);
  return mapSpace(s, now.id, (x) => { const items = reconcile(x.items, pins); return items === x.items ? x : { ...x, items }; });
}

/** Take an app out of wherever it stands. A folder left empty goes too. */
const without = (items: readonly SpaceItem[], appId: string): SpaceItem[] =>
  items.flatMap((i): SpaceItem[] => {
    if (!isFolder(i)) return i === appId ? [] : [i];
    if (!i.apps.includes(appId)) return [i];
    const apps = i.apps.filter((a) => a !== appId);
    return apps.length ? [{ ...i, apps }] : [];
  });

/** Where a drop, a menu row or a key puts something. `before` is the tile (or the app in the folder) it goes in front of; null is the end. */
export type Target =
  | { kind: "place"; before: string | null }
  | { kind: "folder"; folder: string; before: string | null }
  /** On another app: the two become a folder. */
  | { kind: "make"; with: string };

const insertBefore = <T>(list: readonly T[], x: T, before: string | null, id: (t: T) => string): T[] => {
  const at = before === null ? -1 : list.findIndex((t) => id(t) === before);
  return at < 0 ? [...list, x] : [...list.slice(0, at), x, ...list.slice(at)];
};

/** Put an app at `to` in a space, wherever it stood there before (also when it was not there at all). */
export function placeApp(items: readonly SpaceItem[], appId: string, to: Target, made?: Omit<Folder, "apps">): SpaceItem[] {
  if (to.kind === "make") {
    if (to.with === appId || !items.includes(to.with)) return items as SpaceItem[];
    const f: Folder = { id: made?.id ?? newFolderId(), name: made?.name ?? "Folder", color: made?.color ?? SPACE_COLORS[0], apps: [to.with, appId] };
    return without(items, appId).map((i) => (i === to.with ? f : i));
  }
  // Before itself: it stays where it is.
  if (to.before === appId) return items as SpaceItem[];
  if (to.kind === "place") {
    // The folder it stands before may go with its last app, which is this one: then its place is this app's.
    const own = to.before ? foldersOf(items).find((f) => f.id === to.before && sameList(f.apps, [appId])) : undefined;
    if (own) return items.map((i) => (i === own ? appId : i));
    const next = insertBefore(without(items, appId), appId, to.before, itemId);
    return sameItems(next, items) ? (items as SpaceItem[]) : next;
  }
  const target = foldersOf(items).find((f) => f.id === to.folder);
  if (!target) return items as SpaceItem[];
  const apps = insertBefore(target.apps.filter((a) => a !== appId), appId, to.before, (a) => a);
  if (sameList(apps, target.apps)) return items as SpaceItem[];
  const filled = items.map((i) => (i === target ? { ...target, apps: target.apps.filter((a) => a !== appId) } : i));
  return without(filled, appId).map((i) => (isFolder(i) && i.id === target.id ? { ...i, apps } : i));
}
const sameItems = (a: readonly SpaceItem[], b: readonly SpaceItem[]): boolean =>
  a.length === b.length && a.every((x, i) => { const y = b[i]; return isFolder(x) ? isFolder(y) && x.id === y.id && x.name === y.name && x.color === y.color && sameList(x.apps, y.apps) : x === y; });

/** Move a folder before another tile, or to the end. */
export function placeFolder(items: readonly SpaceItem[], id: string, before: string | null): SpaceItem[] {
  const f = foldersOf(items).find((x) => x.id === id);
  if (!f || before === id) return items as SpaceItem[];
  const next = insertBefore(items.filter((i) => i !== f), f as SpaceItem, before, itemId);
  return sameItems(next, items) ? (items as SpaceItem[]) : next;
}

/** One place earlier or later by the keyboard: among the tiles, or inside the app's folder; at a folder's edge the app steps out of it. */
export function stepItem(items: readonly SpaceItem[], id: string, dir: -1 | 1): SpaceItem[] {
  const home = folderWith(items, id);
  if (home) {
    const i = home.apps.indexOf(id), to = i + dir;
    if (to >= 0 && to < home.apps.length) {
      const apps = [...home.apps];
      [apps[i], apps[to]] = [apps[to], apps[i]];
      return items.map((x) => (x === home ? { ...home, apps } : x));
    }
    const at = items.indexOf(home);
    return placeApp(items, id, { kind: "place", before: dir < 0 ? home.id : at + 1 < items.length ? itemId(items[at + 1]) : null });
  }
  const i = items.findIndex((x) => itemId(x) === id), to = i + dir;
  if (i < 0 || to < 0 || to >= items.length) return items as SpaceItem[];
  const next = [...items];
  [next[i], next[to]] = [next[to], next[i]];
  return next;
}

/** Take a folder apart: its apps stand where it stood, in their order. */
export const ungroup = (items: readonly SpaceItem[], id: string): SpaceItem[] => items.flatMap((i): SpaceItem[] => (isFolder(i) && i.id === id ? i.apps : [i]));

/** Name, colour and apps of a folder, from its dialog. Its apps leave where they stood; the ones taken out of it stand after it. */
export function editFolder(items: readonly SpaceItem[], id: string, to: { name?: string; color?: string; apps?: readonly string[] }): SpaceItem[] {
  const f = foldersOf(items).find((x) => x.id === id);
  if (!f) return items as SpaceItem[];
  const apps = to.apps ? [...new Set(to.apps)] : f.apps;
  if (!apps.length) return ungroup(items, id);
  const next: Folder = { ...f, name: cleanName(to.name ?? f.name) || f.name, color: to.color ?? f.color, apps };
  const out = f.apps.filter((a) => !apps.includes(a));
  return items.flatMap((i): SpaceItem[] => {
    if (isFolder(i)) {
      if (i.id === id) return [next, ...out];
      const rest = i.apps.filter((a) => !apps.includes(a));
      return rest.length ? [{ ...i, apps: rest }] : [];
    }
    return apps.includes(i) ? [] : [i];
  });
}

/** A new folder of `apps`, where the first of them stood (or last, when none was in the space). */
export function addFolder(items: readonly SpaceItem[], f: Folder): SpaceItem[] {
  const apps = [...new Set(f.apps)];
  if (!apps.length || foldersOf(items).length >= MAX_FOLDERS) return items as SpaceItem[];
  const at = items.findIndex((i) => (isFolder(i) ? i.apps.some((a) => apps.includes(a)) : apps.includes(i)));
  const put = [...items.slice(0, at < 0 ? items.length : at), { ...f, apps: [] }, ...(at < 0 ? [] : items.slice(at))];
  return editFolder(put, f.id, { apps });
}

// ---------------------------------------------------------------- whole spaces

export function setItems(s: SpacesState, id: string, items: SpaceItem[]): SpacesState {
  return mapSpace(s, id, (x) => (x.items === items ? x : { ...x, items }));
}
export function addSpace(s: SpacesState, space: Space): SpacesState {
  return s.spaces.length >= MAX_SPACES || s.spaces.some((x) => x.id === space.id) ? s : { ...s, active: space.id, spaces: [...s.spaces, space] };
}
export const editSpace = (s: SpacesState, id: string, to: Partial<Pick<Space, "name" | "icon" | "color">>): SpacesState =>
  mapSpace(s, id, (x) => ({ ...x, ...to, name: cleanName(to.name ?? x.name) || x.name }));
/** Remove a space. The last one stays; the space beside a removed one comes to the front. */
export function removeSpace(s: SpacesState, id: string): SpacesState {
  const at = s.spaces.findIndex((x) => x.id === id);
  if (at < 0 || s.spaces.length < 2) return s;
  const spaces = s.spaces.filter((x) => x.id !== id);
  // Its own pinned tabs are not lost with it: they stand in every space again.
  const own = Object.keys(s.tabs ?? {}).filter((k) => s.tabs?.[k] === id);
  return { ...keepTabs(s, own, null), spaces, active: s.active === id ? spaces[Math.min(at, spaces.length - 1)].id : s.active };
}
/** The space a pinned tab stands in by itself, or undefined: it stands in every one. A space that is gone holds nothing. */
export const spaceOfTab = (s: SpacesState, key: string): Space | undefined => { const id = s.tabs?.[key]; return id === undefined ? undefined : s.spaces.find((x) => x.id === id); };
/** Whether a pinned tab is drawn in the space in front. */
export const tabHere = (s: SpacesState, key: string): boolean => { const x = spaceOfTab(s, key); return !x || x.id === s.active; };
/** Keep pinned tabs to one space, or (`null`) let them stand in every one again. */
export function keepTabs(s: SpacesState, keys: readonly string[], space: string | null): SpacesState {
  if (space !== null && !s.spaces.some((x) => x.id === space)) return s;
  const now = s.tabs ?? {}, moved = keys.filter((k) => (space === null ? k in now : now[k] !== space));
  if (!moved.length) return s;
  const rest = Object.entries(now).filter(([k]) => !moved.includes(k));
  const all = [...rest, ...(space === null ? [] : moved.map((k): [string, string] => [k, space]))].slice(-MAX_SPACE_TABS);
  const { tabs: _was, ...bare } = s;
  return all.length ? { ...bare, tabs: Object.fromEntries(all) } : bare;
}
export function moveSpace(s: SpacesState, id: string, before: string | null): SpacesState {
  const x = s.spaces.find((y) => y.id === id);
  if (!x || before === id) return s;
  const spaces = insertBefore(s.spaces.filter((y) => y !== x), x, before, (y) => y.id);
  return spaces.every((y, i) => y === s.spaces[i]) ? s : { ...s, spaces };
}
export function stepSpace(s: SpacesState, id: string, dir: -1 | 1): SpacesState {
  const i = s.spaces.findIndex((x) => x.id === id), to = i + dir;
  if (i < 0 || to < 0 || to >= s.spaces.length) return s;
  const spaces = [...s.spaces];
  [spaces[i], spaces[to]] = [spaces[to], spaces[i]];
  return { ...s, spaces };
}
export const goTo = (s: SpacesState, id: string): SpacesState => (s.active === id || !s.spaces.some((x) => x.id === id) ? s : { ...s, active: id });
/** The space `dir` places on, going round at the ends. */
export const nextSpace = (s: SpacesState, dir: -1 | 1): Space => {
  const i = s.spaces.findIndex((x) => x.id === s.active);
  return s.spaces[(Math.max(0, i) + dir + s.spaces.length) % s.spaces.length];
};

/** Move an app out of the space in front into another one, where it stands last. In that space already: it only leaves this one. */
export function sendApp(s: SpacesState, appId: string, to: string): SpacesState {
  const from = activeSpace(s);
  if (from.id === to || !s.spaces.some((x) => x.id === to)) return s;
  const left = setItems(s, from.id, without(from.items, appId));
  return mapSpace(left, to, (x) => (appsOf(x.items).includes(appId) ? x : { ...x, items: [...x.items, appId] }));
}
/** The same for a folder, with its name and colour. Apps the other space has already stay where they are there. */
export function sendFolder(s: SpacesState, folderId: string, to: string): SpacesState {
  const from = activeSpace(s), f = foldersOf(from.items).find((x) => x.id === folderId);
  if (!f || from.id === to || !s.spaces.some((x) => x.id === to)) return s;
  const left = setItems(s, from.id, from.items.filter((i) => i !== f));
  return mapSpace(left, to, (x) => { const has = appsOf(x.items), apps = f.apps.filter((a) => !has.includes(a)); return apps.length ? { ...x, items: [...x.items, { ...f, apps }] } : x; });
}

/** Bring an app from the space `from` into the one in front, to where it was dropped. */
export function bringApp(s: SpacesState, appId: string, from: string, to: Target, made?: Omit<Folder, "apps">): SpacesState {
  const here = activeSpace(s), src = s.spaces.find((x) => x.id === from);
  const put = setItems(s, here.id, placeApp(here.items, appId, to, made));
  return src && src.id !== here.id ? setItems(put, src.id, without(src.items, appId)) : put;
}

export function spaceNameProblem(s: SpacesState | null, name: string, self?: string): string {
  const n = cleanName(name);
  if (!n) return "Give it a name.";
  return s?.spaces.some((x) => x.id !== self && x.name.toLowerCase() === n.toLowerCase()) ? `There is a space called ${n} already.` : "";
}
/** The colour used least so far, in the palette's order. */
export function freeColor(used: readonly string[]): string {
  const n = (c: string) => used.filter((u) => u === c).length;
  return SPACE_COLORS.reduce<string>((best, c) => (n(c) < n(best) ? c : best), SPACE_COLORS[0]);
}

/** Read what is stored defensively: odd ids, a second copy of an app and unknown colours or icons are dropped or put right. Null when it holds no space. */
export function parseSpaces(v: unknown): SpacesState | null {
  const obj = (x: unknown): Record<string, unknown> | null => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
  const o = obj(v);
  if (!o || !Array.isArray(o.spaces)) return null;
  const color = (c: unknown) => ((SPACE_COLORS as readonly unknown[]).includes(c) ? (c as string) : SPACE_COLORS[0]);
  const okId = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 200;
  const ids = new Set<string>();
  const spaces: Space[] = [];
  for (const raw of o.spaces.slice(0, MAX_SPACES)) {
    const p = obj(raw);
    if (!p || !okId(p.id) || ids.has(p.id)) continue;
    ids.add(p.id);
    const seen = new Set<string>();
    const take = (x: unknown): x is string => okId(x) && !seen.has(x) && !!seen.add(x);
    let folders = 0;
    const items = (Array.isArray(p.items) ? p.items : []).slice(0, 400).flatMap((i): SpaceItem[] => {
      if (typeof i === "string") return take(i) ? [i] : [];
      const f = obj(i);
      if (!f || !okId(f.id) || ids.has(f.id) || !Array.isArray(f.apps) || folders >= MAX_FOLDERS) return [];
      const apps = f.apps.filter(take);
      if (!apps.length) return [];
      ids.add(f.id);
      folders++;
      return [{ id: f.id, name: cleanName(typeof f.name === "string" ? f.name : "") || "Folder", color: color(f.color), apps }];
    });
    spaces.push({ id: p.id, name: cleanName(typeof p.name === "string" ? p.name : "") || "Space", icon: SPACE_ICONS.some((x) => x.id === p.icon) ? (p.icon as string) : SPACE_ICONS[0].id, color: color(p.color), items });
  }
  if (!spaces.length) return null;
  const tabs = Object.entries(obj(o.tabs) ?? {}).filter((t): t is [string, string] => t[0].length <= 400 && spaces.some((x) => x.id === t[1])).slice(-MAX_SPACE_TABS);
  return { v: 1, active: spaces.some((x) => x.id === o.active) ? (o.active as string) : spaces[0].id, spaces, ...(tabs.length ? { tabs: Object.fromEntries(tabs) } : {}) };
}

/** What a folder made by dropping one app on another is called: what the two share, in a person's words, or "Folder". */
const KINDS: Readonly<Record<string, string>> = { developer: "Coding", communication: "Talk", browser: "Web", agent: "Assistants", data: "Data", admin: "Admin", home: "Home", money: "Money", creative: "Making" };
export function folderNameFor(categories: readonly (string | undefined)[], taken: readonly string[]): string {
  const c = categories[0];
  const base = c && categories.every((x) => x === c) ? KINDS[c] ?? "Folder" : "Folder";
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) if (!taken.includes(`${base} ${n}`)) return `${base} ${n}`;
}
