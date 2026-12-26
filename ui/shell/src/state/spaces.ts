// Spaces and folders in the sidebar, the live half (the pure half is spacesModel.ts; docs/design/spaces.md). Kept as the core setting
// `sidebar.spaces`, so they are the same in every window and come back after a restart, with a copy on this device for the first draw.
// The apps of the space in front are also the shell's pins (`sidebar.pinnedApps`, state/launcher.ts), saved in the same write: what
// pins an app anywhere pins it in this space, and an older Mini that knows no spaces still shows the pins of the last one used.
// Until the person makes a folder or a second space nothing is stored here and the sidebar is as it was.
import { batch, computed, signal } from "@preact/signals";
import { api } from "../api/client";
import { announce } from "./announce";
import { keepPinsHere, launcher, launcherApps, pinnedNow, pinRowsWanted, pinSave, PINS_SETTING } from "./launcher";
import { PREVIEW } from "./packPreview";
import {
  activeSpace, addFolder, addSpace, appsOf, bringApp, cleanName, editFolder, editSpace, firstSpace, folderNameFor, foldersOf, folderWith, freeColor, goTo, inUse, isFolder, itemId, keepTabs, moveSpace, newFolderId,
  newSpaceId, nextSpace, parseSpaces, placeFolder, removeSpace, sendApp, sendFolder, setItems, spaceOfTab, stepItem, stepSpace, tabHere, tabKey, ungroup, withPins, MAX_SPACES,
  type Folder, type Space, type SpaceItem, type SpacesState, type Target,
} from "./spacesModel";
import { spaceCount } from "./spaceCount";
import { appById, eventTaps, readSetting, toast } from "./store";

const SETTING = "sidebar.spaces";
const KEY = "mini.sidebar.spaces";
const OPEN_KEY = "mini.sidebar.openFolders";
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
const read = (k: string): unknown => { try { return JSON.parse(ls?.getItem(k) ?? "null"); } catch { return null; } };
const write = (k: string, v: unknown): void => { if (PREVIEW) return; try { ls?.setItem(k, JSON.stringify(v)); } catch { /* private mode: this window still has it */ } };

const stored = signal<SpacesState | null>(null);
function put(s: SpacesState | null): void {
  stored.value = s;
  spaceCount.value = s?.spaces.length ?? 1;
  // A plain row of pins keeps its one line. Folders and spaces were arranged by the person, so they get the lines they need, as far as the window has room.
  pinRowsWanted.value = inUse(s) ? 4 : 1;
}
put(parseSpaces(read(KEY)));

/** The spaces to draw: null while there is only the plain row of pins. */
export const spaces = computed<SpacesState | null>(() => (inUse(stored.value) ? stored.value : null));
/** The same, or the one space the pins make when the person has not made any (the menus and dialogs start from it). */
export const spacesNow = (): SpacesState => stored.value ?? firstSpace(pinnedNow.value);
export const spaceHere = (): Space => activeSpace(spacesNow());

/** The folders that stand open, on this device. */
const openIds = signal<ReadonlySet<string>>(new Set(((v) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []))(read(OPEN_KEY))));
export const folderOpen = (id: string): boolean => openIds.value.has(id);
export function setFolderOpen(id: string, on: boolean): void {
  if (openIds.peek().has(id) === on) return;
  // One folder of a space is open at a time: a second one would push the list out of sight. Those of other spaces stay as they are.
  const here = new Set(foldersOf(spaceHere().items).map((f) => f.id));
  const next = [...openIds.peek()].filter((x) => x !== id && !(on && here.has(x)));
  openIds.value = new Set(on ? [...next, id] : next);
  write(OPEN_KEY, [...openIds.peek()].slice(-60));
}

/** The folder whose name is being typed where it is drawn: one just made by dropping an app on another, or the one the person asked to rename. */
export const naming = signal<string | null>(null);

/** Which way the last switch went, for the way the tiles come in: 1 to a later space, -1 to an earlier one. */
export const switchedTo = signal<{ id: string; dir: 1 | -1 } | null>(null);

