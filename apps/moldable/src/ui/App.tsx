// The shell: surface navigation, the shared inspector dock, global shortcuts and announcements.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Icon, IconButton, Tabs, useSettle } from "@mini/kit";
import { preview } from "../core/views";
import { askFor, type OpenRequest } from "../openPages";
import type { Labs, Services, SurfaceProps } from "../services";
import type { KeptTools } from "../tools";
import type { DockLayout } from "./Inspector";
import { focusLost, macCtrl } from "./hooks";
import { requestNav } from "./nav";
import { pushPane, type DockState } from "./panes";
import { Playground } from "./Playground";
import { SURFACES, type SurfaceId } from "./surfaces";
import { TakenNote } from "./Taken";
import { useFolder } from "./useFolder";

const loadNotebook = () => import("./Notebook").then((m) => m.Notebook);
const loadExamples = () => import("./Examples").then((m) => m.Examples);
const loadCoder = () => import("./Coder").then((m) => m.Coder);
const loadTools = () => import("./Tools").then((m) => m.Tools);
const loadInspector = () => import("./Inspector").then((m) => m.Inspector);
const loadSpotter = () => import("./Spotter").then((m) => m.Spotter);

const SURFACE_LOADERS = { notebook: loadNotebook, examples: loadExamples, code: loadCoder, tools: loadTools } as const;

const lazyCache = new WeakMap<() => Promise<unknown>, unknown>();
const lazyInflight = new WeakMap<() => Promise<unknown>, Promise<unknown>>();

function useLazy<T>(load: (() => Promise<T>) | null): T | null {
  const cached = load ? (lazyCache.get(load) as T | undefined) : undefined;
  const [, bump] = useState(0);
  useEffect(() => {
    if (!load || lazyCache.has(load)) return;
    let cancelled = false;
    void fetchLazy(load).then(() => { if (!cancelled) bump((n) => n + 1); });
    return () => { cancelled = true; };
  }, [load]);
  return cached ?? null;
}

/** One request per chunk, shared by `useLazy` and an idle prefetch. A failed load is forgotten, so the next use asks again. */
function fetchLazy<T>(load: () => Promise<T>): Promise<T> {
  let p = lazyInflight.get(load) as Promise<T> | undefined;
  if (!p) {
    p = load().then(
      (m) => { lazyCache.set(load, m); lazyInflight.delete(load); return m; },
      (e: unknown) => { lazyInflight.delete(load); throw e; },
    );
    lazyInflight.set(load, p);
  }
  return p;
}

/** `fn` once the main thread is idle after the first paint; a short timeout where there is no `requestIdleCallback` (WebKit). */
function whenIdle(fn: () => void): () => void {
  const w = globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
  if (typeof w.requestIdleCallback === "function") {
    const id = w.requestIdleCallback(fn, { timeout: 2000 });
    return () => { w.cancelIdleCallback?.(id); };
  }
  const t = setTimeout(fn, 150);
  return () => { clearTimeout(t); };
}

/** Where F6 lands in each region. */
const ENTRY = { nav: '[role="tab"][aria-selected="true"]', surface: "", dock: "[data-pane]" };
type Region = keyof typeof ENTRY;
const MIN = 25;
const MAX = 80;

const layoutFor = (width: number): DockLayout => (width >= 1024 ? "right" : width >= 640 ? "bottom" : "full");

