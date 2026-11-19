// The shell: surface navigation, the shared inspector dock, global shortcuts and announcements.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon, IconButton, Tabs } from "@mini/kit";
import { preview } from "../core/views";
import type { Services, SurfaceProps } from "../services";
import { Coder } from "./Coder";
import { Examples } from "./Examples";
import { Inspector, type DockLayout } from "./Inspector";
import { Notebook } from "./Notebook";
import { pushPane, type DockState } from "./panes";
import { Playground } from "./Playground";
import { Spotter } from "./Spotter";
import { SURFACES, type SurfaceId } from "./surfaces";
import { Tools } from "./Tools";

const OTHER_SURFACES = { notebook: Notebook, examples: Examples, code: Coder, tools: Tools };
/** Where F6 lands in each region. */
const ENTRY = { nav: '[role="tab"][aria-selected="true"]', surface: "", dock: "[data-pane]" };
type Region = keyof typeof ENTRY;
const MIN = 25;
const MAX = 80;

const layoutFor = (width: number): DockLayout => (width >= 1024 ? "right" : width >= 640 ? "bottom" : "full");

/** The drag handle between surface and dock; arrows resize it too. */
function Splitter({ layout, pct, onChange, body }: { layout: DockLayout; pct: number; onChange(p: number): void; body: { current: HTMLElement | null } }) {
  const right = layout === "right";
  const clamp = (p: number) => onChange(Math.max(MIN, Math.min(MAX, p)));
  const onKeyDown = (e: KeyboardEvent) => {
    const grow = right ? "ArrowLeft" : "ArrowUp";
    const shrink = right ? "ArrowRight" : "ArrowDown";
    if (e.key !== grow && e.key !== shrink) return;
    e.preventDefault();
    clamp(pct + (e.key === grow ? 5 : -5));
  };
  const onPointerMove = (e: PointerEvent) => {
    const box = body.current?.getBoundingClientRect();
    if (!box || !(e.currentTarget as HTMLElement).hasPointerCapture?.(e.pointerId)) return;
    clamp(right ? ((box.right - e.clientX) / box.width) * 100 : ((box.bottom - e.clientY) / box.height) * 100);
  };
  return (
    <div class="mo-split" role="separator" tabIndex={0} aria-label="Resize inspector" aria-orientation={right ? "vertical" : "horizontal"}
      aria-valuenow={Math.round(pct)} aria-valuemin={MIN} aria-valuemax={MAX}
      onKeyDown={onKeyDown} onPointerDown={(e) => (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)} onPointerMove={onPointerMove} />
  );
}

export function App({ services }: { services: Services }) {
  const root = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [surface, setSurface] = useState<SurfaceId>("play");
  const [dock, setDock] = useState<DockState>({ panes: [], open: false, grab: null });
  const [size, setSize] = useState({ right: 56, bottom: 45 });
  const [width, setWidth] = useState(1280);
  const [spotter, setSpotter] = useState(false);
  const [message, setMessage] = useState("");
  const [incoming, setIncoming] = useState<{ text: string } | null>(null);
  const [rev, setRev] = useState(0);

  useEffect(() => services.session.onToolsChange(() => setRev((n) => n + 1)), [services]);
  useEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(([entry]) => entry && setWidth(entry.contentRect.width));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const layout = layoutFor(width);
  const shown = dock.open && dock.panes.length > 0;
  const focusSurface = () => root.current?.querySelector<HTMLElement>('[data-region="surface"]')?.focus();
  const go = (id: SurfaceId) => { setSurface(id); setMessage(SURFACES.find((s) => s.id === id)!.label); };

  const props: SurfaceProps = {
    services,
    inspect: (value, label) => {
      setDock((d) => ({ panes: pushPane(d.panes, value, label), open: true, grab: null }));
      setMessage(`Opened ${label ?? preview(value, 40)} in the inspector.`);
    },
    openInPlay: (text) => { setIncoming({ text }); go("play"); },
    openSpotter: () => setSpotter(true),
  };

  const cycleRegion = (dir: 1 | -1) => {
    // A full-layer inspector covers the surface, so the surface is not a stop then.
    const regions: Region[] = ["nav", ...(shown && layout === "full" ? [] : (["surface"] as const)), ...(shown ? (["dock"] as const) : [])];
    const here = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-region]")?.dataset.region as Region | undefined;
    const next = regions[(regions.indexOf(here!) + dir + regions.length) % regions.length]!;
    const region = root.current?.querySelector<HTMLElement>(`[data-region="${next}"]`);
    (ENTRY[next] ? region?.querySelector<HTMLElement>(ENTRY[next]) : region)?.focus();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const digit = /^Digit([1-5])$/.exec(e.code)?.[1];
    if (e.altKey && digit) { go(SURFACES[Number(digit) - 1]!.id); focusSurface(); }
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") setSpotter(true);
    else if (e.key === "F6") cycleRegion(e.shiftKey ? -1 : 1);
    else return;
    e.preventDefault();
  };

  const Other = surface === "play" ? null : OTHER_SURFACES[surface];
  const label = SURFACES.find((s) => s.id === surface)!.label;
  const pct = layout === "right" ? size.right : size.bottom;
  return (
    <div class="mini-root mo" ref={root} data-layout={layout} onKeyDown={onKeyDown}>
      <header class="mo-nav" data-region="nav" data-mini-region="nav" data-mini-region-label="Navigation">
        <Tabs label="Surfaces" value={surface} onChange={go}
          items={SURFACES.map((s) => ({ value: s.id, label: <span class="mo-tab" title={s.label}><Icon name={s.icon} size={14} /><span class="mo-tab-label">{s.label}</span></span> }))} />
        <span class="mo-spacer" />
        {dock.panes.length > 0 && <IconButton icon="sidepanel" label={dock.open ? "Hide inspector" : "Show inspector"} active={dock.open} onClick={() => setDock((d) => ({ ...d, open: !d.open }))} />}
        <IconButton icon="search" label="Search everything" onClick={() => setSpotter(true)} />
      </header>
      <div class="mo-body" ref={body} data-layout={layout} style={`--dock:${pct}%`}>
        <main class="mo-surface" role="tabpanel" aria-label={label} tabIndex={-1} data-region="surface" data-mini-region="surface" data-mini-region-label="Surface" hidden={shown && layout === "full"}>
          <div class="mo-fill" hidden={surface !== "play"}>
            <Playground {...props} incoming={incoming} announce={setMessage} onOpenSurface={go} />
          </div>
          {Other && <div class="mo-fill"><Other {...props} /></div>}
        </main>
        {shown && layout !== "full" && (
          <Splitter layout={layout} pct={pct} body={body} onChange={(p) => setSize((s) => ({ ...s, [layout]: p }))} />
        )}
        {shown && <Inspector dock={dock} setDock={setDock} services={services} rev={rev} layout={layout}
          onHide={() => { setDock((d) => ({ ...d, open: false })); focusSurface(); }} />}
      </div>
      <Spotter {...props} open={spotter} onClose={() => setSpotter(false)} onOpenSurface={go} />
      <div class="mo-sr" role="status">{message}</div>
    </div>
  );
}
