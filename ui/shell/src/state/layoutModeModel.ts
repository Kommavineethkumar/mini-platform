// Single-surface layout modes (X8): the core setting `layout.mode`. "shell" is the whole workspace; the others show
// one surface (Browser, Agent, Editor, Terminal) with the sidebar and pane controls tucked away. ⌘K and ⌘\ stay.
// Pure apart from the one signal, so the store can read it without import cycles.
import { signal } from "@preact/signals";

export type LayoutMode = "shell" | "browser" | "harness" | "ide" | "terminal";
export const LAYOUT_MODE_KEY = "layout.mode";

export const LAYOUT_MODES: { id: LayoutMode; label: string; surface: string; hint: string; icon: string }[] = [
  { id: "shell", label: "Workspace", surface: "Workspace", hint: "Sidebar, panes and every app", icon: "grid" },
  { id: "browser", label: "Browser", surface: "Browser", hint: "Just the browser, full window", icon: "globe" },
  { id: "harness", label: "Agent", surface: "Agent", hint: "Just the agent, full window", icon: "agent" },
  { id: "ide", label: "Editor", surface: "Editor", hint: "Just the editor, full window", icon: "code" },
  { id: "terminal", label: "Terminal", surface: "Terminal", hint: "Just the terminal, full window", icon: "term" },
];

export const isLayoutMode = (v: unknown): v is LayoutMode => LAYOUT_MODES.some((m) => m.id === v);
/** Anything unknown (older hosts, typos) is the full shell. */
export const parseLayoutMode = (v: unknown): LayoutMode => (isLayoutMode(v) ? v : "shell");
export const modeInfo = (m: LayoutMode) => LAYOUT_MODES.find((x) => x.id === m)!;

/** The current mode. The store hides the sidebar while it is not "shell". */
export const layoutMode = signal<LayoutMode>("shell");
export const isFocusedMode = (m: LayoutMode = layoutMode.value) => m !== "shell";

interface AppLike { id: string; enabled?: boolean; manifest: { category?: string; engine?: unknown; pack?: { type?: string } } }
const tail = (id: string) => id.split(".").pop() ?? id;

/** The installed, enabled app that is the surface of a focused mode; null for "shell" or when none is installed. */
export function surfaceAppFor<A extends AppLike>(mode: LayoutMode, apps: readonly A[]): A | null {
  if (mode === "shell") return null;
  // An engine pack (an `engine` block or `pack.type: "engine"`, like `dev.mini.engine.chromium`) shares the browser
  // category but its own page only shows the engine's status, so it is never a surface.
  const on = apps.filter((a) => a.enabled !== false && a.manifest.engine === undefined && a.manifest.pack?.type !== "engine");
  const want: Record<Exclude<LayoutMode, "shell">, (a: A) => boolean> = {
    browser: (a) => tail(a.id) === "browser" || a.manifest.category === "browser",
    harness: (a) => tail(a.id) === "agent" || a.manifest.category === "agent",
    ide: (a) => tail(a.id) === "editor" || a.manifest.category === "editor" || a.manifest.category === "ide",
    terminal: (a) => tail(a.id) === "terminal" || a.manifest.category === "terminal",
  };
  const test = want[mode];
  // An exact id match ("…browser") beats a category match (the Chromium engine pack, `dev.mini.engine.chromium`, and the like).
  return on.find((a) => tail(a.id) === ({ browser: "browser", harness: "agent", ide: "editor", terminal: "terminal" } as const)[mode]) ?? on.find(test) ?? null;
}