/** The drag handle between surface and dock; arrows resize it too. */
function Splitter({ layout, pct, onChange, body }: { layout: DockLayout; pct: number; onChange(p: number): void; body: { current: HTMLElement | null } }) {
  const right = layout === "right";
  const dragBox = useRef<DOMRect | null>(null);
  const dragPct = useRef(pct);
  const clamp = (p: number) => Math.max(MIN, Math.min(MAX, p));
  const onKeyDown = (e: KeyboardEvent) => {
    const grow = right ? "ArrowLeft" : "ArrowUp";
    const shrink = right ? "ArrowRight" : "ArrowDown";
    if (e.key !== grow && e.key !== shrink) return;
    e.preventDefault();
    onChange(clamp(pct + (e.key === grow ? 5 : -5)));
  };
  const onPointerDown = (e: PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragBox.current = body.current?.getBoundingClientRect() ?? null;
    dragPct.current = pct;
  };
  const onPointerMove = (e: PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    if (!el.hasPointerCapture?.(e.pointerId)) return;
    const box = dragBox.current ?? body.current?.getBoundingClientRect();
    if (!box) return;
    const next = clamp(right ? ((box.right - e.clientX) / box.width) * 100 : ((box.bottom - e.clientY) / box.height) * 100);
    dragPct.current = next;
    body.current?.style.setProperty("--dock", `${next}%`);
    el.setAttribute("aria-valuenow", String(Math.round(next)));
  };
  const onPointerEnd = (e: PointerEvent) => {
    if (!dragBox.current && dragPct.current === pct) return;
    dragBox.current = null;
    if ((e.currentTarget as HTMLElement).hasPointerCapture?.(e.pointerId)) {
      try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* already released */ }
    }
    onChange(dragPct.current);
  };
  return (
    <div class="mo-split" role="separator" tabIndex={0} aria-label="Resize inspector" aria-orientation={right ? "vertical" : "horizontal"}
      aria-valuenow={Math.round(pct)} aria-valuemin={MIN} aria-valuemax={MAX}
      onKeyDown={onKeyDown} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd} />
  );
}

/** Views that the storage did not take, made in Play or in Tools: said above every section, as the change is made in one and seen in another. */
function UnsavedViews({ views }: { views: KeptTools }) {
  const [all, setAll] = useState(views.unsaved);
  useEffect(() => { setAll(views.unsaved()); return views.onUnsaved(() => setAll(views.unsaved())); }, [views]);
  const [one, ...more] = all;
  if (!one) return null;
  return (
    <Banner tone="danger" layout="bleed" role="alert" action={<Button size="sm" onClick={() => views.retry()}>Try again</Button>}>
      {more.length ? `Your changes to ${all.length} views could not be saved. They last until Moldable closes.`
        : one.gone ? `The view “${one.title}” could not be deleted. It comes back when Moldable opens again.`
        : `Your changes to the view “${one.title}” could not be saved. They last until Moldable closes.`}
    </Banner>
  );
}