// ---------------------------------------------------------------- saving

/** Writes on their way: what the host says meanwhile is older than what is on screen. */
let saving = 0;
function save(patch: Record<string, unknown>): void {
  saving++;
  void api.saveCoreSettings(patch).catch((e) => console.warn("[mini] could not save sidebar.spaces", e)).finally(() => { saving--; });
}
function commit(next: SpacesState): void {
  const pins = appsOf(activeSpace(next).items);
  batch(() => { put(next); launcher.replacePinned(pins); });
  write(KEY, next);
  keepPinsHere(pins);
  save({ [SETTING]: next, [PINS_SETTING]: pins });
}
/** Change the spaces. False when nothing changed. */
function change(f: (s: SpacesState) => SpacesState): boolean {
  const before = spacesNow(), next = f(before);
  if (next === before) return false;
  commit(next);
  return true;
}
const inHere = (f: (items: SpaceItem[]) => SpaceItem[]) => (s: SpacesState): SpacesState => { const x = activeSpace(s); return setItems(s, x.id, f(x.items)); };

/** Say what was done, with the way back. */
function done(words: string, before: SpacesState): void {
  toast(words, { icon: "check", action: "Undo", undo: true, onAction: () => commit(before) });
}
const appName = (id: string): string => appById.peek().get(id)?.manifest.name ?? "The app";

// ---------------------------------------------------------------- what a person does

export function goToSpace(id: string): boolean {
  const s = spacesNow(), at = (x: string) => s.spaces.findIndex((y) => y.id === x);
  const next = goTo(s, id);
  if (next === s) return false;
  switchedTo.value = { id, dir: at(id) > at(s.active) ? 1 : -1 };
  commit(next);
  announce(`Space: ${activeSpace(next).name}`);
  return true;
}
export function stepSpaces(dir: -1 | 1): boolean {
  const s = spacesNow();
  if (s.spaces.length < 2) return false;
  const to = nextSpace(s, dir).id;
  const ok = goToSpace(to);
  // Round the end the tiles still come from the side the person went to.
  if (ok) switchedTo.value = { id: to, dir };
  return ok;
}
/** The n-th space, from 1. */
export const goToNthSpace = (n: number): boolean => { const x = spacesNow().spaces[n - 1]; return !!x && goToSpace(x.id); };

export function makeSpace(o: { name: string; icon: string; color: string; apps: readonly string[] }): void {
  const before = spacesNow(), id = newSpaceId();
  switchedTo.value = { id, dir: 1 };
  if (change((s) => addSpace(s, { id, name: cleanName(o.name) || "Space", icon: o.icon, color: o.color, items: [...o.apps] }))) done(`${cleanName(o.name)} is ready in the sidebar.`, before);
}
export const canAddSpace = (): boolean => spacesNow().spaces.length < MAX_SPACES;
export const changeSpace = (id: string, to: Partial<Pick<Space, "name" | "icon" | "color">>): void => { change((s) => editSpace(s, id, to)); };
export function deleteSpace(id: string): void {
  const before = spacesNow(), gone = before.spaces.find((x) => x.id === id);
  if (gone && change((s) => removeSpace(s, id))) done(`${gone.name} is removed. Its apps are still under All apps.`, before);
}
export const dropSpace = (id: string, before: string | null): void => { change((s) => moveSpace(s, id, before)); };
export function moveSpaceBy(id: string, dir: -1 | 1): void {
  if (!change((s) => stepSpace(s, id, dir))) return;
  const s = spacesNow(), at = s.spaces.findIndex((x) => x.id === id);
  announce(`${s.spaces[at].name}, position ${at + 1} of ${s.spaces.length}`);
}

