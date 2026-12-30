// The widget Catalog (docs/design/liquid-glass-and-widget-themes.md § 3): in edit mode, a panel on the Dashboard's sidebar edge with
// every widget of every installed app, the Dashboard's own, and the Library's (sent by the shell), each drawn from its static `preview`
// (never fetched) at the size chosen on the card. Drag a card onto the grid (the drop slot shows the cells it takes, the others reflow,
// Esc cancels), or press Add (Enter on a focused card) to put it in the first free spot. A card dragged to the panel's top edge, or its
// "Add to sidebar", goes to Mini's sidebar when the widget lists the sidebar. A widget that lists no Dashboard placement shows
// "Not available on the Dashboard" and the grid refuses it.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { AppIcon, Button, Chip, ChipGroup, Dialog, Field, Icon, Kbd, LinkButton, Pill, RadioGroup, Select, WG_SIZE_LABEL, WidgetCard, sampleNow, useExit, type WgData } from "@mini/kit";
import { widgetPreset } from "@mini/types";
import { BUILTINS, builtinSpec, builtinsFor } from "../core/builtins";
import { refKey } from "../core/doc";
import { cellsFor } from "../core/grid";
import { newKeys, noteSeen, readSeen, writeSeen } from "../core/newWidgets";
import { SIZES, type Instance, type Size, type WidgetData, type WidgetDecl } from "../core/types";
import type { Store } from "../store";
import { Capture } from "./Capture";
import { Countdown } from "./Countdown";
import { catalogDrag, gridRef, modal, useStore } from "./ctx";
import { GAP, ROW_H } from "./gridctl";

export const DASH_APP = "dev.mini.dashboard";
const CELL = 160;

export interface CatEntry {
  key: string; kind: "builtin" | "app" | "library";
  title: string; description: string; appId: string; appName: string;
  sizes: Size[]; defaultSize: Size; placements: string[];
  preview?: WidgetData; decl?: WidgetDecl; builtinId?: string; builtinIcon?: string;
}

/** Everything the catalog offers: built-ins (those for a team only in a team workspace), installed apps' widgets (every placement), then the Library's. */
export function catalogEntries(store: Pick<Store, "decls" | "library"> & Partial<Pick<Store, "orgWorkspace">>): CatEntry[] {
  const builtins: CatEntry[] = builtinsFor(store.orgWorkspace?.() === true).map((b) => ({ key: `b:${b.id}`, kind: "builtin", title: b.title, description: b.description, appId: DASH_APP, appName: "Dashboard", sizes: b.sizes, defaultSize: b.defaultSize, placements: ["dashboard"], builtinId: b.id, builtinIcon: b.icon }));
  const app = (w: WidgetDecl, kind: "app" | "library"): CatEntry => ({ key: `${kind === "app" ? "a" : "l"}:${w.appId}:${w.id}`, kind, title: w.title, description: w.description ?? "", appId: w.appId, appName: w.appName, sizes: w.sizes, defaultSize: w.defaultSize, placements: w.placements ?? ["dashboard"], preview: w.preview, decl: w });
  const installed = store.decls.value.map((w) => app(w, "app"));
  const have = new Set(installed.map((e) => `${e.appId}/${e.decl!.id}`));
  const library = store.library.value.filter((w) => !have.has(`${w.appId}/${w.id}`)).map((w) => app(w, "library"));
  return [...builtins, ...installed, ...library];
}

/** The tile that shows this widget on the dashboard already (the first of them), if there is one. */
export function tileOf(e: CatEntry, items: readonly Instance[]): Instance | undefined {
  const key = e.kind === "builtin" && e.builtinId ? refKey({ t: "builtin", id: e.builtinId }) : e.decl ? refKey({ t: "app", app: e.appId, widget: e.decl.id }) : "";
  return items.find((i) => refKey(i.ref) === key);
}

/** The entries that are not on the dashboard, then those that are; each part keeps its order. */
export const missingFirst = (list: CatEntry[], had: ReadonlySet<string>): CatEntry[] => [...list.filter((e) => !had.has(e.key)), ...list.filter((e) => had.has(e.key))];

