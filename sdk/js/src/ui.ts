import type { Slot } from "@mini/types";
import type { Bridge } from "./bridge";
import type { Bounds } from "./webview";
import { makeOcclude, type OccludeUi } from "./occlude";

export interface ContextMenuItem { id: string; label: string; icon?: string; shortcut?: string; danger?: boolean; disabled?: boolean }
export interface OpenViewOptions { /** App id; defaults to this app. */ app?: string; view: string; slot?: Slot; params?: unknown }

/** Shell-mediated UI: title, island, toasts, opening views, focus, context menus, the iframe rectangle. */
export interface MiniUi extends OccludeUi {
  setTitle(title: string, subtitle?: string): void;
  /** Dynamic-island content: state is a short word ("working", "done", …). */
  island(state: string, text: string, progress?: number): void;
  toast(text: string, action?: string): void;
  /** Ask the shell to open a view (of this app, or another installed app). */
  openView(opts: OpenViewOptions): void;
  focus(): void;
  /** Native-style context menu; resolves with the chosen item id or null when dismissed. */
  contextMenu(items: ContextMenuItem[], at?: { x: number; y: number }): Promise<string | null>;
  /** The iframe's rectangle in window coordinates. */
  rect(): Promise<Bounds>;
}

export function makeUi(bridge: Bridge): MiniUi {
  return {
    ...makeOcclude(bridge),
    setTitle: (title, subtitle) => bridge.post("setTitle", { title, ...(subtitle !== undefined ? { subtitle } : {}) }),
    island: (state, text, progress) => bridge.post("island", { state, text, ...(progress !== undefined ? { progress } : {}) }),
    toast: (text, action) => bridge.post("toast", { text, ...(action ? { action } : {}) }),
    openView: (o) => bridge.post("openView", { ...o }),
    focus: () => bridge.post("focus"),
    async contextMenu(items, at) {
      const r = await bridge.request("contextMenu", { items, ...(at ? { x: at.x, y: at.y, at } : {}) }, 60_000);
      const item = (r as any).item ?? (r as any).output?.selected ?? (r as any).output?.item ?? (r as any).output?.id;
      return typeof item === "string" ? item : null;
    },
    async rect() {
      const r = (await bridge.request("requestRect")) as any;
      return { x: Number(r.x), y: Number(r.y), w: Number(r.w), h: Number(r.h) };
    },
  };
}
