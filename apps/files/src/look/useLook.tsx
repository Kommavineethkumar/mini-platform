// Quick look and details (Labs, `labsLook`): Space on a row shows it large over the list, and a panel beside the preview says what there
// is to know about the file, the folder or the picked things. With the switch off no key is taken, nothing is drawn and nothing is read.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { formatShortcut, IconButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import type { DetailsProps, Target } from "./Details";
import type { LookItem } from "./item";
import "./look.css";

export const LOOK_KEY = "labsLook";
/** Whether the panel was left open, on this device. */
const PANEL_KEY = "files:details", SIDE_KEY = "files:look:details";
const QuickLook = lazyPanel(() => import("./QuickLook").then((m) => m.QuickLook));
const Details = lazyPanel<DetailsProps>(() => import("./Details").then((m) => m.Details));

interface Listed { path: string; kind: string; size: number; mtime?: number | null; blocked?: boolean; blockReason?: string; gone?: unknown }
export interface LookHost {
  workspace: string | undefined;
  folder: string;
  shown: readonly Listed[];
  /** Whether a row is picked, while any is (pick/). */
  picked?: (path: string) => boolean;
  /** The row the keys are on, and the file in the preview. */
  cursor: string | null; file: string | null;
  /** Go to it: a folder opens, a file opens in the preview. */
  open: (path: string, kind: "dir" | "file") => void;
  point: (path: string) => void;
  list: () => HTMLElement | null;
  /** The row that opens "About this file", where there is one for this file. */
  about: (path: string) => MoreRow | undefined;
}
export interface Look {
  on: boolean;
  /** A key on the list. True when it was one of these. */
  key: (e: KeyboardEvent, current: string | null | undefined, typing: boolean) => boolean;
  rows: (path: string, kind: string) => MoreRow[];
  folderRows: MoreRow[];
  pickRows: (items: readonly { path: string }[]) => MoreRow[];
  /** Beside the name of the open file. */
  buttons: (file: string | null) => ComponentChildren;
  panel: ComponentChildren;
  layer: ComponentChildren;
}

const itemOf = (row: Listed): LookItem => ({ path: row.path, kind: row.kind, size: row.size, mtime: row.mtime, ...(row.blocked ? { blocked: true, blockReason: row.blockReason } : {}) });
const quietly = async <T,>(run: () => Promise<T> | undefined): Promise<T | undefined> => { try { return await run(); } catch { return undefined; } };
const typing = (target: EventTarget | null) => target instanceof Element && !!target.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])");
const DETAILS_SHORTCUT = "Alt+Enter";

