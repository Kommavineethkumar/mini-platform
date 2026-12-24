// The whole folder tree (Labs, `labsTree`): App hands this the folder on screen; it answers with the rows of a tree, their arrows and
// the keys that open and close them. With the switch off, or while the list is flat, every answer is "not mine" and nothing is read.
import type { ComponentChildren, JSX, RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Icon } from "@mini/kit";
import { api, explain } from "../api";
import type { FileEntry } from "../core";
import { useLabSwitch } from "../labSwitch";
import type { MoreRow } from "../MoreMenu";
import { WORKSPACE } from "../policy";
import { foldersTo, treeRows, treeStep, type Place } from "./rows";
import "./tree.css";

export const TREE_LAB = "labsTree";
/** Whether this workspace's list is a tree, kept on this device. */
export const TREE_KEY = "files:tree";
/**
 * How often open folders are looked at for changes made outside Files, while Files is on screen. The host gives all of an app's
 * views 16 watches between them, and the folder at the top has one, so the folders under it are asked for their changed time instead.
 */
const LOOK_MS = 4000;
/** Folders looked at each time, the ones opened last first. The rest are read again with the folder at the top. */
const LOOKED_AT = 20;
/** When a folder last gained or lost something, or nothing when the host can't say. */
const changedAt = async (path: string): Promise<number | undefined> => { try { return (await mini.fs.stat(`${WORKSPACE}/${path}`)).mtime; } catch { return undefined; } };

export interface TreeHost {
  workspace: string | undefined;
  /** The folder on screen, which is the top of the tree. */
  folder: string;
  entries: readonly FileEntry[];
  /** The whole folder is shown: no search and no filter. */
  whole: boolean;
  selection: string | null;
  sort: (rows: FileEntry[]) => FileEntry[];
  list: RefObject<HTMLElement>;
}

export interface Tree {
  /** The list is drawn as a tree now. */
  on: boolean;
  /** Changes when the rows would: what is open and what was read. */
  state: unknown;
  /** The rows to show, given the folder's own rows in their order. */
  rows: (top: FileEntry[]) => FileEntry[];
  /** The row of the More menu that turns the tree on and off. */
  menu: MoreRow[];
  /** What the list needs to be a tree. */
  box: JSX.HTMLAttributes<HTMLDivElement> | undefined;
  /** What a row's button needs to be a tree item. */
  item: (path: string) => JSX.HTMLAttributes<HTMLButtonElement> | undefined;
  arrow: (path: string) => ComponentChildren;
  /** What stands at the end of a folder's row, in place of "Folder". */
  meta: (path: string) => ComponentChildren;
  /** True when the press was on the row's arrow, which opens or closes it. */
  press: (event: MouseEvent, path: string) => boolean;
  /** A key on the tree: the row to go to, true when it was handled here, or false. */
  key: (event: KeyboardEvent, current: string | null | undefined) => string | boolean;
  /** An item is now at `to`, or gone: an open folder stays open under its new name. */
  moved: (from: string, to: string | null) => void;
  /** Said to a screen reader, once a change. */
  said: string;
}

type Read = { rows: FileEntry[] } | { failed: string };
const NONE: ReadonlySet<string> = new Set();

