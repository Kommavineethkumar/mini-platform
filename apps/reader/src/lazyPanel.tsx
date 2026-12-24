// Panels and dialogs that are fetched the first time they open.
import type { ComponentChildren, ComponentType } from "preact";
import { useEffect, useState } from "preact/hooks";

export type PanelPending = { loading?: ComponentChildren; onLoadFailed?: () => void };

/** Defer secondary modal/panel chunks until first open; subsequent opens render synchronously from cache. */
export function lazyPanel<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P & PanelPending> {
  let cached: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  return function LazyPanel(props: P & PanelPending) {
    const [Comp, setComp] = useState<ComponentType<P> | null>(() => cached);
    useEffect(() => {
      if (cached) { setComp(() => cached); return; }
      let live = true;
      pending ??= load().then((c) => { cached = c; return c; }, (err) => { pending = null; throw err; });
      pending.then((c) => { if (live) setComp(() => c); }, () => { if (live) props.onLoadFailed?.(); });
      return () => { live = false; };
    }, []);
    return Comp ? <Comp {...props} /> : props.loading ?? null;
  };
}
