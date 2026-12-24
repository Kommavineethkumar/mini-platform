// The dock: a breadcrumb and a row of panes. Opening an item in pane N replaces the unpinned panes right of N (see panes.ts).
import { useEffect, useRef, useState, type Dispatch, type StateUpdater } from "preact/hooks";
import { Button, MenuItem, Popover, useListMotion } from "@mini/kit";
import type { Services } from "../services";
import { Pane } from "./Pane";
import { pushPane, type DockState, type PaneState } from "./panes";

export type DockLayout = "right" | "bottom" | "full";

const HEAD = 1;
const TAIL = 2;

/** One button per pane; with many panes the middle ones collapse into a menu. */
function Breadcrumb({ panes, onGo }: { panes: PaneState[]; onGo(id: number): void }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const folded = panes.length > HEAD + TAIL + 1;
  const crumb = (p: PaneState) => (
    <button type="button" class="mo-crumb" aria-current={p === panes[panes.length - 1] ? "true" : undefined} onClick={() => onGo(p.id)}>{p.label}</button>
  );
  return (
    <nav class="mo-crumbs" aria-label="Inspector path">
      {(folded ? panes.slice(0, HEAD) : panes).map(crumb)}
      {folded && (
        <>
          <button type="button" class="mo-crumb" aria-label="More panes" aria-haspopup="menu"
            onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4 }); }}>…</button>
          {menu && (
            <Popover x={menu.x} y={menu.y} label="More panes" onClose={() => setMenu(null)}>
              {panes.slice(HEAD, -TAIL).map((p) => <MenuItem onClick={() => { setMenu(null); onGo(p.id); }}>{p.label}</MenuItem>)}
            </Popover>
          )}
          {panes.slice(-TAIL).map(crumb)}
        </>
      )}
    </nav>
  );
}

interface Props { dock: DockState; setDock: Dispatch<StateUpdater<DockState>>; services: Services; rev: number; layout: DockLayout; onHide(): void }

export function Inspector({ dock, setDock, services, rev, layout, onHide }: Props) {
  const ref = useRef<HTMLElement>(null);
  const { panes } = dock;
  // A pane that opens or closes moves the ones beside it.
  const row = useRef<HTMLDivElement>(null);
  useListMotion(row, panes.map((p) => String(p.id)), { selector: ":scope > .mo-pane" });
  const pane = (id: number) => ref.current?.querySelector<HTMLElement>(`[data-pane="${id}"]`);
  const newest = panes[panes.length - 1]?.id;

  useEffect(() => { if (newest !== undefined) pane(newest)?.scrollIntoView?.({ inline: "end", block: "nearest" }); }, [newest]);
  useEffect(() => { if (dock.grab) pane(dock.grab.id)?.focus(); }, [dock.grab]);

  const inspectFrom = (index: number, value: unknown, label: string) =>
    setDock((d) => {
      const next = pushPane(d.panes, value, label, index);
      return { ...d, panes: next, grab: { id: next[next.length - 1]!.id } };
    });
  const pin = (id: number) => setDock((d) => ({ ...d, panes: d.panes.map((p) => (p.id === id ? { ...p, pinned: !p.pinned } : p)) }));
  const keepOnly = (id: number) => setDock((d) => ({ ...d, panes: d.panes.filter((p) => p.id === id), grab: { id } }));
  const close = (id: number) => {
    const at = panes.findIndex((p) => p.id === id);
    const rest = panes.filter((p) => p.id !== id);
    if (!rest.length) onHide();
    // Focus moves to the left neighbour.
    setDock((d) => ({ ...d, panes: rest, grab: rest.length ? { id: rest[Math.max(0, at - 1)]!.id } : null }));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!e.altKey) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-pane]");
    const id = Number(el?.dataset.pane);
    const i = panes.findIndex((p) => p.id === id);
    if (i < 0) return;
    if (e.code === "KeyW") close(id);
    else if (e.code === "KeyP") pin(id);
    else if (e.code === "ArrowLeft" || e.code === "ArrowRight") pane(panes[i + (e.code === "ArrowLeft" ? -1 : 1)]?.id ?? id)?.focus();
    else return;
    e.preventDefault();
  };

  return (
    <aside ref={ref} class="mo-dock" data-region="dock" data-layout={layout} aria-label="Inspector" onKeyDown={onKeyDown}>
      {/* One pane says its own name; the row above is the way between several, and out of a full-width one. */}
      {(panes.length > 1 || layout === "full") && (
        <div class="mo-dock-head">
          {layout === "full" && <Button size="sm" icon="left" onClick={onHide}>Back</Button>}
          {panes.length > 1 && <Breadcrumb panes={panes} onGo={(id) => pane(id)?.focus()} />}
        </div>
      )}
      <div ref={row} class="mo-panes">
        {panes.map((p, i) => (
          <Pane key={p.id} pane={p} index={i} count={panes.length} services={services} rev={rev}
            onInspect={(value, label) => inspectFrom(i, value, label)} onPin={() => pin(p.id)} onClose={() => close(p.id)} onCloseOthers={() => keepOnly(p.id)} />
        ))}
      </div>
    </aside>
  );
}
