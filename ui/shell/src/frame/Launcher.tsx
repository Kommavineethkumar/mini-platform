// The "All apps" launcher: every installed app, with search, a pin toggle on each, and groups (Pinned, Recent, All apps).
// Reached from the sidebar's "All apps" button, the palette's "Open app…" and ⌘⇧A. The model is state/launcherModel.ts.
// The Pinned group is an icon grid whose order the person arranges (drag, or Alt+Shift+Arrow); every tile can also be
// opened somewhere in particular: its arrange bar (the button, or Alt+Return) or a drag to a zone at the window's edge
// (state/launcherArrange.ts). A click and Return still just open the app. The first nine apps, in the order drawn, carry a
// number key (flow LIB-17): ⌘1 to ⌘9 on macOS, Ctrl+1 to Ctrl+9 elsewhere, shown on the tile, open that app.
// Kept calm (docs/dev/SIMPLE_FIRST.md): All apps leaves out what Pinned and Recent already show (search still finds every app),
// the field says how many apps there are, and the footer holds Library, Manage apps and More…, which shows the keyboard tips.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, Kbd, formatShortcut, useExit, useFocusScope, useOverlayHold, enterWord } from "@mini/kit";
import { numberedTiles, tileDigit, type LauncherApp } from "../state/launcherModel";
import { arrangeApp, arrangeFor, arrangeOptionsFor, launcher, launcherApps, launcherDrag, launcherGroups, movePin, openApp, reorderPin, wireLauncher, type LauncherGroupId } from "../state/launcher";
import { DRAG_THRESHOLD, pinIndexAt, zoneAt, type ArrangeOption } from "../state/launcherArrange";
import { openCore, openWorkspaceSearch, winH, winW } from "../state/store";
import { offerFor, updateOffers, updateReview, wireUpdates } from "../state/updates";
import { focusIsLost } from "../pages/common/keepPlace";
import { UpdateAllButton } from "../pages/library/UpdateAllButton";
import { Tile, type TileProps } from "./launcher/Tile";
import { DropTargets } from "./launcher/DropTargets";
import { focusFrontView, focusOrigin, returnFocus } from "./focusReturn";
import { useLocalFlip } from "./launcher/useLocalFlip";
import { MORE_LABEL, useMoreFold } from "./menuFold";
import "./launcher.css";

export { launcherOptionId } from "./launcher/Tile";

interface GroupProps {
  id: LauncherGroupId; title: string; rows: LauncherApp[]; hint?: string;
  tile: (r: LauncherApp, group: LauncherGroupId, index: number, count: number) => Omit<TileProps, "row" | "group" | "index">;
}
function Group({ id, title, rows, hint, tile }: GroupProps) {
  if (!rows.length) return null;
  return (
    <section aria-labelledby={`lc-${id}`}>
      <h2 class="lc-sec" id={`lc-${id}`}>{title}<span class="n">{rows.length}</span>{hint && <span class="hint">{hint}</span>}</h2>
      <div class="lc-grid" data-group={id}>{rows.map((r, i) => <Tile key={r.app.id} row={r} group={id} index={i} {...tile(r, id, i, rows.length)} />)}</div>
    </section>
  );
}

/** The launcher's one spoken line while searching: how many apps match and which one Return opens, or that none do. */
function searchSaid(q: string, results: LauncherApp[] | null): string {
  if (!results) return "";
  const [top] = results;
  if (!top) return `No app matches "${q.trim()}". ${enterWord()} searches all of Mini.`;
  return `${results.length} ${results.length === 1 ? "app matches" : "apps match"}. ${enterWord()} opens ${top.app.manifest.name}.`;
}

/** The launcher's nearest tile in a direction, by geometry (the grid wraps with the window, so rows and columns are not fixed). */
function neighbour(from: HTMLElement, key: string, all: HTMLElement[]): HTMLElement | null {
  const r = from.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let best: HTMLElement | null = null, bestD = Infinity;
  for (const el of all) {
    if (el === from) continue;
    const b = el.getBoundingClientRect();
    const dx = b.left + b.width / 2 - cx, dy = b.top + b.height / 2 - cy;
    const ok = key === "ArrowDown" ? dy > 8 : key === "ArrowUp" ? dy < -8 : key === "ArrowRight" ? dx > 8 && Math.abs(dy) < r.height / 2 : dx < -8 && Math.abs(dy) < r.height / 2;
    if (!ok) continue;
    const d = key === "ArrowDown" || key === "ArrowUp" ? Math.abs(dy) * 3 + Math.abs(dx) : Math.abs(dx) * 3 + Math.abs(dy);
    if (d < bestD) { bestD = d; best = el; }
  }
  return best;
}

