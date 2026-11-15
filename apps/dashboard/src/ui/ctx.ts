import { createContext } from "preact";
import { useContext } from "preact/hooks";
import { Component, h, type ComponentChild, type FunctionComponent } from "preact";
import { signal } from "@preact/signals";
import type { Store } from "../store";
import type { CustomWidget, Instance, WidgetDecl } from "../core/types";

export const StoreCtx = createContext<Store>(null as unknown as Store);
export const useStore = (): Store => useContext(StoreCtx);

/** Which dialog is open. One place, so a card's menu can open the settings of that card. */
export type Modal =
  | { t: "gallery" } | { t: "io" } | { t: "reset" } | { t: "presets" }
  | { t: "builder"; edit?: { custom: CustomWidget; instanceId: string }; seed?: { decl?: WidgetDecl } }
  | { t: "settings"; instance: Instance };
export const modal = signal<Modal | null>(null);

/** Re-render only when a prop changed (props are immutable here, so identity is enough). */
export function pure<P extends object>(C: FunctionComponent<P>, name = "Pure"): FunctionComponent<P> {
  class P2 extends Component<P> {
    shouldComponentUpdate(next: P) { const a = this.props as Record<string, unknown>, b = next as Record<string, unknown>; for (const k in b) if (a[k] !== b[k]) return true; for (const k in a) if (!(k in b)) return true; return false; }
    render(): ComponentChild { return h(C as FunctionComponent<any>, this.props); }
  }
  Object.defineProperty(P2, "name", { value: name });
  return P2 as unknown as FunctionComponent<P>;
}