/** Search and app filter. `app` is an app id or "*" for all. */
export function filterCatalog(list: CatEntry[], q: string, app: string): CatEntry[] {
  const t = q.trim().toLowerCase();
  return list.filter((e) => (app === "*" || e.appId === app) && (!t || `${e.title} ${e.description} ${e.appName}`.toLowerCase().includes(t)));
}

/** With words typed, what is called that comes before what only mentions it. */
export function bestFirst(list: CatEntry[], q: string): CatEntry[] {
  const t = q.trim().toLowerCase();
  if (!t) return list;
  const rank = (e: CatEntry): number => {
    const title = e.title.toLowerCase();
    return title.startsWith(t) ? 0 : title.includes(` ${t}`) ? 1 : title.includes(t) ? 2 : e.appName.toLowerCase().includes(t) ? 3 : 4;
  };
  return list.map((e) => ({ e, r: rank(e) })).sort((a, b) => a.r - b.r).map((x) => x.e);
}

export const onDashboard = (e: CatEntry) => e.kind !== "library" && e.placements.includes("dashboard");
export const inSidebar = (e: CatEntry) => e.kind === "app" && e.placements.includes("sidebar");

/** Add from the catalog (Add, Enter, or a drop): app widgets through `store.place`, built-ins as before. */
export function addEntry(store: Store, e: CatEntry, size: Size, at?: { cell: { col: number; row: number }; cols: 1 | 2 | 4 }): boolean {
  if (e.kind === "library") { store.say(`Install ${e.appName} first to use ${e.title}.`); return false; }
  if (!e.placements.includes("dashboard")) { store.say(`${e.title} is not available on the Dashboard.`); return false; }
  if (e.kind === "builtin") {
    const id = store.add({ ref: { t: "builtin", id: e.builtinId! }, size: e.sizes.includes(size) ? size : e.defaultSize });
    store.did(`${e.title} added to your dashboard.`);
    // One that says nothing until it is filled in opens its settings at once.
    const instance = builtinSpec(e.builtinId ?? "")?.own ? store.doc.value?.items.find((i) => i.id === id) : undefined;
    if (instance) modal.value = { t: "settings", instance };
    return true;
  }
  return store.place({ app: e.appId, widget: e.decl!.id, size, ...(at ?? {}) }).ok;
}

/** True when "/" should jump to the catalog search: a bare "/" typed outside any text field. */
export function isSearchSlash(e: KeyboardEvent): boolean {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || e.isComposing) return false;
  const t = e.target as HTMLElement | null;
  return !t?.closest?.("input,textarea,select,[contenteditable],[contenteditable=''],[role=textbox]");
}

/** The quiet count beside the catalog's title: every widget, or "3 of 12" while a search or filter narrows the list. */
export const catalogCount = (shown: number, all: number): string => (shown === all ? String(all) : `${shown} of ${all}`);

/** The most apps the catalog filter shows as chips; more than this and it is one menu. */
const CHIP_APPS = 5;