export function useLook(host: LookHost): Look {
  const on = useLabSwitch(LOOK_KEY), { shown, workspace, folder, cursor, file } = host;
  const now = useRef(host);
  now.current = host;
  const [open, setOpen] = useState<{ paths: LookItem[]; at: number; several: boolean; workspace: string | undefined; fromList: boolean }>();
  const [panel, paintPanel] = useState(false), [side, paintSide] = useState(false), [pinned, setPinned] = useState<{ item: LookItem; key: string }>();
  const byPath = useMemo(() => new Map(on ? shown.map((row) => [row.path, row] as const) : []), [on, shown]);
  const picks = useMemo(() => on && host.picked ? shown.filter((row) => !row.gone && host.picked?.(row.path)) : [], [on, shown, host.picked]);

  // What was open the last time is open again.
  useEffect(() => {
    if (!on) return;
    let live = true;
    void quietly(() => mini.kv?.get<boolean>(PANEL_KEY)).then((was) => { if (live && was === true) paintPanel(true); });
    void quietly(() => mini.kv?.get<boolean>(SIDE_KEY)).then((was) => { if (live && was === true) paintSide(true); });
    return () => { live = false; };
  }, [on]);
  const setPanel = (next: boolean) => { paintPanel(next); if (!next) setPinned(undefined); void quietly(() => mini.kv?.set(PANEL_KEY, next)); };
  const setSide = (next: boolean) => { paintSide(next); void quietly(() => mini.kv?.set(SIDE_KEY, next)); };

  // It belongs to the workspace it was opened in.
  const mine = on && open && open.workspace === workspace ? open : undefined;
  useEffect(() => { if (open && !mine) setOpen(undefined); }, [open, mine]);

  const look = (path: string, kind = "file") => {
    const row = byPath.get(path);
    if (row?.gone) return;
    const several = picks.length > 1 && picks.some((one) => one.path === path), rows = several ? picks : row ? shown.filter((one) => !one.gone) : [];
    const items = rows.length ? rows.map(itemOf) : [{ path, kind, size: 0 }], list = now.current.list(), active = document.activeElement;
    // What plays in the preview stops, so the same song is not heard twice.
    for (const media of document.querySelectorAll<HTMLMediaElement>("audio, video")) media.pause();
    const show = (paths: LookItem[]) => setOpen({ paths, at: Math.max(0, paths.findIndex((one) => one.path === path)), several, workspace, fromList: !!list && (list === active || list.contains(active)) });
    // A file that is open while the list shows another folder: how large it is has to be asked first.
    if (rows.length || kind === "dir") show(items); else void import("./facts").then((m) => m.freshItem(items[0] as LookItem)).then((item) => show([item]));
  };
  const close = () => {
    const was = open;
    setOpen(undefined);
    if (was?.fromList) setTimeout(() => now.current.list()?.focus({ preventScroll: true }), 0);
  };
  const leave = (go: () => void) => { setOpen(undefined); go(); };
  const about = (path: string) => { const row = now.current.about(path); return row && (() => { if (!row.selected) row.onSelect?.(); }); };

  // The same keys from the preview, where there is no row to press Space on.
  const asked = useRef<{ look: () => void; details: () => void }>({ look: () => {}, details: () => {} });
  asked.current = { look: () => { const path = picks[0]?.path ?? cursor ?? file; if (path !== null && path !== undefined) look(path, byPath.get(path)?.kind); }, details: () => setPanel(!panel) };
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || typing(e.target) || document.querySelector('[aria-modal="true"]')) return;
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "y") { e.preventDefault(); asked.current.look(); }
      else if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.key === "Enter") { e.preventDefault(); asked.current.details(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [on]);

  if (!on) return { on, key: () => false, rows: () => [], folderRows: [], pickRows: () => [], buttons: () => null, panel: null, layer: null };

  // What the panel tells of: what was asked for by name, while nothing else was gone to since; the picked; the row; the open file; the folder.
  const place = JSON.stringify([workspace, folder, cursor, file, picks.length]);
  const here: LookItem = { path: folder, kind: "dir", size: 0, stamp: String(shown.length) };
  const ofPath = (path: string, kind = "file"): LookItem => { const row = byPath.get(path); return row ? itemOf(row) : { path, kind, size: 0 }; };
  const pin = pinned?.key === place ? pinned.item : undefined;
  const cursorRow = cursor === null ? undefined : byPath.get(cursor);
  const target: Target = pin ? { kind: "one", item: pin } : picks.length > 1 ? { kind: "many", items: picks.map(itemOf) } : { kind: "one", item: picks[0] ? itemOf(picks[0]) : cursorRow && !cursorRow.gone ? itemOf(cursorRow) : file ? ofPath(file) : here };
  const details = (item: LookItem) => { setPinned({ item, key: place }); setPanel(true); };
  const one = target.kind === "one" ? target.item : undefined;
  const shut = () => { const inside = document.activeElement?.closest(".look-panel"); setPanel(false); if (inside) host.list()?.focus({ preventScroll: true }); };

  return {
    on,
    key(e, current, inField) {
      if (inField || e.defaultPrevented || e.isComposing || e.key !== " " || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return false;
      // Also with nothing under the cursor, so Space does not press the row button it is on.
      e.preventDefault();
      if (!e.repeat && current !== null && current !== undefined) look(picks.length > 1 && !picks.some((row) => row.path === current) ? picks[0]?.path ?? current : current, byPath.get(current)?.kind);
      return true;
    },
    rows: (path, kind) => [
      { key: "quick-look", label: "Quick look", icon: "eye", shortcut: byPath.has(path) ? "Space" : formatShortcut("Mod+Y"), onSelect: () => look(path, kind) },
      { key: "details", label: "Details", icon: "sidepanel", shortcut: formatShortcut(DETAILS_SHORTCUT), onSelect: () => details(ofPath(path, kind)) },
    ],
    folderRows: [{ key: "folder-details", label: folder ? "Details of this folder" : "Details of the workspace", icon: "sidepanel", onSelect: () => details(here) }],
    pickRows: (items) => items.length < 2 ? [] : [
      { key: "quick-look", label: "Quick look at these", icon: "eye", shortcut: "Space", onSelect: () => { const first = items[0]; if (first) look(first.path); } },
      { key: "details", label: "Details of these", icon: "sidepanel", shortcut: formatShortcut(DETAILS_SHORTCUT), onSelect: () => { setPinned(undefined); setPanel(true); } },
    ],
    buttons: (path) => path && <span class="look-buttons">
      <IconButton icon="eye" label="Quick look" size={14} shortcut={formatShortcut("Mod+Y")} onClick={() => look(path)} />
      <IconButton icon="sidepanel" label={panel ? "Hide details" : "Details"} size={14} shortcut={formatShortcut(DETAILS_SHORTCUT)} pressed={panel} onClick={() => { if (panel) shut(); else details(ofPath(path)); }} /></span>,
    panel: panel && <aside class="look-panel" aria-label="Details" data-mini-region="details" data-mini-region-label="Details"
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); shut(); } }}>
      <header class="look-panel-head"><h2>Details</h2><IconButton icon="x" label="Close details" onClick={shut} /></header>
      <div class="look-panel-body mini-scroll-fade"><Details target={target} workspace={workspace} show={(path) => host.open(path, "file")} about={one ? about(one.path) : undefined} /></div>
    </aside>,
    layer: mine && <QuickLook items={mine.paths} at={mine.at} several={mine.several} workspace={workspace} details={side} onDetails={setSide} mayRestore={() => !mine.fromList}
      onAt={(at) => { setOpen({ ...mine, at }); const next = mine.paths[at]; if (next && !mine.several && byPath.has(next.path)) host.point(next.path); }}
      onClose={close} onOpen={(item) => leave(() => host.open(item.path, item.kind === "dir" ? "dir" : "file"))} onShow={(path) => leave(() => host.open(path, "file"))} about={(path) => { const go = about(path); return go && (() => leave(go)); }} />,
  };
}
