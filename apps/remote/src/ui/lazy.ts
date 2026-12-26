// A part of the page that is loaded when it is first drawn, so the bar does not wait for it.
import { h, type ComponentType } from "preact";
import { useEffect, useState } from "preact/hooks";

export type LazyComponent<P extends object> = ComponentType<P> & { preload: () => Promise<ComponentType<P>> };

export function lazyComponent<P extends object>(load: () => Promise<ComponentType<P>>): LazyComponent<P> {
  let cached: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  const preload = () => {
    if (cached) return Promise.resolve(cached);
    pending ??= load().then((c) => { cached = c; return c; }, (err) => { pending = null; throw err; });
    return pending;
  };
  const Lazy = function LazyComponent(props: P) {
    const [Comp, setComp] = useState<ComponentType<P> | null>(() => cached);
    useEffect(() => {
      if (cached) { setComp(() => cached); return; }
      let live = true;
      preload().then((c) => { if (live) setComp(() => c); }, () => {});
      return () => { live = false; };
    }, []);
    return Comp ? h(Comp, props) : null;
  } as LazyComponent<P>;
  Lazy.preload = preload;
  return Lazy;
}