export function Catalog() {
  const store = useStore();
  const team = store.orgWorkspace();
  const all = useMemo(() => catalogEntries(store), [store.decls.value, store.library.value, team]);
  const [q, setQ] = useState("");
  const [app, setApp] = useState("*");
  const apps = useMemo(() => {
    const m = new Map<string, { name: string; n: number }>();
    for (const e of all) { const a = m.get(e.appId); if (a) a.n++; else m.set(e.appId, { name: e.appName, n: 1 }); }
    return [...m];
  }, [all]);
  // The Dashboard's own are noted whether or not they are offered here, so a workspace's first team catalog is not all new.
  // Widgets that showed up in the catalog this past week carry a small New badge (the Library's, not installed yet, never do).
  const seen = useMemo(() => {
    const prev = readSeen();
    const next = noteSeen(prev, [...BUILTINS.map((b) => `b:${b.id}`), ...all.filter((e) => e.kind !== "library").map((e) => e.key)], Date.now());
    return { next, changed: next !== prev };
  }, [all]);
  useEffect(() => { if (seen.changed) writeSeen(seen.next); }, [seen]);
  // Only what is offered here counts as new: a team's widget is noted in a personal workspace, not counted there.
  const fresh = useMemo(() => { const keys = newKeys(seen.next, Date.now()); return new Set(all.flatMap((e) => (keys.has(e.key) ? [e.key] : []))); }, [seen, all]);
  const [onlyNew, setOnlyNew] = useState(false);
  // What is on the dashboard already comes last: the catalog is opened for what is missing. Read once, as it opens, so a card
  // stays where it is when it is added.
  const [had] = useState(() => new Set(all.flatMap((e) => (tileOf(e, store.doc.peek()?.items ?? []) ? [e.key] : []))));
  const shown = bestFirst(missingFirst(filterCatalog(all, q, app), had), q).filter((e) => !onlyNew || fresh.has(e.key));
  // A New chip only while something is new (or it is the one selected), next to the app chips when there are some.
  const newChip = (fresh.size > 0 || onlyNew) && <Chip pressed={onlyNew} count={fresh.size} onClick={() => setOnlyNew(!onlyNew)}>New</Chip>;
  const zone = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null);
  // "/" jumps to the search field from anywhere on the Dashboard while the catalog is open.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!isSearchSlash(e)) return;
      const inp = search.current?.querySelector("input");
      if (!inp) return;
      e.preventDefault();
      inp.focus();
      inp.select();
    };
    search.current?.querySelector("input")?.setAttribute("aria-keyshortcuts", "/");
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  const drag = catalogDrag.value;
  const panel = useRef<HTMLElement>(null);
  useExit(panel);
  const tiles = store.doc.value?.items ?? [];
  return (
    <aside class="cat" ref={panel} aria-label="Widget catalog" data-mini-region="catalog" data-mini-region-label="Widget catalog">
      <div class="cat-head">
        <h2 class="cat-t">Widgets <span class="muted cat-count">{catalogCount(shown.length, all.length)}</span></h2>
        <span class="muted cat-sub">Drag one onto your dashboard, or press Add.</span>
      </div>
      <div ref={search} class="cat-search" title="Search widgets (/)"
        onKeyDown={(e) => {
          if (e.key === "Escape" && q) { e.preventDefault(); setQ(""); }
          // On to the first widget found, where Enter adds it.
          else if ((e.key === "Enter" && q.trim() && !e.isComposing) || e.key === "ArrowDown") {
            const first = list.current?.querySelector<HTMLElement>(".cat-card");
            if (first && (e.target as HTMLElement).tagName === "INPUT") { e.preventDefault(); first.focus({ focusVisible: true } as FocusOptions); }
          }
        }}>
        <Field value={q} onInput={setQ} placeholder="Search widgets" icon="search" ariaLabel="Search widgets"
          trailing={q ? undefined : <span aria-hidden="true"><Kbd>/</Kbd></span>} />
      </div>
      {/* One app needs no filter; a few fit as chips; past CHIP_APPS the filter is one menu. */}
      {apps.length > CHIP_APPS
        ? <Select ariaLabel="Show widgets from" value={app} onChange={setApp}
            options={[{ value: "*", label: `All (${all.length})` }, ...apps.map(([id, a]) => ({ value: id, label: `${a.name} (${a.n})` }))]} />
        : apps.length > 1 ? (
          <ChipGroup label="Show widgets from">
            <Chip pressed={app === "*"} count={all.length} onClick={() => setApp("*")}>All</Chip>
            {apps.map(([id, a]) => <Chip pressed={app === id} onClick={() => setApp(app === id ? "*" : id)}>{a.name}</Chip>)}
            {newChip}
          </ChipGroup>
        ) : newChip && <ChipGroup label="Show">{newChip}</ChipGroup>}
      {apps.length > CHIP_APPS && newChip && <ChipGroup label="Show">{newChip}</ChipGroup>}
      {drag && (
        <div ref={zone} class="cat-side" data-over={drag.over === "sidebar" ? "1" : undefined} data-ok={drag.sidebar ? "1" : "no"} role="status">
          <Icon name="sidebar" size={14} />{drag.sidebar ? "Drop here to add it to Mini's sidebar" : "Not available in the sidebar"}
        </div>
      )}
      <div ref={list} class="cat-list" role="list" aria-label="Widgets">
        {shown.length === 0 && <div class="cat-none"><p class="muted">{q.trim() ? <>No widgets match “{q}”.</> : "No widgets match this filter."}</p><Button size="sm" onClick={() => { setQ(""); setApp("*"); setOnlyNew(false); }}>Clear search</Button></div>}
        {shown.map((e) => <CatalogCard key={e.key} e={e} isNew={fresh.has(e.key)} here={tileOf(e, tiles)?.id} zone={() => zone.current} />)}
      </div>
      <div class="cat-foot">
        <Button size="sm" kind="ghost" icon="wand" onClick={() => (modal.value = { t: "builder" })}>Build your own</Button>
        <Button size="sm" kind="ghost" icon="eye" onClick={() => (modal.value = { t: "gallery" })}>Preview widgets and actions</Button>
      </div>
      {store.declsNote.value && <p class="muted cat-note">{store.declsNote.value}</p>}
    </aside>
  );
}