/** `open`: a page to show or make, a file or the script, from the view params (Notes' shelf, a sidebar row, a hand-off); `seq` changes with each hand-off. */
export function App({ services, labs, open }: { services: Services; labs?: Labs; open?: OpenRequest & { seq: number } }) {
  const root = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [surface, setSurface] = useState<SurfaceId>("play");
  // Another section picked: the page settles into place (the surface stays mounted, so the Playground keeps its state).
  const page = useRef<HTMLElement>(null);
  const opened = useRef(surface);
  useSettle(page, surface);
  const [dock, setDock] = useState<DockState>({ panes: [], open: false, grab: null });
  const [size, setSize] = useState({ right: 56, bottom: 45 });
  const [layout, setLayout] = useState<DockLayout>(() => layoutFor(1280));
  const [spotter, setSpotter] = useState(false);
  const [message, setMessage] = useState("");
  const [incoming, setIncoming] = useState<{ text: string } | null>(null);
  const [rev, setRev] = useState(0);
  const { taken } = useFolder(services);

  useEffect(() => services.session.onToolsChange(() => setRev((n) => n + 1)), [services]);
  // Spotter (Cmd/Ctrl+K) is fetched once the app is idle, so the first press draws it at once. A press before that waits on
  // the same request.
  useEffect(() => whenIdle(() => { void fetchLazy(loadSpotter).catch(() => {}); }), []);
  useEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(([entry]) => entry && setLayout(layoutFor(entry.contentRect.width)));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    if (open) setSurface(askFor(open));
  }, [open?.seq]);
  useEffect(() => services.openPages?.onOpen(setSurface), [services]);
  // A teammate's link, from Mini. The section it opens in waits for the team's room; nothing being written elsewhere is lost, since
  // every section keeps what was typed in it.
  useEffect(() => services.team?.items?.onOpen((key) => {
    const view = key.startsWith("v/");
    requestNav(view ? { surface: "tools", toolId: key } : { surface: "notebook", pageId: key, linked: true });
    setSurface(view ? "tools" : "notebook");
  }), [services]);

  const shown = dock.open && dock.panes.length > 0;
  const focusSurface = () => root.current?.querySelector<HTMLElement>('[data-region="surface"]')?.focus();
  // Another section opened from inside the last one (Open in Play, a page found by the search): what had the keyboard went
  // with that section, so the keyboard goes to the new one.
  useLayoutEffect(() => { if (opened.current !== surface) { opened.current = surface; if (focusLost()) focusSurface(); } }, [surface]);
  const go = (id: SurfaceId) => { setSurface(id); setMessage(SURFACES.find((s) => s.id === id)!.label); };

  const props: SurfaceProps = {
    services,
    labs,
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
    const next = regions[(regions.indexOf(here!) + dir + regions.length) % regions.length];
    const region = root.current?.querySelector<HTMLElement>(`[data-region="${next}"]`);
    (ENTRY[next] ? region?.querySelector<HTMLElement>(ENTRY[next]) : region)?.focus();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const digit = /^Digit([1-5])$/.exec(e.code)?.[1];
    if (e.altKey && digit) { go(SURFACES[Number(digit) - 1].id); focusSurface(); }
    else if ((e.metaKey || e.ctrlKey) && !macCtrl(e) && e.key.toLowerCase() === "k") setSpotter(true);
    else if (e.key === "F6") cycleRegion(e.shiftKey ? -1 : 1);
    else return;
    e.preventDefault();
  };

  const Other = useLazy(surface === "play" ? null : SURFACE_LOADERS[surface]);
  const InspectorComp = useLazy(shown ? loadInspector : null);
  const SpotterComp = useLazy(spotter ? loadSpotter : null);
  // On a narrow pane the inspector covers the section it was opened from: the keyboard moves into it, and back out when it
  // is hidden, once the section can be seen again.
  const covered = shown && layout === "full" && !!InspectorComp;
  const wasShown = useRef(false);
  useLayoutEffect(() => {
    const hid = wasShown.current && !shown;
    wasShown.current = shown;
    if (!focusLost()) return;
    if (covered) root.current?.querySelector<HTMLElement>('[data-region="dock"] [data-pane]:last-of-type')?.focus();
    else if (hid) focusSurface();
  }, [covered, shown]);
  const label = SURFACES.find((s) => s.id === surface)!.label;
  const pct = layout === "right" ? size.right : size.bottom;
  return (
    <div class="mini-root mo" ref={root} data-layout={layout} onKeyDown={onKeyDown}>
      <header class="mo-nav" data-region="nav" data-mini-region="nav" data-mini-region-label="Navigation">
        <Tabs label="Sections" value={surface} onChange={go}
          items={SURFACES.map((s) => ({ value: s.id, label: <span class="mo-tab" title={s.label}><Icon name={s.icon} size={14} /><span class="mo-tab-label">{s.label}</span></span> }))} />
        <span class="mo-spacer" />
        {dock.panes.length > 0 && <IconButton icon="sidepanel" label={dock.open ? "Hide inspector" : "Show inspector"} active={dock.open} onClick={() => setDock((d) => ({ ...d, open: !d.open }))} />}
        <IconButton icon="search" label="Search everything" onClick={() => setSpotter(true)} />
      </header>
      {services.folder && <TakenNote taken={taken} openLibrary={services.folder.openLibrary} />}
      {services.views && <UnsavedViews views={services.views} />}
      <div class="mo-body" ref={body} data-layout={layout} style={`--dock:${pct}%`}>
        <main ref={page} class="mo-surface" role="tabpanel" aria-label={label} tabIndex={-1} data-region="surface" data-mini-region="surface" data-mini-region-label="Content" hidden={shown && layout === "full"}>
          <div class="mo-fill" hidden={surface !== "play"}>
            <Playground {...props} active={surface === "play"} incoming={incoming} announce={setMessage} onOpenSurface={go} />
          </div>
          {Other && <div class="mo-fill"><Other {...props} onOpenSurface={go} /></div>}
        </main>
        {shown && layout !== "full" && (
          <Splitter layout={layout} pct={pct} body={body} onChange={(p) => setSize((s) => ({ ...s, [layout]: p }))} />
        )}
        {shown && InspectorComp && <InspectorComp dock={dock} setDock={setDock} services={services} rev={rev} layout={layout}
          onHide={() => { setDock((d) => ({ ...d, open: false })); focusSurface(); }} />}
      </div>
      {spotter && SpotterComp && <SpotterComp {...props} open={spotter} onClose={() => setSpotter(false)} onOpenSurface={go} />}
      <div class="mo-sr" role="status">{message}</div>
    </div>
  );
}