const PINNED_TILES = '.lc-grid[data-group="pinned"] .lc-row';
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export function Launcher() {
  const [q, setText] = useState("");
  // The panel keeps the height it had while the person searches: at the first letter it shrank to one row, and grew back with the last.
  const held = useRef(0);
  const typed = useRef("");
  const setQ = (t: string) => {
    if (!typed.current.trim() && t.trim()) held.current = root.current?.querySelector<HTMLElement>(".lc-body")?.offsetHeight ?? 0;
    typed.current = t;
    setText(t);
  };
  const [arrGroup, setArrGroup] = useState<LauncherGroupId>("pinned");
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // Closing leaves a fading copy of the panel and its scrim (kit exit.ts, motion.css); the launcher itself is gone at once.
  const scrim = useRef<HTMLDivElement>(null);
  useExit(root);
  useExit(scrim);
  const refocus = useRef<{ id: string; group: LauncherGroupId } | null>(null);
  const cancelDrag = useRef<() => void>();
  const dragFrom = useRef({ x: 0, y: 0 });
  const dragged = useRef(false);
  const close = () => launcher.hide();
  const tileOf = (id: string, group: LauncherGroupId) => root.current?.querySelector<HTMLElement>(`.lc-grid[data-group="${group}"] .lc-row[data-app="${CSS.escape(id)}"] .lc-open`) ?? null;
  const closeBar = () => {
    const id = arrangeFor.peek();
    if (!id) return false;
    arrangeFor.value = null;
    refocus.current = { id, group: arrGroupRef.current };
    return true;
  };
  const arrGroupRef = useRef(arrGroup);
  arrGroupRef.current = arrGroup;
  // Escape ends a drag, then closes the arrange bar, then clears what is typed, as in the command bar, then closes the launcher. (Reads signals and refs only: the scope keeps the first closure.)
  useFocusScope(root, { onEscape: () => { if (cancelDrag.current) cancelDrag.current(); else if (closeBar()) tileOf(refocus.current!.id, refocus.current!.group)?.focus(); else if (typed.current) { setQ(""); input.current?.focus(); } else close(); }, trap: true, autofocus: false, restore: false });
  useOverlayHold("launcher"); // native pages are swapped for pictures while it is open
  // Focus goes to the search field before paint, so what had it is read here first (the scope above would find the field itself).
  // It goes back there when the launcher closes, unless an app was opened: then the keyboard follows into that app.
  const opener = useRef<HTMLElement | null>(null);
  const wentOn = useRef(false);
  useLayoutEffect(() => {
    opener.current = focusOrigin();
    input.current?.focus();
    return () => { if (!wentOn.current) returnFocus(opener.current); };
  }, []);
  useEffect(() => { wireLauncher(); wireUpdates(); }, []);
  // An update that asks for more opens its review as a dialog of the window, which sits under this panel: make way for it.
  const asking = !!updateReview.value;
  useEffect(() => { if (asking) { wentOn.current = true; close(); } }, [asking]);
  useEffect(() => () => { cancelDrag.current?.(); arrangeFor.value = null; launcherDrag.value = null; }, []);
  // A reordered tile's node is moved in the document, which drops its focus: give it back.
  useLayoutEffect(() => {
    const r = refocus.current;
    if (!r) return;
    refocus.current = null;
    tileOf(r.id, r.group)?.focus();
  });

  const grouped = launcherGroups(q);
  const above = new Set([...grouped.pinned, ...grouped.recent].map((r) => r.app.id));
  const g = grouped.results ? grouped : { ...grouped, all: grouped.all.filter((r) => !above.has(r.app.id)) };
  const [tips, showTips] = useMoreFold();
  // The More… button goes as the tips come: the search field takes the focus it had.
  useLayoutEffect(() => { if (tips && !root.current?.contains(document.activeElement)) input.current?.focus(); }, [tips]);
  const installed = launcherApps.value.length;
  // With every app in the one place ("Personal" on each row), the place badge tells nothing, so rows leave it out.
  const every = grouped.results ? launcherGroups("").all : grouped.all;
  const oneScope = every.length > 0 && every.every((r) => r.badges.length === 1 && r.badges[0].label === every[0].badges[0]?.label);
  const open = (r: LauncherApp) => { if (dragged.current) return; arrangeFor.value = null; wentOn.current = true; close(); openApp(r.app); focusFrontView(); };
  // Return in the field opens the first tile. While searching, that result is marked on screen (a ↵ hint) and said in
  // the live line; the field keeps real focus, so it does not point assistive tech at a tile that is not an option.
  const first = (g.results ?? g.pinned.concat(g.recent, g.all))[0];
  const defaultId = g.results && first ? first.app.id : null;
  const shown = g.results ? g.results.length : installed;
  /** What is no app may be a setting, a note or a sum ("weather", "12 x 4"): the same words, looked for everywhere. */
  const searchAll = () => { close(); openWorkspaceSearch(typed.current.trim()); };
  const arranging = arrangeFor.value;
  const drag = launcherDrag.value;
  useLocalFlip(g.pinned.map((r) => r.app.id), root, { selector: PINNED_TILES });
  const numbered = numberedTiles(g);
  const digitOf = (group: LauncherGroupId, id: string) => numbered.find((t) => t.group === group && t.appId === id)?.digit;

  const toggleArrange = (r: LauncherApp, group: LauncherGroupId) => {
    if (arrangeFor.peek() === r.app.id && arrGroupRef.current === group) { closeBar(); return; }
    setArrGroup(group);
    arrangeFor.value = r.app.id;
  };
  const arrange: TileProps["onArrange"] = (r, target) => {
    if (!arrangeApp(r.app, target)) return; // not available: the reason was said, the bar stays
    arrangeFor.value = null;
    close();
  };
  const rowOf = (el: Element | null): { row: LauncherApp; group: LauncherGroupId } | null => {
    const tile = el?.closest<HTMLElement>(".lc-row");
    const group = tile?.closest<HTMLElement>(".lc-grid")?.dataset.group as LauncherGroupId | undefined;
    const list = group === "results" ? g.results : group ? g[group] : null;
    const row = list?.find((r) => r.app.id === tile?.dataset.app);
    return row && group ? { row, group } : null;
  };

  // ---- dragging a tile: onto a pin's place (reorder, or pin there) or onto a zone at the window's edge (open it there)
  const startDrag: TileProps["onDragStart"] = (r, group, e) => {
    if (e.button) return; // the primary button only
    cancelDrag.current?.();
    const el = e.currentTarget as HTMLElement;
    const options = arrangeOptionsFor(r.app);
    const sx = e.clientX, sy = e.clientY;
    let on = false;
    const over = (x: number, y: number) => {
      const tiles = [...(root.current?.querySelectorAll<HTMLElement>(PINNED_TILES) ?? [])].map((t) => { const b = t.getBoundingClientRect(); return t.dataset.app === r.app.id ? { left: b.left - (x - sx), top: b.top - (y - sy), width: b.width, height: b.height } : b; });
      const pinIndex = pinIndexAt(tiles, x, y, r.pinned);
      if (pinIndex !== null) return { pinIndex };
      const zone = zoneAt(x, y, winW.peek(), winH.peek());
      return zone && options.find((o) => o.id === zone)?.enabled ? zone : null;
    };
    const move = (ev: PointerEvent) => {
      if (!on) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < DRAG_THRESHOLD) return;
        on = true;
        dragFrom.current = { x: sx, y: sy };
        arrangeFor.value = null;
        try { el.setPointerCapture(ev.pointerId); } catch { /* ignore */ }
      }
      launcherDrag.value = { appId: r.app.id, from: group, x: ev.clientX, y: ev.clientY, over: over(ev.clientX, ev.clientY) };
    };
    const cleanup = () => {
      cancelDrag.current = undefined;
      el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", cancel); el.removeEventListener("lostpointercapture", cancel);
      launcherDrag.value = null;
      if (on) { dragged.current = true; setTimeout(() => { dragged.current = false; }, 0); } // the click that ends a drag opens nothing
    };
    const up = (ev: PointerEvent) => {
      if (on) move(ev);
      const d = launcherDrag.peek();
      cleanup();
      if (!on || !d?.over) return;
      if (typeof d.over === "string") { if (arrangeApp(r.app, d.over)) close(); }
      else { refocus.current = { id: r.app.id, group: "pinned" }; reorderPin(r.app, d.over.pinIndex); }
    };
    const cancel = () => cleanup();
    cancelDrag.current = cancel;
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", cancel); el.addEventListener("lostpointercapture", cancel);
  };

  const dragOptions: ArrangeOption[] = drag ? arrangeOptionsFor(launcherApps.value.find((a) => a.id === drag.appId) ?? ({ manifest: { name: "", views: [] } } as never)) : [];
  const pinGap = drag?.over && typeof drag.over !== "string" ? drag.over.pinIndex : null;
  const tile: Parameters<typeof Group>[0]["tile"] = (r, group, index, count) => {
    const isArranging = arranging === r.app.id && arrGroup === group;
    const lifted = drag?.appId === r.app.id && drag.from === group;
    return {
      arranging: isArranging,
      options: isArranging ? arrangeOptionsFor(r.app) : undefined,
      lift: lifted ? { dx: drag.x - dragFrom.current.x, dy: drag.y - dragFrom.current.y } : undefined,
      gap: group === "pinned" && pinGap !== null && !lifted ? (pinGap === index ? "before" : pinGap === count && index === count - 1 ? "after" : undefined) : undefined,
      digit: digitOf(group, r.app.id),
      isDefault: group === "results" && r.app.id === defaultId,
      quietScope: oneScope,
      onOpen: open, onArrange: arrange, onToggleArrange: toggleArrange, onDragStart: startDrag,
    };
  };

  const tiles = () => [...(root.current?.querySelectorAll<HTMLElement>(".lc-open") ?? [])];
  const onKey = (e: KeyboardEvent) => {
    const t = tiles();
    const arrow = e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "ArrowLeft" || e.key === "ArrowRight";
    // Candidate selection belongs to the input method, not the launcher's search navigation.
    if (e.target === input.current && (e.key === "Enter" || arrow) && (e.isComposing || e.keyCode === 229)) return;
    const digit = (isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && !e.shiftKey && !e.isComposing ? tileDigit(e.code) : null;
    if (digit !== null) {
      // ⌘1 to ⌘9 (Ctrl elsewhere): open the app with that number. Taken here, so the layout keys behind the launcher stay put.
      e.preventDefault(); e.stopPropagation();
      if (e.repeat) return;
      const hit = numbered.find((t) => t.digit === digit);
      const list = !hit ? null : hit.group === "results" ? g.results : g[hit.group];
      const row = hit && list?.find((r) => r.app.id === hit.appId);
      if (row) open(row);
    } else if (e.key === "Enter" && e.altKey && !e.metaKey && !e.ctrlKey) {
      // Alt+Return: the arrange bar of the focused tile (from the field: of the first result).
      const at = e.target === input.current ? (first ? { row: first, group: (g.results ? "results" : g.pinned.length ? "pinned" : g.recent.length ? "recent" : "all") as LauncherGroupId } : null) : rowOf(document.activeElement);
      if (!at) return;
      e.preventDefault();
      toggleArrange(at.row, at.group);
    } else if (e.key === "Enter" && e.target === input.current) {
      e.preventDefault();
      if (first) open(first);
      else if (g.results) searchAll();
    } else if (e.key.length === 1 && e.key !== " " && !e.metaKey && !e.ctrlKey && !e.altKey && !e.isComposing && (e.target as HTMLElement).closest?.(".lc-open")) {
      // A letter typed on a tile goes on with the search: the field has the focus before the letter lands.
      input.current?.focus();
    } else if (arrow && e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey) {
      // Alt+Shift+Arrow: move the focused pin one place.
      const at = rowOf(document.activeElement);
      if (at?.group !== "pinned") return;
      e.preventDefault();
      refocus.current = { id: at.row.app.id, group: "pinned" };
      movePin(at.row.app, e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1);
    } else if (arrow && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const cur = document.activeElement as HTMLElement | null;
      if (cur === input.current) {
        if (e.key === "ArrowDown" && t[0]) {
          // Let the search field handle text selection without also firing a shortcut behind the launcher.
          if (e.shiftKey) { e.stopPropagation(); return; }
          e.preventDefault();
          t[0].focus();
        }
        return;
      }
      const from = cur?.classList.contains("lc-open") ? cur : (cur?.closest(".lc-row")?.querySelector<HTMLElement>(".lc-open") ?? null);
      if (!from) return;
      e.preventDefault();
      const next = neighbour(from, e.key, t);
      if (next) next.focus();
      else if (e.key === "ArrowUp") input.current?.focus();
    }
  };

  return (
    <>
      <div ref={scrim} class="lc-scrim" aria-hidden="true" onClick={close} />
      <div ref={root} class="lc-panel" role="dialog" aria-modal="true" aria-label="All apps" data-dragging={drag ? "" : undefined} onKeyDown={onKey as any}>
        <div class="lc-head">
          <Icon name="search" size={17} color="var(--muted)" />
          <input ref={input} value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} placeholder={installed ? `Search ${installed} ${installed === 1 ? "app" : "apps"}` : "Search apps"} aria-label="Search apps" autocomplete="off" spellcheck={false}
            role="combobox" aria-expanded={shown > 0} aria-controls="lc-body" aria-autocomplete="list" />
          {q.trim() && <span class="lc-count num" aria-hidden="true">{`${g.results?.length ?? 0} of ${installed}`}</span>}
        </div>
        <section class="lc-body" id="lc-body" style={g.results && held.current ? { boxSizing: "border-box", flexBasis: `${held.current}px` } : undefined} aria-label={g.results ? "Matching apps" : "Apps"}>
          {g.results ? (
            g.results.length ? <Group id="results" title="Results" rows={g.results} tile={tile} />
              : (
                <div class="lc-empty">
                  <span>No app matches "{q.trim()}".</span>
                  <Button size="sm" kind="primary" shortcut="Enter" onClick={searchAll}>Search all of Mini</Button>
                  <Button size="sm" onClick={() => { close(); openCore("library"); }}>Find it in the Library</Button>
                </div>
              )
          ) : installed === 0 ? (
            <div class="lc-empty"><Icon name="grid" size={22} />No apps are installed in this workspace.<Button size="sm" onClick={() => { close(); openCore("library"); }}>Open the Library</Button></div>
          ) : (
            <>
              <Group id="pinned" title="Pinned" rows={g.pinned} tile={tile} hint="Drag to reorder. Shown in the sidebar while there is room" />
              <Group id="recent" title="Recent" rows={g.recent} tile={tile} />
              <Group id="all" title="All apps" rows={g.all} tile={tile} />
            </>
          )}
        </section>
        <div class="lc-foot">
          <Button size="sm" kind="ghost" onClick={() => { close(); openCore("library"); }}>Library</Button>
          <Button size="sm" kind="ghost" onClick={() => { close(); openCore("library", "installed"); }}>Manage apps</Button>
          {tips ? (
            <>
              <span><Kbd>↑↓←→</Kbd> move</span><span><Kbd>{formatShortcut("Enter")}</Kbd> open</span>{numbered.length > 0 && <span><Kbd>{`${formatShortcut("Mod+1")}–${numbered.length}`}</Kbd> open by number</span>}<span><Kbd>{formatShortcut("Alt+Enter")}</Kbd> open as…</span><span>Drag a tile to arrange it</span>{g.pinned.length > 1 && <span><Kbd>{formatShortcut("Alt+Shift+ArrowLeft")}</Kbd><Kbd>{formatShortcut("Alt+Shift+ArrowRight")}</Kbd> move a pin</span>}
              <span><Kbd>esc</Kbd> {q ? "clear" : "close"}</span>
            </>
          ) : <Button size="sm" kind="ghost" onClick={showTips}>{MORE_LABEL}</Button>}
          <UpdateAllButton class="lc-all" offers={launcherApps.value.flatMap((a) => offerFor(a.id, updateOffers.value[a.id]) ?? [])} onGone={() => { if (focusIsLost()) input.current?.focus(); }} />
        </div>
      </div>
      {drag && <DropTargets options={dragOptions} over={typeof drag.over === "string" ? drag.over : null} />}
      <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">{searchSaid(q, g.results)}</span>
    </>
  );
}