function iconOf(store: Store, e: CatEntry, size = 16): ComponentChildren {
  return e.builtinIcon ? <Icon name={e.builtinIcon} size={13} /> : <AppIcon src={store.host.appIconUrl(e.appId)} size={size} />;
}

/** The card drawn at its real cell size, scaled to the panel. */
export function CatalogPreview({ e, size, width }: { e: CatEntry; size: Size; width: number }) {
  const store = useStore();
  const { w: cw, h: ch } = cellsFor(size, 4);
  const W = cw * CELL + (cw - 1) * GAP, H = ch * ROW_H + (ch - 1) * GAP;
  const k = Math.min(1, width / W);
  const data = e.preview && sampleNow(e.preview as WgData);
  return (
    <div class="cat-pv" style={{ width: `${W * k}px`, height: `${H * k}px` }}>
      <div class="cat-pv-in" style={{ width: `${W}px`, height: `${H}px`, transform: `scale(${k})` }}>
        <WidgetCard size={size} title={e.title} icon={iconOf(store, e)} preset={widgetPreset("glass")} data={data}
          body={data ? undefined : e.builtinId === "capture" ? <Capture inst={{ id: "preview", ref: { t: "builtin", id: "capture" }, size }} preview /> : e.builtinId === "countdown" ? <Countdown inst={{ id: "preview", ref: { t: "builtin", id: "countdown" }, size }} preview /> : <div class="cat-desc"><span class="cat-desc-ic">{e.builtinIcon ? <Icon name={e.builtinIcon} size={22} /> : <Icon name="layers" size={22} />}</span><p>{e.description || (e.kind === "builtin" ? "Shows live information from Mini." : "No preview.")}</p></div>} />
      </div>
    </div>
  );
}

