// Core pages (settings, library, onboarding …) are registered in `src/pages/index.ts`.
// Imported statically (not with Vite's import.meta.glob) so every bundler, including the esbuild
// build in tools/build-esbuild.mjs, produces the same shell.
//
// Expected export (all of these shapes are accepted):
//   export const PAGES: Record<string, ComponentType<PageProps> | PageSpec>
//   export const PAGES: (PageSpec & { id: string })[]
// where PageSpec = { title?, icon?, keywords?, group?, palette?, component | Component | render }.
import { h, type ComponentType } from "preact";
import { useEffect, useState } from "preact/hooks";
import { humanize } from "./schema";
import * as pagesIndex from "../pages/index";

export interface PageProps {
  /** Full route, e.g. "settings/accounts". */
  route: string;
  /** Everything after the page id ("accounts"), or "". */
  sub: string;
  /** Extra params given when the page was opened. */
  params: Record<string, unknown>;
  /** Navigate to another core route, e.g. navigate("settings/accounts"). */
  navigate: (route: string) => void;
}
export interface PageSpec { title?: string; icon?: string; keywords?: string[]; group?: string; palette?: boolean; component?: ComponentType<PageProps>; Component?: ComponentType<PageProps>; render?: ComponentType<PageProps>; page?: ComponentType<PageProps> }
export interface PageDef { id: string; title: string; icon: string; keywords: string[]; group: string; palette: boolean; component: ComponentType<PageProps> | null }

let loadedLab: ComponentType<PageProps> | null = null;
let loadingLab: Promise<ComponentType<PageProps>> | null = null;
function LazyLayoutLab(props: PageProps) {
  const [Comp, setComp] = useState<ComponentType<PageProps> | null>(() => loadedLab);
  useEffect(() => {
    if (loadedLab) { if (Comp !== loadedLab) setComp(() => loadedLab); return; }
    let live = true;
    loadingLab ??= import("../pages/LayoutLab").then((m) => (loadedLab = m.LayoutLab as ComponentType<PageProps>));
    void loadingLab.then((c) => { if (live) setComp(() => c); });
    return () => { live = false; };
  }, []);
  return Comp ? h(Comp, props) : null;
}

const mods: { PAGES?: unknown }[] = [pagesIndex];

const DEFAULT_ICON: Record<string, string> = { settings: "gear", library: "grid", onboarding: "star", requests: "bell", activity: "history", vault: "key", models: "cpu", "other-workspace": "layers" };
const BUILTIN_TITLES: Record<string, string> = { settings: "Settings", library: "Library", onboarding: "Welcome to Mini", requests: "Requests", activity: "Activity", "other-workspace": "Another workspace" };

function normalise(id: string, v: unknown): PageDef | null {
  const spec: PageSpec = typeof v === "function" ? { component: v as ComponentType<PageProps> } : v && typeof v === "object" ? (v as PageSpec) : {};
  const component = spec.component ?? spec.Component ?? spec.render ?? spec.page ?? null;
  if (!component) return null;
  return { id, title: spec.title ?? BUILTIN_TITLES[id.split("/")[0]!] ?? humanize(id), icon: spec.icon ?? DEFAULT_ICON[id.split("/")[0]!] ?? "doc", keywords: spec.keywords ?? [], group: spec.group ?? (id.startsWith("settings") ? "settings" : "core"), palette: spec.palette !== false, component };
}

let cache: PageDef[] | null = null;
export function getPages(): PageDef[] {
  if (cache) return cache;
  const out: PageDef[] = [];
  for (const m of mods) {
    const raw = m?.PAGES;
    if (Array.isArray(raw)) {
      for (const p of raw) if (p && typeof p === "object" && typeof (p as any).id === "string") { const d = normalise((p as any).id, p); if (d) out.push(d); }
    } else if (raw && typeof raw === "object") {
      for (const [id, v] of Object.entries(raw)) { const d = normalise(id, v); if (d) out.push(d); }
    }
  }
  // The layout lab is registered here rather than in pages/index.ts (magnetic-layout-and-runtimes.md § 3.5).
  if (!out.some((p) => p.id === "layout-lab")) {
    const lab = normalise("layout-lab", { component: LazyLayoutLab, title: "Layout & Runtime Lab", icon: "columns", keywords: ["layout", "lab", "tour", "magnet", "detent", "runtime", "windows", "tear off", "merge"] });
    if (lab) out.push(lab);
  }
  return (cache = out);
}

/** The page for a route's first segment, plus the sub-route. */
export function resolvePage(route: string): { def: PageDef | null; sub: string; id: string } {
  const [id = "", ...rest] = route.split("/");
  return { def: getPages().find((p) => p.id === id) ?? null, sub: rest.join("/"), id };
}

export function pageTitle(id: string): string {
  return getPages().find((p) => p.id === id)?.title ?? BUILTIN_TITLES[id] ?? humanize(id);
}
export function pageIcon(id: string): string {
  return getPages().find((p) => p.id === id)?.icon ?? DEFAULT_ICON[id] ?? "doc";
}