export function useTree(host: TreeHost): Tree {
  const lab = useLabSwitch(TREE_LAB);
  const { workspace, folder, entries, selection } = host;
  const [chosen, setChosen] = useState<{ workspace: string | undefined; tree: boolean }>();
  const wanted = lab && !!chosen && chosen.workspace === workspace && chosen.tree;
  const on = wanted && host.whole;
  const [open, setOpen] = useState<ReadonlySet<string>>(NONE);
  const [read, setRead] = useState<ReadonlyMap<string, Read>>(new Map());
  const [said, setSaid] = useState("");
  const now = useRef({ workspace, on, open });
  now.current = { workspace, on, open };
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);

  useEffect(() => {
    if (!lab) return;
    let mine = true;
    void (async () => {
      let saved: unknown;
      try { saved = await mini.kv.get(TREE_KEY, workspace); } catch { /* It lasts the visit then. */ }
      // A choice made while the saved one was being read wins.
      if (mine) setChosen((held) => held?.workspace === workspace ? held : { workspace, tree: saved === true });
    })();
    return () => { mine = false; };
  }, [lab, workspace]);
  // What was open and read belongs to its workspace.
  useEffect(() => { setOpen(NONE); setRead(new Map()); setSaid(""); }, [workspace]);

  const asked = useRef(new Map<string, number>()), seen = useRef(new Map<string, number | undefined>());
  const load = (path: string, opened = false) => {
    const mine = (asked.current.get(path) ?? 0) + 1, from = workspace;
    asked.current.set(path, mine);
    const current = () => live.current && now.current.workspace === from && asked.current.get(path) === mine;
    // Asked before the listing, so a change that lands between the two is seen the next time.
    const at = changedAt(path);
    api.list(path, true).then(async (reply) => {
      if (!current()) return;
      if (reply?.path !== path || !Array.isArray(reply.entries)) throw new Error("Files could not read this folder.");
      setRead((all) => new Map(all).set(path, { rows: reply.entries }));
      seen.current.set(path, await at);
      if (opened) { const n = reply.entries.filter((entry) => !entry.hidden || entry.blocked).length; setSaid(n ? `${n} ${n === 1 ? "item" : "items"} in ${leaf(path)}` : `${leaf(path)} is empty`); }
    }).catch((e) => {
      if (!current()) return;
      setRead((all) => new Map(all).set(path, { failed: explain(e) }));
      // It closes again, so pressing the arrow once more tries once more.
      setOpen((all) => { const next = new Set(all); next.delete(path); return next; });
      if (opened) setSaid(`${leaf(path)} could not be read. ${explain(e)}`);
    });
  };
  const forgetFailed = () => setRead((all) => [...all.values()].some((had) => "failed" in had) ? new Map([...all].filter(([, had]) => "rows" in had)) : all);
  const openAll = (paths: readonly string[], spoken: boolean) => {
    const more = paths.filter((path) => !now.current.open.has(path));
    if (!more.length) return;
    forgetFailed();
    setOpen((all) => new Set([...all, ...more]));
    for (const path of more) load(path, spoken);
  };
  const close = (path: string) => { setOpen((all) => { const next = new Set(all); next.delete(path); return next; }); setSaid(""); };
  const toggle = (path: string) => { if (open.has(path)) close(path); else openAll([path], true); };

  const rowsRead = useMemo(() => new Map([...read].flatMap(([path, had]) => "rows" in had ? [[path, had.rows] as const] : [])), [read]);
  const state = useMemo(() => ({}), [open, rowsRead]);
  const drawn = useRef<{ rows: FileEntry[]; places: Map<string, Place> }>({ rows: [], places: new Map() });

  // The folder on screen was read again (a change in it, a job that ended): so are the open folders under it.
  const inTree = [...open].filter((path) => !folder || path.startsWith(`${folder}/`));
  const first = useRef(entries);
  useEffect(() => {
    if (!on) return;
    if (first.current === entries) return;
    first.current = entries;
    forgetFailed();
    for (const path of inTree) load(path);
  }, [on, entries]);
  // Turned on again after a while as a list, what was open may be old.
  useEffect(() => { if (on) for (const path of inTree) load(path); }, [on]);
  const look = useRef<() => void>(() => {});
  look.current = () => {
    for (const path of inTree.slice(-LOOKED_AT)) void changedAt(path).then((at) => {
      const had = seen.current.get(path);
      if (at !== undefined && had !== undefined && at !== had && live.current && now.current.on && now.current.open.has(path)) load(path);
    });
  };
  const looking = on && inTree.length > 0;
  useEffect(() => looking ? mini.activeInterval?.(() => look.current(), LOOK_MS) : undefined, [looking]);

  // The open file is never behind a closed folder: its folders open when it is opened, and stay the person's to close.
  const reveal = useRef<string>();
  useEffect(() => {
    if (!on || !selection) return;
    const way = foldersTo(folder, selection);
    if (!way.length) return;
    reveal.current = selection;
    openAll(way, false);
  }, [on, folder, selection]);
  useEffect(() => {
    const path = reveal.current;
    if (!on || !path || !drawn.current.places.has(path)) return;
    reveal.current = undefined;
    [...host.list.current?.querySelectorAll<HTMLElement>("[data-flip-key]") ?? []].find((row) => row.dataset.flipKey === path)?.scrollIntoView?.({ block: "nearest" });
  });

  const choose = (tree: boolean) => {
    setChosen({ workspace, tree });
    void (async () => { try { await mini.kv.set(TREE_KEY, tree, workspace); } catch { /* It lasts the visit then. */ } })();
  };

  return {
    on, state, box: on ? { role: "tree" } : undefined, said: on ? said : "",
    moved(from, to) {
      const inside = (path: string) => path === from || path.startsWith(`${from}/`);
      const hit = [...now.current.open].filter(inside);
      if (!hit.length) return;
      const next = to === null ? [] : hit.map((path) => to + path.slice(from.length));
      setOpen((all) => new Set([...[...all].filter((path) => !inside(path)), ...next]));
      setRead((all) => new Map([...all].filter(([path]) => !inside(path))));
      if (now.current.on) for (const path of next) load(path);
    },
    rows(top) {
      drawn.current = treeRows(top, open, rowsRead, host.sort);
      return drawn.current.rows;
    },
    menu: lab ? [{ key: "tree", label: "Show as a tree", selected: wanted, onSelect: () => choose(!wanted) }] : [],
    item(path) {
      const place = on ? drawn.current.places.get(path) : undefined;
      return place && {
        role: "treeitem", "aria-level": place.depth + 1, "aria-posinset": place.at, "aria-setsize": place.of, "aria-expanded": place.open,
        // Past a dozen levels the names need the room more than the steps do.
        style: { "--depth": Math.min(place.depth, 12) } as JSX.CSSProperties,
      };
    },
    arrow(path) {
      const place = on ? drawn.current.places.get(path) : undefined;
      return place && <span class="tree-arrow" data-tree-arrow={place.open === undefined ? undefined : ""} data-open={place.open ? "" : undefined} aria-hidden="true">{place.open !== undefined && <Icon name="right" size={12} />}</span>;
    },
    meta(path) {
      const had = read.get(path);
      if (had && "failed" in had) return <span class="row-meta tree-failed" title={had.failed}>Couldn’t be read</span>;
      if (!open.has(path)) return null;
      return !had ? <span class="row-meta">Reading…</span> : had.rows.some((entry) => !entry.hidden || entry.blocked) ? null : <span class="row-meta">Empty</span>;
    },
    press(event, path) {
      if (!on || !(event.target instanceof Element) || !event.target.closest("[data-tree-arrow]")) return false;
      toggle(path);
      return true;
    },
    key(event, current) {
      if (!on || !(event.currentTarget instanceof Element) || event.currentTarget.getAttribute("role") !== "tree" || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
      const step = treeStep(event.key, drawn.current.rows, drawn.current.places, current);
      if (!step) return false;
      event.preventDefault();
      if ("open" in step) openAll([step.open], true);
      else if ("close" in step) close(step.close);
      else if ("go" in step) return step.go;
      return true;
    },
  };
}

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
