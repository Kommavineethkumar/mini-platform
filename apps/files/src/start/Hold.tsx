// The start page (Labs): what can be done with a file or a folder where it stands on the page, without going to it first: quick look and
// details (look/) with the keys they have in the list, and a menu on a right-click. The page has no rows of its own, so whatever carries
// `data-path` is one, and the ones in the same part are looked through together.
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { formatShortcut, Popover } from "@mini/kit";
import type { Look } from "../look/useLook";
import { MenuGroups, type MoreRow } from "../MoreMenu";
import { iconOf, leafOf, type Fact } from "./model";

/** On whatever stands for a file or a folder. */
export const itemData = (path: string, kind: "dir" | "file", fact?: Fact) => ({ "data-path": path, "data-kind": kind, ...(fact ? { "data-size": fact.size, "data-mtime": fact.mtime } : {}) });
interface Item { path: string; kind: "dir" | "file"; size: number; mtime?: number }
const read = (el: HTMLElement): Item => ({ path: el.dataset.path ?? "", kind: el.dataset.kind === "dir" ? "dir" : "file", size: Number(el.dataset.size ?? 0), ...(el.dataset.mtime ? { mtime: Number(el.dataset.mtime) } : {}) });

export interface HoldActs { look?: Pick<Look, "at">; open: (path: string, kind: "dir" | "file") => void; show: (path: string) => void; /** What other parts of Files offer for it. */ more?: (path: string, kind: string) => MoreRow[] }
export function useHold(acts: HoldActs): { onKeyDown: (e: KeyboardEvent) => void; onContextMenu: (e: MouseEvent) => void; layer: ComponentChildren } {
  const [menu, setMenu] = useState<{ item: Item; x: number; y: number }>(), from = useRef<HTMLElement>();
  const itemAt = (target: EventTarget | null) => target instanceof Element ? target.closest<HTMLElement>("[data-path]") : null;
  const partOf = (el: HTMLElement) => el.closest<HTMLElement>("[data-part]") ?? el.closest<HTMLElement>(".start-in");
  const all = (part: HTMLElement | null | undefined) => [...part?.querySelectorAll<HTMLElement>("[data-path]") ?? []].filter((el) => el.dataset.path && !(el as HTMLButtonElement).disabled);
  const look = (el: HTMLElement, details = false) => {
    const part = partOf(el), seen = new Set<string>(), path = el.dataset.path ?? "";
    // What a narrow page leaves out is not gone through either.
    const items = all(part).filter((one) => (one === el || one.getClientRects().length > 0) && !seen.has(one.dataset.path ?? "") && !!seen.add(one.dataset.path ?? "")).map(read);
    const find = (at: string) => all(part?.isConnected ? part : undefined).find((one) => one.dataset.path === at);
    acts.look?.at(items, { path, details, onAt: (at) => find(at)?.scrollIntoView?.({ block: "nearest" }), back: (at) => (find(at) ?? el).focus({ preventScroll: true }), open: acts.open });
  };
  const open = (el: HTMLElement, x: number, y: number) => { from.current = el; setMenu({ item: read(el), x, y }); };
  const close = () => { setMenu(undefined); from.current?.focus({ preventScroll: true }); };
  const rows = (item: Item): MoreRow[][] => {
    const el = from.current;
    return [[
      { key: "open", label: "Open", icon: iconOf(item), onSelect: () => acts.open(item.path, item.kind) },
      ...(acts.look && el ? [{ key: "quick-look", label: "Quick look", icon: "eye", shortcut: "Space", onSelect: () => look(el) }, { key: "details", label: "Details", icon: "sidepanel", shortcut: formatShortcut("Alt+Enter"), onSelect: () => look(el, true) }] : []),
      { key: "show", label: "Show in its folder", icon: "folder", onSelect: () => acts.show(item.path) },
    ], acts.more?.(item.path, item.kind) ?? []];
  };
  return {
    onKeyDown(e) {
      const el = itemAt(e.target);
      if (!el?.dataset.path || e.defaultPrevented || e.isComposing) return;
      const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
      if (!mod && !e.altKey && (key === "contextmenu" || (key === "f10" && e.shiftKey))) { e.preventDefault(); const r = el.getBoundingClientRect(); open(el, r.left + 8, r.bottom + 2); return; }
      if (!acts.look || e.shiftKey) return;
      if ((key === " " && !mod && !e.altKey) || (key === "y" && mod && !e.altKey)) { e.preventDefault(); if (!e.repeat) look(el); }
      else if (key === "enter" && e.altKey && !mod) { e.preventDefault(); if (!e.repeat) look(el, true); }
    },
    onContextMenu(e) {
      const el = itemAt(e.target);
      if (!el?.dataset.path) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      open(el, e.button === 2 ? e.clientX : r.left + 8, e.button === 2 ? e.clientY : r.bottom + 2);
    },
    layer: menu && <Popover x={menu.x} y={menu.y} width={220} role="menu" label={`Actions for ${leafOf(menu.item.path)}`} onClose={close}><MenuGroups groups={rows(menu.item)} close={close} /></Popover>,
  };
}