const freshFolder = (apps: readonly string[]): Folder => {
  const have = foldersOf(spaceHere().items);
  const by = appById.peek();
  return { id: newFolderId(), name: folderNameFor(apps.map((a) => by.get(a)?.manifest.category), have.map((f) => f.name)), color: freeColor(have.map((f) => f.color)), apps: [...apps] };
};
export const suggestFolder = (apps: readonly string[]): { name: string; color: string } => freshFolder(apps);
/** A folder from the dialog. */
export function makeFolder(o: { name: string; color: string; apps: readonly string[] }): void {
  const before = spacesNow(), f = { ...freshFolder(o.apps), color: o.color, name: cleanName(o.name) || "Folder" };
  if (change(inHere((items) => addFolder(items, f)))) { setFolderOpen(f.id, true); done(`${f.name} is a folder in the sidebar.`, before); }
}
export const changeFolder = (id: string, to: { name?: string; color?: string; apps?: readonly string[] }): void => { change(inHere((items) => editFolder(items, id, to))); };
export function takeApart(id: string): void {
  const before = spacesNow(), f = foldersOf(spaceHere().items).find((x) => x.id === id);
  if (f && change(inHere((items) => ungroup(items, id)))) done(`${f.name} is taken apart. Its apps stay in the sidebar.`, before);
}

/** Put an app where it was dropped, or where a menu row sends it. `from`: the space a drag picked it up in, when that is not the one in front now. */
export function putApp(appId: string, to: Target, from = spacesNow().active): void {
  const before = spacesNow(), was = appsOf(activeSpace(before).items).includes(appId);
  const made = to.kind === "make" ? freshFolder([to.with, appId]) : undefined;
  if (!change((s) => bringApp(s, appId, from, to, made))) return;
  const f = folderWith(spaceHere().items, appId);
  if (made) { setFolderOpen(made.id, true); naming.value = made.id; done(`${appName(to.kind === "make" ? to.with : appId)} and ${appName(appId)} are in a folder.`, before); }
  else announce(f ? `${appName(appId)} is in ${f.name}, position ${f.apps.indexOf(appId) + 1} of ${f.apps.length}` : `${was ? "" : "Pinned "}${appName(appId)}, position ${spaceHere().items.indexOf(appId) + 1} of ${spaceHere().items.length}`);
}
/** Out of its folder, right after it. */
export function takeOut(appId: string): void {
  const items = spaceHere().items, home = folderWith(items, appId);
  if (!home) return;
  const next = items[items.indexOf(home) + 1];
  putApp(appId, { kind: "place", before: next ? itemId(next) : null });
}
export const putFolder = (id: string, before: string | null): void => { change(inHere((items) => placeFolder(items, id, before))); };
export function sendTo(what: { app: string } | { folder: string }, spaceId: string): void {
  const before = spacesNow(), to = before.spaces.find((x) => x.id === spaceId);
  const name = "app" in what ? appName(what.app) : foldersOf(spaceHere().items).find((f) => f.id === what.folder)?.name;
  if (to && change((s) => ("app" in what ? sendApp(s, what.app, spaceId) : sendFolder(s, what.folder, spaceId)))) done(`${name} is in ${to.name} now.`, before);
}
/** The pinned tabs drawn in the space in front: the ones kept to it, and the ones that stand in every space. */
export const tabsHere = <T extends { appId: string; id: string }>(pins: readonly T[]): T[] => { const s = spaces.value; return s?.tabs ? pins.filter((e) => tabHere(s, tabKey(e))) : [...pins]; };
/** The space a pinned tab is kept to, or undefined while it stands in every one. */
export const homeOfTab = (e: { appId: string; id: string }): Space | undefined => { const s = spaces.value; return s ? spaceOfTab(s, tabKey(e)) : undefined; };
/** Keep pinned tabs to one space, or (`null`) show them in every one. */
export function keepTabsIn(list: readonly { appId: string; id: string; title: string }[], spaceId: string | null): void {
  const before = spacesNow(), to = before.spaces.find((x) => x.id === spaceId);
  const what = list.length === 1 ? list[0].title.trim().slice(0, 60) || "The tab" : `${list.length} tabs`, one = list.length === 1;
  if (change((s) => keepTabs(s, list.map(tabKey), spaceId))) done(to ? `${what} ${one ? "is" : "are"} only in ${to.name} now.` : `${what} ${one ? "is" : "are"} in every space now.`, before);
}
/** A tab that is not pinned any more is of no space, so pinning it again shows it where the person is. */
export function freeTabs(list: readonly { appId: string; id: string }[]): void {
  const held = stored.peek()?.tabs;
  if (!held) return;
  const loose = list.map(tabKey).filter((k) => k in held);
  if (loose.length) change((s) => keepTabs(s, loose, null));
}

