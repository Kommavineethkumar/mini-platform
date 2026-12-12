import type { ComponentType } from "preact";
import { useEffect, useState } from "preact/hooks";

/** Load a component chunk on first mount and cache it so subsequent opens are synchronous. */
export function lazyComponent<P extends object>(loader: () => Promise<ComponentType<P>>): ComponentType<P> {
  let cached: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  return function Lazy(props: P) {
    const [Comp, setComp] = useState<ComponentType<P> | null>(() => cached);
    useEffect(() => {
      if (Comp) return;
      let live = true;
      pending ??= loader().then((c) => (cached = c));
      pending
        .then((c) => { if (live) setComp(() => c); })
        .catch(() => { pending = null; });
      return () => { live = false; };
    }, [Comp]);
    return Comp ? <Comp {...props} /> : null;
  };
}