function CatalogCard({ e, isNew, here, zone }: { e: CatEntry; isNew?: boolean; /** The tile that shows it already. */ here?: string; zone: () => HTMLElement | null }) {
  const store = useStore();
  // The card opens at the widget's default size, but no wider than large: an extra large preview would be too small to read here.
  const [size, setSize] = useState<Size>(() => { const d = e.sizes.includes(e.defaultSize) ? e.defaultSize : e.sizes[0] ?? "m"; return d === "xl" ? (e.sizes.find((s) => s === "l" || s === "m") ?? d) : d; });
  const ok = onDashboard(e);
  const side = inSidebar(e) && !!store.toShell;
  const [asking, setAsking] = useState(false); // the install prompt for a widget whose app is not installed
  const add = () => (e.kind === "library" ? setAsking(true) : addEntry(store, e, size));
  const install = () => { setAsking(false); if (e.decl) store.installAndAdd({ appId: e.appId, appName: e.appName, widget: e.decl.id, title: e.title }, size); };
  const start = (ev: PointerEvent) => {
    const ctl = gridRef.current;
    if (!ctl || (ev.target as HTMLElement).closest("button,input")) return;
    ev.preventDefault(); // no text selection while dragging
    ctl.beginExternal(ev, {
      size, ok, source: ev.currentTarget as HTMLElement,
      sidebarZone: () => (side ? zone() : null),
      onState: (s) => { catalogDrag.value = s ? { ...s, sidebar: side } : null; },
      onDrop: (w) => {
        if (w.t === "sidebar") { if (e.decl) store.addToSidebar(e.decl, size); return; }
        addEntry(store, e, size, { cell: w.cell, cols: w.cols });
      },
      onCancel: () => store.say("Drag cancelled."),
    });
  };
  const name = <div class="cat-meta">
    <span class="cat-ic">{iconOf(store, e, 14)}</span>
    <span class="cat-tx"><span class="cat-name">{e.title}</span><span class="cat-app">{e.appName}</span></span>
    {isNew && <span class="cat-new" title="Added to the catalog this week"><Pill kind="ink">New</Pill></span>}
  </div>;
  // With no sample to draw, a picture would only say the name and the description a second time: the card is dragged by its name.
  const drawn = !!e.preview || e.builtinId === "countdown";
  return (
    <article class="cat-card" role="listitem" tabIndex={0} aria-label={`${e.title}, ${e.appName}${isNew ? ", new" : ""}${here ? ", on your dashboard" : ""}${ok ? "" : e.kind === "library" ? ", not installed" : ", not available on the Dashboard"}.${ok ? " Press Enter to add it." : e.kind === "library" ? " Press Enter for install options." : ""}`}
      data-entry={e.key} data-ok={ok ? "1" : "no"}
      onKeyDown={(ev) => { if (ev.key === "Enter" && ev.target === ev.currentTarget && !ev.isComposing && ev.keyCode !== 229 && !ev.repeat) { ev.preventDefault(); add(); } }}>
      <div class={drawn ? "cat-grab" : "cat-grab cat-plain"} onPointerDown={start} title={ok ? "Drag onto your dashboard" : undefined}>
        {drawn ? <CatalogPreview e={e} size={size} width={232} /> : name}
        {!ok && <span class="cat-na">{e.kind === "library" ? "Not installed" : "Not available on the Dashboard"}</span>}
      </div>
      {drawn && name}
      {e.description && <p class="cat-d">{e.description}</p>}
      {here && <LinkButton tone="muted" label={`Show ${e.title} on your dashboard`} onClick={() => gridRef.current?.reveal(here)}><span class="cat-here"><Icon name="check" size={12} />On your dashboard</span></LinkButton>}
      <div class="cat-row">
        {e.sizes.length > 1 && (
          <RadioGroup class="cat-sizes cat-more" label={`Size of ${e.title}`}>
            {SIZES.filter((s) => e.sizes.includes(s)).map((s) => <button type="button" role="radio" aria-checked={size === s} aria-label={WG_SIZE_LABEL[s]} title={WG_SIZE_LABEL[s]} onClick={() => setSize(s)}>{s.toUpperCase()}</button>)}
          </RadioGroup>
        )}
        <span style={{ flex: 1 }} />
        {side && <Button size="sm" kind="ghost" class="cat-more" onClick={() => store.addToSidebar(e.decl!, size)} label={`Add ${e.title} to the sidebar`}>Sidebar</Button>}
        {e.kind === "library"
          ? <Button size="sm" onClick={() => setAsking(true)} label={`Get ${e.appName}`}>Get app</Button>
          : <Button size="sm" icon="plus" disabled={!ok} onClick={add} label={`Add ${e.title}`}>Add</Button>}
      </div>
      {asking && (
        <Dialog title={`${e.appName} is not installed`} label="Install app" alert width={400} onClose={() => setAsking(false)}
          footer={<><Button onClick={() => setAsking(false)}>Not now</Button><Button kind="primary" onClick={install}>Install and add</Button></>}>
          <p>Install {e.appName} and add "{e.title}" to your Dashboard?</p>
        </Dialog>
      )}
    </article>
  );
}