/** A step by the keyboard, for an app or a folder. False at the end of the row. */
export function stepTile(id: string, dir: -1 | 1): boolean {
  if (!change(inHere((items) => stepItem(items, id, dir)))) return false;
  const items = spaceHere().items, f = folderWith(items, id);
  const name = foldersOf(items).find((x) => x.id === id)?.name ?? appName(id);
  announce(f ? `${name}, position ${f.apps.indexOf(id) + 1} of ${f.apps.length} in ${f.name}` : `${name}, position ${items.findIndex((i) => itemId(i) === id) + 1} of ${items.length}`);
  return true;
}

/** The tiles of the space in front that can be shown here: apps that are installed in this workspace, and folders that hold one of them. */
export function shownItems(here: ReadonlySet<string>): SpaceItem[] {
  return spaceHere().items.flatMap((i): SpaceItem[] => {
    if (!isFolder(i)) return here.has(i) ? [i] : [];
    const apps = i.apps.filter((a) => here.has(a));
    return apps.length ? [{ ...i, apps }] : [];
  });
}

// ---------------------------------------------------------------- the dialogs (frame/sidebar/SpaceDialogs.tsx)

export type SpaceAsk = { kind: "space"; id?: string } | { kind: "folder"; id?: string; apps?: string[] };
export const spaceAsk = signal<SpaceAsk | null>(null);

// ---------------------------------------------------------------- following the pins and the host

// The launcher, an app's menu and Undo save pins of their own: they are this space's, and go in the same write. An app that is pinned here
// and not installed in the workspace in front is not in the list those start from, so it keeps its place.
pinSave.keep = (pins) => {
  const s = stored.peek();
  if (!s) return { [PINS_SETTING]: pins };
  const was = appsOf(activeSpace(s).items), here = new Set(launcherApps.peek().map((a) => a.id));
  const all = [...pins];
  was.forEach((id, i) => {
    if (all.includes(id) || here.has(id)) return;
    const after = was.slice(0, i).reverse().find((x) => all.includes(x));
    all.splice(after ? all.indexOf(after) + 1 : 0, 0, id);
  });
  const next = withPins(s, all);
  if (next !== s) { put(next); write(KEY, next); }
  if (all.length !== pins.length) launcher.replacePinned(all);
  return { [PINS_SETTING]: all, [SETTING]: next };
};

let wired = false;
/** Follow the spaces other windows save. Idempotent. */
export function wireSpaces(): void {
  if (wired) return;
  wired = true;
  const pull = async () => {
    try {
      const all = (await api.coreSettings()) as Record<string, unknown>;
      if (saving > 0) return;
      const raw = readSetting<unknown>(all, SETTING, null), pins = readSetting<unknown>(all, PINS_SETTING, null);
      let next = parseSpaces(raw);
      // Written by something that knows only pins: the space takes them, and is saved with the next change made here.
      if (next && Array.isArray(pins)) next = withPins(next, pins.filter((x): x is string => typeof x === "string"));
      if (JSON.stringify(next) === JSON.stringify(stored.peek())) return;
      batch(() => { put(next); if (next) launcher.replacePinned(appsOf(activeSpace(next).items)); });
      write(KEY, next);
    } catch { /* offline: keep what this device has */ }
  };
  void pull();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.some((k) => k === PINS_SETTING || (typeof k === "string" && k.startsWith(SETTING)))) void pull();
  });
}

/** For tests: start from nothing, or from `s`. */
export function resetSpaces(s: SpacesState | null = null): void { batch(() => { put(s); openIds.value = new Set(); switchedTo.value = null; naming.value = null; spaceAsk.value = null; }); }
